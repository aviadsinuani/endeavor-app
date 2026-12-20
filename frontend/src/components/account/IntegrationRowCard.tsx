import type { ReactNode } from "react";

interface IntegrationRowCardProps {
  icon: ReactNode;
  iconBoxClassName?: string;
  cardClassName?: string;
  title: string;
  connected: boolean;
  loading?: boolean;
  badges?: ReactNode;
  description: string;
  actions: ReactNode;
  children?: ReactNode;
}

/**
 * Shared row card used by Google Calendar, Google Drive, GitHub Journal,
 * and GitHub Wiki Vault inside `IntegrationsCard`.
 */
export function IntegrationRowCard({
  icon,
  iconBoxClassName = "border-ink-silver/20 bg-fog-slate",
  cardClassName = "border-ink-silver/15 bg-fog-abyss/65",
  title,
  connected,
  loading = false,
  badges,
  description,
  actions,
  children,
}: IntegrationRowCardProps) {
  return (
    <div
      className={`flex flex-col gap-3 rounded-2xl border p-4 ${cardClassName}`}
    >
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div className="flex min-w-0 items-start gap-3">
          <div
            className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${iconBoxClassName}`}
          >
            {icon}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-medium text-ink-parchment">{title}</p>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                  connected
                    ? "border border-spirit-sage/50 bg-spirit-sage/15 text-spirit-sage"
                    : "border border-ink-ash/40 bg-fog-slate text-ink-ash"
                }`}
              >
                {loading
                  ? "Checking..."
                  : connected
                    ? "Connected"
                    : "Not Connected"}
              </span>
              {badges}
            </div>
            <p className="mt-1 text-xs text-ink-silver">{description}</p>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {actions}
        </div>
      </div>

      {children}
    </div>
  );
}
