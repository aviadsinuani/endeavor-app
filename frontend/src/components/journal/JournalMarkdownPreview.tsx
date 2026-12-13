import {
  Component,
  Suspense,
  lazy,
  type ComponentType,
  type LazyExoticComponent,
  type ReactNode,
} from "react";

export interface JournalMarkdownPreviewProps {
  content: string;
  emptyPlaceholder?: string;
  className?: string;
}

type PreviewComponent = LazyExoticComponent<
  ComponentType<JournalMarkdownPreviewProps>
>;

let lazyPreview: PreviewComponent = lazy(
  () => import("./JournalMarkdownPreviewImpl")
);

function resetLazyPreview(): void {
  lazyPreview = lazy(() => import("./JournalMarkdownPreviewImpl"));
}

interface PreviewErrorBoundaryProps {
  resetKey: string;
  fallback: ReactNode;
  children: ReactNode;
}

interface PreviewErrorBoundaryState {
  hasError: boolean;
}

class PreviewChunkErrorBoundary extends Component<
  PreviewErrorBoundaryProps,
  PreviewErrorBoundaryState
> {
  state: PreviewErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): PreviewErrorBoundaryState {
    return { hasError: true };
  }

  componentDidUpdate(prevProps: PreviewErrorBoundaryProps): void {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false });
    }
  }

  componentDidCatch(): void {
    resetLazyPreview();
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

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

  const ActivePreview = lazyPreview;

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
    <PreviewChunkErrorBoundary resetKey={content} fallback={offlineFallback}>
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
    </PreviewChunkErrorBoundary>
  );
}
