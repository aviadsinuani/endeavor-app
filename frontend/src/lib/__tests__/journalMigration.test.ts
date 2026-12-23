import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  executeJournalMigration,
  planJournalMigration,
  type JournalMigrationProgress,
} from "../journalMigration";
import {
  DriveReconnectRequiredError,
  type RemoteJournalMeta,
} from "../googleDriveJournal";
import {
  GitHubReconnectRequiredError,
  type RemoteGitHubFileMeta,
} from "../githubJournal";
import type { JournalEntry } from "../journalDb";

// Mock remote storage & IndexedDB modules cleanly so tests run deterministically in Node
const driveMocks = vi.hoisted(() => ({
  listRemoteEntries: vi.fn(),
  fetchRemoteEntryContent: vi.fn(),
  uploadEntryToDrive: vi.fn(),
}));

const githubMocks = vi.hoisted(() => ({
  listRemoteGitHubEntries: vi.fn(),
  fetchRemoteGitHubFile: vi.fn(),
  uploadEntryToGitHub: vi.fn(),
}));

const localStore = vi.hoisted(() => {
  const map = new Map<string, JournalEntry>();
  return {
    map,
    listLocalEntries: vi.fn(async (_userId: number) =>
      Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date))
    ),
    updateLocalEntry: vi.fn(
      async (
        _userId: number,
        date: string,
        updater: (existing: JournalEntry | null) => JournalEntry | null
      ) => {
        const current = map.get(date) ?? null;
        const next = updater(current);
        if (!next) return null;
        map.set(date, next);
        return next;
      }
    ),
  };
});

vi.mock("../googleDriveJournal", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../googleDriveJournal")>();
  return {
    ...actual,
    listRemoteEntries: driveMocks.listRemoteEntries,
    fetchRemoteEntryContent: driveMocks.fetchRemoteEntryContent,
    uploadEntryToDrive: driveMocks.uploadEntryToDrive,
  };
});

vi.mock("../githubJournal", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../githubJournal")>();
  return {
    ...actual,
    listRemoteGitHubEntries: githubMocks.listRemoteGitHubEntries,
    fetchRemoteGitHubFile: githubMocks.fetchRemoteGitHubFile,
    uploadEntryToGitHub: githubMocks.uploadEntryToGitHub,
  };
});

vi.mock("../journalDb", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../journalDb")>();
  return {
    ...actual,
    listLocalEntries: localStore.listLocalEntries,
    updateLocalEntry: localStore.updateLocalEntry,
  };
});

function makeMarkdown(opts: {
  date: string;
  title?: string;
  body: string;
  bookmarked?: boolean;
  loggedActivity?: string[];
  updatedAt?: string;
}): string {
  const lines = ["---", `date: ${opts.date}`];
  if (opts.title) lines.push(`title: ${JSON.stringify(opts.title)}`);
  if (opts.bookmarked) lines.push("bookmarked: true");
  if (opts.loggedActivity?.length) {
    lines.push(
      `logged_activity: [${opts.loggedActivity.map((v) => JSON.stringify(v)).join(", ")}]`
    );
  }
  lines.push(`updated_at: ${opts.updatedAt ?? "2026-12-20T12:00:00Z"}`);
  lines.push("---", "", opts.body);
  return lines.join("\n");
}

describe("journalMigration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStore.map.clear();
  });

  it("classifies toCreate, conflicts, localUnsynced, and targetOnlyCount accurately in both directions", async () => {
    const driveEntries: RemoteJournalMeta[] = [
      {
        id: "drv-1-old",
        name: "2026-12-01.md",
        date: "2026-12-01",
        modifiedTime: "2026-12-01T10:00:00Z",
        title: "Old Duplicate",
      },
      {
        id: "drv-1-new",
        name: "2026-12-01.md",
        date: "2026-12-01",
        modifiedTime: "2026-12-01T18:00:00Z",
        title: "Day One",
      },
      {
        id: "drv-2",
        name: "2026-12-02.md",
        date: "2026-12-02",
        modifiedTime: "2026-12-02T12:00:00Z",
        title: "Shared Day",
      },
    ];
    const githubEntries: RemoteGitHubFileMeta[] = [
      {
        name: "2026-12-02.md",
        path: "journal/2026-12-02.md",
        date: "2026-12-02",
        sha: "sha-2",
      },
      {
        name: "2026-12-03.md",
        path: "journal/2026-12-03.md",
        date: "2026-12-03",
        sha: "sha-3",
      },
    ];
    localStore.map.set("2026-12-04", {
      date: "2026-12-04",
      title: "Offline Draft",
      content: "Local only draft",
      updatedAt: "2026-12-04T09:00:00Z",
      dirty: true,
    });

    driveMocks.listRemoteEntries.mockResolvedValue(driveEntries);
    githubMocks.listRemoteGitHubEntries.mockResolvedValue(githubEntries);

    const d2g = await planJournalMigration(7, "drive_to_github");
    expect(d2g.sourceProvider).toBe("google_drive");
    expect(d2g.targetProvider).toBe("github");
    expect(d2g.toCreate).toEqual(["2026-12-01"]);
    expect(d2g.conflicts).toEqual(["2026-12-02"]);
    expect(d2g.localUnsynced).toEqual(["2026-12-04"]);
    expect(d2g.targetOnlyCount).toBe(1);
    expect(d2g.driveByDate["2026-12-01"].id).toBe("drv-1-new");

    const g2d = await planJournalMigration(7, "github_to_drive");
    expect(g2d.sourceProvider).toBe("github");
    expect(g2d.targetProvider).toBe("google_drive");
    expect(g2d.toCreate).toEqual(["2026-12-03"]);
    expect(g2d.conflicts).toEqual(["2026-12-02"]);
    expect(g2d.localUnsynced).toEqual(["2026-12-04"]);
    expect(g2d.targetOnlyCount).toBe(1);
  });

  it("handles skip conflict policy cleanly and records destination metadata in IndexedDB", async () => {
    driveMocks.listRemoteEntries.mockResolvedValue([
      {
        id: "drv-1",
        name: "2026-12-01.md",
        date: "2026-12-01",
        modifiedTime: "2026-12-01T12:00:00Z",
        title: "Day 1",
      },
      {
        id: "drv-2",
        name: "2026-12-02.md",
        date: "2026-12-02",
        modifiedTime: "2026-12-02T12:00:00Z",
        title: "Day 2",
      },
    ]);
    githubMocks.listRemoteGitHubEntries.mockResolvedValue([
      {
        name: "2026-12-02.md",
        path: "journal/2026-12-02.md",
        date: "2026-12-02",
        sha: "existing-sha-2",
      },
    ]);
    driveMocks.fetchRemoteEntryContent.mockResolvedValue(
      makeMarkdown({
        date: "2026-12-01",
        title: "Day 1",
        body: "Written above the gray fog.",
        bookmarked: true,
        loggedActivity: ["task:1"],
      })
    );
    githubMocks.uploadEntryToGitHub.mockResolvedValue({
      sha: "new-gh-sha-1",
      conflict: false,
    });

    const plan = await planJournalMigration(7, "drive_to_github");
    const progressEvents: JournalMigrationProgress[] = [];
    const res = await executeJournalMigration(
      7,
      plan,
      {
        conflictPolicy: "skip",
        includeLocalUnsynced: false,
        githubPacingMs: 0,
      },
      (p) => progressEvents.push(p)
    );

    expect(res).toEqual({
      direction: "drive_to_github",
      copied: 1,
      merged: 0,
      skipped: 1,
      failed: [],
      cancelled: false,
      totalAttempted: 2,
    });
    expect(driveMocks.fetchRemoteEntryContent).toHaveBeenCalledTimes(1);
    expect(driveMocks.fetchRemoteEntryContent).toHaveBeenCalledWith("drv-1");
    expect(githubMocks.uploadEntryToGitHub).toHaveBeenCalledTimes(1);
    expect(localStore.map.get("2026-12-01")).toMatchObject({
      date: "2026-12-01",
      title: "Day 1",
      bookmarked: true,
      loggedActivityIds: ["task:1"],
      driveFileId: "drv-1",
      githubSha: "new-gh-sha-1",
      dirty: false,
    });
    expect(progressEvents.length).toBeGreaterThanOrEqual(2);
  });

  it("handles merge conflict policy: skips identical bodies and merges differing bodies with metadata union", async () => {
    driveMocks.listRemoteEntries.mockResolvedValue([
      {
        id: "drv-same",
        name: "2026-12-05.md",
        date: "2026-12-05",
        modifiedTime: "2026-12-05T12:00:00Z",
        title: "Same",
      },
      {
        id: "drv-diff",
        name: "2026-12-06.md",
        date: "2026-12-06",
        modifiedTime: "2026-12-06T12:00:00Z",
        title: "Drive Title",
      },
    ]);
    githubMocks.listRemoteGitHubEntries.mockResolvedValue([
      {
        name: "2026-12-05.md",
        path: "journal/2026-12-05.md",
        date: "2026-12-05",
        sha: "sha-same",
      },
      {
        name: "2026-12-06.md",
        path: "journal/2026-12-06.md",
        date: "2026-12-06",
        sha: "sha-diff",
      },
    ]);

    driveMocks.fetchRemoteEntryContent.mockImplementation(async (id: string) => {
      if (id === "drv-same") {
        return makeMarkdown({
          date: "2026-12-05",
          body: "Identical text\r\n",
        });
      }
      return makeMarkdown({
        date: "2026-12-06",
        title: "Drive Title",
        body: "Notes from Google Drive",
        bookmarked: true,
        loggedActivity: ["task:10", "task:20"],
      });
    });

    githubMocks.fetchRemoteGitHubFile.mockImplementation(async (date: string) => {
      if (date === "2026-12-05") {
        return {
          sha: "sha-same",
          raw: makeMarkdown({ date: "2026-12-05", body: "  Identical text  " }),
        };
      }
      return {
        sha: "sha-diff",
        raw: makeMarkdown({
          date: "2026-12-06",
          title: "GitHub Title",
          body: "Notes already on GitHub",
          bookmarked: false,
          loggedActivity: ["task:20", "task:30"],
        }),
      };
    });

    githubMocks.uploadEntryToGitHub.mockResolvedValue({
      sha: "sha-merged",
      conflict: false,
    });

    const plan = await planJournalMigration(7, "drive_to_github");
    const res = await executeJournalMigration(7, plan, {
      conflictPolicy: "merge",
      includeLocalUnsynced: false,
      githubPacingMs: 0,
    });

    expect(res.skipped).toBe(1);
    expect(res.merged).toBe(1);
    expect(res.copied).toBe(0);
    expect(githubMocks.uploadEntryToGitHub).toHaveBeenCalledTimes(1);

    const [uploadedEntry, passedSha] = githubMocks.uploadEntryToGitHub.mock.calls[0];
    expect(passedSha).toBe("sha-diff");
    expect(uploadedEntry.title).toBe("GitHub Title");
    expect(uploadedEntry.bookmarked).toBe(true);
    expect(uploadedEntry.loggedActivityIds).toEqual([
      "task:20",
      "task:30",
      "task:10",
    ]);
    expect(uploadedEntry.content).toContain("Notes already on GitHub");
    expect(uploadedEntry.content).toContain("### Migrated Copy (Google Drive)");
    expect(uploadedEntry.content).toContain("Notes from Google Drive");
  });

  it("handles overwrite policy in github_to_drive direction by patching the existing Drive file ID", async () => {
    driveMocks.listRemoteEntries.mockResolvedValue([
      {
        id: "existing-drv-id",
        name: "2026-12-07.md",
        date: "2026-12-07",
        modifiedTime: "2026-12-07T08:00:00Z",
        title: "Old Drive",
      },
    ]);
    githubMocks.listRemoteGitHubEntries.mockResolvedValue([
      {
        name: "2026-12-07.md",
        path: "journal/2026-12-07.md",
        date: "2026-12-07",
        sha: "gh-sha-7",
      },
    ]);
    githubMocks.fetchRemoteGitHubFile.mockResolvedValue({
      sha: "gh-sha-7",
      raw: makeMarkdown({
        date: "2026-12-07",
        title: "GitHub Authoritative",
        body: "Fresh content from GitHub",
      }),
    });
    driveMocks.uploadEntryToDrive.mockResolvedValue({
      id: "existing-drv-id",
      modifiedTime: "2026-12-07T15:00:00Z",
    });

    const plan = await planJournalMigration(7, "github_to_drive");
    const res = await executeJournalMigration(7, plan, {
      conflictPolicy: "overwrite",
      includeLocalUnsynced: false,
      githubPacingMs: 0,
    });

    expect(res.copied).toBe(1);
    expect(res.failed).toEqual([]);
    const [, driveArg] = driveMocks.uploadEntryToDrive.mock.calls[0];
    expect(driveArg.driveFileId).toBe("existing-drv-id");
    expect(driveArg.content).toBe("Fresh content from GitHub");
    expect(localStore.map.get("2026-12-07")).toMatchObject({
      driveFileId: "existing-drv-id",
      driveModifiedTime: "2026-12-07T15:00:00Z",
      githubSha: "gh-sha-7",
      dirty: false,
    });
  });

  it("stops cleanly when AbortSignal is aborted mid-migration", async () => {
    driveMocks.listRemoteEntries.mockResolvedValue([
      {
        id: "drv-a",
        name: "2026-12-01.md",
        date: "2026-12-01",
        modifiedTime: "2026-12-01T12:00:00Z",
        title: "A",
      },
      {
        id: "drv-b",
        name: "2026-12-02.md",
        date: "2026-12-02",
        modifiedTime: "2026-12-02T12:00:00Z",
        title: "B",
      },
    ]);
    githubMocks.listRemoteGitHubEntries.mockResolvedValue([]);

    const controller = new AbortController();
    driveMocks.fetchRemoteEntryContent.mockImplementation(async (id: string) => {
      if (id === "drv-a") {
        return makeMarkdown({ date: "2026-12-01", body: "Entry A" });
      }
      return makeMarkdown({ date: "2026-12-02", body: "Entry B" });
    });
    githubMocks.uploadEntryToGitHub.mockImplementation(async () => {
      controller.abort();
      return { sha: "sha-a", conflict: false };
    });

    const plan = await planJournalMigration(7, "drive_to_github");
    const res = await executeJournalMigration(7, plan, {
      conflictPolicy: "skip",
      includeLocalUnsynced: false,
      signal: controller.signal,
      githubPacingMs: 0,
    });

    expect(res.cancelled).toBe(true);
    expect(res.copied).toBe(1);
    expect(githubMocks.uploadEntryToGitHub).toHaveBeenCalledTimes(1);
  });

  it("isolates per-entry failures and supports retrying only failed dates", async () => {
    driveMocks.listRemoteEntries.mockResolvedValue([
      {
        id: "drv-ok",
        name: "2026-12-10.md",
        date: "2026-12-10",
        modifiedTime: "2026-12-10T12:00:00Z",
        title: "OK",
      },
      {
        id: "drv-fail",
        name: "2026-12-11.md",
        date: "2026-12-11",
        modifiedTime: "2026-12-11T12:00:00Z",
        title: "Flaky",
      },
    ]);
    githubMocks.listRemoteGitHubEntries.mockResolvedValue([]);
    driveMocks.fetchRemoteEntryContent.mockImplementation(async (id: string) =>
      makeMarkdown({
        date: id === "drv-ok" ? "2026-12-10" : "2026-12-11",
        body: `Body for ${id}`,
      })
    );

    let failOnce = true;
    githubMocks.uploadEntryToGitHub.mockImplementation(
      async (entry: JournalEntry) => {
        if (entry.date === "2026-12-11" && failOnce) {
          failOnce = false;
          throw new Error("Temporary 502 Bad Gateway");
        }
        return { sha: `sha-${entry.date}`, conflict: false };
      }
    );

    const plan = await planJournalMigration(7, "drive_to_github");
    const first = await executeJournalMigration(7, plan, {
      conflictPolicy: "skip",
      includeLocalUnsynced: false,
      githubPacingMs: 0,
    });

    expect(first.copied).toBe(1);
    expect(first.failed).toEqual([
      { date: "2026-12-11", message: "Temporary 502 Bad Gateway" },
    ]);

    // Retry only the failed date
    const retry = await executeJournalMigration(7, plan, {
      conflictPolicy: "skip",
      includeLocalUnsynced: false,
      onlyDates: first.failed.map((f) => f.date),
      githubPacingMs: 0,
    });

    expect(retry.copied).toBe(1);
    expect(retry.failed).toEqual([]);
    expect(localStore.map.get("2026-12-11")?.githubSha).toBe("sha-2026-12-11");
  });

  it("re-throws DriveReconnectRequiredError and GitHubReconnectRequiredError immediately", async () => {
    driveMocks.listRemoteEntries.mockResolvedValue([
      {
        id: "drv-1",
        name: "2026-12-12.md",
        date: "2026-12-12",
        modifiedTime: "2026-12-12T12:00:00Z",
        title: "One",
      },
      {
        id: "drv-2",
        name: "2026-12-13.md",
        date: "2026-12-13",
        modifiedTime: "2026-12-13T12:00:00Z",
        title: "Two",
      },
    ]);
    githubMocks.listRemoteGitHubEntries.mockResolvedValue([]);
    driveMocks.fetchRemoteEntryContent.mockRejectedValueOnce(
      new DriveReconnectRequiredError("Drive token expired")
    );

    const plan = await planJournalMigration(7, "drive_to_github");
    await expect(
      executeJournalMigration(7, plan, {
        conflictPolicy: "skip",
        includeLocalUnsynced: false,
        githubPacingMs: 0,
      })
    ).rejects.toBeInstanceOf(DriveReconnectRequiredError);
    expect(driveMocks.fetchRemoteEntryContent).toHaveBeenCalledTimes(1);

    // Also verify GitHubReconnectRequiredError stops immediately on upload
    driveMocks.fetchRemoteEntryContent.mockResolvedValue(
      makeMarkdown({ date: "2026-12-12", body: "Hello" })
    );
    githubMocks.uploadEntryToGitHub.mockRejectedValueOnce(
      new GitHubReconnectRequiredError("GitHub PAT revoked")
    );
    await expect(
      executeJournalMigration(7, plan, {
        conflictPolicy: "skip",
        includeLocalUnsynced: false,
        githubPacingMs: 0,
      })
    ).rejects.toBeInstanceOf(GitHubReconnectRequiredError);
    expect(githubMocks.uploadEntryToGitHub).toHaveBeenCalledTimes(1);
  });

  it("respects conflictPolicy='skip' on late GitHub SHA conflict without overwriting", async () => {
    driveMocks.listRemoteEntries.mockResolvedValue([
      {
        id: "drv-late",
        name: "2026-12-15.md",
        date: "2026-12-15",
        modifiedTime: "2026-12-15T12:00:00Z",
        title: "Drive Note",
      },
    ]);
    githubMocks.listRemoteGitHubEntries.mockResolvedValue([]);
    driveMocks.fetchRemoteEntryContent.mockResolvedValue(
      makeMarkdown({ date: "2026-12-15", body: "Written on Drive" })
    );
    // File was concurrently created on GitHub after the scan
    githubMocks.uploadEntryToGitHub.mockResolvedValueOnce({
      sha: "",
      conflict: true,
    });

    const plan = await planJournalMigration(7, "drive_to_github");
    const res = await executeJournalMigration(7, plan, {
      conflictPolicy: "skip",
      includeLocalUnsynced: false,
      githubPacingMs: 0,
    });

    expect(res).toMatchObject({
      copied: 0,
      merged: 0,
      skipped: 1,
      failed: [],
    });
    expect(githubMocks.uploadEntryToGitHub).toHaveBeenCalledTimes(1);
    expect(githubMocks.fetchRemoteGitHubFile).not.toHaveBeenCalled();
  });

  it("tallies merged=1 and copied=0 on late GitHub SHA conflict under conflictPolicy='merge'", async () => {
    driveMocks.listRemoteEntries.mockResolvedValue([
      {
        id: "drv-late-merge",
        name: "2026-12-16.md",
        date: "2026-12-16",
        modifiedTime: "2026-12-16T12:00:00Z",
        title: "Drive Late",
      },
    ]);
    githubMocks.listRemoteGitHubEntries.mockResolvedValue([]);
    driveMocks.fetchRemoteEntryContent.mockResolvedValue(
      makeMarkdown({
        date: "2026-12-16",
        title: "Drive Late",
        body: "Drive version",
        loggedActivity: ["task:99"],
      })
    );
    githubMocks.uploadEntryToGitHub
      .mockResolvedValueOnce({ sha: "", conflict: true })
      .mockResolvedValueOnce({ sha: "sha-merged-late", conflict: false });
    githubMocks.fetchRemoteGitHubFile.mockResolvedValueOnce({
      sha: "sha-concurrent",
      raw: makeMarkdown({
        date: "2026-12-16",
        title: "Concurrent GitHub",
        body: "GitHub concurrent version",
      }),
    });

    const plan = await planJournalMigration(7, "drive_to_github");
    const res = await executeJournalMigration(7, plan, {
      conflictPolicy: "merge",
      includeLocalUnsynced: false,
      githubPacingMs: 0,
    });

    expect(res).toMatchObject({
      copied: 0,
      merged: 1,
      skipped: 0,
      failed: [],
    });
    expect(githubMocks.uploadEntryToGitHub).toHaveBeenCalledTimes(2);
    const [retryEntry, retrySha] =
      githubMocks.uploadEntryToGitHub.mock.calls[1];
    expect(retrySha).toBe("sha-concurrent");
    expect(retryEntry.content).toContain("GitHub concurrent version");
    expect(retryEntry.content).toContain("### Migrated Copy (Google Drive)");
    expect(retryEntry.content).toContain("Drive version");
  });

  it("exposes accumulated per-entry failures on progress callbacks before a fatal reconnect error", async () => {
    driveMocks.listRemoteEntries.mockResolvedValue([
      {
        id: "drv-fail-1",
        name: "2026-12-17.md",
        date: "2026-12-17",
        modifiedTime: "2026-12-17T12:00:00Z",
        title: "Fail 1",
      },
      {
        id: "drv-auth-2",
        name: "2026-12-18.md",
        date: "2026-12-18",
        modifiedTime: "2026-12-18T12:00:00Z",
        title: "Auth 2",
      },
    ]);
    githubMocks.listRemoteGitHubEntries.mockResolvedValue([]);
    driveMocks.fetchRemoteEntryContent
      .mockRejectedValueOnce(new Error("Transient 500"))
      .mockRejectedValueOnce(new DriveReconnectRequiredError("Token expired"));

    const plan = await planJournalMigration(7, "drive_to_github");
    const progressSnapshots: JournalMigrationProgress[] = [];
    await expect(
      executeJournalMigration(
        7,
        plan,
        {
          conflictPolicy: "skip",
          includeLocalUnsynced: false,
          githubPacingMs: 0,
        },
        (p) => {
          progressSnapshots.push(p);
        }
      )
    ).rejects.toBeInstanceOf(DriveReconnectRequiredError);

    expect(progressSnapshots.at(-1)?.failures).toEqual([
      { date: "2026-12-17", message: "Transient 500" },
    ]);
  });
});
