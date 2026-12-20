from datetime import datetime, timezone
import logging
from typing import Any, Optional

from google.oauth2.credentials import Credentials
from google_auth_oauthlib.flow import Flow
from googleapiclient.discovery import build
from sqlmodel import Session

from .config import settings
from .google_calendar import (
    GoogleCalendarNotConfiguredError,
    load_client_config,
)
from .services.google_oauth import (
    build_google_provider_status,
    create_google_web_oauth_flow,
    disconnect_oauth_provider,
    load_oauth_credentials,
    save_oauth_credentials,
)

logger = logging.getLogger("endeavor.google_drive")

DRIVE_SCOPES = ["https://www.googleapis.com/auth/drive.file"]
DRIVE_PROVIDER_KEY = "google_drive"
TOKEN_REFRESH_BUFFER_SECONDS = 120


class GoogleDriveNotConfiguredError(RuntimeError):
    """Raised when app-level Google OAuth client credentials are missing or invalid."""


class GoogleDriveNotAuthenticatedError(RuntimeError):
    """Raised when the user's Google Drive connection is missing, revoked, or expired."""


def _load_drive_client_config() -> Optional[dict[str, Any]]:
    try:
        return load_client_config()
    except GoogleCalendarNotConfiguredError as exc:
        raise GoogleDriveNotConfiguredError(str(exc)) from exc


def is_drive_web_oauth_mode() -> bool:
    return bool(settings.resolved_google_drive_redirect_uri)


def _fetch_drive_user_email(creds: Credentials) -> Optional[str]:
    try:
        service = build("drive", "v3", credentials=creds, cache_discovery=False)
        about = service.about().get(fields="user(emailAddress)").execute()
        email = about.get("user", {}).get("emailAddress")
        return str(email) if email else None
    except Exception as exc:
        logger.debug("Could not resolve Google Drive user email: %s", exc)
        return None


def _compute_expires_in(creds: Credentials) -> int:
    expiry = getattr(creds, "expiry", None)
    if expiry is None:
        return 3600
    if expiry.tzinfo is None:
        expiry = expiry.replace(tzinfo=timezone.utc)
    remaining = int((expiry - datetime.now(timezone.utc)).total_seconds())
    return max(60, remaining)


def save_drive_credentials(
    session: Session,
    user_id: int,
    creds: Credentials,
    account_email: Optional[str] = None,
) -> Optional[str]:
    return save_oauth_credentials(
        session,
        user_id,
        DRIVE_PROVIDER_KEY,
        creds,
        account_email=account_email,
        email_fetcher=_fetch_drive_user_email,
    )


def disconnect_drive(session: Session, user_id: int) -> None:
    disconnect_oauth_provider(session, user_id, DRIVE_PROVIDER_KEY)


def load_drive_credentials(
    session: Session,
    user_id: int,
    *,
    allow_interactive: bool = False,
) -> tuple[Optional[Credentials], Optional[str]]:
    return load_oauth_credentials(
        session,
        user_id,
        DRIVE_PROVIDER_KEY,
        DRIVE_SCOPES,
        allow_interactive=allow_interactive,
        is_web_mode=is_drive_web_oauth_mode(),
        web_start_path="/api/journal/auth/start",
        service_label="Google Drive",
        not_configured_err=GoogleDriveNotConfiguredError,
        not_authenticated_err=GoogleDriveNotAuthenticatedError,
        client_config_loader=_load_drive_client_config,
        email_fetcher=_fetch_drive_user_email,
        refresh_buffer_seconds=TOKEN_REFRESH_BUFFER_SECONDS,
    )


def create_drive_web_oauth_flow(
    state: Optional[str] = None,
    code_verifier: Optional[str] = None,
) -> Flow:
    return create_google_web_oauth_flow(
        DRIVE_SCOPES,
        settings.resolved_google_drive_redirect_uri,
        missing_redirect_msg=(
            "GOOGLE_DRIVE_REDIRECT_URI (or GOOGLE_REDIRECT_URI) is not configured for web OAuth flow."
        ),
        not_configured_err=GoogleDriveNotConfiguredError,
        client_config_loader=_load_drive_client_config,
        state=state,
        code_verifier=code_verifier,
    )


def get_drive_status(session: Session, user_id: int) -> dict[str, Any]:
    web_mode = is_drive_web_oauth_mode()
    return build_google_provider_status(
        is_web_mode=web_mode,
        auth_start_url="/api/journal/auth/start" if web_mode else None,
        load_client_config_fn=_load_drive_client_config,
        load_creds_fn=lambda: load_drive_credentials(
            session, user_id, allow_interactive=False
        ),
        not_configured_err=GoogleDriveNotConfiguredError,
        connected_fallback_msg="Connected to Google Drive (Endeavor Journal).",
        expired_msg="Google Drive connection expired. Tap Reconnect to sync your journal.",
        disconnected_msg="Connect Google Drive to sync your journal across devices.",
        log_label="Google Drive",
        user_id=user_id,
    )


def mint_drive_access_token(session: Session, user_id: int) -> dict[str, Any]:
    """Mint a short-lived Google Drive access token for direct browser <-> Drive sync.

    Never returns the refresh token and never touches or logs journal content.
    """
    try:
        creds, account_email = load_drive_credentials(
            session, user_id, allow_interactive=False
        )
    except Exception as exc:
        logger.warning("Drive token refresh failed for user %s: %s", user_id, exc)
        raise GoogleDriveNotAuthenticatedError(
            "Google Drive session expired. Please reconnect Google Drive to sync."
        ) from exc

    if not creds or not creds.token:
        if _load_drive_client_config() is None:
            raise GoogleDriveNotConfiguredError(
                "Google Drive is not configured on this server yet (see SETUP_GOOGLE.md)."
            )
        raise GoogleDriveNotAuthenticatedError(
            "Google Drive is not connected. Connect Google Drive to sync your journal."
        )

    return {
        "access_token": creds.token,
        "expires_in": _compute_expires_in(creds),
        "account_email": account_email,
    }
