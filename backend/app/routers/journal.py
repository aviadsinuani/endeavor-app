import hmac
import logging
from typing import Optional
from urllib.parse import urlencode

from fastapi import APIRouter, Depends, Query, Request, Response, status
from fastapi.responses import RedirectResponse
from sqlmodel import Session

from ..auth import (
    DRIVE_OAUTH_STATE_COOKIE_NAME,
    clear_oauth_state_cookie,
    get_current_user,
    get_optional_user,
    read_oauth_state_cookie,
    require_user_id,
    set_oauth_state_cookie,
)
from ..config import settings
from ..database import get_session
from ..services.github_pat import (
    connect_github_pat,
    disconnect_github,
    get_github_status,
    mint_github_token,
)
from ..google_drive import (
    DRIVE_PROVIDER_KEY,
    create_drive_web_oauth_flow,
    disconnect_drive,
    get_drive_status,
    load_drive_credentials,
    mint_drive_access_token,
    save_drive_credentials,
)
from ..models import User
from ..rate_limit import limiter
from ..schemas import (
    GitHubConnectRequest,
    GitHubStatusResponse,
    GitHubTokenResponse,
    JournalStatusResponse,
    JournalTokenResponse,
)

logger = logging.getLogger("endeavor.routers.journal")

router = APIRouter(prefix="/api/journal", tags=["journal"])


def _set_no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"


def _journal_redirect(params: dict[str, str]) -> str:
    merged = {"tab": "journal", **params}
    base = settings.frontend_url.rstrip("/") if settings.frontend_url != "/" else ""
    sep = "&" if "?" in base else "?"
    target = base if base else "/"
    return f"{target}{sep}{urlencode(merged)}"


@router.get("/status", response_model=JournalStatusResponse)
def journal_status(
    response: Response,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> JournalStatusResponse:
    _set_no_store(response)
    user_id = require_user_id(current_user)
    return JournalStatusResponse(**get_drive_status(session, user_id))


@router.post("/auth", response_model=JournalStatusResponse)
def authenticate_drive_local(
    response: Response,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> JournalStatusResponse:
    """Trigger local desktop OAuth2 consent flow for Google Drive (drive.file scope)."""
    _set_no_store(response)
    user_id = require_user_id(current_user)
    load_drive_credentials(session, user_id, allow_interactive=True)
    return JournalStatusResponse(**get_drive_status(session, user_id))


@router.delete("/auth", response_model=JournalStatusResponse)
def disconnect_user_drive(
    response: Response,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> JournalStatusResponse:
    """Disconnect Google Drive for the signed-in user and revoke/delete stored token."""
    _set_no_store(response)
    user_id = require_user_id(current_user)
    disconnect_drive(session, user_id)
    return JournalStatusResponse(**get_drive_status(session, user_id))


@router.get("/auth/start")
def journal_auth_start(
    request: Request,
    current_user: User = Depends(get_current_user),
) -> RedirectResponse:
    """Begin headless/cloud web OAuth2 redirect flow for Google Drive."""
    user_id = require_user_id(current_user)
    flow = create_drive_web_oauth_flow()
    authorization_url, state = flow.authorization_url(
        access_type="offline",
        include_granted_scopes="false",
        prompt="consent",
    )

    response = RedirectResponse(url=authorization_url, status_code=status.HTTP_302_FOUND)
    _set_no_store(response)
    set_oauth_state_cookie(
        response,
        request,
        user_id=user_id,
        state=state,
        code_verifier=flow.code_verifier,
        provider=DRIVE_PROVIDER_KEY,
        cookie_name=DRIVE_OAUTH_STATE_COOKIE_NAME,
    )
    return response


@router.get("/auth/callback")
def journal_auth_callback(
    request: Request,
    code: Optional[str] = Query(default=None),
    state: Optional[str] = Query(default=None),
    error: Optional[str] = Query(default=None),
    current_user: Optional[User] = Depends(get_optional_user),
    session: Session = Depends(get_session),
) -> RedirectResponse:
    """Complete web OAuth2 flow and store encrypted Google Drive refresh token."""
    if current_user is None or current_user.id is None:
        response = RedirectResponse(
            url=_journal_redirect({"journal_error": "session_required"}),
            status_code=status.HTTP_302_FOUND,
        )
        _set_no_store(response)
        clear_oauth_state_cookie(
            response, request, cookie_name=DRIVE_OAUTH_STATE_COOKIE_NAME
        )
        return response

    user_id = current_user.id

    if error:
        safe_code = "access_denied" if error == "access_denied" else "oauth_denied"
        logger.warning(
            "Google Drive OAuth returned error=%s for user %s", error, user_id
        )
        response = RedirectResponse(
            url=_journal_redirect({"journal_error": safe_code}),
            status_code=status.HTTP_302_FOUND,
        )
        _set_no_store(response)
        clear_oauth_state_cookie(
            response, request, cookie_name=DRIVE_OAUTH_STATE_COOKIE_NAME
        )
        return response

    stored_state = read_oauth_state_cookie(
        request, cookie_name=DRIVE_OAUTH_STATE_COOKIE_NAME
    )
    if (
        not stored_state
        or not state
        or not code
        or stored_state.get("uid") != user_id
        or stored_state.get("provider") != DRIVE_PROVIDER_KEY
        or not hmac.compare_digest(str(stored_state.get("state", "")), state)
    ):
        response = RedirectResponse(
            url=_journal_redirect({"journal_error": "invalid_oauth_state"}),
            status_code=status.HTTP_302_FOUND,
        )
        _set_no_store(response)
        clear_oauth_state_cookie(
            response, request, cookie_name=DRIVE_OAUTH_STATE_COOKIE_NAME
        )
        return response

    try:
        flow = create_drive_web_oauth_flow(
            state=state,
            code_verifier=stored_state.get("code_verifier"),
        )
        flow.fetch_token(code=code)
        save_drive_credentials(session, user_id, flow.credentials)
    except Exception:
        logger.exception("Google Drive OAuth token exchange failed for user %s", user_id)
        response = RedirectResponse(
            url=_journal_redirect({"journal_error": "token_exchange_failed"}),
            status_code=status.HTTP_302_FOUND,
        )
        _set_no_store(response)
        clear_oauth_state_cookie(
            response, request, cookie_name=DRIVE_OAUTH_STATE_COOKIE_NAME
        )
        return response

    response = RedirectResponse(
        url=_journal_redirect({"journal": "connected"}),
        status_code=status.HTTP_302_FOUND,
    )
    _set_no_store(response)
    clear_oauth_state_cookie(
        response, request, cookie_name=DRIVE_OAUTH_STATE_COOKIE_NAME
    )
    return response


@router.post("/token", response_model=JournalTokenResponse)
@limiter.limit("30/minute")
def mint_journal_token(
    request: Request,
    response: Response,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> JournalTokenResponse:
    """Return a short-lived Google Drive access token for direct client-to-Drive sync."""
    _set_no_store(response)
    user_id = require_user_id(current_user)
    return JournalTokenResponse(**mint_drive_access_token(session, user_id))


# --- Optional GitHub Repository Storage for Journal ---


@router.get("/github/status", response_model=GitHubStatusResponse)
def github_journal_status(
    response: Response,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> GitHubStatusResponse:
    _set_no_store(response)
    user_id = require_user_id(current_user)
    return GitHubStatusResponse(**get_github_status(session, user_id))


@router.post("/github/connect", response_model=GitHubStatusResponse)
@limiter.limit("10/minute")
def connect_github_journal(
    payload: GitHubConnectRequest,
    request: Request,
    response: Response,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> GitHubStatusResponse:
    """Validate and save an encrypted Fine-Grained GitHub PAT for private journal sync."""
    _set_no_store(response)
    user_id = require_user_id(current_user)
    status_data = connect_github_pat(
        session,
        user_id,
        token=payload.token,
        owner=payload.owner,
        repo=payload.repo,
        branch=payload.branch,
    )
    return GitHubStatusResponse(**status_data)


@router.delete("/github/auth", response_model=GitHubStatusResponse)
def disconnect_github_journal(
    response: Response,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> GitHubStatusResponse:
    _set_no_store(response)
    user_id = require_user_id(current_user)
    disconnect_github(session, user_id)
    return GitHubStatusResponse(**get_github_status(session, user_id))


@router.post("/github/token", response_model=GitHubTokenResponse)
@limiter.limit("30/minute")
def mint_github_journal_token(
    request: Request,
    response: Response,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> GitHubTokenResponse:
    """Return RAM-only GitHub token + repo metadata for direct browser <-> GitHub sync."""
    _set_no_store(response)
    user_id = require_user_id(current_user)
    return GitHubTokenResponse(**mint_github_token(session, user_id))
