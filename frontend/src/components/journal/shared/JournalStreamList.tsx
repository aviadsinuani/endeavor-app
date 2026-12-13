import type { JournalEntry } from "../../../lib/journalDb";
import { JournalMarkdownPreview } from "../JournalMarkdownPreview";
import { formatDayFull, splitEntrySections } from "../themes/types";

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
  inlineTimestamp?: boolean;
  onStreamSearchChange: (q: string) => void;
  onToggleOnlyBookmarked: () => void;
  onOpenDate: (date: string) => void;
}

/**
 * Shared Scroll All continuous reading view reused across theme shells.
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
  inlineTimestamp = false,
  onStreamSearchChange,
  onToggleOnlyBookmarked,
  onOpenDate,
}: JournalStreamListProps) {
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

      {entries.length === 0 ? (
        <div className={`py-8 text-center text-sm ${mutedClassName}`}>
          {emptyText}
        </div>
      ) : (
        <div className="space-y-7">
          {entries.map((entry, idx) => (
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
    </div>
  );
}
