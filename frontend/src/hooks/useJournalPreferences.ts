import { accountApi } from "../api";
import type {
  JournalFont,
  JournalMode,
  JournalPreferences,
  JournalPreferencesUpdate,
  JournalSize,
  JournalStorageProvider,
  JournalTheme,
} from "../types";
import {
  pruneUnusedCachedThemeChunks,
  readLocalSyncedPrefs,
  useSyncedPreferences,
  writeLocalSyncedPrefs,
  type SyncedPreferencesConfig,
} from "./useSyncedPreferences";

export const DEFAULT_JOURNAL_PREFS: JournalPreferences = {
  theme: "default",
  mode: "light",
  font: "sans",
  size: "md",
  storage_provider: "google_drive",
};

const STORAGE_PREFIX = "endeavor:journal_prefs";
const THEME_CACHE_NAME = "endeavor-journal-themes";
const CHUNK_PREFIX = "journal-theme-";

const VALID_THEMES = new Set<JournalTheme>([
  "default",
  "roselle",
  "sefirah",
  "quill",
  "nighthawk",
]);
const VALID_MODES = new Set<JournalMode>(["light", "dark"]);
const VALID_FONTS = new Set<JournalFont>(["sans", "serif"]);
const VALID_SIZES = new Set<JournalSize>(["sm", "md", "lg"]);
const VALID_STORAGE_PROVIDERS = new Set<JournalStorageProvider>([
  "google_drive",
  "github",
]);

function sanitizeJournalPrefs(raw: unknown): JournalPreferences {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_JOURNAL_PREFS };
  const obj = raw as Record<string, unknown>;
  return {
    theme: VALID_THEMES.has(obj.theme as JournalTheme)
      ? (obj.theme as JournalTheme)
      : DEFAULT_JOURNAL_PREFS.theme,
    mode: VALID_MODES.has(obj.mode as JournalMode)
      ? (obj.mode as JournalMode)
      : DEFAULT_JOURNAL_PREFS.mode,
    font: VALID_FONTS.has(obj.font as JournalFont)
      ? (obj.font as JournalFont)
      : DEFAULT_JOURNAL_PREFS.font,
    size: VALID_SIZES.has(obj.size as JournalSize)
      ? (obj.size as JournalSize)
      : DEFAULT_JOURNAL_PREFS.size,
    storage_provider: VALID_STORAGE_PROVIDERS.has(
      obj.storage_provider as JournalStorageProvider
    )
      ? (obj.storage_provider as JournalStorageProvider)
      : DEFAULT_JOURNAL_PREFS.storage_provider,
  };
}

function journalPrefsEqual(
  a: JournalPreferences,
  b: JournalPreferences
): boolean {
  return (
    a.theme === b.theme &&
    a.mode === b.mode &&
    a.font === b.font &&
    a.size === b.size &&
    a.storage_provider === b.storage_provider
  );
}

const JOURNAL_PREFS_CONFIG: SyncedPreferencesConfig<
  JournalPreferences,
  JournalPreferencesUpdate
> = {
  storageKeyPrefix: STORAGE_PREFIX,
  userField: "journal_prefs",
  defaults: DEFAULT_JOURNAL_PREFS,
  sanitize: sanitizeJournalPrefs,
  equals: journalPrefsEqual,
  saveToServer: (patch) => accountApi.updatePreferences(patch),
  cacheName: THEME_CACHE_NAME,
  chunkPrefix: CHUNK_PREFIX,
};

export function patchLocalJournalPrefs(
  userId: number,
  patch: JournalPreferencesUpdate
): JournalPreferences {
  const base =
    readLocalSyncedPrefs(STORAGE_PREFIX, userId, sanitizeJournalPrefs) ?? {
      ...DEFAULT_JOURNAL_PREFS,
    };
  const merged = sanitizeJournalPrefs({ ...base, ...patch });
  writeLocalSyncedPrefs(STORAGE_PREFIX, userId, merged);
  return merged;
}

export function pruneUnusedThemeCache(activeTheme: JournalTheme): Promise<void> {
  return pruneUnusedCachedThemeChunks(
    THEME_CACHE_NAME,
    CHUNK_PREFIX,
    activeTheme
  );
}

export function useJournalPreferences(
  userId: number,
  serverPrefs?: JournalPreferences
) {
  return useSyncedPreferences(JOURNAL_PREFS_CONFIG, userId, serverPrefs);
}
