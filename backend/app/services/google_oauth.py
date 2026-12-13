from datetime import datetime, timezone
import json
import logging
import threading
from typing import Any, Callable, Optional
from weakref import WeakValueDictionary

from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from google_auth_oauthlib.flow import Flow, InstalledAppFlow
import requests as http_requests
from sqlmodel import Session, select

from ..auth import decrypt_secret, encrypt_secret
from ..config import settings
from ..database import is_sqlite
from ..models import OAuthToken

logger = logging.getLogger("endeavor.services.google_oauth")

GOOGLE_PROVIDERS: tuple[str, ...] = ("google_calendar", "google_drive")
LOCAL_OAUTH_TIMEOUT_SECONDS = 120


class _UserLock:
    """Weak-referenceable lock wrapper so inactive user locks auto-evict."""

    __slots__ = ("lock", "__weakref__")

    def __init__(self) -> None:
        self.lock = threading.Lock()


_locks_guard = threading.Lock()
_refresh_locks: WeakValueDictionary[tuple[str, int], _UserLock] = WeakValueDictionary()


def get_refresh_lock(provider: str, user_id: int) -> _UserLock:
    key = (provider, user_id)
    with _locks_guard:
        holder = _refresh_locks.get(key)
        if holder is None:
            holder = _UserLock()
            _refresh_locks[key] = holder
        return holder


def load_google_client_config(
    error_cls: type[RuntimeError],
) -> Optional[dict[str, Any]]:
    raw: Optional[str] = None
    if settings.google_credentials_json is not None:
        raw = settings.google_credentials_json.get_secret_value()
    elif settings.resolved_google_credentials_file.exists():
        raw = settings.resolved_google_credentials_file.read_text(encoding="utf-8-sig")

    if not raw or not raw.strip():
        return None

    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, dict) else None
    except json.JSONDecodeError as exc:
        raise error_cls(f"Invalid Google credentials JSON: {exc}") from exc


def get_oauth_token_record(
    session: Session,
    user_id: int,
    provider: str,
    *,
    for_update: bool = False,
) -> Optional[OAuthToken]:
    stmt = select(OAuthToken).where(
        OAuthToken.user_id == user_id,
        OAuthToken.provider == provider,
    )
    if for_update and not is_sqlite:
        stmt = stmt.with_for_update()
    return session.exec(stmt).first()


def needs_credential_refresh(
    creds: Credentials, *, buffer_seconds: int = 0
) -> bool:
    if not creds.token or not creds.valid or creds.expired:
        return True
    if buffer_seconds <= 0:
        return False
    expiry = getattr(creds, "expiry", None)
    if expiry is None:
        return False
    if expiry.tzinfo is None:
        expiry = expiry.replace(tzinfo=timezone.utc)
    return (expiry - datetime.now(timezone.utc)).total_seconds() <= buffer_seconds


def save_oauth_credentials(
    session: Session,
    user_id: int,
    provider: str,
    creds: Credentials,
    *,
    account_email: Optional[str] = None,
    email_fetcher: Optional[Callable[[Credentials], Optional[str]]] = None,
) -> Optional[str]:
    resolved_email = account_email or (email_fetcher(creds) if email_fetcher else None)
    encrypted = encrypt_secret(creds.to_json())
    now = datetime.now(timezone.utc)

    existing = get_oauth_token_record(session, user_id, provider, for_update=True)
    if existing:
        existing.token_json = encrypted
        if resolved_email:
            existing.account_email = resolved_email
        existing.updated_at = now
        session.add(existing)
        final_email = existing.account_email
    else:
        record = OAuthToken(
            user_id=user_id,
            provider=provider,
            account_email=resolved_email,
            token_json=encrypted,
            updated_at=now,
        )
        session.add(record)
        final_email = resolved_email
    session.commit()
    return final_email


def disconnect_oauth_provider(
    session: Session,
    user_id: int,
    provider: str,
) -> None:
    """Delete stored OAuth token for `provider` and revoke upstream ONLY when no
    other Google integrations remain for this user (shared OAuth client safety)."""
    raw_token: Optional[str] = None
    existing = get_oauth_token_record(session, user_id, provider, for_update=True)
    if existing is None:
        return
    try:
        raw_token = decrypt_secret(existing.token_json)
    except Exception:
        raw_token = None
    session.delete(existing)
    session.commit()

    # Check if any other Google OAuth tokens remain for this user on the shared client
    remaining_google = session.exec(
        select(OAuthToken).where(
            OAuthToken.user_id == user_id,
            OAuthToken.provider.in_(GOOGLE_PROVIDERS),  # type: ignore[attr-defined]
        )
    ).first()
    if remaining_google is not None:
        return

    if raw_token:
        try:
            info = json.loads(raw_token)
            token_to_revoke = info.get("refresh_token") or info.get("token")
            if token_to_revoke:
                http_requests.post(
                    "https://oauth2.googleapis.com/revoke",
                    params={"token": token_to_revoke},
                    headers={"content-type": "application/x-www-form-urlencoded"},
                    timeout=5,
                )
        except Exception as exc:
            logger.debug("Best-effort Google token revoke skipped: %s", exc)


def load_oauth_credentials(
    session: Session,
    user_id: int,
    provider: str,
    scopes: list[str],
    *,
    allow_interactive: bool,
    is_web_mode: bool,
    web_start_path: str,
    service_label: str,
    not_configured_err: type[RuntimeError],
    not_authenticated_err: type[RuntimeError],
    client_config_loader: Callable[[], Optional[dict[str, Any]]],
    email_fetcher: Callable[[Credentials], Optional[str]],
    refresh_buffer_seconds: int = 0,
) -> tuple[Optional[Credentials], Optional[str]]:
    creds: Optional[Credentials] = None
    account_email: Optional[str] = None

    record = get_oauth_token_record(session, user_id, provider)
    if record is not None:
        account_email = record.account_email
        decrypted = decrypt_secret(record.token_json)
        creds = Credentials.from_authorized_user_info(json.loads(decrypted), scopes)

    if creds and not needs_credential_refresh(
        creds, buffer_seconds=refresh_buffer_seconds
    ):
        return creds, account_email

    if creds and creds.refresh_token:
        lock_holder = get_refresh_lock(provider, user_id)
        with lock_holder.lock:
            session.expire_all()
            locked_record = get_oauth_token_record(
                session, user_id, provider, for_update=True
            )
            if locked_record is not None:
                account_email = locked_record.account_email
                locked_creds = Credentials.from_authorized_user_info(
                    json.loads(decrypt_secret(locked_record.token_json)), scopes
                )
                if not needs_credential_refresh(
                    locked_creds, buffer_seconds=refresh_buffer_seconds
                ):
                    return locked_creds, account_email
                creds = locked_creds

            if creds and creds.refresh_token:
                creds.refresh(Request())
                account_email = save_oauth_credentials(
                    session,
                    user_id,
                    provider,
                    creds,
                    account_email=account_email,
                    email_fetcher=email_fetcher,
                )
                return creds, account_email

    if not allow_interactive:
        return None, account_email

    client_config = client_config_loader()
    if not client_config:
        raise not_configured_err(
            f"{service_label} is not configured on this server yet (see SETUP_GOOGLE.md)."
        )

    if is_web_mode:
        raise not_authenticated_err(
            f"Web OAuth mode is enabled. Visit {web_start_path} to authorize in your browser."
        )

    flow = InstalledAppFlow.from_client_config(client_config, scopes)
    creds = flow.run_local_server(
        port=0,
        open_browser=True,
        timeout_seconds=LOCAL_OAUTH_TIMEOUT_SECONDS,
    )
    account_email = save_oauth_credentials(
        session,
        user_id,
        provider,
        creds,
        email_fetcher=email_fetcher,
    )
    return creds, account_email


def create_google_web_oauth_flow(
    scopes: list[str],
    redirect_uri: Optional[str],
    *,
    missing_redirect_msg: str,
    not_configured_err: type[RuntimeError],
    client_config_loader: Callable[[], Optional[dict[str, Any]]],
    state: Optional[str] = None,
    code_verifier: Optional[str] = None,
) -> Flow:
    if not redirect_uri:
        raise not_configured_err(missing_redirect_msg)
    client_config = client_config_loader()
    if not client_config:
        raise not_configured_err(
            "Missing Google OAuth credentials. Set GOOGLE_CREDENTIALS_JSON or add backend/credentials.json."
        )

    flow = Flow.from_client_config(
        client_config,
        scopes=scopes,
        redirect_uri=redirect_uri,
        state=state,
    )
    if code_verifier:
        flow.code_verifier = code_verifier
    return flow


def build_google_provider_status(
    *,
    is_web_mode: bool,
    auth_start_url: Optional[str],
    load_client_config_fn: Callable[[], Optional[dict[str, Any]]],
    load_creds_fn: Callable[[], tuple[Optional[Credentials], Optional[str]]],
    not_configured_err: type[RuntimeError],
    connected_fallback_msg: str,
    expired_msg: str,
    disconnected_msg: str,
    log_label: str,
    user_id: int,
    extra_fields: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    auth_mode = "web" if is_web_mode else "local"
    base = dict(extra_fields or {})

    try:
        client_config = load_client_config_fn()
    except not_configured_err as exc:
        return {
            **base,
            "configured": False,
            "authenticated": False,
            "auth_mode": auth_mode,
            "auth_start_url": auth_start_url,
            "account_email": None,
            "message": str(exc),
        }

    configured = client_config is not None

    try:
        creds, account_email = load_creds_fn()
    except Exception as exc:
        logger.warning("Stored %s token invalid for user %s: %s", log_label, user_id, exc)
        return {
            **base,
            "configured": configured,
            "authenticated": False,
            "auth_mode": auth_mode,
            "auth_start_url": auth_start_url,
            "account_email": None,
            "message": expired_msg,
        }

    if creds and creds.valid:
        label = f"Connected as {account_email}." if account_email else connected_fallback_msg
        return {
            **base,
            "configured": True,
            "authenticated": True,
            "auth_mode": auth_mode,
            "auth_start_url": auth_start_url,
            "account_email": account_email,
            "message": label,
        }

    if not configured:
        return {
            **base,
            "configured": False,
            "authenticated": False,
            "auth_mode": auth_mode,
            "auth_start_url": auth_start_url,
            "account_email": None,
            "message": "Server Google OAuth client is not configured yet (see SETUP_GOOGLE.md).",
        }

    return {
        **base,
        "configured": True,
        "authenticated": False,
        "auth_mode": auth_mode,
        "auth_start_url": auth_start_url,
        "account_email": None,
        "message": disconnected_msg,
    }
