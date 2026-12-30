import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, ShieldAlert, Trash2 } from "lucide-react";
import { accountApi } from "../../api";
import { clearAllJournalTokens } from "../../lib/journalTokenCache";
import { clearUserChatData } from "../../lib/chatDb";
import { clearUserJournalData } from "../../lib/journalDb";
import { clearUserWikiData } from "../../lib/wikiDb";

interface DangerZoneCardProps {
  userId: number;
  onAccountDeleted: () => void;
}

export function DangerZoneCard({
  userId,
  onAccountDeleted,
}: DangerZoneCardProps) {
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");

  const exportMutation = useMutation({
    mutationFn: () => accountApi.downloadExport(),
    onSuccess: () => toast.success("Exported lists to endeavor-export.json."),
    onError: (err) =>
      toast.error(err instanceof Error ? err.message : "Export failed"),
  });

  const deleteMutation = useMutation({
    mutationFn: () => accountApi.deleteAccount(deletePassword),
    onSuccess: async () => {
      clearAllJournalTokens();
      try {
        await clearUserJournalData(userId);
        await clearUserWikiData(userId);
        await clearUserChatData(userId);
        window.localStorage.removeItem(`endeavor:journal_prefs:${userId}`);
        window.localStorage.removeItem(`endeavor:wiki_prefs:${userId}`);
        window.localStorage.removeItem(`endeavor:chat_prefs:${userId}`);
      } catch {
        // Best-effort cleanup of local diary, wiki cache & prefs on this device
      }
      toast.success("Account deleted.");
      onAccountDeleted();
    },
    onError: (err) => {
      toast.error(
        err instanceof Error ? err.message : "Could not delete account"
      );
    },
  });

  function handleDelete(e: React.FormEvent) {
    e.preventDefault();
    if (!deletePassword || deleteMutation.isPending) return;
    deleteMutation.mutate();
  }

  return (
    <div className="sefirah-card flex flex-col gap-4 rounded-2xl p-5">
      <div className="flex items-center gap-2">
        <ShieldAlert className="h-4 w-4 text-crimson-flare" />
        <h3 className="font-mystic text-sm font-semibold text-ink-parchment">
          Data &amp; Danger Zone
        </h3>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-ink-silver/15 bg-fog-abyss/60 p-4">
        <div>
          <p className="text-sm font-medium text-ink-parchment">
            Export Your Lists
          </p>
          <p className="text-xs text-ink-silver">
            Download all your nested lists and tasks as a JSON backup.
          </p>
        </div>
        <button
          type="button"
          onClick={() => exportMutation.mutate()}
          disabled={exportMutation.isPending}
          className="crimson-pill inline-flex min-h-11 items-center gap-1.5 rounded-xl px-4 py-2 text-xs"
        >
          <Download className="h-3.5 w-3.5 text-astral-gold" />
          {exportMutation.isPending ? "Exporting..." : "Export JSON"}
        </button>
      </div>

      <div className="flex flex-col gap-3 rounded-2xl border border-crimson-star/40 bg-crimson-deep/20 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium text-ink-parchment">
              Delete Account
            </p>
            <p className="text-xs text-ink-silver">
              Permanently delete your account, all nested lists, and revoke
              stored integration tokens.
            </p>
          </div>
          {!showDeleteConfirm && (
            <button
              type="button"
              onClick={() => setShowDeleteConfirm(true)}
              className="crimson-pill inline-flex min-h-11 items-center gap-1.5 rounded-xl border-crimson-star/50 px-3.5 py-2 text-xs text-crimson-flare"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete Account
            </button>
          )}
        </div>

        {showDeleteConfirm && (
          <form
            onSubmit={handleDelete}
            className="flex flex-col gap-2.5 sm:flex-row"
          >
            <input
              type="password"
              required
              placeholder="Confirm your password to delete..."
              value={deletePassword}
              onChange={(e) => setDeletePassword(e.target.value)}
              className="crimson-input flex-1 rounded-xl px-3.5 py-2.5 text-base sm:text-xs"
            />
            <button
              type="button"
              onClick={() => {
                setShowDeleteConfirm(false);
                setDeletePassword("");
              }}
              className="crimson-pill min-h-11 rounded-xl px-4 py-2 text-xs"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={deleteMutation.isPending || !deletePassword}
              className="crimson-btn min-h-11 rounded-xl px-4 py-2 text-xs"
            >
              {deleteMutation.isPending ? "Deleting..." : "Confirm Delete"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
