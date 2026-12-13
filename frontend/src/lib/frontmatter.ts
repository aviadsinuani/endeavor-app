export interface FrontmatterMeta {
  title?: string;
  subtitle?: string;
  author?: string;
  date?: string;
  updatedAt?: string;
  bookmarked?: boolean;
  tags: string[];
  extra: Array<{ key: string; value: string }>;
}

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

/**
 * Single shared YAML frontmatter parser used by both IndexedDB/Drive storage
 * (`journalDb.ts`) and the rich Markdown preview (`JournalMarkdownPreview.tsx`).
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

  const meta: FrontmatterMeta = { tags: [], extra: [] };
  let inTags = false;
  let hasAny = false;

  for (const line of match[1].split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (/^tags:\s*$/.test(trimmed)) {
      inTags = true;
      continue;
    }
    if (inTags && /^\s*-\s+/.test(line)) {
      const tag = unquoteYamlValue(line.replace(/^\s*-\s+/, ""));
      if (tag) {
        meta.tags.push(tag);
        hasAny = true;
      }
      continue;
    }
    inTags = false;

    const sepIndex = line.indexOf(":");
    if (sepIndex === -1) continue;
    const rawKey = line.slice(0, sepIndex).trim();
    const key = rawKey.toLowerCase();
    const val = unquoteYamlValue(line.slice(sepIndex + 1));
    if (!val) continue;

    if (key === "tags" && val.startsWith("[") && val.endsWith("]")) {
      const parsedTags = val
        .slice(1, -1)
        .split(",")
        .map((t) => unquoteYamlValue(t))
        .filter(Boolean);
      meta.tags.push(...parsedTags);
      if (parsedTags.length > 0) hasAny = true;
      continue;
    }

    hasAny = true;
    if (key === "title") meta.title = val;
    else if (key === "subtitle") meta.subtitle = val;
    else if (key === "author") meta.author = val;
    else if (key === "date") meta.date = val;
    else if (key === "updated_at") meta.updatedAt = val;
    else if (key === "bookmarked") meta.bookmarked = val.toLowerCase() === "true";
    else meta.extra.push({ key: rawKey, value: val });
  }

  const body = normalized.slice(match[0].length).replace(/^\n+/, "");
  return {
    meta: hasAny ? meta : null,
    body,
  };
}
