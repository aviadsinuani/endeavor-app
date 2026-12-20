"""Add users.wiki_prefs column for per-user Library/Wiki appearance preferences

Revision ID: 0007_user_wiki_prefs
Revises: 0006_todo_activity_long_titles
Create Date: 2026-12-20 00:00:00.000000
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0007_user_wiki_prefs"
down_revision: Union[str, Sequence[str], None] = "0006_todo_activity_long_titles"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("users", schema=None) as batch_op:
        batch_op.add_column(sa.Column("wiki_prefs", sa.Text(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("users", schema=None) as batch_op:
        batch_op.drop_column("wiki_prefs")
