from datetime import datetime, timezone
import json

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import JSONResponse
from sqlalchemy import delete, update
from sqlmodel import Session, select

from ..auth import (
    SessionInfo,
    clear_session_cookie,
    generate_agent_api_key,
    get_current_session,
    get_current_user,
    hash_password,
    require_user_id,
    set_session_cookie,
    verify_password,
)
from ..database import get_session
from ..services.agent_service import serialize_agent_key
from ..services.github_pat import GITHUB_WIKI_PROVIDER_KEY, disconnect_github
from ..services.llm_chat_broker import disconnect_llm_chat
from ..google_calendar import disconnect_calendar
from ..google_drive import disconnect_drive
from ..models import AgentActionProposal, AgentApiKey, OAuthToken, TodoNode, User
from ..rate_limit import limiter
from ..schemas import (
    AccountDeleteRequest,
    AccountPasswordChange,
    AccountProfileUpdate,
    AgentApiKeyCreate,
    AgentApiKeyCreatedResponse,
    AgentApiKeyRead,
    AgentApiKeyUpdate,
    ChatPreferences,
    ChatPreferencesUpdate,
    JournalPreferences,
    JournalPreferencesUpdate,
    UserRead,
    WikiPreferences,
    WikiPreferencesUpdate,
    resolve_chat_prefs,
    resolve_journal_prefs,
    resolve_wiki_prefs,
)
from ..services.todo_service import build_export_tree, load_user_nodes

router = APIRouter(prefix="/api/account", tags=["account"])


@router.patch("/profile", response_model=UserRead)
def update_profile(
    payload: AccountProfileUpdate,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> User:
    updates = payload.model_dump(exclude_unset=True)

    if "display_name" in updates and updates["display_name"] is not None:
        current_user.display_name = updates["display_name"]

    if "timezone" in updates and updates["timezone"] is not None:
        current_user.timezone = updates["timezone"]

    session.add(current_user)
    session.commit()
    session.refresh(current_user)
    return current_user


@router.patch("/preferences", response_model=UserRead)
def update_preferences(
    payload: JournalPreferencesUpdate,
    response: Response,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> User:
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"

    current_prefs = resolve_journal_prefs(current_user.journal_prefs).model_dump()
    updates = payload.model_dump(exclude_unset=True, exclude_none=True)
    merged = JournalPreferences.model_validate({**current_prefs, **updates})
    current_user.journal_prefs = merged.model_dump_json()

    session.add(current_user)
    session.commit()
    session.refresh(current_user)
    return current_user


@router.patch("/wiki-preferences", response_model=UserRead)
def update_wiki_preferences(
    payload: WikiPreferencesUpdate,
    response: Response,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> User:
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"

    current_prefs = resolve_wiki_prefs(current_user.wiki_prefs).model_dump()
    updates = payload.model_dump(exclude_unset=True, exclude_none=True)
    merged = WikiPreferences.model_validate({**current_prefs, **updates})
    current_user.wiki_prefs = merged.model_dump_json()

    session.add(current_user)
    session.commit()
    session.refresh(current_user)
    return current_user


@router.patch("/chat-preferences", response_model=UserRead)
def update_chat_preferences(
    payload: ChatPreferencesUpdate,
    response: Response,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> User:
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"

    current_prefs = resolve_chat_prefs(current_user.chat_prefs).model_dump()
    updates = payload.model_dump(exclude_unset=True, exclude_none=True)
    if "autonomy_mode" in updates:
        updates["auto_apply_safe"] = updates["autonomy_mode"] != "review"
    elif "auto_apply_safe" in updates:
        updates["autonomy_mode"] = (
            "safe_auto" if updates["auto_apply_safe"] else "review"
        )
    merged = ChatPreferences.model_validate({**current_prefs, **updates})
    current_user.chat_prefs = merged.model_dump_json()

    session.add(current_user)
    session.commit()
    session.refresh(current_user)
    return current_user


@router.post("/password", status_code=status.HTTP_204_NO_CONTENT)
def change_password(
    payload: AccountPasswordChange,
    request: Request,
    response: Response,
    current_session: tuple[User, SessionInfo] = Depends(get_current_session),
    session: Session = Depends(get_session),
) -> None:
    current_user, session_info = current_session
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"

    if not verify_password(payload.current_password, current_user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Current password is incorrect",
        )

    current_user.password_hash = hash_password(payload.new_password)
    # Increment token_version so all other active sessions/devices are revoked immediately
    current_user.token_version += 1
    session.add(current_user)
    session.commit()
    session.refresh(current_user)
    set_session_cookie(
        response, request, current_user, remember_me=session_info.remember_me
    )


@router.post("/logout-all", status_code=status.HTTP_204_NO_CONTENT)
def logout_all_devices(
    request: Request,
    response: Response,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> None:
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"

    current_user.token_version += 1
    session.add(current_user)
    session.commit()
    clear_session_cookie(response, request)


@router.get("/export")
def export_account_data(
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> JSONResponse:
    user_id = require_user_id(current_user)
    nodes = load_user_nodes(session, user_id)

    export_payload = {
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "account": {
            "email": current_user.email,
            "display_name": current_user.display_name,
            "timezone": current_user.timezone,
            "journal_prefs": resolve_journal_prefs(
                current_user.journal_prefs
            ).model_dump(),
            "wiki_prefs": resolve_wiki_prefs(current_user.wiki_prefs).model_dump(),
            "chat_prefs": resolve_chat_prefs(current_user.chat_prefs).model_dump(),
        },
        "lists": build_export_tree(nodes),
    }

    return JSONResponse(
        content=export_payload,
        headers={
            "Content-Disposition": 'attachment; filename="endeavor-export.json"'
        },
    )


@router.delete("", status_code=status.HTTP_204_NO_CONTENT)
@limiter.limit("5/minute")
def delete_account(
    payload: AccountDeleteRequest,
    request: Request,
    response: Response,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> None:
    user_id = require_user_id(current_user)
    if not verify_password(payload.password, current_user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect password",
        )

    # Best-effort revoke & remove upstream Google / GitHub / BYOK AI integration tokens first
    disconnect_calendar(session, user_id)
    disconnect_drive(session, user_id)
    disconnect_github(session, user_id)
    disconnect_github(session, user_id, provider_key=GITHUB_WIKI_PROVIDER_KEY)
    disconnect_llm_chat(session, user_id)

    # Remove agent keys, proposals, OAuth tokens & break self-referencing links before deleting todos
    session.exec(
        delete(AgentActionProposal).where(AgentActionProposal.user_id == user_id)  # type: ignore[arg-type]
    )
    session.exec(delete(AgentApiKey).where(AgentApiKey.user_id == user_id))  # type: ignore[arg-type]
    session.exec(delete(OAuthToken).where(OAuthToken.user_id == user_id))  # type: ignore[arg-type]
    session.exec(
        update(TodoNode)
        .where(TodoNode.user_id == user_id)  # type: ignore[arg-type]
        .values(parent_id=None)
    )
    session.exec(delete(TodoNode).where(TodoNode.user_id == user_id))  # type: ignore[arg-type]
    session.delete(current_user)
    session.commit()
    clear_session_cookie(response, request)


# --- User-Session AI Agent API Key Management ---

MAX_ACTIVE_AGENT_KEYS_PER_USER = 20


def _set_no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"


@router.get("/agent-keys", response_model=list[AgentApiKeyRead])
def list_agent_keys(
    response: Response,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> list[AgentApiKeyRead]:
    _set_no_store(response)
    user_id = require_user_id(current_user)
    rows = list(
        session.exec(
            select(AgentApiKey)
            .where(AgentApiKey.user_id == user_id, AgentApiKey.is_revoked == False)  # noqa: E712
            .order_by(AgentApiKey.created_at.desc())  # type: ignore[union-attr]
        ).all()
    )
    return [serialize_agent_key(row) for row in rows]


@router.post(
    "/agent-keys",
    response_model=AgentApiKeyCreatedResponse,
    status_code=status.HTTP_201_CREATED,
)
@limiter.limit("10/minute")
def create_agent_key(
    payload: AgentApiKeyCreate,
    request: Request,
    response: Response,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> AgentApiKeyCreatedResponse:
    _set_no_store(response)
    user_id = require_user_id(current_user)
    active_keys = list(
        session.exec(
            select(AgentApiKey.id).where(
                AgentApiKey.user_id == user_id,
                AgentApiKey.is_revoked == False,  # noqa: E712
            )
        ).all()
    )
    if len(active_keys) >= MAX_ACTIVE_AGENT_KEYS_PER_USER:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Maximum of {MAX_ACTIVE_AGENT_KEYS_PER_USER} active Agent API keys reached. Revoke an unused key first.",
        )

    raw_key, key_prefix, key_hash = generate_agent_api_key()
    key_row = AgentApiKey(
        user_id=user_id,
        name=payload.name,
        key_prefix=key_prefix,
        key_hash=key_hash,
        scopes=json.dumps(list(payload.scopes)),
        require_review=payload.require_review,
        is_revoked=False,
        created_at=datetime.now(timezone.utc),
    )
    session.add(key_row)
    session.commit()
    session.refresh(key_row)
    base = serialize_agent_key(key_row)
    return AgentApiKeyCreatedResponse(**base.model_dump(), api_key=raw_key)


@router.patch("/agent-keys/{key_id}", response_model=AgentApiKeyRead)
def update_agent_key(
    key_id: int,
    payload: AgentApiKeyUpdate,
    response: Response,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> AgentApiKeyRead:
    _set_no_store(response)
    user_id = require_user_id(current_user)
    key_row = session.get(AgentApiKey, key_id)
    if key_row is None or key_row.user_id != user_id or key_row.is_revoked:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Agent API key not found"
        )

    updates = payload.model_dump(exclude_unset=True)
    if "name" in updates and updates["name"] is not None:
        key_row.name = updates["name"]
    if "scopes" in updates and updates["scopes"] is not None:
        key_row.scopes = json.dumps(list(updates["scopes"]))
    if "require_review" in updates and updates["require_review"] is not None:
        key_row.require_review = bool(updates["require_review"])

    session.add(key_row)
    session.commit()
    session.refresh(key_row)
    return serialize_agent_key(key_row)


@router.delete("/agent-keys/{key_id}", status_code=status.HTTP_204_NO_CONTENT)
def revoke_agent_key(
    key_id: int,
    response: Response,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> None:
    _set_no_store(response)
    user_id = require_user_id(current_user)
    key_row = session.get(AgentApiKey, key_id)
    if key_row is None or key_row.user_id != user_id or key_row.is_revoked:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Agent API key not found"
        )
    key_row.is_revoked = True
    session.add(key_row)
    session.commit()
