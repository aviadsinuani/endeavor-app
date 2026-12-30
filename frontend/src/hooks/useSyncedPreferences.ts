import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { AuthMeResponse, User } from "../types";

export interface SyncedPreferencesConfig<
  T extends { theme: string },
  TPatch extends Partial<T>,
> {
  storageKeyPrefix: string;
  userField: "journal_prefs" | "wiki_prefs" | "chat_prefs";
  defaults: T;
  sanitize: (raw: unknown) => T;
  equals: (a: T, b: T) => boolean;
  saveToServer: (patch: TPatch) => Promise<User>;
  cacheName?: string;
  chunkPrefix?: string;
}

export function readLocalSyncedPrefs<T>(
  storageKeyPrefix: string,
  userId: number,
  sanitize: (raw: unknown) => T
): T | null {
  try {
    const raw = window.localStorage.getItem(`${storageKeyPrefix}:${userId}`);
    if (!raw) return null;
    return sanitize(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function writeLocalSyncedPrefs<T>(
  storageKeyPrefix: string,
  userId: number,
  prefs: T
): void {
  try {
    window.localStorage.setItem(
      `${storageKeyPrefix}:${userId}`,
      JSON.stringify(prefs)
    );
  } catch {
    // Ignore storage quota or private-browsing errors
  }
}

export async function pruneUnusedCachedThemeChunks(
  cacheName: string,
  chunkPrefix: string,
  activeTheme: string
): Promise<void> {
  try {
    if (typeof window === "undefined" || !("caches" in window)) return;
    const cache = await window.caches.open(cacheName);
    const requests = await cache.keys();
    const keepToken =
      activeTheme === "default" ? null : `${chunkPrefix}${activeTheme}`;

    await Promise.all(
      requests.map((req) => {
        if (!req.url.includes(chunkPrefix)) return Promise.resolve();
        if (keepToken && req.url.includes(keepToken)) return Promise.resolve();
        return cache.delete(req);
      })
    );
  } catch {
    // Ignore Cache Storage errors in private browsing or unsupported environments
  }
}

/**
 * Generic hybrid per-user preference store (shared by Journal & Wiki):
 * - Reads localStorage synchronously on mount (zero flash, offline-ready)
 * - Hydrates/reconciles with server prefs from GET /api/auth/me
 * - Optimistically updates UI + localStorage + TanStack Query cache outside setState
 * - Persists via PATCH in the background and prunes stale optional theme chunks
 */
export function useSyncedPreferences<
  T extends { theme: string },
  TPatch extends Partial<T>,
>(
  config: SyncedPreferencesConfig<T, TPatch>,
  userId: number,
  serverPrefs?: T
) {
  const {
    storageKeyPrefix,
    userField,
    defaults,
    sanitize,
    equals,
    saveToServer,
    cacheName,
    chunkPrefix,
  } = config;

  const queryClient = useQueryClient();
  const pendingWritesRef = useRef(0);
  const lastUserIdRef = useRef(userId);

  const [prefs, setPrefs] = useState<T>(() => {
    const local = readLocalSyncedPrefs(storageKeyPrefix, userId, sanitize);
    if (local) return local;
    if (serverPrefs) return sanitize(serverPrefs);
    return { ...defaults };
  });

  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  useEffect(() => {
    if (lastUserIdRef.current === userId) return;
    lastUserIdRef.current = userId;
    const local = readLocalSyncedPrefs(storageKeyPrefix, userId, sanitize);
    if (local) {
      prefsRef.current = local;
      setPrefs(local);
    } else if (serverPrefs) {
      const normalized = sanitize(serverPrefs);
      prefsRef.current = normalized;
      setPrefs(normalized);
      writeLocalSyncedPrefs(storageKeyPrefix, userId, normalized);
    } else {
      const reset = { ...defaults };
      prefsRef.current = reset;
      setPrefs(reset);
    }
  }, [defaults, sanitize, serverPrefs, storageKeyPrefix, userId]);

  useEffect(() => {
    if (!serverPrefs || pendingWritesRef.current > 0) return;
    const normalized = sanitize(serverPrefs);
    const local = readLocalSyncedPrefs(storageKeyPrefix, userId, sanitize);
    if (!local || !equals(local, normalized)) {
      prefsRef.current = normalized;
      setPrefs(normalized);
      writeLocalSyncedPrefs(storageKeyPrefix, userId, normalized);
      if (cacheName && chunkPrefix) {
        void pruneUnusedCachedThemeChunks(
          cacheName,
          chunkPrefix,
          normalized.theme
        );
      }
    }
  }, [
    cacheName,
    chunkPrefix,
    equals,
    sanitize,
    serverPrefs,
    storageKeyPrefix,
    userId,
  ]);

  const updatePrefs = useCallback(
    (patch: TPatch) => {
      const prev = prefsRef.current;
      const next = sanitize({ ...prev, ...patch });
      prefsRef.current = next;
      setPrefs(next);

      writeLocalSyncedPrefs(storageKeyPrefix, userId, next);
      if (
        cacheName &&
        chunkPrefix &&
        patch.theme !== undefined &&
        patch.theme !== prev.theme
      ) {
        void pruneUnusedCachedThemeChunks(cacheName, chunkPrefix, next.theme);
      }

      queryClient.setQueryData<AuthMeResponse>(["auth", "me"], (old) => {
        if (!old?.user) return old;
        return {
          ...old,
          user: {
            ...old.user,
            [userField]: next,
          },
        };
      });

      pendingWritesRef.current += 1;
      void saveToServer(patch)
        .then((updatedUser) => {
          const confirmedRaw = updatedUser[userField];
          if (confirmedRaw) {
            const confirmed = sanitize(confirmedRaw);
            writeLocalSyncedPrefs(storageKeyPrefix, userId, confirmed);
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
    [
      cacheName,
      chunkPrefix,
      queryClient,
      sanitize,
      saveToServer,
      storageKeyPrefix,
      userField,
      userId,
    ]
  );

  return { prefs, updatePrefs };
}
