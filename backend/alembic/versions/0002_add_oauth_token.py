"""Add OAuthToken table for persistent cloud calendar tokens

Revision ID: 0002_add_oauth_token
Revises: 0001_initial_todonode
Create Date: 2026-12-09 00:01:00.000000
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0002_add_oauth_token"
down_revision: Union[str, Sequence[str], None] = "0001_initial_todonode"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "oauthtoken",
        sa.Column("provider", sa.String(length=64), primary_key=True, nullable=False),
        sa.Column("token_json", sa.Text(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("oauthtoken")
