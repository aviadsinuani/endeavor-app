import { BookOpen, Moon, Network, RefreshCw, Sun } from "lucide-react";
import type { WikiViewMode } from "./themes/types";

interface WikiHeaderActionsProps {
  viewMode: WikiViewMode;
  syncing: boolean;
  readerLabel?: string;
  graphLabel?: string;
  segmentWrapClassName: string;
  segmentActiveClassName: string;
  segmentIdleClassName: string;
  iconButtonClassName: string;
  styleButtonClassName: string;
  showModeToggle?: boolean;
  isLightSurface?: boolean;
  modeToggleLabel?: string;
  modeToggleTitle?: string;
  onSelectViewMode: (mode: WikiViewMode) => void;
  onSync: () => void;
  onToggleMode?: () => void;
  onOpenAppearance: () => void;
}

/**
 * Shared `Reader | Graph View` toggle, Sync button, optional Light/Dark toggle,
 * and `Aa / Style` picker button reused across all 6 Wiki theme shells.
 */
export function WikiHeaderActions({
  viewMode,
  syncing,
  readerLabel = "Reader",
  graphLabel = "Graph View",
  segmentWrapClassName,
  segmentActiveClassName,
  segmentIdleClassName,
  iconButtonClassName,
  styleButtonClassName,
  showModeToggle = false,
  isLightSurface = false,
  modeToggleLabel = "Toggle light or dark surface",
  modeToggleTitle,
  onSelectViewMode,
  onSync,
  onToggleMode,
  onOpenAppearance,
}: WikiHeaderActionsProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className={`inline-flex rounded-xl p-1 text-xs ${segmentWrapClassName}`}>
        <button
          type="button"
          onClick={() => onSelectViewMode("reader")}
          className={`inline-flex min-h-10 items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
            viewMode === "reader"
              ? segmentActiveClassName
              : segmentIdleClassName
          }`}
        >
          <BookOpen className="h-3.5 w-3.5" />
          {readerLabel}
        </button>
        <button
          type="button"
          onClick={() => onSelectViewMode("graph")}
          className={`inline-flex min-h-10 items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
            viewMode === "graph"
              ? segmentActiveClassName
              : segmentIdleClassName
          }`}
        >
          <Network className="h-3.5 w-3.5" />
          {graphLabel}
        </button>
      </div>

      <button
        type="button"
        onClick={onSync}
        disabled={syncing}
        aria-label="Sync Wiki Vault"
        className={`inline-flex h-11 w-11 items-center justify-center rounded-xl transition ${iconButtonClassName}`}
      >
        <RefreshCw className={`h-4 w-4 ${syncing ? "animate-spin" : ""}`} />
      </button>

      {showModeToggle && onToggleMode && (
        <button
          type="button"
          onClick={onToggleMode}
          aria-label={modeToggleLabel}
          title={modeToggleTitle}
          className={`inline-flex h-11 w-11 items-center justify-center rounded-xl transition ${iconButtonClassName}`}
        >
          {isLightSurface ? (
            <Moon className="h-4 w-4" />
          ) : (
            <Sun className="h-4 w-4" />
          )}
        </button>
      )}

      <button
        type="button"
        onClick={onOpenAppearance}
        className={`min-h-11 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${styleButtonClassName}`}
      >
        Aa / Style
      </button>
    </div>
  );
}
