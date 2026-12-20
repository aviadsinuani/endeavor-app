import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { KeyRound, ShieldOff } from "lucide-react";
import { accountApi } from "../../api";
import { ConfirmDialog } from "../ui/ConfirmDialog";

interface SecurityCardProps {
  onSignedOutAll: () => void;
}

export function SecurityCard({ onSignedOutAll }: SecurityCardProps) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmLogoutAll, setConfirmLogoutAll] = useState(false);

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

  const logoutAllMutation = useMutation({
    mutationFn: () => accountApi.logoutAll(),
    onSuccess: () => {
      setConfirmLogoutAll(false);
      toast.success("Signed out of all devices.");
      onSignedOutAll();
    },
    onError: (err) => {
      toast.error(
        err instanceof Error ? err.message : "Could not sign out all devices"
      );
    },
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!currentPassword || !newPassword || passwordMutation.isPending) return;
    passwordMutation.mutate();
  }

  return (
    <div className="sefirah-card flex flex-col gap-5 rounded-2xl p-5">
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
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

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-ink-silver/15 bg-fog-abyss/60 p-4">
        <div>
          <p className="text-sm font-medium text-ink-parchment">
            Active Sessions
          </p>
          <p className="text-xs text-ink-silver">
            Revoke all persistent sessions on phones and browsers immediately.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setConfirmLogoutAll(true)}
          disabled={logoutAllMutation.isPending}
          className="crimson-pill inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs text-crimson-flare hover:text-ink-parchment"
        >
          <ShieldOff className="h-3.5 w-3.5" />
          Sign Out All Devices
        </button>
      </div>

      <ConfirmDialog
        open={confirmLogoutAll}
        title="Sign Out All Devices"
        description="This will immediately revoke every active session across all browsers and phones, including this device. You will need to sign in again."
        confirmLabel="Sign Out All"
        loading={logoutAllMutation.isPending}
        onCancel={() => setConfirmLogoutAll(false)}
        onConfirm={() => logoutAllMutation.mutate()}
      />
    </div>
  );
}
