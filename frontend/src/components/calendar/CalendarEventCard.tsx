import { Clock, ExternalLink, MapPin, Pencil, Trash2 } from "lucide-react";
import type { CalendarEvent } from "../../types";
import { CrimsonStar } from "../ui/CrimsonStar";
import { formatEventTimeRange } from "./calendarUtils";

interface CalendarEventCardProps {
  event: CalendarEvent;
  timezone: string;
  onEdit: (event: CalendarEvent) => void;
  onRequestDelete: (event: CalendarEvent) => void;
}

export function CalendarEventCard({
  event,
  timezone,
  onEdit,
  onRequestDelete,
}: CalendarEventCardProps) {
  return (
    <div className="sefirah-card sefirah-card-interactive flex items-start justify-between gap-2 rounded-2xl p-3.5">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <CrimsonStar size={12} variant="crimson" />
          <p
            dir="auto"
            className="min-w-0 flex-1 truncate text-left text-sm font-medium text-ink-parchment"
          >
            {event.summary}
          </p>
        </div>

        <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-ink-silver tabular-nums">
          <span className="inline-flex items-center gap-1 text-astral-gold">
            <Clock className="h-3 w-3" />
            {formatEventTimeRange(event, timezone)}
          </span>
          {event.location && (
            <span className="inline-flex min-w-0 items-center gap-1">
              <MapPin className="h-3 w-3 shrink-0 text-ink-ash" />
              <bdi dir="auto" className="bidi-isolate truncate text-left">
                {event.location}
              </bdi>
            </span>
          )}
        </div>

        {event.description && (
          <p dir="auto" className="bidi-text mt-1.5 line-clamp-2 text-xs text-ink-ash">
            {event.description}
          </p>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {event.html_link && (
          <a
            href={event.html_link}
            target="_blank"
            rel="noreferrer"
            aria-label={`Open ${event.summary} in Google Calendar`}
            className="crimson-pill flex h-11 w-11 items-center justify-center rounded-xl text-ink-silver hover:text-ink-parchment"
          >
            <ExternalLink className="h-4 w-4" />
          </a>
        )}
        <button
          type="button"
          onClick={() => onEdit(event)}
          aria-label={`Edit ${event.summary}`}
          className="crimson-pill flex h-11 w-11 items-center justify-center rounded-xl text-ink-silver hover:text-ink-parchment"
        >
          <Pencil className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => onRequestDelete(event)}
          aria-label={`Delete ${event.summary}`}
          className="crimson-pill flex h-11 w-11 items-center justify-center rounded-xl text-ink-silver hover:text-crimson-flare"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
