import type { ReactNode } from "react";
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import type { JournalDayStripItem } from "../themes/types";

interface JournalDayStripProps {
  selectedDate: string;
  todayDate: string;
  recentDays?: JournalDayStripItem[];
  renderDay?: (day: JournalDayStripItem) => ReactNode;
  trackClassName?: string;
  trackOverlay?: ReactNode;
  dateButtonLabel?: string;
  todayLabel?: string;
  containerClassName?: string;
  stepButtonClassName: string;
  stepIconClassName?: string;
  calendarButtonClassName: string;
  calendarIconClassName?: string;
  calendarAriaLabel?: string;
  calendarTitle?: string;
  todayButtonClassName: string;
  onStepDate: (delta: -1 | 1) => void;
  onToggleDatePicker: () => void;
  onJumpToday: () => void;
}

export function JournalDayStrip({
  selectedDate,
  todayDate,
  recentDays,
  renderDay,
  trackClassName = "flex flex-1 items-center justify-between gap-1 overflow-x-auto pb-0.5",
  trackOverlay,
  dateButtonLabel,
  todayLabel = "Today",
  containerClassName = "flex items-center gap-1.5",
  stepButtonClassName,
  stepIconClassName = "h-4 w-4",
  calendarButtonClassName,
  calendarIconClassName = "h-4 w-4",
  calendarAriaLabel = "Open calendar date picker",
  calendarTitle,
  todayButtonClassName,
  onStepDate,
  onToggleDatePicker,
  onJumpToday,
}: JournalDayStripProps) {
  const showToday = selectedDate !== todayDate;
  const isCompactStepper = !renderDay;

  return (
    <div className={containerClassName}>
      <button
        type="button"
        onClick={() => onStepDate(-1)}
        aria-label="Previous day"
        className={stepButtonClassName}
      >
        <ChevronLeft className={stepIconClassName} />
      </button>

      {isCompactStepper ? (
        <button
          type="button"
          onClick={onToggleDatePicker}
          aria-label={calendarAriaLabel}
          title={calendarTitle}
          className={calendarButtonClassName}
        >
          <CalendarIcon className={calendarIconClassName} />
          {dateButtonLabel && (
            <span className="tabular-nums">{dateButtonLabel}</span>
          )}
        </button>
      ) : (
        <div className={trackClassName}>
          {trackOverlay}
          {(recentDays ?? []).map((day) => renderDay(day))}
        </div>
      )}

      <button
        type="button"
        onClick={() => onStepDate(1)}
        aria-label="Next day"
        className={stepButtonClassName}
      >
        <ChevronRight className={stepIconClassName} />
      </button>

      {!isCompactStepper && (
        <button
          type="button"
          onClick={onToggleDatePicker}
          aria-label={calendarAriaLabel}
          title={calendarTitle}
          className={calendarButtonClassName}
        >
          <CalendarIcon className={calendarIconClassName} />
        </button>
      )}

      {showToday && (
        <button
          type="button"
          onClick={onJumpToday}
          className={todayButtonClassName}
        >
          {todayLabel}
        </button>
      )}
    </div>
  );
}
