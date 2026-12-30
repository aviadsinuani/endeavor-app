from datetime import datetime, timezone
import json
import logging
import re
from typing import Any, Optional
from urllib.parse import urlsplit

from sqlmodel import Session

from ..auth import decrypt_secret, encrypt_secret
from ..models import OAuthToken
from .google_oauth import get_oauth_token_record

logger = logging.getLogger("endeavor.services.llm_chat_broker")

LLM_CHAT_PROVIDER_KEY = "llm_chat"
VALID_LLM_PROVIDERS = frozenset({"gemini", "groq", "openrouter", "openai", "custom"})
_LOCAL_HTTP_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})
_MODEL_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,159}$")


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


def _make_key_hint(api_key: str) -> str:
    if len(api_key) >= 10:
        return f"{api_key[:4]}…{api_key[-4:]}"
    if len(api_key) >= 6:
        return f"{api_key[:2]}…{api_key[-2:]}"
    return "••••"


def _parse_stored_payload(record: OAuthToken) -> Optional[dict[str, Any]]:
    try:
        raw = decrypt_secret(record.token_json)
        data = json.loads(raw)
        return data if isinstance(data, dict) else None
    except Exception as exc:
        logger.warning(
            "Could not decrypt stored LLM chat credentials for user %s: %s",
            record.user_id,
            exc,
        )
        return None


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
    clean_provider = provider.strip().lower()
    if clean_provider not in VALID_LLM_PROVIDERS:
        raise LlmChatValidationError(f"Unsupported AI provider: {provider!r}.")

    existing = get_oauth_token_record(
        session, user_id, LLM_CHAT_PROVIDER_KEY, for_update=True
    )

    if api_key is None or not api_key.strip():
        existing_data = _parse_stored_payload(existing) if existing else None
        if (
            existing_data
            and existing_data.get("provider") == clean_provider
            and isinstance(existing_data.get("api_key"), str)
            and existing_data["api_key"].strip()
        ):
            clean_key = _validate_api_key(existing_data["api_key"])
        else:
            raise LlmChatValidationError(
                "API key is required when connecting a new AI provider."
            )
    else:
        clean_key = _validate_api_key(api_key)

    clean_model = _validate_model_id(model, "Model")
    clean_fallback = (
        _validate_model_id(fallback_model, "Fallback model")
        if fallback_model and fallback_model.strip()
        else None
    )
    clean_base = _validate_api_base(api_base, required=(clean_provider == "custom"))

    payload = {
        "provider": clean_provider,
        "api_key": clean_key,
        "model": clean_model,
        "fallback_model": clean_fallback,
        "api_base": clean_base,
    }
    encrypted = encrypt_secret(json.dumps(payload))
    now = datetime.now(timezone.utc)
    label = f"{clean_provider}:{clean_model}"[:255]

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
        return {
            "connected": False,
            "provider": None,
            "model": None,
            "fallback_model": None,
            "api_base": None,
            "key_hint": None,
        }

    data = _parse_stored_payload(record)
    if (
        not data
        or data.get("provider") not in VALID_LLM_PROVIDERS
        or not data.get("api_key")
        or not data.get("model")
    ):
        return {
            "connected": False,
            "provider": None,
            "model": None,
            "fallback_model": None,
            "api_base": None,
            "key_hint": None,
        }

    return {
        "connected": True,
        "provider": str(data["provider"]),
        "model": str(data["model"]),
        "fallback_model": str(data["fallback_model"]) if data.get("fallback_model") else None,
        "api_base": str(data["api_base"]) if data.get("api_base") else None,
        "key_hint": _make_key_hint(str(data["api_key"])),
    }


def mint_llm_chat_token(session: Session, user_id: int) -> dict[str, Any]:
    """Return RAM-only BYOK AI provider credentials for direct browser <-> AI communication.

    Zero chat messages, wiki pages, or journal prose ever pass through FastAPI.
    """
    record = get_oauth_token_record(session, user_id, LLM_CHAT_PROVIDER_KEY)
    if record is None:
        raise LlmChatNotConfiguredError(
            "Direct Librarian Chat AI provider is not connected. Configure your BYOK key in Account -> AI Agents."
        )

    data = _parse_stored_payload(record)
    if (
        not data
        or data.get("provider") not in VALID_LLM_PROVIDERS
        or not data.get("api_key")
        or not data.get("model")
    ):
        raise LlmChatNotConfiguredError(
            "Stored AI provider credentials need reconnection."
        )

    return {
        "provider": str(data["provider"]),
        "api_key": str(data["api_key"]),
        "model": str(data["model"]),
        "fallback_model": str(data["fallback_model"]) if data.get("fallback_model") else None,
        "api_base": str(data["api_base"]) if data.get("api_base") else None,
    }
