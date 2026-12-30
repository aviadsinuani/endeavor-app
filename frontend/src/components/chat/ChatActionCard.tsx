import { Check, Loader2, RotateCcw, Trash2 } from "lucide-react";
import { formatShortDueDate } from "../../lib/agentFormatters";
import type { ChatProposedAction } from "../../types";
import type { MessengerStyleMeta } from "./messengerCatalog";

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
      const kind = action.is_list ? "Create List" : "Add Task";
      const kickerParts = [style.taskKicker, kind];
      if (due) kickerParts.push(`Due ${due}`);
      const title = action.title?.trim() || "New Task";
      return {
        kicker: kickerParts.join(" · "),
        title,
        meta: null,
        applyLabel: style.applyLabel,
        isDestructive: false,
        canUndo,
        doneText: action.is_list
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
        meta: [windowLabel, action.location?.trim()]
          .filter(Boolean)
          .join(" · ") || null,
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
  }
}

interface ChatActionCardProps {
  action: ChatProposedAction;
  styleMeta: MessengerStyleMeta;
  busy: boolean;
  onApply: () => void;
  onDismiss: () => void;
  onUndo: () => void;
  onRestore: () => void;
}

export function ChatActionCard({
  action,
  styleMeta,
  busy,
  onApply,
  onDismiss,
  onUndo,
  onRestore,
}: ChatActionCardProps) {
  const display = formatChatActionMeta(action, styleMeta);

  if (action.status === "applied") {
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
        </div>
        {action.type === "rulebook_append" &&
          action.appliedResult?.savedTo === "fallback" &&
          action.appliedResult.note && (
            <p className="text-[11px] leading-relaxed opacity-80">
              {action.appliedResult.note}
            </p>
          )}
      </div>
    );
  }

  return (
    <div
      className={`chat-act-card ${
        action.status === "dismissed" || action.status === "undone"
          ? "dismissed"
          : ""
      } ${action.status === "failed" ? "failed" : ""}`}
    >
      <div className="chat-act-kicker">{display.kicker}</div>
      <div className="chat-act-title bidi-text" dir="auto">
        {display.title}
      </div>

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

      {action.reason &&
        action.reason !== "Proposed by Librarian Chat" && (
          <div className="chat-act-reason bidi-text" dir="auto">
            {action.reason}
          </div>
        )}

      {action.status === "failed" && action.error && (
        <div className="chat-act-error bidi-text" dir="auto">
          {action.error}
        </div>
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
              onClick={onApply}
              disabled={busy}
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
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              <span>
                {busy
                  ? "Applying..."
                  : action.status === "failed"
                    ? "Retry"
                    : display.applyLabel}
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
