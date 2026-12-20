import type { ReactNode } from "react";
import type { WikiFolderGroup, WikiPage } from "../../../lib/wikiGraph";
import type { WikiPreferences } from "../../../types";

export type WikiViewMode = "graph" | "reader";

export interface WikiShellProps {
  prefs: WikiPreferences;
  vaultTitle: string;
  repoLabel: string | null;
  pageCount: number;
  linkCount: number;
  viewMode: WikiViewMode;
  syncing: boolean;
  lastSyncedLabel: string | null;
  pages: WikiPage[];
  folders: WikiFolderGroup[];
  activePage: WikiPage | null;
  backlinks: WikiPage[];
  canGoBack: boolean;
  canGoForward: boolean;
  graphSlot: ReactNode;
  onSelectViewMode: (mode: WikiViewMode) => void;
  onSelectPage: (pageId: string) => void;
  onWikiLinkClick: (target: string) => void;
  onGoBack: () => void;
  onGoForward: () => void;
  onOpenLocalGraph: (pageId: string) => void;
  onSync: () => void;
  onOpenAppearance: () => void;
  onToggleMode: () => void;
}

export function getWikiReadingClasses(prefs: WikiPreferences): string {
  const family =
    prefs.font === "serif" ? "font-reading-serif" : "font-reading-sans";
  const size =
    prefs.size === "sm"
      ? "text-sm leading-7"
      : prefs.size === "lg"
        ? "text-[17px] leading-9"
        : "text-[15px] sm:text-base leading-8";
  return `${family} ${size}`;
}
