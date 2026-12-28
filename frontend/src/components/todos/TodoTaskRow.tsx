import { useEffect, useRef, useState } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  Calendar as CalendarIcon,
  Check,
  GripVertical,
  Pencil,
  Trash2,
  X,
} from "lucide-react";
import type { TodoNode } from "../../types";

interface TodoTaskRowProps {
  task: TodoNode;
  busy: boolean;
  draggable?: boolean;
  onToggle: (task: TodoNode) => void;
  onUpdate: (
    id: number,
    payload: { title?: string; due_date?: string | null }
  ) => Promise<void>;
  onRequestDelete: (task: TodoNode) => void;
}

const DUE_DATE_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
});

function formatDueDate(iso: string | null): string | null {
  if (!iso) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(year, month - 1, day);
    if (
      date.getFullYear() === year &&
      date.getMonth() === month - 1 &&
      date.getDate() === day
    ) {
      return DUE_DATE_FORMATTER.format(date);
    }
    return iso;
  }
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? iso : DUE_DATE_FORMATTER.format(parsed);
}

function autoSizeTextarea(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = "auto";
  el.style.height = `${Math.min(el.scrollHeight, 260)}px`;
}

export function TodoTaskRow({
  task,
  busy,
  draggable = false,
  onToggle,
  onUpdate,
  onRequestDelete,
}: TodoTaskRowProps) {
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(task.title);
  const [draftDueDate, setDraftDueDate] = useState(task.due_date ?? "");
  const editTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: task.id,
    disabled: !draggable || editing,
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  useEffect(() => {
    if (editing) {
      autoSizeTextarea(editTextareaRef.current);
    }
  }, [editing]);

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
    <div
      ref={setNodeRef}
      style={style}
      className={`sefirah-card sefirah-card-interactive flex items-start gap-1.5 rounded-2xl px-2.5 py-2.5 ${
        isDragging ? "z-30 opacity-85 ring-2 ring-crimson-flare/60 shadow-xl" : ""
      }`}
    >
      {draggable && !editing && (
        <button
          type="button"
          aria-label="Drag to reorder task"
          title="Drag to reorder"
          className="flex h-11 w-9 -my-1 -ml-1 shrink-0 cursor-grab touch-none items-center justify-center rounded-xl text-ink-ash hover:text-ink-silver active:cursor-grabbing"
          {...attributes}
          {...listeners}
        >
          <GripVertical className="h-4 w-4" />
        </button>
      )}

      {/* 44x44px mobile touch target wrapping crisp 20px visual checkbox */}
      <button
        type="button"
        role="checkbox"
        aria-checked={task.is_completed}
        aria-label={`Mark "${task.title}" ${task.is_completed ? "incomplete" : "complete"}`}
        disabled={busy}
        onClick={() => onToggle(task)}
        className={`flex h-11 w-11 -my-1 shrink-0 items-center justify-center rounded-xl ${
          draggable && !editing ? "-ml-1" : "-ml-0.5"
        }`}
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
        <div className="flex flex-1 flex-col gap-2">
          <textarea
            ref={editTextareaRef}
            rows={2}
            dir="auto"
            maxLength={1000}
            value={draftTitle}
            onChange={(e) => {
              setDraftTitle(e.target.value);
              autoSizeTextarea(e.target);
            }}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                void saveEdit();
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setEditing(false);
              }
            }}
            autoFocus
            className="crimson-input bidi-text w-full resize-none rounded-lg px-2.5 py-2 text-base leading-snug sm:text-sm"
          />
          <div className="flex flex-wrap items-center gap-1.5">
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
          <div className="min-w-0 flex-1 py-1.5">
            <p
              dir="auto"
              className={`bidi-text whitespace-pre-wrap break-words text-sm leading-snug transition ${
                task.is_completed
                  ? "text-ink-ash line-through"
                  : "text-ink-parchment"
              }`}
            >
              {task.title}
            </p>
            {(dueLabel || task.created_by === "agent") && (
              <div className="mt-1 flex flex-wrap items-center gap-2">
                {dueLabel && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-astral-gold tabular-nums">
                    <CalendarIcon className="h-3 w-3" />
                    {dueLabel}
                  </span>
                )}
                {task.created_by === "agent" && (
                  <span
                    title={task.agent_reason ?? "Created by AI Librarian"}
                    className="inline-flex items-center rounded-full border border-astral-gold/35 bg-astral-gold/10 px-1.5 py-0.5 text-[10px] font-semibold text-astral-gold"
                  >
                    ✦ AI
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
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
