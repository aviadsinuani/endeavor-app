import type { QueryClient } from "@tanstack/react-query";
import { calendarApi, todosApi } from "../api";
import type {
  CalendarEventInput,
  ChatActionAppliedResult,
  ChatProposedAction,
} from "../types";
import {
  WikiFileAlreadyExistsError,
  WikiReadOnlyTokenError,
  WikiReconnectRequiredError,
  writeWikiVaultFile,
} from "./githubWiki";
import { logCompletedTaskToJournal } from "./journalActivityLog";
import { listCachedWikiFiles } from "./wikiDb";

const INSTRUCTIONS_PATH = "wiki/INSTRUCTIONS.md";
const MAX_FALLBACK_INSTRUCTIONS_CHARS = 4000;

export interface AppendInstructionsResult {
  savedTo: "vault" | "fallback";
  path?: string;
  sha?: string;
  fallbackText?: string;
  notice: string;
}

export interface ChatActionExecutionResult {
  appliedResult: ChatActionAppliedResult;
  summary: string;
}

/**
 * Safety boundary for optional Auto-apply mode:
 * - ONLY non-destructive `todo_create` and `calendar_create` may auto-apply.
 * - Updates, deletes, and `rulebook_append` (`wiki/INSTRUCTIONS.md`) ALWAYS require
 *   an explicit user tap.
 */
export function isSafeForAutoApply(action: ChatProposedAction): boolean {
  return action.type === "todo_create" || action.type === "calendar_create";
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function buildStarterInstructions(todayDate: string): string {
  return [
    "---",
    "type: hub",
    "tags: [librarian, instructions, rulebook]",
    "aliases: [Librarian Instructions, Rulebook]",
    `updated: ${todayDate}`,
    "---",
    "",
    "# Librarian Instructions",
    "",
    "This shared rulebook guides **both** your live Direct Librarian Chat inside Endeavor and your automated GitHub Actions Librarian runs.",
    "",
    "## General Behavior",
    "",
    "## Missions & Actions",
    "",
    "## Style & Language",
    "",
  ].join("\n");
}

function normalizeRuleBullet(line: string): string {
  return line
    .replace(/[\r\n]+/g, " ")
    .trim()
    .replace(/^[-*•]\s+/, "")
    .trim();
}

function stampUpdatedDateInFrontmatter(raw: string, todayDate: string): string {
  const normalized = raw.replace(/\r\n/g, "\n");
  const fmMatch = normalized.match(/^---\n([\s\S]*?)\n---(\n|$)/);
  if (!fmMatch) return normalized;

  const headerLines = fmMatch[1].split("\n");
  let replaced = false;
  const nextLines = headerLines.map((line) => {
    if (/^\s*updated\s*:/i.test(line)) {
      replaced = true;
      return `updated: ${todayDate}`;
    }
    return line;
  });
  if (!replaced) {
    nextLines.push(`updated: ${todayDate}`);
  }
  const rest = normalized.slice(fmMatch[0].length);
  return `---\n${nextLines.join("\n")}\n---\n${rest}`;
}

/**
 * Pure helper that appends new instruction bullet lines into `wiki/INSTRUCTIONS.md`
 * under the specified `## Section` (defaulting to `## General Behavior`), deduplicating
 * already-present rules and refreshing frontmatter `updated: YYYY-MM-DD`.
 */
export function buildInstructionsUpdateContent(
  existingContent: string | null,
  ruleLines: string[],
  section?: string | null,
  todayDate = todayIsoDate()
): string {
  const cleanedRules = Array.from(
    new Set(ruleLines.map(normalizeRuleBullet).filter(Boolean))
  );
  const baseText =
    existingContent && existingContent.trim()
      ? stampUpdatedDateInFrontmatter(existingContent, todayDate)
      : buildStarterInstructions(todayDate);

  if (cleanedRules.length === 0) {
    return baseText.trimEnd() + "\n";
  }

  const normalized = baseText.replace(/\r\n/g, "\n");
  const existingBullets = new Set(
    normalized
      .split("\n")
      .filter((line) => /^\s*[-*]\s+/.test(line))
      .map((line) => normalizeRuleBullet(line).toLowerCase())
  );

  const newRules = cleanedRules.filter(
    (rule) => !existingBullets.has(rule.toLowerCase())
  );
  if (newRules.length === 0) {
    return normalized.trimEnd() + "\n";
  }

  const rawSection = (section ?? "").replace(/[\r\n]+/g, " ").trim();
  const targetSection =
    rawSection.replace(/^#+\s*/, "").trim() || "General Behavior";
  const targetHeadingLower = targetSection.toLowerCase();
  const lines = normalized.split("\n");

  let sectionIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(/^##\s+(.+?)\s*$/);
    if (match && match[1].trim().toLowerCase() === targetHeadingLower) {
      sectionIdx = i;
      break;
    }
  }

  const bulletLines = newRules.map((rule) => `- ${rule}`);

  if (sectionIdx === -1) {
    const trimmed = normalized.trimEnd();
    return `${trimmed}\n\n## ${targetSection}\n\n${bulletLines.join("\n")}\n`;
  }

  // Insert right before the next `## ` heading (or at EOF), trimming trailing blank gaps cleanly
  let insertIdx = lines.length;
  for (let i = sectionIdx + 1; i < lines.length; i++) {
    if (/^##\s+/.test(lines[i])) {
      insertIdx = i;
      break;
    }
  }

  while (insertIdx > sectionIdx + 1 && lines[insertIdx - 1].trim() === "") {
    insertIdx -= 1;
  }

  const prefix = lines.slice(0, insertIdx);
  const suffix = lines.slice(insertIdx);
  const needsLeadingBlank =
    prefix.length === sectionIdx + 1 &&
    prefix[prefix.length - 1].trim().startsWith("## ");

  const inserted = needsLeadingBlank ? ["", ...bulletLines] : bulletLines;
  const resultLines = [...prefix, ...inserted];
  if (suffix.length > 0) {
    if (suffix[0].trim() !== "") {
      resultLines.push("");
    }
    resultLines.push(...suffix);
  }
  return resultLines.join("\n").trimEnd() + "\n";
}

export function mergeFallbackInstructions(
  currentFallback: string,
  ruleLines: string[]
): string {
  const cleanedRules = ruleLines.map(normalizeRuleBullet).filter(Boolean);
  const existingLines = currentFallback
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  const existingNormalized = new Set(
    existingLines.map((l) => normalizeRuleBullet(l).toLowerCase())
  );

  const additions = cleanedRules
    .filter((rule) => !existingNormalized.has(rule.toLowerCase()))
    .map((rule) => `- ${rule}`);

  const lines = [...existingLines, ...additions];
  while (
    lines.length > 1 &&
    lines.join("\n").length > MAX_FALLBACK_INSTRUCTIONS_CHARS
  ) {
    lines.shift();
  }
  const merged = lines.join("\n");
  if (merged.length <= MAX_FALLBACK_INSTRUCTIONS_CHARS) {
    return merged;
  }
  return merged.slice(0, MAX_FALLBACK_INSTRUCTIONS_CHARS);
}

/**
 * Appends persistent Librarian behavioral instructions into `wiki/INSTRUCTIONS.md` in
 * the user's GitHub Wiki Vault. If the Library PAT is read-only (`WikiReadOnlyTokenError`)
 * or unconnected (`WikiReconnectRequiredError`), gracefully saves into synced
 * `chat_prefs.fallback_instructions` with a clear actionable note.
 */
export async function appendVaultInstructions(
  userId: number,
  ruleLines: string[],
  options: {
    section?: string | null;
    currentFallbackInstructions?: string;
    saveFallbackInstructions?: (nextText: string) => void | Promise<void>;
  } = {}
): Promise<AppendInstructionsResult> {
  const cleanedRules = ruleLines.map(normalizeRuleBullet).filter(Boolean);
  if (cleanedRules.length === 0) {
    throw new Error("No instruction lines provided to save.");
  }

  let cachedContent: string | null = null;
  try {
    const cached = await listCachedWikiFiles(userId);
    const match = cached.find(
      (f) => f.path.toLowerCase() === INSTRUCTIONS_PATH.toLowerCase()
    );
    cachedContent = match?.content ?? null;
  } catch {
    cachedContent = null;
  }

  try {
    const written = await writeWikiVaultFile(
      userId,
      INSTRUCTIONS_PATH,
      (remoteContent) =>
        buildInstructionsUpdateContent(
          remoteContent ?? cachedContent,
          cleanedRules,
          options.section
        ),
      "Update Librarian instructions (wiki/INSTRUCTIONS.md)"
    );
    return {
      savedTo: "vault",
      path: written.path,
      sha: written.sha,
      notice: "Saved to wiki/INSTRUCTIONS.md in your Library Vault.",
    };
  } catch (err) {
    if (
      err instanceof WikiReadOnlyTokenError ||
      err instanceof WikiReconnectRequiredError
    ) {
      const nextFallback = mergeFallbackInstructions(
        options.currentFallbackInstructions ?? "",
        cleanedRules
      );
      if (options.saveFallbackInstructions) {
        await options.saveFallbackInstructions(nextFallback);
      }
      return {
        savedTo: "fallback",
        fallbackText: nextFallback,
        notice:
          "Saved to your synced Endeavor fallback instructions. Grant 'Contents: Read and write' to your Library GitHub PAT so nightly GitHub Actions Librarian runs also read wiki/INSTRUCTIONS.md.",
      };
    }
    throw err;
  }
}

export function slugifyWikiChatTitle(
  title: string,
  dateStr = todayIsoDate()
): string {
  const ascii = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);

  if (ascii.length >= 3) {
    return `${dateStr}-${ascii}`;
  }
  const suffix = Math.random().toString(36).slice(2, 7);
  return `${dateStr}-chat-${suffix}`;
}

function buildChatNotePath(baseSlug: string, attempt: number): string {
  if (attempt <= 1) {
    return `wiki/chats/${baseSlug}.md`;
  }
  const suffix = `-${attempt}`;
  const trimmedBase =
    baseSlug.slice(0, Math.max(1, 80 - suffix.length)).replace(/-+$/, "") ||
    "chat";
  return `wiki/chats/${trimmedBase}${suffix}.md`;
}

/**
 * Saves a chat message or conversation summary directly into `wiki/chats/<slug>.md`
 * with valid Obsidian YAML frontmatter (`type: reference`, `updated: YYYY-MM-DD`).
 * When `options.slug` is omitted, avoids overwriting existing notes by checking both
 * cached vault paths and remote GitHub existence, appending `-2`, `-3`, etc. on collision.
 */
export async function saveChatNoteToWiki(
  userId: number,
  title: string,
  markdown: string,
  options: { date?: string; slug?: string } = {}
): Promise<{ path: string; sha: string }> {
  const cleanTitle = title.trim() || "Librarian Chat Note";
  const dateStr = options.date ?? todayIsoDate();
  const hasExplicitSlug = Boolean(options.slug?.trim());
  const rawSlug =
    options.slug?.trim() || slugifyWikiChatTitle(cleanTitle, dateStr);
  const safeSlug =
    rawSlug
      .replace(/[^a-zA-Z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || `${dateStr}-chat`;

  const cleanBody = markdown.replace(/\r\n/g, "\n").trim();

  const fullMarkdown = [
    "---",
    "type: reference",
    `title: ${JSON.stringify(cleanTitle)}`,
    "tags: [librarian, chat-note]",
    `updated: ${dateStr}`,
    "---",
    "",
    `# ${cleanTitle}`,
    "",
    cleanBody,
    "",
  ].join("\n");

  const commitMessage = `Save Librarian chat note: ${cleanTitle}`;

  if (hasExplicitSlug) {
    return writeWikiVaultFile(
      userId,
      `wiki/chats/${safeSlug}.md`,
      fullMarkdown,
      commitMessage
    );
  }

  const knownPaths = new Set<string>();
  try {
    const cached = await listCachedWikiFiles(userId);
    for (const file of cached) {
      knownPaths.add(file.path.toLowerCase());
    }
  } catch {
    // Continue with remote createOnly check if IndexedDB is unavailable
  }

  const maxNumericAttempts = 25;
  for (let attempt = 1; attempt <= maxNumericAttempts; attempt++) {
    const candidatePath = buildChatNotePath(safeSlug, attempt);
    if (knownPaths.has(candidatePath.toLowerCase())) {
      continue;
    }
    try {
      return await writeWikiVaultFile(
        userId,
        candidatePath,
        fullMarkdown,
        commitMessage,
        { createOnly: true }
      );
    } catch (err) {
      if (err instanceof WikiFileAlreadyExistsError) {
        knownPaths.add(candidatePath.toLowerCase());
        continue;
      }
      throw err;
    }
  }

  const uniqueSuffix = `-${Math.random().toString(36).slice(2, 7)}`;
  const trimmedBase =
    safeSlug
      .slice(0, Math.max(1, 80 - uniqueSuffix.length))
      .replace(/-+$/, "") || `${dateStr}-chat`;
  return writeWikiVaultFile(
    userId,
    `wiki/chats/${trimmedBase}${uniqueSuffix}.md`,
    fullMarkdown,
    commitMessage,
    { createOnly: true }
  );
}

/**
 * Executes an approved inline Chat action directly via Endeavor's existing
 * `todosApi`, `calendarApi`, or browser-direct GitHub Vault writer, invalidating
 * affected TanStack Query caches immediately.
 */
export async function executeChatAction(params: {
  userId: number;
  userTimezone?: string;
  action: ChatProposedAction;
  queryClient?: QueryClient;
  currentFallbackInstructions?: string;
  saveFallbackInstructions?: (nextText: string) => void | Promise<void>;
}): Promise<ChatActionExecutionResult> {
  const { userId, action, queryClient } = params;

  switch (action.type) {
    case "todo_create": {
      const title = action.title?.trim();
      if (!title) {
        throw new Error("Task creation requires a title.");
      }
      const parentId = action.parent_id ?? null;
      const isList = parentId === null ? true : Boolean(action.is_list);
      const created = await todosApi.create({
        parent_id: parentId,
        title,
        is_list: isList,
        due_date: action.due_date ?? null,
      });
      await queryClient?.invalidateQueries({ queryKey: ["todos"] });
      return {
        appliedResult: { createdTodoId: created.id },
        summary: isList ? `Created list "${created.title}"` : `Added task "${created.title}"`,
      };
    }

    case "todo_update": {
      if (action.node_id == null) {
        throw new Error("Task update requires a node_id.");
      }
      const patch: Partial<{
        title: string;
        is_completed: boolean;
        due_date: string | null;
        parent_id: number | null;
        position: number;
      }> = {};
      if (action.title !== undefined && action.title !== null) {
        patch.title = action.title;
      }
      if (action.is_completed !== undefined && action.is_completed !== null) {
        patch.is_completed = action.is_completed;
      }
      if (action.due_date !== undefined) {
        patch.due_date = action.due_date;
      }
      if (action.parent_id !== undefined) {
        patch.parent_id = action.parent_id;
      }
      if (action.position !== undefined && action.position !== null) {
        patch.position = action.position;
      }
      const updated = await todosApi.update(action.node_id, patch);
      await queryClient?.invalidateQueries({ queryKey: ["todos"] });
      if (action.is_completed === true && !updated.is_list) {
        void logCompletedTaskToJournal(
          userId,
          params.userTimezone || "UTC",
          {
            id: updated.id,
            title: updated.title,
            completedAt: updated.completed_at,
          }
        ).catch(() => {
          // Best-effort local journal activity logging
        });
      }
      return {
        appliedResult: { note: `Updated #${updated.id}` },
        summary: `Updated "${updated.title}"`,
      };
    }

    case "todo_delete": {
      if (action.node_id == null) {
        throw new Error("Task deletion requires a node_id.");
      }
      await todosApi.remove(action.node_id);
      await queryClient?.invalidateQueries({ queryKey: ["todos"] });
      return {
        appliedResult: { note: `Deleted #${action.node_id}` },
        summary: action.title ? `Deleted "${action.title}"` : `Deleted task #${action.node_id}`,
      };
    }

    case "calendar_create": {
      const summary = action.summary?.trim();
      const start = action.start?.trim();
      const end = action.end?.trim();
      if (!summary || !start || !end) {
        throw new Error("Calendar event requires summary, start, and end.");
      }
      const payload: CalendarEventInput = {
        summary,
        start,
        end,
        all_day: Boolean(action.all_day),
        ...(action.description ? { description: action.description } : {}),
        ...(action.location ? { location: action.location } : {}),
      };
      const created = await calendarApi.createEvent(payload);
      await queryClient?.invalidateQueries({ queryKey: ["calendar"] });
      return {
        appliedResult: { createdEventId: created.id },
        summary: `Scheduled "${created.summary}"`,
      };
    }

    case "calendar_update": {
      const eventId = action.event_id?.trim();
      if (!eventId) {
        throw new Error("Calendar update requires an event_id.");
      }
      const patch: Partial<CalendarEventInput> = {};
      if (action.summary !== undefined && action.summary !== null) {
        patch.summary = action.summary;
      }
      if (action.description !== undefined && action.description !== null) {
        patch.description = action.description;
      }
      if (action.location !== undefined && action.location !== null) {
        patch.location = action.location;
      }
      if (action.start !== undefined && action.start !== null) {
        patch.start = action.start;
      }
      if (action.end !== undefined && action.end !== null) {
        patch.end = action.end;
      }
      if (action.all_day !== undefined && action.all_day !== null) {
        patch.all_day = action.all_day;
      }
      const updated = await calendarApi.updateEvent(eventId, patch);
      await queryClient?.invalidateQueries({ queryKey: ["calendar"] });
      return {
        appliedResult: { note: `Updated ${updated.id}` },
        summary: `Updated event "${updated.summary}"`,
      };
    }

    case "calendar_delete": {
      const eventId = action.event_id?.trim();
      if (!eventId) {
        throw new Error("Calendar deletion requires an event_id.");
      }
      await calendarApi.deleteEvent(eventId);
      await queryClient?.invalidateQueries({ queryKey: ["calendar"] });
      return {
        appliedResult: { note: `Deleted ${eventId}` },
        summary: action.summary
          ? `Deleted event "${action.summary}"`
          : "Deleted calendar event",
      };
    }

    case "rulebook_append": {
      const ruleLines = action.rule_lines ?? [];
      const res = await appendVaultInstructions(userId, ruleLines, {
        section: action.rule_section,
        currentFallbackInstructions: params.currentFallbackInstructions,
        saveFallbackInstructions: params.saveFallbackInstructions,
      });
      await queryClient?.invalidateQueries({ queryKey: ["wiki"] });
      return {
        appliedResult: {
          savedTo: res.savedTo,
          path: res.path,
          note: res.notice,
        },
        summary: res.notice,
      };
    }
  }
}

/**
 * Reverses a recently applied non-destructive creation (`todo_create` or `calendar_create`).
 */
export async function undoChatAction(params: {
  action: ChatProposedAction;
  queryClient?: QueryClient;
}): Promise<boolean> {
  const { action, queryClient } = params;
  const result = action.appliedResult;
  if (!result) return false;

  if (action.type === "todo_create" && typeof result.createdTodoId === "number") {
    await todosApi.remove(result.createdTodoId);
    await queryClient?.invalidateQueries({ queryKey: ["todos"] });
    return true;
  }

  if (
    action.type === "calendar_create" &&
    typeof result.createdEventId === "string" &&
    result.createdEventId
  ) {
    await calendarApi.deleteEvent(result.createdEventId);
    await queryClient?.invalidateQueries({ queryKey: ["calendar"] });
    return true;
  }

  return false;
}
