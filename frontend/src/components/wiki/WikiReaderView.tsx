import { useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Compass,
  FolderOpen,
  Link2,
  Search,
  Tag,
} from "lucide-react";
import type { WikiFolderGroup, WikiPage } from "../../lib/wikiGraph";
import { JournalMarkdownPreview } from "../journal/JournalMarkdownPreview";

export interface WikiReaderViewProps {
  pages: WikiPage[];
  folders: WikiFolderGroup[];
  activePage: WikiPage | null;
  backlinks: WikiPage[];
  canGoBack: boolean;
  canGoForward: boolean;
  readClassName: string;
  surfaceClassName: string;
  borderClassName: string;
  mutedClassName: string;
  accentTextClassName: string;
  buttonClassName: string;
  activeItemClassName: string;
  inputClassName: string;
  wikiLinkClassName: string;
  journalLinkClassName: string;
  headingClassName?: string;
  onSelectPage: (pageId: string) => void;
  onWikiLinkClick: (target: string) => void;
  onGoBack: () => void;
  onGoForward: () => void;
  onOpenLocalGraph: (pageId: string) => void;
}

function stripRedundantLeadingTitle(body: string, title: string): string {
  const normalized = body.replace(/\r\n/g, "\n").replace(/^\s+/, "");
  const match = normalized.match(/^#\s+([^\n]+)(?:\n+|$)/);
  if (!match) return body;
  const headingText = match[1].replace(/\s+#+\s*$/, "").trim().toLowerCase();
  if (headingText === title.trim().toLowerCase()) {
    return normalized.slice(match[0].length);
  }
  return body;
}

export function WikiReaderView({
  pages,
  folders,
  activePage,
  backlinks,
  canGoBack,
  canGoForward,
  readClassName,
  surfaceClassName,
  borderClassName,
  mutedClassName,
  accentTextClassName,
  buttonClassName,
  activeItemClassName,
  inputClassName,
  wikiLinkClassName,
  journalLinkClassName,
  headingClassName = "",
  onSelectPage,
  onWikiLinkClick,
  onGoBack,
  onGoForward,
  onOpenLocalGraph,
}: WikiReaderViewProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [filterQuery, setFilterQuery] = useState("");
  const [collapsedFolders, setCollapsedFolders] = useState<
    Record<string, boolean>
  >({});

  const filteredFolders = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return folders;
    return folders
      .map((folder) => ({
        ...folder,
        pages: folder.pages.filter(
          (p) =>
            p.title.toLowerCase().includes(q) ||
            p.fileName.toLowerCase().includes(q) ||
            p.frontmatter.tags.some((t) => t.toLowerCase().includes(q)) ||
            p.frontmatter.aliases.some((a) => a.toLowerCase().includes(q))
        ),
      }))
      .filter((f) => f.pages.length > 0);
  }, [folders, filterQuery]);

  const readerBody = useMemo(
    () =>
      activePage
        ? stripRedundantLeadingTitle(activePage.body, activePage.title)
        : "",
    [activePage]
  );

  function toggleFolder(key: string) {
    setCollapsedFolders((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  return (
    <div className="space-y-3">
      {/* Top Reader Navigation Bar */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3 py-2 ${surfaceClassName} ${borderClassName}`}
      >
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setDrawerOpen((prev) => !prev)}
            className={`inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition ${buttonClassName}`}
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>Pages ({pages.length})</span>
            {drawerOpen ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={onGoBack}
            disabled={!canGoBack}
            aria-label="Previous page"
            title="Back"
            className={`inline-flex h-11 w-11 items-center justify-center rounded-xl transition disabled:opacity-35 ${buttonClassName}`}
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onGoForward}
            disabled={!canGoForward}
            aria-label="Next page"
            title="Forward"
            className={`inline-flex h-11 w-11 items-center justify-center rounded-xl transition disabled:opacity-35 ${buttonClassName}`}
          >
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>

        {activePage && (
          <button
            type="button"
            onClick={() => onOpenLocalGraph(activePage.id)}
            className={`inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${buttonClassName}`}
          >
            <Compass className="h-3.5 w-3.5" />
            <span>View Local Graph</span>
          </button>
        )}
      </div>

      {/* Collapsible Vault Folder Explorer */}
      {drawerOpen && (
        <div
          className={`space-y-3 rounded-2xl border p-3.5 ${surfaceClassName} ${borderClassName}`}
        >
          <div className="relative">
            <Search
              className={`pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 ${mutedClassName}`}
            />
            <input
              type="search"
              dir="auto"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder="Filter pages, tags, or aliases (English / עברית)..."
              className={`bidi-text min-h-11 w-full rounded-xl border py-2 pe-3 ps-9 text-base outline-none sm:text-xs ${inputClassName}`}
            />
          </div>

          {filteredFolders.length === 0 ? (
            <p className={`py-4 text-center text-xs ${mutedClassName}`}>
              No matching pages found in this vault.
            </p>
          ) : (
            <div className="max-h-72 space-y-2 overflow-y-auto pe-1">
              {filteredFolders.map((folder) => {
                const isCollapsed =
                  !filterQuery.trim() && Boolean(collapsedFolders[folder.key]);
                return (
                  <div key={folder.key} className="space-y-1">
                    <button
                      type="button"
                      onClick={() => toggleFolder(folder.key)}
                      className={`flex min-h-10 w-full items-center justify-between rounded-lg px-2 py-1 text-xs font-semibold uppercase tracking-wider ${mutedClassName} hover:opacity-100`}
                    >
                      <span className="flex items-center gap-2">
                        {isCollapsed ? (
                          <ChevronRight className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: folder.color }}
                        />
                        <span>{folder.label}</span>
                      </span>
                      <span className="tabular-nums opacity-70">
                        {folder.pages.length}
                      </span>
                    </button>

                    {!isCollapsed && (
                      <div className="grid grid-cols-1 gap-1 ps-3 sm:grid-cols-2">
                        {folder.pages.map((page) => {
                          const isCurrent = activePage?.id === page.id;
                          return (
                            <button
                              key={page.id}
                              type="button"
                              onClick={() => {
                                onSelectPage(page.id);
                                setDrawerOpen(false);
                              }}
                              className={`flex min-h-11 items-center justify-between gap-2 rounded-xl border px-3 py-2 text-start text-xs transition ${
                                isCurrent
                                  ? activeItemClassName
                                  : `border-transparent hover:border-current/20`
                              }`}
                            >
                              <span
                                dir="auto"
                                className="bidi-text min-w-0 truncate font-medium"
                              >
                                {page.title}
                              </span>
                              <span
                                className="h-2 w-2 shrink-0 rounded-full"
                                style={{ backgroundColor: page.color }}
                              />
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Main Page Reading Surface */}
      {activePage ? (
        <article
          className={`space-y-5 rounded-2xl border p-5 sm:p-8 ${surfaceClassName} ${borderClassName}`}
        >
          {/* Frontmatter Metadata Bar */}
          <header className={`space-y-3 border-b pb-4 ${borderClassName}`}>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold"
                  style={{
                    borderColor: `${activePage.color}66`,
                    backgroundColor: `${activePage.color}18`,
                    color: activePage.color,
                  }}
                >
                  {activePage.emoji && <span>{activePage.emoji}</span>}
                  <span>{activePage.archetypeLabel}</span>
                </span>
                <span className={`text-[11px] ${mutedClassName}`}>
                  {activePage.folderLabel}
                </span>
              </div>

              {activePage.frontmatter.updated && (
                <span className={`text-[11px] tabular-nums ${mutedClassName}`}>
                  Updated {activePage.frontmatter.updated}
                </span>
              )}
            </div>

            <h2
              dir="auto"
              className={`bidi-text text-xl font-bold leading-snug sm:text-2xl ${headingClassName}`}
            >
              {activePage.title}
            </h2>

            {(activePage.frontmatter.tags.length > 0 ||
              activePage.frontmatter.aliases.length > 0) && (
              <div className="flex flex-wrap items-center gap-1.5">
                {activePage.frontmatter.tags.map((tag) => (
                  <span
                    key={tag}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] ${borderClassName} ${mutedClassName}`}
                  >
                    <Tag className="h-2.5 w-2.5" />
                    <bdi dir="auto">{tag}</bdi>
                  </span>
                ))}
                {activePage.frontmatter.aliases.length > 0 && (
                  <span className={`text-[11px] ${mutedClassName}`}>
                    Aliases:{" "}
                    {activePage.frontmatter.aliases.map((alias, idx) => (
                      <span key={alias}>
                        {idx > 0 ? ", " : ""}
                        <bdi dir="auto">{alias}</bdi>
                      </span>
                    ))}
                  </span>
                )}
              </div>
            )}
          </header>

          {/* Rich Obsidian Markdown Content with Clickable [[wikilinks]] */}
          <div className="mx-auto max-w-[65ch]">
            <JournalMarkdownPreview
              content={readerBody}
              hideFrontmatter
              emptyPlaceholder="This wiki page has no body content yet."
              className={readClassName}
              onWikiLinkClick={onWikiLinkClick}
              wikiLinkClassName={wikiLinkClassName}
              journalLinkClassName={journalLinkClassName}
            />
          </div>

          {/* Linked Backlinks Section */}
          <footer className={`space-y-3 border-t pt-5 ${borderClassName}`}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider">
                <Link2 className={`h-3.5 w-3.5 ${accentTextClassName}`} />
                <span>
                  Backlinks ({backlinks.length})
                </span>
              </div>
              <span className={`text-[11px] ${mutedClassName}`}>
                Pages referencing this note
              </span>
            </div>

            {backlinks.length === 0 ? (
              <p className={`text-xs italic ${mutedClassName}`}>
                No other wiki pages link here yet.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {backlinks.map((source) => (
                  <button
                    key={source.id}
                    type="button"
                    onClick={() => onSelectPage(source.id)}
                    className={`flex min-h-11 flex-col items-start gap-1 rounded-xl border p-3 text-start transition hover:border-current/40 ${borderClassName}`}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span
                        dir="auto"
                        className={`bidi-text truncate text-xs font-semibold ${accentTextClassName}`}
                      >
                        {source.title}
                      </span>
                      <span className={`shrink-0 text-[10px] ${mutedClassName}`}>
                        {source.folderLabel}
                      </span>
                    </div>
                    {source.snippet && (
                      <p
                        dir="auto"
                        className={`bidi-text line-clamp-2 text-[11px] leading-relaxed ${mutedClassName}`}
                      >
                        {source.snippet}
                      </p>
                    )}
                  </button>
                ))}
              </div>
            )}
          </footer>
        </article>
      ) : (
        <div
          className={`rounded-2xl border p-8 text-center text-sm ${surfaceClassName} ${borderClassName} ${mutedClassName}`}
        >
          No wiki pages loaded yet. Sync your vault to begin reading.
        </div>
      )}
    </div>
  );
}
