import type { ReactNode } from "react";
import type { JournalEntry } from "../../../lib/journalDb";
import {
  buildEntrySnippet,
  countDiaryNotes,
  formatDayFull,
  formatNoteCount,
} from "../themes/types";

export interface JournalCardDeckProps {
  entries: JournalEntry[];
  onlyBookmarked: boolean;
  heading: string;
  headingClassName: string;
  emptyText: string;
  cardClassName: string;
  headerRowClassName: string;
  dateClassName: string;
  metaClassName: string;
  titleClassName: string;
  snippetClassName: string;
  footerClassName?: string;
  footerLeft?: ReactNode;
  footerRight?: string;
  noteSingular?: string;
  notePlural?: string;
  emptySnippet?: string;
  pinnedButtonActiveClassName: string;
  pinnedButtonIdleClassName: string;
  pinnedLabel?: string;
  extraControls?: ReactNode;
  onToggleOnlyBookmarked: () => void;
  onOpenDate: (date: string) => void;
}

/**
 * Shared Memory Deck archive grid reused across Default, Roselle, Sefirah, and Quill shells.
 */
export function JournalCardDeck({
  entries,
  onlyBookmarked,
  heading,
  headingClassName,
  emptyText,
  cardClassName,
  headerRowClassName,
  dateClassName,
  metaClassName,
  titleClassName,
  snippetClassName,
  footerClassName,
  footerLeft,
  footerRight,
  noteSingular = "note",
  notePlural = "notes",
  emptySnippet = "Empty entry",
  pinnedButtonActiveClassName,
  pinnedButtonIdleClassName,
  pinnedLabel = "★ Pinned",
  extraControls,
  onToggleOnlyBookmarked,
  onOpenDate,
}: JournalCardDeckProps) {
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={headingClassName}>{heading}</span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleOnlyBookmarked}
            className={`min-h-11 px-3 py-1 text-xs ${
              onlyBookmarked
                ? pinnedButtonActiveClassName
                : pinnedButtonIdleClassName
            }`}
          >
            {pinnedLabel}
          </button>
          {extraControls}
        </div>
      </div>

      {entries.length === 0 ? (
        <div className="py-8 text-center text-sm opacity-70">{emptyText}</div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          {entries.map((entry) => {
            const count = countDiaryNotes(entry.content);
            return (
              <button
                key={entry.date}
                type="button"
                onClick={() => onOpenDate(entry.date)}
                className={cardClassName}
              >
                <div className={headerRowClassName}>
                  <span className={dateClassName}>
                    {formatDayFull(entry.date)}
                  </span>
                  <span className={metaClassName}>
                    {entry.bookmarked
                      ? "★ Pinned"
                      : formatNoteCount(count, noteSingular, notePlural)}
                  </span>
                </div>
                <div className="my-3">
                  <div dir="auto" className={`bidi-text ${titleClassName}`}>
                    {entry.title || "Untitled"}
                  </div>
                  <p dir="auto" className={`bidi-text ${snippetClassName}`}>
                    {buildEntrySnippet(entry.content) || emptySnippet}
                  </p>
                </div>
                {footerClassName && (
                  <div className={footerClassName}>
                    {footerLeft}
                    {footerRight && <span>{footerRight}</span>}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
