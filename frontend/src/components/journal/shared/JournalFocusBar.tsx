import { Minimize2 } from "lucide-react";

interface JournalFocusBarProps {
  label: string;
  containerClassName: string;
  appearanceButtonClassName: string;
  exitButtonClassName: string;
  onOpenAppearance: () => void;
  onExitFocus: () => void;
}

export function JournalFocusBar({
  label,
  containerClassName,
  appearanceButtonClassName,
  exitButtonClassName,
  onOpenAppearance,
  onExitFocus,
}: JournalFocusBarProps) {
  return (
    <div className={containerClassName}>
      <span>{label}</span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onOpenAppearance}
          className={appearanceButtonClassName}
        >
          Aa / Style
        </button>
        <button
          type="button"
          onClick={onExitFocus}
          className={exitButtonClassName}
        >
          <Minimize2 className="h-3.5 w-3.5" />
          Exit Focus
        </button>
      </div>
    </div>
  );
}
