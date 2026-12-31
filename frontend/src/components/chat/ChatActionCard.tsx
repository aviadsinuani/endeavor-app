import { useState } from "react";
import {
  BookOpen,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Feather,
  FileEdit,
  GitCommitHorizontal,
  Loader2,
  Play,
  RotateCcw,
  Sparkles,
  Trash2,
} from "lucide-react";
import { formatShortDueDate } from "../../lib/agentFormatters";
import { MISSION_CADENCE_LABELS } from "../../lib/chatActions";
import type {
  ChatProposedAction,
  WikiBatchOperation,
  WikiWorkflowName,
} from "../../types";
import type { MessengerStyleMeta } from "./messengerCatalog";
import {
  WorkflowActionsPermissionHelp,
  WorkflowDispatchStatusPanel,
} from "./WorkflowDispatchStatusPanel";

const WORKFLOW_INPUT_LABELS: Record<string, string> = {
  ingest: "Ingest",
  enrich: "Enrich",
  lint: "Lint",
  synthesize: "Synthesize",
  "all-morning": "Morning",
  actions: "Actions",
  "missions-auto": "Missions (Auto)",
  "missions-daily": "Daily Missions",
  "missions-weekly": "Weekly Missions",
  "missions-monthly": "Monthly Missions",
};

function formatWorkflowLabel(
  workflow: WikiWorkflowName | null | undefined,
  inputValue: string | null | undefined,
  customLabel?: string | null
): string {
  if (customLabel?.trim()) return customLabel.trim();
  const base =
    workflow === "librarian-routines.yml"
      ? "Librarian Routines"
      : "Nightly Librarian";
  const suffix = inputValue
    ? WORKFLOW_INPUT_LABELS[inputValue] ?? inputValue
    : "Routine";
  return `${base} · ${suffix}`;
}

function isActionsPermissionMessage(msg: string | null | undefined): boolean {
  if (!msg) return false;
  return /actions:\s*read and write|lacks actions permission/i.test(msg);
}

export interface ChatActionDisplayMeta {
  kicker: string;
  title: string;
  meta: string | null;
  applyLabel: string;
  isDestructive: boolean;
  canUndo: boolean;
  doneText: string;
}

const DATE_TIME_FORMATTER = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const DATE_ONLY_FORMATTER = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
});

function formatCalendarWindow(
  start: string | null | undefined,
  end: string | null | undefined,
  allDay: boolean
): string | null {
  if (!start) return null;
  if (allDay || (/^\d{4}-\d{2}-\d{2}$/.test(start) && !start.includes("T"))) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(start);
    if (m) {
      const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      return `${DATE_ONLY_FORMATTER.format(dt)} (All day)`;
    }
    return `${start} (All day)`;
  }
  const s = new Date(start);
  if (Number.isNaN(s.getTime())) return start;
  const startStr = DATE_TIME_FORMATTER.format(s);
  if (!end) return startStr;
  const e = new Date(end);
  if (Number.isNaN(e.getTime())) return startStr;
  const sameDay =
    s.getFullYear() === e.getFullYear() &&
    s.getMonth() === e.getMonth() &&
    s.getDate() === e.getDate();
  if (sameDay) {
    const hh = String(e.getHours()).padStart(2, "0");
    const mm = String(e.getMinutes()).padStart(2, "0");
    return `${startStr}–${hh}:${mm}`;
  }
  return `${startStr} – ${DATE_TIME_FORMATTER.format(e)}`;
}

function wikiPathToPageId(relPath: string): string {
  return relPath.replace(/^wiki\//i, "").replace(/\.md$/i, "");
}

function formatBatchOpBadge(op: WikiBatchOperation): {
  label: string;
  tone: "create" | "append" | "replace" | "delete";
} {
  if (op.type === "create") return { label: "Create", tone: "create" };
  if (op.type === "delete") return { label: "Delete", tone: "delete" };
  return op.mode === "replace"
    ? { label: "Replace", tone: "replace" }
    : { label: "Append", tone: "append" };
}

export function isActionReversible(action: ChatProposedAction): boolean {
  const res = action.appliedResult;
  if (!res) return false;
  if (action.type === "todo_create" && typeof res.createdTodoId === "number") {
    return true;
  }
  if (
    action.type === "calendar_create" &&
    typeof res.createdEventId === "string" &&
    res.createdEventId.length > 0
  ) {
    return true;
  }
  return false;
}

export function formatChatActionMeta(
  action: ChatProposedAction,
  style: MessengerStyleMeta
): ChatActionDisplayMeta {
  const canUndo = isActionReversible(action);

  switch (action.type) {
    case "todo_create": {
      const due = formatShortDueDate(action.due_date);
      const effectiveIsList =
        action.parent_id == null ? true : Boolean(action.is_list);
      const coercedToList = action.parent_id == null && !action.is_list;
      const kind = effectiveIsList ? "Create List" : "Add Task";
      const kickerParts = [style.taskKicker, kind];
      if (due) kickerParts.push(`Due ${due}`);
      const title =
        action.title?.trim() || (effectiveIsList ? "New List" : "New Task");
      return {
        kicker: kickerParts.join(" · "),
        title,
        meta: coercedToList
          ? "No parent list selected — will create a top-level List"
          : null,
        applyLabel: style.applyLabel,
        isDestructive: false,
        canUndo,
        doneText: effectiveIsList
          ? `Created list "${title}"`
          : `Added task "${title}"`,
      };
    }

    case "todo_update": {
      const due = formatShortDueDate(action.due_date);
      const metaParts: string[] = [];
      if (typeof action.is_completed === "boolean") {
        metaParts.push(
          action.is_completed ? "Mark complete" : "Mark incomplete"
        );
      }
      if (due) metaParts.push(`Due ${due}`);
      const title =
        action.title?.trim() ||
        (action.node_id != null ? `Task #${action.node_id}` : "Update task");
      return {
        kicker: `${style.taskKicker} · Update Task`,
        title,
        meta: metaParts.length > 0 ? metaParts.join(" · ") : null,
        applyLabel: "Update",
        isDestructive: false,
        canUndo: false,
        doneText: `Updated "${title}"`,
      };
    }

    case "todo_delete": {
      const title =
        action.title?.trim() ||
        (action.node_id != null ? `Task #${action.node_id}` : "Delete task");
      return {
        kicker: `${style.taskKicker} · Delete Task`,
        title,
        meta: action.node_id != null ? `Item #${action.node_id}` : null,
        applyLabel: "Delete Task",
        isDestructive: true,
        canUndo: false,
        doneText: `Deleted "${title}"`,
      };
    }

    case "calendar_create": {
      const windowLabel = formatCalendarWindow(
        action.start,
        action.end,
        Boolean(action.all_day)
      );
      const kickerParts = [style.calKicker];
      if (windowLabel) kickerParts.push(windowLabel);
      const title = action.summary?.trim() || "Calendar event";
      return {
        kicker: kickerParts.join(" · "),
        title,
        meta: action.location?.trim() || null,
        applyLabel: style.applyLabel,
        isDestructive: false,
        canUndo,
        doneText: windowLabel
          ? `Scheduled "${title}" (${windowLabel})`
          : `Scheduled "${title}"`,
      };
    }

    case "calendar_update": {
      const windowLabel = formatCalendarWindow(
        action.start,
        action.end,
        Boolean(action.all_day)
      );
      const title = action.summary?.trim() || "Calendar event";
      return {
        kicker: `${style.calKicker} · Update`,
        title,
        meta:
          [windowLabel, action.location?.trim()].filter(Boolean).join(" · ") ||
          null,
        applyLabel: "Update Event",
        isDestructive: false,
        canUndo: false,
        doneText: `Updated "${title}"`,
      };
    }

    case "calendar_delete": {
      const title = action.summary?.trim() || "Calendar event";
      return {
        kicker: `${style.calKicker} · Delete`,
        title,
        meta: null,
        applyLabel: "Delete Event",
        isDestructive: true,
        canUndo: false,
        doneText: `Removed "${title}" from Calendar`,
      };
    }

    case "rulebook_append": {
      const count = action.rule_lines?.length ?? 0;
      const section = action.rule_section?.trim();
      const title =
        count === 1
          ? "Append 1 Librarian directive"
          : `Append ${count} Librarian directives`;
      const savedNote =
        action.appliedResult?.savedTo === "fallback"
          ? "Saved to synced fallback instructions"
          : "Saved to wiki/INSTRUCTIONS.md";
      return {
        kicker: section ? `${style.ruleKicker} · ${section}` : style.ruleKicker,
        title,
        meta: null,
        applyLabel: style.ruleLabel,
        isDestructive: false,
        canUndo: false,
        doneText: savedNote,
      };
    }

    case "wiki_create": {
      const path = action.wiki_path ?? "wiki/page.md";
      return {
        kicker: "Library · Create Wiki Page",
        title: path,
        meta: null,
        applyLabel: "Approve & Create",
        isDestructive: false,
        canUndo: false,
        doneText: `Created ${path}`,
      };
    }

    case "wiki_update": {
      const path = action.wiki_path ?? "wiki/page.md";
      const isReplace = action.wiki_mode === "replace";
      return {
        kicker: isReplace
          ? "Library · Replace Wiki Page"
          : "Library · Append to Wiki Page",
        title: path,
        meta: null,
        applyLabel: isReplace ? "Approve & Replace" : "Approve & Append",
        isDestructive: false,
        canUndo: false,
        doneText: isReplace ? `Updated ${path}` : `Appended to ${path}`,
      };
    }

    case "wiki_delete": {
      const path = action.wiki_path ?? "wiki/page.md";
      return {
        kicker: "Library · Delete Wiki Page",
        title: path,
        meta: null,
        applyLabel: "Delete Page",
        isDestructive: true,
        canUndo: false,
        doneText: `Deleted ${path}`,
      };
    }

    case "wiki_batch": {
      const ops = action.wiki_operations ?? [];
      const changed = action.appliedResult?.changedPaths?.length ?? 0;
      const deleted = action.appliedResult?.deletedPaths?.length ?? 0;
      const appliedTotal = changed + deleted || ops.length;
      const shortSha = action.appliedResult?.commitSha?.slice(0, 7);
      return {
        kicker: `Library Batch · ${ops.length} ${ops.length === 1 ? "file" : "files"}`,
        title:
          action.wiki_batch_summary?.trim() ||
          `Update ${ops.length} Library pages`,
        meta: null,
        applyLabel: `Approve & Commit (${ops.length} ${ops.length === 1 ? "file" : "files"})`,
        isDestructive: ops.some((o) => o.type === "delete"),
        canUndo: false,
        doneText: shortSha
          ? `Committed ${appliedTotal} Library ${appliedTotal === 1 ? "file" : "files"} (${shortSha})`
          : `Committed ${appliedTotal} Library ${appliedTotal === 1 ? "file" : "files"}`,
      };
    }

    case "mission_upsert": {
      const cadence = action.mission_cadence ?? "daily";
      const cadenceLabel = MISSION_CADENCE_LABELS[cadence];
      const count = action.missions?.length ?? 0;
      const isReplace = action.mission_mode === "replace";
      const isClear = isReplace && count === 0;
      return {
        kicker: `✦ Missions · ${cadenceLabel} · ${
          isClear ? "Clear Missions" : isReplace ? "Replace Missions" : "Add Missions"
        }`,
        title: isClear
          ? `Clear all ${cadenceLabel} missions`
          : isReplace
            ? `Replace ${cadenceLabel} missions (${count})`
            : `Add ${count} ${cadenceLabel} ${count === 1 ? "mission" : "missions"}`,
        meta: action.mission_period ? `Period: ${action.mission_period}` : null,
        applyLabel: isClear
          ? "Clear Missions"
          : isReplace
            ? "Replace Missions"
            : "Add Missions",
        isDestructive: isClear,
        canUndo: false,
        doneText: isClear
          ? `Cleared ${cadenceLabel} missions`
          : isReplace
            ? `Replaced ${cadenceLabel} missions (${count})`
            : `Added ${count} ${cadenceLabel} ${count === 1 ? "mission" : "missions"}`,
      };
    }

    case "mission_swap": {
      const cadence = action.mission_cadence ?? "daily";
      const cadenceLabel = MISSION_CADENCE_LABELS[cadence];
      const title = action.title?.trim() || "Replacement mission";
      const due = formatShortDueDate(action.due_date);
      const metaParts = [
        action.replace_node_id != null
          ? `Replaces mission #${action.replace_node_id}`
          : null,
        due ? `Due ${due}` : null,
      ].filter(Boolean);
      return {
        kicker: `✦ Missions · ${cadenceLabel} · Swap Mission`,
        title,
        meta: metaParts.length > 0 ? metaParts.join(" · ") : null,
        applyLabel: "Swap Mission",
        isDestructive: false,
        canUndo: false,
        doneText: `Swapped ${cadenceLabel} mission to "${title}"`,
      };
    }

    case "journal_append": {
      const dateLabel =
        action.appliedResult?.journalDate ||
        action.journal_date ||
        "Today";
      const isLocalOnly = action.appliedResult?.journalSynced === false;
      return {
        kicker: `Journal · ${dateLabel} · Append`,
        title: `Append to Journal (${dateLabel})`,
        meta: null,
        applyLabel: "Append to Journal",
        isDestructive: false,
        canUndo: false,
        doneText: isLocalOnly
          ? `Saved locally to Journal (${dateLabel})`
          : `Appended to Journal (${dateLabel})`,
      };
    }

    case "workflow_dispatch": {
      const wf = action.appliedResult?.workflow ?? action.workflow ?? "nightly-wiki.yml";
      const inputVal = action.appliedResult?.inputValue ?? action.input_value ?? "";
      const friendly = formatWorkflowLabel(wf, inputVal, action.label);
      return {
        kicker: `GitHub Actions · ${wf}`,
        title: friendly,
        meta: inputVal ? `Input: ${inputVal}` : null,
        applyLabel: "Run Routine",
        isDestructive: false,
        canUndo: false,
        doneText: `Dispatched ${friendly}`,
      };
    }
  }
}

interface ChatActionCardProps {
  action: ChatProposedAction;
  styleMeta: MessengerStyleMeta;
  busy: boolean;
  userId?: number;
  drawerOpen?: boolean;
  onApply: (editedAction?: ChatProposedAction) => void;
  onDismiss: () => void;
  onUndo: () => void;
  onRestore: () => void;
  onOpenWikiPage?: (pageId: string) => void;
  onOpenJournalDate?: (dateStr: string) => void;
  onSyncWorkflowLibrary?: (workflow: WikiWorkflowName) => Promise<void>;
  onOpenAccount?: () => void;
}

export function ChatActionCard({
  action,
  styleMeta,
  busy,
  userId,
  drawerOpen = true,
  onApply,
  onDismiss,
  onUndo,
  onRestore,
  onOpenWikiPage,
  onOpenJournalDate,
  onSyncWorkflowLibrary,
  onOpenAccount,
}: ChatActionCardProps) {
  const display = formatChatActionMeta(action, styleMeta);

  // Single wiki preview/edit state
  const [singleExpanded, setSingleExpanded] = useState(false);
  const [draftContent, setDraftContent] = useState(action.wiki_content ?? "");

  // Journal append natural-prose preview/edit state
  const [journalExpanded, setJournalExpanded] = useState(false);
  const [draftJournalText, setDraftJournalText] = useState(
    action.journal_text ?? ""
  );

  // Batch plan state
  const [draftOps, setDraftOps] = useState<WikiBatchOperation[]>(
    () =>
      action.wiki_operations?.map((op) => ({
        ...op,
        included: op.included !== false,
      })) ?? []
  );
  const [draftCommitMessage, setDraftCommitMessage] = useState(
    action.wiki_commit_message ??
      (action.type === "wiki_batch"
        ? `Librarian vault update (${action.wiki_operations?.length ?? 0} files)`
        : "")
  );
  const [expandedOpIds, setExpandedOpIds] = useState<Set<string>>(
    () => new Set()
  );

  const isSingleWikiWrite =
    action.type === "wiki_create" || action.type === "wiki_update";
  const isSingleWiki = isSingleWikiWrite || action.type === "wiki_delete";
  const isWikiBatch = action.type === "wiki_batch";
  const isMissionAction =
    action.type === "mission_upsert" || action.type === "mission_swap";
  const isJournalAppend = action.type === "journal_append";
  const isWorkflowDispatch = action.type === "workflow_dispatch";

  const includedBatchCount = isWikiBatch
    ? draftOps.filter((op) => op.included !== false).length
    : 0;

  function toggleOpExpanded(opId: string) {
    setExpandedOpIds((prev) => {
      const next = new Set(prev);
      if (next.has(opId)) next.delete(opId);
      else next.add(opId);
      return next;
    });
  }

  function toggleOpIncluded(opId: string) {
    setDraftOps((prev) =>
      prev.map((op) =>
        op.id === opId ? { ...op, included: op.included === false } : op
      )
    );
  }

  function updateOpContent(opId: string, content: string) {
    setDraftOps((prev) =>
      prev.map((op) => (op.id === opId ? { ...op, content } : op))
    );
  }

  function handleApplyClick() {
    if (isSingleWikiWrite) {
      onApply({
        ...action,
        wiki_content: draftContent,
      });
      return;
    }
    if (isJournalAppend) {
      onApply({
        ...action,
        journal_text: draftJournalText,
      });
      return;
    }
    if (isWikiBatch) {
      onApply({
        ...action,
        wiki_operations: draftOps,
        wiki_commit_message: draftCommitMessage.trim() || action.wiki_commit_message,
      });
      return;
    }
    onApply();
  }

  if (action.status === "applied") {
    const appliedChanged = action.appliedResult?.changedPaths ?? (
      isSingleWikiWrite && action.appliedResult?.path
        ? [action.appliedResult.path]
        : []
    );
    const shortSha = action.appliedResult?.commitSha?.slice(0, 7);
    const commitUrl = action.appliedResult?.commitUrl;
    const appliedJournalDate =
      action.appliedResult?.journalDate || action.journal_date || null;
    const appliedMissionTrackerPath =
      isMissionAction && action.appliedResult?.vaultTrackerSynced
        ? action.appliedResult.path
        : null;

    return (
      <div className="chat-act-card done">
        <div className="chat-act-done-line">
          <span className="bidi-text min-w-0 flex-1" dir="auto">
            ✦ {display.doneText}
          </span>
          {display.canUndo && (
            <button
              type="button"
              onClick={onUndo}
              disabled={busy}
              className="chat-btn-no shrink-0"
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RotateCcw className="h-3.5 w-3.5" />
              )}
              <span>Undo</span>
            </button>
          )}
          {!display.canUndo &&
            isJournalAppend &&
            appliedJournalDate &&
            onOpenJournalDate && (
              <button
                type="button"
                onClick={() => onOpenJournalDate(appliedJournalDate)}
                className="chat-btn-no shrink-0"
              >
                <Feather className="h-3.5 w-3.5" />
                <span>Open Day</span>
              </button>
            )}
          {!display.canUndo &&
            appliedMissionTrackerPath &&
            onOpenWikiPage && (
              <button
                type="button"
                onClick={() =>
                  onOpenWikiPage(wikiPathToPageId(appliedMissionTrackerPath))
                }
                className="chat-btn-no shrink-0"
              >
                <BookOpen className="h-3.5 w-3.5" />
                <span>Open Log</span>
              </button>
            )}
          {!display.canUndo &&
            !isMissionAction &&
            !isJournalAppend &&
            appliedChanged.length === 1 &&
            onOpenWikiPage && (
              <button
                type="button"
                onClick={() =>
                  onOpenWikiPage(wikiPathToPageId(appliedChanged[0]))
                }
                className="chat-btn-no shrink-0"
              >
                <BookOpen className="h-3.5 w-3.5" />
                <span>Open</span>
              </button>
            )}
        </div>

        {isWikiBatch && (shortSha || appliedChanged.length > 0) && (
          <div className="chat-wiki-applied-links">
            {shortSha && commitUrl && (
              <a
                href={commitUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="chat-wiki-open-chip"
              >
                <GitCommitHorizontal className="h-3.5 w-3.5" />
                <span>{shortSha}</span>
                <ExternalLink className="h-3 w-3 opacity-75" />
              </a>
            )}
            {onOpenWikiPage &&
              appliedChanged.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => onOpenWikiPage(wikiPathToPageId(p))}
                  className="chat-wiki-open-chip"
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  <span>Open {wikiPathToPageId(p)}</span>
                </button>
              ))}
          </div>
        )}

        {action.appliedResult?.note &&
          ((action.type === "rulebook_append" &&
            action.appliedResult.savedTo === "fallback") ||
            (isMissionAction &&
              action.appliedResult.vaultTrackerSynced === false) ||
            (isJournalAppend &&
              action.appliedResult.journalSynced === false)) && (
            <p className="text-[11px] leading-relaxed opacity-80">
              {action.appliedResult.note}
            </p>
          )}

        {isWorkflowDispatch &&
          action.appliedResult?.workflow &&
          action.appliedResult?.dispatchedAt && (
            <WorkflowDispatchStatusPanel
              userId={userId}
              drawerOpen={drawerOpen}
              workflow={action.appliedResult.workflow}
              dispatchedAt={action.appliedResult.dispatchedAt}
              onSyncWorkflowLibrary={onSyncWorkflowLibrary}
              onOpenAccount={onOpenAccount}
            />
          )}
      </div>
    );
  }

  const effectiveApplyLabel = isWikiBatch
    ? `Approve & Commit (${includedBatchCount} ${includedBatchCount === 1 ? "file" : "files"})`
    : display.applyLabel;

  return (
    <div
      className={`chat-act-card ${
        action.status === "dismissed" || action.status === "undone"
          ? "dismissed"
          : ""
      } ${action.status === "failed" ? "failed" : ""}`}
    >
      <div className="chat-act-kicker">{display.kicker}</div>

      {isSingleWiki ? (
        <div className="chat-wiki-path-row">
          <code className="chat-wiki-path-pill">{action.wiki_path}</code>
        </div>
      ) : (
        <div className="chat-act-title bidi-text" dir="auto">
          {display.title}
        </div>
      )}

      {display.meta && (
        <div className="chat-act-reason bidi-text" dir="auto">
          {display.meta}
        </div>
      )}

      {action.type === "rulebook_append" &&
        action.rule_lines &&
        action.rule_lines.length > 0 && (
          <div className="chat-act-rule bidi-text" dir="auto">
            {action.rule_lines.map((line, idx) => (
              <div key={idx}>• {line}</div>
            ))}
          </div>
        )}

      {/* Live Missions (`mission_upsert` / `mission_swap`) Preview */}
      {isMissionAction && (
        <div className="chat-mission-wrap">
          <div className="chat-mission-badges">
            <span className="chat-mission-badge">
              <Sparkles className="h-3 w-3" />
              {MISSION_CADENCE_LABELS[action.mission_cadence ?? "daily"]}
            </span>
            {action.type === "mission_upsert" && (
              <span className="chat-wiki-path-pill">
                {action.mission_mode === "replace"
                  ? (action.missions?.length ?? 0) === 0
                    ? "Clear active list"
                    : "Replace active list"
                  : "Append to list"}
              </span>
            )}
          </div>
          {action.type === "mission_upsert" &&
            action.missions &&
            action.missions.length > 0 && (
              <ul className="chat-mission-list">
                {action.missions.map((m, idx) => (
                  <li key={idx} className="chat-mission-item">
                    <div className="chat-mission-title bidi-text" dir="auto">
                      ✦ {m.title}
                      {m.due_date ? ` (${formatShortDueDate(m.due_date) ?? m.due_date})` : ""}
                    </div>
                    {m.reason && (
                      <div className="chat-mission-why bidi-text" dir="auto">
                        {m.reason}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
        </div>
      )}

      {/* Natural-Voice Append-Only Journal Entry Preview & Editor */}
      {isJournalAppend && (
        <div className="chat-wiki-preview-wrap">
          <div className="chat-mission-badges">
            <span className="chat-journal-date-pill">
              <Calendar className="h-3 w-3" />
              {action.journal_date || "Today"}
            </span>
            <span className="chat-wiki-path-pill">Append-only</span>
          </div>
          {!journalExpanded && (
            <div className="chat-journal-preview bidi-text" dir="auto">
              {draftJournalText}
            </div>
          )}
          <button
            type="button"
            onClick={() => setJournalExpanded((prev) => !prev)}
            aria-expanded={journalExpanded}
            className="chat-wiki-toggle-btn"
          >
            <FileEdit className="h-3.5 w-3.5" />
            <span>
              {journalExpanded ? "Done Editing Entry" : "Edit Journal Entry"}
            </span>
            {journalExpanded ? (
              <ChevronUp className="ms-auto h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="ms-auto h-3.5 w-3.5" />
            )}
          </button>
          {journalExpanded && (
            <textarea
              dir="auto"
              value={draftJournalText}
              onChange={(e) => setDraftJournalText(e.target.value)}
              rows={6}
              aria-label={`Journal entry for ${action.journal_date || "today"}`}
              className="chat-wiki-editor chat-journal-editor bidi-text"
            />
          )}
        </div>
      )}

      {/* Single Wiki Page Expandable & Editable Markdown Preview */}
      {isSingleWikiWrite && (
        <div className="chat-wiki-preview-wrap">
          <button
            type="button"
            onClick={() => setSingleExpanded((prev) => !prev)}
            aria-expanded={singleExpanded}
            className="chat-wiki-toggle-btn"
          >
            <FileEdit className="h-3.5 w-3.5" />
            <span>
              {singleExpanded ? "Hide Markdown Editor" : "Preview / Edit Markdown"}
            </span>
            {singleExpanded ? (
              <ChevronUp className="ms-auto h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="ms-auto h-3.5 w-3.5" />
            )}
          </button>
          {singleExpanded && (
            <textarea
              dir="auto"
              value={draftContent}
              onChange={(e) => setDraftContent(e.target.value)}
              rows={8}
              aria-label={`Markdown content for ${action.wiki_path ?? "wiki page"}`}
              className="chat-wiki-editor bidi-text"
            />
          )}
        </div>
      )}

      {/* Multi-File Atomic Batch Plan */}
      {isWikiBatch && draftOps.length > 0 && (
        <div className="chat-wiki-batch-list">
          {draftOps.map((op) => {
            const badge = formatBatchOpBadge(op);
            const isExpanded = expandedOpIds.has(op.id);
            const isIncluded = op.included !== false;
            return (
              <div
                key={op.id}
                className={`chat-wiki-batch-item ${isIncluded ? "" : "excluded"}`}
              >
                <div className="chat-wiki-batch-row">
                  <label className="chat-wiki-batch-check">
                    <input
                      type="checkbox"
                      checked={isIncluded}
                      onChange={() => toggleOpIncluded(op.id)}
                      aria-label={`Include ${op.path}`}
                    />
                    <span className={`chat-wiki-op-badge tone-${badge.tone}`}>
                      {badge.label}
                    </span>
                    <code className="chat-wiki-path-pill truncate">
                      {op.path}
                    </code>
                  </label>

                  {op.type !== "delete" && (
                    <button
                      type="button"
                      onClick={() => toggleOpExpanded(op.id)}
                      aria-expanded={isExpanded}
                      aria-label={`Preview or edit ${op.path}`}
                      className="chat-wiki-op-expand"
                    >
                      <FileEdit className="h-3.5 w-3.5" />
                      <span>{isExpanded ? "Hide" : "Edit"}</span>
                    </button>
                  )}
                </div>

                {op.type !== "delete" && isExpanded && (
                  <textarea
                    dir="auto"
                    value={op.content ?? ""}
                    onChange={(e) => updateOpContent(op.id, e.target.value)}
                    rows={7}
                    aria-label={`Markdown content for ${op.path}`}
                    className="chat-wiki-editor bidi-text"
                  />
                )}
              </div>
            );
          })}

          <label className="chat-wiki-commit-label">
            <span>Commit message</span>
            <input
              type="text"
              dir="auto"
              value={draftCommitMessage}
              onChange={(e) => setDraftCommitMessage(e.target.value)}
              placeholder="Librarian vault update"
              className="chat-wiki-commit-input bidi-text"
            />
          </label>
        </div>
      )}

      {action.reason &&
        action.reason !== "Proposed by Librarian Chat" && (
          <div className="chat-act-reason bidi-text" dir="auto">
            {action.reason}
          </div>
        )}

      {action.status === "failed" && action.error && (
        isWorkflowDispatch && isActionsPermissionMessage(action.error) ? (
          <WorkflowActionsPermissionHelp onOpenAccount={onOpenAccount} />
        ) : (
          <div className="chat-act-error bidi-text" dir="auto">
            {action.error}
          </div>
        )
      )}

      <div className="chat-act-foot">
        {action.status === "dismissed" || action.status === "undone" ? (
          <>
            <span className="text-xs opacity-65">
              {action.status === "undone" ? "Undone" : "Dismissed"}
            </span>
            <button
              type="button"
              onClick={onRestore}
              disabled={busy}
              className="chat-btn-no"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Restore</span>
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={handleApplyClick}
              disabled={
                busy ||
                (isWikiBatch && includedBatchCount === 0) ||
                (isSingleWikiWrite && !draftContent.trim()) ||
                (isJournalAppend && !draftJournalText.trim())
              }
              className={`chat-btn-act ${
                display.isDestructive
                  ? "!bg-[#b91c2b] !text-[#fdf5f2]"
                  : ""
              }`}
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : display.isDestructive ? (
                <Trash2 className="h-3.5 w-3.5" />
              ) : isWorkflowDispatch ? (
                <Play className="h-3.5 w-3.5" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              <span>
                {busy
                  ? isWikiBatch
                    ? "Committing..."
                    : isWorkflowDispatch
                      ? "Dispatching..."
                      : "Applying..."
                  : action.status === "failed"
                    ? "Retry"
                    : effectiveApplyLabel}
              </span>
            </button>
            <button
              type="button"
              onClick={onDismiss}
              disabled={busy}
              className="chat-btn-no"
            >
              Dismiss
            </button>
          </>
        )}
      </div>
    </div>
  );
}
