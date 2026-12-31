import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import {
  WikiActionsPermissionError,
  WikiReconnectRequiredError,
  pollWikiWorkflowRun,
  type WikiWorkflowRunStatus,
} from "../../lib/githubWiki";
import type { WikiWorkflowName } from "../../types";

const WORKFLOW_POLL_MAX_MS = 5 * 60 * 1000;

export function WorkflowActionsPermissionHelp({
  onOpenAccount,
}: {
  onOpenAccount?: () => void;
}) {
  return (
    <div className="chat-workflow-perm-help">
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#f7d6ad]" />
        <div className="text-[11.5px] leading-relaxed">
          Your Library token needs <strong>Actions: Read and write</strong>{" "}
          permission to trigger and monitor GitHub Actions workflows. Update
          your <code>Endeavor-Library</code> Fine-Grained PAT on GitHub and
          reconnect in <strong>Account -&gt; Integrations</strong>.
        </div>
      </div>
      {onOpenAccount && (
        <button
          type="button"
          onClick={onOpenAccount}
          className="chat-btn-no mt-2"
        >
          Open Account
        </button>
      )}
    </div>
  );
}

export interface WorkflowDispatchStatusPanelProps {
  userId?: number;
  drawerOpen: boolean;
  workflow: WikiWorkflowName;
  dispatchedAt: string;
  onSyncWorkflowLibrary?: (workflow: WikiWorkflowName) => Promise<void>;
  onOpenAccount?: () => void;
}

export function WorkflowDispatchStatusPanel({
  userId,
  drawerOpen,
  workflow,
  dispatchedAt,
  onSyncWorkflowLibrary,
  onOpenAccount,
}: WorkflowDispatchStatusPanelProps) {
  const [run, setRun] = useState<WikiWorkflowRunStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [synced, setSynced] = useState(false);
  const [permissionError, setPermissionError] = useState<string | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const pollCountRef = useRef(0);

  const checkOnce = useCallback(
    async (signal?: AbortSignal) => {
      if (userId == null) return "stop" as const;
      setChecking(true);
      try {
        const latest = await pollWikiWorkflowRun(
          userId,
          workflow,
          dispatchedAt,
          signal
        );
        if (signal?.aborted) return "stop" as const;
        setPollError(null);
        setPermissionError(null);
        if (latest) {
          setRun(latest);
          if (latest.status === "completed") {
            setTimedOut(false);
            return "completed" as const;
          }
        }
        return "continue" as const;
      } catch (err) {
        if (signal?.aborted) return "stop" as const;
        if (err instanceof WikiActionsPermissionError) {
          setPermissionError(err.message);
          return "stop" as const;
        }
        if (err instanceof WikiReconnectRequiredError) {
          setPollError(err.message);
          return "stop" as const;
        }
        setPollError(
          err instanceof Error ? err.message : "Could not check workflow status."
        );
        return "continue" as const;
      } finally {
        if (!signal?.aborted) {
          setChecking(false);
        }
      }
    },
    [dispatchedAt, userId, workflow]
  );

  useEffect(() => {
    if (!drawerOpen || userId == null) return;
    if (run?.status === "completed" || permissionError) return;

    const triggerMs = Date.parse(dispatchedAt);
    const deadlineMs = Number.isFinite(triggerMs)
      ? triggerMs + WORKFLOW_POLL_MAX_MS
      : Date.now() + WORKFLOW_POLL_MAX_MS;

    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    const controller = new AbortController();

    const scheduleNext = () => {
      if (cancelled) return;
      if (Date.now() >= deadlineMs) {
        setTimedOut(true);
        return;
      }
      const delayMs = pollCountRef.current < 3 ? 5_000 : 10_000;
      timerId = setTimeout(() => {
        void tick();
      }, delayMs);
    };

    const tick = async () => {
      if (cancelled) return;
      pollCountRef.current += 1;
      const outcome = await checkOnce(controller.signal);
      if (cancelled) return;
      if (outcome === "continue") {
        if (Date.now() >= deadlineMs) {
          setTimedOut(true);
        } else {
          scheduleNext();
        }
      }
    };

    // Always perform one immediate check on mount/reopen even if >5 min elapsed so
    // completed runs reflect Completed + Sync Library right away; only add a brief
    // 2.5s registration pause for brand-new dispatches (<10s old).
    const ageMs = Number.isFinite(triggerMs) ? Date.now() - triggerMs : 0;
    const initialDelayMs = ageMs >= 0 && ageMs < 10_000 ? 2_500 : 0;
    timerId = setTimeout(() => {
      void tick();
    }, initialDelayMs);

    return () => {
      cancelled = true;
      controller.abort();
      if (timerId !== null) clearTimeout(timerId);
    };
  }, [checkOnce, dispatchedAt, drawerOpen, permissionError, run?.status, userId]);

  const handleSyncClick = async () => {
    if (!onSyncWorkflowLibrary || syncing) return;
    setSyncing(true);
    try {
      await onSyncWorkflowLibrary(workflow);
      setSynced(true);
    } finally {
      setSyncing(false);
    }
  };

  const hasUnresolvedError = run === null && Boolean(pollError || permissionError);
  const statusTone = hasUnresolvedError
    ? "error"
    : run?.status === "completed"
      ? run.conclusion === "success"
        ? "completed"
        : "failed"
      : run?.status === "in_progress"
        ? "running"
        : "queued";

  const statusText = hasUnresolvedError
    ? permissionError
      ? "Unavailable"
      : "Error"
    : run?.status === "completed"
      ? run.conclusion === "success"
        ? "Completed"
        : run.conclusion === "cancelled"
          ? "Cancelled"
          : "Failed"
      : run?.status === "in_progress"
        ? "In Progress"
        : "Queued";

  return (
    <div className="chat-workflow-status-wrap">
      <div className="chat-workflow-status-row">
        <span className={`chat-workflow-pill tone-${statusTone}`}>
          {(statusTone === "queued" || statusTone === "running") && checking && (
            <Loader2 className="h-3 w-3 animate-spin" />
          )}
          <span>{statusText}</span>
        </span>

        {run?.htmlUrl && (
          <a
            href={run.htmlUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="chat-wiki-open-chip"
          >
            <span>GitHub Run</span>
            <ExternalLink className="h-3 w-3 opacity-75" />
          </a>
        )}

        {run?.status !== "completed" && !permissionError && (
          <button
            type="button"
            disabled={checking}
            onClick={() => {
              setTimedOut(false);
              void checkOnce();
            }}
            className="chat-btn-no"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`}
            />
            <span>Refresh Status</span>
          </button>
        )}

        {run?.status === "completed" && onSyncWorkflowLibrary && (
          <button
            type="button"
            disabled={syncing}
            onClick={() => void handleSyncClick()}
            className="chat-btn-act"
          >
            {syncing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            <span>
              {syncing
                ? "Syncing…"
                : synced
                  ? "Synced Library"
                  : "Sync Library"}
            </span>
          </button>
        )}
      </div>

      {timedOut && run?.status !== "completed" && (
        <p className="text-[11px] leading-relaxed opacity-75">
          Auto-refresh paused after 5 min. Tap Refresh Status to check again.
        </p>
      )}

      {pollError && !permissionError && (
        <p className="text-[11px] leading-relaxed text-[#f6a6ae]">
          {pollError}
        </p>
      )}

      {permissionError && (
        <WorkflowActionsPermissionHelp onOpenAccount={onOpenAccount} />
      )}
    </div>
  );
}
