import { LogOut } from "lucide-react";
import type { User } from "../types";
import { AgentKeysCard } from "./account/AgentKeysCard";
import { ChatProviderCard } from "./account/ChatProviderCard";
import { DangerZoneCard } from "./account/DangerZoneCard";
import { IntegrationsCard } from "./account/IntegrationsCard";
import { ProfileCard } from "./account/ProfileCard";
import { SecurityCard } from "./account/SecurityCard";

interface AccountPanelProps {
  user: User;
  onUserUpdated: (user: User) => void;
  onSignedOut: () => void;
  onSessionRevoked: () => void;
}

export function AccountPanel({
  user,
  onUserUpdated,
  onSignedOut,
  onSessionRevoked,
}: AccountPanelProps) {
  const avatarInitial =
    Array.from(user.display_name.trim())[0]?.toUpperCase() ?? "?";

  return (
    <section className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <div className="sefirah-card flex flex-wrap items-center justify-between gap-4 rounded-2xl p-5">
        <div className="flex min-w-0 items-center gap-3.5">
          <div className="font-mystic flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-crimson-flare/40 bg-fog-slate text-base font-bold text-ink-parchment shadow-[0_0_20px_rgba(185,28,43,0.28)]">
            {avatarInitial}
          </div>
          <div className="min-w-0">
            <h2
              dir="auto"
              className="font-mystic bidi-text truncate text-lg font-semibold text-ink-parchment"
            >
              {user.display_name}
            </h2>
            <p className="truncate text-xs text-ink-silver">{user.email}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={onSignedOut}
          className="crimson-pill inline-flex min-h-11 items-center gap-1.5 rounded-xl px-4 py-2 text-xs text-ink-parchment"
        >
          <LogOut className="h-3.5 w-3.5 text-crimson-flare" />
          Sign Out
        </button>
      </div>

      <ProfileCard user={user} onUserUpdated={onUserUpdated} />
      <IntegrationsCard user={user} onUserUpdated={onUserUpdated} />
      <ChatProviderCard />
      <AgentKeysCard />
      <SecurityCard onSignedOutAll={onSessionRevoked} />
      <DangerZoneCard userId={user.id} onAccountDeleted={onSessionRevoked} />
    </section>
  );
}
