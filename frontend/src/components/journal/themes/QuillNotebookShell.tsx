import "../../../styles/theme-quill.css";
import { useMemo, useRef, type CSSProperties } from "react";
import { Download, Feather, Maximize2, Moon, Plus, RefreshCw, Sun } from "lucide-react";
import { JournalMarkdownPreview } from "../JournalMarkdownPreview";
import { JournalCardDeck } from "../shared/JournalCardDeck";
import { JournalDayStrip } from "../shared/JournalDayStrip";
import { JournalEditorPane } from "../shared/JournalEditorPane";
import { JournalFocusBar } from "../shared/JournalFocusBar";
import { useAutoScrollStreamBottom } from "../shared/JournalStreamList";
import {
  formatDayFull,
  getFontSizePx,
  getLineHeightPx,
  getReadingClasses,
  sortEntriesChronologically,
  splitEntrySections,
  type JournalShellProps,
} from "./types";

export default function QuillNotebookShell(props: JournalShellProps) {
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
    isStorageConnected,
    storageProviderLabel,
    initialSyncing,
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
    dayActivitySlot,
    onOpenAppearance,
    onToggleMode,
    onToggleFocus,
    onSelectViewTab,
    onWriteToday,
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
  const lh = getLineHeightPx(prefs);
  const fontSizePx = getFontSizePx(prefs);
  const fontCls =
    prefs.font === "serif" ? "font-reading-serif" : "font-reading-sans";
  const readCls = getReadingClasses(prefs);
  const isConnected = isStorageConnected;
  const hasContent = Boolean(currentEntry?.content.trim() || draftContent.trim());
  const diarySections = currentSections.filter((sec) => !sec.isActivityLog);
  const activityLogSection = currentSections.find((sec) => sec.isActivityLog);

  const linedCls = light ? "quill-lined-light" : "quill-lined-dark";
  const txtMain = light ? "text-[#1d1a17]" : "text-[#eee8dc]";
  const txtMuted = light ? "text-[#716a5e]" : "text-[#8b92a3]";
  const headerBorder = light
    ? "border-b-[3px] border-double border-[#c77c7e]/65"
    : "border-b-[3px] border-double border-[#d64852]/45";

  const linedStyle = {
    "--nb-lh": `${lh}px`,
    fontSize: `${fontSizePx}px`,
    paddingTop: `${lh}px`,
    paddingBottom: `${lh}px`,
  } as CSSProperties;

  const indexDays = recentDays.slice().reverse();
  const streamScrollRef = useRef<HTMLDivElement | null>(null);
  const chronologicalStreamEntries = useMemo(
    () => sortEntriesChronologically(filteredEntries),
    [filteredEntries]
  );

  useAutoScrollStreamBottom(
    streamScrollRef,
    viewTab === "stream" ? chronologicalStreamEntries.length : 0,
    streamSearch
  );

  return (
    <div
      data-journal-theme="quill"
      data-journal-mode={prefs.mode}
      className="journal-shell space-y-4"
    >
      {focusMode ? (
        <JournalFocusBar
          label={`Focus Mode · ${selectedDateFull}`}
          containerClassName="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-ink-silver"
          appearanceButtonClassName="min-h-11 rounded-full border border-white/15 bg-fog-abyss/80 px-3.5 py-1.5 font-serif text-ink-parchment"
          exitButtonClassName="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-white/15 bg-fog-abyss/80 px-3.5 py-1.5 text-ink-parchment"
          onOpenAppearance={onOpenAppearance}
          onExitFocus={onToggleFocus}
        />
      ) : (
        <div className="space-y-3 rounded-2xl border border-white/12 bg-[#0c0c12]/90 px-4 py-3 text-ink-parchment">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Feather className="h-4 w-4 text-ink-parchment" />
              <span className="font-mystic text-sm font-semibold text-ink-parchment">
                0-08 Notebook
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={onToggleMode}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-white/15 px-2.5 py-1.5 text-[#dcd5c8]"
              >
                {light ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
                <span className="hidden sm:inline">
                  {light ? "Dark Paper" : "Cream Paper"}
                </span>
              </button>
              <button
                type="button"
                onClick={onOpenAppearance}
                className="min-h-11 rounded-lg border border-white/15 px-3 py-1.5 font-serif text-[#dcd5c8]"
              >
                Aa / Style
              </button>
              <button
                type="button"
                onClick={onToggleFocus}
                className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1.5 text-ink-silver"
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
                  className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 py-1.5 ${
                    syncing || initialSyncing
                      ? "border-astral-gold/50 bg-astral-gold/15 text-astral-gold"
                      : dirtyCount === 0
                        ? "border-spirit-sage/45 bg-spirit-sage/12 text-spirit-sage"
                        : "border-crimson-flare/65 bg-crimson-star/30 text-ink-parchment"
                  }`}
                >
                  <RefreshCw className={`h-3 w-3 ${syncing || initialSyncing ? "animate-spin" : ""}`} />
                  <span>
                    {syncing || initialSyncing
                      ? "Syncing..."
                      : dirtyCount > 0
                        ? `Sync (${dirtyCount})`
                        : "Synced"}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={onDownload}
                disabled={!hasContent}
                aria-label="Download Markdown"
                className="flex h-11 w-11 items-center justify-center rounded-lg border border-white/15 text-ink-silver disabled:opacity-40"
              >
                <Download className="h-4 w-4" />
              </button>
            </div>
          </div>

          {syncBannerSlot}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2.5">
            <JournalDayStrip
              selectedDate={selectedDate}
              todayDate={todayDate}
              dateButtonLabel={selectedDateFull}
              stepButtonClassName="flex h-11 w-10 items-center justify-center rounded-xl border border-white/15 text-ink-silver"
              calendarButtonClassName="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-white/15 px-3 text-xs text-ink-parchment"
              calendarIconClassName="h-3.5 w-3.5 text-astral-gold"
              todayButtonClassName="min-h-11 rounded-xl border border-white/15 px-3 text-xs text-astral-gold"
              onStepDate={onStepDate}
              onToggleDatePicker={onToggleDatePicker}
              onJumpToday={() => {
                onSelectDate(todayDate);
                onSelectViewTab("day");
              }}
            />

            <div className="grid flex-1 grid-cols-3 gap-1.5 text-xs sm:max-w-xs">
              <button
                type="button"
                onClick={() => onSelectViewTab("day")}
                className={`min-h-11 rounded-xl font-medium ${
                  viewTab === "day"
                    ? "border border-white/25 bg-white/15 text-ink-parchment"
                    : "text-ink-silver"
                }`}
              >
                Open Book
              </button>
              <button
                type="button"
                onClick={() => onSelectViewTab("stream")}
                className={`min-h-11 rounded-xl font-medium ${
                  viewTab === "stream"
                    ? "border border-white/25 bg-white/15 text-ink-parchment"
                    : "text-ink-silver"
                }`}
              >
                Scroll All
              </button>
              <button
                type="button"
                onClick={() => onSelectViewTab("deck")}
                className={`min-h-11 rounded-xl font-medium ${
                  viewTab === "deck"
                    ? "border border-astral-gold/55 bg-astral-gold/20 text-ink-parchment"
                    : "text-ink-silver"
                }`}
              >
                Memory Deck
              </button>
            </div>
          </div>

          {datePickerSlot}
        </div>
      )}

      <div className="quill-cover">
        <div className="flex overflow-hidden rounded-md">
          {!focusMode && (
            <aside
              className={`quill-page hidden w-[230px] shrink-0 flex-col justify-between rounded-s-md p-4 lg:flex ${
                light ? "quill-left-shadow-light" : "quill-left-shadow-dark"
              }`}
            >
              <div>
                <div
                  className={`mb-3 flex items-center justify-between pb-2 text-xs ${headerBorder}`}
                >
                  <span className={`font-mystic font-bold tracking-wider ${txtMain}`}>
                    INDEX
                  </span>
                  <span className={`font-reading-serif italic ${txtMuted}`}>0-08</span>
                </div>
                <div className="space-y-1.5">
                  {indexDays.map((day, i) => {
                    const active = day.date === selectedDate && viewTab === "day";
                    return (
                      <button
                        key={day.date}
                        type="button"
                        onClick={() => {
                          onSelectDate(day.date);
                          onSelectViewTab("day");
                        }}
                        className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-start text-xs transition ${
                          active
                            ? light
                              ? "bg-[#221f1c] font-semibold text-[#fbf7ee]"
                              : "bg-white/15 font-semibold text-[#f4efe6]"
                            : light
                              ? "text-[#352f28] hover:bg-[#ebe3d3]"
                              : "text-[#b6bfce] hover:bg-white/5"
                        }`}
                      >
                        <div className="min-w-0 truncate">
                          <div dir="auto" className="bidi-text truncate">
                            {day.title || (day.hasEntry ? "Untitled" : "Blank page")}
                          </div>
                          <div className="text-[11px] tabular-nums opacity-70">
                            {day.shortLabel}
                            {day.bookmarked ? " · ★" : ""}
                          </div>
                        </div>
                        <span className="shrink-0 tabular-nums opacity-60">
                          p.{indexDays.length - i}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
              <div
                className={`border-t pt-3 font-reading-serif text-[11px] italic ${
                  light ? "border-[#d6cebe]" : "border-white/10"
                } ${txtMuted}`}
              >
                &ldquo;A reasonable development.&rdquo;
              </div>
            </aside>
          )}

          <div
            className={`quill-page relative min-w-0 flex-1 rounded-md lg:rounded-s-none lg:rounded-e-md ${
              light ? "lg:quill-right-shadow-light" : "lg:quill-right-shadow-dark"
            }`}
          >
            {viewTab === "day" && (
              <button
                type="button"
                onClick={onToggleBookmark}
                aria-label={currentEntry?.bookmarked ? "Unpin bookmark" : "Bookmark page"}
                className="journal-silk-ribbon"
                style={{
                  height: currentEntry?.bookmarked ? "44px" : "22px",
                  background: currentEntry?.bookmarked
                    ? "linear-gradient(180deg, #c92a35, #7d111a)"
                    : "linear-gradient(180deg, rgba(185,28,43,0.45), rgba(110,16,24,0.35))",
                }}
              />
            )}

            {viewTab === "stream" ? (
              <div>
                <div
                  className={`flex flex-wrap items-center justify-between gap-2 px-5 pt-4 pb-3 ${headerBorder}`}
                >
                  <span className={`font-mystic text-base font-bold ${txtMain}`}>
                    All Notebook Pages
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={onToggleOnlyBookmarked}
                      className={`min-h-11 rounded-lg border px-2.5 py-1 text-xs ${
                        onlyBookmarked
                          ? "border-transparent bg-[#8f141e] text-[#fbf7ee]"
                          : `${light ? "border-[#cfc6b4]" : "border-white/15"} ${txtMuted}`
                      }`}
                    >
                      ★ Pinned
                    </button>
                    <input
                      type="search"
                      dir="auto"
                      value={streamSearch}
                      onChange={(e) => onStreamSearchChange(e.target.value)}
                      placeholder="Search..."
                      className={`bidi-text min-h-11 w-36 rounded-lg border px-2.5 py-1 text-base outline-none sm:text-sm ${
                        light
                          ? "border-[#cfc6b4] bg-white text-[#1d1a17]"
                          : "border-white/15 bg-[#0d0d13] text-[#ece7dc]"
                      }`}
                    />
                  </div>
                </div>

                <div
                  ref={streamScrollRef}
                  tabIndex={0}
                  aria-label="All Notebook Pages"
                  className={`${linedCls} ${fontCls} max-h-[56dvh] overflow-y-auto overscroll-y-auto pe-5 ps-[54px] outline-none focus-visible:ring-2 focus-visible:ring-crimson-flare/60 sm:max-h-[62vh]`}
                  style={linedStyle}
                >
                  <div>
                    {chronologicalStreamEntries.length === 0 ? (
                      <div className={`italic ${txtMuted}`}>No notebook pages yet.</div>
                    ) : (
                      chronologicalStreamEntries.map((entry) => (
                        <article key={entry.date} style={{ marginBottom: `${lh}px` }}>
                          <div className="flex items-baseline justify-between gap-2">
                            <div className={`font-mystic font-bold ${txtMain}`}>
                              {formatDayFull(entry.date)}
                              {entry.title ? ` — ${entry.title}` : ""}
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                onSelectDate(entry.date);
                                onSelectViewTab("day");
                              }}
                              className="shrink-0 text-xs underline"
                            >
                              Open
                            </button>
                          </div>
                          {splitEntrySections(entry.content).map((sec, idx) => (
                            <div key={idx} style={{ marginBottom: `${lh}px` }}>
                              {sec.time && (
                                <div className={`font-mono text-xs ${txtMuted}`}>
                                  [{sec.time}]
                                </div>
                              )}
                              <JournalMarkdownPreview content={sec.body} />
                            </div>
                          ))}
                        </article>
                      ))
                    )}
                  </div>
                </div>

                <div
                  className={`flex justify-end border-t px-5 py-3.5 ${
                    light ? "border-[#d6cebe]" : "border-white/10"
                  }`}
                >
                  <button
                    type="button"
                    onClick={onWriteToday}
                    className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold shadow transition ${
                      light
                        ? "bg-[#1b1918] text-[#fbf7ee] hover:bg-[#302c2a]"
                        : "bg-[#f3ede2] text-[#101014] hover:bg-white"
                    }`}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Write Today</span>
                  </button>
                </div>
              </div>
            ) : viewTab === "deck" ? (
              <div className="p-5">
                <JournalCardDeck
                  entries={filteredEntries}
                  onlyBookmarked={onlyBookmarked}
                  heading="✦ Memory Deck"
                  headingClassName={`font-mystic text-xs font-bold uppercase tracking-widest ${txtMuted}`}
                  emptyText="No notebook pages recorded yet."
                  cardClassName={`${
                    light ? "journal-tarot-light" : "journal-tarot-dark"
                  } flex min-h-[160px] flex-col justify-between rounded-xl p-4 text-start`}
                  headerRowClassName={`flex justify-between text-xs font-semibold ${txtMuted}`}
                  dateClassName=""
                  metaClassName=""
                  titleClassName={`font-mystic text-sm font-bold ${txtMain}`}
                  snippetClassName={`mt-1 line-clamp-2 text-xs ${txtMuted}`}
                  emptySnippet="Blank page"
                  pinnedButtonActiveClassName="rounded-lg border border-transparent bg-[#8f141e] text-[#fbf7ee]"
                  pinnedButtonIdleClassName={`rounded-lg border ${
                    light ? "border-[#cfc6b4]" : "border-white/15"
                  } ${txtMuted}`}
                  onToggleOnlyBookmarked={onToggleOnlyBookmarked}
                  onOpenDate={(date) => {
                    onSelectDate(date);
                    onSelectViewTab("day");
                  }}
                />
              </div>
            ) : (
              <div>
                <div className={`relative space-y-2.5 px-5 pt-4 pb-3 ${headerBorder}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2 pe-7 text-xs">
                    <div className="flex items-center gap-2">
                      <span className={`font-reading-serif italic ${txtMuted}`}>
                        Date:
                      </span>
                      <span
                        className={`border-b px-1 font-medium ${
                          light ? "border-[#b8ae9c]" : "border-white/20"
                        } ${txtMain}`}
                      >
                        {selectedDateFull}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onSetWriteMode("append")}
                        className={`min-h-10 px-1.5 ${
                          writeMode === "append"
                            ? `font-bold underline ${txtMain}`
                            : txtMuted
                        }`}
                      >
                        Append
                      </button>
                      <button
                        type="button"
                        onClick={() => onSetWriteMode("edit")}
                        className={`min-h-10 px-1.5 ${
                          writeMode === "edit"
                            ? `font-bold underline ${txtMain}`
                            : txtMuted
                        }`}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={onRequestRewrite}
                        disabled={!hasContent}
                        className="min-h-10 px-1.5 text-[#c92a35] disabled:opacity-40"
                      >
                        Rewrite
                      </button>
                      <span className="opacity-35">|</span>
                      <button
                        type="button"
                        onClick={() =>
                          onSetEditorView(editorView === "write" ? "preview" : "write")
                        }
                        className={`min-h-10 px-1.5 underline ${txtMuted}`}
                      >
                        {editorView === "write" ? "Preview" : "Write"}
                      </button>
                    </div>
                  </div>

                  <div className="flex items-baseline gap-2 pe-7">
                    <span
                      className={`shrink-0 font-reading-serif text-xs italic ${txtMuted}`}
                    >
                      Title:
                    </span>
                    <input
                      type="text"
                      dir="auto"
                      value={draftTitle}
                      onChange={(e) => onTitleChange(e.target.value)}
                      placeholder="Write a page title..."
                      className={`bidi-text font-mystic flex-1 bg-transparent text-lg font-bold outline-none sm:text-xl ${txtMain}`}
                    />
                  </div>
                </div>

                <div
                  className={`${linedCls} ${fontCls} pe-4 ps-[54px] sm:pe-6`}
                  style={linedStyle}
                >
                  <div className="max-w-[65ch]">
                    {writeMode === "append" &&
                      (diarySections.length > 0 ? (
                        diarySections.map((sec, idx) => (
                          <article
                            key={`${sec.time ?? "body"}-${idx}`}
                            className="relative"
                            style={{ marginBottom: `${lh}px` }}
                          >
                            {sec.time && (
                              <span
                                className={`absolute -start-[46px] top-0 font-mono text-[11px] tabular-nums ${txtMuted}`}
                                style={{ lineHeight: `${lh}px` }}
                              >
                                {sec.time}
                              </span>
                            )}
                            <JournalMarkdownPreview content={sec.body} />
                          </article>
                        ))
                      ) : (
                        <p
                          className={`italic ${txtMuted}`}
                          style={{ lineHeight: `${lh}px`, marginBottom: `${lh}px` }}
                        >
                          {initialSyncing
                            ? `Syncing notebook pages from ${storageProviderLabel}...`
                            : "Blank lined page — start writing right on the rule below."}
                        </p>
                      ))}

                    <JournalEditorPane
                      writeMode={writeMode}
                      editorView={editorView}
                      draftContent={draftContent}
                      appendText={appendText}
                      wordCount={wordCount}
                      lightToolbar={light}
                      readClassName={readCls}
                      dividerClassName=""
                      mutedClassName={`font-reading-serif italic ${txtMuted}`}
                      formClassName="relative space-y-2"
                      textareaStyle={{ "--nb-lh": `${lh}px` } as CSSProperties}
                      appendGutterLabel={
                        <span
                          className="absolute -start-[46px] top-11 font-mono text-[11px] tabular-nums text-[#c92a35]"
                          style={{ lineHeight: `${lh}px` }}
                        >
                          Now
                        </span>
                      }
                      editTextareaClassName={`quill-lined-textarea bidi-text w-full resize-y bg-transparent text-base outline-none sm:text-inherit ${txtMain}`}
                      appendTextareaClassName={`quill-lined-textarea bidi-text w-full resize-y bg-transparent text-base placeholder-[#8f887d] outline-none sm:text-inherit ${txtMain}`}
                      previewBoxClassName="min-h-[120px] py-2"
                      submitButtonClassName={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold shadow transition disabled:opacity-45 ${
                        light
                          ? "bg-[#1b1918] text-[#fbf7ee] hover:bg-[#302c2a]"
                          : "bg-[#f3ede2] text-[#101014] hover:bg-white"
                      }`}
                      saveButtonClassName={`min-h-11 rounded-full px-4 py-1.5 text-xs font-semibold ${
                        light
                          ? "bg-[#1e1b18] text-[#fbf7ee]"
                          : "bg-[#ece7dc] text-[#111014]"
                      }`}
                      editPlaceholder="Write directly on the ruled lines..."
                      appendPlaceholder="Write Markdown directly on the notebook lines (English or עברית)..."
                      saveLabel="Save Page"
                      submitLabel="Write Line"
                      submitIcon={<Feather className="h-3.5 w-3.5" />}
                      footerMetaText={`${wordCount} words${justSaved ? " · Saved" : ""}`}
                      onContentChange={onContentChange}
                      onAppendTextChange={onAppendTextChange}
                      onAppendSubmit={onAppendSubmit}
                      onFlushSave={onFlushSave}
                    />

                    {writeMode === "append" && activityLogSection && (
                      <article
                        className="mt-5"
                        style={{ marginBottom: `${lh}px` }}
                      >
                        <JournalMarkdownPreview content={activityLogSection.body} />
                      </article>
                    )}

                    {dayActivitySlot && (
                      <div className="mt-5">{dayActivitySlot}</div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
