import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  BookOpen,
  CalendarDays,
  GitBranch,
  Link2,
  RefreshCw,
  Sparkles,
  Unlink,
} from "lucide-react";
import { accountApi, calendarApi, journalApi } from "../../api";
import { patchLocalJournalPrefs } from "../../hooks/useJournalPreferences";
import { clearJournalToken } from "../../lib/journalTokenCache";
import { clearCachedFolderId } from "../../lib/journalDb";
import type { JournalStorageProvider, User } from "../../types";
import { GitHubConnectForm } from "../journal/GitHubConnectForm";
import { ConfirmDialog } from "../ui/ConfirmDialog";

interface IntegrationsCardProps {
  user: User;
  onUserUpdated: (user: User) => void;
}

export function IntegrationsCard({
  user,
  onUserUpdated,
}: IntegrationsCardProps) {
  const userId = user.id;
  const queryClient = useQueryClient();
  const [confirmDisconnectCal, setConfirmDisconnectCal] = useState(false);
  const [confirmDisconnectDrive, setConfirmDisconnectDrive] = useState(false);
  const [confirmDisconnectGitHub, setConfirmDisconnectGitHub] = useState(false);

  const [showGitHubForm, setShowGitHubForm] = useState(false);

  const activeProvider: JournalStorageProvider =
    user.journal_prefs?.storage_provider ?? "google_drive";

  const calStatusQuery = useQuery({
    queryKey: ["calendar", "status"],
    queryFn: ({ signal }) => calendarApi.getStatus(signal),
    staleTime: 30_000,
  });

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

  const switchProviderMutation = useMutation({
    mutationFn: (provider: JournalStorageProvider) =>
      accountApi.updatePreferences({ storage_provider: provider }),
    onSuccess: (updatedUser, provider) => {
      onUserUpdated(updatedUser);
      patchLocalJournalPrefs(
        userId,
        updatedUser.journal_prefs ?? { storage_provider: provider }
      );
      toast.success(
        `Journal storage switched to ${provider === "github" ? "GitHub" : "Google Drive"}.`
      );
    },
    onError: (err) => {
      toast.error(
        err instanceof Error
          ? err.message
          : "Could not switch journal storage provider"
      );
    },
  });

  const connectCalMutation = useMutation({
    mutationFn: () => calendarApi.authenticate(),
    onSuccess: async (next) => {
      queryClient.setQueryData(["calendar", "status"], next);
      await queryClient.invalidateQueries({ queryKey: ["calendar"] });
      toast.success("Google Calendar connected.");
    },
    onError: (err) => {
      toast.error(
        err instanceof Error
          ? err.message
          : "Google Calendar authorization failed"
      );
    },
  });

  const disconnectCalMutation = useMutation({
    mutationFn: () => calendarApi.disconnect(),
    onSuccess: async (next) => {
      setConfirmDisconnectCal(false);
      queryClient.setQueryData(["calendar", "status"], next);
      await queryClient.invalidateQueries({ queryKey: ["calendar"] });
      toast.success("Google Calendar disconnected.");
    },
    onError: (err) => {
      toast.error(
        err instanceof Error ? err.message : "Failed to disconnect calendar"
      );
    },
  });

  const connectDriveMutation = useMutation({
    mutationFn: () => journalApi.authenticate(),
    onSuccess: async (next) => {
      queryClient.setQueryData(["journal", "status"], next);
      await queryClient.invalidateQueries({ queryKey: ["journal"] });
      toast.success("Google Drive connected for Journal.");
    },
    onError: (err) => {
      toast.error(
        err instanceof Error
          ? err.message
          : "Google Drive authorization failed"
      );
    },
  });

  const disconnectDriveMutation = useMutation({
    mutationFn: () => journalApi.disconnect(),
    onSuccess: async (next) => {
      setConfirmDisconnectDrive(false);
      clearJournalToken("google_drive");
      await clearCachedFolderId(userId);
      queryClient.setQueryData(["journal", "status"], next);
      await queryClient.invalidateQueries({ queryKey: ["journal"] });
      toast.success(
        "Google Drive disconnected. Local drafts remain on this device."
      );
    },
    onError: (err) => {
      toast.error(
        err instanceof Error ? err.message : "Failed to disconnect Google Drive"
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
    onSuccess: async (next) => {
      clearJournalToken("github");
      setShowGitHubForm(false);
      queryClient.setQueryData(["journal", "github", "status"], next);
      await queryClient.invalidateQueries({ queryKey: ["journal", "github"] });
      toast.success(`GitHub connected (${next.owner}/${next.repo}).`);
    },
    onError: (err) => {
      toast.error(
        err instanceof Error ? err.message : "Failed to connect GitHub"
      );
    },
  });

  const disconnectGitHubMutation = useMutation({
    mutationFn: () => journalApi.disconnectGitHub(),
    onSuccess: async (next) => {
      setConfirmDisconnectGitHub(false);
      clearJournalToken("github");
      queryClient.setQueryData(["journal", "github", "status"], next);
      await queryClient.invalidateQueries({ queryKey: ["journal", "github"] });
      toast.success("GitHub disconnected. Local drafts remain on this device.");
    },
    onError: (err) => {
      toast.error(
        err instanceof Error ? err.message : "Failed to disconnect GitHub"
      );
    },
  });

  const calStatus = calStatusQuery.data;
  const driveStatus = driveStatusQuery.data;
  const githubStatus = githubStatusQuery.data;
  const calBusy =
    connectCalMutation.isPending || disconnectCalMutation.isPending;
  const driveBusy =
    connectDriveMutation.isPending || disconnectDriveMutation.isPending;
  const githubBusy =
    connectGitHubMutation.isPending || disconnectGitHubMutation.isPending;
  const anyRefreshing =
    calStatusQuery.isFetching ||
    driveStatusQuery.isFetching ||
    githubStatusQuery.isFetching;

  function handleConnectCalendar() {
    if (calStatus?.auth_mode === "web" && calStatus.auth_start_url) {
      window.location.assign(calStatus.auth_start_url);
      return;
    }
    connectCalMutation.mutate();
  }

  function handleConnectDrive() {
    if (driveStatus?.auth_mode === "web" && driveStatus.auth_start_url) {
      window.location.assign(driveStatus.auth_start_url);
      return;
    }
    connectDriveMutation.mutate();
  }

  return (
    <div className="sefirah-card flex flex-col gap-4 rounded-2xl p-5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-crimson-flare" />
          <h3 className="font-mystic text-sm font-semibold text-ink-parchment">
            Connected Integrations
          </h3>
        </div>
        <button
          type="button"
          onClick={() => {
            void queryClient.invalidateQueries({
              queryKey: ["calendar", "status"],
            });
            void queryClient.invalidateQueries({
              queryKey: ["journal", "status"],
            });
            void queryClient.invalidateQueries({
              queryKey: ["journal", "github", "status"],
            });
          }}
          disabled={anyRefreshing}
          aria-label="Refresh integrations"
          className="crimson-pill flex h-11 w-11 items-center justify-center rounded-xl text-crimson-flare"
        >
          <RefreshCw
            className={`h-4 w-4 ${anyRefreshing ? "animate-spin" : ""}`}
          />
        </button>
      </div>

      {calStatusQuery.error instanceof Error && (
        <div className="rounded-xl border border-crimson-flare/50 bg-crimson-deep/65 px-3.5 py-2 text-xs text-ink-parchment">
          {calStatusQuery.error.message}
        </div>
      )}

      {driveStatusQuery.error instanceof Error && (
        <div className="rounded-xl border border-crimson-flare/50 bg-crimson-deep/65 px-3.5 py-2 text-xs text-ink-parchment">
          {driveStatusQuery.error.message}
        </div>
      )}

      {githubStatusQuery.error instanceof Error && (
        <div className="rounded-xl border border-crimson-flare/50 bg-crimson-deep/65 px-3.5 py-2 text-xs text-ink-parchment">
          {githubStatusQuery.error.message}
        </div>
      )}

      {/* Active Journal Storage Provider Switcher */}
      <div className="flex flex-col justify-between gap-3 rounded-2xl border border-astral-gold/25 bg-fog-abyss/65 p-4 sm:flex-row sm:items-center">
        <div>
          <p className="text-sm font-medium text-ink-parchment">
            Active Journal Storage
          </p>
          <p className="mt-0.5 text-xs text-ink-silver">
            Choose where your browser syncs private{" "}
            <code className="text-ink-parchment">.md</code> diary files.
          </p>
        </div>
        <div className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-ink-silver/15 bg-fog-slate/80 p-1">
          <button
            type="button"
            disabled={switchProviderMutation.isPending}
            onClick={() => {
              if (activeProvider !== "google_drive") {
                switchProviderMutation.mutate("google_drive");
              }
            }}
            className={`min-h-10 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              activeProvider === "google_drive"
                ? "crimson-pill-active"
                : "text-ink-silver hover:text-ink-parchment"
            }`}
          >
            Google Drive
          </button>
          <button
            type="button"
            disabled={switchProviderMutation.isPending}
            onClick={() => {
              if (activeProvider !== "github") {
                switchProviderMutation.mutate("github");
              }
            }}
            className={`min-h-10 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              activeProvider === "github"
                ? "crimson-pill-active"
                : "text-ink-silver hover:text-ink-parchment"
            }`}
          >
            GitHub
          </button>
        </div>
      </div>

      {/* Google Calendar */}
      <div className="flex flex-col justify-between gap-4 rounded-2xl border border-ink-silver/15 bg-fog-abyss/65 p-4 sm:flex-row sm:items-center">
        <div className="flex min-w-0 items-start gap-3">
          <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-ink-silver/20 bg-fog-slate">
            <CalendarDays className="h-4 w-4 text-crimson-flare" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-medium text-ink-parchment">
                Google Calendar
              </p>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                  calStatus?.authenticated
                    ? "border border-spirit-sage/50 bg-spirit-sage/15 text-spirit-sage"
                    : "border border-ink-ash/40 bg-fog-slate text-ink-ash"
                }`}
              >
                {calStatus?.authenticated ? "Connected" : "Not Connected"}
              </span>
            </div>
            <p className="mt-1 text-xs text-ink-silver">
              {calStatus?.authenticated
                ? calStatus.account_email
                  ? `Synced with ${calStatus.account_email}`
                  : "Synced with your primary Google Calendar."
                : calStatus?.message ?? "Checking status..."}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {calStatus?.authenticated ? (
            <>
              <button
                type="button"
                onClick={handleConnectCalendar}
                disabled={calBusy}
                className="crimson-pill inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs"
              >
                <RefreshCw className="h-3.5 w-3.5 text-crimson-flare" />
                Reconnect
              </button>
              <button
                type="button"
                onClick={() => setConfirmDisconnectCal(true)}
                disabled={calBusy}
                className="crimson-pill inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs text-crimson-flare hover:text-ink-parchment"
              >
                <Unlink className="h-3.5 w-3.5" />
                Disconnect
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={handleConnectCalendar}
              disabled={calBusy || !calStatus?.configured}
              className="crimson-btn inline-flex min-h-11 items-center gap-1.5 rounded-xl px-4 py-2 text-xs"
            >
              <Link2 className="h-3.5 w-3.5" />
              {calBusy ? "Connecting..." : "Connect Google Calendar"}
            </button>
          )}
        </div>
      </div>

      {/* Google Drive (Journal) */}
      <div className="flex flex-col justify-between gap-4 rounded-2xl border border-ink-silver/15 bg-fog-abyss/65 p-4 sm:flex-row sm:items-center">
        <div className="flex min-w-0 items-start gap-3">
          <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-astral-gold/25 bg-fog-slate">
            <BookOpen className="h-4 w-4 text-astral-gold" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-medium text-ink-parchment">
                Google Drive (Journal)
              </p>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                  driveStatus?.authenticated
                    ? "border border-spirit-sage/50 bg-spirit-sage/15 text-spirit-sage"
                    : "border border-ink-ash/40 bg-fog-slate text-ink-ash"
                }`}
              >
                {driveStatus?.authenticated ? "Connected" : "Not Connected"}
              </span>
              {activeProvider === "google_drive" && (
                <span className="rounded-full border border-astral-gold/40 bg-astral-gold/10 px-2 py-0.5 text-[10px] font-medium text-astral-gold">
                  Active
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-ink-silver">
              {driveStatus?.authenticated
                ? driveStatus.account_email
                  ? `Direct browser sync with ${driveStatus.account_email} (Endeavor Journal folder)`
                  : "Direct browser sync enabled for your Endeavor Journal folder."
                : driveStatus?.message ?? "Checking status..."}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {driveStatus?.authenticated ? (
            <>
              <button
                type="button"
                onClick={handleConnectDrive}
                disabled={driveBusy}
                className="crimson-pill inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs"
              >
                <RefreshCw className="h-3.5 w-3.5 text-astral-gold" />
                Reconnect
              </button>
              <button
                type="button"
                onClick={() => setConfirmDisconnectDrive(true)}
                disabled={driveBusy}
                className="crimson-pill inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs text-crimson-flare hover:text-ink-parchment"
              >
                <Unlink className="h-3.5 w-3.5" />
                Disconnect
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={handleConnectDrive}
              disabled={driveBusy || !driveStatus?.configured}
              className="crimson-btn inline-flex min-h-11 items-center gap-1.5 rounded-xl px-4 py-2 text-xs"
            >
              <Link2 className="h-3.5 w-3.5" />
              {driveBusy ? "Connecting..." : "Connect Google Drive"}
            </button>
          )}
        </div>
      </div>

      {/* GitHub Repository (Journal) */}
      <div className="flex flex-col gap-4 rounded-2xl border border-ink-silver/15 bg-fog-abyss/65 p-4">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="flex min-w-0 items-start gap-3">
            <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-spirit-sage/30 bg-fog-slate">
              <GitBranch className="h-4 w-4 text-spirit-sage" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-medium text-ink-parchment">
                  GitHub Repository (Journal)
                </p>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                    githubStatus?.authenticated
                      ? "border border-spirit-sage/50 bg-spirit-sage/15 text-spirit-sage"
                      : "border border-ink-ash/40 bg-fog-slate text-ink-ash"
                  }`}
                >
                  {githubStatus?.authenticated ? "Connected" : "Not Connected"}
                </span>
                {activeProvider === "github" && (
                  <span className="rounded-full border border-astral-gold/40 bg-astral-gold/10 px-2 py-0.5 text-[10px] font-medium text-astral-gold">
                    Active
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-ink-silver">
                {githubStatus?.authenticated
                  ? `Direct browser sync with ${githubStatus.owner}/${githubStatus.repo} (${githubStatus.branch})`
                  : "Store journal/YYYY-MM-DD.md in your own private GitHub repo using a Fine-Grained PAT (Contents: Read & write)."}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {githubStatus?.authenticated ? (
              <>
                <button
                  type="button"
                  onClick={() => setShowGitHubForm((prev) => !prev)}
                  disabled={githubBusy}
                  className="crimson-pill inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs"
                >
                  <RefreshCw className="h-3.5 w-3.5 text-spirit-sage" />
                  Update Token
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDisconnectGitHub(true)}
                  disabled={githubBusy}
                  className="crimson-pill inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs text-crimson-flare hover:text-ink-parchment"
                >
                  <Unlink className="h-3.5 w-3.5" />
                  Disconnect
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setShowGitHubForm((prev) => !prev)}
                disabled={githubBusy}
                className="crimson-btn inline-flex min-h-11 items-center gap-1.5 rounded-xl px-4 py-2 text-xs"
              >
                <Link2 className="h-3.5 w-3.5" />
                {showGitHubForm ? "Close Form" : "Connect GitHub"}
              </button>
            )}
          </div>
        </div>

        {showGitHubForm && (
          <GitHubConnectForm
            initialOwner={githubStatus?.owner}
            initialRepo={githubStatus?.repo}
            initialBranch={githubStatus?.branch}
            submitting={githubBusy}
            showHelpText
            onSubmit={async (payload) => {
              await connectGitHubMutation.mutateAsync(payload);
            }}
          />
        )}
      </div>

      <ConfirmDialog
        open={confirmDisconnectCal}
        title="Disconnect Google Calendar"
        description="Disconnect Google Calendar from your Endeavor account and revoke the stored token?"
        confirmLabel="Disconnect"
        loading={disconnectCalMutation.isPending}
        onCancel={() => setConfirmDisconnectCal(false)}
        onConfirm={() => disconnectCalMutation.mutate()}
      />

      <ConfirmDialog
        open={confirmDisconnectDrive}
        title="Disconnect Google Drive"
        description="Disconnect Google Drive from your Endeavor account and revoke the stored Drive token? Your entries on Google Drive and local drafts on this device will not be deleted."
        confirmLabel="Disconnect"
        loading={disconnectDriveMutation.isPending}
        onCancel={() => setConfirmDisconnectDrive(false)}
        onConfirm={() => disconnectDriveMutation.mutate()}
      />

      <ConfirmDialog
        open={confirmDisconnectGitHub}
        title="Disconnect GitHub"
        description="Disconnect GitHub from your Endeavor account and delete the stored encrypted token? Your repository and local drafts on this device will not be deleted."
        confirmLabel="Disconnect"
        loading={disconnectGitHubMutation.isPending}
        onCancel={() => setConfirmDisconnectGitHub(false)}
        onConfirm={() => disconnectGitHubMutation.mutate()}
      />
    </div>
  );
}
