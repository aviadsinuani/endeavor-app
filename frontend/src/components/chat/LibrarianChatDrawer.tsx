import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkWikiLink from "remark-wiki-link";
import {
  BookMarked,
  ChevronUp,
  Copy,
  KeyRound,
  ListFilter,
  Loader2,
  Menu,
  SlidersHorizontal,
  Square,
  X,
} from "lucide-react";
import "../../styles/chat-messenger.css";
import { chatApi } from "../../api";
import {
  executeChatAction,
  saveChatNoteToWiki,
  shouldAutoApplyAction,
  syncLibraryAfterWorkflowRun,
  undoChatAction,
} from "../../lib/chatActions";
import {
  assembleLibrarianContext,
  loadRequestedWikiPages,
} from "../../lib/chatContext";
import {
  createEmptyChatThread,
  deleteChatThread,
  listChatThreads,
  saveChatThread,
} from "../../lib/chatDb";
import {
  LlmChatNotConfiguredError,
  formatChatHistoryForLlm,
  sendLibrarianChatMessage,
} from "../../lib/directLlmClient";
import {
  WikiReadOnlyTokenError,
  WikiReconnectRequiredError,
} from "../../lib/githubWiki";
import type {
  ChatAutonomyMode,
  ChatContextSources,
  ChatMessage,
  ChatPreferences,
  ChatPreferencesUpdate,
  ChatProposedAction,
  ChatThread,
  User,
} from "../../types";
import { ChatActionCard, isActionReversible } from "./ChatActionCard";
import { ChatThreadsOverlay } from "./ChatThreadsOverlay";
import { LazyMessengerArt } from "./LazyMessengerArt";
import {
  MESSENGER_ORDER,
  MESSENGER_STYLES,
  classifyChatCitation,
  getMessengerStyle,
} from "./messengerCatalog";

type RemarkPluginList = NonNullable<
  ComponentProps<typeof ReactMarkdown>["remarkPlugins"]
>;

const DEFAULT_SOURCES: ChatContextSources = {
  vault: true,
  journal: true,
  tasks: true,
  calendar: true,
};

const MAX_HISTORY_TURNS = 16;

function generateMessageId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return `msg-${crypto.randomUUID()}`;
  }
  return `msg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function buildThreadTitleFromPrompt(text: string): string {
  const singleLine = text.replace(/\s+/g, " ").trim();
  if (!singleLine) return "New conversation";
  return singleLine.length > 48 ? `${singleLine.slice(0, 48).trimEnd()}…` : singleLine;
}

interface DrawerToastState {
  message: string;
  undoLabel?: string;
  onUndo?: () => void;
}

export interface LibrarianChatDrawerProps {
  open: boolean;
  onClose: () => void;
  user: User;
  prefs: ChatPreferences;
  updatePrefs: (patch: ChatPreferencesUpdate) => void;
  isDesktop: boolean;
  onOpenWikiPage: (pageTarget: string) => void;
  onOpenJournalDate: (dateStr: string) => void;
  onOpenAccount: () => void;
  onPendingCountChange?: (count: number) => void;
}

export default function LibrarianChatDrawer({
  open,
  onClose,
  user,
  prefs,
  updatePrefs,
  isDesktop,
  onOpenWikiPage,
  onOpenJournalDate,
  onOpenAccount,
  onPendingCountChange,
}: LibrarianChatDrawerProps) {
  const queryClient = useQueryClient();
  const styleMeta = getMessengerStyle(prefs.theme);

  const [threads, setThreads] = useState<ChatThread[]>(() => [
    createEmptyChatThread(),
  ]);
  const [activeThreadId, setActiveThreadId] = useState<string>("");
  const [threadsLoaded, setThreadsLoaded] = useState(false);

  const [threadsOpen, setThreadsOpen] = useState(false);
  const [ctxOpen, setCtxOpen] = useState(false);
  const [sources, setSources] = useState<ChatContextSources>(DEFAULT_SOURCES);

  const [inputText, setInputText] = useState("");
  const [sending, setSending] = useState(false);
  const [sendingStatus, setSendingStatus] = useState<string | null>(null);
  const [busyActionIds, setBusyActionIds] = useState<Set<string>>(
    () => new Set()
  );
  const [savingWikiMsgId, setSavingWikiMsgId] = useState<string | null>(null);

  const [courierFx, setCourierFx] = useState<{ key: number; text: string } | null>(
    null
  );
  const [drawerToast, setDrawerToast] = useState<DrawerToastState | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const threadsRef = useRef<ChatThread[]>(threads);
  const chatBodyRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const ctxPopRef = useRef<HTMLDivElement | null>(null);
  const ctxBtnRef = useRef<HTMLButtonElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const courierTimerRef = useRef<number | null>(null);
  const fallbackInstructionsRef = useRef(prefs.fallback_instructions);
  const autonomyModeRef = useRef<ChatAutonomyMode>(prefs.autonomy_mode);

  useEffect(() => {
    fallbackInstructionsRef.current = prefs.fallback_instructions;
  }, [prefs.fallback_instructions]);

  useEffect(() => {
    autonomyModeRef.current = prefs.autonomy_mode;
  }, [prefs.autonomy_mode]);

  const providerStatusQuery = useQuery({
    queryKey: ["chat", "provider", "status"],
    queryFn: ({ signal }) => chatApi.getProviderStatus(signal),
    staleTime: 60_000,
    enabled: open,
  });

  const providerStatus = providerStatusQuery.data;

  // Cleanup timers and in-flight requests on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (courierTimerRef.current !== null) {
        window.clearTimeout(courierTimerRef.current);
      }
    };
  }, []);

  const showDrawerToast = useCallback(
    (message: string, opts?: { onUndo?: () => void; undoLabel?: string }) => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      setDrawerToast({
        message,
        onUndo: opts?.onUndo,
        undoLabel: opts?.undoLabel ?? "Undo",
      });
      toastTimerRef.current = window.setTimeout(
        () => {
          toastTimerRef.current = null;
          setDrawerToast(null);
        },
        opts?.onUndo ? 5000 : 2800
      );
    },
    []
  );

  const dismissDrawerToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setDrawerToast(null);
  }, []);

  const triggerCourierFx = useCallback((text: string) => {
    if (!text) return;
    if (courierTimerRef.current !== null) {
      window.clearTimeout(courierTimerRef.current);
    }
    setCourierFx({ key: Date.now(), text });
    courierTimerRef.current = window.setTimeout(() => {
      courierTimerRef.current = null;
      setCourierFx(null);
    }, 2300);
  }, []);

  // Load local per-user threads from IndexedDB (cancelling any prior user's in-flight request)
  useEffect(() => {
    let active = true;
    abortRef.current?.abort();
    abortRef.current = null;
    setSending(false);
    setSendingStatus(null);
    setBusyActionIds(new Set());
    setThreadsLoaded(false);
    void listChatThreads(user.id)
      .then((loaded) => {
        if (!active) return;
        if (loaded.length > 0) {
          threadsRef.current = loaded;
          setThreads(loaded);
          setActiveThreadId((prev) =>
            loaded.some((t) => t.id === prev) ? prev : loaded[0].id
          );
        } else {
          const fresh = createEmptyChatThread();
          threadsRef.current = [fresh];
          setThreads([fresh]);
          setActiveThreadId(fresh.id);
        }
        setThreadsLoaded(true);
      })
      .catch(() => {
        if (!active) return;
        const fresh = createEmptyChatThread();
        threadsRef.current = [fresh];
        setThreads([fresh]);
        setActiveThreadId(fresh.id);
        setThreadsLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [user.id]);

  const activeThread = useMemo(() => {
    return (
      threads.find((t) => t.id === activeThreadId) ??
      threads[0] ??
      createEmptyChatThread()
    );
  }, [threads, activeThreadId]);

  // Report pending action count to parent for FAB badge
  useEffect(() => {
    if (!onPendingCountChange) return;
    const count = activeThread.messages.reduce(
      (total, msg) =>
        total +
        (msg.actions?.filter((a) => a.status === "pending").length ?? 0),
      0
    );
    onPendingCountChange(count);
  }, [activeThread, onPendingCountChange]);

  // Scroll to bottom when messages change or drawer opens
  useEffect(() => {
    if (!open) return;
    const el = chatBodyRef.current;
    if (!el) return;
    const raf = window.requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open, activeThread.id, activeThread.messages.length, sending, sendingStatus]);

  // Close overlays when drawer closes
  useEffect(() => {
    if (!open) {
      setThreadsOpen(false);
      setCtxOpen(false);
    }
  }, [open]);

  // Escape key dismissal chain: Context popover -> Threads overlay -> Drawer
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (ctxOpen) {
        e.stopPropagation();
        setCtxOpen(false);
      } else if (threadsOpen) {
        e.stopPropagation();
        setThreadsOpen(false);
      } else {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, ctxOpen, threadsOpen, onClose]);

  const persistThreadUpdate = useCallback(
    (
      threadId: string,
      updater: (thread: ChatThread) => ChatThread
    ): ChatThread | null => {
      const current = threadsRef.current;
      const target = current.find((item) => item.id === threadId);
      if (!target) return null;
      const updatedSnapshot = updater(target);
      const next = current
        .map((item) => (item.id === threadId ? updatedSnapshot : item))
        .sort((a, b) =>
          (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt)
        );
      threadsRef.current = next;
      setThreads(next);
      void saveChatThread(user.id, updatedSnapshot).catch(() => {
        // Best-effort local IndexedDB persistence
      });
      return updatedSnapshot;
    },
    [user.id]
  );

  const updateActionInThread = useCallback(
    (
      threadId: string,
      messageId: string,
      actionId: string,
      updater: (act: ChatProposedAction) => ChatProposedAction
    ) => {
      persistThreadUpdate(threadId, (thread) => ({
        ...thread,
        updatedAt: new Date().toISOString(),
        messages: thread.messages.map((msg) => {
          if (msg.id !== messageId || !msg.actions) return msg;
          return {
            ...msg,
            actions: msg.actions.map((act) =>
              act.id === actionId ? updater(act) : act
            ),
          };
        }),
      }));
    },
    [persistThreadUpdate]
  );

  const setActionBusy = useCallback((actionId: string, isBusy: boolean) => {
    setBusyActionIds((prev) => {
      const next = new Set(prev);
      if (isBusy) next.add(actionId);
      else next.delete(actionId);
      return next;
    });
  }, []);

  const handleUndoAction = useCallback(
    async (
      threadId: string,
      messageId: string,
      action: ChatProposedAction
    ) => {
      setActionBusy(action.id, true);
      try {
        const undone = await undoChatAction({ action, queryClient });
        if (undone) {
          updateActionInThread(threadId, messageId, action.id, (prev) => ({
            ...prev,
            status: "undone",
            appliedResult: null,
            error: null,
          }));
          showDrawerToast("Action undone.");
        }
      } catch (err) {
        showDrawerToast(
          err instanceof Error ? err.message : "Could not undo action."
        );
      } finally {
        setActionBusy(action.id, false);
      }
    },
    [queryClient, setActionBusy, showDrawerToast, updateActionInThread]
  );

  const handleApplyAction = useCallback(
    async (
      threadId: string,
      messageId: string,
      action: ChatProposedAction,
      silent = false
    ) => {
      setActionBusy(action.id, true);
      try {
        const res = await executeChatAction({
          userId: user.id,
          userTimezone: user.timezone,
          storageProvider: user.journal_prefs?.storage_provider ?? "google_drive",
          action,
          queryClient,
          currentFallbackInstructions: fallbackInstructionsRef.current,
          saveFallbackInstructions: (nextText) => {
            fallbackInstructionsRef.current = nextText;
            updatePrefs({ fallback_instructions: nextText });
          },
        });
        const appliedAction: ChatProposedAction = {
          ...action,
          status: "applied",
          error: null,
          appliedResult: res.appliedResult,
        };
        updateActionInThread(threadId, messageId, action.id, () => appliedAction);
        if (!silent) {
          const canUndo = isActionReversible(appliedAction);
          showDrawerToast(res.summary, {
            onUndo: canUndo
              ? () => {
                  void handleUndoAction(threadId, messageId, appliedAction);
                }
              : undefined,
          });
        }
        return { ok: true as const, summary: res.summary, appliedAction };
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Could not execute action.";
        updateActionInThread(threadId, messageId, action.id, (prev) => ({
          ...prev,
          status: "failed",
          error: message,
        }));
        if (!silent) {
          showDrawerToast(message);
        }
        return { ok: false as const, error: message };
      } finally {
        setActionBusy(action.id, false);
      }
    },
    [
      handleUndoAction,
      queryClient,
      setActionBusy,
      showDrawerToast,
      updateActionInThread,
      updatePrefs,
      user.id,
      user.journal_prefs?.storage_provider,
      user.timezone,
    ]
  );

  const handleDismissAction = useCallback(
    (threadId: string, messageId: string, actionId: string) => {
      updateActionInThread(threadId, messageId, actionId, (prev) => ({
        ...prev,
        status: "dismissed",
        error: null,
      }));
    },
    [updateActionInThread]
  );

  const handleRestoreAction = useCallback(
    (threadId: string, messageId: string, actionId: string) => {
      updateActionInThread(threadId, messageId, actionId, (prev) => ({
        ...prev,
        status: "pending",
        error: null,
      }));
    },
    [updateActionInThread]
  );

  const handleCitationClick = useCallback(
    (rawTarget: string) => {
      const target = classifyChatCitation(rawTarget);
      if (target.kind === "journal") {
        onOpenJournalDate(target.date);
        showDrawerToast(`Opened Journal → ${target.date}`);
      } else {
        onOpenWikiPage(target.page);
        showDrawerToast(`Opened Library → ${target.page}`);
      }
      if (!isDesktop) {
        onClose();
      }
    },
    [isDesktop, onClose, onOpenJournalDate, onOpenWikiPage, showDrawerToast]
  );

  const remarkPlugins = useMemo<RemarkPluginList>(
    () => [
      remarkGfm,
      [
        remarkWikiLink as unknown as RemarkPluginList[number],
        {
          aliasDivider: "|",
          pageResolver: (name: string) => [name.trim()],
          hrefTemplate: (permalink: string) =>
            `#chat-cite:${encodeURIComponent(permalink)}`,
          wikiLinkClassName: "chat-cite",
          newClassName: "",
        },
      ] as unknown as RemarkPluginList[number],
    ],
    []
  );

  const markdownComponents = useMemo<Components>(
    () => ({
      p: ({ children }) => (
        <p dir="auto" className="bidi-text">
          {children}
        </p>
      ),
      li: ({ children }) => (
        <li dir="auto" className="bidi-text">
          {children}
        </li>
      ),
      blockquote: ({ children }) => (
        <blockquote dir="auto" className="bidi-text">
          {children}
        </blockquote>
      ),
      h1: ({ children }) => (
        <h1 dir="auto" className="bidi-text">
          {children}
        </h1>
      ),
      h2: ({ children }) => (
        <h2 dir="auto" className="bidi-text">
          {children}
        </h2>
      ),
      h3: ({ children }) => (
        <h3 dir="auto" className="bidi-text">
          {children}
        </h3>
      ),
      a: ({ href, children, ...props }) => {
        if (href && href.startsWith("#chat-cite:")) {
          let target = href.slice("#chat-cite:".length);
          try {
            target = decodeURIComponent(target);
          } catch {
            // Keep raw segment on malformed encoding
          }
          return (
            <button
              type="button"
              onClick={() => handleCitationClick(target)}
              className="chat-cite"
            >
              <bdi dir="auto">{children}</bdi>
            </button>
          );
        }
        return (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            {...props}
          >
            {children}
          </a>
        );
      },
    }),
    [handleCitationClick]
  );

  const handleSend = useCallback(
    async (rawPrompt?: string) => {
      const prompt = (rawPrompt ?? inputText).trim();
      if (!prompt || sending || !threadsLoaded) return;

      if (providerStatus && !providerStatus.connected) {
        showDrawerToast("Connect an AI provider in Account first.");
        return;
      }

      setCtxOpen(false);
      setThreadsOpen(false);
      setInputText("");
      if (inputRef.current) {
        inputRef.current.style.height = "auto";
      }

      const targetThreadId = activeThread.id;
      const nowIso = new Date().toISOString();
      const userMsg: ChatMessage = {
        id: generateMessageId(),
        role: "user",
        content: prompt,
        createdAt: nowIso,
      };

      const recentRawMessages = activeThread.messages
        .map((m) => ({
          role: m.role,
          content: m.content,
        }))
        .slice(-(MAX_HISTORY_TURNS - 1));

      const historyTurns = [
        ...formatChatHistoryForLlm(activeThread.messages),
        { role: "user" as const, content: prompt },
      ].slice(-MAX_HISTORY_TURNS);

      persistThreadUpdate(targetThreadId, (thread) => ({
        ...thread,
        title:
          thread.messages.length === 0
            ? buildThreadTitleFromPrompt(prompt)
            : thread.title,
        updatedAt: nowIso,
        messages: [...thread.messages, userMsg],
      }));

      if (styleMeta.isThemed && styleMeta.sendFx) {
        triggerCourierFx(styleMeta.sendFx);
      }

      const controller = new AbortController();
      abortRef.current = controller;
      setSending(true);
      setSendingStatus(null);

      try {
        const ctx = await assembleLibrarianContext({
          userId: user.id,
          userTimezone: user.timezone || "UTC",
          query: prompt,
          recentMessages: recentRawMessages,
          sources,
          fallbackInstructions: fallbackInstructionsRef.current,
          queryClient,
          signal: controller.signal,
        });

        let result = await sendLibrarianChatMessage({
          systemPrompt: ctx.systemPrompt,
          messages: historyTurns,
          signal: controller.signal,
          onStatus: (message) => {
            if (!controller.signal.aborted) {
              setSendingStatus(message);
            }
          },
        });

        // Bounded 2-step On-Demand Vault Read (at most 1 follow-up round = max 2 LLM calls/turn)
        if (
          sources.vault &&
          result.readRequests.length > 0 &&
          !controller.signal.aborted
        ) {
          const reqCount = result.readRequests.length;
          setSendingStatus(
            `Reading ${reqCount} Library ${reqCount === 1 ? "page" : "pages"}…`
          );
          const loadedPages = await loadRequestedWikiPages(
            user.id,
            result.readRequests
          );
          if (!controller.signal.aborted) {
            const pass2SystemPrompt = [
              ctx.systemPrompt,
              loadedPages.formattedContext,
              "You have now read the requested Library pages. Do NOT emit another ```endeavor-read``` block; provide your final grounded reply (and ```endeavor-actions``` if appropriate).",
            ]
              .filter(Boolean)
              .join("\n\n");
            setSendingStatus(
              `Drafting reply from ${loadedPages.loaded.length} Library ${loadedPages.loaded.length === 1 ? "page" : "pages"}…`
            );
            result = await sendLibrarianChatMessage({
              systemPrompt: pass2SystemPrompt,
              messages: historyTurns,
              signal: controller.signal,
              onStatus: (message) => {
                if (!controller.signal.aborted) {
                  setSendingStatus(message);
                }
              },
            });
          }
        }

        const droppedNotice =
          result.droppedActionBlock && result.actions.length === 0
            ? "\n\n*(Note: The model emitted an invalid action block that could not be executed — nothing was dispatched or modified. Please try again.)*"
            : "";
        const baseReply =
          result.reply ||
          (result.actions.length > 0
            ? "Here are the actions I prepared for you:"
            : "Done.");
        const botMsgId = generateMessageId();
        const botMsg: ChatMessage = {
          id: botMsgId,
          role: "assistant",
          content: `${baseReply}${droppedNotice}`,
          createdAt: new Date().toISOString(),
          actions: result.actions,
          modelUsed: result.modelUsed,
        };

        if (controller.signal.aborted) {
          return;
        }

        const persisted = persistThreadUpdate(targetThreadId, (thread) => ({
          ...thread,
          updatedAt: botMsg.createdAt,
          messages: [...thread.messages, botMsg],
        }));

        // 3-level Autonomy enforcement: Review (none) | Safe Auto | Free Range
        const activeAutonomy = autonomyModeRef.current;
        if (
          persisted &&
          !controller.signal.aborted &&
          activeAutonomy !== "review" &&
          result.actions.length > 0
        ) {
          const autoActions = result.actions.filter((act) =>
            shouldAutoApplyAction(act, activeAutonomy)
          );
          const appliedSummaries: string[] = [];
          let lastAppliedAction: ChatProposedAction | null = null;

          for (const act of autoActions) {
            if (
              controller.signal.aborted ||
              !shouldAutoApplyAction(act, autonomyModeRef.current) ||
              !threadsRef.current.some((t) => t.id === targetThreadId)
            ) {
              break;
            }
            const applied = await handleApplyAction(
              targetThreadId,
              botMsgId,
              act,
              true
            );
            if (applied.ok) {
              appliedSummaries.push(applied.summary);
              lastAppliedAction = applied.appliedAction;
            }
          }

          if (appliedSummaries.length === 1 && lastAppliedAction) {
            const singleAction = lastAppliedAction;
            const canUndo = isActionReversible(singleAction);
            showDrawerToast(`Auto-applied: ${appliedSummaries[0]}`, {
              onUndo: canUndo
                ? () => {
                    void handleUndoAction(targetThreadId, botMsgId, singleAction);
                  }
                : undefined,
            });
          } else if (appliedSummaries.length > 1) {
            showDrawerToast(
              `Auto-applied ${appliedSummaries.length} actions.`
            );
          }
        }
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          showDrawerToast("Stopped response.");
        } else if (err instanceof LlmChatNotConfiguredError) {
          void queryClient.invalidateQueries({
            queryKey: ["chat", "provider", "status"],
          });
          showDrawerToast(
            "AI provider not connected. Open Account -> Direct Librarian Chat."
          );
        } else {
          const detail =
            err instanceof Error
              ? err.message
              : "Could not reach your AI provider.";
          const errMsg: ChatMessage = {
            id: generateMessageId(),
            role: "assistant",
            content: `Could not complete request: ${detail}`,
            createdAt: new Date().toISOString(),
            actions: [],
          };
          persistThreadUpdate(targetThreadId, (thread) => ({
            ...thread,
            updatedAt: errMsg.createdAt,
            messages: [...thread.messages, errMsg],
          }));
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        setSending(false);
        setSendingStatus(null);
      }
    },
    [
      activeThread,
      handleApplyAction,
      handleUndoAction,
      inputText,
      persistThreadUpdate,
      providerStatus,
      queryClient,
      sending,
      showDrawerToast,
      sources,
      styleMeta.isThemed,
      styleMeta.sendFx,
      threadsLoaded,
      triggerCourierFx,
      user.id,
      user.timezone,
    ]
  );

  const handleStopSending = useCallback(() => {
    abortRef.current?.abort();
    setSendingStatus(null);
  }, []);

  const handleNewThread = useCallback(() => {
    const fresh = createEmptyChatThread();
    const next = [fresh, ...threadsRef.current];
    threadsRef.current = next;
    setThreads(next);
    setActiveThreadId(fresh.id);
    setThreadsOpen(false);
    setTimeout(() => inputRef.current?.focus(), 60);
  }, []);

  const handleSelectThread = useCallback((threadId: string) => {
    setActiveThreadId(threadId);
    setThreadsOpen(false);
  }, []);

  const handleDeleteThread = useCallback(
    (threadId: string) => {
      const current = threadsRef.current;
      const idx = current.findIndex((t) => t.id === threadId);
      if (idx === -1 || current.length <= 1) return;
      const removed = current[idx];
      const nextThreads = current.filter((t) => t.id !== threadId);
      threadsRef.current = nextThreads;
      setThreads(nextThreads);
      if (activeThreadId === threadId) {
        setActiveThreadId(nextThreads[0].id);
      }
      void deleteChatThread(user.id, threadId).catch(() => {});

      showDrawerToast(`Deleted "${removed.title}"`, {
        onUndo: () => {
          const latest = threadsRef.current;
          if (!latest.some((t) => t.id === removed.id)) {
            const restored = [...latest];
            restored.splice(Math.min(idx, restored.length), 0, removed);
            threadsRef.current = restored;
            setThreads(restored);
          }
          setActiveThreadId(removed.id);
          void saveChatThread(user.id, removed).catch(() => {});
        },
      });
    },
    [activeThreadId, showDrawerToast, user.id]
  );

  const handleSaveToWiki = useCallback(
    async (msg: ChatMessage) => {
      if (savingWikiMsgId) return;
      setSavingWikiMsgId(msg.id);
      try {
        const title =
          activeThread.title && activeThread.title !== "New conversation"
            ? activeThread.title
            : "Librarian Chat Note";
        const saved = await saveChatNoteToWiki(user.id, title, msg.content, {
          userTimezone: user.timezone,
        });
        await queryClient.invalidateQueries({ queryKey: ["wiki"] });
        showDrawerToast(`Saved to Library: ${saved.path}`);
      } catch (err) {
        if (err instanceof WikiReadOnlyTokenError) {
          showDrawerToast(
            "Library GitHub PAT is read-only. Grant Contents: Read and write to save notes."
          );
        } else if (err instanceof WikiReconnectRequiredError) {
          showDrawerToast(
            "Connect your Library GitHub Vault in Account to save notes."
          );
        } else {
          showDrawerToast(
            err instanceof Error ? err.message : "Could not save note to Wiki."
          );
        }
      } finally {
        setSavingWikiMsgId(null);
      }
    },
    [
      activeThread.title,
      queryClient,
      savingWikiMsgId,
      showDrawerToast,
      user.id,
      user.timezone,
    ]
  );

  const handleCopyMarkdown = useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        showDrawerToast("Copied Markdown.");
      } catch {
        showDrawerToast("Could not copy automatically.");
      }
    },
    [showDrawerToast]
  );

  const activeSourcesCount =
    Number(sources.vault) +
    Number(sources.journal) +
    Number(sources.tasks) +
    Number(sources.calendar);

  const isStageCompact = styleMeta.isThemed && prefs.stage_collapsed;
  const isProviderMissing =
    !providerStatusQuery.isLoading && providerStatus && !providerStatus.connected;

  return (
    <>
      <div
        className={`chat-backdrop ${open ? "open" : ""}`}
        onClick={onClose}
        aria-hidden={!open}
      />

      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`${styleMeta.name} Chat Drawer`}
        aria-hidden={!open}
        inert={!open}
        className={`chat-drawer ${styleMeta.worldClass} ${open ? "open" : ""}`}
        onClick={(e) => {
          if (
            ctxOpen &&
            ctxPopRef.current &&
            !ctxPopRef.current.contains(e.target as Node) &&
            ctxBtnRef.current &&
            !ctxBtnRef.current.contains(e.target as Node)
          ) {
            setCtxOpen(false);
          }
        }}
      >
        {/* Live Courier Launch Pill (themed styles only) */}
        {courierFx && styleMeta.isThemed && (
          <div key={courierFx.key} className="chat-courier-fx fire">
            {courierFx.text}
          </div>
        )}

        {/* 154px Seamless Living Messenger Stage (or 62px Clean Header in Default) */}
        <section
          className={`chat-messenger-stage ${isStageCompact ? "compact" : ""}`}
        >
          {styleMeta.isThemed && (
            <div className="chat-stage-art-canvas">
              <LazyMessengerArt theme={prefs.theme} variant="stage" />
            </div>
          )}

          <div className="chat-stage-top-controls">
            <div className="chat-stage-identity">
              <h2>{styleMeta.name}</h2>
              <p className="bidi-text" dir="auto">
                {activeThread.title}
              </p>
            </div>

            <div className="chat-stage-btns">
              <button
                type="button"
                onClick={() => {
                  setThreadsOpen((prev) => !prev);
                  setCtxOpen(false);
                }}
                aria-label="Local conversations"
                title="Local conversations"
                className={`chat-s-btn ${threadsOpen ? "active" : ""}`}
              >
                <Menu className="h-4 w-4" />
              </button>

              {styleMeta.isThemed && (
                <button
                  type="button"
                  onClick={() =>
                    updatePrefs({ stage_collapsed: !prefs.stage_collapsed })
                  }
                  aria-label={
                    isStageCompact
                      ? "Expand messenger scene"
                      : "Collapse messenger scene"
                  }
                  title={
                    isStageCompact
                      ? "Show messenger scene"
                      : "Collapse messenger scene"
                  }
                  className="chat-s-btn"
                >
                  <ChevronUp
                    className="h-4 w-4 transition-transform duration-200"
                    style={{
                      transform: isStageCompact ? "rotate(180deg)" : undefined,
                    }}
                  />
                </button>
              )}

              <button
                type="button"
                onClick={onClose}
                aria-label="Close Librarian Chat"
                title="Close"
                className="chat-s-btn"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {styleMeta.isThemed && styleMeta.whisper && (
            <div className="chat-stage-whisper">{styleMeta.whisper}</div>
          )}
        </section>

        {/* Clean Local Multi-Thread Switcher Overlay */}
        <ChatThreadsOverlay
          open={threadsOpen}
          threads={threads}
          activeThreadId={activeThread.id}
          onBack={() => setThreadsOpen(false)}
          onNewThread={handleNewThread}
          onSelectThread={handleSelectThread}
          onDeleteThread={handleDeleteThread}
        />

        {/* Spacious Conversation Stream */}
        <div ref={chatBodyRef} className="chat-body">
          {isProviderMissing ? (
            <div className="chat-empty-view">
              <KeyRound className="h-7 w-7 opacity-80" />
              <h3>Connect Your AI Provider</h3>
              <p>
                Direct Librarian Chat talks straight from your browser to
                Gemini, Groq, OpenRouter, OpenAI, or a local model—zero chat
                prose ever touches Endeavor&apos;s server.
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAccount();
                }}
                className="chat-btn-act mt-2 min-h-11 px-5"
              >
                Set Up BYOK Key in Account
              </button>
            </div>
          ) : !threadsLoaded ? (
            <div className="chat-empty-view">
              <Loader2 className="h-5 w-5 animate-spin opacity-60" />
              <p>Loading local threads…</p>
            </div>
          ) : activeThread.messages.length === 0 ? (
            <div className="chat-empty-view">
              <h3>{styleMeta.name} is ready</h3>
              <p>
                Ask anything across your Vault, Journal, Tasks &amp;
                Calendar—or set a lasting instruction in{" "}
                <code className="font-mono text-xs">wiki/INSTRUCTIONS.md</code>.
              </p>
              <div className="chat-starters">
                <button
                  type="button"
                  onClick={() =>
                    void handleSend(
                      "Summarize my last 7 days from my Journal & Tasks."
                    )
                  }
                  className="chat-starter-btn"
                >
                  Summarize my last 7 days from Journal &amp; Tasks
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void handleSend(
                      "Check if tomorrow's tasks conflict with my calendar."
                    )
                  }
                  className="chat-starter-btn"
                >
                  Check tomorrow&apos;s calendar conflicts
                </button>
                <button
                  type="button"
                  dir="auto"
                  onClick={() =>
                    void handleSend("הראה לי את הכללים הפעילים של הספרן")
                  }
                  className="chat-starter-btn bidi-text"
                >
                  הראה לי את הכללים הפעילים של הספרן
                </button>
              </div>
            </div>
          ) : (
            <>
              {activeThread.messages.map((msg) => {
                if (msg.role === "user") {
                  return (
                    <div
                      key={msg.id}
                      dir="auto"
                      className="chat-msg-user bidi-text"
                    >
                      {msg.content}
                    </div>
                  );
                }

                return (
                  <div key={msg.id} className="chat-msg-bot">
                    <div className="chat-bot-prose">
                      <ReactMarkdown
                        remarkPlugins={remarkPlugins}
                        components={markdownComponents}
                      >
                        {msg.content}
                      </ReactMarkdown>
                    </div>

                    {msg.actions && msg.actions.length > 0 && (
                      <div className="chat-cards-stack">
                        {msg.actions.map((action) => (
                          <ChatActionCard
                            key={action.id}
                            action={action}
                            styleMeta={styleMeta}
                            busy={busyActionIds.has(action.id)}
                            userId={user.id}
                            drawerOpen={open}
                            onApply={(editedAction) =>
                              void handleApplyAction(
                                activeThread.id,
                                msg.id,
                                editedAction ?? action
                              )
                            }
                            onDismiss={() =>
                              handleDismissAction(
                                activeThread.id,
                                msg.id,
                                action.id
                              )
                            }
                            onUndo={() =>
                              void handleUndoAction(
                                activeThread.id,
                                msg.id,
                                action
                              )
                            }
                            onRestore={() =>
                              handleRestoreAction(
                                activeThread.id,
                                msg.id,
                                action.id
                              )
                            }
                            onOpenWikiPage={(pageId) => {
                              onOpenWikiPage(pageId);
                              if (!isDesktop) onClose();
                            }}
                            onOpenJournalDate={(dateStr) => {
                              onOpenJournalDate(dateStr);
                              if (!isDesktop) onClose();
                            }}
                            onSyncWorkflowLibrary={async (workflow) => {
                              try {
                                const syncRes =
                                  await syncLibraryAfterWorkflowRun({
                                    userId: user.id,
                                    workflow,
                                    queryClient,
                                  });
                                showDrawerToast(
                                  syncRes.addedOrUpdated > 0
                                    ? `Synced Library (${syncRes.addedOrUpdated} updated)`
                                    : "Library is up to date."
                                );
                              } catch (err) {
                                showDrawerToast(
                                  err instanceof Error
                                    ? err.message
                                    : "Could not sync Library."
                                );
                                throw err;
                              }
                            }}
                            onOpenAccount={() => {
                              onOpenAccount();
                              if (!isDesktop) onClose();
                            }}
                          />
                        ))}
                      </div>
                    )}

                    <div className="chat-bot-tools">
                      <button
                        type="button"
                        disabled={savingWikiMsgId === msg.id}
                        onClick={() => void handleSaveToWiki(msg)}
                      >
                        <BookMarked className="h-3.5 w-3.5" />
                        <span>
                          {savingWikiMsgId === msg.id
                            ? "Saving…"
                            : "Save to Wiki"}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopyMarkdown(msg.content)}
                      >
                        <Copy className="h-3.5 w-3.5" />
                        <span>Copy</span>
                      </button>
                      {msg.modelUsed && (
                        <span className="ms-auto font-mono text-[10.5px] opacity-60">
                          {msg.modelUsed}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}

              {sending && (
                <div className="chat-thinking" role="status" aria-live="polite">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>
                    {sendingStatus || `${styleMeta.name} is thinking…`}
                  </span>
                </div>
              )}
            </>
          )}
        </div>

        {/* Drawer-root Undo Toast (z-index: 32 — always above Threads overlay z-index: 20) */}
        {drawerToast && (
          <div className="chat-drawer-toast" role="status" aria-live="polite">
            <span className="bidi-text min-w-0 flex-1" dir="auto">
              {drawerToast.message}
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              {drawerToast.onUndo && (
                <button
                  type="button"
                  onClick={() => {
                    const fn = drawerToast.onUndo;
                    dismissDrawerToast();
                    fn?.();
                  }}
                  className="chat-btn-act chat-toast-undo"
                >
                  {drawerToast.undoLabel ?? "Undo"}
                </button>
              )}
              <button
                type="button"
                onClick={dismissDrawerToast}
                aria-label="Dismiss notice"
                className="chat-btn-no chat-toast-dismiss"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Silky Floating Composer + Perched Mini-Companion */}
        <div className="chat-composer-area">
          {styleMeta.isThemed && (
            <div className="chat-composer-companion">
              <LazyMessengerArt theme={prefs.theme} variant="companion" />
            </div>
          )}

          {/* Context, Auto-apply & 9-Style Controls Popover */}
          <div
            ref={ctxPopRef}
            className={`chat-ctx-pop ${ctxOpen ? "open" : ""}`}
            aria-label="Context and Controls"
          >
            <div className="chat-ctx-head">
              <span className="inline-flex items-center gap-1.5">
                <ListFilter className="h-3.5 w-3.5" />
                Context &amp; Controls
              </span>
              <button
                type="button"
                onClick={() => setCtxOpen(false)}
                className="chat-btn-no chat-ctx-done"
              >
                Done
              </button>
            </div>

            <div className="chat-ctx-list">
              {(
                [
                  ["vault", "Wiki Vault"],
                  ["journal", "Journal (7d)"],
                  ["tasks", "Tasks & Missions"],
                  ["calendar", "Calendar"],
                ] as Array<[keyof ChatContextSources, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() =>
                    setSources((prev) => ({ ...prev, [key]: !prev[key] }))
                  }
                  className={`chat-ctx-btn ${sources[key] ? "on" : ""}`}
                >
                  <span className="chat-ctx-dot" />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            <div className="chat-autonomy-block">
              <div className="chat-autonomy-head">
                <span className="chat-style-label">Autonomy Mode</span>
                {prefs.autonomy_mode === "free_range" && (
                  <span className="chat-autonomy-warn">Direct writes ON</span>
                )}
              </div>
              <div
                role="radiogroup"
                aria-label="Chat autonomy mode"
                className="chat-autonomy-seg"
              >
                {(
                  [
                    ["review", "Review"],
                    ["safe_auto", "Safe Auto"],
                    ["free_range", "Free Range"],
                  ] as Array<[ChatAutonomyMode, string]>
                ).map(([mode, label]) => {
                  const active = prefs.autonomy_mode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => {
                        autonomyModeRef.current = mode;
                        updatePrefs({
                          autonomy_mode: mode,
                          auto_apply_safe: mode !== "review",
                        });
                        showDrawerToast(
                          mode === "review"
                            ? "Review mode — all actions ask before applying."
                            : mode === "safe_auto"
                              ? "Safe Auto ON — non-destructive adds & appends apply automatically."
                              : "Free Range ON — app & vault edits apply directly within safety caps (Rulebook still asks)."
                        );
                      }}
                      className={`chat-autonomy-btn ${active ? "active" : ""} ${
                        mode === "free_range" && active ? "warn" : ""
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <small className="chat-autonomy-desc">
                {prefs.autonomy_mode === "review"
                  ? "Every task, calendar, and Library edit asks for your approval first."
                  : prefs.autonomy_mode === "safe_auto"
                    ? "Auto-applies new tasks, calendar adds, new wiki pages, and single-page appends. Replaces, deletes, batches & Rulebook always ask."
                    : "Applies task, calendar, and single/batch Library edits directly (max 12 files / 3 deletes; protected paths & Rulebook always guarded)."}
              </small>
            </div>

            <div className="chat-style-picker">
              <span className="chat-style-label">Messenger Style (9)</span>
              <div className="chat-style-grid">
                {MESSENGER_ORDER.map((styleId) => {
                  const item = MESSENGER_STYLES[styleId];
                  const active = prefs.theme === styleId;
                  return (
                    <button
                      key={styleId}
                      type="button"
                      onClick={() => updatePrefs({ theme: styleId })}
                      className={`chat-style-pill ${active ? "active" : ""}`}
                    >
                      <span
                        className="chat-style-swatch"
                        style={{ backgroundColor: item.swatchColor }}
                      />
                      <span>{item.shortLabel}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="chat-composer-shell">
            <textarea
              ref={inputRef}
              dir="auto"
              rows={1}
              value={inputText}
              disabled={Boolean(isProviderMissing)}
              onFocus={() => {
                if (ctxOpen) setCtxOpen(false);
              }}
              onChange={(e) => {
                setInputText(e.target.value);
                e.target.style.height = "auto";
                e.target.style.height = `${Math.min(e.target.scrollHeight, 115)}px`;
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder={
                isProviderMissing
                  ? "Connect your BYOK AI key in Account to start chatting…"
                  : "Ask a question, delegate a task, or add a future rule…"
              }
              className="bidi-text"
            />
            <div className="chat-comp-bar">
              <button
                ref={ctxBtnRef}
                type="button"
                onClick={() => {
                  setCtxOpen((prev) => !prev);
                  setThreadsOpen(false);
                }}
                className={`chat-src-trigger ${
                  prefs.autonomy_mode === "safe_auto"
                    ? "auto-on"
                    : prefs.autonomy_mode === "free_range"
                      ? "auto-free"
                      : ""
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>Context ({activeSourcesCount})</span>
                <span className="chat-auto-dot" />
              </button>

              {sending ? (
                <button
                  type="button"
                  onClick={handleStopSending}
                  className="chat-send-action"
                >
                  <Square className="h-3 w-3 fill-current" />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleSend()}
                  disabled={
                    !threadsLoaded ||
                    !inputText.trim() ||
                    Boolean(isProviderMissing)
                  }
                  className="chat-send-action"
                >
                  <span>{styleMeta.sendLabel}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
