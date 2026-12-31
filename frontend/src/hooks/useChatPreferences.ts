import { accountApi } from "../api";
import type {
  ChatAutonomyMode,
  ChatPreferences,
  ChatPreferencesUpdate,
  ChatTheme,
} from "../types";
import {
  useSyncedPreferences,
  type SyncedPreferencesConfig,
} from "./useSyncedPreferences";

export const DEFAULT_CHAT_PREFS: ChatPreferences = {
  theme: "default",
  stage_collapsed: false,
  auto_apply_safe: false,
  autonomy_mode: "review",
  fallback_instructions: "",
};

export const CHAT_PREFS_STORAGE_PREFIX = "endeavor:chat_prefs";
const MAX_FALLBACK_INSTRUCTIONS_LEN = 4000;

export const VALID_CHAT_AUTONOMY_MODES = new Set<ChatAutonomyMode>([
  "review",
  "safe_auto",
  "free_range",
]);

export const VALID_CHAT_THEMES = new Set<ChatTheme>([
  "default",
  "medieval",
  "monk",
  "reinette",
  "crane",
  "azik",
  "doll",
  "hela",
  "lantern",
]);

export function sanitizeChatPrefs(raw: unknown): ChatPreferences {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_CHAT_PREFS };
  const obj = raw as Record<string, unknown>;
  const fallbackRaw =
    typeof obj.fallback_instructions === "string"
      ? obj.fallback_instructions.slice(0, MAX_FALLBACK_INSTRUCTIONS_LEN)
      : DEFAULT_CHAT_PREFS.fallback_instructions;

  const legacyAutoApply =
    typeof obj.auto_apply_safe === "boolean"
      ? obj.auto_apply_safe
      : DEFAULT_CHAT_PREFS.auto_apply_safe;

  const autonomyMode: ChatAutonomyMode = VALID_CHAT_AUTONOMY_MODES.has(
    obj.autonomy_mode as ChatAutonomyMode
  )
    ? (obj.autonomy_mode as ChatAutonomyMode)
    : legacyAutoApply
      ? "safe_auto"
      : "review";

  return {
    theme: VALID_CHAT_THEMES.has(obj.theme as ChatTheme)
      ? (obj.theme as ChatTheme)
      : DEFAULT_CHAT_PREFS.theme,
    stage_collapsed:
      typeof obj.stage_collapsed === "boolean"
        ? obj.stage_collapsed
        : DEFAULT_CHAT_PREFS.stage_collapsed,
    auto_apply_safe: autonomyMode !== "review",
    autonomy_mode: autonomyMode,
    fallback_instructions: fallbackRaw,
  };
}

function chatPrefsEqual(a: ChatPreferences, b: ChatPreferences): boolean {
  return (
    a.theme === b.theme &&
    a.stage_collapsed === b.stage_collapsed &&
    a.auto_apply_safe === b.auto_apply_safe &&
    a.autonomy_mode === b.autonomy_mode &&
    a.fallback_instructions === b.fallback_instructions
  );
}

const CHAT_PREFS_CONFIG: SyncedPreferencesConfig<
  ChatPreferences,
  ChatPreferencesUpdate
> = {
  storageKeyPrefix: CHAT_PREFS_STORAGE_PREFIX,
  userField: "chat_prefs",
  defaults: DEFAULT_CHAT_PREFS,
  sanitize: sanitizeChatPrefs,
  equals: chatPrefsEqual,
  saveToServer: (patch) => accountApi.updateChatPreferences(patch),
};

export function useChatPreferences(
  userId: number,
  serverPrefs?: ChatPreferences
) {
  return useSyncedPreferences(CHAT_PREFS_CONFIG, userId, serverPrefs);
}
