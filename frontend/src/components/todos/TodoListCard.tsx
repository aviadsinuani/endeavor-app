import { useState } from "react";
import { Check, ChevronRight, Layers, Pencil, Trash2, X } from "lucide-react";
import type { TodoNode } from "../../types";
import { CrimsonStar } from "../ui/CrimsonStar";

interface TodoListCardProps {
  node: TodoNode;
  busy: boolean;
  onOpen: (id: number) => void;
  onRename: (id: number, title: string) => Promise<void>;
  onRequestDelete: (node: TodoNode) => void;
}

export function TodoListCard({
  node,
  busy,
  onOpen,
  onRename,
  onRequestDelete,
}: TodoListCardProps) {
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(node.title);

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
    <div className="sefirah-card sefirah-card-interactive group rounded-2xl p-3.5">
      <div className="flex items-center gap-2.5">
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
              className="flex min-h-11 flex-1 items-center justify-between gap-3 text-left min-w-0"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <Layers
                    className={`h-4 w-4 shrink-0 ${
                      isComplete ? "text-astral-gold" : "text-crimson-flare"
                    }`}
                  />
                  <span
                    dir="auto"
                    className="font-mystic block min-w-0 flex-1 truncate text-left text-sm font-semibold text-ink-parchment sm:text-base"
                  >
                    {node.title}
                  </span>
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

            <div className="flex items-center gap-1">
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
