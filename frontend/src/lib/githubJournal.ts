import { ApiError, journalApi } from "../api";
import {
  GITHUB_API_BASE,
  buildGitHubHeaders,
  decodeUtf8Base64,
  encodeUtf8Base64,
} from "./githubCommon";
import { registerJournalTokenClearer } from "./journalTokenCache";
import type { GitHubToken } from "../types";
import type {
  JournalSyncOptions,
  JournalSyncResult,
} from "./googleDriveJournal";
import {
  listLocalEntries,
  parseEntryFromMarkdown,
  serializeEntryToMarkdown,
  updateLocalEntry,
  type JournalEntry,
} from "./journalDb";

const JOURNAL_DIR = "journal";
const JOURNAL_TREE_PATH_PATTERN = /^journal\/(\d{4}-\d{2}-\d{2})\.md$/;
const SHA_CONFLICT_PATTERN = /\bsha\b|already exists|does not match/i;

export class GitHubReconnectRequiredError extends Error {
  constructor(
    message = "GitHub access token is invalid or revoked. Reconnect GitHub to sync your journal."
  ) {
    super(message);
    this.name = "GitHubReconnectRequiredError";
  }
}

export interface RemoteGitHubFileMeta {
  name: string;
  path: string;
  date: string;
  sha: string;
}

// Strictly held in JS memory (RAM) — never persisted to localStorage, sessionStorage, or IndexedDB.
let cachedGitHubToken: GitHubToken | null = null;
let inFlightGitHubTokenPromise: Promise<GitHubToken> | null = null;

export function clearGitHubAccessToken(): void {
  cachedGitHubToken = null;
  inFlightGitHubTokenPromise = null;
}

registerJournalTokenClearer("github", clearGitHubAccessToken);

async function getGitHubToken(forceRefresh = false): Promise<GitHubToken> {
  if (!forceRefresh && cachedGitHubToken) {
    return cachedGitHubToken;
  }

  if (forceRefresh) {
    cachedGitHubToken = null;
  }

  if (!inFlightGitHubTokenPromise) {
    inFlightGitHubTokenPromise = (async () => {
      try {
        const token = await journalApi.mintGitHubToken();
        cachedGitHubToken = token;
        return token;
      } catch (err) {
        cachedGitHubToken = null;
        if (err instanceof ApiError && err.status === 401) {
          throw new GitHubReconnectRequiredError(err.message);
        }
        throw err;
      } finally {
        inFlightGitHubTokenPromise = null;
      }
    })();
  }

  return inFlightGitHubTokenPromise;
}

async function githubFetch(
  path: string,
  init: RequestInit = {}
): Promise<{ response: Response; token: GitHubToken }> {
  const perform = async (token: GitHubToken): Promise<Response> => {
    const headers = buildGitHubHeaders(token.access_token, init.headers);
    return fetch(`${GITHUB_API_BASE}${path}`, { ...init, headers });
  };

  let token = await getGitHubToken(false);
  let response = await perform(token);

  if (response.status === 401) {
    const failedAccessToken = token.access_token;
    clearGitHubAccessToken();
    token = await getGitHubToken(true);
    // Do not issue a redundant second GitHub API request if the backend returned the same revoked PAT
    if (token.access_token === failedAccessToken) {
      clearGitHubAccessToken();
      throw new GitHubReconnectRequiredError();
    }
    response = await perform(token);
    if (response.status === 401) {
      clearGitHubAccessToken();
      throw new GitHubReconnectRequiredError();
    }
  }

  return { response, token };
}

async function assertGitHubOk(
  response: Response,
  fallbackMessage: string
): Promise<void> {
  if (response.ok) return;
  let detail = `${fallbackMessage} (${response.status})`;
  try {
    const data = (await response.json()) as { message?: string };
    if (typeof data?.message === "string" && data.message.trim()) {
      detail = data.message;
    }
  } catch {
    // ignore non-JSON body
  }
  throw new Error(detail);
}

async function listRemoteGitHubEntriesWithToken(
  token: GitHubToken
): Promise<RemoteGitHubFileMeta[]> {
  const { owner, repo, branch } = token;
  // Use the Git Trees API (?recursive=1) so journals scale cleanly beyond the 1,000-file /contents cap.
  const path = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`;
  const { response } = await githubFetch(path);

  if (response.status === 404 || response.status === 409) {
    // 404 = branch not yet created, 409 = Git repository is empty
    return [];
  }

  await assertGitHubOk(response, "Could not list GitHub journal entries");
  const payload = (await response.json()) as {
    tree?: Array<{
      path?: string;
      type?: string;
      sha?: string;
    }>;
  };
  if (!Array.isArray(payload?.tree)) {
    return [];
  }

  const results: RemoteGitHubFileMeta[] = [];
  for (const item of payload.tree) {
    if (
      !item ||
      item.type !== "blob" ||
      typeof item.path !== "string" ||
      typeof item.sha !== "string"
    ) {
      continue;
    }
    const match = item.path.match(JOURNAL_TREE_PATH_PATTERN);
    if (!match) continue;
    const date = match[1];
    results.push({
      name: `${date}.md`,
      path: item.path,
      date,
      sha: item.sha,
    });
  }
  return results;
}

export async function listRemoteGitHubEntries(): Promise<
  RemoteGitHubFileMeta[]
> {
  const token = await getGitHubToken(false);
  return listRemoteGitHubEntriesWithToken(token);
}

async function fetchRemoteGitHubFileWithToken(
  token: GitHubToken,
  date: string
): Promise<{ raw: string; sha: string }> {
  const { owner, repo, branch } = token;
  const path = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${JOURNAL_DIR}/${encodeURIComponent(date)}.md?ref=${encodeURIComponent(branch)}`;
  const { response } = await githubFetch(path);
  await assertGitHubOk(response, `Could not read ${date}.md from GitHub`);
  const data = (await response.json()) as {
    content?: string;
    encoding?: string;
    sha?: string;
  };
  if (typeof data.sha !== "string") {
    throw new Error(`GitHub did not return a valid SHA for ${date}.md.`);
  }
  const raw =
    typeof data.content === "string" && data.encoding === "base64"
      ? decodeUtf8Base64(data.content)
      : "";
  return { raw, sha: data.sha };
}

export async function fetchRemoteGitHubFile(
  date: string
): Promise<{ raw: string; sha: string }> {
  const token = await getGitHubToken(false);
  return fetchRemoteGitHubFileWithToken(token, date);
}

async function putGitHubFile(
  token: GitHubToken,
  entry: JournalEntry,
  expectedSha?: string,
  commitMessage?: string
): Promise<{ sha: string; conflict: boolean }> {
  const { owner, repo, branch } = token;
  const path = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${JOURNAL_DIR}/${encodeURIComponent(entry.date)}.md`;
  const markdown = serializeEntryToMarkdown(entry);

  const body: Record<string, string> = {
    message: commitMessage ?? `Journal sync: ${entry.date}`,
    content: encodeUtf8Base64(markdown),
    branch,
  };
  if (expectedSha) {
    body.sha = expectedSha;
  }

  const { response } = await githubFetch(path, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  if (response.status === 409) {
    return { sha: expectedSha ?? "", conflict: true };
  }

  if (response.status === 422) {
    let detail = `Could not upload ${entry.date}.md to GitHub (422)`;
    let combined = "";
    try {
      const data = (await response.json()) as {
        message?: string;
        errors?: Array<{ message?: string; field?: string }>;
      };
      if (typeof data?.message === "string" && data.message.trim()) {
        detail = data.message.trim();
      }
      const errMsgs = (data?.errors ?? [])
        .map((e) => [e.field, e.message].filter(Boolean).join(" "))
        .join(" ");
      combined = `${detail} ${errMsgs}`;
    } catch {
      // ignore non-JSON body
    }
    if (SHA_CONFLICT_PATTERN.test(combined)) {
      return { sha: expectedSha ?? "", conflict: true };
    }
    throw new Error(detail);
  }

  await assertGitHubOk(response, `Could not upload ${entry.date}.md to GitHub`);
  const data = (await response.json()) as { content?: { sha?: string } };
  return {
    sha: data.content?.sha ?? expectedSha ?? "",
    conflict: false,
  };
}

export async function uploadEntryToGitHub(
  entry: JournalEntry,
  existingSha?: string,
  commitMessage?: string
): Promise<{ sha: string; conflict: boolean }> {
  const token = await getGitHubToken(false);
  return putGitHubFile(token, entry, existingSha, commitMessage);
}

function mergeConflictEntry(
  local: JournalEntry,
  remoteRaw: string,
  remoteSha: string
): { merged: JournalEntry; hadConflict: boolean } {
  const remoteParsed = parseEntryFromMarkdown(local.date, remoteRaw);
  const remoteBody = remoteParsed.content.trim();
  const localBody = local.content.trim();
  const mergedLoggedIds = Array.from(
    new Set([
      ...(local.loggedActivityIds ?? []),
      ...remoteParsed.loggedActivityIds,
    ])
  );

  if (remoteBody && remoteBody !== localBody) {
    const mergedContent = localBody
      ? `${localBody}\n\n---\n\n### Conflict Copy (GitHub · ${remoteSha.slice(0, 7)})\n\n${remoteBody}`
      : remoteBody;
    return {
      hadConflict: true,
      merged: {
        ...local,
        title: local.title.trim() || remoteParsed.title,
        content: mergedContent,
        bookmarked: Boolean(local.bookmarked || remoteParsed.bookmarked),
        loggedActivityIds: mergedLoggedIds,
        githubSha: remoteSha,
      },
    };
  }

  return {
    hadConflict: false,
    merged: {
      ...local,
      loggedActivityIds: mergedLoggedIds,
      githubSha: remoteSha,
    },
  };
}

export async function syncJournalWithGitHub(
  userId: number,
  options: JournalSyncOptions = {}
): Promise<JournalSyncResult> {
  const uploadDates = options.uploadDates ?? "all";
  const pullRemote = options.pullRemote ?? true;
  const allowedUploadDates = Array.isArray(uploadDates)
    ? new Set(uploadDates)
    : null;
  const nothingToUpload =
    uploadDates === "none" ||
    (allowedUploadDates !== null && allowedUploadDates.size === 0);

  if (!pullRemote && nothingToUpload) {
    const localEntries = await listLocalEntries(userId);
    return {
      uploaded: 0,
      downloaded: 0,
      conflicts: 0,
      totalEntries: localEntries.length,
    };
  }

  const token = await getGitHubToken(false);
  const [localEntries, remoteEntries] = await Promise.all([
    listLocalEntries(userId),
    listRemoteGitHubEntriesWithToken(token),
  ]);

  const localByDate = new Map<string, JournalEntry>(
    localEntries.map((entry) => [entry.date, entry])
  );
  const remoteByDate = new Map<string, RemoteGitHubFileMeta>(
    remoteEntries.map((entry) => [entry.date, entry])
  );

  let uploaded = 0;
  let downloaded = 0;
  let conflicts = 0;

  // 1. Push only selected dirty local entries (strictly skipped when uploadDates === "none")
  if (uploadDates !== "none") {
    for (const local of localEntries) {
      if (!local.dirty) continue;
      if (allowedUploadDates && !allowedUploadDates.has(local.date)) continue;
      const remoteMatch = remoteByDate.get(local.date);
      let entryToUpload: JournalEntry = local;
      let targetSha = remoteMatch?.sha ?? local.githubSha;

      if (
        remoteMatch &&
        (!local.githubSha || remoteMatch.sha !== local.githubSha)
      ) {
        const remoteFile = await fetchRemoteGitHubFileWithToken(
          token,
          local.date
        );
        const { merged, hadConflict } = mergeConflictEntry(
          local,
          remoteFile.raw,
          remoteFile.sha
        );
        entryToUpload = merged;
        targetSha = remoteFile.sha;
        if (hadConflict) conflicts += 1;
      }

      let putResult = await putGitHubFile(token, entryToUpload, targetSha);
      if (putResult.conflict) {
        // Concurrent edit happened right before PUT — fetch latest SHA, preserve conflict copy, retry once
        const remoteFile = await fetchRemoteGitHubFileWithToken(
          token,
          local.date
        );
        const { merged, hadConflict } = mergeConflictEntry(
          entryToUpload,
          remoteFile.raw,
          remoteFile.sha
        );
        entryToUpload = merged;
        if (hadConflict) conflicts += 1;
        putResult = await putGitHubFile(token, entryToUpload, remoteFile.sha);
        if (putResult.conflict) {
          throw new Error(
            `Could not resolve GitHub sync conflict for ${local.date}.md. Please try syncing again.`
          );
        }
      }

      // Serialize post-upload write against any concurrent local edits / activity logs
      const saved = await updateLocalEntry(userId, local.date, (latest) => {
        const editedWhileUploading = Boolean(
          latest && latest.updatedAt !== local.updatedAt
        );
        if (editedWhileUploading && latest) {
          return {
            ...latest,
            githubSha: putResult.sha,
            dirty: true,
          };
        }
        return {
          ...entryToUpload,
          githubSha: putResult.sha,
          dirty: false,
        };
      });

      if (saved) {
        localByDate.set(saved.date, saved);
      }
      uploaded += 1;
    }
  }

  // 2. Pull missing or changed remote entries without overwriting dirty local drafts
  if (pullRemote) {
    for (const [date, remote] of remoteByDate.entries()) {
      const local = localByDate.get(date);
      if (local?.dirty) continue;

      const needsDownload =
        !local || !local.githubSha || remote.sha !== local.githubSha;
      if (!needsDownload) continue;

      const remoteFile = await fetchRemoteGitHubFileWithToken(token, date);
      const parsed = parseEntryFromMarkdown(date, remoteFile.raw);

      const saved = await updateLocalEntry(userId, date, (latest) => {
        // Guard against edits typed while download was in flight
        if (latest?.dirty) return null;
        return {
          date,
          title: parsed.title,
          content: parsed.content,
          updatedAt: parsed.updatedAt,
          bookmarked: parsed.bookmarked,
          loggedActivityIds: parsed.loggedActivityIds,
          driveFileId: latest?.driveFileId ?? local?.driveFileId,
          driveModifiedTime:
            latest?.driveModifiedTime ?? local?.driveModifiedTime,
          githubSha: remoteFile.sha,
          dirty: false,
        };
      });

      if (saved) {
        localByDate.set(date, saved);
        downloaded += 1;
      }
    }
  }

  return {
    uploaded,
    downloaded,
    conflicts,
    totalEntries: localByDate.size,
  };
}
