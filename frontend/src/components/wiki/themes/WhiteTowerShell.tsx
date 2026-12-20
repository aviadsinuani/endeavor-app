import "../../../styles/wiki-theme-tower.css";
import { Eye } from "lucide-react";
import { WikiHeaderActions } from "../WikiHeaderActions";
import { WikiReaderView } from "../WikiReaderView";
import { getWikiReadingClasses, type WikiShellProps } from "./types";

export default function WhiteTowerShell(props: WikiShellProps) {
  const {
    prefs,
    vaultTitle,
    repoLabel,
    pageCount,
    linkCount,
    viewMode,
    syncing,
    lastSyncedLabel,
    pages,
    folders,
    activePage,
    backlinks,
    canGoBack,
    canGoForward,
    graphSlot,
    onSelectViewMode,
    onSelectPage,
    onWikiLinkClick,
    onGoBack,
    onGoForward,
    onOpenLocalGraph,
    onSync,
    onOpenAppearance,
  } = props;

  const readCls = getWikiReadingClasses(prefs);

  return (
    <div
      data-wiki-theme="tower"
      data-wiki-mode="dark"
      className="wiki-shell wiki-tower-shell overflow-hidden rounded-3xl"
    >
      <header className="wiki-tower-pediment flex flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#d4b372]/55 bg-[#0d1018] text-[#f0cf88]">
            <Eye className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="font-mystic truncate text-lg font-bold tracking-wider text-[#f8e6bd]">
              {vaultTitle}
            </h2>
            <p className="text-xs text-[#b5ab97]">
              White Tower Athenaeum · {pageCount}{" "}
              {pageCount === 1 ? "codex" : "codices"} · {linkCount}{" "}
              {linkCount === 1 ? "citation" : "citations"}
              {repoLabel ? ` · ${repoLabel}` : ""}
              {lastSyncedLabel ? ` · ${lastSyncedLabel}` : ""}
            </p>
          </div>
        </div>

        <WikiHeaderActions
          viewMode={viewMode}
          syncing={syncing}
          segmentWrapClassName="border border-[#d4b372]/35 bg-[#0d1018]/80"
          segmentActiveClassName="bg-[#d4b372] font-semibold text-[#10131d]"
          segmentIdleClassName="text-[#c8bda7] hover:text-[#f8e6bd]"
          iconButtonClassName="border border-[#d4b372]/40 bg-[#0d1018] text-[#f0cf88] hover:border-[#f0cf88]"
          styleButtonClassName="border border-[#d4b372]/45 bg-[#d4b372]/14 font-serif text-[#f8e6bd] hover:bg-[#d4b372]/24"
          onSelectViewMode={onSelectViewMode}
          onSync={onSync}
          onOpenAppearance={onOpenAppearance}
        />
      </header>

      <div className="p-4 sm:p-6">
        {viewMode === "graph" ? (
          graphSlot
        ) : (
          <WikiReaderView
            pages={pages}
            folders={folders}
            activePage={activePage}
            backlinks={backlinks}
            canGoBack={canGoBack}
            canGoForward={canGoForward}
            readClassName={readCls}
            surfaceClassName="wiki-tower-pane"
            borderClassName="border-[#d4b372]/34"
            mutedClassName="text-[#b5ab97]"
            accentTextClassName="text-[#f0cf88]"
            buttonClassName="border border-[#d4b372]/35 bg-[#0d1018]/90 text-[#f3ede0] hover:border-[#f0cf88]"
            activeItemClassName="border-[#f0cf88]/60 bg-[#d4b372]/18 text-[#f8e6bd]"
            inputClassName="border-[#d4b372]/35 bg-[#0a0c12] text-[#f3ede0] placeholder-[#8b8373]"
            wikiLinkClassName="wl-tower"
            journalLinkClassName="wl-journal-dark"
            headingClassName="font-mystic text-[#f8e6bd]"
            onSelectPage={onSelectPage}
            onWikiLinkClick={onWikiLinkClick}
            onGoBack={onGoBack}
            onGoForward={onGoForward}
            onOpenLocalGraph={onOpenLocalGraph}
          />
        )}
      </div>
    </div>
  );
}
