import { accountApi } from "../api";
import type {
  WikiFont,
  WikiMode,
  WikiPreferences,
  WikiPreferencesUpdate,
  WikiSize,
  WikiTheme,
} from "../types";
import {
  pruneUnusedCachedThemeChunks,
  useSyncedPreferences,
  type SyncedPreferencesConfig,
} from "./useSyncedPreferences";

export const DEFAULT_WIKI_PREFS: WikiPreferences = {
  theme: "default",
  mode: "light",
  font: "sans",
  size: "md",
};

const STORAGE_PREFIX = "endeavor:wiki_prefs";
const THEME_CACHE_NAME = "endeavor-wiki-themes";
const CHUNK_PREFIX = "wiki-theme-";

const VALID_THEMES = new Set<WikiTheme>([
  "default",
  "echoes",
  "tower",
  "chanis",
  "scriptorium",
  "mindisland",
]);
const VALID_MODES = new Set<WikiMode>(["light", "dark"]);
const VALID_FONTS = new Set<WikiFont>(["sans", "serif"]);
const VALID_SIZES = new Set<WikiSize>(["sm", "md", "lg"]);

function sanitizeWikiPrefs(raw: unknown): WikiPreferences {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_WIKI_PREFS };
  const obj = raw as Record<string, unknown>;
  return {
    theme: VALID_THEMES.has(obj.theme as WikiTheme)
      ? (obj.theme as WikiTheme)
      : DEFAULT_WIKI_PREFS.theme,
    mode: VALID_MODES.has(obj.mode as WikiMode)
      ? (obj.mode as WikiMode)
      : DEFAULT_WIKI_PREFS.mode,
    font: VALID_FONTS.has(obj.font as WikiFont)
      ? (obj.font as WikiFont)
      : DEFAULT_WIKI_PREFS.font,
    size: VALID_SIZES.has(obj.size as WikiSize)
      ? (obj.size as WikiSize)
      : DEFAULT_WIKI_PREFS.size,
  };
}

function wikiPrefsEqual(a: WikiPreferences, b: WikiPreferences): boolean {
  return (
    a.theme === b.theme &&
    a.mode === b.mode &&
    a.font === b.font &&
    a.size === b.size
  );
}

const WIKI_PREFS_CONFIG: SyncedPreferencesConfig<
  WikiPreferences,
  WikiPreferencesUpdate
> = {
  storageKeyPrefix: STORAGE_PREFIX,
  userField: "wiki_prefs",
  defaults: DEFAULT_WIKI_PREFS,
  sanitize: sanitizeWikiPrefs,
  equals: wikiPrefsEqual,
  saveToServer: (patch) => accountApi.updateWikiPreferences(patch),
  cacheName: THEME_CACHE_NAME,
  chunkPrefix: CHUNK_PREFIX,
};

export function pruneUnusedWikiThemeCache(
  activeTheme: WikiTheme
): Promise<void> {
  return pruneUnusedCachedThemeChunks(
    THEME_CACHE_NAME,
    CHUNK_PREFIX,
    activeTheme
  );
}

export function useWikiPreferences(
  userId: number,
  serverPrefs?: WikiPreferences
) {
  return useSyncedPreferences(WIKI_PREFS_CONFIG, userId, serverPrefs);
}
