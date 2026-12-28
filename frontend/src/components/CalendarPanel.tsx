import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DayPicker } from "react-day-picker";
import "react-day-picker/style.css";
import {
  addDays,
  endOfMonth,
  format,
  isSameDay,
  parseISO,
  startOfMonth,
  subDays,
} from "date-fns";
import { CalendarPlus } from "lucide-react";
import { calendarApi } from "../api";
import type { CalendarEvent, CalendarEventInput } from "../types";
import { LibrarianProposalsBanner } from "./agent/LibrarianProposalsBanner";
import { ConfirmDialog } from "./ui/ConfirmDialog";
import { CalendarEventCard } from "./calendar/CalendarEventCard";
import { CalendarEventForm } from "./calendar/CalendarEventForm";
import { CalendarStatusBanner } from "./calendar/CalendarStatusBanner";
import {
  buildZonedIso,
  createDefaultEventForm,
  eventToFormState,
  getEventSpannedDays,
  type EventFormState,
} from "./calendar/calendarUtils";

interface CalendarPanelProps {
  timezone: string;
  onOpenAccount?: () => void;
}

export function CalendarPanel({ timezone, onOpenAccount }: CalendarPanelProps) {
  const queryClient = useQueryClient();
  const [selectedDay, setSelectedDay] = useState<Date>(() => new Date());
  const [visibleMonth, setVisibleMonth] = useState<Date>(() => new Date());
  const [actionError, setActionError] = useState<string | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [form, setForm] = useState<EventFormState>(() =>
    createDefaultEventForm(new Date())
  );
  const [formValidationError, setFormValidationError] = useState<string | null>(
    null
  );
  const [pendingDelete, setPendingDelete] = useState<CalendarEvent | null>(null);

  const monthKey = format(visibleMonth, "yyyy-MM");
  const rangeStart = useMemo(
    () => subDays(startOfMonth(visibleMonth), 7).toISOString(),
    [visibleMonth]
  );
  const rangeEnd = useMemo(
    () => addDays(endOfMonth(visibleMonth), 7).toISOString(),
    [visibleMonth]
  );

  const statusQuery = useQuery({
    queryKey: ["calendar", "status"],
    queryFn: ({ signal }) => calendarApi.getStatus(signal),
    staleTime: 30_000,
  });

  const eventsQuery = useQuery({
    queryKey: ["calendar", "events", monthKey],
    queryFn: ({ signal }) =>
      calendarApi.listEvents(rangeStart, rangeEnd, signal),
    enabled: Boolean(statusQuery.data?.authenticated),
    staleTime: 15_000,
  });

  const connectMutation = useMutation({
    mutationFn: () => calendarApi.authenticate(),
    onMutate: () => setActionError(null),
    onSuccess: async (nextStatus) => {
      queryClient.setQueryData(["calendar", "status"], nextStatus);
      await queryClient.invalidateQueries({ queryKey: ["calendar"] });
    },
    onError: (err) => {
      setActionError(
        err instanceof Error
          ? err.message
          : "Google Calendar authentication failed"
      );
    },
  });

  const saveMutation = useMutation({
    mutationFn: ({
      eventId,
      payload,
    }: {
      eventId: string | null;
      payload: CalendarEventInput;
    }) =>
      eventId
        ? calendarApi.updateEvent(eventId, payload)
        : calendarApi.createEvent(payload),
    onMutate: () => setActionError(null),
    onSuccess: async () => {
      setShowForm(false);
      setEditingEventId(null);
      setFormValidationError(null);
      await queryClient.invalidateQueries({ queryKey: ["calendar", "events"] });
    },
    onError: (err) => {
      setActionError(
        err instanceof Error ? err.message : "Failed to save event"
      );
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (eventId: string) => calendarApi.deleteEvent(eventId),
    onMutate: () => setActionError(null),
    onSuccess: async () => {
      setPendingDelete(null);
      await queryClient.invalidateQueries({ queryKey: ["calendar", "events"] });
    },
    onError: (err) => {
      setActionError(
        err instanceof Error ? err.message : "Failed to delete event"
      );
    },
  });

  function handleConnectGoogle() {
    if (
      statusQuery.data?.auth_mode === "web" &&
      statusQuery.data.auth_start_url
    ) {
      window.location.assign(statusQuery.data.auth_start_url);
      return;
    }
    connectMutation.mutate();
  }

  function handleRefresh() {
    void queryClient.invalidateQueries({ queryKey: ["calendar"] });
  }

  function openCreateForm() {
    setEditingEventId(null);
    setForm(createDefaultEventForm(selectedDay));
    setFormValidationError(null);
    setShowForm(true);
  }

  function openEditForm(ev: CalendarEvent) {
    setEditingEventId(ev.id);
    setForm(eventToFormState(ev, selectedDay, timezone));
    setFormValidationError(null);
    setShowForm(true);
  }

  function handleSaveEvent(e: React.FormEvent) {
    e.preventDefault();
    if (!form.summary.trim() || saveMutation.isPending) return;
    setFormValidationError(null);

    let start: string;
    let end: string;

    if (form.allDay) {
      if (form.endDate < form.startDate) {
        setFormValidationError("End date must be on or after start date.");
        return;
      }
      start = form.startDate;
      // Google Calendar all-day end date is exclusive
      end = format(addDays(parseISO(form.endDate), 1), "yyyy-MM-dd");
    } else {
      start = buildZonedIso(form.startDate, form.startTime, timezone);
      end = buildZonedIso(form.endDate, form.endTime, timezone);
      if (new Date(end) <= new Date(start)) {
        setFormValidationError(
          "End date & time must be after start date & time. For overnight events, set End date to the next day."
        );
        return;
      }
    }

    saveMutation.mutate({
      eventId: editingEventId,
      payload: {
        summary: form.summary.trim(),
        location: form.location.trim(),
        description: form.description.trim(),
        start,
        end,
        all_day: form.allDay,
      },
    });
  }

  const events = eventsQuery.data ?? [];

  // Expand multi-day events across every spanned calendar day
  const eventSpanMap = useMemo(() => {
    const map = new Map<CalendarEvent, Date[]>();
    for (const ev of events) {
      map.set(ev, getEventSpannedDays(ev, timezone));
    }
    return map;
  }, [events, timezone]);

  const eventDates = useMemo(() => {
    const unique = new Map<string, Date>();
    for (const days of eventSpanMap.values()) {
      for (const d of days) {
        const key = format(d, "yyyy-MM-dd");
        if (!unique.has(key)) unique.set(key, d);
      }
    }
    return Array.from(unique.values());
  }, [eventSpanMap]);

  const dayEvents = useMemo(
    () =>
      events.filter((ev) => {
        const days = eventSpanMap.get(ev) ?? [];
        return days.some((d) => isSameDay(d, selectedDay));
      }),
    [events, eventSpanMap, selectedDay]
  );

  const status = statusQuery.data;
  const visibleError =
    actionError ??
    (statusQuery.error instanceof Error ? statusQuery.error.message : null) ??
    (eventsQuery.error instanceof Error ? eventsQuery.error.message : null);

  return (
    <section className="flex flex-col gap-4">
      <LibrarianProposalsBanner targetType="calendar" />

      <CalendarStatusBanner
        status={status}
        loading={statusQuery.isFetching || eventsQuery.isFetching}
        connecting={connectMutation.isPending}
        onConnect={handleConnectGoogle}
        onRefresh={handleRefresh}
      />

      {visibleError && (
        <div className="rounded-xl border border-crimson-flare/50 bg-crimson-deep/65 px-4 py-2.5 text-xs text-ink-parchment">
          {visibleError}
        </div>
      )}

      {/* Calendar Month Grid (react-day-picker v9) */}
      <div className="sefirah-card endeavor-calendar rounded-2xl p-4">
        <DayPicker
          mode="single"
          selected={selectedDay}
          onSelect={(day) => {
            if (day) setSelectedDay(day);
          }}
          month={visibleMonth}
          onMonthChange={setVisibleMonth}
          modifiers={{ hasEvent: eventDates }}
          modifiersClassNames={{ hasEvent: "rdp-has-event" }}
        />
      </div>

      {/* Selected Day Agenda Header */}
      <div className="flex items-center justify-between gap-2 px-1">
        <div>
          <h3 className="font-mystic text-sm font-semibold text-ink-parchment">
            {format(selectedDay, "EEEE, MMM d")}
          </h3>
          <p className="text-xs text-ink-silver tabular-nums">
            {status?.authenticated
              ? `${dayEvents.length} event${dayEvents.length === 1 ? "" : "s"}`
              : "Connect Google Calendar to sync events"}
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateForm}
          disabled={!status?.authenticated}
          className="crimson-btn inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs"
        >
          <CalendarPlus className="h-3.5 w-3.5" />
          New Event
        </button>
      </div>

      {showForm && (
        <CalendarEventForm
          form={form}
          isEditing={editingEventId !== null}
          saving={saveMutation.isPending}
          timezone={timezone}
          validationError={formValidationError}
          onChange={setForm}
          onSubmit={handleSaveEvent}
          onCancel={() => {
            setShowForm(false);
            setFormValidationError(null);
          }}
        />
      )}

      {/* Selected Day Event Cards */}
      <div className="flex flex-col gap-2.5">
        {!status?.authenticated ? (
          <div className="sefirah-card rounded-2xl p-5 text-center text-xs text-ink-silver">
            <p className="font-medium text-ink-parchment">
              Google Calendar isn&apos;t connected yet
            </p>
            <p className="mt-1">
              Connect your Google Calendar from{" "}
              {onOpenAccount ? (
                <button
                  type="button"
                  onClick={onOpenAccount}
                  className="font-semibold text-crimson-flare underline underline-offset-2 hover:text-ink-parchment"
                >
                  Account -&gt; Integrations
                </button>
              ) : (
                <span className="text-crimson-flare">
                  Account -&gt; Integrations
                </span>
              )}{" "}
              to sync your primary calendar.
            </p>
          </div>
        ) : dayEvents.length === 0 ? (
          <div className="sefirah-card rounded-2xl p-5 text-center text-xs text-ink-ash">
            No events scheduled for {format(selectedDay, "MMMM d")}.
          </div>
        ) : (
          dayEvents.map((ev) => (
            <CalendarEventCard
              key={ev.id}
              event={ev}
              timezone={timezone}
              onEdit={openEditForm}
              onRequestDelete={setPendingDelete}
            />
          ))
        )}
      </div>

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete Calendar Event"
        description={
          pendingDelete ? (
            <>
              Delete &ldquo;
              <bdi dir="auto" className="bidi-isolate font-medium text-ink-parchment">
                {pendingDelete.summary}
              </bdi>
              &rdquo; from your primary Google Calendar?
            </>
          ) : (
            ""
          )
        }
        confirmLabel="Delete Event"
        loading={deleteMutation.isPending}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) deleteMutation.mutate(pendingDelete.id);
        }}
      />
    </section>
  );
}
