from datetime import date, datetime, timezone
from typing import Optional

from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
import sqlalchemy as sa
from sqlmodel import Field, SQLModel


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


class User(SQLModel, table=True):
    __tablename__ = "users"

    id: Optional[int] = Field(default=None, primary_key=True)
    email: str = Field(
        sa_column=Column(String(255), unique=True, index=True, nullable=False)
    )
    display_name: str = Field(min_length=1, max_length=120)
    password_hash: str = Field(sa_column=Column(String(512), nullable=False))
    timezone: str = Field(default="UTC", max_length=64)
    token_version: int = Field(
        default=1,
        sa_column=Column(Integer, nullable=False, server_default="1"),
    )
    journal_prefs: Optional[str] = Field(
        default=None,
        sa_column=Column(Text, nullable=True),
    )
    wiki_prefs: Optional[str] = Field(
        default=None,
        sa_column=Column(Text, nullable=True),
    )
    chat_prefs: Optional[str] = Field(
        default=None,
        sa_column=Column(Text, nullable=True),
    )
    created_at: datetime = Field(
        default_factory=_utc_now,
        sa_column=Column(DateTime(timezone=True), nullable=False),
    )


class TodoNode(SQLModel, table=True):
    __tablename__ = "todonode"

    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: Optional[int] = Field(
        default=None,
        sa_column=Column(
            Integer,
            ForeignKey("users.id", ondelete="CASCADE"),
            nullable=True,
            index=True,
        ),
    )
    parent_id: Optional[int] = Field(
        default=None,
        sa_column=Column(
            Integer,
            ForeignKey("todonode.id", ondelete="CASCADE"),
            nullable=True,
            index=True,
        ),
    )
    title: str = Field(
        min_length=1,
        max_length=1000,
        sa_column=Column(String(1000), nullable=False),
    )
    is_list: bool = Field(default=False)
    is_completed: bool = Field(default=False)
    due_date: Optional[date] = Field(default=None)
    position: int = Field(default=0)
    created_at: datetime = Field(
        default_factory=_utc_now,
        sa_column=Column(DateTime(timezone=True), nullable=False),
    )
    completed_at: Optional[datetime] = Field(
        default=None,
        sa_column=Column(DateTime(timezone=True), nullable=True),
    )
    created_by: str = Field(
        default="user",
        max_length=32,
        sa_column=Column(String(32), nullable=False, server_default="user"),
    )
    is_mission_root: bool = Field(
        default=False,
        sa_column=Column(Boolean, nullable=False, server_default=sa.false()),
    )
    mission_cadence: Optional[str] = Field(
        default=None,
        max_length=16,
        sa_column=Column(String(16), nullable=True),
    )
    mission_period: Optional[str] = Field(
        default=None,
        max_length=32,
        sa_column=Column(String(32), nullable=True),
    )
    agent_reason: Optional[str] = Field(
        default=None,
        sa_column=Column(Text, nullable=True),
    )


class OAuthToken(SQLModel, table=True):
    """Persists per-user encrypted OAuth tokens safely in SQLite or PostgreSQL."""

    __tablename__ = "oauthtoken"
    __table_args__ = (
        UniqueConstraint("user_id", "provider", name="uq_oauthtoken_user_provider"),
    )

    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: int = Field(
        sa_column=Column(
            Integer,
            ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
            index=True,
        )
    )
    provider: str = Field(max_length=64)
    account_email: Optional[str] = Field(default=None, max_length=255)
    token_json: str = Field(sa_column=Column(Text, nullable=False))
    updated_at: datetime = Field(
        default_factory=_utc_now,
        sa_column=Column(DateTime(timezone=True), nullable=False),
    )


class AgentApiKey(SQLModel, table=True):
    """Per-user scoped Bearer API keys for AI agents (only SHA-256 hash stored)."""

    __tablename__ = "agent_api_keys"

    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: int = Field(
        sa_column=Column(
            Integer,
            ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
            index=True,
        )
    )
    name: str = Field(
        min_length=1,
        max_length=120,
        sa_column=Column(String(120), nullable=False),
    )
    key_prefix: str = Field(
        max_length=24,
        sa_column=Column(String(24), nullable=False),
    )
    key_hash: str = Field(
        max_length=64,
        sa_column=Column(String(64), unique=True, index=True, nullable=False),
    )
    scopes: str = Field(sa_column=Column(Text, nullable=False))
    require_review: bool = Field(
        default=True,
        sa_column=Column(Boolean, nullable=False, server_default=sa.true()),
    )
    is_revoked: bool = Field(
        default=False,
        sa_column=Column(Boolean, nullable=False, server_default=sa.false()),
    )
    last_used_at: Optional[datetime] = Field(
        default=None,
        sa_column=Column(DateTime(timezone=True), nullable=True),
    )
    created_at: datetime = Field(
        default_factory=_utc_now,
        sa_column=Column(DateTime(timezone=True), nullable=False),
    )


class AgentActionProposal(SQLModel, table=True):
    """Audit log and review queue for AI agent todo/calendar operations."""

    __tablename__ = "agent_action_proposals"

    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: int = Field(
        sa_column=Column(
            Integer,
            ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
            index=True,
        )
    )
    agent_key_id: Optional[int] = Field(
        default=None,
        sa_column=Column(
            Integer,
            ForeignKey("agent_api_keys.id", ondelete="SET NULL"),
            nullable=True,
            index=True,
        ),
    )
    agent_name: str = Field(
        max_length=120,
        sa_column=Column(String(120), nullable=False),
    )
    target_type: str = Field(
        max_length=32,
        sa_column=Column(String(32), nullable=False),
    )
    action: str = Field(
        max_length=32,
        sa_column=Column(String(32), nullable=False),
    )
    payload_json: str = Field(sa_column=Column(Text, nullable=False))
    reason: str = Field(sa_column=Column(Text, nullable=False))
    status: str = Field(
        default="pending",
        max_length=32,
        sa_column=Column(String(32), nullable=False, index=True),
    )
    error_detail: Optional[str] = Field(
        default=None,
        sa_column=Column(Text, nullable=True),
    )
    created_at: datetime = Field(
        default_factory=_utc_now,
        sa_column=Column(DateTime(timezone=True), nullable=False),
    )
    resolved_at: Optional[datetime] = Field(
        default=None,
        sa_column=Column(DateTime(timezone=True), nullable=True),
    )
