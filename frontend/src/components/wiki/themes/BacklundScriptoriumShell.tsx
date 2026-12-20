import "../../../styles/wiki-theme-scriptorium.css";
import { Feather } from "lucide-react";
import { WikiHeaderActions } from "../WikiHeaderActions";
import { WikiReaderView } from "../WikiReaderView";
import { getWikiReadingClasses, type WikiShellProps } from "./types";

export default function BacklundScriptoriumShell(props: WikiShellProps) {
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
    onToggleMode,
  } = props;

  const folio = prefs.mode === "light";
  const readCls = getWikiReadingClasses(prefs);

  return (
    <div
      data-wiki-theme="scriptorium"
      data-wiki-mode={prefs.mode}
      className={`wiki-shell space-y-4 rounded-3xl p-4 sm:p-6 ${
        folio
          ? "wiki-scriptorium-folio-shell"
          : "wiki-scriptorium-dark-shell"
      }`}
    >
      {/* Overhead emerald banker's lamp accent */}
      <div className="mx-auto -mt-1 flex justify-center">
        <div className="wiki-banker-lamp h-2.5 w-28 rounded-full" />
      </div>

      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#c8a96e]/30 pb-4 text-[#f0e6d2]">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#c8a96e]/45 bg-[#1a3326] text-[#8fd4b0]">
            <Feather className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h2 className="font-mystic truncate text-lg font-bold tracking-wide text-[#f6e7c8]">
              {vaultTitle}
            </h2>
            <p className="text-xs text-[#cbb898]">
              Backlund Scriptorium · {pageCount}{" "}
              {pageCount === 1 ? "folio" : "folios"} · {linkCount}{" "}
              {linkCount === 1 ? "reference" : "references"}
              {repoLabel ? ` · ${repoLabel}` : ""}
              {lastSyncedLabel ? ` · ${lastSyncedLabel}` : ""}
            </p>
          </div>
        </div>

        <WikiHeaderActions
          viewMode={viewMode}
          syncing={syncing}
          segmentWrapClassName="border border-[#c8a96e]/30 bg-black/35"
          segmentActiveClassName="bg-[#2c8f62] font-semibold text-white"
          segmentIdleClassName="text-[#cbb898] hover:text-[#f6e7c8]"
          iconButtonClassName="border border-[#c8a96e]/35 bg-black/35 text-[#8fd4b0] hover:border-[#8fd4b0]"
          styleButtonClassName="border border-[#c8a96e]/40 bg-[#c8a96e]/15 font-serif text-[#f6e7c8] hover:bg-[#c8a96e]/25"
          showModeToggle
          isLightSurface={folio}
          modeToggleLabel="Toggle Study Dark or Warm Folio"
          modeToggleTitle={folio ? "Switch to Study Dark" : "Switch to Warm Folio"}
          onSelectViewMode={onSelectViewMode}
          onSync={onSync}
          onToggleMode={onToggleMode}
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
          surfaceClassName={
            folio
              ? "wiki-scriptorium-folio-pane"
              : "wiki-scriptorium-dark-pane"
          }
          borderClassName={
            folio ? "border-[#bfa77c]" : "border-[#c8a96e]/30"
          }
          mutedClassName={folio ? "text-[#6e573a]" : "text-[#b8a68a]"}
          accentTextClassName={folio ? "text-[#1a583b]" : "text-[#8fd4b0]"}
          buttonClassName={
            folio
              ? "border border-[#bfa77c] bg-[#f4e8cd] text-[#241b13] hover:bg-[#ead9b5]"
              : "border border-[#c8a96e]/35 bg-black/35 text-[#f0e6d2] hover:border-[#8fd4b0]"
          }
          activeItemClassName={
            folio
              ? "border-[#1a583b]/50 bg-[#1a583b]/12 text-[#1a583b]"
              : "border-[#8fd4b0]/55 bg-[#2c8f62]/20 text-[#f6e7c8]"
          }
          inputClassName={
            folio
              ? "border-[#bfa77c] bg-[#fbf5e7] text-[#241b13] placeholder-[#826a4a]"
              : "border-[#c8a96e]/35 bg-[#0e0906] text-[#f0e6d2] placeholder-[#8f7c60]"
          }
          wikiLinkClassName={
            folio ? "wl-scriptorium-folio" : "wl-scriptorium-dark"
          }
          journalLinkClassName={folio ? "wl-journal-light" : "wl-journal-dark"}
          headingClassName={
            folio ? "font-mystic text-[#1f140b]" : "font-mystic text-[#f6e7c8]"
          }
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
