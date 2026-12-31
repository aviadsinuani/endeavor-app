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

export class WikiActionsPermissionError extends Error {
  constructor(
    message = "Your Library GitHub token lacks Actions permission. Add 'Actions: Read and write' on your Endeavor-Library Fine-Grained PAT in GitHub settings, then reconnect in Account -> Integrations."
  ) {
    super(message);
    this.name = "WikiActionsPermissionError";
  }
}

export class WikiWorkflowNotFoundError extends Error {
  workflow: string;

  constructor(workflow: string) {
    super(
      `Workflow '${workflow}' is not installed in your Library repository (.github/workflows/${workflow}).`
    );
    this.name = "WikiWorkflowNotFoundError";
    this.workflow = workflow;
  }
}

export type WikiWorkflowFile = "nightly-wiki.yml" | "librarian-routines.yml";

export interface WikiWorkflowSpec {
  workflow: WikiWorkflowFile;
  inputKey: "mode" | "routine";
  allowedValues: readonly string[];
  displayTitle: string;
}

export const ALLOWED_WIKI_WORKFLOWS: Record<WikiWorkflowFile, WikiWorkflowSpec> = {
  "nightly-wiki.yml": {
    workflow: "nightly-wiki.yml",
    inputKey: "mode",
    allowedValues: ["ingest", "enrich", "lint", "synthesize"] as const,
    displayTitle: "Nightly Librarian",
  },
  "librarian-routines.yml": {
    workflow: "librarian-routines.yml",
    inputKey: "routine",
    allowedValues: [
      "all-morning",
      "actions",
      "missions-auto",
      "missions-daily",
      "missions-weekly",
      "missions-monthly",
    ] as const,
    displayTitle: "Librarian Routines",
  },
};

export interface WikiWorkflowDispatchResult {
  workflow: WikiWorkflowFile;
  inputValue: string;
  dispatchedAt: string;
  owner: string;
  repo: string;
  branch: string;
}

export interface WikiWorkflowRunStatus {
  id: number;
  status: string;
  conclusion: string | null;
  htmlUrl: string;
  createdAt: string;
  updatedAt: string;
}

export function validateWikiWorkflowDispatch(
  workflow: string,
  inputValue: string
): {
  workflow: WikiWorkflowFile;
  inputKey: "mode" | "routine";
  inputValue: string;
} {
  const cleanWorkflow = workflow
    .trim()
    .replace(/^\.github\/workflows\//i, "");
  const spec = ALLOWED_WIKI_WORKFLOWS[cleanWorkflow as WikiWorkflowFile];
  if (!spec) {
    throw new Error(
      `Workflow '${workflow}' is not allowlisted. Supported: nightly-wiki.yml, librarian-routines.yml.`
    );
  }
  const cleanInput = inputValue.trim().toLowerCase();
  if (!spec.allowedValues.includes(cleanInput)) {
    throw new Error(
      `Input '${inputValue}' is not allowed for ${spec.workflow}. Allowed values: ${spec.allowedValues.join(", ")}.`
    );
  }
  return {
    workflow: spec.workflow,
    inputKey: spec.inputKey,
    inputValue: cleanInput,
  };
}

export const MAX_WIKI_BATCH_OPS = 12;
export const MAX_WIKI_BATCH_DELETES = 3;

const PROTECTED_WIKI_WRITE_PATHS = new Set([
  "wiki/schema.md",
  "wiki/log.md",
]);

const PROTECTED_WIKI_DELETE_PATHS = new Set([
  "wiki/schema.md",
  "wiki/log.md",
  "wiki/instructions.md",
  "wiki/index.md",
]);

export type WikiBatchOperationInput =
  | { type: "create"; path: string; content: string }
  | { type: "update"; path: string; mode: "append" | "replace"; content: string }
  | { type: "delete"; path: string };

export interface WikiBatchCommitResult {
  commitSha: string;
  parentCommitSha: string;
  changedPaths: string[];
  deletedPaths: string[];
  commitUrl: string;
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

/**
 * Strictly validates that a browser-initiated Wiki Vault write stays inside `wiki/`
 * with safe path segments and `.md` extension (rejecting traversal, backslashes,
 * hidden dotfiles, `wiki/skills/`, `wiki/SCHEMA.md`, `wiki/log.md`, and by default
 * `wiki/INSTRUCTIONS.md` unless `allowInstructions: true` is explicitly passed by
 * user-approved `rulebook_append`).
 */
export function validateWikiWritePath(
  relPath: string,
  options: { allowInstructions?: boolean } = {}
): string {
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
  if (
    PROTECTED_WIKI_WRITE_PATHS.has(lower) ||
    (lower === "wiki/instructions.md" && !options.allowInstructions)
  ) {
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

/**
 * Strictly validates a browser-initiated Wiki Vault delete path.
 * Enforces all `validateWikiWritePath` rules AND additionally blocks deleting
 * `wiki/INSTRUCTIONS.md` and `wiki/index.md`.
 */
export function validateWikiDeletePath(relPath: string): string {
  const normalized = validateWikiWritePath(relPath);
  if (PROTECTED_WIKI_DELETE_PATHS.has(normalized.toLowerCase())) {
    throw new UnsafeWikiWritePathError(
      `Cannot delete protected vault file: ${relPath}`
    );
  }
  return normalized;
}

export function stampWikiUpdatedDate(
  raw: string,
  todayDate = new Date().toISOString().slice(0, 10)
): string {
  const normalized = raw.replace(/\r\n/g, "\n");
  const fmMatch = normalized.match(/^---\n([\s\S]*?)\n---(\n|$)/);
  if (!fmMatch) return normalized;

  const headerLines = fmMatch[1].split("\n");
  let replaced = false;
  const nextLines = headerLines.map((line) => {
    if (/^\s*updated\s*:/i.test(line)) {
      replaced = true;
      return `updated: ${todayDate}`;
    }
    return line;
  });
  if (!replaced) {
    nextLines.push(`updated: ${todayDate}`);
  }
  const rest = normalized.slice(fmMatch[0].length);
  return `---\n${nextLines.join("\n")}\n---\n${rest}`;
}

export function appendWikiMarkdownContent(
  existingContent: string | null,
  addition: string,
  todayDate = new Date().toISOString().slice(0, 10)
): string {
  const cleanAddition = addition.replace(/\r\n/g, "\n").trim();
  if (!existingContent || !existingContent.trim()) {
    return `${cleanAddition}\n`;
  }
  const stamped = stampWikiUpdatedDate(existingContent, todayDate).trimEnd();
  if (!cleanAddition) {
    return `${stamped}\n`;
  }
  return `${stamped}\n\n${cleanAddition}\n`;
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
  options: { createOnly?: boolean; allowInstructions?: boolean } = {}
): Promise<{ path: string; sha: string }> {
  const safePath = validateWikiWritePath(relPath, {
    allowInstructions: options.allowInstructions,
  });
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

async function githubMutationFetch(
  url: string,
  token: string,
  init: RequestInit
): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: buildGitHubHeaders(token, {
      "Content-Type": "application/json",
      ...(init.headers as Record<string, string> | undefined),
    }),
  });
  if (res.status === 401) {
    clearWikiGitHubToken();
    throw new WikiReconnectRequiredError(
      "GitHub Wiki token is invalid or expired. Please reconnect your Wiki Vault."
    );
  }
  if (res.status === 403) {
    throw new WikiReadOnlyTokenError();
  }
  return res;
}

async function extractGitHubErrorMessage(
  res: Response,
  fallback: string
): Promise<string> {
  try {
    const errData = (await res.json()) as { message?: string };
    if (typeof errData?.message === "string" && errData.message.trim()) {
      return errData.message.trim();
    }
  } catch {
    // ignore non-JSON body
  }
  return fallback;
}

/**
 * Deletes a Markdown file directly from the user's GitHub Wiki Vault via Contents API
 * (`GET` sha + `DELETE`), removes it from IndexedDB cache, and notifies mounted `WikiPanel`.
 */
export async function deleteWikiVaultFile(
  userId: number,
  relPath: string,
  commitMessage: string
): Promise<{ path: string; deleted: true }> {
  const safePath = validateWikiDeletePath(relPath);
  const auth = await getWikiToken(false);
  const { access_token, owner, repo, branch } = auth;

  const encodedPath = encodeRepoPath(safePath);
  const contentsUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}`;

  const getRes = await githubFetch(
    `${contentsUrl}?ref=${encodeURIComponent(branch)}`,
    access_token
  );
  if (getRes.status === 403) {
    throw new WikiReadOnlyTokenError();
  }
  if (getRes.status === 404) {
    throw new Error(`Wiki file not found: ${safePath}`);
  }
  if (!getRes.ok) {
    throw new Error(
      `Could not inspect ${safePath} before delete (HTTP ${getRes.status}).`
    );
  }

  const existing = (await getRes.json()) as { sha?: string };
  if (!existing.sha) {
    throw new Error(`Could not resolve remote SHA for ${safePath}.`);
  }

  const delRes = await githubMutationFetch(contentsUrl, access_token, {
    method: "DELETE",
    body: JSON.stringify({
      message: commitMessage.trim() || `Delete ${safePath}`,
      sha: existing.sha,
      branch,
    }),
  });

  if (delRes.status === 409) {
    throw new Error(
      `${safePath} was modified remotely. Sync your Library and try again.`
    );
  }
  if (!delRes.ok) {
    throw new Error(
      await extractGitHubErrorMessage(
        delRes,
        `Could not delete ${safePath} from GitHub (HTTP ${delRes.status}).`
      )
    );
  }

  await deleteCachedWikiFiles(userId, [safePath]);
  notifyLocalWikiUpdated(userId, safePath);

  return { path: safePath, deleted: true };
}

/**
 * Atomically commits 1..12 Wiki Vault file operations (create / update append|replace / delete)
 * as a single Git commit via GitHub's Git Data API (`ref -> commit -> blobs -> tree -> commit -> patch ref`),
 * then updates IndexedDB cache and dispatches `WIKI_LOCAL_UPDATED_EVENT`.
 */
export async function commitWikiVaultBatch(
  userId: number,
  operations: WikiBatchOperationInput[],
  commitMessage: string,
  options: { todayDate?: string } = {}
): Promise<WikiBatchCommitResult> {
  if (!Array.isArray(operations) || operations.length === 0) {
    throw new Error("Batch commit requires at least one file operation.");
  }
  if (operations.length > MAX_WIKI_BATCH_OPS) {
    throw new Error(
      `Batch exceeds maximum of ${MAX_WIKI_BATCH_OPS} file operations.`
    );
  }

  // 1. Upfront validation before ANY remote call
  const seenLowerPaths = new Set<string>();
  let deleteCount = 0;
  const validatedOps: WikiBatchOperationInput[] = [];

  for (const op of operations) {
    if (op.type === "delete") {
      deleteCount += 1;
      if (deleteCount > MAX_WIKI_BATCH_DELETES) {
        throw new Error(
          `Batch exceeds maximum of ${MAX_WIKI_BATCH_DELETES} file deletes.`
        );
      }
      const safePath = validateWikiDeletePath(op.path);
      const lower = safePath.toLowerCase();
      if (seenLowerPaths.has(lower)) {
        throw new Error(`Duplicate target path in batch: ${safePath}`);
      }
      seenLowerPaths.add(lower);
      validatedOps.push({ type: "delete", path: safePath });
      continue;
    }

    const safePath = validateWikiWritePath(op.path);
    const lower = safePath.toLowerCase();
    if (seenLowerPaths.has(lower)) {
      throw new Error(`Duplicate target path in batch: ${safePath}`);
    }
    seenLowerPaths.add(lower);

    if (typeof op.content !== "string" || !op.content.trim()) {
      throw new Error(`Operation for ${safePath} requires non-empty content.`);
    }

    if (op.type === "create") {
      validatedOps.push({ type: "create", path: safePath, content: op.content });
    } else {
      validatedOps.push({
        type: "update",
        path: safePath,
        mode: op.mode === "replace" ? "replace" : "append",
        content: op.content,
      });
    }
  }

  const auth = await getWikiToken(false);
  const { access_token, owner, repo, branch } = auth;
  const repoBase = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const encodedBranchRef = branch
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");

  // 2. Fetch current branch HEAD commit & base tree SHA
  const refRes = await githubFetch(
    `${repoBase}/git/ref/heads/${encodedBranchRef}`,
    access_token
  );
  if (refRes.status === 403) {
    throw new WikiReadOnlyTokenError();
  }
  if (!refRes.ok) {
    throw new Error(
      await extractGitHubErrorMessage(
        refRes,
        `Could not read branch '${branch}' ref (HTTP ${refRes.status}).`
      )
    );
  }
  const refData = (await refRes.json()) as { object?: { sha?: string } };
  const headSha = refData.object?.sha;
  if (!headSha) {
    throw new Error(`Branch '${branch}' is missing a HEAD commit SHA.`);
  }

  const commitRes = await githubFetch(
    `${repoBase}/git/commits/${encodeURIComponent(headSha)}`,
    access_token
  );
  if (commitRes.status === 403) {
    throw new WikiReadOnlyTokenError();
  }
  if (!commitRes.ok) {
    throw new Error(
      await extractGitHubErrorMessage(
        commitRes,
        `Could not read HEAD commit ${headSha} (HTTP ${commitRes.status}).`
      )
    );
  }
  const commitData = (await commitRes.json()) as { tree?: { sha?: string } };
  const baseTreeSha = commitData.tree?.sha;
  if (!baseTreeSha) {
    throw new Error("Could not resolve base tree SHA for HEAD commit.");
  }

  // 3. Always inspect remote tree (createOnly check, delete existence, live append merge, and canonical casing for pure-replace)
  const remoteBlobByLowerPath = new Map<string, { path: string; sha: string }>();
  const treeLookupRes = await githubFetch(
    `${repoBase}/git/trees/${encodeURIComponent(baseTreeSha)}?recursive=1`,
    access_token
  );
  if (treeLookupRes.status === 403) {
    throw new WikiReadOnlyTokenError();
  }
  if (!treeLookupRes.ok) {
    throw new Error(
      await extractGitHubErrorMessage(
        treeLookupRes,
        `Could not inspect remote vault tree (HTTP ${treeLookupRes.status}).`
      )
    );
  }
  const treeLookupData = (await treeLookupRes.json()) as {
    tree?: GitTreeItem[];
  };
  for (const item of treeLookupData.tree ?? []) {
    if (
      item.type === "blob" &&
      typeof item.path === "string" &&
      typeof item.sha === "string"
    ) {
      remoteBlobByLowerPath.set(item.path.toLowerCase(), {
        path: item.path,
        sha: item.sha,
      });
    }
  }

  // 4. Resolve final contents & create Git blobs for creates/updates
  const treeEntries: Array<{
    path: string;
    mode: "100644";
    type: "blob";
    sha: string | null;
  }> = [];
  const filesToCache: CachedWikiFile[] = [];
  const changedPaths: string[] = [];
  const deletedPaths: string[] = [];
  const nowIso = new Date().toISOString();

  for (const op of validatedOps) {
    const lower = op.path.toLowerCase();
    const remoteExisting = remoteBlobByLowerPath.get(lower);

    if (op.type === "delete") {
      if (!remoteExisting) {
        throw new Error(`Wiki file not found: ${op.path}`);
      }
      const targetPath = remoteExisting.path;
      treeEntries.push({
        path: targetPath,
        mode: "100644",
        type: "blob",
        sha: null,
      });
      deletedPaths.push(targetPath);
      continue;
    }

    if (op.type === "create" && remoteExisting) {
      throw new WikiFileAlreadyExistsError(op.path);
    }

    let finalContent: string;
    if (op.type === "update" && op.mode === "append") {
      let existingRemoteText: string | null = null;
      if (remoteExisting) {
        existingRemoteText = await fetchBlobContent(
          owner,
          repo,
          remoteExisting.sha,
          access_token
        );
      }
      finalContent = appendWikiMarkdownContent(
        existingRemoteText,
        op.content,
        options.todayDate
      );
    } else {
      finalContent = `${op.content.replace(/\r\n/g, "\n").trimEnd()}\n`;
    }

    const blobRes = await githubMutationFetch(
      `${repoBase}/git/blobs`,
      access_token,
      {
        method: "POST",
        body: JSON.stringify({
          content: finalContent,
          encoding: "utf-8",
        }),
      }
    );
    if (!blobRes.ok) {
      throw new Error(
        await extractGitHubErrorMessage(
          blobRes,
          `Could not upload blob for ${op.path} (HTTP ${blobRes.status}).`
        )
      );
    }
    const blobData = (await blobRes.json()) as { sha?: string };
    if (!blobData.sha) {
      throw new Error(`GitHub did not return a blob SHA for ${op.path}.`);
    }

    const targetPath = remoteExisting?.path ?? op.path;
    treeEntries.push({
      path: targetPath,
      mode: "100644",
      type: "blob",
      sha: blobData.sha,
    });
    filesToCache.push({
      path: targetPath,
      sha: blobData.sha,
      content: finalContent,
      fetchedAt: nowIso,
    });
    changedPaths.push(targetPath);
  }

  // 5. Create new Git tree based on baseTreeSha
  const newTreeRes = await githubMutationFetch(
    `${repoBase}/git/trees`,
    access_token,
    {
      method: "POST",
      body: JSON.stringify({
        base_tree: baseTreeSha,
        tree: treeEntries,
      }),
    }
  );
  if (!newTreeRes.ok) {
    throw new Error(
      await extractGitHubErrorMessage(
        newTreeRes,
        `Could not create Git tree for batch commit (HTTP ${newTreeRes.status}).`
      )
    );
  }
  const newTreeData = (await newTreeRes.json()) as { sha?: string };
  if (!newTreeData.sha) {
    throw new Error("GitHub did not return a new tree SHA.");
  }

  // 6. Create atomic commit referencing parent HEAD
  const newCommitRes = await githubMutationFetch(
    `${repoBase}/git/commits`,
    access_token,
    {
      method: "POST",
      body: JSON.stringify({
        message:
          commitMessage.trim() ||
          `Librarian vault batch (${changedPaths.length + deletedPaths.length} files)`,
        tree: newTreeData.sha,
        parents: [headSha],
      }),
    }
  );
  if (!newCommitRes.ok) {
    throw new Error(
      await extractGitHubErrorMessage(
        newCommitRes,
        `Could not create Git commit (HTTP ${newCommitRes.status}).`
      )
    );
  }
  const newCommitData = (await newCommitRes.json()) as { sha?: string };
  const newCommitSha = newCommitData.sha;
  if (!newCommitSha) {
    throw new Error("GitHub did not return a new commit SHA.");
  }

  // 7. Fast-forward branch ref (`force: false` so concurrent remote changes never get clobbered)
  const patchRefRes = await githubMutationFetch(
    `${repoBase}/git/refs/heads/${encodedBranchRef}`,
    access_token,
    {
      method: "PATCH",
      body: JSON.stringify({
        sha: newCommitSha,
        force: false,
      }),
    }
  );
  if (patchRefRes.status === 422) {
    throw new Error(
      "Library Vault changed remotely — sync Library and retry."
    );
  }
  if (!patchRefRes.ok) {
    throw new Error(
      await extractGitHubErrorMessage(
        patchRefRes,
        `Could not update branch '${branch}' ref (HTTP ${patchRefRes.status}).`
      )
    );
  }

  // 8. Update local IndexedDB cache and notify mounted WikiPanel
  if (filesToCache.length > 0) {
    await saveCachedWikiFiles(userId, filesToCache);
  }
  if (deletedPaths.length > 0) {
    await deleteCachedWikiFiles(userId, deletedPaths);
  }
  notifyLocalWikiUpdated(userId, changedPaths[0] ?? deletedPaths[0]);

  return {
    commitSha: newCommitSha,
    parentCommitSha: headSha,
    changedPaths,
    deletedPaths,
    commitUrl: `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commit/${encodeURIComponent(newCommitSha)}`,
  };
}

/**
 * Triggers an allowlisted GitHub Actions workflow (`nightly-wiki.yml` or
 * `librarian-routines.yml`) directly from the browser using the RAM-only
 * `github_wiki` PAT (`Actions: Read and write` permission required).
 */
export async function dispatchWikiWorkflow(
  _userId: number,
  workflowFile: string,
  inputValue: string
): Promise<WikiWorkflowDispatchResult> {
  const validated = validateWikiWorkflowDispatch(workflowFile, inputValue);
  const auth = await getWikiToken();
  const { access_token, owner, repo, branch } = auth;

  const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/workflows/${encodeURIComponent(validated.workflow)}/dispatches`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      ...buildGitHubHeaders(access_token),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      ref: branch,
      inputs: {
        [validated.inputKey]: validated.inputValue,
      },
    }),
  });

  if (res.status === 401) {
    clearWikiGitHubToken();
    throw new WikiReconnectRequiredError(
      "GitHub Wiki token is invalid or expired. Please reconnect your Wiki Vault."
    );
  }
  if (res.status === 403) {
    throw new WikiActionsPermissionError();
  }
  if (res.status === 404) {
    throw new WikiWorkflowNotFoundError(validated.workflow);
  }
  if (res.status !== 204 && !res.ok) {
    throw new Error(
      await extractGitHubErrorMessage(
        res,
        `Could not trigger workflow ${validated.workflow} (HTTP ${res.status}).`
      )
    );
  }

  return {
    workflow: validated.workflow,
    inputValue: validated.inputValue,
    dispatchedAt: new Date().toISOString(),
    owner,
    repo,
    branch,
  };
}

/**
 * Polls GitHub Actions for the newest `workflow_dispatch` run of an allowlisted
 * Librarian workflow created at or after `triggeredAfterIso - 15s`.
 */
export async function pollWikiWorkflowRun(
  _userId: number,
  workflowFile: string,
  triggeredAfterIso: string,
  signal?: AbortSignal
): Promise<WikiWorkflowRunStatus | null> {
  const cleanWorkflow = workflowFile
    .trim()
    .replace(/^\.github\/workflows\//i, "");
  const spec = ALLOWED_WIKI_WORKFLOWS[cleanWorkflow as WikiWorkflowFile];
  if (!spec) {
    throw new Error(`Workflow '${workflowFile}' is not allowlisted.`);
  }

  const auth = await getWikiToken();
  const { access_token, owner, repo, branch } = auth;
  const params = new URLSearchParams({
    branch,
    event: "workflow_dispatch",
    per_page: "5",
  });
  const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/workflows/${encodeURIComponent(spec.workflow)}/runs?${params.toString()}`;

  const res = await fetch(url, {
    headers: buildGitHubHeaders(access_token),
    signal,
  });

  if (res.status === 401) {
    clearWikiGitHubToken();
    throw new WikiReconnectRequiredError(
      "GitHub Wiki token is invalid or expired. Please reconnect your Wiki Vault."
    );
  }
  if (res.status === 403) {
    throw new WikiActionsPermissionError();
  }
  if (res.status === 404) {
    throw new WikiWorkflowNotFoundError(spec.workflow);
  }
  if (!res.ok) {
    throw new Error(
      await extractGitHubErrorMessage(
        res,
        `Could not check status of ${spec.workflow} (HTTP ${res.status}).`
      )
    );
  }

  const data = (await res.json()) as {
    workflow_runs?: Array<{
      id?: number;
      status?: string;
      conclusion?: string | null;
      html_url?: string;
      created_at?: string;
      updated_at?: string;
    }>;
  };

  const runs = Array.isArray(data.workflow_runs) ? data.workflow_runs : [];
  const parsedTriggerMs = Date.parse(triggeredAfterIso);
  const thresholdMs = Number.isFinite(parsedTriggerMs)
    ? parsedTriggerMs - 15_000
    : 0;

  const matching = runs
    .filter((run) => {
      if (typeof run.id !== "number" || typeof run.created_at !== "string") {
        return false;
      }
      const createdMs = Date.parse(run.created_at);
      return Number.isFinite(createdMs) && createdMs >= thresholdMs;
    })
    .sort((a, b) => Date.parse(b.created_at!) - Date.parse(a.created_at!));

  const latest = matching[0];
  if (!latest || typeof latest.id !== "number") {
    return null;
  }

  const rawUrl = typeof latest.html_url === "string" ? latest.html_url.trim() : "";
  const safeHtmlUrl = rawUrl.startsWith("https://github.com/") ? rawUrl : "";

  return {
    id: latest.id,
    status: typeof latest.status === "string" ? latest.status : "queued",
    conclusion: typeof latest.conclusion === "string" ? latest.conclusion : null,
    htmlUrl: safeHtmlUrl,
    createdAt: latest.created_at ?? triggeredAfterIso,
    updatedAt: latest.updated_at ?? latest.created_at ?? triggeredAfterIso,
  };
}
