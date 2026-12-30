import { del, delMany, get, getMany, keys, set } from "idb-keyval";
import type { ChatThread } from "../types";

const CHAT_KEY_PREFIX = "endeavor:chat:v1:";

function userPrefix(userId: number): string {
  return `${CHAT_KEY_PREFIX}${userId}:`;
}

function threadPrefix(userId: number): string {
  return `${userPrefix(userId)}thread:`;
}

function threadKey(userId: number, threadId: string): string {
  return `${threadPrefix(userId)}${threadId}`;
}

function generateThreadId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return `thread-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createEmptyChatThread(title = "New conversation"): ChatThread {
  const now = new Date().toISOString();
  return {
    id: generateThreadId(),
    title: title.trim() || "New conversation",
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
}

export async function listChatThreads(userId: number): Promise<ChatThread[]> {
  const prefix = threadPrefix(userId);
  const allKeys = await keys();
  const matchingKeys = allKeys.filter(
    (key): key is string => typeof key === "string" && key.startsWith(prefix)
  );
  if (matchingKeys.length === 0) return [];

  const values = await getMany<ChatThread | undefined>(matchingKeys);
  return values
    .filter(
      (item): item is ChatThread =>
        Boolean(item && typeof item.id === "string" && Array.isArray(item.messages))
    )
    .sort((a, b) =>
      (b.updatedAt || b.createdAt || "").localeCompare(
        a.updatedAt || a.createdAt || ""
      )
    );
}

export async function getChatThread(
  userId: number,
  threadId: string
): Promise<ChatThread | null> {
  if (!threadId) return null;
  const thread = await get<ChatThread>(threadKey(userId, threadId));
  return thread ?? null;
}

export async function saveChatThread(
  userId: number,
  thread: ChatThread
): Promise<ChatThread> {
  const now = new Date().toISOString();
  const normalized: ChatThread = {
    ...thread,
    title: thread.title.trim() || "New conversation",
    createdAt: thread.createdAt || now,
    updatedAt: thread.updatedAt || now,
    messages: Array.isArray(thread.messages) ? thread.messages : [],
  };
  await set(threadKey(userId, normalized.id), normalized);
  return normalized;
}

export async function deleteChatThread(
  userId: number,
  threadId: string
): Promise<void> {
  if (!threadId) return;
  await del(threadKey(userId, threadId));
}

/**
 * Purges all local IndexedDB chat threads for a specific user.
 * Called on account deletion alongside clearUserJournalData and clearUserWikiData.
 */
export async function clearUserChatData(userId: number): Promise<void> {
  const prefix = userPrefix(userId);
  const allKeys = await keys();
  const matching = allKeys.filter(
    (key): key is string => typeof key === "string" && key.startsWith(prefix)
  );
  if (matching.length > 0) {
    await delMany(matching);
  }
}
