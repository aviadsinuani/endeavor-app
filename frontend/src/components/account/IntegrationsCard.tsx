import { Suspense, lazy, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ArrowLeftRight,
  BookOpen,
  CalendarDays,
  GitBranch,
  Library,
  Link2,
  RefreshCw,
  Sparkles,
  Unlink,
} from "lucide-react";
import { accountApi, calendarApi, journalApi, wikiApi } from "../../api";
import { patchLocalJournalPrefs } from "../../hooks/useJournalPreferences";
import { clearJournalToken } from "../../lib/journalTokenCache";
import { clearCachedFolderId } from "../../lib/journalDb";
import { clearUserWikiData } from "../../lib/wikiDb";
import type { JournalStorageProvider, User } from "../../types";
import { GitHubConnectForm } from "../journal/GitHubConnectForm";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { IntegrationRowCard } from "./IntegrationRowCard";

const LazyJournalMigrationModal = lazy(() =>
  import("./JournalMigrationModal").then((m) => ({
    default: m.JournalMigrationModal,
  }))
);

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
  const [confirmDisconnectWiki, setConfirmDisconnectWiki] = useState(false);

  const [showGitHubForm, setShowGitHubForm] = useState(false);
  const [showWikiForm, setShowWikiForm] = useState(false);
  const [showMigrationModal, setShowMigrationModal] = useState(false);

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

  const wikiStatusQuery = useQuery({
    queryKey: ["wiki", "github", "status"],
    queryFn: ({ signal }) => wikiApi.getGitHubStatus(signal),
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

  const connectWikiMutation = useMutation({
    mutationFn: (payload: {
      token: string;
      owner?: string;
      repo?: string;
      branch?: string;
    }) => wikiApi.connectGitHub(payload),
    onSuccess: async (next) => {
      clearJournalToken("github_wiki");
      setShowWikiForm(false);
      queryClient.setQueryData(["wiki", "github", "status"], next);
      await queryClient.invalidateQueries({ queryKey: ["wiki"] });
      toast.success(`Wiki Vault connected (${next.owner}/${next.repo}).`);
    },
    onError: (err) => {
      toast.error(
        err instanceof Error ? err.message : "Failed to connect Wiki Vault"
      );
    },
  });

  const disconnectWikiMutation = useMutation({
    mutationFn: () => wikiApi.disconnectGitHub(),
    onSuccess: async (next) => {
      setConfirmDisconnectWiki(false);
      clearJournalToken("github_wiki");
      try {
        await clearUserWikiData(userId);
      } catch {
        // Best-effort local wiki cache cleanup
      }
      queryClient.setQueryData(["wiki", "github", "status"], next);
      await queryClient.invalidateQueries({ queryKey: ["wiki"] });
      toast.success("Wiki Vault disconnected.");
    },
    onError: (err) => {
      toast.error(
        err instanceof Error ? err.message : "Failed to disconnect Wiki Vault"
      );
    },
  });

  const calStatus = calStatusQuery.data;
  const driveStatus = driveStatusQuery.data;
  const githubStatus = githubStatusQuery.data;
  const wikiStatus = wikiStatusQuery.data;
  const calBusy =
    connectCalMutation.isPending || disconnectCalMutation.isPending;
  const driveBusy =
    connectDriveMutation.isPending || disconnectDriveMutation.isPending;
  const githubBusy =
    connectGitHubMutation.isPending || disconnectGitHubMutation.isPending;
  const wikiBusy =
    connectWikiMutation.isPending || disconnectWikiMutation.isPending;
  const anyRefreshing =
    calStatusQuery.isFetching ||
    driveStatusQuery.isFetching ||
    githubStatusQuery.isFetching ||
    wikiStatusQuery.isFetching;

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
            void queryClient.invalidateQueries({
              queryKey: ["wiki", "github", "status"],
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

      {wikiStatusQuery.error instanceof Error && (
        <div className="rounded-xl border border-crimson-flare/50 bg-crimson-deep/65 px-3.5 py-2 text-xs text-ink-parchment">
          {wikiStatusQuery.error.message}
        </div>
      )}

      {/* Active Journal Storage Provider Switcher */}
      <div className="flex flex-col gap-3 rounded-2xl border border-astral-gold/25 bg-fog-abyss/65 p-4">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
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

        {driveStatus?.authenticated && githubStatus?.authenticated && (
          <div className="flex flex-col justify-between gap-2.5 border-t border-ink-silver/10 pt-3 sm:flex-row sm:items-center">
            <p className="text-xs text-ink-silver">
              Both storage providers are connected. Copy your journal entries
              directly between them without losing originals.
            </p>
            <button
              type="button"
              onClick={() => setShowMigrationModal(true)}
              className="crimson-pill inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs text-astral-gold hover:text-ink-parchment"
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
              Migrate Entries (Drive ↔ GitHub)
            </button>
          </div>
        )}
      </div>

      {/* Google Calendar */}
      <IntegrationRowCard
        icon={<CalendarDays className="h-4 w-4 text-crimson-flare" />}
        title="Google Calendar"
        connected={Boolean(calStatus?.authenticated)}
        description={
          calStatus?.authenticated
            ? calStatus.account_email
              ? `Synced with ${calStatus.account_email}`
              : "Synced with your primary Google Calendar."
            : calStatus?.message ?? "Checking status..."
        }
        actions={
          calStatus?.authenticated ? (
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
          )
        }
      />

      {/* Google Drive (Journal) */}
      <IntegrationRowCard
        icon={<BookOpen className="h-4 w-4 text-astral-gold" />}
        iconBoxClassName="border-astral-gold/25 bg-fog-slate"
        title="Google Drive (Journal)"
        connected={Boolean(driveStatus?.authenticated)}
        badges={
          activeProvider === "google_drive" ? (
            <span className="rounded-full border border-astral-gold/40 bg-astral-gold/10 px-2 py-0.5 text-[10px] font-medium text-astral-gold">
              Active
            </span>
          ) : undefined
        }
        description={
          driveStatus?.authenticated
            ? driveStatus.account_email
              ? `Direct browser sync with ${driveStatus.account_email} (Endeavor Journal folder)`
              : "Direct browser sync enabled for your Endeavor Journal folder."
            : driveStatus?.message ?? "Checking status..."
        }
        actions={
          driveStatus?.authenticated ? (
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
          )
        }
      />

      {/* GitHub Repository (Journal) */}
      <IntegrationRowCard
        icon={<GitBranch className="h-4 w-4 text-spirit-sage" />}
        iconBoxClassName="border-spirit-sage/30 bg-fog-slate"
        title="GitHub Repository (Journal)"
        connected={Boolean(githubStatus?.authenticated)}
        badges={
          activeProvider === "github" ? (
            <span className="rounded-full border border-astral-gold/40 bg-astral-gold/10 px-2 py-0.5 text-[10px] font-medium text-astral-gold">
              Active
            </span>
          ) : undefined
        }
        description={
          githubStatus?.authenticated
            ? `Direct browser sync with ${githubStatus.owner}/${githubStatus.repo} (${githubStatus.branch})`
            : "Store journal/YYYY-MM-DD.md in your own private GitHub repo using a Fine-Grained PAT (Contents: Read & write)."
        }
        actions={
          githubStatus?.authenticated ? (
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
          )
        }
      >
        {showGitHubForm && (
          <GitHubConnectForm
            initialOwner={githubStatus?.owner}
            initialRepo={githubStatus?.repo}
            initialBranch={githubStatus?.branch}
            defaultRepo="endeavor-journal"
            submitting={githubBusy}
            showHelpText
            onSubmit={async (payload) => {
              await connectGitHubMutation.mutateAsync(payload);
            }}
          />
        )}
      </IntegrationRowCard>

      {/* Independent Wiki Vault (GitHub) */}
      <IntegrationRowCard
        icon={<Library className="h-4 w-4 text-astral-gold" />}
        iconBoxClassName="border-astral-gold/30 bg-fog-slate"
        cardClassName="border-astral-gold/25 bg-fog-abyss/65"
        title="Wiki Vault (GitHub)"
        connected={Boolean(wikiStatus?.authenticated)}
        loading={wikiStatusQuery.isLoading}
        badges={
          <span className="rounded-full border border-ink-silver/20 bg-fog-slate/80 px-2 py-0.5 text-[10px] text-ink-ash">
            Separate from Journal
          </span>
        }
        description={
          wikiStatus?.authenticated
            ? `Direct browser reader & graph for ${wikiStatus.owner}/${wikiStatus.repo} (${wikiStatus.branch})`
            : "Connect your private Obsidian-compatible wiki repository (e.g. endeavor-wiki) using a Fine-Grained PAT."
        }
        actions={
          wikiStatus?.authenticated ? (
            <>
              <button
                type="button"
                onClick={() => setShowWikiForm((prev) => !prev)}
                disabled={wikiBusy}
                className="crimson-pill inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs"
              >
                <RefreshCw className="h-3.5 w-3.5 text-spirit-sage" />
                Update Token
              </button>
              <button
                type="button"
                onClick={() => setConfirmDisconnectWiki(true)}
                disabled={wikiBusy}
                className="crimson-pill inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs text-crimson-flare hover:text-ink-parchment"
              >
                <Unlink className="h-3.5 w-3.5" />
                Disconnect
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setShowWikiForm((prev) => !prev)}
              disabled={wikiBusy}
              className="crimson-btn inline-flex min-h-11 items-center gap-1.5 rounded-xl px-4 py-2 text-xs"
            >
              <Link2 className="h-3.5 w-3.5" />
              {showWikiForm ? "Close Form" : "Connect Wiki Repo"}
            </button>
          )
        }
      >
        {showWikiForm && (
          <GitHubConnectForm
            initialOwner={wikiStatus?.owner}
            initialRepo={wikiStatus?.repo}
            initialBranch={wikiStatus?.branch}
            defaultRepo="endeavor-wiki"
            submitting={wikiBusy}
            showHelpText
            helpText={
              <p className="text-[11px] leading-relaxed text-ink-ash">
                Create a separate private GitHub repo (e.g.{" "}
                <code className="text-ink-silver">endeavor-wiki</code>) using{" "}
                <code className="text-ink-silver">wiki-vault-template/</code>,
                then generate a{" "}
                <strong className="text-ink-silver">
                  Fine-Grained Personal Access Token
                </strong>{" "}
                scoped only to that repo with{" "}
                <code className="text-ink-silver">Contents: Read-only</code> (or
                Read &amp; write).
              </p>
            }
            onSubmit={async (payload) => {
              await connectWikiMutation.mutateAsync(payload);
            }}
          />
        )}
      </IntegrationRowCard>

      {showMigrationModal && (
        <Suspense fallback={null}>
          <LazyJournalMigrationModal
            open={showMigrationModal}
            userId={userId}
            activeProvider={activeProvider}
            onClose={() => setShowMigrationModal(false)}
            onSwitchActiveProvider={async (provider) => {
              await switchProviderMutation.mutateAsync(provider);
            }}
          />
        </Suspense>
      )}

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

      <ConfirmDialog
        open={confirmDisconnectWiki}
        title="Disconnect Wiki Vault"
        description="Disconnect your GitHub Wiki Vault from Endeavor and clear its cached copy on this device? Your GitHub repository and Journal storage will not be affected."
        confirmLabel="Disconnect"
        loading={disconnectWikiMutation.isPending}
        onCancel={() => setConfirmDisconnectWiki(false)}
        onConfirm={() => disconnectWikiMutation.mutate()}
      />
    </div>
  );
}
