import { TZDate } from "@date-fns/tz";
import {
  addDays,
  eachDayOfInterval,
  format,
  isValid,
  parseISO,
  startOfDay,
  subDays,
} from "date-fns";
import type { CalendarEvent } from "../../types";

export interface EventFormState {
  summary: string;
  startDate: string;
  endDate: string;
  startTime: string;
  endTime: string;
  allDay: boolean;
  location: string;
  description: string;
}

function safeTzDate(raw: string, timeZone: string): TZDate | null {
  if (!raw) return null;
  const parsed = parseISO(raw);
  if (!isValid(parsed)) return null;
  try {
    return new TZDate(parsed.getTime(), timeZone);
  } catch {
    return new TZDate(parsed.getTime(), "UTC");
  }
}

export function buildZonedIso(
  dateStr: string,
  timeStr: string,
  timeZone: string
): string {
  const [y, m, d] = dateStr.split("-").map((v) => Number.parseInt(v, 10));
  const [hh, mm] = timeStr.split(":").map((v) => Number.parseInt(v, 10));
  try {
    const zoned = new TZDate(y, m - 1, d, hh, mm, 0, timeZone);
    return zoned.toISOString();
  } catch {
    return new Date(`${dateStr}T${timeStr}:00`).toISOString();
  }
}

export function createDefaultEventForm(selectedDay: Date): EventFormState {
  const dayStr = format(selectedDay, "yyyy-MM-dd");
  return {
    summary: "",
    startDate: dayStr,
    endDate: dayStr,
    startTime: "09:00",
    endTime: "10:00",
    allDay: false,
    location: "",
    description: "",
  };
}

export function eventToFormState(
  ev: CalendarEvent,
  selectedDay: Date,
  timeZone: string
): EventFormState {
  if (ev.all_day) {
    const startParsed = parseISO(ev.start);
    const endParsed = parseISO(ev.end);
    const startStr = isValid(startParsed)
      ? format(startParsed, "yyyy-MM-dd")
      : format(selectedDay, "yyyy-MM-dd");
    // Google all-day end dates are exclusive; display inclusive end date in form
    const inclusiveEnd =
      isValid(endParsed) && isValid(startParsed) && endParsed > startParsed
        ? subDays(endParsed, 1)
        : startParsed;
    const endStr = isValid(inclusiveEnd)
      ? format(inclusiveEnd, "yyyy-MM-dd")
      : startStr;

    return {
      summary: ev.summary,
      startDate: startStr,
      endDate: endStr < startStr ? startStr : endStr,
      startTime: "09:00",
      endTime: "10:00",
      allDay: true,
      location: ev.location ?? "",
      description: ev.description ?? "",
    };
  }

  const startZoned = safeTzDate(ev.start, timeZone);
  const endZoned = safeTzDate(ev.end, timeZone);
  const fallbackDay = format(selectedDay, "yyyy-MM-dd");

  return {
    summary: ev.summary,
    startDate: startZoned ? format(startZoned, "yyyy-MM-dd") : fallbackDay,
    endDate: endZoned
      ? format(endZoned, "yyyy-MM-dd")
      : startZoned
        ? format(startZoned, "yyyy-MM-dd")
        : fallbackDay,
    startTime: startZoned ? format(startZoned, "HH:mm") : "09:00",
    endTime: endZoned ? format(endZoned, "HH:mm") : "10:00",
    allDay: false,
    location: ev.location ?? "",
    description: ev.description ?? "",
  };
}

/** Return local calendar Date instances for every day an event spans (in user's timezone). */
export function getEventSpannedDays(
  ev: CalendarEvent,
  timeZone: string
): Date[] {
  if (ev.all_day) {
    const start = parseISO(ev.start);
    if (!isValid(start)) return [];
    const end = parseISO(ev.end);
    const inclusiveEnd =
      isValid(end) && end > start ? subDays(end, 1) : start;
    const startDay = startOfDay(start);
    const endDay = startOfDay(inclusiveEnd);
    if (endDay < startDay) return [startDay];
    // Cap span expansion at 90 days for safety
    const cappedEnd =
      endDay.getTime() - startDay.getTime() > 90 * 86400_000
        ? addDays(startDay, 90)
        : endDay;
    return eachDayOfInterval({ start: startDay, end: cappedEnd });
  }

  const startZoned = safeTzDate(ev.start, timeZone);
  if (!startZoned) return [];
  const endZoned = safeTzDate(ev.end, timeZone);

  const startLocal = parseISO(format(startZoned, "yyyy-MM-dd"));
  if (!endZoned || endZoned <= startZoned) {
    return [startLocal];
  }

  let endLocal = parseISO(format(endZoned, "yyyy-MM-dd"));
  // If timed event ends exactly at 00:00:00 on a later day, don't bleed onto that day
  if (
    format(endZoned, "HH:mm:ss") === "00:00:00" &&
    endLocal > startLocal
  ) {
    endLocal = subDays(endLocal, 1);
  }

  if (endLocal < startLocal) return [startLocal];
  const cappedEnd =
    endLocal.getTime() - startLocal.getTime() > 90 * 86400_000
      ? addDays(startLocal, 90)
      : endLocal;
  return eachDayOfInterval({ start: startLocal, end: cappedEnd });
}

export function formatEventTimeRange(
  event: CalendarEvent,
  timeZone: string
): string {
  if (event.all_day) {
    const start = parseISO(event.start);
    const end = parseISO(event.end);
    if (isValid(start) && isValid(end)) {
      const inclusiveEnd = subDays(end, 1);
      if (inclusiveEnd > start) {
        return `All day (${format(start, "MMM d")} – ${format(inclusiveEnd, "MMM d")})`;
      }
    }
    return "All day";
  }

  const start = safeTzDate(event.start, timeZone);
  const end = safeTzDate(event.end, timeZone);
  if (!start) return "";
  if (!end) return format(start, "HH:mm");

  const sameCalendarDay =
    format(start, "yyyy-MM-dd") === format(end, "yyyy-MM-dd");
  if (sameCalendarDay) {
    return `${format(start, "HH:mm")} – ${format(end, "HH:mm")}`;
  }
  return `${format(start, "MMM d, HH:mm")} – ${format(end, "MMM d, HH:mm")}`;
}
