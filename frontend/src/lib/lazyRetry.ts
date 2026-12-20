import { lazy, type ComponentType, type LazyExoticComponent } from "react";

export interface RetryableLazy<P> {
  get: () => LazyExoticComponent<ComponentType<P>>;
  reset: () => void;
}

/**
 * Wraps `React.lazy` with a `reset()` handle so a failed dynamic import
 * (e.g. while offline) can be retried cleanly once connectivity returns.
 */
export function createRetryableLazy<P>(
  loader: () => Promise<{ default: ComponentType<P> }>
): RetryableLazy<P> {
  let current = lazy(loader);
  return {
    get: () => current,
    reset: () => {
      current = lazy(loader);
    },
  };
}
