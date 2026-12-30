"""Add users.chat_prefs column for per-user Direct Librarian Chat preferences

Revision ID: 0009_user_chat_prefs
Revises: 0008_agent_keys_missions
Create Date: 2026-12-30 00:00:00.000000
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0009_user_chat_prefs"
down_revision: Union[str, Sequence[str], None] = "0008_agent_keys_missions"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("users", schema=None) as batch_op:
        batch_op.add_column(sa.Column("chat_prefs", sa.Text(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("users", schema=None) as batch_op:
        batch_op.drop_column("chat_prefs")
