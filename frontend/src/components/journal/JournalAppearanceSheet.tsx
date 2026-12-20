import type {
  JournalPreferences,
  JournalPreferencesUpdate,
  JournalTheme,
} from "../../types";
import {
  AppearanceSheet,
  type AppearanceSwatch,
} from "../ui/AppearanceSheet";

interface JournalAppearanceSheetProps {
  open: boolean;
  prefs: JournalPreferences;
  onUpdate: (patch: JournalPreferencesUpdate) => void;
  onClose: () => void;
}

const JOURNAL_SWATCHES: AppearanceSwatch<JournalTheme>[] = [
  {
    id: "default",
    name: "Default (Clean)",
    tagline: "Unthemed, soft contrast & calm reading",
    lightLabel: "Soft Light",
    darkLabel: "Soft Dark",
    previewBg: "#f7f7f5",
    previewInk: "#20242a",
    previewAccent: "#2563eb",
    previewBorder: "#e5e7eb",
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
    previewBorder: "#b8955c",
  },
  {
    id: "sefirah",
    name: "Sefirah Castle",
    tagline: "Live gray fog canvas & prayer stars",
    alwaysDark: true,
    alwaysDarkNote: "Sefirah Castle is always dark",
    previewBg: "#0d1220",
    previewInk: "#eae4d8",
    previewAccent: "#e63946",
    previewBorder: "#c8a96e",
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
    previewBorder: "#7098ca",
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
    previewBorder: "#2a303c",
  },
];

export function JournalAppearanceSheet({
  open,
  prefs,
  onUpdate,
  onClose,
}: JournalAppearanceSheetProps) {
  return (
    <AppearanceSheet
      open={open}
      title="Journal Style & Reading"
      subtitle="Changes apply live and sync across your devices."
      ariaLabel="Journal style and reading settings"
      themeSectionLabel="Style Theme"
      swatches={JOURNAL_SWATCHES}
      swatchLayout="rows"
      prefs={prefs}
      onUpdate={onUpdate}
      onClose={onClose}
    />
  );
}
