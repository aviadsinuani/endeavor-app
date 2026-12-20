import { useEffect, useRef, useState } from "react";
import { FolderPlus, Plus, X } from "lucide-react";

interface TodoComposerProps {
  parentId: number | null;
  submitting: boolean;
  onCreate: (payload: {
    title: string;
    is_list: boolean;
    due_date: string | null;
  }) => Promise<void>;
}

function autoSizeTextarea(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = "auto";
  el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
}

export function TodoComposer({
  parentId,
  submitting,
  onCreate,
}: TodoComposerProps) {
  const [expanded, setExpanded] = useState(false);
  const [title, setTitle] = useState("");
  const [createMode, setCreateMode] = useState<"task" | "list">("task");
  const [dueDate, setDueDate] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const effectiveIsList = parentId === null ? true : createMode === "list";

  // Collapse cleanly when switching into another list
  useEffect(() => {
    setExpanded(false);
    setTitle("");
    setDueDate("");
    setCreateMode("task");
  }, [parentId]);

  useEffect(() => {
    if (!expanded) return;
    if (effectiveIsList) {
      inputRef.current?.focus();
    } else {
      textareaRef.current?.focus();
      autoSizeTextarea(textareaRef.current);
    }
  }, [expanded, effectiveIsList]);

  function handleCollapse() {
    setExpanded(false);
    setTitle("");
    setDueDate("");
  }

  async function submitCurrent() {
    const trimmed = title.trim();
    if (!trimmed || submitting) return;

    await onCreate({
      title: trimmed,
      is_list: effectiveIsList,
      due_date: !effectiveIsList && dueDate ? dueDate : null,
    });
    setTitle("");
    setDueDate("");
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    await submitCurrent();
  }

  if (!expanded) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            setCreateMode(parentId === null ? "list" : "task");
            setExpanded(true);
          }}
          className="crimson-pill inline-flex min-h-11 items-center gap-2 rounded-2xl px-4 py-2 text-xs font-medium text-ink-parchment"
        >
          {parentId === null ? (
            <>
              <FolderPlus className="h-4 w-4 text-crimson-flare" />
              <span>+ New List</span>
            </>
          ) : (
            <>
              <Plus className="h-4 w-4 text-crimson-flare" />
              <span>+ Add Task / Sub-list</span>
            </>
          )}
        </button>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="sefirah-card flex flex-col gap-3 rounded-2xl p-4"
    >
      <div className="flex items-center justify-between gap-2">
        {parentId !== null ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCreateMode("task")}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 py-1 text-xs transition ${
                createMode === "task" ? "crimson-pill-active" : "crimson-pill"
              }`}
            >
              <Plus className="h-3.5 w-3.5" />
              Task
            </button>
            <button
              type="button"
              onClick={() => setCreateMode("list")}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 py-1 text-xs transition ${
                createMode === "list" ? "crimson-pill-active" : "crimson-pill"
              }`}
            >
              <FolderPlus className="h-3.5 w-3.5" />
              Sub-list
            </button>
          </div>
        ) : (
          <span className="font-mystic text-xs font-semibold uppercase tracking-wider text-ink-silver">
            New List
          </span>
        )}

        <button
          type="button"
          onClick={handleCollapse}
          aria-label="Close composer"
          className="crimson-pill inline-flex min-h-9 items-center gap-1 rounded-xl px-2.5 py-1 text-xs text-ink-silver"
        >
          <X className="h-3.5 w-3.5" />
          <span>Cancel</span>
        </button>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
        {effectiveIsList ? (
          <input
            ref={inputRef}
            type="text"
            dir="auto"
            maxLength={1000}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                handleCollapse();
              }
            }}
            placeholder={
              parentId === null
                ? "Create a new top-level list..."
                : "Name a nested sub-list..."
            }
            className="crimson-input bidi-text flex-1 rounded-xl px-3.5 py-2.5 text-base sm:text-sm"
          />
        ) : (
          <textarea
            ref={textareaRef}
            rows={2}
            dir="auto"
            maxLength={1000}
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              autoSizeTextarea(e.target);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                handleCollapse();
              } else if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                void submitCurrent();
              }
            }}
            placeholder="Add a task (Enter to add, Shift+Enter for new line)..."
            className="crimson-input bidi-text flex-1 resize-none rounded-xl px-3.5 py-2.5 text-base leading-snug sm:text-sm"
          />
        )}

        <div className="flex items-center gap-2">
          {!effectiveIsList && (
            <input
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              aria-label="Optional due date"
              className="crimson-input min-h-11 flex-1 rounded-xl px-3 py-2 text-base text-ink-parchment sm:w-40 sm:flex-none sm:text-sm"
            />
          )}

          <button
            type="submit"
            disabled={!title.trim() || submitting}
            className="crimson-btn inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-sm"
          >
            {effectiveIsList ? (
              <FolderPlus className="h-4 w-4" />
            ) : (
              <Plus className="h-4 w-4" />
            )}
            <span>{effectiveIsList ? "Add List" : "Add Task"}</span>
          </button>
        </div>
      </div>
    </form>
  );
}
