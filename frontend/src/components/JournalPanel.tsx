import {
  Component,
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type LazyExoticComponent,
  type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { TZDate } from "@date-fns/tz";
import { DayPicker } from "react-day-picker";
import { addDays, format, parseISO, subDays } from "date-fns";
import { toast } from "sonner";
import { X } from "lucide-react";
import { journalApi } from "../api";
import { useJournalPreferences } from "../hooks/useJournalPreferences";
import {
  downloadEntryAsMarkdown,
  listLocalEntries,
  saveLocalEntry,
  type JournalEntry,
} from "../lib/journalDb";
import {
  DriveReconnectRequiredError,
  syncJournalWithDrive,
} from "../lib/googleDriveJournal";
import type { JournalPreferences, JournalTheme } from "../types";
import { ConfirmDialog } from "./ui/ConfirmDialog";
import { CrimsonStar } from "./ui/CrimsonStar";
import { JournalAppearanceSheet } from "./journal/JournalAppearanceSheet";
import { JournalSyncBanner } from "./journal/JournalSyncBanner";
import {
  countWords,
  formatDayFull,
  formatDayShort,
  splitEntrySections,
  type JournalDayStripItem,
  type JournalEditorView,
  type JournalShellProps,
  type JournalViewTab,
  type JournalWriteMode,
} from "./journal/themes/types";

type ShellComponent = LazyExoticComponent<ComponentType<JournalShellProps>>;

function createRetryableShell(
  loader: () => Promise<{ default: ComponentType<JournalShellProps> }>
): { get: () => ShellComponent; reset: () => void } {
  let current = lazy(loader);
  return {
    get: () => current,
    reset: () => {
      current = lazy(loader);
    },
  };
}

const THEME_SHELLS: Record<
  JournalTheme,
  { get: () => ShellComponent; reset: () => void }
> = {
  default: createRetryableShell(() => import("./journal/themes/DefaultShell")),
  roselle: createRetryableShell(() => import("./journal/themes/RoselleShell")),
  sefirah: createRetryableShell(() => import("./journal/themes/SefirahShell")),
  quill: createRetryableShell(() => import("./journal/themes/QuillNotebookShell")),
  nighthawk: createRetryableShell(() => import("./journal/themes/NighthawkShell")),
};

interface ThemeChunkErrorBoundaryProps {
  theme: JournalTheme;
  fallback: ReactNode;
  onChunkError: (theme: JournalTheme) => void;
  children: ReactNode;
}

interface ThemeChunkErrorBoundaryState {
  hasError: boolean;
}

class ThemeChunkErrorBoundary extends Component<
  ThemeChunkErrorBoundaryProps,
  ThemeChunkErrorBoundaryState
> {
  state: ThemeChunkErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ThemeChunkErrorBoundaryState {
    return { hasError: true };
  }

  componentDidUpdate(prevProps: ThemeChunkErrorBoundaryProps): void {
    if (prevProps.theme !== this.props.theme && this.state.hasError) {
      this.setState({ hasError: false });
    }
  }

  componentDidCatch(): void {
    this.props.onChunkError(this.props.theme);
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

interface JournalPanelProps {
  userId: number;
  timezone: string;
  serverJournalPrefs?: JournalPreferences;
  autoSyncToken?: number;
  onOpenAccount?: () => void;
}

function nowInTimezone(timezone: string): Date {
  try {
    return new TZDate(Date.now(), timezone || "UTC");
  } catch {
    return new Date();
  }
}

function formatTodayInTimezone(timezone: string): string {
  return format(nowInTimezone(timezone), "yyyy-MM-dd");
}

function formatTimeInTimezone(timezone: string): string {
  return format(nowInTimezone(timezone), "HH:mm");
}

function parseLocalDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map((v) => Number.parseInt(v, 10));
  return new Date(y, (m || 1) - 1, d || 1);
}

/**
 * Single shared Journal engine for all 5 lazy-loaded theme shells.
 * Owns IndexedDB vault, offline outbox, direct Google Drive sync, Append/Edit/Rewrite,
 * Focus Mode, bookmarking, and per-user appearance preferences.
 */
export function JournalPanel({
  userId,
  timezone,
  serverJournalPrefs,
  autoSyncToken = 0,
  onOpenAccount,
}: JournalPanelProps) {
  const queryClient = useQueryClient();
  const [todayDate, setTodayDate] = useState<string>(() =>
    formatTodayInTimezone(timezone)
  );
  const { prefs, updatePrefs } = useJournalPreferences(userId, serverJournalPrefs);

  // Roll over todayDate cleanly when timezone changes or PWA wakes past midnight
  useEffect(() => {
    const syncToday = () => {
      const nextToday = formatTodayInTimezone(timezone);
      setTodayDate((prev) => (prev === nextToday ? prev : nextToday));
    };
    syncToday();
    const onVisibility = () => {
      if (document.visibilityState === "visible") syncToday();
    };
    window.addEventListener("focus", syncToday);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", syncToday);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [timezone]);

  const [selectedDate, setSelectedDate] = useState<string>(todayDate);
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [loadingLocal, setLoadingLocal] = useState(true);

  const [viewTab, setViewTab] = useState<JournalViewTab>("day");
  const [focusMode, setFocusMode] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [visibleMonth, setVisibleMonth] = useState<Date>(() =>
    parseLocalDate(todayDate)
  );

  const [writeMode, setWriteMode] = useState<JournalWriteMode>("append");
  const [editorView, setEditorView] = useState<JournalEditorView>("write");
  const [needsReconnect, setNeedsReconnect] = useState(false);
  const [confirmRewrite, setConfirmRewrite] = useState(false);
  const [justSynced, setJustSynced] = useState(false);

  const [streamSearch, setStreamSearch] = useState("");
  const [onlyBookmarked, setOnlyBookmarked] = useState(false);

  const [appendText, setAppendText] = useState("");
  const [draftTitle, setDraftTitle] = useState("");
  const [draftContent, setDraftContent] = useState("");
  const [justSaved, setJustSaved] = useState(false);

  const saveTimerRef = useRef<number | null>(null);
  const justSavedTimerRef = useRef<number | null>(null);
  const justSyncedTimerRef = useRef<number | null>(null);
  const pendingDraftRef = useRef<{
    date: string;
    title: string;
    content: string;
  } | null>(null);
  const lastAutoSyncRef = useRef<number>(0);

  const entriesByDate = useMemo(
    () => new Map(entries.map((entry) => [entry.date, entry])),
    [entries]
  );
  const entriesByDateRef = useRef(entriesByDate);
  entriesByDateRef.current = entriesByDate;

  const currentEntry = entriesByDate.get(selectedDate) ?? null;
  const dirtyCount = useMemo(
    () => entries.filter((entry) => entry.dirty).length,
    [entries]
  );

  const entryDateObjects = useMemo(
    () => entries.map((e) => parseISO(e.date)),
    [entries]
  );

  // Rolling 7-day strip always containing selectedDate
  const recentDays = useMemo<JournalDayStripItem[]>(() => {
    const anchor =
      selectedDate > todayDate
        ? parseLocalDate(selectedDate)
        : parseLocalDate(todayDate);
    const selObj = parseLocalDate(selectedDate);
    const diffDays = Math.round(
      (anchor.getTime() - selObj.getTime()) / (24 * 60 * 60 * 1000)
    );
    const endDay = diffDays >= 7 ? addDays(selObj, 3) : anchor;

    const list: JournalDayStripItem[] = [];
    for (let offset = 6; offset >= 0; offset--) {
      const dObj = subDays(endDay, offset);
      const dateStr = format(dObj, "yyyy-MM-dd");
      const entry = entriesByDate.get(dateStr);
      const sections = entry ? splitEntrySections(entry.content) : [];
      list.push({
        date: dateStr,
        shortLabel: formatDayShort(dateStr),
        fullLabel: formatDayFull(dateStr),
        hasEntry: Boolean(entry && entry.content.trim().length > 0),
        sectionCount: sections.length,
        bookmarked: Boolean(entry?.bookmarked),
        title: entry?.title ?? "",
      });
    }
    return list;
  }, [entriesByDate, selectedDate, todayDate]);

  const filteredEntries = useMemo(() => {
    const q = streamSearch.trim().toLowerCase();
    return entries.filter((entry) => {
      if (!entry.content.trim() && !entry.title.trim()) return false;
      if (onlyBookmarked && !entry.bookmarked) return false;
      if (!q) return true;
      return (
        entry.date.toLowerCase().includes(q) ||
        formatDayFull(entry.date).toLowerCase().includes(q) ||
        entry.title.toLowerCase().includes(q) ||
        entry.content.toLowerCase().includes(q)
      );
    });
  }, [entries, onlyBookmarked, streamSearch]);

  const currentSections = useMemo(
    () => splitEntrySections(currentEntry?.content ?? ""),
    [currentEntry?.content]
  );

  const wordCount = useMemo(
    () =>
      countWords(writeMode === "edit" ? draftContent : currentEntry?.content ?? ""),
    [currentEntry?.content, draftContent, writeMode]
  );

  const reloadLocalEntries = useCallback(async () => {
    const loaded = await listLocalEntries(userId);
    setEntries(loaded);
    return loaded;
  }, [userId]);

  useEffect(() => {
    let active = true;
    setLoadingLocal(true);
    void listLocalEntries(userId)
      .then((loaded) => {
        if (!active) return;
        setEntries(loaded);
      })
      .finally(() => {
        if (active) setLoadingLocal(false);
      });
    return () => {
      active = false;
    };
  }, [userId]);

  useEffect(() => {
    if (pendingDraftRef.current?.date === selectedDate) return;
    setDraftTitle(currentEntry?.title ?? "");
    setDraftContent(currentEntry?.content ?? "");
  }, [selectedDate, currentEntry?.title, currentEntry?.content]);

  const persistEntry = useCallback(
    async (
      date: string,
      title: string,
      content: string,
      bookmarkedOverride?: boolean
    ) => {
      const existing = entriesByDateRef.current.get(date);
      const next: JournalEntry = {
        date,
        title: title.trim(),
        content,
        updatedAt: new Date().toISOString(),
        bookmarked:
          bookmarkedOverride !== undefined
            ? bookmarkedOverride
            : existing?.bookmarked ?? false,
        driveFileId: existing?.driveFileId,
        driveModifiedTime: existing?.driveModifiedTime,
        dirty: true,
      };
      await saveLocalEntry(userId, next);
      setEntries((prev) => {
        const filtered = prev.filter((item) => item.date !== date);
        return [next, ...filtered].sort((a, b) => b.date.localeCompare(a.date));
      });
      setJustSaved(true);
      if (justSavedTimerRef.current !== null) {
        window.clearTimeout(justSavedTimerRef.current);
      }
      justSavedTimerRef.current = window.setTimeout(() => {
        justSavedTimerRef.current = null;
        setJustSaved(false);
      }, 1400);
      return next;
    },
    [userId]
  );

  const flushPendingEdit = useCallback(async () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = pendingDraftRef.current;
    if (!pending) return;
    pendingDraftRef.current = null;
    await persistEntry(pending.date, pending.title, pending.content);
  }, [persistEntry]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      if (justSavedTimerRef.current !== null) {
        window.clearTimeout(justSavedTimerRef.current);
      }
      if (justSyncedTimerRef.current !== null) {
        window.clearTimeout(justSyncedTimerRef.current);
      }
      const pending = pendingDraftRef.current;
      if (pending) {
        pendingDraftRef.current = null;
        void persistEntry(pending.date, pending.title, pending.content);
      }
    };
  }, [persistEntry]);

  const statusQuery = useQuery({
    queryKey: ["journal", "status"],
    queryFn: ({ signal }) => journalApi.getStatus(signal),
    staleTime: 30_000,
  });

  const connectMutation = useMutation({
    mutationFn: () => journalApi.authenticate(),
    onSuccess: async (nextStatus) => {
      setNeedsReconnect(false);
      queryClient.setQueryData(["journal", "status"], nextStatus);
      await queryClient.invalidateQueries({ queryKey: ["journal"] });
      toast.success("Google Drive connected for Journal.");
    },
    onError: (err) => {
      toast.error(
        err instanceof Error
          ? err.message
          : "Google Drive authorization failed."
      );
    },
  });

  const syncMutation = useMutation({
    mutationFn: async () => {
      await flushPendingEdit();
      return syncJournalWithDrive(userId);
    },
    onSuccess: async (result) => {
      setNeedsReconnect(false);
      await reloadLocalEntries();
      setJustSynced(true);
      if (justSyncedTimerRef.current !== null) {
        window.clearTimeout(justSyncedTimerRef.current);
      }
      justSyncedTimerRef.current = window.setTimeout(() => {
        justSyncedTimerRef.current = null;
        setJustSynced(false);
      }, 600);
      if (result.conflicts > 0) {
        toast.info(
          `Conflict detected on ${result.conflicts} ${result.conflicts === 1 ? "day" : "days"} — both versions were preserved in your entry.`
        );
      } else if (result.uploaded === 0 && result.downloaded === 0) {
        toast.success("Journal is up to date with Google Drive.");
      } else {
        const parts: string[] = [];
        if (result.uploaded > 0) parts.push(`${result.uploaded} uploaded`);
        if (result.downloaded > 0)
          parts.push(`${result.downloaded} downloaded`);
        toast.success(`Synced with Google Drive (${parts.join(", ")}).`);
      }
    },
    onError: (err) => {
      if (err instanceof DriveReconnectRequiredError) {
        setNeedsReconnect(true);
        toast.error(
          "Google Drive session expired. Your drafts are safe — reconnect to sync."
        );
        return;
      }
      toast.error(
        err instanceof Error ? err.message : "Failed to sync journal with Drive."
      );
    },
  });

  useEffect(() => {
    if (
      autoSyncToken > 0 &&
      autoSyncToken !== lastAutoSyncRef.current &&
      statusQuery.data?.authenticated &&
      !syncMutation.isPending
    ) {
      lastAutoSyncRef.current = autoSyncToken;
      setNeedsReconnect(false);
      syncMutation.mutate();
    }
  }, [autoSyncToken, statusQuery.data?.authenticated, syncMutation]);

  function handleConnectDrive() {
    const status = statusQuery.data;
    if (status?.auth_mode === "web" && status.auth_start_url) {
      void flushPendingEdit().finally(() => {
        window.location.assign(status.auth_start_url!);
      });
      return;
    }
    connectMutation.mutate();
  }

  function handleSelectDate(nextDate: string) {
    if (nextDate === selectedDate) return;
    void flushPendingEdit();
    setSelectedDate(nextDate);
    setVisibleMonth(parseLocalDate(nextDate));
    setAppendText("");
    setEditorView("write");
    setDatePickerOpen(false);
  }

  function handleStepDate(delta: -1 | 1) {
    const cur = parseLocalDate(selectedDate);
    const next = delta < 0 ? subDays(cur, 1) : addDays(cur, 1);
    handleSelectDate(format(next, "yyyy-MM-dd"));
    setViewTab("day");
  }

  function scheduleDraftSave(nextTitle: string, nextContent: string) {
    pendingDraftRef.current = {
      date: selectedDate,
      title: nextTitle,
      content: nextContent,
    };
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      void flushPendingEdit();
    }, 500);
  }

  function handleTitleChange(nextTitle: string) {
    setDraftTitle(nextTitle);
    scheduleDraftSave(
      nextTitle,
      writeMode === "edit" ? draftContent : currentEntry?.content ?? ""
    );
  }

  function handleContentChange(nextContent: string) {
    setDraftContent(nextContent);
    scheduleDraftSave(draftTitle, nextContent);
  }

  function handleAppendSubmit() {
    const cleaned = appendText.trim();
    if (!cleaned) return;

    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    pendingDraftRef.current = null;

    const timestamp = formatTimeInTimezone(timezone);
    const block = `### ${timestamp}\n${cleaned}`;
    const existingBody = (currentEntry?.content ?? "").trimEnd();
    const nextContent = existingBody ? `${existingBody}\n\n${block}` : block;

    void persistEntry(
      selectedDate,
      draftTitle || currentEntry?.title || "",
      nextContent
    ).then(() => {
      setDraftContent(nextContent);
      setAppendText("");
      setEditorView("write");
      toast.success("Added to your diary on this device.");
    });
  }

  function handleToggleBookmark() {
    const nextBookmarked = !currentEntry?.bookmarked;
    void flushPendingEdit().then(() =>
      persistEntry(
        selectedDate,
        draftTitle || currentEntry?.title || "",
        writeMode === "edit" ? draftContent : currentEntry?.content ?? "",
        nextBookmarked
      )
    );
  }

  async function handleConfirmRewrite() {
    setConfirmRewrite(false);
    pendingDraftRef.current = null;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    await persistEntry(selectedDate, draftTitle, "");
    setDraftContent("");
    setAppendText("");
    setWriteMode("edit");
    setEditorView("write");
    toast.info("Entry cleared on this device. Ready for a fresh rewrite.");
  }

  function handleDownload() {
    const entryToExport: JournalEntry | null = currentEntry
      ? {
          ...currentEntry,
          title: draftTitle,
          content: writeMode === "edit" ? draftContent : currentEntry.content,
        }
      : draftTitle.trim() || draftContent.trim()
        ? {
            date: selectedDate,
            title: draftTitle,
            content: draftContent,
            updatedAt: new Date().toISOString(),
            dirty: true,
          }
        : null;

    if (!entryToExport) return;
    downloadEntryAsMarkdown(entryToExport);
  }

  const ActiveShell = (THEME_SHELLS[prefs.theme] ?? THEME_SHELLS.default).get();
  const FallbackDefaultShell = THEME_SHELLS.default.get();
  const hasEntryContent = Boolean(
    currentEntry?.content.trim() || draftContent.trim()
  );

  const handleThemeChunkError = useCallback((failedTheme: JournalTheme) => {
    THEME_SHELLS[failedTheme]?.reset();
    toast.error("Connect to the internet once to load this style.");
  }, []);

  const syncBannerSlot = (
    <JournalSyncBanner
      status={statusQuery.data}
      statusLoading={statusQuery.isLoading}
      dirtyCount={dirtyCount}
      hasCurrentEntry={hasEntryContent}
      syncing={syncMutation.isPending}
      connecting={connectMutation.isPending}
      needsReconnect={needsReconnect}
      bannerOnly
      onSync={() => syncMutation.mutate()}
      onConnect={handleConnectDrive}
      onDownload={handleDownload}
      onOpenAccount={onOpenAccount}
    />
  );

  const datePickerSlot = datePickerOpen ? (
    <div className="sefirah-card mist-emerge rounded-2xl p-3 text-ink-parchment sm:p-4">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[11px] uppercase tracking-[0.16em] text-astral-gold">
          Jump to Date
        </span>
        <button
          type="button"
          onClick={() => setDatePickerOpen(false)}
          aria-label="Close date picker"
          className="crimson-pill flex h-10 w-10 items-center justify-center rounded-lg text-ink-silver"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="endeavor-calendar">
        <DayPicker
          mode="single"
          selected={parseLocalDate(selectedDate)}
          month={visibleMonth}
          onMonthChange={setVisibleMonth}
          onSelect={(day) => {
            if (!day) return;
            handleSelectDate(format(day, "yyyy-MM-dd"));
            setViewTab("day");
          }}
          modifiers={{ hasJournal: entryDateObjects }}
          modifiersClassNames={{ hasJournal: "rdp-has-journal" }}
        />
      </div>
      <div className="mt-2 flex items-center justify-center gap-2 text-[11px] text-ink-silver">
        <span className="inline-block h-2 w-2 rounded-full bg-astral-gold shadow-[0_0_6px_var(--color-astral-gold)]" />
        <span>Gold dot marks days with saved diary entries</span>
      </div>
    </div>
  ) : null;

  const shellProps: JournalShellProps = {
    prefs,
    focusMode,
    viewTab,
    selectedDate,
    todayDate,
    selectedDateFull: formatDayFull(selectedDate),
    recentDays,
    allEntries: entries,
    filteredEntries,
    currentEntry,
    currentSections,
    wordCount,
    dirtyCount,
    syncStatus: statusQuery.data,
    syncing: syncMutation.isPending,
    justSynced,
    writeMode,
    editorView,
    draftTitle,
    draftContent,
    appendText,
    justSaved,
    streamSearch,
    onlyBookmarked,
    nowTimeLabel: formatTimeInTimezone(timezone),
    datePickerOpen,
    syncBannerSlot,
    datePickerSlot,
    onOpenAppearance: () => setAppearanceOpen(true),
    onToggleMode: () =>
      updatePrefs({ mode: prefs.mode === "light" ? "dark" : "light" }),
    onToggleFocus: () => setFocusMode((prev) => !prev),
    onSelectViewTab: (tab) => {
      void flushPendingEdit();
      setViewTab(tab);
    },
    onSelectDate: handleSelectDate,
    onStepDate: handleStepDate,
    onToggleDatePicker: () => {
      setVisibleMonth(parseLocalDate(selectedDate));
      setDatePickerOpen((prev) => !prev);
    },
    onToggleBookmark: handleToggleBookmark,
    onSync: () => syncMutation.mutate(),
    onDownload: handleDownload,
    onSetWriteMode: (nextMode) => {
      void flushPendingEdit();
      setWriteMode(nextMode);
      setEditorView("write");
    },
    onSetEditorView: (nextView) => {
      if (nextView === "preview") void flushPendingEdit();
      setEditorView(nextView);
    },
    onTitleChange: handleTitleChange,
    onContentChange: handleContentChange,
    onAppendTextChange: setAppendText,
    onAppendSubmit: handleAppendSubmit,
    onFlushSave: () => void flushPendingEdit(),
    onRequestRewrite: () => setConfirmRewrite(true),
    onStreamSearchChange: setStreamSearch,
    onToggleOnlyBookmarked: () => setOnlyBookmarked((prev) => !prev),
  };

  const suspenseFallback = (
    <div className="sefirah-card flex min-h-[260px] items-center justify-center gap-3 rounded-3xl p-8 text-sm text-ink-silver">
      <CrimsonStar size={16} pulse />
      <span>Loading journal style...</span>
    </div>
  );

  return (
    <div className="relative">
      {loadingLocal ? (
        <div className="sefirah-card flex min-h-[260px] items-center justify-center gap-3 rounded-3xl p-8 text-sm text-ink-silver">
          <CrimsonStar size={16} pulse />
          <span>Opening your journal...</span>
        </div>
      ) : (
        <ThemeChunkErrorBoundary
          key={prefs.theme}
          theme={prefs.theme}
          onChunkError={handleThemeChunkError}
          fallback={
            <Suspense fallback={suspenseFallback}>
              <FallbackDefaultShell {...shellProps} />
            </Suspense>
          }
        >
          <Suspense fallback={suspenseFallback}>
            <ActiveShell {...shellProps} />
          </Suspense>
        </ThemeChunkErrorBoundary>
      )}

      <JournalAppearanceSheet
        open={appearanceOpen}
        prefs={prefs}
        onUpdate={updatePrefs}
        onClose={() => setAppearanceOpen(false)}
      />

      <ConfirmDialog
        open={confirmRewrite}
        title="Rewrite This Entry"
        description={`Clear the text for ${selectedDate} on this device so you can write a fresh entry? Your next sync will update Google Drive with the new version.`}
        confirmLabel="Rewrite Entry"
        onCancel={() => setConfirmRewrite(false)}
        onConfirm={() => void handleConfirmRewrite()}
      />
    </div>
  );
}
