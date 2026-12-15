import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { accountApi } from "../api";
import type {
  AuthMeResponse,
  JournalFont,
  JournalMode,
  JournalPreferences,
  JournalPreferencesUpdate,
  JournalSize,
  JournalStorageProvider,
  JournalTheme,
} from "../types";

export const DEFAULT_JOURNAL_PREFS: JournalPreferences = {
  theme: "default",
  mode: "light",
  font: "sans",
  size: "md",
  storage_provider: "google_drive",
};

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

function storageKey(userId: number): string {
  return `endeavor:journal_prefs:${userId}`;
}

function sanitizePrefs(raw: unknown): JournalPreferences {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_JOURNAL_PREFS };
  const obj = raw as Record<string, unknown>;
  const theme = VALID_THEMES.has(obj.theme as JournalTheme)
    ? (obj.theme as JournalTheme)
    : DEFAULT_JOURNAL_PREFS.theme;
  const mode = VALID_MODES.has(obj.mode as JournalMode)
    ? (obj.mode as JournalMode)
    : DEFAULT_JOURNAL_PREFS.mode;
  const font = VALID_FONTS.has(obj.font as JournalFont)
    ? (obj.font as JournalFont)
    : DEFAULT_JOURNAL_PREFS.font;
  const size = VALID_SIZES.has(obj.size as JournalSize)
    ? (obj.size as JournalSize)
    : DEFAULT_JOURNAL_PREFS.size;
  const storage_provider = VALID_STORAGE_PROVIDERS.has(
    obj.storage_provider as JournalStorageProvider
  )
    ? (obj.storage_provider as JournalStorageProvider)
    : DEFAULT_JOURNAL_PREFS.storage_provider;
  return { theme, mode, font, size, storage_provider };
}

function readLocalPrefs(userId: number): JournalPreferences | null {
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) return null;
    return sanitizePrefs(JSON.parse(raw));
  } catch {
    return null;
  }
}

function writeLocalPrefs(userId: number, prefs: JournalPreferences): void {
  try {
    window.localStorage.setItem(storageKey(userId), JSON.stringify(prefs));
  } catch {
    // Ignore storage quota or private-browsing errors
  }
}

export function patchLocalJournalPrefs(
  userId: number,
  patch: JournalPreferencesUpdate
): JournalPreferences {
  const base = readLocalPrefs(userId) ?? { ...DEFAULT_JOURNAL_PREFS };
  const merged = sanitizePrefs({ ...base, ...patch });
  writeLocalPrefs(userId, merged);
  return merged;
}

const THEME_CACHE_NAME = "endeavor-journal-themes";

export async function pruneUnusedThemeCache(
  activeTheme: JournalTheme
): Promise<void> {
  try {
    if (typeof window === "undefined" || !("caches" in window)) return;
    const cache = await window.caches.open(THEME_CACHE_NAME);
    const requests = await cache.keys();
    const keepToken =
      activeTheme === "default" ? null : `journal-theme-${activeTheme}`;

    await Promise.all(
      requests.map((req) => {
        if (!req.url.includes("journal-theme-")) return Promise.resolve();
        if (keepToken && req.url.includes(keepToken)) return Promise.resolve();
        return cache.delete(req);
      })
    );
  } catch {
    // Ignore Cache Storage errors in private browsing or unsupported environments
  }
}

function prefsEqual(a: JournalPreferences, b: JournalPreferences): boolean {
  return (
    a.theme === b.theme &&
    a.mode === b.mode &&
    a.font === b.font &&
    a.size === b.size &&
    a.storage_provider === b.storage_provider
  );
}

/**
 * Hybrid per-user Journal preference store:
 * - Reads localStorage synchronously on mount (zero theme flash, full offline support)
 * - Hydrates/reconciles with user.journal_prefs from GET /api/auth/me
 * - Optimistically updates UI + localStorage + TanStack Query cache on change
 * - Persists via PATCH /api/account/preferences in the background
 */
export function useJournalPreferences(
  userId: number,
  serverPrefs?: JournalPreferences
) {
  const queryClient = useQueryClient();
  const pendingWritesRef = useRef(0);
  const lastUserIdRef = useRef(userId);

  const [prefs, setPrefs] = useState<JournalPreferences>(() => {
    const local = readLocalPrefs(userId);
    if (local) return local;
    if (serverPrefs) return sanitizePrefs(serverPrefs);
    return { ...DEFAULT_JOURNAL_PREFS };
  });

  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  // Switch cleanly when active account changes
  useEffect(() => {
    if (lastUserIdRef.current === userId) return;
    lastUserIdRef.current = userId;
    const local = readLocalPrefs(userId);
    if (local) {
      prefsRef.current = local;
      setPrefs(local);
    } else if (serverPrefs) {
      const normalized = sanitizePrefs(serverPrefs);
      prefsRef.current = normalized;
      setPrefs(normalized);
      writeLocalPrefs(userId, normalized);
    } else {
      const defaults = { ...DEFAULT_JOURNAL_PREFS };
      prefsRef.current = defaults;
      setPrefs(defaults);
    }
  }, [userId, serverPrefs]);

  // Reconcile server prefs when hydrated from /api/auth/me (unless user just changed locally)
  useEffect(() => {
    if (!serverPrefs || pendingWritesRef.current > 0) return;
    const normalized = sanitizePrefs(serverPrefs);
    const local = readLocalPrefs(userId);
    if (!local || !prefsEqual(local, normalized)) {
      prefsRef.current = normalized;
      setPrefs(normalized);
      writeLocalPrefs(userId, normalized);
      void pruneUnusedThemeCache(normalized.theme);
    }
  }, [userId, serverPrefs]);

  const updatePrefs = useCallback(
    (patch: JournalPreferencesUpdate) => {
      const prev = prefsRef.current;
      const next = sanitizePrefs({ ...prev, ...patch });
      prefsRef.current = next;
      setPrefs(next);

      // Perform all side effects outside setState updater (React 19 StrictMode pure)
      writeLocalPrefs(userId, next);
      if (patch.theme !== undefined && patch.theme !== prev.theme) {
        void pruneUnusedThemeCache(next.theme);
      }

      queryClient.setQueryData<AuthMeResponse>(["auth", "me"], (old) => {
        if (!old?.user) return old;
        return {
          ...old,
          user: {
            ...old.user,
            journal_prefs: next,
          },
        };
      });

      pendingWritesRef.current += 1;
      void accountApi
        .updatePreferences(patch)
        .then((updatedUser) => {
          if (updatedUser.journal_prefs) {
            const confirmed = sanitizePrefs(updatedUser.journal_prefs);
            writeLocalPrefs(userId, confirmed);
            queryClient.setQueryData<AuthMeResponse>(["auth", "me"], (old) =>
              old ? { ...old, user: updatedUser } : old
            );
          }
        })
        .catch(() => {
          // Offline or transient network error — keep optimistic localStorage state
        })
        .finally(() => {
          pendingWritesRef.current = Math.max(0, pendingWritesRef.current - 1);
        });
    },
    [queryClient, userId]
  );

  return { prefs, updatePrefs };
}
