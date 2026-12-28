import type { AgentProposal, MissionCadence } from "../types";

const FULL_DATE_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
});

const MONTH_YEAR_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "long",
  year: "numeric",
});

const SHORT_DATE_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
});

const DATE_TIME_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

function parseYmdLocal(ymd: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const d = new Date(year, month - 1, day);
  if (
    d.getFullYear() !== year ||
    d.getMonth() !== month - 1 ||
    d.getDate() !== day
  ) {
    return null;
  }
  return d;
}

function isoWeekStartDate(year: number, week: number): Date | null {
  if (!Number.isInteger(year) || !Number.isInteger(week) || week < 1 || week > 53) {
    return null;
  }
  // ISO week 1 always contains Jan 4
  const jan4 = new Date(year, 0, 4);
  const jan4IsoDay = jan4.getDay() === 0 ? 7 : jan4.getDay();
  const week1Monday = new Date(year, 0, 4 - (jan4IsoDay - 1));
  return new Date(
    week1Monday.getFullYear(),
    week1Monday.getMonth(),
    week1Monday.getDate() + (week - 1) * 7
  );
}

/**
 * Format a mission period identifier into clean plain English (never Roman numerals).
 * Examples:
 * - daily "2026-12-28" -> "Dec 28, 2026"
 * - weekly "shabbat-2026-12-26" -> "Week of Dec 26, 2026"
 * - weekly "2026-W53" -> "Week of Dec 28, 2026"
 * - monthly "2026-12" -> "December 2026"
 */
export function formatMissionPeriod(
  cadence: MissionCadence,
  period: string | null | undefined
): string {
  if (!period || !period.trim()) {
    return "No active period yet";
  }
  const raw = period.trim();

  if (cadence === "daily") {
    const parsed = parseYmdLocal(raw);
    return parsed ? FULL_DATE_FORMATTER.format(parsed) : raw;
  }

  if (cadence === "weekly") {
    const shabbatMatch = /^shabbat-(\d{4}-\d{2}-\d{2})$/i.exec(raw);
    if (shabbatMatch) {
      const parsed = parseYmdLocal(shabbatMatch[1]);
      return parsed ? `Week of ${FULL_DATE_FORMATTER.format(parsed)}` : raw;
    }
    const isoWeekMatch = /^(\d{4})-W(\d{1,2})$/i.exec(raw);
    if (isoWeekMatch) {
      const start = isoWeekStartDate(
        Number(isoWeekMatch[1]),
        Number(isoWeekMatch[2])
      );
      return start ? `Week of ${FULL_DATE_FORMATTER.format(start)}` : raw;
    }
    const ymd = parseYmdLocal(raw);
    if (ymd) {
      return `Week of ${FULL_DATE_FORMATTER.format(ymd)}`;
    }
    return raw;
  }

  // monthly
  const ymMatch = /^(\d{4})-(\d{2})$/.exec(raw);
  if (ymMatch) {
    const year = Number(ymMatch[1]);
    const month = Number(ymMatch[2]);
    if (month >= 1 && month <= 12) {
      return MONTH_YEAR_FORMATTER.format(new Date(year, month - 1, 1));
    }
  }
  const full = parseYmdLocal(raw);
  if (full) {
    return MONTH_YEAR_FORMATTER.format(full);
  }
  return raw;
}

export function formatShortDueDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const parsed = parseYmdLocal(iso);
  if (parsed) return SHORT_DATE_FORMATTER.format(parsed);
  const dt = new Date(iso);
  return Number.isNaN(dt.getTime()) ? iso : SHORT_DATE_FORMATTER.format(dt);
}

function formatCalendarBound(raw: unknown, allDay: boolean): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const value = raw.trim();
  if (allDay || (/^\d{4}-\d{2}-\d{2}$/.test(value) && !value.includes("T"))) {
    const parsed = parseYmdLocal(value);
    return parsed ? FULL_DATE_FORMATTER.format(parsed) : value;
  }
  const dt = new Date(value);
  return Number.isNaN(dt.getTime()) ? value : DATE_TIME_FORMATTER.format(dt);
}

export interface FormattedProposalSummary {
  actionLabel: "Add" | "Edit" | "Delete";
  title: string;
  meta: string | null;
}

export function formatProposalSummary(
  proposal: AgentProposal
): FormattedProposalSummary {
  const actionLabel: "Add" | "Edit" | "Delete" =
    proposal.action === "create"
      ? "Add"
      : proposal.action === "update"
        ? "Edit"
        : "Delete";

  const p = proposal.payload ?? {};

  if (proposal.target_type === "todo") {
    const rawTitle =
      typeof p.title === "string" && p.title.trim() ? p.title.trim() : null;
    const isList = p.is_list === true;
    const nodeId = typeof p.node_id === "number" ? p.node_id : null;

    let title = rawTitle ?? (nodeId !== null ? `Task #${nodeId}` : "To-Do item");
    if (rawTitle && isList && proposal.action === "create") {
      title = `List: ${rawTitle}`;
    }

    const metaParts: string[] = [];
    if (typeof p.due_date === "string" && p.due_date.trim()) {
      const formatted = formatShortDueDate(p.due_date);
      if (formatted) metaParts.push(`Due ${formatted}`);
    }
    if (typeof p.is_completed === "boolean") {
      metaParts.push(p.is_completed ? "Mark complete" : "Mark incomplete");
    }
    if (nodeId !== null && rawTitle) {
      metaParts.push(`Item #${nodeId}`);
    }

    return {
      actionLabel,
      title,
      meta: metaParts.length > 0 ? metaParts.join(" · ") : null,
    };
  }

  // Calendar proposal
  const rawSummary =
    typeof p.summary === "string" && p.summary.trim() ? p.summary.trim() : null;
  const eventId =
    typeof p.event_id === "string" && p.event_id.trim()
      ? p.event_id.trim()
      : null;
  const title =
    rawSummary ?? (eventId ? `Event ${eventId.slice(0, 12)}` : "Calendar event");

  const allDay = p.all_day === true;
  const startLabel = formatCalendarBound(p.start, allDay);
  const endLabel = formatCalendarBound(p.end, allDay);
  const metaParts: string[] = [];
  if (startLabel && endLabel) {
    metaParts.push(
      allDay ? `${startLabel} (All day)` : `${startLabel} – ${endLabel}`
    );
  } else if (startLabel) {
    metaParts.push(allDay ? `${startLabel} (All day)` : startLabel);
  }
  if (typeof p.location === "string" && p.location.trim()) {
    metaParts.push(p.location.trim());
  }

  return {
    actionLabel,
    title,
    meta: metaParts.length > 0 ? metaParts.join(" · ") : null,
  };
}
