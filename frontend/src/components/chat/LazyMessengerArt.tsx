import { Suspense, type ReactNode } from "react";
import { createRetryableLazy } from "../../lib/lazyRetry";
import type { ChatTheme } from "../../types";
import { ChunkErrorBoundary } from "../ui/ChunkErrorBoundary";
import type { MessengerArtProps } from "./messengerArt";

const lazyMessengerArt = createRetryableLazy<MessengerArtProps>(
  () => import("./messengerArt")
);

export interface LazyMessengerArtProps {
  theme: ChatTheme;
  variant: MessengerArtProps["variant"];
  fallback?: ReactNode;
  resetKey?: string;
}

export function LazyMessengerArt({
  theme,
  variant,
  fallback = null,
  resetKey,
}: LazyMessengerArtProps) {
  const MessengerArt = lazyMessengerArt.get();

  return (
    <ChunkErrorBoundary
      resetKey={resetKey ?? `${variant}-${theme}`}
      fallback={fallback}
      onError={() => lazyMessengerArt.reset()}
    >
      <Suspense fallback={fallback}>
        <MessengerArt theme={theme} variant={variant} />
      </Suspense>
    </ChunkErrorBoundary>
  );
}
