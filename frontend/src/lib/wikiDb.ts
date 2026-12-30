import { delMany, get, getMany, keys, set, setMany } from "idb-keyval";

export const WIKI_LOCAL_UPDATED_EVENT = "endeavor:wiki-local-updated";

export function notifyLocalWikiUpdated(userId: number, path?: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(WIKI_LOCAL_UPDATED_EVENT, { detail: { userId, path } })
  );
}

export interface CachedWikiFile {
  path: string; // e.g., "wiki/projects/endeavor.md" or "wiki/vault.json"
  sha: string;
  content: string;
  fetchedAt: string;
}

export interface CachedWikiMeta {
  owner: string;
  repo: string;
  branch: string;
  lastSyncedAt: string;
  fileCount: number;
}

function userPrefix(userId: number): string {
  return `endeavor:wiki:v1:${userId}:`;
}

function fileKey(userId: number, path: string): string {
  return `${userPrefix(userId)}file:${path}`;
}

function metaKey(userId: number): string {
  return `${userPrefix(userId)}meta`;
}

export async function listCachedWikiFiles(
  userId: number
): Promise<CachedWikiFile[]> {
  const prefix = `${userPrefix(userId)}file:`;
  const allKeys = await keys();
  const matching = allKeys.filter(
    (k): k is string => typeof k === "string" && k.startsWith(prefix)
  );
  if (matching.length === 0) return [];
  const entries = await getMany<CachedWikiFile | undefined>(matching);
  return entries
    .filter((f): f is CachedWikiFile => Boolean(f && f.path))
    .sort((a, b) => a.path.localeCompare(b.path));
}

export async function saveCachedWikiFiles(
  userId: number,
  files: CachedWikiFile[]
): Promise<void> {
  if (files.length === 0) return;
  await setMany(files.map((f) => [fileKey(userId, f.path), f]));
}

export async function deleteCachedWikiFiles(
  userId: number,
  paths: string[]
): Promise<void> {
  if (paths.length === 0) return;
  await delMany(paths.map((p) => fileKey(userId, p)));
}

export async function getCachedWikiMeta(
  userId: number
): Promise<CachedWikiMeta | null> {
  return (await get<CachedWikiMeta>(metaKey(userId))) ?? null;
}

export async function saveCachedWikiMeta(
  userId: number,
  meta: CachedWikiMeta
): Promise<void> {
  await set(metaKey(userId), meta);
}

/**
 * Purges all cached wiki files and metadata for a specific user from IndexedDB.
 * Called on account deletion or when switching Wiki Vault repositories.
 */
export async function clearUserWikiData(userId: number): Promise<void> {
  const prefix = userPrefix(userId);
  const allKeys = await keys();
  const matching = allKeys.filter(
    (k): k is string => typeof k === "string" && k.startsWith(prefix)
  );
  if (matching.length > 0) {
    await delMany(matching);
  }
}
