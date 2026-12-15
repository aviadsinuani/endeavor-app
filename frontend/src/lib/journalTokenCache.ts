/**
 * Tiny decoupled registry for clearing RAM-only journal storage tokens
 * (Google Drive & GitHub) without statically pulling sync engines into
 * App.tsx or AccountPanel chunks.
 */
type JournalTokenProvider = "google_drive" | "github";

const clearers = new Map<JournalTokenProvider, () => void>();

export function registerJournalTokenClearer(
  provider: JournalTokenProvider,
  clearFn: () => void
): void {
  clearers.set(provider, clearFn);
}

export function clearJournalToken(provider: JournalTokenProvider): void {
  clearers.get(provider)?.();
}

export function clearAllJournalTokens(): void {
  for (const clearFn of clearers.values()) {
    clearFn();
  }
}
