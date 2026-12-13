import { useState } from "react";
import { format, isValid, parseISO } from "date-fns";
import { Calendar as CalendarIcon, Check, Pencil, Trash2, X } from "lucide-react";
import type { TodoNode } from "../../types";

interface TodoTaskRowProps {
  task: TodoNode;
  busy: boolean;
  onToggle: (task: TodoNode) => void;
  onUpdate: (
    id: number,
    payload: { title?: string; due_date?: string | null }
  ) => Promise<void>;
  onRequestDelete: (task: TodoNode) => void;
}

function formatDueDate(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = parseISO(iso);
  return isValid(parsed) ? format(parsed, "MMM d") : iso;
}

export function TodoTaskRow({
  task,
  busy,
  onToggle,
  onUpdate,
  onRequestDelete,
}: TodoTaskRowProps) {
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(task.title);
  const [draftDueDate, setDraftDueDate] = useState(task.due_date ?? "");

  const dueLabel = formatDueDate(task.due_date);

  function startEdit() {
    setDraftTitle(task.title);
    setDraftDueDate(task.due_date ?? "");
    setEditing(true);
  }

  async function saveEdit() {
    const trimmed = draftTitle.trim();
    if (!trimmed || busy) {
      setEditing(false);
      return;
    }
    const nextDue = draftDueDate.trim() || null;
    if (trimmed === task.title && nextDue === task.due_date) {
      setEditing(false);
      return;
    }
    await onUpdate(task.id, { title: trimmed, due_date: nextDue });
    setEditing(false);
  }

  return (
    <div className="sefirah-card sefirah-card-interactive flex items-center gap-2 rounded-2xl px-3 py-2.5">
      {/* 44x44px mobile touch target wrapping crisp 20px visual checkbox */}
      <button
        type="button"
        role="checkbox"
        aria-checked={task.is_completed}
        aria-label={`Mark "${task.title}" ${task.is_completed ? "incomplete" : "complete"}`}
        disabled={busy}
        onClick={() => onToggle(task)}
        className="flex h-11 w-11 -my-1 -ml-1 shrink-0 items-center justify-center rounded-xl"
      >
        <span
          className={`relative flex h-5 w-5 items-center justify-center rounded-md ${
            task.is_completed ? "crimson-checkbox-checked" : "crimson-checkbox"
          }`}
        >
          {task.is_completed && <Check className="h-3.5 w-3.5 stroke-[3]" />}
        </span>
      </button>

      {editing ? (
        <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center">
          <input
            type="text"
            dir="auto"
            value={draftTitle}
            onChange={(e) => setDraftTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void saveEdit();
              if (e.key === "Escape") setEditing(false);
            }}
            autoFocus
            className="crimson-input bidi-text flex-1 rounded-lg px-2.5 py-2 text-base sm:text-sm"
          />
          <div className="flex items-center gap-1.5">
            <input
              type="date"
              value={draftDueDate}
              onChange={(e) => setDraftDueDate(e.target.value)}
              aria-label="Task due date"
              className="crimson-input rounded-lg px-2.5 py-2 text-base sm:w-36 sm:text-xs"
            />
            {draftDueDate && (
              <button
                type="button"
                onClick={() => setDraftDueDate("")}
                aria-label="Clear due date"
                title="Clear due date"
                className="crimson-pill flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-silver"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => void saveEdit()}
              disabled={busy}
              aria-label="Save task"
              className="crimson-btn flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"
            >
              <Check className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setEditing(false)}
              aria-label="Cancel edit"
              className="crimson-pill flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="min-w-0 flex-1">
            <p
              dir="auto"
              className={`truncate text-left text-sm transition ${
                task.is_completed
                  ? "text-ink-ash line-through"
                  : "text-ink-parchment"
              }`}
            >
              {task.title}
            </p>
            {dueLabel && (
              <span className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-astral-gold tabular-nums">
                <CalendarIcon className="h-3 w-3" />
                {dueLabel}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={startEdit}
              aria-label={`Edit ${task.title}`}
              className="crimson-pill flex h-11 w-11 items-center justify-center rounded-xl text-ink-silver hover:text-ink-parchment"
            >
              <Pencil className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => onRequestDelete(task)}
              aria-label={`Delete ${task.title}`}
              className="crimson-pill flex h-11 w-11 items-center justify-center rounded-xl text-ink-silver hover:text-crimson-flare"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        </>
      )}
    </div>
  );
}
