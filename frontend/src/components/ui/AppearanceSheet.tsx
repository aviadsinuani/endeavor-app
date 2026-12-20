import { useEffect } from "react";
import { Check, Moon, Sun, X } from "lucide-react";

export type AppearanceMode = "light" | "dark";
export type AppearanceFont = "sans" | "serif";
export type AppearanceSize = "sm" | "md" | "lg";

export interface AppearanceSwatch<TTheme extends string> {
  id: TTheme;
  name: string;
  tagline: string;
  lightLabel?: string;
  darkLabel?: string;
  alwaysDark?: boolean;
  alwaysDarkNote?: string;
  previewBg: string;
  previewBorder: string;
  previewAccent?: string;
  previewInk?: string;
}

export interface AppearancePrefsBase<TTheme extends string> {
  theme: TTheme;
  mode: AppearanceMode;
  font: AppearanceFont;
  size: AppearanceSize;
}

interface AppearanceSheetProps<TTheme extends string> {
  open: boolean;
  title: string;
  subtitle: string;
  ariaLabel: string;
  themeSectionLabel?: string;
  swatches: AppearanceSwatch<TTheme>[];
  swatchLayout?: "rows" | "tiles";
  prefs: AppearancePrefsBase<TTheme>;
  onUpdate: (patch: Partial<AppearancePrefsBase<TTheme>>) => void;
  onClose: () => void;
}

const FONTS: Array<{ id: AppearanceFont; label: string; sample: string }> = [
  { id: "sans", label: "Sans", sample: "Aa" },
  { id: "serif", label: "Serif", sample: "Aa" },
];

const SIZES: Array<{ id: AppearanceSize; label: string }> = [
  { id: "sm", label: "Small" },
  { id: "md", label: "Medium" },
  { id: "lg", label: "Large" },
];

export function AppearanceSheet<TTheme extends string>({
  open,
  title,
  subtitle,
  ariaLabel,
  themeSectionLabel = "Style Theme",
  swatches,
  swatchLayout = "rows",
  prefs,
  onUpdate,
  onClose,
}: AppearanceSheetProps<TTheme>) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const activeSwatch =
    swatches.find((item) => item.id === prefs.theme) ?? swatches[0];
  const showModeSection =
    !activeSwatch.alwaysDark || Boolean(activeSwatch.alwaysDarkNote);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 backdrop-blur-xs sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sefirah-card mist-emerge max-h-[88dvh] w-full overflow-y-auto rounded-t-3xl border border-ink-silver/20 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] text-ink-parchment sm:max-w-lg sm:rounded-2xl sm:p-6">
        <div className="mb-4 flex items-center justify-between gap-2">
          <div>
            <h3 className="font-mystic text-base font-semibold text-ink-parchment">
              {title}
            </h3>
            <p className="text-xs text-ink-silver">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close style settings"
            className="crimson-pill flex h-11 w-11 items-center justify-center rounded-xl text-ink-silver"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Visual Theme Swatches */}
        <div className="space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-ash">
            {themeSectionLabel}
          </div>

          {swatchLayout === "tiles" ? (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {swatches.map((swatch) => {
                const selected = prefs.theme === swatch.id;
                return (
                  <button
                    key={swatch.id}
                    type="button"
                    onClick={() => onUpdate({ theme: swatch.id })}
                    className={`flex min-h-[86px] flex-col justify-between rounded-2xl border p-2.5 text-start transition ${
                      selected
                        ? "border-crimson-flare bg-crimson-deep/25 shadow-[0_0_18px_rgba(230,57,70,0.28)]"
                        : "border-ink-silver/15 bg-fog-abyss/70 hover:border-ink-silver/35"
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-1.5">
                      <span
                        className="h-6 w-10 rounded-lg border shadow-xs"
                        style={{
                          background: swatch.previewBg,
                          borderColor: swatch.previewBorder,
                        }}
                      />
                      {selected && (
                        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-crimson-flare text-white">
                          <Check className="h-3 w-3" />
                        </span>
                      )}
                    </div>
                    <div className="mt-2">
                      <div className="text-xs font-semibold text-ink-parchment">
                        {swatch.name}
                      </div>
                      <div className="mt-0.5 line-clamp-2 text-[10px] leading-snug text-ink-ash">
                        {swatch.tagline}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {swatches.map((swatch) => {
                const selected = prefs.theme === swatch.id;
                return (
                  <button
                    key={swatch.id}
                    type="button"
                    onClick={() => onUpdate({ theme: swatch.id })}
                    className={`flex min-h-14 items-center gap-3 rounded-2xl border p-3 text-start transition ${
                      selected
                        ? "border-crimson-flare bg-crimson-star/20 shadow-[0_0_16px_rgba(185,28,43,0.28)]"
                        : "border-ink-silver/15 bg-fog-abyss/70 hover:border-ink-silver/35"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="relative flex h-11 w-11 shrink-0 flex-col justify-between overflow-hidden rounded-xl border p-1.5 shadow-inner"
                      style={{
                        background: swatch.previewBg,
                        borderColor: swatch.previewBorder,
                      }}
                    >
                      {swatch.previewAccent && (
                        <span
                          className="h-1.5 w-5 rounded-full"
                          style={{ backgroundColor: swatch.previewAccent }}
                        />
                      )}
                      {swatch.previewInk && (
                        <span className="space-y-1">
                          <span
                            className="block h-1 w-full rounded-full opacity-50"
                            style={{ backgroundColor: swatch.previewInk }}
                          />
                          <span
                            className="block h-1 w-4/5 rounded-full opacity-35"
                            style={{ backgroundColor: swatch.previewInk }}
                          />
                        </span>
                      )}
                    </span>

                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-1">
                        <span className="truncate text-xs font-semibold text-ink-parchment">
                          {swatch.name}
                        </span>
                        {selected && (
                          <Check className="h-3.5 w-3.5 shrink-0 text-crimson-flare" />
                        )}
                      </span>
                      <span className="mt-0.5 block line-clamp-1 text-[11px] text-ink-silver">
                        {swatch.tagline}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Light / Dark Mode Toggle */}
        {showModeSection && (
          <div className="mt-5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-ash">
                Appearance Mode
              </span>
              {activeSwatch.alwaysDark && activeSwatch.alwaysDarkNote && (
                <span className="text-[11px] text-astral-gold">
                  {activeSwatch.alwaysDarkNote}
                </span>
              )}
            </div>
            {!activeSwatch.alwaysDark && (
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    {
                      id: "light" as AppearanceMode,
                      label: activeSwatch.lightLabel ?? "Light",
                      icon: Sun,
                    },
                    {
                      id: "dark" as AppearanceMode,
                      label: activeSwatch.darkLabel ?? "Dark",
                      icon: Moon,
                    },
                  ] as const
                ).map(({ id, label, icon: Icon }) => {
                  const active = prefs.mode === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => onUpdate({ mode: id })}
                      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs transition ${
                        active ? "crimson-pill-active" : "crimson-pill"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Font & Size Controls */}
        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-ash">
              Reading Font
            </div>
            <div className="grid grid-cols-2 gap-2">
              {FONTS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => onUpdate({ font: f.id })}
                  className={`min-h-11 rounded-xl px-3 py-2 text-xs font-medium transition ${
                    f.id === "serif" ? "font-serif" : "font-sans"
                  } ${
                    prefs.font === f.id
                      ? "crimson-pill-active"
                      : "crimson-pill text-ink-silver"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-ash">
              Text Size
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {SIZES.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onUpdate({ size: s.id })}
                  className={`min-h-11 rounded-xl px-2 py-2 text-xs font-medium transition ${
                    prefs.size === s.id
                      ? "crimson-pill-active"
                      : "crimson-pill text-ink-silver"
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
