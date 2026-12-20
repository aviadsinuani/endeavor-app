import "../../../styles/wiki-theme-mindisland.css";
import { Sparkles } from "lucide-react";
import { WikiHeaderActions } from "../WikiHeaderActions";
import { WikiReaderView } from "../WikiReaderView";
import { getWikiReadingClasses, type WikiShellProps } from "./types";

export default function MindIslandShell(props: WikiShellProps) {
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
      data-wiki-theme="mindisland"
      data-wiki-mode="dark"
      className="wiki-shell wiki-mindisland-shell space-y-4 rounded-3xl p-4 sm:p-6"
    >
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#a7ccff]/35 bg-[#12203b]/80 text-[#a7ccff]">
            <Sparkles className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h2 className="font-mystic truncate text-lg font-bold tracking-wide text-[#f2f7ff]">
              {vaultTitle}
            </h2>
            <p className="text-xs text-[#9eb4d4]">
              Mind Island Sanctuary · {pageCount}{" "}
              {pageCount === 1 ? "memory" : "memories"} · {linkCount}{" "}
              {linkCount === 1 ? "synapse" : "synapses"}
              {repoLabel ? ` · ${repoLabel}` : ""}
              {lastSyncedLabel ? ` · ${lastSyncedLabel}` : ""}
            </p>
          </div>
        </div>

        <WikiHeaderActions
          viewMode={viewMode}
          syncing={syncing}
          segmentWrapClassName="border border-[#a7ccff]/25 bg-[#080d17]/75"
          segmentActiveClassName="bg-[#a7ccff]/25 font-semibold text-[#f2f7ff]"
          segmentIdleClassName="text-[#9eb4d4] hover:text-[#f2f7ff]"
          iconButtonClassName="border border-[#a7ccff]/30 bg-[#080d17]/70 text-[#a7ccff] hover:border-[#a7ccff]/70"
          styleButtonClassName="border border-[#a7ccff]/35 bg-[#a7ccff]/12 font-serif text-[#f2f7ff] hover:bg-[#a7ccff]/22"
          onSelectViewMode={onSelectViewMode}
          onSync={onSync}
          onOpenAppearance={onOpenAppearance}
        />
      </header>

      <div className="wiki-mind-horizon w-full" />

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
          surfaceClassName="wiki-mindisland-pane"
          borderClassName="border-[#bad4f8]/20"
          mutedClassName="text-[#9eb4d4]"
          accentTextClassName="text-[#a7ccff]"
          buttonClassName="border border-[#bad4f8]/25 bg-[#0b1324]/80 text-[#e8effa] hover:border-[#a7ccff]/60"
          activeItemClassName="border-[#a7ccff]/60 bg-[#a7ccff]/18 text-[#f2f7ff]"
          inputClassName="border-[#bad4f8]/25 bg-[#080d17]/85 text-[#e8effa] placeholder-[#6c82a3]"
          wikiLinkClassName="wl-mindisland"
          journalLinkClassName="wl-journal-dark"
          headingClassName="font-mystic text-[#f2f7ff]"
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
