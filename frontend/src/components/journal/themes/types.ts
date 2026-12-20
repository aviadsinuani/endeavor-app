import type { ReactNode } from "react";
import { format, parseISO } from "date-fns";
import { extractActivityLog } from "../../../lib/journalActivityLog";
import type { JournalEntry } from "../../../lib/journalDb";
import type { JournalPreferences } from "../../../types";

export type JournalViewTab = "day" | "stream" | "deck";
export type JournalWriteMode = "append" | "edit";
export type JournalEditorView = "write" | "preview";

export interface JournalDayStripItem {
  date: string; // YYYY-MM-DD
  shortLabel: string; // e.g., "Dec 12"
  fullLabel: string; // e.g., "Sat, Dec 12, 2026"
  hasEntry: boolean;
  sectionCount: number;
  bookmarked: boolean;
  title: string;
}

export interface JournalSection {
  time: string | null;
  body: string;
  isActivityLog?: boolean;
}

export interface JournalShellProps {
  prefs: JournalPreferences;
  focusMode: boolean;
  viewTab: JournalViewTab;
  selectedDate: string;
  todayDate: string;
  selectedDateFull: string;
  recentDays: JournalDayStripItem[];
  allEntries: JournalEntry[];
  filteredEntries: JournalEntry[];
  currentEntry: JournalEntry | null;
  currentSections: JournalSection[];
  wordCount: number;
  dirtyCount: number;
  isStorageConnected: boolean;
  storageProviderLabel: string;
  initialSyncing: boolean;
  syncing: boolean;
  justSynced: boolean;
  writeMode: JournalWriteMode;
  editorView: JournalEditorView;
  draftTitle: string;
  draftContent: string;
  appendText: string;
  justSaved: boolean;
  streamSearch: string;
  onlyBookmarked: boolean;
  nowTimeLabel: string;
  datePickerOpen: boolean;
  syncBannerSlot: ReactNode;
  datePickerSlot: ReactNode;
  dayActivitySlot?: ReactNode;
  onOpenAppearance: () => void;
  onToggleMode: () => void;
  onToggleFocus: () => void;
  onSelectViewTab: (tab: JournalViewTab) => void;
  onWriteToday: () => void;
  onSelectDate: (date: string) => void;
  onStepDate: (delta: -1 | 1) => void;
  onToggleDatePicker: () => void;
  onToggleBookmark: () => void;
  onSync: () => void;
  onDownload: () => void;
  onSetWriteMode: (mode: JournalWriteMode) => void;
  onSetEditorView: (view: JournalEditorView) => void;
  onTitleChange: (title: string) => void;
  onContentChange: (content: string) => void;
  onAppendTextChange: (text: string) => void;
  onAppendSubmit: () => void;
  onFlushSave: () => void;
  onRequestRewrite: () => void;
  onStreamSearchChange: (q: string) => void;
  onToggleOnlyBookmarked: () => void;
}

export function formatDayShort(dateStr: string): string {
  return format(parseISO(dateStr), "MMM d");
}

export function formatDayFull(dateStr: string): string {
  return format(parseISO(dateStr), "EEE, MMM d, yyyy");
}

export function getReadingClasses(prefs: JournalPreferences): string {
  const family =
    prefs.font === "serif" ? "font-reading-serif" : "font-reading-sans";
  const size =
    prefs.size === "sm"
      ? "text-sm leading-7"
      : prefs.size === "lg"
        ? "text-[17px] leading-9"
        : "text-[15px] sm:text-base leading-8";
  return `${family} ${size}`;
}

export function getLineHeightPx(prefs: JournalPreferences): number {
  return prefs.size === "sm" ? 28 : prefs.size === "lg" ? 36 : 32;
}

export function getFontSizePx(prefs: JournalPreferences): number {
  return prefs.size === "sm" ? 14 : prefs.size === "lg" ? 17 : 15;
}

export function formatNoteCount(
  count: number,
  singular = "note",
  plural = "notes"
): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function sortEntriesChronologically(
  entries: JournalEntry[]
): JournalEntry[] {
  return [...entries].sort((a, b) => a.date.localeCompare(b.date));
}

export function countWords(content: string): number {
  const cleaned = content
    .replace(/^---\n[\s\S]*?\n---\n?/, "")
    .replace(/^###\s+\d{2}:\d{2}\s*$/gm, "")
    .trim();
  return cleaned ? cleaned.split(/\s+/).length : 0;
}

/**
 * Splits a day's Markdown into timestamped sections when `### HH:MM` headers
 * exist at top-level (outside fenced code blocks), and always places any
 * `## Activity Log` section cleanly at the very bottom.
 */
export function splitEntrySections(content: string): JournalSection[] {
  const normalized = content.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  // Keep YAML frontmatter documents intact as a single rich Markdown section
  if (normalized.startsWith("---\n")) {
    return [{ time: null, body: normalized }];
  }

  const { diaryBody, activityLines } = extractActivityLog(normalized);
  const sections: JournalSection[] = [];

  if (diaryBody) {
    const lines = diaryBody.split("\n");
    let currentTime: string | null = null;
    let buffer: string[] = [];
    let inFence = false;
    let foundTimestamp = false;

    const pushCurrent = () => {
      const body = buffer.join("\n").trim();
      if (body || currentTime !== null) {
        sections.push({ time: currentTime, body });
      }
      buffer = [];
    };

    for (const line of lines) {
      if (/^(`{3,}|~{3,})/.test(line.trim())) {
        inFence = !inFence;
        buffer.push(line);
        continue;
      }
      if (!inFence) {
        const m = line.match(/^###\s+(\d{1,2}:\d{2})\s*$/);
        if (m) {
          if (foundTimestamp || buffer.join("\n").trim()) {
            pushCurrent();
          }
          foundTimestamp = true;
          currentTime = m[1];
          continue;
        }
      }
      buffer.push(line);
    }

    pushCurrent();
  }

  const filtered = sections.filter((s) => s.body.length > 0);
  if (activityLines.length > 0) {
    filtered.push({
      time: null,
      body: `## Activity Log\n\n${activityLines.join("\n")}`,
      isActivityLog: true,
    });
  }
  return filtered;
}

export function countDiaryNotes(content: string): number {
  return splitEntrySections(content).filter((s) => !s.isActivityLog).length;
}

export function buildEntrySnippet(content: string): string {
  const { diaryBody, activityLines } = extractActivityLog(content);
  const source = diaryBody || activityLines.join(" ");
  const cleaned = source
    .replace(/^---\n[\s\S]*?\n---\n?/, "")
    .replace(/^###\s+\d{1,2}:\d{2}\s*$/gm, "")
    .replace(/[#>*_`~[\]()]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= 160) return cleaned;
  return `${cleaned.slice(0, 157)}...`;
}
