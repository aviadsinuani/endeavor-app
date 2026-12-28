#!/usr/bin/env python3
"""HTTP client for the Endeavor AI Agent API (`/api/agent/*`).

Authenticates with `Authorization: Bearer $ENDEAVOR_AGENT_KEY` against `ENDEAVOR_API_URL`
and automatically handles Render free-tier cold-start wake-ups with a 60s timeout and
exponential backoff on HTTP 502/503/504, connection errors, and timeouts.
"""

from __future__ import annotations

from collections.abc import Mapping
import os
import sys
import time
from typing import Any, Optional

import requests

DEFAULT_TIMEOUT_SECONDS = 60.0
DEFAULT_MAX_RETRIES = 3
DEFAULT_BACKOFF_SECONDS: tuple[int, ...] = (5, 15, 30)
_RETRYABLE_STATUS_CODES = frozenset({502, 503, 504})

_sleep = time.sleep


class EndeavorClientError(RuntimeError):
    """Raised when an Endeavor Agent API request fails."""

    def __init__(self, message: str, status_code: Optional[int] = None) -> None:
        super().__init__(message)
        self.status_code = status_code


class EndeavorClient:
    """Thin resilient REST client for `/api/agent/{context,actions,missions}`."""

    def __init__(
        self,
        base_url: str,
        api_key: str,
        *,
        timeout: float = DEFAULT_TIMEOUT_SECONDS,
        max_retries: int = DEFAULT_MAX_RETRIES,
        backoff_seconds: tuple[int, ...] = DEFAULT_BACKOFF_SECONDS,
    ) -> None:
        clean_base = base_url.strip().rstrip("/")
        clean_key = api_key.strip()
        if not clean_base or not clean_base.startswith(("http://", "https://")):
            raise ValueError("ENDEAVOR_API_URL must be a valid http(s):// URL")
        if not clean_key:
            raise ValueError("ENDEAVOR_AGENT_KEY must be non-empty")

        self.base_url = clean_base
        self.api_key = clean_key
        self.timeout = float(timeout)
        self.max_retries = max(0, int(max_retries))
        self.backoff_seconds = backoff_seconds or DEFAULT_BACKOFF_SECONDS

    @classmethod
    def from_env(
        cls,
        env: Optional[Mapping[str, str]] = None,
        *,
        timeout: float = DEFAULT_TIMEOUT_SECONDS,
        max_retries: int = DEFAULT_MAX_RETRIES,
    ) -> Optional["EndeavorClient"]:
        """Return a configured client from env vars, or `None` if unset."""
        source: Mapping[str, str] = env if env is not None else os.environ
        base_url = (source.get("ENDEAVOR_API_URL") or "").strip()
        api_key = (source.get("ENDEAVOR_AGENT_KEY") or "").strip()
        if not base_url or not api_key:
            return None
        return cls(base_url, api_key, timeout=timeout, max_retries=max_retries)

    def _headers(self) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self.api_key}",
            "Accept": "application/json",
            "Content-Type": "application/json",
            "User-Agent": "Endeavor-Wiki-Librarian/1.0",
        }

    def _backoff(self, attempt_index: int) -> int:
        return self.backoff_seconds[min(attempt_index, len(self.backoff_seconds) - 1)]

    def _request(
        self,
        method: str,
        path: str,
        *,
        json_body: Optional[dict[str, Any]] = None,
        idempotent: bool = True,
    ) -> dict[str, Any]:
        url = f"{self.base_url}{path}"
        headers = self._headers()
        allowed_retries = self.max_retries if idempotent else 0

        for attempt in range(allowed_retries + 1):
            try:
                resp = requests.request(
                    method=method,
                    url=url,
                    headers=headers,
                    json=json_body,
                    timeout=self.timeout,
                )
            except (requests.Timeout, requests.ConnectionError, TimeoutError, ConnectionError) as exc:
                if attempt < allowed_retries:
                    wait_sec = self._backoff(attempt)
                    print(
                        f"Warning: Endeavor API {method} {path} transient network error ({exc}); "
                        f"retrying attempt {attempt + 1}/{allowed_retries} in {wait_sec}s.",
                        file=sys.stderr,
                    )
                    _sleep(wait_sec)
                    continue
                raise EndeavorClientError(
                    f"Endeavor API {method} {path} failed: {exc}"
                ) from exc

            if resp.status_code in _RETRYABLE_STATUS_CODES:
                if attempt < allowed_retries:
                    wait_sec = self._backoff(attempt)
                    print(
                        f"Warning: Endeavor API {method} {path} returned HTTP {resp.status_code} "
                        f"(cold start or transient outage); retrying attempt {attempt + 1}/{allowed_retries} in {wait_sec}s.",
                        file=sys.stderr,
                    )
                    _sleep(wait_sec)
                    continue
                raise EndeavorClientError(
                    f"Endeavor API {method} {path} failed with HTTP {resp.status_code}",
                    status_code=resp.status_code,
                )

            if not resp.ok:
                detail = ""
                try:
                    data = resp.json()
                    if isinstance(data, dict) and data.get("detail"):
                        detail = str(data["detail"])
                except Exception:
                    detail = (resp.text or "")[:300]
                raise EndeavorClientError(
                    f"Endeavor API {method} {path} failed (HTTP {resp.status_code}): {detail or resp.reason}",
                    status_code=resp.status_code,
                )

            if not resp.content:
                return {}
            parsed = resp.json()
            return parsed if isinstance(parsed, dict) else {"data": parsed}

        raise EndeavorClientError(f"Endeavor API {method} {path} exhausted retries")

    def get_context(self) -> dict[str, Any]:
        return self._request("GET", "/api/agent/context")

    def submit_actions(self, actions: list[dict[str, Any]]) -> dict[str, Any]:
        # Non-idempotent POST: never auto-retry on read timeout / 504 after submission
        return self._request(
            "POST",
            "/api/agent/actions",
            json_body={"actions": actions},
            idempotent=False,
        )

    def push_missions(
        self,
        cadence: str,
        period: str,
        missions: list[dict[str, Any]],
        *,
        replace_previous: bool = True,
    ) -> dict[str, Any]:
        return self._request(
            "POST",
            "/api/agent/missions",
            json_body={
                "cadence": cadence,
                "period": period,
                "missions": missions,
                "replace_previous": replace_previous,
            },
        )
