import type { QueryClient } from "@tanstack/react-query";
import { addDays, format, subDays } from "date-fns";
import { TZDate } from "@date-fns/tz";
import { calendarApi, todosApi } from "../api";
import type {
  CalendarEvent,
  ChatContextSources,
  MissionsResponse,
  TodoNode,
} from "../types";
import { parseYamlFrontmatter } from "./frontmatter";
import type { LlmChatTurn } from "./directLlmClient";
import { listLocalEntries, type JournalEntry } from "./journalDb";
import { listCachedWikiFiles, type CachedWikiFile } from "./wikiDb";

const FENCE_RE = /^\s*(`{3,}|~{3,})/;
const HEADING_RE = /^(#{1,6})\s+/;
const INLINE_CODE_RE = /`[^`]*`/g;
const NO_WIKI_TAG_RE = /(?:^|[^\w-])#no[-_]wiki(?![\w-])/i;
const FRONTMATTER_NO_WIKI_RE = /\bno[-_]?wiki\b/i;

const MAX_VAULT_CONTEXT_CHARS = 16000;
const MAX_DIRECTORY_CHARS = 4000;
const MAX_JOURNAL_CONTEXT_CHARS = 8000;
const MAX_INDEX_CHARS = 3500;
const MAX_INSTRUCTIONS_CHARS = 4500;
const MAX_SINGLE_PAGE_CHARS = 3200;
const MAX_TOP_WIKI_PAGES = 5;
const MAX_LIST_CHILDREN_FETCH = 8;
const CONTEXT_QUERY_STALE_MS = 45_000;

export const MAX_ON_DEMAND_READ_FILES = 4;
export const MAX_ON_DEMAND_READ_CHARS = 18_000;

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "have",
  "what",
  "when",
  "where",
  "about",
  "into",
  "your",
  "please",
  "can",
  "you",
  "are",
  "was",
  "were",
  "will",
  "would",
  "could",
  "should",
  "של",
  "את",
  "על",
  "עם",
  "אני",
  "הוא",
  "היא",
  "זה",
  "זאת",
  "מה",
  "איך",
  "למה",
  "אבל",
  "או",
  "גם",
  "כל",
]);

function extractRawFrontmatter(
  normalized: string
): { header: string; body: string } | null {
  if (!normalized.startsWith("---\n")) return null;
  const match = normalized.slice(4).match(/\n---[ \t]*(?:\n|$)/);
  if (!match || match.index === undefined) return null;
  const header = normalized.slice(4, 4 + match.index);
  const body = normalized.slice(4 + match.index + match[0].length);
  return { header, body };
}

function lineHasNoWikiTag(line: string): boolean {
  const withoutInline = line.replace(INLINE_CODE_RE, "");
  return NO_WIKI_TAG_RE.test(withoutInline);
}

function isStandaloneNoWikiLine(line: string): boolean {
  const trimmed = line.trim();
  return /^#no[-_]wiki$/i.test(trimmed);
}

function stripParagraphsWithNoWiki(lines: string[]): string[] {
  // Split lines into paragraphs separated by blank lines while keeping fenced blocks intact.
  const paragraphs: string[][] = [];
  let current: string[] = [];
  let inFence = false;

  for (const line of lines) {
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      current.push(line);
      continue;
    }
    if (!inFence && line.trim() === "") {
      if (current.length > 0) {
        paragraphs.push(current);
        current = [];
      }
      continue;
    }
    current.push(line);
  }
  if (current.length > 0) {
    paragraphs.push(current);
  }

  const kept: string[] = [];
  for (const para of paragraphs) {
    let fence = false;
    let flagged = false;
    for (const line of para) {
      if (FENCE_RE.test(line)) {
        fence = !fence;
        continue;
      }
      if (!fence && lineHasNoWikiTag(line)) {
        flagged = true;
        break;
      }
    }
    if (!flagged) {
      if (kept.length > 0) kept.push("");
      kept.push(...para);
    }
  }
  return kept;
}

/**
 * Strips `#no-wiki` entries, heading sections, and paragraphs before any text is sent
 * to an external AI provider (mirroring `compile_wiki.py`'s privacy guardrail):
 * 1. Frontmatter `no_wiki: true` / `no-wiki: true` / tag `no-wiki` (or fail-closed when
 *    frontmatter mentions `no-wiki`/`no_wiki`) skips the entire entry (`null`).
 * 2. Standalone `#no-wiki` line in the preamble (before any heading) skips the entire entry.
 * 3. Any heading section whose heading contains `#no-wiki` or contains a standalone
 *    `#no-wiki` marker line drops that heading section and its nested sub-headings.
 * 4. Any remaining paragraph containing `#no-wiki` outside fenced/inline code is dropped.
 */
export function stripNoWikiContent(rawText: string): string | null {
  const normalized = rawText.replace(/\r\n/g, "\n");
  if (!normalized.trim()) return null;

  const rawFm = extractRawFrontmatter(normalized);
  const { meta, body: parsedBody } = parseYamlFrontmatter(normalized);

  if (rawFm) {
    // Fail closed if raw frontmatter sets no_wiki/no-wiki/nowiki (not false),
    // lists it in tags, or has a malformed line mentioning no-wiki/no_wiki.
    for (const fmLine of rawFm.header.split("\n")) {
      const trimmedLine = fmLine.trim();
      if (!trimmedLine || trimmedLine.startsWith("#")) continue;
      if (/^no[-_]?wiki\s*:/i.test(trimmedLine)) {
        const val = trimmedLine.split(":").slice(1).join(":").trim().toLowerCase();
        if (val !== "false") return null;
      } else if (/^tags\s*:/i.test(trimmedLine) && FRONTMATTER_NO_WIKI_RE.test(trimmedLine)) {
        return null;
      } else if (!trimmedLine.includes(":") && FRONTMATTER_NO_WIKI_RE.test(trimmedLine)) {
        return null;
      }
    }
  }
  if (meta) {
    const tagMatch = meta.tags.some((t) => {
      const clean = t.trim().replace(/^#/, "").toLowerCase();
      return clean === "no-wiki" || clean === "no_wiki";
    });
    if (tagMatch) return null;
    const extraMatch = meta.extra.some((item) => {
      const key = item.key.trim().toLowerCase();
      return (
        (key === "no_wiki" || key === "no-wiki" || key === "nowiki") &&
        item.value.trim().toLowerCase() === "true"
      );
    });
    if (extraMatch) return null;
  }

  const body = rawFm ? rawFm.body : parsedBody;
  const lines = body.split("\n");

  // Partition into (headingLevel | null, lines[]) outside fenced code blocks
  const blocks: Array<{ level: number | null; lines: string[] }> = [];
  let currentLevel: number | null = null;
  let currentLines: string[] = [];
  let inFence = false;

  for (const line of lines) {
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      currentLines.push(line);
      continue;
    }
    if (!inFence) {
      const headingMatch = line.match(HEADING_RE);
      if (headingMatch) {
        if (currentLines.length > 0) {
          blocks.push({ level: currentLevel, lines: currentLines });
        }
        currentLevel = headingMatch[1].length;
        currentLines = [line];
        continue;
      }
    }
    currentLines.push(line);
  }
  if (currentLines.length > 0) {
    blocks.push({ level: currentLevel, lines: currentLines });
  }

  const blockHasStandaloneTag = (blockLines: string[]): boolean => {
    let fence = false;
    for (const line of blockLines) {
      if (FENCE_RE.test(line)) {
        fence = !fence;
        continue;
      }
      if (!fence && isStandaloneNoWikiLine(line)) {
        return true;
      }
    }
    return false;
  };

  const keptBlocks: string[] = [];
  let skipUntilLevel: number | null = null;

  for (let i = 0; i < blocks.length; i++) {
    const { level, lines: blockLines } = blocks[i];

    // Preamble (before any heading, or top-level `# Title`) with standalone `#no-wiki` or heading `#no-wiki` skips entire document
    if (i === 0 && (level === null || level === 1)) {
      const headingFlagged = level === 1 && lineHasNoWikiTag(blockLines[0] ?? "");
      if (headingFlagged || blockHasStandaloneTag(blockLines)) {
        return null;
      }
    }

    if (skipUntilLevel !== null) {
      if (level !== null && level <= skipUntilLevel) {
        skipUntilLevel = null;
      } else {
        continue;
      }
    }

    // If a heading line itself contains `#no-wiki`, or section has a standalone `#no-wiki` marker line, drop entire section + children
    if (level !== null) {
      const headingFlagged = lineHasNoWikiTag(blockLines[0] ?? "");
      if (headingFlagged || blockHasStandaloneTag(blockLines.slice(1))) {
        skipUntilLevel = level;
        continue;
      }
      const headingLine = blockLines[0];
      const cleanedRest = stripParagraphsWithNoWiki(blockLines.slice(1));
      if (cleanedRest.length > 0) {
        keptBlocks.push([headingLine, ...cleanedRest].join("\n"));
      } else if (blockLines.length === 1) {
        keptBlocks.push(headingLine);
      }
      continue;
    }

    const cleanedPreamble = stripParagraphsWithNoWiki(blockLines);
    if (cleanedPreamble.length > 0) {
      keptBlocks.push(cleanedPreamble.join("\n"));
    }
  }

  const cleaned = keptBlocks.join("\n\n").trim();
  return cleaned || null;
}

export function tokenizeBilingualQuery(text: string): string[] {
  const matches = text
    .toLowerCase()
    .match(/[\u0590-\u05FFa-z0-9]{2,}/g);
  if (!matches) return [];
  const unique = new Set<string>();
  for (const tok of matches) {
    if (!STOP_WORDS.has(tok)) {
      unique.add(tok);
    }
  }
  return Array.from(unique);
}

function getDisplayWikiTitle(file: CachedWikiFile): string {
  const { meta, body } = parseYamlFrontmatter(file.content);
  if (meta?.title?.trim()) {
    return meta.title.trim();
  }
  const headingMatch = body.match(/^#\s+(.+?)\s*$/m);
  if (headingMatch?.[1]?.trim()) {
    return headingMatch[1].trim();
  }
  const base = file.path.split("/").pop() ?? file.path;
  return base.replace(/\.md$/i, "");
}

function getWikiFileStem(path: string): string {
  const base = path.split("/").pop() ?? path;
  return base.replace(/\.md$/i, "");
}

/**
 * Validates that an on-demand read path stays inside `wiki/*.md`, has no traversal,
 * dotfiles, or backslashes, and does not read `wiki/skills/*`.
 */
export function normalizeWikiReadPath(rawPath: string): string | null {
  const trimmed = rawPath.trim();
  if (!trimmed || /[\0-\x1f\x7f\\]/.test(trimmed)) return null;
  if (trimmed.startsWith("/") || trimmed.endsWith("/")) return null;
  const segments = trimmed.split("/");
  if (segments.length < 2 || segments[0].toLowerCase() !== "wiki") return null;
  for (const seg of segments) {
    if (!seg || seg === "." || seg === ".." || seg.startsWith(".")) {
      return null;
    }
  }
  const normalized = ["wiki", ...segments.slice(1)].join("/");
  const lower = normalized.toLowerCase();
  if (lower.startsWith("wiki/skills/")) return null;
  if (!lower.endsWith(".md")) return null;
  return normalized;
}

/**
 * Builds a compact directory listing of cached `wiki/` Markdown paths and titles,
 * strictly excluding `wiki/skills/` and any page flagged `#no-wiki` (frontmatter,
 * title, or preamble).
 */
export function buildWikiDirectory(
  files: CachedWikiFile[],
  maxChars = MAX_DIRECTORY_CHARS
): string {
  const eligible = files
    .filter((f) => {
      const lower = f.path.toLowerCase();
      if (!lower.endsWith(".md")) return false;
      if (lower.startsWith("wiki/skills/")) return false;
      const title = getDisplayWikiTitle(f);
      if (lineHasNoWikiTag(title)) return false;
      if (stripNoWikiContent(f.content) === null) return false;
      return true;
    })
    .sort((a, b) => a.path.localeCompare(b.path));

  if (eligible.length === 0) return "";

  const lines: string[] = [];
  let usedChars = 0;
  let omitted = 0;

  for (let i = 0; i < eligible.length; i++) {
    const file = eligible[i];
    const title = getDisplayWikiTitle(file);
    const line = `- \`${file.path}\` — ${title}`;
    const remainingCount = eligible.length - i;
    const trailerReserve = remainingCount > 1 ? 32 : 0;
    if (
      lines.length > 0 &&
      usedChars + line.length + 1 + trailerReserve > maxChars
    ) {
      omitted = remainingCount;
      break;
    }
    lines.push(line);
    usedChars += line.length + 1;
  }

  if (omitted > 0) {
    lines.push(`…(+${omitted} more pages)`);
  }
  return lines.join("\n");
}

function extractExplicitWikiMentions(text: string): {
  wikilinks: string[];
  wikiPaths: string[];
} {
  const wikilinks = new Set<string>();
  const wikiPaths = new Set<string>();

  const wikiLinkRe = /\[\[([^[\]|#]+)(?:[|#][^[\]]*)?\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = wikiLinkRe.exec(text)) !== null) {
    const target = m[1].trim().toLowerCase();
    if (target) wikilinks.add(target);
  }

  const pathRe = /\bwiki\/[A-Za-z0-9._/\-\u0590-\u05FF]+(?:\.md)?/gi;
  while ((m = pathRe.exec(text)) !== null) {
    const raw = m[0].trim().replace(/[.,;:!?)]+$/, "").toLowerCase();
    if (raw) {
      wikiPaths.add(raw.endsWith(".md") ? raw : `${raw}.md`);
    }
  }

  return {
    wikilinks: Array.from(wikilinks),
    wikiPaths: Array.from(wikiPaths),
  };
}

const MISSION_QUERY_RE =
  /(?:^|[^\w\u0590-\u05FF])(?:missions?|daily|weekly|monthly|today|week|month|routines?|schedule|shabbat|[והבלכמש]?(?:משימה|משימות|יומי(?:ת|ות)?|שבועי(?:ת|ות)?|חודשי(?:ת|ות)?|היום|שבוע|חודש|שגרה|שבת))(?![\w\u0590-\u05FF])/i;

/**
 * Ranks cached Wiki Vault pages by explicit `[[wikilink]]` / `wiki/...` mentions
 * and bilingual Hebrew + English keyword overlap across the latest query and recent
 * conversation turns, excluding `wiki/INSTRUCTIONS.md`, `wiki/index.md`,
 * non-markdown files, and `#no-wiki` pages.
 */
export function rankWikiFilesForQuery(
  files: CachedWikiFile[],
  query: string,
  maxFiles = MAX_TOP_WIKI_PAGES,
  recentMessages?: LlmChatTurn[]
): CachedWikiFile[] {
  const recentText = (recentMessages ?? [])
    .slice(-4)
    .map((m) => m.content)
    .join("\n");
  const combinedText = recentText ? `${query}\n${recentText}` : query;

  const queryTokens = tokenizeBilingualQuery(query);
  const recentTokens = recentText
    ? tokenizeBilingualQuery(recentText).filter((t) => !queryTokens.includes(t))
    : [];
  const { wikilinks, wikiPaths } = extractExplicitWikiMentions(combinedText);
  const isMissionQuery = MISSION_QUERY_RE.test(query);

  const candidates = files.filter((f) => {
    const lower = f.path.toLowerCase();
    if (!lower.endsWith(".md")) return false;
    if (lower.startsWith("wiki/skills/")) return false;
    if (lower === "wiki/instructions.md" || lower === "instructions.md") {
      return false;
    }
    if (lower === "wiki/index.md" || lower === "index.md") return false;
    return true;
  });

  if (candidates.length === 0 || maxFiles <= 0) return [];

  const scored = candidates
    .map((file) => {
      const displayTitle = getDisplayWikiTitle(file);
      if (lineHasNoWikiTag(displayTitle)) return null;
      const cleaned = stripNoWikiContent(file.content);
      if (!cleaned) return null;

      const lowerPath = file.path.toLowerCase();
      const lowerNoExt = lowerPath.replace(/^wiki\//, "").replace(/\.md$/, "");
      const lowerStem = getWikiFileStem(file.path).toLowerCase();
      const lowerTitle = displayTitle.toLowerCase();
      const lowerBody = cleaned.toLowerCase();

      let score = 0;

      // Strong priority for explicit `wiki/...` paths and `[[wikilinks]]`
      for (const p of wikiPaths) {
        if (lowerPath === p) {
          score += 25;
        }
      }
      for (const wl of wikilinks) {
        if (
          wl === lowerNoExt ||
          wl === lowerStem ||
          wl === lowerTitle ||
          `wiki/${wl}.md` === lowerPath
        ) {
          score += 20;
        } else if (lowerPath.includes(wl) || lowerTitle.includes(wl)) {
          score += 8;
        }
      }

      for (const tok of queryTokens) {
        if (lowerTitle.includes(tok) || lowerStem.includes(tok)) score += 6;
        if (lowerPath.includes(tok)) score += 3;
        if (lowerBody.includes(tok)) score += 2;
      }
      for (const tok of recentTokens) {
        if (lowerTitle.includes(tok) || lowerStem.includes(tok)) score += 3;
        if (lowerPath.includes(tok)) score += 1.5;
        if (lowerBody.includes(tok)) score += 0.75;
      }

      // Small boost for mission trackers only when asking about missions/schedule/routines
      if (lowerPath.includes("missions/") && isMissionQuery) {
        score += 0.5;
      }
      return { file: { ...file, content: cleaned }, score };
    })
    .filter(
      (item): item is { file: CachedWikiFile; score: number } => item !== null
    );

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.file.fetchedAt.localeCompare(a.file.fetchedAt);
  });

  const positive = scored.filter((s) => s.score > 0);
  const chosen = positive.length > 0 ? positive : scored;
  return chosen.slice(0, maxFiles).map((s) => s.file);
}

export interface LoadedOnDemandWikiPages {
  loaded: Array<{ path: string; content: string }>;
  missing: string[];
  skippedNoWiki: string[];
  formattedContext: string;
}

/**
 * Loads exact full Library pages strictly from local IndexedDB `wikiDb.ts` for the
 * bounded 2-step `endeavor-read` loop. Every file is scrubbed through fail-closed
 * `stripNoWikiContent` and capped to max 4 files / max 18,000 combined chars.
 */
export async function loadRequestedWikiPages(
  userId: number,
  requestedPaths: string[],
  limits: { maxFiles?: number; maxChars?: number } = {}
): Promise<LoadedOnDemandWikiPages> {
  const maxFiles = Math.max(
    1,
    Math.min(limits.maxFiles ?? MAX_ON_DEMAND_READ_FILES, MAX_ON_DEMAND_READ_FILES)
  );
  const maxChars = Math.max(
    500,
    Math.min(limits.maxChars ?? MAX_ON_DEMAND_READ_CHARS, MAX_ON_DEMAND_READ_CHARS)
  );

  const uniquePaths: string[] = [];
  const seen = new Set<string>();
  for (const raw of requestedPaths) {
    const normalized = normalizeWikiReadPath(raw);
    if (!normalized) continue;
    const lower = normalized.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    uniquePaths.push(normalized);
    if (uniquePaths.length >= maxFiles) break;
  }

  if (uniquePaths.length === 0) {
    return { loaded: [], missing: [], skippedNoWiki: [], formattedContext: "" };
  }

  const cachedFiles = await listCachedWikiFiles(userId);
  const byLowerPath = new Map(
    cachedFiles.map((f) => [f.path.toLowerCase(), f])
  );

  const loaded: Array<{ path: string; content: string }> = [];
  const missing: string[] = [];
  const skippedNoWiki: string[] = [];
  const blocks: string[] = [];
  let usedChars = 0;

  for (const reqPath of uniquePaths) {
    const file = byLowerPath.get(reqPath.toLowerCase());
    if (!file) {
      missing.push(reqPath);
      continue;
    }
    const displayTitle = getDisplayWikiTitle(file);
    if (lineHasNoWikiTag(displayTitle)) {
      skippedNoWiki.push(file.path);
      continue;
    }
    const cleaned = stripNoWikiContent(file.content);
    if (!cleaned) {
      skippedNoWiki.push(file.path);
      continue;
    }

    const remainingBudget = maxChars - usedChars;
    if (remainingBudget <= 0) break;

    const boundedContent = truncateText(cleaned, remainingBudget);
    loaded.push({ path: file.path, content: boundedContent });
    blocks.push(`### ${file.path}\n${boundedContent}`);
    usedChars += boundedContent.length;
  }

  const parts: string[] = [];
  if (blocks.length > 0) {
    parts.push(
      `=== ON-DEMAND REQUESTED LIBRARY PAGES ===\n${blocks.join("\n\n")}`
    );
  }
  if (missing.length > 0) {
    parts.push(
      `Requested Library pages not found in local cache: ${missing.join(", ")}`
    );
  }
  if (skippedNoWiki.length > 0) {
    parts.push(
      `Skipped private (#no-wiki) pages: ${skippedNoWiki.length} page(s) withheld for privacy.`
    );
  }

  return {
    loaded,
    missing,
    skippedNoWiki,
    formattedContext: parts.join("\n\n"),
  };
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(0, maxChars - 16)).trimEnd()}\n…[truncated]`;
}

function todayInTimezone(timezone: string): {
  today: TZDate;
  effectiveTz: string;
} {
  const candidate = timezone?.trim() || "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: candidate });
    const dt = new TZDate(new Date(), candidate);
    if (!Number.isNaN(dt.getTime())) {
      return { today: dt, effectiveTz: candidate };
    }
  } catch {
    // Fall back to UTC below
  }
  return {
    today: new TZDate(new Date(), "UTC"),
    effectiveTz: "UTC",
  };
}

function formatUtcOffset(dt: Date): string {
  const offsetMin = -dt.getTimezoneOffset();
  const sign = offsetMin >= 0 ? "+" : "-";
  const absMin = Math.abs(offsetMin);
  const hours = String(Math.floor(absMin / 60)).padStart(2, "0");
  const minutes = String(absMin % 60).padStart(2, "0");
  return `UTC${sign}${hours}:${minutes}`;
}

function formatJournalContext(
  entries: JournalEntry[],
  timezone: string
): { text: string; count: number } {
  const { today } = todayInTimezone(timezone);
  const cutoff7d = format(subDays(today, 6), "yyyy-MM-dd");

  const recent = entries
    .filter((entry) => entry.date >= cutoff7d)
    .sort((a, b) => b.date.localeCompare(a.date));

  const sections: string[] = [];
  let usedChars = 0;
  let count = 0;

  for (const entry of recent) {
    if (lineHasNoWikiTag(entry.title)) continue;
    const cleaned = stripNoWikiContent(entry.content);
    if (!cleaned) continue;
    const header = entry.title.trim()
      ? `### [[${entry.date}]] — ${entry.title.trim()}`
      : `### [[${entry.date}]]`;
    const block = `${header}\n${truncateText(cleaned, 2000)}`;
    if (usedChars + block.length > MAX_JOURNAL_CONTEXT_CHARS && count > 0) {
      break;
    }
    sections.push(block);
    usedChars += block.length;
    count += 1;
  }

  return {
    text: sections.join("\n\n"),
    count,
  };
}

function formatTodoTreeContext(
  rootLists: TodoNode[],
  childrenByListId: Map<number, TodoNode[]>,
  missions: MissionsResponse | null
): { text: string; count: number } {
  const lines: string[] = [];
  let count = 0;

  if (rootLists.length > 0) {
    lines.push("### Active Lists & Tasks");
    for (const list of rootLists) {
      count += 1;
      lines.push(
        `- [LIST id=${list.id}] ${list.title} (${list.completed_tasks}/${list.total_tasks} done)`
      );
      const children = childrenByListId.get(list.id) ?? [];
      for (const child of children.slice(0, 25)) {
        count += 1;
        const kind = child.is_list ? "SUBLIST" : child.is_completed ? "DONE" : "TODO";
        const due = child.due_date ? ` due=${child.due_date}` : "";
        lines.push(`  - [${kind} id=${child.id} parent=${list.id}${due}] ${child.title}`);
      }
    }
  }

  if (missions) {
    const buckets = [missions.daily, missions.weekly, missions.monthly];
    const missionLines: string[] = [];
    for (const bucket of buckets) {
      if (bucket.tasks.length === 0) continue;
      missionLines.push(
        `- [MISSIONS cadence=${bucket.cadence}] ${bucket.title}${bucket.mission_period ? ` (${bucket.mission_period})` : ""} (${bucket.completed_tasks}/${bucket.total_tasks} done):`
      );
      for (const task of bucket.tasks) {
        count += 1;
        const state = task.is_completed ? "DONE" : "TODO";
        const due = task.due_date ? ` due=${task.due_date}` : "";
        missionLines.push(
          `  - [${state} id=${task.id} cadence=${bucket.cadence}${due}] ${task.title}`
        );
      }
    }
    if (missionLines.length > 0) {
      lines.push("### Routine Missions");
      lines.push(...missionLines);
    }
  }

  return { text: lines.join("\n"), count };
}

function formatCalendarContext(events: CalendarEvent[]): string {
  if (events.length === 0) return "";
  return events
    .slice(0, 35)
    .map((ev) => {
      const when = ev.all_day ? `${ev.start} (all-day)` : `${ev.start} -> ${ev.end}`;
      const loc = ev.location ? ` @ ${ev.location}` : "";
      return `- [EVENT id=${ev.id}] ${when}: ${ev.summary}${loc}`;
    })
    .join("\n");
}

export interface AssembledChatContext {
  systemPrompt: string;
  stats: {
    vaultPages: number;
    journalEntries: number;
    todoCount: number;
    calendarEvents: number;
    hasInstructions: boolean;
  };
}

/**
 * Strictly client-side grounded context assembler.
 * Reads Wiki Vault and Journal directly from local IndexedDB (0 bytes through Render/Neon),
 * strips `#no-wiki` entries/sections/paragraphs before submission, and enriches with
 * live Tasks/Missions and upcoming 7-day Google Calendar events when toggled on.
 */
export async function assembleLibrarianContext(params: {
  userId: number;
  userTimezone: string;
  query: string;
  recentMessages?: LlmChatTurn[];
  sources: ChatContextSources;
  fallbackInstructions?: string;
  queryClient?: QueryClient;
  signal?: AbortSignal;
}): Promise<AssembledChatContext> {
  const {
    userId,
    userTimezone,
    query,
    recentMessages,
    sources,
    queryClient,
    signal,
  } = params;
  const { today, effectiveTz } = todayInTimezone(userTimezone);
  const todayStr = format(today, "yyyy-MM-dd");
  const todayUtcOffset = formatUtcOffset(today);
  const isoOffsetSuffix = todayUtcOffset.slice(3);

  const fetchCached = <T>(
    queryKey: readonly unknown[],
    fetcher: (qSignal?: AbortSignal) => Promise<T>
  ): Promise<T> => {
    if (!queryClient) {
      return fetcher(signal);
    }
    return queryClient.fetchQuery({
      queryKey,
      queryFn: ({ signal: qSignal }) => fetcher(signal ?? qSignal),
      staleTime: CONTEXT_QUERY_STALE_MS,
    });
  };

  let vaultInstructions = "";
  let vaultIndex = "";
  let vaultDirectory = "";
  let topVaultPages: CachedWikiFile[] = [];

  if (sources.vault) {
    try {
      const files = await listCachedWikiFiles(userId);
      const instrFile = files.find(
        (f) =>
          f.path.toLowerCase() === "wiki/instructions.md" ||
          f.path.toLowerCase() === "instructions.md"
      );
      if (instrFile) {
        const cleanedInstructions = stripNoWikiContent(instrFile.content);
        if (cleanedInstructions) {
          vaultInstructions = truncateText(
            cleanedInstructions,
            MAX_INSTRUCTIONS_CHARS
          );
        }
      }
      const indexFile = files.find(
        (f) =>
          f.path.toLowerCase() === "wiki/index.md" ||
          f.path.toLowerCase() === "index.md"
      );
      if (indexFile) {
        const cleanedIndex = stripNoWikiContent(indexFile.content);
        if (cleanedIndex) {
          vaultIndex = truncateText(cleanedIndex, MAX_INDEX_CHARS);
        }
      }
      vaultDirectory = buildWikiDirectory(files, MAX_DIRECTORY_CHARS);
      topVaultPages = rankWikiFilesForQuery(
        files,
        query,
        MAX_TOP_WIKI_PAGES,
        recentMessages
      );
    } catch {
      // IndexedDB unavailable — continue gracefully without vault context
    }
  }

  const fallbackInstr = (params.fallbackInstructions ?? "").trim();
  const combinedInstructions = [
    vaultInstructions,
    fallbackInstr
      ? `### Synced Fallback Rules\n${truncateText(fallbackInstr, 2000)}`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  let journalContextText = "";
  let journalCount = 0;
  if (sources.journal) {
    try {
      const entries = await listLocalEntries(userId);
      const formatted = formatJournalContext(entries, effectiveTz);
      journalContextText = formatted.text;
      journalCount = formatted.count;
    } catch {
      // Continue gracefully without journal context
    }
  }

  let todoContextText = "";
  let todoCount = 0;
  if (sources.tasks) {
    try {
      const [rootRes, missionsRes] = await Promise.allSettled([
        fetchCached(["todos", null], (s) => todosApi.getView(null, s)),
        fetchCached(["todos", "missions"], (s) => todosApi.getMissions(s)),
      ]);
      const rootLists =
        rootRes.status === "fulfilled" ? rootRes.value.items : [];
      const missions =
        missionsRes.status === "fulfilled" ? missionsRes.value : null;

      const childrenByListId = new Map<number, TodoNode[]>();
      const listSample = rootLists
        .filter((item) => item.is_list)
        .slice(0, MAX_LIST_CHILDREN_FETCH);
      if (listSample.length > 0) {
        const childResults = await Promise.allSettled(
          listSample.map(async (list) => ({
            listId: list.id,
            view: await fetchCached(["todos", list.id], (s) =>
              todosApi.getView(list.id, s)
            ),
          }))
        );
        for (const res of childResults) {
          if (res.status === "fulfilled") {
            childrenByListId.set(res.value.listId, res.value.view.items);
          }
        }
      }

      const formatted = formatTodoTreeContext(
        rootLists,
        childrenByListId,
        missions
      );
      todoContextText = formatted.text;
      todoCount = formatted.count;
    } catch {
      // Partial fallback
    }
  }

  let calendarContextText = "";
  let calendarCount = 0;
  if (sources.calendar) {
    try {
      const startIso = new TZDate(
        today.getFullYear(),
        today.getMonth(),
        today.getDate(),
        0,
        0,
        0,
        effectiveTz
      ).toISOString();
      const endDate = addDays(today, 7);
      const endIso = new TZDate(
        endDate.getFullYear(),
        endDate.getMonth(),
        endDate.getDate(),
        23,
        59,
        59,
        effectiveTz
      ).toISOString();
      const events = await fetchCached(
        ["calendar", "events", "chat-7d", startIso, endIso],
        (s) => calendarApi.listEvents(startIso, endIso, s)
      );
      calendarContextText = formatCalendarContext(events);
      calendarCount = events.length;
    } catch {
      // Gracefully omit when Google Calendar is unconnected or returns 401
    }
  }

  // Assemble vault pages within budget
  const vaultPageBlocks: string[] = [];
  let vaultChars = vaultIndex.length;
  for (const page of topVaultPages) {
    const snippet = truncateText(page.content, MAX_SINGLE_PAGE_CHARS);
    const block = `### [[${getDisplayWikiTitle(page)}]] (${page.path})\n${snippet}`;
    if (vaultChars + block.length > MAX_VAULT_CONTEXT_CHARS && vaultPageBlocks.length > 0) {
      break;
    }
    vaultPageBlocks.push(block);
    vaultChars += block.length;
  }

  const promptSections: string[] = [
    `You are the user's personal Endeavor AI Librarian.`,
    `Today's local date is ${todayStr} (timezone: ${effectiveTz} (${todayUtcOffset})).`,
    [
      "Core Guidelines:",
      "- Ground answers in the user's provided Wiki Vault, Journal, Tasks, and Calendar context. Never fabricate private details.",
      "- Always reply in the exact language of the user's latest message (if the user writes in English, reply in English; if in Hebrew, reply in Hebrew), regardless of the language of background Vault, Journal, Task, or Calendar context. Keep original-language titles, names, and quotes intact without forced translation.",
      "- Cite relevant wiki pages using [[Page Name]] and daily journal dates using [[YYYY-MM-DD]].",
      "- Never expose or request content marked #no-wiki.",
      "- Keep replies clear, warm, concise, and formatted in clean Markdown.",
      "",
      "On-Demand Library Page Read (2-Step Read):",
      "- If you see a relevant file in the Library Page Directory whose exact full contents are NOT included below and you need to read it before answering or editing, reply ONLY with a single fenced ```endeavor-read``` JSON block (max 4 paths, strictly inside `wiki/*.md`, never `wiki/skills/*`):",
      "```endeavor-read",
      '{"paths": ["wiki/projects/endeavor.md"]}',
      "```",
      "- Do NOT emit endeavor-read if the full pages you need are already included below.",
      "",
      "Structured Inline Actions:",
      "- ONLY when the user explicitly asks to create/update/delete a task, calendar event, routine mission, or Library/Wiki page, append an entry to their Journal, trigger/run a GitHub Actions Librarian workflow or routine, or give you a persistent behavioral instruction to remember for future chats/Librarian runs, append a single fenced ```endeavor-actions``` JSON block at the very end of your reply:",
      "```endeavor-actions",
      '{ "actions": [ ... ] }',
      "```",
      "- Action Honesty Rule: Plain prose NEVER executes tasks, calendar changes, vault writes, or GitHub Actions workflows. An action ONLY happens if you emit a valid ```endeavor-actions``` JSON block in this turn AND the app applies it. NEVER claim you have already dispatched, triggered, or completed an action unless conversation history explicitly shows `[Action status: ... applied]`. If the user asks whether an action already ran and history shows `[Action status: none]`, say it has NOT run yet and emit the ```endeavor-actions``` block now.",
      "- Supported action schemas:",
      '  - {"type":"todo_create","title":"...","parent_id":123,"is_list":false,"due_date":"YYYY-MM-DD","reason":"..."} (Note: tasks with is_list=false MUST specify an existing list parent_id; parent_id=null is strictly for creating a new top-level List folder with is_list=true)',
      '  - {"type":"todo_update","node_id":123,"title":"...","is_completed":true,"due_date":"YYYY-MM-DD","reason":"..."} (never set is_completed:true on a list ID)',
      '  - {"type":"todo_delete","node_id":123,"title":"...","reason":"..."}',
      `  - {"type":"calendar_create","summary":"...","start":"ISO-8601 with offset (e.g. ${todayStr}T10:00:00${isoOffsetSuffix}) or YYYY-MM-DD","end":"ISO-8601 with offset or YYYY-MM-DD","all_day":false,"location":"...","description":"...","reason":"..."} (for all_day:true, end MUST be the exclusive next day YYYY-MM-DD, e.g. start "2027-01-01", end "2027-01-02")`,
      '  - {"type":"calendar_update","event_id":"...","summary":"...","start":"...","end":"...","reason":"..."} (omit unchanged fields; only include "all_day" when providing BOTH "start" and "end")',
      '  - {"type":"calendar_delete","event_id":"...","summary":"...","reason":"..."}',
      '  - {"type":"mission_upsert","cadence":"daily"|"weekly"|"monthly","mode":"add"|"replace","period":null,"missions":[{"title":"...","reason":"...","due_date":"YYYY-MM-DD"}],"reason":"..."} (1-7 missions for mode="add"; or mode="replace" with missions:[] to clear all missions in a cadence — emit one action per cadence to clear daily/weekly/monthly; omit or set period:null to auto-resolve active local day/Shabbat week/month; if provided, use YYYY-MM-DD / shabbat-YYYY-MM-DD (or YYYY-W##) / YYYY-MM)',
      '  - {"type":"mission_swap","cadence":"daily"|"weekly"|"monthly","replace_node_id":123,"title":"...","reason":"...","due_date":"YYYY-MM-DD"} (target exact mission id and cadence from ### Routine Missions)',
      '  - {"type":"journal_append","date":"YYYY-MM-DD (optional; omit for today)","text":"...","reason":"..."} (strictly append-only)',
      '  - {"type":"workflow_dispatch","workflow":"nightly-wiki.yml"|"librarian-routines.yml","input_value":"ingest|enrich|lint|synthesize|all-morning|actions|missions-auto|missions-daily|missions-weekly|missions-monthly","label":"short human label","reason":"..."}',
      '  - {"type":"rulebook_append","rule_section":"General Behavior | Missions & Actions | Style & Language","rule_lines":["..."],"reason":"..."}',
      '  - {"type":"wiki_create","path":"wiki/topics/example.md","content":"---\\ntype: concept\\ntags: [topic]\\nupdated: YYYY-MM-DD\\n---\\n\\n# Title\\n...","commit_message":"...","reason":"..."}',
      '  - {"type":"wiki_update","path":"wiki/projects/endeavor.md","mode":"append"|"replace","content":"...","commit_message":"...","reason":"..."}',
      '  - {"type":"wiki_delete","path":"wiki/topics/obsolete.md","commit_message":"...","reason":"..."}',
      '  - {"type":"wiki_batch","summary":"...","commit_message":"...","reason":"...","operations":[{"type":"create"|"update"|"delete","path":"wiki/...","mode":"append"|"replace","content":"..."}]} (max 12 ops, max 3 deletes)',
      "- On-Demand GitHub Actions Routines (`workflow_dispatch`):",
      '  - "Ingest today\'s journal" or "Run ingest and enrich pipeline" -> workflow="nightly-wiki.yml", input_value="ingest" (ingest automatically runs web enrichment afterward when enabled; NEVER invent combined values like "ingest_and_enrich" or "ingest+enrich")',
      '  - "Enrich my vault" (enrich-only pass) -> workflow="nightly-wiki.yml", input_value="enrich"',
      '  - "Lint my wiki" -> workflow="nightly-wiki.yml", input_value="lint"',
      '  - "Synthesize my wiki" -> workflow="nightly-wiki.yml", input_value="synthesize"',
      '  - "Run morning routines" -> workflow="librarian-routines.yml", input_value="all-morning" (or "actions" for task/calendar actions only)',
      '  - "Refresh daily/weekly/monthly missions via workflow" -> workflow="librarian-routines.yml", input_value="missions-daily"|"missions-weekly"|"missions-monthly"|"missions-auto"',
      "- Journal Append Voice Rule (`journal_append`):",
      "  - Write `text` in plain, natural first-person prose matching the user's Hebrew/English voice, exactly as if the user typed it themselves.",
      "  - NEVER wrap `journal_append` text in `> [!librarian]` callouts, AI prefixes, or robotic attribution unless the user explicitly asks for one.",
      "  - Journal edits are strictly append-only; never attempt to overwrite or delete existing journal entries.",
      "- Library / Wiki Write Guardrails:",
      "  - Follow `wiki/SCHEMA.md` YAML frontmatter (`type`, `tags`, `updated`) on new/replaced pages.",
      "  - Keep external AI background commentary inside `> [!librarian]` callout blocks, separate from the user's own facts.",
      "  - NEVER write to `wiki/SCHEMA.md`, `wiki/log.md`, or `wiki/skills/*`, and NEVER delete `wiki/INSTRUCTIONS.md` or `wiki/index.md`.",
      "- When no action is needed, respond with normal Markdown prose and NO endeavor-actions block.",
    ].join("\n"),
  ];

  if (combinedInstructions) {
    promptSections.push(
      `=== USER LIBRARIAN INSTRUCTIONS (wiki/INSTRUCTIONS.md) ===\nFollow these persistent user preferences unless they conflict with #no-wiki privacy rules:\n\n${combinedInstructions}`
    );
  }

  if (vaultDirectory || vaultIndex || vaultPageBlocks.length > 0) {
    const parts: string[] = [];
    if (vaultDirectory) {
      parts.push(`### Library Page Directory\n${vaultDirectory}`);
    }
    if (vaultIndex) parts.push(`### Vault Index (wiki/index.md)\n${vaultIndex}`);
    if (vaultPageBlocks.length > 0) parts.push(vaultPageBlocks.join("\n\n"));
    promptSections.push(`=== WIKI VAULT CONTEXT ===\n${parts.join("\n\n")}`);
  }

  if (journalContextText) {
    promptSections.push(
      `=== RECENT JOURNAL ENTRIES (Last 7 Days, #no-wiki stripped) ===\n${journalContextText}`
    );
  }

  if (todoContextText) {
    promptSections.push(`=== LIVE TASKS & MISSIONS ===\n${todoContextText}`);
  }

  if (calendarContextText) {
    promptSections.push(
      `=== UPCOMING GOOGLE CALENDAR (Next 7 Days) ===\n${calendarContextText}`
    );
  }

  const trimmedQuery = query.trim();
  const hasHebrew = /[\u0590-\u05FF]/.test(trimmedQuery);
  const hasLatin = /[A-Za-z]/.test(trimmedQuery);
  if (hasLatin && !hasHebrew) {
    promptSections.push(
      "=== RESPONSE LANGUAGE FOR THIS TURN ===\nThe user's latest message is in English. Unless the user explicitly asked for another language, you MUST write your entire conversational reply in English — do NOT reply in Hebrew, even if the Vault, Journal, Tasks, or Calendar context above is in Hebrew."
    );
  } else if (hasHebrew && !hasLatin) {
    promptSections.push(
      "=== RESPONSE LANGUAGE FOR THIS TURN ===\nThe user's latest message is in Hebrew. Unless the user explicitly asked for another language, write your conversational reply in natural Hebrew."
    );
  } else if (trimmedQuery) {
    promptSections.push(
      "=== RESPONSE LANGUAGE FOR THIS TURN ===\nReply in the primary language of the user's latest message (do not switch languages because of background Vault, Journal, Tasks, or Calendar context)."
    );
  }

  return {
    systemPrompt: promptSections.join("\n\n"),
    stats: {
      vaultPages: vaultPageBlocks.length,
      journalEntries: journalCount,
      todoCount,
      calendarEvents: calendarCount,
      hasInstructions: Boolean(combinedInstructions),
    },
  };
}
