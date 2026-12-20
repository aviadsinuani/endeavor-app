import "../../../styles/theme-nighthawk.css";
import { Download, Maximize2, Moon, Sun } from "lucide-react";
import { JournalMarkdownPreview } from "../JournalMarkdownPreview";
import { JournalDayStrip } from "../shared/JournalDayStrip";
import { JournalEditorPane } from "../shared/JournalEditorPane";
import { JournalFocusBar } from "../shared/JournalFocusBar";
import { JournalStreamList } from "../shared/JournalStreamList";
import {
  buildEntrySnippet,
  countDiaryNotes,
  formatNoteCount,
  getReadingClasses,
  type JournalShellProps,
} from "./types";

export default function NighthawkShell(props: JournalShellProps) {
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
    justSynced,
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

  const noir = prefs.mode === "dark";
  const readCls = getReadingClasses(prefs);
  const isConnected = isStorageConnected;
  const hasContent = Boolean(currentEntry?.content.trim() || draftContent.trim());
  const diarySections = currentSections.filter((sec) => !sec.isActivityLog);
  const activityLogSection = currentSections.find((sec) => sec.isActivityLog);

  const txtMain = noir ? "text-[#ece7dc]" : "text-[#1e1914]";
  const txtMuted = noir ? "text-[#96a0b3]" : "text-[#635647]";
  const divCls = noir ? "border-white/12" : "border-[#d8cebc]";
  const inpCls = noir
    ? "bg-[#0d1018] border-white/15 text-[#ece7dc] placeholder-[#6c7587]"
    : "bg-[#fffdf8] border-[#cfc4ae] text-[#1e1914] placeholder-[#8b7f6e]";

  return (
    <div
      data-journal-theme="nighthawk"
      data-journal-mode={prefs.mode}
      className="journal-shell nighthawk-drawer space-y-2.5"
    >
      {focusMode ? (
        <JournalFocusBar
          label={`Focus Mode · Case ${selectedDate}`}
          containerClassName="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-ink-silver"
          appearanceButtonClassName="min-h-11 rounded-lg border border-white/15 bg-fog-abyss/80 px-3 py-1.5 font-serif text-ink-parchment"
          exitButtonClassName="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-white/15 bg-fog-abyss/80 px-3 py-1.5 text-ink-parchment"
          onOpenAppearance={onOpenAppearance}
          onExitFocus={onToggleFocus}
        />
      ) : (
        <div className="space-y-2.5 px-1">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="nighthawk-brass-plate">
              <div className="nighthawk-brass-card font-typewriter text-[11px] sm:text-xs">
                NIGHTHAWK ARCHIVE · DRAWER 12
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={onToggleMode}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-white/15 bg-[#121620] px-2.5 py-1.5 text-[#d5c5a5]"
              >
                {noir ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
                <span className="hidden sm:inline">
                  {noir ? "Manila Day" : "Noir Slate"}
                </span>
              </button>
              <button
                type="button"
                onClick={onOpenAppearance}
                className="min-h-11 rounded-lg border border-white/15 bg-[#121620] px-3 py-1.5 font-serif text-[#d5c5a5]"
              >
                Aa / Style
              </button>
              <button
                type="button"
                onClick={onToggleFocus}
                className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-white/15 bg-[#121620] px-2.5 py-1.5 text-ink-silver"
                title="Focus Mode"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Focus</span>
              </button>
              <button
                type="button"
                onClick={onDownload}
                disabled={!hasContent}
                aria-label="Download Markdown"
                className="flex h-11 w-11 items-center justify-center rounded-lg border border-white/15 bg-[#121620] text-[#d5c5a5] disabled:opacity-40"
              >
                <Download className="h-4 w-4" />
              </button>
            </div>
          </div>

          {syncBannerSlot}

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <JournalDayStrip
              selectedDate={selectedDate}
              todayDate={todayDate}
              dateButtonLabel={selectedDate}
              todayLabel="TODAY"
              containerClassName="flex items-center gap-1"
              stepButtonClassName="flex h-11 w-10 items-center justify-center rounded-lg border border-white/15 bg-[#0b0e15] text-ink-silver"
              calendarButtonClassName="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-white/15 bg-[#0b0e15] px-3 font-typewriter text-[#d5c5a5]"
              calendarIconClassName="h-3.5 w-3.5"
              todayButtonClassName="min-h-11 rounded-lg border border-white/15 bg-[#0b0e15] px-2.5 font-typewriter text-astral-gold"
              onStepDate={onStepDate}
              onToggleDatePicker={onToggleDatePicker}
              onJumpToday={() => {
                onSelectDate(todayDate);
                onSelectViewTab("day");
              }}
            />

            <div className="inline-flex rounded-lg border border-white/15 bg-[#0b0e15] p-0.5">
              <button
                type="button"
                onClick={() => onSelectViewTab("day")}
                className={`min-h-10 rounded px-3 py-1 transition ${
                  viewTab === "day"
                    ? "bg-spirit-sage/25 font-semibold text-ink-parchment"
                    : "text-ink-silver"
                }`}
              >
                Cabinet
              </button>
              <button
                type="button"
                onClick={() => onSelectViewTab("stream")}
                className={`min-h-10 rounded px-3 py-1 transition ${
                  viewTab === "stream"
                    ? "bg-spirit-sage/25 font-semibold text-ink-parchment"
                    : "text-ink-silver"
                }`}
              >
                All Files
              </button>
              <button
                type="button"
                onClick={() => onSelectViewTab("deck")}
                className={`min-h-10 rounded px-3 py-1 transition ${
                  viewTab === "deck"
                    ? "bg-astral-gold/25 font-semibold text-ink-parchment"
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

      {viewTab === "deck" ? (
        <div className="nighthawk-corkboard relative overflow-hidden rounded-xl p-4 sm:p-6">
          <div className="relative z-10 mb-4 flex flex-wrap items-center justify-between gap-2">
            <span className="rounded border border-astral-gold/40 bg-[#1c130c]/85 px-3 py-1 font-typewriter text-xs font-bold uppercase tracking-widest text-[#f3e6cc]">
              NIGHTHAWK MEMORY DECK · CORKBOARD
            </span>
            <button
              type="button"
              onClick={onToggleOnlyBookmarked}
              className={`min-h-11 rounded border bg-[#1c130c]/85 px-3 py-1 font-typewriter text-xs ${
                onlyBookmarked
                  ? "border-crimson-flare text-[#ff6b72]"
                  : "border-astral-gold/35 text-[#d9c8a8]"
              }`}
            >
              ★ PINNED ONLY
            </button>
          </div>

          <svg
            viewBox="0 0 600 220"
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 hidden h-full w-full opacity-55 sm:block"
          >
            <path
              d="M160 70 L430 95 L180 185 L440 175"
              stroke="#c92a35"
              strokeWidth="1.8"
              fill="none"
            />
          </svg>

          {filteredEntries.length === 0 ? (
            <div className="relative z-10 py-10 text-center font-typewriter text-xs text-[#e5d5b7]">
              [ NO CASE FILES PINNED TO THE BOARD YET ]
            </div>
          ) : (
            <div className="relative z-10 grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5">
              {filteredEntries.map((entry, idx) => {
                const count = countDiaryNotes(entry.content);
                return (
                  <button
                    key={entry.date}
                    type="button"
                    onClick={() => {
                      onSelectDate(entry.date);
                      onSelectViewTab("day");
                    }}
                    style={{
                      transform: `rotate(${idx % 2 === 0 ? "-0.7deg" : "0.6deg"})`,
                    }}
                    className="relative rounded-xs border border-[#cfc4ae] bg-[#faf6ec] p-4 pt-5 text-start text-[#1f1a15] shadow-xl transition hover:scale-[1.02]"
                  >
                    <div className="nighthawk-pushpin absolute -top-1.5 left-1/2 -translate-x-1/2" />
                    <div className="flex justify-between border-b border-[#dfd5c2] pb-1.5 font-typewriter text-[11px] text-[#736553]">
                      <span>FILE {entry.date}</span>
                      <span>
                        {entry.bookmarked
                          ? "★ PRIORITY"
                          : formatNoteCount(count, "NOTE", "NOTES")}
                      </span>
                    </div>
                    <div
                      dir="auto"
                      className="bidi-text font-mystic mt-2 text-sm font-bold text-[#1f1a15]"
                    >
                      {entry.title || "Untitled Case"}
                    </div>
                    <p
                      dir="auto"
                      className="bidi-text mt-1.5 line-clamp-3 text-xs leading-5 text-[#4f4538]"
                    >
                      {buildEntrySnippet(entry.content) || "Empty case file"}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : viewTab === "stream" ? (
        <div className={noir ? "nighthawk-folder-dark" : "nighthawk-folder-light"}>
          <div
            className={`${
              noir ? "nighthawk-report-dark" : "nighthawk-report-light"
            } p-4 sm:p-7`}
          >
            <JournalStreamList
              entries={filteredEntries}
              streamSearch={streamSearch}
              onlyBookmarked={onlyBookmarked}
              readClassName={readCls}
              heading="COMPLETE CASE ARCHIVE"
              emptyText="[ NO MATCHING CASE FILES ]"
              openLabel="PULL FILE ›"
              pinnedLabel="★ PINNED"
              searchPlaceholder="Search files..."
              headingClassName="font-typewriter text-sm font-bold uppercase"
              dateClassName={`font-typewriter text-xs font-bold ${
                noir ? "text-spirit-sage" : "text-[#8f141e]"
              }`}
              titleClassName={`font-mystic text-base font-bold ${txtMain}`}
              mutedClassName={txtMuted}
              openButtonClassName={`font-typewriter ${
                noir ? "text-spirit-sage" : "text-[#8f141e]"
              }`}
              dividerClassName={divCls}
              articleDividerClassName={`border-t border-dashed pt-5 ${divCls}`}
              inputClassName={`rounded border ${inpCls}`}
              pinnedButtonActiveClassName="rounded border border-transparent bg-crimson-star font-typewriter text-white"
              pinnedButtonIdleClassName={`rounded border font-typewriter ${divCls} ${txtMuted}`}
              inlineTimestamp
              onStreamSearchChange={onStreamSearchChange}
              onToggleOnlyBookmarked={onToggleOnlyBookmarked}
              onOpenDate={(date) => {
                onSelectDate(date);
                onSelectViewTab("day");
              }}
              onWriteToday={onWriteToday}
            />
          </div>
        </div>
      ) : (
        <div>
          {!focusMode && (
            <div className="flex items-end gap-1 overflow-x-auto px-1 pt-1">
              {recentDays.map((day) => {
                const active = day.date === selectedDate;
                const tabCls = noir
                  ? active
                    ? "nighthawk-tab-active-dark"
                    : "nighthawk-tab-back-dark"
                  : active
                    ? "nighthawk-tab-active-light"
                    : "nighthawk-tab-back-light";
                return (
                  <button
                    key={day.date}
                    type="button"
                    onClick={() => onSelectDate(day.date)}
                    className={`nighthawk-tab ${tabCls} flex min-h-11 shrink-0 items-center gap-1.5 px-3 py-2 font-typewriter text-xs font-bold`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        active
                          ? "bg-crimson-star"
                          : day.hasEntry
                            ? "bg-[#2e7d57]"
                            : "bg-black/25"
                      }`}
                    />
                    <span className="tabular-nums">{day.shortLabel}</span>
                    {day.bookmarked && <span className="text-crimson-star">★</span>}
                  </button>
                );
              })}
            </div>
          )}

          <div className={noir ? "nighthawk-folder-dark" : "nighthawk-folder-light"}>
            <div
              className={`${
                noir ? "nighthawk-report-dark" : "nighthawk-report-light"
              } space-y-5 p-4 sm:p-7`}
            >
              <button
                type="button"
                onClick={onToggleBookmark}
                aria-label={currentEntry?.bookmarked ? "Unpin priority tab" : "Pin priority tab"}
                className="journal-silk-ribbon"
                style={{
                  height: currentEntry?.bookmarked ? "42px" : "22px",
                  background: currentEntry?.bookmarked
                    ? "linear-gradient(180deg, #c92a35, #7d111a)"
                    : "linear-gradient(180deg, rgba(185,28,43,0.45), rgba(110,16,24,0.35))",
                }}
              />

              <div
                className={`flex flex-wrap items-start justify-between gap-3 border-b-2 pb-3.5 ${divCls}`}
              >
                <div className="space-y-1 font-typewriter text-xs">
                  <div
                    className={`font-bold uppercase tracking-widest ${
                      noir ? "text-spirit-sage" : "text-[#3a2f24]"
                    }`}
                  >
                    BLACKTHORN SECURITY CO. // DAILY REPORT
                  </div>
                  <div className={txtMuted}>
                    DATE: <strong className={txtMain}>{selectedDateFull}</strong> ·
                    FILE: <strong className={txtMain}>{selectedDate}.md</strong>
                  </div>
                </div>

                {isConnected && (
                  <button
                    type="button"
                    onClick={onSync}
                    disabled={syncing}
                    className={`${justSynced ? "journal-stamp-anim" : ""} me-8 min-h-10 rounded-xs px-3 py-1 font-typewriter text-xs font-extrabold uppercase tracking-widest ${
                      syncing || initialSyncing
                        ? "nighthawk-stamp-red"
                        : dirtyCount === 0
                          ? noir
                            ? "nighthawk-stamp-green-dark"
                            : "nighthawk-stamp-green"
                          : "nighthawk-stamp-red"
                    }`}
                  >
                    {syncing || initialSyncing
                      ? "STAMPING..."
                      : dirtyCount === 0
                        ? `SEALED · ${prefs.storage_provider === "github" ? "GITHUB" : "DRIVE"}`
                        : `SYNC (${dirtyCount})`}
                  </button>
                )}
              </div>

              <div className="mx-auto max-w-[65ch] space-y-5">
                <div className={`flex items-center gap-2 border-b pb-2 ${divCls}`}>
                  <span
                    className={`shrink-0 font-typewriter text-xs font-bold ${txtMuted}`}
                  >
                    SUBJECT:
                  </span>
                  <input
                    type="text"
                    dir="auto"
                    value={draftTitle}
                    onChange={(e) => onTitleChange(e.target.value)}
                    placeholder="Enter file subject..."
                    className={`bidi-text font-mystic flex-1 bg-transparent text-lg font-bold outline-none ${txtMain}`}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 font-typewriter text-xs">
                  <div className="inline-flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => onSetWriteMode("append")}
                      className={`min-h-10 rounded border px-2.5 py-1 ${
                        writeMode === "append"
                          ? noir
                            ? "border-spirit-sage bg-spirit-sage/25 text-white"
                            : "border-[#241e18] bg-[#241e18] text-[#faf7f0]"
                          : `${divCls} ${txtMuted}`
                      }`}
                    >
                      APPEND
                    </button>
                    <button
                      type="button"
                      onClick={() => onSetWriteMode("edit")}
                      className={`min-h-10 rounded border px-2.5 py-1 ${
                        writeMode === "edit"
                          ? noir
                            ? "border-spirit-sage bg-spirit-sage/25 text-white"
                            : "border-[#241e18] bg-[#241e18] text-[#faf7f0]"
                          : `${divCls} ${txtMuted}`
                      }`}
                    >
                      EDIT
                    </button>
                    <button
                      type="button"
                      onClick={onRequestRewrite}
                      disabled={!hasContent}
                      className="min-h-10 rounded border border-crimson-star/45 px-2.5 py-1 text-crimson-star disabled:opacity-40"
                    >
                      REDACT
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    {justSaved && (
                      <span className="text-[11px] text-spirit-sage">[SAVED]</span>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        onSetEditorView(editorView === "write" ? "preview" : "write")
                      }
                      className={`min-h-10 px-2 underline ${txtMuted}`}
                    >
                      [{editorView === "write" ? "PREVIEW" : "RAW"}]
                    </button>
                  </div>
                </div>

                {writeMode === "append" && (
                  <div className="space-y-4">
                    {diarySections.length > 0 ? (
                      diarySections.map((sec, idx) => (
                        <article
                          key={`${sec.time ?? "body"}-${idx}`}
                          className="journal-ink-settle flex items-start gap-3.5"
                        >
                          {sec.time && (
                            <div
                              className={`w-16 shrink-0 border-e-2 border-crimson-star/55 pe-2.5 pt-1 font-typewriter text-xs font-bold tabular-nums ${
                                noir ? "text-spirit-sage" : "text-[#8f141e]"
                              }`}
                            >
                              {sec.time}
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <JournalMarkdownPreview content={sec.body} className={readCls} />
                          </div>
                        </article>
                      ))
                    ) : (
                      <div className={`py-5 text-center font-typewriter text-xs ${txtMuted}`}>
                        {initialSyncing
                          ? `[ SYNCING ARCHIVE FROM ${storageProviderLabel.toUpperCase()}... ]`
                          : "[ FOLDER EMPTY — RECORD FIRST OBSERVATION BELOW ]"}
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
                  lightToolbar={!noir}
                  readClassName={readCls}
                  dividerClassName={`border-dashed ${divCls}`}
                  mutedClassName={`font-typewriter ${txtMuted}`}
                  editTextareaClassName={`bidi-text min-h-[260px] w-full resize-y rounded border p-3.5 font-typewriter text-base outline-none sm:text-sm ${inpCls}`}
                  appendTextareaClassName={`bidi-text w-full resize-y rounded border px-3.5 py-2.5 text-base outline-none sm:text-sm ${readCls} ${inpCls}`}
                  previewBoxClassName={`min-h-[110px] rounded border p-3.5 ${divCls}`}
                  submitButtonClassName="crimson-btn min-h-11 rounded px-4 py-2 font-typewriter text-xs font-bold tracking-wider"
                  saveButtonClassName="crimson-btn min-h-11 rounded px-4 py-2 font-typewriter text-xs font-bold"
                  editPlaceholder="Edit full case report..."
                  appendPlaceholder="Type field observation (Markdown + English/עברית)..."
                  previewEmptyPlaceholder="[ NO DRAFT ENTERED ]"
                  saveLabel="SAVE FILE"
                  submitLabel="+ FILE ENTRY"
                  footerMetaText={`${wordCount} words filed`}
                  onContentChange={onContentChange}
                  onAppendTextChange={onAppendTextChange}
                  onAppendSubmit={onAppendSubmit}
                  onFlushSave={onFlushSave}
                />

                {writeMode === "append" && activityLogSection && (
                  <article
                    className={`journal-ink-settle border-t border-dashed pt-4 ${divCls}`}
                  >
                    <JournalMarkdownPreview
                      content={activityLogSection.body}
                      className={readCls}
                    />
                  </article>
                )}

                {dayActivitySlot}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
