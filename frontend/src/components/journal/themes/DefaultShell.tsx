import {
  Bookmark,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  Maximize2,
  Minimize2,
  Moon,
  PenLine,
  RefreshCw,
  Sun,
} from "lucide-react";
import { JournalMarkdownPreview } from "../JournalMarkdownPreview";
import { JournalCardDeck } from "../shared/JournalCardDeck";
import { JournalEditorPane } from "../shared/JournalEditorPane";
import { JournalStreamList } from "../shared/JournalStreamList";
import { getReadingClasses, type JournalShellProps } from "./types";

export default function DefaultShell(props: JournalShellProps) {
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

  const txtMain = light ? "text-[#20242a]" : "text-[#dce2ec]";
  const txtMuted = light ? "text-[#5b6472]" : "text-[#94a3b8]";
  const txtAccent = light ? "text-[#2563eb]" : "text-[#60a5fa]";
  const divCls = light ? "border-[#e2e5e9]" : "border-white/10";
  const softBg = light ? "bg-[#efefec]" : "bg-white/[0.05]";
  const inpCls = light
    ? "bg-white border-[#d5dbe3] text-[#20242a] placeholder-[#8b95a5] focus:border-[#2563eb]"
    : "bg-[#11141a] border-white/14 text-[#dce2ec] placeholder-[#64748b] focus:border-[#60a5fa]";
  const primaryBtn = light
    ? "bg-[#2563eb] hover:bg-[#1d4ed8] text-white"
    : "bg-[#3b82f6] hover:bg-[#2563eb] text-white";
  const segActive = light
    ? "bg-white text-[#111827] shadow-xs font-semibold"
    : "bg-[#262b36] text-[#f1f5f9] font-semibold";

  return (
    <div
      data-journal-theme="default"
      data-journal-mode={prefs.mode}
      className="journal-shell journal-default-sheet overflow-hidden rounded-2xl"
    >
      {focusMode ? (
        <div
          className={`flex items-center justify-between gap-2 border-b px-5 py-3 text-xs ${divCls} ${txtMuted}`}
        >
          <span>Focus Mode · {selectedDateFull}</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenAppearance}
              className={`min-h-11 rounded-lg border px-3 py-1.5 font-serif ${divCls} ${txtMain}`}
            >
              Aa / Style
            </button>
            <button
              type="button"
              onClick={onToggleFocus}
              className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg border px-3 py-1.5 font-medium ${divCls} ${txtMain}`}
            >
              <Minimize2 className="h-3.5 w-3.5" />
              Exit Focus
            </button>
          </div>
        </div>
      ) : (
        <div className={`space-y-3.5 border-b px-4 py-4 sm:px-7 ${divCls}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span
                className={`h-2.5 w-2.5 rounded-full ${light ? "bg-[#2563eb]" : "bg-[#60a5fa]"}`}
              />
              <h2 className={`text-sm font-semibold tracking-tight sm:text-base ${txtMain}`}>
                Journal
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={onToggleMode}
                className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-medium ${divCls} ${txtMuted}`}
                title={light ? "Switch to Soft Dark" : "Switch to Soft Light"}
              >
                {light ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
                <span className="hidden sm:inline">{light ? "Soft Dark" : "Soft Light"}</span>
              </button>

              <button
                type="button"
                onClick={onOpenAppearance}
                className={`inline-flex min-h-11 items-center gap-1 rounded-lg border px-3 py-1.5 font-serif font-medium ${divCls} ${txtMain}`}
              >
                Aa / Style
              </button>

              <button
                type="button"
                onClick={onToggleFocus}
                className={`inline-flex min-h-11 items-center gap-1 rounded-lg border px-2.5 py-1.5 ${divCls} ${txtMuted}`}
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
                  className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 py-1.5 font-medium transition ${
                    dirtyCount === 0
                      ? light
                        ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                        : "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                      : light
                        ? "border-amber-200 bg-amber-50 text-amber-800"
                        : "border-amber-500/40 bg-amber-500/15 text-amber-300"
                  }`}
                >
                  <RefreshCw className={`h-3 w-3 ${syncing ? "animate-spin" : ""}`} />
                  <span>
                    {syncing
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
                aria-label="Download entry as Markdown"
                title="Download .md"
                className={`inline-flex h-11 w-11 items-center justify-center rounded-lg border disabled:opacity-40 ${divCls} ${txtMuted}`}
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
              className={`flex h-11 w-10 shrink-0 items-center justify-center rounded-xl border ${divCls} ${txtMuted}`}
            >
              <ChevronLeft className="h-4 w-4" />
            </button>

            <div className="flex flex-1 items-center justify-between gap-1 overflow-x-auto pb-0.5">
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
                    className={`flex min-h-11 shrink-0 flex-col items-center justify-center gap-1 rounded-xl px-2.5 py-1.5 text-xs transition ${
                      sel
                        ? light
                          ? "bg-[#2563eb] font-semibold text-white shadow-xs"
                          : "bg-[#3b82f6] font-semibold text-white"
                        : light
                          ? "text-[#475569] hover:bg-[#ecece8]"
                          : "text-[#94a3b8] hover:bg-white/[0.06]"
                    }`}
                  >
                    <span className="tabular-nums">{day.shortLabel}</span>
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        sel
                          ? "bg-white/90"
                          : day.hasEntry
                            ? light
                              ? "bg-[#2563eb]/75"
                              : "bg-[#60a5fa]/85"
                            : "bg-transparent"
                      }`}
                    />
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => onStepDate(1)}
              aria-label="Next day"
              className={`flex h-11 w-10 shrink-0 items-center justify-center rounded-xl border ${divCls} ${txtMuted}`}
            >
              <ChevronRight className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={onToggleDatePicker}
              aria-label="Open calendar date picker"
              title="Jump to date"
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${divCls} ${txtAccent}`}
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
                className={`hidden min-h-11 shrink-0 items-center rounded-xl border px-3 text-xs font-medium sm:inline-flex ${divCls} ${txtAccent}`}
              >
                Today
              </button>
            )}
          </div>

          {datePickerSlot}

          <div className={`grid grid-cols-3 gap-1 rounded-xl p-1 text-xs ${softBg}`}>
            {(
              [
                ["day", "Day Page"],
                ["stream", "Scroll All"],
                ["deck", "Cards"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => onSelectViewTab(id)}
                className={`min-h-10 rounded-lg transition ${viewTab === id ? segActive : txtMuted}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="p-4 sm:p-7">
        {viewTab === "stream" ? (
          <JournalStreamList
            entries={filteredEntries}
            streamSearch={streamSearch}
            onlyBookmarked={onlyBookmarked}
            readClassName={readCls}
            heading="All Entries"
            subheading="Continuous reading view"
            emptyText="No matching journal entries yet."
            openLabel="Open ›"
            searchPlaceholder="Search entries..."
            headingClassName={`text-lg font-semibold tracking-tight ${txtMain}`}
            dateClassName={`text-xs font-medium ${txtMuted}`}
            titleClassName={`mt-0.5 text-lg font-semibold ${txtMain}`}
            mutedClassName={txtMuted}
            openButtonClassName={`font-medium ${txtAccent}`}
            dividerClassName={divCls}
            inputClassName={`rounded-lg border ${inpCls}`}
            pinnedButtonActiveClassName={`rounded-lg border border-transparent font-medium ${primaryBtn}`}
            pinnedButtonIdleClassName={`rounded-lg border font-medium ${divCls} ${txtMuted}`}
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
            heading="Entry Archive"
            headingClassName={`text-sm font-semibold ${txtMain}`}
            emptyText="No entries to display yet."
            cardClassName="journal-default-card flex min-h-[164px] flex-col justify-between rounded-2xl p-5 text-start"
            headerRowClassName={`flex items-center justify-between text-xs ${txtMuted}`}
            dateClassName="font-medium tabular-nums"
            metaClassName=""
            titleClassName={`text-base font-semibold ${txtMain}`}
            snippetClassName={`mt-1 line-clamp-3 text-xs leading-6 ${txtMuted}`}
            footerClassName={`text-xs font-medium ${txtAccent}`}
            footerRight="Open entry ›"
            pinnedButtonActiveClassName={`rounded-lg border border-transparent font-medium ${primaryBtn}`}
            pinnedButtonIdleClassName={`rounded-lg border font-medium ${divCls} ${txtMuted}`}
            extraControls={
              <input
                type="search"
                dir="auto"
                value={streamSearch}
                onChange={(e) => onStreamSearchChange(e.target.value)}
                placeholder="Search..."
                className={`bidi-text min-h-11 w-40 rounded-lg border px-3 py-1.5 text-base outline-none sm:text-sm ${inpCls}`}
              />
            }
            onToggleOnlyBookmarked={onToggleOnlyBookmarked}
            onOpenDate={(date) => {
              onSelectDate(date);
              onSelectViewTab("day");
            }}
          />
        ) : (
          <div className="mx-auto max-w-[65ch] space-y-6">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className={`mb-1 text-xs font-medium ${txtMuted}`}>
                  {selectedDateFull}
                </div>
                <input
                  type="text"
                  dir="auto"
                  value={draftTitle}
                  onChange={(e) => onTitleChange(e.target.value)}
                  placeholder="Add a title for today..."
                  className={`bidi-text w-full bg-transparent text-xl font-bold tracking-tight outline-none sm:text-2xl ${txtMain}`}
                />
              </div>

              <button
                type="button"
                onClick={onToggleBookmark}
                className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium ${
                  currentEntry?.bookmarked
                    ? light
                      ? "border-amber-300 bg-amber-50 text-amber-700"
                      : "border-amber-500/40 bg-amber-500/15 text-amber-300"
                    : `${divCls} ${txtMuted}`
                }`}
              >
                <Bookmark
                  className={`h-3.5 w-3.5 ${currentEntry?.bookmarked ? "fill-current" : ""}`}
                />
                <span>{currentEntry?.bookmarked ? "Pinned" : "Pin"}</span>
              </button>
            </div>

            <div className={`flex flex-wrap items-center justify-between gap-2 border-b pb-3 text-xs ${divCls}`}>
              <div className={`inline-flex gap-1 rounded-lg p-1 ${softBg}`}>
                <button
                  type="button"
                  onClick={() => onSetWriteMode("append")}
                  className={`min-h-10 rounded-md px-3 py-1 transition ${
                    writeMode === "append" ? segActive : txtMuted
                  }`}
                >
                  Append
                </button>
                <button
                  type="button"
                  onClick={() => onSetWriteMode("edit")}
                  className={`min-h-10 rounded-md px-3 py-1 transition ${
                    writeMode === "edit" ? segActive : txtMuted
                  }`}
                >
                  Edit
                </button>
                <button
                  type="button"
                  onClick={onRequestRewrite}
                  disabled={!hasContent}
                  className={`min-h-10 rounded-md px-3 py-1 font-medium disabled:opacity-40 ${
                    light
                      ? "text-rose-600 hover:bg-rose-50"
                      : "text-rose-400 hover:bg-rose-500/10"
                  }`}
                >
                  Rewrite
                </button>
              </div>

              <div className="flex items-center gap-2">
                {justSaved && (
                  <span className="text-[11px] font-medium text-emerald-500">Saved</span>
                )}
                <div className={`inline-flex gap-1 rounded-lg p-1 ${softBg}`}>
                  <button
                    type="button"
                    onClick={() => onSetEditorView("write")}
                    className={`inline-flex min-h-10 items-center gap-1 rounded-md px-3 py-1 transition ${
                      editorView === "write" ? segActive : txtMuted
                    }`}
                  >
                    <PenLine className="h-3.5 w-3.5" />
                    Write
                  </button>
                  <button
                    type="button"
                    onClick={() => onSetEditorView("preview")}
                    className={`inline-flex min-h-10 items-center gap-1 rounded-md px-3 py-1 transition ${
                      editorView === "preview" ? segActive : txtMuted
                    }`}
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Preview
                  </button>
                </div>
              </div>
            </div>

            {writeMode === "append" && (
              <div className="space-y-6">
                {currentSections.length > 0 ? (
                  currentSections.map((sec, idx) => (
                    <article
                      key={`${sec.time ?? "body"}-${idx}`}
                      className={`journal-ink-settle space-y-2 ${
                        idx > 0 ? `border-t pt-6 ${divCls}` : ""
                      }`}
                    >
                      {sec.time && (
                        <div className={`text-xs font-medium tabular-nums ${txtMuted}`}>
                          {sec.time}
                        </div>
                      )}
                      <JournalMarkdownPreview content={sec.body} className={readCls} />
                    </article>
                  ))
                ) : (
                  <div className={`py-8 text-center text-sm ${txtMuted}`}>
                    No entries for this day yet. Start writing below.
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
              submitButtonClassName={`min-h-11 rounded-lg px-4 py-2 text-xs font-semibold transition disabled:opacity-45 ${primaryBtn}`}
              saveButtonClassName={`min-h-11 rounded-lg px-4 py-2 text-xs font-semibold transition ${primaryBtn}`}
              editPlaceholder="Write your full entry in Markdown..."
              appendPlaceholder="Write in plain text or Markdown (English / עברית)..."
              previewEmptyPlaceholder="Formatted preview appears here..."
              saveLabel="Save Changes"
              submitLabel="Save Entry"
              onContentChange={onContentChange}
              onAppendTextChange={onAppendTextChange}
              onAppendSubmit={onAppendSubmit}
              onFlushSave={onFlushSave}
            />
          </div>
        )}
      </div>
    </div>
  );
}
