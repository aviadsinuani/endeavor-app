import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CalendarDays, Link2, RefreshCw, Sparkles, Unlink } from "lucide-react";
import { calendarApi } from "../../api";
import { ConfirmDialog } from "../ui/ConfirmDialog";

export function IntegrationsCard() {
  const queryClient = useQueryClient();
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  const statusQuery = useQuery({
    queryKey: ["calendar", "status"],
    queryFn: ({ signal }) => calendarApi.getStatus(signal),
    staleTime: 30_000,
  });

  const connectMutation = useMutation({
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

  const disconnectMutation = useMutation({
    mutationFn: () => calendarApi.disconnect(),
    onSuccess: async (next) => {
      setConfirmDisconnect(false);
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

  const calStatus = statusQuery.data;
  const busy = connectMutation.isPending || disconnectMutation.isPending;

  function handleConnect() {
    if (calStatus?.auth_mode === "web" && calStatus.auth_start_url) {
      window.location.assign(calStatus.auth_start_url);
      return;
    }
    connectMutation.mutate();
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
          onClick={() =>
            void queryClient.invalidateQueries({
              queryKey: ["calendar", "status"],
            })
          }
          disabled={statusQuery.isFetching}
          aria-label="Refresh integrations"
          className="crimson-pill flex h-11 w-11 items-center justify-center rounded-xl text-crimson-flare"
        >
          <RefreshCw
            className={`h-4 w-4 ${statusQuery.isFetching ? "animate-spin" : ""}`}
          />
        </button>
      </div>

      {statusQuery.error instanceof Error && (
        <div className="rounded-xl border border-crimson-flare/50 bg-crimson-deep/65 px-3.5 py-2 text-xs text-ink-parchment">
          {statusQuery.error.message}
        </div>
      )}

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
                onClick={handleConnect}
                disabled={busy}
                className="crimson-pill inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs"
              >
                <RefreshCw className="h-3.5 w-3.5 text-crimson-flare" />
                Reconnect
              </button>
              <button
                type="button"
                onClick={() => setConfirmDisconnect(true)}
                disabled={busy}
                className="crimson-pill inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs text-crimson-flare hover:text-ink-parchment"
              >
                <Unlink className="h-3.5 w-3.5" />
                Disconnect
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={handleConnect}
              disabled={busy || !calStatus?.configured}
              className="crimson-btn inline-flex min-h-11 items-center gap-1.5 rounded-xl px-4 py-2 text-xs"
            >
              <Link2 className="h-3.5 w-3.5" />
              {busy ? "Connecting..." : "Connect Google Calendar"}
            </button>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmDisconnect}
        title="Disconnect Google Calendar"
        description="Disconnect Google Calendar from your Endeavor account and revoke the stored token?"
        confirmLabel="Disconnect"
        loading={disconnectMutation.isPending}
        onCancel={() => setConfirmDisconnect(false)}
        onConfirm={() => disconnectMutation.mutate()}
      />
    </div>
  );
}
