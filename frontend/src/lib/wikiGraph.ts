import { parseYamlFrontmatter } from "./frontmatter";
import type { CachedWikiFile } from "./wikiDb";

export type BuiltinArchetype =
  | "hub"
  | "project"
  | "person"
  | "concept"
  | "chronicle"
  | "reference";

export interface VaultArchetypeConfig {
  label?: string;
  folder?: string;
  glyph?: string;
  icon?: string;
  emoji?: string;
  svg?: string;
  color?: string;
}

export interface VaultFolderConfig {
  label?: string;
  defaultType?: string;
  color?: string;
}

export interface VaultConfig {
  version: number;
  title: string;
  description?: string;
  archetypes: Record<string, VaultArchetypeConfig>;
  folders: Record<string, VaultFolderConfig>;
}

export interface WikiPageFrontmatter {
  type?: string;
  title?: string;
  tags: string[];
  aliases: string[];
  sources: string[];
  updated?: string;
}

export interface WikiPage {
  id: string; // normalized path without leading "wiki/" and without ".md", e.g. "projects/endeavor" or "index"
  path: string; // full path in repo, e.g. "wiki/projects/endeavor.md"
  fileName: string; // stem without ".md"
  title: string;
  folderKey: string; // e.g. "root", "projects", "people", "topics", "references", "summaries", or custom folder name
  folderLabel: string;
  archetype: string;
  builtinArchetype: BuiltinArchetype;
  archetypeLabel: string;
  color: string;
  glyph?: string;
  emoji?: string;
  isCustomArchetype: boolean;
  monogram: string;
  frontmatter: WikiPageFrontmatter;
  content: string; // raw markdown including frontmatter
  body: string; // markdown body without frontmatter
  snippet: string;
  rawLinks: string[]; // raw [[target]] strings extracted from body & sources
  sha: string;
}

export interface WikiGraphNode {
  id: string;
  label: string;
  folderKey: string;
  folderLabel: string;
  archetype: string;
  builtinArchetype: BuiltinArchetype;
  archetypeLabel: string;
  color: string;
  glyph?: string;
  emoji?: string;
  isCustomArchetype: boolean;
  monogram: string;
  degree: number;
  isJournalDate: boolean;
  journalDate?: string;
  snippet: string;
  pageId?: string;
}

export interface WikiGraphLink {
  source: string;
  target: string;
}

export interface WikiFolderGroup {
  key: string;
  label: string;
  color: string;
  pages: WikiPage[];
}

export type WikiLinkResolution =
  | { kind: "page"; pageId: string }
  | { kind: "journal"; date: string }
  | { kind: "missing"; target: string };

export interface WikiVaultGraph {
  pages: WikiPage[];
  pageById: Map<string, WikiPage>;
  nodes: WikiGraphNode[];
  nodeById: Map<string, WikiGraphNode>;
  links: WikiGraphLink[];
  backlinks: Map<string, WikiPage[]>;
  folders: WikiFolderGroup[];
  vaultConfig: VaultConfig;
  resolveTarget: (rawTarget: string) => WikiLinkResolution;
}

const BUILTIN_ARCHETYPES: Record<
  BuiltinArchetype,
  { label: string; color: string; glyph: string }
> = {
  hub: { label: "Hub", color: "#c8a96e", glyph: "compass" },
  project: { label: "Project", color: "#e63946", glyph: "rocket" },
  person: { label: "Person", color: "#6ea88b", glyph: "user" },
  concept: { label: "Concept", color: "#7c9cff", glyph: "sparkles" },
  chronicle: { label: "Chronicle", color: "#d4a373", glyph: "calendar" },
  reference: { label: "Reference", color: "#a78bfa", glyph: "book" },
};

const FOLDER_HEURISTICS: Record<
  string,
  { archetype: BuiltinArchetype; label: string; color: string }
> = {
  root: { archetype: "hub", label: "Index & Log", color: "#c8a96e" },
  projects: { archetype: "project", label: "Projects", color: "#e63946" },
  people: { archetype: "person", label: "People", color: "#6ea88b" },
  thoughts: { archetype: "concept", label: "Thoughts", color: "#f472b6" },
  topics: { archetype: "concept", label: "Topics", color: "#7c9cff" },
  concepts: { archetype: "concept", label: "Concepts", color: "#7c9cff" },
  summaries: { archetype: "chronicle", label: "Summaries", color: "#d4a373" },
  chronicles: { archetype: "chronicle", label: "Chronicles", color: "#d4a373" },
  references: { archetype: "reference", label: "References", color: "#a78bfa" },
  books: { archetype: "reference", label: "Books", color: "#f59e0b" },
  journal: { archetype: "chronicle", label: "Journal Days", color: "#d4a373" },
};

const DETERMINISTIC_PALETTE = [
  "#e63946",
  "#c8a96e",
  "#6ea88b",
  "#7c9cff",
  "#a78bfa",
  "#38bdf8",
  "#f59e0b",
  "#ec4899",
  "#2dd4bf",
  "#fb923c",
];

const JOURNAL_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function hashColor(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return DETERMINISTIC_PALETTE[Math.abs(h) % DETERMINISTIC_PALETTE.length];
}

/**
 * Normalizes any user-provided color from `wiki/vault.json` into a strict
 * 6-digit `#rrggbb` hex string so CanvasGradient alpha suffixing (`${color}88`)
 * never throws `SyntaxError`.
 */
export function normalizeHexColor(
  raw: string | undefined,
  fallback: string
): string {
  if (!raw || typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  const shortMatch = trimmed.match(/^#([0-9a-fA-F]{3})$/);
  if (shortMatch) {
    const [r, g, b] = shortMatch[1].split("");
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return fallback;
}

function titleCase(segment: string): string {
  return segment
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function computeMonogram(text: string): string {
  const cleaned = text.trim();
  if (!cleaned) return "?";
  const chars = Array.from(cleaned);
  return chars[0].toUpperCase();
}

function parseVaultConfig(files: CachedWikiFile[]): VaultConfig {
  const fallback: VaultConfig = {
    version: 1,
    title: "Personal Knowledge Vault",
    archetypes: {},
    folders: {},
  };
  const cfgFile = files.find(
    (f) =>
      f.path.toLowerCase() === "wiki/vault.json" ||
      f.path.toLowerCase() === "vault.json"
  );
  if (!cfgFile) return fallback;

  try {
    const parsed = JSON.parse(cfgFile.content) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return fallback;
    return {
      version: typeof parsed.version === "number" ? parsed.version : 1,
      title:
        typeof parsed.title === "string" && parsed.title.trim()
          ? parsed.title.trim()
          : fallback.title,
      description:
        typeof parsed.description === "string" ? parsed.description : undefined,
      archetypes:
        parsed.archetypes && typeof parsed.archetypes === "object"
          ? (parsed.archetypes as Record<string, VaultArchetypeConfig>)
          : {},
      folders:
        parsed.folders && typeof parsed.folders === "object"
          ? (parsed.folders as Record<string, VaultFolderConfig>)
          : {},
    };
  } catch {
    return fallback;
  }
}

export function parseWikiFrontmatter(raw: string): {
  frontmatter: WikiPageFrontmatter;
  body: string;
} {
  const { meta, body } = parseYamlFrontmatter(raw);
  if (!meta) {
    return {
      frontmatter: { tags: [], aliases: [], sources: [] },
      body,
    };
  }
  return {
    frontmatter: {
      type: meta.type,
      title: meta.title,
      tags: meta.tags,
      aliases: meta.aliases,
      sources: meta.sources,
      updated: meta.updated ?? meta.updatedAt,
    },
    body,
  };
}

/**
 * Extracts `[[Target]]`, `[[Target|Alias]]`, and `[[Target#Heading|Alias]]`
 * links from Markdown while strictly ignoring fenced code blocks & inline code.
 */
export function extractWikiLinks(markdownBody: string): string[] {
  const results: string[] = [];
  const lines = markdownBody.replace(/\r\n/g, "\n").split("\n");
  let inFence = false;

  for (const line of lines) {
    if (/^[ \t]*(`{3,}|~{3,})/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const withoutInline = line.replace(/`+[^`]*`+/g, "");
    const re = /\[\[([^\]]+)\]\]/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(withoutInline)) !== null) {
      const inner = m[1].trim();
      if (!inner || /^\*?TOC\*?$/i.test(inner)) continue;
      // Split alias `target|alias` and strip `#heading` anchor
      const targetPart = inner.split("|")[0].split("#")[0].trim();
      if (targetPart) {
        results.push(targetPart);
      }
    }
  }
  return results;
}

function extractFirstHeading(body: string): string | null {
  const lines = body.split("\n");
  let inFence = false;
  for (const line of lines) {
    if (/^[ \t]*(`{3,}|~{3,})/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = line.match(/^#\s+(.+)$/);
    if (m) return m[1].trim();
  }
  return null;
}

function buildSnippet(body: string): string {
  const cleaned = body
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^#{1,6}\s+.*$/gm, " ")
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/[#>*_`~[\]()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= 150) return cleaned;
  return `${cleaned.slice(0, 147)}...`;
}

function isBuiltinArchetype(val: string): val is BuiltinArchetype {
  return val in BUILTIN_ARCHETYPES;
}

/**
 * Open-ended 4-level archetype & symbol resolution pipeline:
 * 1. Built-in 6 archetypes (hub, project, person, concept, chronicle, reference)
 * 2. Custom archetypes defined in `wiki/vault.json` (glyph / icon / emoji / svg + color)
 * 3. Folder-name heuristics & deterministic folder color hashing
 * 4. Graceful fallback to `concept` / framed monogram badge
 */
function resolveArchetype(
  rawType: string | undefined,
  folderKey: string,
  fullFolderPath: string,
  vaultConfig: VaultConfig
): {
  archetype: string;
  builtinArchetype: BuiltinArchetype;
  archetypeLabel: string;
  color: string;
  glyph?: string;
  emoji?: string;
  isCustomArchetype: boolean;
} {
  const folderCfg =
    vaultConfig.folders[fullFolderPath] ??
    vaultConfig.folders[`wiki/${folderKey}`] ??
    vaultConfig.folders[folderKey];

  const effectiveType = (
    rawType ||
    folderCfg?.defaultType ||
    FOLDER_HEURISTICS[folderKey]?.archetype ||
    ""
  )
    .trim()
    .toLowerCase();

  const customCfg = effectiveType
    ? vaultConfig.archetypes[effectiveType]
    : undefined;

  // Level 1: Built-in 6 archetypes (optionally tinted/labeled by vault.json override)
  if (effectiveType && isBuiltinArchetype(effectiveType)) {
    const base = BUILTIN_ARCHETYPES[effectiveType];
    const folderColor = normalizeHexColor(folderCfg?.color, base.color);
    return {
      archetype: effectiveType,
      builtinArchetype: effectiveType,
      archetypeLabel: customCfg?.label || base.label,
      color: normalizeHexColor(customCfg?.color, folderColor),
      glyph: customCfg?.glyph || base.glyph,
      emoji: customCfg?.emoji || customCfg?.icon,
      isCustomArchetype: Boolean(customCfg?.emoji || customCfg?.icon),
    };
  }

  // Level 2: Custom archetype defined in `wiki/vault.json`
  if (effectiveType && customCfg) {
    const fallbackColor = normalizeHexColor(
      folderCfg?.color,
      hashColor(effectiveType)
    );
    return {
      archetype: effectiveType,
      builtinArchetype: "concept",
      archetypeLabel: customCfg.label || titleCase(effectiveType),
      color: normalizeHexColor(customCfg.color, fallbackColor),
      glyph: customCfg.glyph,
      emoji: customCfg.emoji || customCfg.icon,
      isCustomArchetype: true,
    };
  }

  // Level 3: Folder heuristics & deterministic color hash for unknown types/folders
  const heuristic = FOLDER_HEURISTICS[folderKey];
  if (heuristic) {
    const base = BUILTIN_ARCHETYPES[heuristic.archetype];
    return {
      archetype: effectiveType || heuristic.archetype,
      builtinArchetype: heuristic.archetype,
      archetypeLabel: effectiveType
        ? titleCase(effectiveType)
        : base.label,
      color: normalizeHexColor(folderCfg?.color, heuristic.color),
      glyph: base.glyph,
      isCustomArchetype: Boolean(effectiveType),
    };
  }

  // Level 4: Graceful fallback to concept / monogram badge
  const fallbackKey = effectiveType || folderKey || "concept";
  return {
    archetype: fallbackKey,
    builtinArchetype: "concept",
    archetypeLabel: effectiveType ? titleCase(effectiveType) : "Concept",
    color: normalizeHexColor(folderCfg?.color, hashColor(fallbackKey)),
    isCustomArchetype: Boolean(effectiveType && effectiveType !== "concept"),
  };
}

function normalizeLookupKey(raw: string): string {
  return raw
    .trim()
    .replace(/^wiki\//i, "")
    .replace(/\.md$/i, "")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

export function buildWikiVaultGraph(files: CachedWikiFile[]): WikiVaultGraph {
  const vaultConfig = parseVaultConfig(files);
  const mdFiles = files.filter((f) => f.path.toLowerCase().endsWith(".md"));

  const pages: WikiPage[] = [];
  const pageById = new Map<string, WikiPage>();
  const lookup = new Map<string, string>(); // normalized key -> pageId

  for (const file of mdFiles) {
    const withoutWiki = file.path.replace(/^wiki\//i, "");
    const id = withoutWiki.replace(/\.md$/i, "");
    const parts = id.split("/");
    const fileName = parts[parts.length - 1] || id;
    const folderKey =
      parts.length > 1 ? parts[0].toLowerCase() : "root";
    const fullFolderPath =
      parts.length > 1
        ? file.path.slice(0, file.path.lastIndexOf("/"))
        : "wiki";

    const { frontmatter, body } = parseWikiFrontmatter(file.content);
    const title =
      frontmatter.title ||
      extractFirstHeading(body) ||
      titleCase(fileName);

    const folderCfg =
      vaultConfig.folders[fullFolderPath] ??
      vaultConfig.folders[`wiki/${folderKey}`] ??
      vaultConfig.folders[folderKey];
    const folderLabel =
      folderCfg?.label ||
      FOLDER_HEURISTICS[folderKey]?.label ||
      titleCase(folderKey);

    const arch = resolveArchetype(
      frontmatter.type,
      folderKey,
      fullFolderPath,
      vaultConfig
    );

    // Collect [[wikilinks]] from body and from frontmatter `sources`
    const rawLinks = [
      ...extractWikiLinks(body),
      ...frontmatter.sources.flatMap((src) => {
        const extracted = extractWikiLinks(src);
        return extracted.length > 0 ? extracted : [src.trim()];
      }),
    ];

    const page: WikiPage = {
      id,
      path: file.path,
      fileName,
      title,
      folderKey,
      folderLabel,
      archetype: arch.archetype,
      builtinArchetype: arch.builtinArchetype,
      archetypeLabel: arch.archetypeLabel,
      color: arch.color,
      glyph: arch.glyph,
      emoji: arch.emoji,
      isCustomArchetype: arch.isCustomArchetype,
      monogram: computeMonogram(title),
      frontmatter,
      content: file.content,
      body,
      snippet: buildSnippet(body),
      rawLinks,
      sha: file.sha,
    };

    pages.push(page);
    pageById.set(id, page);

    // Register lookup aliases (full path id, basename, title, YAML aliases)
    const keysToRegister = [
      id,
      fileName,
      title,
      ...frontmatter.aliases,
    ];
    for (const k of keysToRegister) {
      const norm = normalizeLookupKey(k);
      if (norm && !lookup.has(norm)) {
        lookup.set(norm, id);
      }
    }
  }

  // Sort pages cleanly (index first, then by folder & title)
  pages.sort((a, b) => {
    if (a.id.toLowerCase() === "index") return -1;
    if (b.id.toLowerCase() === "index") return 1;
    if (a.folderKey !== b.folderKey) return a.folderKey.localeCompare(b.folderKey);
    return a.title.localeCompare(b.title);
  });

  const resolveTarget = (rawTarget: string): WikiLinkResolution => {
    const cleaned = rawTarget.split("|")[0].split("#")[0].trim();
    if (!cleaned) return { kind: "missing", target: rawTarget };

    const norm = normalizeLookupKey(cleaned);
    const directPage = lookup.get(norm);
    if (directPage) {
      return { kind: "page", pageId: directPage };
    }

    if (JOURNAL_DATE_RE.test(cleaned)) {
      return { kind: "journal", date: cleaned };
    }

    // Try matching last path segment if user wrote `folder/Page`
    if (norm.includes("/")) {
      const tail = norm.split("/").pop() ?? "";
      const tailMatch = lookup.get(tail);
      if (tailMatch) return { kind: "page", pageId: tailMatch };
    }

    return { kind: "missing", target: cleaned };
  };

  // Build graph nodes, edges & backlinks
  const nodeById = new Map<string, WikiGraphNode>();
  const backlinks = new Map<string, WikiPage[]>();
  const degreeMap = new Map<string, number>();

  for (const p of pages) {
    nodeById.set(p.id, {
      id: p.id,
      label: p.title,
      folderKey: p.folderKey,
      folderLabel: p.folderLabel,
      archetype: p.archetype,
      builtinArchetype: p.builtinArchetype,
      archetypeLabel: p.archetypeLabel,
      color: p.color,
      glyph: p.glyph,
      emoji: p.emoji,
      isCustomArchetype: p.isCustomArchetype,
      monogram: p.monogram,
      degree: 0,
      isJournalDate: false,
      snippet: p.snippet,
      pageId: p.id,
    });
    backlinks.set(p.id, []);
    degreeMap.set(p.id, 0);
  }

  const edgeKeys = new Set<string>();
  const links: WikiGraphLink[] = [];

  for (const sourcePage of pages) {
    const seenTargetsForBacklink = new Set<string>();

    for (const rawLink of sourcePage.rawLinks) {
      const res = resolveTarget(rawLink);
      let targetNodeId: string | null = null;

      if (res.kind === "page") {
        if (res.pageId === sourcePage.id) continue;
        targetNodeId = res.pageId;
        if (!seenTargetsForBacklink.has(res.pageId)) {
          seenTargetsForBacklink.add(res.pageId);
          backlinks.get(res.pageId)?.push(sourcePage);
        }
      } else if (res.kind === "journal") {
        const jId = `journal:${res.date}`;
        targetNodeId = jId;
        if (!nodeById.has(jId)) {
          nodeById.set(jId, {
            id: jId,
            label: res.date,
            folderKey: "journal",
            folderLabel: "Journal Days",
            archetype: "chronicle",
            builtinArchetype: "chronicle",
            archetypeLabel: "Journal Day",
            color: "#d4a373",
            glyph: "calendar",
            isCustomArchetype: false,
            monogram: "J",
            degree: 0,
            isJournalDate: true,
            journalDate: res.date,
            snippet: `Daily Journal entry for ${res.date} — click to open in Journal tab.`,
          });
          degreeMap.set(jId, 0);
        }
      }

      if (!targetNodeId) continue;

      const pairKey =
        sourcePage.id < targetNodeId
          ? `${sourcePage.id}::${targetNodeId}`
          : `${targetNodeId}::${sourcePage.id}`;
      if (!edgeKeys.has(pairKey)) {
        edgeKeys.add(pairKey);
        links.push({ source: sourcePage.id, target: targetNodeId });
        degreeMap.set(sourcePage.id, (degreeMap.get(sourcePage.id) ?? 0) + 1);
        degreeMap.set(targetNodeId, (degreeMap.get(targetNodeId) ?? 0) + 1);
      }
    }
  }

  const nodes = Array.from(nodeById.values()).map((n) => ({
    ...n,
    degree: degreeMap.get(n.id) ?? 0,
  }));

  // Group pages into collapsible folders (preserving canonical order + any custom folders)
  const folderMap = new Map<string, WikiFolderGroup>();
  for (const page of pages) {
    const existing = folderMap.get(page.folderKey);
    if (existing) {
      existing.pages.push(page);
    } else {
      folderMap.set(page.folderKey, {
        key: page.folderKey,
        label: page.folderLabel,
        color: normalizeHexColor(
          vaultConfig.folders[`wiki/${page.folderKey}`]?.color,
          FOLDER_HEURISTICS[page.folderKey]?.color ?? page.color
        ),
        pages: [page],
      });
    }
  }

  const FOLDER_ORDER = [
    "root",
    "projects",
    "people",
    "topics",
    "references",
    "summaries",
  ];
  const folders = Array.from(folderMap.values()).sort((a, b) => {
    const ia = FOLDER_ORDER.indexOf(a.key);
    const ib = FOLDER_ORDER.indexOf(b.key);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.label.localeCompare(b.label);
  });

  return {
    pages,
    pageById,
    nodes,
    nodeById,
    links,
    backlinks,
    folders,
    vaultConfig,
    resolveTarget,
  };
}
