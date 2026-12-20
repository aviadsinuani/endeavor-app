import { Suspense } from "react";
import { createRetryableLazy } from "../../lib/lazyRetry";
import { ChunkErrorBoundary } from "../ui/ChunkErrorBoundary";

export interface JournalMarkdownPreviewProps {
  content: string;
  emptyPlaceholder?: string;
  className?: string;
  hideFrontmatter?: boolean;
  onWikiLinkClick?: (target: string) => void;
  wikiLinkClassName?: string;
  journalLinkClassName?: string;
}

const lazyPreview = createRetryableLazy<JournalMarkdownPreviewProps>(
  () => import("./JournalMarkdownPreviewImpl")
);

/**
 * Lightweight lazy wrapper around the full Markdown + KaTeX + Highlight engine.
 * Short-circuits empty content without fetching the preview chunk, and catches
 * offline chunk-load failures locally (falling back to readable plain text
 * without bubbling up to the theme shell error boundary).
 */
export function JournalMarkdownPreview(props: JournalMarkdownPreviewProps) {
  const {
    content,
    emptyPlaceholder = "Nothing written for this day yet.",
    className = "",
  } = props;

  if (!content.trim()) {
    return (
      <div className="py-6 text-center text-sm italic opacity-65">
        {emptyPlaceholder}
      </div>
    );
  }

  const ActivePreview = lazyPreview.get();

  const offlineFallback = (
    <div className="space-y-2">
      <div
        dir="auto"
        className={`bidi-text whitespace-pre-wrap ${className}`.trim()}
      >
        {content}
      </div>
      <div className="text-[11px] italic opacity-60">
        Plain text fallback — connect online once to enable rich Markdown preview.
      </div>
    </div>
  );

  return (
    <ChunkErrorBoundary
      resetKey={content}
      onError={() => lazyPreview.reset()}
      fallback={offlineFallback}
    >
      <Suspense
        fallback={
          <div
            dir="auto"
            className={`bidi-text whitespace-pre-wrap opacity-80 ${className}`.trim()}
          >
            {content}
          </div>
        }
      >
        <ActivePreview {...props} />
      </Suspense>
    </ChunkErrorBoundary>
  );
}
