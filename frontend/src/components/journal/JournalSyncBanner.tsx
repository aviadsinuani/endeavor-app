import { useState } from "react";
import { CloudOff, GitBranch, Link2 } from "lucide-react";
import type {
  GitHubStatus,
  JournalStatus,
  JournalStorageProvider,
} from "../../types";
import { GitHubConnectForm } from "./GitHubConnectForm";

interface JournalSyncBannerProps {
  storageProvider: JournalStorageProvider;
  driveStatus: JournalStatus | undefined;
  driveStatusLoading: boolean;
  githubStatus: GitHubStatus | undefined;
  githubStatusLoading: boolean;
  connecting: boolean;
  needsReconnect: boolean;
  onConnectDrive: () => void;
  onConnectGitHub: (payload: {
    token: string;
    owner?: string;
    repo?: string;
    branch?: string;
  }) => Promise<void>;
  onSwitchProvider: (provider: JournalStorageProvider) => void;
  onOpenAccount?: () => void;
}

export function JournalSyncBanner({
  storageProvider,
  driveStatus,
  driveStatusLoading,
  githubStatus,
  githubStatusLoading,
  connecting,
  needsReconnect,
  onConnectDrive,
  onConnectGitHub,
  onSwitchProvider,
  onOpenAccount,
}: JournalSyncBannerProps) {
  const [showGitHubForm, setShowGitHubForm] = useState(false);

  const isGitHub = storageProvider === "github";
  const activeLoading = isGitHub ? githubStatusLoading : driveStatusLoading;
  const activeAuthenticated = isGitHub
    ? Boolean(githubStatus?.authenticated)
    : Boolean(driveStatus?.authenticated);
  const showConnectBanner =
    needsReconnect ||
    (!activeLoading &&
      (isGitHub ? githubStatus !== undefined : driveStatus !== undefined) &&
      !activeAuthenticated);

  if (!showConnectBanner) {
    return null;
  }

  async function handleSubmitGitHub(payload: {
    token: string;
    owner?: string;
    repo?: string;
    branch?: string;
  }) {
    await onConnectGitHub(payload);
    setShowGitHubForm(false);
  }

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-astral-gold/30 bg-fog-slate/80 px-4 py-3 text-ink-parchment">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div className="flex items-start gap-2.5">
          {isGitHub ? (
            <GitBranch className="mt-0.5 h-4 w-4 shrink-0 text-astral-gold" />
          ) : (
            <CloudOff className="mt-0.5 h-4 w-4 shrink-0 text-astral-gold" />
          )}
          <div className="text-xs leading-relaxed text-ink-silver">
            {isGitHub ? (
              needsReconnect ? (
                <>
                  <p className="font-medium text-ink-parchment">
                    GitHub token needs attention
                  </p>
                  <p className="mt-0.5 text-ink-silver">
                    Your drafts remain safely stored on this device. Update your
                    Fine-Grained PAT to resume direct GitHub sync.
                  </p>
                </>
              ) : (
                <>
                  <p className="font-medium text-ink-parchment">
                    Back up privately to a GitHub repository
                  </p>
                  <p className="mt-0.5 text-ink-silver">
                    Sync{" "}
                    <code className="text-ink-parchment">
                      journal/YYYY-MM-DD.md
                    </code>{" "}
                    directly from your browser using a Fine-Grained PAT scoped
                    to a single private repo (Contents: Read &amp; write).
                  </p>
                </>
              )
            ) : needsReconnect ? (
              <>
                <p className="font-medium text-ink-parchment">
                  Google Drive session expired
                </p>
                <p className="mt-0.5 text-ink-silver">
                  Your drafts remain safely stored on this device. Reconnect
                  Google Drive to sync directly from your browser.
                </p>
              </>
            ) : driveStatus?.configured ? (
              <>
                <p className="font-medium text-ink-parchment">
                  Back up privately to your Google Drive
                </p>
                <p className="mt-0.5 text-ink-silver">
                  Entries are saved locally first and sync straight from your
                  browser — Endeavor servers never see your diary text.
                </p>
              </>
            ) : (
              <>
                <p className="font-medium text-ink-parchment">
                  Writing offline on this device
                </p>
                <p className="mt-0.5 text-ink-silver">
                  Google Drive OAuth is not configured on this server. You can
                  switch to GitHub storage or export `.md` files anytime.
                </p>
              </>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {isGitHub ? (
            <>
              <button
                type="button"
                onClick={() => setShowGitHubForm((prev) => !prev)}
                className="crimson-btn inline-flex min-h-11 items-center gap-1.5 rounded-xl px-4 py-2 text-xs"
              >
                <Link2 className="h-3.5 w-3.5" />
                <span>
                  {needsReconnect ? "Reconnect GitHub" : "Connect GitHub"}
                </span>
              </button>
              <button
                type="button"
                onClick={() => onSwitchProvider("google_drive")}
                className="crimson-pill inline-flex min-h-11 items-center rounded-xl px-3 py-2 text-xs"
              >
                Use Drive instead
              </button>
            </>
          ) : (
            <>
              {driveStatus?.configured ? (
                <button
                  type="button"
                  onClick={onConnectDrive}
                  disabled={connecting}
                  className="crimson-btn inline-flex min-h-11 items-center gap-1.5 rounded-xl px-4 py-2 text-xs"
                >
                  <Link2 className="h-3.5 w-3.5" />
                  <span>
                    {connecting
                      ? "Connecting..."
                      : needsReconnect
                        ? "Reconnect Google Drive"
                        : "Connect Google Drive"}
                  </span>
                </button>
              ) : (
                onOpenAccount && (
                  <button
                    type="button"
                    onClick={onOpenAccount}
                    className="crimson-pill inline-flex min-h-11 items-center rounded-xl px-3.5 py-2 text-xs"
                  >
                    Account Settings
                  </button>
                )
              )}
              <button
                type="button"
                onClick={() => {
                  onSwitchProvider("github");
                  setShowGitHubForm(true);
                }}
                className="crimson-pill inline-flex min-h-11 items-center rounded-xl px-3 py-2 text-xs"
              >
                Use GitHub instead
              </button>
            </>
          )}
        </div>
      </div>

      {isGitHub && showGitHubForm && (
        <GitHubConnectForm
          initialOwner={githubStatus?.owner}
          initialRepo={githubStatus?.repo}
          initialBranch={githubStatus?.branch}
          submitting={connecting}
          submitLabel="Save"
          onSubmit={handleSubmitGitHub}
        />
      )}
    </div>
  );
}
