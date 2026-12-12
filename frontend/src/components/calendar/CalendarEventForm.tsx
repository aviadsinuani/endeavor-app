import { X } from "lucide-react";
import type { EventFormState } from "./calendarUtils";

interface CalendarEventFormProps {
  form: EventFormState;
  isEditing: boolean;
  saving: boolean;
  timezone: string;
  validationError: string | null;
  onChange: (next: EventFormState) => void;
  onSubmit: (e: React.FormEvent) => void;
  onCancel: () => void;
}

export function CalendarEventForm({
  form,
  isEditing,
  saving,
  timezone,
  validationError,
  onChange,
  onSubmit,
  onCancel,
}: CalendarEventFormProps) {
  return (
    <form
      onSubmit={onSubmit}
      className="sefirah-card flex flex-col gap-3 rounded-2xl p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <h4 className="font-mystic text-sm font-semibold text-ink-parchment">
            {isEditing ? "Edit Event" : "New Google Calendar Event"}
          </h4>
          <p className="text-[11px] text-ink-ash">Timezone: {timezone}</p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          aria-label="Close event form"
          className="crimson-pill flex h-11 w-11 -m-1 items-center justify-center rounded-xl"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <input
        type="text"
        dir="auto"
        required
        placeholder="Event title"
        value={form.summary}
        onChange={(e) => onChange({ ...form, summary: e.target.value })}
        className="crimson-input bidi-text rounded-xl px-3.5 py-2.5 text-base sm:text-sm"
      />

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="text-[11px] text-ink-ash">Start date</span>
          <input
            type="date"
            required
            value={form.startDate}
            onChange={(e) => {
              const nextStart = e.target.value;
              onChange({
                ...form,
                startDate: nextStart,
                endDate: form.endDate < nextStart ? nextStart : form.endDate,
              });
            }}
            className="crimson-input rounded-xl px-3 py-2.5 text-base sm:text-xs"
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-[11px] text-ink-ash">End date</span>
          <input
            type="date"
            required
            min={form.startDate}
            value={form.endDate}
            onChange={(e) => onChange({ ...form, endDate: e.target.value })}
            className="crimson-input rounded-xl px-3 py-2.5 text-base sm:text-xs"
          />
        </label>
      </div>

      {!form.allDay && (
        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-ink-ash">Start time</span>
            <input
              type="time"
              required
              value={form.startTime}
              onChange={(e) => onChange({ ...form, startTime: e.target.value })}
              className="crimson-input rounded-xl px-3 py-2.5 text-base sm:text-xs"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-ink-ash">End time</span>
            <input
              type="time"
              required
              value={form.endTime}
              onChange={(e) => onChange({ ...form, endTime: e.target.value })}
              className="crimson-input rounded-xl px-3 py-2.5 text-base sm:text-xs"
            />
          </label>
        </div>
      )}

      <label className="inline-flex min-h-11 cursor-pointer items-center gap-2.5 text-xs text-ink-silver">
        <input
          type="checkbox"
          checked={form.allDay}
          onChange={(e) => onChange({ ...form, allDay: e.target.checked })}
          className="h-4 w-4 accent-crimson-star"
        />
        All-day event
      </label>

      <input
        type="text"
        dir="auto"
        placeholder="Location (optional)"
        value={form.location}
        onChange={(e) => onChange({ ...form, location: e.target.value })}
        className="crimson-input bidi-text rounded-xl px-3.5 py-2.5 text-base sm:text-sm"
      />

      <textarea
        rows={2}
        dir="auto"
        placeholder="Notes / description (optional)"
        value={form.description}
        onChange={(e) => onChange({ ...form, description: e.target.value })}
        className="crimson-input bidi-text rounded-xl px-3.5 py-2.5 text-base sm:text-sm"
      />

      {validationError && (
        <p className="rounded-xl border border-crimson-flare/50 bg-crimson-deep/65 px-3 py-2 text-xs text-ink-parchment">
          {validationError}
        </p>
      )}

      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="crimson-pill min-h-11 rounded-xl px-4 py-2 text-xs"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving || !form.summary.trim()}
          className="crimson-btn min-h-11 rounded-xl px-4 py-2 text-xs"
        >
          {saving ? "Saving..." : isEditing ? "Update Event" : "Create Event"}
        </button>
      </div>
    </form>
  );
}
