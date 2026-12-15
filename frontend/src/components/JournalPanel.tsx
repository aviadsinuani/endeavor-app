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
import "react-day-picker/style.css";
import "../styles/journal-base.css";
import { addDays, format, parseISO, subDays } from "date-fns";
import { toast } from "sonner";
import { X } from "lucide-react";
import { calendarApi, journalApi, todosApi } from "../api";
import { useJournalPreferences } from "../hooks/useJournalPreferences";
import {
  downloadEntryAsMarkdown,
  listLocalEntries,
  updateLocalEntry,
  type JournalEntry,
} from "../lib/journalDb";
import {
  DriveReconnectRequiredError,
  syncJournalWithDrive,
  type JournalSyncOptions,
} from "../lib/googleDriveJournal";
import {
  GitHubReconnectRequiredError,
  clearGitHubAccessToken,
  syncJournalWithGitHub,
} from "../lib/githubJournal";
import {
  JOURNAL_LOCAL_UPDATED_EVENT,
  appendDiaryBlockBeforeActivityLog,
  isCalendarEventEnded,
  syncFinishedActivityToDayEntry,
} from "../lib/journalActivityLog";
import type {
  JournalPreferences,
  JournalStorageProvider,
  JournalTheme,
} from "../types";
import { ConfirmDialog } from "./ui/ConfirmDialog";
import { CrimsonStar } from "./ui/CrimsonStar";
import { JournalAppearanceSheet } from "./journal/JournalAppearanceSheet";
import { JournalDayActivity } from "./journal/JournalDayActivity";
import { JournalSyncBanner } from "./journal/JournalSyncBanner";
import { JournalSyncPickerModal } from "./journal/JournalSyncPickerModal";
import {
  countDiaryNotes,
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

const REFOCUS_SYNC_COOLDOWN_MS = 2 * 60 * 1000;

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
 * Owns IndexedDB vault, offline outbox, direct Google Drive & GitHub sync,
 * multi-device auto-pull, live Day Activity + permanent Markdown activity logging,
 * Append/Edit/Rewrite, Focus Mode, bookmarking, and per-user appearance preferences.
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

  const storageProvider: JournalStorageProvider =
    prefs.storage_provider ?? "google_drive";
  const storageProviderLabel =
    storageProvider === "github" ? "GitHub" : "Google Drive";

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
  const [hasSyncedThisSession, setHasSyncedThisSession] = useState(false);

  const [viewTab, setViewTab] = useState<JournalViewTab>("stream");
  const [focusMode, setFocusMode] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [syncPickerOpen, setSyncPickerOpen] = useState(false);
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
    content: string | null;
  } | null>(null);
  const lastAutoSyncRef = useRef<number>(0);
  const lastSyncAtRef = useRef<number>(0);
  const initialPullRequestedRef = useRef<string | null>(null);
  const syncRequestingRef = useRef(false);

  const entriesByDate = useMemo(
    () => new Map(entries.map((entry) => [entry.date, entry])),
    [entries]
  );

  const currentEntry = entriesByDate.get(selectedDate) ?? null;
  const dirtyEntries = useMemo(
    () => entries.filter((entry) => entry.dirty),
    [entries]
  );
  const dirtyCount = dirtyEntries.length;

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
      const sectionCount = entry ? countDiaryNotes(entry.content) : 0;
      list.push({
        date: dateStr,
        shortLabel: formatDayShort(dateStr),
        fullLabel: formatDayFull(dateStr),
        hasEntry: Boolean(entry && entry.content.trim().length > 0),
        sectionCount,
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
    setHasSyncedThisSession(false);
    initialPullRequestedRef.current = null;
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

  // Reset initial-pull tracking when switching storage providers
  useEffect(() => {
    setHasSyncedThisSession(false);
    setNeedsReconnect(false);
    initialPullRequestedRef.current = null;
  }, [storageProvider]);

  // Reload if another panel (e.g., TodoPanel) logged a completed task into IndexedDB
  useEffect(() => {
    const onLocalUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ userId?: number }>).detail;
      if (detail?.userId === userId) {
        void reloadLocalEntries();
      }
    };
    window.addEventListener(JOURNAL_LOCAL_UPDATED_EVENT, onLocalUpdated);
    return () =>
      window.removeEventListener(JOURNAL_LOCAL_UPDATED_EVENT, onLocalUpdated);
  }, [reloadLocalEntries, userId]);

  useEffect(() => {
    if (pendingDraftRef.current?.date === selectedDate) return;
    setDraftTitle(currentEntry?.title ?? "");
    setDraftContent(currentEntry?.content ?? "");
  }, [selectedDate, currentEntry?.title, currentEntry?.content]);

  const persistEntry = useCallback(
    async (
      date: string,
      title: string,
      content: string | null | ((existingContent: string) => string),
      bookmarkedOverride?: boolean
    ) => {
      const next = await updateLocalEntry(userId, date, (existing) => {
        const prevContent = existing?.content ?? "";
        const nextContent =
          typeof content === "function"
            ? content(prevContent)
            : content === null
              ? prevContent
              : content;
        return {
          date,
          title: title.trim(),
          content: nextContent,
          updatedAt: new Date().toISOString(),
          bookmarked:
            bookmarkedOverride !== undefined
              ? bookmarkedOverride
              : existing?.bookmarked ?? false,
          loggedActivityIds: existing?.loggedActivityIds,
          driveFileId: existing?.driveFileId,
          driveModifiedTime: existing?.driveModifiedTime,
          githubSha: existing?.githubSha,
          dirty: true,
        };
      });
      if (!next) return null;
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

  const driveStatusQuery = useQuery({
    queryKey: ["journal", "status"],
    queryFn: ({ signal }) => journalApi.getStatus(signal),
    staleTime: 30_000,
  });

  const githubStatusQuery = useQuery({
    queryKey: ["journal", "github", "status"],
    queryFn: ({ signal }) => journalApi.getGitHubStatus(signal),
    staleTime: 30_000,
  });

  const calStatusQuery = useQuery({
    queryKey: ["calendar", "status"],
    queryFn: ({ signal }) => calendarApi.getStatus(signal),
    staleTime: 60_000,
  });

  const todoActivityQuery = useQuery({
    queryKey: ["todos", "activity", selectedDate],
    queryFn: ({ signal }) => todosApi.getActivity(selectedDate, signal),
    staleTime: 20_000,
  });

  const calendarDayQuery = useQuery({
    queryKey: ["calendar", "day", selectedDate],
    queryFn: ({ signal }) => calendarApi.listEventsForDate(selectedDate, signal),
    enabled: Boolean(calStatusQuery.data?.authenticated),
    staleTime: 60_000,
  });

  // Automatically log newly finished tasks & ended calendar events permanently into the day's .md entry
  useEffect(() => {
    if (loadingLocal) return;
    const completedTasks = todoActivityQuery.data?.completed ?? [];
    const calendarEvents = calStatusQuery.data?.authenticated
      ? (calendarDayQuery.data ?? [])
      : [];
    if (completedTasks.length === 0 && calendarEvents.length === 0) return;

    let cancelled = false;
    void syncFinishedActivityToDayEntry(
      userId,
      timezone,
      selectedDate,
      todayDate,
      completedTasks,
      calendarEvents
    )
      .then((updated) => {
        if (cancelled || !updated) return;
        void reloadLocalEntries();
      })
      .catch((err) => {
        console.error("Failed to sync finished day activity into journal:", err);
      });

    return () => {
      cancelled = true;
    };
  }, [
    calStatusQuery.data?.authenticated,
    calendarDayQuery.data,
    loadingLocal,
    reloadLocalEntries,
    selectedDate,
    timezone,
    todayDate,
    todoActivityQuery.data,
    userId,
  ]);

  const isStorageConnected =
    storageProvider === "github"
      ? Boolean(githubStatusQuery.data?.authenticated) && !needsReconnect
      : Boolean(driveStatusQuery.data?.authenticated) && !needsReconnect;

  const connectDriveMutation = useMutation({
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

  const connectGitHubMutation = useMutation({
    mutationFn: (payload: {
      token: string;
      owner?: string;
      repo?: string;
      branch?: string;
    }) => journalApi.connectGitHub(payload),
    onSuccess: async (nextStatus) => {
      clearGitHubAccessToken();
      setNeedsReconnect(false);
      queryClient.setQueryData(["journal", "github", "status"], nextStatus);
      await queryClient.invalidateQueries({ queryKey: ["journal", "github"] });
      toast.success(
        `GitHub connected (${nextStatus.owner}/${nextStatus.repo}).`
      );
      syncMutation.mutate({
        uploadDates: "none",
        pullRemote: true,
        silent: false,
      });
    },
    onError: (err) => {
      toast.error(
        err instanceof Error ? err.message : "Could not connect GitHub."
      );
    },
  });

  const syncMutation = useMutation({
    mutationFn: async (opts?: JournalSyncOptions & { silent?: boolean }) => {
      const syncOptions: JournalSyncOptions = {
        uploadDates: opts?.uploadDates ?? "all",
        pullRemote: opts?.pullRemote ?? true,
      };
      const pullOnly =
        syncOptions.uploadDates === "none" ||
        (Array.isArray(syncOptions.uploadDates) &&
          syncOptions.uploadDates.length === 0);
      if (!pullOnly) {
        await flushPendingEdit();
      }
      const result =
        storageProvider === "github"
          ? await syncJournalWithGitHub(userId, syncOptions)
          : await syncJournalWithDrive(userId, syncOptions);
      return { result, silent: Boolean(opts?.silent), pullOnly };
    },
    onSuccess: async ({ result, silent, pullOnly }) => {
      setNeedsReconnect(false);
      setHasSyncedThisSession(true);
      lastSyncAtRef.current = Date.now();
      const loadedEntries = await reloadLocalEntries();
      const hasRemainingDirty = loadedEntries.some((entry) => entry.dirty);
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
        if (!silent) {
          toast.success(
            pullOnly && hasRemainingDirty
              ? `No new updates on ${storageProviderLabel}.`
              : `Journal is up to date with ${storageProviderLabel}.`
          );
        }
      } else {
        const parts: string[] = [];
        if (result.uploaded > 0) parts.push(`${result.uploaded} uploaded`);
        if (result.downloaded > 0)
          parts.push(`${result.downloaded} downloaded`);
        toast.success(`Synced with ${storageProviderLabel} (${parts.join(", ")}).`);
      }
    },
    onError: (err, vars) => {
      setHasSyncedThisSession(true);
      if (
        err instanceof DriveReconnectRequiredError ||
        err instanceof GitHubReconnectRequiredError
      ) {
        setNeedsReconnect(true);
        toast.error(
          `${storageProviderLabel} session expired. Your drafts are safe — reconnect to sync.`
        );
        return;
      }
      if (!vars?.silent) {
        toast.error(
          err instanceof Error
            ? err.message
            : `Failed to sync journal with ${storageProviderLabel}.`
        );
      }
    },
  });

  // Trigger pull-only refresh right after returning from Google Drive OAuth callback
  useEffect(() => {
    if (
      autoSyncToken > 0 &&
      autoSyncToken !== lastAutoSyncRef.current &&
      driveStatusQuery.data?.authenticated &&
      !syncMutation.isPending
    ) {
      lastAutoSyncRef.current = autoSyncToken;
      setNeedsReconnect(false);
      syncMutation.mutate({
        uploadDates: "none",
        pullRemote: true,
        silent: false,
      });
    }
  }, [autoSyncToken, driveStatusQuery.data?.authenticated, syncMutation]);

  // Multi-device pull-only auto-refresh on mount (and when switching storage providers)
  useEffect(() => {
    const pullKey = `${userId}:${storageProvider}`;
    if (
      loadingLocal ||
      !isStorageConnected ||
      hasSyncedThisSession ||
      syncMutation.isPending ||
      initialPullRequestedRef.current === pullKey
    ) {
      return;
    }
    initialPullRequestedRef.current = pullKey;
    syncMutation.mutate({
      uploadDates: "none",
      pullRemote: true,
      silent: true,
    });
  }, [
    hasSyncedThisSession,
    isStorageConnected,
    loadingLocal,
    storageProvider,
    syncMutation,
    userId,
  ]);

  // Background pull-only auto-refresh on tab refocus / app resume after 2-minute cooldown
  useEffect(() => {
    const maybeRefocusSync = () => {
      if (document.visibilityState === "hidden") return;
      if (!isStorageConnected || syncMutation.isPending) return;
      if (Date.now() - lastSyncAtRef.current < REFOCUS_SYNC_COOLDOWN_MS) return;
      syncMutation.mutate({
        uploadDates: "none",
        pullRemote: true,
        silent: true,
      });
    };
    window.addEventListener("focus", maybeRefocusSync);
    document.addEventListener("visibilitychange", maybeRefocusSync);
    return () => {
      window.removeEventListener("focus", maybeRefocusSync);
      document.removeEventListener("visibilitychange", maybeRefocusSync);
    };
  }, [isStorageConnected, syncMutation]);

  async function handleRequestSync() {
    if (syncRequestingRef.current || syncMutation.isPending) return;
    syncRequestingRef.current = true;
    try {
      await flushPendingEdit();
      const latest = await listLocalEntries(userId);
      setEntries(latest);
      const unsynced = latest.filter((entry) => entry.dirty);
      if (unsynced.length === 0) {
        syncMutation.mutate({
          uploadDates: "none",
          pullRemote: true,
          silent: false,
        });
        return;
      }
      setSyncPickerOpen(true);
    } finally {
      syncRequestingRef.current = false;
    }
  }

  function handleWriteToday() {
    void flushPendingEdit();
    setSelectedDate(todayDate);
    setVisibleMonth(parseLocalDate(todayDate));
    setAppendText("");
    setWriteMode("append");
    setEditorView("write");
    setViewTab("day");
    setDatePickerOpen(false);
  }

  function handleConnectDrive() {
    const status = driveStatusQuery.data;
    if (status?.auth_mode === "web" && status.auth_start_url) {
      void flushPendingEdit().finally(() => {
        window.location.assign(status.auth_start_url!);
      });
      return;
    }
    connectDriveMutation.mutate();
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

  function scheduleDraftSave(nextTitle: string, nextContent: string | null) {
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
    scheduleDraftSave(nextTitle, writeMode === "edit" ? draftContent : null);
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

    void persistEntry(
      selectedDate,
      draftTitle || currentEntry?.title || "",
      (existingBody) => appendDiaryBlockBeforeActivityLog(existingBody, block)
    ).then((saved) => {
      if (saved) setDraftContent(saved.content);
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
        writeMode === "edit" ? draftContent : null,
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

  const initialSyncing =
    isStorageConnected && !hasSyncedThisSession && entries.length === 0;

  // Live pending items for selectedDate (strictly excluding finished / logged items)
  const loggedIdsSet = useMemo(
    () => new Set(currentEntry?.loggedActivityIds ?? []),
    [currentEntry?.loggedActivityIds]
  );

  const pendingTasks = useMemo(
    () =>
      (todoActivityQuery.data?.created ?? []).filter(
        (task) => !task.is_completed && !loggedIdsSet.has(`task:${task.id}`)
      ),
    [loggedIdsSet, todoActivityQuery.data?.created]
  );

  const upcomingEvents = useMemo(() => {
    if (!calStatusQuery.data?.authenticated) return [];
    const nowMs = Date.now();
    return (calendarDayQuery.data ?? []).filter(
      (ev) =>
        !isCalendarEventEnded(ev, selectedDate, todayDate, nowMs) &&
        !loggedIdsSet.has(`cal:${ev.id}`)
    );
  }, [
    calStatusQuery.data?.authenticated,
    calendarDayQuery.data,
    loggedIdsSet,
    selectedDate,
    todayDate,
  ]);

  const handleThemeChunkError = useCallback((failedTheme: JournalTheme) => {
    THEME_SHELLS[failedTheme]?.reset();
    toast.error("Connect to the internet once to load this style.");
  }, []);

  const syncBannerSlot = (
    <JournalSyncBanner
      storageProvider={storageProvider}
      driveStatus={driveStatusQuery.data}
      driveStatusLoading={driveStatusQuery.isLoading}
      githubStatus={githubStatusQuery.data}
      githubStatusLoading={githubStatusQuery.isLoading}
      connecting={
        connectDriveMutation.isPending || connectGitHubMutation.isPending
      }
      needsReconnect={needsReconnect}
      onConnectDrive={handleConnectDrive}
      onConnectGitHub={async (payload) => {
        await connectGitHubMutation.mutateAsync(payload);
      }}
      onSwitchProvider={(nextProvider) =>
        updatePrefs({ storage_provider: nextProvider })
      }
      onOpenAccount={onOpenAccount}
    />
  );

  const dayActivitySlot = (
    <JournalDayActivity
      timezone={timezone}
      pendingTasks={pendingTasks}
      upcomingEvents={upcomingEvents}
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
    isStorageConnected,
    storageProviderLabel,
    initialSyncing,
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
    dayActivitySlot,
    onOpenAppearance: () => setAppearanceOpen(true),
    onToggleMode: () =>
      updatePrefs({ mode: prefs.mode === "light" ? "dark" : "light" }),
    onToggleFocus: () => setFocusMode((prev) => !prev),
    onSelectViewTab: (tab) => {
      void flushPendingEdit();
      setViewTab(tab);
    },
    onWriteToday: handleWriteToday,
    onSelectDate: handleSelectDate,
    onStepDate: handleStepDate,
    onToggleDatePicker: () => {
      setVisibleMonth(parseLocalDate(selectedDate));
      setDatePickerOpen((prev) => !prev);
    },
    onToggleBookmark: handleToggleBookmark,
    onSync: () => void handleRequestSync(),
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

      <JournalSyncPickerModal
        open={syncPickerOpen}
        providerLabel={storageProviderLabel}
        dirtyEntries={dirtyEntries}
        syncing={syncMutation.isPending}
        onCancel={() => setSyncPickerOpen(false)}
        onConfirm={(selectedDates, pullRemote) => {
          setSyncPickerOpen(false);
          syncMutation.mutate({
            uploadDates: selectedDates.length > 0 ? selectedDates : "none",
            pullRemote,
            silent: false,
          });
        }}
      />

      <ConfirmDialog
        open={confirmRewrite}
        title="Rewrite This Entry"
        description={`Clear the text for ${selectedDate} on this device so you can write a fresh entry? Your next sync will update ${storageProviderLabel} with the new version.`}
        confirmLabel="Rewrite Entry"
        onCancel={() => setConfirmRewrite(false)}
        onConfirm={() => void handleConfirmRewrite()}
      />
    </div>
  );
}
