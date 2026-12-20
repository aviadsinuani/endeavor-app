import "../../../styles/wiki-theme-default.css";
import { WikiHeaderActions } from "../WikiHeaderActions";
import { WikiReaderView } from "../WikiReaderView";
import { getWikiReadingClasses, type WikiShellProps } from "./types";

export default function WikiDefaultShell(props: WikiShellProps) {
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

  const light = prefs.mode === "light";
  const readCls = getWikiReadingClasses(prefs);

  const shellCls = light
    ? "wiki-default-light-shell"
    : "wiki-default-dark-shell";
  const surfaceCls = light ? "bg-white text-[#20242a]" : "bg-[#1d212b] text-[#dce2ec]";
  const borderCls = light ? "border-[#e2e5e9]" : "border-white/10";
  const mutedCls = light ? "text-[#5b6472]" : "text-[#94a3b8]";
  const accentCls = light ? "text-[#2563eb]" : "text-[#60a5fa]";
  const btnCls = light
    ? "border border-[#d5dbe3] bg-[#f8fafc] text-[#20242a] hover:bg-[#eff2f6]"
    : "border border-white/12 bg-white/[0.06] text-[#dce2ec] hover:bg-white/[0.11]";
  const segWrap = light ? "bg-[#ebedf0]" : "bg-white/[0.06]";
  const segActive = light
    ? "bg-white text-[#111827] shadow-xs font-semibold"
    : "bg-[#2a303d] text-[#f8fafc] font-semibold";
  const activeItemCls = light
    ? "border-[#2563eb]/40 bg-[#eff6ff] text-[#1d4ed8]"
    : "border-[#60a5fa]/40 bg-[#60a5fa]/15 text-[#93c5fd]";
  const inputCls = light
    ? "border-[#d5dbe3] bg-white text-[#20242a] placeholder-[#8b95a5]"
    : "border-white/14 bg-[#11141a] text-[#dce2ec] placeholder-[#64748b]";

  return (
    <div
      data-wiki-theme="default"
      data-wiki-mode={prefs.mode}
      className={`wiki-shell space-y-4 rounded-3xl p-4 sm:p-6 ${shellCls}`}
    >
      <header className={`flex flex-wrap items-center justify-between gap-3 border-b pb-4 ${borderCls}`}>
        <div className="min-w-0">
          <h2 className="truncate text-lg font-bold tracking-tight">
            {vaultTitle}
          </h2>
          <p className={`text-xs ${mutedCls}`}>
            {pageCount} {pageCount === 1 ? "page" : "pages"} · {linkCount}{" "}
            {linkCount === 1 ? "link" : "links"}
            {repoLabel ? ` · ${repoLabel}` : ""}
            {lastSyncedLabel ? ` · Synced ${lastSyncedLabel}` : ""}
          </p>
        </div>

        <WikiHeaderActions
          viewMode={viewMode}
          syncing={syncing}
          segmentWrapClassName={segWrap}
          segmentActiveClassName={segActive}
          segmentIdleClassName={mutedCls}
          iconButtonClassName={btnCls}
          styleButtonClassName={btnCls}
          showModeToggle
          isLightSurface={light}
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
          surfaceClassName={surfaceCls}
          borderClassName={borderCls}
          mutedClassName={mutedCls}
          accentTextClassName={accentCls}
          buttonClassName={btnCls}
          activeItemClassName={activeItemCls}
          inputClassName={inputCls}
          wikiLinkClassName={light ? "wl-default-light" : "wl-default-dark"}
          journalLinkClassName={light ? "wl-journal-light" : "wl-journal-dark"}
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
