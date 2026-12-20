import type {
  WikiPreferences,
  WikiPreferencesUpdate,
  WikiTheme,
} from "../../types";
import {
  AppearanceSheet,
  type AppearanceSwatch,
} from "../ui/AppearanceSheet";

interface WikiAppearanceSheetProps {
  open: boolean;
  prefs: WikiPreferences;
  onUpdate: (patch: WikiPreferencesUpdate) => void;
  onClose: () => void;
}

const WIKI_SWATCHES: AppearanceSwatch<WikiTheme>[] = [
  {
    id: "default",
    name: "Default",
    tagline: "Clean, unthemed soft light & dark",
    lightLabel: "Light",
    darkLabel: "Dark",
    previewBg: "linear-gradient(135deg, #f7f7f5 50%, #171a21 50%)",
    previewBorder: "#94a3b8",
  },
  {
    id: "echoes",
    name: "Hall of Echoes",
    tagline: "Sefirah Castle bronze, mist & astral stars",
    alwaysDark: true,
    previewBg: "linear-gradient(135deg, #141926, #07080e)",
    previewBorder: "rgba(200, 169, 110, 0.65)",
  },
  {
    id: "tower",
    name: "White Tower",
    tagline: "Gilded brass orrery & omniscient eye",
    alwaysDark: true,
    previewBg: "linear-gradient(135deg, #1b202e, #0d1018)",
    previewBorder: "rgba(212, 179, 114, 0.72)",
  },
  {
    id: "chanis",
    name: "Chanis Gate",
    tagline: "Bolted steel vault & sealed dossiers",
    alwaysDark: true,
    previewBg: "linear-gradient(135deg, #252c3a, #0c1017)",
    previewBorder: "#596782",
  },
  {
    id: "scriptorium",
    name: "Scriptorium",
    tagline: "Emerald banker's lamp, mahogany & folio",
    lightLabel: "Warm Folio",
    darkLabel: "Study Dark",
    previewBg: "linear-gradient(135deg, #211812 52%, #f5ebd4 52%)",
    previewBorder: "#8c693c",
  },
  {
    id: "mindisland",
    name: "Mind Island",
    tagline: "Luminous glass pavilion & crystal spires",
    alwaysDark: true,
    previewBg: "linear-gradient(135deg, #14223b, #080d17)",
    previewBorder: "rgba(186, 212, 248, 0.55)",
  },
];

export function WikiAppearanceSheet({
  open,
  prefs,
  onUpdate,
  onClose,
}: WikiAppearanceSheetProps) {
  return (
    <AppearanceSheet
      open={open}
      title="Library Style & Reading"
      subtitle="Changes apply live and sync to your account."
      ariaLabel="Library appearance and style"
      themeSectionLabel="Theme (6)"
      swatches={WIKI_SWATCHES}
      swatchLayout="tiles"
      prefs={prefs}
      onUpdate={onUpdate}
      onClose={onClose}
    />
  );
}
