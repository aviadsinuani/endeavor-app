"""Add todonode.created_at/completed_at and raise todonode.title to 1000 chars

Revision ID: 0006_todo_activity_long_titles
Revises: 0005_user_journal_prefs
Create Date: 2026-12-15 00:00:00.000000
"""

from datetime import datetime, timezone
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0006_todo_activity_long_titles"
down_revision: Union[str, Sequence[str], None] = "0005_user_journal_prefs"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("todonode", schema=None) as batch_op:
        batch_op.alter_column(
            "title",
            existing_type=sa.String(length=255),
            type_=sa.String(length=1000),
            existing_nullable=False,
        )
        batch_op.add_column(
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=True)
        )
        batch_op.add_column(
            sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True)
        )

    todonode_tbl = sa.table(
        "todonode",
        sa.column("created_at", sa.DateTime(timezone=True)),
    )
    now = datetime.now(timezone.utc)
    op.execute(
        todonode_tbl.update()
        .where(todonode_tbl.c.created_at.is_(None))
        .values(created_at=now)
    )

    with op.batch_alter_table("todonode", schema=None) as batch_op:
        batch_op.alter_column(
            "created_at",
            existing_type=sa.DateTime(timezone=True),
            nullable=False,
        )


def downgrade() -> None:
    bind = op.get_bind()
    bind.execute(
        sa.text(
            "UPDATE todonode SET title = SUBSTR(title, 1, 255) WHERE LENGTH(title) > 255"
        )
    )
    with op.batch_alter_table("todonode", schema=None) as batch_op:
        batch_op.drop_column("completed_at")
        batch_op.drop_column("created_at")
        batch_op.alter_column(
            "title",
            existing_type=sa.String(length=1000),
            type_=sa.String(length=255),
            existing_nullable=False,
        )
