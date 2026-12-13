import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  BookOpen,
  CalendarDays,
  Link2,
  RefreshCw,
  Sparkles,
  Unlink,
} from "lucide-react";
import { calendarApi, journalApi } from "../../api";
import { clearDriveAccessToken } from "../../lib/googleDriveJournal";
import { clearCachedFolderId } from "../../lib/journalDb";
import { ConfirmDialog } from "../ui/ConfirmDialog";

interface IntegrationsCardProps {
  userId: number;
}

export function IntegrationsCard({ userId }: IntegrationsCardProps) {
  const queryClient = useQueryClient();
  const [confirmDisconnectCal, setConfirmDisconnectCal] = useState(false);
  const [confirmDisconnectDrive, setConfirmDisconnectDrive] = useState(false);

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
      clearDriveAccessToken();
      await clearCachedFolderId(userId);
      queryClient.setQueryData(["journal", "status"], next);
      await queryClient.invalidateQueries({ queryKey: ["journal"] });
      toast.success("Google Drive disconnected. Local drafts remain on this device.");
    },
    onError: (err) => {
      toast.error(
        err instanceof Error ? err.message : "Failed to disconnect Google Drive"
      );
    },
  });

  const calStatus = calStatusQuery.data;
  const driveStatus = driveStatusQuery.data;
  const calBusy =
    connectCalMutation.isPending || disconnectCalMutation.isPending;
  const driveBusy =
    connectDriveMutation.isPending || disconnectDriveMutation.isPending;
  const anyRefreshing =
    calStatusQuery.isFetching || driveStatusQuery.isFetching;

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
    </div>
  );
}
