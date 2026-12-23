import type { JournalStorageProvider } from "../types";
import {
  GitHubReconnectRequiredError,
  fetchRemoteGitHubFile,
  listRemoteGitHubEntries,
  uploadEntryToGitHub,
  type RemoteGitHubFileMeta,
} from "./githubJournal";
import {
  DriveReconnectRequiredError,
  fetchRemoteEntryContent,
  listRemoteEntries,
  uploadEntryToDrive,
  type RemoteJournalMeta,
} from "./googleDriveJournal";
import { JOURNAL_LOCAL_UPDATED_EVENT } from "./journalActivityLog";
import {
  listLocalEntries,
  parseEntryFromMarkdown,
  updateLocalEntry,
  type JournalEntry,
} from "./journalDb";

export type MigrationDirection = "drive_to_github" | "github_to_drive";
export type MigrationConflictPolicy = "skip" | "merge" | "overwrite";

const DEFAULT_GITHUB_PACING_MS = 150;

export interface JournalMigrationPlan {
  direction: MigrationDirection;
  sourceProvider: JournalStorageProvider;
  targetProvider: JournalStorageProvider;
  /** Dates present on Source that do not exist yet on Target. */
  toCreate: string[];
  /** Dates present on both Source and Target. */
  conflicts: string[];
  /** Local dirty drafts or local-only entries absent from Source/Target. */
  localUnsynced: string[];
  /** Number of entries already present exclusively on Target. */
  targetOnlyCount: number;
  /** Total entries found on Source. */
  sourceCount: number;
  /** Total entries found on Target. */
  targetCount: number;
  /** Snapshotted remote/local metadata from the read-only scan. */
  driveByDate: Record<string, RemoteJournalMeta>;
  githubByDate: Record<string, RemoteGitHubFileMeta>;
  localByDate: Record<string, JournalEntry>;
}

export interface JournalMigrationOptions {
  conflictPolicy: MigrationConflictPolicy;
  includeLocalUnsynced: boolean;
  /** Optional subset of YYYY-MM-DD dates (e.g., when retrying failed dates). */
  onlyDates?: string[];
  /** Optional AbortSignal to cancel cleanly between entries. */
  signal?: AbortSignal;
  /** Pacing delay between GitHub PUT writes (defaults to 150ms; overrideable in tests). */
  githubPacingMs?: number;
}

export interface JournalMigrationProgress {
  completed: number;
  total: number;
  currentDate: string | null;
  copied: number;
  merged: number;
  skipped: number;
  failed: number;
  failures: JournalMigrationFailure[];
}

export interface JournalMigrationFailure {
  date: string;
  message: string;
}

export interface JournalMigrationResult {
  direction: MigrationDirection;
  copied: number;
  merged: number;
  skipped: number;
  failed: JournalMigrationFailure[];
  cancelled: boolean;
  totalAttempted: number;
}

function isReconnectError(err: unknown): boolean {
  return (
    err instanceof DriveReconnectRequiredError ||
    err instanceof GitHubReconnectRequiredError
  );
}

function normalizeBody(text: string): string {
  return text.replace(/\r\n/g, "\n").trim();
}

function deduplicateDriveEntries(
  entries: RemoteJournalMeta[]
): Record<string, RemoteJournalMeta> {
  const byDate: Record<string, RemoteJournalMeta> = {};
  for (const item of entries) {
    const existing = byDate[item.date];
    if (
      !existing ||
      Date.parse(item.modifiedTime) > Date.parse(existing.modifiedTime)
    ) {
      byDate[item.date] = item;
    }
  }
  return byDate;
}

function waitAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function notifyLocalUpdated(userId: number, date: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(JOURNAL_LOCAL_UPDATED_EVENT, { detail: { userId, date } })
  );
}

/**
 * Performs a strictly read-only scan of Google Drive, GitHub, and local IndexedDB
 * to classify entries into `toCreate`, `conflicts`, `localUnsynced`, and `targetOnlyCount`.
 */
export async function planJournalMigration(
  userId: number,
  direction: MigrationDirection
): Promise<JournalMigrationPlan> {
  const sourceProvider: JournalStorageProvider =
    direction === "drive_to_github" ? "google_drive" : "github";
  const targetProvider: JournalStorageProvider =
    direction === "drive_to_github" ? "github" : "google_drive";

  const [driveList, githubList, localList] = await Promise.all([
    listRemoteEntries(userId),
    listRemoteGitHubEntries(),
    listLocalEntries(userId),
  ]);

  const driveByDate = deduplicateDriveEntries(driveList);
  const githubByDate: Record<string, RemoteGitHubFileMeta> = {};
  for (const item of githubList) {
    githubByDate[item.date] = item;
  }
  const localByDate: Record<string, JournalEntry> = {};
  for (const entry of localList) {
    localByDate[entry.date] = entry;
  }

  const sourceMap =
    sourceProvider === "google_drive" ? driveByDate : githubByDate;
  const targetMap =
    targetProvider === "google_drive" ? driveByDate : githubByDate;

  const toCreate: string[] = [];
  const conflicts: string[] = [];
  const localUnsynced: string[] = [];

  for (const date of Object.keys(sourceMap)) {
    if (date in targetMap) {
      conflicts.push(date);
    } else {
      toCreate.push(date);
    }
  }

  for (const entry of localList) {
    const inSource = entry.date in sourceMap;
    const inTarget = entry.date in targetMap;
    if (entry.dirty || (!inSource && !inTarget)) {
      localUnsynced.push(entry.date);
    }
  }

  let targetOnlyCount = 0;
  for (const date of Object.keys(targetMap)) {
    if (!(date in sourceMap)) {
      targetOnlyCount += 1;
    }
  }

  toCreate.sort((a, b) => a.localeCompare(b));
  conflicts.sort((a, b) => a.localeCompare(b));
  localUnsynced.sort((a, b) => a.localeCompare(b));

  return {
    direction,
    sourceProvider,
    targetProvider,
    toCreate,
    conflicts,
    localUnsynced,
    targetOnlyCount,
    sourceCount: Object.keys(sourceMap).length,
    targetCount: Object.keys(targetMap).length,
    driveByDate,
    githubByDate,
    localByDate,
  };
}

/**
 * Computes the deduplicated sorted list of dates that will be inspected/migrated
 * for a given plan and option set.
 */
export function resolveMigrationDates(
  plan: JournalMigrationPlan,
  options: Pick<JournalMigrationOptions, "includeLocalUnsynced" | "onlyDates">
): string[] {
  const dateSet = new Set<string>([...plan.toCreate, ...plan.conflicts]);
  if (options.includeLocalUnsynced) {
    for (const d of plan.localUnsynced) {
      dateSet.add(d);
    }
  }
  if (options.onlyDates && options.onlyDates.length > 0) {
    const allowed = new Set(options.onlyDates);
    for (const d of Array.from(dateSet)) {
      if (!allowed.has(d)) dateSet.delete(d);
    }
  }
  return Array.from(dateSet).sort((a, b) => a.localeCompare(b));
}

async function fetchEntryFromProvider(
  provider: JournalStorageProvider,
  date: string,
  plan: JournalMigrationPlan
): Promise<{
  entry: JournalEntry;
  driveMeta?: RemoteJournalMeta;
  githubSha?: string;
}> {
  if (provider === "google_drive") {
    const meta = plan.driveByDate[date];
    if (!meta) {
      throw new Error(`Missing Google Drive file metadata for ${date}.`);
    }
    const raw = await fetchRemoteEntryContent(meta.id);
    const parsed = parseEntryFromMarkdown(date, raw, meta.title);
    return {
      entry: {
        date,
        title: parsed.title,
        content: parsed.content,
        updatedAt: parsed.updatedAt,
        bookmarked: parsed.bookmarked,
        loggedActivityIds: parsed.loggedActivityIds,
        driveFileId: meta.id,
        driveModifiedTime: meta.modifiedTime,
        dirty: false,
      },
      driveMeta: meta,
    };
  }

  const file = await fetchRemoteGitHubFile(date);
  const parsed = parseEntryFromMarkdown(date, file.raw);
  return {
    entry: {
      date,
      title: parsed.title,
      content: parsed.content,
      updatedAt: parsed.updatedAt,
      bookmarked: parsed.bookmarked,
      loggedActivityIds: parsed.loggedActivityIds,
      githubSha: file.sha,
      dirty: false,
    },
    githubSha: file.sha,
  };
}

/**
 * Sequentially migrates entries between Google Drive and GitHub directly from the browser.
 * Strictly non-destructive: source files are never deleted.
 */
export async function executeJournalMigration(
  userId: number,
  plan: JournalMigrationPlan,
  options: JournalMigrationOptions,
  onProgress?: (progress: JournalMigrationProgress) => void
): Promise<JournalMigrationResult> {
  const {
    conflictPolicy,
    includeLocalUnsynced,
    onlyDates,
    signal,
    githubPacingMs = DEFAULT_GITHUB_PACING_MS,
  } = options;

  const dates = resolveMigrationDates(plan, {
    includeLocalUnsynced,
    onlyDates,
  });

  const sourceLabel =
    plan.sourceProvider === "google_drive" ? "Google Drive" : "GitHub";

  let copied = 0;
  let merged = 0;
  let skipped = 0;
  let completed = 0;
  let githubWrites = 0;
  let cancelled = false;
  const failed: JournalMigrationFailure[] = [];

  const emitProgress = (currentDate: string | null) => {
    onProgress?.({
      completed,
      total: dates.length,
      currentDate,
      copied,
      merged,
      skipped,
      failed: failed.length,
      failures: [...failed],
    });
  };

  emitProgress(dates[0] ?? null);

  for (const date of dates) {
    if (signal?.aborted) {
      cancelled = true;
      break;
    }

    emitProgress(date);

    const targetDriveMeta =
      plan.targetProvider === "google_drive"
        ? plan.driveByDate[date]
        : undefined;
    const targetGitHubMeta =
      plan.targetProvider === "github" ? plan.githubByDate[date] : undefined;
    const existsOnTarget = Boolean(targetDriveMeta || targetGitHubMeta);

    // Fast path: Skip existing target entries without unnecessary remote downloads
    if (existsOnTarget && conflictPolicy === "skip") {
      skipped += 1;
      completed += 1;
      emitProgress(date);
      continue;
    }

    try {
      const localSnapshot = plan.localByDate[date];
      const sourceHasDate =
        plan.sourceProvider === "google_drive"
          ? date in plan.driveByDate
          : date in plan.githubByDate;

      let sourceEntry: JournalEntry;
      let usedLocalDraft = false;

      if (includeLocalUnsynced && localSnapshot?.dirty) {
        sourceEntry = { ...localSnapshot };
        usedLocalDraft = true;
      } else if (sourceHasDate) {
        const fetched = await fetchEntryFromProvider(
          plan.sourceProvider,
          date,
          plan
        );
        sourceEntry = fetched.entry;
      } else if (includeLocalUnsynced && localSnapshot) {
        sourceEntry = { ...localSnapshot };
        usedLocalDraft = true;
      } else {
        skipped += 1;
        completed += 1;
        emitProgress(date);
        continue;
      }

      if (signal?.aborted) {
        cancelled = true;
        break;
      }

      let entryToWrite: JournalEntry = sourceEntry;
      let didMerge = false;
      let latestTargetGitHubSha = targetGitHubMeta?.sha;

      if (existsOnTarget && conflictPolicy === "merge") {
        const targetFetched = await fetchEntryFromProvider(
          plan.targetProvider,
          date,
          plan
        );
        if (targetFetched.githubSha) {
          latestTargetGitHubSha = targetFetched.githubSha;
        }
        const targetEntry = targetFetched.entry;
        const sourceNorm = normalizeBody(sourceEntry.content);
        const targetNorm = normalizeBody(targetEntry.content);

        // If normalized bodies are already identical (or source body is empty), skip cleanly
        if (!sourceNorm || sourceNorm === targetNorm) {
          skipped += 1;
          completed += 1;
          emitProgress(date);
          continue;
        }

        const mergedContent = targetNorm
          ? `${targetNorm}\n\n---\n\n### Migrated Copy (${sourceLabel})\n\n${sourceNorm}`
          : sourceNorm;

        const mergedLoggedIds = Array.from(
          new Set([
            ...(targetEntry.loggedActivityIds ?? []),
            ...(sourceEntry.loggedActivityIds ?? []),
          ])
        );

        entryToWrite = {
          date,
          title: targetEntry.title.trim() || sourceEntry.title.trim(),
          content: mergedContent,
          updatedAt: new Date().toISOString(),
          bookmarked: Boolean(targetEntry.bookmarked || sourceEntry.bookmarked),
          loggedActivityIds: mergedLoggedIds,
          driveFileId: targetDriveMeta?.id ?? sourceEntry.driveFileId,
          driveModifiedTime:
            targetDriveMeta?.modifiedTime ?? sourceEntry.driveModifiedTime,
          githubSha: latestTargetGitHubSha ?? sourceEntry.githubSha,
          dirty: false,
        };
        didMerge = true;
      }

      if (signal?.aborted) {
        cancelled = true;
        break;
      }

      // Write to Target provider
      let uploadedDriveResult: { id: string; modifiedTime: string } | undefined;
      let uploadedGitHubSha: string | undefined;

      if (plan.targetProvider === "github") {
        // Gentle pacing delay between consecutive GitHub commits to avoid branch-ref races
        if (githubWrites > 0) {
          await waitAbortable(githubPacingMs, signal);
          if (signal?.aborted) {
            cancelled = true;
            break;
          }
        }

        let putRes = await uploadEntryToGitHub(
          entryToWrite,
          latestTargetGitHubSha,
          `Journal migration: ${date}`
        );

        if (putRes.conflict) {
          // Concurrent file creation/update happened on GitHub between scan and PUT
          if (conflictPolicy === "skip") {
            skipped += 1;
            completed += 1;
            emitProgress(date);
            continue;
          }

          const latestRemote = await fetchRemoteGitHubFile(date);
          latestTargetGitHubSha = latestRemote.sha;
          if (conflictPolicy === "merge") {
            const parsedRemote = parseEntryFromMarkdown(date, latestRemote.raw);
            const remoteNorm = normalizeBody(parsedRemote.content);
            const sourceNorm = normalizeBody(sourceEntry.content);
            if (!sourceNorm || sourceNorm === remoteNorm) {
              skipped += 1;
              completed += 1;
              emitProgress(date);
              continue;
            }
            entryToWrite = {
              ...entryToWrite,
              title: parsedRemote.title.trim() || sourceEntry.title.trim(),
              content: remoteNorm
                ? `${remoteNorm}\n\n---\n\n### Migrated Copy (${sourceLabel})\n\n${sourceNorm}`
                : sourceNorm,
              bookmarked: Boolean(
                parsedRemote.bookmarked || sourceEntry.bookmarked
              ),
              loggedActivityIds: Array.from(
                new Set([
                  ...parsedRemote.loggedActivityIds,
                  ...(sourceEntry.loggedActivityIds ?? []),
                ])
              ),
              updatedAt: new Date().toISOString(),
            };
            didMerge = true;
          }
          putRes = await uploadEntryToGitHub(
            entryToWrite,
            latestRemote.sha,
            `Journal migration: ${date}`
          );
          if (putRes.conflict) {
            throw new Error(
              `GitHub SHA conflict while migrating ${date}.md. Try retrying this entry.`
            );
          }
        }

        uploadedGitHubSha = putRes.sha;
        githubWrites += 1;
      } else {
        // Writing to Google Drive: patch existing target file if present, otherwise create fresh
        const drivePayload: JournalEntry = {
          ...entryToWrite,
          driveFileId: targetDriveMeta?.id,
        };
        uploadedDriveResult = await uploadEntryToDrive(userId, drivePayload);
      }

      // Persist destination metadata in local IndexedDB via serialized updateLocalEntry
      // without clobbering any concurrent user edits.
      const sourceDriveMeta = plan.driveByDate[date];
      const sourceGitHubMeta = plan.githubByDate[date];

      await updateLocalEntry(userId, date, (latest) => {
        const nextDriveId =
          uploadedDriveResult?.id ??
          latest?.driveFileId ??
          sourceDriveMeta?.id ??
          entryToWrite.driveFileId;
        const nextDriveMod =
          uploadedDriveResult?.modifiedTime ??
          latest?.driveModifiedTime ??
          sourceDriveMeta?.modifiedTime ??
          entryToWrite.driveModifiedTime;
        const nextGitHubSha =
          uploadedGitHubSha ??
          latest?.githubSha ??
          sourceGitHubMeta?.sha ??
          entryToWrite.githubSha;

        if (latest) {
          const editedDuringMigration =
            usedLocalDraft &&
            localSnapshot &&
            latest.updatedAt !== localSnapshot.updatedAt;
          const hasUnincludedLocalEdits = latest.dirty && !usedLocalDraft;

          if (editedDuringMigration || hasUnincludedLocalEdits) {
            // Preserve the user's newer local draft; only record destination pointers
            return {
              ...latest,
              driveFileId: nextDriveId,
              driveModifiedTime: nextDriveMod,
              githubSha: nextGitHubSha,
              dirty: true,
            };
          }
        }

        return {
          date,
          title: entryToWrite.title,
          content: entryToWrite.content,
          updatedAt: entryToWrite.updatedAt,
          bookmarked: Boolean(entryToWrite.bookmarked),
          loggedActivityIds: entryToWrite.loggedActivityIds ?? [],
          driveFileId: nextDriveId,
          driveModifiedTime: nextDriveMod,
          githubSha: nextGitHubSha,
          dirty: false,
        };
      });

      notifyLocalUpdated(userId, date);

      if (didMerge) {
        merged += 1;
      } else {
        copied += 1;
      }
      completed += 1;
      emitProgress(date);
    } catch (err) {
      // Immediately abort migration on auth/session expiry so user can reconnect
      if (isReconnectError(err)) {
        throw err;
      }
      failed.push({
        date,
        message:
          err instanceof Error ? err.message : `Failed to migrate ${date}.md.`,
      });
      completed += 1;
      emitProgress(date);
    }
  }

  emitProgress(null);

  return {
    direction: plan.direction,
    copied,
    merged,
    skipped,
    failed,
    cancelled,
    totalAttempted: completed,
  };
}
