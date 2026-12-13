import { ApiError, journalApi } from "../api";
import {
  clearCachedFolderId,
  getCachedFolderId,
  getLocalEntry,
  listLocalEntries,
  parseEntryFromMarkdown,
  saveLocalEntry,
  serializeEntryToMarkdown,
  setCachedFolderId,
  type JournalEntry,
} from "./journalDb";

const DRIVE_API_BASE = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_BASE = "https://www.googleapis.com/upload/drive/v3";
const JOURNAL_FOLDER_NAME = "Endeavor Journal";
const DATE_FILE_PATTERN = /^(\d{4}-\d{2}-\d{2})\.md$/;
const DRIVE_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
const TOKEN_REFRESH_BUFFER_MS = 60_000;
const MAX_TITLE_APP_PROPERTY_BYTES = 90;

interface CachedDriveToken {
  accessToken: string;
  expiresAt: number;
  accountEmail: string | null;
}

export interface RemoteJournalMeta {
  id: string;
  name: string;
  date: string;
  modifiedTime: string;
  title: string;
}

export interface JournalSyncResult {
  uploaded: number;
  downloaded: number;
  conflicts: number;
  totalEntries: number;
}

export class DriveReconnectRequiredError extends Error {
  constructor(
    message = "Google Drive session expired. Reconnect Google Drive to sync your journal."
  ) {
    super(message);
    this.name = "DriveReconnectRequiredError";
  }
}

// Strictly held in JS memory (RAM) — never persisted to localStorage, sessionStorage, or IndexedDB.
let cachedDriveToken: CachedDriveToken | null = null;
let inFlightTokenPromise: Promise<CachedDriveToken> | null = null;

export function clearDriveAccessToken(): void {
  cachedDriveToken = null;
  inFlightTokenPromise = null;
}

function isValidDriveId(value: string | null | undefined): value is string {
  return typeof value === "string" && DRIVE_ID_PATTERN.test(value);
}

function generateMultipartBoundary(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return `endeavor_${crypto.randomUUID().replace(/-/g, "")}`;
  }
  return `endeavor_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

function truncateUtf8Bytes(input: string, maxBytes: number): string {
  const encoder = new TextEncoder();
  if (encoder.encode(input).length <= maxBytes) {
    return input;
  }

  let result = "";
  let usedBytes = 0;
  for (const char of Array.from(input)) {
    const charBytes = encoder.encode(char).length;
    if (usedBytes + charBytes > maxBytes) {
      break;
    }
    result += char;
    usedBytes += charBytes;
  }
  return result;
}

export async function getDriveAccessToken(
  forceRefresh = false
): Promise<string> {
  if (
    !forceRefresh &&
    cachedDriveToken &&
    Date.now() < cachedDriveToken.expiresAt - TOKEN_REFRESH_BUFFER_MS
  ) {
    return cachedDriveToken.accessToken;
  }

  if (forceRefresh) {
    cachedDriveToken = null;
  }

  if (!inFlightTokenPromise) {
    inFlightTokenPromise = (async () => {
      try {
        const token = await journalApi.mintToken();
        const next: CachedDriveToken = {
          accessToken: token.access_token,
          expiresAt: Date.now() + Math.max(60, token.expires_in) * 1000,
          accountEmail: token.account_email,
        };
        cachedDriveToken = next;
        return next;
      } catch (err) {
        cachedDriveToken = null;
        if (err instanceof ApiError && err.status === 401) {
          throw new DriveReconnectRequiredError(err.message);
        }
        throw err;
      } finally {
        inFlightTokenPromise = null;
      }
    })();
  }

  const resolved = await inFlightTokenPromise;
  return resolved.accessToken;
}

async function driveFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const perform = async (token: string): Promise<Response> => {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token}`);
    return fetch(url, { ...init, headers });
  };

  let token = await getDriveAccessToken(false);
  let response = await perform(token);

  if (response.status === 401) {
    clearDriveAccessToken();
    token = await getDriveAccessToken(true);
    response = await perform(token);
    if (response.status === 401) {
      clearDriveAccessToken();
      throw new DriveReconnectRequiredError();
    }
  }

  return response;
}

async function assertDriveOk(
  response: Response,
  fallbackMessage: string
): Promise<void> {
  if (response.ok) return;
  let detail = `${fallbackMessage} (${response.status})`;
  try {
    const data = await response.json();
    const apiMessage = data?.error?.message;
    if (typeof apiMessage === "string" && apiMessage.trim()) {
      detail = apiMessage;
    }
  } catch {
    // ignore non-JSON body
  }
  throw new Error(detail);
}

export async function ensureJournalFolder(
  userId: number,
  forceRefresh = false
): Promise<string> {
  if (!forceRefresh) {
    const cached = await getCachedFolderId(userId);
    if (isValidDriveId(cached)) {
      return cached;
    }
    if (cached !== null) {
      await clearCachedFolderId(userId);
    }
  }

  const query =
    "mimeType='application/vnd.google-apps.folder' and trashed=false and appProperties has { key='endeavor_role' and value='journal_root' }";
  const searchParams = new URLSearchParams({
    q: query,
    fields: "files(id,name)",
    pageSize: "5",
    spaces: "drive",
  });

  const searchRes = await driveFetch(
    `${DRIVE_API_BASE}/files?${searchParams.toString()}`
  );
  await assertDriveOk(searchRes, "Could not search Google Drive journal folder");
  const searchData = (await searchRes.json()) as {
    files?: Array<{ id?: string; name?: string }>;
  };

  const existingId = searchData.files?.[0]?.id;
  if (isValidDriveId(existingId)) {
    await setCachedFolderId(userId, existingId);
    return existingId;
  }

  const createRes = await driveFetch(`${DRIVE_API_BASE}/files?fields=id`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: JOURNAL_FOLDER_NAME,
      mimeType: "application/vnd.google-apps.folder",
      appProperties: {
        endeavor_role: "journal_root",
      },
    }),
  });
  await assertDriveOk(createRes, "Could not create Google Drive journal folder");
  const created = (await createRes.json()) as { id?: string };
  if (!isValidDriveId(created.id)) {
    throw new Error("Google Drive did not return a valid folder ID.");
  }

  await setCachedFolderId(userId, created.id);
  return created.id;
}

export async function listRemoteEntries(
  userId: number
): Promise<RemoteJournalMeta[]> {
  let folderId = await ensureJournalFolder(userId, false);

  const listForFolder = async (
    targetFolderId: string
  ): Promise<Response> => {
    if (!isValidDriveId(targetFolderId)) {
      throw new Error("Invalid Google Drive folder identifier.");
    }
    const query = `'${targetFolderId}' in parents and trashed=false and mimeType!='application/vnd.google-apps.folder'`;
    const params = new URLSearchParams({
      q: query,
      fields: "nextPageToken,files(id,name,modifiedTime,appProperties)",
      pageSize: "1000",
      orderBy: "name desc",
      spaces: "drive",
    });
    return driveFetch(`${DRIVE_API_BASE}/files?${params.toString()}`);
  };

  let response = await listForFolder(folderId);
  if (response.status === 404) {
    await clearCachedFolderId(userId);
    folderId = await ensureJournalFolder(userId, true);
    response = await listForFolder(folderId);
  }
  await assertDriveOk(response, "Could not list Google Drive journal entries");

  const entries: RemoteJournalMeta[] = [];
  let payload = (await response.json()) as {
    nextPageToken?: string;
    files?: Array<{
      id?: string;
      name?: string;
      modifiedTime?: string;
      appProperties?: Record<string, string>;
    }>;
  };

  const collect = (
    files:
      | Array<{
          id?: string;
          name?: string;
          modifiedTime?: string;
          appProperties?: Record<string, string>;
        }>
      | undefined
  ) => {
    for (const file of files ?? []) {
      if (!file.id || !file.name) continue;
      const dateMatch = file.name.match(DATE_FILE_PATTERN);
      const date = file.appProperties?.endeavor_date || dateMatch?.[1];
      if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      entries.push({
        id: file.id,
        name: file.name,
        date,
        modifiedTime: file.modifiedTime ?? new Date().toISOString(),
        title: file.appProperties?.endeavor_title ?? "",
      });
    }
  };

  collect(payload.files);

  while (payload.nextPageToken) {
    const query = `'${folderId}' in parents and trashed=false and mimeType!='application/vnd.google-apps.folder'`;
    const params = new URLSearchParams({
      q: query,
      fields: "nextPageToken,files(id,name,modifiedTime,appProperties)",
      pageSize: "1000",
      orderBy: "name desc",
      spaces: "drive",
      pageToken: payload.nextPageToken,
    });
    const nextRes = await driveFetch(`${DRIVE_API_BASE}/files?${params.toString()}`);
    await assertDriveOk(nextRes, "Could not continue listing Google Drive entries");
    payload = (await nextRes.json()) as typeof payload;
    collect(payload.files);
  }

  return entries;
}

export async function fetchRemoteEntryContent(fileId: string): Promise<string> {
  const response = await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`
  );
  await assertDriveOk(response, "Could not download journal entry from Google Drive");
  return response.text();
}

function buildMultipartBody(
  metadata: Record<string, unknown>,
  markdown: string,
  boundary: string
): string {
  return [
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    JSON.stringify(metadata),
    `--${boundary}`,
    "Content-Type: text/markdown; charset=UTF-8",
    "",
    markdown,
    `--${boundary}--`,
  ].join("\r\n");
}

export async function uploadEntryToDrive(
  userId: number,
  entry: JournalEntry
): Promise<{ id: string; modifiedTime: string }> {
  const markdown = serializeEntryToMarkdown(entry);
  const boundary = generateMultipartBoundary();
  const appProperties: Record<string, string> = {
    endeavor_date: entry.date,
    endeavor_title: truncateUtf8Bytes(
      entry.title.trim(),
      MAX_TITLE_APP_PROPERTY_BYTES
    ),
  };

  if (entry.driveFileId) {
    const patchMetadata = {
      name: `${entry.date}.md`,
      mimeType: "text/markdown",
      appProperties,
    };
    const patchRes = await driveFetch(
      `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(entry.driveFileId)}?uploadType=multipart&fields=id,modifiedTime`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": `multipart/related; boundary=${boundary}`,
        },
        body: buildMultipartBody(patchMetadata, markdown, boundary),
      }
    );

    if (patchRes.ok) {
      const updated = (await patchRes.json()) as {
        id: string;
        modifiedTime?: string;
      };
      return {
        id: updated.id,
        modifiedTime: updated.modifiedTime ?? new Date().toISOString(),
      };
    }

    if (patchRes.status !== 404) {
      await assertDriveOk(patchRes, "Could not update journal entry on Google Drive");
    }
  }

  const createInFolder = async (folderId: string): Promise<Response> => {
    const createMetadata = {
      name: `${entry.date}.md`,
      mimeType: "text/markdown",
      parents: [folderId],
      appProperties,
    };
    return driveFetch(
      `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,modifiedTime`,
      {
        method: "POST",
        headers: {
          "Content-Type": `multipart/related; boundary=${boundary}`,
        },
        body: buildMultipartBody(createMetadata, markdown, boundary),
      }
    );
  };

  let folderId = await ensureJournalFolder(userId, false);
  let createRes = await createInFolder(folderId);
  if (createRes.status === 404) {
    await clearCachedFolderId(userId);
    folderId = await ensureJournalFolder(userId, true);
    createRes = await createInFolder(folderId);
  }

  await assertDriveOk(createRes, "Could not upload journal entry to Google Drive");
  const created = (await createRes.json()) as {
    id: string;
    modifiedTime?: string;
  };
  return {
    id: created.id,
    modifiedTime: created.modifiedTime ?? new Date().toISOString(),
  };
}

export async function syncJournalWithDrive(
  userId: number
): Promise<JournalSyncResult> {
  const [localEntries, remoteEntries] = await Promise.all([
    listLocalEntries(userId),
    listRemoteEntries(userId),
  ]);

  const localByDate = new Map<string, JournalEntry>(
    localEntries.map((entry) => [entry.date, entry])
  );
  const remoteByDate = new Map<string, RemoteJournalMeta>();
  for (const remote of remoteEntries) {
    const existing = remoteByDate.get(remote.date);
    if (!existing || remote.modifiedTime > existing.modifiedTime) {
      remoteByDate.set(remote.date, remote);
    }
  }

  let uploaded = 0;
  let downloaded = 0;
  let conflicts = 0;

  // 1. Push all locally dirty entries with conflict detection & mid-sync edit protection
  for (const local of localEntries) {
    if (!local.dirty) continue;
    const remoteMatch = remoteByDate.get(local.date);

    let entryToUpload: JournalEntry =
      !local.driveFileId && remoteMatch
        ? { ...local, driveFileId: remoteMatch.id }
        : local;

    // Detect remote edits made on another device since our last sync
    const hasRemoteConflict = Boolean(
      remoteMatch &&
        ((local.driveModifiedTime &&
          remoteMatch.modifiedTime > local.driveModifiedTime) ||
          !local.driveFileId)
    );

    if (hasRemoteConflict && remoteMatch) {
      const remoteRaw = await fetchRemoteEntryContent(remoteMatch.id);
      const remoteParsed = parseEntryFromMarkdown(
        local.date,
        remoteRaw,
        remoteMatch.title
      );
      const remoteBody = remoteParsed.content.trim();
      const localBody = local.content.trim();

      if (remoteBody && remoteBody !== localBody) {
        const mergedContent = localBody
          ? `${localBody}\n\n---\n\n### Conflict Copy (Google Drive · ${remoteMatch.modifiedTime})\n\n${remoteBody}`
          : remoteBody;
        entryToUpload = {
          ...entryToUpload,
          title: local.title.trim() || remoteParsed.title || remoteMatch.title,
          content: mergedContent,
          bookmarked: Boolean(local.bookmarked || remoteParsed.bookmarked),
          driveFileId: remoteMatch.id,
        };
        conflicts += 1;
      }
    }

    const result = await uploadEntryToDrive(userId, entryToUpload);

    // Re-read IndexedDB after network upload so edits typed mid-sync are never clobbered
    const latest = await getLocalEntry(userId, local.date);
    const editedWhileUploading = Boolean(
      latest && latest.updatedAt !== local.updatedAt
    );

    const nextLocal: JournalEntry = editedWhileUploading && latest
      ? {
          ...latest,
          driveFileId: result.id,
          driveModifiedTime: result.modifiedTime,
          dirty: true,
        }
      : {
          ...entryToUpload,
          driveFileId: result.id,
          driveModifiedTime: result.modifiedTime,
          dirty: false,
        };

    await saveLocalEntry(userId, nextLocal);
    localByDate.set(nextLocal.date, nextLocal);
    uploaded += 1;
  }

  // 2. Pull missing or newer remote entries without overwriting any dirty local drafts
  for (const [date, remote] of remoteByDate.entries()) {
    const local = localByDate.get(date);
    if (local?.dirty) continue;

    const needsDownload =
      !local ||
      !local.driveModifiedTime ||
      remote.modifiedTime > local.driveModifiedTime;

    if (!needsDownload) continue;

    const rawMarkdown = await fetchRemoteEntryContent(remote.id);
    const parsed = parseEntryFromMarkdown(date, rawMarkdown, remote.title);

    // Guard against the user editing this date while the remote download was in flight
    const latest = await getLocalEntry(userId, date);
    if (latest?.dirty) continue;

    const pulled: JournalEntry = {
      date,
      title: parsed.title || remote.title,
      content: parsed.content,
      updatedAt: parsed.updatedAt || remote.modifiedTime,
      bookmarked: parsed.bookmarked,
      driveFileId: remote.id,
      driveModifiedTime: remote.modifiedTime,
      dirty: false,
    };
    await saveLocalEntry(userId, pulled);
    localByDate.set(date, pulled);
    downloaded += 1;
  }

  return {
    uploaded,
    downloaded,
    conflicts,
    totalEntries: localByDate.size,
  };
}
