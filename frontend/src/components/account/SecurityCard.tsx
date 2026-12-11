import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { KeyRound } from "lucide-react";
import { accountApi } from "../../api";

export function SecurityCard() {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");

  const passwordMutation = useMutation({
    mutationFn: () =>
      accountApi.changePassword({
        current_password: currentPassword,
        new_password: newPassword,
      }),
    onSuccess: () => {
      setCurrentPassword("");
      setNewPassword("");
      toast.success(
        "Password updated. Other signed-in devices have been signed out."
      );
    },
    onError: (err) => {
      toast.error(
        err instanceof Error ? err.message : "Failed to update password"
      );
    },
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!currentPassword || !newPassword || passwordMutation.isPending) return;
    passwordMutation.mutate();
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="sefirah-card flex flex-col gap-4 rounded-2xl p-5"
    >
      <div className="flex items-center gap-2">
        <KeyRound className="h-4 w-4 text-crimson-flare" />
        <h3 className="font-mystic text-sm font-semibold text-ink-parchment">
          Security
        </h3>
      </div>

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-ink-silver">Current Password</span>
          <input
            type="password"
            autoComplete="current-password"
            required
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            className="crimson-input rounded-xl px-3.5 py-2.5 text-base sm:text-sm"
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-ink-silver">
            New Password (8+ chars)
          </span>
          <input
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="crimson-input rounded-xl px-3.5 py-2.5 text-base sm:text-sm"
          />
        </label>
      </div>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={
            passwordMutation.isPending ||
            !currentPassword ||
            newPassword.length < 8
          }
          className="crimson-btn min-h-11 rounded-xl px-4 py-2 text-xs"
        >
          {passwordMutation.isPending ? "Updating..." : "Update Password"}
        </button>
      </div>
    </form>
  );
}
