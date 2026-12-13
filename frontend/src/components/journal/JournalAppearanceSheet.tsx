import { useEffect } from "react";
import { Check, Moon, Sun, X } from "lucide-react";
import type {
  JournalFont,
  JournalMode,
  JournalPreferences,
  JournalPreferencesUpdate,
  JournalSize,
  JournalTheme,
} from "../../types";

interface JournalAppearanceSheetProps {
  open: boolean;
  prefs: JournalPreferences;
  onUpdate: (patch: JournalPreferencesUpdate) => void;
  onClose: () => void;
}

interface ThemeSwatch {
  id: JournalTheme;
  name: string;
  tagline: string;
  lightLabel: string;
  darkLabel: string;
  alwaysDark?: boolean;
  previewBg: string;
  previewInk: string;
  previewAccent: string;
  previewDetail: string;
}

const THEME_SWATCHES: ThemeSwatch[] = [
  {
    id: "default",
    name: "Default (Clean)",
    tagline: "Unthemed, soft contrast & calm reading",
    lightLabel: "Soft Light",
    darkLabel: "Soft Dark",
    previewBg: "#f7f7f5",
    previewInk: "#20242a",
    previewAccent: "#2563eb",
    previewDetail: "#e5e7eb",
  },
  {
    id: "roselle",
    name: "Roselle's Diary",
    tagline: "Ragged goatskin vellum & wax seal",
    lightLabel: "Daylight Hide",
    darkLabel: "Candlelight",
    previewBg: "#e4cfa2",
    previewInk: "#281b11",
    previewAccent: "#8f141e",
    previewDetail: "#b8955c",
  },
  {
    id: "sefirah",
    name: "Sefirah Castle",
    tagline: "Live gray fog canvas & prayer stars",
    lightLabel: "Always Dark",
    darkLabel: "Above the Fog",
    alwaysDark: true,
    previewBg: "#0d1220",
    previewInk: "#eae4d8",
    previewAccent: "#e63946",
    previewDetail: "#c8a96e",
  },
  {
    id: "quill",
    name: "0-08: Real Notebook",
    tagline: "2-page spread & baseline-locked lines",
    lightLabel: "Cream Paper",
    darkLabel: "Dark Paper",
    previewBg: "#fbf7ee",
    previewInk: "#1d1a17",
    previewAccent: "#c77c7e",
    previewDetail: "#7098ca",
  },
  {
    id: "nighthawk",
    name: "Nighthawk Cabinet",
    tagline: "Steel drawer, manila folders & corkboard",
    lightLabel: "Manila Day",
    darkLabel: "Noir Slate",
    previewBg: "#e1ca9b",
    previewInk: "#1e1914",
    previewAccent: "#1f6b47",
    previewDetail: "#2a303c",
  },
];

export function JournalAppearanceSheet({
  open,
  prefs,
  onUpdate,
  onClose,
}: JournalAppearanceSheetProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const activeSwatch =
    THEME_SWATCHES.find((item) => item.id === prefs.theme) ?? THEME_SWATCHES[0];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 backdrop-blur-xs sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Journal style and reading settings"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sefirah-card mist-emerge max-h-[88dvh] w-full overflow-y-auto rounded-t-3xl border border-ink-silver/20 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] text-ink-parchment sm:max-w-lg sm:rounded-2xl sm:p-6">
        <div className="mb-4 flex items-center justify-between gap-2">
          <div>
            <h3 className="font-mystic text-base font-semibold text-ink-parchment">
              Journal Style &amp; Reading
            </h3>
            <p className="text-xs text-ink-silver">
              Changes apply live and sync across your devices.
            </p>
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

        {/* 5 Visual Swatch Cards */}
        <div className="space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-ash">
            Style Theme
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {THEME_SWATCHES.map((swatch) => {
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
                  {/* Mini visual swatch thumbnail */}
                  <span
                    aria-hidden="true"
                    className="relative flex h-11 w-11 shrink-0 flex-col justify-between overflow-hidden rounded-xl border p-1.5 shadow-inner"
                    style={{
                      backgroundColor: swatch.previewBg,
                      borderColor: swatch.previewDetail,
                    }}
                  >
                    <span
                      className="h-1.5 w-5 rounded-full"
                      style={{ backgroundColor: swatch.previewAccent }}
                    />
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
        </div>

        {/* Light / Dark Mode Toggle */}
        <div className="mt-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-ash">
              Appearance Mode
            </span>
            {activeSwatch.alwaysDark && (
              <span className="text-[11px] text-astral-gold">
                Sefirah Castle is always dark
              </span>
            )}
          </div>
          {!activeSwatch.alwaysDark && (
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  {
                    id: "light" as JournalMode,
                    label: activeSwatch.lightLabel,
                    icon: Sun,
                  },
                  {
                    id: "dark" as JournalMode,
                    label: activeSwatch.darkLabel,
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

        {/* Font & Size Controls */}
        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <span className="block text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-ash">
              Reading Font
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { id: "sans" as JournalFont, label: "Clean Sans", cls: "font-reading-sans" },
                  { id: "serif" as JournalFont, label: "Book Serif", cls: "font-reading-serif" },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onUpdate({ font: item.id })}
                  className={`min-h-11 rounded-xl px-3 py-2 text-xs transition ${item.cls} ${
                    prefs.font === item.id ? "crimson-pill-active" : "crimson-pill"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <span className="block text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-ash">
              Text Size
            </span>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: "sm" as JournalSize, label: "Small" },
                  { id: "md" as JournalSize, label: "Medium" },
                  { id: "lg" as JournalSize, label: "Large" },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onUpdate({ size: item.id })}
                  className={`min-h-11 rounded-xl px-2 py-2 text-xs transition ${
                    prefs.size === item.id ? "crimson-pill-active" : "crimson-pill"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
