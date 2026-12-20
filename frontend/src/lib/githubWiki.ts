import { ApiError, wikiApi } from "../api";
import type { GitHubToken } from "../types";
import {
  GITHUB_API_BASE,
  buildGitHubHeaders,
  decodeUtf8Base64,
} from "./githubCommon";
import { registerJournalTokenClearer } from "./journalTokenCache";
import {
  clearUserWikiData,
  deleteCachedWikiFiles,
  getCachedWikiMeta,
  listCachedWikiFiles,
  saveCachedWikiFiles,
  saveCachedWikiMeta,
  type CachedWikiFile,
} from "./wikiDb";

const FETCH_CONCURRENCY = 6;

export class WikiReconnectRequiredError extends Error {
  constructor(
    message = "GitHub Wiki Vault connection expired. Reconnect in Account -> Integrations."
  ) {
    super(message);
    this.name = "WikiReconnectRequiredError";
  }
}

export interface WikiSyncResult {
  files: CachedWikiFile[];
  addedOrUpdated: number;
  removed: number;
  totalFiles: number;
  owner: string;
  repo: string;
  branch: string;
}

export interface WikiStorageAdapter {
  readonly id: string;
  readonly label: string;
  syncVault(userId: number): Promise<WikiSyncResult>;
  clearToken(): void;
}

/**
 * Strictly RAM-only GitHub PAT cache for the Wiki Vault (never persisted to storage).
 */
let cachedWikiToken: GitHubToken | null = null;

export function clearWikiGitHubToken(): void {
  cachedWikiToken = null;
}

registerJournalTokenClearer("github_wiki", clearWikiGitHubToken);

async function getWikiToken(forceRefresh = false): Promise<GitHubToken> {
  if (!forceRefresh && cachedWikiToken) {
    return cachedWikiToken;
  }
  try {
    const minted = await wikiApi.mintGitHubToken();
    cachedWikiToken = minted;
    return minted;
  } catch (err) {
    cachedWikiToken = null;
    if (err instanceof ApiError && err.status === 401) {
      throw new WikiReconnectRequiredError(err.message);
    }
    throw err;
  }
}

async function githubFetch(url: string, token: string): Promise<Response> {
  const res = await fetch(url, {
    headers: buildGitHubHeaders(token),
  });
  if (res.status === 401) {
    clearWikiGitHubToken();
    throw new WikiReconnectRequiredError(
      "GitHub Wiki token is invalid or expired. Please reconnect your Wiki Vault."
    );
  }
  return res;
}

interface GitTreeItem {
  path?: string;
  type?: string;
  sha?: string;
}

function isVaultFilePath(path: string, hasWikiPrefix: boolean): boolean {
  const lower = path.toLowerCase();
  if (hasWikiPrefix) {
    if (!lower.startsWith("wiki/")) return false;
    if (lower.startsWith("wiki/skills/")) return false;
    if (lower === "wiki/.state.json" || lower.includes("/.")) return false;
    return lower.endsWith(".md") || lower === "wiki/vault.json";
  }
  if (lower.startsWith(".") || lower.includes("/.")) return false;
  if (lower.startsWith("scripts/")) return false;
  return lower.endsWith(".md") || lower === "vault.json";
}

async function fetchBlobContent(
  owner: string,
  repo: string,
  sha: string,
  token: string
): Promise<string> {
  const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/blobs/${encodeURIComponent(sha)}`;
  const res = await githubFetch(url, token);
  if (!res.ok) {
    throw new Error(`Failed to fetch wiki file blob (HTTP ${res.status}).`);
  }
  const data = (await res.json()) as { content?: string; encoding?: string };
  if (data.encoding === "base64" && typeof data.content === "string") {
    return decodeUtf8Base64(data.content);
  }
  return typeof data.content === "string" ? data.content : "";
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIdx = 0;

  async function run(): Promise<void> {
    while (nextIdx < items.length) {
      const idx = nextIdx;
      nextIdx += 1;
      results[idx] = await worker(items[idx]);
    }
  }

  const workers = Array.from(
    { length: Math.min(limit, Math.max(1, items.length)) },
    () => run()
  );
  await Promise.all(workers);
  return results;
}

/**
 * Fast incremental GitHub Wiki Vault sync:
 * 1. Fetches the full vault tree in a single Git Trees API call (`?recursive=1`).
 * 2. Compares blob SHAs against IndexedDB cache (`endeavor:wiki:v1:{userId}:...`).
 * 3. Downloads only added/changed files and removes deleted paths cleanly.
 */
export async function syncWikiWithGitHub(
  userId: number
): Promise<WikiSyncResult> {
  const auth = await getWikiToken();
  const { access_token, owner, repo, branch } = auth;

  const prevMeta = await getCachedWikiMeta(userId);
  if (
    prevMeta &&
    (prevMeta.owner !== owner ||
      prevMeta.repo !== repo ||
      prevMeta.branch !== branch)
  ) {
    await clearUserWikiData(userId);
  }

  const treeUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`;
  const treeRes = await githubFetch(treeUrl, access_token);

  if (treeRes.status === 404 || treeRes.status === 409) {
    // Empty repository or branch not created yet — clear any stale local cache
    await clearUserWikiData(userId);
    await saveCachedWikiMeta(userId, {
      owner,
      repo,
      branch,
      lastSyncedAt: new Date().toISOString(),
      fileCount: 0,
    });
    return {
      files: [],
      addedOrUpdated: 0,
      removed: 0,
      totalFiles: 0,
      owner,
      repo,
      branch,
    };
  }

  if (!treeRes.ok) {
    throw new Error(
      `Could not list Wiki Vault files from ${owner}/${repo} (HTTP ${treeRes.status}).`
    );
  }

  const treeData = (await treeRes.json()) as { tree?: GitTreeItem[] };
  const allBlobs = (treeData.tree ?? []).filter(
    (item): item is { path: string; type: string; sha: string } =>
      item.type === "blob" &&
      typeof item.path === "string" &&
      typeof item.sha === "string"
  );

  const hasWikiPrefix = allBlobs.some((b) =>
    b.path.toLowerCase().startsWith("wiki/")
  );
  const remoteBlobs = allBlobs.filter((b) =>
    isVaultFilePath(b.path, hasWikiPrefix)
  );

  const cachedFiles = await listCachedWikiFiles(userId);
  const cachedByPath = new Map(cachedFiles.map((f) => [f.path, f]));
  const remotePathSet = new Set(remoteBlobs.map((b) => b.path));

  const removedPaths = cachedFiles
    .filter((f) => !remotePathSet.has(f.path))
    .map((f) => f.path);

  const toFetch = remoteBlobs.filter((b) => {
    const existing = cachedByPath.get(b.path);
    return !existing || existing.sha !== b.sha;
  });

  const nowIso = new Date().toISOString();
  const downloaded = await mapWithConcurrency(
    toFetch,
    FETCH_CONCURRENCY,
    async (blob) => {
      const content = await fetchBlobContent(
        owner,
        repo,
        blob.sha,
        access_token
      );
      const record: CachedWikiFile = {
        path: blob.path,
        sha: blob.sha,
        content,
        fetchedAt: nowIso,
      };
      return record;
    }
  );

  if (downloaded.length > 0) {
    await saveCachedWikiFiles(userId, downloaded);
  }
  if (removedPaths.length > 0) {
    await deleteCachedWikiFiles(userId, removedPaths);
  }

  const finalFiles = await listCachedWikiFiles(userId);
  await saveCachedWikiMeta(userId, {
    owner,
    repo,
    branch,
    lastSyncedAt: nowIso,
    fileCount: finalFiles.length,
  });

  return {
    files: finalFiles,
    addedOrUpdated: downloaded.length,
    removed: removedPaths.length,
    totalFiles: finalFiles.length,
    owner,
    repo,
    branch,
  };
}

export const githubWikiAdapter: WikiStorageAdapter = {
  id: "github",
  label: "GitHub Wiki Vault",
  syncVault: syncWikiWithGitHub,
  clearToken: clearWikiGitHubToken,
};
