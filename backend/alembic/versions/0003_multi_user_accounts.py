"""Add multi-user accounts, user-scoped TodoNodes, and per-user OAuthToken

Revision ID: 0003_multi_user_accounts
Revises: 0002_add_oauth_token
Create Date: 2026-12-09 00:02:00.000000
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0003_multi_user_accounts"
down_revision: Union[str, Sequence[str], None] = "0002_add_oauth_token"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "users",
        sa.Column("id", sa.Integer(), primary_key=True, nullable=False),
        sa.Column("email", sa.String(length=255), nullable=False),
        sa.Column("display_name", sa.String(length=120), nullable=False),
        sa.Column("password_hash", sa.String(length=512), nullable=False),
        sa.Column(
            "timezone",
            sa.String(length=64),
            nullable=False,
            server_default="UTC",
        ),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_users_email", "users", ["email"], unique=True)

    # Preserve all existing todonode rows; first registered user claims any NULL user_id rows
    with op.batch_alter_table("todonode", schema=None) as batch_op:
        batch_op.add_column(sa.Column("user_id", sa.Integer(), nullable=True))
        batch_op.create_index("ix_todonode_user_id", ["user_id"], unique=False)
        batch_op.create_foreign_key(
            "fk_todonode_user_id",
            "users",
            ["user_id"],
            ["id"],
            ondelete="CASCADE",
        )

    # Recreate oauthtoken with per-user ownership and account_email metadata
    op.drop_table("oauthtoken")
    op.create_table(
        "oauthtoken",
        sa.Column("id", sa.Integer(), primary_key=True, nullable=False),
        sa.Column(
            "user_id",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("provider", sa.String(length=64), nullable=False),
        sa.Column("account_email", sa.String(length=255), nullable=True),
        sa.Column("token_json", sa.Text(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("user_id", "provider", name="uq_oauthtoken_user_provider"),
    )
    op.create_index("ix_oauthtoken_user_id", "oauthtoken", ["user_id"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_oauthtoken_user_id", table_name="oauthtoken")
    op.drop_table("oauthtoken")
    op.create_table(
        "oauthtoken",
        sa.Column("provider", sa.String(length=64), primary_key=True, nullable=False),
        sa.Column("token_json", sa.Text(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )

    with op.batch_alter_table("todonode", schema=None) as batch_op:
        batch_op.drop_constraint("fk_todonode_user_id", type_="foreignkey")
        batch_op.drop_index("ix_todonode_user_id")
        batch_op.drop_column("user_id")

    op.drop_index("ix_users_email", table_name="users")
    op.drop_table("users")
