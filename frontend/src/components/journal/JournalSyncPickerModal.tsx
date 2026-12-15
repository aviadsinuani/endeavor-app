import { useEffect, useRef, useState } from "react";
import { Check, CloudUpload, X } from "lucide-react";
import type { JournalEntry } from "../../lib/journalDb";
import {
  buildEntrySnippet,
  countDiaryNotes,
  countWords,
  formatDayFull,
  formatNoteCount,
} from "./themes/types";

interface JournalSyncPickerModalProps {
  open: boolean;
  providerLabel: string;
  dirtyEntries: JournalEntry[];
  syncing: boolean;
  onCancel: () => void;
  onConfirm: (selectedDates: string[], pullRemote: boolean) => void;
}

export function JournalSyncPickerModal({
  open,
  providerLabel,
  dirtyEntries,
  syncing,
  onCancel,
  onConfirm,
}: JournalSyncPickerModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const wasOpenRef = useRef(false);
  const [selectedDates, setSelectedDates] = useState<Set<string>>(new Set());
  const [pullRemote, setPullRemote] = useState(true);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !wasOpenRef.current) {
      setSelectedDates(new Set(dirtyEntries.map((entry) => entry.date)));
      setPullRemote(true);
    }
    wasOpenRef.current = open;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open, dirtyEntries]);

  function toggleDate(date: string) {
    setSelectedDates((prev) => {
      const next = new Set(prev);
      if (next.has(date)) next.delete(date);
      else next.add(date);
      return next;
    });
  }

  const activeSelectedDates = dirtyEntries
    .map((entry) => entry.date)
    .filter((date) => selectedDates.has(date));
  const selectedCount = activeSelectedDates.length;
  const canSubmit = !syncing && (selectedCount > 0 || pullRemote);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="sync-picker-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!syncing) onCancel();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current && !syncing) {
          onCancel();
        }
      }}
      className="sefirah-dialog sefirah-card m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl p-0 text-ink-parchment"
    >
      <div className="p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-astral-gold/40 bg-astral-gold/12">
              <CloudUpload className="h-4 w-4 text-astral-gold" />
            </div>
            <div>
              <h3
                id="sync-picker-title"
                className="font-mystic text-base font-semibold text-ink-parchment"
              >
                Sync to {providerLabel}
              </h3>
              <p className="text-xs text-ink-silver">
                Choose which unsynced days to upload.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={syncing}
            aria-label="Close sync picker"
            className="crimson-pill flex h-11 w-11 -m-2 items-center justify-center rounded-xl"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 flex items-center justify-between gap-2 text-xs">
          <span className="text-ink-ash tabular-nums">
            {selectedCount} of {dirtyEntries.length} selected
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                setSelectedDates(new Set(dirtyEntries.map((e) => e.date)))
              }
              disabled={syncing}
              className="min-h-9 rounded-lg px-2 text-xs text-astral-gold hover:underline"
            >
              Select all
            </button>
            <span className="text-ink-ash">·</span>
            <button
              type="button"
              onClick={() => setSelectedDates(new Set())}
              disabled={syncing}
              className="min-h-9 rounded-lg px-2 text-xs text-ink-silver hover:underline"
            >
              None
            </button>
          </div>
        </div>

        <div className="mt-2 max-h-[42dvh] space-y-2 overflow-y-auto pe-1">
          {dirtyEntries.map((entry) => {
            const checked = selectedDates.has(entry.date);
            const noteCount = countDiaryNotes(entry.content);
            const words = countWords(entry.content);
            const snippet = buildEntrySnippet(entry.content);

            return (
              <button
                key={entry.date}
                type="button"
                role="checkbox"
                aria-checked={checked}
                disabled={syncing}
                onClick={() => toggleDate(entry.date)}
                className={`flex min-h-12 w-full items-start gap-3 rounded-xl border p-3 text-start transition ${
                  checked
                    ? "border-crimson-flare/50 bg-crimson-star/12"
                    : "border-ink-silver/15 bg-fog-abyss/55 hover:border-ink-silver/30"
                }`}
              >
                <span
                  className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md ${
                    checked
                      ? "crimson-checkbox-checked-static"
                      : "crimson-checkbox"
                  }`}
                >
                  {checked && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-xs font-semibold text-ink-parchment tabular-nums">
                      {formatDayFull(entry.date)}
                    </span>
                    <span className="text-[11px] text-ink-ash tabular-nums">
                      {formatNoteCount(noteCount)} · {words}{" "}
                      {words === 1 ? "word" : "words"}
                    </span>
                  </div>
                  <p
                    dir="auto"
                    className="bidi-text mt-0.5 truncate text-xs text-ink-silver"
                  >
                    {entry.title.trim() || snippet || "Empty entry"}
                  </p>
                </div>
              </button>
            );
          })}
        </div>

        <div className="mt-4 border-t border-ink-silver/15 pt-3">
          <button
            type="button"
            role="checkbox"
            aria-checked={pullRemote}
            disabled={syncing}
            onClick={() => setPullRemote((prev) => !prev)}
            className="flex min-h-11 w-full items-center gap-2.5 rounded-xl px-1 text-start text-xs text-ink-silver hover:text-ink-parchment"
          >
            <span
              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md ${
                pullRemote
                  ? "crimson-checkbox-checked-static"
                  : "crimson-checkbox"
              }`}
            >
              {pullRemote && <Check className="h-3.5 w-3.5 stroke-[3]" />}
            </span>
            <span>Also pull updates from {providerLabel}</span>
          </button>
        </div>

        <div className="mt-4 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            disabled={syncing}
            className="crimson-pill min-h-11 rounded-xl px-4 py-2 text-sm"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onConfirm(activeSelectedDates, pullRemote)}
            disabled={!canSubmit}
            className="crimson-btn min-h-11 rounded-xl px-4 py-2 text-sm"
          >
            {syncing
              ? "Syncing..."
              : selectedCount > 0
                ? `Sync Selected (${selectedCount})`
                : "Pull Only"}
          </button>
        </div>
      </div>
    </dialog>
  );
}
