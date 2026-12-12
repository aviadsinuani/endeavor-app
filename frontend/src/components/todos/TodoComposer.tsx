import { useState } from "react";
import { FolderPlus, Plus } from "lucide-react";

interface TodoComposerProps {
  parentId: number | null;
  submitting: boolean;
  onCreate: (payload: {
    title: string;
    is_list: boolean;
    due_date: string | null;
  }) => Promise<void>;
}

export function TodoComposer({
  parentId,
  submitting,
  onCreate,
}: TodoComposerProps) {
  const [title, setTitle] = useState("");
  const [createMode, setCreateMode] = useState<"task" | "list">("task");
  const [dueDate, setDueDate] = useState("");

  const effectiveIsList = parentId === null ? true : createMode === "list";

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed || submitting) return;

    await onCreate({
      title: trimmed,
      is_list: effectiveIsList,
      due_date: !effectiveIsList && dueDate ? dueDate : null,
    });
    setTitle("");
    setDueDate("");
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="sefirah-card flex flex-col gap-3 rounded-2xl p-4"
    >
      {parentId !== null && (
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
      )}

      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          type="text"
          dir="auto"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={
            parentId === null
              ? "Create a new top-level list..."
              : effectiveIsList
                ? "Name a nested sub-list..."
                : "Add a task (e.g., Wash the car)..."
          }
          className="crimson-input bidi-text flex-1 rounded-xl px-3.5 py-2.5 text-base sm:text-sm"
        />

        {!effectiveIsList && (
          <input
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            aria-label="Optional due date"
            className="crimson-input rounded-xl px-3 py-2.5 text-base text-ink-parchment sm:w-40 sm:text-sm"
          />
        )}

        <button
          type="submit"
          disabled={!title.trim() || submitting}
          className="crimson-btn inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-sm"
        >
          {effectiveIsList ? (
            <FolderPlus className="h-4 w-4" />
          ) : (
            <Plus className="h-4 w-4" />
          )}
          <span>{effectiveIsList ? "Add List" : "Add Task"}</span>
        </button>
      </div>
    </form>
  );
}
