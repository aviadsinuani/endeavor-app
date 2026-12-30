import { ApiError, wikiApi } from "../api";
import type { GitHubToken } from "../types";
import {
  GITHUB_API_BASE,
  buildGitHubHeaders,
  decodeUtf8Base64,
  encodeUtf8Base64,
} from "./githubCommon";
import { registerJournalTokenClearer } from "./journalTokenCache";
import {
  clearUserWikiData,
  deleteCachedWikiFiles,
  getCachedWikiMeta,
  listCachedWikiFiles,
  notifyLocalWikiUpdated,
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

export class WikiReadOnlyTokenError extends Error {
  constructor(
    message = "Your Library GitHub token is read-only. Grant Contents: Read and write permission to save changes to your Wiki Vault."
  ) {
    super(message);
    this.name = "WikiReadOnlyTokenError";
  }
}

export class UnsafeWikiWritePathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeWikiWritePathError";
  }
}

export class WikiFileAlreadyExistsError extends Error {
  path: string;

  constructor(path: string) {
    super(`Wiki file already exists: ${path}`);
    this.name = "WikiFileAlreadyExistsError";
    this.path = path;
  }
}

const PROTECTED_WIKI_WRITE_PATHS = new Set([
  "wiki/schema.md",
  "wiki/log.md",
]);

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

/**
 * Strictly validates that a browser-initiated Wiki Vault write stays inside `wiki/`
 * with safe path segments and `.md` extension (rejecting traversal, backslashes,
 * hidden dotfiles, and `wiki/skills/`).
 */
export function validateWikiWritePath(relPath: string): string {
  const trimmed = relPath.trim();
  if (!trimmed) {
    throw new UnsafeWikiWritePathError("Wiki write path cannot be empty.");
  }
  if (/[\0-\x1f\x7f\\]/.test(trimmed)) {
    throw new UnsafeWikiWritePathError(
      `Invalid characters in wiki path: ${relPath}`
    );
  }
  if (trimmed.startsWith("/") || trimmed.endsWith("/")) {
    throw new UnsafeWikiWritePathError(
      `Wiki path must be relative without leading/trailing slash: ${relPath}`
    );
  }

  const segments = trimmed.split("/");
  if (segments.length < 2) {
    throw new UnsafeWikiWritePathError(
      `Wiki write path must be inside 'wiki/': ${relPath}`
    );
  }
  if (segments[0].toLowerCase() !== "wiki") {
    throw new UnsafeWikiWritePathError(
      `Wiki write path must start with 'wiki/': ${relPath}`
    );
  }

  for (const seg of segments) {
    if (!seg || seg === "." || seg === ".." || seg.startsWith(".")) {
      throw new UnsafeWikiWritePathError(
        `Unsafe segment '${seg}' in wiki path: ${relPath}`
      );
    }
  }

  const normalized = ["wiki", ...segments.slice(1)].join("/");
  const lower = normalized.toLowerCase();
  if (lower.startsWith("wiki/skills/")) {
    throw new UnsafeWikiWritePathError(
      `Cannot overwrite protected skills path: ${relPath}`
    );
  }
  if (PROTECTED_WIKI_WRITE_PATHS.has(lower)) {
    throw new UnsafeWikiWritePathError(
      `Cannot overwrite protected vault file: ${relPath}`
    );
  }
  if (!lower.endsWith(".md")) {
    throw new UnsafeWikiWritePathError(
      `Wiki chat writes may only target '.md' files: ${relPath}`
    );
  }

  return normalized;
}

function encodeRepoPath(path: string): string {
  return path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

/**
 * Writes a UTF-8 Markdown file directly from the browser to the user's GitHub Wiki Vault
 * via GitHub Contents API (`GET` sha + `PUT` base64) and immediately updates the
 * per-user IndexedDB `wikiDb` cache.
 * Passing an updater callback `(existingRemoteContent) => nextContent` guarantees
 * read-modify-write operations merge against the live remote file on GitHub.
 * Throws `WikiReadOnlyTokenError` on HTTP 403 and `WikiReconnectRequiredError` on HTTP 401.
 */
export async function writeWikiVaultFile(
  userId: number,
  relPath: string,
  contentOrUpdater: string | ((existingRemoteContent: string | null) => string),
  commitMessage: string,
  options: { createOnly?: boolean } = {}
): Promise<{ path: string; sha: string }> {
  const safePath = validateWikiWritePath(relPath);
  const auth = await getWikiToken(false);
  const { access_token, owner, repo, branch } = auth;

  const encodedPath = encodeRepoPath(safePath);
  const contentsUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}`;

  // 1. Read current remote SHA (and existing content for updater callbacks) if file exists
  let existingSha: string | undefined;
  let existingRemoteContent: string | null = null;
  const getRes = await githubFetch(
    `${contentsUrl}?ref=${encodeURIComponent(branch)}`,
    access_token
  );
  if (getRes.status === 200) {
    if (options.createOnly) {
      throw new WikiFileAlreadyExistsError(safePath);
    }
    const existing = (await getRes.json()) as {
      sha?: string;
      content?: string;
      encoding?: string;
    };
    if (typeof existing.sha === "string" && existing.sha) {
      existingSha = existing.sha;
    }
    if (
      existing.encoding === "base64" &&
      typeof existing.content === "string"
    ) {
      existingRemoteContent = decodeUtf8Base64(existing.content);
    } else if (typeof existing.content === "string") {
      existingRemoteContent = existing.content;
    }
  } else if (getRes.status === 403) {
    throw new WikiReadOnlyTokenError();
  } else if (getRes.status !== 404) {
    throw new Error(
      `Could not inspect ${safePath} in Wiki Vault (HTTP ${getRes.status}).`
    );
  }

  const resolvedContent =
    typeof contentOrUpdater === "function"
      ? contentOrUpdater(existingRemoteContent)
      : contentOrUpdater;

  // 2. PUT UTF-8 base64 content directly to GitHub
  const normalizedContent = resolvedContent.replace(/\r\n/g, "\n").trimEnd() + "\n";
  const body: Record<string, string> = {
    message: commitMessage.trim() || `Update ${safePath}`,
    content: encodeUtf8Base64(normalizedContent),
    branch,
  };
  if (existingSha) {
    body.sha = existingSha;
  }

  const putRes = await fetch(contentsUrl, {
    method: "PUT",
    headers: buildGitHubHeaders(access_token, {
      "Content-Type": "application/json",
    }),
    body: JSON.stringify(body),
  });

  if (putRes.status === 401) {
    clearWikiGitHubToken();
    throw new WikiReconnectRequiredError(
      "GitHub Wiki token is invalid or expired. Please reconnect your Wiki Vault."
    );
  }
  if (putRes.status === 403) {
    throw new WikiReadOnlyTokenError();
  }
  if (putRes.status === 409) {
    throw new Error(
      `${safePath} was modified remotely. Sync your Library and try again.`
    );
  }
  if (!putRes.ok) {
    let detail = `Could not write ${safePath} to GitHub (HTTP ${putRes.status}).`;
    try {
      const errData = (await putRes.json()) as { message?: string };
      if (typeof errData?.message === "string" && errData.message.trim()) {
        detail = errData.message.trim();
      }
    } catch {
      // ignore non-JSON body
    }
    throw new Error(detail);
  }

  const putData = (await putRes.json()) as { content?: { sha?: string } };
  const newSha = putData.content?.sha ?? existingSha ?? "";

  await saveCachedWikiFiles(userId, [
    {
      path: safePath,
      sha: newSha,
      content: normalizedContent,
      fetchedAt: new Date().toISOString(),
    },
  ]);

  notifyLocalWikiUpdated(userId, safePath);

  return { path: safePath, sha: newSha };
}
