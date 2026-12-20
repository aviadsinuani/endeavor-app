"""Explicit operator CLI helper to claim orphaned legacy TodoNode rows (user_id IS NULL).

Usage:
    python -m app.claim_legacy owner@example.com
"""

import sys
from sqlmodel import Session, select

from .database import engine
from .models import TodoNode, User


def claim_legacy_nodes(email: str) -> int:
    normalized = email.strip().lower()
    with Session(engine) as session:
        user = session.exec(select(User).where(User.email == normalized)).first()
        if user is None or user.id is None:
            raise SystemExit(f"User not found: {normalized}")

        orphans = list(
            session.exec(
                select(TodoNode).where(TodoNode.user_id.is_(None))  # type: ignore[union-attr]
            ).all()
        )
        for node in orphans:
            node.user_id = user.id
            session.add(node)
        session.commit()
        return len(orphans)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python -m app.claim_legacy <user-email>")
    count = claim_legacy_nodes(sys.argv[1])
    print(f"Claimed {count} legacy TodoNode row(s) for {sys.argv[1].strip().lower()}.")
