import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { journalApi } from "../api";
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
import { listLocalEntries, type JournalEntry } from "../lib/journalDb";
import type { JournalStorageProvider } from "../types";

const REFOCUS_SYNC_COOLDOWN_MS = 2 * 60 * 1000;

interface UseJournalSyncParams {
  userId: number;
  storageProvider: JournalStorageProvider;
  storageProviderLabel: string;
  loadingLocal: boolean;
  autoSyncToken: number;
  flushPendingEdit: () => Promise<void>;
  reloadLocalEntries: () => Promise<JournalEntry[]>;
  setEntries: (entries: JournalEntry[]) => void;
}

/**
 * Encapsulates Journal storage status queries (Google Drive & GitHub),
 * OAuth/PAT connect mutations, pull-only mount/refocus auto-sync, and
 * selective manual day-sync picker triggering.
 */
export function useJournalSync({
  userId,
  storageProvider,
  storageProviderLabel,
  loadingLocal,
  autoSyncToken,
  flushPendingEdit,
  reloadLocalEntries,
  setEntries,
}: UseJournalSyncParams) {
  const queryClient = useQueryClient();
  const [hasSyncedThisSession, setHasSyncedThisSession] = useState(false);
  const [needsReconnect, setNeedsReconnect] = useState(false);
  const [justSynced, setJustSynced] = useState(false);
  const [syncPickerOpen, setSyncPickerOpen] = useState(false);

  const justSyncedTimerRef = useRef<number | null>(null);
  const lastAutoSyncRef = useRef<number>(0);
  const lastSyncAtRef = useRef<number>(0);
  const initialPullRequestedRef = useRef<string | null>(null);
  const syncRequestingRef = useRef(false);

  useEffect(() => {
    setHasSyncedThisSession(false);
    initialPullRequestedRef.current = null;
  }, [userId]);

  useEffect(() => {
    setHasSyncedThisSession(false);
    setNeedsReconnect(false);
    initialPullRequestedRef.current = null;
  }, [storageProvider]);

  useEffect(() => {
    return () => {
      if (justSyncedTimerRef.current !== null) {
        window.clearTimeout(justSyncedTimerRef.current);
      }
    };
  }, []);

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

  const isStorageConnected =
    storageProvider === "github"
      ? Boolean(githubStatusQuery.data?.authenticated) && !needsReconnect
      : Boolean(driveStatusQuery.data?.authenticated) && !needsReconnect;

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

  const { mutate: runSync, isPending: isSyncPending } = syncMutation;
  const isSyncPendingRef = useRef(isSyncPending);
  useEffect(() => {
    isSyncPendingRef.current = isSyncPending;
  }, [isSyncPending]);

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
      runSync({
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

  // Trigger pull-only refresh right after returning from Google Drive OAuth callback
  useEffect(() => {
    if (
      autoSyncToken > 0 &&
      autoSyncToken !== lastAutoSyncRef.current &&
      driveStatusQuery.data?.authenticated &&
      !isSyncPending
    ) {
      lastAutoSyncRef.current = autoSyncToken;
      setNeedsReconnect(false);
      runSync({
        uploadDates: "none",
        pullRemote: true,
        silent: false,
      });
    }
  }, [
    autoSyncToken,
    driveStatusQuery.data?.authenticated,
    isSyncPending,
    runSync,
  ]);

  // Multi-device pull-only auto-refresh on mount (and when switching storage providers)
  useEffect(() => {
    const pullKey = `${userId}:${storageProvider}`;
    if (
      loadingLocal ||
      !isStorageConnected ||
      hasSyncedThisSession ||
      isSyncPending ||
      initialPullRequestedRef.current === pullKey
    ) {
      return;
    }
    initialPullRequestedRef.current = pullKey;
    runSync({
      uploadDates: "none",
      pullRemote: true,
      silent: true,
    });
  }, [
    hasSyncedThisSession,
    isStorageConnected,
    isSyncPending,
    loadingLocal,
    runSync,
    storageProvider,
    userId,
  ]);

  // Background pull-only auto-refresh on tab refocus / app resume after 2-minute cooldown
  useEffect(() => {
    const maybeRefocusSync = () => {
      if (document.visibilityState === "hidden") return;
      if (!isStorageConnected || isSyncPendingRef.current) return;
      if (Date.now() - lastSyncAtRef.current < REFOCUS_SYNC_COOLDOWN_MS) return;
      runSync({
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
  }, [isStorageConnected, runSync]);

  const handleRequestSync = useCallback(async () => {
    if (syncRequestingRef.current || isSyncPending) return;
    syncRequestingRef.current = true;
    try {
      await flushPendingEdit();
      const latest = await listLocalEntries(userId);
      setEntries(latest);
      const unsynced = latest.filter((entry) => entry.dirty);
      if (unsynced.length === 0) {
        runSync({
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
  }, [flushPendingEdit, isSyncPending, runSync, setEntries, userId]);

  const handleConnectDrive = useCallback(() => {
    const status = driveStatusQuery.data;
    if (status?.auth_mode === "web" && status.auth_start_url) {
      void flushPendingEdit().finally(() => {
        window.location.assign(status.auth_start_url!);
      });
      return;
    }
    connectDriveMutation.mutate();
  }, [connectDriveMutation, driveStatusQuery.data, flushPendingEdit]);

  const handleConfirmSyncPicker = useCallback(
    (selectedDates: string[], pullRemote: boolean) => {
      setSyncPickerOpen(false);
      runSync({
        uploadDates: selectedDates.length > 0 ? selectedDates : "none",
        pullRemote,
        silent: false,
      });
    },
    [runSync]
  );

  return {
    driveStatus: driveStatusQuery.data,
    driveStatusLoading: driveStatusQuery.isLoading,
    githubStatus: githubStatusQuery.data,
    githubStatusLoading: githubStatusQuery.isLoading,
    isStorageConnected,
    hasSyncedThisSession,
    needsReconnect,
    justSynced,
    syncing: isSyncPending,
    connecting:
      connectDriveMutation.isPending || connectGitHubMutation.isPending,
    syncPickerOpen,
    setSyncPickerOpen,
    handleRequestSync,
    handleConnectDrive,
    handleConnectGitHub: async (payload: {
      token: string;
      owner?: string;
      repo?: string;
      branch?: string;
    }) => {
      await connectGitHubMutation.mutateAsync(payload);
    },
    handleConfirmSyncPicker,
  };
}
