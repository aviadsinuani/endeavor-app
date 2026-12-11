"""Initial TodoNode table

Revision ID: 0001_initial_todonode
Revises:
Create Date: 2026-12-09 00:00:00.000000
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0001_initial_todonode"
down_revision: Union[str, Sequence[str], None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "todonode",
        sa.Column("id", sa.Integer(), primary_key=True, nullable=False),
        sa.Column(
            "parent_id",
            sa.Integer(),
            sa.ForeignKey("todonode.id", ondelete="CASCADE"),
            nullable=True,
        ),
        sa.Column("title", sa.String(length=255), nullable=False),
        sa.Column("is_list", sa.Boolean(), nullable=False),
        sa.Column("is_completed", sa.Boolean(), nullable=False),
        sa.Column("due_date", sa.Date(), nullable=True),
        sa.Column("position", sa.Integer(), nullable=False),
    )
    op.create_index("ix_todonode_parent_id", "todonode", ["parent_id"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_todonode_parent_id", table_name="todonode")
    op.drop_table("todonode")
