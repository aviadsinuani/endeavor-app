import type { CalendarEvent, TodoActivityItem } from "../types";
import { updateLocalEntry, type JournalEntry } from "./journalDb";

export const JOURNAL_LOCAL_UPDATED_EVENT = "endeavor:journal-local-updated";
const ACTIVITY_LOG_HEADING = "## Activity Log";

function safeTimezone(timezone: string): string {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format(new Date());
    return timezone;
  } catch {
    return "UTC";
  }
}

export function getLocalDateKey(
  input: Date | string,
  timezone: string
): string {
  const date = typeof input === "string" ? new Date(input) : input;
  const target = Number.isNaN(date.getTime()) ? new Date() : date;
  const tz = safeTimezone(timezone);
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(target);
  } catch {
    return target.toISOString().slice(0, 10);
  }
}

export function formatLocalTimeHHMM(
  input: Date | string,
  timezone: string
): string {
  const date = typeof input === "string" ? new Date(input) : input;
  const target = Number.isNaN(date.getTime()) ? new Date() : date;
  const tz = safeTimezone(timezone);
  try {
    const formatted = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(target);
    return formatted.startsWith("24:") ? `00:${formatted.slice(3)}` : formatted;
  } catch {
    return target.toISOString().slice(11, 16);
  }
}

export function isCalendarEventEnded(
  ev: CalendarEvent,
  selectedDate: string,
  todayDate: string,
  nowMs = Date.now()
): boolean {
  if (ev.all_day) {
    return selectedDate < todayDate;
  }
  const endMs = Date.parse(ev.end);
  if (!Number.isFinite(endMs)) {
    return selectedDate < todayDate;
  }
  return endMs <= nowMs;
}

function collapseToSingleLine(text: string): string {
  return text.replace(/\s*\r?\n+\s*/g, " — ").replace(/\s{2,}/g, " ").trim();
}

export function formatTaskActivityLine(
  task: { title: string; listPath?: string; completedAt?: string | null },
  timezone: string
): string {
  const timeStr = formatLocalTimeHHMM(task.completedAt || new Date(), timezone);
  const cleanTitle = collapseToSingleLine(task.title) || "Completed task";
  const suffix = task.listPath ? ` *(${collapseToSingleLine(task.listPath)})*` : "";
  return `- [x] ${timeStr} — ${cleanTitle}${suffix}`;
}

export function formatCalendarActivityLine(
  ev: CalendarEvent,
  timezone: string
): string {
  const cleanSummary = collapseToSingleLine(ev.summary) || "(Untitled event)";
  if (ev.all_day) {
    return `- 🗓️ All day — ${cleanSummary}`;
  }
  const startStr = formatLocalTimeHHMM(ev.start, timezone);
  const endStr = formatLocalTimeHHMM(ev.end, timezone);
  return `- 🗓️ ${startStr}–${endStr} — ${cleanSummary}`;
}

const FENCE_RE = /^[ \t]*(`{3,}|~{3,})/;
const ACTIVITY_LOG_HEADING_RE = /^## Activity Log[ \t]*$/;
const NEXT_SECTION_RE = /^(?:#{1,6}\s+|(?:---|\*\*\*|___)[ \t]*$)/;

/**
 * Fence-aware extraction of any top-level `## Activity Log` section(s).
 * Stops capturing an Activity Log block at any top-level Markdown heading,
 * horizontal rule (`---`, `***`, `___`), or EOF.
 */
export function extractActivityLog(content: string): {
  diaryBody: string;
  activityLines: string[];
} {
  const normalized = content.replace(/\r\n/g, "\n");
  if (!normalized.trim()) {
    return { diaryBody: "", activityLines: [] };
  }

  const lines = normalized.split("\n");
  const diaryLines: string[] = [];
  const activityLines: string[] = [];
  let inFence = false;
  let inActivityLog = false;

  for (const line of lines) {
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      if (inActivityLog) {
        activityLines.push(line);
      } else {
        diaryLines.push(line);
      }
      continue;
    }

    if (!inFence) {
      if (ACTIVITY_LOG_HEADING_RE.test(line)) {
        inActivityLog = true;
        continue;
      }
      if (inActivityLog && NEXT_SECTION_RE.test(line)) {
        inActivityLog = false;
        diaryLines.push(line);
        continue;
      }
    }

    if (inActivityLog) {
      activityLines.push(line);
    } else {
      diaryLines.push(line);
    }
  }

  // Trim blank lines around extracted activity log items while preserving internal structure
  let start = 0;
  while (start < activityLines.length && activityLines[start].trim() === "") {
    start += 1;
  }
  let end = activityLines.length;
  while (end > start && activityLines[end - 1].trim() === "") {
    end -= 1;
  }

  const diaryBody = diaryLines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return {
    diaryBody,
    activityLines: activityLines.slice(start, end),
  };
}

function combineDiaryAndActivity(
  diaryBody: string,
  activityLines: string[]
): string {
  const cleanDiary = diaryBody.trim();
  const cleanActivity = activityLines.filter((l, i, arr) => {
    if (l.trim() !== "") return true;
    // Preserve single internal blank lines if any, drop leading/trailing
    return i > 0 && i < arr.length - 1 && arr[i - 1].trim() !== "";
  });

  if (cleanActivity.length === 0) {
    return cleanDiary;
  }
  const activityBlock = `${ACTIVITY_LOG_HEADING}\n\n${cleanActivity.join("\n")}`;
  return cleanDiary ? `${cleanDiary}\n\n${activityBlock}` : activityBlock;
}

export function appendLinesToActivityLog(
  content: string,
  newLines: string[]
): string {
  if (newLines.length === 0) return content;

  const { diaryBody, activityLines } = extractActivityLog(content);
  const combinedActivity = [...activityLines, ...newLines];
  return combineDiaryAndActivity(diaryBody, combinedActivity);
}

/**
 * Append a new diary block (e.g. `### HH:MM\n...`) at the end of the diary prose
 * while keeping `## Activity Log` strictly at the very bottom of the entry.
 */
export function appendDiaryBlockBeforeActivityLog(
  content: string,
  block: string
): string {
  const cleanBlock = block.replace(/\r\n/g, "\n").trim();
  if (!cleanBlock) return content;

  const { diaryBody, activityLines } = extractActivityLog(content);
  const nextDiary = diaryBody ? `${diaryBody}\n\n${cleanBlock}` : cleanBlock;
  return combineDiaryAndActivity(nextDiary, activityLines);
}

function notifyLocalJournalUpdated(userId: number, date: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(JOURNAL_LOCAL_UPDATED_EVENT, { detail: { userId, date } })
  );
}

/**
 * Permanently record a newly completed task into that day's Markdown journal entry
 * in IndexedDB so it stays in the user's diary even if the task is deleted later.
 */
export async function logCompletedTaskToJournal(
  userId: number,
  timezone: string,
  task: {
    id: number;
    title: string;
    listPath?: string;
    completedAt?: string | null;
  }
): Promise<JournalEntry | null> {
  const key = `task:${task.id}`;
  const completedAt = task.completedAt || new Date().toISOString();
  const date = getLocalDateKey(completedAt, timezone);

  const updated = await updateLocalEntry(userId, date, (existing) => {
    const existingIds = new Set(existing?.loggedActivityIds ?? []);
    if (existingIds.has(key)) {
      return null;
    }

    const line = formatTaskActivityLine(
      { title: task.title, listPath: task.listPath, completedAt },
      timezone
    );
    const nextContent = appendLinesToActivityLog(existing?.content ?? "", [line]);
    existingIds.add(key);

    return {
      date,
      title: existing?.title ?? "",
      content: nextContent,
      updatedAt: new Date().toISOString(),
      bookmarked: existing?.bookmarked,
      loggedActivityIds: Array.from(existingIds),
      driveFileId: existing?.driveFileId,
      driveModifiedTime: existing?.driveModifiedTime,
      githubSha: existing?.githubSha,
      dirty: true,
    };
  });

  if (updated) {
    notifyLocalJournalUpdated(userId, date);
  }
  return updated;
}

/**
 * Catch-up logger invoked when viewing a journal day: permanently records any
 * completed tasks or already-ended calendar events for `date` that are not yet
 * tracked in `entry.loggedActivityIds`.
 */
export async function syncFinishedActivityToDayEntry(
  userId: number,
  timezone: string,
  date: string,
  todayDate: string,
  completedTasks: TodoActivityItem[],
  calendarEvents: CalendarEvent[]
): Promise<JournalEntry | null> {
  const updated = await updateLocalEntry(userId, date, (existing) => {
    const existingIds = new Set(existing?.loggedActivityIds ?? []);
    const newLines: string[] = [];

    for (const task of completedTasks) {
      const key = `task:${task.id}`;
      if (existingIds.has(key)) continue;
      existingIds.add(key);
      const formattedListPath = Array.isArray(task.list_path)
        ? task.list_path.join(" / ")
        : "";
      newLines.push(
        formatTaskActivityLine(
          {
            title: task.title,
            listPath: formattedListPath,
            completedAt: task.completed_at || task.created_at,
          },
          timezone
        )
      );
    }

    const nowMs = Date.now();
    for (const ev of calendarEvents) {
      if (!isCalendarEventEnded(ev, date, todayDate, nowMs)) continue;
      const key = `cal:${ev.id}`;
      if (existingIds.has(key)) continue;
      existingIds.add(key);
      newLines.push(formatCalendarActivityLine(ev, timezone));
    }

    if (newLines.length === 0) {
      return null;
    }

    const nextContent = appendLinesToActivityLog(existing?.content ?? "", newLines);
    return {
      date,
      title: existing?.title ?? "",
      content: nextContent,
      updatedAt: new Date().toISOString(),
      bookmarked: existing?.bookmarked,
      loggedActivityIds: Array.from(existingIds),
      driveFileId: existing?.driveFileId,
      driveModifiedTime: existing?.driveModifiedTime,
      githubSha: existing?.githubSha,
      dirty: true,
    };
  });

  if (updated) {
    notifyLocalJournalUpdated(userId, date);
  }
  return updated;
}
