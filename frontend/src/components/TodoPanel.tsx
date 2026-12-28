import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { toast } from "sonner";
import { ArrowLeft, ListTree, Sparkles } from "lucide-react";
import { ApiError, todosApi } from "../api";
import { logCompletedTaskToJournal } from "../lib/journalActivityLog";
import type { TodoNode, TodoViewResponse } from "../types";
import { LibrarianProposalsBanner } from "./agent/LibrarianProposalsBanner";
import { ConfirmDialog } from "./ui/ConfirmDialog";
import { CrimsonStar } from "./ui/CrimsonStar";
import { MissionsSection } from "./todos/MissionsSection";
import { TodoBreadcrumbs } from "./todos/TodoBreadcrumbs";
import { TodoComposer } from "./todos/TodoComposer";
import { TodoListCard } from "./todos/TodoListCard";
import { TodoTaskRow } from "./todos/TodoTaskRow";

interface TodoPanelProps {
  userId: number;
  timezone: string;
  parentId: number | null;
  onSelectParent: (
    parentId: number | null,
    options?: { replace?: boolean }
  ) => void;
  onOpenWikiPage?: (pageId: string) => void;
}

function sortTodoItems(items: TodoNode[]): TodoNode[] {
  return [...items].sort((a, b) => {
    const groupA = a.is_list ? 0 : a.is_completed ? 2 : 1;
    const groupB = b.is_list ? 0 : b.is_completed ? 2 : 1;
    if (groupA !== groupB) return groupA - groupB;
    if (a.position !== b.position) return a.position - b.position;
    return a.id - b.id;
  });
}

export function TodoPanel({
  userId,
  timezone,
  parentId,
  onSelectParent,
  onOpenWikiPage,
}: TodoPanelProps) {
  const queryClient = useQueryClient();
  const [subView, setSubView] = useState<"lists" | "missions">("lists");
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<TodoNode | null>(null);

  const queryKey = ["todos", parentId] as const;

  const missionsQuery = useQuery({
    queryKey: ["todos", "missions"],
    queryFn: ({ signal }) => todosApi.getMissions(signal),
    staleTime: 30_000,
  });

  // If URL drills into a specific list while on Missions, return to My Lists cleanly
  useEffect(() => {
    if (parentId !== null) {
      setSubView("lists");
    }
  }, [parentId]);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 140, tolerance: 6 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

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
        const updatedItems = sortTodoItems(
          previous.items.map((item) =>
            item.id === task.id
              ? {
                  ...item,
                  is_completed: nextCompleted,
                  completed_at: nextCompleted ? new Date().toISOString() : null,
                  completed_tasks: nextCompleted ? 1 : 0,
                  completion_percent: nextCompleted ? 100 : 0,
                }
              : item
          )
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

      return { previous, targetKey: queryKey };
    },
    onSuccess: (updatedNode, originalTask) => {
      if (!originalTask.is_completed && updatedNode.is_completed) {
        const listPath = (view?.breadcrumbs ?? []).map((b) => b.title).join(" / ");
        void logCompletedTaskToJournal(userId, timezone, {
          id: updatedNode.id,
          title: updatedNode.title,
          listPath,
          completedAt: updatedNode.completed_at,
        }).catch((err) => {
          console.error("Failed to record completed task in journal:", err);
        });
      }
    },
    onError: (err, _task, context) => {
      if (context?.previous) {
        queryClient.setQueryData(context.targetKey, context.previous);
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

  const reorderMutation = useMutation({
    mutationFn: ({
      targetParentId,
      orderedIds,
    }: {
      targetParentId: number | null;
      orderedIds: number[];
      previous?: TodoViewResponse;
    }) => todosApi.reorder(targetParentId, orderedIds),
    onError: (err, variables) => {
      if (variables.previous) {
        queryClient.setQueryData(
          ["todos", variables.targetParentId],
          variables.previous
        );
      }
      setMutationError(
        err instanceof Error ? err.message : "Failed to reorder items"
      );
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["todos"] });
    },
  });

  const items = sortTodoItems(view?.items ?? []);
  const lists = items.filter((item) => item.is_list);
  const activeTasks = items.filter((item) => !item.is_list && !item.is_completed);
  const completedTasks = items.filter((item) => !item.is_list && item.is_completed);
  const allTasks = [...activeTasks, ...completedTasks];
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

  function handleGroupDragEnd(group: TodoNode[], event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const oldIndex = group.findIndex((item) => item.id === active.id);
    const newIndex = group.findIndex((item) => item.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;

    const reorderedGroup = arrayMove(group, oldIndex, newIndex);
    const orderedIds = reorderedGroup.map((item) => item.id);
    const posById = new Map<number, number>();
    orderedIds.forEach((id, idx) => posById.set(id, idx));

    const previous = queryClient.getQueryData<TodoViewResponse>(queryKey);
    if (previous) {
      const nextItems = sortTodoItems(
        previous.items.map((item) =>
          posById.has(item.id)
            ? { ...item, position: posById.get(item.id)! }
            : item
        )
      );
      queryClient.setQueryData<TodoViewResponse>(queryKey, {
        ...previous,
        items: nextItems,
      });
    }

    setMutationError(null);
    reorderMutation.mutate({
      targetParentId: parentId,
      orderedIds,
      previous,
    });
  }

  const missionsData = missionsQuery.data;
  const missionsBadge = (() => {
    if (!missionsData) return null;
    if (missionsData.daily.total_tasks > 0) {
      return {
        completed: missionsData.daily.completed_tasks,
        total: missionsData.daily.total_tasks,
        complete: missionsData.daily.completion_percent === 100,
      };
    }
    const total =
      missionsData.daily.total_tasks +
      missionsData.weekly.total_tasks +
      missionsData.monthly.total_tasks;
    if (total === 0) return null;
    const completed =
      missionsData.daily.completed_tasks +
      missionsData.weekly.completed_tasks +
      missionsData.monthly.completed_tasks;
    return { completed, total, complete: completed === total };
  })();

  return (
    <section className="flex flex-col gap-4">
      <LibrarianProposalsBanner targetType="todo" />

      {/* Segmented Switcher: My Lists | ✦ Missions */}
      <div
        role="tablist"
        aria-label="Lists section"
        className="sefirah-card grid grid-cols-2 gap-1.5 rounded-2xl p-1.5"
      >
        <button
          type="button"
          role="tab"
          aria-selected={subView === "lists"}
          onClick={() => setSubView("lists")}
          className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium transition ${
            subView === "lists" ? "crimson-pill-active" : "crimson-pill"
          }`}
        >
          <ListTree className="h-3.5 w-3.5" />
          <span>My Lists</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subView === "missions"}
          onClick={() => setSubView("missions")}
          className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium transition ${
            subView === "missions" ? "crimson-pill-active" : "crimson-pill"
          }`}
        >
          <Sparkles className="h-3.5 w-3.5 text-astral-gold" />
          <span>✦ Missions</span>
          {missionsBadge && (
            <span
              className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                missionsBadge.complete
                  ? "bg-astral-gold/20 text-astral-gold"
                  : "bg-fog-abyss/60 text-ink-silver"
              }`}
            >
              {missionsBadge.completed}/{missionsBadge.total}
            </span>
          )}
        </button>
      </div>

      {subView === "missions" ? (
        <MissionsSection
          userId={userId}
          timezone={timezone}
          missions={missionsQuery.data}
          isLoading={missionsQuery.isLoading}
          error={missionsQuery.error}
          onOpenWikiPage={onOpenWikiPage}
        />
      ) : (
        <>
          <TodoBreadcrumbs
            parentId={parentId}
            breadcrumbs={view?.breadcrumbs ?? []}
            onNavigate={(id) => onSelectParent(id)}
          />

          {current && (
            <div className="sefirah-card rounded-2xl p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <button
                    type="button"
                    onClick={() => onSelectParent(current.parent_id ?? null)}
                    aria-label="Go up one level"
                    className="crimson-pill flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"
                  >
                    <ArrowLeft className="h-4 w-4 text-crimson-flare" />
                  </button>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2
                        dir="auto"
                        className="font-mystic bidi-text line-clamp-2 break-words text-lg font-semibold leading-snug text-ink-parchment"
                      >
                        {current.title}
                      </h2>
                      {current.created_by === "agent" && (
                        <span
                          title="Managed by AI Librarian"
                          className="shrink-0 rounded-full border border-astral-gold/40 bg-astral-gold/12 px-2 py-0.5 text-[10px] font-semibold text-astral-gold"
                        >
                          ✦ AI
                        </span>
                      )}
                    </div>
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
                    <DndContext
                      sensors={sensors}
                      collisionDetection={closestCenter}
                      onDragEnd={(event) => handleGroupDragEnd(lists, event)}
                    >
                      <SortableContext
                        items={lists.map((item) => item.id)}
                        strategy={verticalListSortingStrategy}
                      >
                        <div className="flex flex-col gap-2.5">
                          {lists.map((node) => (
                            <TodoListCard
                              key={node.id}
                              node={node}
                              draggable={lists.length > 1}
                              busy={
                                updateMutation.isPending ||
                                deleteMutation.isPending
                              }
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
                      </SortableContext>
                    </DndContext>
                  </div>
                )}

                {allTasks.length > 0 && (
                  <div className="flex flex-col gap-2">
                    <p className="px-1 text-[11px] font-semibold uppercase tracking-widest text-ink-ash tabular-nums">
                      Tasks ({allTasks.length})
                    </p>

                    {activeTasks.length > 0 && (
                      <DndContext
                        sensors={sensors}
                        collisionDetection={closestCenter}
                        onDragEnd={(event) =>
                          handleGroupDragEnd(activeTasks, event)
                        }
                      >
                        <SortableContext
                          items={activeTasks.map((item) => item.id)}
                          strategy={verticalListSortingStrategy}
                        >
                          <div className="flex flex-col gap-2">
                            {activeTasks.map((task) => (
                              <TodoTaskRow
                                key={task.id}
                                task={task}
                                draggable={activeTasks.length > 1}
                                busy={
                                  (toggleMutation.isPending &&
                                    toggleMutation.variables?.id === task.id) ||
                                  updateMutation.isPending ||
                                  deleteMutation.isPending
                                }
                                onToggle={(t) => toggleMutation.mutate(t)}
                                onUpdate={async (id, payload) => {
                                  await updateMutation.mutateAsync({
                                    id,
                                    payload,
                                  });
                                }}
                                onRequestDelete={handleRequestDelete}
                              />
                            ))}
                          </div>
                        </SortableContext>
                      </DndContext>
                    )}

                    {completedTasks.length > 0 && (
                      <div className="flex flex-col gap-2">
                        {activeTasks.length > 0 && (
                          <p className="mt-1 px-1 text-[10px] font-semibold uppercase tracking-widest text-ink-ash/80 tabular-nums">
                            Completed ({completedTasks.length})
                          </p>
                        )}
                        {completedTasks.map((task) => (
                          <TodoTaskRow
                            key={task.id}
                            task={task}
                            draggable={false}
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
            )}
          </div>
        </>
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete Nested List"
        description={
          pendingDelete ? (
            <>
              Delete &ldquo;
              <bdi
                dir="auto"
                className="bidi-isolate font-medium text-ink-parchment"
              >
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
