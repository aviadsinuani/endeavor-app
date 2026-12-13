import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Download,
  Maximize2,
  Minimize2,
  Moon,
  RefreshCw,
  Sun,
} from "lucide-react";
import { CrimsonStar } from "../../ui/CrimsonStar";
import { JournalMarkdownPreview } from "../JournalMarkdownPreview";
import { JournalCardDeck } from "../shared/JournalCardDeck";
import { JournalEditorPane } from "../shared/JournalEditorPane";
import { JournalStreamList } from "../shared/JournalStreamList";
import { getReadingClasses, type JournalShellProps } from "./types";

export default function RoselleShell(props: JournalShellProps) {
  const {
    prefs,
    focusMode,
    viewTab,
    selectedDate,
    todayDate,
    selectedDateFull,
    recentDays,
    filteredEntries,
    currentEntry,
    currentSections,
    wordCount,
    dirtyCount,
    syncStatus,
    syncing,
    writeMode,
    editorView,
    draftTitle,
    draftContent,
    appendText,
    justSaved,
    streamSearch,
    onlyBookmarked,
    syncBannerSlot,
    datePickerSlot,
    onOpenAppearance,
    onToggleMode,
    onToggleFocus,
    onSelectViewTab,
    onSelectDate,
    onStepDate,
    onToggleDatePicker,
    onToggleBookmark,
    onSync,
    onDownload,
    onSetWriteMode,
    onSetEditorView,
    onTitleChange,
    onContentChange,
    onAppendTextChange,
    onAppendSubmit,
    onFlushSave,
    onRequestRewrite,
    onStreamSearchChange,
    onToggleOnlyBookmarked,
  } = props;

  const light = prefs.mode === "light";
  const readCls = getReadingClasses(prefs);
  const isConnected = Boolean(syncStatus?.authenticated);
  const hasContent = Boolean(currentEntry?.content.trim() || draftContent.trim());

  const txtMain = light ? "text-[#281b11]" : "text-[#efe3cc]";
  const txtMuted = light ? "text-[#6e4e2a]" : "text-[#b49d7d]";
  const txtAccent = light ? "text-[#7d1c14]" : "text-[#d9b26f]";
  const divCls = light ? "border-[#9a753d]/45" : "border-[#c8a96e]/25";
  const pillWrap = light ? "bg-[#d8c295]/55" : "bg-[#120c08]/70";
  const inpCls = light
    ? "bg-[#f4e7c7]/75 border-[#9c773e]/65 text-[#281b11] placeholder-[#7e5e38] focus:border-[#7d1c14]"
    : "bg-[#120c08]/75 border-[#c8a96e]/30 text-[#efe3cc] placeholder-[#8e785a] focus:border-[#c8a96e]";

  return (
    <div
      data-journal-theme="roselle"
      data-journal-mode={prefs.mode}
      className="journal-shell roselle-stage space-y-4 rounded-3xl border border-[#b9975c]/25 p-3 sm:p-5"
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="0"
        height="0"
        aria-hidden="true"
        className="pointer-events-none absolute"
      >
        <defs>
          <filter id="endeavor-hide-edge" x="-5%" y="-5%" width="110%" height="110%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.028"
              numOctaves="5"
              seed="14"
              result="noise"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="noise"
              scale="9"
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        </defs>
      </svg>

      {focusMode ? (
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-[#c8a96e]">
          <span>Focus Mode · {selectedDateFull}</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenAppearance}
              className="min-h-11 rounded-full border border-[#c8a96e]/35 px-3.5 py-1.5 font-serif text-[#f0e3c8]"
            >
              Aa / Style
            </button>
            <button
              type="button"
              onClick={onToggleFocus}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[#c8a96e]/35 px-3.5 py-1.5 text-[#f0e3c8]"
            >
              <Minimize2 className="h-3.5 w-3.5" />
              Exit Focus
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3 rounded-2xl border border-[#b9975c]/40 bg-[#18110c]/90 px-4 py-3.5 text-[#f0e3c8]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CrimsonStar size={14} className="text-[#c8a96e]" />
              <span className="font-mystic text-sm font-semibold text-[#f0e3c8]">
                Roselle&apos;s Goatskin Diary
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={onToggleMode}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-[#c8a96e]/35 px-2.5 py-1.5 text-[#c8a96e]"
              >
                {light ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
                <span className="hidden sm:inline">
                  {light ? "Candlelight" : "Daylight Hide"}
                </span>
              </button>
              <button
                type="button"
                onClick={onOpenAppearance}
                className="min-h-11 rounded-lg border border-white/15 px-3 py-1.5 font-serif text-[#e2d4bc]"
              >
                Aa / Style
              </button>
              <button
                type="button"
                onClick={onToggleFocus}
                className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1.5 text-[#c8cdd8]"
                title="Focus Mode"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Focus</span>
              </button>
              {isConnected && (
                <button
                  type="button"
                  onClick={onSync}
                  disabled={syncing}
                  className="roselle-wax-seal font-mystic inline-flex min-h-11 items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold"
                >
                  <RefreshCw className={`h-3 w-3 ${syncing ? "animate-spin" : ""}`} />
                  <span>
                    {syncing
                      ? "Sealing..."
                      : dirtyCount > 0
                        ? `Seal (${dirtyCount})`
                        : "Sealed"}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={onDownload}
                disabled={!hasContent}
                aria-label="Download Markdown"
                className="flex h-11 w-11 items-center justify-center rounded-lg border border-white/15 text-[#c8a96e] disabled:opacity-40"
              >
                <Download className="h-4 w-4" />
              </button>
            </div>
          </div>

          {syncBannerSlot}

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onStepDate(-1)}
              aria-label="Previous day"
              className="flex h-11 w-10 shrink-0 items-center justify-center rounded-xl border border-[#c8a96e]/25 text-[#c8a96e]"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>

            <div className="relative flex flex-1 items-center justify-between gap-1 overflow-x-auto pb-0.5">
              <div className="pointer-events-none absolute inset-x-4 top-[17px] h-px bg-gradient-to-r from-transparent via-[#c8a96e]/40 to-transparent" />
              {recentDays.map((day) => {
                const sel = day.date === selectedDate && viewTab === "day";
                return (
                  <button
                    key={day.date}
                    type="button"
                    onClick={() => {
                      onSelectDate(day.date);
                      onSelectViewTab("day");
                    }}
                    className={`relative z-10 flex min-h-11 shrink-0 flex-col items-center gap-1 rounded-xl px-2 py-1 ${
                      sel ? "bg-white/10" : "hover:bg-white/5"
                    }`}
                  >
                    <span
                      className={`flex h-6 w-6 items-center justify-center rounded-full ${
                        sel
                          ? "bg-[#e63946]/25 ring-1 ring-[#e63946]/65"
                          : day.bookmarked
                            ? "bg-[#c8a96e]/25 ring-1 ring-[#c8a96e]/60"
                            : day.hasEntry
                              ? "bg-white/5"
                              : "bg-[#0e0a07]"
                      }`}
                    >
                      {sel ? (
                        <CrimsonStar size={12} pulse />
                      ) : day.hasEntry ? (
                        <span className="h-2 w-2 rounded-full bg-[#c8a96e]" />
                      ) : (
                        <span className="h-1.5 w-1.5 rounded-full bg-[#5a4a3a]" />
                      )}
                    </span>
                    <span
                      className={`text-[11px] tabular-nums ${
                        sel
                          ? "font-semibold text-[#f4efe6]"
                          : day.hasEntry
                            ? "text-[#d5c5ab]"
                            : "text-[#8e7b64]"
                      }`}
                    >
                      {day.shortLabel}
                    </span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => onStepDate(1)}
              aria-label="Next day"
              className="flex h-11 w-10 shrink-0 items-center justify-center rounded-xl border border-[#c8a96e]/25 text-[#c8a96e]"
            >
              <ChevronRight className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={onToggleDatePicker}
              aria-label="Open calendar date picker"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#c8a96e]/30 text-[#c8a96e]"
            >
              <CalendarIcon className="h-4 w-4" />
            </button>

            {selectedDate !== todayDate && (
              <button
                type="button"
                onClick={() => {
                  onSelectDate(todayDate);
                  onSelectViewTab("day");
                }}
                className="hidden min-h-11 shrink-0 items-center rounded-xl border border-[#c8a96e]/30 px-3 text-xs text-[#c8a96e] sm:inline-flex"
              >
                Today
              </button>
            )}
          </div>

          {datePickerSlot}

          <div className="grid grid-cols-3 gap-1.5 border-t border-[#c8a96e]/20 pt-2.5 text-xs">
            <button
              type="button"
              onClick={() => onSelectViewTab("day")}
              className={`min-h-11 rounded-xl font-medium ${
                viewTab === "day"
                  ? "border border-[#c8a96e]/45 bg-[#8f141e]/55 text-[#f7ebd4]"
                  : "text-[#b8a58a]"
              }`}
            >
              Day Page
            </button>
            <button
              type="button"
              onClick={() => onSelectViewTab("stream")}
              className={`min-h-11 rounded-xl font-medium ${
                viewTab === "stream"
                  ? "border border-[#c8a96e]/45 bg-[#8f141e]/55 text-[#f7ebd4]"
                  : "text-[#b8a58a]"
              }`}
            >
              Scroll All
            </button>
            <button
              type="button"
              onClick={() => onSelectViewTab("deck")}
              className={`min-h-11 rounded-xl font-medium ${
                viewTab === "deck"
                  ? "border border-[#c8a96e]/55 bg-[#c8a96e]/25 text-[#f7ebd4]"
                  : "text-[#b8a58a]"
              }`}
            >
              ✦ Tarot Deck
            </button>
          </div>
        </div>
      )}

      <div className="roselle-hide-drop py-2">
        <div className="roselle-hide-wrapper">
          <div className="roselle-under-sheet" />
          <div className="roselle-skin-bg" />

          <div className="roselle-rawhide-lace hidden sm:flex" aria-hidden="true">
            {[0, 1, 2, 3, 4].map((n) => (
              <div key={n} className="flex items-center">
                <span className="h-2.5 w-2.5 rounded-full border border-[#5e3d1a] bg-[#2a190c] shadow-inner" />
                <span className="-ml-1 h-1 w-3.5 -rotate-12 rounded-full bg-gradient-to-r from-[#5a3517] to-[#875629] shadow" />
              </div>
            ))}
          </div>

          {viewTab === "day" && (
            <button
              type="button"
              onClick={onToggleBookmark}
              aria-label={currentEntry?.bookmarked ? "Unpin silk ribbon" : "Pin silk ribbon"}
              className="journal-silk-ribbon"
              style={{
                height: currentEntry?.bookmarked ? "48px" : "24px",
                background: currentEntry?.bookmarked
                  ? "linear-gradient(180deg, #c92a35, #7d111a)"
                  : "linear-gradient(180deg, rgba(185,28,43,0.45), rgba(110,16,24,0.35))",
              }}
            />
          )}

          <div className="relative z-10 p-5 sm:p-10 sm:pl-14">
            {viewTab === "stream" ? (
              <JournalStreamList
                entries={filteredEntries}
                streamSearch={streamSearch}
                onlyBookmarked={onlyBookmarked}
                readClassName={readCls}
                heading="All Goatskin Folios"
                subheading="Scroll continuously through your diary"
                emptyText="No matching folios yet."
                openLabel="Open Folio ›"
                headingClassName={`font-mystic text-lg font-bold ${txtMain}`}
                dateClassName={`font-mystic text-xs font-semibold ${txtAccent}`}
                titleClassName={`font-mystic text-lg font-bold ${txtMain}`}
                mutedClassName={txtMuted}
                openButtonClassName={`font-semibold ${txtAccent}`}
                dividerClassName={divCls}
                articleDividerClassName={`border-t border-dashed pt-6 ${divCls}`}
                sectionListClassName={`space-y-3 border-s-2 ps-3.5 ${divCls}`}
                inputClassName={`rounded-xl border ${inpCls}`}
                pinnedButtonActiveClassName="rounded-xl border border-transparent bg-[#8f141e] text-[#f7ebd4]"
                pinnedButtonIdleClassName={`rounded-xl border ${divCls} ${txtMuted}`}
                onStreamSearchChange={onStreamSearchChange}
                onToggleOnlyBookmarked={onToggleOnlyBookmarked}
                onOpenDate={(date) => {
                  onSelectDate(date);
                  onSelectViewTab("day");
                }}
              />
            ) : viewTab === "deck" ? (
              <JournalCardDeck
                entries={filteredEntries}
                onlyBookmarked={onlyBookmarked}
                heading="✦ Journal Tarot Deck"
                headingClassName={`font-mystic text-xs font-bold uppercase tracking-widest ${txtAccent}`}
                emptyText="No tarot folios recorded yet."
                cardClassName={`${
                  light ? "journal-tarot-light" : "journal-tarot-dark"
                } flex min-h-[180px] flex-col justify-between rounded-2xl p-5 text-start`}
                headerRowClassName={`flex justify-between border-b pb-2 text-xs ${divCls}`}
                dateClassName={`font-semibold ${txtAccent}`}
                metaClassName={txtMuted}
                titleClassName={`font-mystic text-base font-bold ${txtMain}`}
                snippetClassName={`mt-1 line-clamp-3 text-xs leading-6 ${txtMuted}`}
                footerClassName={`flex justify-between border-t pt-2 text-xs font-semibold ${divCls} ${txtAccent}`}
                footerLeft={<span>✦</span>}
                footerRight="Open Page ›"
                emptySnippet="Empty folio"
                pinnedLabel="★ Bookmarked"
                pinnedButtonActiveClassName="rounded-xl border border-transparent bg-[#8f141e] text-[#f7ebd4]"
                pinnedButtonIdleClassName={`rounded-xl border ${divCls} ${txtMuted}`}
                onToggleOnlyBookmarked={onToggleOnlyBookmarked}
                onOpenDate={(date) => {
                  onSelectDate(date);
                  onSelectViewTab("day");
                }}
              />
            ) : (
              <div className="mx-auto max-w-[65ch] space-y-6">
                <div className="text-center">
                  <div className={`font-mystic mb-1 text-xs uppercase tracking-widest ${txtAccent}`}>
                    {selectedDateFull}
                  </div>
                  <input
                    type="text"
                    dir="auto"
                    value={draftTitle}
                    onChange={(e) => onTitleChange(e.target.value)}
                    placeholder="Inscribe a folio heading..."
                    className={`bidi-text font-mystic w-full bg-transparent text-center text-xl font-bold outline-none sm:text-2xl ${txtMain}`}
                  />
                  <div className="mt-3 flex items-center justify-center gap-3">
                    <span className="h-px w-20 bg-gradient-to-r from-transparent to-[#8f6732]/65" />
                    <span className={txtAccent}>✦</span>
                    <span className="h-px w-20 bg-gradient-to-l from-transparent to-[#8f6732]/65" />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className={`inline-flex gap-1 rounded-xl border p-1 ${divCls} ${pillWrap}`}>
                    <button
                      type="button"
                      onClick={() => onSetWriteMode("append")}
                      className={`min-h-10 rounded-lg px-3 py-1 ${
                        writeMode === "append"
                          ? "bg-[#2a1b10] font-medium text-[#f5e7c9]"
                          : txtMuted
                      }`}
                    >
                      Append
                    </button>
                    <button
                      type="button"
                      onClick={() => onSetWriteMode("edit")}
                      className={`min-h-10 rounded-lg px-3 py-1 ${
                        writeMode === "edit"
                          ? "bg-[#2a1b10] font-medium text-[#f5e7c9]"
                          : txtMuted
                      }`}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={onRequestRewrite}
                      disabled={!hasContent}
                      className={`min-h-10 rounded-lg px-3 py-1 disabled:opacity-40 ${txtAccent}`}
                    >
                      Rewrite
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    {justSaved && (
                      <span className={`text-[11px] font-medium ${txtAccent}`}>Saved</span>
                    )}
                    <div className={`inline-flex gap-1 rounded-xl border p-1 ${divCls} ${pillWrap}`}>
                      <button
                        type="button"
                        onClick={() => onSetEditorView("write")}
                        className={`min-h-10 rounded-lg px-3 py-1 ${
                          editorView === "write"
                            ? "bg-[#2a1b10] font-medium text-[#f5e7c9]"
                            : txtMuted
                        }`}
                      >
                        Write
                      </button>
                      <button
                        type="button"
                        onClick={() => onSetEditorView("preview")}
                        className={`min-h-10 rounded-lg px-3 py-1 ${
                          editorView === "preview"
                            ? "bg-[#2a1b10] font-medium text-[#f5e7c9]"
                            : txtMuted
                        }`}
                      >
                        Preview
                      </button>
                    </div>
                  </div>
                </div>

                {writeMode === "append" && (
                  <div className="space-y-5">
                    {currentSections.length > 0 ? (
                      currentSections.map((sec, idx) => (
                        <article
                          key={`${sec.time ?? "body"}-${idx}`}
                          className={`journal-ink-settle ${
                            idx > 0 ? `border-t border-dashed pt-5 ${divCls}` : ""
                          }`}
                        >
                          {sec.time && (
                            <div className={`font-mystic mb-1.5 text-xs font-bold tabular-nums ${txtAccent}`}>
                              ✦ {sec.time}
                            </div>
                          )}
                          <JournalMarkdownPreview content={sec.body} className={readCls} />
                        </article>
                      ))
                    ) : (
                      <div className={`py-6 text-center text-sm ${txtMuted}`}>
                        Blank goatskin folio. Inscribe your first line below.
                      </div>
                    )}
                  </div>
                )}

                <JournalEditorPane
                  writeMode={writeMode}
                  editorView={editorView}
                  draftContent={draftContent}
                  appendText={appendText}
                  wordCount={wordCount}
                  lightToolbar={light}
                  readClassName={readCls}
                  dividerClassName={divCls}
                  mutedClassName={txtMuted}
                  editTextareaClassName={`bidi-text min-h-[260px] w-full resize-y rounded-xl border p-4 font-mono text-base outline-none sm:text-sm ${inpCls}`}
                  appendTextareaClassName={`bidi-text w-full resize-y rounded-xl border px-4 py-3 text-base outline-none sm:text-sm ${readCls} ${inpCls}`}
                  previewBoxClassName={`min-h-[120px] rounded-xl border p-4 ${divCls}`}
                  submitButtonClassName="roselle-wax-seal font-mystic inline-flex min-h-11 items-center gap-2 px-5 py-2 text-xs font-bold tracking-wider"
                  saveButtonClassName="roselle-wax-seal font-mystic min-h-11 px-5 py-2 text-xs font-bold"
                  editPlaceholder="Inscribe your full folio in Markdown..."
                  appendPlaceholder="Inscribe in iron-gall ink (Markdown + English/עברית)..."
                  saveLabel="Save Revision"
                  submitLabel="Inscribe"
                  submitIcon={<span>✦</span>}
                  footerMetaText={`${wordCount} words · stretched goatskin folio`}
                  onContentChange={onContentChange}
                  onAppendTextChange={onAppendTextChange}
                  onAppendSubmit={onAppendSubmit}
                  onFlushSave={onFlushSave}
                />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
