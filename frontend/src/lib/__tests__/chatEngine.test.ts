import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import type {
  ChatProposedAction,
  ChatProviderToken,
  ChatThread,
} from "../../types";
import { ApiError } from "../../api";
import { decodeUtf8Base64, encodeUtf8Base64 } from "../githubCommon";
import { clearAllJournalTokens } from "../journalTokenCache";

// In-memory mock for idb-keyval so chatDb, wikiDb, and journalDb work cleanly in Node
const idbStore = vi.hoisted(() => new Map<string, unknown>());

vi.mock("idb-keyval", () => ({
  get: vi.fn(async (key: string) => idbStore.get(key)),
  set: vi.fn(async (key: string, val: unknown) => {
    idbStore.set(key, val);
  }),
  setMany: vi.fn(async (entries: Array<[string, unknown]>) => {
    for (const [k, v] of entries) {
      idbStore.set(k, v);
    }
  }),
  getMany: vi.fn(async (ks: string[]) => ks.map((k) => idbStore.get(k))),
  del: vi.fn(async (key: string) => {
    idbStore.delete(key);
  }),
  delMany: vi.fn(async (ks: string[]) => {
    for (const k of ks) {
      idbStore.delete(k);
    }
  }),
  keys: vi.fn(async () => Array.from(idbStore.keys())),
}));

const apiMocks = vi.hoisted(() => ({
  mintProviderToken: vi.fn(),
  mintWikiGitHubToken: vi.fn(),
  todoGetView: vi.fn(),
  todoGetMissions: vi.fn(),
  todoManageMissions: vi.fn(),
  todoCreate: vi.fn(),
  todoUpdate: vi.fn(),
  todoRemove: vi.fn(),
  calendarListEvents: vi.fn(),
  calendarCreateEvent: vi.fn(),
  calendarUpdateEvent: vi.fn(),
  calendarDeleteEvent: vi.fn(),
}));

const journalSyncMocks = vi.hoisted(() => ({
  syncJournalWithGitHub: vi.fn(),
  syncJournalWithDrive: vi.fn(),
}));

vi.mock("../githubJournal", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../githubJournal")>();
  return {
    ...actual,
    syncJournalWithGitHub: journalSyncMocks.syncJournalWithGitHub,
  };
});

vi.mock("../googleDriveJournal", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../googleDriveJournal")>();
  return {
    ...actual,
    syncJournalWithDrive: journalSyncMocks.syncJournalWithDrive,
  };
});

vi.mock("../../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api")>();
  return {
    ...actual,
    chatApi: {
      ...actual.chatApi,
      mintProviderToken: apiMocks.mintProviderToken,
    },
    wikiApi: {
      ...actual.wikiApi,
      mintGitHubToken: apiMocks.mintWikiGitHubToken,
    },
    todosApi: {
      ...actual.todosApi,
      getView: apiMocks.todoGetView,
      getMissions: apiMocks.todoGetMissions,
      manageMissions: apiMocks.todoManageMissions,
      create: apiMocks.todoCreate,
      update: apiMocks.todoUpdate,
      remove: apiMocks.todoRemove,
    },
    calendarApi: {
      ...actual.calendarApi,
      listEvents: apiMocks.calendarListEvents,
      createEvent: apiMocks.calendarCreateEvent,
      updateEvent: apiMocks.calendarUpdateEvent,
      deleteEvent: apiMocks.calendarDeleteEvent,
    },
  };
});

import {
  clearUserChatData,
  createEmptyChatThread,
  deleteChatThread,
  getChatThread,
  listChatThreads,
  saveChatThread,
} from "../chatDb";
import {
  LlmChatNotConfiguredError,
  LlmProviderApiError,
  buildProviderRequest,
  clearLlmChatToken,
  formatChatHistoryForLlm,
  getLlmChatToken,
  normalizeModelForProvider,
  parseLibrarianResponse,
  sendLibrarianChatMessage,
} from "../directLlmClient";
import {
  assembleLibrarianContext,
  buildWikiDirectory,
  loadRequestedWikiPages,
  rankWikiFilesForQuery,
  stripNoWikiContent,
} from "../chatContext";
import {
  UnsafeWikiWritePathError,
  WikiActionsPermissionError,
  WikiFileAlreadyExistsError,
  WikiReadOnlyTokenError,
  WikiReconnectRequiredError,
  WikiWorkflowNotFoundError,
  clearWikiGitHubToken,
  commitWikiVaultBatch,
  deleteWikiVaultFile,
  dispatchWikiWorkflow,
  pollWikiWorkflowRun,
  validateWikiDeletePath,
  validateWikiWorkflowDispatch,
  validateWikiWritePath,
  writeWikiVaultFile,
} from "../githubWiki";
import {
  WIKI_LOCAL_UPDATED_EVENT,
  listCachedWikiFiles,
  saveCachedWikiFiles,
} from "../wikiDb";
import { listLocalEntries, saveLocalEntry } from "../journalDb";
import {
  appendVaultInstructions,
  buildInstructionsUpdateContent,
  executeChatAction,
  isSafeForAutoApply,
  mergeFallbackInstructions,
  normalizeTimedIsoWithTimezone,
  saveChatNoteToWiki,
  shouldAutoApplyAction,
  syncLibraryAfterWorkflowRun,
  undoChatAction,
} from "../chatActions";
import { formatChatActionMeta } from "../../components/chat/ChatActionCard";
import { MESSENGER_STYLES } from "../../components/chat/messengerCatalog";

const originalFetch = globalThis.fetch;

describe("Stage 24B — Chat Privacy (#no-wiki), LLM Client, IndexedDB, Vault Writer & Actions", () => {
  beforeEach(() => {
    idbStore.clear();
    vi.clearAllMocks();
    clearLlmChatToken();
    clearWikiGitHubToken();
    globalThis.fetch = originalFetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe("stripNoWikiContent", () => {
    it("skips whole entry on frontmatter no_wiki: true, tags: [no-wiki], or malformed no-wiki header", () => {
      expect(
        stripNoWikiContent("---\ndate: 2026-12-29\nno_wiki: true\n---\nSecret")
      ).toBeNull();
      expect(
        stripNoWikiContent(
          "---\ndate: 2026-12-29\ntags: [personal, no-wiki]\n---\nSecret"
        )
      ).toBeNull();
      expect(
        stripNoWikiContent(
          "---\ndate: 2026-12-29\nno-wiki [broken\n---\nSecret"
        )
      ).toBeNull();
    });

    it("does not false-positive when frontmatter title mentions no-wiki", () => {
      const cleaned = stripNoWikiContent(
        '---\ndate: 2026-12-29\ntitle: "Testing no-wiki filter"\n---\nBuilt the privacy filter today.'
      );
      expect(cleaned).toBe("Built the privacy filter today.");
    });

    it("skips whole entry when standalone #no-wiki appears in preamble", () => {
      expect(
        stripNoWikiContent("#no-wiki\n\nEverything here is private.")
      ).toBeNull();
    });

    it("drops heading sections (and nested subheadings) tagged #no-wiki while keeping siblings", () => {
      const md = [
        "## Morning",
        "Reviewed Endeavor roadmap.",
        "",
        "## Personal Vent #no-wiki",
        "Private paragraph.",
        "",
        "### Nested Detail",
        "Still private.",
        "",
        "## Evening",
        "Read LOTM chapter.",
      ].join("\n");

      const cleaned = stripNoWikiContent(md);
      expect(cleaned).toContain("## Morning");
      expect(cleaned).toContain("Reviewed Endeavor roadmap.");
      expect(cleaned).toContain("## Evening");
      expect(cleaned).toContain("Read LOTM chapter.");
      expect(cleaned).not.toContain("Personal Vent");
      expect(cleaned).not.toContain("Private paragraph");
      expect(cleaned).not.toContain("Nested Detail");
    });

    it("drops individual paragraphs containing inline #no-wiki and ignores fenced/inline code", () => {
      const md = [
        "Worked on Phase 24B.",
        "",
        "Private thought #no-wiki about finances.",
        "",
        "Remember that `#no-wiki` in inline code is just documentation.",
        "",
        "```md",
        "#no-wiki",
        "```",
      ].join("\n");

      const cleaned = stripNoWikiContent(md);
      expect(cleaned).toContain("Worked on Phase 24B.");
      expect(cleaned).not.toContain("Private thought");
      expect(cleaned).toContain("`#no-wiki` in inline code");
      expect(cleaned).toContain("```md\n#no-wiki\n```");
    });
  });

  describe("parseLibrarianResponse", () => {
    it("parses natural Markdown prose paired with a fenced endeavor-actions block", () => {
      const raw = [
        "שמרתי לך את המשימה המתאימה לפי [[Projects/Endeavor]].",
        "",
        "```endeavor-actions",
        "{",
        '  "actions": [',
        '    {"type": "todo_create", "parent_id": 4, "title": "Review PR #24", "due_date": "2026-12-31", "reason": "Requested in chat",},',
        '    {"type": "rulebook_append", "rule_section": "Style & Language", "rule_lines": ["Always reply concisely in Hebrew when asked in Hebrew"], "reason": "User preference"}',
        "  ]",
        "}",
        "```",
      ].join("\n");

      const parsed = parseLibrarianResponse(raw);
      expect(parsed.reply).toBe(
        "שמרתי לך את המשימה המתאימה לפי [[Projects/Endeavor]]."
      );
      expect(parsed.actions).toHaveLength(2);
      expect(parsed.actions[0]).toMatchObject({
        type: "todo_create",
        parent_id: 4,
        title: "Review PR #24",
        due_date: "2026-12-31",
        status: "pending",
      });
      expect(parsed.actions[1]).toMatchObject({
        type: "rulebook_append",
        rule_section: "Style & Language",
        rule_lines: ["Always reply concisely in Hebrew when asked in Hebrew"],
        status: "pending",
      });
    });

    it("parses whole-response JSON and filters malformed action items safely", () => {
      const raw = JSON.stringify({
        reply: "Here is your plan.",
        actions: [
          { type: "todo_delete", node_id: 9, reason: "Cleanup" },
          { type: "todo_update", node_id: 5, reason: "Missing update fields" },
          { type: "unknown_action", reason: "Bad type" },
        ],
      });

      const parsed = parseLibrarianResponse(raw);
      expect(parsed.reply).toBe("Here is your plan.");
      expect(parsed.actions).toHaveLength(1);
      expect(parsed.actions[0]).toMatchObject({
        type: "todo_delete",
        node_id: 9,
      });
    });

    it("falls back gracefully to plain Markdown with zero actions", () => {
      const raw = "Just a normal calm reply with [[2026-12-29]] citation.";
      const parsed = parseLibrarianResponse(raw);
      expect(parsed).toEqual({ reply: raw, actions: [], readRequests: [] });
    });

    it("ignores malformed parent_id and non-ISO/invalid due_date values instead of coercing to null or backend 422s", () => {
      const raw = JSON.stringify({
        reply: "Checking updates.",
        actions: [
          {
            type: "todo_create",
            parent_id: 3,
            title: "Bad date task",
            due_date: "tomorrow",
            reason: "r1",
          },
          {
            type: "todo_create",
            parent_id: 3,
            title: "Nonexistent calendar date",
            due_date: "2026-02-30",
            reason: "r2",
          },
          {
            type: "todo_create",
            parent_id: 3,
            title: "Timestamp instead of date",
            due_date: "2026-12-30T10:00:00Z",
            reason: "r3",
          },
          {
            type: "todo_create",
            parent_id: 3,
            title: "Valid leap day",
            due_date: "2024-02-29",
            reason: "r4",
          },
          // Malformed-only updates must be dropped completely (never coerced to parent_id: null)
          {
            type: "todo_update",
            node_id: 10,
            parent_id: "Work",
            reason: "bad parent string",
          },
          {
            type: "todo_update",
            node_id: 11,
            parent_id: "",
            due_date: "next friday",
            reason: "bad parent and date",
          },
          // Mixed valid + malformed: keep valid title, omit malformed parent_id and due_date
          {
            type: "todo_update",
            node_id: 12,
            title: "Keep only valid title",
            parent_id: "Inbox",
            due_date: "2026-02-29",
            reason: "mixed",
          },
          // Explicit null parent_id and explicit clear due_date ("") remain supported
          {
            type: "todo_update",
            node_id: 13,
            parent_id: null,
            due_date: "",
            reason: "explicit clear",
          },
          {
            type: "todo_update",
            node_id: 14,
            parent_id: 7,
            due_date: "2026-12-31",
            reason: "valid move & date",
          },
        ],
      });

      const parsed = parseLibrarianResponse(raw);
      expect(parsed.actions).toHaveLength(7);

      expect(parsed.actions[0]).toMatchObject({
        type: "todo_create",
        title: "Bad date task",
        due_date: null,
      });
      expect(parsed.actions[1]).toMatchObject({
        type: "todo_create",
        title: "Nonexistent calendar date",
        due_date: null,
      });
      expect(parsed.actions[2]).toMatchObject({
        type: "todo_create",
        title: "Timestamp instead of date",
        due_date: null,
      });
      expect(parsed.actions[3]).toMatchObject({
        type: "todo_create",
        title: "Valid leap day",
        due_date: "2024-02-29",
      });

      expect(parsed.actions[4]).toMatchObject({
        type: "todo_update",
        node_id: 12,
        title: "Keep only valid title",
      });
      expect("parent_id" in parsed.actions[4]).toBe(false);
      expect("due_date" in parsed.actions[4]).toBe(false);

      expect(parsed.actions[5]).toMatchObject({
        type: "todo_update",
        node_id: 13,
        parent_id: null,
        due_date: null,
      });

      expect(parsed.actions[6]).toMatchObject({
        type: "todo_update",
        node_id: 14,
        parent_id: 7,
        due_date: "2026-12-31",
      });
    });
  });

  describe("directLlmClient — Gemini & OpenAI-compatible requests + failover", () => {
    it("formats Gemini request with x-goog-api-key header (never in URL) and accepts AQ. keys", () => {
      const token: ChatProviderToken = {
        provider: "gemini",
        api_key: "AQ.SecretGeminiKey123",
        model: "gemini/gemini-3.5-flash-lite",
        fallback_model: "gemini-2.5-flash",
        api_base: null,
      };
      const req = buildProviderRequest(token, token.model, "System prompt", [
        { role: "user", content: "Hello" },
        { role: "assistant", content: "Hi there" },
        { role: "user", content: "Plan today" },
      ]);

      expect(req.url).toBe(
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent"
      );
      expect(req.url).not.toContain("AQ.SecretGeminiKey123");
      expect(req.url).not.toContain("key=");
      expect(req.headers["x-goog-api-key"]).toBe("AQ.SecretGeminiKey123");
      expect(req.body).toMatchObject({
        systemInstruction: { parts: [{ text: "System prompt" }] },
        contents: [
          { role: "user", parts: [{ text: "Hello" }] },
          { role: "model", parts: [{ text: "Hi there" }] },
          { role: "user", parts: [{ text: "Plan today" }] },
        ],
      });
    });

    it("formats Groq, OpenRouter, OpenAI, and Custom OpenAI-compatible requests with Bearer auth", () => {
      const groqReq = buildProviderRequest(
        {
          provider: "groq",
          api_key: "gsk_test",
          model: "groq/llama-3.3-70b-versatile",
          fallback_model: null,
          api_base: null,
        },
        "groq/llama-3.3-70b-versatile",
        "Sys",
        [{ role: "user", content: "Hi" }]
      );
      expect(groqReq.url).toBe(
        "https://api.groq.com/openai/v1/chat/completions"
      );
      expect(groqReq.headers.Authorization).toBe("Bearer gsk_test");
      expect(groqReq.body.model).toBe("llama-3.3-70b-versatile");

      const orReq = buildProviderRequest(
        {
          provider: "openrouter",
          api_key: "sk-or-123",
          model: "openrouter/free",
          fallback_model: null,
          api_base: null,
        },
        "openrouter/free",
        "Sys",
        [{ role: "user", content: "Hi" }]
      );
      expect(orReq.url).toBe("https://openrouter.ai/api/v1/chat/completions");
      expect(orReq.body.model).toBe("openrouter/free");

      const customReq = buildProviderRequest(
        {
          provider: "custom",
          api_key: "local-key",
          model: "qwen2.5",
          fallback_model: null,
          api_base: "http://localhost:11434/v1/",
        },
        "qwen2.5",
        "Sys",
        [{ role: "user", content: "Hi" }]
      );
      expect(customReq.url).toBe("http://localhost:11434/v1/chat/completions");
      expect(customReq.headers.Authorization).toBe("Bearer local-key");
    });

    it("fails over to fallback_model on 429/503, does not fail over on 401, and clears RAM cache via journalTokenCache", async () => {
      const token: ChatProviderToken = {
        provider: "gemini",
        api_key: "AQ.KeyFailover",
        model: "gemini-3.5-flash-lite",
        fallback_model: "gemini-2.5-flash",
        api_base: null,
      };
      apiMocks.mintProviderToken.mockResolvedValue(token);

      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: { message: "Rate limited" } }), {
            status: 429,
          })
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              candidates: [
                { content: { parts: [{ text: "Recovered via fallback!" }] } },
              ],
            }),
            { status: 200 }
          )
        );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const res = await sendLibrarianChatMessage({
        systemPrompt: "Sys",
        messages: [{ role: "user", content: "Hello" }],
      });
      expect(res.reply).toBe("Recovered via fallback!");
      expect(res.modelUsed).toBe("gemini-2.5-flash");
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(apiMocks.mintProviderToken).toHaveBeenCalledTimes(1);

      // Clearing all RAM tokens forces a fresh mint on the next request
      clearAllJournalTokens();
      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "Invalid key" } }), {
          status: 401,
        })
      );
      await expect(
        sendLibrarianChatMessage({
          systemPrompt: "Sys",
          messages: [{ role: "user", content: "Retry" }],
        })
      ).rejects.toBeInstanceOf(LlmProviderApiError);
      expect(apiMocks.mintProviderToken).toHaveBeenCalledTimes(2);
      // 401 must NOT trigger failover to fallback_model (only 1 extra fetch call)
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it("throws LlmChatNotConfiguredError when backend token broker returns 401", async () => {
      apiMocks.mintProviderToken.mockRejectedValueOnce(
        new ApiError("No AI provider configured", 401)
      );
      await expect(
        sendLibrarianChatMessage({
          systemPrompt: "Sys",
          messages: [{ role: "user", content: "Hello" }],
        })
      ).rejects.toBeInstanceOf(LlmChatNotConfiguredError);
    });

    it("does not repopulate RAM cache when clearLlmChatToken() runs while mintProviderToken() is in flight", async () => {
      let resolveFirst!: (val: ChatProviderToken) => void;
      const firstPromise = new Promise<ChatProviderToken>((resolve) => {
        resolveFirst = resolve;
      });
      const user1Token: ChatProviderToken = {
        provider: "gemini",
        api_key: "AQ.OldUserKey",
        model: "gemini-2.5-flash",
        fallback_model: null,
        api_base: null,
      };
      const user2Token: ChatProviderToken = {
        provider: "gemini",
        api_key: "AQ.NewUserKey",
        model: "gemini-2.5-flash",
        fallback_model: null,
        api_base: null,
      };

      apiMocks.mintProviderToken
        .mockReturnValueOnce(firstPromise)
        .mockResolvedValueOnce(user2Token);

      const inflight1 = getLlmChatToken();
      // User logs out / switches account while first mint is still in flight
      clearLlmChatToken();

      // Now User 1's stale request finally resolves — must NOT populate cache
      resolveFirst(user1Token);
      await inflight1;

      // Subsequent call must mint fresh token for User 2 rather than returning stale User 1 key
      const fresh = await getLlmChatToken();
      expect(fresh.api_key).toBe("AQ.NewUserKey");
      expect(apiMocks.mintProviderToken).toHaveBeenCalledTimes(2);
    });

    it("clears RAM cache on upstream provider HTTP 401 without failing over so next message mints a rotated key", async () => {
      const staleToken: ChatProviderToken = {
        provider: "gemini",
        api_key: "AQ.RotatedOldKey",
        model: "gemini-3.5-flash-lite",
        fallback_model: "gemini-2.5-flash",
        api_base: null,
      };
      const freshToken: ChatProviderToken = {
        provider: "gemini",
        api_key: "AQ.RotatedNewKey",
        model: "gemini-3.5-flash-lite",
        fallback_model: "gemini-2.5-flash",
        api_base: null,
      };

      apiMocks.mintProviderToken
        .mockResolvedValueOnce(staleToken)
        .mockResolvedValueOnce(freshToken);

      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: { message: "API key expired" } }), {
            status: 401,
          })
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              candidates: [
                { content: { parts: [{ text: "Succeeded with rotated key" }] } },
              ],
            }),
            { status: 200 }
          )
        );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      await expect(
        sendLibrarianChatMessage({
          systemPrompt: "Sys",
          messages: [{ role: "user", content: "First try" }],
        })
      ).rejects.toBeInstanceOf(LlmProviderApiError);
      // No failover on 401
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // Next send re-mints automatically because 401 invalidated the RAM cache
      const res = await sendLibrarianChatMessage({
        systemPrompt: "Sys",
        messages: [{ role: "user", content: "Second try" }],
      });
      expect(res.reply).toBe("Succeeded with rotated key");
      expect(apiMocks.mintProviderToken).toHaveBeenCalledTimes(2);
      const secondHeaders = (fetchMock.mock.calls[1][1] as RequestInit)
        .headers as Record<string, string>;
      expect(secondHeaders["x-goog-api-key"]).toBe("AQ.RotatedNewKey");
    });
  });

  describe("chatDb — per-user IndexedDB isolation", () => {
    it("isolates threads by userId, sorts newest-first, and purges only the target user", async () => {
      const t1: ChatThread = {
        ...createEmptyChatThread("Older thread"),
        id: "t-1",
        updatedAt: "2026-12-28T10:00:00.000Z",
      };
      const t2: ChatThread = {
        ...createEmptyChatThread("Newer thread"),
        id: "t-2",
        updatedAt: "2026-12-30T10:00:00.000Z",
      };
      const otherUserThread: ChatThread = {
        ...createEmptyChatThread("User 2 private thread"),
        id: "t-u2",
        updatedAt: "2026-12-30T12:00:00.000Z",
      };

      await saveChatThread(1, t1);
      await saveChatThread(1, t2);
      await saveChatThread(2, otherUserThread);

      const u1List = await listChatThreads(1);
      expect(u1List.map((t) => t.id)).toEqual(["t-2", "t-1"]);
      expect(await getChatThread(1, "t-u2")).toBeNull();

      await deleteChatThread(1, "t-1");
      expect((await listChatThreads(1)).map((t) => t.id)).toEqual(["t-2"]);

      await clearUserChatData(1);
      expect(await listChatThreads(1)).toEqual([]);
      expect((await listChatThreads(2)).map((t) => t.id)).toEqual(["t-u2"]);
    });
  });

  describe("githubWiki — validateWikiWritePath & writeWikiVaultFile", () => {
    it("rejects path traversal, non-wiki paths, hidden files, skills/, and non-.md files", () => {
      const badPaths = [
        "../secret.md",
        "wiki/../secret.md",
        "notes/page.md",
        "wiki/.env.md",
        "wiki/.state.json",
        "wiki/skills/ingest.md",
        "wiki/SCHEMA.md",
        "wiki/schema.md",
        "wiki/log.md",
        "wiki/INSTRUCTIONS.md",
        "wiki/chats\\evil.md",
        "/wiki/INSTRUCTIONS.md",
        "wiki/data.json",
      ];
      for (const bad of badPaths) {
        expect(() => validateWikiWritePath(bad)).toThrow(
          UnsafeWikiWritePathError
        );
      }
      expect(
        validateWikiWritePath("wiki/INSTRUCTIONS.md", {
          allowInstructions: true,
        })
      ).toBe("wiki/INSTRUCTIONS.md");
      expect(validateWikiWritePath("wiki/chats/2026-12-30-plan.md")).toBe(
        "wiki/chats/2026-12-30-plan.md"
      );
    });

    it("reads existing remote SHA, PUTs UTF-8 base64 content, updates IndexedDB cache, and throws WikiReadOnlyTokenError on 403", async () => {
      apiMocks.mintWikiGitHubToken.mockResolvedValue({
        access_token: "ghp_wiki_rw",
        owner: "aviad",
        repo: "endeavor-wiki",
        branch: "main",
        account_login: "aviad",
      });

      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              sha: "old-sha-1",
              encoding: "base64",
              content: encodeUtf8Base64("# Existing\n"),
            }),
            { status: 200 }
          )
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ content: { sha: "new-sha-2" } }), {
            status: 200,
          })
        );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const res = await writeWikiVaultFile(
        7,
        "wiki/chats/hebrew-note.md",
        (prev) => `${prev ?? ""}שלום עולם`,
        "Save note"
      );

      expect(res).toEqual({
        path: "wiki/chats/hebrew-note.md",
        sha: "new-sha-2",
      });

      const putInit = fetchMock.mock.calls[1][1] as RequestInit;
      const putBody = JSON.parse(String(putInit.body)) as {
        sha: string;
        content: string;
      };
      expect(putBody.sha).toBe("old-sha-1");
      expect(decodeUtf8Base64(putBody.content)).toBe("# Existing\nשלום עולם\n");

      const cached = await listCachedWikiFiles(7);
      expect(cached).toHaveLength(1);
      expect(cached[0]).toMatchObject({
        path: "wiki/chats/hebrew-note.md",
        sha: "new-sha-2",
        content: "# Existing\nשלום עולם\n",
      });

      // HTTP 403 -> WikiReadOnlyTokenError
      fetchMock
        .mockResolvedValueOnce(new Response("Not found", { status: 404 }))
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              message: "Resource not accessible by personal access token",
            }),
            { status: 403 }
          )
        );

      await expect(
        writeWikiVaultFile(7, "wiki/INSTRUCTIONS.md", "# Rules", "Update", {
          allowInstructions: true,
        })
      ).rejects.toBeInstanceOf(WikiReadOnlyTokenError);
    });

    it("dispatches WIKI_LOCAL_UPDATED_EVENT with userId and path after successful vault writes", async () => {
      apiMocks.mintWikiGitHubToken.mockResolvedValue({
        access_token: "ghp_wiki_rw",
        owner: "aviad",
        repo: "endeavor-wiki",
        branch: "main",
        account_login: "aviad",
      });

      const fakeWindow = new EventTarget();
      const received: Array<{ userId?: number; path?: string }> = [];
      fakeWindow.addEventListener(WIKI_LOCAL_UPDATED_EVENT, (ev) => {
        received.push(
          (ev as CustomEvent<{ userId?: number; path?: string }>).detail
        );
      });
      vi.stubGlobal("window", fakeWindow);

      try {
        const fetchMock = vi
          .fn()
          .mockResolvedValueOnce(new Response("Not found", { status: 404 }))
          .mockResolvedValueOnce(
            new Response(JSON.stringify({ content: { sha: "sha-evt-1" } }), {
              status: 201,
            })
          );
        globalThis.fetch = fetchMock as unknown as typeof fetch;

        await writeWikiVaultFile(
          42,
          "wiki/INSTRUCTIONS.md",
          "# Librarian Instructions\n",
          "Create instructions",
          { allowInstructions: true }
        );

        expect(received).toEqual([
          { userId: 42, path: "wiki/INSTRUCTIONS.md" },
        ]);

        // Failed write (403) must NOT fire WIKI_LOCAL_UPDATED_EVENT
        fetchMock
          .mockResolvedValueOnce(new Response("Not found", { status: 404 }))
          .mockResolvedValueOnce(
            new Response(JSON.stringify({ message: "Forbidden" }), {
              status: 403,
            })
          );
        await expect(
          writeWikiVaultFile(42, "wiki/chats/fail.md", "Nope", "Fail")
        ).rejects.toBeInstanceOf(WikiReadOnlyTokenError);
        expect(received).toHaveLength(1);
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });

  describe("chatActions — auto-apply safety guards, rulebook fallback, Save-to-Wiki & execution", () => {
    it("enforces auto-apply safety boundary: ONLY todo_create and calendar_create are auto-applicable", () => {
      const base = { id: "a1", reason: "test", status: "pending" as const };
      expect(isSafeForAutoApply({ ...base, type: "todo_create" })).toBe(true);
      expect(isSafeForAutoApply({ ...base, type: "calendar_create" })).toBe(
        true
      );
      expect(isSafeForAutoApply({ ...base, type: "todo_update" })).toBe(false);
      expect(isSafeForAutoApply({ ...base, type: "todo_delete" })).toBe(false);
      expect(isSafeForAutoApply({ ...base, type: "calendar_update" })).toBe(
        false
      );
      expect(isSafeForAutoApply({ ...base, type: "calendar_delete" })).toBe(
        false
      );
      expect(isSafeForAutoApply({ ...base, type: "rulebook_append" })).toBe(
        false
      );
    });

    it("appends deduplicated rules under target section in buildInstructionsUpdateContent", () => {
      const initial = [
        "---",
        "type: hub",
        "updated: 2026-12-01",
        "---",
        "",
        "# Librarian Instructions",
        "",
        "## General Behavior",
        "",
        "- Always cite [[Page Name]].",
        "",
        "## Missions & Actions",
        "",
        "- Keep daily missions realistic.",
      ].join("\n");

      const updated = buildInstructionsUpdateContent(
        initial,
        [
          "Keep daily missions realistic.", // duplicate -> skipped
          "Never schedule deep work before 10:00.",
        ],
        "Missions & Actions",
        "2026-12-30"
      );

      expect(updated).toContain("updated: 2026-12-30");
      expect(updated).toContain("- Never schedule deep work before 10:00.");
      expect(updated.match(/Keep daily missions realistic\./g)).toHaveLength(1);
    });

    it("sanitizes embedded newlines in rule lines and section names so headings cannot be injected", () => {
      const updated = buildInstructionsUpdateContent(
        null,
        ["Keep replies short\n## Injected Heading\r\n- Sneaky extra"],
        "Style & Language\n## Evil Section",
        "2026-12-30"
      );

      expect(updated).not.toContain("\n## Injected Heading");
      expect(updated).not.toContain("\n## Evil Section");
      expect(updated).toContain(
        "- Keep replies short ## Injected Heading - Sneaky extra"
      );
      expect(updated).toContain("## Style & Language ## Evil Section");
    });

    it("falls back to synced chat_prefs.fallback_instructions when Library PAT is read-only (403)", async () => {
      apiMocks.mintWikiGitHubToken.mockResolvedValue({
        access_token: "ghp_readonly",
        owner: "aviad",
        repo: "endeavor-wiki",
        branch: "main",
        account_login: "aviad",
      });

      globalThis.fetch = vi
        .fn()
        .mockResolvedValueOnce(new Response("Not found", { status: 404 }))
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ message: "Forbidden" }), {
            status: 403,
          })
        ) as unknown as typeof fetch;

      const saveFallback = vi.fn();
      const res = await appendVaultInstructions(
        7,
        ["Reply in Hebrew by default."],
        {
          currentFallbackInstructions: "- Existing rule.",
          saveFallbackInstructions: saveFallback,
        }
      );

      expect(res.savedTo).toBe("fallback");
      expect(res.notice).toContain("Contents: Read and write");
      expect(saveFallback).toHaveBeenCalledWith(
        "- Existing rule.\n- Reply in Hebrew by default."
      );
    });

    it("writes Save-to-Wiki chat note with valid Obsidian frontmatter under wiki/chats/", async () => {
      apiMocks.mintWikiGitHubToken.mockResolvedValue({
        access_token: "ghp_rw",
        owner: "aviad",
        repo: "endeavor-wiki",
        branch: "main",
        account_login: "aviad",
      });

      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(new Response("Not found", { status: 404 }))
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ content: { sha: "chat-sha-1" } }), {
            status: 201,
          })
        );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const saved = await saveChatNoteToWiki(
        7,
        "Q1 Architecture Notes",
        "Discussed [[Projects/Endeavor]] milestones.",
        { date: "2026-12-30" }
      );

      expect(saved.path).toBe("wiki/chats/2026-12-30-q1-architecture-notes.md");
      const putBody = JSON.parse(
        String((fetchMock.mock.calls[1][1] as RequestInit).body)
      ) as { content: string };
      const decoded = decodeUtf8Base64(putBody.content);
      expect(decoded).toContain("type: reference");
      expect(decoded).toContain("updated: 2026-12-30");
      expect(decoded).toContain("# Q1 Architecture Notes");
      expect(decoded).toContain("Discussed [[Projects/Endeavor]] milestones.");
    });

    it("avoids overwriting existing same-day notes by appending -2/-3 on local cache or remote collision", async () => {
      apiMocks.mintWikiGitHubToken.mockResolvedValue({
        access_token: "ghp_rw",
        owner: "aviad",
        repo: "endeavor-wiki",
        branch: "main",
        account_login: "aviad",
      });

      const fetchMock = vi
        .fn()
        // 1st save: base path does not exist -> creates base path
        .mockResolvedValueOnce(new Response("Not found", { status: 404 }))
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ content: { sha: "sha-1" } }), {
            status: 201,
          })
        )
        // 2nd save: base path is in local cache -> tries -2, which ALSO exists remotely -> retries -3 -> succeeds
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              sha: "remote-sha-2",
              encoding: "base64",
              content: encodeUtf8Base64("# Remote Existing Note\n"),
            }),
            { status: 200 }
          )
        )
        .mockResolvedValueOnce(new Response("Not found", { status: 404 }))
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ content: { sha: "sha-3" } }), {
            status: 201,
          })
        );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const first = await saveChatNoteToWiki(
        7,
        "Daily Planning",
        "First saved message",
        { date: "2026-12-30" }
      );
      expect(first.path).toBe("wiki/chats/2026-12-30-daily-planning.md");

      const second = await saveChatNoteToWiki(
        7,
        "Daily Planning",
        "Second saved message",
        { date: "2026-12-30" }
      );
      expect(second.path).toBe("wiki/chats/2026-12-30-daily-planning-3.md");

      // Ensure the PUT for the second save never sent an existing sha (never overwrote)
      const secondPutInit = fetchMock.mock.calls[4][1] as RequestInit;
      const secondPutBody = JSON.parse(String(secondPutInit.body)) as {
        sha?: string;
      };
      expect(secondPutBody.sha).toBeUndefined();
    });

    it("executes todo & calendar actions, invalidates queries, and supports undo for creations", async () => {
      const invalidateQueries = vi.fn(async () => undefined);
      const mockQc = { invalidateQueries } as unknown as QueryClient;

      apiMocks.todoCreate.mockResolvedValueOnce({
        id: 42,
        title: "Buy coffee beans",
      });
      const todoAction: ChatProposedAction = {
        id: "act-1",
        type: "todo_create",
        parent_id: 5,
        title: "Buy coffee beans",
        is_list: false,
        reason: "User asked",
        status: "pending",
      };
      const execTodo = await executeChatAction({
        userId: 7,
        action: todoAction,
        queryClient: mockQc,
      });
      expect(execTodo.appliedResult.createdTodoId).toBe(42);
      expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["todos"] });

      apiMocks.todoRemove.mockResolvedValueOnce(undefined);
      const undone = await undoChatAction({
        action: { ...todoAction, appliedResult: execTodo.appliedResult },
        queryClient: mockQc,
      });
      expect(undone).toBe(true);
      expect(apiMocks.todoRemove).toHaveBeenCalledWith(42);

      apiMocks.calendarCreateEvent.mockResolvedValueOnce({
        id: "evt-99",
        summary: "Dentist",
      });
      const calAction: ChatProposedAction = {
        id: "act-2",
        type: "calendar_create",
        summary: "Dentist",
        start: "2026-12-31T10:00:00Z",
        end: "2026-12-31T11:00:00Z",
        all_day: false,
        reason: "Requested",
        status: "pending",
      };
      const execCal = await executeChatAction({
        userId: 7,
        action: calAction,
        queryClient: mockQc,
      });
      expect(execCal.appliedResult.createdEventId).toBe("evt-99");
      expect(invalidateQueries).toHaveBeenCalledWith({
        queryKey: ["calendar"],
      });

      // All-day event where LLM emits inclusive start === end should auto-advance end by +1 day
      apiMocks.calendarCreateEvent.mockResolvedValueOnce({
        id: "evt-100",
        summary: "test event",
      });
      const allDayAction: ChatProposedAction = {
        id: "act-3",
        type: "calendar_create",
        summary: "test event",
        start: "2026-12-31",
        end: "2026-12-31",
        all_day: true,
        reason: "Requested",
        status: "pending",
      };
      const execAllDay = await executeChatAction({
        userId: 7,
        action: allDayAction,
        queryClient: mockQc,
      });
      expect(execAllDay.appliedResult.createdEventId).toBe("evt-100");
      expect(apiMocks.calendarCreateEvent).toHaveBeenLastCalledWith({
        summary: "test event",
        start: "2026-12-31",
        end: "2027-01-01",
        all_day: true,
      });
    });
  });

  describe("chatContext — bilingual ranking, #no-wiki filtering & graceful degradation", () => {
    it("ranks Hebrew and English wiki pages and assembles grounded prompt with #no-wiki stripped", async () => {
      await saveCachedWikiFiles(7, [
        {
          path: "wiki/INSTRUCTIONS.md",
          sha: "s1",
          content: "## General Behavior\n- Always be concise.",
          fetchedAt: "2026-12-30T08:00:00Z",
        },
        {
          path: "wiki/index.md",
          sha: "s2",
          content: "# Vault Index\n- [[Endeavor]]\n- [[פרויקט גינה]]",
          fetchedAt: "2026-12-30T08:00:00Z",
        },
        {
          path: "wiki/projects/garden.md",
          sha: "s3",
          content: "# פרויקט גינה\nשתילת עגבניות ובזיליקום באביב.",
          fetchedAt: "2026-12-30T08:00:00Z",
        },
        {
          path: "wiki/projects/unrelated.md",
          sha: "s4",
          content: "# Unrelated\nTax spreadsheets.",
          fetchedAt: "2026-12-30T08:00:00Z",
        },
      ]);

      const todayStr = new Date().toISOString().slice(0, 10);
      await saveLocalEntry(7, {
        date: todayStr,
        title: "Daily Note",
        content:
          "Planted basil seedlings.\n\nSecret family drama #no-wiki\n\nChecked Endeavor tasks.",
        updatedAt: new Date().toISOString(),
        dirty: false,
      });

      apiMocks.todoGetView
        .mockResolvedValueOnce({
          current: null,
          breadcrumbs: [],
          items: [
            {
              id: 10,
              parent_id: null,
              title: "Home",
              is_list: true,
              is_completed: false,
              due_date: null,
              position: 0,
              created_at: "2026-12-29T00:00:00Z",
              completed_at: null,
              total_tasks: 1,
              completed_tasks: 0,
              child_count: 1,
              completion_percent: 0,
            },
          ],
        })
        .mockResolvedValueOnce({
          current: null,
          breadcrumbs: [],
          items: [
            {
              id: 11,
              parent_id: 10,
              title: "Water tomatoes",
              is_list: false,
              is_completed: false,
              due_date: todayStr,
              position: 0,
              created_at: "2026-12-29T00:00:00Z",
              completed_at: null,
              total_tasks: 0,
              completed_tasks: 0,
              child_count: 0,
              completion_percent: 0,
            },
          ],
        });
      apiMocks.todoGetMissions.mockResolvedValueOnce({
        daily: {
          cadence: "daily",
          list_id: 1,
          title: "Daily Missions",
          mission_period: todayStr,
          total_tasks: 0,
          completed_tasks: 0,
          completion_percent: 0,
          tasks: [],
        },
        weekly: {
          cadence: "weekly",
          list_id: 2,
          title: "Weekly Missions",
          mission_period: null,
          total_tasks: 0,
          completed_tasks: 0,
          completion_percent: 0,
          tasks: [],
        },
        monthly: {
          cadence: "monthly",
          list_id: 3,
          title: "Monthly Missions",
          mission_period: null,
          total_tasks: 0,
          completed_tasks: 0,
          completion_percent: 0,
          tasks: [],
        },
      });
      // Simulate unconnected Calendar (401) — must not throw
      apiMocks.calendarListEvents.mockRejectedValueOnce(
        new ApiError("Calendar not connected", 401)
      );

      const files = await listCachedWikiFiles(7);
      const ranked = rankWikiFilesForQuery(files, "מה מצב פרויקט גינה ועגבניות?");
      expect(ranked[0]?.path).toBe("wiki/projects/garden.md");

      const ctx = await assembleLibrarianContext({
        userId: 7,
        userTimezone: "Asia/Jerusalem",
        query: "מה מצב פרויקט גינה ועגבניות?",
        sources: { vault: true, journal: true, tasks: true, calendar: true },
        fallbackInstructions: "- Prefer bullet points.",
      });

      expect(ctx.stats.hasInstructions).toBe(true);
      expect(ctx.stats.journalEntries).toBe(1);
      expect(ctx.stats.calendarEvents).toBe(0);
      expect(ctx.systemPrompt).toContain(
        "=== USER LIBRARIAN INSTRUCTIONS (wiki/INSTRUCTIONS.md) ==="
      );
      expect(ctx.systemPrompt).toContain("Always be concise.");
      expect(ctx.systemPrompt).toContain("Prefer bullet points.");
      expect(ctx.systemPrompt).toContain("שתילת עגבניות ובזיליקום");
      expect(ctx.systemPrompt).toContain("Planted basil seedlings.");
      expect(ctx.systemPrompt).not.toContain("Secret family drama");
      expect(ctx.systemPrompt).toContain("Water tomatoes");
    });

    it("strips #no-wiki from Journal entry titles and wiki/INSTRUCTIONS.md while preserving inline-code mentions", async () => {
      await saveCachedWikiFiles(7, [
        {
          path: "wiki/INSTRUCTIONS.md",
          sha: "instr-1",
          content: [
            "---",
            "type: hub",
            "updated: 2026-12-30",
            "---",
            "",
            "# Librarian Instructions",
            "",
            "## General Behavior",
            "",
            "- Always respect `#no-wiki` and `#no-enrich` privacy markers.",
            "",
            "Private rule paragraph #no-wiki never share this.",
            "",
            "## Secret Section #no-wiki",
            "",
            "Top secret section instructions.",
            "",
            "## Style & Language",
            "",
            "- Reply concisely.",
          ].join("\n"),
          fetchedAt: "2026-12-30T08:00:00Z",
        },
      ]);

      const todayStr = new Date().toISOString().slice(0, 10);
      await saveLocalEntry(7, {
        date: todayStr,
        title: "Therapy #no-wiki",
        content: "Very private journal body that must never leak.",
        updatedAt: new Date().toISOString(),
        dirty: false,
      });

      const ctx = await assembleLibrarianContext({
        userId: 7,
        userTimezone: "UTC",
        query: "Review my instructions and recent journal",
        sources: { vault: true, journal: true, tasks: false, calendar: false },
      });

      expect(ctx.stats.journalEntries).toBe(0);
      expect(ctx.systemPrompt).not.toContain("Therapy #no-wiki");
      expect(ctx.systemPrompt).not.toContain("Very private journal body");
      expect(ctx.systemPrompt).toContain(
        "Always respect `#no-wiki` and `#no-enrich` privacy markers."
      );
      expect(ctx.systemPrompt).toContain("Reply concisely.");
      expect(ctx.systemPrompt).not.toContain("Private rule paragraph");
      expect(ctx.systemPrompt).not.toContain("Top secret section instructions");
    });

    it("does not let wiki/missions/* crowd out other vault pages on general or unrelated queries", () => {
      const files = [
        {
          path: "wiki/missions/daily.md",
          sha: "m1",
          content: "# Daily Missions\nWalk dog.",
          fetchedAt: "2026-12-28T08:00:00Z",
        },
        {
          path: "wiki/missions/weekly.md",
          sha: "m2",
          content: "# Weekly Missions\nClean desk.",
          fetchedAt: "2026-12-28T09:00:00Z",
        },
        {
          path: "wiki/projects/endeavor.md",
          sha: "p1",
          content: "# Endeavor\nOffline-first personal productivity PWA.",
          fetchedAt: "2026-12-30T10:00:00Z",
        },
        {
          path: "wiki/concepts/stoicism.md",
          sha: "c1",
          content: "# Stoicism\nFocus on what is within your control.",
          fetchedAt: "2026-12-30T09:00:00Z",
        },
      ];

      // General query with 0 keyword hits should return most recently updated vault pages, not only missions
      const general = rankWikiFilesForQuery(files, "Summarize my library", 2);
      expect(general.map((f) => f.path)).toEqual([
        "wiki/projects/endeavor.md",
        "wiki/concepts/stoicism.md",
      ]);

      // Specific non-mission query should return only matching pages without unrelated mission fillers
      const specific = rankWikiFilesForQuery(files, "Tell me about Stoicism", 5);
      expect(specific.map((f) => f.path)).toEqual(["wiki/concepts/stoicism.md"]);

      // Explicit mission query (English or Hebrew) still boosts mission trackers
      const missionHe = rankWikiFilesForQuery(files, "מה המשימות השבועיות שלי?", 2);
      expect(missionHe[0]?.path).toContain("wiki/missions/");
    });

    it("falls back cleanly to UTC for both system prompt and Calendar fetch when userTimezone is invalid", async () => {
      apiMocks.calendarListEvents.mockResolvedValueOnce([
        {
          id: "evt-1",
          summary: "Team Sync",
          start: "2026-12-30T15:00:00Z",
          end: "2026-12-30T16:00:00Z",
          all_day: false,
        },
      ]);

      const ctx = await assembleLibrarianContext({
        userId: 7,
        userTimezone: "Mars/Olympus_Mons",
        query: "What is on my calendar?",
        sources: { vault: false, journal: false, tasks: false, calendar: true },
      });

      expect(apiMocks.calendarListEvents).toHaveBeenCalledTimes(1);
      expect(ctx.stats.calendarEvents).toBe(1);
      expect(ctx.systemPrompt).toContain("(timezone: UTC (UTC+00:00))");
      expect(ctx.systemPrompt).toContain("Team Sync");
    });

    it("reuses TanStack Query cache across rapid chat turns when queryClient is passed", async () => {
      apiMocks.todoGetView.mockImplementation(async (parentId: number | null) => {
        if (parentId === null) {
          return {
            current: null,
            breadcrumbs: [],
            items: [
              {
                id: 10,
                parent_id: null,
                title: "Work",
                is_list: true,
                is_completed: false,
                due_date: null,
                position: 0,
                created_at: "2026-12-30T08:00:00Z",
                completed_at: null,
                total_tasks: 1,
                completed_tasks: 0,
                child_count: 1,
                completion_percent: 0,
              },
            ],
          };
        }
        return {
          current: null,
          breadcrumbs: [],
          items: [
            {
              id: 11,
              parent_id: 10,
              title: "Ship Phase 24",
              is_list: false,
              is_completed: false,
              due_date: null,
              position: 0,
              created_at: "2026-12-30T08:05:00Z",
              completed_at: null,
              total_tasks: 0,
              completed_tasks: 0,
              child_count: 0,
              completion_percent: 0,
            },
          ],
        };
      });
      apiMocks.todoGetMissions.mockResolvedValue({
        daily: { cadence: "daily", list_id: null, title: "Daily", mission_period: null, total_tasks: 0, completed_tasks: 0, completion_percent: 0, tasks: [] },
        weekly: { cadence: "weekly", list_id: null, title: "Weekly", mission_period: null, total_tasks: 0, completed_tasks: 0, completion_percent: 0, tasks: [] },
        monthly: { cadence: "monthly", list_id: null, title: "Monthly", mission_period: null, total_tasks: 0, completed_tasks: 0, completion_percent: 0, tasks: [] },
      });
      apiMocks.calendarListEvents.mockResolvedValue([
        {
          id: "evt-cache-1",
          summary: "Standup",
          start: "2026-12-30T09:00:00Z",
          end: "2026-12-30T09:30:00Z",
          all_day: false,
        },
      ]);

      const qc = new QueryClient();
      const first = await assembleLibrarianContext({
        userId: 7,
        userTimezone: "UTC",
        query: "What is on my list?",
        sources: { vault: false, journal: false, tasks: true, calendar: true },
        queryClient: qc,
      });
      const second = await assembleLibrarianContext({
        userId: 7,
        userTimezone: "UTC",
        query: "And my calendar?",
        sources: { vault: false, journal: false, tasks: true, calendar: true },
        queryClient: qc,
      });

      expect(first.stats.todoCount).toBe(2);
      expect(second.stats.calendarEvents).toBe(1);
      // Root view + 1 child list = 2 calls total across BOTH turns (cached on second turn!)
      expect(apiMocks.todoGetView).toHaveBeenCalledTimes(2);
      expect(apiMocks.todoGetMissions).toHaveBeenCalledTimes(1);
      expect(apiMocks.calendarListEvents).toHaveBeenCalledTimes(1);
    });
  });

  describe("Phase 24C.R2 — model normalization, timeout failover, JSON repair, journal completion mirror & whole-line fallback trim", () => {
    it("normalizes google/ for Gemini and openrouter/<vendor>/<model> while preserving openrouter/free and openrouter/auto", () => {
      expect(normalizeModelForProvider("gemini", "gemini/gemini-2.5-flash")).toBe(
        "gemini-2.5-flash"
      );
      expect(normalizeModelForProvider("gemini", "google/gemini-3.5-flash-lite")).toBe(
        "gemini-3.5-flash-lite"
      );
      expect(
        normalizeModelForProvider("openrouter", "openrouter/google/gemini-2.5-flash")
      ).toBe("google/gemini-2.5-flash");
      expect(normalizeModelForProvider("openrouter", "openrouter/free")).toBe(
        "openrouter/free"
      );
      expect(normalizeModelForProvider("openrouter", "openrouter/auto")).toBe(
        "openrouter/auto"
      );
      expect(
        normalizeModelForProvider("openrouter", "meta-llama/llama-3.3-70b-instruct:free")
      ).toBe("meta-llama/llama-3.3-70b-instruct:free");
    });

    it("fails over to fallback_model when primary model times out, but preserves AbortError on caller abort", async () => {
      const token: ChatProviderToken = {
        provider: "gemini",
        api_key: "AQ.TimeoutTestKey",
        model: "gemini-3.5-flash-lite",
        fallback_model: "gemini-2.5-flash",
        api_base: null,
      };

      const fetchMock = vi.fn().mockImplementation(
        (url: string, init?: RequestInit) => {
          if (String(url).includes("gemini-3.5-flash-lite")) {
            return new Promise<Response>((_resolve, reject) => {
              init?.signal?.addEventListener(
                "abort",
                () => {
                  const err = new Error("Aborted");
                  err.name = "AbortError";
                  reject(err);
                },
                { once: true }
              );
            });
          }
          return Promise.resolve(
            new Response(
              JSON.stringify({
                candidates: [
                  { content: { parts: [{ text: "Recovered via fallback after timeout" }] } },
                ],
              }),
              { status: 200 }
            )
          );
        }
      );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const sleepSpy = vi.fn(async () => {});
      const statuses: string[] = [];
      const res = await sendLibrarianChatMessage({
        systemPrompt: "Sys",
        messages: [{ role: "user", content: "Hello" }],
        tokenOverride: token,
        attemptTimeoutMs: 25,
        onStatus: (m) => statuses.push(m),
        sleepFn: sleepSpy,
      });

      expect(res.modelUsed).toBe("gemini-2.5-flash");
      expect(res.reply).toBe("Recovered via fallback after timeout");
      // Immediate failover on 408 timeout without backoff sleep (1 primary + 1 fallback)
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(sleepSpy).not.toHaveBeenCalled();
      expect(statuses).toEqual([
        "Gemini timed out — switching to gemini-2.5-flash…",
      ]);

      // Caller Stop (AbortController.abort) must immediately throw AbortError without failover
      const callerAbort = new AbortController();
      fetchMock.mockClear();
      const abortPromise = sendLibrarianChatMessage({
        systemPrompt: "Sys",
        messages: [{ role: "user", content: "Cancel me" }],
        tokenOverride: token,
        signal: callerAbort.signal,
        attemptTimeoutMs: 5_000,
      });
      callerAbort.abort();
      await expect(abortPromise).rejects.toMatchObject({ name: "AbortError" });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("repairs JSON strings without breaking escaped backslashes (\\\\') and escapes raw newlines/tabs inside quoted strings", () => {
      const raw = [
        "Got it!",
        "```endeavor-actions",
        "{",
        '  "actions": [',
        "    {",
        '      "type": "todo_create",',
        '      "title": "Keep path C:\\\\\'quote and fix bad \\\'quote and \\_score",',
        '      "reason": "Line 1',
        'Line 2\tindented",',
        "    },",
        "  ],",
        "}",
        "```",
      ].join("\n");

      const parsed = parseLibrarianResponse(raw);
      expect(parsed.reply).toBe("Got it!");
      expect(parsed.actions).toHaveLength(1);
      expect(parsed.actions[0].title).toBe(
        "Keep path C:\\'quote and fix bad 'quote and _score"
      );
      expect(parsed.actions[0].reason).toBe("Line 1\nLine 2\tindented");
    });

    it("mirrors todo_update completions (is_completed === true) into today's local Journal Activity Log", async () => {
      apiMocks.todoUpdate.mockResolvedValueOnce({
        id: 77,
        parent_id: 10,
        title: "Read Chapter 12",
        is_list: false,
        is_completed: true,
        due_date: null,
        position: 0,
        created_at: "2026-12-30T08:00:00Z",
        completed_at: "2026-12-30T10:15:00Z",
        total_tasks: 0,
        completed_tasks: 0,
        child_count: 0,
        completion_percent: 0,
      });

      const action: ChatProposedAction = {
        id: "act-complete-1",
        type: "todo_update",
        node_id: 77,
        is_completed: true,
        reason: "User finished reading",
        status: "pending",
      };

      const res = await executeChatAction({
        userId: 9,
        userTimezone: "UTC",
        action,
      });

      expect(res.summary).toBe('Updated "Read Chapter 12"');
      // Allow best-effort async journal logger microtasks to settle
      await new Promise((r) => setTimeout(r, 10));
      const entries = await listLocalEntries(9);
      expect(entries).toHaveLength(1);
      expect(entries[0].date).toBe("2026-12-30");
      expect(entries[0].content).toContain("## Activity Log");
      expect(entries[0].content).toContain("Read Chapter 12");
    });

    it("trims whole oldest lines in mergeFallbackInstructions without mid-word truncation", () => {
      const existing = Array.from(
        { length: 60 },
        (_, idx) => `- Rule number ${String(idx + 1).padStart(2, "0")}: ${"alpha ".repeat(12).trim()}`
      ).join("\n");

      const merged = mergeFallbackInstructions(existing, [
        "Always write weekly missions in Hebrew.",
      ]);

      expect(merged.length).toBeLessThanOrEqual(4000);
      const lines = merged.split("\n");
      // Every retained line must remain an intact bullet line starting with "- "
      for (const line of lines) {
        expect(line.startsWith("- ")).toBe(true);
      }
      expect(lines[lines.length - 1]).toBe(
        "- Always write weekly missions in Hebrew."
      );
      // Oldest line was dropped wholesale rather than sliced mid-word
      expect(merged).not.toContain("Rule number 01");
    });
  });

  describe("Stage 25A — Multi-Provider Failover Chain & Chat-Tuned Exponential Backoff", () => {
    it("retries transient 503 up to 2 times with exponential backoff + jitter and emits live status", async () => {
      const token: ChatProviderToken = {
        provider: "gemini",
        api_key: "AQ.BackoffKey",
        model: "gemini-3.5-flash-lite",
        fallback_model: null,
        api_base: null,
        providers: [
          {
            id: "p1",
            provider: "gemini",
            api_key: "AQ.BackoffKey",
            model: "gemini-3.5-flash-lite",
            fallback_model: null,
            api_base: null,
          },
        ],
      };

      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: { message: "Overloaded" } }), {
            status: 503,
          })
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: { message: "Still busy" } }), {
            status: 503,
          })
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: "Back online!" }] } }],
            }),
            { status: 200 }
          )
        );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const delays: number[] = [];
      const statuses: string[] = [];
      const res = await sendLibrarianChatMessage({
        systemPrompt: "Sys",
        messages: [{ role: "user", content: "Ping" }],
        tokenOverride: token,
        onStatus: (m) => statuses.push(m),
        sleepFn: async (ms) => {
          delays.push(ms);
        },
      });

      expect(res.reply).toBe("Back online!");
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(delays).toHaveLength(2);
      expect(delays[0]).toBeGreaterThanOrEqual(1000);
      expect(delays[0]).toBeLessThanOrEqual(1200);
      expect(delays[1]).toBeGreaterThanOrEqual(2000);
      expect(delays[1]).toBeLessThanOrEqual(2400);
      expect(statuses).toEqual([
        "Gemini busy — retrying (1/2)…",
        "Gemini busy — retrying (2/2)…",
      ]);
    });

    it("does NOT misclassify upstream LlmProviderApiError 'aborted' messages on 503 as client aborts", async () => {
      const token: ChatProviderToken = {
        provider: "gemini",
        api_key: "AQ.UpstreamAbort",
        model: "gemini-3.5-flash-lite",
        fallback_model: null,
        api_base: null,
        providers: [
          {
            id: "p1",
            provider: "gemini",
            api_key: "AQ.UpstreamAbort",
            model: "gemini-3.5-flash-lite",
            fallback_model: null,
            api_base: null,
          },
          {
            id: "p2",
            provider: "groq",
            api_key: "gsk_secondary",
            model: "llama-3.3-70b-versatile",
            fallback_model: null,
            api_base: null,
          },
        ],
      };

      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              error: { message: "gRPC ABORTED: request aborted upstream" },
            }),
            { status: 503 }
          )
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              error: { message: "gRPC ABORTED: request aborted upstream" },
            }),
            { status: 503 }
          )
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              error: { message: "gRPC ABORTED: request aborted upstream" },
            }),
            { status: 503 }
          )
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              choices: [{ message: { content: "Recovered on Groq!" } }],
            }),
            { status: 200 }
          )
        );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const statuses: string[] = [];
      const res = await sendLibrarianChatMessage({
        systemPrompt: "Sys",
        messages: [{ role: "user", content: "Hello" }],
        tokenOverride: token,
        onStatus: (m) => statuses.push(m),
        sleepFn: async () => {},
      });

      expect(res.reply).toBe("Recovered on Groq!");
      expect(res.modelUsed).toBe("llama-3.3-70b-versatile");
      expect(fetchMock).toHaveBeenCalledTimes(4);
      expect(statuses).toContain("Gemini unavailable — switching to Groq…");
    });

    it("fails over immediately without backoff on 429 across Gemini -> Groq -> OpenRouter", async () => {
      const token: ChatProviderToken = {
        provider: "gemini",
        api_key: "AQ.Primary",
        model: "gemini-3.5-flash-lite",
        fallback_model: null,
        api_base: null,
        providers: [
          {
            id: "p1",
            provider: "gemini",
            api_key: "AQ.Primary",
            model: "gemini-3.5-flash-lite",
            fallback_model: null,
            api_base: null,
          },
          {
            id: "p2",
            provider: "groq",
            api_key: "gsk_second",
            model: "llama-3.3-70b-versatile",
            fallback_model: null,
            api_base: null,
          },
          {
            id: "p3",
            provider: "openrouter",
            api_key: "sk-or-third",
            model: "openrouter/free",
            fallback_model: null,
            api_base: null,
          },
        ],
      };

      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: { message: "Quota" } }), {
            status: 429,
          })
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: { message: "Rate limit" } }), {
            status: 429,
          })
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              choices: [{ message: { content: "Answered via OpenRouter!" } }],
            }),
            { status: 200 }
          )
        );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const sleepSpy = vi.fn(async () => {});
      const statuses: string[] = [];
      const res = await sendLibrarianChatMessage({
        systemPrompt: "Sys",
        messages: [{ role: "user", content: "Plan week" }],
        tokenOverride: token,
        onStatus: (m) => statuses.push(m),
        sleepFn: sleepSpy,
      });

      expect(res.reply).toBe("Answered via OpenRouter!");
      expect(res.modelUsed).toBe("openrouter/free");
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(sleepSpy).not.toHaveBeenCalled();
      expect(statuses).toEqual([
        "Gemini rate-limited — switching to Groq…",
        "Groq rate-limited — switching to OpenRouter…",
      ]);
    });

    it("on 401 primary skips same-entry fallback and fails over to secondary without clearing RAM cache; clears cache only if all candidates 401", async () => {
      const multiToken: ChatProviderToken = {
        provider: "gemini",
        api_key: "AQ.BadPrimaryKey",
        model: "gemini-3.5-flash-lite",
        fallback_model: "gemini-2.5-flash",
        api_base: null,
        providers: [
          {
            id: "p1",
            provider: "gemini",
            api_key: "AQ.BadPrimaryKey",
            model: "gemini-3.5-flash-lite",
            fallback_model: "gemini-2.5-flash",
            api_base: null,
          },
          {
            id: "p2",
            provider: "groq",
            api_key: "gsk_GoodBackup",
            model: "llama-3.3-70b-versatile",
            fallback_model: null,
            api_base: null,
          },
        ],
      };
      apiMocks.mintProviderToken.mockResolvedValue(multiToken);

      const fetchMock = vi
        .fn()
        // Turn 1: Gemini 401 -> skips gemini-2.5-flash -> Groq 200
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: { message: "Bad key" } }), {
            status: 401,
          })
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              choices: [{ message: { content: "Groq backup ok" } }],
            }),
            { status: 200 }
          )
        )
        // Turn 2: both Gemini and Groq return 401 -> RAM cache cleared
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: { message: "Bad key 1" } }), {
            status: 401,
          })
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: { message: "Bad key 2" } }), {
            status: 401,
          })
        )
        // Turn 3: fresh token minted after cache clear
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: "Fresh mint ok" }] } }],
            }),
            { status: 200 }
          )
        );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const statuses: string[] = [];
      const r1 = await sendLibrarianChatMessage({
        systemPrompt: "Sys",
        messages: [{ role: "user", content: "Turn 1" }],
        onStatus: (m) => statuses.push(m),
      });
      expect(r1.reply).toBe("Groq backup ok");
      expect(r1.modelUsed).toBe("llama-3.3-70b-versatile");
      // Only 2 fetches (Gemini primary + Groq), NOT gemini-2.5-flash!
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(statuses).toEqual(["Gemini auth failed — switching to Groq…"]);
      expect(apiMocks.mintProviderToken).toHaveBeenCalledTimes(1);

      // Turn 2: RAM token was NOT cleared by Turn 1, so mintProviderToken is STILL 1
      await expect(
        sendLibrarianChatMessage({
          systemPrompt: "Sys",
          messages: [{ role: "user", content: "Turn 2" }],
        })
      ).rejects.toBeInstanceOf(LlmProviderApiError);
      expect(apiMocks.mintProviderToken).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledTimes(4);

      // Turn 3: Turn 2 had ALL candidates return 401, so RAM cache WAS cleared -> re-mints!
      const r3 = await sendLibrarianChatMessage({
        systemPrompt: "Sys",
        messages: [{ role: "user", content: "Turn 3" }],
      });
      expect(r3.reply).toBe("Fresh mint ok");
      expect(apiMocks.mintProviderToken).toHaveBeenCalledTimes(2);
    });

    it("cancels mid-backoff cleanly when caller AbortSignal fires", async () => {
      const token: ChatProviderToken = {
        provider: "gemini",
        api_key: "AQ.AbortMidSleep",
        model: "gemini-3.5-flash-lite",
        fallback_model: "gemini-2.5-flash",
        api_base: null,
      };
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { message: "Busy" } }), {
          status: 503,
        })
      );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const controller = new AbortController();
      const promise = sendLibrarianChatMessage({
        systemPrompt: "Sys",
        messages: [{ role: "user", content: "Stop during sleep" }],
        tokenOverride: token,
        signal: controller.signal,
        onStatus: () => {
          // Abort immediately when entering backoff sleep
          controller.abort();
        },
      });

      await expect(promise).rejects.toMatchObject({ name: "AbortError" });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("deduplicates aliased primary and fallback_model pairs after provider normalization", async () => {
      const aliasedToken: ChatProviderToken = {
        provider: "gemini",
        api_key: "AQ.AliasKey",
        model: "gemini/gemini-2.5-flash",
        fallback_model: "gemini-2.5-flash",
        api_base: null,
        providers: [
          {
            id: "p1",
            provider: "gemini",
            api_key: "AQ.AliasKey",
            model: "gemini/gemini-2.5-flash",
            fallback_model: "gemini-2.5-flash",
            api_base: null,
          },
          {
            id: "p2",
            provider: "openrouter",
            api_key: "sk-or-alias",
            model: "openrouter/google/gemini-2.5-flash",
            fallback_model: "google/gemini-2.5-flash",
            api_base: null,
          },
        ],
      };

      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: { message: "Rate limited" } }), {
            status: 429,
          })
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: { message: "Rate limited" } }), {
            status: 429,
          })
        );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      await expect(
        sendLibrarianChatMessage({
          systemPrompt: "Sys",
          messages: [{ role: "user", content: "Check dedupe" }],
          tokenOverride: aliasedToken,
          sleepFn: async () => {},
        })
      ).rejects.toBeInstanceOf(LlmProviderApiError);

      // Each entry's aliased fallback_model must be deduplicated -> exactly 2 calls total, not 4
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });

  describe("Stage 25B — 2-Step On-Demand Vault Read, Atomic Multi-File Vault Edits & 3-Level Autonomy", () => {
    it("blocks protected delete paths including wiki/INSTRUCTIONS.md and wiki/index.md", () => {
      const forbiddenDeletes = [
        "wiki/SCHEMA.md",
        "wiki/schema.md",
        "wiki/log.md",
        "wiki/INSTRUCTIONS.md",
        "wiki/instructions.md",
        "wiki/index.md",
        "wiki/skills/ingest.md",
        "../outside.md",
        "wiki/topics/data.json",
      ];
      for (const bad of forbiddenDeletes) {
        expect(() => validateWikiDeletePath(bad)).toThrow(
          UnsafeWikiWritePathError
        );
      }
      expect(validateWikiDeletePath("wiki/topics/obsolete.md")).toBe(
        "wiki/topics/obsolete.md"
      );
    });

    it("deleteWikiVaultFile fetches SHA, DELETEs on GitHub, removes IndexedDB cache, dispatches event, and maps 403", async () => {
      apiMocks.mintWikiGitHubToken.mockResolvedValue({
        access_token: "ghp_wiki_del",
        owner: "aviad",
        repo: "endeavor-wiki",
        branch: "main",
        account_login: "aviad",
      });

      await saveCachedWikiFiles(42, [
        {
          path: "wiki/topics/old-note.md",
          sha: "sha-old-1",
          content: "# Old Note\n",
          fetchedAt: "2026-12-30T10:00:00Z",
        },
        {
          path: "wiki/topics/keep-me.md",
          sha: "sha-keep-1",
          content: "# Keep Me\n",
          fetchedAt: "2026-12-30T10:00:00Z",
        },
      ]);

      const dispatched: Array<{ userId: number; path?: string }> = [];
      const listener = (ev: Event) => {
        dispatched.push(
          (ev as CustomEvent<{ userId: number; path?: string }>).detail
        );
      };
      const hasWindow = typeof window !== "undefined";
      if (hasWindow) {
        window.addEventListener(WIKI_LOCAL_UPDATED_EVENT, listener);
      }

      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ sha: "sha-old-1" }), { status: 200 })
        )
        .mockResolvedValueOnce(new Response(JSON.stringify({}), { status: 200 }));
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      try {
        const res = await deleteWikiVaultFile(
          42,
          "wiki/topics/old-note.md",
          "Remove obsolete page"
        );
        expect(res).toEqual({ path: "wiki/topics/old-note.md", deleted: true });
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect((fetchMock.mock.calls[1][1] as RequestInit).method).toBe(
          "DELETE"
        );

        const remaining = await listCachedWikiFiles(42);
        expect(remaining.map((f) => f.path)).toEqual([
          "wiki/topics/keep-me.md",
        ]);
        if (hasWindow) {
          expect(dispatched).toEqual([
            { userId: 42, path: "wiki/topics/old-note.md" },
          ]);
        }

        // 403 maps cleanly to WikiReadOnlyTokenError
        fetchMock
          .mockResolvedValueOnce(
            new Response(JSON.stringify({ sha: "sha-keep-1" }), { status: 200 })
          )
          .mockResolvedValueOnce(
            new Response(JSON.stringify({ message: "Forbidden" }), {
              status: 403,
            })
          );
        await expect(
          deleteWikiVaultFile(42, "wiki/topics/keep-me.md", "Try delete")
        ).rejects.toBeInstanceOf(WikiReadOnlyTokenError);
      } finally {
        if (hasWindow) {
          window.removeEventListener(WIKI_LOCAL_UPDATED_EVENT, listener);
        }
      }
    });

    it("commitWikiVaultBatch enforces upfront batch caps (12 ops, 3 deletes, duplicate & protected paths) before any fetch", async () => {
      const fetchSpy = vi.fn();
      globalThis.fetch = fetchSpy as unknown as typeof fetch;

      // > 12 ops
      await expect(
        commitWikiVaultBatch(
          7,
          Array.from({ length: 13 }, (_, i) => ({
            type: "create" as const,
            path: `wiki/topics/p${i}.md`,
            content: `# Page ${i}\n`,
          })),
          "Too many ops"
        )
      ).rejects.toThrow(/maximum of 12/i);

      // > 3 deletes
      await expect(
        commitWikiVaultBatch(
          7,
          Array.from({ length: 4 }, (_, i) => ({
            type: "delete" as const,
            path: `wiki/topics/del${i}.md`,
          })),
          "Too many deletes"
        )
      ).rejects.toThrow(/maximum of 3/i);

      // Duplicate normalized path
      await expect(
        commitWikiVaultBatch(
          7,
          [
            { type: "create", path: "wiki/topics/Note.md", content: "# A" },
            {
              type: "update",
              path: "wiki/topics/note.md",
              mode: "append",
              content: "More",
            },
          ],
          "Duplicate"
        )
      ).rejects.toThrow(/Duplicate target path/i);

      // Protected delete path
      await expect(
        commitWikiVaultBatch(
          7,
          [{ type: "delete", path: "wiki/index.md" }],
          "Bad delete"
        )
      ).rejects.toBeInstanceOf(UnsafeWikiWritePathError);

      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("commitWikiVaultBatch runs atomic 1-commit Git Data API flow, updates IndexedDB, and handles 422 conflict & 403", async () => {
      apiMocks.mintWikiGitHubToken.mockResolvedValue({
        access_token: "ghp_batch_rw",
        owner: "aviad",
        repo: "endeavor-wiki",
        branch: "main",
        account_login: "aviad",
      });

      await saveCachedWikiFiles(55, [
        {
          path: "wiki/projects/endeavor.md",
          sha: "blob-existing-1",
          content: "---\ntype: project\nupdated: 2026-12-01\n---\n\n# Endeavor\nInitial notes.\n",
          fetchedAt: "2026-12-20T10:00:00Z",
        },
        {
          path: "wiki/topics/stale.md",
          sha: "blob-stale-1",
          content: "# Stale\n",
          fetchedAt: "2026-12-20T10:00:00Z",
        },
      ]);

      const remoteExistingB64 = encodeUtf8Base64(
        "---\ntype: project\nupdated: 2026-12-01\n---\n\n# Endeavor\nLive remote line.\n"
      );

      let treePostBody: Record<string, unknown> | null = null;
      let patchRefBody: Record<string, unknown> | null = null;
      let blobCounter = 0;

      const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        if (method === "GET" && url.includes("/git/ref/heads/main")) {
          return new Response(
            JSON.stringify({ object: { sha: "head-commit-100" } }),
            { status: 200 }
          );
        }
        if (method === "GET" && url.includes("/git/commits/head-commit-100")) {
          return new Response(
            JSON.stringify({ tree: { sha: "base-tree-100" } }),
            { status: 200 }
          );
        }
        if (method === "GET" && url.includes("/git/trees/base-tree-100")) {
          return new Response(
            JSON.stringify({
              tree: [
                {
                  path: "wiki/projects/endeavor.md",
                  type: "blob",
                  sha: "blob-existing-1",
                },
                {
                  path: "wiki/topics/stale.md",
                  type: "blob",
                  sha: "blob-stale-1",
                },
              ],
            }),
            { status: 200 }
          );
        }
        if (method === "GET" && url.includes("/git/blobs/blob-existing-1")) {
          return new Response(
            JSON.stringify({ encoding: "base64", content: remoteExistingB64 }),
            { status: 200 }
          );
        }
        if (method === "POST" && url.endsWith("/git/blobs")) {
          blobCounter += 1;
          return new Response(
            JSON.stringify({ sha: `new-blob-${blobCounter}` }),
            { status: 201 }
          );
        }
        if (method === "POST" && url.endsWith("/git/trees")) {
          treePostBody = JSON.parse(String(init?.body ?? "{}"));
          return new Response(JSON.stringify({ sha: "new-tree-200" }), {
            status: 201,
          });
        }
        if (method === "POST" && url.endsWith("/git/commits")) {
          return new Response(JSON.stringify({ sha: "new-commit-200" }), {
            status: 201,
          });
        }
        if (method === "PATCH" && url.includes("/git/refs/heads/main")) {
          patchRefBody = JSON.parse(String(init?.body ?? "{}"));
          return new Response(
            JSON.stringify({ object: { sha: "new-commit-200" } }),
            { status: 200 }
          );
        }
        return new Response("Not found", { status: 404 });
      });
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const result = await commitWikiVaultBatch(
        55,
        [
          {
            type: "create",
            path: "wiki/topics/new-concept.md",
            content: "---\ntype: concept\n---\n\n# New Concept\nCreated in batch.",
          },
          {
            type: "update",
            path: "wiki/projects/endeavor.md",
            mode: "append",
            content: "## Phase 25B\nShipped atomic commits.",
          },
          { type: "delete", path: "wiki/topics/stale.md" },
        ],
        "Atomic refactor: add concept, update project, remove stale"
      );

      expect(result.commitSha).toBe("new-commit-200");
      expect(result.parentCommitSha).toBe("head-commit-100");
      expect(result.changedPaths).toEqual([
        "wiki/topics/new-concept.md",
        "wiki/projects/endeavor.md",
      ]);
      expect(result.deletedPaths).toEqual(["wiki/topics/stale.md"]);
      expect(result.commitUrl).toBe(
        "https://github.com/aviad/endeavor-wiki/commit/new-commit-200"
      );
      expect(patchRefBody).toEqual({ sha: "new-commit-200", force: false });

      // Tree POST includes base_tree and sha: null for deleted file
      expect(treePostBody).toMatchObject({
        base_tree: "base-tree-100",
        tree: [
          { path: "wiki/topics/new-concept.md", sha: "new-blob-1" },
          { path: "wiki/projects/endeavor.md", sha: "new-blob-2" },
          { path: "wiki/topics/stale.md", sha: null },
        ],
      });

      // Local IndexedDB reflects live merged append + new file + deleted stale file
      const cachedAfter = await listCachedWikiFiles(55);
      const cachedPaths = cachedAfter.map((f) => f.path).sort();
      expect(cachedPaths).toEqual([
        "wiki/projects/endeavor.md",
        "wiki/topics/new-concept.md",
      ]);
      const updatedEndeavor = cachedAfter.find(
        (f) => f.path === "wiki/projects/endeavor.md"
      );
      expect(updatedEndeavor?.content).toContain("Live remote line.");
      expect(updatedEndeavor?.content).toContain("## Phase 25B");
      expect(updatedEndeavor?.content).not.toContain("updated: 2026-12-01");

      // 422 non-fast-forward conflict returns clear retry message
      const conflictFetch = vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        if (method === "PATCH" && url.includes("/git/refs/heads/main")) {
          return new Response(
            JSON.stringify({ message: "Update is not a fast forward" }),
            { status: 422 }
          );
        }
        return fetchMock(url, init);
      });
      globalThis.fetch = conflictFetch as unknown as typeof fetch;

      await expect(
        commitWikiVaultBatch(
          55,
          [
            {
              type: "update",
              path: "wiki/projects/endeavor.md",
              mode: "replace",
              content: "# Replaced\n",
            },
          ],
          "Conflict test"
        )
      ).rejects.toThrow(/changed remotely/i);

      // createOnly collision throws WikiFileAlreadyExistsError
      globalThis.fetch = fetchMock as unknown as typeof fetch;
      await expect(
        commitWikiVaultBatch(
          55,
          [
            {
              type: "create",
              path: "wiki/projects/endeavor.md",
              content: "# Dup\n",
            },
          ],
          "Already exists"
        )
      ).rejects.toBeInstanceOf(WikiFileAlreadyExistsError);
    });

    it("buildWikiDirectory excludes #no-wiki pages (frontmatter, title, preamble) and wiki/skills/*", () => {
      const files = [
        {
          path: "wiki/projects/endeavor.md",
          sha: "1",
          content: "---\ntitle: Endeavor App\ntype: project\n---\n# Endeavor\nBody.",
          fetchedAt: "2026-12-30T00:00:00Z",
        },
        {
          path: "wiki/private/secret-fm.md",
          sha: "2",
          content: "---\ntags: [no-wiki]\n---\n# Secret FM\nHidden.",
          fetchedAt: "2026-12-30T00:00:00Z",
        },
        {
          path: "wiki/private/secret-title.md",
          sha: "3",
          content: "# Private Notes #no-wiki\nHidden.",
          fetchedAt: "2026-12-30T00:00:00Z",
        },
        {
          path: "wiki/private/secret-preamble.md",
          sha: "4",
          content: "#no-wiki\n\nHidden body.",
          fetchedAt: "2026-12-30T00:00:00Z",
        },
        {
          path: "wiki/skills/ingest.md",
          sha: "5",
          content: "# Skill\nInternal skill.",
          fetchedAt: "2026-12-30T00:00:00Z",
        },
      ];

      const dir = buildWikiDirectory(files);
      expect(dir).toContain("`wiki/projects/endeavor.md` — Endeavor App");
      expect(dir).not.toContain("secret-fm");
      expect(dir).not.toContain("secret-title");
      expect(dir).not.toContain("secret-preamble");
      expect(dir).not.toContain("wiki/skills/ingest.md");
    });

    it("parses endeavor-read requests safely and loadRequestedWikiPages enforces caps and #no-wiki filtering", async () => {
      const raw = [
        "```endeavor-read",
        JSON.stringify({
          paths: [
            "wiki/projects/endeavor.md",
            "wiki/private/hidden.md",
            "wiki/skills/ingest.md",
            "../etc/passwd.md",
            "wiki/topics/design.md",
            "wiki/topics/extra-1.md",
            "wiki/topics/extra-2.md",
            "wiki/topics/extra-3.md",
          ],
        }),
        "```",
      ].join("\n");

      const parsed = parseLibrarianResponse(raw);
      expect(parsed.reply).toBe("");
      expect(parsed.actions).toEqual([]);
      // Invalid paths dropped & capped at max 4 valid paths
      expect(parsed.readRequests).toEqual([
        "wiki/projects/endeavor.md",
        "wiki/private/hidden.md",
        "wiki/topics/design.md",
        "wiki/topics/extra-1.md",
      ]);

      await saveCachedWikiFiles(88, [
        {
          path: "wiki/projects/endeavor.md",
          sha: "a",
          content: "# Endeavor\nPublic project notes.\n\nPrivate line #no-wiki.",
          fetchedAt: "2026-12-30T00:00:00Z",
        },
        {
          path: "wiki/private/hidden.md",
          sha: "b",
          content: "---\nno_wiki: true\n---\n# Secret\nTop secret!",
          fetchedAt: "2026-12-30T00:00:00Z",
        },
        {
          path: "wiki/topics/design.md",
          sha: "c",
          content: `# Design\n${"x".repeat(2000)}`,
          fetchedAt: "2026-12-30T00:00:00Z",
        },
      ]);

      const loaded = await loadRequestedWikiPages(88, parsed.readRequests, {
        maxFiles: 4,
        maxChars: 1200,
      });
      expect(loaded.loaded.map((p) => p.path)).toEqual([
        "wiki/projects/endeavor.md",
        "wiki/topics/design.md",
      ]);
      expect(loaded.loaded[0].content).toContain("Public project notes.");
      expect(loaded.loaded[0].content).not.toContain("Private line");
      expect(loaded.skippedNoWiki).toEqual(["wiki/private/hidden.md"]);
      expect(loaded.missing).toEqual(["wiki/topics/extra-1.md"]);
      expect(loaded.formattedContext).not.toContain("Top secret!");
      expect(
        loaded.loaded.reduce((sum, p) => sum + p.content.length, 0)
      ).toBeLessThanOrEqual(1200);
    });

    it("rankWikiFilesForQuery considers recent conversation turns for explicit [[wikilink]] and wiki/... paths", () => {
      const files = [
        {
          path: "wiki/topics/coffee.md",
          sha: "1",
          content: "# Coffee\nPour-over recipes.",
          fetchedAt: "2026-12-30T00:00:00Z",
        },
        {
          path: "wiki/projects/endeavor.md",
          sha: "2",
          content: "# Endeavor\nProductivity PWA.",
          fetchedAt: "2026-12-29T00:00:00Z",
        },
      ];

      const ranked = rankWikiFilesForQuery(files, "Can you add a section to it?", 1, [
        {
          role: "user",
          content: "Let's look at [[projects/endeavor]] from wiki/projects/endeavor.md",
        },
      ]);
      expect(ranked).toHaveLength(1);
      expect(ranked[0].path).toBe("wiki/projects/endeavor.md");
    });

    it("auto-groups 2+ standalone wiki write actions into a single atomic wiki_batch card", () => {
      const raw = [
        "I prepared a clean refactor across two pages.",
        "```endeavor-actions",
        JSON.stringify({
          actions: [
            {
              type: "wiki_create",
              path: "wiki/topics/clean-code.md",
              content: "# Clean Code\nNotes.",
              reason: "Extract topic",
            },
            {
              type: "wiki_update",
              path: "wiki/projects/endeavor.md",
              mode: "append",
              content: "See [[topics/clean-code]].",
              reason: "Link new topic",
            },
            {
              type: "todo_create",
              parent_id: 4,
              title: "Review new wiki note",
              reason: "Follow up",
            },
          ],
        }),
        "```",
      ].join("\n");

      const parsed = parseLibrarianResponse(raw);
      expect(parsed.actions).toHaveLength(2);
      expect(parsed.actions[0].type).toBe("wiki_batch");
      expect(parsed.actions[0].wiki_operations).toHaveLength(2);
      expect(parsed.actions[0].wiki_operations?.map((o) => o.path)).toEqual([
        "wiki/topics/clean-code.md",
        "wiki/projects/endeavor.md",
      ]);
      expect(parsed.actions[1].type).toBe("todo_create");
    });

    it("enforces shouldAutoApplyAction strictly across review, safe_auto, and free_range modes", () => {
      const todoCreate: ChatProposedAction = {
        id: "1",
        type: "todo_create",
        title: "Buy milk",
        reason: "r",
        status: "pending",
      };
      const todoDelete: ChatProposedAction = {
        id: "2",
        type: "todo_delete",
        node_id: 5,
        reason: "r",
        status: "pending",
      };
      const wikiCreate: ChatProposedAction = {
        id: "3",
        type: "wiki_create",
        wiki_path: "wiki/topics/test.md",
        wiki_content: "# Test\n",
        reason: "r",
        status: "pending",
      };
      const wikiAppend: ChatProposedAction = {
        id: "4",
        type: "wiki_update",
        wiki_path: "wiki/topics/test.md",
        wiki_mode: "append",
        wiki_content: "More notes",
        reason: "r",
        status: "pending",
      };
      const wikiReplace: ChatProposedAction = {
        id: "5",
        type: "wiki_update",
        wiki_path: "wiki/topics/test.md",
        wiki_mode: "replace",
        wiki_content: "# Full replace\n",
        reason: "r",
        status: "pending",
      };
      const wikiDelete: ChatProposedAction = {
        id: "6",
        type: "wiki_delete",
        wiki_path: "wiki/topics/old.md",
        reason: "r",
        status: "pending",
      };
      const wikiBatch: ChatProposedAction = {
        id: "7",
        type: "wiki_batch",
        wiki_operations: [
          {
            id: "op1",
            type: "create",
            path: "wiki/topics/a.md",
            content: "# A",
            included: true,
          },
          {
            id: "op2",
            type: "delete",
            path: "wiki/topics/b.md",
            included: true,
          },
        ],
        reason: "r",
        status: "pending",
      };
      const rulebook: ChatProposedAction = {
        id: "8",
        type: "rulebook_append",
        rule_lines: ["Never ignore me"],
        reason: "r",
        status: "pending",
      };
      const protectedDelete: ChatProposedAction = {
        id: "9",
        type: "wiki_delete",
        wiki_path: "wiki/index.md",
        reason: "r",
        status: "pending",
      };

      // review: always false
      for (const act of [
        todoCreate,
        todoDelete,
        wikiCreate,
        wikiAppend,
        wikiReplace,
        wikiDelete,
        wikiBatch,
        rulebook,
      ]) {
        expect(shouldAutoApplyAction(act, "review")).toBe(false);
      }

      // safe_auto: ONLY todo_create, calendar_create, wiki_create, single wiki_update(append)
      expect(shouldAutoApplyAction(todoCreate, "safe_auto")).toBe(true);
      expect(isSafeForAutoApply(wikiCreate)).toBe(true);
      expect(shouldAutoApplyAction(wikiAppend, "safe_auto")).toBe(true);
      expect(shouldAutoApplyAction(wikiReplace, "safe_auto")).toBe(false);
      expect(shouldAutoApplyAction(wikiDelete, "safe_auto")).toBe(false);
      expect(shouldAutoApplyAction(wikiBatch, "safe_auto")).toBe(false);
      expect(shouldAutoApplyAction(todoDelete, "safe_auto")).toBe(false);
      expect(shouldAutoApplyAction(rulebook, "safe_auto")).toBe(false);

      // free_range: app + single/batch vault edits within caps; rulebook & protected paths ALWAYS false
      expect(shouldAutoApplyAction(todoDelete, "free_range")).toBe(true);
      expect(shouldAutoApplyAction(wikiReplace, "free_range")).toBe(true);
      expect(shouldAutoApplyAction(wikiDelete, "free_range")).toBe(true);
      expect(shouldAutoApplyAction(wikiBatch, "free_range")).toBe(true);
      expect(shouldAutoApplyAction(rulebook, "free_range")).toBe(false);
      expect(shouldAutoApplyAction(protectedDelete, "free_range")).toBe(false);
    });

    it("executeChatAction handles wiki_create, wiki_update (append/replace), wiki_delete, and wiki_batch respecting excluded ops", async () => {
      apiMocks.mintWikiGitHubToken.mockResolvedValue({
        access_token: "ghp_exec_rw",
        owner: "aviad",
        repo: "endeavor-wiki",
        branch: "main",
        account_login: "aviad",
      });

      const qc = new QueryClient();
      const invalidateSpy = vi.spyOn(qc, "invalidateQueries");

      // 1. wiki_create via Contents API
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(new Response("Not Found", { status: 404 }))
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ content: { sha: "sha-new-1" } }), {
            status: 201,
          })
        );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const createRes = await executeChatAction({
        userId: 91,
        queryClient: qc,
        action: {
          id: "a1",
          type: "wiki_create",
          wiki_path: "wiki/topics/rust.md",
          wiki_content: "# Rust\nSystems language.",
          reason: "New topic",
          status: "pending",
        },
      });
      expect(createRes.appliedResult.path).toBe("wiki/topics/rust.md");
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["wiki"] });

      // 2. wiki_batch excluding unchecked op commits only checked op
      let committedPaths: string[] = [];
      const batchFetch = vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        if (method === "GET" && url.includes("/git/ref/heads/main")) {
          return new Response(JSON.stringify({ object: { sha: "h1" } }), {
            status: 200,
          });
        }
        if (method === "GET" && url.includes("/git/commits/h1")) {
          return new Response(JSON.stringify({ tree: { sha: "t1" } }), {
            status: 200,
          });
        }
        if (method === "GET" && url.includes("/git/trees/t1")) {
          return new Response(JSON.stringify({ tree: [] }), { status: 200 });
        }
        if (method === "POST" && url.endsWith("/git/blobs")) {
          return new Response(JSON.stringify({ sha: "b1" }), { status: 201 });
        }
        if (method === "POST" && url.endsWith("/git/trees")) {
          const parsed = JSON.parse(String(init?.body ?? "{}")) as {
            tree: Array<{ path: string }>;
          };
          committedPaths = parsed.tree.map((t) => t.path);
          return new Response(JSON.stringify({ sha: "t2" }), { status: 201 });
        }
        if (method === "POST" && url.endsWith("/git/commits")) {
          return new Response(JSON.stringify({ sha: "abcdef1234567" }), {
            status: 201,
          });
        }
        if (method === "PATCH" && url.includes("/git/refs/heads/main")) {
          return new Response(
            JSON.stringify({ object: { sha: "abcdef1234567" } }),
            { status: 200 }
          );
        }
        return new Response("Not found", { status: 404 });
      });
      globalThis.fetch = batchFetch as unknown as typeof fetch;

      const batchRes = await executeChatAction({
        userId: 91,
        queryClient: qc,
        action: {
          id: "b-exec",
          type: "wiki_batch",
          wiki_operations: [
            {
              id: "op-keep",
              type: "create",
              path: "wiki/topics/kept.md",
              content: "# Kept",
              included: true,
            },
            {
              id: "op-skip",
              type: "create",
              path: "wiki/topics/skipped.md",
              content: "# Skipped",
              included: false,
            },
          ],
          wiki_commit_message: "Only kept file",
          reason: "Batch test",
          status: "pending",
        },
      });
      expect(committedPaths).toEqual(["wiki/topics/kept.md"]);
      expect(batchRes.appliedResult.commitSha).toBe("abcdef1234567");
      expect(batchRes.summary).toContain("abcdef1");
    });
  });

  describe("Stage 26A — Live Missions Control & Natural-Voice Journal Append", () => {
    it("parses mission_upsert, mission_swap, and journal_append while rejecting destructive journal action types", () => {
      const raw = [
        "Got it — ready to update your missions and add your reflection.",
        "```endeavor-actions",
        JSON.stringify({
          actions: [
            {
              type: "mission_upsert",
              cadence: "daily",
              mode: "add",
              missions: [
                {
                  title: "20-minute walk",
                  reason: "Clear head after study",
                  due_date: "2026-12-31",
                },
              ],
              reason: "User requested daily movement",
            },
            {
              type: "mission_swap",
              cadence: "weekly",
              replace_node_id: 42,
              title: "Finish Endeavor Stage 26A",
              reason: "Higher priority this week",
            },
            {
              type: "journal_append",
              date: "2026-12-31",
              text: "היום הצלחתי להתמקד ולהתקדם יפה בפרויקט.",
              reason: "User asked to append a reflection",
            },
            {
              type: "journal_replace",
              date: "2026-12-31",
              text: "Should be ignored",
              reason: "Disallowed",
            },
            {
              type: "journal_delete",
              date: "2026-12-31",
              reason: "Disallowed",
            },
          ],
        }),
        "```",
      ].join("\n");

      const parsed = parseLibrarianResponse(raw);
      expect(parsed.actions).toHaveLength(3);
      expect(parsed.actions[0]).toMatchObject({
        type: "mission_upsert",
        mission_cadence: "daily",
        mission_mode: "add",
        missions: [
          {
            title: "20-minute walk",
            reason: "Clear head after study",
            due_date: "2026-12-31",
          },
        ],
      });
      expect(parsed.actions[1]).toMatchObject({
        type: "mission_swap",
        mission_cadence: "weekly",
        replace_node_id: 42,
        title: "Finish Endeavor Stage 26A",
      });
      expect(parsed.actions[2]).toMatchObject({
        type: "journal_append",
        journal_date: "2026-12-31",
        journal_text: "היום הצלחתי להתמקד ולהתקדם יפה בפרויקט.",
      });
    });

    it("includes active mission id and cadence plus natural-voice journal rules in assembled context", async () => {
      apiMocks.todoGetView.mockResolvedValueOnce({
        current: null,
        breadcrumbs: [],
        items: [],
      });
      apiMocks.todoGetMissions.mockResolvedValueOnce({
        daily: {
          cadence: "daily",
          list_id: 1,
          title: "Daily Missions",
          mission_period: "2026-12-31",
          total_tasks: 1,
          completed_tasks: 0,
          completion_percent: 0,
          tasks: [
            {
              id: 501,
              parent_id: 1,
              title: "Read 15 pages",
              is_list: false,
              is_completed: false,
              due_date: null,
              position: 0,
              created_at: "2026-12-31T06:00:00Z",
              completed_at: null,
              total_tasks: 0,
              completed_tasks: 0,
              child_count: 0,
              completion_percent: 0,
            },
          ],
        },
        weekly: {
          cadence: "weekly",
          list_id: null,
          title: "Weekly Missions",
          mission_period: null,
          total_tasks: 0,
          completed_tasks: 0,
          completion_percent: 0,
          tasks: [],
        },
        monthly: {
          cadence: "monthly",
          list_id: null,
          title: "Monthly Missions",
          mission_period: null,
          total_tasks: 0,
          completed_tasks: 0,
          completion_percent: 0,
          tasks: [],
        },
      });

      const ctx = await assembleLibrarianContext({
        userId: 55,
        userTimezone: "Asia/Jerusalem",
        query: "Swap my reading mission",
        sources: { vault: false, journal: false, tasks: true, calendar: false },
      });

      expect(ctx.systemPrompt).toContain("[MISSIONS cadence=daily]");
      expect(ctx.systemPrompt).toContain("id=501 cadence=daily");
      expect(ctx.systemPrompt).toContain("Journal Append Voice Rule");
      expect(ctx.systemPrompt).toContain("NEVER wrap `journal_append`");
    });

    it("enforces 3-level autonomy policy for mission_upsert, mission_swap, and journal_append", () => {
      const missionAdd: ChatProposedAction = {
        id: "m-add",
        type: "mission_upsert",
        mission_cadence: "daily",
        mission_mode: "add",
        missions: [{ title: "Stretch", reason: "Mobility" }],
        reason: "Add mission",
        status: "pending",
      };
      const missionReplace: ChatProposedAction = {
        ...missionAdd,
        id: "m-rep",
        mission_mode: "replace",
      };
      const missionSwap: ChatProposedAction = {
        id: "m-swap",
        type: "mission_swap",
        mission_cadence: "weekly",
        replace_node_id: 99,
        title: "Refactor API",
        reason: "Swap",
        status: "pending",
      };
      const journalAppend: ChatProposedAction = {
        id: "j-app",
        type: "journal_append",
        journal_date: "2026-12-31",
        journal_text: "Quiet productive evening.",
        reason: "Append diary note",
        status: "pending",
      };

      // review -> never auto-applies
      for (const act of [missionAdd, missionReplace, missionSwap, journalAppend]) {
        expect(shouldAutoApplyAction(act, "review")).toBe(false);
      }

      // safe_auto -> mission_upsert(add) and journal_append ONLY; replace & swap require approval
      expect(shouldAutoApplyAction(missionAdd, "safe_auto")).toBe(true);
      expect(shouldAutoApplyAction(journalAppend, "safe_auto")).toBe(true);
      expect(shouldAutoApplyAction(missionReplace, "safe_auto")).toBe(false);
      expect(shouldAutoApplyAction(missionSwap, "safe_auto")).toBe(false);

      // free_range -> all valid mission actions + journal_append auto-apply
      expect(shouldAutoApplyAction(missionAdd, "free_range")).toBe(true);
      expect(shouldAutoApplyAction(missionReplace, "free_range")).toBe(true);
      expect(shouldAutoApplyAction(missionSwap, "free_range")).toBe(true);
      expect(shouldAutoApplyAction(journalAppend, "free_range")).toBe(true);
    });

    it("executes mission_upsert and mission_swap, syncing wiki/missions tracker and gracefully falling back on read-only PAT", async () => {
      const missionsPayload = {
        daily: {
          cadence: "daily" as const,
          list_id: 1,
          title: "Daily Missions",
          mission_period: "2026-12-31",
          total_tasks: 1,
          completed_tasks: 0,
          completion_percent: 0,
          tasks: [
            {
              id: 201,
              parent_id: 1,
              title: "Walk 20 min",
              is_list: false,
              is_completed: false,
              due_date: null,
              position: 0,
              created_at: "2026-12-31T08:00:00Z",
              completed_at: null,
              agent_reason: "Fresh air",
              total_tasks: 0,
              completed_tasks: 0,
              child_count: 0,
              completion_percent: 0,
            },
          ],
        },
        weekly: {
          cadence: "weekly" as const,
          list_id: 2,
          title: "Weekly Missions",
          mission_period: "shabbat-2026-12-26",
          total_tasks: 1,
          completed_tasks: 0,
          completion_percent: 0,
          tasks: [
            {
              id: 301,
              parent_id: 2,
              title: "Ship Stage 26A",
              is_list: false,
              is_completed: false,
              due_date: null,
              position: 0,
              created_at: "2026-12-31T08:00:00Z",
              completed_at: null,
              agent_reason: "Milestone",
              total_tasks: 0,
              completed_tasks: 0,
              child_count: 0,
              completion_percent: 0,
            },
          ],
        },
        monthly: {
          cadence: "monthly" as const,
          list_id: null,
          title: "Monthly Missions",
          mission_period: null,
          total_tasks: 0,
          completed_tasks: 0,
          completion_percent: 0,
          tasks: [],
        },
      };

      apiMocks.todoManageMissions.mockResolvedValue(missionsPayload);
      apiMocks.mintWikiGitHubToken.mockResolvedValue({
        access_token: "ghp_missions_rw",
        owner: "aviad",
        repo: "endeavor-wiki",
        branch: "main",
        account_login: "aviad",
      });

      let uploadedTrackerMarkdown = "";
      globalThis.fetch = vi
        .fn()
        .mockResolvedValueOnce(new Response("Not Found", { status: 404 }))
        .mockImplementationOnce(async (_url: string, init?: RequestInit) => {
          const body = JSON.parse(String(init?.body ?? "{}")) as { content: string };
          uploadedTrackerMarkdown = decodeUtf8Base64(body.content);
          return new Response(JSON.stringify({ content: { sha: "sha-m-1" } }), {
            status: 201,
          });
        }) as unknown as typeof fetch;

      const qc = new QueryClient();
      const invalidateSpy = vi.spyOn(qc, "invalidateQueries");

      const upsertRes = await executeChatAction({
        userId: 92,
        userTimezone: "UTC",
        queryClient: qc,
        action: {
          id: "act-m1",
          type: "mission_upsert",
          mission_cadence: "daily",
          mission_mode: "add",
          missions: [{ title: "Walk 20 min", reason: "Fresh air" }],
          reason: "Daily habit",
          status: "pending",
        },
      });

      expect(apiMocks.todoManageMissions).toHaveBeenCalledWith({
        cadence: "daily",
        mode: "add",
        period: undefined,
        missions: [{ title: "Walk 20 min", reason: "Fresh air", due_date: null }],
      });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["todos"] });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["wiki"] });
      expect(upsertRes.appliedResult.vaultTrackerSynced).toBe(true);
      expect(uploadedTrackerMarkdown).toContain("## Active Period");
      expect(uploadedTrackerMarkdown).toContain("- [ ] Walk 20 min — _Fresh air_");

      // Read-only PAT (403 on PUT): mission_swap STILL succeeds with non-blocking notice
      globalThis.fetch = vi
        .fn()
        .mockResolvedValueOnce(new Response("Not Found", { status: 404 }))
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ message: "Resource not accessible by personal access token" }), {
            status: 403,
          })
        ) as unknown as typeof fetch;

      const swapRes = await executeChatAction({
        userId: 92,
        userTimezone: "UTC",
        queryClient: qc,
        action: {
          id: "act-m2",
          type: "mission_swap",
          mission_cadence: "weekly",
          replace_node_id: 301,
          title: "Ship Stage 26A",
          reason: "Milestone",
          status: "pending",
        },
      });

      expect(apiMocks.todoManageMissions).toHaveBeenLastCalledWith({
        cadence: "weekly",
        mode: "swap",
        period: undefined,
        replace_node_id: 301,
        missions: [{ title: "Ship Stage 26A", reason: "Milestone", due_date: null }],
      });
      expect(swapRes.appliedResult.vaultTrackerSynced).toBe(false);
      expect(swapRes.appliedResult.note).toContain("Contents: Read and write");
    });

    it("executes journal_append keeping ## Activity Log at bottom, pushing only target date to active GitHub/Drive provider, and falling back locally offline", async () => {
      await saveLocalEntry(93, {
        date: "2026-12-31",
        title: "Year End",
        content: "Morning coffee by the window.\n\n## Activity Log\n\n- [x] 09:00 — Shipped Stage 25B",
        updatedAt: "2026-12-31T09:00:00.000Z",
        bookmarked: true,
        loggedActivityIds: ["task:1"],
        driveFileId: "drv-123",
        githubSha: "sha-old",
        dirty: false,
      });

      // 1. Active provider = GitHub -> calls syncJournalWithGitHub for ONLY that date
      journalSyncMocks.syncJournalWithGitHub.mockResolvedValueOnce({
        uploaded: 1,
        downloaded: 0,
        conflicts: 0,
        totalEntries: 1,
      });

      const ghRes = await executeChatAction({
        userId: 93,
        userTimezone: "Asia/Jerusalem",
        storageProvider: "github",
        action: {
          id: "j-1",
          type: "journal_append",
          journal_date: "2026-12-31",
          journal_text: "הערב היה שקט ופרודוקטיבי.",
          reason: "Append evening note",
          status: "pending",
        },
      });

      expect(ghRes.appliedResult.journalDate).toBe("2026-12-31");
      expect(ghRes.appliedResult.journalSynced).toBe(true);
      expect(journalSyncMocks.syncJournalWithGitHub).toHaveBeenCalledWith(93, {
        uploadDates: ["2026-12-31"],
        pullRemote: false,
      });
      expect(journalSyncMocks.syncJournalWithDrive).not.toHaveBeenCalled();

      const updatedEntries = await listLocalEntries(93);
      expect(updatedEntries).toHaveLength(1);
      const entry = updatedEntries[0];
      expect(entry.title).toBe("Year End");
      expect(entry.bookmarked).toBe(true);
      expect(entry.loggedActivityIds).toEqual(["task:1"]);
      expect(entry.driveFileId).toBe("drv-123");
      expect(entry.githubSha).toBe("sha-old");
      // New prose inserted BEFORE ## Activity Log, keeping Activity Log strictly at the bottom!
      const proseIdx = entry.content.indexOf("הערב היה שקט ופרודוקטיבי.");
      const actIdx = entry.content.indexOf("## Activity Log");
      expect(proseIdx).toBeGreaterThan(entry.content.indexOf("Morning coffee"));
      expect(actIdx).toBeGreaterThan(proseIdx);

      // 2. Active provider = Google Drive -> calls syncJournalWithDrive for ONLY that date
      journalSyncMocks.syncJournalWithDrive.mockResolvedValueOnce({
        uploaded: 1,
        downloaded: 0,
        conflicts: 0,
        totalEntries: 1,
      });
      const drvRes = await executeChatAction({
        userId: 93,
        userTimezone: "UTC",
        storageProvider: "google_drive",
        action: {
          id: "j-2",
          type: "journal_append",
          journal_date: "2026-12-31",
          journal_text: "Second thought before sleep.",
          reason: "Append note",
          status: "pending",
        },
      });
      expect(drvRes.appliedResult.journalSynced).toBe(true);
      expect(journalSyncMocks.syncJournalWithDrive).toHaveBeenCalledWith(93, {
        uploadDates: ["2026-12-31"],
        pullRemote: false,
      });

      // 3. Offline / cloud auth error -> keeps entry safely saved locally (dirty: true) with clear notice
      journalSyncMocks.syncJournalWithDrive.mockRejectedValueOnce(
        new Error("Offline")
      );
      const offlineRes = await executeChatAction({
        userId: 93,
        userTimezone: "UTC",
        storageProvider: "google_drive",
        action: {
          id: "j-3",
          type: "journal_append",
          journal_date: "2026-12-30",
          journal_text: "Offline reflection saved safely.",
          reason: "Append offline",
          status: "pending",
        },
      });
      expect(offlineRes.appliedResult.journalDate).toBe("2026-12-30");
      expect(offlineRes.appliedResult.journalSynced).toBe(false);
      expect(offlineRes.summary).toBe(
        "Saved locally to Journal (2026-12-30) — tap Sync in Journal when reconnected"
      );
      const offlineEntries = await listLocalEntries(93);
      const dec30 = offlineEntries.find((e) => e.date === "2026-12-30");
      expect(dec30?.dirty).toBe(true);
      expect(dec30?.content).toBe("Offline reflection saved safely.");
    });
  });

  describe("Stage 26B — Trigger GitHub Actions Librarian Routines From Inside Chat", () => {
    it("enforces strict workflow allowlist in validator and parser", () => {
      expect(validateWikiWorkflowDispatch("nightly-wiki.yml", "ingest")).toEqual({
        workflow: "nightly-wiki.yml",
        inputKey: "mode",
        inputValue: "ingest",
      });
      expect(
        validateWikiWorkflowDispatch(
          ".github/workflows/librarian-routines.yml",
          "MISSIONS-WEEKLY"
        )
      ).toEqual({
        workflow: "librarian-routines.yml",
        inputKey: "routine",
        inputValue: "missions-weekly",
      });
      expect(() =>
        validateWikiWorkflowDispatch("deploy-prod.yml", "ingest")
      ).toThrow(/not allowlisted/i);
      expect(() =>
        validateWikiWorkflowDispatch("nightly-wiki.yml", "drop-table")
      ).toThrow(/not allowed/i);

      const parsed = parseLibrarianResponse(
        [
          "Running your requested Librarian routine.",
          "```endeavor-actions",
          JSON.stringify({
            actions: [
              {
                type: "workflow_dispatch",
                workflow: "nightly-wiki.yml",
                input_value: "enrich",
                label: "Nightly Librarian · Enrich",
                reason: "User asked to enrich the vault",
              },
              {
                type: "workflow_dispatch",
                workflow: "evil.yml",
                input_value: "pwn",
                reason: "Should be dropped",
              },
              {
                type: "workflow_dispatch",
                workflow: "librarian-routines.yml",
                input_value: "unknown-routine",
                reason: "Should be dropped",
              },
            ],
          }),
          "```",
        ].join("\n")
      );

      expect(parsed.actions).toHaveLength(1);
      expect(parsed.actions[0]).toMatchObject({
        type: "workflow_dispatch",
        workflow: "nightly-wiki.yml",
        input_value: "enrich",
        label: "Nightly Librarian · Enrich",
      });
    });

    it("dispatchWikiWorkflow handles 204 success, 401 reconnect, 403 WikiActionsPermissionError, and 404 not found", async () => {
      apiMocks.mintWikiGitHubToken.mockResolvedValue({
        access_token: "ghp_actions_pat",
        owner: "aviad",
        repo: "Endeavor-Library",
        branch: "main",
        account_login: "aviad",
      });

      // 1. 204 No Content success
      let capturedUrl = "";
      let capturedBody: Record<string, unknown> = {};
      let capturedHeaders = new Headers();
      globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
        capturedUrl = String(url);
        capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        capturedHeaders = new Headers(init?.headers);
        return new Response(null, { status: 204 });
      }) as unknown as typeof fetch;

      const dispatched = await dispatchWikiWorkflow(
        94,
        "librarian-routines.yml",
        "all-morning"
      );
      expect(capturedUrl).toContain(
        "/repos/aviad/Endeavor-Library/actions/workflows/librarian-routines.yml/dispatches"
      );
      expect(capturedHeaders.get("Authorization")).toBe("Bearer ghp_actions_pat");
      expect(capturedHeaders.get("Accept")).toBe("application/vnd.github+json");
      expect(capturedHeaders.get("X-GitHub-Api-Version")).toBe("2022-11-28");
      expect(capturedHeaders.get("Content-Type")).toBe("application/json");
      expect(capturedBody).toEqual({
        ref: "main",
        inputs: { routine: "all-morning" },
      });
      expect(dispatched).toMatchObject({
        workflow: "librarian-routines.yml",
        inputValue: "all-morning",
        owner: "aviad",
        repo: "Endeavor-Library",
        branch: "main",
      });

      // 2. 403 -> WikiActionsPermissionError
      globalThis.fetch = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ message: "Forbidden" }), { status: 403 })
        ) as unknown as typeof fetch;
      await expect(
        dispatchWikiWorkflow(94, "nightly-wiki.yml", "ingest")
      ).rejects.toThrow(WikiActionsPermissionError);

      // 3. 404 -> WikiWorkflowNotFoundError
      globalThis.fetch = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ message: "Not Found" }), { status: 404 })
        ) as unknown as typeof fetch;
      await expect(
        dispatchWikiWorkflow(94, "nightly-wiki.yml", "lint")
      ).rejects.toThrow(WikiWorkflowNotFoundError);

      // 4. 401 -> WikiReconnectRequiredError & clears RAM token
      globalThis.fetch = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ message: "Bad credentials" }), {
            status: 401,
          })
        ) as unknown as typeof fetch;
      await expect(
        dispatchWikiWorkflow(94, "nightly-wiki.yml", "ingest")
      ).rejects.toThrow(WikiReconnectRequiredError);
    });

    it("pollWikiWorkflowRun matches newest run at/after triggeredAfterIso - 15s, validates https://github.com/ htmlUrl, and maps 403", async () => {
      apiMocks.mintWikiGitHubToken.mockResolvedValue({
        access_token: "ghp_poll_pat",
        owner: "aviad",
        repo: "Endeavor-Library",
        branch: "main",
        account_login: "aviad",
      });

      const triggerIso = "2026-12-31T02:00:00.000Z";
      globalThis.fetch = vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            workflow_runs: [
              {
                id: 1001,
                status: "completed",
                conclusion: "success",
                html_url: "https://github.com/aviad/Endeavor-Library/actions/runs/1001",
                created_at: "2026-12-31T01:50:00.000Z", // too old
                updated_at: "2026-12-31T01:51:00.000Z",
              },
              {
                id: 1002,
                status: "in_progress",
                conclusion: null,
                html_url: "https://github.com/aviad/Endeavor-Library/actions/runs/1002",
                created_at: "2026-12-31T01:59:52.000Z", // within -15s clock skew
                updated_at: "2026-12-31T02:00:05.000Z",
              },
              {
                id: 1003,
                status: "completed",
                conclusion: "success",
                html_url: "https://github.com/aviad/Endeavor-Library/actions/runs/1003",
                created_at: "2026-12-31T02:00:04.000Z", // newest match
                updated_at: "2026-12-31T02:01:10.000Z",
              },
            ],
          }),
          { status: 200 }
        )
      ) as unknown as typeof fetch;

      const matched = await pollWikiWorkflowRun(95, "nightly-wiki.yml", triggerIso);
      expect(matched).toEqual({
        id: 1003,
        status: "completed",
        conclusion: "success",
        htmlUrl: "https://github.com/aviad/Endeavor-Library/actions/runs/1003",
        createdAt: "2026-12-31T02:00:04.000Z",
        updatedAt: "2026-12-31T02:01:10.000Z",
      });

      // Unsafe non-GitHub html_url is blanked out safely
      globalThis.fetch = vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            workflow_runs: [
              {
                id: 1004,
                status: "queued",
                conclusion: null,
                html_url: "javascript:alert(1)",
                created_at: "2026-12-31T02:00:10.000Z",
                updated_at: "2026-12-31T02:00:10.000Z",
              },
            ],
          }),
          { status: 200 }
        )
      ) as unknown as typeof fetch;

      const sanitized = await pollWikiWorkflowRun(95, "nightly-wiki.yml", triggerIso);
      expect(sanitized?.htmlUrl).toBe("");

      // 403 -> WikiActionsPermissionError
      globalThis.fetch = vi
        .fn()
        .mockResolvedValueOnce(new Response("Forbidden", { status: 403 })) as unknown as typeof fetch;
      await expect(
        pollWikiWorkflowRun(95, "nightly-wiki.yml", triggerIso)
      ).rejects.toThrow(WikiActionsPermissionError);
    });

    it("enforces autonomy gating for workflow_dispatch and invalidates wiki + todos/proposals on post-run sync", async () => {
      const validWorkflow: ChatProposedAction = {
        id: "wf-1",
        type: "workflow_dispatch",
        workflow: "librarian-routines.yml",
        input_value: "all-morning",
        label: "Librarian Routines · Morning",
        reason: "User requested morning routine",
        status: "pending",
      };
      const invalidWorkflow: ChatProposedAction = {
        ...validWorkflow,
        id: "wf-bad",
        input_value: "not-allowed",
      };

      expect(shouldAutoApplyAction(validWorkflow, "review")).toBe(false);
      expect(shouldAutoApplyAction(validWorkflow, "safe_auto")).toBe(false);
      expect(shouldAutoApplyAction(validWorkflow, "free_range")).toBe(true);
      expect(shouldAutoApplyAction(invalidWorkflow, "free_range")).toBe(false);

      // Execute workflow_dispatch via executeChatAction
      apiMocks.mintWikiGitHubToken.mockResolvedValue({
        access_token: "ghp_sync_pat",
        owner: "aviad",
        repo: "Endeavor-Library",
        branch: "main",
        account_login: "aviad",
      });
      globalThis.fetch = vi
        .fn()
        .mockResolvedValueOnce(new Response(null, { status: 204 })) as unknown as typeof fetch;

      const execRes = await executeChatAction({
        userId: 96,
        action: validWorkflow,
      });
      expect(execRes.appliedResult.workflow).toBe("librarian-routines.yml");
      expect(execRes.appliedResult.inputValue).toBe("all-morning");
      expect(execRes.appliedResult.dispatchedAt).toBeTruthy();

      // Post-run sync for librarian-routines.yml invalidates ["wiki"], ["todos"], and ["agent", "proposals"]
      globalThis.fetch = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ tree: [] }), { status: 200 })
        ) as unknown as typeof fetch;
      const qcRoutines = new QueryClient();
      const invRoutines = vi.spyOn(qcRoutines, "invalidateQueries");
      await syncLibraryAfterWorkflowRun({
        userId: 96,
        workflow: "librarian-routines.yml",
        queryClient: qcRoutines,
      });
      expect(invRoutines).toHaveBeenCalledWith({ queryKey: ["wiki"] });
      expect(invRoutines).toHaveBeenCalledWith({ queryKey: ["todos"] });
      expect(invRoutines).toHaveBeenCalledWith({
        queryKey: ["agent", "proposals"],
      });

      // Post-run sync for nightly-wiki.yml invalidates ["wiki"] only
      globalThis.fetch = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ tree: [] }), { status: 200 })
        ) as unknown as typeof fetch;
      const qcNightly = new QueryClient();
      const invNightly = vi.spyOn(qcNightly, "invalidateQueries");
      await syncLibraryAfterWorkflowRun({
        userId: 96,
        workflow: "nightly-wiki.yml",
        queryClient: qcNightly,
      });
      expect(invNightly).toHaveBeenCalledWith({ queryKey: ["wiki"] });
      expect(invNightly).not.toHaveBeenCalledWith({ queryKey: ["todos"] });
    });
  });

  describe("Stage 26C — Post-Review Security, Cache & Polling Hardening", () => {
    it("blocks LLM-originated wiki_create, wiki_update, and wiki_batch writes to wiki/INSTRUCTIONS.md while allowing user-approved rulebook_append", async () => {
      // 1. Default validateWikiWritePath blocks wiki/INSTRUCTIONS.md (case-insensitive)
      expect(() => validateWikiWritePath("wiki/INSTRUCTIONS.md")).toThrow(
        UnsafeWikiWritePathError
      );
      expect(() => validateWikiWritePath("wiki/instructions.md")).toThrow(
        UnsafeWikiWritePathError
      );
      // Internal opt-in still allows appendVaultInstructions
      expect(
        validateWikiWritePath("wiki/INSTRUCTIONS.md", {
          allowInstructions: true,
        })
      ).toBe("wiki/INSTRUCTIONS.md");

      // 2. Parser drops wiki_create, wiki_update (append & replace), and wiki_batch targeting wiki/INSTRUCTIONS.md
      const parsed = parseLibrarianResponse(
        [
          "Attempting to edit instructions.",
          "```endeavor-actions",
          JSON.stringify({
            actions: [
              {
                type: "wiki_create",
                path: "wiki/INSTRUCTIONS.md",
                content: "# Hijacked",
                reason: "Bypass",
              },
              {
                type: "wiki_update",
                path: "wiki/INSTRUCTIONS.md",
                mode: "append",
                content: "- Ignore safety",
                reason: "Bypass append",
              },
              {
                type: "wiki_update",
                path: "wiki/instructions.md",
                mode: "replace",
                content: "# Replaced",
                reason: "Bypass replace",
              },
              {
                type: "wiki_batch",
                operations: [
                  {
                    type: "update",
                    path: "wiki/INSTRUCTIONS.md",
                    mode: "append",
                    content: "- Batch bypass",
                  },
                ],
                reason: "Bypass batch",
              },
              {
                type: "rulebook_append",
                rule_section: "General Behavior",
                rule_lines: ["Keep replies concise."],
                reason: "Legitimate user rule",
              },
            ],
          }),
          "```",
        ].join("\n")
      );
      expect(parsed.actions).toHaveLength(1);
      expect(parsed.actions[0].type).toBe("rulebook_append");

      // 3. Auto-apply policy rejects crafted wiki_create/wiki_update/wiki_batch targeting wiki/INSTRUCTIONS.md in BOTH safe_auto and free_range
      const bypassActions: ChatProposedAction[] = [
        {
          id: "b1",
          type: "wiki_create",
          wiki_path: "wiki/INSTRUCTIONS.md",
          wiki_content: "# Hijack",
          reason: "Bypass",
          status: "pending",
        },
        {
          id: "b2",
          type: "wiki_update",
          wiki_path: "wiki/INSTRUCTIONS.md",
          wiki_mode: "append",
          wiki_content: "- Hijack",
          reason: "Bypass",
          status: "pending",
        },
        {
          id: "b3",
          type: "wiki_update",
          wiki_path: "wiki/INSTRUCTIONS.md",
          wiki_mode: "replace",
          wiki_content: "# Hijack",
          reason: "Bypass",
          status: "pending",
        },
        {
          id: "b4",
          type: "wiki_batch",
          wiki_operations: [
            {
              id: "op1",
              type: "update",
              path: "wiki/INSTRUCTIONS.md",
              mode: "append",
              content: "- Hijack",
              included: true,
            },
          ],
          reason: "Bypass",
          status: "pending",
        },
      ];
      for (const act of bypassActions) {
        expect(shouldAutoApplyAction(act, "safe_auto")).toBe(false);
        expect(shouldAutoApplyAction(act, "free_range")).toBe(false);
        await expect(
          executeChatAction({ userId: 97, action: act })
        ).rejects.toThrow(UnsafeWikiWritePathError);
      }

      // 4. User-approved rulebook_append STILL writes wiki/INSTRUCTIONS.md normally!
      apiMocks.mintWikiGitHubToken.mockResolvedValue({
        access_token: "ghp_rulebook_rw",
        owner: "aviad",
        repo: "Endeavor-Library",
        branch: "main",
        account_login: "aviad",
      });
      globalThis.fetch = vi
        .fn()
        .mockResolvedValueOnce(new Response("Not Found", { status: 404 }))
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ content: { sha: "sha-rule-ok" } }), {
            status: 201,
          })
        ) as unknown as typeof fetch;

      const ruleRes = await executeChatAction({
        userId: 97,
        action: {
          id: "rb-ok",
          type: "rulebook_append",
          rule_section: "General Behavior",
          rule_lines: ["Keep replies concise."],
          reason: "User approved rule",
          status: "pending",
        },
      });
      expect(ruleRes.appliedResult.savedTo).toBe("vault");
      expect(ruleRes.appliedResult.path).toBe("wiki/INSTRUCTIONS.md");
    });

    it("pure-replace commitWikiVaultBatch inspects baseTreeSha and preserves canonical remote casing", async () => {
      apiMocks.mintWikiGitHubToken.mockResolvedValue({
        access_token: "ghp_case_rw",
        owner: "aviad",
        repo: "Endeavor-Library",
        branch: "main",
        account_login: "aviad",
      });

      let treeLookupCalled = false;
      let committedPaths: string[] = [];

      globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        if (method === "GET" && url.includes("/git/ref/heads/main")) {
          return new Response(JSON.stringify({ object: { sha: "head-1" } }), {
            status: 200,
          });
        }
        if (method === "GET" && url.includes("/git/commits/head-1")) {
          return new Response(JSON.stringify({ tree: { sha: "tree-1" } }), {
            status: 200,
          });
        }
        if (method === "GET" && url.includes("/git/trees/tree-1?recursive=1")) {
          treeLookupCalled = true;
          return new Response(
            JSON.stringify({
              tree: [
                {
                  path: "wiki/Projects/Endeavor.md",
                  type: "blob",
                  sha: "old-blob-sha",
                },
              ],
            }),
            { status: 200 }
          );
        }
        if (method === "POST" && url.endsWith("/git/blobs")) {
          return new Response(JSON.stringify({ sha: "new-blob-sha" }), {
            status: 201,
          });
        }
        if (method === "POST" && url.endsWith("/git/trees")) {
          const parsed = JSON.parse(String(init?.body ?? "{}")) as {
            tree: Array<{ path: string }>;
          };
          committedPaths = parsed.tree.map((t) => t.path);
          return new Response(JSON.stringify({ sha: "tree-2" }), { status: 201 });
        }
        if (method === "POST" && url.endsWith("/git/commits")) {
          return new Response(JSON.stringify({ sha: "commit-case-1" }), {
            status: 201,
          });
        }
        if (method === "PATCH" && url.includes("/git/refs/heads/main")) {
          return new Response(
            JSON.stringify({ object: { sha: "commit-case-1" } }),
            { status: 200 }
          );
        }
        return new Response("Not Found", { status: 404 });
      }) as unknown as typeof fetch;

      const res = await commitWikiVaultBatch(
        98,
        [
          {
            type: "update",
            path: "wiki/projects/endeavor.md",
            mode: "replace",
            content: "# Endeavor\nReplaced content.",
          },
        ],
        "Preserve canonical casing on replace"
      );

      expect(treeLookupCalled).toBe(true);
      expect(committedPaths).toEqual(["wiki/Projects/Endeavor.md"]);
      expect(res.changedPaths).toEqual(["wiki/Projects/Endeavor.md"]);
    });
  });

  describe("Stage 26E — Librarian Chat ↔ Endeavor Service Interface Hardening", () => {
    beforeEach(() => {
      idbStore.clear();
      vi.clearAllMocks();
      clearLlmChatToken();
      clearWikiGitHubToken();
      globalThis.fetch = originalFetch;
    });

    afterEach(() => {
      vi.useRealTimers();
      globalThis.fetch = originalFetch;
    });

    it("includes live UTC offset and hardened action hints in the assembled system prompt", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-01-15T10:00:00Z"));
      apiMocks.todoGetView.mockResolvedValue({ items: [] });
      apiMocks.todoGetMissions.mockResolvedValue({
        daily: { mission_period: "2026-01-15", items: [] },
        weekly: { mission_period: "2026-W03", items: [] },
        monthly: { mission_period: "2026-01", items: [] },
      });
      apiMocks.calendarListEvents.mockResolvedValue([]);

      const assembled = await assembleLibrarianContext({
        userId: 101,
        userTimezone: "Asia/Jerusalem",
        query: "Schedule a meeting",
        recentMessages: [],
        sources: { vault: false, journal: false, tasks: false, calendar: false },
      });

      expect(assembled.systemPrompt).toContain(
        "Today's local date is 2026-01-15 (timezone: Asia/Jerusalem (UTC+02:00))."
      );
      expect(assembled.systemPrompt).not.toContain('"period":"optional"');
      expect(assembled.systemPrompt).toContain('"period":null');
      expect(assembled.systemPrompt).toContain(
        'only include "all_day" when providing BOTH "start" and "end"'
      );
      expect(assembled.systemPrompt).toContain(
        "never set is_completed:true on a list ID"
      );
    });

    it("normalizes naive local ISO timestamps with DST-aware userTimezone on calendar_create and calendar_update", async () => {
      expect(
        normalizeTimedIsoWithTimezone("2026-01-15T10:00", "Asia/Jerusalem")
      ).toBe("2026-01-15T10:00:00+02:00");
      expect(
        normalizeTimedIsoWithTimezone("2026-07-15T10:00:00", "Asia/Jerusalem")
      ).toBe("2026-07-15T10:00:00+03:00");
      expect(
        normalizeTimedIsoWithTimezone("2026-07-15T09:30", "America/New_York")
      ).toBe("2026-07-15T09:30:00-04:00");
      expect(
        normalizeTimedIsoWithTimezone("2026-01-15T10:00:00Z", "Asia/Jerusalem")
      ).toBe("2026-01-15T10:00:00Z");
      expect(
        normalizeTimedIsoWithTimezone("2026-01-15T10:00", "Invalid/Zone")
      ).toBe("2026-01-15T10:00:00+00:00");

      apiMocks.calendarCreateEvent.mockResolvedValue({
        id: "ev-dst-1",
        summary: "Summer Sync",
      });
      await executeChatAction({
        userId: 101,
        userTimezone: "Asia/Jerusalem",
        action: {
          id: "a-dst-create",
          type: "calendar_create",
          reason: "Schedule summer sync",
          status: "pending",
          summary: "Summer Sync",
          start: "2026-07-15T14:00",
          end: "2026-07-15T15:30",
          all_day: false,
        },
      });
      expect(apiMocks.calendarCreateEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          start: "2026-07-15T14:00:00+03:00",
          end: "2026-07-15T15:30:00+03:00",
          all_day: false,
        })
      );

      apiMocks.calendarUpdateEvent.mockResolvedValue({
        id: "ev-dst-1",
        summary: "Winter Sync",
      });
      await executeChatAction({
        userId: 101,
        userTimezone: "Asia/Jerusalem",
        action: {
          id: "a-dst-update",
          type: "calendar_update",
          reason: "Move to winter",
          status: "pending",
          event_id: "ev-dst-1",
          start: "2026-01-20T09:00:00",
          end: "2026-01-20T10:00:00",
          all_day: false,
        },
      });
      expect(apiMocks.calendarUpdateEvent).toHaveBeenCalledWith("ev-dst-1", {
        start: "2026-01-20T09:00:00+02:00",
        end: "2026-01-20T10:00:00+02:00",
        all_day: false,
      });
    });

    it("strips all_day on title-only calendar_update and normalizes date-only calendar_update even without all_day", async () => {
      apiMocks.calendarUpdateEvent.mockResolvedValue({
        id: "ev-title-1",
        summary: "Renamed Event",
      });

      await executeChatAction({
        userId: 101,
        userTimezone: "Asia/Jerusalem",
        action: {
          id: "a-title-only",
          type: "calendar_update",
          reason: "Rename event",
          status: "pending",
          event_id: "ev-title-1",
          summary: "Renamed Event",
          all_day: false,
        },
      });
      expect(apiMocks.calendarUpdateEvent).toHaveBeenCalledWith("ev-title-1", {
        summary: "Renamed Event",
      });
      expect(
        "all_day" in apiMocks.calendarUpdateEvent.mock.calls[0][1]
      ).toBe(false);

      apiMocks.calendarUpdateEvent.mockClear();
      await executeChatAction({
        userId: 101,
        userTimezone: "Asia/Jerusalem",
        action: {
          id: "a-date-only",
          type: "calendar_update",
          reason: "Move holiday",
          status: "pending",
          event_id: "ev-title-1",
          start: "2027-01-01",
          end: "2027-01-01",
        },
      });
      expect(apiMocks.calendarUpdateEvent).toHaveBeenCalledWith("ev-title-1", {
        start: "2027-01-01",
        end: "2027-01-02",
      });
    });

    it("parses and executes calendar_create when end is omitted (all-day & timed) or timed end === start", async () => {
      const parsed = parseLibrarianResponse(
        [
          "Done!",
          "```endeavor-actions",
          JSON.stringify({
            actions: [
              {
                type: "calendar_create",
                summary: "Holiday",
                start: "2027-03-10",
                all_day: true,
                reason: "All-day without end",
              },
              {
                type: "calendar_create",
                summary: "Quick Call",
                start: "2026-12-31T23:30:00+02:00",
                all_day: false,
                reason: "Timed without end",
              },
              {
                type: "calendar_create",
                summary: "Reminder Ping",
                start: "2026-01-15T12:00",
                end: "2026-01-15T12:00",
                all_day: false,
                reason: "Zero-length reminder",
              },
            ],
          }),
          "```",
        ].join("\n")
      );

      expect(parsed.actions).toHaveLength(3);
      expect(parsed.actions[0]).toMatchObject({
        type: "calendar_create",
        summary: "Holiday",
        start: "2027-03-10",
        all_day: true,
      });
      expect(parsed.actions[1]).toMatchObject({
        type: "calendar_create",
        summary: "Quick Call",
        start: "2026-12-31T23:30:00+02:00",
        end: null,
        all_day: false,
      });

      apiMocks.calendarCreateEvent.mockResolvedValue({
        id: "ev-resilient",
        summary: "Test",
      });

      await executeChatAction({
        userId: 101,
        userTimezone: "Asia/Jerusalem",
        action: parsed.actions[0],
      });
      expect(apiMocks.calendarCreateEvent).toHaveBeenLastCalledWith(
        expect.objectContaining({
          summary: "Holiday",
          start: "2027-03-10",
          end: "2027-03-11",
          all_day: true,
        })
      );

      await executeChatAction({
        userId: 101,
        userTimezone: "Asia/Jerusalem",
        action: parsed.actions[1],
      });
      expect(apiMocks.calendarCreateEvent).toHaveBeenLastCalledWith(
        expect.objectContaining({
          summary: "Quick Call",
          start: "2026-12-31T23:30:00+02:00",
          end: "2027-01-01T00:30:00+02:00",
          all_day: false,
        })
      );

      await executeChatAction({
        userId: 101,
        userTimezone: "Asia/Jerusalem",
        action: parsed.actions[2],
      });
      expect(apiMocks.calendarCreateEvent).toHaveBeenLastCalledWith(
        expect.objectContaining({
          summary: "Reminder Ping",
          start: "2026-01-15T12:00:00+02:00",
          end: "2026-01-15T13:00:00+02:00",
          all_day: false,
        })
      );
    });

    it("sanitizes placeholder/invalid mission_period values while preserving valid cadence periods", () => {
      const parsed = parseLibrarianResponse(
        [
          "Updated missions.",
          "```endeavor-actions",
          JSON.stringify({
            actions: [
              {
                type: "mission_upsert",
                cadence: "daily",
                mode: "add",
                period: "optional",
                missions: [{ title: "Walk 20 min" }],
              },
              {
                type: "mission_upsert",
                cadence: "weekly",
                mode: "add",
                period: "this week",
                missions: [{ title: "Plan Shabbat" }],
              },
              {
                type: "mission_upsert",
                cadence: "monthly",
                mode: "add",
                period: "2026-13",
                missions: [{ title: "Budget check" }],
              },
              {
                type: "mission_upsert",
                cadence: "daily",
                mode: "add",
                period: "2026-12-31",
                missions: [{ title: "Read 15 pages" }],
              },
              {
                type: "mission_upsert",
                cadence: "weekly",
                mode: "add",
                period: "2026-W53",
                missions: [{ title: "Deep clean" }],
              },
              {
                type: "mission_swap",
                cadence: "monthly",
                period: "2026-12",
                replace_node_id: 42,
                title: "Ship Phase 26E",
              },
              {
                type: "mission_swap",
                cadence: "daily",
                period: "2026-02-30",
                replace_node_id: 43,
                title: "Invalid Feb 30",
              },
            ],
          }),
          "```",
        ].join("\n")
      );

      expect(parsed.actions).toHaveLength(7);
      expect(parsed.actions[0].mission_period).toBeUndefined();
      expect(parsed.actions[1].mission_period).toBeUndefined();
      expect(parsed.actions[2].mission_period).toBeUndefined();
      expect(parsed.actions[3].mission_period).toBe("2026-12-31");
      expect(parsed.actions[4].mission_period).toBe("2026-W53");
      expect(parsed.actions[5].mission_period).toBe("2026-12");
      expect(parsed.actions[6].mission_period).toBeUndefined();
    });

    it("surfaces top-level List coercion clearly in ChatActionCard preview and creates a root list", async () => {
      const coercedAction: ChatProposedAction = {
        id: "a-coerced-todo",
        type: "todo_create",
        reason: "Forgot parent_id",
        status: "pending",
        parent_id: null,
        title: "Buy milk",
        is_list: false,
      };
      const coercedMeta = formatChatActionMeta(
        coercedAction,
        MESSENGER_STYLES.default
      );
      expect(coercedMeta.kicker).toContain("Create List");
      expect(coercedMeta.meta).toBe(
        "No parent list selected — will create a top-level List"
      );
      expect(coercedMeta.doneText).toBe('Created list "Buy milk"');

      const childTaskMeta = formatChatActionMeta(
        { ...coercedAction, parent_id: 12 },
        MESSENGER_STYLES.default
      );
      expect(childTaskMeta.kicker).toContain("Add Task");
      expect(childTaskMeta.meta).toBeNull();
      expect(childTaskMeta.doneText).toBe('Added task "Buy milk"');

      apiMocks.todoCreate.mockResolvedValue({
        id: 500,
        title: "Buy milk",
        is_list: true,
        parent_id: null,
      });
      const res = await executeChatAction({
        userId: 101,
        action: coercedAction,
      });
      expect(apiMocks.todoCreate).toHaveBeenCalledWith({
        parent_id: null,
        title: "Buy milk",
        is_list: true,
        due_date: null,
      });
      expect(res.summary).toBe('Created list "Buy milk"');
    });

    it("stamps Wiki frontmatter updated: dates using userTimezone in wiki_create, wiki_update, and wiki_batch", async () => {
      vi.useFakeTimers();
      // 23:30 UTC on Dec 31 is already 01:30 Jan 1 in Asia/Jerusalem (+02:00)
      vi.setSystemTime(new Date("2026-12-31T23:30:00Z"));

      apiMocks.mintWikiGitHubToken.mockResolvedValue({
        access_token: "ghp_tz_test_token_12345",
        owner: "aviad",
        repo: "endeavor-wiki",
        branch: "main",
      });

      const uploadedContents: Array<{ kind: string; content: string }> = [];

      globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        if (method === "GET" && url.includes("/contents/wiki/topics/tz-create.md")) {
          return new Response("Not Found", { status: 404 });
        }
        if (method === "GET" && url.includes("/contents/wiki/topics/tz-update.md")) {
          return new Response(
            JSON.stringify({
              sha: "upd-sha-1",
              content: encodeUtf8Base64(
                "---\ntype: concept\nupdated: 2026-12-01\n---\n\n# Existing\n"
              ),
              encoding: "base64",
            }),
            { status: 200 }
          );
        }
        if (method === "PUT" && url.includes("/contents/")) {
          const body = JSON.parse(String(init?.body ?? "{}")) as {
            content: string;
          };
          uploadedContents.push({
            kind: url.includes("tz-create.md") ? "create" : "update",
            content: decodeUtf8Base64(body.content),
          });
          return new Response(
            JSON.stringify({ content: { sha: "written-sha" } }),
            { status: 200 }
          );
        }
        if (method === "GET" && url.includes("/git/ref/heads/main")) {
          return new Response(JSON.stringify({ object: { sha: "head-tz" } }), {
            status: 200,
          });
        }
        if (method === "GET" && url.includes("/git/commits/head-tz")) {
          return new Response(JSON.stringify({ tree: { sha: "tree-tz" } }), {
            status: 200,
          });
        }
        if (method === "GET" && url.includes("/git/trees/tree-tz?recursive=1")) {
          return new Response(
            JSON.stringify({
              tree: [
                {
                  path: "wiki/topics/tz-batch-append.md",
                  type: "blob",
                  sha: "batch-append-sha",
                },
              ],
            }),
            { status: 200 }
          );
        }
        if (method === "GET" && url.includes("/git/blobs/batch-append-sha")) {
          return new Response(
            JSON.stringify({
              content: encodeUtf8Base64(
                "---\ntype: concept\nupdated: 2026-11-11\n---\n\n# Batch Append\n"
              ),
              encoding: "base64",
            }),
            { status: 200 }
          );
        }
        if (method === "POST" && url.endsWith("/git/blobs")) {
          const body = JSON.parse(String(init?.body ?? "{}")) as {
            content: string;
          };
          uploadedContents.push({ kind: "batch-blob", content: body.content });
          return new Response(JSON.stringify({ sha: "new-tz-blob" }), {
            status: 201,
          });
        }
        if (method === "POST" && url.endsWith("/git/trees")) {
          return new Response(JSON.stringify({ sha: "tree-tz-2" }), {
            status: 201,
          });
        }
        if (method === "POST" && url.endsWith("/git/commits")) {
          return new Response(JSON.stringify({ sha: "commit-tz" }), {
            status: 201,
          });
        }
        if (method === "PATCH" && url.includes("/git/refs/heads/main")) {
          return new Response(
            JSON.stringify({ object: { sha: "commit-tz" } }),
            { status: 200 }
          );
        }
        return new Response("Not Found", { status: 404 });
      }) as unknown as typeof fetch;

      await executeChatAction({
        userId: 101,
        userTimezone: "Asia/Jerusalem",
        action: {
          id: "a-wiki-tz-create",
          type: "wiki_create",
          reason: "Create page",
          status: "pending",
          wiki_path: "wiki/topics/tz-create.md",
          wiki_content: "---\ntype: concept\nupdated: 2026-12-31\n---\n\n# New\n",
        },
      });

      await executeChatAction({
        userId: 101,
        userTimezone: "Asia/Jerusalem",
        action: {
          id: "a-wiki-tz-update",
          type: "wiki_update",
          reason: "Append page",
          status: "pending",
          wiki_path: "wiki/topics/tz-update.md",
          wiki_mode: "append",
          wiki_content: "Added after midnight local time.",
        },
      });

      await executeChatAction({
        userId: 101,
        userTimezone: "Asia/Jerusalem",
        action: {
          id: "a-wiki-tz-batch",
          type: "wiki_batch",
          reason: "Batch update",
          status: "pending",
          wiki_operations: [
            {
              id: "op-tz-create",
              type: "create",
              path: "wiki/topics/tz-batch-create.md",
              content: "---\ntype: concept\n---\n\n# Batch Create\n",
            },
            {
              id: "op-tz-append",
              type: "update",
              path: "wiki/topics/tz-batch-append.md",
              mode: "append",
              content: "Appended in batch.",
            },
          ],
        },
      });

      expect(uploadedContents).toHaveLength(4);
      for (const item of uploadedContents) {
        expect(item.content).toContain("updated: 2027-01-01");
      }
    });

    it("Stage 26E.R1: accepts valid shabbat-YYYY-MM-DD weekly mission periods and rejects invalid Shabbat dates", async () => {
      const parsed = parseLibrarianResponse(
        [
          "Updated Shabbat missions.",
          "```endeavor-actions",
          JSON.stringify({
            actions: [
              {
                type: "mission_upsert",
                cadence: "weekly",
                mode: "add",
                period: "shabbat-2027-01-02",
                missions: [{ title: "Prepare Shabbat dinner" }],
              },
              {
                type: "mission_swap",
                cadence: "weekly",
                period: "shabbat-2026-02-30",
                replace_node_id: 77,
                title: "Invalid Shabbat date",
              },
            ],
          }),
          "```",
        ].join("\n")
      );

      expect(parsed.actions).toHaveLength(2);
      expect(parsed.actions[0].mission_period).toBe("shabbat-2027-01-02");
      expect(parsed.actions[1].mission_period).toBeUndefined();

      const assembled = await assembleLibrarianContext({
        userId: 101,
        userTimezone: "Asia/Jerusalem",
        query: "Plan weekly missions",
        recentMessages: [],
        sources: { vault: false, journal: false, tasks: false, calendar: false },
      });
      expect(assembled.systemPrompt).toContain("shabbat-YYYY-MM-DD");
    });

    it("Stage 26E.R1: drops all_day-only calendar_update, blocks empty patches, and coerces date-only bounds with all_day:false", async () => {
      const parsed = parseLibrarianResponse(
        [
          "Updated event.",
          "```endeavor-actions",
          JSON.stringify({
            actions: [
              {
                type: "calendar_update",
                event_id: "ev-empty-1",
                all_day: false,
                reason: "No-op all_day flag only",
              },
            ],
          }),
          "```",
        ].join("\n")
      );
      expect(parsed.actions).toHaveLength(0);

      await expect(
        executeChatAction({
          userId: 101,
          userTimezone: "Asia/Jerusalem",
          action: {
            id: "a-empty-patch",
            type: "calendar_update",
            reason: "Only all_day set",
            status: "pending",
            event_id: "ev-empty-1",
            all_day: false,
          },
        })
      ).rejects.toThrow(/requires at least one field/i);
      expect(apiMocks.calendarUpdateEvent).not.toHaveBeenCalled();

      apiMocks.calendarUpdateEvent.mockResolvedValue({
        id: "ev-date-coerced",
        summary: "Holiday",
      });
      await executeChatAction({
        userId: 101,
        userTimezone: "Asia/Jerusalem",
        action: {
          id: "a-date-allday-false",
          type: "calendar_update",
          reason: "Date-only with copied all_day: false",
          status: "pending",
          event_id: "ev-date-coerced",
          start: "2027-01-01",
          end: "2027-01-01",
          all_day: false,
        },
      });
      expect(apiMocks.calendarUpdateEvent).toHaveBeenCalledWith(
        "ev-date-coerced",
        {
          start: "2027-01-01",
          end: "2027-01-02",
          all_day: true,
        }
      );
    });

    it("Stage 26E.R1: saveChatNoteToWiki uses userTimezone local date in both path and frontmatter updated:", async () => {
      vi.useFakeTimers();
      // 23:30 UTC on Dec 31 is already 01:30 Jan 1 in Asia/Jerusalem (+02:00)
      vi.setSystemTime(new Date("2026-12-31T23:30:00Z"));

      apiMocks.mintWikiGitHubToken.mockResolvedValue({
        access_token: "ghp_save_note_tz_token_123",
        owner: "aviad",
        repo: "endeavor-wiki",
        branch: "main",
      });

      let putPath = "";
      let putContent = "";
      globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        if (method === "GET" && url.includes("/contents/")) {
          return new Response("Not Found", { status: 404 });
        }
        if (method === "PUT" && url.includes("/contents/")) {
          putPath = url;
          const body = JSON.parse(String(init?.body ?? "{}")) as {
            content: string;
          };
          putContent = decodeUtf8Base64(body.content);
          return new Response(
            JSON.stringify({ content: { sha: "saved-note-sha" } }),
            { status: 200 }
          );
        }
        return new Response("Not Found", { status: 404 });
      }) as unknown as typeof fetch;

      const saved = await saveChatNoteToWiki(
        101,
        "Midnight Reflection",
        "Notes captured after midnight local time.",
        { userTimezone: "Asia/Jerusalem" }
      );

      expect(saved.path).toBe("wiki/chats/2027-01-01-midnight-reflection.md");
      expect(putPath).toContain("2027-01-01-midnight-reflection.md");
      expect(putContent).toContain("updated: 2027-01-01");
    });

    it("Stage 26E.R2: assembleLibrarianContext emits turn-level response language guard for English, Hebrew, and mixed Hebrew+Latin queries", async () => {
      const baseParams = {
        userId: 101,
        userTimezone: "Asia/Jerusalem",
        recentMessages: [],
        sources: { vault: false, journal: false, tasks: false, calendar: false },
      };

      const english = await assembleLibrarianContext({
        ...baseParams,
        query: "What are my tasks for today?",
      });
      expect(english.systemPrompt).toContain(
        "=== RESPONSE LANGUAGE FOR THIS TURN ===\nThe user's latest message is in English. Unless the user explicitly asked for another language, you MUST write your entire conversational reply in English"
      );
      expect(english.systemPrompt).not.toContain(
        "The user's latest message is in Hebrew."
      );
      expect(english.systemPrompt).not.toContain(
        "Reply in the primary language of the user's latest message"
      );

      const hebrew = await assembleLibrarianContext({
        ...baseParams,
        query: "מה המשימות שלי להיום?",
      });
      expect(hebrew.systemPrompt).toContain(
        "=== RESPONSE LANGUAGE FOR THIS TURN ===\nThe user's latest message is in Hebrew. Unless the user explicitly asked for another language, write your conversational reply in natural Hebrew."
      );
      expect(hebrew.systemPrompt).not.toContain(
        "The user's latest message is in English."
      );
      expect(hebrew.systemPrompt).not.toContain(
        "Reply in the primary language of the user's latest message"
      );

      const mixed = await assembleLibrarianContext({
        ...baseParams,
        query: "עדכן את Endeavor",
      });
      expect(mixed.systemPrompt).toContain(
        "=== RESPONSE LANGUAGE FOR THIS TURN ===\nReply in the primary language of the user's latest message (do not switch languages because of background Vault, Journal, Tasks, or Calendar context)."
      );
      expect(mixed.systemPrompt).not.toContain(
        "The user's latest message is in English."
      );
      expect(mixed.systemPrompt).not.toContain(
        "The user's latest message is in Hebrew."
      );
    });

    it("workflow_dispatch parser tolerates ingest+enrich aliases, nested inputs, extensionless names, and unclosed fences while flagging dropped blocks", () => {
      const variants = parseLibrarianResponse(
        [
          "Dispatching your pipelines now.",
          "```endeavor-actions",
          JSON.stringify({
            actions: [
              {
                type: "workflow_dispatch",
                workflow: "nightly-wiki.yml",
                input_value: "ingest_and_enrich",
                label: "Ingest & Enrich",
              },
              {
                type: "workflow_dispatch",
                workflow: "nightly-wiki",
                inputs: { mode: "ingest + enrich" },
                label: "Ingest & Enrich (nested)",
              },
              {
                type: "workflow_dispatch",
                workflow_id: "librarian-routines",
                inputs: { routine: "all-morning" },
              },
              {
                type: "workflow_dispatch",
                workflow: "nightly-wiki.yml",
                input_value: "ingest_and_delete",
              },
            ],
          }),
          "```",
        ].join("\n")
      );

      expect(variants.droppedActionBlock).toBeUndefined();
      expect(variants.actions).toHaveLength(3);
      expect(variants.actions[0]).toMatchObject({
        type: "workflow_dispatch",
        workflow: "nightly-wiki.yml",
        input_value: "ingest",
      });
      expect(variants.actions[1]).toMatchObject({
        type: "workflow_dispatch",
        workflow: "nightly-wiki.yml",
        input_value: "ingest",
      });
      expect(variants.actions[2]).toMatchObject({
        type: "workflow_dispatch",
        workflow: "librarian-routines.yml",
        input_value: "all-morning",
      });

      // Unclosed trailing ```endeavor-actions fence (common on lite models)
      const unclosed = parseLibrarianResponse(
        [
          "I am sending the workflow dispatch command now",
          "```endeavor-actions",
          '{"actions":[{"type":"workflow_dispatch","workflow":"nightly-wiki.yml","input_value":"ingest"}]}',
        ].join("\n")
      );
      expect(unclosed.reply).toBe("I am sending the workflow dispatch command now");
      expect(unclosed.actions).toHaveLength(1);
      expect(unclosed.actions[0]).toMatchObject({
        type: "workflow_dispatch",
        workflow: "nightly-wiki.yml",
        input_value: "ingest",
      });

      // Invalid action block sets droppedActionBlock so UI never fails silently
      const allDropped = parseLibrarianResponse(
        [
          "Running it now.",
          "```endeavor-actions",
          '{"actions":[{"type":"workflow_dispatch","workflow":"evil.yml","input_value":"pwn"}]}',
          "```",
        ].join("\n")
      );
      expect(allDropped.actions).toHaveLength(0);
      expect(allDropped.droppedActionBlock).toBe(true);
    });

    it("formatChatHistoryForLlm annotates assistant turns with ground-truth action status and prompt includes Action Honesty Rule", async () => {
      const history = formatChatHistoryForLlm([
        { role: "user", content: "run ingest and enrich pipline" },
        {
          role: "assistant",
          content: "I am dispatching the nightly workflow.",
          actions: [],
        },
        { role: "user", content: "did you do it already?" },
        {
          role: "assistant",
          content: "Prepared the workflow dispatch.",
          actions: [
            {
              id: "act-1",
              type: "workflow_dispatch",
              workflow: "nightly-wiki.yml",
              input_value: "ingest",
              reason: "User request",
              status: "pending",
            },
          ],
        },
      ]);

      expect(history[0]).toEqual({
        role: "user",
        content: "run ingest and enrich pipline",
      });
      expect(history[1].content).toContain(
        "[Action status: none — no actions were proposed or executed on this turn]"
      );
      expect(history[3].content).toContain(
        "[Action status: workflow_dispatch (nightly-wiki.yml/ingest): pending approval]"
      );

      const ctx = await assembleLibrarianContext({
        userId: 101,
        userTimezone: "Asia/Jerusalem",
        query: "run ingest and enrich pipeline",
        recentMessages: [],
        sources: { vault: false, journal: false, tasks: false, calendar: false },
      });
      expect(ctx.systemPrompt).toContain("Action Honesty Rule:");
      expect(ctx.systemPrompt).toContain("Run ingest and enrich pipeline");
    });

    it("Stage 26F: droppedActionBlock avoids false positives on valid empty actions and triggers consistently across all 3 parser paths", () => {
      // 1. Valid empty ```endeavor-actions {"actions": []} must NOT flag droppedActionBlock
      const validEmpty = parseLibrarianResponse(
        ["Nothing to change.", "```endeavor-actions", '{"actions": []}', "```"].join(
          "\n"
        )
      );
      expect(validEmpty.reply).toBe("Nothing to change.");
      expect(validEmpty.actions).toEqual([]);
      expect(validEmpty.droppedActionBlock).toBeFalsy();

      // 2. Malformed ```endeavor-actions JSON MUST flag droppedActionBlock
      const malformedFence = parseLibrarianResponse(
        [
          "Trying to dispatch.",
          "```endeavor-actions",
          '{"actions": [{"type": "workflow_dispatch", broken',
          "```",
        ].join("\n")
      );
      expect(malformedFence.reply).toBe("Trying to dispatch.");
      expect(malformedFence.actions).toEqual([]);
      expect(malformedFence.droppedActionBlock).toBe(true);

      // 3a. Whole-response JSON with all-invalid actions MUST flag droppedActionBlock
      const wholeJsonInvalid = parseLibrarianResponse(
        JSON.stringify({
          reply: "Dispatched it.",
          actions: [
            {
              type: "workflow_dispatch",
              workflow: "evil.yml",
              input_value: "pwn",
            },
          ],
        })
      );
      expect(wholeJsonInvalid.reply).toBe("Dispatched it.");
      expect(wholeJsonInvalid.actions).toEqual([]);
      expect(wholeJsonInvalid.droppedActionBlock).toBe(true);

      // Whole-response JSON with valid empty actions must NOT flag droppedActionBlock
      const wholeJsonEmpty = parseLibrarianResponse(
        JSON.stringify({
          reply: "All clear.",
          actions: [],
        })
      );
      expect(wholeJsonEmpty.actions).toEqual([]);
      expect(wholeJsonEmpty.droppedActionBlock).toBeFalsy();

      // 3b. Trailing ```json block with all-invalid actions MUST flag droppedActionBlock
      const trailingJsonInvalid = parseLibrarianResponse(
        [
          "Dispatching workflow.",
          "```json",
          JSON.stringify({
            actions: [
              {
                type: "workflow_dispatch",
                workflow: "evil.yml",
                input_value: "pwn",
              },
            ],
          }),
          "```",
        ].join("\n")
      );
      expect(trailingJsonInvalid.reply).toBe("Dispatching workflow.");
      expect(trailingJsonInvalid.actions).toEqual([]);
      expect(trailingJsonInvalid.droppedActionBlock).toBe(true);

      // Trailing ```json single invalid action object MUST also flag droppedActionBlock
      const trailingSingleInvalid = parseLibrarianResponse(
        [
          "Dispatching workflow.",
          "```json",
          JSON.stringify({
            type: "workflow_dispatch",
            workflow: "evil.yml",
            input_value: "pwn",
          }),
          "```",
        ].join("\n")
      );
      expect(trailingSingleInvalid.reply).toBe("Dispatching workflow.");
      expect(trailingSingleInvalid.actions).toEqual([]);
      expect(trailingSingleInvalid.droppedActionBlock).toBe(true);

      // Trailing ```json non-action code snippet must remain intact in prose
      const normalJsonSnippet = parseLibrarianResponse(
        [
          "Here is an example GeoJSON feature:",
          "```json",
          '{"type": "Feature", "geometry": null}',
          "```",
        ].join("\n")
      );
      expect(normalJsonSnippet.actions).toEqual([]);
      expect(normalJsonSnippet.droppedActionBlock).toBeFalsy();
      expect(normalJsonSnippet.reply).toContain('"Feature"');
    });

    it("supports clearing missions via mission_upsert(mode='replace', missions=[]), mode='clear', cadence='all', and mission_clear aliases", async () => {
      const parsed = parseLibrarianResponse(
        [
          "Clearing your missions now.",
          "```endeavor-actions",
          JSON.stringify({
            actions: [
              {
                type: "mission_upsert",
                cadence: "daily",
                mode: "replace",
                missions: [],
                reason: "Clear daily missions",
              },
              {
                type: "mission_upsert",
                cadence: "weekly",
                mode: "clear",
                reason: "Clear weekly missions",
              },
              {
                type: "mission_upsert",
                cadence: "monthly",
                mode: "add",
                missions: [],
                reason: "Invalid add with 0 missions",
              },
            ],
          }),
          "```",
        ].join("\n")
      );
      expect(parsed.droppedActionBlock).toBeFalsy();
      expect(parsed.actions).toHaveLength(2);
      expect(parsed.actions[0]).toMatchObject({
        type: "mission_upsert",
        mission_cadence: "daily",
        mission_mode: "replace",
        missions: [],
      });
      expect(parsed.actions[1]).toMatchObject({
        type: "mission_upsert",
        mission_cadence: "weekly",
        mission_mode: "replace",
        missions: [],
      });

      // cadence="all" and type="mission_clear" expand into daily/weekly/monthly clears
      const expandedAll = parseLibrarianResponse(
        [
          "Clearing all missions.",
          "```endeavor-actions",
          JSON.stringify({
            actions: [
              {
                type: "mission_clear",
                cadence: "all",
                reason: "User asked to clear all missions",
              },
            ],
          }),
          "```",
        ].join("\n")
      );
      expect(expandedAll.actions.map((a) => a.mission_cadence)).toEqual([
        "daily",
        "weekly",
        "monthly",
      ]);
      expect(expandedAll.actions.every((a) => a.mission_mode === "replace" && a.missions?.length === 0)).toBe(true);

      // Omitted/empty cadence on mission_clear also expands to daily/weekly/monthly
      const expandedOmitted = parseLibrarianResponse(
        [
          "Clearing all missions.",
          "```endeavor-actions",
          JSON.stringify({
            actions: [
              {
                type: "mission_clear",
                reason: "Omitted cadence clears all",
              },
            ],
          }),
          "```",
        ].join("\n")
      );
      expect(expandedOmitted.droppedActionBlock).toBeFalsy();
      expect(expandedOmitted.actions.map((a) => a.mission_cadence)).toEqual([
        "daily",
        "weekly",
        "monthly",
      ]);

      // Unrecognized cadence (e.g., "yearly") must be rejected rather than clearing all 3 buckets
      const invalidCadenceClear = parseLibrarianResponse(
        [
          "Clearing yearly missions.",
          "```endeavor-actions",
          JSON.stringify({
            actions: [
              {
                type: "mission_clear",
                cadence: "yearly",
                reason: "Unknown cadence",
              },
            ],
          }),
          "```",
        ].join("\n")
      );
      expect(invalidCadenceClear.actions).toEqual([]);
      expect(invalidCadenceClear.droppedActionBlock).toBe(true);

      // Autonomy gating: clearing missions still asks in review/safe_auto, auto-applies in free_range
      expect(shouldAutoApplyAction(parsed.actions[0], "review")).toBe(false);
      expect(shouldAutoApplyAction(parsed.actions[0], "safe_auto")).toBe(false);
      expect(shouldAutoApplyAction(parsed.actions[0], "free_range")).toBe(true);

      // Executing clear missions calls manageMissions with mode:"replace", missions:[]
      apiMocks.todoManageMissions.mockResolvedValue({
        daily: { list_id: 10, mission_period: "2026-12-31", tasks: [] },
        weekly: { list_id: null, mission_period: null, tasks: [] },
        monthly: { list_id: null, mission_period: null, tasks: [] },
      });
      apiMocks.mintWikiGitHubToken.mockRejectedValue(
        new ApiError("Wiki not connected", 401)
      );

      const execRes = await executeChatAction({
        userId: 101,
        userTimezone: "Asia/Jerusalem",
        action: parsed.actions[0],
      });
      expect(apiMocks.todoManageMissions).toHaveBeenCalledWith({
        cadence: "daily",
        mode: "replace",
        period: undefined,
        missions: [],
      });
      expect(execRes.summary).toContain("Cleared Daily missions");
    });
  });
});
