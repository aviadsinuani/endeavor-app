from datetime import datetime, timezone
import json
import logging
import re
import secrets
from typing import Any, Optional
from urllib.parse import urlsplit

from sqlmodel import Session

from ..auth import decrypt_secret, encrypt_secret
from ..models import OAuthToken
from .google_oauth import get_oauth_token_record

logger = logging.getLogger("endeavor.services.llm_chat_broker")

LLM_CHAT_PROVIDER_KEY = "llm_chat"
VALID_LLM_PROVIDERS = frozenset({"gemini", "groq", "openrouter", "openai", "custom"})
MAX_LLM_CHAT_PROVIDERS = 6
LEGACY_ENTRY_ID = "legacy-1"
_LOCAL_HTTP_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})
_MODEL_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,159}$")
_ENTRY_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")


class LlmChatNotConfiguredError(RuntimeError):
    """Raised when the user's BYOK AI chat provider is not connected or needs reconnection."""


class LlmChatValidationError(RuntimeError):
    """Raised when BYOK AI chat provider configuration fails validation."""


def _has_control_chars(value: str) -> bool:
    return any(ord(ch) < 0x20 or ord(ch) == 0x7F for ch in value)


def _validate_api_key(raw_key: str) -> str:
    clean = raw_key.strip()
    if not clean:
        raise LlmChatValidationError("API key must not be empty.")
    if len(clean) > 512:
        raise LlmChatValidationError("API key is too long.")
    if any(ord(ch) < 0x21 or ord(ch) > 0x7E for ch in clean):
        raise LlmChatValidationError(
            "API key must contain only visible ASCII characters without spaces."
        )
    # Intentionally do NOT restrict key prefixes (e.g. Gemini accepts both AQ.* and AIza* keys).
    return clean


def _validate_model_id(raw_model: str, field_label: str = "Model") -> str:
    clean = raw_model.strip()
    if not clean:
        raise LlmChatValidationError(f"{field_label} must not be empty.")
    if _has_control_chars(clean) or ".." in clean or "//" in clean:
        raise LlmChatValidationError(f"{field_label} contains invalid characters.")
    if not _MODEL_ID_RE.match(clean):
        raise LlmChatValidationError(
            f"{field_label} must contain only letters, digits, and . _ : / @ - characters."
        )
    return clean


def _validate_api_base(raw_base: Optional[str], *, required: bool) -> Optional[str]:
    clean = (raw_base or "").strip()
    if not clean:
        if required:
            raise LlmChatValidationError(
                "Custom provider requires an API base URL (https://..., or http://localhost for local models)."
            )
        return None

    if len(clean) > 500 or _has_control_chars(clean) or any(ch.isspace() for ch in clean):
        raise LlmChatValidationError("API base URL contains invalid characters or whitespace.")

    try:
        parsed = urlsplit(clean)
        port = parsed.port
        hostname = (parsed.hostname or "").lower()
    except ValueError as exc:
        raise LlmChatValidationError(
            "API base URL is malformed or has an invalid port."
        ) from exc

    if port is not None and port < 1:
        raise LlmChatValidationError(
            "API base URL is malformed or has an invalid port."
        )

    scheme = parsed.scheme.lower()

    if parsed.username or parsed.password:
        raise LlmChatValidationError("API base URL must not contain embedded credentials.")
    if parsed.query or parsed.fragment:
        raise LlmChatValidationError("API base URL must not contain query parameters or fragments.")
    if not hostname:
        raise LlmChatValidationError("API base URL must include a valid host.")

    if scheme == "https":
        pass
    elif scheme == "http" and hostname in _LOCAL_HTTP_HOSTS:
        pass
    else:
        raise LlmChatValidationError(
            "API base URL must use https:// (or http://localhost / http://127.0.0.1 for local servers)."
        )

    return clean.rstrip("/")


def _validate_entry_id(raw_id: Optional[str]) -> Optional[str]:
    if raw_id is None:
        return None
    clean = raw_id.strip()
    if not clean:
        return None
    if _has_control_chars(clean) or not _ENTRY_ID_RE.match(clean):
        raise LlmChatValidationError(
            "Provider entry id must contain only letters, digits, '.', '_', or '-'."
        )
    return clean


def _generate_entry_id(used_ids: set[str]) -> str:
    while True:
        candidate = f"prov-{secrets.token_hex(6)}"
        if candidate not in used_ids:
            return candidate


def _make_key_hint(api_key: str) -> str:
    if len(api_key) >= 10:
        return f"{api_key[:4]}…{api_key[-4:]}"
    if len(api_key) >= 6:
        return f"{api_key[:2]}…{api_key[-2:]}"
    return "••••"


def _normalize_stored_entry(raw: Any, fallback_id: str) -> Optional[dict[str, Any]]:
    if not isinstance(raw, dict):
        return None
    provider = raw.get("provider")
    api_key = raw.get("api_key")
    model = raw.get("model")
    if (
        not isinstance(provider, str)
        or provider not in VALID_LLM_PROVIDERS
        or not isinstance(api_key, str)
        or not api_key.strip()
        or not isinstance(model, str)
        or not model.strip()
    ):
        return None

    raw_id = raw.get("id")
    entry_id = (
        raw_id.strip()
        if isinstance(raw_id, str)
        and raw_id.strip()
        and not _has_control_chars(raw_id.strip())
        and _ENTRY_ID_RE.match(raw_id.strip())
        else fallback_id
    )
    fallback_model = raw.get("fallback_model")
    api_base = raw.get("api_base")
    return {
        "id": entry_id,
        "provider": provider,
        "api_key": api_key.strip(),
        "model": model.strip(),
        "fallback_model": (
            fallback_model.strip()
            if isinstance(fallback_model, str) and fallback_model.strip()
            else None
        ),
        "api_base": (
            api_base.strip()
            if isinstance(api_base, str) and api_base.strip()
            else None
        ),
    }


def _parse_stored_payload(record: OAuthToken) -> Optional[dict[str, Any]]:
    """Decrypt and normalize stored credentials into `{ "providers": [...] }`.

    Legacy single-provider payloads `{ provider, api_key, model, ... }` are
    normalized transparently into a 1-element list with `id: "legacy-1"`.
    """
    try:
        raw = decrypt_secret(record.token_json)
        data = json.loads(raw)
        if not isinstance(data, dict):
            return None
    except Exception as exc:
        logger.warning(
            "Could not decrypt stored LLM chat credentials for user %s: %s",
            record.user_id,
            exc,
        )
        return None

    raw_providers = data.get("providers")
    if isinstance(raw_providers, list):
        normalized: list[dict[str, Any]] = []
        seen_ids: set[str] = set()
        for idx, item in enumerate(raw_providers[:MAX_LLM_CHAT_PROVIDERS]):
            entry = _normalize_stored_entry(item, f"entry-{idx + 1}")
            if entry is None:
                continue
            if entry["id"] in seen_ids:
                entry["id"] = f"{entry['id']}-{idx + 1}"
            seen_ids.add(entry["id"])
            normalized.append(entry)
        if not normalized:
            return None
        return {"version": 2, "providers": normalized}

    # Backward-compatible legacy single-provider payload
    legacy_entry = _normalize_stored_entry(data, LEGACY_ENTRY_ID)
    if legacy_entry is None:
        return None
    return {"version": 1, "providers": [legacy_entry]}


def _empty_status() -> dict[str, Any]:
    return {
        "connected": False,
        "provider": None,
        "model": None,
        "fallback_model": None,
        "api_base": None,
        "key_hint": None,
        "providers": [],
    }


def connect_llm_chat_providers(
    session: Session,
    user_id: int,
    *,
    entries: list[dict[str, Any]],
) -> dict[str, Any]:
    """Validate and save an ordered list of 1..6 BYOK AI providers inside OAuthToken('llm_chat')."""
    if not entries:
        raise LlmChatValidationError("At least one AI provider entry is required.")
    if len(entries) > MAX_LLM_CHAT_PROVIDERS:
        raise LlmChatValidationError(
            f"At most {MAX_LLM_CHAT_PROVIDERS} AI providers can be configured."
        )

    existing = get_oauth_token_record(
        session, user_id, LLM_CHAT_PROVIDER_KEY, for_update=True
    )
    existing_parsed = _parse_stored_payload(existing) if existing else None
    existing_entries: list[dict[str, Any]] = (
        existing_parsed["providers"] if existing_parsed else []
    )
    existing_by_id: dict[str, dict[str, Any]] = {
        item["id"]: item for item in existing_entries
    }
    is_single_legacy = (
        len(existing_entries) == 1 and existing_entries[0]["id"] == LEGACY_ENTRY_ID
    )

    resolved_entries: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    legacy_key_claimed = False

    for raw_entry in entries:
        raw_provider = str(raw_entry.get("provider") or "").strip().lower()
        if raw_provider not in VALID_LLM_PROVIDERS:
            raise LlmChatValidationError(
                f"Unsupported AI provider: {raw_entry.get('provider')!r}."
            )

        entry_id = _validate_entry_id(raw_entry.get("id"))
        if entry_id is not None and entry_id in seen_ids:
            raise LlmChatValidationError(
                f"Duplicate provider entry id: {entry_id!r}."
            )

        raw_key = raw_entry.get("api_key")
        has_new_key = isinstance(raw_key, str) and bool(raw_key.strip())

        if has_new_key:
            clean_key = _validate_api_key(str(raw_key))
            if entry_id is None:
                entry_id = _generate_entry_id(seen_ids)
        else:
            # Key reuse is ONLY allowed when matching an existing entry's id with
            # the same provider, OR matching a single legacy 'legacy-1' row once.
            if entry_id is not None:
                matched = existing_by_id.get(entry_id)
                if matched is None:
                    raise LlmChatValidationError(
                        "API key is required when adding a new AI provider."
                    )
                if matched["provider"] != raw_provider:
                    raise LlmChatValidationError(
                        "API key is required when switching an AI provider."
                    )
                if entry_id == LEGACY_ENTRY_ID:
                    if legacy_key_claimed:
                        raise LlmChatValidationError(
                            "API key is required for each additional AI provider."
                        )
                    legacy_key_claimed = True
                clean_key = _validate_api_key(matched["api_key"])
            elif is_single_legacy and not legacy_key_claimed and LEGACY_ENTRY_ID not in seen_ids:
                legacy_row = existing_entries[0]
                if legacy_row["provider"] != raw_provider:
                    raise LlmChatValidationError(
                        "API key is required when connecting a new AI provider."
                    )
                legacy_key_claimed = True
                entry_id = LEGACY_ENTRY_ID
                clean_key = _validate_api_key(legacy_row["api_key"])
            else:
                raise LlmChatValidationError(
                    "API key is required when adding a new AI provider."
                )

        if entry_id in seen_ids:
            raise LlmChatValidationError(
                f"Duplicate provider entry id: {entry_id!r}."
            )
        seen_ids.add(entry_id)

        clean_model = _validate_model_id(str(raw_entry.get("model") or ""), "Model")
        raw_fallback = raw_entry.get("fallback_model")
        clean_fallback = (
            _validate_model_id(str(raw_fallback), "Fallback model")
            if isinstance(raw_fallback, str) and raw_fallback.strip()
            else None
        )
        clean_base = _validate_api_base(
            raw_entry.get("api_base")
            if isinstance(raw_entry.get("api_base"), str)
            else None,
            required=(raw_provider == "custom"),
        )

        resolved_entries.append(
            {
                "id": entry_id,
                "provider": raw_provider,
                "api_key": clean_key,
                "model": clean_model,
                "fallback_model": clean_fallback,
                "api_base": clean_base,
            }
        )

    payload = {
        "version": 2,
        "providers": resolved_entries,
    }
    encrypted = encrypt_secret(json.dumps(payload))
    now = datetime.now(timezone.utc)
    primary = resolved_entries[0]
    label = f"{primary['provider']}:{primary['model']}"[:255]

    if existing:
        existing.token_json = encrypted
        existing.account_email = label
        existing.updated_at = now
        session.add(existing)
    else:
        session.add(
            OAuthToken(
                user_id=user_id,
                provider=LLM_CHAT_PROVIDER_KEY,
                account_email=label,
                token_json=encrypted,
                updated_at=now,
            )
        )
    session.commit()
    return get_llm_chat_status(session, user_id)


def connect_llm_chat_provider(
    session: Session,
    user_id: int,
    *,
    provider: str,
    api_key: Optional[str] = None,
    model: str,
    fallback_model: Optional[str] = None,
    api_base: Optional[str] = None,
) -> dict[str, Any]:
    """Backward-compatible single-provider connect helper."""
    clean_provider = provider.strip().lower()
    existing = get_oauth_token_record(session, user_id, LLM_CHAT_PROVIDER_KEY)
    existing_parsed = _parse_stored_payload(existing) if existing else None
    existing_entries = existing_parsed["providers"] if existing_parsed else []

    reuse_id: Optional[str] = None
    if (
        (api_key is None or not api_key.strip())
        and len(existing_entries) == 1
        and existing_entries[0]["provider"] == clean_provider
    ):
        reuse_id = existing_entries[0]["id"]

    return connect_llm_chat_providers(
        session,
        user_id,
        entries=[
            {
                "id": reuse_id,
                "provider": clean_provider,
                "api_key": api_key,
                "model": model,
                "fallback_model": fallback_model,
                "api_base": api_base,
            }
        ],
    )


def disconnect_llm_chat(session: Session, user_id: int) -> None:
    existing = get_oauth_token_record(
        session, user_id, LLM_CHAT_PROVIDER_KEY, for_update=True
    )
    if existing is None:
        return
    session.delete(existing)
    session.commit()


def get_llm_chat_status(session: Session, user_id: int) -> dict[str, Any]:
    record = get_oauth_token_record(session, user_id, LLM_CHAT_PROVIDER_KEY)
    if record is None:
        return _empty_status()

    data = _parse_stored_payload(record)
    if not data or not data.get("providers"):
        return _empty_status()

    entries: list[dict[str, Any]] = data["providers"]
    provider_statuses = [
        {
            "id": str(item["id"]),
            "provider": str(item["provider"]),
            "model": str(item["model"]),
            "fallback_model": (
                str(item["fallback_model"]) if item.get("fallback_model") else None
            ),
            "api_base": str(item["api_base"]) if item.get("api_base") else None,
            "key_hint": _make_key_hint(str(item["api_key"])),
        }
        for item in entries
    ]
    primary = provider_statuses[0]
    return {
        "connected": True,
        "provider": primary["provider"],
        "model": primary["model"],
        "fallback_model": primary["fallback_model"],
        "api_base": primary["api_base"],
        "key_hint": primary["key_hint"],
        "providers": provider_statuses,
    }


def mint_llm_chat_token(session: Session, user_id: int) -> dict[str, Any]:
    """Return RAM-only BYOK AI provider credentials for direct browser <-> AI communication.

    Zero chat messages, wiki pages, or journal prose ever pass through FastAPI.
    """
    record = get_oauth_token_record(session, user_id, LLM_CHAT_PROVIDER_KEY)
    if record is None:
        raise LlmChatNotConfiguredError(
            "Direct Librarian Chat AI provider is not connected. Configure your BYOK key in Account -> Direct Librarian Chat."
        )

    data = _parse_stored_payload(record)
    if not data or not data.get("providers"):
        raise LlmChatNotConfiguredError(
            "Stored AI provider credentials need reconnection."
        )

    entries: list[dict[str, Any]] = [
        {
            "id": str(item["id"]),
            "provider": str(item["provider"]),
            "api_key": str(item["api_key"]),
            "model": str(item["model"]),
            "fallback_model": (
                str(item["fallback_model"]) if item.get("fallback_model") else None
            ),
            "api_base": str(item["api_base"]) if item.get("api_base") else None,
        }
        for item in data["providers"]
    ]
    primary = entries[0]
    return {
        "provider": primary["provider"],
        "api_key": primary["api_key"],
        "model": primary["model"],
        "fallback_model": primary["fallback_model"],
        "api_base": primary["api_base"],
        "providers": entries,
    }
