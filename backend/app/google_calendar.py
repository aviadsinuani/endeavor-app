from datetime import datetime, timezone
import json
import logging
import threading
from typing import Any, Optional
from weakref import WeakValueDictionary

from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from google_auth_oauthlib.flow import Flow, InstalledAppFlow
from googleapiclient.discovery import build
import requests as http_requests
from sqlmodel import Session, select

from .auth import decrypt_secret, encrypt_secret
from .config import settings
from .database import is_sqlite
from .models import OAuthToken

logger = logging.getLogger("endeavor.google_calendar")

SCOPES = ["https://www.googleapis.com/auth/calendar"]
PRIMARY_CALENDAR_ID = "primary"
OAUTH_PROVIDER_KEY = "google_calendar"
LOCAL_OAUTH_TIMEOUT_SECONDS = 120

class _UserLock:
    """Weak-referenceable wrapper around threading.Lock so inactive user locks auto-evict."""

    __slots__ = ("lock", "__weakref__")

    def __init__(self) -> None:
        self.lock = threading.Lock()


_user_locks_guard = threading.Lock()
_user_refresh_locks: WeakValueDictionary[int, _UserLock] = WeakValueDictionary()


def _get_user_lock(user_id: int) -> _UserLock:
    with _user_locks_guard:
        holder = _user_refresh_locks.get(user_id)
        if holder is None:
            holder = _UserLock()
            _user_refresh_locks[user_id] = holder
        return holder


class GoogleCalendarNotConfiguredError(RuntimeError):
    """Raised when app-level OAuth client credentials are missing or invalid."""


class GoogleCalendarNotAuthenticatedError(RuntimeError):
    """Raised when the user has not connected their Google Calendar."""


def load_client_config() -> Optional[dict[str, Any]]:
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
        raise GoogleCalendarNotConfiguredError(
            f"Invalid Google credentials JSON: {exc}"
        ) from exc


def is_web_oauth_mode() -> bool:
    return bool(settings.google_redirect_uri)


def _get_token_record(
    session: Session, user_id: int, *, for_update: bool = False
) -> Optional[OAuthToken]:
    stmt = select(OAuthToken).where(
        OAuthToken.user_id == user_id,
        OAuthToken.provider == OAUTH_PROVIDER_KEY,
    )
    if for_update and not is_sqlite:
        stmt = stmt.with_for_update()
    return session.exec(stmt).first()


def _fetch_primary_calendar_email(creds: Credentials) -> Optional[str]:
    try:
        service = build("calendar", "v3", credentials=creds, cache_discovery=False)
        cal = service.calendars().get(calendarId=PRIMARY_CALENDAR_ID).execute()
        cal_id = cal.get("id")
        return str(cal_id) if cal_id else None
    except Exception as exc:
        logger.debug("Could not resolve Google primary calendar email: %s", exc)
        return None


def save_credentials(
    session: Session,
    user_id: int,
    creds: Credentials,
    account_email: Optional[str] = None,
) -> Optional[str]:
    resolved_email = account_email or _fetch_primary_calendar_email(creds)
    encrypted = encrypt_secret(creds.to_json())
    now = datetime.now(timezone.utc)

    existing = _get_token_record(session, user_id, for_update=True)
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
            provider=OAUTH_PROVIDER_KEY,
            account_email=resolved_email,
            token_json=encrypted,
            updated_at=now,
        )
        session.add(record)
        final_email = resolved_email
    session.commit()
    return final_email


def disconnect_calendar(session: Session, user_id: int) -> None:
    raw_token: Optional[str] = None
    existing = _get_token_record(session, user_id, for_update=True)
    if existing is None:
        return
    try:
        raw_token = decrypt_secret(existing.token_json)
    except Exception:
        raw_token = None
    session.delete(existing)
    session.commit()

    # Best-effort upstream revocation with Google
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


def load_credentials(
    session: Session,
    user_id: int,
    allow_interactive: bool = False,
) -> tuple[Optional[Credentials], Optional[str]]:
    creds: Optional[Credentials] = None
    account_email: Optional[str] = None

    record = _get_token_record(session, user_id)
    if record is not None:
        account_email = record.account_email
        decrypted = decrypt_secret(record.token_json)
        creds = Credentials.from_authorized_user_info(json.loads(decrypted), SCOPES)

    if creds and creds.valid:
        return creds, account_email

    if creds and creds.expired and creds.refresh_token:
        # Guard concurrent refresh races per user (weakly-cached in-process lock + Postgres row lock)
        lock_holder = _get_user_lock(user_id)
        with lock_holder.lock:
            session.expire_all()
            locked_record = _get_token_record(session, user_id, for_update=True)
            if locked_record is not None:
                account_email = locked_record.account_email
                locked_creds = Credentials.from_authorized_user_info(
                    json.loads(decrypt_secret(locked_record.token_json)), SCOPES
                )
                if locked_creds.valid:
                    return locked_creds, account_email
                creds = locked_creds

            if creds and creds.expired and creds.refresh_token:
                creds.refresh(Request())
                account_email = save_credentials(
                    session, user_id, creds, account_email=account_email
                )
                return creds, account_email

    if not allow_interactive:
        return None, account_email

    client_config = load_client_config()
    if not client_config:
        raise GoogleCalendarNotConfiguredError(
            "Google Calendar is not configured on this server yet (see SETUP_GOOGLE.md)."
        )

    if is_web_oauth_mode():
        raise GoogleCalendarNotAuthenticatedError(
            "Web OAuth mode is enabled. Visit /api/calendar/auth/start to authorize in your browser."
        )

    flow = InstalledAppFlow.from_client_config(client_config, SCOPES)
    creds = flow.run_local_server(
        port=0,
        open_browser=True,
        timeout_seconds=LOCAL_OAUTH_TIMEOUT_SECONDS,
    )
    account_email = save_credentials(session, user_id, creds)
    return creds, account_email


def create_web_oauth_flow(
    state: Optional[str] = None,
    code_verifier: Optional[str] = None,
) -> Flow:
    if not settings.google_redirect_uri:
        raise GoogleCalendarNotConfiguredError(
            "GOOGLE_REDIRECT_URI is not configured for web OAuth flow."
        )
    client_config = load_client_config()
    if not client_config:
        raise GoogleCalendarNotConfiguredError(
            "Missing Google OAuth credentials. Set GOOGLE_CREDENTIALS_JSON or add backend/credentials.json."
        )

    flow = Flow.from_client_config(
        client_config,
        scopes=SCOPES,
        redirect_uri=settings.google_redirect_uri,
        state=state,
    )
    if code_verifier:
        flow.code_verifier = code_verifier
    return flow


def get_calendar_status(session: Session, user_id: int) -> dict[str, Any]:
    auth_mode = "web" if is_web_oauth_mode() else "local"
    auth_start_url = "/api/calendar/auth/start" if is_web_oauth_mode() else None

    try:
        client_config = load_client_config()
    except GoogleCalendarNotConfiguredError as exc:
        return {
            "configured": False,
            "authenticated": False,
            "calendar_id": PRIMARY_CALENDAR_ID,
            "auth_mode": auth_mode,
            "auth_start_url": auth_start_url,
            "account_email": None,
            "message": str(exc),
        }

    configured = client_config is not None

    try:
        creds, account_email = load_credentials(
            session, user_id, allow_interactive=False
        )
    except Exception as exc:
        logger.warning("Stored Google token invalid for user %s: %s", user_id, exc)
        return {
            "configured": configured,
            "authenticated": False,
            "calendar_id": PRIMARY_CALENDAR_ID,
            "auth_mode": auth_mode,
            "auth_start_url": auth_start_url,
            "account_email": None,
            "message": "Stored Google token needs re-authentication.",
        }

    if creds and creds.valid:
        label = (
            f"Connected as {account_email}."
            if account_email
            else "Connected to primary Google Calendar."
        )
        return {
            "configured": True,
            "authenticated": True,
            "calendar_id": PRIMARY_CALENDAR_ID,
            "auth_mode": auth_mode,
            "auth_start_url": auth_start_url,
            "account_email": account_email,
            "message": label,
        }

    if not configured:
        return {
            "configured": False,
            "authenticated": False,
            "calendar_id": PRIMARY_CALENDAR_ID,
            "auth_mode": auth_mode,
            "auth_start_url": auth_start_url,
            "account_email": None,
            "message": "Server Google OAuth client is not configured yet (see SETUP_GOOGLE.md).",
        }

    return {
        "configured": True,
        "authenticated": False,
        "calendar_id": PRIMARY_CALENDAR_ID,
        "auth_mode": auth_mode,
        "auth_start_url": auth_start_url,
        "account_email": None,
        "message": "Connect your Google Calendar in Account -> Integrations.",
    }


def get_calendar_service(session: Session, user_id: int):
    creds, _ = load_credentials(session, user_id, allow_interactive=False)
    if not creds:
        if load_client_config() is None:
            raise GoogleCalendarNotConfiguredError(
                "Google Calendar is not configured on this server yet (see SETUP_GOOGLE.md)."
            )
        raise GoogleCalendarNotAuthenticatedError(
            "Your Google Calendar is not connected yet. Connect it from Account -> Integrations."
        )
    return build("calendar", "v3", credentials=creds, cache_discovery=False)


def format_google_event(raw: dict[str, Any]) -> dict[str, Any]:
    start_obj = raw.get("start", {})
    end_obj = raw.get("end", {})
    all_day = "date" in start_obj and "dateTime" not in start_obj
    return {
        "id": raw["id"],
        "summary": raw.get("summary") or "(Untitled Event)",
        "description": raw.get("description"),
        "location": raw.get("location"),
        "start": start_obj.get("date") if all_day else start_obj.get("dateTime", ""),
        "end": end_obj.get("date") if all_day else end_obj.get("dateTime", ""),
        "all_day": all_day,
        "html_link": raw.get("htmlLink"),
    }


def build_google_time(
    value: str, all_day: bool, *, for_patch: bool = False
) -> dict[str, Optional[str]]:
    if all_day:
        return {"date": value[:10], "dateTime": None} if for_patch else {"date": value[:10]}
    return {"dateTime": value, "date": None} if for_patch else {"dateTime": value}
