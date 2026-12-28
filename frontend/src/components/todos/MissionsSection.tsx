import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  BookOpen,
  Calendar as CalendarIcon,
  Check,
  ChevronDown,
  ChevronUp,
  Sparkles,
} from "lucide-react";
import { todosApi } from "../../api";
import {
  formatMissionPeriod,
  formatShortDueDate,
} from "../../lib/agentFormatters";
import { logCompletedTaskToJournal } from "../../lib/journalActivityLog";
import type {
  MissionBucket,
  MissionCadence,
  MissionsResponse,
  TodoNode,
} from "../../types";
import { CrimsonStar } from "../ui/CrimsonStar";

interface MissionsSectionProps {
  userId: number;
  timezone: string;
  missions: MissionsResponse | undefined;
  isLoading: boolean;
  error: unknown;
  onOpenWikiPage?: (pageId: string) => void;
}

const CADENCE_TABS: Array<{ id: MissionCadence; label: string }> = [
  { id: "daily", label: "Daily" },
  { id: "weekly", label: "Weekly" },
  { id: "monthly", label: "Monthly" },
];

function sortMissionTasks(tasks: TodoNode[]): TodoNode[] {
  return [...tasks].sort((a, b) => {
    if (a.is_completed !== b.is_completed) return a.is_completed ? 1 : -1;
    if (a.position !== b.position) return a.position - b.position;
    return a.id - b.id;
  });
}

function updateBucketOptimistically(
  bucket: MissionBucket,
  taskId: number,
  nextCompleted: boolean
): MissionBucket {
  const updatedTasks = sortMissionTasks(
    bucket.tasks.map((t) =>
      t.id === taskId
        ? {
            ...t,
            is_completed: nextCompleted,
            completed_at: nextCompleted ? new Date().toISOString() : null,
            completed_tasks: nextCompleted ? 1 : 0,
            completion_percent: nextCompleted ? 100 : 0,
          }
        : t
    )
  );
  const total = updatedTasks.length;
  const completed = updatedTasks.filter((t) => t.is_completed).length;
  return {
    ...bucket,
    tasks: updatedTasks,
    total_tasks: total,
    completed_tasks: completed,
    completion_percent: total > 0 ? Math.round((completed / total) * 100) : 0,
  };
}

export function MissionsSection({
  userId,
  timezone,
  missions,
  isLoading,
  error,
  onOpenWikiPage,
}: MissionsSectionProps) {
  const queryClient = useQueryClient();
  const [cadence, setCadence] = useState<MissionCadence>("daily");
  const [expandedReasonIds, setExpandedReasonIds] = useState<Set<number>>(
    () => new Set()
  );

  const toggleMutation = useMutation({
    mutationFn: ({ task }: { task: TodoNode; bucketTitle: string }) =>
      todosApi.update(task.id, { is_completed: !task.is_completed }),
    onMutate: async ({ task }) => {
      await queryClient.cancelQueries({ queryKey: ["todos", "missions"] });
      const previous = queryClient.getQueryData<MissionsResponse>([
        "todos",
        "missions",
      ]);

      if (previous) {
        const nextCompleted = !task.is_completed;
        queryClient.setQueryData<MissionsResponse>(["todos", "missions"], {
          daily: updateBucketOptimistically(
            previous.daily,
            task.id,
            nextCompleted
          ),
          weekly: updateBucketOptimistically(
            previous.weekly,
            task.id,
            nextCompleted
          ),
          monthly: updateBucketOptimistically(
            previous.monthly,
            task.id,
            nextCompleted
          ),
        });
      }

      return { previous };
    },
    onSuccess: (updatedNode, { task, bucketTitle }) => {
      if (!task.is_completed && updatedNode.is_completed) {
        void logCompletedTaskToJournal(userId, timezone, {
          id: updatedNode.id,
          title: updatedNode.title,
          listPath: `Missions / ${bucketTitle}`,
          completedAt: updatedNode.completed_at,
        }).catch((err) => {
          console.error("Failed to record completed mission in journal:", err);
        });
      }
    },
    onError: (err, _vars, context) => {
      if (context?.previous) {
        queryClient.setQueryData(["todos", "missions"], context.previous);
      }
      toast.error(
        err instanceof Error ? err.message : "Failed to update mission"
      );
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["todos"] });
    },
  });

  function toggleReason(id: number) {
    setExpandedReasonIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const activeBucket: MissionBucket | null = missions
    ? missions[cadence]
    : null;
  const tasks = sortMissionTasks(activeBucket?.tasks ?? []);
  const activeTasks = tasks.filter((t) => !t.is_completed);
  const completedTasks = tasks.filter((t) => t.is_completed);
  const isComplete =
    activeBucket !== null &&
    activeBucket.total_tasks > 0 &&
    activeBucket.completion_percent === 100;

  return (
    <div className="mist-emerge flex flex-col gap-3.5">
      {/* Cadence Switcher: Daily | Weekly | Monthly */}
      <div
        role="tablist"
        aria-label="Mission cadence"
        className="sefirah-card grid grid-cols-3 gap-1.5 rounded-2xl p-1.5"
      >
        {CADENCE_TABS.map((tab) => {
          const bucket = missions?.[tab.id];
          const selected = cadence === tab.id;
          const tabDone =
            bucket !== undefined &&
            bucket.total_tasks > 0 &&
            bucket.completion_percent === 100;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setCadence(tab.id)}
              className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-medium transition ${
                selected ? "crimson-pill-active" : "crimson-pill"
              }`}
            >
              <span>{tab.label}</span>
              {bucket && bucket.total_tasks > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                    tabDone
                      ? "bg-astral-gold/20 text-astral-gold"
                      : "bg-fog-abyss/60 text-ink-silver"
                  }`}
                >
                  {bucket.completed_tasks}/{bucket.total_tasks}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {error ? (
        <div className="rounded-xl border border-crimson-flare/50 bg-crimson-deep/65 px-4 py-2.5 text-xs text-ink-parchment">
          {error instanceof Error ? error.message : "Failed to load missions."}
        </div>
      ) : null}

      {isLoading ? (
        <div className="sefirah-card flex items-center justify-center gap-2.5 rounded-2xl py-12 text-sm text-ink-silver">
          <CrimsonStar size={14} pulse />
          <span>Gathering routine missions...</span>
        </div>
      ) : (
        <>
          {/* Progress Header Card */}
          <div className="sefirah-card rounded-2xl p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <CrimsonStar
                    size={14}
                    pulse={Boolean(activeBucket && activeBucket.total_tasks > 0 && !isComplete)}
                    variant={isComplete ? "gold" : "crimson"}
                  />
                  <h2 className="font-mystic text-base font-semibold text-ink-parchment sm:text-lg">
                    {activeBucket?.title ?? `${cadence[0].toUpperCase()}${cadence.slice(1)} Missions`}
                  </h2>
                </div>
                <p className="mt-1 text-xs text-ink-silver tabular-nums">
                  <span className="text-astral-gold">
                    {formatMissionPeriod(cadence, activeBucket?.mission_period)}
                  </span>
                  {activeBucket && activeBucket.total_tasks > 0 && (
                    <>
                      {" "}
                      · {activeBucket.completed_tasks} of{" "}
                      {activeBucket.total_tasks} complete
                    </>
                  )}
                </p>
              </div>

              <div className="flex items-center gap-2">
                {onOpenWikiPage && (
                  <button
                    type="button"
                    onClick={() => onOpenWikiPage(`missions/${cadence}`)}
                    title={`Open wiki/missions/${cadence}.md in Library`}
                    className="crimson-pill inline-flex min-h-10 items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs text-ink-silver hover:text-ink-parchment"
                  >
                    <BookOpen className="h-3.5 w-3.5 text-astral-gold" />
                    <span>Library Log</span>
                  </button>
                )}
                <span
                  className={`shrink-0 rounded-full border px-3 py-1 text-xs font-bold tabular-nums ${
                    isComplete
                      ? "border-astral-gold/55 bg-astral-gold/15 text-astral-gold"
                      : "border-crimson-flare/45 bg-crimson-star/20 text-ink-parchment"
                  }`}
                >
                  {activeBucket?.completion_percent ?? 0}%
                </span>
              </div>
            </div>

            <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-fog-abyss/90 ring-1 ring-ink-silver/15">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  isComplete
                    ? "bg-gradient-to-r from-astral-gold/75 via-astral-gold to-ink-parchment shadow-[0_0_12px_rgba(200,169,110,0.55)]"
                    : "progress-crimson-fill"
                }`}
                style={{ width: `${activeBucket?.completion_percent ?? 0}%` }}
              />
            </div>
          </div>

          {/* Missions List or Empty State */}
          {tasks.length === 0 ? (
            <div className="sefirah-card flex flex-col items-center justify-center gap-3 rounded-2xl px-6 py-10 text-center">
              <Sparkles className="h-5 w-5 text-astral-gold" />
              <p className="font-mystic text-sm font-medium text-ink-parchment">
                No {cadence} missions active yet
              </p>
              <p className="max-w-sm text-xs leading-relaxed text-ink-ash">
                Connect your Wiki Librarian via{" "}
                <span className="text-ink-silver">Account -&gt; AI Agents</span>{" "}
                to automatically generate {cadence === "weekly" ? "Shabbat-refreshed weekly" : cadence}{" "}
                routine missions grounded in your vault.
              </p>
              {onOpenWikiPage && (
                <button
                  type="button"
                  onClick={() => onOpenWikiPage(`missions/${cadence}`)}
                  className="crimson-pill mt-1 inline-flex min-h-11 items-center gap-1.5 rounded-xl px-4 py-2 text-xs text-ink-parchment"
                >
                  <BookOpen className="h-3.5 w-3.5 text-astral-gold" />
                  View wiki/missions/{cadence}.md
                </button>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {activeTasks.map((task) => (
                <MissionTaskRow
                  key={task.id}
                  task={task}
                  busy={
                    toggleMutation.isPending &&
                    toggleMutation.variables?.task.id === task.id
                  }
                  reasonExpanded={expandedReasonIds.has(task.id)}
                  onToggleReason={() => toggleReason(task.id)}
                  onToggle={() =>
                    toggleMutation.mutate({
                      task,
                      bucketTitle: activeBucket?.title ?? "Missions",
                    })
                  }
                />
              ))}

              {completedTasks.length > 0 && (
                <div className="flex flex-col gap-2">
                  {activeTasks.length > 0 && (
                    <p className="mt-1 px-1 text-[10px] font-semibold uppercase tracking-widest text-ink-ash/80 tabular-nums">
                      Completed ({completedTasks.length})
                    </p>
                  )}
                  {completedTasks.map((task) => (
                    <MissionTaskRow
                      key={task.id}
                      task={task}
                      busy={
                        toggleMutation.isPending &&
                        toggleMutation.variables?.task.id === task.id
                      }
                      reasonExpanded={expandedReasonIds.has(task.id)}
                      onToggleReason={() => toggleReason(task.id)}
                      onToggle={() =>
                        toggleMutation.mutate({
                          task,
                          bucketTitle: activeBucket?.title ?? "Missions",
                        })
                      }
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

interface MissionTaskRowProps {
  task: TodoNode;
  busy: boolean;
  reasonExpanded: boolean;
  onToggleReason: () => void;
  onToggle: () => void;
}

function MissionTaskRow({
  task,
  busy,
  reasonExpanded,
  onToggleReason,
  onToggle,
}: MissionTaskRowProps) {
  const dueLabel = formatShortDueDate(task.due_date);
  const reason = task.agent_reason?.trim() || null;

  return (
    <div className="sefirah-card sefirah-card-interactive flex items-start gap-2 rounded-2xl px-3 py-2.5">
      <button
        type="button"
        role="checkbox"
        aria-checked={task.is_completed}
        aria-label={`Mark "${task.title}" ${task.is_completed ? "incomplete" : "complete"}`}
        disabled={busy}
        onClick={onToggle}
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

      <div className="min-w-0 flex-1 py-1">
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

        {dueLabel && (
          <span className="mt-1 inline-flex items-center gap-1 text-[11px] text-astral-gold tabular-nums">
            <CalendarIcon className="h-3 w-3" />
            {dueLabel}
          </span>
        )}

        {reason && (
          <button
            type="button"
            onClick={onToggleReason}
            aria-expanded={reasonExpanded}
            className="mt-1.5 flex w-full items-start gap-1.5 rounded-lg bg-fog-abyss/50 px-2.5 py-1.5 text-left text-[11px] text-ink-silver transition hover:bg-fog-abyss/80 hover:text-ink-parchment"
          >
            <span className="shrink-0 font-semibold text-astral-gold">Why:</span>
            <span
              dir="auto"
              className={`bidi-text min-w-0 flex-1 leading-snug ${
                reasonExpanded ? "whitespace-pre-wrap break-words" : "truncate"
              }`}
            >
              {reason}
            </span>
            {reasonExpanded ? (
              <ChevronUp className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-ash" />
            ) : (
              <ChevronDown className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-ash" />
            )}
          </button>
        )}
      </div>
    </div>
  );
}
