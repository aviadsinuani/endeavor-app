import { ApiError, chatApi } from "../api";
import type {
  ChatMessage,
  ChatProposedAction,
  ChatProposedActionType,
  ChatProviderEntryToken,
  ChatProviderToken,
  LlmProvider,
  MissionCadence,
  UserMissionItemInput,
  WikiBatchOperation,
  WikiUpdateMode,
} from "../types";
import {
  MAX_WIKI_BATCH_DELETES,
  MAX_WIKI_BATCH_OPS,
  validateWikiDeletePath,
  validateWikiWorkflowDispatch,
  validateWikiWritePath,
} from "./githubWiki";
import { registerJournalTokenClearer } from "./journalTokenCache";

const GEMINI_DEFAULT_BASE = "https://generativelanguage.googleapis.com/v1beta";
const OPENAI_COMPAT_BASES: Record<Exclude<LlmProvider, "gemini" | "custom">, string> = {
  groq: "https://api.groq.com/openai/v1",
  openrouter: "https://openrouter.ai/api/v1",
  openai: "https://api.openai.com/v1",
};
const PROVIDER_DISPLAY_LABELS: Record<LlmProvider, string> = {
  gemini: "Gemini",
  groq: "Groq",
  openrouter: "OpenRouter",
  openai: "OpenAI",
  custom: "Custom AI",
};

const TRANSIENT_RETRY_STATUSES = new Set([0, 500, 502, 503, 504]);
const FAILOVER_HTTP_STATUSES = new Set([401, 403, 404, 408, 429, 500, 502, 503, 504]);
const MAX_TRANSIENT_RETRIES = 2;
const TRANSIENT_BACKOFF_MS = [1000, 2000] as const;
const DEFAULT_ATTEMPT_TIMEOUT_MS = 60_000;
const MAX_PROPOSED_ACTIONS = 15;

const VALID_ACTION_TYPES = new Set<ChatProposedActionType>([
  "todo_create",
  "todo_update",
  "todo_delete",
  "calendar_create",
  "calendar_update",
  "calendar_delete",
  "rulebook_append",
  "wiki_create",
  "wiki_update",
  "wiki_delete",
  "wiki_batch",
  "mission_upsert",
  "mission_swap",
  "journal_append",
  "workflow_dispatch",
]);
const VALID_MISSION_CADENCES = new Set<MissionCadence>([
  "daily",
  "weekly",
  "monthly",
]);
const MAX_MISSIONS_PER_ACTION = 7;
const MAX_READ_REQUEST_PATHS = 4;

export class LlmChatNotConfiguredError extends Error {
  constructor(
    message = "No AI provider connected. Connect your BYOK API key in Account -> AI Agents."
  ) {
    super(message);
    this.name = "LlmChatNotConfiguredError";
  }
}

export class LlmProviderApiError extends Error {
  status: number;
  provider: LlmProvider;
  model: string;
  retryable: boolean;

  constructor(
    message: string,
    opts: {
      status: number;
      provider: LlmProvider;
      model: string;
      retryable: boolean;
    }
  ) {
    super(message);
    this.name = "LlmProviderApiError";
    this.status = opts.status;
    this.provider = opts.provider;
    this.model = opts.model;
    this.retryable = opts.retryable;
  }
}

export interface LlmChatTurn {
  role: "user" | "assistant";
  content: string;
}

function summarizeActionForHistory(action: ChatProposedAction): string {
  const target =
    action.type === "workflow_dispatch" && action.workflow
      ? ` (${action.workflow}/${action.input_value ?? ""})`
      : action.wiki_path
        ? ` (${action.wiki_path})`
        : action.title
          ? ` (${action.title.slice(0, 60)})`
          : action.summary
            ? ` (${action.summary.slice(0, 60)})`
            : "";
  const statusDetail =
    action.status === "failed" && action.error
      ? `failed: ${action.error.slice(0, 120)}`
      : action.status === "pending"
        ? "pending approval"
        : action.status;
  return `${action.type}${target}: ${statusDetail}`;
}

/**
 * Formats stored thread messages into LLM conversation turns with ground-truth
 * `[Action status: ...]` annotations on assistant replies so the model never
 * hallucinates that an unexecuted or dropped action already ran.
 */
export function formatChatHistoryForLlm(
  messages: Pick<ChatMessage, "role" | "content" | "actions">[]
): LlmChatTurn[] {
  return messages.map((msg) => {
    if (msg.role !== "assistant") {
      return { role: "user", content: msg.content };
    }
    const actions = msg.actions ?? [];
    const statusLine =
      actions.length > 0
        ? `[Action status: ${actions.map(summarizeActionForHistory).join("; ")}]`
        : "[Action status: none — no actions were proposed or executed on this turn]";
    return {
      role: "assistant",
      content: `${msg.content.trimEnd()}\n\n${statusLine}`,
    };
  });
}

export interface ParsedLibrarianResponse {
  reply: string;
  actions: ChatProposedAction[];
  readRequests: string[];
  droppedActionBlock?: boolean;
}

export interface LibrarianLlmResult extends ParsedLibrarianResponse {
  modelUsed: string;
  rawText: string;
}

export interface BuiltProviderRequest {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  normalizedModel: string;
}

// Strictly RAM-only credential cache — NEVER persisted to localStorage, sessionStorage, or IndexedDB.
let cachedLlmToken: ChatProviderToken | null = null;
let inFlightLlmTokenPromise: Promise<ChatProviderToken> | null = null;
let tokenGeneration = 0;

export function clearLlmChatToken(): void {
  tokenGeneration += 1;
  cachedLlmToken = null;
  inFlightLlmTokenPromise = null;
}

registerJournalTokenClearer("llm_chat", clearLlmChatToken);

export async function getLlmChatToken(
  forceRefresh = false
): Promise<ChatProviderToken> {
  if (!forceRefresh && cachedLlmToken) {
    return cachedLlmToken;
  }
  if (forceRefresh) {
    tokenGeneration += 1;
    cachedLlmToken = null;
    inFlightLlmTokenPromise = null;
  }

  if (!inFlightLlmTokenPromise) {
    const gen = tokenGeneration;
    const pending = (async () => {
      try {
        const token = await chatApi.mintProviderToken();
        if (gen === tokenGeneration) {
          cachedLlmToken = token;
        }
        return token;
      } catch (err) {
        if (gen === tokenGeneration) {
          cachedLlmToken = null;
        }
        if (err instanceof ApiError && err.status === 401) {
          throw new LlmChatNotConfiguredError(err.message);
        }
        throw err;
      }
    })();
    inFlightLlmTokenPromise = pending;
    void pending
      .finally(() => {
        if (inFlightLlmTokenPromise === pending) {
          inFlightLlmTokenPromise = null;
        }
      })
      .catch(() => {
        // Rejection is propagated to callers awaiting `pending`
      });
  }

  return inFlightLlmTokenPromise;
}

export function normalizeModelForProvider(
  provider: LlmProvider,
  rawModel: string
): string {
  const trimmed = rawModel.trim();
  const lower = trimmed.toLowerCase();
  if (provider === "gemini") {
    if (lower.startsWith("gemini/")) {
      return trimmed.slice("gemini/".length);
    }
    if (lower.startsWith("google/")) {
      return trimmed.slice("google/".length);
    }
  }
  if (provider === "groq" && lower.startsWith("groq/")) {
    return trimmed.slice("groq/".length);
  }
  if (provider === "openai" && lower.startsWith("openai/")) {
    return trimmed.slice("openai/".length);
  }
  if (provider === "openrouter" && lower.startsWith("openrouter/")) {
    const rest = trimmed.slice("openrouter/".length);
    // Keep OpenRouter meta-routers (e.g. `openrouter/free`, `openrouter/auto`) intact,
    // while stripping redundant LiteLLM prefixes like `openrouter/google/gemini-2.5-flash`.
    if (rest.includes("/")) {
      return rest;
    }
  }
  return trimmed;
}

/**
 * Builds the direct browser -> AI provider HTTP request.
 * Security invariant: Gemini API keys are ALWAYS sent via the `x-goog-api-key`
 * header and NEVER placed in URL query parameters.
 */
export function buildProviderRequest(
  token: ChatProviderToken,
  modelName: string,
  systemPrompt: string,
  messages: LlmChatTurn[]
): BuiltProviderRequest {
  const normalizedModel = normalizeModelForProvider(token.provider, modelName);

  if (token.provider === "gemini") {
    const base = (token.api_base?.trim() || GEMINI_DEFAULT_BASE).replace(
      /\/+$/,
      ""
    );
    const url = `${base}/models/${encodeURIComponent(normalizedModel)}:generateContent`;
    const contents = messages.map((turn) => ({
      role: turn.role === "assistant" ? "model" : "user",
      parts: [{ text: turn.content }],
    }));

    return {
      url,
      normalizedModel,
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": token.api_key,
      },
      body: {
        systemInstruction: {
          parts: [{ text: systemPrompt }],
        },
        contents,
        generationConfig: {
          temperature: 0.4,
        },
      },
    };
  }

  let base: string;
  if (token.provider === "custom") {
    base = (token.api_base ?? "").trim().replace(/\/+$/, "");
    if (!base) {
      throw new LlmProviderApiError(
        "Custom AI provider requires an API base URL.",
        {
          status: 400,
          provider: token.provider,
          model: normalizedModel,
          retryable: false,
        }
      );
    }
  } else {
    base = (token.api_base?.trim() || OPENAI_COMPAT_BASES[token.provider]).replace(
      /\/+$/,
      ""
    );
  }

  const url = base.endsWith("/chat/completions")
    ? base
    : `${base}/chat/completions`;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token.api_key}`,
  };
  if (token.provider === "openrouter") {
    headers["X-Title"] = "Endeavor";
  }

  const openAiMessages = [
    { role: "system", content: systemPrompt },
    ...messages.map((turn) => ({
      role: turn.role,
      content: turn.content,
    })),
  ];

  return {
    url,
    normalizedModel,
    headers,
    body: {
      model: normalizedModel,
      messages: openAiMessages,
      temperature: 0.4,
    },
  };
}

function extractErrorDetail(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== "object") return fallback;
  const obj = payload as Record<string, unknown>;
  const err = obj.error;
  if (typeof err === "string" && err.trim()) return err.trim();
  if (err && typeof err === "object") {
    const msg = (err as Record<string, unknown>).message;
    if (typeof msg === "string" && msg.trim()) return msg.trim();
  }
  if (typeof obj.message === "string" && obj.message.trim()) {
    return obj.message.trim();
  }
  return fallback;
}

function extractTextFromProviderJson(
  provider: LlmProvider,
  payload: unknown
): string {
  if (!payload || typeof payload !== "object") {
    throw new Error("AI provider returned an empty response.");
  }
  const obj = payload as Record<string, unknown>;

  if (provider === "gemini") {
    const candidates = Array.isArray(obj.candidates) ? obj.candidates : [];
    const first = candidates[0] as Record<string, unknown> | undefined;
    const content = first?.content as Record<string, unknown> | undefined;
    const parts = Array.isArray(content?.parts) ? content.parts : [];
    const texts: string[] = [];
    for (const part of parts) {
      if (!part || typeof part !== "object") continue;
      const p = part as Record<string, unknown>;
      if (p.thought === true) continue;
      if (typeof p.text === "string") {
        texts.push(p.text);
      }
    }
    const joined = texts.join("").trim();
    if (joined) return joined;

    const feedback = obj.promptFeedback as Record<string, unknown> | undefined;
    if (typeof feedback?.blockReason === "string" && feedback.blockReason) {
      throw new Error(
        `Gemini blocked the response (${feedback.blockReason}).`
      );
    }
    throw new Error("Gemini returned no text content.");
  }

  const choices = Array.isArray(obj.choices) ? obj.choices : [];
  const firstChoice = choices[0] as Record<string, unknown> | undefined;
  const message = firstChoice?.message as Record<string, unknown> | undefined;
  const rawContent = message?.content;
  if (typeof rawContent === "string" && rawContent.trim()) {
    return rawContent.trim();
  }
  if (Array.isArray(rawContent)) {
    const partsText = rawContent
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object") {
          const text = (part as Record<string, unknown>).text;
          return typeof text === "string" ? text : "";
        }
        return "";
      })
      .join("")
      .trim();
    if (partsText) return partsText;
  }

  throw new Error("AI provider returned no assistant message.");
}

const VALID_JSON_ESCAPES = new Set(['"', "\\", "/", "b", "f", "n", "r", "t"]);

/**
 * Character-level, string-aware JSON repair for common LLM quirks:
 * - Preserves valid escape sequences (including `\\` before `'` or `_`, e.g. `\\'`).
 * - Strips invalid single-backslash escapes `\'` and `\_` inside quoted strings.
 * - Escapes raw unescaped newlines, carriage returns, and tabs inside quoted strings.
 * - Strips trailing commas before `}` or `]` outside quoted strings.
 */
function repairLlmJson(input: string): string {
  let out = "";
  let inString = false;
  const len = input.length;

  for (let i = 0; i < len; i++) {
    const ch = input[i];

    if (inString) {
      if (ch === "\\") {
        if (i + 1 < len) {
          const next = input[i + 1];
          if (VALID_JSON_ESCAPES.has(next)) {
            out += ch + next;
            i += 1;
            continue;
          }
          if (
            next === "u" &&
            i + 5 < len &&
            /^[0-9a-fA-F]{4}$/.test(input.slice(i + 2, i + 6))
          ) {
            out += input.slice(i, i + 6);
            i += 5;
            continue;
          }
          if (next === "'" || next === "_") {
            // Drop invalid single-backslash escape inside JSON string
            out += next;
            i += 1;
            continue;
          }
        }
        out += ch;
        continue;
      }

      if (ch === '"') {
        inString = false;
        out += ch;
        continue;
      }

      if (ch === "\n") {
        out += "\\n";
        continue;
      }
      if (ch === "\r") {
        out += "\\r";
        continue;
      }
      if (ch === "\t") {
        out += "\\t";
        continue;
      }
      const code = ch.charCodeAt(0);
      if (code < 0x20) {
        out += " ";
        continue;
      }
      out += ch;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }

    if (ch === ",") {
      // Skip trailing comma before closing `}` or `]` outside strings
      let j = i + 1;
      while (j < len && /\s/.test(input[j])) {
        j += 1;
      }
      if (j < len && (input[j] === "}" || input[j] === "]")) {
        continue;
      }
    }

    const code = ch.charCodeAt(0);
    if (code < 0x20 && ch !== "\n" && ch !== "\r" && ch !== "\t") {
      out += " ";
      continue;
    }
    out += ch;
  }

  return out;
}

function tryParseJsonLoose(raw: string): unknown | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    // Attempt string-aware cleanup for common LLM JSON quirks
  }

  try {
    return JSON.parse(repairLlmJson(trimmed));
  } catch {
    return null;
  }
}

function asOptionalString(value: unknown, maxLen = 1000): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLen) : null;
}

function asOptionalInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value)) return value;
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) {
    const parsed = Number.parseInt(value.trim(), 10);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
}

function asOptionalBool(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  return null;
}

function asIsoDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return trimmed;
}

function asMissionCadence(value: unknown): MissionCadence | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  return VALID_MISSION_CADENCES.has(trimmed as MissionCadence)
    ? (trimmed as MissionCadence)
    : null;
}

function asValidMissionPeriod(
  value: unknown,
  cadence: MissionCadence
): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (cadence === "daily") {
    return asIsoDate(trimmed) ?? undefined;
  }
  if (cadence === "weekly") {
    const shabbatMatch = trimmed.match(/^shabbat-(\d{4}-\d{2}-\d{2})$/i);
    if (shabbatMatch) {
      const validDate = asIsoDate(shabbatMatch[1]);
      return validDate ? `shabbat-${validDate}` : undefined;
    }
    const match = trimmed.match(/^(\d{4})-W(\d{2})$/);
    if (!match) return undefined;
    const week = Number.parseInt(match[2], 10);
    if (week < 1 || week > 53) return undefined;
    return trimmed;
  }
  if (cadence === "monthly") {
    const match = trimmed.match(/^(\d{4})-(\d{2})$/);
    if (!match) return undefined;
    const month = Number.parseInt(match[2], 10);
    if (month < 1 || month > 12) return undefined;
    return trimmed;
  }
  return undefined;
}

function generateActionId(index: number): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return `act-${crypto.randomUUID()}`;
  }
  return `act-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`;
}

function normalizeProposedAction(
  raw: unknown,
  index: number
): ChatProposedAction | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const rawType = typeof obj.type === "string" ? obj.type.trim() : "";
  if (!VALID_ACTION_TYPES.has(rawType as ChatProposedActionType)) {
    return null;
  }
  const type = rawType as ChatProposedActionType;
  const reason =
    asOptionalString(obj.reason, 1000) ?? "Proposed by Librarian Chat";

  if (type === "todo_create") {
    const title = asOptionalString(obj.title, 1000);
    if (!title) return null;
    return {
      id: generateActionId(index),
      type,
      reason,
      status: "pending",
      parent_id: asOptionalInt(obj.parent_id),
      title,
      is_list: asOptionalBool(obj.is_list) ?? false,
      due_date: asIsoDate(obj.due_date),
    };
  }

  if (type === "todo_update") {
    const nodeId = asOptionalInt(obj.node_id);
    if (nodeId === null) return null;
    const title = asOptionalString(obj.title, 1000);
    const isCompleted = asOptionalBool(obj.is_completed);
    const clearDueDate = obj.due_date === null || obj.due_date === "";
    const parsedDueDate = asIsoDate(obj.due_date);
    const hasDueDate = clearDueDate || parsedDueDate !== null;
    const dueDate = clearDueDate ? null : parsedDueDate;
    const parsedParentId = asOptionalInt(obj.parent_id);
    const hasParentId = obj.parent_id === null || parsedParentId !== null;
    const parentId = obj.parent_id === null ? null : parsedParentId;
    const position = asOptionalInt(obj.position);
    const hasUpdate =
      title !== null ||
      isCompleted !== null ||
      hasDueDate ||
      hasParentId ||
      position !== null;
    if (!hasUpdate) return null;

    const action: ChatProposedAction = {
      id: generateActionId(index),
      type,
      reason,
      status: "pending",
      node_id: nodeId,
    };
    if (title !== null) action.title = title;
    if (isCompleted !== null) action.is_completed = isCompleted;
    if (hasDueDate) action.due_date = dueDate;
    if (hasParentId) action.parent_id = parentId;
    if (position !== null) action.position = position;
    return action;
  }

  if (type === "todo_delete") {
    const nodeId = asOptionalInt(obj.node_id);
    if (nodeId === null) return null;
    return {
      id: generateActionId(index),
      type,
      reason,
      status: "pending",
      node_id: nodeId,
      title: asOptionalString(obj.title, 1000),
    };
  }

  if (type === "calendar_create") {
    const summary = asOptionalString(obj.summary, 255);
    const start = asOptionalString(obj.start, 64);
    if (!summary || !start) return null;
    const allDay =
      asOptionalBool(obj.all_day) ?? /^\d{4}-\d{2}-\d{2}$/.test(start);
    const rawEnd = asOptionalString(obj.end, 64);
    const end = rawEnd ?? (allDay ? start : null);
    return {
      id: generateActionId(index),
      type,
      reason,
      status: "pending",
      summary,
      description: asOptionalString(obj.description, 2000),
      location: asOptionalString(obj.location, 255),
      start,
      end,
      all_day: allDay,
    };
  }

  if (type === "calendar_update") {
    const eventId = asOptionalString(obj.event_id, 255);
    if (!eventId) return null;
    const summary = asOptionalString(obj.summary, 255);
    const description = asOptionalString(obj.description, 2000);
    const location = asOptionalString(obj.location, 255);
    const start = asOptionalString(obj.start, 64);
    const end = asOptionalString(obj.end, 64);
    const allDay = asOptionalBool(obj.all_day);
    const hasEffectiveAllDay =
      allDay !== null && start !== null && end !== null;
    if (
      summary === null &&
      description === null &&
      location === null &&
      start === null &&
      end === null &&
      !hasEffectiveAllDay
    ) {
      return null;
    }
    const action: ChatProposedAction = {
      id: generateActionId(index),
      type,
      reason,
      status: "pending",
      event_id: eventId,
    };
    if (summary !== null) action.summary = summary;
    if (description !== null) action.description = description;
    if (location !== null) action.location = location;
    if (start !== null) action.start = start;
    if (end !== null) action.end = end;
    if (allDay !== null) action.all_day = allDay;
    return action;
  }

  if (type === "calendar_delete") {
    const eventId = asOptionalString(obj.event_id, 255);
    if (!eventId) return null;
    return {
      id: generateActionId(index),
      type,
      reason,
      status: "pending",
      event_id: eventId,
      summary: asOptionalString(obj.summary, 255),
    };
  }

  if (type === "rulebook_append") {
    let rawLines: unknown[] = [];
    if (Array.isArray(obj.rule_lines)) {
      rawLines = obj.rule_lines;
    } else if (typeof obj.rule_lines === "string") {
      rawLines = obj.rule_lines.split(/\r?\n/);
    } else if (typeof obj.rule === "string") {
      rawLines = [obj.rule];
    } else if (typeof obj.rule_line === "string") {
      rawLines = [obj.rule_line];
    }
    const ruleLines = rawLines
      .map((line) =>
        typeof line === "string" ? line.trim().replace(/^[-*]\s+/, "") : ""
      )
      .filter(Boolean)
      .slice(0, 10);
    if (ruleLines.length === 0) return null;

    return {
      id: generateActionId(index),
      type: "rulebook_append",
      reason,
      status: "pending",
      rule_section: asOptionalString(obj.rule_section ?? obj.section, 120),
      rule_lines: ruleLines,
    };
  }

  if (type === "wiki_create") {
    const rawPath = asOptionalString(obj.path ?? obj.wiki_path, 300);
    const content = asOptionalString(obj.content ?? obj.wiki_content, 100_000);
    if (!rawPath || !content) return null;
    let safePath: string;
    try {
      safePath = validateWikiWritePath(rawPath);
    } catch {
      return null;
    }
    return {
      id: generateActionId(index),
      type: "wiki_create",
      reason,
      status: "pending",
      wiki_path: safePath,
      wiki_content: content,
      wiki_commit_message: asOptionalString(
        obj.commit_message ?? obj.wiki_commit_message,
        240
      ),
    };
  }

  if (type === "wiki_update") {
    const rawPath = asOptionalString(obj.path ?? obj.wiki_path, 300);
    const content = asOptionalString(obj.content ?? obj.wiki_content, 100_000);
    if (!rawPath || !content) return null;
    let safePath: string;
    try {
      safePath = validateWikiWritePath(rawPath);
    } catch {
      return null;
    }
    const rawMode =
      typeof obj.mode === "string"
        ? obj.mode.trim().toLowerCase()
        : typeof obj.wiki_mode === "string"
          ? obj.wiki_mode.trim().toLowerCase()
          : "append";
    const mode: WikiUpdateMode = rawMode === "replace" ? "replace" : "append";
    return {
      id: generateActionId(index),
      type: "wiki_update",
      reason,
      status: "pending",
      wiki_path: safePath,
      wiki_mode: mode,
      wiki_content: content,
      wiki_commit_message: asOptionalString(
        obj.commit_message ?? obj.wiki_commit_message,
        240
      ),
    };
  }

  if (type === "wiki_delete") {
    const rawPath = asOptionalString(obj.path ?? obj.wiki_path, 300);
    if (!rawPath) return null;
    let safePath: string;
    try {
      safePath = validateWikiDeletePath(rawPath);
    } catch {
      return null;
    }
    return {
      id: generateActionId(index),
      type: "wiki_delete",
      reason,
      status: "pending",
      wiki_path: safePath,
      wiki_commit_message: asOptionalString(
        obj.commit_message ?? obj.wiki_commit_message,
        240
      ),
    };
  }

  if (type === "mission_upsert") {
    const cadence = asMissionCadence(obj.cadence ?? obj.mission_cadence);
    if (!cadence) return null;
    const rawMode =
      typeof obj.mode === "string"
        ? obj.mode.trim().toLowerCase()
        : typeof obj.mission_mode === "string"
          ? obj.mission_mode.trim().toLowerCase()
          : "add";
    const isClearMode = rawMode === "clear" || rawMode === "delete";
    const mode: "add" | "replace" =
      rawMode === "replace" || isClearMode ? "replace" : "add";
    const rawMissions =
      !isClearMode && Array.isArray(obj.missions) ? obj.missions : [];
    const missions: UserMissionItemInput[] = [];
    for (const item of rawMissions) {
      if (missions.length >= MAX_MISSIONS_PER_ACTION) break;
      if (!item || typeof item !== "object") continue;
      const mObj = item as Record<string, unknown>;
      const title = asOptionalString(mObj.title, 1000);
      if (!title) continue;
      const itemReason = asOptionalString(mObj.reason, 1000) ?? reason;
      const dueDate = asIsoDate(mObj.due_date);
      missions.push({
        title,
        reason: itemReason,
        ...(dueDate ? { due_date: dueDate } : {}),
      });
    }
    if (missions.length === 0 && mode !== "replace") return null;
    return {
      id: generateActionId(index),
      type: "mission_upsert",
      reason,
      status: "pending",
      mission_cadence: cadence,
      mission_mode: mode,
      mission_period: asValidMissionPeriod(obj.period ?? obj.mission_period, cadence),
      missions,
    };
  }

  if (type === "mission_swap") {
    const cadence = asMissionCadence(obj.cadence ?? obj.mission_cadence);
    const replaceNodeId = asOptionalInt(obj.replace_node_id ?? obj.node_id);
    const title = asOptionalString(obj.title, 1000);
    if (!cadence || replaceNodeId === null || !title) return null;
    return {
      id: generateActionId(index),
      type: "mission_swap",
      reason,
      status: "pending",
      mission_cadence: cadence,
      mission_period: asValidMissionPeriod(obj.period ?? obj.mission_period, cadence),
      replace_node_id: replaceNodeId,
      title,
      due_date: asIsoDate(obj.due_date),
    };
  }

  if (type === "journal_append") {
    const text = asOptionalString(
      obj.text ?? obj.journal_text ?? obj.content,
      20_000
    );
    if (!text) return null;
    return {
      id: generateActionId(index),
      type: "journal_append",
      reason,
      status: "pending",
      journal_date: asIsoDate(obj.date ?? obj.journal_date),
      journal_text: text,
    };
  }

  if (type === "workflow_dispatch") {
    const rawWorkflowField = asOptionalString(
      obj.workflow ?? obj.workflow_file ?? obj.workflow_id,
      120
    );
    const inputsObj =
      obj.inputs && typeof obj.inputs === "object" && !Array.isArray(obj.inputs)
        ? (obj.inputs as Record<string, unknown>)
        : null;
    const rawInputField = asOptionalString(
      obj.input_value ??
        obj.mode ??
        obj.routine ??
        obj.input ??
        inputsObj?.mode ??
        inputsObj?.routine ??
        inputsObj?.input_value,
      80
    );
    if (!rawWorkflowField || !rawInputField) return null;

    const cleanWorkflowBase = rawWorkflowField
      .trim()
      .replace(/^\.github\/workflows\//i, "");
    const normalizedWorkflow =
      /^nightly-wiki(?:\.ya?ml)?$/i.test(cleanWorkflowBase)
        ? "nightly-wiki.yml"
        : /^librarian-routines(?:\.ya?ml)?$/i.test(cleanWorkflowBase)
          ? "librarian-routines.yml"
          : cleanWorkflowBase;

    const normalizedInput =
      normalizedWorkflow === "nightly-wiki.yml" &&
      (/^(?:ingest[\s_+,|&-]+(?:and[\s_+-]+)?enrich|enrich[\s_+,|&-]+(?:and[\s_+-]+)?ingest)$/i.test(
        rawInputField.trim()
      ))
        ? "ingest"
        : rawInputField;

    let validated: ReturnType<typeof validateWikiWorkflowDispatch>;
    try {
      validated = validateWikiWorkflowDispatch(
        normalizedWorkflow,
        normalizedInput
      );
    } catch {
      return null;
    }
    return {
      id: generateActionId(index),
      type: "workflow_dispatch",
      reason,
      status: "pending",
      workflow: validated.workflow,
      input_value: validated.inputValue,
      label: asOptionalString(obj.label, 120),
    };
  }

  // wiki_batch
  const rawOps = Array.isArray(obj.operations)
    ? obj.operations
    : Array.isArray(obj.wiki_operations)
      ? obj.wiki_operations
      : null;
  if (!rawOps || rawOps.length === 0) return null;

  const ops: WikiBatchOperation[] = [];
  const seenLower = new Set<string>();
  let deleteCount = 0;

  for (let i = 0; i < rawOps.length && ops.length < MAX_WIKI_BATCH_OPS; i++) {
    const item = rawOps[i];
    if (!item || typeof item !== "object") continue;
    const opObj = item as Record<string, unknown>;
    const opTypeRaw = typeof opObj.type === "string" ? opObj.type.trim().toLowerCase() : "";
    const opType =
      opTypeRaw === "create" || opTypeRaw === "wiki_create"
        ? "create"
        : opTypeRaw === "update" || opTypeRaw === "wiki_update"
          ? "update"
          : opTypeRaw === "delete" || opTypeRaw === "wiki_delete"
            ? "delete"
            : null;
    if (!opType) continue;

    const rawOpPath = asOptionalString(opObj.path ?? opObj.wiki_path, 300);
    if (!rawOpPath) continue;

    let safePath: string;
    try {
      safePath =
        opType === "delete"
          ? validateWikiDeletePath(rawOpPath)
          : validateWikiWritePath(rawOpPath);
    } catch {
      continue;
    }

    const lower = safePath.toLowerCase();
    if (seenLower.has(lower)) continue;

    if (opType === "delete") {
      if (deleteCount >= MAX_WIKI_BATCH_DELETES) continue;
      deleteCount += 1;
      seenLower.add(lower);
      ops.push({
        id: generateActionId(index * 100 + i),
        type: "delete",
        path: safePath,
        included: true,
      });
      continue;
    }

    const content = asOptionalString(opObj.content ?? opObj.wiki_content, 100_000);
    if (!content) continue;
    seenLower.add(lower);
    if (opType === "create") {
      ops.push({
        id: generateActionId(index * 100 + i),
        type: "create",
        path: safePath,
        content,
        included: true,
      });
    } else {
      const rawMode =
        typeof opObj.mode === "string" ? opObj.mode.trim().toLowerCase() : "append";
      ops.push({
        id: generateActionId(index * 100 + i),
        type: "update",
        path: safePath,
        mode: rawMode === "replace" ? "replace" : "append",
        content,
        included: true,
      });
    }
  }

  if (ops.length === 0) return null;

  return {
    id: generateActionId(index),
    type: "wiki_batch",
    reason,
    status: "pending",
    wiki_batch_summary:
      asOptionalString(obj.summary ?? obj.wiki_batch_summary, 300) ??
      `Update ${ops.length} Library ${ops.length === 1 ? "page" : "pages"}`,
    wiki_commit_message: asOptionalString(
      obj.commit_message ?? obj.wiki_commit_message,
      240
    ),
    wiki_operations: ops,
  };
}

function isStandaloneWikiAction(action: ChatProposedAction): boolean {
  return (
    action.type === "wiki_create" ||
    action.type === "wiki_update" ||
    action.type === "wiki_delete"
  );
}

/**
 * Normalizes action items and automatically groups 2+ standalone wiki write actions
 * (`wiki_create` / `wiki_update` / `wiki_delete`) in the same reply into a single
 * atomic `wiki_batch` plan card (respecting max 12 ops, max 3 deletes, unique paths).
 */
function expandMissionClearAlias(raw: unknown): unknown[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [raw];
  const obj = raw as Record<string, unknown>;
  const rawType = typeof obj.type === "string" ? obj.type.trim().toLowerCase() : "";
  const rawCadence =
    typeof obj.cadence === "string"
      ? obj.cadence.trim().toLowerCase()
      : typeof obj.mission_cadence === "string"
        ? obj.mission_cadence.trim().toLowerCase()
        : "";
  const rawMode =
    typeof obj.mode === "string"
      ? obj.mode.trim().toLowerCase()
      : typeof obj.mission_mode === "string"
        ? obj.mission_mode.trim().toLowerCase()
        : "";

  const isClearAlias =
    rawType === "mission_clear" || rawType === "clear_missions";
  const isAllCadenceClear =
    rawType === "mission_upsert" &&
    rawCadence === "all" &&
    (rawMode === "replace" || rawMode === "clear" || rawMode === "delete") &&
    (!Array.isArray(obj.missions) || obj.missions.length === 0);

  if (!isClearAlias && !isAllCadenceClear) {
    return [raw];
  }

  let targetCadences: MissionCadence[];
  if (
    rawCadence === "daily" ||
    rawCadence === "weekly" ||
    rawCadence === "monthly"
  ) {
    targetCadences = [rawCadence];
  } else if (rawCadence === "" || rawCadence === "all") {
    targetCadences = ["daily", "weekly", "monthly"];
  } else {
    return [raw];
  }

  return targetCadences.map((cadence) => ({
    ...obj,
    type: "mission_upsert",
    cadence,
    mode: "replace",
    missions: [],
  }));
}

function sanitizeActionList(rawList: unknown): ChatProposedAction[] {
  if (!Array.isArray(rawList)) return [];
  const expanded = rawList.flatMap(expandMissionClearAlias);
  const actions: ChatProposedAction[] = [];
  for (let i = 0; i < expanded.length && actions.length < MAX_PROPOSED_ACTIONS; i++) {
    const normalized = normalizeProposedAction(expanded[i], i);
    if (normalized) {
      actions.push(normalized);
    }
  }

  const standaloneWiki = actions.filter(isStandaloneWikiAction);
  if (standaloneWiki.length < 2) {
    return actions;
  }

  const ops: WikiBatchOperation[] = [];
  const seenLower = new Set<string>();
  let deleteCount = 0;
  const reasons: string[] = [];

  for (let i = 0; i < standaloneWiki.length && ops.length < MAX_WIKI_BATCH_OPS; i++) {
    const act = standaloneWiki[i];
    const path = act.wiki_path;
    if (!path) continue;
    const lower = path.toLowerCase();
    if (seenLower.has(lower)) continue;

    if (act.type === "wiki_delete") {
      if (deleteCount >= MAX_WIKI_BATCH_DELETES) continue;
      deleteCount += 1;
      seenLower.add(lower);
      ops.push({
        id: act.id,
        type: "delete",
        path,
        included: true,
      });
    } else if (act.type === "wiki_create" && act.wiki_content) {
      seenLower.add(lower);
      ops.push({
        id: act.id,
        type: "create",
        path,
        content: act.wiki_content,
        included: true,
      });
    } else if (act.type === "wiki_update" && act.wiki_content) {
      seenLower.add(lower);
      ops.push({
        id: act.id,
        type: "update",
        path,
        mode: act.wiki_mode === "replace" ? "replace" : "append",
        content: act.wiki_content,
        included: true,
      });
    }

    if (
      act.reason &&
      act.reason !== "Proposed by Librarian Chat" &&
      !reasons.includes(act.reason)
    ) {
      reasons.push(act.reason);
    }
  }

  if (ops.length < 2) {
    return actions;
  }

  const firstWikiIdx = actions.findIndex(isStandaloneWikiAction);
  const grouped: ChatProposedAction = {
    id: generateActionId(firstWikiIdx),
    type: "wiki_batch",
    reason: reasons.slice(0, 2).join(" · ") || "Grouped Library vault updates",
    status: "pending",
    wiki_batch_summary: `Update ${ops.length} Library pages in 1 atomic commit`,
    wiki_commit_message:
      standaloneWiki[0].wiki_commit_message ||
      `Librarian vault update (${ops.length} files)`,
    wiki_operations: ops,
  };

  const result: ChatProposedAction[] = [];
  let inserted = false;
  for (const act of actions) {
    if (isStandaloneWikiAction(act)) {
      if (!inserted) {
        result.push(grouped);
        inserted = true;
      }
      continue;
    }
    result.push(act);
  }
  return result;
}

function validateOnDemandReadPath(rawPath: unknown): string | null {
  if (typeof rawPath !== "string") return null;
  const trimmed = rawPath.trim();
  if (!trimmed || /[\0-\x1f\x7f\\]/.test(trimmed)) return null;
  if (trimmed.startsWith("/") || trimmed.endsWith("/")) return null;
  const segments = trimmed.split("/");
  if (segments.length < 2 || segments[0].toLowerCase() !== "wiki") return null;
  for (const seg of segments) {
    if (!seg || seg === "." || seg === ".." || seg.startsWith(".")) return null;
  }
  const normalized = ["wiki", ...segments.slice(1)].join("/");
  const lower = normalized.toLowerCase();
  if (lower.startsWith("wiki/skills/")) return null;
  if (!lower.endsWith(".md")) return null;
  return normalized;
}

function sanitizeReadRequestList(rawList: unknown): string[] {
  if (!Array.isArray(rawList)) return [];
  const valid: string[] = [];
  const seen = new Set<string>();
  for (const item of rawList) {
    const safe = validateOnDemandReadPath(item);
    if (!safe) continue;
    const lower = safe.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    valid.push(safe);
    if (valid.length >= MAX_READ_REQUEST_PATHS) break;
  }
  return valid;
}

/**
 * Parses Librarian LLM output into `{ reply, actions, readRequests }`:
 * 0. Extracts any fenced ```endeavor-read``` block (`{ "paths": ["wiki/..."] }`).
 * 1. Accepts whole-response JSON (`{ "reply": "...", "actions": [...] }`), bare or fenced.
 * 2. Accepts natural Markdown prose paired with a fenced ```endeavor-actions``` or
 *    ```json``` block containing `{ "actions": [...] }` (or an action array).
 * 3. Gracefully falls back to plain Markdown `{ reply, actions: [], readRequests }` on free-form replies.
 */
export function parseLibrarianResponse(rawText: string): ParsedLibrarianResponse {
  const initialTrimmed = rawText.trim();
  if (!initialTrimmed) {
    return { reply: "", actions: [], readRequests: [] };
  }

  // 0. Extract fenced ```endeavor-read ... ``` block(s) for bounded 2-step vault reading
  const endeavorReadRe = /```endeavor-read[ \t]*\r?\n([\s\S]*?)```/gi;
  const extractedReads: string[] = [];
  const withoutRead = initialTrimmed
    .replace(endeavorReadRe, (_match, inner: string) => {
      const parsed = tryParseJsonLoose(inner);
      if (Array.isArray(parsed)) {
        extractedReads.push(...sanitizeReadRequestList(parsed));
      } else if (parsed && typeof parsed === "object") {
        const obj = parsed as Record<string, unknown>;
        if (Array.isArray(obj.paths)) {
          extractedReads.push(...sanitizeReadRequestList(obj.paths));
        }
      }
      return "";
    })
    .trim();
  const readRequests = sanitizeReadRequestList(extractedReads);

  const trimmed = withoutRead;
  if (!trimmed) {
    return { reply: "", actions: [], readRequests };
  }

  // 1. Check for dedicated ```endeavor-actions ... ``` fenced block(s)
  const isKnownActionTypeObj = (item: unknown): boolean => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return false;
    const rawType = (item as Record<string, unknown>).type;
    if (typeof rawType !== "string") return false;
    const trimmedType = rawType.trim();
    return (
      VALID_ACTION_TYPES.has(trimmedType as ChatProposedActionType) ||
      trimmedType.toLowerCase() === "mission_clear" ||
      trimmedType.toLowerCase() === "clear_missions"
    );
  };

  const inspectParsedActionBlock = (
    parsed: unknown,
    strictActionTypeForBareObjects: boolean
  ): {
    actions: ChatProposedAction[];
    rawActionCount: number;
    recognizedContainer: boolean;
  } => {
    if (Array.isArray(parsed)) {
      if (
        strictActionTypeForBareObjects &&
        !parsed.some((item) => isKnownActionTypeObj(item))
      ) {
        return { actions: [], rawActionCount: 0, recognizedContainer: false };
      }
      return {
        actions: sanitizeActionList(parsed),
        rawActionCount: parsed.length,
        recognizedContainer: true,
      };
    }
    if (parsed && typeof parsed === "object") {
      const obj = parsed as Record<string, unknown>;
      if (Array.isArray(obj.actions)) {
        return {
          actions: sanitizeActionList(obj.actions),
          rawActionCount: obj.actions.length,
          recognizedContainer: true,
        };
      }
      if (
        typeof obj.type === "string" &&
        (!strictActionTypeForBareObjects || isKnownActionTypeObj(obj))
      ) {
        return {
          actions: sanitizeActionList([obj]),
          rawActionCount: 1,
          recognizedContainer: true,
        };
      }
    }
    return { actions: [], rawActionCount: 0, recognizedContainer: false };
  };

  const endeavorFenceRe = /```endeavor-actions[ \t]*\r?\n([\s\S]*?)```/gi;
  const extractedActions: ChatProposedAction[] = [];
  let foundDedicatedFence = false;
  let dedicatedParseFailed = false;
  let dedicatedRawActionCount = 0;
  let withoutDedicated = trimmed.replace(
    endeavorFenceRe,
    (_match, inner: string) => {
      foundDedicatedFence = true;
      const parsed = tryParseJsonLoose(inner);
      if (parsed === null) {
        dedicatedParseFailed = true;
        return "";
      }
      const inspected = inspectParsedActionBlock(parsed, false);
      if (!inspected.recognizedContainer) {
        dedicatedParseFailed = true;
      }
      dedicatedRawActionCount += inspected.rawActionCount;
      extractedActions.push(...inspected.actions);
      return "";
    }
  );

  // Also handle an unclosed trailing ```endeavor-actions fence (common on lite models)
  if (!foundDedicatedFence) {
    const unclosedFenceMatch = withoutDedicated.match(
      /```endeavor-actions[ \t]*\r?\n([\s\S]+)$/i
    );
    if (unclosedFenceMatch && unclosedFenceMatch.index !== undefined) {
      foundDedicatedFence = true;
      const parsed = tryParseJsonLoose(unclosedFenceMatch[1]);
      if (parsed === null) {
        dedicatedParseFailed = true;
      } else {
        const inspected = inspectParsedActionBlock(parsed, false);
        if (!inspected.recognizedContainer) {
          dedicatedParseFailed = true;
        }
        dedicatedRawActionCount += inspected.rawActionCount;
        extractedActions.push(...inspected.actions);
      }
      withoutDedicated = withoutDedicated.slice(0, unclosedFenceMatch.index);
    }
  }

  if (foundDedicatedFence) {
    const cleanReply = withoutDedicated.trim();
    const cappedActions = extractedActions.slice(0, MAX_PROPOSED_ACTIONS);
    const result: ParsedLibrarianResponse = {
      reply:
        cleanReply ||
        (cappedActions.length > 0
          ? "I prepared the following action(s) for you."
          : ""),
      actions: cappedActions,
      readRequests,
    };
    if (
      cappedActions.length === 0 &&
      (dedicatedParseFailed || dedicatedRawActionCount > 0)
    ) {
      result.droppedActionBlock = true;
    }
    return result;
  }

  // 2. Check whole-response JSON (bare `{ ... }` or wrapped in a single ```json ... ``` fence)
  let wholeJsonCandidate: string | null = null;
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    wholeJsonCandidate = trimmed;
  } else {
    const singleFenceMatch = trimmed.match(/^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n?```$/i);
    if (singleFenceMatch) {
      wholeJsonCandidate = singleFenceMatch[1].trim();
    }
  }

  if (wholeJsonCandidate) {
    const parsed = tryParseJsonLoose(wholeJsonCandidate);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      if (typeof obj.reply === "string") {
        const rawActionCount = Array.isArray(obj.actions)
          ? obj.actions.length
          : 0;
        const actions = sanitizeActionList(obj.actions);
        const result: ParsedLibrarianResponse = {
          reply: obj.reply.trim(),
          actions,
          readRequests,
        };
        if (rawActionCount > 0 && actions.length === 0) {
          result.droppedActionBlock = true;
        }
        return result;
      }
    }
  }

  // 3. Check trailing ```json ... ``` fence containing `{ "actions": [...] }`, a single action, or an action array
  const trailingJsonMatch = trimmed.match(/```json[ \t]*\r?\n([\s\S]*?)```\s*$/i);
  if (trailingJsonMatch) {
    const parsed = tryParseJsonLoose(trailingJsonMatch[1]);
    const inspected = inspectParsedActionBlock(parsed, true);
    if (inspected.recognizedContainer) {
      const replyWithoutFence = trimmed
        .slice(0, trailingJsonMatch.index)
        .trim();
      const obj =
        parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : null;
      const cappedActions = inspected.actions.slice(0, MAX_PROPOSED_ACTIONS);
      if (replyWithoutFence || cappedActions.length > 0 || inspected.rawActionCount > 0) {
        const result: ParsedLibrarianResponse = {
          reply:
            replyWithoutFence ||
            (typeof obj?.reply === "string"
              ? obj.reply.trim()
              : cappedActions.length > 0
                ? "I prepared the following action(s) for you."
                : ""),
          actions: cappedActions,
          readRequests,
        };
        if (inspected.rawActionCount > 0 && cappedActions.length === 0) {
          result.droppedActionBlock = true;
        }
        return result;
      }
    }
  }

  // 4. Plain Markdown fallback
  return { reply: trimmed, actions: [], readRequests };
}

function isAbortError(err: unknown): boolean {
  if (err instanceof LlmProviderApiError) {
    return false;
  }
  return (
    err instanceof Error &&
    (err.name === "AbortError" || err.message.toLowerCase().includes("aborted"))
  );
}

function createAbortError(): Error {
  const err = new Error("The operation was aborted.");
  err.name = "AbortError";
  return err;
}

function defaultSleepWithAbort(
  ms: number,
  signal?: AbortSignal
): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      globalThis.clearTimeout(timerId);
      reject(createAbortError());
    };
    const timerId = globalThis.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, Math.max(0, ms));
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

interface LlmAttemptCandidate {
  entryIndex: number;
  entryId: string;
  token: ChatProviderToken;
  modelName: string;
  providerLabel: string;
}

function buildAttemptCandidates(token: ChatProviderToken): LlmAttemptCandidate[] {
  const rawEntries: ChatProviderEntryToken[] =
    Array.isArray(token.providers) && token.providers.length > 0
      ? token.providers
      : [
          {
            id: "legacy-1",
            provider: token.provider,
            api_key: token.api_key,
            model: token.model,
            fallback_model: token.fallback_model,
            api_base: token.api_base,
          },
        ];

  const candidates: LlmAttemptCandidate[] = [];
  for (let entryIndex = 0; entryIndex < rawEntries.length; entryIndex++) {
    const entry = rawEntries[entryIndex];
    const primaryModel = entry.model.trim();
    if (!primaryModel) continue;

    const entryToken: ChatProviderToken = {
      provider: entry.provider,
      api_key: entry.api_key,
      model: primaryModel,
      fallback_model: entry.fallback_model,
      api_base: entry.api_base,
    };
    const providerLabel =
      PROVIDER_DISPLAY_LABELS[entry.provider] ?? entry.provider;

    candidates.push({
      entryIndex,
      entryId: entry.id,
      token: entryToken,
      modelName: primaryModel,
      providerLabel,
    });

    const fallbackModel = entry.fallback_model?.trim();
    if (
      fallbackModel &&
      normalizeModelForProvider(entry.provider, fallbackModel) !==
        normalizeModelForProvider(entry.provider, primaryModel)
    ) {
      candidates.push({
        entryIndex,
        entryId: entry.id,
        token: entryToken,
        modelName: fallbackModel,
        providerLabel,
      });
    }
  }

  return candidates;
}

function formatFailoverStatus(
  failedCandidate: LlmAttemptCandidate,
  nextCandidate: LlmAttemptCandidate,
  err: LlmProviderApiError
): string {
  const sameEntry = failedCandidate.entryIndex === nextCandidate.entryIndex;
  const targetDesc = sameEntry
    ? nextCandidate.modelName
    : nextCandidate.providerLabel;

  if (err.status === 408) {
    return `${failedCandidate.providerLabel} timed out — switching to ${targetDesc}…`;
  }
  if (err.status === 429) {
    return `${failedCandidate.providerLabel} rate-limited — switching to ${targetDesc}…`;
  }
  if (err.status === 401 || err.status === 403) {
    return `${failedCandidate.providerLabel} auth failed — switching to ${targetDesc}…`;
  }
  if (err.status === 404) {
    return `${failedCandidate.modelName} unavailable — switching to ${targetDesc}…`;
  }
  return `${failedCandidate.providerLabel} unavailable — switching to ${targetDesc}…`;
}

async function callSingleModel(
  token: ChatProviderToken,
  modelName: string,
  systemPrompt: string,
  messages: LlmChatTurn[],
  signal?: AbortSignal,
  timeoutMs = DEFAULT_ATTEMPT_TIMEOUT_MS
): Promise<{ rawText: string; modelUsed: string }> {
  const req = buildProviderRequest(token, modelName, systemPrompt, messages);
  const attemptController = new AbortController();
  let timedOut = false;

  const onCallerAbort = () => {
    attemptController.abort();
  };

  if (signal?.aborted) {
    const abortErr = new Error("The operation was aborted.");
    abortErr.name = "AbortError";
    throw abortErr;
  }
  signal?.addEventListener("abort", onCallerAbort, { once: true });

  const timerId = globalThis.setTimeout(() => {
    timedOut = true;
    attemptController.abort();
  }, Math.max(1, timeoutMs));

  try {
    let response: Response;
    try {
      response = await fetch(req.url, {
        method: "POST",
        headers: req.headers,
        body: JSON.stringify(req.body),
        signal: attemptController.signal,
      });
    } catch (err) {
      if (timedOut && !signal?.aborted) {
        const secs = Math.max(1, Math.round(timeoutMs / 1000));
        throw new LlmProviderApiError(
          `${token.provider} request timed out after ${secs}s.`,
          {
            status: 408,
            provider: token.provider,
            model: req.normalizedModel,
            retryable: true,
          }
        );
      }
      if (signal?.aborted || isAbortError(err)) {
        const abortErr =
          err instanceof Error && err.name === "AbortError"
            ? err
            : Object.assign(new Error("The operation was aborted."), {
                name: "AbortError",
              });
        throw abortErr;
      }
      const msg =
        err instanceof Error
          ? err.message
          : "Network error reaching AI provider";
      throw new LlmProviderApiError(msg, {
        status: 0,
        provider: token.provider,
        model: req.normalizedModel,
        retryable: true,
      });
    }

    let data: unknown = null;
    try {
      data = await response.json();
    } catch (err) {
      if (timedOut && !signal?.aborted) {
        const secs = Math.max(1, Math.round(timeoutMs / 1000));
        throw new LlmProviderApiError(
          `${token.provider} response timed out after ${secs}s.`,
          {
            status: 408,
            provider: token.provider,
            model: req.normalizedModel,
            retryable: true,
          }
        );
      }
      if (signal?.aborted || isAbortError(err)) {
        const abortErr =
          err instanceof Error && err.name === "AbortError"
            ? err
            : Object.assign(new Error("The operation was aborted."), {
                name: "AbortError",
              });
        throw abortErr;
      }
      data = null;
    }

    if (!response.ok) {
      const fallbackMsg = `${token.provider} request failed (HTTP ${response.status})`;
      const detail = extractErrorDetail(data, fallbackMsg);
      throw new LlmProviderApiError(detail, {
        status: response.status,
        provider: token.provider,
        model: req.normalizedModel,
        retryable: FAILOVER_HTTP_STATUSES.has(response.status),
      });
    }

    const rawText = extractTextFromProviderJson(token.provider, data);
    return { rawText, modelUsed: req.normalizedModel };
  } finally {
    globalThis.clearTimeout(timerId);
    signal?.removeEventListener("abort", onCallerAbort);
  }
}

/**
 * Sends a conversation directly from the browser across the user's ordered BYOK AI provider chain.
 * Retries transient errors (`0, 500, 502, 503, 504`) up to 2 times with short cancellable
 * exponential backoff + jitter (`1000ms`, `2000ms`), and fails over immediately on `408`, `429`,
 * `404`, and `401`/`403` (skipping same-entry fallback models on auth errors).
 * Zero chat messages or context ever pass through FastAPI/Render.
 */
export async function sendLibrarianChatMessage(params: {
  systemPrompt: string;
  messages: LlmChatTurn[];
  signal?: AbortSignal;
  tokenOverride?: ChatProviderToken;
  attemptTimeoutMs?: number;
  onStatus?: (message: string) => void;
  sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
}): Promise<LibrarianLlmResult> {
  const token = params.tokenOverride ?? (await getLlmChatToken(false));
  const candidates = buildAttemptCandidates(token);
  if (candidates.length === 0) {
    throw new LlmChatNotConfiguredError();
  }

  const sleep = params.sleepFn ?? defaultSleepWithAbort;
  const failedAuthEntries = new Set<number>();
  let attemptedCount = 0;
  let allAuth401 = true;
  let lastError: unknown = null;

  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    if (failedAuthEntries.has(candidate.entryIndex)) {
      continue;
    }

    let candidateError: LlmProviderApiError | null = null;

    for (let attempt = 0; attempt <= MAX_TRANSIENT_RETRIES; attempt++) {
      if (params.signal?.aborted) {
        throw createAbortError();
      }
      try {
        const { rawText, modelUsed } = await callSingleModel(
          candidate.token,
          candidate.modelName,
          params.systemPrompt,
          params.messages,
          params.signal,
          params.attemptTimeoutMs
        );
        const parsed = parseLibrarianResponse(rawText);
        return {
          ...parsed,
          modelUsed,
          rawText,
        };
      } catch (err) {
        if (params.signal?.aborted || isAbortError(err)) {
          throw err;
        }
        attemptedCount += 1;
        lastError = err;

        if (!(err instanceof LlmProviderApiError)) {
          allAuth401 = false;
          throw err;
        }

        if (err.status !== 401) {
          allAuth401 = false;
        }

        if (TRANSIENT_RETRY_STATUSES.has(err.status)) {
          if (attempt < MAX_TRANSIENT_RETRIES) {
            const baseMs =
              TRANSIENT_BACKOFF_MS[
                Math.min(attempt, TRANSIENT_BACKOFF_MS.length - 1)
              ];
            const delayMs = baseMs + Math.round(baseMs * 0.2 * Math.random());
            params.onStatus?.(
              `${candidate.providerLabel} busy — retrying (${attempt + 1}/${MAX_TRANSIENT_RETRIES})…`
            );
            await sleep(delayMs, params.signal);
            continue;
          }
          candidateError = err;
          break;
        }

        if (err.status === 401 || err.status === 403) {
          // Skip any remaining fallback model on this same provider entry
          failedAuthEntries.add(candidate.entryIndex);
          candidateError = err;
          break;
        }

        if (err.status === 408 || err.status === 429 || err.status === 404) {
          // Immediate failover without backoff
          candidateError = err;
          break;
        }

        // Non-retryable 4xx (e.g. 400 Bad Request, 422)
        throw err;
      }
    }

    if (candidateError) {
      let nextCandidate: LlmAttemptCandidate | null = null;
      for (let j = i + 1; j < candidates.length; j++) {
        if (!failedAuthEntries.has(candidates[j].entryIndex)) {
          nextCandidate = candidates[j];
          break;
        }
      }
      if (nextCandidate) {
        params.onStatus?.(
          formatFailoverStatus(candidate, nextCandidate, candidateError)
        );
        continue;
      }
      break;
    }
  }

  if (!params.tokenOverride && attemptedCount > 0 && allAuth401) {
    clearLlmChatToken();
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("AI provider request failed.");
}
