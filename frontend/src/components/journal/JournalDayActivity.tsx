import { useState } from "react";
import { CalendarDays, ChevronDown, ChevronUp, Circle } from "lucide-react";
import { formatLocalTimeHHMM } from "../../lib/journalActivityLog";
import type { CalendarEvent, TodoActivityItem } from "../../types";

interface JournalDayActivityProps {
  timezone: string;
  pendingTasks: TodoActivityItem[];
  upcomingEvents: CalendarEvent[];
}

export function JournalDayActivity({
  timezone,
  pendingTasks,
  upcomingEvents,
}: JournalDayActivityProps) {
  const [expanded, setExpanded] = useState(false);
  const totalCount = pendingTasks.length + upcomingEvents.length;

  if (totalCount === 0) {
    return null;
  }

  return (
    <section
      aria-label="Day Activity"
      className="rounded-xl border transition"
      style={{
        borderColor: "var(--j-border)",
        background: "var(--j-surface-soft)",
        color: "var(--j-ink)",
      }}
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex min-h-11 w-full items-center justify-between gap-2 px-3.5 py-2 text-start text-xs"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span
            className="font-semibold uppercase tracking-wider"
            style={{ color: "var(--j-accent)" }}
          >
            Day Activity
          </span>
          <span
            className="rounded-full border px-2 py-0.5 text-[11px] font-medium tabular-nums"
            style={{
              borderColor: "var(--j-border)",
              color: "var(--j-muted)",
            }}
          >
            {totalCount} pending
          </span>
        </div>

        <span
          className="inline-flex items-center gap-1 text-[11px]"
          style={{ color: "var(--j-muted)" }}
        >
          <span>{expanded ? "Hide" : "Show"}</span>
          {expanded ? (
            <ChevronUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
        </span>
      </button>

      {expanded && (
        <div
          className="space-y-3 border-t px-3.5 py-3 text-xs"
          style={{ borderColor: "var(--j-border)" }}
        >
          {pendingTasks.length > 0 && (
            <div className="space-y-1.5">
              <div
                className="text-[11px] font-semibold uppercase tracking-wider"
                style={{ color: "var(--j-muted)" }}
              >
                Pending Tasks ({pendingTasks.length})
              </div>
              <ul className="space-y-1.5">
                {pendingTasks.map((task) => (
                  <li key={task.id} className="flex items-start gap-2">
                    <Circle
                      className="mt-1 h-3 w-3 shrink-0"
                      style={{ color: "var(--j-accent)" }}
                    />
                    <div className="min-w-0 flex-1">
                      <span
                        dir="auto"
                        className="bidi-text whitespace-pre-wrap break-words font-medium leading-snug"
                      >
                        {task.title}
                      </span>
                      <div
                        className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums"
                        style={{ color: "var(--j-muted)" }}
                      >
                        <span>
                          Added {formatLocalTimeHHMM(task.created_at, timezone)}
                        </span>
                        {task.list_path.length > 0 && (
                          <>
                            <span>·</span>
                            <bdi dir="auto" className="bidi-isolate">
                              {task.list_path.join(" / ")}
                            </bdi>
                          </>
                        )}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {upcomingEvents.length > 0 && (
            <div className="space-y-1.5">
              <div
                className="text-[11px] font-semibold uppercase tracking-wider"
                style={{ color: "var(--j-muted)" }}
              >
                Upcoming Calendar ({upcomingEvents.length})
              </div>
              <ul className="space-y-1.5">
                {upcomingEvents.map((ev) => (
                  <li key={ev.id} className="flex items-start gap-2">
                    <CalendarDays
                      className="mt-0.5 h-3.5 w-3.5 shrink-0"
                      style={{ color: "var(--j-accent)" }}
                    />
                    <div className="min-w-0 flex-1">
                      <span
                        dir="auto"
                        className="bidi-text break-words font-medium leading-snug"
                      >
                        {ev.summary}
                      </span>
                      <div
                        className="mt-0.5 text-[11px] tabular-nums"
                        style={{ color: "var(--j-muted)" }}
                      >
                        {ev.all_day
                          ? "All day"
                          : `${formatLocalTimeHHMM(ev.start, timezone)}–${formatLocalTimeHHMM(ev.end, timezone)}`}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
