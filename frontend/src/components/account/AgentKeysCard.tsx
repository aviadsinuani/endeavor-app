import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Bot,
  Check,
  Copy,
  KeyRound,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { agentApi } from "../../api";
import type { AgentApiKey, AgentApiKeyCreated } from "../../types";
import { ConfirmDialog } from "../ui/ConfirmDialog";

const DATE_TIME_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

function formatTimestamp(iso: string | null): string {
  if (!iso) return "Never used yet";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return DATE_TIME_FORMATTER.format(parsed);
}

export function AgentKeysCard() {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [requireReview, setRequireReview] = useState(true);
  const [newlyCreated, setNewlyCreated] = useState<AgentApiKeyCreated | null>(
    null
  );
  const [copied, setCopied] = useState(false);
  const copyResetTimerRef = useRef<number | null>(null);
  const [pendingRevoke, setPendingRevoke] = useState<AgentApiKey | null>(null);
  const [togglingKeyId, setTogglingKeyId] = useState<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
      }
    };
  }, []);

  const keysQuery = useQuery({
    queryKey: ["account", "agent-keys"],
    queryFn: ({ signal }) => agentApi.listKeys(signal),
    staleTime: 30_000,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      agentApi.createKey({
        name: name.trim() || "Wiki Librarian",
        require_review: requireReview,
      }),
    onSuccess: async (created) => {
      setNewlyCreated(created);
      setCopied(false);
      setName("");
      toast.success(
        `Agent key "${created.name}" created. Copy it now—it won't be shown again.`
      );
      await queryClient.invalidateQueries({
        queryKey: ["account", "agent-keys"],
      });
    },
    onError: (err) => {
      toast.error(
        err instanceof Error ? err.message : "Failed to create agent key"
      );
    },
  });

  const toggleReviewMutation = useMutation({
    mutationFn: ({
      keyId,
      nextRequireReview,
    }: {
      keyId: number;
      nextRequireReview: boolean;
    }) => agentApi.updateKey(keyId, { require_review: nextRequireReview }),
    onMutate: ({ keyId }) => {
      setTogglingKeyId(keyId);
    },
    onSuccess: async (updated) => {
      queryClient.setQueryData<AgentApiKey[]>(
        ["account", "agent-keys"],
        (prev) =>
          prev
            ? prev.map((item) => (item.id === updated.id ? updated : item))
            : prev
      );
      toast.success(
        updated.require_review
          ? `"${updated.name}" switched to Review mode.`
          : `"${updated.name}" switched to Free Range mode.`
      );
      await queryClient.invalidateQueries({
        queryKey: ["account", "agent-keys"],
      });
    },
    onError: (err) => {
      toast.error(
        err instanceof Error ? err.message : "Failed to update key permissions"
      );
    },
    onSettled: () => {
      setTogglingKeyId(null);
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (keyId: number) => agentApi.revokeKey(keyId),
    onSuccess: async (_, revokedId) => {
      if (newlyCreated?.id === revokedId) {
        setNewlyCreated(null);
      }
      setPendingRevoke(null);
      toast.success("Agent API key revoked.");
      await queryClient.invalidateQueries({
        queryKey: ["account", "agent-keys"],
      });
    },
    onError: (err) => {
      toast.error(
        err instanceof Error ? err.message : "Failed to revoke agent key"
      );
    },
  });

  function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (createMutation.isPending) return;
    createMutation.mutate();
  }

  async function handleCopyRawKey() {
    if (!newlyCreated) return;
    try {
      await navigator.clipboard.writeText(newlyCreated.api_key);
      setCopied(true);
      toast.success("Copied Agent API key to clipboard.");
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
      }
      copyResetTimerRef.current = window.setTimeout(() => {
        copyResetTimerRef.current = null;
        setCopied(false);
      }, 2500);
    } catch {
      toast.error("Could not copy automatically—select and copy the key manually.");
    }
  }

  const keys = keysQuery.data ?? [];

  return (
    <div className="sefirah-card flex flex-col gap-4 rounded-2xl p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Bot className="h-4 w-4 text-astral-gold" />
            <h3 className="font-mystic text-sm font-semibold text-ink-parchment">
              AI Agents
            </h3>
          </div>
          <p className="mt-1 text-xs text-ink-silver">
            Mint scoped Bearer API keys for your Wiki Librarian or external AI
            agents to manage Routine Missions, tasks, and Calendar entries.
          </p>
        </div>
      </div>

      {/* Create Key Form */}
      <form
        onSubmit={handleCreate}
        className="flex flex-col gap-3 rounded-2xl border border-ink-silver/15 bg-fog-abyss/60 p-4"
      >
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end">
          <label className="flex flex-1 flex-col gap-1.5">
            <span className="text-xs text-ink-silver">Agent Key Name</span>
            <input
              type="text"
              dir="auto"
              maxLength={120}
              placeholder="Wiki Librarian"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="crimson-input bidi-text rounded-xl px-3.5 py-2.5 text-base sm:text-sm"
            />
          </label>
          <button
            type="submit"
            disabled={createMutation.isPending}
            className="crimson-btn inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs"
          >
            <Plus className="h-3.5 w-3.5" />
            {createMutation.isPending ? "Generating..." : "Generate Key"}
          </button>
        </div>

        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-ink-silver/12 bg-fog-slate/40 px-3 py-2.5">
          <input
            type="checkbox"
            checked={requireReview}
            onChange={(e) => setRequireReview(e.target.checked)}
            className="sr-only"
          />
          <span
            aria-hidden="true"
            className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md ${
              requireReview ? "crimson-checkbox-checked" : "crimson-checkbox"
            }`}
          >
            {requireReview && <Check className="h-3.5 w-3.5 stroke-[3]" />}
          </span>
          <span className="min-w-0 flex-1 text-xs">
            <span className="block font-medium text-ink-parchment">
              Require review for user lists &amp; Calendar
            </span>
            <span className="mt-0.5 block text-[11px] leading-relaxed text-ink-silver">
              {requireReview
                ? "Review mode: auto-manages Missions & AI-created lists; queues edits to your lists and Calendar for 1-tap approval."
                : "Free Range mode: directly adds, edits, and deletes tasks and Calendar events (within safety caps)."}
            </span>
          </span>
        </label>
      </form>

      {/* One-time Raw Key Reveal */}
      {newlyCreated && (
        <div className="rounded-2xl border border-astral-gold/50 bg-astral-gold/10 p-4">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 shrink-0 text-astral-gold" />
              <p className="text-xs font-semibold text-astral-gold">
                Save your one-time key for{" "}
                <bdi dir="auto" className="bidi-isolate text-ink-parchment">
                  {newlyCreated.name}
                </bdi>
              </p>
            </div>
            <button
              type="button"
              onClick={() => setNewlyCreated(null)}
              aria-label="Dismiss new key notice"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-silver hover:text-ink-parchment"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <p className="mt-1 text-[11px] text-ink-silver">
            This secret is hashed on the server and will not be displayed again.
            Add it as <code className="text-ink-parchment">ENDEAVOR_AGENT_KEY</code>{" "}
            in your Wiki Vault&apos;s GitHub Actions secrets.
          </p>

          <div className="mt-2.5 flex flex-col gap-2 sm:flex-row sm:items-center">
            <code className="block flex-1 overflow-x-auto rounded-xl border border-astral-gold/30 bg-fog-abyss/90 px-3 py-2.5 font-mono text-xs text-ink-parchment select-all">
              {newlyCreated.api_key}
            </code>
            <button
              type="button"
              onClick={() => void handleCopyRawKey()}
              className="crimson-btn inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy Key
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Existing Keys List */}
      {keysQuery.isLoading ? (
        <p className="text-xs text-ink-ash">Loading agent keys...</p>
      ) : keysQuery.isError ? (
        <p className="text-xs text-crimson-flare">
          {keysQuery.error instanceof Error
            ? keysQuery.error.message
            : "Could not load agent keys."}
        </p>
      ) : keys.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-ink-silver/20 bg-fog-abyss/40 px-4 py-5 text-center text-xs text-ink-ash">
          No active AI Agent keys yet. Generate one above to connect your Wiki
          Librarian.
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {keys.map((keyItem) => {
            const isToggling = togglingKeyId === keyItem.id;
            return (
              <div
                key={keyItem.id}
                className="flex flex-col gap-3 rounded-2xl border border-ink-silver/15 bg-fog-abyss/60 p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        dir="auto"
                        className="bidi-text text-sm font-semibold text-ink-parchment"
                      >
                        {keyItem.name}
                      </span>
                      <code className="rounded-md border border-ink-silver/20 bg-fog-slate/70 px-1.5 py-0.5 font-mono text-[11px] text-ink-silver">
                        {keyItem.key_prefix}…
                      </code>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                          keyItem.require_review
                            ? "border-spirit-sage/45 bg-spirit-sage/12 text-spirit-sage"
                            : "border-astral-gold/50 bg-astral-gold/15 text-astral-gold"
                        }`}
                      >
                        {keyItem.require_review ? (
                          <>
                            <ShieldCheck className="h-3 w-3" />
                            Review Mode
                          </>
                        ) : (
                          <>
                            <Sparkles className="h-3 w-3" />
                            Free Range
                          </>
                        )}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-ink-ash tabular-nums">
                      Last used: {formatTimestamp(keyItem.last_used_at)} ·
                      Created {formatTimestamp(keyItem.created_at)}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setPendingRevoke(keyItem)}
                    disabled={revokeMutation.isPending}
                    aria-label={`Revoke ${keyItem.name}`}
                    className="crimson-pill inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 py-2 text-xs text-ink-silver hover:text-crimson-flare"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Revoke
                  </button>
                </div>

                {/* Per-key Review <-> Free Range toggle */}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-ink-silver/12 bg-fog-slate/35 px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-ink-parchment">
                      Require review for user lists &amp; Calendar
                    </p>
                    <p className="mt-0.5 text-[11px] leading-snug text-ink-silver">
                      {keyItem.require_review
                        ? "Auto-applies inside AI lists & Missions; queues user list and Calendar changes for approval."
                        : "Free Range active: applies task and Calendar changes directly without waiting for approval."}
                    </p>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={keyItem.require_review}
                    aria-label={`Require review for ${keyItem.name}`}
                    disabled={isToggling}
                    onClick={() =>
                      toggleReviewMutation.mutate({
                        keyId: keyItem.id,
                        nextRequireReview: !keyItem.require_review,
                      })
                    }
                    className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium transition ${
                      keyItem.require_review
                        ? "border-spirit-sage/45 bg-spirit-sage/15 text-spirit-sage hover:bg-spirit-sage/20"
                        : "border-astral-gold/50 bg-astral-gold/15 text-astral-gold hover:bg-astral-gold/25"
                    } disabled:opacity-60`}
                  >
                    <span
                      className={`inline-flex h-4 w-7 items-center rounded-full p-0.5 transition ${
                        keyItem.require_review
                          ? "bg-spirit-sage/60 justify-end"
                          : "bg-ink-ash/45 justify-start"
                      }`}
                    >
                      <span className="h-3 w-3 rounded-full bg-ink-parchment shadow-sm" />
                    </span>
                    <span>
                      {isToggling
                        ? "Saving..."
                        : keyItem.require_review
                          ? "Review ON"
                          : "Free Range"}
                    </span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={pendingRevoke !== null}
        title="Revoke Agent API Key"
        description={
          pendingRevoke ? (
            <>
              Immediately revoke &ldquo;
              <bdi
                dir="auto"
                className="bidi-isolate font-medium text-ink-parchment"
              >
                {pendingRevoke.name}
              </bdi>
              &rdquo; (<code>{pendingRevoke.key_prefix}…</code>)? Any workflow
              using this token will immediately lose access to Endeavor.
            </>
          ) : (
            ""
          )
        }
        confirmLabel="Revoke Key"
        loading={revokeMutation.isPending}
        onCancel={() => setPendingRevoke(null)}
        onConfirm={() => {
          if (pendingRevoke) revokeMutation.mutate(pendingRevoke.id);
        }}
      />
    </div>
  );
}
