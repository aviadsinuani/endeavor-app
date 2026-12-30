import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Sparkles,
  Unlink2,
} from "lucide-react";
import { chatApi } from "../../api";
import { clearJournalToken } from "../../lib/journalTokenCache";
import type { LlmProvider } from "../../types";
import { ConfirmDialog } from "../ui/ConfirmDialog";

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

export function ChatProviderCard() {
  const queryClient = useQueryClient();
  const statusQuery = useQuery({
    queryKey: ["chat", "provider", "status"],
    queryFn: ({ signal }) => chatApi.getProviderStatus(signal),
    staleTime: 60_000,
  });

  const status = statusQuery.data;
  const [editing, setEditing] = useState(false);
  const [provider, setProvider] = useState<LlmProvider>("gemini");
  const [model, setModel] = useState(CHAT_PROVIDER_PRESETS.gemini.defaultModel);
  const [fallbackModel, setFallbackModel] = useState("");
  const [apiBase, setApiBase] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  // Seed form defaults when status loads and user isn't mid-edit
  useEffect(() => {
    if (!status || editing) return;
    if (status.connected && status.provider) {
      setProvider(status.provider);
      setModel(
        status.model || CHAT_PROVIDER_PRESETS[status.provider].defaultModel
      );
      setFallbackModel(status.fallback_model ?? "");
      setApiBase(status.api_base ?? "");
    }
  }, [status, editing]);

  const presetMeta = CHAT_PROVIDER_PRESETS[provider];
  const canReuseStoredKey = Boolean(
    status?.connected && status.provider === provider
  );

  function handleProviderChange(nextProvider: LlmProvider) {
    setProvider(nextProvider);
    if (status?.connected && status.provider === nextProvider) {
      setModel(
        status.model || CHAT_PROVIDER_PRESETS[nextProvider].defaultModel
      );
      setFallbackModel(status.fallback_model ?? "");
      setApiBase(status.api_base ?? "");
    } else {
      setModel(CHAT_PROVIDER_PRESETS[nextProvider].defaultModel);
      setFallbackModel("");
      if (nextProvider !== "custom") {
        setApiBase("");
      }
    }
  }

  const connectMutation = useMutation({
    mutationFn: () => {
      const trimmedKey = apiKey.trim();
      return chatApi.connectProvider({
        provider,
        ...(trimmedKey ? { api_key: trimmedKey } : {}),
        model: model.trim(),
        fallback_model: fallbackModel.trim() || null,
        api_base: apiBase.trim() || null,
      });
    },
    onSuccess: async (nextStatus) => {
      clearJournalToken("llm_chat");
      setApiKey("");
      setShowKey(false);
      setEditing(false);
      queryClient.setQueryData(["chat", "provider", "status"], nextStatus);
      await queryClient.invalidateQueries({
        queryKey: ["chat", "provider", "status"],
      });
      toast.success(
        `Direct Librarian Chat connected (${CHAT_PROVIDER_PRESETS[provider].label} · ${nextStatus.model}).`
      );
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
      setConfirmDisconnect(false);
      setEditing(false);
      setApiKey("");
      queryClient.setQueryData(["chat", "provider", "status"], nextStatus);
      await queryClient.invalidateQueries({
        queryKey: ["chat", "provider", "status"],
      });
      toast.success("Direct Librarian Chat AI provider disconnected.");
    },
    onError: (err) => {
      toast.error(
        err instanceof Error ? err.message : "Failed to disconnect AI provider."
      );
    },
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (connectMutation.isPending) return;
    if (!apiKey.trim() && !canReuseStoredKey) {
      toast.error("Enter your provider API key.");
      return;
    }
    if (!model.trim()) {
      toast.error("Enter a model name.");
      return;
    }
    if (presetMeta.needsApiBase && !apiBase.trim()) {
      toast.error("Custom providers require an API base URL.");
      return;
    }
    connectMutation.mutate();
  }

  const showForm = !status?.connected || editing;

  return (
    <div className="sefirah-card flex flex-col gap-4 rounded-2xl p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles className="h-4 w-4 text-astral-gold" />
            <h3 className="font-mystic text-sm font-semibold text-ink-parchment">
              Direct Librarian Chat (BYOK AI)
            </h3>
            {status?.connected && (
              <span className="inline-flex items-center gap-1 rounded-full border border-spirit-sage/45 bg-spirit-sage/12 px-2 py-0.5 text-[10px] font-semibold text-spirit-sage">
                <CheckCircle2 className="h-3 w-3" />
                Connected
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-ink-silver">
            Connect your own AI API key to chat with the Librarian from any tab
            with grounded Wiki, Journal, Tasks, and Calendar context.
          </p>
        </div>
      </div>

      {/* Zero-Server Privacy Badge */}
      <div className="flex items-start gap-2.5 rounded-xl border border-spirit-sage/25 bg-spirit-sage/8 px-3.5 py-2.5 text-xs text-spirit-sage">
        <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>
          Direct browser-to-AI — zero chat text passes through Endeavor&apos;s
          server. Your key is stored Fernet-encrypted and minted into browser
          RAM on demand.
        </span>
      </div>

      {/* Connected Summary */}
      {statusQuery.isLoading ? (
        <p className="text-xs text-ink-ash">Checking AI provider status...</p>
      ) : status?.connected && !editing ? (
        <div className="flex flex-col gap-3 rounded-2xl border border-ink-silver/15 bg-fog-abyss/60 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1 text-xs">
              <p className="font-medium text-ink-parchment">
                {status.provider
                  ? CHAT_PROVIDER_PRESETS[status.provider].label
                  : "AI Provider"}{" "}
                ·{" "}
                <code className="rounded bg-fog-slate/80 px-1.5 py-0.5 font-mono text-[11px] text-astral-gold">
                  {status.model}
                </code>
              </p>
              {status.fallback_model && (
                <p className="text-[11px] text-ink-silver">
                  Fallback model:{" "}
                  <code className="font-mono text-ink-parchment">
                    {status.fallback_model}
                  </code>
                </p>
              )}
              {status.api_base && (
                <p className="truncate text-[11px] text-ink-silver">
                  Endpoint:{" "}
                  <code className="font-mono text-ink-parchment">
                    {status.api_base}
                  </code>
                </p>
              )}
              {status.key_hint && (
                <p className="text-[11px] text-ink-ash">
                  Key:{" "}
                  <code className="font-mono text-ink-silver">
                    {status.key_hint}
                  </code>
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditing(true);
                  setApiKey("");
                }}
                className="crimson-pill inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs text-ink-parchment"
              >
                Update Key / Model
              </button>
              <button
                type="button"
                onClick={() => setConfirmDisconnect(true)}
                disabled={disconnectMutation.isPending}
                className="crimson-pill inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 py-2 text-xs text-ink-silver hover:text-crimson-flare"
              >
                <Unlink2 className="h-3.5 w-3.5" />
                Disconnect
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Connect / Update Form */}
      {showForm && !statusQuery.isLoading && (
        <form
          onSubmit={handleSubmit}
          className="flex flex-col gap-3.5 rounded-2xl border border-ink-silver/15 bg-fog-abyss/60 p-4"
        >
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

          {/* Optional Fallback Model */}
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
              {canReuseStoredKey && status?.key_hint ? (
                <span className="text-ink-ash">
                  (optional — leave blank to keep current: {status.key_hint})
                </span>
              ) : editing && status?.connected ? (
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
            {editing && status?.connected && (
              <button
                type="button"
                onClick={() => {
                  setEditing(false);
                  setApiKey("");
                  setShowKey(false);
                }}
                className="crimson-pill min-h-11 rounded-xl px-4 py-2 text-xs"
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              disabled={connectMutation.isPending}
              className="crimson-btn inline-flex min-h-11 items-center gap-1.5 rounded-xl px-4 py-2 text-xs"
            >
              <KeyRound className="h-3.5 w-3.5" />
              {connectMutation.isPending
                ? "Saving..."
                : status?.connected
                  ? "Save AI Provider"
                  : "Connect AI Provider"}
            </button>
          </div>
        </form>
      )}

      <ConfirmDialog
        open={confirmDisconnect}
        title="Disconnect Direct Librarian Chat AI"
        description="Remove your encrypted BYOK API key from Endeavor? Your local chat threads on this device will stay intact, and you can reconnect anytime."
        confirmLabel="Disconnect"
        loading={disconnectMutation.isPending}
        onCancel={() => setConfirmDisconnect(false)}
        onConfirm={() => disconnectMutation.mutate()}
      />
    </div>
  );
}
