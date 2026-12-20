from datetime import date, datetime, timezone
from typing import Optional

from sqlalchemy import Column, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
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
