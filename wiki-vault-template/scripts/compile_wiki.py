#!/usr/bin/env python3
"""Provider-agnostic BYOK AI Librarian for Endeavor Obsidian-compatible Wiki Vaults.

Uses litellm + pydantic + python-frontmatter so any user can plug in Gemini, OpenAI,
Anthropic, OpenRouter, Groq, or a custom OpenAI-compatible endpoint via environment variables:
  - AI_MODEL           (default: gemini/gemini-3.5-flash-lite)
  - AI_FALLBACK_MODELS (optional comma-separated ordered failover model IDs)
  - AI_MAX_RETRIES     (optional transient retry count on 502/503/504/timeout; default: 3)
  - AI_API_KEY         (falls back to GEMINI_API_KEY / OPENAI_API_KEY / ANTHROPIC_API_KEY / OPENROUTER_API_KEY / GROQ_API_KEY)
  - AI_API_BASE        (optional custom endpoint base URL)
  - ENABLE_WEB_SEARCH  (optional: 'true'/'1'/'yes' for native provider search during ingest; default: false)
  - TAVILY_API_KEY     (optional: free-tier Tavily key for --mode enrich; falls back to keyless ddgs + Wikipedia)
  - WEB_SEARCH_BACKEND (optional: auto | tavily | ddgs | wikipedia; default: auto)
  - ENRICH_MAX_PAGES   (optional: max public pages enriched per --mode enrich run; default: 5)
"""

from __future__ import annotations

import argparse
from collections.abc import Mapping
from datetime import date as date_type, datetime, timedelta, timezone
import importlib.util
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys
import time
from typing import Any, Callable, Literal, Optional, TypeVar
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, Field, ValidationError, field_validator, model_validator

try:
    import frontmatter as fm_lib  # type: ignore[import-untyped]
except ImportError:  # pragma: no cover - optional when unit-testing helpers outside vault venv
    fm_lib = None

DEFAULT_AI_MODEL = "gemini/gemini-3.5-flash-lite"
DEFAULT_AI_MAX_RETRIES = 3
DEFAULT_RETRY_BACKOFF_SECONDS: tuple[int, ...] = (5, 15, 30)
DEFAULT_MAX_CONTEXT_CHARS = 120_000
DEFAULT_ENRICH_MAX_PAGES = 5
DEFAULT_LLM_TIMEOUT_SECONDS = 90
STATE_REL_PATH = Path("wiki") / ".state.json"

_sleep = time.sleep
_T = TypeVar("_T")

_PROVIDER_KEY_ENV_MAP: dict[str, str] = {
    "gemini": "GEMINI_API_KEY",
    "google": "GEMINI_API_KEY",
    "openai": "OPENAI_API_KEY",
    "anthropic": "ANTHROPIC_API_KEY",
    "openrouter": "OPENROUTER_API_KEY",
    "groq": "GROQ_API_KEY",
}
_ALL_PROVIDER_KEY_ENVS: tuple[str, ...] = (
    "GEMINI_API_KEY",
    "OPENAI_API_KEY",
    "ANTHROPIC_API_KEY",
    "OPENROUTER_API_KEY",
    "GROQ_API_KEY",
)

PUBLIC_ENRICH_ARCHETYPES = frozenset(
    {"concept", "reference", "book", "decision", "theme", "project"}
)
EXCLUDED_ENRICH_ARCHETYPES = frozenset({"person", "chronicle", "hub", "thought"})

_FENCE_RE = re.compile(r"^[ \t]*(`{3,}|~{3,})")
_INLINE_CODE_RE = re.compile(r"`+[^`]*`+")
_HEADING_RE = re.compile(r"^(#{1,6})\s+")
_NO_WIKI_TAG_RE = re.compile(r"(?<!\w)#no-wiki\b", re.IGNORECASE)
_NO_ENRICH_TAG_RE = re.compile(r"(?<!\w)#no-enrich\b", re.IGNORECASE)
_FRONTMATTER_NO_WIKI_RE = re.compile(r"\bno[-_]wiki\b", re.IGNORECASE)
_FRONTMATTER_NO_ENRICH_RE = re.compile(r"\bno[-_]enrich\b", re.IGNORECASE)
_ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}")
_LIBRARIAN_CALLOUT_RE = re.compile(r"^[ \t]*>[ \t]*\[!librarian\]", re.IGNORECASE | re.MULTILINE)
_LIBRARIAN_SECTION_HEADING_RE = re.compile(r"^##[ \t]+Librarian Annotations[ \t]*$", re.IGNORECASE)
_RAW_URL_RE = re.compile(r"https?://[^\s<>\"']+")
_WINDOWS_DRIVE_RE = re.compile(r"^[A-Za-z]:")

_PROTECTED_WIKI_PATHS = frozenset(
    {
        "wiki/schema.md",
        "wiki/instructions.md",
        "wiki/log.md",
        "wiki/.state.json",
    }
)


class UnsafeWikiPathError(ValueError):
    """Raised when an AI output path attempts to escape or mutate protected paths."""


def normalize_and_check_rel_path(rel_path: str) -> str:
    """Validate that a relative output path is safely scoped inside `wiki/`.

    Rejects:
      - empty strings, null bytes, absolute paths, Windows drive prefixes
      - any `..` traversal segment or hidden dotfiles
      - paths outside `wiki/`
      - protected constitution/skills/state files (`wiki/SCHEMA.md`, `wiki/skills/*`, `wiki/.state.json`)
      - files other than `.md` or `wiki/vault.json`
    """
    if not isinstance(rel_path, str):
        raise UnsafeWikiPathError("Output path must be a string.")
    raw = rel_path.strip()
    if not raw or "\x00" in raw:
        raise UnsafeWikiPathError("Output path is empty or contains null bytes.")

    normalized = raw.replace("\\", "/")
    if normalized.startswith("/") or _WINDOWS_DRIVE_RE.match(normalized):
        raise UnsafeWikiPathError(f"Absolute paths are forbidden: {rel_path!r}")

    pure = PurePosixPath(normalized)
    parts = pure.parts
    if not parts or any(part in ("", ".", "..") for part in parts):
        raise UnsafeWikiPathError(f"Path traversal or invalid segment in: {rel_path!r}")
    if parts[0] != "wiki" or len(parts) < 2:
        raise UnsafeWikiPathError(f"Writes are restricted strictly inside 'wiki/': {rel_path!r}")
    if any(part.startswith(".") for part in parts[1:]):
        raise UnsafeWikiPathError(f"Dotfiles inside 'wiki/' cannot be written by AI: {rel_path!r}")

    canonical = "/".join(parts)
    lower = canonical.lower()
    if lower in _PROTECTED_WIKI_PATHS or lower.startswith("wiki/skills/"):
        raise UnsafeWikiPathError(f"Protected vault file cannot be overwritten: {rel_path!r}")

    if lower != "wiki/vault.json" and not lower.endswith(".md"):
        raise UnsafeWikiPathError(
            f"Only Markdown (.md) files or wiki/vault.json may be written: {rel_path!r}"
        )

    return canonical


def validate_wiki_output_path(vault_root: Path, rel_path: str) -> Path:
    """Resolve and verify an output path stays strictly inside `<vault_root>/wiki`."""
    canonical = normalize_and_check_rel_path(rel_path)
    wiki_root = (vault_root / "wiki").resolve()
    target = (vault_root / canonical).resolve()

    try:
        target.relative_to(wiki_root)
    except ValueError as exc:
        raise UnsafeWikiPathError(
            f"Resolved path escapes wiki/ directory: {rel_path!r}"
        ) from exc

    return target


def _none_to_empty_str(value: Any) -> Any:
    return "" if value is None else value


class WikiFileUpdate(BaseModel):
    path: str = Field(min_length=6, max_length=260)
    content: str = Field(min_length=1)
    summary: str = Field(default="", max_length=300)

    @field_validator("summary", mode="before")
    @classmethod
    def _coerce_summary_none(cls, value: Any) -> Any:
        return _none_to_empty_str(value)

    @field_validator("path")
    @classmethod
    def _validate_path(cls, value: str) -> str:
        return normalize_and_check_rel_path(value)


class WikiCompileOutput(BaseModel):
    updates: list[WikiFileUpdate] = Field(default_factory=list)
    log_entry: str = Field(default="", max_length=1000)
    notes: str = Field(default="", max_length=2000)

    @field_validator("log_entry", "notes", mode="before")
    @classmethod
    def _coerce_optional_str_none(cls, value: Any) -> Any:
        return _none_to_empty_str(value)


class EnrichQueryPlan(BaseModel):
    queries: list[str] = Field(default_factory=list)
    skip_reason: str = Field(default="", max_length=300)

    @field_validator("skip_reason", mode="before")
    @classmethod
    def _coerce_skip_reason_none(cls, value: Any) -> Any:
        return _none_to_empty_str(value)

    @field_validator("queries")
    @classmethod
    def _clean_queries(cls, value: list[str]) -> list[str]:
        cleaned: list[str] = []
        seen: set[str] = set()
        for raw in value:
            if not isinstance(raw, str):
                continue
            q = re.sub(r"\s+", " ", raw).strip()[:160]
            if not q or q.lower() in seen:
                continue
            seen.add(q.lower())
            cleaned.append(q)
            if len(cleaned) >= 3:
                break
        return cleaned


class EnrichAnnotationOutput(BaseModel):
    annotations: str = Field(default="")
    summary: str = Field(default="", max_length=300)
    skip_reason: str = Field(default="", max_length=300)

    @field_validator("annotations", "summary", "skip_reason", mode="before")
    @classmethod
    def _coerce_optional_str_none(cls, value: Any) -> Any:
        return _none_to_empty_str(value)


class AgentActionPlanItem(BaseModel):
    type: Literal[
        "todo_create",
        "todo_update",
        "todo_delete",
        "calendar_create",
        "calendar_update",
        "calendar_delete",
    ]
    reason: str = Field(min_length=1, max_length=1000)

    node_id: Optional[int] = None
    parent_id: Optional[int] = None
    title: Optional[str] = Field(default=None, min_length=1, max_length=1000)
    is_list: Optional[bool] = None
    is_completed: Optional[bool] = None
    due_date: Optional[str] = None
    position: Optional[int] = None
    allow_non_empty_list_delete: bool = False

    event_id: Optional[str] = Field(default=None, min_length=1, max_length=255)
    summary: Optional[str] = Field(default=None, min_length=1, max_length=255)
    description: Optional[str] = None
    location: Optional[str] = None
    start: Optional[str] = None
    end: Optional[str] = None
    all_day: Optional[bool] = None

    @field_validator("due_date")
    @classmethod
    def _validate_due_date(cls, value: Optional[str]) -> Optional[str]:
        if value is None or not str(value).strip():
            return None
        cleaned = str(value).strip()
        date_type.fromisoformat(cleaned)
        return cleaned

    @model_validator(mode="after")
    def _validate_required_fields(self) -> "AgentActionPlanItem":
        if self.type == "todo_create" and not (self.title and self.title.strip()):
            raise ValueError("todo_create requires a non-empty title")
        if self.type == "todo_update":
            if self.node_id is None:
                raise ValueError("todo_update requires node_id")
            provided = self.model_fields_set & {
                "parent_id",
                "title",
                "is_completed",
                "due_date",
                "position",
            }
            if not provided:
                raise ValueError("todo_update requires at least one field to update")
        if self.type == "todo_delete" and self.node_id is None:
            raise ValueError("todo_delete requires node_id")
        if self.type == "calendar_create" and not (self.summary and self.start and self.end):
            raise ValueError("calendar_create requires summary, start, and end")
        if self.type == "calendar_update":
            if not self.event_id:
                raise ValueError("calendar_update requires event_id")
            provided_cal = self.model_fields_set & {
                "summary",
                "description",
                "location",
                "start",
                "end",
                "all_day",
            }
            if not provided_cal:
                raise ValueError("calendar_update requires at least one field to update")
        if self.type == "calendar_delete" and not self.event_id:
            raise ValueError("calendar_delete requires event_id")
        return self


class AgentActionsOutput(BaseModel):
    actions: list[AgentActionPlanItem] = Field(default_factory=list, max_length=15)
    log_entry: str = Field(default="", max_length=1000)
    notes: str = Field(default="", max_length=2000)

    @field_validator("log_entry", "notes", mode="before")
    @classmethod
    def _coerce_optional_str_none(cls, value: Any) -> Any:
        return _none_to_empty_str(value)


class MissionPlanItem(BaseModel):
    title: str = Field(min_length=1, max_length=1000)
    reason: str = Field(min_length=1, max_length=1000)
    due_date: Optional[str] = None

    @field_validator("due_date")
    @classmethod
    def _validate_due_date(cls, value: Optional[str]) -> Optional[str]:
        if value is None or not str(value).strip():
            return None
        cleaned = str(value).strip()
        date_type.fromisoformat(cleaned)
        return cleaned


class MissionCadenceOutput(BaseModel):
    missions: list[MissionPlanItem] = Field(default_factory=list, max_length=10)
    vault_updates: list[WikiFileUpdate] = Field(default_factory=list)
    log_entry: str = Field(default="", max_length=1000)
    notes: str = Field(default="", max_length=2000)

    @field_validator("vault_updates")
    @classmethod
    def _validate_mission_paths(cls, updates: list[WikiFileUpdate]) -> list[WikiFileUpdate]:
        for item in updates:
            if not item.path.lower().startswith("wiki/missions/"):
                raise UnsafeWikiPathError(
                    f"Mission mode may only write inside 'wiki/missions/': {item.path!r}"
                )
        return updates

    @field_validator("log_entry", "notes", mode="before")
    @classmethod
    def _coerce_optional_str_none(cls, value: Any) -> Any:
        return _none_to_empty_str(value)


def _extract_raw_frontmatter(normalized: str) -> Optional[tuple[str, str]]:
    """Return `(header, body)` if `normalized` starts with a `---` YAML frontmatter block."""
    if not normalized.startswith("---\n"):
        return None
    match = re.search(r"\n---[ \t]*(?:\n|$)", normalized[4:])
    if not match:
        return None
    header = normalized[4 : 4 + match.start()]
    body = normalized[4 + match.end() :]
    return header, body


def _parse_frontmatter(raw_text: str) -> tuple[dict[str, Any], str, bool, str]:
    """Parse YAML frontmatter via python-frontmatter (with block-list regex fallback).

    Returns `(metadata, body, parse_failed, raw_header)`.
    """
    normalized = raw_text.replace("\r\n", "\n")
    extracted = _extract_raw_frontmatter(normalized)
    raw_header = extracted[0] if extracted is not None else ""
    parse_failed = False

    if fm_lib is not None:
        try:
            post = fm_lib.loads(normalized)
            meta = dict(post.metadata) if isinstance(post.metadata, dict) else {}
            return meta, str(post.content), False, raw_header
        except Exception:
            parse_failed = True

    if extracted is None:
        return {}, normalized, parse_failed, ""

    header, body = extracted
    meta: dict[str, Any] = {}
    current_list_key: Optional[str] = None

    for line in header.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if current_list_key is not None and re.match(r"^-\s+", stripped):
            item = re.sub(r"^-\s+", "", stripped).strip().strip("\"'")
            if item:
                meta.setdefault(current_list_key, []).append(item)
            continue
        if ":" not in line:
            parse_failed = True
            current_list_key = None
            continue
        key, val = line.split(":", 1)
        k = key.strip()
        v = val.strip()
        if not k:
            parse_failed = True
            current_list_key = None
            continue
        if v == "":
            meta[k] = []
            current_list_key = k
            continue
        current_list_key = None
        if v.lower() in ("true", "false"):
            meta[k] = v.lower() == "true"
        elif v.startswith("["):
            if not v.endswith("]"):
                parse_failed = True
                continue
            items = [
                item.strip().strip("\"'")
                for item in v[1:-1].split(",")
                if item.strip()
            ]
            meta[k] = items
        else:
            meta[k] = v.strip("\"'")
    return meta, body, parse_failed, raw_header


def _metadata_has_no_wiki(metadata: dict[str, Any]) -> bool:
    for key in ("no_wiki", "no-wiki", "nowiki"):
        val = metadata.get(key)
        if val is True or (isinstance(val, str) and val.strip().lower() == "true"):
            return True

    tags = metadata.get("tags")
    if isinstance(tags, str):
        tags_list = [t.strip().lstrip("#").lower() for t in re.split(r"[,\s]+", tags) if t.strip()]
    elif isinstance(tags, list):
        tags_list = [str(t).strip().lstrip("#").lower() for t in tags]
    else:
        tags_list = []

    return "no-wiki" in tags_list or "no_wiki" in tags_list


def _metadata_has_no_enrich(metadata: dict[str, Any]) -> bool:
    for key in ("no_enrich", "no-enrich", "noenrich"):
        val = metadata.get(key)
        if val is True or (isinstance(val, str) and val.strip().lower() == "true"):
            return True

    tags = metadata.get("tags")
    if isinstance(tags, str):
        tags_list = [t.strip().lstrip("#").lower() for t in re.split(r"[,\s]+", tags) if t.strip()]
    elif isinstance(tags, list):
        tags_list = [str(t).strip().lstrip("#").lower() for t in tags]
    else:
        tags_list = []

    return "no-enrich" in tags_list or "no_enrich" in tags_list


def _body_has_marker(body: str, pattern: re.Pattern[str]) -> bool:
    in_fence = False
    for line in body.splitlines():
        if _FENCE_RE.match(line):
            in_fence = not in_fence
            continue
        if not in_fence:
            without_inline = _INLINE_CODE_RE.sub("", line)
            if pattern.search(without_inline):
                return True
    return False


def _normalize_date_str(value: Any) -> Optional[str]:
    if isinstance(value, datetime):
        return value.strftime("%Y-%m-%d")
    if isinstance(value, date_type):
        return value.strftime("%Y-%m-%d")
    if isinstance(value, str):
        cleaned = value.strip()
        match = _ISO_DATE_RE.match(cleaned)
        if match:
            return match.group(0)
    return None


def _evaluate_enrich_eligibility(
    vault_root: Path,
    page_path: Path,
    *,
    force_enrich: bool = False,
) -> tuple[bool, str, Optional[str], Optional[str]]:
    """Evaluate eligibility in a single file read/parse.

    Returns `(eligible, reason, rel_path, updated_date_str)`.
    """
    try:
        rel_path = page_path.resolve().relative_to(vault_root.resolve()).as_posix()
    except ValueError:
        return False, "outside_vault", None, None

    lower_rel = rel_path.lower()
    if (
        not lower_rel.startswith("wiki/")
        or not lower_rel.endswith(".md")
        or lower_rel in _PROTECTED_WIKI_PATHS
        or lower_rel == "wiki/index.md"
        or lower_rel.startswith("wiki/skills/")
        or any(part.startswith(".") for part in PurePosixPath(rel_path).parts[1:])
    ):
        return False, "protected_or_non_page", rel_path, None

    try:
        raw_text = page_path.read_text(encoding="utf-8")
    except OSError:
        return False, "unreadable", rel_path, None

    metadata, body, parse_failed, raw_header = _parse_frontmatter(raw_text)
    if parse_failed and raw_header and (
        _FRONTMATTER_NO_WIKI_RE.search(raw_header)
        or _FRONTMATTER_NO_ENRICH_RE.search(raw_header)
    ):
        return False, "malformed_privacy_header", rel_path, None

    if _metadata_has_no_wiki(metadata) or _body_has_marker(body, _NO_WIKI_TAG_RE):
        return False, "no_wiki", rel_path, None
    if _metadata_has_no_enrich(metadata) or _body_has_marker(body, _NO_ENRICH_TAG_RE):
        return False, "no_enrich", rel_path, None

    page_type = str(metadata.get("type") or "").strip().lower()
    if page_type in EXCLUDED_ENRICH_ARCHETYPES:
        return False, f"excluded_type:{page_type}", rel_path, None
    if page_type not in PUBLIC_ENRICH_ARCHETYPES:
        return False, f"non_public_type:{page_type or 'missing'}", rel_path, None

    enriched_date = _normalize_date_str(metadata.get("enriched"))
    updated_date = _normalize_date_str(metadata.get("updated"))
    if not force_enrich and enriched_date:
        if updated_date is None or enriched_date >= updated_date:
            return False, "already_enriched", rel_path, updated_date

    return True, "eligible", rel_path, updated_date


def is_page_eligible_for_enrich(
    vault_root: Path,
    page_path: Path,
    *,
    force_enrich: bool = False,
) -> tuple[bool, str]:
    """Hard privacy & freshness filter executed in Python before any web search runs."""
    eligible, reason, _rel, _upd = _evaluate_enrich_eligibility(
        vault_root, page_path, force_enrich=force_enrich
    )
    return eligible, reason


def select_enrich_candidates(
    vault_root: Path,
    *,
    max_pages: int = DEFAULT_ENRICH_MAX_PAGES,
    force_enrich: bool = False,
) -> list[tuple[str, Path]]:
    """Return up to `max_pages` public wiki pages eligible for Python-side web enrichment."""
    wiki_dir = vault_root / "wiki"
    if not wiki_dir.is_dir() or max_pages <= 0:
        return []

    scored: list[tuple[str, float, str, Path]] = []
    for p in wiki_dir.rglob("*.md"):
        if not p.is_file():
            continue
        eligible, _reason, rel, updated_date = _evaluate_enrich_eligibility(
            vault_root, p, force_enrich=force_enrich
        )
        if not eligible or rel is None:
            continue
        updated_str = updated_date or ""
        try:
            mtime = p.stat().st_mtime
        except OSError:
            mtime = 0.0
        scored.append((updated_str, mtime, rel, p))

    scored.sort(key=lambda item: (item[0], item[1]), reverse=True)
    return [(rel, p) for _upd, _mtime, rel, p in scored[:max_pages]]


def stamp_enriched_frontmatter(markdown_text: str, date_str: str) -> str:
    """Guarantee `enriched: YYYY-MM-DD` is present in YAML frontmatter without altering body."""
    normalized = markdown_text.replace("\r\n", "\n")
    extracted = _extract_raw_frontmatter(normalized)
    if extracted is None:
        return f"---\nenriched: {date_str}\n---\n\n{normalized.lstrip()}"

    header, body = extracted
    header_lines = header.split("\n")
    replaced = False
    new_header_lines: list[str] = []
    for line in header_lines:
        if re.match(r"^\s*enriched\s*:", line):
            new_header_lines.append(f"enriched: {date_str}")
            replaced = True
        else:
            new_header_lines.append(line)
    if not replaced:
        new_header_lines.append(f"enriched: {date_str}")

    new_header = "\n".join(new_header_lines)
    return f"---\n{new_header}\n---\n{body}"


def strip_no_wiki(raw_text: str) -> Optional[str]:
    """Strip `#no-wiki` sections/paragraphs or skip an entire file before LLM submission.

    Rules:
      1. If frontmatter sets `no_wiki: true` or includes tag `no-wiki`, skip entire file (`None`).
      2. If the document preamble (before any `##`/`###` section) contains `#no-wiki` outside
         fenced code blocks, skip entire file (`None`).
      3. Any heading section (`#`..`######`) whose heading or body contains `#no-wiki` outside
         fenced code blocks is dropped completely.
      4. Returns cleaned Markdown text, or `None` if nothing remains.
    """
    normalized = raw_text.replace("\r\n", "\n")
    if not normalized.strip():
        return None

    metadata, body, parse_failed, raw_header = _parse_frontmatter(normalized)
    if parse_failed and raw_header and _FRONTMATTER_NO_WIKI_RE.search(raw_header):
        # Fail closed when malformed YAML frontmatter mentions no-wiki / no_wiki
        return None
    if _metadata_has_no_wiki(metadata):
        return None

    lines = body.split("\n")
    # Split body into (heading_level_or_none, lines[]) blocks outside fenced code blocks
    blocks: list[tuple[Optional[int], list[str]]] = []
    current_level: Optional[int] = None
    current_lines: list[str] = []
    in_fence = False

    for line in lines:
        if _FENCE_RE.match(line):
            in_fence = not in_fence
            current_lines.append(line)
            continue

        if not in_fence:
            heading_match = _HEADING_RE.match(line)
            if heading_match:
                if current_lines:
                    blocks.append((current_level, current_lines))
                current_level = len(heading_match.group(1))
                current_lines = [line]
                continue

        current_lines.append(line)

    if current_lines:
        blocks.append((current_level, current_lines))

    def _block_has_no_wiki(block_lines: list[str]) -> bool:
        fence = False
        for bline in block_lines:
            if _FENCE_RE.match(bline):
                fence = not fence
                continue
            if not fence:
                without_inline_code = _INLINE_CODE_RE.sub("", bline)
                if _NO_WIKI_TAG_RE.search(without_inline_code):
                    return True
        return False

    kept_blocks: list[str] = []
    skip_until_level: Optional[int] = None

    for idx, (level, block_lines) in enumerate(blocks):
        # Preamble block before first heading (or top-level `# Title` block) with #no-wiki skips entire file
        if idx == 0 and (level is None or level == 1) and _block_has_no_wiki(block_lines):
            return None

        if skip_until_level is not None:
            if level is not None and level <= skip_until_level:
                skip_until_level = None
            else:
                continue

        if _block_has_no_wiki(block_lines):
            if level is not None:
                skip_until_level = level
            continue

        kept_blocks.append("\n".join(block_lines))

    cleaned_body = "\n".join(kept_blocks).strip()
    if not cleaned_body:
        return None

    # Preserve safe frontmatter summary if present (e.g., title/date/tags)
    safe_meta_lines: list[str] = []
    for k in ("title", "date", "tags"):
        if k in metadata and metadata[k]:
            safe_meta_lines.append(f"{k}: {metadata[k]}")
    if safe_meta_lines:
        return "---\n" + "\n".join(safe_meta_lines) + "\n---\n\n" + cleaned_body
    return cleaned_body


def _parse_bool_env(raw: Optional[str], default: bool = False) -> bool:
    if raw is None:
        return default
    cleaned = raw.strip().lower()
    if cleaned in ("1", "true", "yes", "on"):
        return True
    if cleaned in ("0", "false", "no", "off", ""):
        return False
    return default


def _extract_model_provider(model: str) -> str:
    cleaned = model.strip().lower()
    if "/" not in cleaned:
        return ""
    prefix = cleaned.split("/", 1)[0]
    return "gemini" if prefix == "google" else prefix


def _parse_max_retries_env(raw: Optional[str]) -> int:
    if raw is None or not raw.strip():
        return DEFAULT_AI_MAX_RETRIES
    try:
        val = int(raw.strip())
    except ValueError:
        return DEFAULT_AI_MAX_RETRIES
    return val if val >= 0 else DEFAULT_AI_MAX_RETRIES


def _parse_fallback_models_env(raw: Optional[str], primary_model: str) -> list[str]:
    if not raw:
        return []
    seen: set[str] = {primary_model.strip().lower()}
    result: list[str] = []
    for part in raw.split(","):
        candidate = part.strip()
        if not candidate:
            continue
        key = candidate.lower()
        if key in seen:
            continue
        seen.add(key)
        result.append(candidate)
    return result


def resolve_api_key_for_model(
    model: str,
    env: Mapping[str, str],
    *,
    is_primary: bool = True,
    explicit_api_key: Optional[str] = None,
) -> Optional[str]:
    """Resolve the API key for a primary or failover model across supported providers."""
    exp = (
        explicit_api_key.strip()
        if isinstance(explicit_api_key, str)
        else (env.get("AI_API_KEY") or "").strip()
    ) or None

    provider = _extract_model_provider(model)
    provider_env = _PROVIDER_KEY_ENV_MAP.get(provider)
    provider_key = (env.get(provider_env) or "").strip() or None if provider_env else None

    if is_primary:
        if exp:
            return exp
        if provider_key:
            return provider_key
        for env_name in _ALL_PROVIDER_KEY_ENVS:
            candidate = (env.get(env_name) or "").strip()
            if candidate:
                return candidate
        return None

    # Cross-provider fallback: prefer the fallback model's matching provider key first,
    # falling back to explicit AI_API_KEY when no dedicated provider key is set.
    if provider_key:
        return provider_key
    return exp


def resolve_ai_config(env: Optional[Mapping[str, str]] = None) -> dict[str, Any]:
    """Resolve BYOK AI model, API keys, failover list, retry budget, base URL, and web search flag."""
    source: Mapping[str, str] = env if env is not None else os.environ
    model = (source.get("AI_MODEL") or DEFAULT_AI_MODEL).strip() or DEFAULT_AI_MODEL
    primary_provider = _extract_model_provider(model)
    api_base = (source.get("AI_API_BASE") or "").strip() or None
    enable_web_search = _parse_bool_env(source.get("ENABLE_WEB_SEARCH"), default=False)
    fallback_models = _parse_fallback_models_env(source.get("AI_FALLBACK_MODELS"), model)
    max_retries = _parse_max_retries_env(source.get("AI_MAX_RETRIES"))

    explicit_api_key = (source.get("AI_API_KEY") or "").strip() or None
    api_key = resolve_api_key_for_model(
        model,
        source,
        is_primary=True,
        explicit_api_key=explicit_api_key,
    )

    provider_keys: dict[str, str] = {}
    for key_name in ("AI_API_KEY", *_ALL_PROVIDER_KEY_ENVS):
        val = (source.get(key_name) or "").strip()
        if val:
            provider_keys[key_name] = val

    return {
        "model": model,
        "api_key": api_key,
        "api_base": api_base,
        "enable_web_search": enable_web_search,
        "fallback_models": fallback_models,
        "max_retries": max_retries,
        "primary_provider": primary_provider,
        "provider_keys": provider_keys,
    }


def _run_git(repo_dir: Path, args: list[str]) -> Optional[str]:
    try:
        proc = subprocess.run(
            ["git", "-C", str(repo_dir), *args],
            check=False,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=15,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    if proc.returncode != 0:
        return None
    return proc.stdout.strip()


def load_state(vault_root: Path) -> dict[str, Any]:
    state_path = vault_root / STATE_REL_PATH
    if not state_path.is_file():
        return {}
    try:
        data = json.loads(state_path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def save_state(vault_root: Path, state: dict[str, Any]) -> None:
    state_path = vault_root / STATE_REL_PATH
    state_path.parent.mkdir(parents=True, exist_ok=True)
    state_path.write_text(json.dumps(state, indent=2) + "\n", encoding="utf-8")


def discover_source_files(
    source_dir: Path, last_sha: Optional[str]
) -> tuple[list[Path], Optional[str]]:
    """Find journal/raw Markdown files changed since `last_sha` via git diff, with full-scan fallback.

    Returns `(files, current_head_sha)`.
    """
    if not source_dir.exists():
        return [], None

    git_root_str = _run_git(source_dir, ["rev-parse", "--show-toplevel"])
    head_sha = _run_git(source_dir, ["rev-parse", "HEAD"]) if git_root_str else None

    # Determine the directory containing .md source files (prefer <source_dir>/journal if present)
    journal_sub = source_dir / "journal"
    scan_root = journal_sub if journal_sub.is_dir() else source_dir

    if git_root_str and head_sha and last_sha:
        if last_sha == head_sha:
            return [], head_sha
        git_root = Path(git_root_str).resolve()
        has_last = _run_git(git_root, ["cat-file", "-e", f"{last_sha}^{{commit}}"]) is not None
        if has_last:
            try:
                rel_filter = scan_root.resolve().relative_to(git_root).as_posix()
            except ValueError:
                rel_filter = "journal"
            diff_args = [
                "-c",
                "core.quotepath=false",
                "diff",
                "--name-only",
                "--diff-filter=ACMR",
                last_sha,
                head_sha,
            ]
            if rel_filter and rel_filter != ".":
                diff_args.extend(["--", f"{rel_filter}/"])
            diff_out = _run_git(git_root, diff_args)
            if diff_out is not None:
                changed: list[Path] = []
                for rel_line in diff_out.splitlines():
                    p = (git_root / rel_line.strip()).resolve()
                    if p.is_file() and p.suffix.lower() == ".md":
                        changed.append(p)
                return sorted(set(changed)), head_sha

    all_md = sorted(
        p for p in scan_root.rglob("*.md") if p.is_file() and not p.name.startswith(".")
    )
    return all_md, head_sha


def _read_text_if_exists(path: Path) -> str:
    if not path.is_file():
        return ""
    return path.read_text(encoding="utf-8")


def _resolve_max_context_chars() -> int:
    raw = (os.environ.get("AI_MAX_CONTEXT_CHARS") or "").strip()
    if raw:
        try:
            val = int(raw)
            if val > 0:
                return val
        except ValueError:
            pass
    return DEFAULT_MAX_CONTEXT_CHARS


def _load_existing_wiki_context(
    vault_root: Path, mode: str, max_chars: Optional[int] = None
) -> dict[str, str]:
    wiki_dir = vault_root / "wiki"
    files: dict[str, str] = {}
    if not wiki_dir.is_dir():
        return files

    budget = max_chars if max_chars is not None else _resolve_max_context_chars()
    used_chars = 0

    # Priority files always kept in context: index.md, vault.json, and recent log.md
    priority_rels = ("wiki/index.md", "wiki/vault.json", "wiki/log.md")
    for rel in priority_rels:
        p = vault_root / rel
        if not p.is_file():
            continue
        text = p.read_text(encoding="utf-8")
        if rel == "wiki/log.md" and mode == "ingest":
            text = "\n".join(text.splitlines()[-60:])
        files[rel] = text
        used_chars += len(text)

    # Prioritize newest remaining wiki pages within the character budget
    candidates: list[tuple[float, str, Path]] = []
    for p in wiki_dir.rglob("*.md"):
        if not p.is_file():
            continue
        rel = p.relative_to(vault_root).as_posix()
        if (
            rel in files
            or rel.startswith("wiki/skills/")
            or rel.lower() in ("wiki/schema.md", "wiki/instructions.md")
            or rel == "wiki/.state.json"
        ):
            continue
        try:
            mtime = p.stat().st_mtime
        except OSError:
            mtime = 0.0
        candidates.append((mtime, rel, p))

    candidates.sort(key=lambda item: (-item[0], item[1]))
    for _mtime, rel, p in candidates:
        text = p.read_text(encoding="utf-8")
        if used_chars + len(text) > budget:
            continue
        files[rel] = text
        used_chars += len(text)

    return files


def _load_user_instructions_block(vault_root: Path) -> str:
    """Read optional `wiki/INSTRUCTIONS.md` and format a system-prompt rulebook section."""
    raw = _read_text_if_exists(vault_root / "wiki" / "INSTRUCTIONS.md").strip()
    if not raw:
        return ""
    return (
        "\n=== USER LIBRARIAN INSTRUCTIONS (wiki/INSTRUCTIONS.md) ===\n"
        "Follow these persistent user instructions whenever they do not conflict with "
        "hard `#no-wiki` / `#no-enrich` privacy, path-safety, or JSON-schema rules:\n"
        f"{raw}\n"
    )


def _web_search_status_line(enable_web_search: bool) -> str:
    if enable_web_search:
        return (
            "- Live web search is ACTIVE for this run: you may research public topics "
            "(books, authors, frameworks, concepts, tools, places, general science/health) "
            "and place external context + clickable Markdown links `[Title](https://...)` "
            "strictly inside `> [!librarian] Librarian Annotation` callouts. "
            "NEVER search the web for private names, personal relationships, private medical details, or `#no-wiki` content."
        )
    return (
        "- Live web search is INACTIVE for this run: you may still add concise model-knowledge "
        "background context for public topics strictly inside `> [!librarian] Librarian Annotation` callouts, "
        "but NEVER invent or fabricate URLs."
    )


def _build_prompt(
    vault_root: Path,
    mode: Literal["ingest", "lint", "synthesize"],
    source_docs: dict[str, str],
    *,
    enable_web_search: bool = False,
) -> tuple[str, str]:
    schema_text = _read_text_if_exists(vault_root / "wiki" / "SCHEMA.md")
    skill_text = _read_text_if_exists(vault_root / "wiki" / "skills" / f"{mode}.md")
    instructions_block = _load_user_instructions_block(vault_root)
    vault_json = _read_text_if_exists(vault_root / "wiki" / "vault.json")
    wiki_context = _load_existing_wiki_context(vault_root, mode)

    today_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    web_search_status_line = _web_search_status_line(enable_web_search)

    system_prompt = (
        "You are the Endeavor AI Librarian maintaining an Obsidian-compatible personal knowledge wiki.\n"
        "Respond ONLY with a valid JSON object matching this exact schema:\n"
        '{"updates": [{"path": "wiki/...", "content": "...", "summary": "..."}], '
        '"log_entry": "one-line summary for wiki/log.md", "notes": "optional notes"}\n'
        "Hard rules:\n"
        "- Every `path` MUST start with `wiki/` and end with `.md` (or be `wiki/vault.json`).\n"
        "- NEVER write to `wiki/SCHEMA.md`, `wiki/INSTRUCTIONS.md`, `wiki/log.md`, `wiki/skills/*`, `wiki/.state.json`, or anything outside `wiki/`. Record your run summary ONLY in the `log_entry` JSON field.\n"
        "- Preserve Hebrew and English naturally; never force-translate names or quotes.\n"
        "- Skip anything related to `#no-wiki`.\n"
        "- Strictly separate user-sourced journal facts (cited with `[[YYYY-MM-DD]]`) from Librarian external knowledge, which MUST live inside `> [!librarian] Librarian Annotation` callouts (public topics only; never fabricate personal facts).\n"
        f"{web_search_status_line}\n"
        f"- Today's UTC date is {today_str}.\n\n"
        f"=== VAULT CONSTITUTION (wiki/SCHEMA.md) ===\n{schema_text}\n\n"
        f"=== ACTIVE SKILL (wiki/skills/{mode}.md) ===\n{skill_text}\n"
        f"{instructions_block}"
    )

    user_parts: list[str] = [
        f"Mode: {mode}",
        f"=== wiki/vault.json ===\n{vault_json}",
        "=== EXISTING WIKI FILES ===",
    ]
    for rel, content in wiki_context.items():
        if rel in ("wiki/SCHEMA.md", "wiki/vault.json"):
            continue
        user_parts.append(f"--- FILE: {rel} ---\n{content}")

    if source_docs:
        user_parts.append("=== NEW / UPDATED RAW SOURCES (already filtered for #no-wiki) ===")
        for label, content in source_docs.items():
            user_parts.append(f"--- SOURCE: {label} ---\n{content}")
    else:
        user_parts.append("=== RAW SOURCES ===\n(No new source files for this run.)")

    return system_prompt, "\n\n".join(user_parts)


_HEX_DIGITS = frozenset("0123456789abcdefABCDEF")
_VALID_JSON_ESCAPES = frozenset('"\\/bfnrt')


def _skip_ws(text: str, idx: int) -> int:
    n = len(text)
    while idx < n and text[idx] in " \t\r\n":
        idx += 1
    return idx


def _looks_like_json_object_key_start(text: str, idx: int) -> bool:
    """Return True if `text[idx:]` starts a valid JSON `"key":` member."""
    n = len(text)
    if idx >= n or text[idx] != '"':
        return False
    j = idx + 1
    while j < n:
        ch = text[j]
        if ch == "\\":
            j += 2
            continue
        if ch == '"':
            k = _skip_ws(text, j + 1)
            return k < n and text[k] == ":"
        if ch in "\r\n":
            return False
        j += 1
    return False


def _looks_like_json_value_start(text: str, idx: int) -> bool:
    n = len(text)
    if idx >= n:
        return True
    ch = text[idx]
    if ch in ('"', "{", "[", "}", "]", "-") or ch.isdigit():
        return True
    for lit in ("true", "false", "null"):
        if text.startswith(lit, idx):
            end = idx + len(lit)
            if end >= n or text[end] in " \t\r\n,}]":
                return True
    return False


def _is_closing_json_quote(
    text: str,
    quote_idx: int,
    *,
    container: Optional[str],
    expecting_key: bool,
) -> bool:
    """Heuristic check for whether `text[quote_idx]` closes the current JSON string
    or is an unescaped inner quote (e.g. Hebrew gershayim `צה\"ל` or Markdown quotes)."""
    n = len(text)
    j = _skip_ws(text, quote_idx + 1)
    if j >= n:
        return True
    nxt = text[j]

    if expecting_key:
        return nxt == ":"

    if container == "{":
        if nxt == "}":
            after_brace = _skip_ws(text, j + 1)
            return after_brace >= n or text[after_brace] in (",", "}", "]")
        if nxt == ",":
            after_comma = _skip_ws(text, j + 1)
            return after_comma >= n or text[after_comma] == "}" or _looks_like_json_object_key_start(text, after_comma)
        return False

    if container == "[":
        if nxt == "]":
            after_bracket = _skip_ws(text, j + 1)
            return after_bracket >= n or text[after_bracket] in (",", "}", "]")
        if nxt == ",":
            after_comma = _skip_ws(text, j + 1)
            return _looks_like_json_value_start(text, after_comma)
        return False

    return nxt in (":", ",", "}", "]")


def _repair_llm_json(text: str) -> str:
    """Repair common LLM JSON glitches (invalid backslash escapes, unescaped inner quotes,
    raw newlines/control chars in strings, or surrounding prose) without altering valid JSON strings."""
    first_brace = text.find("{")
    last_brace = text.rfind("}")
    if first_brace != -1 and last_brace > first_brace:
        text = text[first_brace : last_brace + 1]

    out: list[str] = []
    stack: list[str] = []
    expecting_key = False
    in_str = False
    str_is_key = False
    i = 0
    n = len(text)
    while i < n:
        ch = text[i]
        if not in_str:
            out.append(ch)
            if ch == "{":
                stack.append("{")
                expecting_key = True
            elif ch == "[":
                stack.append("[")
                expecting_key = False
            elif ch in ("}", "]"):
                if stack:
                    stack.pop()
                expecting_key = False
            elif ch == ":":
                expecting_key = False
            elif ch == ",":
                expecting_key = bool(stack and stack[-1] == "{")
            elif ch == '"':
                in_str = True
                str_is_key = expecting_key
            i += 1
            continue

        if ch == '"':
            top = stack[-1] if stack else None
            if _is_closing_json_quote(
                text,
                i,
                container=top,
                expecting_key=str_is_key,
            ):
                out.append(ch)
                in_str = False
                if str_is_key:
                    expecting_key = False
                str_is_key = False
            else:
                out.append('\\"')
            i += 1
            continue

        if ch == "\\":
            if i + 1 >= n:
                out.append("\\\\")
                i += 1
                continue
            nxt = text[i + 1]
            if nxt in _VALID_JSON_ESCAPES:
                out.append(ch)
                out.append(nxt)
                i += 2
                continue
            if (
                nxt == "u"
                and i + 5 < n
                and all(c in _HEX_DIGITS for c in text[i + 2 : i + 6])
            ):
                out.append(text[i : i + 6])
                i += 6
                continue
            # Invalid JSON escape (e.g. \', \_, \*, \[, \users) -> escape the backslash
            out.append("\\\\")
            i += 1
            continue

        if ch == "\n":
            out.append("\\n")
        elif ch == "\r":
            out.append("\\r")
        elif ch == "\t":
            out.append("\\t")
        elif ord(ch) < 0x20:
            out.append(f"\\u{ord(ch):04x}")
        else:
            out.append(ch)
        i += 1

    return "".join(out)


def parse_llm_output(raw_response: str) -> WikiCompileOutput:
    """Parse and strictly validate LLM JSON output using Pydantic."""
    text = raw_response.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    try:
        return WikiCompileOutput.model_validate_json(text)
    except ValidationError:
        repaired = _repair_llm_json(text)
        if repaired == text:
            raise
        return WikiCompileOutput.model_validate_json(repaired)


def _is_unsafe_path_error(exc: Exception) -> bool:
    if isinstance(exc, UnsafeWikiPathError):
        return True
    if isinstance(exc, ValidationError):
        for err in exc.errors():
            ctx = err.get("ctx")
            if isinstance(ctx, dict) and isinstance(ctx.get("error"), UnsafeWikiPathError):
                return True
    return False


def _get_status_code(exc: Exception) -> Optional[int]:
    status_code = getattr(exc, "status_code", None)
    return (
        status_code
        if isinstance(status_code, int) and not isinstance(status_code, bool)
        else None
    )


def _is_hard_fail_error(exc: Exception, *, allow_validation_recovery: bool = False) -> bool:
    if _is_unsafe_path_error(exc):
        return True
    if not allow_validation_recovery and isinstance(exc, ValidationError):
        return True
    status_code = _get_status_code(exc)
    if status_code in (401, 403):
        return True
    if type(exc).__name__ in ("AuthenticationError", "PermissionDeniedError"):
        return True
    return False


def _is_immediate_failover_error(exc: Exception) -> bool:
    status_code = _get_status_code(exc)
    if status_code in (429, 404):
        return True
    if type(exc).__name__ in ("RateLimitError", "NotFoundError"):
        return True
    return False


def _is_transient_retryable_error(exc: Exception) -> bool:
    status_code = _get_status_code(exc)
    if status_code in (502, 503, 504):
        return True
    if isinstance(exc, (TimeoutError, ConnectionError)):
        return True
    if type(exc).__name__ in (
        "ServiceUnavailableError",
        "BadGatewayError",
        "Timeout",
        "APIConnectionError",
    ):
        return True
    return False


def _backoff_delay(attempt_index: int) -> int:
    return DEFAULT_RETRY_BACKOFF_SECONDS[
        min(attempt_index, len(DEFAULT_RETRY_BACKOFF_SECONDS) - 1)
    ]


def _resolve_candidate_credentials(
    candidate_model: str,
    *,
    is_primary: bool,
    resolved: dict[str, Any],
) -> tuple[Optional[str], Optional[str]]:
    if is_primary:
        return resolved.get("api_key"), resolved.get("api_base")

    primary_provider = resolved.get("primary_provider") or _extract_model_provider(
        str(resolved.get("model") or "")
    )
    candidate_provider = _extract_model_provider(candidate_model)
    same_provider = bool(candidate_provider and candidate_provider == primary_provider)

    raw_provider_keys = resolved.get("provider_keys")
    has_provider_keys = isinstance(raw_provider_keys, Mapping)
    provider_keys: Mapping[str, str] = raw_provider_keys if has_provider_keys else {}

    if same_provider:
        key = resolve_api_key_for_model(
            candidate_model,
            provider_keys,
            is_primary=False,
            explicit_api_key=resolved.get("api_key"),
        )
        return key or resolved.get("api_key"), resolved.get("api_base")

    fallback_explicit = (
        provider_keys.get("AI_API_KEY")
        if has_provider_keys
        else resolved.get("api_key")
    )
    key = resolve_api_key_for_model(
        candidate_model,
        provider_keys,
        is_primary=False,
        explicit_api_key=fallback_explicit,
    )
    # Only forward a primary custom AI_API_BASE to same-provider candidates
    return key, None


def _run_with_transient_retry(
    model_name: str,
    max_retries: int,
    invoke: Callable[[], _T],
) -> _T:
    """Retry transient provider/network errors with exponential backoff (5s -> 15s -> 30s)."""
    for attempt in range(max_retries + 1):
        try:
            return invoke()
        except Exception as exc:
            if _is_transient_retryable_error(exc) and attempt < max_retries:
                wait_sec = _backoff_delay(attempt)
                print(
                    f"Warning: Transient error on model '{model_name}' ({exc}); "
                    f"retrying attempt {attempt + 1}/{max_retries} in {wait_sec}s.",
                    file=sys.stderr,
                )
                _sleep(wait_sec)
                continue
            raise
    raise RuntimeError(f"Exhausted retries for model '{model_name}'.")


def _run_with_retry_and_failover(
    resolved: dict[str, Any],
    run_for_model: Callable[[str, Optional[str], Optional[str], int], _T],
) -> _T:
    """Execute an LLM step across `[primary, *fallback_models]` with transient backoff & ordered failover."""
    primary_model = str(resolved["model"])
    raw_fallbacks = resolved.get("fallback_models") or []
    fallback_models = [
        m.strip() for m in raw_fallbacks if isinstance(m, str) and m.strip()
    ]
    candidates = [primary_model, *fallback_models]

    raw_retries = resolved.get("max_retries", DEFAULT_AI_MAX_RETRIES)
    max_retries = (
        raw_retries
        if isinstance(raw_retries, int) and not isinstance(raw_retries, bool) and raw_retries >= 0
        else DEFAULT_AI_MAX_RETRIES
    )

    last_exc: Optional[Exception] = None
    for idx, candidate_model in enumerate(candidates):
        is_primary = idx == 0
        api_key, api_base = _resolve_candidate_credentials(
            candidate_model, is_primary=is_primary, resolved=resolved
        )
        if not api_key and not api_base:
            if is_primary:
                raise RuntimeError(
                    "No AI API key configured. Set AI_API_KEY (or GEMINI_API_KEY / OPENAI_API_KEY / "
                    "ANTHROPIC_API_KEY / OPENROUTER_API_KEY / GROQ_API_KEY) in your environment or GitHub Secrets."
                )
            print(
                f"Warning: Skipping fallback model '{candidate_model}' (no API key or API base configured).",
                file=sys.stderr,
            )
            continue

        try:
            return run_for_model(candidate_model, api_key, api_base, max_retries)
        except Exception as exc:
            last_exc = exc
            if _is_hard_fail_error(exc):
                raise
            has_next = idx + 1 < len(candidates)
            if has_next and (
                _is_immediate_failover_error(exc) or _is_transient_retryable_error(exc)
            ):
                next_model = candidates[idx + 1]
                print(
                    f"Warning: Model '{candidate_model}' failed ({exc}); "
                    f"failing over to '{next_model}'.",
                    file=sys.stderr,
                )
                continue
            raise

    if last_exc is not None:
        raise last_exc
    raise RuntimeError("No eligible AI model candidates could be invoked.")


def _extract_and_parse_response(response: Any) -> WikiCompileOutput:
    raw_content = response.choices[0].message.content
    if not raw_content:
        raise RuntimeError("LLM returned an empty response.")
    return parse_llm_output(raw_content)


def call_llm(
    system_prompt: str,
    user_prompt: str,
    *,
    cfg: Optional[dict[str, Any]] = None,
    fallback_system_prompt: Optional[str] = None,
) -> WikiCompileOutput:
    """Invoke the configured BYOK model through litellm (with retries, failover & optional grounding)."""
    import litellm  # type: ignore[import-untyped]

    resolved = cfg if cfg is not None else resolve_ai_config()
    enable_web_search = bool(resolved.get("enable_web_search"))

    def _run_candidate(
        model_name: str,
        api_key: Optional[str],
        api_base: Optional[str],
        max_retries: int,
    ) -> WikiCompileOutput:
        base_kwargs: dict[str, Any] = {
            "model": model_name,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "temperature": 0.2,
            "timeout": DEFAULT_LLM_TIMEOUT_SECONDS,
            "drop_params": True,
        }
        if api_key:
            base_kwargs["api_key"] = api_key
        if api_base:
            base_kwargs["api_base"] = api_base

        if enable_web_search:
            search_kwargs = dict(base_kwargs)
            lower_model = model_name.lower()
            if lower_model.startswith(("gemini/", "google/")):
                # Gemini rejects combining response_format=json_object with googleSearch tools;
                # rely on the JSON system prompt + _repair_llm_json() / parse_llm_output().
                search_kwargs["tools"] = [{"googleSearch": {}}]
            else:
                search_kwargs["web_search_options"] = {"search_context_size": "medium"}
                search_kwargs["response_format"] = {"type": "json_object"}

            try:
                return _run_with_transient_retry(
                    model_name,
                    max_retries,
                    lambda: _extract_and_parse_response(litellm.completion(**search_kwargs)),
                )
            except Exception as exc:
                if (
                    _is_hard_fail_error(exc, allow_validation_recovery=True)
                    or _is_immediate_failover_error(exc)
                    or _is_transient_retryable_error(exc)
                ):
                    raise
                print(
                    f"Warning: Web search grounding failed for model '{model_name}' ({exc}); "
                    "retrying once without web search.",
                    file=sys.stderr,
                )
                fallback_kwargs = dict(base_kwargs)
                fallback_kwargs["messages"] = [
                    {"role": "system", "content": fallback_system_prompt or system_prompt},
                    {"role": "user", "content": user_prompt},
                ]
                fallback_kwargs["response_format"] = {"type": "json_object"}
                return _run_with_transient_retry(
                    model_name,
                    max_retries,
                    lambda: _extract_and_parse_response(litellm.completion(**fallback_kwargs)),
                )

        standard_kwargs = dict(base_kwargs)
        standard_kwargs["response_format"] = {"type": "json_object"}
        return _run_with_transient_retry(
            model_name,
            max_retries,
            lambda: _extract_and_parse_response(litellm.completion(**standard_kwargs)),
        )

    return _run_with_retry_and_failover(resolved, _run_candidate)


def validate_vault_json_content(content: str) -> None:
    """Ensure LLM updates to `wiki/vault.json` are valid JSON with expected structure."""
    try:
        parsed = json.loads(content)
    except json.JSONDecodeError as exc:
        raise ValueError(f"Invalid JSON for wiki/vault.json: {exc}") from exc
    if not isinstance(parsed, dict):
        raise ValueError("wiki/vault.json must be a JSON object.")
    for key in ("archetypes", "folders"):
        if key in parsed and not isinstance(parsed[key], dict):
            raise ValueError(f"wiki/vault.json '{key}' must be a JSON object.")


def append_log_entry(vault_root: Path, mode: str, headline: str, touched_paths: list[str]) -> Path:
    """Append a standardized `## [YYYY-MM-DD] <mode> | ...` entry to `wiki/log.md`."""
    wiki_root = (vault_root / "wiki").resolve()
    log_path = (wiki_root / "log.md").resolve()
    try:
        log_path.relative_to(wiki_root)
    except ValueError as exc:
        raise UnsafeWikiPathError("wiki/log.md resolved outside wiki/ directory.") from exc

    existing = _read_text_if_exists(log_path).rstrip()
    today_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    clean_headline = headline.strip().splitlines()[0] if headline.strip() else f"Completed {mode} run"
    bullet_lines = [f"- Updated `{p}`" for p in touched_paths if p.lower() != "wiki/log.md"]
    entry_lines = [f"## [{today_str}] {mode} | {clean_headline}", *bullet_lines]
    block = "\n".join(entry_lines)

    new_content = f"{existing}\n\n{block}\n" if existing else f"# Librarian Log\n\n{block}\n"
    log_path.parent.mkdir(parents=True, exist_ok=True)
    log_path.write_text(new_content, encoding="utf-8")
    return log_path


def apply_updates(
    vault_root: Path,
    output: WikiCompileOutput,
    *,
    mode: str,
    dry_run: bool = False,
) -> list[str]:
    """Validate every update path/payload upfront and write approved files strictly inside `wiki/`."""
    written: list[str] = []

    # Validate all paths and structured JSON payloads upfront before writing any file
    resolved_pairs: list[tuple[str, Path, str]] = []
    for item in output.updates:
        target = validate_wiki_output_path(vault_root, item.path)
        if item.path.lower() == "wiki/vault.json":
            validate_vault_json_content(item.content)
        resolved_pairs.append((item.path, target, item.content))

    for rel_path, target, content in resolved_pairs:
        if not dry_run:
            target.parent.mkdir(parents=True, exist_ok=True)
            final_text = content if content.endswith("\n") else content + "\n"
            target.write_text(final_text, encoding="utf-8")
        written.append(rel_path)

    if not dry_run and (written or output.log_entry.strip()):
        append_log_entry(vault_root, mode, output.log_entry, written)
        written.append("wiki/log.md")

    return written


def _resolve_enrich_max_pages(cli_value: Optional[int] = None) -> int:
    if cli_value is not None and cli_value > 0:
        return cli_value
    raw = (os.environ.get("ENRICH_MAX_PAGES") or "").strip()
    if raw:
        try:
            val = int(raw)
            if val > 0:
                return val
        except ValueError:
            pass
    return DEFAULT_ENRICH_MAX_PAGES


def _load_web_search_module() -> Any:
    """Import sibling `web_search.py` cleanly whether invoked via CLI or importlib."""
    existing = sys.modules.get("web_search")
    if existing is not None:
        return existing
    sibling = Path(__file__).resolve().parent / "web_search.py"
    spec = importlib.util.spec_from_file_location("web_search", sibling)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Could not locate web_search module at {sibling}")
    module = importlib.util.module_from_spec(spec)
    sys.modules["web_search"] = module
    spec.loader.exec_module(module)
    return module


def _call_llm_json(
    system_prompt: str,
    user_prompt: str,
    *,
    cfg: Optional[dict[str, Any]] = None,
) -> str:
    """Invoke BYOK model in strict tool-free JSON mode (with transient retries & ordered failover)."""
    import litellm  # type: ignore[import-untyped]

    resolved = cfg if cfg is not None else resolve_ai_config()

    def _run_candidate(
        model_name: str,
        api_key: Optional[str],
        api_base: Optional[str],
        max_retries: int,
    ) -> str:
        kwargs: dict[str, Any] = {
            "model": model_name,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "temperature": 0.2,
            "timeout": DEFAULT_LLM_TIMEOUT_SECONDS,
            "drop_params": True,
            "response_format": {"type": "json_object"},
        }
        if api_key:
            kwargs["api_key"] = api_key
        if api_base:
            kwargs["api_base"] = api_base

        def _invoke() -> str:
            response = litellm.completion(**kwargs)
            raw_content = response.choices[0].message.content
            if not raw_content:
                raise RuntimeError("LLM returned an empty response.")
            return str(raw_content)

        return _run_with_transient_retry(model_name, max_retries, _invoke)

    return _run_with_retry_and_failover(resolved, _run_candidate)


def _parse_query_plan(raw_response: str) -> EnrichQueryPlan:
    text = raw_response.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    try:
        return EnrichQueryPlan.model_validate_json(text)
    except ValidationError:
        repaired = _repair_llm_json(text)
        if repaired == text:
            raise
        return EnrichQueryPlan.model_validate_json(repaired)


def _extract_page_title_and_topic_summary(rel_path: str, raw_content: str) -> tuple[str, str]:
    meta, body, _failed, _hdr = _parse_frontmatter(raw_content)
    title = str(meta.get("title") or "").strip()
    if not title:
        for line in body.splitlines():
            m = re.match(r"^#\s+(.+)$", line.strip())
            if m:
                title = m.group(1).strip()
                break
    if not title:
        title = PurePosixPath(rel_path).stem.replace("-", " ").replace("_", " ").title()

    # Strip existing librarian callouts and dated journal citations to keep Pass 1 focused on public topics
    topic_lines: list[str] = []
    in_librarian_callout = False
    for line in body.splitlines():
        stripped = line.strip()
        if re.match(r"^>\s*\[!librarian\]", stripped, re.IGNORECASE):
            in_librarian_callout = True
            continue
        if in_librarian_callout:
            if stripped.startswith(">"):
                continue
            in_librarian_callout = False
        cleaned_line = re.sub(r"\[\[\d{4}-\d{2}-\d{2}\]\]", "", line)
        topic_lines.append(cleaned_line)

    summary_parts: list[str] = [f"Title: {title}"]
    if meta.get("type"):
        summary_parts.append(f"Type: {meta['type']}")
    if meta.get("tags"):
        summary_parts.append(f"Tags: {meta['tags']}")
    if meta.get("aliases"):
        summary_parts.append(f"Aliases: {meta['aliases']}")
    body_excerpt = "\n".join(topic_lines).strip()[:1600]
    if body_excerpt:
        summary_parts.append(f"Excerpt:\n{body_excerpt}")
    return title, "\n".join(summary_parts)


def plan_enrich_queries(
    rel_path: str,
    raw_content: str,
    *,
    cfg: dict[str, Any],
    instructions_block: str = "",
) -> EnrichQueryPlan:
    """Pass 1: Generate 1-3 concise, strictly impersonal public web search queries in JSON mode."""
    _title, topic_summary = _extract_page_title_and_topic_summary(rel_path, raw_content)

    system_prompt = (
        "You plan strictly impersonal web search queries for an Obsidian personal wiki.\n"
        "Respond ONLY with a valid JSON object matching:\n"
        '{"queries": ["query 1", "query 2"], "skip_reason": ""}\n'
        "Hard rules:\n"
        "- Return 1 to 3 short, focused public-knowledge web search queries about the concepts, "
        "books, tools, frameworks, or general topics in this page.\n"
        "- NEVER include private personal names, emails, addresses, private relationships, "
        "personal health details, or personal diary anecdotes in any query.\n"
        "- If the page contains no public topics worth web research, return an empty `queries` "
        "list and explain briefly in `skip_reason`.\n"
        "- Keep Hebrew terms in Hebrew and English terms in English when helpful."
        f"{instructions_block}"
    )
    user_prompt = f"Page path: {rel_path}\n\n{topic_summary}"
    raw_reply = _call_llm_json(system_prompt, user_prompt, cfg=cfg)
    return _parse_query_plan(raw_reply)


def _parse_enrich_annotation_output(raw_response: str) -> EnrichAnnotationOutput:
    text = raw_response.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    try:
        return EnrichAnnotationOutput.model_validate_json(text)
    except ValidationError:
        repaired = _repair_llm_json(text)
        if repaired == text:
            raise
        return EnrichAnnotationOutput.model_validate_json(repaired)


def _extract_urls_from_markdown(text: str) -> list[str]:
    urls: list[str] = []
    for match in _RAW_URL_RE.finditer(text):
        candidate = match.group(0)
        while candidate and candidate[-1] in ".,;:!?]}":
            candidate = candidate[:-1]
        while candidate.endswith(")") and candidate.count(")") > candidate.count("("):
            candidate = candidate[:-1]
        if candidate:
            urls.append(candidate)
    return urls


def validate_enrich_annotations(
    annotations: str,
    search_results: list[Any],
    ws_module: Any,
) -> Optional[str]:
    """Verify `annotations` has at least one `> [!librarian]` block and zero fabricated URLs."""
    cleaned = annotations.replace("\r\n", "\n").strip()
    if not cleaned:
        return None

    # Strip an accidental leading `## Librarian Annotations` heading before splicing
    lines = cleaned.split("\n")
    if lines and _LIBRARIAN_SECTION_HEADING_RE.match(lines[0]):
        cleaned = "\n".join(lines[1:]).strip()

    if not cleaned or not _LIBRARIAN_CALLOUT_RE.search(cleaned):
        return None

    allowed_urls = {
        ws_module._normalize_url(getattr(item, "url", ""))
        for item in search_results
        if ws_module._normalize_url(getattr(item, "url", ""))
    }
    for cited in _extract_urls_from_markdown(cleaned):
        norm = ws_module._normalize_url(cited)
        if not norm or norm not in allowed_urls:
            print(
                f"Warning: Rejecting Librarian annotation citing unverified URL: {cited!r}",
                file=sys.stderr,
            )
            return None

    return cleaned


def splice_librarian_annotations(
    raw_content: str,
    annotations: str,
    date_str: str,
) -> str:
    """Deterministically replace or append `## Librarian Annotations` without touching user prose."""
    normalized = raw_content.replace("\r\n", "\n")
    extracted = _extract_raw_frontmatter(normalized)
    if extracted is not None:
        header, body = extracted
        prefix = f"---\n{header}\n---\n"
    else:
        prefix = ""
        body = normalized

    body_lines = body.split("\n")
    in_fence = False
    section_start: Optional[int] = None
    section_end: Optional[int] = None

    for idx, line in enumerate(body_lines):
        if _FENCE_RE.match(line):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        if section_start is None:
            if _LIBRARIAN_SECTION_HEADING_RE.match(line):
                section_start = idx
        else:
            if re.match(r"^#{1,2}\s+", line):
                section_end = idx
                break

    new_section_lines = ["## Librarian Annotations", "", *annotations.strip().split("\n")]

    if section_start is not None:
        before = body_lines[:section_start]
        after = body_lines[section_end:] if section_end is not None else []
        while before and before[-1].strip() == "":
            before.pop()
        while after and after[0].strip() == "":
            after.pop(0)
        parts: list[str] = []
        if before:
            parts.append("\n".join(before))
        parts.append("\n".join(new_section_lines))
        if after:
            parts.append("\n".join(after))
        new_body = "\n\n".join(parts) + "\n"
    else:
        trimmed_body = body.rstrip("\n")
        if trimmed_body:
            new_body = f"{trimmed_body}\n\n" + "\n".join(new_section_lines) + "\n"
        else:
            new_body = "\n".join(new_section_lines) + "\n"

    # Preserve leading newline between frontmatter closing `---` and body if present
    if prefix and body.startswith("\n") and not new_body.startswith("\n"):
        new_body = "\n" + new_body

    return stamp_enriched_frontmatter(prefix + new_body, date_str)


def enrich_single_page(
    vault_root: Path,
    rel_path: str,
    raw_content: str,
    *,
    cfg: dict[str, Any],
    schema_text: str,
    enrich_skill_text: str,
    today_str: str,
    search_fn: Optional[Callable[[list[str]], list[Any]]] = None,
    instructions_block: Optional[str] = None,
) -> Optional[WikiFileUpdate]:
    """Run the 2-step tool-free enrich pipeline for a single eligible public wiki page."""
    validate_wiki_output_path(vault_root, rel_path)
    resolved_instructions = (
        instructions_block
        if instructions_block is not None
        else _load_user_instructions_block(vault_root)
    )
    plan = plan_enrich_queries(
        rel_path, raw_content, cfg=cfg, instructions_block=resolved_instructions
    )
    if not plan.queries:
        return None

    ws = _load_web_search_module()
    results = search_fn(plan.queries) if search_fn is not None else ws.search_queries(plan.queries)
    if not results:
        return None

    formatted_results = ws.format_search_results_for_prompt(results)
    system_prompt = (
        "You are the Endeavor AI Librarian writing substantive, document-specific `> [!librarian]` "
        "prose annotations for a single public Obsidian wiki page.\n"
        "Respond ONLY with a valid JSON object matching this exact schema:\n"
        '{"annotations": "> [!librarian] Contextual Title\\n> Substantive 2-5 sentence prose citing [Source](https://...).", '
        '"summary": "short one-line summary", "skip_reason": ""}\n'
        "Hard rules:\n"
        "- Return ONLY the new `> [!librarian] ...` callout block(s) in `annotations` — do NOT echo back the user's original page or frontmatter.\n"
        "- Write meaningful, document-specific 2-5 sentence prose inside `> [!librarian] <Short Contextual Title>` callout(s) — NEVER bare link lists.\n"
        "- Cite ONLY exact URLs that appear verbatim in `=== WEB SEARCH RESULTS ===`; never invent or alter URLs.\n"
        "- Match the page's natural language (English, Hebrew, or bilingual).\n"
        "- If the search results add no meaningful value to this page, return `annotations: \"\"` and explain in `skip_reason`.\n\n"
        f"=== VAULT CONSTITUTION (wiki/SCHEMA.md) ===\n{schema_text}\n\n"
        f"=== ACTIVE SKILL (wiki/skills/enrich.md) ===\n{enrich_skill_text}\n"
        f"{resolved_instructions}"
    )
    user_prompt = (
        f"=== TARGET PAGE: {rel_path} ===\n{raw_content}\n\n"
        f"=== QUERIES RUN ===\n{json.dumps(plan.queries, ensure_ascii=False)}\n\n"
        f"=== WEB SEARCH RESULTS ===\n{formatted_results}"
    )
    raw_reply = _call_llm_json(system_prompt, user_prompt, cfg=cfg)
    parsed = _parse_enrich_annotation_output(raw_reply)

    verified_annotations = validate_enrich_annotations(parsed.annotations, results, ws)
    if verified_annotations is None:
        return None

    spliced_content = splice_librarian_annotations(
        raw_content, verified_annotations, today_str
    )
    return WikiFileUpdate(
        path=rel_path,
        content=spliced_content,
        summary=parsed.summary or f"Enriched {rel_path} with web-grounded Librarian annotations",
    )


def run_enrich_mode(
    vault_root: Path,
    *,
    cfg: dict[str, Any],
    max_pages: int = DEFAULT_ENRICH_MAX_PAGES,
    force_enrich: bool = False,
    dry_run: bool = False,
    search_fn: Optional[Callable[[list[str]], list[Any]]] = None,
) -> list[str]:
    """Enrich up to `max_pages` eligible public wiki pages using Python-side free web search."""
    candidates = select_enrich_candidates(
        vault_root, max_pages=max_pages, force_enrich=force_enrich
    )
    if not candidates:
        print("No eligible public wiki pages to enrich.")
        return []

    schema_text = _read_text_if_exists(vault_root / "wiki" / "SCHEMA.md")
    enrich_skill_text = _read_text_if_exists(vault_root / "wiki" / "skills" / "enrich.md")
    instructions_block = _load_user_instructions_block(vault_root)
    today_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    updates: list[WikiFileUpdate] = []
    for rel_path, page_path in candidates:
        raw_content = page_path.read_text(encoding="utf-8")
        try:
            updated = enrich_single_page(
                vault_root,
                rel_path,
                raw_content,
                cfg=cfg,
                schema_text=schema_text,
                enrich_skill_text=enrich_skill_text,
                today_str=today_str,
                search_fn=search_fn,
                instructions_block=instructions_block,
            )
            if updated is not None:
                updates.append(updated)
        except Exception as exc:
            status_code = _get_status_code(exc)
            exc_name = type(exc).__name__
            if (
                _is_unsafe_path_error(exc)
                or status_code in (401, 403)
                or exc_name in ("AuthenticationError", "PermissionDeniedError")
            ):
                raise
            if status_code == 429 or exc_name == "RateLimitError":
                if updates:
                    print(
                        f"Warning: Rate limited (429) on '{rel_path}'; "
                        f"stopping batch early and saving {len(updates)} completed page(s).",
                        file=sys.stderr,
                    )
                    break
                raise
            print(
                f"Warning: Skipping enrichment for '{rel_path}' due to error: {exc}",
                file=sys.stderr,
            )

    if not updates:
        print("No wiki pages received new Librarian annotations.")
        return []

    combined = WikiCompileOutput(
        updates=updates,
        log_entry=f"Enriched {len(updates)} public wiki page(s) with web-grounded Librarian annotations",
    )
    return apply_updates(vault_root, combined, mode="enrich", dry_run=dry_run)


def _load_endeavor_client_module() -> Any:
    """Import sibling `endeavor_client.py` cleanly whether invoked via CLI or importlib."""
    existing = sys.modules.get("endeavor_client")
    if existing is not None:
        return existing
    sibling = Path(__file__).resolve().parent / "endeavor_client.py"
    spec = importlib.util.spec_from_file_location("endeavor_client", sibling)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Could not locate endeavor_client module at {sibling}")
    module = importlib.util.module_from_spec(spec)
    sys.modules["endeavor_client"] = module
    spec.loader.exec_module(module)
    return module


def _strip_json_fences(raw_response: str) -> str:
    text = raw_response.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    return text


def parse_actions_output(
    raw_response: str,
    *,
    drop_invalid_actions: bool = False,
) -> AgentActionsOutput:
    text = _strip_json_fences(raw_response)
    try:
        return AgentActionsOutput.model_validate_json(text)
    except ValidationError:
        repaired = _repair_llm_json(text)
        if repaired != text:
            try:
                return AgentActionsOutput.model_validate_json(repaired)
            except ValidationError:
                if not drop_invalid_actions:
                    raise
                text = repaired
        elif not drop_invalid_actions:
            raise

        # Resilient per-action filtering so one malformed LLM action does not drop the entire batch
        raw_obj = json.loads(text)
        if not isinstance(raw_obj, dict):
            raise
        raw_actions = raw_obj.get("actions")
        if not isinstance(raw_actions, list):
            return AgentActionsOutput.model_validate(raw_obj)
        valid_actions: list[AgentActionPlanItem] = []
        for idx, raw_item in enumerate(raw_actions):
            if len(valid_actions) >= 15:
                break
            try:
                valid_actions.append(AgentActionPlanItem.model_validate(raw_item))
            except ValidationError as item_exc:
                print(
                    f"Warning: Dropping invalid planned action at index {idx}: {item_exc}",
                    file=sys.stderr,
                )
        return AgentActionsOutput(
            actions=valid_actions,
            log_entry=_none_to_empty_str(raw_obj.get("log_entry")),
            notes=_none_to_empty_str(raw_obj.get("notes")),
        )


def parse_missions_output(raw_response: str) -> MissionCadenceOutput:
    text = _strip_json_fences(raw_response)
    try:
        return MissionCadenceOutput.model_validate_json(text)
    except ValidationError:
        repaired = _repair_llm_json(text)
        if repaired == text:
            raise
        return MissionCadenceOutput.model_validate_json(repaired)


def resolve_mission_cadences(
    cadence_arg: Literal["auto", "daily", "weekly", "monthly"],
    tz_name: Optional[str],
    *,
    now_utc: Optional[datetime] = None,
) -> list[tuple[Literal["daily", "weekly", "monthly"], str]]:
    """Resolve due mission `(cadence, period)` pairs in the user's local timezone.

    In `auto` mode:
      - `daily` runs every day (`YYYY-MM-DD`)
      - `weekly` runs specifically on Shabbat (Saturday, `weekday() == 5`, `shabbat-YYYY-MM-DD`)
      - `monthly` runs on the 1st of the month (`YYYY-MM`)
    """
    utc_now = now_utc if now_utc is not None else datetime.now(timezone.utc)
    if utc_now.tzinfo is None:
        utc_now = utc_now.replace(tzinfo=timezone.utc)
    try:
        tz: Any = ZoneInfo((tz_name or "UTC").strip() or "UTC")
    except (ZoneInfoNotFoundError, KeyError, ValueError):
        tz = timezone.utc

    local_dt = utc_now.astimezone(tz)
    local_day = local_dt.date()

    daily_period = local_day.isoformat()
    days_since_shabbat = (local_day.weekday() - 5) % 7
    shabbat_anchor = local_day - timedelta(days=days_since_shabbat)
    weekly_period = f"shabbat-{shabbat_anchor.isoformat()}"
    monthly_period = local_day.strftime("%Y-%m")

    if cadence_arg == "daily":
        return [("daily", daily_period)]
    if cadence_arg == "weekly":
        return [("weekly", weekly_period)]
    if cadence_arg == "monthly":
        return [("monthly", monthly_period)]

    due: list[tuple[Literal["daily", "weekly", "monthly"], str]] = [
        ("daily", daily_period)
    ]
    if local_day.weekday() == 5:  # Saturday (Shabbat)
        due.append(("weekly", weekly_period))
    if local_day.day == 1:
        due.append(("monthly", monthly_period))
    return due


def _load_mission_docs(vault_root: Path) -> dict[str, str]:
    missions_dir = vault_root / "wiki" / "missions"
    docs: dict[str, str] = {}
    if not missions_dir.is_dir():
        return docs
    for p in sorted(missions_dir.glob("*.md")):
        if p.is_file():
            rel = p.relative_to(vault_root).as_posix()
            docs[rel] = p.read_text(encoding="utf-8")
    return docs


def run_actions_mode(
    vault_root: Path,
    *,
    cfg: dict[str, Any],
    client: Any,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Inspect vault + Endeavor `/api/agent/context` and submit validated task/calendar actions."""
    context = client.get_context()
    schema_text = _read_text_if_exists(vault_root / "wiki" / "SCHEMA.md")
    skill_text = _read_text_if_exists(vault_root / "wiki" / "skills" / "actions.md")
    instructions_block = _load_user_instructions_block(vault_root)
    wiki_context = _load_existing_wiki_context(vault_root, "actions")
    today_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    system_prompt = (
        "You are the Endeavor AI Librarian analyzing the user's Obsidian wiki vault and live "
        "Endeavor tasks/calendar state to propose high-signal task or calendar actions.\n"
        "Respond ONLY with a valid JSON object matching this exact schema:\n"
        '{"actions": [{"type": "todo_create|todo_update|todo_delete|calendar_create|calendar_update|calendar_delete", '
        '"reason": "concise reason citing [[wiki/...]]", ...fields}], '
        '"log_entry": "one-line summary", "notes": ""}\n'
        "Hard rules:\n"
        "- Emit at most 15 actions and avoid duplicating existing todos, events, or pending_proposals.\n"
        "- If nothing genuinely actionable is needed, return `\"actions\": []`.\n"
        "- Preserve Hebrew and English naturally; skip anything `#no-wiki`.\n"
        f"- Today's UTC date is {today_str}.\n\n"
        f"=== VAULT CONSTITUTION (wiki/SCHEMA.md) ===\n{schema_text}\n\n"
        f"=== ACTIVE SKILL (wiki/skills/actions.md) ===\n{skill_text}\n"
        f"{instructions_block}"
    )

    user_parts = [
        "=== LIVE ENDEAVOR CONTEXT (/api/agent/context) ===",
        json.dumps(context, ensure_ascii=False, indent=2),
        "=== EXISTING WIKI FILES ===",
    ]
    for rel, content in wiki_context.items():
        if rel in ("wiki/SCHEMA.md", "wiki/vault.json"):
            continue
        user_parts.append(f"--- FILE: {rel} ---\n{content}")

    raw_reply = _call_llm_json(system_prompt, "\n\n".join(user_parts), cfg=cfg)
    parsed = parse_actions_output(raw_reply, drop_invalid_actions=True)

    action_payloads = [
        item.model_dump(mode="json", exclude_none=True) for item in parsed.actions
    ]
    if not action_payloads:
        summary = parsed.log_entry.strip() or "No new task or calendar actions needed"
        if not dry_run:
            append_log_entry(vault_root, "actions", summary, [])
        return {"applied": 0, "pending": 0, "failed": 0, "submitted": 0}

    if dry_run:
        return {
            "applied": 0,
            "pending": 0,
            "failed": 0,
            "submitted": len(action_payloads),
            "planned_actions": action_payloads,
        }

    api_result = client.submit_actions(action_payloads)
    applied = int(api_result.get("applied", 0))
    pending = int(api_result.get("pending", 0))
    failed = int(api_result.get("failed", 0))
    headline = (
        parsed.log_entry.strip()
        or f"Submitted {len(action_payloads)} action(s) to Endeavor"
    )
    append_log_entry(
        vault_root,
        "actions",
        f"{headline} (applied={applied}, queued={pending}, failed={failed})",
        [],
    )
    return {
        "applied": applied,
        "pending": pending,
        "failed": failed,
        "submitted": len(action_payloads),
        "api_result": api_result,
    }


def run_missions_mode(
    vault_root: Path,
    *,
    cfg: dict[str, Any],
    client: Any,
    cadence: Literal["auto", "daily", "weekly", "monthly"] = "auto",
    dry_run: bool = False,
    now_utc: Optional[datetime] = None,
) -> list[str]:
    """Generate due Daily/Weekly(Shabbat)/Monthly routine missions, push to Endeavor, and update `wiki/missions/`."""
    context = client.get_context()
    tz_name = str(context.get("timezone") or "UTC")
    due_cadences = resolve_mission_cadences(cadence, tz_name, now_utc=now_utc)

    schema_text = _read_text_if_exists(vault_root / "wiki" / "SCHEMA.md")
    skill_text = _read_text_if_exists(vault_root / "wiki" / "skills" / "missions.md")
    instructions_block = _load_user_instructions_block(vault_root)
    wiki_context = _load_existing_wiki_context(vault_root, "missions")

    all_written: list[str] = []
    missions_ctx = context.get("missions") if isinstance(context.get("missions"), dict) else {}
    for target_cadence, period in due_cadences:
        existing_bucket = missions_ctx.get(target_cadence)
        if (
            isinstance(existing_bucket, dict)
            and existing_bucket.get("mission_period") == period
            and int(existing_bucket.get("total_tasks") or 0) > 0
        ):
            print(
                f"Skipping {target_cadence} missions for {period}: already active in Endeavor.",
                file=sys.stderr,
            )
            continue

        mission_docs = _load_mission_docs(vault_root)
        system_prompt = (
            "You are the Endeavor AI Librarian planning achievable routine missions and "
            "updating readable mission tracker pages inside `wiki/missions/`.\n"
            "Respond ONLY with a valid JSON object matching this exact schema:\n"
            '{"missions": [{"title": "...", "reason": "concise reason citing [[wiki/...]]", "due_date": "YYYY-MM-DD or null"}], '
            '"vault_updates": [{"path": "wiki/missions/...", "content": "...", "summary": "..."}], '
            '"log_entry": "one-line summary", "notes": ""}\n'
            "Hard rules:\n"
            f"- Target cadence: `{target_cadence}`, period: `{period}`, user timezone: `{tz_name}`.\n"
            "- Daily: 3-5 missions. Weekly (Shabbat): 3-5 missions. Monthly: 2-4 missions.\n"
            "- Every path in `vault_updates` MUST be strictly inside `wiki/missions/` and end with `.md`.\n"
            "- Never write to `wiki/SCHEMA.md`, `wiki/INSTRUCTIONS.md`, `wiki/log.md`, `wiki/skills/*`, or outside `wiki/missions/`.\n"
            "- Preserve Hebrew and English naturally; skip `#no-wiki` content.\n\n"
            f"=== VAULT CONSTITUTION (wiki/SCHEMA.md) ===\n{schema_text}\n\n"
            f"=== ACTIVE SKILL (wiki/skills/missions.md) ===\n{skill_text}\n"
            f"{instructions_block}"
        )

        user_parts = [
            f"Target Cadence: {target_cadence} | Period: {period}",
            "=== LIVE ENDEAVOR CONTEXT (/api/agent/context) ===",
            json.dumps(context, ensure_ascii=False, indent=2),
            "=== CURRENT MISSION TRACKING DOCS (wiki/missions/) ===",
        ]
        for rel, content in mission_docs.items():
            user_parts.append(f"--- FILE: {rel} ---\n{content}")
        user_parts.append("=== VAULT CONTEXT ===")
        for rel, content in wiki_context.items():
            if rel in ("wiki/SCHEMA.md", "wiki/vault.json") or rel.startswith("wiki/missions/"):
                continue
            user_parts.append(f"--- FILE: {rel} ---\n{content}")

        raw_reply = _call_llm_json(system_prompt, "\n\n".join(user_parts), cfg=cfg)
        parsed = parse_missions_output(raw_reply)

        # Upfront path validation strictly inside wiki/missions/
        for upd in parsed.vault_updates:
            validate_wiki_output_path(vault_root, upd.path)

        mission_items = [
            item.model_dump(mode="json", exclude_none=True) for item in parsed.missions
        ]
        pushed_summary = ""
        if mission_items and not dry_run:
            push_res = client.push_missions(
                target_cadence,
                period,
                mission_items,
                replace_previous=True,
            )
            if push_res.get("skipped_existing"):
                print(
                    f"Skipping wiki/missions/ update for {target_cadence} ({period}): "
                    "period already active in Endeavor.",
                    file=sys.stderr,
                )
                continue
            pushed_summary = (
                f" (pushed {push_res.get('created_count', len(mission_items))}, "
                f"rotated {push_res.get('rotated_count', 0)})"
            )

        headline = (
            parsed.log_entry.strip()
            or f"Planned {len(mission_items)} {target_cadence} mission(s) for {period}"
        ) + pushed_summary

        compile_out = WikiCompileOutput(
            updates=parsed.vault_updates,
            log_entry=headline,
        )
        written = apply_updates(
            vault_root, compile_out, mode="missions", dry_run=dry_run
        )
        all_written.extend(written)

    return all_written


def main(argv: Optional[list[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Compile raw Endeavor journal entries into an Obsidian-compatible wiki."
    )
    parser.add_argument(
        "--mode",
        choices=("ingest", "enrich", "lint", "synthesize", "actions", "missions"),
        default="ingest",
        help="Librarian skill to run (default: ingest).",
    )
    parser.add_argument(
        "--cadence",
        choices=("auto", "daily", "weekly", "monthly"),
        default="auto",
        help="Mission cadence for `--mode missions` (default: auto).",
    )
    parser.add_argument(
        "--source-dir",
        type=Path,
        default=None,
        help="Directory containing journal/ or raw Markdown source files.",
    )
    parser.add_argument(
        "--vault-dir",
        type=Path,
        default=Path("."),
        help="Root directory of the wiki vault repository (default: current directory).",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Validate and print planned updates without writing files.",
    )
    parser.add_argument(
        "--force-enrich",
        action="store_true",
        help="Re-enrich eligible public pages even if `enriched` >= `updated`.",
    )
    parser.add_argument(
        "--max-pages",
        type=int,
        default=None,
        help="Maximum number of pages to enrich in `--mode enrich` (default: ENRICH_MAX_PAGES or 5).",
    )
    args = parser.parse_args(argv)

    vault_root = args.vault_dir.resolve()
    cfg = resolve_ai_config()

    if args.mode in ("actions", "missions"):
        ec = _load_endeavor_client_module()
        client = ec.EndeavorClient.from_env()
        if client is None:
            print(
                f"Skipping --mode {args.mode}: ENDEAVOR_API_URL or ENDEAVOR_AGENT_KEY is not configured."
            )
            return 0
        if args.mode == "actions":
            summary = run_actions_mode(
                vault_root, cfg=cfg, client=client, dry_run=args.dry_run
            )
            print(
                f"Actions run complete: submitted={summary['submitted']}, "
                f"applied={summary['applied']}, pending={summary['pending']}, failed={summary['failed']}."
            )
            return 0
        written = run_missions_mode(
            vault_root,
            cfg=cfg,
            client=client,
            cadence=args.cadence,
            dry_run=args.dry_run,
        )
        action_word = "Would write" if args.dry_run else "Wrote"
        print(f"{action_word} {len(written)} wiki file(s): {', '.join(written) or '(none)'}")
        return 0

    if args.mode == "enrich":
        max_pages = _resolve_enrich_max_pages(args.max_pages)
        written = run_enrich_mode(
            vault_root,
            cfg=cfg,
            max_pages=max_pages,
            force_enrich=args.force_enrich,
            dry_run=args.dry_run,
        )
        action_word = "Would write" if args.dry_run else "Wrote"
        print(f"{action_word} {len(written)} wiki file(s): {', '.join(written) or '(none)'}")
        return 0

    if args.source_dir is not None:
        source_dir = args.source_dir.resolve()
    elif (vault_root / "journal").is_dir():
        source_dir = vault_root / "journal"
    else:
        source_dir = vault_root / "raw"

    state = load_state(vault_root)
    last_sha = state.get("last_source_sha") if args.mode == "ingest" else None
    source_files, current_sha = discover_source_files(source_dir, last_sha)

    source_docs: dict[str, str] = {}
    for file_path in source_files:
        raw_text = file_path.read_text(encoding="utf-8")
        sanitized = strip_no_wiki(raw_text)
        if sanitized is not None:
            try:
                label = file_path.relative_to(source_dir).as_posix()
            except ValueError:
                label = file_path.name
            source_docs[label] = sanitized

    if args.mode == "ingest" and not source_docs:
        print("No new or eligible journal entries to ingest (after #no-wiki filtering).")
        if current_sha and current_sha != state.get("last_source_sha") and not args.dry_run:
            state["last_source_sha"] = current_sha
            state["last_run_at"] = datetime.now(timezone.utc).isoformat()
            save_state(vault_root, state)
        return 0

    web_search_enabled = bool(cfg["enable_web_search"])
    system_prompt, user_prompt = _build_prompt(
        vault_root,
        args.mode,
        source_docs,
        enable_web_search=web_search_enabled,
    )
    fallback_system_prompt = (
        _build_prompt(
            vault_root,
            args.mode,
            source_docs,
            enable_web_search=False,
        )[0]
        if web_search_enabled
        else None
    )
    output = call_llm(
        system_prompt,
        user_prompt,
        cfg=cfg,
        fallback_system_prompt=fallback_system_prompt,
    )
    written = apply_updates(vault_root, output, mode=args.mode, dry_run=args.dry_run)

    if args.mode == "ingest" and current_sha and not args.dry_run:
        state["last_source_sha"] = current_sha
        state["last_run_at"] = datetime.now(timezone.utc).isoformat()
        save_state(vault_root, state)

    action_word = "Would write" if args.dry_run else "Wrote"
    print(f"{action_word} {len(written)} wiki file(s): {', '.join(written) or '(none)'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
