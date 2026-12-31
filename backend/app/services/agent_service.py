from datetime import date, datetime, timedelta, timezone
import json
import logging
from typing import Any, Literal, Optional, cast
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import HTTPException, status
from googleapiclient.errors import HttpError
from sqlalchemy import delete, update
from sqlmodel import Session, select

from ..auth import parse_agent_scopes
from ..google_calendar import (
    PRIMARY_CALENDAR_ID,
    GoogleCalendarNotAuthenticatedError,
    GoogleCalendarNotConfiguredError,
    build_google_time,
    format_google_event,
    get_calendar_service,
)
from ..models import AgentActionProposal, AgentApiKey, TodoNode, User
from ..schemas import (
    AgentActionItem,
    AgentActionResultItem,
    AgentActionsRequest,
    AgentActionsResponse,
    AgentApiKeyRead,
    AgentContextResponse,
    AgentMissionsPushRequest,
    AgentMissionsPushResponse,
    AgentProposalRead,
    CalendarEventRead,
    MissionBucketRead,
    MissionCadence,
    MissionsResponse,
    ProposalStatus,
    UserMissionsManageRequest,
)
from .todo_service import (
    build_export_tree,
    build_tree_index,
    ensure_utc,
    is_descendant,
    load_user_nodes,
    require_node_id,
    serialize_node,
)

logger = logging.getLogger("endeavor.services.agent")

MAX_ACTIONS_PER_REQUEST = 15
MAX_DELETES_PER_REQUEST = 5

MISSION_TITLES: dict[MissionCadence, str] = {
    "daily": "Daily Missions",
    "weekly": "Weekly Missions",
    "monthly": "Monthly Missions",
}
MISSION_CADENCES: tuple[MissionCadence, ...] = ("daily", "weekly", "monthly")


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def serialize_agent_key(key_row: AgentApiKey) -> AgentApiKeyRead:
    if key_row.id is None:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="AgentApiKey record is missing primary key",
        )
    return AgentApiKeyRead(
        id=key_row.id,
        name=key_row.name,
        key_prefix=key_row.key_prefix,
        scopes=parse_agent_scopes(key_row.scopes),
        require_review=key_row.require_review,
        is_revoked=key_row.is_revoked,
        last_used_at=(
            ensure_utc(key_row.last_used_at) if key_row.last_used_at else None
        ),
        created_at=ensure_utc(key_row.created_at),
    )


def serialize_proposal(row: AgentActionProposal) -> AgentProposalRead:
    if row.id is None:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="AgentActionProposal record is missing primary key",
        )
    try:
        payload = json.loads(row.payload_json)
        if not isinstance(payload, dict):
            payload = {}
    except (ValueError, TypeError):
        payload = {}

    return AgentProposalRead(
        id=row.id,
        agent_key_id=row.agent_key_id,
        agent_name=row.agent_name,
        target_type=cast(Literal["todo", "calendar"], row.target_type),
        action=cast(Literal["create", "update", "delete"], row.action),
        payload=payload,
        reason=row.reason,
        status=cast(ProposalStatus, row.status),
        error_detail=row.error_detail,
        created_at=ensure_utc(row.created_at),
        resolved_at=ensure_utc(row.resolved_at) if row.resolved_at else None,
    )


# --- Missions ---


def build_missions_response(all_nodes: list[TodoNode]) -> MissionsResponse:
    _, children_map = build_tree_index(all_nodes)
    memo: dict[int, tuple[int, int]] = {}

    roots_by_cadence: dict[str, TodoNode] = {}
    for node in all_nodes:
        if (
            node.is_mission_root
            and node.mission_cadence in MISSION_TITLES
            and node.mission_cadence not in roots_by_cadence
        ):
            roots_by_cadence[node.mission_cadence] = node

    buckets: dict[MissionCadence, MissionBucketRead] = {}
    for cadence in MISSION_CADENCES:
        root = roots_by_cadence.get(cadence)
        if root is None or root.id is None:
            buckets[cadence] = MissionBucketRead(
                cadence=cadence,
                list_id=None,
                title=MISSION_TITLES[cadence],
                mission_period=None,
                total_tasks=0,
                completed_tasks=0,
                completion_percent=0,
                tasks=[],
            )
            continue

        direct_children = children_map.get(root.id, [])
        serialized_tasks = [
            serialize_node(child, children_map, memo)
            for child in direct_children
            if not child.is_list
        ]
        total = len(serialized_tasks)
        completed = sum(1 for t in serialized_tasks if t.is_completed)
        percent = round((completed / total) * 100) if total > 0 else 0
        period = root.mission_period or next(
            (t.mission_period for t in serialized_tasks if t.mission_period),
            None,
        )
        buckets[cadence] = MissionBucketRead(
            cadence=cadence,
            list_id=root.id,
            title=root.title,
            mission_period=period,
            total_tasks=total,
            completed_tasks=completed,
            completion_percent=percent,
            tasks=serialized_tasks,
        )

    return MissionsResponse(
        daily=buckets["daily"],
        weekly=buckets["weekly"],
        monthly=buckets["monthly"],
    )


def push_agent_missions(
    session: Session,
    user_id: int,
    payload: AgentMissionsPushRequest,
) -> AgentMissionsPushResponse:
    """Idempotently find/create the cadence mission root and populate/rotate missions."""
    root = session.exec(
        select(TodoNode).where(
            TodoNode.user_id == user_id,
            TodoNode.is_mission_root == True,  # noqa: E712
            TodoNode.mission_cadence == payload.cadence,
        )
    ).first()

    now = _utc_now()
    if root is None:
        root = TodoNode(
            user_id=user_id,
            parent_id=None,
            title=MISSION_TITLES[payload.cadence],
            is_list=True,
            is_completed=False,
            position=0,
            created_at=now,
            created_by="agent",
            is_mission_root=True,
            mission_cadence=payload.cadence,
            mission_period=payload.period,
        )
        session.add(root)
        session.flush()

    root_id = require_node_id(root)
    existing_children = list(
        session.exec(
            select(TodoNode).where(
                TodoNode.user_id == user_id,
                TodoNode.parent_id == root_id,
            )
        ).all()
    )

    # Idempotent: if this exact period already exists on any child mission, skip duplicating
    if any(child.mission_period == payload.period for child in existing_children):
        missions_resp = build_missions_response(load_user_nodes(session, user_id))
        return AgentMissionsPushResponse(
            cadence=payload.cadence,
            period=payload.period,
            list_id=root_id,
            created_count=0,
            skipped_existing=True,
            rotated_count=0,
            bucket=getattr(missions_resp, payload.cadence),
        )

    rotated_count = 0
    if payload.replace_previous:
        stale_ids = [
            child.id
            for child in existing_children
            if child.id is not None and child.mission_period != payload.period
        ]
        if stale_ids:
            rotated_count = len(stale_ids)
            session.exec(
                update(TodoNode)
                .where(TodoNode.user_id == user_id, TodoNode.id.in_(stale_ids))  # type: ignore[union-attr, arg-type]
                .values(parent_id=None)
            )
            session.exec(
                delete(TodoNode).where(
                    TodoNode.user_id == user_id,
                    TodoNode.id.in_(stale_ids),  # type: ignore[union-attr]
                )
            )

    root.mission_period = payload.period
    root.created_by = "agent"
    session.add(root)

    base_pos = 0
    if not payload.replace_previous:
        base_pos = max((c.position for c in existing_children), default=-1) + 1

    for offset, item in enumerate(payload.missions):
        session.add(
            TodoNode(
                user_id=user_id,
                parent_id=root_id,
                title=item.title,
                is_list=False,
                is_completed=False,
                due_date=item.due_date,
                position=base_pos + offset,
                created_at=now,
                created_by="agent",
                is_mission_root=False,
                mission_cadence=payload.cadence,
                mission_period=payload.period,
                agent_reason=item.reason,
            )
        )

    session.commit()

    missions_resp = build_missions_response(load_user_nodes(session, user_id))
    return AgentMissionsPushResponse(
        cadence=payload.cadence,
        period=payload.period,
        list_id=root_id,
        created_count=len(payload.missions),
        skipped_existing=False,
        rotated_count=rotated_count,
        bucket=getattr(missions_resp, payload.cadence),
    )


def resolve_default_mission_period(
    cadence: MissionCadence,
    tz_name: Optional[str],
    *,
    now_utc: Optional[datetime] = None,
) -> str:
    """Compute the active mission period string in the user's local timezone.

    Matches the Shabbat-anchored weekly convention used by `compile_wiki.py`:
      - `daily`   -> `YYYY-MM-DD`
      - `weekly`  -> `shabbat-YYYY-MM-DD` (most recent Saturday on or before today)
      - `monthly` -> `YYYY-MM`
    """
    utc_now = now_utc if now_utc is not None else _utc_now()
    if utc_now.tzinfo is None:
        utc_now = utc_now.replace(tzinfo=timezone.utc)
    try:
        tz: Any = ZoneInfo((tz_name or "UTC").strip() or "UTC")
    except (ZoneInfoNotFoundError, KeyError, ValueError):
        tz = timezone.utc

    local_day = utc_now.astimezone(tz).date()
    if cadence == "daily":
        return local_day.isoformat()
    if cadence == "weekly":
        days_since_shabbat = (local_day.weekday() - 5) % 7
        shabbat_anchor = local_day - timedelta(days=days_since_shabbat)
        return f"shabbat-{shabbat_anchor.isoformat()}"
    return local_day.strftime("%Y-%m")


def manage_user_missions(
    session: Session,
    user: User,
    payload: UserMissionsManageRequest,
    *,
    now_utc: Optional[datetime] = None,
) -> MissionsResponse:
    """User-session mutation for Daily/Weekly/Monthly routine missions (`add`, `swap`, `replace`)."""
    if user.id is None:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="User record missing ID",
        )
    user_id = user.id
    now = now_utc if now_utc is not None else _utc_now()
    resolved_period = payload.period or resolve_default_mission_period(
        payload.cadence, user.timezone, now_utc=now
    )

    root = session.exec(
        select(TodoNode).where(
            TodoNode.user_id == user_id,
            TodoNode.is_mission_root == True,  # noqa: E712
            TodoNode.mission_cadence == payload.cadence,
        )
    ).first()

    if payload.mode == "swap":
        if root is None or root.id is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"No active {payload.cadence} missions list found",
            )
        target = (
            session.get(TodoNode, payload.replace_node_id)
            if payload.replace_node_id is not None
            else None
        )
        if target is None or target.user_id != user_id:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Mission item not found",
            )
        if target.is_list or target.is_mission_root or target.parent_id != root.id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Target item is not a mission in the selected cadence",
            )

        replacement = payload.missions[0]
        target.title = replacement.title
        target.agent_reason = replacement.reason
        target.due_date = replacement.due_date
        target.is_completed = False
        target.completed_at = None
        target.created_by = "agent"
        target.mission_cadence = payload.cadence
        if payload.period is not None:
            target.mission_period = resolved_period
            root.mission_period = resolved_period
            session.add(root)
        elif not target.mission_period:
            target.mission_period = root.mission_period or resolved_period
        session.add(target)
        session.commit()
        return build_missions_response(load_user_nodes(session, user_id))

    # mode == "add" or mode == "replace"
    if payload.mode == "replace" and len(payload.missions) == 0 and root is None:
        return build_missions_response(load_user_nodes(session, user_id))

    if root is None:
        root = TodoNode(
            user_id=user_id,
            parent_id=None,
            title=MISSION_TITLES[payload.cadence],
            is_list=True,
            is_completed=False,
            position=0,
            created_at=now,
            created_by="agent",
            is_mission_root=True,
            mission_cadence=payload.cadence,
            mission_period=resolved_period,
        )
        session.add(root)
        session.flush()

    root_id = require_node_id(root)
    existing_children = list(
        session.exec(
            select(TodoNode).where(
                TodoNode.user_id == user_id,
                TodoNode.parent_id == root_id,
            )
        ).all()
    )

    if payload.mode == "replace":
        existing_ids = [c.id for c in existing_children if c.id is not None]
        if existing_ids:
            session.exec(
                update(TodoNode)
                .where(TodoNode.user_id == user_id, TodoNode.id.in_(existing_ids))  # type: ignore[union-attr, arg-type]
                .values(parent_id=None)
            )
            session.exec(
                delete(TodoNode).where(
                    TodoNode.user_id == user_id,
                    TodoNode.id.in_(existing_ids),  # type: ignore[union-attr]
                )
            )
        root.mission_period = resolved_period
        effective_period = resolved_period
        base_pos = 0
    else:
        # mode == "add"
        if payload.period is not None or not root.mission_period:
            root.mission_period = resolved_period
        effective_period = payload.period or root.mission_period or resolved_period
        base_pos = max((c.position for c in existing_children), default=-1) + 1

    root.created_by = "agent"
    session.add(root)

    for offset, item in enumerate(payload.missions):
        session.add(
            TodoNode(
                user_id=user_id,
                parent_id=root_id,
                title=item.title,
                is_list=False,
                is_completed=False,
                due_date=item.due_date,
                position=base_pos + offset,
                created_at=now,
                created_by="agent",
                is_mission_root=False,
                mission_cadence=payload.cadence,
                mission_period=effective_period,
                agent_reason=item.reason,
            )
        )

    session.commit()
    return build_missions_response(load_user_nodes(session, user_id))


# --- Agent Context ---


def build_agent_context(
    session: Session,
    user: User,
    agent_key: AgentApiKey,
) -> AgentContextResponse:
    if user.id is None:
        raise HTTPException(status_code=500, detail="User record missing ID")
    user_id = user.id
    all_nodes = load_user_nodes(session, user_id)
    missions = build_missions_response(all_nodes)
    _, children_map = build_tree_index(all_nodes)
    mission_subtree_ids: set[int] = set()
    for node in all_nodes:
        if node.is_mission_root and node.id is not None:
            mission_subtree_ids.update(_collect_subtree_ids(node.id, children_map))
    regular_nodes = [n for n in all_nodes if n.id not in mission_subtree_ids]
    todo_tree = build_export_tree(regular_nodes)

    granted_scopes = set(parse_agent_scopes(agent_key.scopes))
    calendar_connected = False
    upcoming_events: list[CalendarEventRead] = []
    if "calendar:read" in granted_scopes:
        now = _utc_now()
        try:
            service = get_calendar_service(session, user_id)
            resp = (
                service.events()
                .list(
                    calendarId=PRIMARY_CALENDAR_ID,
                    timeMin=now.isoformat(),
                    timeMax=(now + timedelta(days=7)).isoformat(),
                    maxResults=100,
                    singleEvents=True,
                    orderBy="startTime",
                )
                .execute()
            )
            calendar_connected = True
            upcoming_events = [
                CalendarEventRead(**format_google_event(item))
                for item in resp.get("items", [])
            ]
        except (GoogleCalendarNotConfiguredError, GoogleCalendarNotAuthenticatedError):
            calendar_connected = False
            upcoming_events = []
        except Exception as exc:
            logger.warning("Agent context calendar fetch skipped for user %s: %s", user_id, exc)
            calendar_connected = False
            upcoming_events = []

    pending_rows = list(
        session.exec(
            select(AgentActionProposal)
            .where(
                AgentActionProposal.user_id == user_id,
                AgentActionProposal.status == "pending",
            )
            .order_by(AgentActionProposal.created_at.desc())  # type: ignore[union-attr]
            .limit(100)
        ).all()
    )

    return AgentContextResponse(
        timezone=user.timezone or "UTC",
        generated_at=_utc_now(),
        todos=todo_tree,
        missions=missions,
        calendar_connected=calendar_connected,
        upcoming_events=upcoming_events,
        pending_proposals=[serialize_proposal(r) for r in pending_rows],
    )


# --- Action Sandbox, Execution & Proposal Approval ---


def _action_target_and_verb(
    action_type: str,
) -> tuple[Literal["todo", "calendar"], Literal["create", "update", "delete"]]:
    target, verb = action_type.split("_", 1)
    return (
        cast(Literal["todo", "calendar"], target),
        cast(Literal["create", "update", "delete"], verb),
    )


def _extract_action_payload(item: AgentActionItem) -> dict[str, Any]:
    raw = item.model_dump(mode="json", exclude_unset=True)
    raw.pop("type", None)
    raw.pop("reason", None)
    return raw


def _is_ai_owned_todo_action(
    session: Session,
    user_id: int,
    item: AgentActionItem,
) -> bool:
    """Enforce the exact sandbox ownership boundary:
    - `todo_create` at root (`parent_id is None`, always a new AI list) -> AI-owned.
    - `todo_create` inside an existing parent list -> AI-owned iff `parent.created_by == "agent"`
      and not a system `is_mission_root`.
    - `todo_update` -> AI-owned iff target `node.created_by == "agent"`, not `is_mission_root`,
      and (if moving) target parent is AI-owned and not `is_mission_root`.
    - `todo_delete` -> AI-owned iff target `node.created_by == "agent"`, not `is_mission_root`,
      AND every descendant in its subtree also has `created_by == "agent"`.
    - All `calendar_*` actions -> NEVER AI-owned.
    """
    if item.type == "todo_create":
        if item.parent_id is None:
            return True
        parent = session.get(TodoNode, item.parent_id)
        if parent is None or parent.user_id != user_id or parent.is_mission_root:
            return False
        return parent.created_by == "agent"

    if item.type in ("todo_update", "todo_delete"):
        if item.node_id is None:
            return False
        node = session.get(TodoNode, item.node_id)
        if node is None or node.user_id != user_id or node.is_mission_root:
            return False
        if item.type == "todo_update" and "parent_id" in item.model_fields_set:
            if item.parent_id is not None:
                dest = session.get(TodoNode, item.parent_id)
                if (
                    dest is None
                    or dest.user_id != user_id
                    or dest.created_by != "agent"
                    or dest.is_mission_root
                ):
                    return False
        if item.type == "todo_delete" and node.id is not None:
            all_nodes = load_user_nodes(session, user_id)
            by_id, children_map = build_tree_index(all_nodes)
            subtree_ids = _collect_subtree_ids(node.id, children_map)
            if any(
                by_id[nid].created_by != "agent" or by_id[nid].is_mission_root
                for nid in subtree_ids
                if nid in by_id
            ):
                return False
        return node.created_by == "agent"

    return False


def _collect_subtree_ids(
    root_id: int, children_map: dict[Optional[int], list[TodoNode]]
) -> list[int]:
    collected: list[int] = []
    stack = [root_id]
    seen: set[int] = set()
    while stack:
        current_id = stack.pop()
        if current_id in seen:
            continue
        seen.add(current_id)
        collected.append(current_id)
        for child in children_map.get(current_id, []):
            if child.id is not None:
                stack.append(child.id)
    return collected


def execute_todo_payload(
    session: Session,
    user_id: int,
    verb: Literal["create", "update", "delete"],
    payload: dict[str, Any],
    reason: str,
) -> dict[str, Any]:
    """Execute a validated todo create/update/delete operation scoped to `user_id`."""
    if verb == "create":
        parent_id = payload.get("parent_id")
        is_list = bool(payload.get("is_list", False))
        if parent_id is None:
            is_list = True
        else:
            parent = session.get(TodoNode, parent_id)
            if parent is None or parent.user_id != user_id:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Parent list not found",
                )
            if not parent.is_list:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot add items inside a non-list task",
                )
            if parent.is_mission_root:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Mission root lists can only be updated via /api/agent/missions",
                )

        siblings = list(
            session.exec(
                select(TodoNode).where(
                    TodoNode.user_id == user_id,
                    TodoNode.parent_id == parent_id,
                )
            ).all()
        )
        raw_pos = payload.get("position")
        next_position = (
            int(raw_pos)
            if raw_pos is not None
            else (max((s.position for s in siblings), default=-1) + 1)
        )
        raw_due = payload.get("due_date")
        due_date = (
            date.fromisoformat(raw_due)
            if isinstance(raw_due, str) and raw_due
            else (raw_due if isinstance(raw_due, date) else None)
        )
        now = _utc_now()
        is_completed = False if is_list else bool(payload.get("is_completed", False))
        node = TodoNode(
            user_id=user_id,
            parent_id=parent_id,
            title=str(payload["title"]).strip(),
            is_list=is_list,
            is_completed=is_completed,
            due_date=due_date,
            position=next_position,
            created_at=now,
            completed_at=now if is_completed else None,
            created_by="agent",
            is_mission_root=False,
            agent_reason=reason,
        )
        session.add(node)
        session.commit()
        session.refresh(node)
        return serialize_node(node, {}, {}).model_dump(mode="json")

    if verb == "update":
        node_id = payload.get("node_id")
        node = session.get(TodoNode, node_id) if node_id is not None else None
        if node is None or node.user_id != user_id:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Todo node not found",
            )
        if node.is_mission_root:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="System mission root lists cannot be modified via /api/agent/actions",
            )

        if "title" in payload and payload["title"] is not None:
            node.title = str(payload["title"]).strip()

        if "is_completed" in payload and payload["is_completed"] is not None:
            if node.is_list and payload["is_completed"] is True:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Lists cannot be marked completed directly",
                )
            next_completed = False if node.is_list else bool(payload["is_completed"])
            if next_completed != node.is_completed:
                node.completed_at = _utc_now() if next_completed else None
            elif next_completed and node.completed_at is None:
                node.completed_at = _utc_now()
            node.is_completed = next_completed

        if "parent_id" in payload:
            new_parent_id = payload["parent_id"]
            if new_parent_id == node.id:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="A node cannot be its own parent",
                )
            if new_parent_id is not None:
                all_nodes = load_user_nodes(session, user_id)
                by_id, _ = build_tree_index(all_nodes)
                new_parent = by_id.get(new_parent_id)
                if new_parent is None or not new_parent.is_list:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Target parent must be an existing list",
                    )
                if new_parent.is_mission_root:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Cannot move items into a system mission root list",
                    )
                if node.id is not None and is_descendant(new_parent_id, node.id, by_id):
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Cannot move a list into its own descendant",
                    )
            elif not node.is_list:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Top-level items must be lists",
                )
            node.parent_id = new_parent_id

        if "due_date" in payload:
            raw_due = payload["due_date"]
            node.due_date = (
                date.fromisoformat(raw_due)
                if isinstance(raw_due, str) and raw_due
                else (raw_due if isinstance(raw_due, date) else None)
            )

        if "position" in payload and payload["position"] is not None:
            node.position = int(payload["position"])

        session.add(node)
        session.commit()
        session.refresh(node)
        all_nodes = load_user_nodes(session, user_id)
        _, children_map = build_tree_index(all_nodes)
        return serialize_node(node, children_map, {}).model_dump(mode="json")

    # verb == "delete"
    node_id = payload.get("node_id")
    node = session.get(TodoNode, node_id) if node_id is not None else None
    if node is None or node.user_id != user_id or node.id is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Todo node not found",
        )
    if node.is_mission_root:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="System mission root lists cannot be deleted directly",
        )

    all_nodes = load_user_nodes(session, user_id)
    by_id, children_map = build_tree_index(all_nodes)
    has_children = bool(children_map.get(node.id))
    subtree_ids = _collect_subtree_ids(node.id, children_map)
    has_user_descendant = any(
        by_id[nid].created_by != "agent"
        for nid in subtree_ids
        if nid in by_id and nid != node.id
    )
    allow_non_empty = bool(payload.get("allow_non_empty_list_delete", False))
    if (
        node.is_list
        and has_children
        and (node.created_by != "agent" or has_user_descendant)
        and not allow_non_empty
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot cascade-delete a non-empty list containing user-owned items without allow_non_empty_list_delete=true",
        )
    session.exec(
        update(TodoNode)
        .where(TodoNode.user_id == user_id, TodoNode.id.in_(subtree_ids))  # type: ignore[union-attr, arg-type]
        .values(parent_id=None)
    )
    session.exec(
        delete(TodoNode).where(
            TodoNode.user_id == user_id,
            TodoNode.id.in_(subtree_ids),  # type: ignore[union-attr]
        )
    )
    session.commit()
    return {"deleted_id": node_id, "deleted_count": len(subtree_ids)}


def execute_calendar_payload(
    session: Session,
    user_id: int,
    verb: Literal["create", "update", "delete"],
    payload: dict[str, Any],
) -> dict[str, Any]:
    """Execute a validated Google Calendar create/update/delete operation for `user_id`."""
    service = get_calendar_service(session, user_id)

    if verb == "create":
        all_day = bool(payload.get("all_day", False))
        body = {
            "summary": str(payload["summary"]).strip(),
            "description": str(payload.get("description") or ""),
            "location": str(payload.get("location") or ""),
            "start": build_google_time(str(payload["start"]), all_day),
            "end": build_google_time(str(payload["end"]), all_day),
        }
        created = (
            service.events()
            .insert(calendarId=PRIMARY_CALENDAR_ID, body=body)
            .execute()
        )
        return CalendarEventRead(**format_google_event(created)).model_dump(mode="json")

    if verb == "update":
        event_id = str(payload["event_id"])
        patch_body: dict[str, Any] = {}
        if "summary" in payload and payload["summary"] is not None:
            patch_body["summary"] = str(payload["summary"]).strip()
        if "description" in payload:
            patch_body["description"] = payload["description"] or ""
        if "location" in payload:
            patch_body["location"] = payload["location"] or ""

        has_start = "start" in payload and payload["start"] is not None
        has_end = "end" in payload and payload["end"] is not None
        has_all_day = "all_day" in payload and payload["all_day"] is not None
        if has_all_day and not (has_start and has_end):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Both start and end must be provided when changing all_day",
            )
        if has_start or has_end:
            if has_all_day:
                target_all_day = bool(payload["all_day"])
            else:
                sample = str(payload.get("start") or payload.get("end"))
                target_all_day = len(sample) == 10 and "T" not in sample
            if has_start:
                patch_body["start"] = build_google_time(
                    str(payload["start"]), target_all_day, for_patch=True
                )
            if has_end:
                patch_body["end"] = build_google_time(
                    str(payload["end"]), target_all_day, for_patch=True
                )

        updated = (
            service.events()
            .patch(calendarId=PRIMARY_CALENDAR_ID, eventId=event_id, body=patch_body)
            .execute()
        )
        return CalendarEventRead(**format_google_event(updated)).model_dump(mode="json")

    # verb == "delete"
    event_id = str(payload["event_id"])
    service.events().delete(calendarId=PRIMARY_CALENDAR_ID, eventId=event_id).execute()
    return {"deleted_event_id": event_id}


def process_agent_actions(
    session: Session,
    user: User,
    agent_key: AgentApiKey,
    request_payload: AgentActionsRequest,
) -> AgentActionsResponse:
    if user.id is None:
        raise HTTPException(status_code=500, detail="User record missing ID")
    user_id = user.id

    granted_scopes = set(parse_agent_scopes(agent_key.scopes))
    needs_todo_write = any(a.type.startswith("todo_") for a in request_payload.actions)
    needs_cal_write = any(a.type.startswith("calendar_") for a in request_payload.actions)

    missing_scopes: list[str] = []
    if needs_todo_write and "todos:write" not in granted_scopes:
        missing_scopes.append("todos:write")
    if needs_cal_write and "calendar:write" not in granted_scopes:
        missing_scopes.append("calendar:write")
    if missing_scopes:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Agent API key missing required scope(s): {', '.join(missing_scopes)}",
            headers={"Cache-Control": "no-store"},
        )

    delete_count = sum(
        1 for a in request_payload.actions if a.type in ("todo_delete", "calendar_delete")
    )
    if delete_count > MAX_DELETES_PER_REQUEST:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Too many delete actions in one request (max {MAX_DELETES_PER_REQUEST} deletes per call)",
        )

    results: list[AgentActionResultItem] = []
    applied_count = 0
    pending_count = 0
    failed_count = 0

    for idx, item in enumerate(request_payload.actions):
        target_type, verb = _action_target_and_verb(item.type)
        payload_dict = _extract_action_payload(item)
        payload_str = json.dumps(payload_dict, ensure_ascii=False)
        now = _utc_now()

        should_execute_now = (not agent_key.require_review) or (
            target_type == "todo" and _is_ai_owned_todo_action(session, user_id, item)
        )

        if not should_execute_now:
            # Validate target todo exists & is not a protected mission root before queuing
            if target_type == "todo":
                if verb == "create" and item.parent_id is not None:
                    parent = session.get(TodoNode, item.parent_id)
                    if parent is None or parent.user_id != user_id or not parent.is_list:
                        failed_count += 1
                        results.append(
                            AgentActionResultItem(
                                index=idx,
                                type=item.type,
                                status="failed",
                                error="Parent list not found",
                            )
                        )
                        continue
                    if parent.is_mission_root:
                        failed_count += 1
                        results.append(
                            AgentActionResultItem(
                                index=idx,
                                type=item.type,
                                status="failed",
                                error="Mission root lists can only be updated via /api/agent/missions",
                            )
                        )
                        continue
                elif verb in ("update", "delete"):
                    target_node = (
                        session.get(TodoNode, item.node_id)
                        if item.node_id is not None
                        else None
                    )
                    if target_node is None or target_node.user_id != user_id:
                        failed_count += 1
                        results.append(
                            AgentActionResultItem(
                                index=idx,
                                type=item.type,
                                status="failed",
                                error="Todo node not found",
                            )
                        )
                        continue
                    if target_node.is_mission_root:
                        failed_count += 1
                        results.append(
                            AgentActionResultItem(
                                index=idx,
                                type=item.type,
                                status="failed",
                                error="System mission root lists cannot be modified via /api/agent/actions",
                            )
                        )
                        continue
                    if (
                        verb == "update"
                        and "parent_id" in item.model_fields_set
                        and item.parent_id is not None
                    ):
                        dest = session.get(TodoNode, item.parent_id)
                        if dest is not None and dest.user_id == user_id and dest.is_mission_root:
                            failed_count += 1
                            results.append(
                                AgentActionResultItem(
                                    index=idx,
                                    type=item.type,
                                    status="failed",
                                    error="Cannot move items into a system mission root list",
                                )
                            )
                            continue

            proposal = AgentActionProposal(
                user_id=user_id,
                agent_key_id=agent_key.id,
                agent_name=agent_key.name,
                target_type=target_type,
                action=verb,
                payload_json=payload_str,
                reason=item.reason,
                status="pending",
                created_at=now,
                resolved_at=None,
            )
            session.add(proposal)
            session.commit()
            session.refresh(proposal)
            pending_count += 1
            results.append(
                AgentActionResultItem(
                    index=idx,
                    type=item.type,
                    status="pending",
                    proposal_id=proposal.id,
                )
            )
            continue

        # Execute immediately and log as applied/failed in agent_action_proposals
        try:
            if target_type == "todo":
                exec_result = execute_todo_payload(
                    session, user_id, verb, payload_dict, item.reason
                )
            else:
                exec_result = execute_calendar_payload(
                    session, user_id, verb, payload_dict
                )
        except HTTPException as exc:
            err_msg = str(exc.detail)
            proposal = AgentActionProposal(
                user_id=user_id,
                agent_key_id=agent_key.id,
                agent_name=agent_key.name,
                target_type=target_type,
                action=verb,
                payload_json=payload_str,
                reason=item.reason,
                status="failed",
                error_detail=err_msg,
                created_at=now,
                resolved_at=_utc_now(),
            )
            session.add(proposal)
            session.commit()
            session.refresh(proposal)
            failed_count += 1
            results.append(
                AgentActionResultItem(
                    index=idx,
                    type=item.type,
                    status="failed",
                    proposal_id=proposal.id,
                    error=err_msg,
                )
            )
            continue
        except Exception as exc:
            err_msg = str(exc)
            proposal = AgentActionProposal(
                user_id=user_id,
                agent_key_id=agent_key.id,
                agent_name=agent_key.name,
                target_type=target_type,
                action=verb,
                payload_json=payload_str,
                reason=item.reason,
                status="failed",
                error_detail=err_msg,
                created_at=now,
                resolved_at=_utc_now(),
            )
            session.add(proposal)
            session.commit()
            session.refresh(proposal)
            failed_count += 1
            results.append(
                AgentActionResultItem(
                    index=idx,
                    type=item.type,
                    status="failed",
                    proposal_id=proposal.id,
                    error=err_msg,
                )
            )
            continue

        proposal = AgentActionProposal(
            user_id=user_id,
            agent_key_id=agent_key.id,
            agent_name=agent_key.name,
            target_type=target_type,
            action=verb,
            payload_json=payload_str,
            reason=item.reason,
            status="applied",
            created_at=now,
            resolved_at=_utc_now(),
        )
        session.add(proposal)
        session.commit()
        session.refresh(proposal)
        applied_count += 1
        results.append(
            AgentActionResultItem(
                index=idx,
                type=item.type,
                status="applied",
                proposal_id=proposal.id,
                result=exec_result,
            )
        )

    return AgentActionsResponse(
        applied=applied_count,
        pending=pending_count,
        failed=failed_count,
        results=results,
    )


def _is_transient_calendar_http_error(exc: HttpError) -> bool:
    resp = getattr(exc, "resp", None)
    raw_status = getattr(resp, "status", None)
    try:
        code = int(raw_status) if raw_status is not None else 0
    except (TypeError, ValueError):
        code = 0
    return code == 429 or code >= 500


def approve_proposal(
    session: Session,
    user_id: int,
    proposal_id: int,
) -> tuple[AgentActionProposal, dict[str, Any]]:
    proposal = session.get(AgentActionProposal, proposal_id)
    if proposal is None or proposal.user_id != user_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Proposal not found"
        )

    # Atomically claim pending -> processing to prevent concurrent double-execution
    claim_res = session.exec(
        update(AgentActionProposal)
        .where(
            AgentActionProposal.id == proposal_id,  # type: ignore[arg-type]
            AgentActionProposal.user_id == user_id,  # type: ignore[arg-type]
            AgentActionProposal.status == "pending",  # type: ignore[arg-type]
        )
        .values(status="processing")
    )
    session.commit()
    if (claim_res.rowcount or 0) != 1:
        session.refresh(proposal)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Proposal has already been resolved or is processing (status={proposal.status})",
        )
    session.refresh(proposal)

    try:
        payload = json.loads(proposal.payload_json)
        if not isinstance(payload, dict):
            raise ValueError("Invalid stored proposal payload")
    except (ValueError, TypeError) as exc:
        proposal.status = "failed"
        proposal.error_detail = str(exc)
        proposal.resolved_at = _utc_now()
        session.add(proposal)
        session.commit()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Stored proposal payload is malformed",
        ) from exc

    verb = cast(Literal["create", "update", "delete"], proposal.action)
    try:
        if proposal.target_type == "todo":
            exec_result = execute_todo_payload(
                session, user_id, verb, payload, proposal.reason
            )
        else:
            exec_result = execute_calendar_payload(session, user_id, verb, payload)
    except HTTPException as exc:
        proposal.status = "failed"
        proposal.error_detail = str(exc.detail)
        proposal.resolved_at = _utc_now()
        session.add(proposal)
        session.commit()
        raise
    except (GoogleCalendarNotConfiguredError, GoogleCalendarNotAuthenticatedError) as exc:
        # Transient auth/config state: revert to pending so user can retry after reconnecting
        proposal.status = "pending"
        proposal.error_detail = str(exc)
        proposal.resolved_at = None
        session.add(proposal)
        session.commit()
        raise
    except HttpError as exc:
        if _is_transient_calendar_http_error(exc):
            proposal.status = "pending"
            proposal.error_detail = str(exc)
            proposal.resolved_at = None
        else:
            proposal.status = "failed"
            proposal.error_detail = str(exc)
            proposal.resolved_at = _utc_now()
        session.add(proposal)
        session.commit()
        raise
    except Exception as exc:
        proposal.status = "failed"
        proposal.error_detail = str(exc)
        proposal.resolved_at = _utc_now()
        session.add(proposal)
        session.commit()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Failed to execute proposal: {exc}",
        ) from exc

    proposal.status = "approved"
    proposal.error_detail = None
    proposal.resolved_at = _utc_now()
    session.add(proposal)
    session.commit()
    session.refresh(proposal)
    return proposal, exec_result


def dismiss_proposal(
    session: Session,
    user_id: int,
    proposal_id: int,
) -> AgentActionProposal:
    proposal = session.get(AgentActionProposal, proposal_id)
    if proposal is None or proposal.user_id != user_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Proposal not found"
        )
    if proposal.status != "pending":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Proposal has already been resolved (status={proposal.status})",
        )

    proposal.status = "dismissed"
    proposal.resolved_at = _utc_now()
    session.add(proposal)
    session.commit()
    session.refresh(proposal)
    return proposal
