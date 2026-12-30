import { Suspense } from "react";
import { MessageSquare } from "lucide-react";
import { createRetryableLazy } from "../../lib/lazyRetry";
import type { ChatTheme } from "../../types";
import { ChunkErrorBoundary } from "../ui/ChunkErrorBoundary";
import type { MessengerArtProps } from "./messengerArt";
import { getMessengerStyle } from "./messengerCatalog";

const lazyMessengerArt = createRetryableLazy<MessengerArtProps>(
  () => import("./messengerArt")
);

interface LibrarianFabProps {
  theme: ChatTheme;
  drawerOpen: boolean;
  pendingCount: number;
  onOpen: () => void;
}

export function LibrarianFab({
  theme,
  drawerOpen,
  pendingCount,
  onOpen,
}: LibrarianFabProps) {
  const styleMeta = getMessengerStyle(theme);
  const MessengerArt = styleMeta.isThemed ? lazyMessengerArt.get() : null;

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Open ${styleMeta.fabText} chat`}
      title={`Open ${styleMeta.fabText}`}
      style={{
        background: styleMeta.fabStyle.background,
        borderColor: styleMeta.fabStyle.borderColor,
        color: styleMeta.fabStyle.color,
        fontFamily: styleMeta.fabStyle.fontFamily,
      }}
      className={`fixed right-3.5 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-30 inline-flex min-h-[50px] items-center gap-2.5 rounded-full border py-2 pe-4 ps-3 text-xs font-medium shadow-[0_14px_36px_rgba(0,0,0,0.58)] transition-all duration-200 hover:-translate-y-0.5 lg:right-5 lg:bottom-5 ${
        drawerOpen
          ? "pointer-events-none scale-90 opacity-0"
          : "pointer-events-auto scale-100 opacity-100"
      }`}
    >
      <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center">
        {MessengerArt ? (
          <ChunkErrorBoundary
            resetKey={`fab-${theme}`}
            fallback={<MessageSquare className="h-5 w-5" />}
            onError={() => lazyMessengerArt.reset()}
          >
            <Suspense fallback={<MessageSquare className="h-5 w-5" />}>
              <MessengerArt theme={theme} variant="fab" />
            </Suspense>
          </ChunkErrorBoundary>
        ) : (
          <MessageSquare className="h-5 w-5" />
        )}
      </span>

      <span className="whitespace-nowrap">{styleMeta.fabText}</span>

      {pendingCount > 0 && (
        <span
          aria-label={`${pendingCount} pending actions`}
          className="inline-flex h-[19px] min-w-[19px] items-center justify-center rounded-full bg-[#c43644] px-1.5 font-sans text-[10.5px] font-bold text-[#fff5f2] tabular-nums"
        >
          {pendingCount}
        </span>
      )}
    </button>
  );
}
