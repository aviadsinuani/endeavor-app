from typing import Optional

from fastapi import APIRouter, Depends, Query, Request, Response
from sqlmodel import Session, select

from ..auth import (
    get_agent_auth,
    get_current_user,
    require_agent_scopes,
    require_user_id,
)
from ..database import get_session
from ..models import AgentActionProposal, AgentApiKey, User
from ..rate_limit import limiter
from ..schemas import (
    AgentActionsRequest,
    AgentActionsResponse,
    AgentContextResponse,
    AgentMissionsPushRequest,
    AgentMissionsPushResponse,
    AgentProposalActionResponse,
    AgentProposalRead,
    ProposalStatus,
)
from ..services.agent_service import (
    approve_proposal,
    build_agent_context,
    dismiss_proposal,
    process_agent_actions,
    push_agent_missions,
    serialize_proposal,
)

router = APIRouter(prefix="/api/agent", tags=["agent"])
proposals_router = APIRouter(
    prefix="/api/account/agent-proposals", tags=["account-agent-proposals"]
)


def _set_no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"


@router.get("/context", response_model=AgentContextResponse)
@limiter.limit("30/minute")
def get_agent_context(
    request: Request,
    response: Response,
    agent_auth: tuple[User, AgentApiKey] = Depends(require_agent_scopes("todos:read")),
    session: Session = Depends(get_session),
) -> AgentContextResponse:
    """Return compact Endeavor state (todos, missions, upcoming events, pending proposals) for an AI agent."""
    _set_no_store(response)
    user, agent_key = agent_auth
    return build_agent_context(session, user, agent_key)


@router.post("/actions", response_model=AgentActionsResponse)
@limiter.limit("20/minute")
def submit_agent_actions(
    payload: AgentActionsRequest,
    request: Request,
    response: Response,
    agent_auth: tuple[User, AgentApiKey] = Depends(get_agent_auth),
    session: Session = Depends(get_session),
) -> AgentActionsResponse:
    """Submit a batch of validated todo/calendar actions under the key's Review or Free Range policy."""
    _set_no_store(response)
    user, agent_key = agent_auth
    return process_agent_actions(session, user, agent_key, payload)


@router.post("/missions", response_model=AgentMissionsPushResponse)
@limiter.limit("20/minute")
def upsert_agent_missions(
    payload: AgentMissionsPushRequest,
    request: Request,
    response: Response,
    agent_auth: tuple[User, AgentApiKey] = Depends(
        require_agent_scopes("missions:write")
    ),
    session: Session = Depends(get_session),
) -> AgentMissionsPushResponse:
    """Idempotently push Daily, Weekly, or Monthly Routine Missions into the user's Missions subsection."""
    _set_no_store(response)
    user, _agent_key = agent_auth
    user_id = require_user_id(user)
    return push_agent_missions(session, user_id, payload)


# --- User-Session Proposal Review Endpoints ---


@proposals_router.get("", response_model=list[AgentProposalRead])
def list_agent_proposals(
    response: Response,
    status_filter: Optional[ProposalStatus] = Query(default=None, alias="status"),
    limit: int = Query(default=50, ge=1, le=200),
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> list[AgentProposalRead]:
    """List AI agent proposals for the signed-in user (optionally filtered by status)."""
    _set_no_store(response)
    user_id = require_user_id(current_user)
    stmt = select(AgentActionProposal).where(AgentActionProposal.user_id == user_id)
    if status_filter is not None:
        stmt = stmt.where(AgentActionProposal.status == status_filter)
    stmt = stmt.order_by(AgentActionProposal.created_at.desc()).limit(limit)  # type: ignore[union-attr]
    rows = list(session.exec(stmt).all())
    return [serialize_proposal(row) for row in rows]


@proposals_router.post(
    "/{proposal_id}/approve", response_model=AgentProposalActionResponse
)
@limiter.limit("30/minute")
def approve_agent_proposal(
    proposal_id: int,
    request: Request,
    response: Response,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> AgentProposalActionResponse:
    """Approve and execute a queued AI agent proposal."""
    _set_no_store(response)
    user_id = require_user_id(current_user)
    proposal, result = approve_proposal(session, user_id, proposal_id)
    return AgentProposalActionResponse(
        proposal=serialize_proposal(proposal),
        result=result,
    )


@proposals_router.post(
    "/{proposal_id}/dismiss", response_model=AgentProposalRead
)
def dismiss_agent_proposal(
    proposal_id: int,
    response: Response,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> AgentProposalRead:
    """Dismiss a queued AI agent proposal without executing it."""
    _set_no_store(response)
    user_id = require_user_id(current_user)
    proposal = dismiss_proposal(session, user_id, proposal_id)
    return serialize_proposal(proposal)
