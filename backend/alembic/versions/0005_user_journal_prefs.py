"""Add users.journal_prefs column for per-user Journal appearance preferences

Revision ID: 0005_user_journal_prefs
Revises: 0004_session_version_tz
Create Date: 2026-12-13 00:00:00.000000
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0005_user_journal_prefs"
down_revision: Union[str, Sequence[str], None] = "0004_session_version_tz"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("users", schema=None) as batch_op:
        batch_op.add_column(sa.Column("journal_prefs", sa.Text(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("users", schema=None) as batch_op:
        batch_op.drop_column("journal_prefs")
