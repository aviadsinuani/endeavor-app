export interface FrontmatterMeta {
  title?: string;
  subtitle?: string;
  author?: string;
  date?: string;
  updated?: string;
  updatedAt?: string;
  type?: string;
  bookmarked?: boolean;
  loggedActivity: string[];
  tags: string[];
  aliases: string[];
  sources: string[];
  extra: Array<{ key: string; value: string }>;
}

type ListFieldKey = "tags" | "logged_activity" | "aliases" | "sources";

export function unquoteYamlValue(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === "string") return parsed;
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

export function parseInlineYamlArray(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed
        .map((item) =>
          typeof item === "string" ? item.trim() : String(item ?? "").trim()
        )
        .filter(Boolean);
    }
  } catch {
    // Fall back to comma-splitting for legacy unquoted YAML inline lists
  }
  return raw
    .slice(1, -1)
    .split(",")
    .map((t) => unquoteYamlValue(t))
    .filter(Boolean);
}

function appendListField(
  meta: FrontmatterMeta,
  key: ListFieldKey,
  items: string[]
): void {
  if (key === "tags") meta.tags.push(...items);
  else if (key === "logged_activity") meta.loggedActivity.push(...items);
  else if (key === "aliases") meta.aliases.push(...items);
  else meta.sources.push(...items);
}

const LIST_KEYS = new Set<string>([
  "tags",
  "logged_activity",
  "aliases",
  "sources",
]);

/**
 * Single shared YAML frontmatter parser used across Journal (`journalDb.ts`),
 * Wiki (`wikiGraph.ts`), and the rich Markdown preview (`JournalMarkdownPreviewImpl.tsx`).
 */
export function parseYamlFrontmatter(raw: string): {
  meta: FrontmatterMeta | null;
  body: string;
} {
  const normalized = raw.replace(/\r\n/g, "\n");
  const match = normalized.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (!match) {
    return { meta: null, body: normalized };
  }

  const meta: FrontmatterMeta = {
    tags: [],
    loggedActivity: [],
    aliases: [],
    sources: [],
    extra: [],
  };
  let activeListKey: ListFieldKey | null = null;
  let hasAny = false;

  for (const line of match[1].split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    if (activeListKey && /^\s*-\s+/.test(line)) {
      const item = unquoteYamlValue(line.replace(/^\s*-\s+/, ""));
      if (item) {
        appendListField(meta, activeListKey, [item]);
        hasAny = true;
      }
      continue;
    }

    const sepIndex = line.indexOf(":");
    if (sepIndex === -1) {
      activeListKey = null;
      continue;
    }

    const rawKey = line.slice(0, sepIndex).trim();
    const key = rawKey.toLowerCase();
    const rawVal = line.slice(sepIndex + 1).trim();

    if (!rawVal && LIST_KEYS.has(key)) {
      activeListKey = key as ListFieldKey;
      continue;
    }
    activeListKey = null;

    if (LIST_KEYS.has(key) && rawVal.startsWith("[") && rawVal.endsWith("]")) {
      const parsedItems = parseInlineYamlArray(rawVal);
      appendListField(meta, key as ListFieldKey, parsedItems);
      if (parsedItems.length > 0) hasAny = true;
      continue;
    }

    const val = unquoteYamlValue(rawVal);
    if (!val) continue;

    hasAny = true;
    if (key === "title") meta.title = val;
    else if (key === "subtitle") meta.subtitle = val;
    else if (key === "author") meta.author = val;
    else if (key === "date") meta.date = val;
    else if (key === "updated") meta.updated = val;
    else if (key === "updated_at") meta.updatedAt = val;
    else if (key === "type") meta.type = val.toLowerCase();
    else if (key === "bookmarked")
      meta.bookmarked = val.toLowerCase() === "true";
    else if (LIST_KEYS.has(key)) {
      appendListField(meta, key as ListFieldKey, [val]);
    } else {
      meta.extra.push({ key: rawKey, value: val });
    }
  }

  const body = normalized.slice(match[0].length).replace(/^\n+/, "");
  return {
    meta: hasAny ? meta : null,
    body,
  };
}
