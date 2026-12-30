from fastapi import APIRouter, Depends, Request, Response
from sqlmodel import Session

from ..auth import get_current_user, require_user_id
from ..database import get_session
from ..models import User
from ..rate_limit import limiter
from ..schemas import (
    ChatProviderConnectRequest,
    ChatProviderStatusResponse,
    ChatProviderTokenResponse,
)
from ..services.llm_chat_broker import (
    connect_llm_chat_provider,
    connect_llm_chat_providers,
    disconnect_llm_chat,
    get_llm_chat_status,
    mint_llm_chat_token,
)

router = APIRouter(prefix="/api/chat", tags=["chat"])


def _set_no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"


@router.get("/provider/status", response_model=ChatProviderStatusResponse)
def chat_provider_status(
    response: Response,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ChatProviderStatusResponse:
    """Return non-secret connection status for the user's BYOK AI Chat provider."""
    _set_no_store(response)
    user_id = require_user_id(current_user)
    return ChatProviderStatusResponse(**get_llm_chat_status(session, user_id))


@router.post("/provider/connect", response_model=ChatProviderStatusResponse)
@limiter.limit("10/minute")
def connect_chat_provider(
    payload: ChatProviderConnectRequest,
    request: Request,
    response: Response,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ChatProviderStatusResponse:
    """Validate and store Fernet-encrypted BYOK AI provider credentials for direct browser chat."""
    _set_no_store(response)
    user_id = require_user_id(current_user)
    if payload.providers is not None:
        status_data = connect_llm_chat_providers(
            session,
            user_id,
            entries=[entry.model_dump() for entry in payload.providers],
        )
    else:
        assert payload.provider is not None and payload.model is not None
        status_data = connect_llm_chat_provider(
            session,
            user_id,
            provider=payload.provider,
            api_key=payload.api_key,
            model=payload.model,
            fallback_model=payload.fallback_model,
            api_base=payload.api_base,
        )
    return ChatProviderStatusResponse(**status_data)


@router.delete("/provider", response_model=ChatProviderStatusResponse)
def delete_chat_provider(
    response: Response,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ChatProviderStatusResponse:
    """Disconnect and delete the user's encrypted BYOK AI provider credentials."""
    _set_no_store(response)
    user_id = require_user_id(current_user)
    disconnect_llm_chat(session, user_id)
    return ChatProviderStatusResponse(**get_llm_chat_status(session, user_id))


@router.post("/provider/token", response_model=ChatProviderTokenResponse)
@limiter.limit("30/minute")
def mint_chat_provider_token(
    request: Request,
    response: Response,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ChatProviderTokenResponse:
    """Return RAM-only BYOK AI provider credentials for direct browser <-> AI requests."""
    _set_no_store(response)
    user_id = require_user_id(current_user)
    return ChatProviderTokenResponse(**mint_llm_chat_token(session, user_id))
