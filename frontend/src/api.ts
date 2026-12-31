import type {
  AgentApiKey,
  AgentApiKeyCreated,
  AgentProposal,
  AgentProposalActionResponse,
  AgentScope,
  AuthMeResponse,
  CalendarEvent,
  CalendarEventInput,
  CalendarStatus,
  ChatPreferencesUpdate,
  ChatProviderConnectInput,
  ChatProviderStatus,
  ChatProviderToken,
  GitHubStatus,
  GitHubToken,
  JournalPreferencesUpdate,
  JournalStatus,
  JournalToken,
  MissionsResponse,
  ProposalStatus,
  TodoActivityResponse,
  TodoNode,
  TodoViewResponse,
  User,
  UserMissionsManageInput,
  WikiPreferencesUpdate,
} from "./types";

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "";
export const AUTH_REQUIRED_EVENT = "endeavor:auth-required";

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function assertOk(
  response: Response,
  fallbackPrefix: string
): Promise<void> {
  if (response.ok) return;

  if (
    response.status === 401 &&
    response.headers.get("X-App-Auth-Required") === "1"
  ) {
    window.dispatchEvent(new CustomEvent(AUTH_REQUIRED_EVENT));
  }

  let detail = `${fallbackPrefix} (${response.status})`;
  try {
    const data = await response.json();
    if (typeof data?.detail === "string") {
      detail = data.detail;
    } else if (Array.isArray(data?.detail) && data.detail[0]?.msg) {
      detail = data.detail[0].msg;
    }
  } catch {
    // ignore non-JSON error bodies
  }
  throw new ApiError(detail, response.status);
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  await assertOk(response, "Request failed");

  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

export const authApi = {
  me(signal?: AbortSignal): Promise<AuthMeResponse> {
    return request<AuthMeResponse>("/api/auth/me", { signal });
  },

  register(payload: {
    email: string;
    display_name: string;
    password: string;
    timezone?: string;
    invite_code?: string;
    remember_me?: boolean;
  }): Promise<AuthMeResponse> {
    return request<AuthMeResponse>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  login(payload: {
    email: string;
    password: string;
    remember_me?: boolean;
  }): Promise<AuthMeResponse> {
    return request<AuthMeResponse>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  logout(): Promise<AuthMeResponse> {
    return request<AuthMeResponse>("/api/auth/logout", { method: "POST" });
  },
};

export const accountApi = {
  updateProfile(payload: {
    display_name?: string;
    timezone?: string;
  }): Promise<User> {
    return request<User>("/api/account/profile", {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  updatePreferences(payload: JournalPreferencesUpdate): Promise<User> {
    return request<User>("/api/account/preferences", {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  updateWikiPreferences(payload: WikiPreferencesUpdate): Promise<User> {
    return request<User>("/api/account/wiki-preferences", {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  updateChatPreferences(payload: ChatPreferencesUpdate): Promise<User> {
    return request<User>("/api/account/chat-preferences", {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  changePassword(payload: {
    current_password: string;
    new_password: string;
  }): Promise<void> {
    return request<void>("/api/account/password", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  logoutAll(): Promise<void> {
    return request<void>("/api/account/logout-all", { method: "POST" });
  },

  async downloadExport(): Promise<void> {
    const response = await fetch(`${API_BASE}/api/account/export`, {
      credentials: "include",
    });
    await assertOk(response, "Export failed");
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "endeavor-export.json";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  },

  deleteAccount(password: string): Promise<void> {
    return request<void>("/api/account", {
      method: "DELETE",
      body: JSON.stringify({ password }),
    });
  },
};

export const todosApi = {
  getView(parentId: number | null, signal?: AbortSignal): Promise<TodoViewResponse> {
    const query = parentId !== null ? `?parent_id=${parentId}` : "";
    return request<TodoViewResponse>(`/api/todos${query}`, { signal });
  },

  create(payload: {
    parent_id: number | null;
    title: string;
    is_list: boolean;
    due_date?: string | null;
  }): Promise<TodoNode> {
    return request<TodoNode>("/api/todos", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  update(
    id: number,
    payload: Partial<
      Pick<
        TodoNode,
        "title" | "is_completed" | "due_date" | "position" | "parent_id"
      >
    >
  ): Promise<TodoNode> {
    return request<TodoNode>(`/api/todos/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  remove(id: number): Promise<void> {
    return request<void>(`/api/todos/${id}`, { method: "DELETE" });
  },

  reorder(parentId: number | null, orderedIds: number[]): Promise<void> {
    return request<void>("/api/todos/reorder", {
      method: "POST",
      body: JSON.stringify({ parent_id: parentId, ordered_ids: orderedIds }),
    });
  },

  getMissions(signal?: AbortSignal): Promise<MissionsResponse> {
    return request<MissionsResponse>("/api/todos/missions", { signal });
  },

  manageMissions(payload: UserMissionsManageInput): Promise<MissionsResponse> {
    return request<MissionsResponse>("/api/todos/missions", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  getActivity(
    date: string,
    signal?: AbortSignal
  ): Promise<TodoActivityResponse> {
    const params = new URLSearchParams({ date });
    return request<TodoActivityResponse>(
      `/api/todos/activity?${params.toString()}`,
      { signal }
    );
  },
};

export const calendarApi = {
  getStatus(signal?: AbortSignal): Promise<CalendarStatus> {
    return request<CalendarStatus>("/api/calendar/status", { signal });
  },

  authenticate(): Promise<CalendarStatus> {
    return request<CalendarStatus>("/api/calendar/auth", { method: "POST" });
  },

  disconnect(): Promise<CalendarStatus> {
    return request<CalendarStatus>("/api/calendar/auth", { method: "DELETE" });
  },

  listEvents(
    timeMin: string,
    timeMax: string,
    signal?: AbortSignal
  ): Promise<CalendarEvent[]> {
    const params = new URLSearchParams({
      time_min: timeMin,
      time_max: timeMax,
    });
    return request<CalendarEvent[]>(
      `/api/calendar/events?${params.toString()}`,
      { signal }
    );
  },

  listEventsForDate(
    date: string,
    signal?: AbortSignal
  ): Promise<CalendarEvent[]> {
    const params = new URLSearchParams({ date });
    return request<CalendarEvent[]>(
      `/api/calendar/events?${params.toString()}`,
      { signal }
    );
  },

  createEvent(payload: CalendarEventInput): Promise<CalendarEvent> {
    return request<CalendarEvent>("/api/calendar/events", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  updateEvent(
    eventId: string,
    payload: Partial<CalendarEventInput>
  ): Promise<CalendarEvent> {
    return request<CalendarEvent>(
      `/api/calendar/events/${encodeURIComponent(eventId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      }
    );
  },

  deleteEvent(eventId: string): Promise<void> {
    return request<void>(
      `/api/calendar/events/${encodeURIComponent(eventId)}`,
      {
        method: "DELETE",
      }
    );
  },
};

export const journalApi = {
  getStatus(signal?: AbortSignal): Promise<JournalStatus> {
    return request<JournalStatus>("/api/journal/status", { signal });
  },

  authenticate(): Promise<JournalStatus> {
    return request<JournalStatus>("/api/journal/auth", { method: "POST" });
  },

  disconnect(): Promise<JournalStatus> {
    return request<JournalStatus>("/api/journal/auth", { method: "DELETE" });
  },

  mintToken(): Promise<JournalToken> {
    return request<JournalToken>("/api/journal/token", { method: "POST" });
  },

  getGitHubStatus(signal?: AbortSignal): Promise<GitHubStatus> {
    return request<GitHubStatus>("/api/journal/github/status", { signal });
  },

  connectGitHub(payload: {
    token: string;
    owner?: string;
    repo?: string;
    branch?: string;
  }): Promise<GitHubStatus> {
    return request<GitHubStatus>("/api/journal/github/connect", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  disconnectGitHub(): Promise<GitHubStatus> {
    return request<GitHubStatus>("/api/journal/github/auth", {
      method: "DELETE",
    });
  },

  mintGitHubToken(): Promise<GitHubToken> {
    return request<GitHubToken>("/api/journal/github/token", {
      method: "POST",
    });
  },
};

export const wikiApi = {
  getGitHubStatus(signal?: AbortSignal): Promise<GitHubStatus> {
    return request<GitHubStatus>("/api/wiki/github/status", { signal });
  },

  connectGitHub(payload: {
    token: string;
    owner?: string;
    repo?: string;
    branch?: string;
  }): Promise<GitHubStatus> {
    return request<GitHubStatus>("/api/wiki/github/connect", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  disconnectGitHub(): Promise<GitHubStatus> {
    return request<GitHubStatus>("/api/wiki/github/auth", {
      method: "DELETE",
    });
  },

  mintGitHubToken(): Promise<GitHubToken> {
    return request<GitHubToken>("/api/wiki/github/token", {
      method: "POST",
    });
  },
};

export const agentApi = {
  listKeys(signal?: AbortSignal): Promise<AgentApiKey[]> {
    return request<AgentApiKey[]>("/api/account/agent-keys", { signal });
  },

  createKey(payload: {
    name: string;
    scopes?: AgentScope[];
    require_review?: boolean;
  }): Promise<AgentApiKeyCreated> {
    return request<AgentApiKeyCreated>("/api/account/agent-keys", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  updateKey(
    keyId: number,
    payload: {
      name?: string;
      scopes?: AgentScope[];
      require_review?: boolean;
    }
  ): Promise<AgentApiKey> {
    return request<AgentApiKey>(`/api/account/agent-keys/${keyId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  revokeKey(keyId: number): Promise<void> {
    return request<void>(`/api/account/agent-keys/${keyId}`, {
      method: "DELETE",
    });
  },

  listProposals(
    status?: ProposalStatus,
    signal?: AbortSignal
  ): Promise<AgentProposal[]> {
    const query = status ? `?status=${encodeURIComponent(status)}` : "";
    return request<AgentProposal[]>(`/api/account/agent-proposals${query}`, {
      signal,
    });
  },

  approveProposal(proposalId: number): Promise<AgentProposalActionResponse> {
    return request<AgentProposalActionResponse>(
      `/api/account/agent-proposals/${proposalId}/approve`,
      { method: "POST" }
    );
  },

  dismissProposal(proposalId: number): Promise<AgentProposal> {
    return request<AgentProposal>(
      `/api/account/agent-proposals/${proposalId}/dismiss`,
      { method: "POST" }
    );
  },
};

export const chatApi = {
  getProviderStatus(signal?: AbortSignal): Promise<ChatProviderStatus> {
    return request<ChatProviderStatus>("/api/chat/provider/status", { signal });
  },

  connectProvider(
    payload: ChatProviderConnectInput
  ): Promise<ChatProviderStatus> {
    return request<ChatProviderStatus>("/api/chat/provider/connect", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  disconnectProvider(): Promise<ChatProviderStatus> {
    return request<ChatProviderStatus>("/api/chat/provider", {
      method: "DELETE",
    });
  },

  mintProviderToken(): Promise<ChatProviderToken> {
    return request<ChatProviderToken>("/api/chat/provider/token", {
      method: "POST",
    });
  },
};
