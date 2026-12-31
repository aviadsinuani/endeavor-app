export type MissionCadence = "daily" | "weekly" | "monthly";

export interface TodoNode {
  id: number;
  parent_id: number | null;
  title: string;
  is_list: boolean;
  is_completed: boolean;
  due_date: string | null;
  position: number;
  created_at: string;
  completed_at: string | null;
  created_by?: string;
  is_mission_root?: boolean;
  mission_cadence?: MissionCadence | null;
  mission_period?: string | null;
  agent_reason?: string | null;
  total_tasks: number;
  completed_tasks: number;
  child_count: number;
  completion_percent: number;
}

export interface MissionBucket {
  cadence: MissionCadence;
  list_id: number | null;
  title: string;
  mission_period: string | null;
  total_tasks: number;
  completed_tasks: number;
  completion_percent: number;
  tasks: TodoNode[];
}

export interface MissionsResponse {
  daily: MissionBucket;
  weekly: MissionBucket;
  monthly: MissionBucket;
}

export type UserMissionsManageMode = "add" | "swap" | "replace";

export interface UserMissionItemInput {
  title: string;
  reason: string;
  due_date?: string | null;
}

export interface UserMissionsManageInput {
  cadence: MissionCadence;
  mode: UserMissionsManageMode;
  period?: string | null;
  replace_node_id?: number | null;
  missions: UserMissionItemInput[];
}

export interface TodoActivityItem {
  id: number;
  title: string;
  list_path: string[];
  is_completed: boolean;
  created_at: string;
  completed_at: string | null;
}

export interface TodoActivityResponse {
  date: string;
  created: TodoActivityItem[];
  completed: TodoActivityItem[];
}

export interface BreadcrumbItem {
  id: number;
  title: string;
}

export interface TodoViewResponse {
  current: TodoNode | null;
  breadcrumbs: BreadcrumbItem[];
  items: TodoNode[];
}

export interface CalendarStatus {
  configured: boolean;
  authenticated: boolean;
  calendar_id: string;
  auth_mode: "web" | "local";
  auth_start_url: string | null;
  account_email: string | null;
  message: string;
}

export interface JournalStatus {
  configured: boolean;
  authenticated: boolean;
  auth_mode: "web" | "local";
  auth_start_url: string | null;
  account_email: string | null;
  message: string;
}

export interface JournalToken {
  access_token: string;
  expires_in: number;
  account_email: string | null;
}

export interface GitHubStatus {
  configured: boolean;
  authenticated: boolean;
  owner: string | null;
  repo: string | null;
  branch: string | null;
  account_login: string | null;
  message: string;
}

export interface GitHubToken {
  access_token: string;
  owner: string;
  repo: string;
  branch: string;
  account_login: string | null;
}

export interface CalendarEvent {
  id: string;
  summary: string;
  description?: string | null;
  location?: string | null;
  start: string;
  end: string;
  all_day: boolean;
  html_link?: string | null;
}

export interface CalendarEventInput {
  summary: string;
  description?: string;
  location?: string;
  start: string;
  end: string;
  all_day: boolean;
}

export type JournalTheme =
  | "default"
  | "roselle"
  | "sefirah"
  | "quill"
  | "nighthawk";
export type JournalMode = "light" | "dark";
export type JournalFont = "sans" | "serif";
export type JournalSize = "sm" | "md" | "lg";
export type JournalStorageProvider = "google_drive" | "github";

export interface JournalPreferences {
  theme: JournalTheme;
  mode: JournalMode;
  font: JournalFont;
  size: JournalSize;
  storage_provider: JournalStorageProvider;
}

export type JournalPreferencesUpdate = Partial<JournalPreferences>;

export type WikiTheme =
  | "default"
  | "echoes"
  | "tower"
  | "chanis"
  | "scriptorium"
  | "mindisland";
export type WikiMode = "light" | "dark";
export type WikiFont = "sans" | "serif";
export type WikiSize = "sm" | "md" | "lg";

export interface WikiPreferences {
  theme: WikiTheme;
  mode: WikiMode;
  font: WikiFont;
  size: WikiSize;
}

export type WikiPreferencesUpdate = Partial<WikiPreferences>;

export type ChatTheme =
  | "default"
  | "medieval"
  | "monk"
  | "reinette"
  | "crane"
  | "azik"
  | "doll"
  | "hela"
  | "lantern";

export type ChatAutonomyMode = "review" | "safe_auto" | "free_range";

export interface ChatPreferences {
  theme: ChatTheme;
  stage_collapsed: boolean;
  auto_apply_safe: boolean;
  autonomy_mode: ChatAutonomyMode;
  fallback_instructions: string;
}

export type ChatPreferencesUpdate = Partial<ChatPreferences>;

export type LlmProvider =
  | "gemini"
  | "groq"
  | "openrouter"
  | "openai"
  | "custom";

export interface ChatProviderEntryStatus {
  id: string;
  provider: LlmProvider;
  model: string;
  fallback_model: string | null;
  api_base: string | null;
  key_hint: string;
}

export interface ChatProviderStatus {
  connected: boolean;
  provider: LlmProvider | null;
  model: string | null;
  fallback_model: string | null;
  api_base: string | null;
  key_hint: string | null;
  providers: ChatProviderEntryStatus[];
}

export interface ChatProviderEntryConnect {
  id?: string | null;
  provider: LlmProvider;
  api_key?: string | null;
  model: string;
  fallback_model?: string | null;
  api_base?: string | null;
}

export type ChatProviderConnectInput =
  | {
      providers: ChatProviderEntryConnect[];
    }
  | {
      provider: LlmProvider;
      api_key?: string;
      model: string;
      fallback_model?: string | null;
      api_base?: string | null;
    };

export interface ChatProviderEntryToken {
  id: string;
  provider: LlmProvider;
  api_key: string;
  model: string;
  fallback_model: string | null;
  api_base: string | null;
}

export interface ChatProviderToken {
  provider: LlmProvider;
  api_key: string;
  model: string;
  fallback_model: string | null;
  api_base: string | null;
  providers?: ChatProviderEntryToken[];
}

export interface ChatContextSources {
  vault: boolean;
  journal: boolean;
  tasks: boolean;
  calendar: boolean;
}

export type WikiWorkflowName = "nightly-wiki.yml" | "librarian-routines.yml";

export type ChatProposedActionType =
  | "todo_create"
  | "todo_update"
  | "todo_delete"
  | "calendar_create"
  | "calendar_update"
  | "calendar_delete"
  | "rulebook_append"
  | "wiki_create"
  | "wiki_update"
  | "wiki_delete"
  | "wiki_batch"
  | "mission_upsert"
  | "mission_swap"
  | "journal_append"
  | "workflow_dispatch";

export type WikiUpdateMode = "append" | "replace";

export interface WikiBatchOperation {
  id: string;
  type: "create" | "update" | "delete";
  path: string;
  mode?: WikiUpdateMode;
  content?: string | null;
  included?: boolean;
}

export type ChatActionStatus =
  | "pending"
  | "applied"
  | "dismissed"
  | "failed"
  | "undone";

export interface ChatActionAppliedResult {
  createdTodoId?: number;
  createdEventId?: string;
  savedTo?: "vault" | "fallback";
  path?: string;
  note?: string;
  commitSha?: string;
  commitUrl?: string;
  changedPaths?: string[];
  deletedPaths?: string[];
  missionCadence?: MissionCadence;
  missionPeriod?: string | null;
  vaultTrackerSynced?: boolean;
  journalDate?: string;
  journalSynced?: boolean;
  workflow?: WikiWorkflowName;
  inputValue?: string;
  dispatchedAt?: string;
  owner?: string;
  repo?: string;
  branch?: string;
}

export interface ChatProposedAction {
  id: string;
  type: ChatProposedActionType;
  reason: string;
  status: ChatActionStatus;
  error?: string | null;
  appliedResult?: ChatActionAppliedResult | null;

  // Todo fields
  node_id?: number | null;
  parent_id?: number | null;
  title?: string | null;
  is_list?: boolean | null;
  is_completed?: boolean | null;
  due_date?: string | null;
  position?: number | null;

  // Calendar fields
  event_id?: string | null;
  summary?: string | null;
  description?: string | null;
  location?: string | null;
  start?: string | null;
  end?: string | null;
  all_day?: boolean | null;

  // Shared Vault Rulebook (`wiki/INSTRUCTIONS.md`) fields
  rule_section?: string | null;
  rule_lines?: string[] | null;

  // Direct Library / Wiki write & batch fields
  wiki_path?: string | null;
  wiki_mode?: WikiUpdateMode | null;
  wiki_content?: string | null;
  wiki_commit_message?: string | null;
  wiki_batch_summary?: string | null;
  wiki_operations?: WikiBatchOperation[] | null;

  // Live Missions fields (`mission_upsert`, `mission_swap`)
  mission_cadence?: MissionCadence | null;
  mission_mode?: "add" | "replace" | null;
  mission_period?: string | null;
  replace_node_id?: number | null;
  missions?: UserMissionItemInput[] | null;

  // Natural-voice strictly append-only Journal fields (`journal_append`)
  journal_date?: string | null;
  journal_text?: string | null;

  // Browser-direct GitHub Actions routine dispatch (`workflow_dispatch`)
  workflow?: WikiWorkflowName | null;
  input_value?: string | null;
  label?: string | null;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  actions?: ChatProposedAction[];
  modelUsed?: string;
}

export interface ChatThread {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
}

export interface User {
  id: number;
  email: string;
  display_name: string;
  timezone: string;
  journal_prefs?: JournalPreferences;
  wiki_prefs?: WikiPreferences;
  chat_prefs?: ChatPreferences;
  created_at: string;
}

export interface AuthMeResponse {
  authenticated: boolean;
  invite_required: boolean;
  user: User | null;
}

export type AgentScope =
  | "todos:read"
  | "todos:write"
  | "calendar:read"
  | "calendar:write"
  | "missions:write";

export interface AgentApiKey {
  id: number;
  name: string;
  key_prefix: string;
  scopes: string[];
  require_review: boolean;
  is_revoked: boolean;
  last_used_at: string | null;
  created_at: string;
}

export interface AgentApiKeyCreated extends AgentApiKey {
  api_key: string;
}

export type ProposalStatus =
  | "pending"
  | "processing"
  | "approved"
  | "dismissed"
  | "applied"
  | "failed";

export interface AgentProposal {
  id: number;
  agent_key_id: number | null;
  agent_name: string;
  target_type: "todo" | "calendar";
  action: "create" | "update" | "delete";
  payload: Record<string, unknown>;
  reason: string;
  status: ProposalStatus;
  error_detail: string | null;
  created_at: string;
  resolved_at: string | null;
}

export interface AgentProposalActionResponse {
  proposal: AgentProposal;
  result: Record<string, unknown> | null;
}
