from datetime import date, datetime
import json
from typing import Annotated, Any, Literal, Optional
from zoneinfo import available_timezones

from pydantic import (
    AwareDatetime,
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    StringConstraints,
    TypeAdapter,
    ValidationError,
    field_validator,
    model_validator,
)

_VALID_TIMEZONES: frozenset[str] = frozenset(available_timezones()) | {"UTC"}
_AWARE_DT_ADAPTER = TypeAdapter(AwareDatetime)


def _validate_iana_timezone(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    if value not in _VALID_TIMEZONES:
        raise ValueError(f"Unsupported IANA timezone: {value}")
    return value


def _validate_calendar_bound(value: str, all_day: bool, field_name: str) -> str:
    if all_day:
        if len(value) != 10:
            raise ValueError(f"{field_name} must be YYYY-MM-DD for all-day events")
        try:
            date.fromisoformat(value)
        except ValueError as exc:
            raise ValueError(f"{field_name} must be a valid YYYY-MM-DD date") from exc
        return value

    try:
        _AWARE_DT_ADAPTER.validate_python(value)
    except ValidationError as exc:
        raise ValueError(
            f"{field_name} must be a valid ISO-8601 datetime with timezone offset or Z"
        ) from exc
    return value


# --- Todo Schemas ---


class TodoNodeCreate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    parent_id: Optional[int] = None
    title: str = Field(min_length=1, max_length=255)
    is_list: bool = False
    is_completed: bool = False
    due_date: Optional[date] = None
    position: Optional[int] = None


class TodoNodeUpdate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    parent_id: Optional[int] = None
    title: Optional[str] = Field(default=None, min_length=1, max_length=255)
    is_completed: Optional[bool] = None
    due_date: Optional[date] = None
    position: Optional[int] = None


class TodoNodeRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    parent_id: Optional[int]
    title: str
    is_list: bool
    is_completed: bool
    due_date: Optional[date]
    position: int
    total_tasks: int = 0
    completed_tasks: int = 0
    child_count: int = 0
    completion_percent: int = 0


class BreadcrumbItem(BaseModel):
    id: int
    title: str


class TodoViewResponse(BaseModel):
    current: Optional[TodoNodeRead] = None
    breadcrumbs: list[BreadcrumbItem] = Field(default_factory=list)
    items: list[TodoNodeRead] = Field(default_factory=list)


# --- Calendar Schemas ---


class CalendarEventPayload(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    summary: str = Field(min_length=1, max_length=255)
    description: Optional[str] = None
    location: Optional[str] = None
    start: str
    end: str
    all_day: bool = False

    @model_validator(mode="after")
    def _validate_times(self) -> "CalendarEventPayload":
        self.start = _validate_calendar_bound(self.start, self.all_day, "start")
        self.end = _validate_calendar_bound(self.end, self.all_day, "end")
        if self.all_day:
            if date.fromisoformat(self.end) <= date.fromisoformat(self.start):
                raise ValueError("end date must be after start date for all-day events")
        else:
            if datetime.fromisoformat(self.end) <= datetime.fromisoformat(self.start):
                raise ValueError("end time must be after start time")
        return self


class CalendarEventUpdate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    summary: Optional[str] = Field(default=None, min_length=1, max_length=255)
    description: Optional[str] = None
    location: Optional[str] = None
    start: Optional[str] = None
    end: Optional[str] = None
    all_day: Optional[bool] = None

    @model_validator(mode="after")
    def _validate_partial_times(self) -> "CalendarEventUpdate":
        if self.all_day is not None:
            if self.start is not None:
                self.start = _validate_calendar_bound(self.start, self.all_day, "start")
            if self.end is not None:
                self.end = _validate_calendar_bound(self.end, self.all_day, "end")
        else:
            for field_name in ("start", "end"):
                raw = getattr(self, field_name)
                if raw is not None:
                    is_date_only = len(raw) == 10 and "T" not in raw
                    setattr(
                        self,
                        field_name,
                        _validate_calendar_bound(raw, is_date_only, field_name),
                    )
        return self


class CalendarEventRead(BaseModel):
    id: str
    summary: str
    description: Optional[str] = None
    location: Optional[str] = None
    start: str
    end: str
    all_day: bool = False
    html_link: Optional[str] = None


class CalendarStatusResponse(BaseModel):
    configured: bool
    authenticated: bool
    calendar_id: str = "primary"
    auth_mode: str = "local"
    auth_start_url: Optional[str] = None
    account_email: Optional[str] = None
    message: str


# --- Journal (Google Drive Token Broker) Schemas ---


class JournalStatusResponse(BaseModel):
    configured: bool
    authenticated: bool
    auth_mode: str = "local"
    auth_start_url: Optional[str] = None
    account_email: Optional[str] = None
    message: str


class JournalTokenResponse(BaseModel):
    access_token: str
    expires_in: int
    account_email: Optional[str] = None


# --- Journal Preferences & Auth/Account Schemas ---

JournalTheme = Literal["default", "roselle", "sefirah", "quill", "nighthawk"]
JournalMode = Literal["light", "dark"]
JournalFont = Literal["sans", "serif"]
JournalSize = Literal["sm", "md", "lg"]


class JournalPreferences(BaseModel):
    theme: JournalTheme = "default"
    mode: JournalMode = "light"
    font: JournalFont = "sans"
    size: JournalSize = "md"


class JournalPreferencesUpdate(BaseModel):
    theme: Optional[JournalTheme] = None
    mode: Optional[JournalMode] = None
    font: Optional[JournalFont] = None
    size: Optional[JournalSize] = None


def resolve_journal_prefs(raw: Any) -> JournalPreferences:
    """Resolve stored JSON string (or None / dict) into validated JournalPreferences."""
    if isinstance(raw, JournalPreferences):
        return raw
    if not raw:
        return JournalPreferences()
    data: Any = raw
    if isinstance(raw, str):
        try:
            data = json.loads(raw)
        except (ValueError, TypeError):
            return JournalPreferences()
    if not isinstance(data, dict):
        return JournalPreferences()
    try:
        return JournalPreferences.model_validate(data)
    except ValidationError:
        return JournalPreferences()


class UserRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    email: str
    display_name: str
    timezone: str
    journal_prefs: JournalPreferences = Field(default_factory=JournalPreferences)
    created_at: datetime

    @field_validator("journal_prefs", mode="before")
    @classmethod
    def _parse_journal_prefs(cls, value: Any) -> JournalPreferences:
        return resolve_journal_prefs(value)


class AuthMeResponse(BaseModel):
    authenticated: bool
    invite_required: bool
    user: Optional[UserRead] = None


class AuthRegisterRequest(BaseModel):
    email: EmailStr
    display_name: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)
    ]
    password: str = Field(min_length=8, max_length=256)
    timezone: Optional[
        Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]
    ] = "UTC"
    invite_code: Optional[
        Annotated[str, StringConstraints(strip_whitespace=True)]
    ] = None
    remember_me: bool = True

    @field_validator("email", mode="after")
    @classmethod
    def _normalize_email(cls, value: EmailStr) -> str:
        return str(value).strip().lower()

    @field_validator("timezone", mode="after")
    @classmethod
    def _check_timezone(cls, value: Optional[str]) -> str:
        return _validate_iana_timezone(value) or "UTC"


class AuthLoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=256)
    remember_me: bool = True

    @field_validator("email", mode="after")
    @classmethod
    def _normalize_email(cls, value: EmailStr) -> str:
        return str(value).strip().lower()


class AccountProfileUpdate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    display_name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    timezone: Optional[str] = Field(default=None, min_length=1, max_length=64)

    @field_validator("timezone", mode="after")
    @classmethod
    def _check_timezone(cls, value: Optional[str]) -> Optional[str]:
        return _validate_iana_timezone(value)


class AccountPasswordChange(BaseModel):
    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=8, max_length=256)


class AccountDeleteRequest(BaseModel):
    password: str = Field(min_length=1, max_length=256)
