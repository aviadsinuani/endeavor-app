import logging
from typing import Any, Optional

from google.oauth2.credentials import Credentials
from google_auth_oauthlib.flow import Flow
from googleapiclient.discovery import build
from sqlmodel import Session

from .config import settings
from .services.google_oauth import (
    LOCAL_OAUTH_TIMEOUT_SECONDS,
    build_google_provider_status,
    create_google_web_oauth_flow,
    disconnect_oauth_provider,
    load_google_client_config,
    load_oauth_credentials,
    save_oauth_credentials,
)

logger = logging.getLogger("endeavor.google_calendar")

SCOPES = ["https://www.googleapis.com/auth/calendar"]
PRIMARY_CALENDAR_ID = "primary"
OAUTH_PROVIDER_KEY = "google_calendar"

__all__ = [
    "GoogleCalendarNotAuthenticatedError",
    "GoogleCalendarNotConfiguredError",
    "LOCAL_OAUTH_TIMEOUT_SECONDS",
    "OAUTH_PROVIDER_KEY",
    "PRIMARY_CALENDAR_ID",
    "SCOPES",
    "build_google_time",
    "create_web_oauth_flow",
    "disconnect_calendar",
    "format_google_event",
    "get_calendar_service",
    "get_calendar_status",
    "is_web_oauth_mode",
    "load_client_config",
    "load_credentials",
    "save_credentials",
]


class GoogleCalendarNotConfiguredError(RuntimeError):
    """Raised when app-level OAuth client credentials are missing or invalid."""


class GoogleCalendarNotAuthenticatedError(RuntimeError):
    """Raised when the user has not connected their Google Calendar."""


def load_client_config() -> Optional[dict[str, Any]]:
    return load_google_client_config(GoogleCalendarNotConfiguredError)


def is_web_oauth_mode() -> bool:
    return bool(settings.google_redirect_uri)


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
    return save_oauth_credentials(
        session,
        user_id,
        OAUTH_PROVIDER_KEY,
        creds,
        account_email=account_email,
        email_fetcher=_fetch_primary_calendar_email,
    )


def disconnect_calendar(session: Session, user_id: int) -> None:
    disconnect_oauth_provider(session, user_id, OAUTH_PROVIDER_KEY)


def load_credentials(
    session: Session,
    user_id: int,
    allow_interactive: bool = False,
) -> tuple[Optional[Credentials], Optional[str]]:
    return load_oauth_credentials(
        session,
        user_id,
        OAUTH_PROVIDER_KEY,
        SCOPES,
        allow_interactive=allow_interactive,
        is_web_mode=is_web_oauth_mode(),
        web_start_path="/api/calendar/auth/start",
        service_label="Google Calendar",
        not_configured_err=GoogleCalendarNotConfiguredError,
        not_authenticated_err=GoogleCalendarNotAuthenticatedError,
        client_config_loader=load_client_config,
        email_fetcher=_fetch_primary_calendar_email,
    )


def create_web_oauth_flow(
    state: Optional[str] = None,
    code_verifier: Optional[str] = None,
) -> Flow:
    return create_google_web_oauth_flow(
        SCOPES,
        settings.google_redirect_uri,
        missing_redirect_msg="GOOGLE_REDIRECT_URI is not configured for web OAuth flow.",
        not_configured_err=GoogleCalendarNotConfiguredError,
        client_config_loader=load_client_config,
        state=state,
        code_verifier=code_verifier,
    )


def get_calendar_status(session: Session, user_id: int) -> dict[str, Any]:
    web_mode = is_web_oauth_mode()
    return build_google_provider_status(
        is_web_mode=web_mode,
        auth_start_url="/api/calendar/auth/start" if web_mode else None,
        load_client_config_fn=load_client_config,
        load_creds_fn=lambda: load_credentials(
            session, user_id, allow_interactive=False
        ),
        not_configured_err=GoogleCalendarNotConfiguredError,
        connected_fallback_msg="Connected to primary Google Calendar.",
        expired_msg="Stored Google token needs re-authentication.",
        disconnected_msg="Connect your Google Calendar in Account -> Integrations.",
        log_label="Google Calendar",
        user_id=user_id,
        extra_fields={"calendar_id": PRIMARY_CALENDAR_ID},
    )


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
