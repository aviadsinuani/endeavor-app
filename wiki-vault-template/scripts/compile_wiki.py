#!/usr/bin/env python3
"""Provider-agnostic BYOK AI Librarian for Endeavor Obsidian-compatible Wiki Vaults.

Uses litellm + pydantic + python-frontmatter so any user can plug in Gemini, OpenAI,
Anthropic, OpenRouter, or a custom OpenAI-compatible endpoint via environment variables:
  - AI_MODEL          (default: gemini/gemini-2.5-flash)
  - AI_API_KEY        (falls back to GEMINI_API_KEY / OPENAI_API_KEY / ANTHROPIC_API_KEY / OPENROUTER_API_KEY)
  - AI_API_BASE       (optional custom endpoint base URL)
  - ENABLE_WEB_SEARCH (optional: 'true'/'1'/'yes' to enable live web search grounding; default: false)
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys
from typing import Any, Literal, Optional

from pydantic import BaseModel, Field, ValidationError, field_validator

try:
    import frontmatter as fm_lib  # type: ignore[import-untyped]
except ImportError:  # pragma: no cover - optional when unit-testing helpers outside vault venv
    fm_lib = None

DEFAULT_AI_MODEL = "gemini/gemini-2.5-flash"
DEFAULT_MAX_CONTEXT_CHARS = 120_000
STATE_REL_PATH = Path("wiki") / ".state.json"

_FENCE_RE = re.compile(r"^[ \t]*(`{3,}|~{3,})")
_INLINE_CODE_RE = re.compile(r"`+[^`]*`+")
_HEADING_RE = re.compile(r"^(#{1,6})\s+")
_NO_WIKI_TAG_RE = re.compile(r"(?<!\w)#no-wiki\b", re.IGNORECASE)
_FRONTMATTER_NO_WIKI_RE = re.compile(r"\bno[-_]wiki\b", re.IGNORECASE)
_WINDOWS_DRIVE_RE = re.compile(r"^[A-Za-z]:")

_PROTECTED_WIKI_PATHS = frozenset(
    {
        "wiki/schema.md",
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


class WikiFileUpdate(BaseModel):
    path: str = Field(min_length=6, max_length=260)
    content: str = Field(min_length=1)
    summary: str = Field(default="", max_length=300)

    @field_validator("path")
    @classmethod
    def _validate_path(cls, value: str) -> str:
        return normalize_and_check_rel_path(value)


class WikiCompileOutput(BaseModel):
    updates: list[WikiFileUpdate] = Field(default_factory=list)
    log_entry: str = Field(default="", max_length=1000)
    notes: str = Field(default="", max_length=2000)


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


def resolve_ai_config(env: Optional[dict[str, str]] = None) -> dict[str, Any]:
    """Resolve BYOK AI model, API key, optional custom base URL, and web search flag from environment."""
    source = env if env is not None else os.environ
    model = (source.get("AI_MODEL") or DEFAULT_AI_MODEL).strip() or DEFAULT_AI_MODEL
    api_base = (source.get("AI_API_BASE") or "").strip() or None
    enable_web_search = _parse_bool_env(source.get("ENABLE_WEB_SEARCH"), default=False)

    api_key = (source.get("AI_API_KEY") or "").strip() or None
    if not api_key:
        lower_model = model.lower()
        ordered_fallbacks: list[str] = []
        if lower_model.startswith(("gemini/", "google/")):
            ordered_fallbacks.append("GEMINI_API_KEY")
        elif lower_model.startswith("openai/"):
            ordered_fallbacks.append("OPENAI_API_KEY")
        elif lower_model.startswith("anthropic/"):
            ordered_fallbacks.append("ANTHROPIC_API_KEY")
        elif lower_model.startswith("openrouter/"):
            ordered_fallbacks.append("OPENROUTER_API_KEY")

        for fallback_name in (
            *ordered_fallbacks,
            "GEMINI_API_KEY",
            "OPENAI_API_KEY",
            "ANTHROPIC_API_KEY",
            "OPENROUTER_API_KEY",
        ):
            candidate = (source.get(fallback_name) or "").strip()
            if candidate:
                api_key = candidate
                break

    return {
        "model": model,
        "api_key": api_key,
        "api_base": api_base,
        "enable_web_search": enable_web_search,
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
            or rel.lower() == "wiki/schema.md"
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
        "- NEVER write to `wiki/SCHEMA.md`, `wiki/log.md`, `wiki/skills/*`, `wiki/.state.json`, or anything outside `wiki/`. Record your run summary ONLY in the `log_entry` JSON field.\n"
        "- Preserve Hebrew and English naturally; never force-translate names or quotes.\n"
        "- Skip anything related to `#no-wiki`.\n"
        "- Strictly separate user-sourced journal facts (cited with `[[YYYY-MM-DD]]`) from Librarian external knowledge, which MUST live inside `> [!librarian] Librarian Annotation` callouts (public topics only; never fabricate personal facts).\n"
        f"{web_search_status_line}\n"
        f"- Today's UTC date is {today_str}.\n\n"
        f"=== VAULT CONSTITUTION (wiki/SCHEMA.md) ===\n{schema_text}\n\n"
        f"=== ACTIVE SKILL (wiki/skills/{mode}.md) ===\n{skill_text}\n"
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


def _repair_llm_json(text: str) -> str:
    """Repair common LLM JSON glitches (invalid backslash escapes, raw newlines in strings,
    or surrounding prose) without altering valid JSON strings."""
    first_brace = text.find("{")
    last_brace = text.rfind("}")
    if first_brace != -1 and last_brace > first_brace:
        text = text[first_brace : last_brace + 1]

    out: list[str] = []
    in_str = False
    i = 0
    n = len(text)
    while i < n:
        ch = text[i]
        if not in_str:
            out.append(ch)
            if ch == '"':
                in_str = True
            i += 1
            continue

        if ch == '"':
            out.append(ch)
            in_str = False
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


def _is_non_retryable_provider_error(exc: Exception) -> bool:
    status_code = getattr(exc, "status_code", None)
    return isinstance(status_code, int) and status_code in (401, 403, 429)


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
    """Invoke the configured BYOK model through litellm (with optional web search grounding)."""
    import litellm  # type: ignore[import-untyped]

    resolved = cfg if cfg is not None else resolve_ai_config()
    if not resolved["api_key"] and not resolved["api_base"]:
        raise RuntimeError(
            "No AI API key configured. Set AI_API_KEY (or GEMINI_API_KEY / OPENAI_API_KEY / "
            "ANTHROPIC_API_KEY / OPENROUTER_API_KEY) in your environment or GitHub Secrets."
        )

    model_name = str(resolved["model"])
    base_kwargs: dict[str, Any] = {
        "model": model_name,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        "temperature": 0.2,
        "drop_params": True,
    }
    if resolved["api_key"]:
        base_kwargs["api_key"] = resolved["api_key"]
    if resolved["api_base"]:
        base_kwargs["api_base"] = resolved["api_base"]

    enable_web_search = bool(resolved.get("enable_web_search"))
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
            response = litellm.completion(**search_kwargs)
            return _extract_and_parse_response(response)
        except Exception as exc:
            if _is_unsafe_path_error(exc) or _is_non_retryable_provider_error(exc):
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
            response = litellm.completion(**fallback_kwargs)
            return _extract_and_parse_response(response)

    standard_kwargs = dict(base_kwargs)
    standard_kwargs["response_format"] = {"type": "json_object"}
    response = litellm.completion(**standard_kwargs)
    return _extract_and_parse_response(response)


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


def main(argv: Optional[list[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Compile raw Endeavor journal entries into an Obsidian-compatible wiki."
    )
    parser.add_argument(
        "--mode",
        choices=("ingest", "lint", "synthesize"),
        default="ingest",
        help="Librarian skill to run (default: ingest).",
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
    args = parser.parse_args(argv)

    vault_root = args.vault_dir.resolve()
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

    cfg = resolve_ai_config()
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
