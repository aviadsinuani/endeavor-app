import { ApiError, chatApi } from "../api";
import type {
  ChatProposedAction,
  ChatProposedActionType,
  ChatProviderEntryToken,
  ChatProviderToken,
  LlmProvider,
} from "../types";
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
]);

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

export interface ParsedLibrarianResponse {
  reply: string;
  actions: ChatProposedAction[];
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
    const end = asOptionalString(obj.end, 64);
    if (!summary || !start || !end) return null;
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
      all_day: asOptionalBool(obj.all_day) ?? /^\d{4}-\d{2}-\d{2}$/.test(start),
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
    if (
      summary === null &&
      description === null &&
      location === null &&
      start === null &&
      end === null &&
      allDay === null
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

  // rulebook_append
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
    .map((line) => (typeof line === "string" ? line.trim().replace(/^[-*]\s+/, "") : ""))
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

function sanitizeActionList(rawList: unknown): ChatProposedAction[] {
  if (!Array.isArray(rawList)) return [];
  const actions: ChatProposedAction[] = [];
  for (let i = 0; i < rawList.length && actions.length < MAX_PROPOSED_ACTIONS; i++) {
    const normalized = normalizeProposedAction(rawList[i], i);
    if (normalized) {
      actions.push(normalized);
    }
  }
  return actions;
}

/**
 * Parses Librarian LLM output into `{ reply, actions }`:
 * 1. Accepts whole-response JSON (`{ "reply": "...", "actions": [...] }`), bare or fenced.
 * 2. Accepts natural Markdown prose paired with a fenced ```endeavor-actions``` or
 *    ```json``` block containing `{ "actions": [...] }` (or an action array).
 * 3. Gracefully falls back to plain Markdown `{ reply, actions: [] }` on free-form replies.
 */
export function parseLibrarianResponse(rawText: string): ParsedLibrarianResponse {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { reply: "", actions: [] };
  }

  // 1. Check for dedicated ```endeavor-actions ... ``` fenced block(s)
  const endeavorFenceRe = /```endeavor-actions[ \t]*\r?\n([\s\S]*?)```/gi;
  const extractedActions: ChatProposedAction[] = [];
  let foundDedicatedFence = false;
  const withoutDedicated = trimmed.replace(endeavorFenceRe, (_match, inner: string) => {
    foundDedicatedFence = true;
    const parsed = tryParseJsonLoose(inner);
    if (Array.isArray(parsed)) {
      extractedActions.push(...sanitizeActionList(parsed));
    } else if (parsed && typeof parsed === "object") {
      const obj = parsed as Record<string, unknown>;
      if (Array.isArray(obj.actions)) {
        extractedActions.push(...sanitizeActionList(obj.actions));
      } else if (typeof obj.type === "string") {
        extractedActions.push(...sanitizeActionList([obj]));
      }
    }
    return "";
  });

  if (foundDedicatedFence) {
    const cleanReply = withoutDedicated.trim();
    return {
      reply:
        cleanReply ||
        (extractedActions.length > 0
          ? "I prepared the following action(s) for you."
          : ""),
      actions: extractedActions.slice(0, MAX_PROPOSED_ACTIONS),
    };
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
        return {
          reply: obj.reply.trim(),
          actions: sanitizeActionList(obj.actions),
        };
      }
    }
  }

  // 3. Check trailing ```json ... ``` fence containing `{ "actions": [...] }`
  const trailingJsonMatch = trimmed.match(/```json[ \t]*\r?\n([\s\S]*?)```\s*$/i);
  if (trailingJsonMatch) {
    const parsed = tryParseJsonLoose(trailingJsonMatch[1]);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      if (Array.isArray(obj.actions)) {
        const actions = sanitizeActionList(obj.actions);
        const replyWithoutFence = trimmed
          .slice(0, trailingJsonMatch.index)
          .trim();
        if (replyWithoutFence || actions.length > 0) {
          return {
            reply:
              replyWithoutFence ||
              (typeof obj.reply === "string"
                ? obj.reply.trim()
                : "I prepared the following action(s) for you."),
            actions,
          };
        }
      }
    }
  }

  // 4. Plain Markdown fallback
  return { reply: trimmed, actions: [] };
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
