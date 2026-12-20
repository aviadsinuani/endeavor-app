import "../../../styles/wiki-theme-chanis.css";
import { Lock } from "lucide-react";
import { WikiHeaderActions } from "../WikiHeaderActions";
import { WikiReaderView } from "../WikiReaderView";
import { getWikiReadingClasses, type WikiShellProps } from "./types";

export default function ChanisGateShell(props: WikiShellProps) {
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
      data-wiki-theme="chanis"
      data-wiki-mode="dark"
      className="wiki-shell wiki-chanis-shell space-y-4 rounded-3xl p-4 sm:p-6"
    >
      {/* Steel corner rivets */}
      <span className="wiki-chanis-rivet pointer-events-none absolute start-3 top-3" />
      <span className="wiki-chanis-rivet pointer-events-none absolute end-3 top-3" />
      <span className="wiki-chanis-rivet pointer-events-none absolute bottom-3 start-3" />
      <span className="wiki-chanis-rivet pointer-events-none absolute bottom-3 end-3" />

      <header className="wiki-chanis-plate flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#596782] bg-[#10151f] text-[#8ad0ae]">
            <Lock className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h2 className="truncate font-mono text-base font-bold uppercase tracking-wider text-[#f0ece2]">
              {vaultTitle}
            </h2>
            <p className="font-mono text-[11px] text-[#93a0b4]">
              CHANIS GATE VAULT · {pageCount}{" "}
              {pageCount === 1 ? "FILE" : "FILES"} · {linkCount}{" "}
              {linkCount === 1 ? "LINK" : "LINKS"}
              {repoLabel ? ` · ${repoLabel}` : ""}
              {lastSyncedLabel ? ` · ${lastSyncedLabel}` : ""}
            </p>
          </div>
        </div>

        <WikiHeaderActions
          viewMode={viewMode}
          syncing={syncing}
          readerLabel="READER"
          graphLabel="GRAPH"
          segmentWrapClassName="border border-[#455066] bg-[#0c1017] font-mono"
          segmentActiveClassName="bg-[#6ea88b] font-bold text-[#0c1017]"
          segmentIdleClassName="text-[#93a0b4] hover:text-[#e6e2d8]"
          iconButtonClassName="border border-[#596782] bg-[#0c1017] text-[#8ad0ae] hover:border-[#8ad0ae]"
          styleButtonClassName="border border-[#596782] bg-[#0c1017] font-mono font-bold text-[#e6e2d8] hover:border-[#8ad0ae]"
          onSelectViewMode={onSelectViewMode}
          onSync={onSync}
          onOpenAppearance={onOpenAppearance}
        />
      </header>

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
          surfaceClassName="wiki-chanis-pane"
          borderClassName="border-[#333e50]"
          mutedClassName="text-[#93a0b4]"
          accentTextClassName="text-[#8ad0ae]"
          buttonClassName="border border-[#455066] bg-[#141a24] text-[#e6e2d8] hover:border-[#8ad0ae]"
          activeItemClassName="border-[#8ad0ae]/65 bg-[#6ea88b]/18 text-[#8ad0ae]"
          inputClassName="border-[#455066] bg-[#080b10] text-[#e6e2d8] placeholder-[#6c798f]"
          wikiLinkClassName="wl-chanis"
          journalLinkClassName="wl-journal-dark"
          headingClassName="font-mono text-[#f0ece2]"
          onSelectPage={onSelectPage}
          onWikiLinkClick={onWikiLinkClick}
          onGoBack={onGoBack}
          onGoForward={onGoForward}
          onOpenLocalGraph={onOpenLocalGraph}
        />
      )}
    </div>
  );
}
