import { describe, expect, it } from "vitest";
import {
  CHAT_PROVIDER_ORDER,
  CHAT_PROVIDER_PRESETS,
} from "../../components/account/ChatProviderCard";
import {
  formatChatActionMeta,
  isActionReversible,
} from "../../components/chat/ChatActionCard";
import {
  MESSENGER_ORDER,
  MESSENGER_STYLES,
  classifyChatCitation,
  getMessengerStyle,
} from "../../components/chat/messengerCatalog";
import {
  DEFAULT_CHAT_PREFS,
  sanitizeChatPrefs,
} from "../../hooks/useChatPreferences";
import type { ChatProposedAction, ChatTheme } from "../../types";

describe("Stage 24C — Messenger Catalog & 9 Approved Styles", () => {
  it("exposes all 9 approved styles in canonical order with default calm settings", () => {
    expect(MESSENGER_ORDER).toEqual([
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

    const def = MESSENGER_STYLES.default;
    expect(def.isThemed).toBe(false);
    expect(def.whisper).toBe("");
    expect(def.sendFx).toBe("");
    expect(def.name).toBe("Librarian");

    const seenWorldClasses = new Set<string>([def.worldClass]);
    for (const id of MESSENGER_ORDER.filter((x) => x !== "default")) {
      const style = MESSENGER_STYLES[id];
      expect(style.isThemed).toBe(true);
      expect(style.whisper.length).toBeGreaterThan(0);
      expect(style.sendFx.length).toBeGreaterThan(0);
      expect(style.fabText.length).toBeGreaterThan(0);
      expect(style.sendLabel.length).toBeGreaterThan(0);
      expect(seenWorldClasses.has(style.worldClass)).toBe(false);
      seenWorldClasses.add(style.worldClass);
    }

    expect(getMessengerStyle("unknown" as ChatTheme)).toBe(
      MESSENGER_STYLES.default
    );
  });

  it("classifies [[YYYY-MM-DD]] citations to Journal and all other links to Library", () => {
    expect(classifyChatCitation("2026-12-27")).toEqual({
      kind: "journal",
      date: "2026-12-27",
    });
    expect(classifyChatCitation("  2026-01-05  ")).toEqual({
      kind: "journal",
      date: "2026-01-05",
    });
    expect(classifyChatCitation("Deep Reading Habit")).toEqual({
      kind: "wiki",
      page: "Deep Reading Habit",
    });
    expect(classifyChatCitation("wiki/INSTRUCTIONS.md")).toEqual({
      kind: "wiki",
      page: "wiki/INSTRUCTIONS.md",
    });
  });

  it("sanitizes chat preferences with Default Clean as the default for new users", () => {
    expect(DEFAULT_CHAT_PREFS.theme).toBe("default");
    expect(DEFAULT_CHAT_PREFS.stage_collapsed).toBe(false);
    expect(DEFAULT_CHAT_PREFS.auto_apply_safe).toBe(false);

    for (const theme of MESSENGER_ORDER) {
      expect(sanitizeChatPrefs({ theme }).theme).toBe(theme);
    }
    expect(sanitizeChatPrefs({ theme: "invalid_theme" }).theme).toBe("default");
  });
});

describe("Stage 24C — Inline Action Card Formatting & Safety", () => {
  const defaultStyle = MESSENGER_STYLES.default;
  const reinetteStyle = MESSENGER_STYLES.reinette;

  it("formats todo_create with due date and marks reversible only when createdTodoId exists", () => {
    const pendingTask: ChatProposedAction = {
      id: "a1",
      type: "todo_create",
      title: "Finish Chapter 12",
      parent_id: 4,
      is_list: false,
      due_date: "2026-12-30",
      reason: "User requested reading follow-up",
      status: "pending",
    };

    const meta = formatChatActionMeta(pendingTask, reinetteStyle);
    expect(meta.kicker).toContain("Sealed Dispatch");
    expect(meta.kicker).toContain("Add Task");
    expect(meta.kicker).toContain("Due Dec 30");
    expect(meta.isDestructive).toBe(false);
    expect(meta.canUndo).toBe(false);
    expect(isActionReversible(pendingTask)).toBe(false);

    const appliedTask: ChatProposedAction = {
      ...pendingTask,
      status: "applied",
      appliedResult: { createdTodoId: 99 },
    };
    expect(isActionReversible(appliedTask)).toBe(true);
    expect(formatChatActionMeta(appliedTask, defaultStyle).canUndo).toBe(true);
  });

  it("marks destructive todo_delete and calendar_delete actions clearly and non-reversible", () => {
    const delTodo: ChatProposedAction = {
      id: "d1",
      type: "todo_delete",
      node_id: 42,
      title: "Old draft",
      reason: "Cleanup",
      status: "pending",
    };
    const delMeta = formatChatActionMeta(delTodo, defaultStyle);
    expect(delMeta.isDestructive).toBe(true);
    expect(delMeta.applyLabel).toBe("Delete Task");
    expect(delMeta.canUndo).toBe(false);

    const delCal: ChatProposedAction = {
      id: "d2",
      type: "calendar_delete",
      event_id: "ev-1",
      summary: "Cancelled sync",
      reason: "User cancelled",
      status: "pending",
    };
    const delCalMeta = formatChatActionMeta(delCal, defaultStyle);
    expect(delCalMeta.isDestructive).toBe(true);
    expect(delCalMeta.applyLabel).toBe("Delete Event");
    expect(delCalMeta.canUndo).toBe(false);
  });

  it("formats calendar_create timed and all-day events cleanly and supports Undo when createdEventId exists", () => {
    const calAction: ChatProposedAction = {
      id: "c1",
      type: "calendar_create",
      summary: "Morning Reading",
      start: "2026-12-30",
      end: "2026-12-31",
      all_day: true,
      location: "Home desk",
      reason: "Reading block",
      status: "applied",
      appliedResult: { createdEventId: "evt_123" },
    };
    const meta = formatChatActionMeta(calAction, defaultStyle);
    expect(meta.kicker).toContain("All day");
    expect(meta.meta).toBe("Home desk");
    expect(meta.canUndo).toBe(true);
    expect(meta.doneText).toContain("Scheduled");
  });

  it("formats rulebook_append for both vault and fallback storage outcomes", () => {
    const ruleAction: ChatProposedAction = {
      id: "r1",
      type: "rulebook_append",
      rule_section: "Missions & Actions",
      rule_lines: [
        "Write Weekly Missions in Hebrew (max 3 items).",
        "Never propose work tasks on Fridays.",
      ],
      reason: "Persistent user rule",
      status: "pending",
    };

    const meta = formatChatActionMeta(ruleAction, reinetteStyle);
    expect(meta.kicker).toContain("Permanent Decree");
    expect(meta.kicker).toContain("Missions & Actions");
    expect(meta.title).toBe("Append 2 Librarian directives");
    expect(meta.applyLabel).toBe("Save Rule");
    expect(meta.doneText).toBe("Saved to wiki/INSTRUCTIONS.md");

    const fallbackSaved: ChatProposedAction = {
      ...ruleAction,
      status: "applied",
      appliedResult: {
        savedTo: "fallback",
        note: "Saved to fallback instructions.",
      },
    };
    expect(formatChatActionMeta(fallbackSaved, defaultStyle).doneText).toBe(
      "Saved to synced fallback instructions"
    );
  });
});

describe("Stage 24C — Account BYOK Provider Presets", () => {
  it("supports all 5 providers with Gemini AQ. guidance and custom api_base requirement", () => {
    expect(CHAT_PROVIDER_ORDER).toEqual([
      "gemini",
      "groq",
      "openrouter",
      "openai",
      "custom",
    ]);

    expect(CHAT_PROVIDER_PRESETS.gemini.defaultModel).toBe(
      "gemini-3.5-flash-lite"
    );
    expect(CHAT_PROVIDER_PRESETS.gemini.keyPlaceholder).toContain("AQ.");
    expect(CHAT_PROVIDER_PRESETS.gemini.needsApiBase).toBe(false);
    expect(CHAT_PROVIDER_PRESETS.custom.needsApiBase).toBe(true);
  });
});
