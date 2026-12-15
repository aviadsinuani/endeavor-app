import { useEffect, useMemo, useRef, type RefObject } from "react";
import { Plus } from "lucide-react";
import type { JournalEntry } from "../../../lib/journalDb";
import { JournalMarkdownPreview } from "../JournalMarkdownPreview";
import {
  formatDayFull,
  sortEntriesChronologically,
  splitEntrySections,
} from "../themes/types";

/**
 * Auto-scrolls a chronological Scroll All stream to the bottom when entering
 * the view (and once initial entries arrive) while streamSearch is empty.
 * Never jumps scroll position while the user is typing in Search.
 */
export function useAutoScrollStreamBottom(
  bottomRef: RefObject<HTMLDivElement | null>,
  entryCount: number,
  streamSearch: string
): void {
  const hasScrolledRef = useRef(false);
  const lastCountRef = useRef(0);

  useEffect(() => {
    if (entryCount === 0) {
      hasScrolledRef.current = false;
      lastCountRef.current = 0;
      return;
    }
    if (streamSearch.trim().length > 0) return;

    const shouldScroll = !hasScrolledRef.current || lastCountRef.current === 0;
    if (!shouldScroll) return;

    hasScrolledRef.current = true;
    lastCountRef.current = entryCount;

    const rafId = window.requestAnimationFrame(() => {
      bottomRef.current?.scrollIntoView({ behavior: "auto", block: "end" });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [bottomRef, entryCount, streamSearch]);
}

export interface JournalStreamListProps {
  entries: JournalEntry[];
  streamSearch: string;
  onlyBookmarked: boolean;
  readClassName: string;
  heading: string;
  subheading?: string;
  emptyText: string;
  openLabel: string;
  pinnedLabel?: string;
  searchPlaceholder?: string;
  headingClassName: string;
  dateClassName: string;
  titleClassName: string;
  mutedClassName: string;
  openButtonClassName: string;
  dividerClassName: string;
  articleDividerClassName?: string;
  sectionListClassName?: string;
  inputClassName: string;
  pinnedButtonActiveClassName: string;
  pinnedButtonIdleClassName: string;
  writeTodayButtonClassName?: string;
  inlineTimestamp?: boolean;
  onStreamSearchChange: (q: string) => void;
  onToggleOnlyBookmarked: () => void;
  onOpenDate: (date: string) => void;
  onWriteToday: () => void;
}

/**
 * Shared Scroll All continuous reading view reused across theme shells.
 * Displays entries in ascending chronological order (oldest at top -> newest at bottom).
 */
export function JournalStreamList({
  entries,
  streamSearch,
  onlyBookmarked,
  readClassName,
  heading,
  subheading,
  emptyText,
  openLabel,
  pinnedLabel = "★ Pinned",
  searchPlaceholder = "Search...",
  headingClassName,
  dateClassName,
  titleClassName,
  mutedClassName,
  openButtonClassName,
  dividerClassName,
  articleDividerClassName,
  sectionListClassName = "space-y-3",
  inputClassName,
  pinnedButtonActiveClassName,
  pinnedButtonIdleClassName,
  writeTodayButtonClassName,
  inlineTimestamp = false,
  onStreamSearchChange,
  onToggleOnlyBookmarked,
  onOpenDate,
  onWriteToday,
}: JournalStreamListProps) {
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const chronologicalEntries = useMemo(
    () => sortEntriesChronologically(entries),
    [entries]
  );

  useAutoScrollStreamBottom(
    bottomRef,
    chronologicalEntries.length,
    streamSearch
  );

  return (
    <div className="mx-auto max-w-[65ch] space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className={headingClassName}>{heading}</h3>
          {subheading && <p className={`text-xs ${mutedClassName}`}>{subheading}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onToggleOnlyBookmarked}
            className={`min-h-11 px-3 py-1.5 text-xs ${
              onlyBookmarked
                ? pinnedButtonActiveClassName
                : pinnedButtonIdleClassName
            }`}
          >
            {pinnedLabel}
          </button>
          <input
            type="search"
            dir="auto"
            value={streamSearch}
            onChange={(e) => onStreamSearchChange(e.target.value)}
            placeholder={searchPlaceholder}
            className={`bidi-text min-h-11 w-44 px-3 py-1.5 text-base outline-none sm:text-sm ${inputClassName}`}
          />
        </div>
      </div>

      {chronologicalEntries.length === 0 ? (
        <div className={`py-8 text-center text-sm ${mutedClassName}`}>
          {emptyText}
        </div>
      ) : (
        <div className="space-y-7">
          {chronologicalEntries.map((entry, idx) => (
            <article
              key={entry.date}
              className={`space-y-3 ${
                idx > 0
                  ? articleDividerClassName ?? `border-t pt-6 ${dividerClassName}`
                  : ""
              }`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <div className="min-w-0">
                  <div className={dateClassName}>
                    {formatDayFull(entry.date)}
                    {entry.bookmarked ? " · ★ Pinned" : ""}
                  </div>
                  {entry.title && (
                    <h4 dir="auto" className={`bidi-text ${titleClassName}`}>
                      {entry.title}
                    </h4>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onOpenDate(entry.date)}
                  className={`min-h-11 shrink-0 px-2 text-xs hover:underline ${openButtonClassName}`}
                >
                  {openLabel}
                </button>
              </div>

              <div className={sectionListClassName}>
                {splitEntrySections(entry.content).map((sec, sIdx) =>
                  inlineTimestamp ? (
                    <div key={sIdx} className="flex gap-3 text-sm">
                      {sec.time && (
                        <span
                          className={`shrink-0 pt-1 font-typewriter text-xs tabular-nums ${mutedClassName}`}
                        >
                          {sec.time}
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        <JournalMarkdownPreview
                          content={sec.body}
                          className={readClassName}
                        />
                      </div>
                    </div>
                  ) : (
                    <div key={sIdx} className="space-y-1">
                      {sec.time && (
                        <div className={`text-xs tabular-nums ${mutedClassName}`}>
                          {sec.time}
                        </div>
                      )}
                      <JournalMarkdownPreview
                        content={sec.body}
                        className={readClassName}
                      />
                    </div>
                  )
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      <div
        ref={bottomRef}
        className={`flex justify-end border-t pt-5 ${dividerClassName}`}
      >
        <button
          type="button"
          onClick={onWriteToday}
          className={
            writeTodayButtonClassName ??
            `inline-flex min-h-11 items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition ${pinnedButtonActiveClassName}`
          }
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Write Today</span>
        </button>
      </div>
    </div>
  );
}
