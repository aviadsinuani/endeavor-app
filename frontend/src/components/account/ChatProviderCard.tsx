import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Unlink2,
} from "lucide-react";
import { chatApi } from "../../api";
import { clearJournalToken } from "../../lib/journalTokenCache";
import type {
  ChatProviderEntryConnect,
  ChatProviderEntryStatus,
  LlmProvider,
} from "../../types";
import { ConfirmDialog } from "../ui/ConfirmDialog";

const MAX_PROVIDERS = 6;

export interface ProviderPresetMeta {
  id: LlmProvider;
  label: string;
  defaultModel: string;
  presets: string[];
  keyPlaceholder: string;
  needsApiBase: boolean;
  helperText: string;
}

export const CHAT_PROVIDER_PRESETS: Record<LlmProvider, ProviderPresetMeta> = {
  gemini: {
    id: "gemini",
    label: "Google Gemini",
    defaultModel: "gemini-3.5-flash-lite",
    presets: [
      "gemini-3.5-flash-lite",
      "gemini-2.5-flash",
      "gemini-3.1-flash-lite",
    ],
    keyPlaceholder: "AQ.… or AIza…",
    needsApiBase: false,
    helperText:
      "Free tier via Google AI Studio. Supports both AQ. and AIza API keys (sent in x-goog-api-key header).",
  },
  groq: {
    id: "groq",
    label: "Groq",
    defaultModel: "llama-3.3-70b-versatile",
    presets: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"],
    keyPlaceholder: "gsk_…",
    needsApiBase: false,
    helperText: "Fast free-tier OpenAI-compatible inference from GroqCloud.",
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    defaultModel: "openrouter/free",
    presets: ["openrouter/free", "google/gemini-2.5-flash"],
    keyPlaceholder: "sk-or-v1-…",
    needsApiBase: false,
    helperText: "Access free & multi-vendor models through one OpenRouter key.",
  },
  openai: {
    id: "openai",
    label: "OpenAI",
    defaultModel: "gpt-4o-mini",
    presets: ["gpt-4o-mini", "gpt-4.1-mini"],
    keyPlaceholder: "sk-…",
    needsApiBase: false,
    helperText: "Direct browser calls to OpenAI Chat Completions.",
  },
  custom: {
    id: "custom",
    label: "Custom OpenAI-Compatible",
    defaultModel: "llama3.2",
    presets: [],
    keyPlaceholder: "API key or local token",
    needsApiBase: true,
    helperText:
      "Any OpenAI-compatible HTTPS endpoint or local Ollama/LM Studio (http://localhost:11434/v1).",
  },
};

export const CHAT_PROVIDER_ORDER: readonly LlmProvider[] = [
  "gemini",
  "groq",
  "openrouter",
  "openai",
  "custom",
] as const;

type EditorMode = null | { kind: "add" } | { kind: "edit"; entryId: string };

function entryStatusToConnect(
  entry: ChatProviderEntryStatus
): ChatProviderEntryConnect {
  return {
    id: entry.id,
    provider: entry.provider,
    model: entry.model,
    fallback_model: entry.fallback_model,
    api_base: entry.api_base,
  };
}

export function ChatProviderCard() {
  const queryClient = useQueryClient();
  const statusQuery = useQuery({
    queryKey: ["chat", "provider", "status"],
    queryFn: ({ signal }) => chatApi.getProviderStatus(signal),
    staleTime: 60_000,
  });

  const status = statusQuery.data;

  const savedEntries: ChatProviderEntryStatus[] = useMemo(() => {
    if (!status?.connected) return [];
    if (Array.isArray(status.providers) && status.providers.length > 0) {
      return status.providers;
    }
    if (status.provider && status.model) {
      return [
        {
          id: "legacy-1",
          provider: status.provider,
          model: status.model,
          fallback_model: status.fallback_model,
          api_base: status.api_base,
          key_hint: status.key_hint ?? "••••",
        },
      ];
    }
    return [];
  }, [status]);

  const [editorMode, setEditorMode] = useState<EditorMode>(null);
  const [provider, setProvider] = useState<LlmProvider>("gemini");
  const [model, setModel] = useState(CHAT_PROVIDER_PRESETS.gemini.defaultModel);
  const [fallbackModel, setFallbackModel] = useState("");
  const [apiBase, setApiBase] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);

  const [confirmDisconnectAll, setConfirmDisconnectAll] = useState(false);
  const [pendingRemove, setPendingRemove] =
    useState<ChatProviderEntryStatus | null>(null);

  const editingEntry: ChatProviderEntryStatus | null = useMemo(() => {
    if (editorMode?.kind !== "edit") return null;
    return savedEntries.find((e) => e.id === editorMode.entryId) ?? null;
  }, [editorMode, savedEntries]);

  const presetMeta = CHAT_PROVIDER_PRESETS[provider];
  const canReuseStoredKey = Boolean(
    editingEntry && editingEntry.provider === provider
  );

  function openAddEditor() {
    const used = new Set(savedEntries.map((e) => e.provider));
    const suggested =
      CHAT_PROVIDER_ORDER.find((id) => !used.has(id)) ?? "groq";
    setEditorMode({ kind: "add" });
    setProvider(suggested);
    setModel(CHAT_PROVIDER_PRESETS[suggested].defaultModel);
    setFallbackModel("");
    setApiBase("");
    setApiKey("");
    setShowKey(false);
  }

  function openEditEditor(entry: ChatProviderEntryStatus) {
    setEditorMode({ kind: "edit", entryId: entry.id });
    setProvider(entry.provider);
    setModel(entry.model);
    setFallbackModel(entry.fallback_model ?? "");
    setApiBase(entry.api_base ?? "");
    setApiKey("");
    setShowKey(false);
  }

  function closeEditor() {
    setEditorMode(null);
    setApiKey("");
    setShowKey(false);
  }

  function handleProviderChange(nextProvider: LlmProvider) {
    setProvider(nextProvider);
    if (editingEntry && editingEntry.provider === nextProvider) {
      setModel(editingEntry.model);
      setFallbackModel(editingEntry.fallback_model ?? "");
      setApiBase(editingEntry.api_base ?? "");
    } else {
      setModel(CHAT_PROVIDER_PRESETS[nextProvider].defaultModel);
      setFallbackModel("");
      if (nextProvider !== "custom") {
        setApiBase("");
      }
    }
  }

  const saveChainMutation = useMutation({
    mutationFn: async ({
      providers,
      successMessage,
      closeForm = true,
    }: {
      providers: ChatProviderEntryConnect[];
      successMessage: string;
      closeForm?: boolean;
    }) => {
      const nextStatus = await chatApi.connectProvider({ providers });
      return { nextStatus, successMessage, closeForm };
    },
    onSuccess: async ({ nextStatus, successMessage, closeForm }) => {
      clearJournalToken("llm_chat");
      if (closeForm) {
        closeEditor();
      }
      setPendingRemove(null);
      queryClient.setQueryData(["chat", "provider", "status"], nextStatus);
      await queryClient.invalidateQueries({
        queryKey: ["chat", "provider", "status"],
      });
      toast.success(successMessage);
    },
    onError: (err) => {
      toast.error(
        err instanceof Error
          ? err.message
          : "Could not save AI provider settings."
      );
    },
  });

  const disconnectMutation = useMutation({
    mutationFn: () => chatApi.disconnectProvider(),
    onSuccess: async (nextStatus) => {
      clearJournalToken("llm_chat");
      setConfirmDisconnectAll(false);
      setPendingRemove(null);
      closeEditor();
      setProvider("gemini");
      setModel(CHAT_PROVIDER_PRESETS.gemini.defaultModel);
      setFallbackModel("");
      setApiBase("");
      queryClient.setQueryData(["chat", "provider", "status"], nextStatus);
      await queryClient.invalidateQueries({
        queryKey: ["chat", "provider", "status"],
      });
      toast.success("Direct Librarian Chat AI providers disconnected.");
    },
    onError: (err) => {
      toast.error(
        err instanceof Error ? err.message : "Failed to disconnect AI provider."
      );
    },
  });

  const isBusy = saveChainMutation.isPending || disconnectMutation.isPending;

  function handleMoveEntry(index: number, direction: -1 | 1) {
    if (isBusy) return;
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= savedEntries.length) return;
    const reordered = [...savedEntries];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIdx, 0, moved);
    saveChainMutation.mutate({
      providers: reordered.map(entryStatusToConnect),
      successMessage: `Moved ${CHAT_PROVIDER_PRESETS[moved.provider].label} to #${targetIdx + 1}.`,
      closeForm: false,
    });
  }

  function handleConfirmRemove() {
    if (!pendingRemove || isBusy) return;
    const remaining = savedEntries.filter((e) => e.id !== pendingRemove.id);
    if (remaining.length === 0) {
      disconnectMutation.mutate();
      return;
    }
    const removingEditedEntry =
      editorMode?.kind === "edit" && editorMode.entryId === pendingRemove.id;
    saveChainMutation.mutate({
      providers: remaining.map(entryStatusToConnect),
      successMessage: `Removed ${CHAT_PROVIDER_PRESETS[pendingRemove.provider].label} from failover chain.`,
      closeForm: removingEditedEntry,
    });
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (isBusy) return;
    const trimmedKey = apiKey.trim();
    const trimmedModel = model.trim();
    const trimmedFallback = fallbackModel.trim() || null;
    const trimmedBase = apiBase.trim() || null;

    if (!trimmedKey && !canReuseStoredKey) {
      toast.error("Enter your provider API key.");
      return;
    }
    if (!trimmedModel) {
      toast.error("Enter a model name.");
      return;
    }
    if (presetMeta.needsApiBase && !trimmedBase) {
      toast.error("Custom providers require an API base URL.");
      return;
    }

    if (editingEntry) {
      const updatedList = savedEntries.map((entry) =>
        entry.id === editingEntry.id
          ? {
              id: entry.id,
              provider,
              ...(trimmedKey ? { api_key: trimmedKey } : {}),
              model: trimmedModel,
              fallback_model: trimmedFallback,
              api_base: trimmedBase,
            }
          : entryStatusToConnect(entry)
      );
      saveChainMutation.mutate({
        providers: updatedList,
        successMessage: `Updated ${CHAT_PROVIDER_PRESETS[provider].label} (${trimmedModel}).`,
      });
      return;
    }

    if (savedEntries.length >= MAX_PROVIDERS) {
      toast.error(`You can configure at most ${MAX_PROVIDERS} AI providers.`);
      return;
    }

    const nextList: ChatProviderEntryConnect[] = [
      ...savedEntries.map(entryStatusToConnect),
      {
        provider,
        api_key: trimmedKey,
        model: trimmedModel,
        fallback_model: trimmedFallback,
        api_base: trimmedBase,
      },
    ];
    saveChainMutation.mutate({
      providers: nextList,
      successMessage:
        savedEntries.length === 0
          ? `Direct Librarian Chat connected (${CHAT_PROVIDER_PRESETS[provider].label} · ${trimmedModel}).`
          : `Added ${CHAT_PROVIDER_PRESETS[provider].label} as fallback #${nextList.length}.`,
    });
  }

  // Suppress the empty connect form on fetch error so a transient network blip
  // can never trick the user into overwriting their existing saved provider chain.
  const showForm =
    !statusQuery.isLoading &&
    !statusQuery.isError &&
    (savedEntries.length === 0 || editorMode !== null);

  return (
    <div className="sefirah-card flex flex-col gap-4 rounded-2xl p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles className="h-4 w-4 text-astral-gold" />
            <h3 className="font-mystic text-sm font-semibold text-ink-parchment">
              Direct Librarian Chat (BYOK AI)
            </h3>
            {savedEntries.length > 0 && !statusQuery.isError && (
              <span className="inline-flex items-center gap-1 rounded-full border border-spirit-sage/45 bg-spirit-sage/12 px-2 py-0.5 text-[10px] font-semibold text-spirit-sage">
                <CheckCircle2 className="h-3 w-3" />
                {savedEntries.length === 1
                  ? "Connected"
                  : `${savedEntries.length} Providers`}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-ink-silver">
            Connect up to {MAX_PROVIDERS} ordered AI providers. If your primary
            model is busy or rate-limited, Endeavor retries briefly and fails
            over automatically down your chain.
          </p>
        </div>
      </div>

      {/* Zero-Server Privacy Badge */}
      <div className="flex items-start gap-2.5 rounded-xl border border-spirit-sage/25 bg-spirit-sage/8 px-3.5 py-2.5 text-xs text-spirit-sage">
        <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>
          Direct browser-to-AI — zero chat text passes through Endeavor&apos;s
          server. Your keys are stored Fernet-encrypted and minted into browser
          RAM on demand.
        </span>
      </div>

      {/* Loading / Transient Error State */}
      {statusQuery.isLoading ? (
        <p className="text-xs text-ink-ash">Checking AI provider status...</p>
      ) : statusQuery.isError ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-crimson-flare/45 bg-crimson-deep/40 p-4 text-xs">
          <div className="flex min-w-0 flex-1 items-start gap-2.5 text-ink-parchment">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-crimson-flare" />
            <div className="min-w-0">
              <p className="font-medium">
                Could not load saved AI provider settings.
              </p>
              <p className="mt-0.5 text-[11px] text-ink-silver">
                {statusQuery.error instanceof Error
                  ? statusQuery.error.message
                  : "Check your connection and try again."}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void statusQuery.refetch()}
            disabled={statusQuery.isFetching}
            className="crimson-pill inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl px-4 py-2 text-xs text-ink-parchment"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${
                statusQuery.isFetching ? "animate-spin" : ""
              }`}
            />
            {statusQuery.isFetching ? "Retrying..." : "Retry"}
          </button>
        </div>
      ) : savedEntries.length > 0 ? (
        <div className="flex flex-col gap-2.5">
          {savedEntries.map((entry, idx) => {
            const meta = CHAT_PROVIDER_PRESETS[entry.provider];
            const isPrimary = idx === 0;
            const isBeingEdited =
              editorMode?.kind === "edit" && editorMode.entryId === entry.id;

            return (
              <div
                key={entry.id}
                className={`flex flex-col gap-3 rounded-2xl border p-4 transition ${
                  isBeingEdited
                    ? "border-astral-gold/55 bg-fog-abyss/80"
                    : "border-ink-silver/15 bg-fog-abyss/60"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold tabular-nums ${
                          isPrimary
                            ? "border-astral-gold/50 bg-astral-gold/15 text-astral-gold"
                            : "border-ink-silver/20 bg-fog-slate/60 text-ink-silver"
                        }`}
                      >
                        {isPrimary ? "#1 Primary" : `#${idx + 1} Fallback`}
                      </span>
                      <span className="font-medium text-ink-parchment">
                        {meta.label}
                      </span>
                      <code className="rounded bg-fog-slate/80 px-1.5 py-0.5 font-mono text-[11px] text-astral-gold">
                        {entry.model}
                      </code>
                    </div>

                    {entry.fallback_model && (
                      <p className="text-[11px] text-ink-silver">
                        Same-provider fallback:{" "}
                        <code className="font-mono text-ink-parchment">
                          {entry.fallback_model}
                        </code>
                      </p>
                    )}
                    {entry.api_base && (
                      <p className="truncate text-[11px] text-ink-silver">
                        Endpoint:{" "}
                        <code className="font-mono text-ink-parchment">
                          {entry.api_base}
                        </code>
                      </p>
                    )}
                    <p className="text-[11px] text-ink-ash">
                      Key:{" "}
                      <code className="font-mono text-ink-silver">
                        {entry.key_hint}
                      </code>
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {savedEntries.length > 1 && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleMoveEntry(idx, -1)}
                          disabled={idx === 0 || isBusy}
                          aria-label={`Move ${meta.label} up`}
                          title="Move up"
                          className="crimson-pill flex h-11 w-11 items-center justify-center rounded-xl text-ink-silver disabled:opacity-35"
                        >
                          <ArrowUp className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMoveEntry(idx, 1)}
                          disabled={idx === savedEntries.length - 1 || isBusy}
                          aria-label={`Move ${meta.label} down`}
                          title="Move down"
                          className="crimson-pill flex h-11 w-11 items-center justify-center rounded-xl text-ink-silver disabled:opacity-35"
                        >
                          <ArrowDown className="h-4 w-4" />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => openEditEditor(entry)}
                      disabled={isBusy}
                      aria-label={`Edit ${meta.label}`}
                      className="crimson-pill inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 py-2 text-xs text-ink-parchment disabled:opacity-50"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingRemove(entry)}
                      disabled={isBusy}
                      aria-label={`Remove ${meta.label}`}
                      className="crimson-pill flex h-11 w-11 items-center justify-center rounded-xl text-ink-silver hover:text-crimson-flare disabled:opacity-50"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}

          {/* Chain Actions: Add Fallback + Disconnect All */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            {savedEntries.length < MAX_PROVIDERS ? (
              <button
                type="button"
                onClick={openAddEditor}
                disabled={isBusy || editorMode?.kind === "add"}
                className="crimson-pill inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs text-ink-parchment disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5 text-astral-gold" />
                Add Fallback Provider
              </button>
            ) : (
              <span className="text-[11px] text-ink-ash">
                Maximum of {MAX_PROVIDERS} providers configured.
              </span>
            )}

            <button
              type="button"
              onClick={() => setConfirmDisconnectAll(true)}
              disabled={isBusy}
              className="crimson-pill inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 py-2 text-xs text-ink-silver hover:text-crimson-flare disabled:opacity-50"
            >
              <Unlink2 className="h-3.5 w-3.5" />
              Disconnect All
            </button>
          </div>
        </div>
      ) : null}

      {/* Inline Add / Edit Form */}
      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="flex flex-col gap-3.5 rounded-2xl border border-ink-silver/15 bg-fog-abyss/60 p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-ink-parchment">
              {editingEntry
                ? `Edit ${CHAT_PROVIDER_PRESETS[editingEntry.provider].label}`
                : savedEntries.length === 0
                  ? "Connect Primary AI Provider"
                  : `Add Fallback Provider (#${savedEntries.length + 1})`}
            </p>
          </div>

          {/* Provider Pills */}
          <div className="flex flex-col gap-1.5">
            <span className="text-xs text-ink-silver">AI Provider</span>
            <div className="flex flex-wrap gap-1.5">
              {CHAT_PROVIDER_ORDER.map((id) => {
                const item = CHAT_PROVIDER_PRESETS[id];
                const active = provider === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleProviderChange(id)}
                    className={`min-h-11 rounded-xl px-3 py-1.5 text-xs transition ${
                      active ? "crimson-pill-active" : "crimson-pill"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] leading-relaxed text-ink-ash">
              {presetMeta.helperText}
            </p>
          </div>

          {/* Model + Presets */}
          <div className="flex flex-col gap-1.5">
            <label className="flex flex-col gap-1.5">
              <span className="text-xs text-ink-silver">Model</span>
              <input
                type="text"
                required
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder={presetMeta.defaultModel}
                className="crimson-input rounded-xl px-3.5 py-2.5 font-mono text-base sm:text-xs"
              />
            </label>
            {presetMeta.presets.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {presetMeta.presets.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setModel(preset)}
                    className={`min-h-11 sm:min-h-9 rounded-lg border px-2.5 py-1 font-mono text-[11px] transition ${
                      model.trim() === preset
                        ? "border-astral-gold/60 bg-astral-gold/15 text-astral-gold"
                        : "border-ink-silver/15 bg-fog-slate/50 text-ink-silver hover:text-ink-parchment"
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Optional Same-Provider Fallback Model */}
          <label className="flex flex-col gap-1.5">
            <span className="text-xs text-ink-silver">
              Fallback Model{" "}
              <span className="text-ink-ash">(optional, same provider)</span>
            </span>
            <input
              type="text"
              value={fallbackModel}
              onChange={(e) => setFallbackModel(e.target.value)}
              placeholder="e.g. gemini-2.5-flash"
              className="crimson-input rounded-xl px-3.5 py-2.5 font-mono text-base sm:text-xs"
            />
          </label>

          {/* Custom / Optional API Base URL */}
          <label className="flex flex-col gap-1.5">
            <span className="text-xs text-ink-silver">
              API Base URL{" "}
              {presetMeta.needsApiBase ? (
                <span className="text-crimson-flare">(required)</span>
              ) : (
                <span className="text-ink-ash">(optional override)</span>
              )}
            </span>
            <input
              type="url"
              required={presetMeta.needsApiBase}
              value={apiBase}
              onChange={(e) => setApiBase(e.target.value)}
              placeholder={
                presetMeta.needsApiBase
                  ? "https://api.example.com/v1 or http://localhost:11434/v1"
                  : "Leave blank for provider default"
              }
              className="crimson-input rounded-xl px-3.5 py-2.5 font-mono text-base sm:text-xs"
            />
          </label>

          {/* API Key Input */}
          <label className="flex flex-col gap-1.5">
            <span className="text-xs text-ink-silver">
              API Key{" "}
              {canReuseStoredKey && editingEntry?.key_hint ? (
                <span className="text-ink-ash">
                  (optional — leave blank to keep current:{" "}
                  {editingEntry.key_hint})
                </span>
              ) : editingEntry ? (
                <span className="text-ink-ash">
                  (required when switching providers)
                </span>
              ) : null}
            </span>
            <div className="relative flex items-center">
              <input
                type={showKey ? "text" : "password"}
                required={!canReuseStoredKey}
                autoComplete="off"
                spellCheck={false}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={
                  canReuseStoredKey
                    ? "Leave blank to keep saved key"
                    : presetMeta.keyPlaceholder
                }
                className="crimson-input w-full rounded-xl py-2.5 pe-12 ps-3.5 font-mono text-base sm:text-xs"
              />
              <button
                type="button"
                onClick={() => setShowKey((prev) => !prev)}
                aria-label={showKey ? "Hide API key" : "Show API key"}
                className="absolute end-0.5 flex h-11 w-11 items-center justify-center rounded-lg text-ink-silver hover:text-ink-parchment"
              >
                {showKey ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>
          </label>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            {savedEntries.length > 0 && (
              <button
                type="button"
                onClick={closeEditor}
                disabled={isBusy}
                className="crimson-pill min-h-11 rounded-xl px-4 py-2 text-xs"
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              disabled={isBusy}
              className="crimson-btn inline-flex min-h-11 items-center gap-1.5 rounded-xl px-4 py-2 text-xs"
            >
              <KeyRound className="h-3.5 w-3.5" />
              {saveChainMutation.isPending
                ? "Saving..."
                : editingEntry
                  ? "Save Changes"
                  : savedEntries.length === 0
                    ? "Connect AI Provider"
                    : "Add to Failover Chain"}
            </button>
          </div>
        </form>
      )}

      <ConfirmDialog
        open={pendingRemove !== null}
        title="Remove AI Provider"
        description={
          pendingRemove
            ? savedEntries.length === 1
              ? `Remove ${CHAT_PROVIDER_PRESETS[pendingRemove.provider].label} (${pendingRemove.model}) and disconnect Direct Librarian Chat? Your local chat threads stay intact.`
              : `Remove ${CHAT_PROVIDER_PRESETS[pendingRemove.provider].label} (${pendingRemove.model}) from your failover chain?`
            : ""
        }
        confirmLabel="Remove"
        loading={isBusy}
        onCancel={() => setPendingRemove(null)}
        onConfirm={handleConfirmRemove}
      />

      <ConfirmDialog
        open={confirmDisconnectAll}
        title="Disconnect All AI Providers"
        description="Remove all encrypted BYOK API keys from Endeavor? Your local chat threads on this device will stay intact, and you can reconnect anytime."
        confirmLabel="Disconnect All"
        loading={disconnectMutation.isPending}
        onCancel={() => setConfirmDisconnectAll(false)}
        onConfirm={() => disconnectMutation.mutate()}
      />
    </div>
  );
}
