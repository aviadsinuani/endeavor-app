import GithubSlugger from "github-slugger";

export interface TocHeading {
  level: number;
  text: string;
  slug: string;
}

export type DocSegment =
  | { type: "markdown"; body: string }
  | { type: "toc" }
  | { type: "details"; summary: string; body: string };

export function hasMathDelimiters(rawBody: string): boolean {
  const lines = rawBody.split("\n");
  let inFence = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^(`{3,}|~{3,})/.test(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const withoutInlineCode = line.replace(/`+[^`]*`+/g, "");
    if (
      withoutInlineCode.includes("$$") ||
      withoutInlineCode.includes("\\(") ||
      withoutInlineCode.includes("\\[")
    ) {
      return true;
    }
    const unescapedDollars = withoutInlineCode.match(/(^|[^\\])\$/g);
    if (unescapedDollars && unescapedDollars.length >= 2) {
      return true;
    }
  }
  return false;
}

export function hasFencedCodeBlocks(rawBody: string): boolean {
  return /^[ \t]*(`{3,}|~{3,})/m.test(rawBody);
}

export function normalizeLatexMath(input: string): string {
  const lines = input.split("\n");
  const out: string[] = [];
  let inFence = false;
  let inDisplayMath = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (/^(`{3,}|~{3,})/.test(trimmed)) {
      inFence = !inFence;
      out.push(line);
      continue;
    }
    if (inFence) {
      out.push(line);
      continue;
    }

    if (!inDisplayMath && trimmed.startsWith("\\[")) {
      const rest = trimmed.slice(2);
      if (rest.includes("\\]")) {
        const inner = rest.replace(/\\\]\s*$/, "").trim();
        out.push("$$", inner, "$$");
      } else {
        inDisplayMath = true;
        out.push("$$");
        if (rest.trim()) out.push(rest);
      }
      continue;
    }

    if (inDisplayMath) {
      if (trimmed.includes("\\]")) {
        const before = line.replace(/\\\]\s*$/, "");
        if (before.trim()) out.push(before);
        out.push("$$");
        inDisplayMath = false;
      } else {
        out.push(line);
      }
      continue;
    }

    const replaced = line
      .split(/(`+[^`]*`+)/g)
      .map((chunk, idx) =>
        idx % 2 === 1
          ? chunk
          : chunk.replace(
              /\\\((.+?)\\\)/g,
              (_m, expr: string) => `$${expr.trim()}$`
            )
      )
      .join("");
    out.push(replaced);
  }

  return out.join("\n");
}

export function extractHeadings(markdownText: string): TocHeading[] {
  const slugger = new GithubSlugger();
  const headings: TocHeading[] = [];
  const lines = markdownText.split("\n");
  let inFence = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^(`{3,}|~{3,})/.test(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = line.match(/^(#{1,6})\s+(.+)$/);
    if (!match) continue;
    const level = match[1].length;
    const rawText = match[2].replace(/\s+#+\s*$/, "").trim();
    const plainText = rawText
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/\*([^*]+)\*/g, "$1")
      .replace(/~~([^~]+)~~/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
    const slug = slugger.slug(plainText);
    if (level === 2 || level === 3) {
      headings.push({ level, text: plainText, slug });
    }
  }

  return headings;
}

export function splitSpecialBlocks(markdownText: string): DocSegment[] {
  const lines = markdownText.split("\n");
  const segments: DocSegment[] = [];
  let buffer: string[] = [];
  let inFence = false;

  const flush = () => {
    if (buffer.length > 0) {
      segments.push({ type: "markdown", body: buffer.join("\n") });
      buffer = [];
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (/^(`{3,}|~{3,})/.test(trimmed)) {
      inFence = !inFence;
      buffer.push(line);
      continue;
    }

    if (!inFence && /^\[\[\*?TOC\*?\]\]$/i.test(trimmed)) {
      flush();
      segments.push({ type: "toc" });
      continue;
    }

    if (!inFence && /^<details(?:\s+open)?>\s*$/i.test(trimmed)) {
      let endIdx = -1;
      for (let j = i + 1; j < lines.length; j++) {
        if (/^<\/details>\s*$/i.test(lines[j].trim())) {
          endIdx = j;
          break;
        }
      }
      if (endIdx !== -1) {
        flush();
        let summary = "Details";
        const innerLines: string[] = [];
        for (let k = i + 1; k < endIdx; k++) {
          const sm = lines[k]
            .trim()
            .match(/^<summary>([\s\S]*?)<\/summary>$/i);
          if (sm) {
            summary = sm[1].trim() || "Details";
          } else {
            innerLines.push(lines[k]);
          }
        }
        segments.push({
          type: "details",
          summary,
          body: innerLines.join("\n").trim(),
        });
        i = endIdx;
        continue;
      }
    }

    buffer.push(line);
  }

  flush();
  return segments;
}

export interface MdastNode {
  type: string;
  value?: string;
  children?: MdastNode[];
  data?: Record<string, unknown>;
}

function parseDefinitionParagraph(children: MdastNode[]): MdastNode[] {
  const lines: MdastNode[][] = [[]];
  for (const child of children) {
    if (child.type === "text" && typeof child.value === "string") {
      const parts = child.value.split("\n");
      parts.forEach((part, idx) => {
        if (idx > 0) lines.push([]);
        if (part.length > 0) {
          lines[lines.length - 1].push({ type: "text", value: part });
        }
      });
    } else {
      lines[lines.length - 1].push(child);
    }
  }

  const dlItems: MdastNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const currentLine = lines[i];
    const nextLine = lines[i + 1];
    const nextFirst = nextLine?.[0];
    if (
      currentLine.length > 0 &&
      nextFirst?.type === "text" &&
      typeof nextFirst.value === "string" &&
      /^:\s+/.test(nextFirst.value)
    ) {
      dlItems.push({
        type: "definitionTerm",
        data: {
          hName: "dt",
          hProperties: { dir: "auto", className: ["bidi-text"] },
        },
        children: currentLine,
      });
      i += 1;
      while (
        i < lines.length &&
        lines[i][0]?.type === "text" &&
        typeof lines[i][0].value === "string" &&
        /^:\s+/.test(lines[i][0].value!)
      ) {
        const ddLine = lines[i].map((n, idx) =>
          idx === 0 && n.type === "text" && typeof n.value === "string"
            ? { ...n, value: n.value.replace(/^:\s+/, "") }
            : n
        );
        dlItems.push({
          type: "definitionDescription",
          data: {
            hName: "dd",
            hProperties: { dir: "auto", className: ["bidi-text"] },
          },
          children: ddLine,
        });
        i += 1;
      }
    } else {
      return [];
    }
  }

  return dlItems;
}

export function remarkDefinitionLists() {
  return (tree: MdastNode) => {
    const visitContainer = (container: MdastNode) => {
      if (!Array.isArray(container.children)) return;
      const nextChildren: MdastNode[] = [];

      for (const node of container.children) {
        if (node.type === "paragraph" && Array.isArray(node.children)) {
          const rawText = node.children
            .map((c) => (c.type === "text" ? (c.value ?? "") : "\uFFFC"))
            .join("");
          if (/\n:\s+/.test(rawText)) {
            const dlChildren = parseDefinitionParagraph(node.children);
            if (dlChildren.length > 0) {
              const prev = nextChildren[nextChildren.length - 1];
              if (
                prev &&
                prev.data?.hName === "dl" &&
                Array.isArray(prev.children)
              ) {
                prev.children.push(...dlChildren);
              } else {
                nextChildren.push({
                  type: "definitionList",
                  data: { hName: "dl" },
                  children: dlChildren,
                });
              }
              continue;
            }
          }
        }
        visitContainer(node);
        nextChildren.push(node);
      }

      container.children = nextChildren;
    };

    visitContainer(tree);
  };
}

export type CalloutKind = "librarian" | "warning" | "note" | "tip" | "info";

export const DEFAULT_CALLOUT_TITLES: Record<CalloutKind, string> = {
  librarian: "Librarian Annotation",
  warning: "Warning",
  note: "Note",
  tip: "Tip",
  info: "Info",
};

const CALLOUT_KINDS = new Set<string>(Object.keys(DEFAULT_CALLOUT_TITLES));

export function isCalloutKind(value: unknown): value is CalloutKind {
  return typeof value === "string" && CALLOUT_KINDS.has(value);
}

export interface ParsedCalloutMarker {
  kind: CalloutKind;
  title: string;
  restText: string;
}

const CALLOUT_MARKER_RE =
  /^\[!(librarian|warning|note|tip|info)\][+-]?(?:[ \t]+([^\n]*))?(?:\n([\s\S]*))?$/i;

/**
 * Pure parser for Obsidian-style callout markers at the start of a blockquote's
 * first text node (e.g., `[!librarian] Librarian Annotation\n...`, `[!warning] Contradiction`).
 * Returns `null` for regular blockquotes or unrecognized callout types.
 */
export function parseCalloutMarker(rawText: string): ParsedCalloutMarker | null {
  const normalized = rawText.replace(/\r\n/g, "\n");
  const match = normalized.match(CALLOUT_MARKER_RE);
  if (!match) return null;

  const kind = match[1].toLowerCase() as CalloutKind;
  const customTitle = (match[2] ?? "").trim();
  const restText = match[3] ?? "";

  return {
    kind,
    title: customTitle || DEFAULT_CALLOUT_TITLES[kind],
    restText,
  };
}

const CALLOUT_PREFIX_RE =
  /^\[!(librarian|warning|note|tip|info)\][+-]?[ \t]*/i;

function extractMdastPlainText(node: MdastNode): string {
  if (typeof node.value === "string") return node.value;
  if (Array.isArray(node.children)) {
    return node.children.map(extractMdastPlainText).join("");
  }
  return "";
}

/**
 * Remark MDAST plugin that detects Obsidian-style callouts (`> [!librarian]`,
 * `> [!warning]`, `> [!note]`, `> [!tip]`, `> [!info]`) on `blockquote` nodes,
 * strips the marker line cleanly, and annotates `hProperties` (`data-callout`,
 * `data-callout-title`) without using `rehype-raw` or `dangerouslySetInnerHTML`.
 */
export function remarkObsidianCallouts() {
  return (tree: MdastNode) => {
    const visit = (node: MdastNode) => {
      if (
        node.type === "blockquote" &&
        Array.isArray(node.children) &&
        node.children.length > 0
      ) {
        const firstChild = node.children[0];
        if (
          firstChild.type === "paragraph" &&
          Array.isArray(firstChild.children) &&
          firstChild.children.length > 0
        ) {
          const firstInline = firstChild.children[0];
          if (
            firstInline.type === "text" &&
            typeof firstInline.value === "string"
          ) {
            const normalizedFirst = firstInline.value.replace(/\r\n/g, "\n");
            const parsed = parseCalloutMarker(normalizedFirst);
            if (parsed) {
              const markerEndedLine = normalizedFirst.includes("\n");
              let resolvedTitle = parsed.title;
              const nextInlineChildren = [...firstChild.children];

              if (parsed.restText.length > 0) {
                nextInlineChildren[0] = {
                  ...firstInline,
                  value: parsed.restText,
                };
              } else if (!markerEndedLine) {
                // Consume any inline-formatted siblings on line 1 (e.g. ``> [!librarian] About `React` ``)
                // up to the first newline or hard break so they stay in the title instead of leaking into the body.
                const rawTitlePrefix = normalizedFirst.replace(
                  CALLOUT_PREFIX_RE,
                  ""
                );
                const titleParts: string[] = [rawTitlePrefix];
                nextInlineChildren.shift();

                while (nextInlineChildren.length > 0) {
                  const cur = nextInlineChildren[0];
                  if (cur.type === "break") {
                    nextInlineChildren.shift();
                    break;
                  }
                  if (cur.type === "text" && typeof cur.value === "string") {
                    const normCur = cur.value.replace(/\r\n/g, "\n");
                    const nlIdx = normCur.indexOf("\n");
                    if (nlIdx !== -1) {
                      titleParts.push(normCur.slice(0, nlIdx));
                      const afterNl = normCur.slice(nlIdx + 1);
                      if (afterNl.length > 0) {
                        nextInlineChildren[0] = { ...cur, value: afterNl };
                      } else {
                        nextInlineChildren.shift();
                      }
                      break;
                    }
                    titleParts.push(normCur);
                    nextInlineChildren.shift();
                    continue;
                  }
                  titleParts.push(extractMdastPlainText(cur));
                  nextInlineChildren.shift();
                }

                resolvedTitle =
                  titleParts.join("").trim() ||
                  DEFAULT_CALLOUT_TITLES[parsed.kind];
              } else {
                nextInlineChildren.shift();
                if (nextInlineChildren[0]?.type === "break") {
                  nextInlineChildren.shift();
                }
              }

              const existingHProps =
                node.data &&
                typeof node.data.hProperties === "object" &&
                node.data.hProperties !== null
                  ? (node.data.hProperties as Record<string, unknown>)
                  : {};

              node.data = {
                ...(node.data ?? {}),
                hProperties: {
                  ...existingHProps,
                  "data-callout": parsed.kind,
                  "data-callout-title": resolvedTitle,
                },
              };

              if (nextInlineChildren.length > 0) {
                firstChild.children = nextInlineChildren;
              } else {
                node.children = node.children.slice(1);
              }
            }
          }
        }
      }

      if (Array.isArray(node.children)) {
        for (const child of node.children) {
          visit(child);
        }
      }
    };

    visit(tree);
  };
}
