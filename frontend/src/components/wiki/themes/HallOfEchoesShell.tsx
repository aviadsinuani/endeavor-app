import "../../../styles/wiki-theme-echoes.css";
import { CrimsonStar } from "../../ui/CrimsonStar";
import { WikiHeaderActions } from "../WikiHeaderActions";
import { WikiReaderView } from "../WikiReaderView";
import { getWikiReadingClasses, type WikiShellProps } from "./types";

export default function HallOfEchoesShell(props: WikiShellProps) {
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
      data-wiki-theme="echoes"
      data-wiki-mode="dark"
      className="wiki-shell wiki-echoes-shell space-y-4 rounded-3xl p-4 sm:p-6"
    >
      {/* Tarnished bronze temple corners */}
      <span className="pointer-events-none absolute start-2.5 top-2.5 h-4 w-4 border-s-2 border-t-2 border-astral-gold/65" />
      <span className="pointer-events-none absolute end-2.5 top-2.5 h-4 w-4 border-e-2 border-t-2 border-astral-gold/65" />
      <span className="pointer-events-none absolute bottom-2.5 start-2.5 h-4 w-4 border-b-2 border-s-2 border-astral-gold/65" />
      <span className="pointer-events-none absolute bottom-2.5 end-2.5 h-4 w-4 border-b-2 border-e-2 border-astral-gold/65" />

      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-astral-gold/25 pb-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-astral-gold/40 bg-fog-abyss/80">
            <CrimsonStar size={18} pulse />
          </div>
          <div className="min-w-0">
            <h2 className="font-mystic truncate text-lg font-bold tracking-wide text-[#f5e6c4]">
              {vaultTitle}
            </h2>
            <p className="text-xs text-ink-silver">
              Hall of Echoes · {pageCount}{" "}
              {pageCount === 1 ? "echo" : "echoes"} · {linkCount}{" "}
              {linkCount === 1 ? "thread" : "threads"}
              {repoLabel ? ` · ${repoLabel}` : ""}
              {lastSyncedLabel ? ` · ${lastSyncedLabel}` : ""}
            </p>
          </div>
        </div>

        <WikiHeaderActions
          viewMode={viewMode}
          syncing={syncing}
          segmentWrapClassName="border border-astral-gold/25 bg-black/40"
          segmentActiveClassName="bg-crimson-star font-semibold text-ink-parchment shadow"
          segmentIdleClassName="text-ink-silver hover:text-ink-parchment"
          iconButtonClassName="border border-astral-gold/30 bg-black/35 text-astral-gold hover:border-astral-gold/60"
          styleButtonClassName="border border-astral-gold/35 bg-astral-gold/12 font-serif text-[#f5e6c4] hover:bg-astral-gold/20"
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
          surfaceClassName="wiki-echoes-pane"
          borderClassName="border-astral-gold/25"
          mutedClassName="text-ink-silver"
          accentTextClassName="text-[#f2d59b]"
          buttonClassName="border border-astral-gold/30 bg-black/35 text-ink-parchment hover:border-crimson-flare/60"
          activeItemClassName="border-crimson-flare/60 bg-crimson-star/20 text-[#f5e6c4]"
          inputClassName="border-astral-gold/30 bg-black/50 text-ink-parchment placeholder-ink-ash"
          wikiLinkClassName="wl-echoes"
          journalLinkClassName="wl-journal-dark"
          headingClassName="font-mystic text-[#f5e6c4]"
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
