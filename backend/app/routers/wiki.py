from fastapi import APIRouter, Depends, Request, Response
from sqlmodel import Session

from ..auth import get_current_user, require_user_id
from ..database import get_session
from ..services.github_pat import (
    GITHUB_WIKI_PROVIDER_KEY,
    connect_github_pat,
    disconnect_github,
    get_github_status,
    mint_github_token,
)
from ..models import User
from ..rate_limit import limiter
from ..schemas import (
    GitHubStatusResponse,
    GitHubTokenResponse,
    GitHubWikiConnectRequest,
)

router = APIRouter(prefix="/api/wiki", tags=["wiki"])


def _set_no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"


@router.get("/github/status", response_model=GitHubStatusResponse)
def github_wiki_status(
    response: Response,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> GitHubStatusResponse:
    """Return connection status for the user's independent GitHub Wiki Vault."""
    _set_no_store(response)
    user_id = require_user_id(current_user)
    return GitHubStatusResponse(
        **get_github_status(session, user_id, provider_key=GITHUB_WIKI_PROVIDER_KEY)
    )


@router.post("/github/connect", response_model=GitHubStatusResponse)
@limiter.limit("10/minute")
def connect_github_wiki(
    payload: GitHubWikiConnectRequest,
    request: Request,
    response: Response,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> GitHubStatusResponse:
    """Validate and save an encrypted Fine-Grained GitHub PAT for the Wiki Vault."""
    _set_no_store(response)
    user_id = require_user_id(current_user)
    status_data = connect_github_pat(
        session,
        user_id,
        token=payload.token,
        owner=payload.owner,
        repo=payload.repo,
        branch=payload.branch,
        provider_key=GITHUB_WIKI_PROVIDER_KEY,
        require_push=False,
    )
    return GitHubStatusResponse(**status_data)


@router.delete("/github/auth", response_model=GitHubStatusResponse)
def disconnect_github_wiki(
    response: Response,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> GitHubStatusResponse:
    """Disconnect the user's GitHub Wiki Vault without touching Journal credentials."""
    _set_no_store(response)
    user_id = require_user_id(current_user)
    disconnect_github(session, user_id, provider_key=GITHUB_WIKI_PROVIDER_KEY)
    return GitHubStatusResponse(
        **get_github_status(session, user_id, provider_key=GITHUB_WIKI_PROVIDER_KEY)
    )


@router.post("/github/token", response_model=GitHubTokenResponse)
@limiter.limit("30/minute")
def mint_github_wiki_token(
    request: Request,
    response: Response,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> GitHubTokenResponse:
    """Return RAM-only GitHub token + repo metadata for direct browser <-> Wiki Vault sync."""
    _set_no_store(response)
    user_id = require_user_id(current_user)
    return GitHubTokenResponse(
        **mint_github_token(session, user_id, provider_key=GITHUB_WIKI_PROVIDER_KEY)
    )
