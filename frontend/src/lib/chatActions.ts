import { TZDate } from "@date-fns/tz";
import type { QueryClient } from "@tanstack/react-query";
import { calendarApi, todosApi } from "../api";
import type {
  CalendarEventInput,
  ChatActionAppliedResult,
  ChatAutonomyMode,
  ChatProposedAction,
  JournalStorageProvider,
  MissionBucket,
  MissionCadence,
  WikiWorkflowName,
} from "../types";
import { syncJournalWithGitHub } from "./githubJournal";
import {
  MAX_WIKI_BATCH_DELETES,
  MAX_WIKI_BATCH_OPS,
  WikiFileAlreadyExistsError,
  WikiReadOnlyTokenError,
  WikiReconnectRequiredError,
  appendWikiMarkdownContent,
  commitWikiVaultBatch,
  deleteWikiVaultFile,
  dispatchWikiWorkflow,
  stampWikiUpdatedDate,
  syncWikiWithGitHub,
  validateWikiDeletePath,
  validateWikiWorkflowDispatch,
  validateWikiWritePath,
  writeWikiVaultFile,
  type WikiBatchOperationInput,
  type WikiSyncResult,
} from "./githubWiki";
import { syncJournalWithDrive } from "./googleDriveJournal";
import {
  JOURNAL_LOCAL_UPDATED_EVENT,
  appendDiaryBlockBeforeActivityLog,
  getLocalDateKey,
  logCompletedTaskToJournal,
} from "./journalActivityLog";
import { updateLocalEntry } from "./journalDb";
import { listCachedWikiFiles, notifyLocalWikiUpdated } from "./wikiDb";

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

function isWikiActionValidForAutoApply(action: ChatProposedAction): boolean {
  try {
    if (action.type === "wiki_create" || action.type === "wiki_update") {
      if (!action.wiki_path || !action.wiki_content?.trim()) return false;
      validateWikiWritePath(action.wiki_path);
      return true;
    }
    if (action.type === "wiki_delete") {
      if (!action.wiki_path) return false;
      validateWikiDeletePath(action.wiki_path);
      return true;
    }
    if (action.type === "wiki_batch") {
      const ops = (action.wiki_operations ?? []).filter(
        (op) => op.included !== false
      );
      if (ops.length === 0 || ops.length > MAX_WIKI_BATCH_OPS) return false;
      const seen = new Set<string>();
      let deletes = 0;
      for (const op of ops) {
        if (op.type === "delete") {
          deletes += 1;
          if (deletes > MAX_WIKI_BATCH_DELETES) return false;
          const safe = validateWikiDeletePath(op.path);
          const lower = safe.toLowerCase();
          if (seen.has(lower)) return false;
          seen.add(lower);
        } else {
          if (!op.content?.trim()) return false;
          const safe = validateWikiWritePath(op.path);
          const lower = safe.toLowerCase();
          if (seen.has(lower)) return false;
          seen.add(lower);
        }
      }
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export const MISSION_CADENCE_LABELS: Record<MissionCadence, string> = {
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
};

function isMissionActionValid(action: ChatProposedAction): boolean {
  const cadence = action.mission_cadence;
  if (cadence !== "daily" && cadence !== "weekly" && cadence !== "monthly") {
    return false;
  }
  if (action.type === "mission_upsert") {
    const items = action.missions ?? [];
    const minItems = action.mission_mode === "replace" ? 0 : 1;
    return (
      items.length >= minItems &&
      items.length <= 7 &&
      items.every((m) => Boolean(m.title?.trim()))
    );
  }
  if (action.type === "mission_swap") {
    return (
      typeof action.replace_node_id === "number" &&
      Boolean(action.title?.trim())
    );
  }
  return false;
}

/**
 * 3-level Chat Autonomy enforcement:
 * - `"review"`: always `false` (every action asks first).
 * - `"safe_auto"`: `true` ONLY for non-destructive `todo_create`, `calendar_create`,
 *   `wiki_create`, single-file `wiki_update` (`mode === "append"`), `mission_upsert`
 *   (`mode === "add"`), and append-only `journal_append`.
 * - `"free_range"`: `true` for app actions, missions (`add`/`replace`/`swap`),
 *   append-only `journal_append`, and single/multi-file vault edits within hard
 *   safety caps (max 12 ops / max 3 deletes; protected paths always blocked).
 *   `rulebook_append` ALWAYS requires an explicit user tap even in Free Range.
 */
export function shouldAutoApplyAction(
  action: ChatProposedAction,
  autonomyMode: ChatAutonomyMode
): boolean {
  if (autonomyMode === "review") return false;
  if (action.type === "rulebook_append") return false;

  if (autonomyMode === "safe_auto") {
    if (action.type === "todo_create" || action.type === "calendar_create") {
      return true;
    }
    if (action.type === "wiki_create") {
      return isWikiActionValidForAutoApply(action);
    }
    if (action.type === "wiki_update" && action.wiki_mode === "append") {
      return isWikiActionValidForAutoApply(action);
    }
    if (
      action.type === "mission_upsert" &&
      (action.mission_mode ?? "add") === "add"
    ) {
      return isMissionActionValid(action);
    }
    if (action.type === "journal_append") {
      return Boolean(action.journal_text?.trim());
    }
    return false;
  }

  // free_range
  if (
    action.type === "todo_create" ||
    action.type === "todo_update" ||
    action.type === "todo_delete" ||
    action.type === "calendar_create" ||
    action.type === "calendar_update" ||
    action.type === "calendar_delete"
  ) {
    return true;
  }
  if (action.type === "mission_upsert" || action.type === "mission_swap") {
    return isMissionActionValid(action);
  }
  if (action.type === "journal_append") {
    return Boolean(action.journal_text?.trim());
  }
  if (action.type === "workflow_dispatch") {
    if (!action.workflow || !action.input_value) return false;
    try {
      validateWikiWorkflowDispatch(action.workflow, action.input_value);
      return true;
    } catch {
      return false;
    }
  }
  if (
    action.type === "wiki_create" ||
    action.type === "wiki_update" ||
    action.type === "wiki_delete" ||
    action.type === "wiki_batch"
  ) {
    return isWikiActionValidForAutoApply(action);
  }
  return false;
}

/**
 * Backward-compatible wrapper for `"safe_auto"` mode.
 */
export function isSafeForAutoApply(action: ChatProposedAction): boolean {
  return shouldAutoApplyAction(action, "safe_auto");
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
      ? stampWikiUpdatedDate(existingContent, todayDate)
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
    todayDate?: string;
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
          options.section,
          options.todayDate
        ),
      "Update Librarian instructions (wiki/INSTRUCTIONS.md)",
      { allowInstructions: true }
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
  options: { date?: string; slug?: string; userTimezone?: string } = {}
): Promise<{ path: string; sha: string }> {
  const cleanTitle = title.trim() || "Librarian Chat Note";
  const dateStr =
    options.date ?? getLocalDateKey(new Date(), options.userTimezone || "UTC");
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

function buildMissionTrackerMarkdown(
  existingContent: string | null,
  cadence: MissionCadence,
  bucket: MissionBucket,
  todayDate: string
): string {
  const cadenceLabel = MISSION_CADENCE_LABELS[cadence];
  const headingTitle = `${cadenceLabel} Missions`;
  const periodLabel = bucket.mission_period || todayDate;

  const taskLines =
    bucket.tasks.length > 0
      ? bucket.tasks.map((task) => {
          const check = task.is_completed ? "x" : " ";
          const dueSuffix = task.due_date ? ` (due ${task.due_date})` : "";
          const reasonSuffix = task.agent_reason?.trim()
            ? ` — _${task.agent_reason.replace(/\s*\r?\n+\s*/g, " ").trim()}_`
            : "";
          return `- [${check}] ${task.title.replace(/\s*\r?\n+\s*/g, " ").trim()}${dueSuffix}${reasonSuffix}`;
        })
      : ["*(No active missions in this period.)*"];

  const activeBlock = [
    "## Active Period",
    `### ${periodLabel}`,
    "",
    ...taskLines,
  ].join("\n");

  if (!existingContent || !existingContent.trim()) {
    return [
      "---",
      "type: chronicle",
      `tags: [missions, ${cadence}, routines]`,
      `aliases: [${headingTitle}]`,
      `updated: ${todayDate}`,
      "---",
      "",
      `# ${headingTitle}`,
      "",
      `Active ${cadence} routine missions synced with Endeavor's **Lists -> ✦ Missions -> ${cadenceLabel}** tab.`,
      "",
      activeBlock,
      "",
      "## Recent Completion History",
      "- *(Completion retro entries will be recorded here automatically as periods rotate.)*",
      "",
    ].join("\n");
  }

  const stamped = stampWikiUpdatedDate(existingContent, todayDate);
  const lines = stamped.replace(/\r\n/g, "\n").split("\n");
  const activeIdx = lines.findIndex((line) =>
    /^##\s+Active Period\s*$/i.test(line)
  );
  if (activeIdx === -1) {
    return `${stamped.trimEnd()}\n\n${activeBlock}\n`;
  }

  let nextHeadingIdx = lines.length;
  for (let i = activeIdx + 1; i < lines.length; i++) {
    if (/^##\s+/.test(lines[i])) {
      nextHeadingIdx = i;
      break;
    }
  }

  const before = lines.slice(0, activeIdx).join("\n").trimEnd();
  const after = lines.slice(nextHeadingIdx).join("\n").trimStart();
  return [before, activeBlock, after].filter(Boolean).join("\n\n").trimEnd() + "\n";
}

async function syncMissionBucketToVault(
  userId: number,
  cadence: MissionCadence,
  bucket: MissionBucket,
  todayDate: string
): Promise<{ synced: boolean; path: string; notice?: string }> {
  const trackerPath = `wiki/missions/${cadence}.md`;
  try {
    const written = await writeWikiVaultFile(
      userId,
      trackerPath,
      (remoteContent) =>
        buildMissionTrackerMarkdown(remoteContent, cadence, bucket, todayDate),
      `Update ${cadence} missions tracker via Librarian Chat`
    );
    return { synced: true, path: written.path };
  } catch (err) {
    if (err instanceof WikiReadOnlyTokenError) {
      return {
        synced: false,
        path: trackerPath,
        notice:
          "Missions updated in Endeavor. Vault tracker not updated (grant 'Contents: Read and write' on your Library PAT to sync wiki/missions).",
      };
    }
    if (err instanceof WikiReconnectRequiredError) {
      return {
        synced: false,
        path: trackerPath,
        notice:
          "Missions updated in Endeavor (Library Vault not connected — wiki/missions tracker skipped).",
      };
    }
    return {
      synced: false,
      path: trackerPath,
      notice:
        "Missions updated in Endeavor (could not sync wiki/missions tracker right now).",
    };
  }
}

function validateStrictIsoDate(raw: string): string {
  const trimmed = raw.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) {
    throw new Error("Invalid journal date; expected YYYY-MM-DD.");
  }
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    throw new Error("Invalid calendar date for journal entry.");
  }
  return trimmed;
}

function dispatchJournalLocalUpdated(userId: number, date: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(JOURNAL_LOCAL_UPDATED_EVENT, { detail: { userId, date } })
  );
}

const ISO_DATE_PREFIX_RE = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/;
const DATE_ONLY_ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
const EXPLICIT_TZ_SUFFIX_RE = /(?:[Zz]|[+-]\d{2}:?\d{2})$/;
const NAIVE_LOCAL_ISO_RE =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?$/;

function resolveEffectiveTimezone(timezone?: string): string {
  const candidate = timezone?.trim() || "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: candidate });
    return candidate;
  } catch {
    return "UTC";
  }
}

function formatOffsetSuffix(offsetMinutesEastOfUtc: number): string {
  const sign = offsetMinutesEastOfUtc >= 0 ? "+" : "-";
  const absMin = Math.abs(offsetMinutesEastOfUtc);
  const hh = String(Math.floor(absMin / 60)).padStart(2, "0");
  const mm = String(absMin % 60).padStart(2, "0");
  return `${sign}${hh}:${mm}`;
}

export function normalizeTimedIsoWithTimezone(
  rawIso: string,
  timezone?: string
): string {
  const trimmed = rawIso.trim();
  if (!trimmed) return "";
  if (EXPLICIT_TZ_SUFFIX_RE.test(trimmed)) {
    return trimmed.endsWith("z") ? `${trimmed.slice(0, -1)}Z` : trimmed;
  }
  const match = trimmed.match(NAIVE_LOCAL_ISO_RE);
  if (!match) return trimmed;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] ? Number(match[6]) : 0;
  const fractional = match[7] ?? "";

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return trimmed;
  }
  const calCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    calCheck.getUTCFullYear() !== year ||
    calCheck.getUTCMonth() + 1 !== month ||
    calCheck.getUTCDate() !== day
  ) {
    return trimmed;
  }

  const effectiveTz = resolveEffectiveTimezone(timezone);
  const tzDt = new TZDate(
    year,
    month - 1,
    day,
    hour,
    minute,
    second,
    effectiveTz
  );
  if (Number.isNaN(tzDt.getTime())) {
    return trimmed;
  }
  const offsetSuffix = formatOffsetSuffix(-tzDt.getTimezoneOffset());
  const secStr = String(second).padStart(2, "0");
  return `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${secStr}${fractional}${offsetSuffix}`;
}

function addMinutesPreservingOffset(
  awareIso: string,
  minutes: number
): string | null {
  const trimmed = awareIso.trim();
  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) return null;
  const targetMs = ms + minutes * 60_000;

  if (/Z$/i.test(trimmed)) {
    return new Date(targetMs).toISOString().replace(/\.000Z$/, "Z");
  }
  const offMatch = trimmed.match(/([+-])(\d{2}):?(\d{2})$/);
  if (offMatch) {
    const sign = offMatch[1] === "-" ? -1 : 1;
    const offH = Number(offMatch[2]);
    const offM = Number(offMatch[3]);
    const offsetMinutes = sign * (offH * 60 + offM);
    const shifted = new Date(targetMs + offsetMinutes * 60_000);
    const y = String(shifted.getUTCFullYear()).padStart(4, "0");
    const mo = String(shifted.getUTCMonth() + 1).padStart(2, "0");
    const d = String(shifted.getUTCDate()).padStart(2, "0");
    const h = String(shifted.getUTCHours()).padStart(2, "0");
    const mi = String(shifted.getUTCMinutes()).padStart(2, "0");
    const s = String(shifted.getUTCSeconds()).padStart(2, "0");
    return `${y}-${mo}-${d}T${h}:${mi}:${s}${offMatch[1]}${offMatch[2]}:${offMatch[3]}`;
  }
  return new Date(targetMs).toISOString().replace(/\.000Z$/, "Z");
}

function normalizeTimedCalendarBounds(
  rawStart: string,
  rawEnd: string | undefined,
  timezone?: string
): { start: string; end: string } {
  const start = normalizeTimedIsoWithTimezone(rawStart, timezone);
  let end = rawEnd ? normalizeTimedIsoWithTimezone(rawEnd, timezone) : "";
  const startMs = Date.parse(start);
  const endMs = end ? Date.parse(end) : Number.NaN;
  if (
    !end ||
    (!Number.isNaN(startMs) && (Number.isNaN(endMs) || endMs <= startMs))
  ) {
    const bumped = addMinutesPreservingOffset(start, 60);
    if (bumped) {
      end = bumped;
    }
  }
  return { start, end };
}

function addOneIsoCalendarDay(isoDate: string): string | null {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() + 1 !== month ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  dt.setUTCDate(dt.getUTCDate() + 1);
  const y = String(dt.getUTCFullYear()).padStart(4, "0");
  const mo = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${mo}-${d}`;
}

function normalizeAllDayCalendarBounds(
  rawStart: string,
  rawEnd: string | undefined,
  allDay: boolean
): { start: string; end: string } {
  if (!allDay) {
    return { start: rawStart, end: rawEnd ?? "" };
  }
  const startMatch = rawStart.match(ISO_DATE_PREFIX_RE);
  const startDate = startMatch
    ? `${startMatch[1]}-${startMatch[2]}-${startMatch[3]}`
    : rawStart;
  const endMatch = rawEnd?.match(ISO_DATE_PREFIX_RE);
  let endDate = endMatch
    ? `${endMatch[1]}-${endMatch[2]}-${endMatch[3]}`
    : (rawEnd ?? "");

  if (!endDate || endDate <= startDate) {
    const nextDay = addOneIsoCalendarDay(startDate);
    if (nextDay) {
      endDate = nextDay;
    }
  }
  return { start: startDate, end: endDate };
}

/**
 * Executes an approved inline Chat action directly via Endeavor's existing
 * `todosApi`, `calendarApi`, local IndexedDB journal + active cloud provider,
 * or browser-direct GitHub Vault writer, invalidating affected caches immediately.
 */
export async function executeChatAction(params: {
  userId: number;
  userTimezone?: string;
  storageProvider?: JournalStorageProvider;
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
      const rawStart = action.start?.trim();
      const rawEnd = action.end?.trim();
      const allDay =
        action.all_day ?? (rawStart ? DATE_ONLY_ISO_RE.test(rawStart) : false);
      const { start, end } = rawStart
        ? allDay
          ? normalizeAllDayCalendarBounds(rawStart, rawEnd, true)
          : normalizeTimedCalendarBounds(rawStart, rawEnd, params.userTimezone)
        : { start: "", end: "" };
      if (!summary || !start || !end) {
        throw new Error("Calendar event requires summary, start, and end.");
      }
      const payload: CalendarEventInput = {
        summary,
        start,
        end,
        all_day: allDay,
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

      const trimmedStart = patch.start?.trim();
      const trimmedEnd = patch.end?.trim();
      const startIsDateOnly = Boolean(
        trimmedStart && DATE_ONLY_ISO_RE.test(trimmedStart)
      );
      const endIsDateOnly = Boolean(
        trimmedEnd && DATE_ONLY_ISO_RE.test(trimmedEnd)
      );
      const dateOnlyBounds =
        startIsDateOnly && (!trimmedEnd || endIsDateOnly);
      const isAllDayUpdate = patch.all_day === true || dateOnlyBounds;

      if (isAllDayUpdate && trimmedStart) {
        const normalized = normalizeAllDayCalendarBounds(
          trimmedStart,
          trimmedEnd,
          true
        );
        patch.start = normalized.start;
        if (normalized.end) {
          patch.end = normalized.end;
        }
        if (dateOnlyBounds && patch.all_day !== undefined) {
          patch.all_day = true;
        }
      } else if (!isAllDayUpdate) {
        if (trimmedStart && !startIsDateOnly) {
          patch.start = normalizeTimedIsoWithTimezone(
            trimmedStart,
            params.userTimezone
          );
        }
        if (trimmedEnd && !endIsDateOnly) {
          patch.end = normalizeTimedIsoWithTimezone(
            trimmedEnd,
            params.userTimezone
          );
        }
        if (patch.start && patch.end && !startIsDateOnly && !endIsDateOnly) {
          const sMs = Date.parse(patch.start);
          const eMs = Date.parse(patch.end);
          if (!Number.isNaN(sMs) && !Number.isNaN(eMs) && eMs <= sMs) {
            const bumped = addMinutesPreservingOffset(patch.start, 60);
            if (bumped) {
              patch.end = bumped;
            }
          }
        }
      }

      if (!(patch.start && patch.end)) {
        delete patch.all_day;
      }

      if (Object.keys(patch).length === 0) {
        throw new Error(
          "Calendar update requires at least one field to change (summary, description, location, or start/end)."
        );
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
      const localToday = getLocalDateKey(
        new Date(),
        params.userTimezone || "UTC"
      );
      const res = await appendVaultInstructions(userId, ruleLines, {
        section: action.rule_section,
        todayDate: localToday,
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

    case "wiki_create": {
      const rawPath = action.wiki_path?.trim();
      const content = action.wiki_content?.trim();
      if (!rawPath || !content) {
        throw new Error("Wiki page creation requires a path and Markdown content.");
      }
      const localToday = getLocalDateKey(
        new Date(),
        params.userTimezone || "UTC"
      );
      const commitMsg =
        action.wiki_commit_message?.trim() || `Create ${rawPath} via Librarian Chat`;
      const written = await writeWikiVaultFile(
        userId,
        rawPath,
        stampWikiUpdatedDate(content, localToday),
        commitMsg,
        { createOnly: true }
      );
      await queryClient?.invalidateQueries({ queryKey: ["wiki"] });
      return {
        appliedResult: {
          savedTo: "vault",
          path: written.path,
          changedPaths: [written.path],
        },
        summary: `Created ${written.path}`,
      };
    }

    case "wiki_update": {
      const rawPath = action.wiki_path?.trim();
      const content = action.wiki_content?.trim();
      if (!rawPath || !content) {
        throw new Error("Wiki page update requires a path and Markdown content.");
      }
      const localToday = getLocalDateKey(
        new Date(),
        params.userTimezone || "UTC"
      );
      const mode = action.wiki_mode === "replace" ? "replace" : "append";
      const commitMsg =
        action.wiki_commit_message?.trim() ||
        `${mode === "replace" ? "Update" : "Append to"} ${rawPath} via Librarian Chat`;
      const written = await writeWikiVaultFile(
        userId,
        rawPath,
        mode === "append"
          ? (existingRemote) =>
              appendWikiMarkdownContent(existingRemote, content, localToday)
          : stampWikiUpdatedDate(content, localToday),
        commitMsg
      );
      await queryClient?.invalidateQueries({ queryKey: ["wiki"] });
      return {
        appliedResult: {
          savedTo: "vault",
          path: written.path,
          changedPaths: [written.path],
        },
        summary:
          mode === "replace"
            ? `Updated ${written.path}`
            : `Appended to ${written.path}`,
      };
    }

    case "wiki_delete": {
      const rawPath = action.wiki_path?.trim();
      if (!rawPath) {
        throw new Error("Wiki page deletion requires a path.");
      }
      const commitMsg =
        action.wiki_commit_message?.trim() || `Delete ${rawPath} via Librarian Chat`;
      const deleted = await deleteWikiVaultFile(userId, rawPath, commitMsg);
      await queryClient?.invalidateQueries({ queryKey: ["wiki"] });
      return {
        appliedResult: {
          savedTo: "vault",
          path: deleted.path,
          deletedPaths: [deleted.path],
        },
        summary: `Deleted ${deleted.path}`,
      };
    }

    case "wiki_batch": {
      const selectedOps = (action.wiki_operations ?? []).filter(
        (op) => op.included !== false
      );
      if (selectedOps.length === 0) {
        throw new Error("Select at least one Library file operation to commit.");
      }
      const localToday = getLocalDateKey(
        new Date(),
        params.userTimezone || "UTC"
      );
      const batchInputs: WikiBatchOperationInput[] = selectedOps.map((op) => {
        if (op.type === "delete") {
          return { type: "delete", path: op.path };
        }
        if (op.type === "create") {
          return {
            type: "create",
            path: op.path,
            content: stampWikiUpdatedDate(op.content ?? "", localToday),
          };
        }
        const mode = op.mode === "replace" ? "replace" : "append";
        return {
          type: "update",
          path: op.path,
          mode,
          content:
            mode === "replace"
              ? stampWikiUpdatedDate(op.content ?? "", localToday)
              : (op.content ?? ""),
        };
      });

      const commitMsg =
        action.wiki_commit_message?.trim() ||
        `Librarian vault update (${batchInputs.length} files)`;
      const res = await commitWikiVaultBatch(userId, batchInputs, commitMsg, {
        todayDate: localToday,
      });
      await queryClient?.invalidateQueries({ queryKey: ["wiki"] });
      const total = res.changedPaths.length + res.deletedPaths.length;
      return {
        appliedResult: {
          savedTo: "vault",
          path: res.changedPaths[0],
          commitSha: res.commitSha,
          commitUrl: res.commitUrl,
          changedPaths: res.changedPaths,
          deletedPaths: res.deletedPaths,
        },
        summary: `Committed ${total} Library ${total === 1 ? "file" : "files"} (${res.commitSha.slice(0, 7)})`,
      };
    }

    case "mission_upsert": {
      const cadence = action.mission_cadence;
      const mode = action.mission_mode === "replace" ? "replace" : "add";
      const items = (action.missions ?? []).filter((m) => m.title?.trim());
      if (!cadence || (mode !== "replace" && items.length === 0)) {
        throw new Error("Mission update requires a cadence and at least one mission.");
      }
      const updatedMissions = await todosApi.manageMissions({
        cadence,
        mode,
        period: action.mission_period ?? undefined,
        missions: items.map((m) => ({
          title: m.title.trim(),
          reason: (m.reason || action.reason || "Updated via Librarian Chat").trim(),
          due_date: m.due_date ?? null,
        })),
      });
      await queryClient?.invalidateQueries({ queryKey: ["todos"] });

      const bucket = updatedMissions[cadence];
      const trackerRes = await syncMissionBucketToVault(
        userId,
        cadence,
        bucket,
        getLocalDateKey(new Date(), params.userTimezone || "UTC")
      );
      if (trackerRes.synced) {
        await queryClient?.invalidateQueries({ queryKey: ["wiki"] });
      }
      const label = MISSION_CADENCE_LABELS[cadence];
      const baseSummary =
        mode === "replace" && items.length === 0
          ? `Cleared ${label} missions`
          : mode === "replace"
            ? `Replaced ${label} missions (${items.length})`
            : `Added ${items.length} ${label} ${items.length === 1 ? "mission" : "missions"}`;
      return {
        appliedResult: {
          missionCadence: cadence,
          missionPeriod: bucket.mission_period,
          path: trackerRes.path,
          vaultTrackerSynced: trackerRes.synced,
          note: trackerRes.notice,
        },
        summary: trackerRes.synced ? baseSummary : `${baseSummary} (Vault tracker skipped)`,
      };
    }

    case "mission_swap": {
      const cadence = action.mission_cadence;
      const replaceId = action.replace_node_id;
      const title = action.title?.trim();
      if (!cadence || replaceId == null || !title) {
        throw new Error("Mission swap requires cadence, replace_node_id, and title.");
      }
      const updatedMissions = await todosApi.manageMissions({
        cadence,
        mode: "swap",
        period: action.mission_period ?? undefined,
        replace_node_id: replaceId,
        missions: [
          {
            title,
            reason: (action.reason || "Swapped via Librarian Chat").trim(),
            due_date: action.due_date ?? null,
          },
        ],
      });
      await queryClient?.invalidateQueries({ queryKey: ["todos"] });

      const bucket = updatedMissions[cadence];
      const trackerRes = await syncMissionBucketToVault(
        userId,
        cadence,
        bucket,
        getLocalDateKey(new Date(), params.userTimezone || "UTC")
      );
      if (trackerRes.synced) {
        await queryClient?.invalidateQueries({ queryKey: ["wiki"] });
      }
      const label = MISSION_CADENCE_LABELS[cadence];
      const baseSummary = `Swapped ${label} mission to "${title}"`;
      return {
        appliedResult: {
          missionCadence: cadence,
          missionPeriod: bucket.mission_period,
          path: trackerRes.path,
          vaultTrackerSynced: trackerRes.synced,
          note: trackerRes.notice,
        },
        summary: trackerRes.synced ? baseSummary : `${baseSummary} (Vault tracker skipped)`,
      };
    }

    case "journal_append": {
      const text = action.journal_text?.replace(/\r\n/g, "\n").trim();
      if (!text) {
        throw new Error("Journal append requires non-empty text.");
      }
      const targetDate = action.journal_date?.trim()
        ? validateStrictIsoDate(action.journal_date)
        : getLocalDateKey(new Date(), params.userTimezone || "UTC");

      await updateLocalEntry(userId, targetDate, (existing) => ({
        date: targetDate,
        title: existing?.title ?? "",
        content: appendDiaryBlockBeforeActivityLog(existing?.content ?? "", text),
        updatedAt: new Date().toISOString(),
        bookmarked: existing?.bookmarked,
        loggedActivityIds: existing?.loggedActivityIds,
        driveFileId: existing?.driveFileId,
        driveModifiedTime: existing?.driveModifiedTime,
        githubSha: existing?.githubSha,
        dirty: true,
      }));
      dispatchJournalLocalUpdated(userId, targetDate);

      const provider: JournalStorageProvider =
        params.storageProvider === "github" ? "github" : "google_drive";
      let synced = false;
      let fallbackNotice: string | undefined;
      try {
        if (provider === "github") {
          await syncJournalWithGitHub(userId, {
            uploadDates: [targetDate],
            pullRemote: false,
          });
        } else {
          await syncJournalWithDrive(userId, {
            uploadDates: [targetDate],
            pullRemote: false,
          });
        }
        synced = true;
        dispatchJournalLocalUpdated(userId, targetDate);
      } catch {
        synced = false;
        fallbackNotice = `Saved locally to Journal (${targetDate}) — tap Sync in Journal when reconnected`;
      }

      return {
        appliedResult: {
          journalDate: targetDate,
          journalSynced: synced,
          note: fallbackNotice,
        },
        summary: synced
          ? `Appended to Journal (${targetDate}) & synced`
          : fallbackNotice!,
      };
    }

    case "workflow_dispatch": {
      const workflow = action.workflow?.trim();
      const inputValue = action.input_value?.trim();
      if (!workflow || !inputValue) {
        throw new Error("Workflow dispatch requires a valid workflow and input value.");
      }
      const dispatched = await dispatchWikiWorkflow(userId, workflow, inputValue);
      const label =
        action.label?.trim() || `${dispatched.workflow} (${dispatched.inputValue})`;
      return {
        appliedResult: {
          workflow: dispatched.workflow,
          inputValue: dispatched.inputValue,
          dispatchedAt: dispatched.dispatchedAt,
          owner: dispatched.owner,
          repo: dispatched.repo,
          branch: dispatched.branch,
        },
        summary: `Triggered ${label}`,
      };
    }
  }
}

/**
 * Syncs the Library Vault after a GitHub Actions workflow completes, notifying
 * mounted `WikiPanel` views and invalidating `["wiki"]` (plus `["todos"]` and
 * `["agent", "proposals"]` whenever `librarian-routines.yml` ran).
 */
export async function syncLibraryAfterWorkflowRun(params: {
  userId: number;
  workflow: WikiWorkflowName;
  queryClient?: QueryClient;
}): Promise<WikiSyncResult> {
  const { userId, workflow, queryClient } = params;
  const result = await syncWikiWithGitHub(userId);
  notifyLocalWikiUpdated(userId);
  await queryClient?.invalidateQueries({ queryKey: ["wiki"] });
  if (workflow === "librarian-routines.yml") {
    await Promise.all([
      queryClient?.invalidateQueries({ queryKey: ["todos"] }),
      queryClient?.invalidateQueries({ queryKey: ["agent", "proposals"] }),
    ]);
  }
  return result;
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
