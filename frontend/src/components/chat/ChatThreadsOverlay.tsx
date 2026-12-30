import { useState } from "react";
import { ArrowLeft, Plus, Trash2, X } from "lucide-react";
import type { ChatThread } from "../../types";

function formatThreadTime(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "";
  const diffSec = Math.round((Date.now() - ts) / 1000);
  if (diffSec < 60) return "Just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  const d = new Date(ts);
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
  }).format(d);
}

interface ChatThreadsOverlayProps {
  open: boolean;
  threads: ChatThread[];
  activeThreadId: string;
  onBack: () => void;
  onNewThread: () => void;
  onSelectThread: (threadId: string) => void;
  onDeleteThread: (threadId: string) => void;
}

export function ChatThreadsOverlay({
  open,
  threads,
  activeThreadId,
  onBack,
  onNewThread,
  onSelectThread,
  onDeleteThread,
}: ChatThreadsOverlayProps) {
  // 2-step delete safety so mobile taps never erase a thread accidentally
  const [armedDeleteId, setArmedDeleteId] = useState<string | null>(null);

  return (
    <div
      className={`chat-threads-overlay ${open ? "open" : ""}`}
      aria-label="Local Conversations"
      aria-hidden={!open}
      inert={!open}
    >
      <div className="chat-threads-head">
        <div className="chat-threads-head-left">
          <button
            type="button"
            onClick={() => {
              setArmedDeleteId(null);
              onBack();
            }}
            className="chat-t-pill-btn"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back</span>
          </button>
          <span className="chat-threads-title">Local Threads</span>
        </div>

        <button
          type="button"
          onClick={() => {
            setArmedDeleteId(null);
            onNewThread();
          }}
          className="chat-t-pill-btn"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>New Chat</span>
        </button>
      </div>

      <p className="text-[11px] opacity-55">
        Stored strictly on this device (IndexedDB). Zero chat text is sent to
        Endeavor&apos;s server.
      </p>

      <div className="chat-threads-list">
        {threads.map((thread) => {
          const isActive = thread.id === activeThreadId;
          const isArmed = armedDeleteId === thread.id;
          const msgCount = thread.messages.length;
          const countLabel =
            msgCount === 1 ? "1 message" : `${msgCount} messages`;
          const timeLabel = formatThreadTime(
            thread.updatedAt || thread.createdAt
          );

          return (
            <div key={thread.id} className="chat-t-card">
              <button
                type="button"
                onClick={() => {
                  setArmedDeleteId(null);
                  onSelectThread(thread.id);
                }}
                className={`chat-t-select ${isActive ? "active" : ""}`}
              >
                <strong className="bidi-text truncate" dir="auto">
                  {thread.title}
                </strong>
                <small>
                  {timeLabel ? `${timeLabel} · ` : ""}
                  {countLabel}
                </small>
              </button>

              {threads.length > 1 && (
                <>
                  {isArmed ? (
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setArmedDeleteId(null);
                          onDeleteThread(thread.id);
                        }}
                        className="chat-t-del armed"
                        aria-label={`Confirm delete ${thread.title}`}
                      >
                        Delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setArmedDeleteId(null)}
                        className="chat-t-del"
                        aria-label="Cancel delete"
                        title="Cancel"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setArmedDeleteId(thread.id)}
                      className="chat-t-del"
                      aria-label={`Delete thread ${thread.title}`}
                      title="Delete thread"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
