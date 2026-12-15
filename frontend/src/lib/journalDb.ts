import { del, delMany, get, getMany, keys, set } from "idb-keyval";
import { parseYamlFrontmatter } from "./frontmatter";

export interface JournalEntry {
  date: string; // YYYY-MM-DD
  title: string;
  content: string;
  updatedAt: string; // ISO timestamp
  bookmarked?: boolean;
  loggedActivityIds?: string[];
  driveFileId?: string;
  driveModifiedTime?: string;
  githubSha?: string;
  dirty: boolean;
}

const ENTRY_KEY_PREFIX = "endeavor:journal:v1:";
const FOLDER_KEY_PREFIX = "endeavor:journal:v1:folder:";
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// Per-(userId, date) promise queue to serialize read-modify-write IndexedDB updates.
const entryWriteQueues = new Map<string, Promise<unknown>>();

function entryPrefixForUser(userId: number): string {
  return `${ENTRY_KEY_PREFIX}${userId}:`;
}

function entryKey(userId: number, date: string): string {
  return `${entryPrefixForUser(userId)}${date}`;
}

function folderKey(userId: number): string {
  return `${FOLDER_KEY_PREFIX}${userId}`;
}

export async function getLocalEntry(
  userId: number,
  date: string
): Promise<JournalEntry | null> {
  const entry = await get<JournalEntry>(entryKey(userId, date));
  return entry ?? null;
}

export async function saveLocalEntry(
  userId: number,
  entry: JournalEntry
): Promise<JournalEntry> {
  await set(entryKey(userId, entry.date), entry);
  return entry;
}

/**
 * Serialized read-modify-write helper for a single (userId, date) journal entry.
 * Ensures rapid task completions, activity log catch-ups, and debounced editor
 * saves never clobber each other in IndexedDB.
 */
export function updateLocalEntry(
  userId: number,
  date: string,
  updater: (existing: JournalEntry | null) => JournalEntry | null
): Promise<JournalEntry | null> {
  const key = entryKey(userId, date);
  const previous = entryWriteQueues.get(key) ?? Promise.resolve();
  const nextOp = previous
    .catch(() => undefined)
    .then(async () => {
      const existing = await getLocalEntry(userId, date);
      const next = updater(existing);
      if (!next) return null;
      await saveLocalEntry(userId, next);
      return next;
    });

  const tracked = nextOp.finally(() => {
    if (entryWriteQueues.get(key) === tracked) {
      entryWriteQueues.delete(key);
    }
  });
  entryWriteQueues.set(key, tracked);
  return nextOp;
}

export async function deleteLocalEntry(
  userId: number,
  date: string
): Promise<void> {
  await del(entryKey(userId, date));
}

export async function listLocalEntries(userId: number): Promise<JournalEntry[]> {
  const prefix = entryPrefixForUser(userId);
  const allKeys = await keys();
  const matchingKeys = allKeys.filter((key): key is string => {
    if (typeof key !== "string" || !key.startsWith(prefix)) return false;
    const datePart = key.slice(prefix.length);
    return DATE_PATTERN.test(datePart);
  });

  if (matchingKeys.length === 0) return [];

  const values = await getMany<JournalEntry | undefined>(matchingKeys);
  return values
    .filter((item): item is JournalEntry => Boolean(item && item.date))
    .sort((a, b) => b.date.localeCompare(a.date));
}

export async function getDirtyEntries(userId: number): Promise<JournalEntry[]> {
  const entries = await listLocalEntries(userId);
  return entries.filter((entry) => entry.dirty);
}

export async function getCachedFolderId(userId: number): Promise<string | null> {
  const folderId = await get<string>(folderKey(userId));
  return typeof folderId === "string" && folderId.length > 0 ? folderId : null;
}

export async function setCachedFolderId(
  userId: number,
  folderId: string
): Promise<void> {
  await set(folderKey(userId), folderId);
}

export async function clearCachedFolderId(userId: number): Promise<void> {
  await del(folderKey(userId));
}

/**
 * Purge all local IndexedDB journal entries & cached folder ID for a deleted account.
 */
export async function clearUserJournalData(userId: number): Promise<void> {
  const prefix = entryPrefixForUser(userId);
  const fKey = folderKey(userId);
  const allKeys = await keys();
  const keysToRemove = allKeys.filter(
    (key): key is string =>
      typeof key === "string" && (key.startsWith(prefix) || key === fKey)
  );
  if (keysToRemove.length > 0) {
    await delMany(keysToRemove);
  }
}

export function serializeEntryToMarkdown(entry: JournalEntry): string {
  const cleanTitle = entry.title.trim();
  const lines = ["---", `date: ${entry.date}`];
  if (cleanTitle) {
    lines.push(`title: ${JSON.stringify(cleanTitle)}`);
  }
  if (entry.bookmarked) {
    lines.push("bookmarked: true");
  }
  const uniqueLogged = Array.from(
    new Set((entry.loggedActivityIds ?? []).filter(Boolean))
  );
  if (uniqueLogged.length > 0) {
    lines.push(
      `logged_activity: [${uniqueLogged.map((id) => JSON.stringify(id)).join(", ")}]`
    );
  }
  lines.push(`updated_at: ${entry.updatedAt}`);
  lines.push("---", "");

  const normalizedContent = entry.content.replace(/\r\n/g, "\n").trimEnd();
  return normalizedContent
    ? `${lines.join("\n")}${normalizedContent}\n`
    : `${lines.join("\n")}`;
}

export function parseEntryFromMarkdown(
  date: string,
  raw: string,
  fallbackTitle = ""
): {
  date: string;
  title: string;
  content: string;
  updatedAt: string;
  bookmarked: boolean;
  loggedActivityIds: string[];
} {
  const { meta, body } = parseYamlFrontmatter(raw);
  return {
    date,
    title: meta?.title || fallbackTitle,
    content: body.trimEnd(),
    updatedAt: meta?.updatedAt || new Date().toISOString(),
    bookmarked: Boolean(meta?.bookmarked),
    loggedActivityIds: Array.from(new Set(meta?.loggedActivity ?? [])),
  };
}

export function downloadEntryAsMarkdown(entry: JournalEntry): void {
  const markdown = serializeEntryToMarkdown(entry);
  const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${entry.date}.md`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
