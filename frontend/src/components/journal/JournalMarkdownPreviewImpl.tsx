import {
  useEffect,
  useMemo,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeSlug from "rehype-slug";
import GithubSlugger from "github-slugger";
import "../../styles/journal-markdown.css";
import { parseYamlFrontmatter } from "../../lib/frontmatter";
import type { JournalMarkdownPreviewProps } from "./JournalMarkdownPreview";
import type { LoadedMathPlugins } from "./markdownMathPlugins";
import type { LoadedHighlightPlugin } from "./markdownHighlightPlugins";

type RemarkPluginList = NonNullable<
  ComponentProps<typeof ReactMarkdown>["remarkPlugins"]
>;
type RehypePluginList = NonNullable<
  ComponentProps<typeof ReactMarkdown>["rehypePlugins"]
>;

let cachedMathPlugins: LoadedMathPlugins | null = null;
let cachedHighlightPlugin: LoadedHighlightPlugin | null = null;

function hasMathDelimiters(rawBody: string): boolean {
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

function hasFencedCodeBlocks(rawBody: string): boolean {
  return /^[ \t]*(`{3,}|~{3,})/m.test(rawBody);
}

interface TocHeading {
  level: number;
  text: string;
  slug: string;
}

type DocSegment =
  | { type: "markdown"; body: string }
  | { type: "toc" }
  | { type: "details"; summary: string; body: string };

function normalizeLatexMath(input: string): string {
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

function extractHeadings(markdownText: string): TocHeading[] {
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

function splitSpecialBlocks(markdownText: string): DocSegment[] {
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
          const sm = lines[k].trim().match(/^<summary>([\s\S]*?)<\/summary>$/i);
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

interface MdastNode {
  type: string;
  value?: string;
  children?: MdastNode[];
  data?: Record<string, unknown>;
}

function remarkDefinitionLists() {
  return (tree: MdastNode) => {
    const visitContainer = (container: MdastNode) => {
      if (!Array.isArray(container.children)) return;
      const nextChildren: MdastNode[] = [];

      for (const node of container.children) {
        if (node.type === "paragraph" && Array.isArray(node.children)) {
          const rawText = node.children
            .map((c) => (c.type === "text" ? c.value ?? "" : "\uFFFC"))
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

function SafeMarkdownImage({ src, alt }: { src?: string; alt?: string }) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <span className="md-img-fallback inline-flex items-center gap-2 rounded-lg border border-current/25 px-3 py-2 text-xs opacity-80">
        <span>[Image{alt ? `: ${alt}` : ""}]</span>
      </span>
    );
  }

  return (
    <span className="md-img-wrap my-2 block">
      <img
        src={src}
        alt={alt ?? ""}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
      />
      {alt && (
        <span className="block px-3 py-1.5 text-xs opacity-75">{alt}</span>
      )}
    </span>
  );
}

function extractCodeLanguage(children: ReactNode): string {
  if (
    children &&
    typeof children === "object" &&
    "props" in children &&
    children.props &&
    typeof children.props === "object" &&
    "className" in children.props &&
    typeof children.props.className === "string"
  ) {
    const match = children.props.className.match(/language-([a-zA-Z0-9_+-]+)/);
    if (match) return match[1];
  }
  return "code";
}

const BASE_REMARK_PLUGINS: RemarkPluginList = [remarkGfm, remarkDefinitionLists];
const BASE_REHYPE_PLUGINS: RehypePluginList = [rehypeSlug];

const MARKDOWN_COMPONENTS: Components = {
  h1: ({ id, children }) => (
    <h1 id={id} dir="auto" className="bidi-text">
      {children}
    </h1>
  ),
  h2: ({ id, children }) => (
    <h2 id={id} dir="auto" className="bidi-text">
      {children}
    </h2>
  ),
  h3: ({ id, children }) => (
    <h3 id={id} dir="auto" className="bidi-text">
      {children}
    </h3>
  ),
  h4: ({ id, children }) => (
    <h4 id={id} dir="auto" className="bidi-text">
      {children}
    </h4>
  ),
  h5: ({ id, children }) => (
    <h5 id={id} dir="auto" className="bidi-text">
      {children}
    </h5>
  ),
  h6: ({ id, children }) => (
    <h6 id={id} dir="auto" className="bidi-text">
      {children}
    </h6>
  ),
  p: ({ children }) => (
    <p dir="auto" className="bidi-text">
      {children}
    </p>
  ),
  li: ({ children, className }) => (
    <li dir="auto" className={`bidi-text ${className ?? ""}`.trim()}>
      {children}
    </li>
  ),
  blockquote: ({ children }) => (
    <blockquote dir="auto" className="bidi-text">
      {children}
    </blockquote>
  ),
  table: ({ children }) => (
    <div className="md-table-wrap">
      <table>{children}</table>
    </div>
  ),
  pre: ({ children }) => {
    const lang = extractCodeLanguage(children);
    return (
      <div className="md-code-wrap" dir="ltr">
        <div className="md-code-head">
          <span>{lang}</span>
          <span>code</span>
        </div>
        <pre>{children}</pre>
      </div>
    );
  },
  code: ({ className, children, ...props }) => {
    const isBlock = Boolean(
      className && (className.includes("language-") || className.includes("hljs"))
    );
    if (isBlock) {
      return (
        <code className={className} {...props}>
          {children}
        </code>
      );
    }
    return (
      <code className="md-inline" {...props}>
        {children}
      </code>
    );
  },
  a: ({ href, children, ...props }) => {
    const isInternalAnchor = Boolean(href && href.startsWith("#"));
    return (
      <a
        href={href}
        target={isInternalAnchor ? undefined : "_blank"}
        rel={isInternalAnchor ? undefined : "noopener noreferrer"}
        {...props}
      >
        {children}
      </a>
    );
  },
  img: ({ src, alt }) => <SafeMarkdownImage src={src} alt={alt} />,
  input: ({ type, checked, ...props }) => {
    if (type === "checkbox") {
      return (
        <input
          type="checkbox"
          checked={Boolean(checked)}
          readOnly
          tabIndex={-1}
          aria-label={checked ? "Completed task" : "Incomplete task"}
          className="md-task-checkbox"
        />
      );
    }
    return <input type={type} {...props} />;
  },
};

function MarkdownChunk({
  body,
  remarkPlugins,
  rehypePlugins,
}: {
  body: string;
  remarkPlugins: RemarkPluginList;
  rehypePlugins: RehypePluginList;
}) {
  return (
    <ReactMarkdown
      remarkPlugins={remarkPlugins}
      rehypePlugins={rehypePlugins}
      components={MARKDOWN_COMPONENTS}
    >
      {body}
    </ReactMarkdown>
  );
}

/**
 * Lazy-loaded rich Markdown implementation (bundled into journal-markdown-preview-*).
 * Conditionally loads KaTeX (`journal-markdown-math-*`) and curated syntax highlighting
 * (`journal-markdown-highlight-*`) only when entries contain math or fenced code blocks.
 * Strictly NO rehype-raw and NO dangerouslySetInnerHTML.
 */
export default function JournalMarkdownPreviewImpl({
  content,
  emptyPlaceholder = "Nothing written for this day yet.",
  className = "",
}: JournalMarkdownPreviewProps) {
  const prepared = useMemo(() => {
    const normalized = content.replace(/\r\n/g, "\n").trim();
    if (!normalized) return null;

    const { meta, body } = parseYamlFrontmatter(normalized);
    const needsMath = hasMathDelimiters(body);
    const needsHighlight = hasFencedCodeBlocks(body);
    const mathNormalized = needsMath ? normalizeLatexMath(body) : body;
    const headings = extractHeadings(mathNormalized);
    const segments = splitSpecialBlocks(mathNormalized);
    return { meta, headings, segments, needsMath, needsHighlight };
  }, [content]);

  const [mathPlugins, setMathPlugins] = useState<LoadedMathPlugins | null>(
    () => cachedMathPlugins
  );
  const [highlightPlugin, setHighlightPlugin] =
    useState<LoadedHighlightPlugin | null>(() => cachedHighlightPlugin);

  const needsMath = prepared?.needsMath ?? false;
  const needsHighlight = prepared?.needsHighlight ?? false;

  useEffect(() => {
    if (!needsMath || mathPlugins) return;
    let active = true;
    void import("./markdownMathPlugins")
      .then((mod) => {
        const loaded = mod.getMathPlugins();
        cachedMathPlugins = loaded;
        if (active) setMathPlugins(loaded);
      })
      .catch(() => {
        // Offline before math chunk cached — keep plain Markdown visible
      });
    return () => {
      active = false;
    };
  }, [needsMath, mathPlugins]);

  useEffect(() => {
    if (!needsHighlight || highlightPlugin) return;
    let active = true;
    void import("./markdownHighlightPlugins")
      .then((mod) => {
        const loaded = mod.getHighlightPlugin();
        cachedHighlightPlugin = loaded;
        if (active) setHighlightPlugin(loaded);
      })
      .catch(() => {
        // Offline before highlight chunk cached — keep plain code blocks visible
      });
    return () => {
      active = false;
    };
  }, [needsHighlight, highlightPlugin]);

  const remarkPlugins = useMemo<RemarkPluginList>(() => {
    if (needsMath && mathPlugins) {
      return [...BASE_REMARK_PLUGINS, mathPlugins.remarkMath];
    }
    return BASE_REMARK_PLUGINS;
  }, [needsMath, mathPlugins]);

  const rehypePlugins = useMemo<RehypePluginList>(() => {
    const plugins: RehypePluginList = [...BASE_REHYPE_PLUGINS];
    if (needsMath && mathPlugins) {
      plugins.push(mathPlugins.rehypeKatex);
    }
    if (needsHighlight && highlightPlugin) {
      plugins.push(highlightPlugin);
    }
    return plugins;
  }, [needsMath, mathPlugins, needsHighlight, highlightPlugin]);

  if (!prepared) {
    return (
      <div className="py-6 text-center text-sm italic opacity-65">
        {emptyPlaceholder}
      </div>
    );
  }

  return (
    <div className={`md-prose ${className}`.trim()}>
      {prepared.meta && (
        <div className="md-frontmatter space-y-1.5">
          {(prepared.meta.author || prepared.meta.date) && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs opacity-80">
              <span>
                {prepared.meta.author && (
                  <>
                    <strong>Author:</strong>{" "}
                    <bdi dir="auto">{prepared.meta.author}</bdi>
                  </>
                )}
              </span>
              {prepared.meta.date && (
                <span className="tabular-nums">{prepared.meta.date}</span>
              )}
            </div>
          )}
          {prepared.meta.subtitle && (
            <div dir="auto" className="bidi-text italic opacity-90">
              {prepared.meta.subtitle}
            </div>
          )}
          {prepared.meta.extra.length > 0 && (
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs opacity-80">
              {prepared.meta.extra.map((item) => (
                <span key={item.key}>
                  <strong>{item.key}:</strong>{" "}
                  <bdi dir="auto">{item.value}</bdi>
                </span>
              ))}
            </div>
          )}
          {prepared.meta.tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {prepared.meta.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-md border border-current/25 px-2 py-0.5 font-mono text-[11px]"
                >
                  #{tag}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {prepared.segments.map((segment, index) => {
        if (segment.type === "toc") {
          const tocItems = prepared.headings.filter((h) => h.level === 2);
          const list = tocItems.length > 0 ? tocItems : prepared.headings;
          if (list.length === 0) return null;
          return (
            <nav
              key={`toc-${index}`}
              className="md-toc"
              aria-label="Table of contents"
            >
              <div className="text-xs font-bold uppercase tracking-widest opacity-80">
                Table of Contents
              </div>
              <ul>
                {list.map((heading) => (
                  <li key={heading.slug}>
                    <a href={`#${heading.slug}`}>
                      <bdi dir="auto">{heading.text}</bdi>
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          );
        }

        if (segment.type === "details") {
          return (
            <details key={`details-${index}`}>
              <summary dir="auto" className="bidi-text">
                {segment.summary}
              </summary>
              <div className="md-prose mt-2">
                <MarkdownChunk
                  body={segment.body}
                  remarkPlugins={remarkPlugins}
                  rehypePlugins={rehypePlugins}
                />
              </div>
            </details>
          );
        }

        return (
          <MarkdownChunk
            key={`md-${index}`}
            body={segment.body}
            remarkPlugins={remarkPlugins}
            rehypePlugins={rehypePlugins}
          />
        );
      })}
    </div>
  );
}
