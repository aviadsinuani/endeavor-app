import {
  useEffect,
  useMemo,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import {
  AlertTriangle,
  Info,
  Lightbulb,
  Sparkles,
  StickyNote,
} from "lucide-react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkWikiLink from "remark-wiki-link";
import rehypeSlug from "rehype-slug";
import "../../styles/journal-markdown.css";
import { parseYamlFrontmatter } from "../../lib/frontmatter";
import {
  DEFAULT_CALLOUT_TITLES,
  extractHeadings,
  hasFencedCodeBlocks,
  hasMathDelimiters,
  isCalloutKind,
  normalizeLatexMath,
  remarkDefinitionLists,
  remarkObsidianCallouts,
  splitSpecialBlocks,
  type CalloutKind,
} from "../../lib/markdownPreprocess";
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

function CalloutIcon({ kind }: { kind: CalloutKind }) {
  const cls = "md-callout-icon h-3.5 w-3.5 shrink-0";
  switch (kind) {
    case "librarian":
      return <Sparkles className={cls} aria-hidden="true" />;
    case "warning":
      return <AlertTriangle className={cls} aria-hidden="true" />;
    case "tip":
      return <Lightbulb className={cls} aria-hidden="true" />;
    case "info":
      return <Info className={cls} aria-hidden="true" />;
    case "note":
    default:
      return <StickyNote className={cls} aria-hidden="true" />;
  }
}

const BASE_REMARK_PLUGINS: RemarkPluginList = [
  remarkGfm,
  remarkDefinitionLists,
  remarkObsidianCallouts,
];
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
  blockquote: ({ children, ...props }) => {
    const dataProps = props as Record<string, unknown>;
    const rawCallout = dataProps["data-callout"];
    if (isCalloutKind(rawCallout)) {
      const rawTitle = dataProps["data-callout-title"];
      const calloutTitle =
        typeof rawTitle === "string" && rawTitle.trim()
          ? rawTitle.trim()
          : DEFAULT_CALLOUT_TITLES[rawCallout];
      return (
        <aside
          dir="auto"
          data-callout={rawCallout}
          className={`md-callout md-callout-${rawCallout} bidi-text`}
          aria-label={calloutTitle}
        >
          <div className="md-callout-header">
            <CalloutIcon kind={rawCallout} />
            <span dir="auto" className="md-callout-title bidi-text">
              {calloutTitle}
            </span>
          </div>
          <div className="md-callout-body">{children}</div>
        </aside>
      );
    }
    return (
      <blockquote dir="auto" className="bidi-text">
        {children}
      </blockquote>
    );
  },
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

function buildMarkdownComponents(
  onWikiLinkClick?: (target: string) => void,
  wikiLinkClassName = "",
  journalLinkClassName = ""
): Components {
  if (!onWikiLinkClick) return MARKDOWN_COMPONENTS;

  return {
    ...MARKDOWN_COMPONENTS,
    a: ({ href, children, ...props }) => {
      if (href && href.startsWith("#wiki:")) {
        let target = href.slice(6);
        try {
          target = decodeURIComponent(target);
        } catch {
          // Keep raw segment if link contains malformed percent-encoding
        }
        const isJournalDate = /^\d{4}-\d{2}-\d{2}$/.test(target);
        const linkCls = isJournalDate
          ? journalLinkClassName || wikiLinkClassName
          : wikiLinkClassName;
        return (
          <button
            type="button"
            onClick={() => onWikiLinkClick(target)}
            className={`wikilink-btn ${linkCls}`.trim()}
          >
            {isJournalDate ? `🗓️ ` : ""}
            <bdi dir="auto">{children}</bdi>
          </button>
        );
      }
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
  };
}

function MarkdownChunk({
  body,
  remarkPlugins,
  rehypePlugins,
  components,
}: {
  body: string;
  remarkPlugins: RemarkPluginList;
  rehypePlugins: RehypePluginList;
  components: Components;
}) {
  return (
    <ReactMarkdown
      remarkPlugins={remarkPlugins}
      rehypePlugins={rehypePlugins}
      components={components}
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
  hideFrontmatter = false,
  onWikiLinkClick,
  wikiLinkClassName = "",
  journalLinkClassName = "",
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
    const plugins: RemarkPluginList = [...BASE_REMARK_PLUGINS];
    if (onWikiLinkClick) {
      plugins.push([
        remarkWikiLink as unknown as RemarkPluginList[number],
        {
          aliasDivider: "|",
          pageResolver: (name: string) => [name.trim()],
          hrefTemplate: (permalink: string) =>
            `#wiki:${encodeURIComponent(permalink)}`,
          wikiLinkClassName: "wikilink-btn",
          newClassName: "",
        },
      ] as unknown as RemarkPluginList[number]);
    }
    if (needsMath && mathPlugins) {
      plugins.push(mathPlugins.remarkMath);
    }
    return plugins;
  }, [needsMath, mathPlugins, onWikiLinkClick]);

  const markdownComponents = useMemo(
    () =>
      buildMarkdownComponents(
        onWikiLinkClick,
        wikiLinkClassName,
        journalLinkClassName
      ),
    [onWikiLinkClick, wikiLinkClassName, journalLinkClassName]
  );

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
      {prepared.meta && !hideFrontmatter && (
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
                  components={markdownComponents}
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
            components={markdownComponents}
          />
        );
      })}
    </div>
  );
}
