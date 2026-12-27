#!/usr/bin/env python3
"""Free, zero-credit-card Python web search helper for the Endeavor Wiki Librarian.

Supports `WEB_SEARCH_BACKEND` (`auto` | `tavily` | `ddgs` | `wikipedia`, default `auto`):
  1. Tavily Free Tier (1,000 free searches/month, no credit card) when `TAVILY_API_KEY` is set.
  2. Free keyless fallback: `ddgs` (live web snippets) + Wikipedia REST Summary API
     (`en.wikipedia.org`, plus `he.wikipedia.org` whenever Hebrew characters appear).

Designed to feed clean, deduplicated, length-bounded paragraph excerpts to free BYOK models
such as `gemini/gemini-3.5-flash-lite` in strict JSON mode without needing paid native tools.
"""

from __future__ import annotations

from dataclasses import dataclass
import os
import re
import sys
import time
from typing import Any, Optional
from urllib.parse import quote, urlsplit, urlunsplit

import requests

DEFAULT_TIMEOUT_SECONDS = 10.0
DEFAULT_MAX_RESULTS = 4
DEFAULT_MAX_SNIPPET_CHARS = 700
DEFAULT_POLITE_DELAY_SECONDS = 0.25

TAVILY_SEARCH_URL = "https://api.tavily.com/search"
WIKIPEDIA_USER_AGENT = "Endeavor-Wiki-Librarian/1.0 (https://github.com/endeavor-app)"

_HEBREW_RE = re.compile(r"[\u0590-\u05FF]")
_WHITESPACE_RE = re.compile(r"\s+")
_VALID_BACKENDS = frozenset({"auto", "tavily", "ddgs", "wikipedia"})


@dataclass(frozen=True)
class SearchResult:
    title: str
    url: str
    snippet: str
    source: str


def contains_hebrew(text: str) -> bool:
    return bool(_HEBREW_RE.search(text))


def _truncate_snippet(text: str, max_chars: int = DEFAULT_MAX_SNIPPET_CHARS) -> str:
    cleaned = _WHITESPACE_RE.sub(" ", (text or "").strip())
    if len(cleaned) <= max_chars:
        return cleaned
    clipped = cleaned[: max(1, max_chars - 1)].rsplit(" ", 1)[0].rstrip(" ,;:")
    return (clipped or cleaned[: max(1, max_chars - 1)]) + "…"


def _normalize_url(url: str) -> str:
    raw = (url or "").strip()
    if not raw:
        return ""
    try:
        parsed = urlsplit(raw)
    except ValueError:
        return raw.rstrip("/")
    if parsed.scheme.lower() not in ("http", "https") or not parsed.netloc:
        return ""
    path = parsed.path.rstrip("/") or "/"
    return urlunsplit((parsed.scheme.lower(), parsed.netloc.lower(), path, parsed.query, ""))


def deduplicate_results(
    results: list[SearchResult],
    *,
    max_snippet_chars: int = DEFAULT_MAX_SNIPPET_CHARS,
    limit: Optional[int] = None,
) -> list[SearchResult]:
    seen: set[str] = set()
    cleaned: list[SearchResult] = []
    for item in results:
        norm = _normalize_url(item.url)
        if not norm or norm in seen:
            continue
        snippet = _truncate_snippet(item.snippet, max_chars=max_snippet_chars)
        title = _WHITESPACE_RE.sub(" ", (item.title or "").strip()) or norm
        if not snippet:
            continue
        seen.add(norm)
        cleaned.append(
            SearchResult(
                title=title[:180],
                url=item.url.strip(),
                snippet=snippet,
                source=item.source,
            )
        )
        if limit is not None and len(cleaned) >= limit:
            break
    return cleaned


def search_tavily(
    query: str,
    api_key: str,
    *,
    max_results: int = DEFAULT_MAX_RESULTS,
    timeout: float = DEFAULT_TIMEOUT_SECONDS,
) -> list[SearchResult]:
    """Search via Tavily Free Tier REST API (`search_depth="basic"`)."""
    if not query.strip() or not api_key.strip():
        return []

    resp = requests.post(
        TAVILY_SEARCH_URL,
        headers={
            "Authorization": f"Bearer {api_key.strip()}",
            "Content-Type": "application/json",
        },
        json={
            "query": query.strip(),
            "search_depth": "basic",
            "max_results": max(1, min(int(max_results), 8)),
            "include_answer": False,
            "include_raw_content": False,
        },
        timeout=timeout,
    )
    resp.raise_for_status()
    payload = resp.json()
    raw_items = payload.get("results") if isinstance(payload, dict) else None
    if not isinstance(raw_items, list):
        return []

    results: list[SearchResult] = []
    for item in raw_items:
        if not isinstance(item, dict):
            continue
        url = str(item.get("url") or "").strip()
        title = str(item.get("title") or "").strip()
        content = str(item.get("content") or item.get("snippet") or "").strip()
        if url and content:
            results.append(
                SearchResult(
                    title=title or url,
                    url=url,
                    snippet=content,
                    source="tavily",
                )
            )
    return results


def _create_ddgs_client(timeout: float) -> Any:
    from ddgs import DDGS  # type: ignore[import-untyped]

    try:
        return DDGS(timeout=int(max(1, round(timeout))))
    except TypeError:
        return DDGS()


def search_ddgs(
    query: str,
    *,
    max_results: int = DEFAULT_MAX_RESULTS,
    timeout: float = DEFAULT_TIMEOUT_SECONDS,
) -> list[SearchResult]:
    """Keyless live web search via `ddgs`."""
    if not query.strip():
        return []

    client = _create_ddgs_client(timeout)
    raw_items = client.text(query.strip(), max_results=max(1, min(int(max_results), 8)))
    if not raw_items:
        return []

    results: list[SearchResult] = []
    for item in raw_items:
        if not isinstance(item, dict):
            continue
        url = str(item.get("href") or item.get("url") or "").strip()
        title = str(item.get("title") or "").strip()
        body = str(item.get("body") or item.get("snippet") or "").strip()
        if url and body:
            results.append(
                SearchResult(
                    title=title or url,
                    url=url,
                    snippet=body,
                    source="ddgs",
                )
            )
    return results


def _search_wikipedia_lang(
    query: str,
    lang: str,
    *,
    max_results: int = 2,
    timeout: float = DEFAULT_TIMEOUT_SECONDS,
) -> list[SearchResult]:
    headers = {"User-Agent": WIKIPEDIA_USER_AGENT, "Accept": "application/json"}
    search_url = f"https://{lang}.wikipedia.org/w/api.php"
    search_resp = requests.get(
        search_url,
        params={
            "action": "query",
            "list": "search",
            "srsearch": query.strip(),
            "srlimit": max(1, min(int(max_results), 4)),
            "format": "json",
            "utf8": 1,
        },
        headers=headers,
        timeout=timeout,
    )
    search_resp.raise_for_status()
    data = search_resp.json()
    hits = (
        data.get("query", {}).get("search", [])
        if isinstance(data, dict) and isinstance(data.get("query"), dict)
        else []
    )
    if not isinstance(hits, list):
        return []

    results: list[SearchResult] = []
    for hit in hits[:max_results]:
        if not isinstance(hit, dict):
            continue
        page_title = str(hit.get("title") or "").strip()
        if not page_title:
            continue
        encoded = quote(page_title.replace(" ", "_"), safe="")
        summary_url = f"https://{lang}.wikipedia.org/api/rest_v1/page/summary/{encoded}"
        try:
            sum_resp = requests.get(summary_url, headers=headers, timeout=timeout)
            if not sum_resp.ok:
                continue
            summary = sum_resp.json()
        except Exception:
            continue

        if not isinstance(summary, dict):
            continue
        extract = str(summary.get("extract") or "").strip()
        if not extract:
            continue
        content_urls = summary.get("content_urls")
        page_url = ""
        if isinstance(content_urls, dict) and isinstance(content_urls.get("desktop"), dict):
            page_url = str(content_urls["desktop"].get("page") or "").strip()
        if not page_url:
            page_url = f"https://{lang}.wikipedia.org/wiki/{encoded}"
        resolved_title = str(summary.get("title") or page_title).strip()
        results.append(
            SearchResult(
                title=f"{resolved_title} (Wikipedia {lang.upper()})",
                url=page_url,
                snippet=extract,
                source="wikipedia",
            )
        )
    return results


def search_wikipedia(
    query: str,
    *,
    max_results: int = 2,
    timeout: float = DEFAULT_TIMEOUT_SECONDS,
) -> list[SearchResult]:
    """Keyless Wikipedia REST Summary search (EN, plus HE whenever Hebrew text is present)."""
    if not query.strip():
        return []

    langs = ["he", "en"] if contains_hebrew(query) else ["en"]
    results: list[SearchResult] = []
    for lang in langs:
        try:
            results.extend(
                _search_wikipedia_lang(
                    query,
                    lang,
                    max_results=max_results,
                    timeout=timeout,
                )
            )
        except Exception as exc:
            print(
                f"Warning: Wikipedia ({lang}) search failed for {query!r}: {exc}",
                file=sys.stderr,
            )
    return results


def resolve_search_backend(
    backend: Optional[str] = None,
    env: Optional[dict[str, str]] = None,
) -> str:
    source = env if env is not None else os.environ
    raw = (backend if backend is not None else source.get("WEB_SEARCH_BACKEND") or "auto")
    cleaned = raw.strip().lower()
    return cleaned if cleaned in _VALID_BACKENDS else "auto"


def search_web(
    query: str,
    *,
    backend: Optional[str] = None,
    tavily_api_key: Optional[str] = None,
    max_results: int = DEFAULT_MAX_RESULTS,
    timeout: float = DEFAULT_TIMEOUT_SECONDS,
    max_snippet_chars: int = DEFAULT_MAX_SNIPPET_CHARS,
    env: Optional[dict[str, str]] = None,
) -> list[SearchResult]:
    """Run a single web search using the configured free backend with safe fallbacks."""
    clean_query = query.strip()
    if not clean_query:
        return []

    source_env = env if env is not None else os.environ
    resolved_backend = resolve_search_backend(backend, env=source_env)
    resolved_tavily_key = (
        tavily_api_key
        if tavily_api_key is not None
        else (source_env.get("TAVILY_API_KEY") or "").strip() or None
    )

    raw_results: list[SearchResult] = []

    if resolved_backend == "tavily":
        if resolved_tavily_key:
            try:
                raw_results = search_tavily(
                    clean_query,
                    resolved_tavily_key,
                    max_results=max_results,
                    timeout=timeout,
                )
            except Exception as exc:
                print(f"Warning: Tavily search failed for {clean_query!r}: {exc}", file=sys.stderr)
        return deduplicate_results(
            raw_results, max_snippet_chars=max_snippet_chars, limit=max_results
        )

    if resolved_backend == "ddgs":
        try:
            raw_results = search_ddgs(clean_query, max_results=max_results, timeout=timeout)
        except Exception as exc:
            print(f"Warning: DDGS search failed for {clean_query!r}: {exc}", file=sys.stderr)
        return deduplicate_results(
            raw_results, max_snippet_chars=max_snippet_chars, limit=max_results
        )

    if resolved_backend == "wikipedia":
        raw_results = search_wikipedia(
            clean_query, max_results=min(max_results, 3), timeout=timeout
        )
        return deduplicate_results(
            raw_results, max_snippet_chars=max_snippet_chars, limit=max_results
        )

    # Default `auto` mode: prefer Tavily Free Tier when TAVILY_API_KEY is configured,
    # otherwise (or on fallback) combine keyless DDGS live snippets + Wikipedia EN/HE summaries.
    if resolved_tavily_key:
        try:
            raw_results = search_tavily(
                clean_query,
                resolved_tavily_key,
                max_results=max_results,
                timeout=timeout,
            )
            if raw_results:
                return deduplicate_results(
                    raw_results, max_snippet_chars=max_snippet_chars, limit=max_results
                )
        except Exception as exc:
            print(
                f"Warning: Tavily search failed for {clean_query!r} ({exc}); "
                "falling back to keyless DDGS + Wikipedia.",
                file=sys.stderr,
            )

    try:
        raw_results.extend(
            search_ddgs(clean_query, max_results=max_results, timeout=timeout)
        )
    except Exception as exc:
        print(f"Warning: DDGS search failed for {clean_query!r}: {exc}", file=sys.stderr)

    raw_results.extend(
        search_wikipedia(clean_query, max_results=2, timeout=timeout)
    )

    return deduplicate_results(
        raw_results, max_snippet_chars=max_snippet_chars, limit=max_results + 2
    )


def search_queries(
    queries: list[str],
    *,
    backend: Optional[str] = None,
    tavily_api_key: Optional[str] = None,
    max_results_per_query: int = DEFAULT_MAX_RESULTS,
    max_total_results: int = 8,
    timeout: float = DEFAULT_TIMEOUT_SECONDS,
    max_snippet_chars: int = DEFAULT_MAX_SNIPPET_CHARS,
    delay_seconds: float = DEFAULT_POLITE_DELAY_SECONDS,
    env: Optional[dict[str, str]] = None,
) -> list[SearchResult]:
    """Execute up to 3 deduplicated search queries with polite pacing and URL deduplication."""
    unique_queries: list[str] = []
    seen_q: set[str] = set()
    for q in queries:
        cleaned = _WHITESPACE_RE.sub(" ", (q or "").strip())
        if not cleaned or cleaned.lower() in seen_q:
            continue
        seen_q.add(cleaned.lower())
        unique_queries.append(cleaned)
        if len(unique_queries) >= 3:
            break

    combined: list[SearchResult] = []
    for idx, q in enumerate(unique_queries):
        if idx > 0 and delay_seconds > 0:
            time.sleep(delay_seconds)
        combined.extend(
            search_web(
                q,
                backend=backend,
                tavily_api_key=tavily_api_key,
                max_results=max_results_per_query,
                timeout=timeout,
                max_snippet_chars=max_snippet_chars,
                env=env,
            )
        )

    return deduplicate_results(
        combined,
        max_snippet_chars=max_snippet_chars,
        limit=max_total_results,
    )


def format_search_results_for_prompt(results: list[SearchResult]) -> str:
    """Render retrieved search excerpts cleanly for LLM prompt grounding."""
    if not results:
        return "(No web search results were returned.)"

    blocks: list[str] = []
    for idx, item in enumerate(results, start=1):
        blocks.append(
            f"[{idx}] {item.title}\n"
            f"URL: {item.url}\n"
            f"Source: {item.source}\n"
            f"Excerpt: {item.snippet}"
        )
    return "\n\n".join(blocks)
