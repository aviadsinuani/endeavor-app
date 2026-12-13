import {
  Cloud,
  CloudOff,
  Download,
  HardDrive,
  Link2,
  RefreshCw,
} from "lucide-react";
import type { JournalStatus } from "../../types";

interface JournalSyncBannerProps {
  status: JournalStatus | undefined;
  statusLoading: boolean;
  dirtyCount: number;
  hasCurrentEntry: boolean;
  syncing: boolean;
  connecting: boolean;
  needsReconnect: boolean;
  bannerOnly?: boolean;
  onSync: () => void;
  onConnect: () => void;
  onDownload: () => void;
  onOpenAccount?: () => void;
}

export function JournalSyncBanner({
  status,
  statusLoading,
  dirtyCount,
  hasCurrentEntry,
  syncing,
  connecting,
  needsReconnect,
  bannerOnly = false,
  onSync,
  onConnect,
  onDownload,
  onOpenAccount,
}: JournalSyncBannerProps) {
  const isConnected = Boolean(status?.authenticated) && !needsReconnect;
  const showConnectBanner =
    needsReconnect || (!statusLoading && status !== undefined && !status.authenticated);

  if (bannerOnly && !showConnectBanner) {
    return null;
  }

  return (
    <div className="flex flex-col gap-3">
      {/* Compact sync status & actions row */}
      {!bannerOnly && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ink-silver/12 bg-fog-abyss/55 px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          {dirtyCount > 0 ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-astral-gold/45 bg-astral-gold/12 px-2.5 py-1 text-[11px] font-medium text-astral-gold">
              <HardDrive className="h-3 w-3" />
              {isConnected
                ? `Pending sync (${dirtyCount})`
                : `Saved on device (${dirtyCount})`}
            </span>
          ) : isConnected ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-spirit-sage/45 bg-spirit-sage/12 px-2.5 py-1 text-[11px] font-medium text-spirit-sage">
              <Cloud className="h-3 w-3" />
              Synced to Drive
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-ink-ash/35 bg-fog-slate/80 px-2.5 py-1 text-[11px] font-medium text-ink-silver">
              <HardDrive className="h-3 w-3" />
              On device
            </span>
          )}

          {isConnected && status?.account_email && (
            <span className="hidden text-[11px] text-ink-ash sm:inline">
              {status.account_email}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {isConnected && (
            <button
              type="button"
              onClick={onSync}
              disabled={syncing}
              className={`inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs transition ${
                dirtyCount > 0 ? "crimson-btn" : "crimson-pill"
              }`}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`}
              />
              <span>{syncing ? "Syncing..." : "Sync to Drive"}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onDownload}
            disabled={!hasCurrentEntry}
            aria-label="Download entry as Markdown"
            title="Download .md"
            className="crimson-pill inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 py-2 text-xs disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5 text-astral-gold" />
            <span className="hidden sm:inline">Download .md</span>
          </button>
        </div>
      </div>
      )}

      {/* Inline 1-tap Connect / Reconnect Google Drive banner */}
      {showConnectBanner && (
        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-astral-gold/30 bg-fog-slate/75 px-4 py-3 sm:flex-row sm:items-center">
          <div className="flex items-start gap-2.5">
            <CloudOff className="mt-0.5 h-4 w-4 shrink-0 text-astral-gold" />
            <div className="text-xs leading-relaxed text-ink-silver">
              {needsReconnect ? (
                <>
                  <p className="font-medium text-ink-parchment">
                    Google Drive session expired
                  </p>
                  <p className="mt-0.5 text-ink-silver">
                    Your drafts remain safely stored on this device. Reconnect
                    Google Drive to sync directly from your browser.
                  </p>
                </>
              ) : status?.configured ? (
                <>
                  <p className="font-medium text-ink-parchment">
                    Back up privately to your Google Drive
                  </p>
                  <p className="mt-0.5 text-ink-silver">
                    Entries are saved locally first and sync straight from your
                    browser to your own Drive — Endeavor servers never see your
                    diary text.
                  </p>
                </>
              ) : (
                <>
                  <p className="font-medium text-ink-parchment">
                    Writing offline on this device
                  </p>
                  <p className="mt-0.5 text-ink-silver">
                    Google Drive OAuth is not configured on this server yet. You
                    can keep writing locally and export `.md` files anytime.
                  </p>
                </>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {status?.configured ? (
              <button
                type="button"
                onClick={onConnect}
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
          </div>
        </div>
      )}
    </div>
  );
}
