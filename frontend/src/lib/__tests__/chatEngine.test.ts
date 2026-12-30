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
  todoCreate: vi.fn(),
  todoUpdate: vi.fn(),
  todoRemove: vi.fn(),
  calendarListEvents: vi.fn(),
  calendarCreateEvent: vi.fn(),
  calendarUpdateEvent: vi.fn(),
  calendarDeleteEvent: vi.fn(),
}));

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
  getLlmChatToken,
  normalizeModelForProvider,
  parseLibrarianResponse,
  sendLibrarianChatMessage,
} from "../directLlmClient";
import {
  assembleLibrarianContext,
  rankWikiFilesForQuery,
  stripNoWikiContent,
} from "../chatContext";
import {
  UnsafeWikiWritePathError,
  WikiReadOnlyTokenError,
  clearWikiGitHubToken,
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
  saveChatNoteToWiki,
  undoChatAction,
} from "../chatActions";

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
      expect(parsed).toEqual({ reply: raw, actions: [] });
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
        "wiki/chats\\evil.md",
        "/wiki/INSTRUCTIONS.md",
        "wiki/data.json",
      ];
      for (const bad of badPaths) {
        expect(() => validateWikiWritePath(bad)).toThrow(
          UnsafeWikiWritePathError
        );
      }
      expect(validateWikiWritePath("wiki/INSTRUCTIONS.md")).toBe(
        "wiki/INSTRUCTIONS.md"
      );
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
        writeWikiVaultFile(7, "wiki/INSTRUCTIONS.md", "# Rules", "Update")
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
          "Create instructions"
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
      expect(ctx.systemPrompt).toContain("(timezone: UTC)");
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
});
