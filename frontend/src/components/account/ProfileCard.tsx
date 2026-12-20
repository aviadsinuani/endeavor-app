import { useEffect, useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { UserRound } from "lucide-react";
import { accountApi } from "../../api";
import type { User } from "../../types";

interface ProfileCardProps {
  user: User;
  onUserUpdated: (user: User) => void;
}

const FALLBACK_TIMEZONES = [
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Berlin",
  "Europe/Paris",
  "Asia/Jerusalem",
  "Asia/Dubai",
  "Asia/Kolkata",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
];

function getTimezones(): string[] {
  try {
    const intlWithSupported = Intl as typeof Intl & {
      supportedValuesOf?: (key: string) => string[];
    };
    const values = intlWithSupported.supportedValuesOf?.("timeZone");
    if (values && values.length > 0) return values;
  } catch {
    // ignore in older runtimes
  }
  return FALLBACK_TIMEZONES;
}

export function ProfileCard({ user, onUserUpdated }: ProfileCardProps) {
  const [displayName, setDisplayName] = useState(user.display_name);
  const [timezone, setTimezone] = useState(user.timezone || "UTC");

  const timezones = useMemo(() => {
    const list = getTimezones();
    return list.includes(timezone) ? list : [timezone, ...list];
  }, [timezone]);

  useEffect(() => {
    setDisplayName(user.display_name);
    setTimezone(user.timezone || "UTC");
  }, [user]);

  const updateMutation = useMutation({
    mutationFn: () =>
      accountApi.updateProfile({
        display_name: displayName.trim(),
        timezone,
      }),
    onSuccess: (updated) => {
      onUserUpdated(updated);
      toast.success("Profile saved.");
    },
    onError: (err) => {
      toast.error(
        err instanceof Error ? err.message : "Failed to update profile"
      );
    },
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!displayName.trim() || updateMutation.isPending) return;
    updateMutation.mutate();
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="sefirah-card flex flex-col gap-4 rounded-2xl p-5"
    >
      <div className="flex items-center gap-2">
        <UserRound className="h-4 w-4 text-crimson-flare" />
        <h3 className="font-mystic text-sm font-semibold text-ink-parchment">
          Profile
        </h3>
      </div>

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-ink-silver">Display Name</span>
          <input
            type="text"
            dir="auto"
            required
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            className="crimson-input bidi-text rounded-xl px-3.5 py-2.5 text-base sm:text-sm"
          />
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-ink-silver">Timezone</span>
          <select
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
            className="crimson-input rounded-xl px-3.5 py-2.5 text-base sm:text-sm"
          >
            {timezones.map((tz) => (
              <option
                key={tz}
                value={tz}
                className="bg-fog-slate text-ink-parchment"
              >
                {tz}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={updateMutation.isPending || !displayName.trim()}
          className="crimson-btn min-h-11 rounded-xl px-4 py-2 text-xs"
        >
          {updateMutation.isPending ? "Saving..." : "Save Profile"}
        </button>
      </div>
    </form>
  );
}
