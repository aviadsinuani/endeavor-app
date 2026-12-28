import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, ChevronDown, ChevronUp, Sparkles, X } from "lucide-react";
import { agentApi } from "../../api";
import { formatProposalSummary } from "../../lib/agentFormatters";
import type { AgentProposal } from "../../types";

interface LibrarianProposalsBannerProps {
  targetType: "todo" | "calendar";
}

const ACTION_BADGE_STYLES: Record<"Add" | "Edit" | "Delete", string> = {
  Add: "border-spirit-sage/50 bg-spirit-sage/15 text-spirit-sage",
  Edit: "border-astral-gold/50 bg-astral-gold/15 text-astral-gold",
  Delete: "border-crimson-flare/50 bg-crimson-star/20 text-crimson-flare",
};

export function LibrarianProposalsBanner({
  targetType,
}: LibrarianProposalsBannerProps) {
  const queryClient = useQueryClient();
  const [expanded, setExpanded] = useState(true);
  const [busyIds, setBusyIds] = useState<Set<number>>(() => new Set());
  const [approvingIds, setApprovingIds] = useState<Set<number>>(
    () => new Set()
  );

  const proposalsQuery = useQuery({
    queryKey: ["agent", "proposals", "pending"],
    queryFn: ({ signal }) => agentApi.listProposals("pending", signal),
    staleTime: 20_000,
  });

  function markBusy(id: number, approving: boolean) {
    setBusyIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    if (approving) {
      setApprovingIds((prev) => {
        const next = new Set(prev);
        next.add(id);
        return next;
      });
    }
  }

  function clearBusy(id: number) {
    setBusyIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    setApprovingIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }

  const approveMutation = useMutation({
    mutationFn: (proposalId: number) => agentApi.approveProposal(proposalId),
    onMutate: (proposalId) => markBusy(proposalId, true),
    onSuccess: async () => {
      toast.success("Librarian proposal approved and applied.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["agent", "proposals"] }),
        targetType === "todo"
          ? queryClient.invalidateQueries({ queryKey: ["todos"] })
          : queryClient.invalidateQueries({ queryKey: ["calendar", "events"] }),
      ]);
    },
    onError: (err) => {
      toast.error(
        err instanceof Error ? err.message : "Failed to apply proposal"
      );
      void queryClient.invalidateQueries({ queryKey: ["agent", "proposals"] });
    },
    onSettled: (_data, _err, proposalId) => clearBusy(proposalId),
  });

  const dismissMutation = useMutation({
    mutationFn: (proposalId: number) => agentApi.dismissProposal(proposalId),
    onMutate: (proposalId) => markBusy(proposalId, false),
    onSuccess: async () => {
      toast.info("Proposal dismissed.");
      await queryClient.invalidateQueries({ queryKey: ["agent", "proposals"] });
    },
    onError: (err) => {
      toast.error(
        err instanceof Error ? err.message : "Failed to dismiss proposal"
      );
    },
    onSettled: (_data, _err, proposalId) => clearBusy(proposalId),
  });

  const proposals: AgentProposal[] = (proposalsQuery.data ?? []).filter(
    (item) => item.target_type === targetType && item.status === "pending"
  );

  if (proposals.length === 0) {
    return null;
  }

  return (
    <div className="sefirah-card rounded-2xl border-astral-gold/35 p-3.5">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex min-h-10 w-full items-center justify-between gap-2 text-left"
      >
        <div className="flex min-w-0 items-center gap-2">
          <Sparkles className="h-4 w-4 shrink-0 text-astral-gold" />
          <span className="font-mystic truncate text-xs font-semibold tracking-wide text-ink-parchment sm:text-sm">
            ✦ Librarian Proposals ({proposals.length})
          </span>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-ink-silver">
          {expanded ? "Hide" : "Review"}
          {expanded ? (
            <ChevronUp className="h-4 w-4" />
          ) : (
            <ChevronDown className="h-4 w-4" />
          )}
        </span>
      </button>

      {expanded && (
        <div className="mt-3 flex flex-col gap-2.5">
          {proposals.map((proposal) => {
            const summary = formatProposalSummary(proposal);
            const isBusy = busyIds.has(proposal.id);
            const isApproving = approvingIds.has(proposal.id);
            return (
              <div
                key={proposal.id}
                className="flex flex-col gap-2.5 rounded-xl border border-ink-silver/15 bg-fog-abyss/70 p-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                          ACTION_BADGE_STYLES[summary.actionLabel]
                        }`}
                      >
                        {summary.actionLabel}
                      </span>
                      <span
                        dir="auto"
                        className="bidi-text min-w-0 break-words text-xs font-semibold text-ink-parchment sm:text-sm"
                      >
                        {summary.title}
                      </span>
                    </div>

                    {summary.meta && (
                      <p
                        dir="auto"
                        className="bidi-text mt-1 text-[11px] text-astral-gold tabular-nums"
                      >
                        {summary.meta}
                      </p>
                    )}

                    <p
                      dir="auto"
                      className="bidi-text mt-1.5 whitespace-pre-wrap break-words text-xs leading-snug text-ink-silver"
                    >
                      {proposal.reason}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <span
                    dir="auto"
                    className="bidi-text text-[10px] text-ink-ash"
                  >
                    From {proposal.agent_name}
                  </span>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => dismissMutation.mutate(proposal.id)}
                      className="crimson-pill inline-flex min-h-10 items-center gap-1 rounded-xl px-3 py-1.5 text-xs text-ink-silver hover:text-ink-parchment disabled:opacity-60"
                    >
                      <X className="h-3.5 w-3.5" />
                      Dismiss
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => approveMutation.mutate(proposal.id)}
                      className="crimson-btn inline-flex min-h-10 items-center gap-1 rounded-xl px-3.5 py-1.5 text-xs disabled:opacity-60"
                    >
                      <Check className="h-3.5 w-3.5" />
                      {isApproving ? "Applying..." : "Approve"}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
