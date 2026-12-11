from collections import defaultdict
from typing import Any, Optional

from fastapi import HTTPException, status
from sqlmodel import Session, select

from ..models import TodoNode
from ..schemas import BreadcrumbItem, TodoNodeRead


def require_node_id(node: TodoNode) -> int:
    if node.id is None:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="TodoNode record is missing primary key",
        )
    return node.id


def load_user_nodes(session: Session, user_id: int) -> list[TodoNode]:
    return list(
        session.exec(select(TodoNode).where(TodoNode.user_id == user_id)).all()
    )


def build_tree_index(
    nodes: list[TodoNode],
) -> tuple[dict[int, TodoNode], dict[Optional[int], list[TodoNode]]]:
    by_id: dict[int, TodoNode] = {}
    children_map: dict[Optional[int], list[TodoNode]] = defaultdict(list)
    for node in nodes:
        if node.id is not None:
            by_id[node.id] = node
        children_map[node.parent_id].append(node)

    for siblings in children_map.values():
        siblings.sort(key=lambda n: (n.position, n.id or 0))
    return by_id, children_map


def compute_descendant_stats(
    node_id: int,
    children_map: dict[Optional[int], list[TodoNode]],
    memo: dict[int, tuple[int, int]],
) -> tuple[int, int]:
    """Return (total_tasks, completed_tasks) across all descendant task nodes."""
    if node_id in memo:
        return memo[node_id]

    total = 0
    completed = 0
    for child in children_map.get(node_id, []):
        if child.is_list and child.id is not None:
            sub_total, sub_completed = compute_descendant_stats(
                child.id, children_map, memo
            )
            total += sub_total
            completed += sub_completed
        else:
            total += 1
            if child.is_completed:
                completed += 1

    memo[node_id] = (total, completed)
    return total, completed


def serialize_node(
    node: TodoNode,
    children_map: dict[Optional[int], list[TodoNode]],
    memo: dict[int, tuple[int, int]],
) -> TodoNodeRead:
    node_id = require_node_id(node)
    direct_children = children_map.get(node_id, [])
    if node.is_list:
        total, completed = compute_descendant_stats(node_id, children_map, memo)
        percent = round((completed / total) * 100) if total > 0 else 0
    else:
        total = 1
        completed = 1 if node.is_completed else 0
        percent = 100 if node.is_completed else 0

    return TodoNodeRead(
        id=node_id,
        parent_id=node.parent_id,
        title=node.title,
        is_list=node.is_list,
        is_completed=node.is_completed,
        due_date=node.due_date,
        position=node.position,
        total_tasks=total,
        completed_tasks=completed,
        child_count=len(direct_children),
        completion_percent=percent,
    )


def build_breadcrumbs(
    current: Optional[TodoNode], by_id: dict[int, TodoNode]
) -> list[BreadcrumbItem]:
    crumbs: list[BreadcrumbItem] = []
    seen: set[int] = set()
    cursor = current
    while cursor is not None and cursor.id is not None and cursor.id not in seen:
        seen.add(cursor.id)
        crumbs.append(BreadcrumbItem(id=cursor.id, title=cursor.title))
        cursor = by_id.get(cursor.parent_id) if cursor.parent_id is not None else None
    crumbs.reverse()
    return crumbs


def is_descendant(
    candidate_id: int,
    ancestor_id: int,
    by_id: dict[int, TodoNode],
) -> bool:
    cursor = by_id.get(candidate_id)
    seen: set[int] = set()
    while cursor is not None and cursor.id is not None and cursor.id not in seen:
        if cursor.id == ancestor_id:
            return True
        seen.add(cursor.id)
        cursor = by_id.get(cursor.parent_id) if cursor.parent_id is not None else None
    return False


def build_export_tree(nodes: list[TodoNode]) -> list[dict[str, Any]]:
    _, children_map = build_tree_index(nodes)

    def _build_subtree(parent_id: Optional[int]) -> list[dict[str, Any]]:
        result: list[dict[str, Any]] = []
        for item in children_map.get(parent_id, []):
            entry: dict[str, Any] = {
                "id": item.id,
                "title": item.title,
                "is_list": item.is_list,
                "is_completed": item.is_completed,
                "due_date": item.due_date.isoformat() if item.due_date else None,
                "position": item.position,
            }
            if item.is_list:
                entry["children"] = _build_subtree(item.id)
            result.append(entry)
        return result

    return _build_subtree(None)
