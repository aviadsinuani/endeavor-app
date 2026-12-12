import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft } from "lucide-react";
import { ApiError, todosApi } from "../api";
import type { TodoNode, TodoViewResponse } from "../types";
import { ConfirmDialog } from "./ui/ConfirmDialog";
import { CrimsonStar } from "./ui/CrimsonStar";
import { TodoBreadcrumbs } from "./todos/TodoBreadcrumbs";
import { TodoComposer } from "./todos/TodoComposer";
import { TodoListCard } from "./todos/TodoListCard";
import { TodoTaskRow } from "./todos/TodoTaskRow";

interface TodoPanelProps {
  parentId: number | null;
  onSelectParent: (
    parentId: number | null,
    options?: { replace?: boolean }
  ) => void;
}

export function TodoPanel({ parentId, onSelectParent }: TodoPanelProps) {
  const queryClient = useQueryClient();
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<TodoNode | null>(null);

  const queryKey = ["todos", parentId] as const;

  const {
    data: view,
    isLoading,
    error: queryError,
  } = useQuery({
    queryKey,
    queryFn: ({ signal }) => todosApi.getView(parentId, signal),
    retry: (failureCount, err) =>
      !(err instanceof ApiError && err.status === 404) && failureCount < 1,
  });

  // Graceful 404 recovery via sonner toast
  useEffect(() => {
    if (
      parentId !== null &&
      queryError instanceof ApiError &&
      queryError.status === 404
    ) {
      toast.info("That list is no longer available. Returned to All Lists.");
      onSelectParent(null, { replace: true });
    }
  }, [parentId, queryError, onSelectParent]);

  const createMutation = useMutation({
    mutationFn: (payload: {
      title: string;
      is_list: boolean;
      due_date: string | null;
    }) => todosApi.create({ parent_id: parentId, ...payload }),
    onMutate: () => setMutationError(null),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["todos"] });
    },
    onError: (err) => {
      setMutationError(
        err instanceof Error ? err.message : "Failed to create item"
      );
    },
  });

  const toggleMutation = useMutation({
    mutationFn: (task: TodoNode) =>
      todosApi.update(task.id, { is_completed: !task.is_completed }),
    onMutate: async (task) => {
      setMutationError(null);
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<TodoViewResponse>(queryKey);

      if (previous) {
        const nextCompleted = !task.is_completed;
        const delta = nextCompleted ? 1 : -1;
        const updatedItems = previous.items.map((item) =>
          item.id === task.id
            ? {
                ...item,
                is_completed: nextCompleted,
                completed_tasks: nextCompleted ? 1 : 0,
                completion_percent: nextCompleted ? 100 : 0,
              }
            : item
        );

        const updatedCurrent = previous.current
          ? (() => {
              const total = previous.current.total_tasks;
              const completed = Math.max(
                0,
                Math.min(total, previous.current.completed_tasks + delta)
              );
              return {
                ...previous.current,
                completed_tasks: completed,
                completion_percent:
                  total > 0 ? Math.round((completed / total) * 100) : 0,
              };
            })()
          : null;

        queryClient.setQueryData<TodoViewResponse>(queryKey, {
          ...previous,
          current: updatedCurrent,
          items: updatedItems,
        });
      }

      return { previous };
    },
    onError: (err, _task, context) => {
      if (context?.previous) {
        queryClient.setQueryData(queryKey, context.previous);
      }
      setMutationError(
        err instanceof Error ? err.message : "Failed to update task"
      );
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["todos"] });
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: number;
      payload: { title?: string; due_date?: string | null };
    }) => todosApi.update(id, payload),
    onMutate: () => setMutationError(null),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["todos"] });
    },
    onError: (err) => {
      setMutationError(
        err instanceof Error ? err.message : "Failed to update item"
      );
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => todosApi.remove(id),
    onMutate: () => setMutationError(null),
    onSuccess: async () => {
      setPendingDelete(null);
      await queryClient.invalidateQueries({ queryKey: ["todos"] });
    },
    onError: (err) => {
      setMutationError(
        err instanceof Error ? err.message : "Failed to delete item"
      );
    },
  });

  const items = view?.items ?? [];
  const lists = items.filter((item) => item.is_list);
  const tasks = items.filter((item) => !item.is_list);
  const current = view?.current ?? null;
  const currentComplete =
    current !== null &&
    current.total_tasks > 0 &&
    current.completion_percent === 100;

  const visibleError =
    mutationError ??
    (queryError &&
    !(queryError instanceof ApiError && queryError.status === 404)
      ? queryError instanceof Error
        ? queryError.message
        : "Failed to load lists"
      : null);

  function handleRequestDelete(node: TodoNode) {
    if (node.is_list && node.child_count > 0) {
      setPendingDelete(node);
    } else {
      deleteMutation.mutate(node.id);
    }
  }

  return (
    <section className="flex flex-col gap-4">
      <TodoBreadcrumbs
        parentId={parentId}
        breadcrumbs={view?.breadcrumbs ?? []}
        onNavigate={(id) => onSelectParent(id)}
      />

      {current && (
        <div className="sefirah-card rounded-2xl p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => onSelectParent(current.parent_id ?? null)}
                aria-label="Go up one level"
                className="crimson-pill flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"
              >
                <ArrowLeft className="h-4 w-4 text-crimson-flare" />
              </button>
              <div className="min-w-0">
                <h2
                  dir="auto"
                  className="font-mystic bidi-text truncate text-lg font-semibold text-ink-parchment"
                >
                  {current.title}
                </h2>
                <p className="text-xs text-ink-silver tabular-nums">
                  {current.total_tasks === 0
                    ? "No descendant tasks yet"
                    : `${current.completed_tasks} of ${current.total_tasks} tasks complete`}
                </p>
              </div>
            </div>
            <span
              className={`shrink-0 rounded-full border px-3 py-1 text-xs font-bold tabular-nums ${
                currentComplete
                  ? "border-astral-gold/55 bg-astral-gold/15 text-astral-gold"
                  : "border-crimson-flare/45 bg-crimson-star/20 text-ink-parchment"
              }`}
            >
              {current.completion_percent}%
            </span>
          </div>

          <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-fog-abyss/90 ring-1 ring-ink-silver/15">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                currentComplete
                  ? "bg-gradient-to-r from-astral-gold/75 via-astral-gold to-ink-parchment shadow-[0_0_12px_rgba(200,169,110,0.55)]"
                  : "progress-crimson-fill"
              }`}
              style={{ width: `${current.completion_percent}%` }}
            />
          </div>
        </div>
      )}

      <TodoComposer
        parentId={parentId}
        submitting={createMutation.isPending}
        onCreate={async (payload) => {
          await createMutation.mutateAsync(payload);
        }}
      />

      {visibleError && (
        <div className="rounded-xl border border-crimson-flare/50 bg-crimson-deep/65 px-4 py-2.5 text-xs text-ink-parchment">
          {visibleError}
        </div>
      )}

      <div key={parentId ?? "root"} className="mist-emerge">
        {isLoading ? (
          <div className="sefirah-card flex items-center justify-center gap-2.5 rounded-2xl py-12 text-sm text-ink-silver">
            <CrimsonStar size={14} pulse />
            <span>Summoning constellations...</span>
          </div>
        ) : items.length === 0 ? (
          <div className="sefirah-card flex flex-col items-center justify-center gap-3 rounded-2xl px-6 py-12 text-center">
            <div className="flex w-36 items-center gap-2">
              <span className="h-px flex-1 bg-gradient-to-r from-transparent via-ink-silver/30 to-transparent" />
              <CrimsonStar size={16} pulse />
              <span className="h-px flex-1 bg-gradient-to-r from-transparent via-ink-silver/30 to-transparent" />
            </div>
            <p className="font-mystic text-sm font-medium text-ink-parchment">
              {parentId === null
                ? "No constellations above the gray fog"
                : "This chamber is empty"}
            </p>
            <p className="text-xs text-ink-ash">
              {parentId === null
                ? "Ignite your first crimson star list above."
                : "Add a task or nest a sub-list to any depth."}
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {lists.length > 0 && (
              <div className="flex flex-col gap-2.5">
                {parentId !== null && (
                  <p className="px-1 text-[11px] font-semibold uppercase tracking-widest text-ink-ash tabular-nums">
                    Sub-lists ({lists.length})
                  </p>
                )}
                {lists.map((node) => (
                  <TodoListCard
                    key={node.id}
                    node={node}
                    busy={updateMutation.isPending || deleteMutation.isPending}
                    onOpen={(id) => onSelectParent(id)}
                    onRename={async (id, title) => {
                      await updateMutation.mutateAsync({
                        id,
                        payload: { title },
                      });
                    }}
                    onRequestDelete={handleRequestDelete}
                  />
                ))}
              </div>
            )}

            {tasks.length > 0 && (
              <div className="flex flex-col gap-2">
                <p className="px-1 text-[11px] font-semibold uppercase tracking-widest text-ink-ash tabular-nums">
                  Tasks ({tasks.length})
                </p>
                {tasks.map((task) => (
                  <TodoTaskRow
                    key={task.id}
                    task={task}
                    busy={
                      (toggleMutation.isPending &&
                        toggleMutation.variables?.id === task.id) ||
                      updateMutation.isPending ||
                      deleteMutation.isPending
                    }
                    onToggle={(t) => toggleMutation.mutate(t)}
                    onUpdate={async (id, payload) => {
                      await updateMutation.mutateAsync({ id, payload });
                    }}
                    onRequestDelete={handleRequestDelete}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete Nested List"
        description={
          pendingDelete ? (
            <>
              Delete &ldquo;
              <bdi dir="auto" className="bidi-isolate font-medium text-ink-parchment">
                {pendingDelete.title}
              </bdi>
              &rdquo; and all {pendingDelete.child_count} nested item(s) inside
              it? This cannot be undone.
            </>
          ) : (
            ""
          )
        }
        confirmLabel="Delete List"
        loading={deleteMutation.isPending}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) deleteMutation.mutate(pendingDelete.id);
        }}
      />
    </section>
  );
}
