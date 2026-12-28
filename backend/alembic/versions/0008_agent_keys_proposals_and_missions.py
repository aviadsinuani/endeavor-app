"""Add agent_api_keys, agent_action_proposals, and TodoNode provenance/mission fields

Revision ID: 0008_agent_keys_missions
Revises: 0007_user_wiki_prefs
Create Date: 2026-12-28 00:00:00.000000
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0008_agent_keys_missions"
down_revision: Union[str, Sequence[str], None] = "0007_user_wiki_prefs"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("todonode", schema=None) as batch_op:
        batch_op.add_column(
            sa.Column(
                "created_by",
                sa.String(length=32),
                nullable=False,
                server_default="user",
            )
        )
        batch_op.add_column(
            sa.Column(
                "is_mission_root",
                sa.Boolean(),
                nullable=False,
                server_default=sa.false(),
            )
        )
        batch_op.add_column(
            sa.Column("mission_cadence", sa.String(length=16), nullable=True)
        )
        batch_op.add_column(
            sa.Column("mission_period", sa.String(length=32), nullable=True)
        )
        batch_op.add_column(sa.Column("agent_reason", sa.Text(), nullable=True))

    op.create_table(
        "agent_api_keys",
        sa.Column("id", sa.Integer(), primary_key=True, nullable=False),
        sa.Column(
            "user_id",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("key_prefix", sa.String(length=24), nullable=False),
        sa.Column("key_hash", sa.String(length=64), nullable=False),
        sa.Column("scopes", sa.Text(), nullable=False),
        sa.Column(
            "require_review",
            sa.Boolean(),
            nullable=False,
            server_default=sa.true(),
        ),
        sa.Column(
            "is_revoked",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
        sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_agent_api_keys_user_id", "agent_api_keys", ["user_id"])
    op.create_index(
        "ix_agent_api_keys_key_hash", "agent_api_keys", ["key_hash"], unique=True
    )

    op.create_table(
        "agent_action_proposals",
        sa.Column("id", sa.Integer(), primary_key=True, nullable=False),
        sa.Column(
            "user_id",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "agent_key_id",
            sa.Integer(),
            sa.ForeignKey("agent_api_keys.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("agent_name", sa.String(length=120), nullable=False),
        sa.Column("target_type", sa.String(length=32), nullable=False),
        sa.Column("action", sa.String(length=32), nullable=False),
        sa.Column("payload_json", sa.Text(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("error_detail", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index(
        "ix_agent_action_proposals_user_id", "agent_action_proposals", ["user_id"]
    )
    op.create_index(
        "ix_agent_action_proposals_agent_key_id",
        "agent_action_proposals",
        ["agent_key_id"],
    )
    op.create_index(
        "ix_agent_action_proposals_status", "agent_action_proposals", ["status"]
    )


def downgrade() -> None:
    op.drop_index("ix_agent_action_proposals_status", table_name="agent_action_proposals")
    op.drop_index(
        "ix_agent_action_proposals_agent_key_id", table_name="agent_action_proposals"
    )
    op.drop_index("ix_agent_action_proposals_user_id", table_name="agent_action_proposals")
    op.drop_table("agent_action_proposals")

    op.drop_index("ix_agent_api_keys_key_hash", table_name="agent_api_keys")
    op.drop_index("ix_agent_api_keys_user_id", table_name="agent_api_keys")
    op.drop_table("agent_api_keys")

    with op.batch_alter_table("todonode", schema=None) as batch_op:
        batch_op.drop_column("agent_reason")
        batch_op.drop_column("mission_period")
        batch_op.drop_column("mission_cadence")
        batch_op.drop_column("is_mission_root")
        batch_op.drop_column("created_by")
