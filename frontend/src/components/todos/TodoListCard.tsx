import { useState } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  Check,
  ChevronRight,
  GripVertical,
  Layers,
  Pencil,
  Trash2,
  X,
} from "lucide-react";
import type { TodoNode } from "../../types";
import { CrimsonStar } from "../ui/CrimsonStar";

interface TodoListCardProps {
  node: TodoNode;
  busy: boolean;
  draggable?: boolean;
  onOpen: (id: number) => void;
  onRename: (id: number, title: string) => Promise<void>;
  onRequestDelete: (node: TodoNode) => void;
}

export function TodoListCard({
  node,
  busy,
  draggable = false,
  onOpen,
  onRename,
  onRequestDelete,
}: TodoListCardProps) {
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(node.title);

  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: node.id,
    disabled: !draggable || editing,
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const isComplete = node.total_tasks > 0 && node.completion_percent === 100;

  async function saveEdit() {
    const trimmed = draftTitle.trim();
    if (!trimmed || busy) {
      setEditing(false);
      return;
    }
    if (trimmed === node.title) {
      setEditing(false);
      return;
    }
    await onRename(node.id, trimmed);
    setEditing(false);
  }

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`sefirah-card sefirah-card-interactive group rounded-2xl p-3.5 ${
        isDragging ? "z-30 opacity-85 ring-2 ring-crimson-flare/60 shadow-xl" : ""
      }`}
    >
      <div className="flex items-center gap-2">
        {draggable && !editing && (
          <button
            type="button"
            aria-label="Drag to reorder list"
            title="Drag to reorder"
            className="flex h-11 w-9 -my-1 -ml-1.5 shrink-0 cursor-grab touch-none items-center justify-center rounded-xl text-ink-ash hover:text-ink-silver active:cursor-grabbing"
            {...attributes}
            {...listeners}
          >
            <GripVertical className="h-4 w-4" />
          </button>
        )}

        <CrimsonStar
          size={14}
          pulse={node.total_tasks > 0 && !isComplete}
          variant={isComplete ? "gold" : "crimson"}
        />

        {editing ? (
          <div className="flex flex-1 items-center gap-1.5">
            <input
              type="text"
              dir="auto"
              maxLength={1000}
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void saveEdit();
                if (e.key === "Escape") setEditing(false);
              }}
              autoFocus
              className="crimson-input bidi-text flex-1 rounded-lg px-2.5 py-2 text-base sm:text-sm"
            />
            <button
              type="button"
              onClick={() => void saveEdit()}
              disabled={busy}
              aria-label="Save list name"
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
        ) : (
          <>
            <button
              type="button"
              onClick={() => onOpen(node.id)}
              className="flex min-h-11 min-w-0 flex-1 items-center justify-between gap-3 text-left"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-start gap-2">
                  <Layers
                    className={`mt-0.5 h-4 w-4 shrink-0 ${
                      isComplete ? "text-astral-gold" : "text-crimson-flare"
                    }`}
                  />
                  <span
                    dir="auto"
                    className="font-mystic bidi-text line-clamp-2 min-w-0 flex-1 break-words text-sm font-semibold leading-snug text-ink-parchment sm:text-base"
                  >
                    {node.title}
                  </span>
                  {node.created_by === "agent" && (
                    <span
                      title="Managed by AI Librarian"
                      className="mt-0.5 shrink-0 rounded-full border border-astral-gold/40 bg-astral-gold/12 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-astral-gold"
                    >
                      ✦ AI
                    </span>
                  )}
                </div>
                <div className="mt-1 flex items-center gap-3 text-xs text-ink-silver tabular-nums">
                  <span>
                    {node.total_tasks === 0
                      ? `${node.child_count} item${node.child_count === 1 ? "" : "s"}`
                      : `${node.completed_tasks}/${node.total_tasks} tasks`}
                  </span>
                  <span
                    className={`font-semibold ${
                      isComplete ? "text-astral-gold" : "text-crimson-flare"
                    }`}
                  >
                    {node.completion_percent}%
                  </span>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-ink-silver transition-transform group-hover:translate-x-0.5 group-hover:text-crimson-flare" />
            </button>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setDraftTitle(node.title);
                  setEditing(true);
                }}
                aria-label={`Rename ${node.title}`}
                className="crimson-pill flex h-11 w-11 items-center justify-center rounded-xl text-ink-silver hover:text-ink-parchment"
              >
                <Pencil className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => onRequestDelete(node)}
                aria-label={`Delete ${node.title}`}
                className="crimson-pill flex h-11 w-11 items-center justify-center rounded-xl text-ink-silver hover:text-crimson-flare"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </>
        )}
      </div>

      {/* Dynamic descendant completion progress bar */}
      <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-fog-abyss/90 ring-1 ring-ink-silver/15">
        <div
          className={`relative h-full rounded-full transition-all duration-300 ${
            isComplete
              ? "bg-gradient-to-r from-astral-gold/75 via-astral-gold to-ink-parchment shadow-[0_0_12px_rgba(200,169,110,0.55)]"
              : "progress-crimson-fill"
          }`}
          style={{ width: `${node.completion_percent}%` }}
        />
      </div>
    </div>
  );
}
