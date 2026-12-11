import { Link2, RefreshCw } from "lucide-react";
import type { CalendarStatus } from "../../types";
import { CrimsonStar } from "../ui/CrimsonStar";

interface CalendarStatusBannerProps {
  status: CalendarStatus | undefined;
  loading: boolean;
  connecting: boolean;
  onConnect: () => void;
  onRefresh: () => void;
}

export function CalendarStatusBanner({
  status,
  loading,
  connecting,
  onConnect,
  onRefresh,
}: CalendarStatusBannerProps) {
  const connected = Boolean(status?.authenticated);

  return (
    <div className="sefirah-card flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3">
      <div className="flex min-w-0 items-center gap-2.5">
        <CrimsonStar
          size={14}
          pulse={connected}
          variant={connected ? "crimson" : "dim"}
        />
        <div className="min-w-0">
          <p className="font-mystic text-xs font-semibold uppercase tracking-wider text-ink-parchment">
            Google Calendar
          </p>
          <p
            className={`truncate text-xs ${
              connected ? "text-spirit-sage" : "text-ink-silver"
            }`}
          >
            {status?.message ?? "Checking connection..."}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2">
        {status && !status.authenticated && status.configured && (
          <button
            type="button"
            onClick={onConnect}
            disabled={connecting}
            className="crimson-btn inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs"
          >
            <Link2 className="h-3.5 w-3.5" />
            {connecting ? "Authorizing..." : "Connect"}
          </button>
        )}
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          aria-label="Refresh Google Calendar"
          className="crimson-pill flex h-11 w-11 items-center justify-center rounded-xl text-crimson-flare"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>
    </div>
  );
}
