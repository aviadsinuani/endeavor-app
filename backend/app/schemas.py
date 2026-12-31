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
    title: str = Field(min_length=1, max_length=1000)
    is_list: bool = False
    is_completed: bool = False
    due_date: Optional[date] = None
    position: Optional[int] = None


class TodoNodeUpdate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    parent_id: Optional[int] = None
    title: Optional[str] = Field(default=None, min_length=1, max_length=1000)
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
    created_at: datetime
    completed_at: Optional[datetime] = None
    created_by: str = "user"
    is_mission_root: bool = False
    mission_cadence: Optional[str] = None
    mission_period: Optional[str] = None
    agent_reason: Optional[str] = None
    total_tasks: int = 0
    completed_tasks: int = 0
    child_count: int = 0
    completion_percent: int = 0


class TodoReorderRequest(BaseModel):
    parent_id: Optional[int] = None
    ordered_ids: list[int] = Field(min_length=1)


class TodoActivityItem(BaseModel):
    id: int
    title: str
    list_path: list[str] = Field(default_factory=list)
    is_completed: bool
    created_at: datetime
    completed_at: Optional[datetime] = None


class TodoActivityResponse(BaseModel):
    date: str
    created: list[TodoActivityItem] = Field(default_factory=list)
    completed: list[TodoActivityItem] = Field(default_factory=list)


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


class GitHubStatusResponse(BaseModel):
    configured: bool = True
    authenticated: bool
    owner: Optional[str] = None
    repo: Optional[str] = None
    branch: str = "main"
    account_login: Optional[str] = None
    message: str


class GitHubConnectRequest(BaseModel):
    token: str = Field(min_length=10, max_length=512)
    owner: Optional[
        Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    ] = None
    repo: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)
    ] = "endeavor-journal"
    branch: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)
    ] = "main"


class GitHubWikiConnectRequest(GitHubConnectRequest):
    repo: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)
    ] = "endeavor-wiki"


class GitHubTokenResponse(BaseModel):
    access_token: str
    owner: str
    repo: str
    branch: str
    account_login: Optional[str] = None


# --- Journal Preferences & Auth/Account Schemas ---

JournalTheme = Literal["default", "roselle", "sefirah", "quill", "nighthawk"]
JournalMode = Literal["light", "dark"]
JournalFont = Literal["sans", "serif"]
JournalSize = Literal["sm", "md", "lg"]
JournalStorageProvider = Literal["google_drive", "github"]


class JournalPreferences(BaseModel):
    theme: JournalTheme = "default"
    mode: JournalMode = "light"
    font: JournalFont = "sans"
    size: JournalSize = "md"
    storage_provider: JournalStorageProvider = "google_drive"


class JournalPreferencesUpdate(BaseModel):
    theme: Optional[JournalTheme] = None
    mode: Optional[JournalMode] = None
    font: Optional[JournalFont] = None
    size: Optional[JournalSize] = None
    storage_provider: Optional[JournalStorageProvider] = None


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


WikiTheme = Literal["default", "echoes", "tower", "chanis", "scriptorium", "mindisland"]
WikiMode = Literal["light", "dark"]
WikiFont = Literal["sans", "serif"]
WikiSize = Literal["sm", "md", "lg"]


class WikiPreferences(BaseModel):
    theme: WikiTheme = "default"
    mode: WikiMode = "light"
    font: WikiFont = "sans"
    size: WikiSize = "md"


class WikiPreferencesUpdate(BaseModel):
    theme: Optional[WikiTheme] = None
    mode: Optional[WikiMode] = None
    font: Optional[WikiFont] = None
    size: Optional[WikiSize] = None


def resolve_wiki_prefs(raw: Any) -> WikiPreferences:
    """Resolve stored JSON string (or None / dict) into validated WikiPreferences."""
    if isinstance(raw, WikiPreferences):
        return raw
    if not raw:
        return WikiPreferences()
    data: Any = raw
    if isinstance(raw, str):
        try:
            data = json.loads(raw)
        except (ValueError, TypeError):
            return WikiPreferences()
    if not isinstance(data, dict):
        return WikiPreferences()
    try:
        return WikiPreferences.model_validate(data)
    except ValidationError:
        return WikiPreferences()


ChatTheme = Literal[
    "default",
    "medieval",
    "monk",
    "reinette",
    "crane",
    "azik",
    "doll",
    "hela",
    "lantern",
]


ChatAutonomyMode = Literal["review", "safe_auto", "free_range"]


class ChatPreferences(BaseModel):
    theme: ChatTheme = "default"
    stage_collapsed: bool = False
    auto_apply_safe: bool = False
    autonomy_mode: ChatAutonomyMode = "review"
    fallback_instructions: str = Field(default="", max_length=4000)


class ChatPreferencesUpdate(BaseModel):
    theme: Optional[ChatTheme] = None
    stage_collapsed: Optional[bool] = None
    auto_apply_safe: Optional[bool] = None
    autonomy_mode: Optional[ChatAutonomyMode] = None
    fallback_instructions: Optional[str] = Field(default=None, max_length=4000)


def resolve_chat_prefs(raw: Any) -> ChatPreferences:
    """Resolve stored JSON string (or None / dict) into validated ChatPreferences.

    Backward-compatible with legacy JSON lacking `autonomy_mode`:
    derives `"safe_auto"` when `auto_apply_safe` is True, else `"review"`.
    """
    if isinstance(raw, ChatPreferences):
        return raw
    if not raw:
        return ChatPreferences()
    data: Any = raw
    if isinstance(raw, str):
        try:
            data = json.loads(raw)
        except (ValueError, TypeError):
            return ChatPreferences()
    if not isinstance(data, dict):
        return ChatPreferences()
    normalized = dict(data)
    if normalized.get("autonomy_mode") is None:
        normalized["autonomy_mode"] = (
            "safe_auto" if normalized.get("auto_apply_safe") is True else "review"
        )
    else:
        mode = normalized["autonomy_mode"]
        if mode in ("review", "safe_auto", "free_range"):
            normalized["auto_apply_safe"] = mode != "review"
    try:
        return ChatPreferences.model_validate(normalized)
    except ValidationError:
        return ChatPreferences()


LlmProvider = Literal["gemini", "groq", "openrouter", "openai", "custom"]


class ChatProviderEntryConnect(BaseModel):
    id: Optional[
        Annotated[str, StringConstraints(strip_whitespace=True, max_length=64)]
    ] = None
    provider: LlmProvider
    api_key: Optional[str] = Field(default=None, max_length=512)
    model: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)
    ]
    fallback_model: Optional[
        Annotated[str, StringConstraints(strip_whitespace=True, max_length=160)]
    ] = None
    api_base: Optional[
        Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)]
    ] = None


class ChatProviderConnectRequest(BaseModel):
    providers: Optional[list[ChatProviderEntryConnect]] = Field(
        default=None, min_length=1, max_length=6
    )
    provider: Optional[LlmProvider] = None
    api_key: Optional[str] = Field(default=None, max_length=512)
    model: Optional[
        Annotated[
            str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)
        ]
    ] = None
    fallback_model: Optional[
        Annotated[str, StringConstraints(strip_whitespace=True, max_length=160)]
    ] = None
    api_base: Optional[
        Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)]
    ] = None

    @model_validator(mode="after")
    def _validate_single_or_multi(self) -> "ChatProviderConnectRequest":
        has_legacy_fields = any(
            getattr(self, field) is not None
            for field in ("provider", "api_key", "model", "fallback_model", "api_base")
        )
        if self.providers is not None:
            if has_legacy_fields:
                raise ValueError(
                    "Provide either 'providers' or legacy single-provider fields, not both."
                )
            return self
        if self.provider is None or self.model is None:
            raise ValueError(
                "Provide either 'providers' (1..6 entries) or both 'provider' and 'model'."
            )
        return self


class ChatProviderEntryStatus(BaseModel):
    id: str
    provider: LlmProvider
    model: str
    fallback_model: Optional[str] = None
    api_base: Optional[str] = None
    key_hint: str


class ChatProviderStatusResponse(BaseModel):
    connected: bool
    provider: Optional[LlmProvider] = None
    model: Optional[str] = None
    fallback_model: Optional[str] = None
    api_base: Optional[str] = None
    key_hint: Optional[str] = None
    providers: list[ChatProviderEntryStatus] = Field(default_factory=list)


class ChatProviderEntryToken(BaseModel):
    id: str
    provider: LlmProvider
    api_key: str
    model: str
    fallback_model: Optional[str] = None
    api_base: Optional[str] = None


class ChatProviderTokenResponse(BaseModel):
    provider: LlmProvider
    api_key: str
    model: str
    fallback_model: Optional[str] = None
    api_base: Optional[str] = None
    providers: list[ChatProviderEntryToken] = Field(default_factory=list)


class UserRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    email: str
    display_name: str
    timezone: str
    journal_prefs: JournalPreferences = Field(default_factory=JournalPreferences)
    wiki_prefs: WikiPreferences = Field(default_factory=WikiPreferences)
    chat_prefs: ChatPreferences = Field(default_factory=ChatPreferences)
    created_at: datetime

    @field_validator("journal_prefs", mode="before")
    @classmethod
    def _parse_journal_prefs(cls, value: Any) -> JournalPreferences:
        return resolve_journal_prefs(value)

    @field_validator("wiki_prefs", mode="before")
    @classmethod
    def _parse_wiki_prefs(cls, value: Any) -> WikiPreferences:
        return resolve_wiki_prefs(value)

    @field_validator("chat_prefs", mode="before")
    @classmethod
    def _parse_chat_prefs(cls, value: Any) -> ChatPreferences:
        return resolve_chat_prefs(value)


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


# --- AI Agent API Keys, Proposals & Missions Schemas ---

MissionCadence = Literal["daily", "weekly", "monthly"]
AgentScope = Literal[
    "todos:read",
    "todos:write",
    "calendar:read",
    "calendar:write",
    "missions:write",
]
DEFAULT_AGENT_SCOPES: list[AgentScope] = [
    "todos:read",
    "todos:write",
    "calendar:read",
    "calendar:write",
    "missions:write",
]
AgentActionType = Literal[
    "todo_create",
    "todo_update",
    "todo_delete",
    "calendar_create",
    "calendar_update",
    "calendar_delete",
]
ProposalStatus = Literal[
    "pending", "processing", "approved", "dismissed", "applied", "failed"
]


class MissionBucketRead(BaseModel):
    cadence: MissionCadence
    list_id: Optional[int] = None
    title: str
    mission_period: Optional[str] = None
    total_tasks: int = 0
    completed_tasks: int = 0
    completion_percent: int = 0
    tasks: list[TodoNodeRead] = Field(default_factory=list)


class MissionsResponse(BaseModel):
    daily: MissionBucketRead
    weekly: MissionBucketRead
    monthly: MissionBucketRead


class AgentApiKeyCreate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=120)
    scopes: list[AgentScope] = Field(
        default_factory=lambda: list(DEFAULT_AGENT_SCOPES),
        min_length=1,
    )
    require_review: bool = True

    @field_validator("scopes", mode="after")
    @classmethod
    def _dedupe_scopes(cls, value: list[AgentScope]) -> list[AgentScope]:
        seen: set[str] = set()
        out: list[AgentScope] = []
        for item in value:
            if item not in seen:
                seen.add(item)
                out.append(item)
        return out


class AgentApiKeyUpdate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    scopes: Optional[list[AgentScope]] = Field(default=None, min_length=1)
    require_review: Optional[bool] = None

    @field_validator("scopes", mode="after")
    @classmethod
    def _dedupe_scopes(
        cls, value: Optional[list[AgentScope]]
    ) -> Optional[list[AgentScope]]:
        if value is None:
            return None
        seen: set[str] = set()
        out: list[AgentScope] = []
        for item in value:
            if item not in seen:
                seen.add(item)
                out.append(item)
        return out


class AgentApiKeyRead(BaseModel):
    id: int
    name: str
    key_prefix: str
    scopes: list[str]
    require_review: bool
    is_revoked: bool
    last_used_at: Optional[datetime] = None
    created_at: datetime


class AgentApiKeyCreatedResponse(AgentApiKeyRead):
    api_key: str


class AgentActionItem(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    type: AgentActionType
    reason: str = Field(min_length=1, max_length=1000)

    # Todo fields
    node_id: Optional[int] = None
    parent_id: Optional[int] = None
    title: Optional[str] = Field(default=None, min_length=1, max_length=1000)
    is_list: Optional[bool] = None
    is_completed: Optional[bool] = None
    due_date: Optional[date] = None
    position: Optional[int] = None
    allow_non_empty_list_delete: bool = False

    # Calendar fields
    event_id: Optional[str] = Field(default=None, min_length=1, max_length=255)
    summary: Optional[str] = Field(default=None, min_length=1, max_length=255)
    description: Optional[str] = None
    location: Optional[str] = None
    start: Optional[str] = None
    end: Optional[str] = None
    all_day: Optional[bool] = None

    @model_validator(mode="after")
    def _validate_by_action_type(self) -> "AgentActionItem":
        if self.type == "todo_create":
            if not self.title:
                raise ValueError("todo_create requires a non-empty title")
        elif self.type == "todo_update":
            if self.node_id is None:
                raise ValueError("todo_update requires node_id")
            provided = self.model_fields_set & {
                "parent_id",
                "title",
                "is_completed",
                "due_date",
                "position",
            }
            if not provided:
                raise ValueError("todo_update requires at least one field to update")
        elif self.type == "todo_delete":
            if self.node_id is None:
                raise ValueError("todo_delete requires node_id")
        elif self.type == "calendar_create":
            if not self.summary or not self.start or not self.end:
                raise ValueError("calendar_create requires summary, start, and end")
            validated = CalendarEventPayload(
                summary=self.summary,
                description=self.description,
                location=self.location,
                start=self.start,
                end=self.end,
                all_day=bool(self.all_day) if self.all_day is not None else False,
            )
            self.summary = validated.summary
            self.start = validated.start
            self.end = validated.end
            self.all_day = validated.all_day
        elif self.type == "calendar_update":
            if not self.event_id:
                raise ValueError("calendar_update requires event_id")
            update_fields = self.model_fields_set & {
                "summary",
                "description",
                "location",
                "start",
                "end",
                "all_day",
            }
            if not update_fields:
                raise ValueError("calendar_update requires at least one field to update")
            validated_u = CalendarEventUpdate(
                **{k: getattr(self, k) for k in update_fields}
            )
            for k in update_fields:
                setattr(self, k, getattr(validated_u, k))
        elif self.type == "calendar_delete":
            if not self.event_id:
                raise ValueError("calendar_delete requires event_id")
        return self


class AgentActionsRequest(BaseModel):
    actions: list[AgentActionItem] = Field(min_length=1, max_length=15)


class AgentActionResultItem(BaseModel):
    index: int
    type: AgentActionType
    status: Literal["applied", "pending", "failed"]
    proposal_id: Optional[int] = None
    result: Optional[dict[str, Any]] = None
    error: Optional[str] = None


class AgentActionsResponse(BaseModel):
    applied: int = 0
    pending: int = 0
    failed: int = 0
    results: list[AgentActionResultItem] = Field(default_factory=list)


class AgentProposalRead(BaseModel):
    id: int
    agent_key_id: Optional[int] = None
    agent_name: str
    target_type: Literal["todo", "calendar"]
    action: Literal["create", "update", "delete"]
    payload: dict[str, Any]
    reason: str
    status: ProposalStatus
    error_detail: Optional[str] = None
    created_at: datetime
    resolved_at: Optional[datetime] = None


class AgentProposalActionResponse(BaseModel):
    proposal: AgentProposalRead
    result: Optional[dict[str, Any]] = None


class AgentMissionItem(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    title: str = Field(min_length=1, max_length=1000)
    reason: str = Field(min_length=1, max_length=1000)
    due_date: Optional[date] = None


class AgentMissionsPushRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    cadence: MissionCadence
    period: str = Field(min_length=1, max_length=32)
    missions: list[AgentMissionItem] = Field(min_length=1, max_length=20)
    replace_previous: bool = True


UserMissionsManageMode = Literal["add", "swap", "replace"]


class UserMissionsManageRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    cadence: MissionCadence
    mode: UserMissionsManageMode
    period: Optional[str] = Field(default=None, min_length=1, max_length=32)
    replace_node_id: Optional[int] = None
    missions: list[AgentMissionItem] = Field(default_factory=list, max_length=7)

    @field_validator("period", mode="before")
    @classmethod
    def _blank_period_to_none(cls, value: Any) -> Any:
        if isinstance(value, str) and not value.strip():
            return None
        return value

    @model_validator(mode="after")
    def _validate_mode(self) -> "UserMissionsManageRequest":
        if self.mode == "swap":
            if self.replace_node_id is None:
                raise ValueError("mode='swap' requires replace_node_id")
            if len(self.missions) != 1:
                raise ValueError("mode='swap' requires exactly 1 replacement mission")
        elif self.mode == "add":
            if len(self.missions) < 1:
                raise ValueError("mode='add' requires at least 1 mission")
        return self


class AgentMissionsPushResponse(BaseModel):
    cadence: MissionCadence
    period: str
    list_id: int
    created_count: int
    skipped_existing: bool
    rotated_count: int
    bucket: MissionBucketRead


class AgentContextResponse(BaseModel):
    timezone: str
    generated_at: datetime
    todos: list[dict[str, Any]] = Field(default_factory=list)
    missions: MissionsResponse
    calendar_connected: bool = False
    upcoming_events: list[CalendarEventRead] = Field(default_factory=list)
    pending_proposals: list[AgentProposalRead] = Field(default_factory=list)
