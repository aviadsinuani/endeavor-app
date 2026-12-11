from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import delete
from sqlmodel import Session, select

from ..auth import get_current_user, require_user_id
from ..database import get_session
from ..models import TodoNode, User
from ..schemas import (
    TodoNodeCreate,
    TodoNodeRead,
    TodoNodeUpdate,
    TodoViewResponse,
)
from ..services.todo_service import (
    build_breadcrumbs,
    build_tree_index,
    is_descendant,
    load_user_nodes,
    serialize_node,
)

router = APIRouter(prefix="/api/todos", tags=["todos"])


@router.get("", response_model=TodoViewResponse)
def list_todos(
    parent_id: Optional[int] = Query(default=None),
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> TodoViewResponse:
    user_id = require_user_id(current_user)
    all_nodes = load_user_nodes(session, user_id)
    by_id, children_map = build_tree_index(all_nodes)
    memo: dict[int, tuple[int, int]] = {}

    current_node: Optional[TodoNode] = None
    if parent_id is not None:
        current_node = by_id.get(parent_id)
        if current_node is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Parent list not found"
            )
        if not current_node.is_list:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot drill into a task item; only lists have children",
            )

    items = [
        serialize_node(node, children_map, memo)
        for node in children_map.get(parent_id, [])
    ]

    return TodoViewResponse(
        current=(
            serialize_node(current_node, children_map, memo)
            if current_node is not None
            else None
        ),
        breadcrumbs=build_breadcrumbs(current_node, by_id),
        items=items,
    )


@router.post("", response_model=TodoNodeRead, status_code=status.HTTP_201_CREATED)
def create_todo(
    payload: TodoNodeCreate,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> TodoNodeRead:
    user_id = require_user_id(current_user)

    is_list = payload.is_list
    if payload.parent_id is None:
        is_list = True
    else:
        parent = session.get(TodoNode, payload.parent_id)
        if parent is None or parent.user_id != user_id:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Parent list not found"
            )
        if not parent.is_list:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot add items inside a non-list task",
            )

    siblings = list(
        session.exec(
            select(TodoNode).where(
                TodoNode.user_id == user_id,
                TodoNode.parent_id == payload.parent_id,
            )
        ).all()
    )
    next_position = (
        payload.position
        if payload.position is not None
        else (max((s.position for s in siblings), default=-1) + 1)
    )

    node = TodoNode(
        user_id=user_id,
        parent_id=payload.parent_id,
        title=payload.title,
        is_list=is_list,
        is_completed=False if is_list else payload.is_completed,
        due_date=payload.due_date,
        position=next_position,
    )
    session.add(node)
    session.commit()
    session.refresh(node)

    return serialize_node(node, {}, {})


@router.patch("/{node_id}", response_model=TodoNodeRead)
def update_todo(
    node_id: int,
    payload: TodoNodeUpdate,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> TodoNodeRead:
    user_id = require_user_id(current_user)
    node = session.get(TodoNode, node_id)
    if node is None or node.user_id != user_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Todo node not found"
        )

    updates = payload.model_dump(exclude_unset=True)

    if "title" in updates and updates["title"] is not None:
        node.title = updates["title"]

    if "is_completed" in updates and updates["is_completed"] is not None:
        if node.is_list and updates["is_completed"] is True:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Lists compute completion from descendant tasks and cannot be marked completed directly",
            )
        node.is_completed = False if node.is_list else updates["is_completed"]

    all_nodes: Optional[list[TodoNode]] = None
    if "parent_id" in updates:
        new_parent_id = updates["parent_id"]
        if new_parent_id == node_id:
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
            if is_descendant(new_parent_id, node_id, by_id):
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

    if "due_date" in updates:
        node.due_date = updates["due_date"]

    if "position" in updates and updates["position"] is not None:
        node.position = updates["position"]

    session.add(node)
    session.commit()
    session.refresh(node)

    if not node.is_list:
        return serialize_node(node, {}, {})

    nodes_for_stats = all_nodes if all_nodes is not None else load_user_nodes(session, user_id)
    nodes_for_stats = [node if n.id == node.id else n for n in nodes_for_stats]
    _, children_map = build_tree_index(nodes_for_stats)
    return serialize_node(node, children_map, {})


@router.delete("/{node_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_todo(
    node_id: int,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> None:
    user_id = require_user_id(current_user)
    target = session.get(TodoNode, node_id)
    if target is None or target.user_id != user_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Todo node not found"
        )

    # Relies on DB ON DELETE CASCADE (PRAGMA foreign_keys=ON on SQLite & native FK on Postgres)
    session.exec(
        delete(TodoNode).where(
            TodoNode.id == node_id,  # type: ignore[arg-type]
            TodoNode.user_id == user_id,  # type: ignore[arg-type]
        )
    )
    session.commit()
