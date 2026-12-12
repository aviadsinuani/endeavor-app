import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  Check,
  KeyRound,
  Lock,
  Mail,
  Ticket,
  UserPlus,
  UserRound,
} from "lucide-react";
import { authApi } from "../api";
import type { AuthMeResponse } from "../types";
import { CrimsonStar } from "./ui/CrimsonStar";

interface LoginScreenProps {
  inviteRequired: boolean;
  onAuthenticated: (auth: AuthMeResponse) => void;
}

type AuthMode = "login" | "register";

function detectBrowserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function LoginScreen({
  inviteRequired,
  onAuthenticated,
}: LoginScreenProps) {
  const [mode, setMode] = useState<AuthMode>("login");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [rememberMe, setRememberMe] = useState(true);
  const [rememberInteracted, setRememberInteracted] = useState(false);

  const authMutation = useMutation({
    mutationFn: () =>
      mode === "register"
        ? authApi.register({
            email: email.trim(),
            display_name: displayName.trim(),
            password,
            timezone: detectBrowserTimezone(),
            invite_code: inviteRequired ? inviteCode.trim() : undefined,
            remember_me: rememberMe,
          })
        : authApi.login({
            email: email.trim(),
            password,
            remember_me: rememberMe,
          }),
    onSuccess: (response) => {
      setPassword("");
      onAuthenticated(response);
    },
  });

  function switchMode(next: AuthMode) {
    setMode(next);
    authMutation.reset();
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (authMutation.isPending) return;
    authMutation.mutate();
  }

  const errorMessage =
    authMutation.error instanceof Error
      ? authMutation.error.message
      : authMutation.isError
        ? "Authentication failed"
        : null;

  return (
    <div className="relative z-10 flex min-h-dvh items-center justify-center px-4 py-12 pt-[calc(3rem+env(safe-area-inset-top))]">
      <div className="sefirah-card w-full max-w-md rounded-3xl p-6 sm:p-7">
        <div className="mb-5 flex flex-col items-center text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-crimson-flare/45 bg-fog-abyss/90 shadow-[0_0_26px_rgba(185,28,43,0.34)]">
            <CrimsonStar size={24} pulse />
          </div>
          <h1 className="font-mystic text-2xl font-semibold tracking-wider text-ink-parchment">
            Endeavor
          </h1>
          <p className="mt-1 text-[11px] uppercase tracking-[0.22em] text-ink-ash">
            Above the Gray Fog
          </p>

          <div className="mt-4 flex w-44 items-center gap-2.5">
            <span className="h-px flex-1 bg-gradient-to-r from-transparent via-ink-silver/25 to-transparent" />
            <CrimsonStar size={10} variant="gold" />
            <span className="h-px flex-1 bg-gradient-to-r from-transparent via-ink-silver/25 to-transparent" />
          </div>
        </div>

        <div className="mb-5 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => switchMode("login")}
            className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl py-2 text-xs transition ${
              mode === "login" ? "crimson-pill-active" : "crimson-pill"
            }`}
          >
            <KeyRound className="h-3.5 w-3.5" />
            Sign In
          </button>
          <button
            type="button"
            onClick={() => switchMode("register")}
            className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl py-2 text-xs transition ${
              mode === "register" ? "crimson-pill-active" : "crimson-pill"
            }`}
          >
            <UserPlus className="h-3.5 w-3.5" />
            Create Account
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
          {mode === "register" && (
            <label className="flex flex-col gap-1.5">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-silver">
                <UserRound className="h-3.5 w-3.5 text-crimson-flare" />
                Display Name
              </span>
              <input
                type="text"
                dir="auto"
                autoComplete="name"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="How should Endeavor greet you?"
                className="crimson-input bidi-text rounded-xl px-3.5 py-2.5 text-base sm:text-sm"
              />
            </label>
          )}

          <label className="flex flex-col gap-1.5">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-silver">
              <Mail className="h-3.5 w-3.5 text-crimson-flare" />
              Email
            </span>
            <input
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="crimson-input rounded-xl px-3.5 py-2.5 text-base sm:text-sm"
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-silver">
              <Lock className="h-3.5 w-3.5 text-crimson-flare" />
              Password
            </span>
            <input
              type="password"
              autoComplete={
                mode === "register" ? "new-password" : "current-password"
              }
              required
              minLength={mode === "register" ? 8 : 1}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={
                mode === "register"
                  ? "At least 8 characters..."
                  : "Enter your password..."
              }
              className="crimson-input rounded-xl px-3.5 py-2.5 text-base sm:text-sm"
            />
          </label>

          {mode === "register" && inviteRequired && (
            <label className="flex flex-col gap-1.5">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-silver">
                <Ticket className="h-3.5 w-3.5 text-crimson-flare" />
                Invite Code
              </span>
              <input
                type="text"
                required
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                placeholder="Enter invite code..."
                className="crimson-input rounded-xl px-3.5 py-2.5 text-base sm:text-sm"
              />
            </label>
          )}

          <div className="flex items-center">
            <button
              type="button"
              role="checkbox"
              aria-checked={rememberMe}
              onClick={() => {
                setRememberInteracted(true);
                setRememberMe((prev) => !prev);
              }}
              className="inline-flex min-h-11 -ml-2 cursor-pointer items-center gap-2.5 rounded-xl px-2 text-xs text-ink-silver hover:text-ink-parchment"
            >
              <span
                className={`relative flex h-5 w-5 shrink-0 items-center justify-center rounded-md ${
                  rememberMe
                    ? rememberInteracted
                      ? "crimson-checkbox-checked"
                      : "crimson-checkbox-checked-static"
                    : "crimson-checkbox"
                }`}
              >
                {rememberMe && <Check className="h-3.5 w-3.5 stroke-[3]" />}
              </span>
              <span>Stay signed in on this device</span>
            </button>
          </div>

          {errorMessage && (
            <div className="rounded-xl border border-crimson-flare/50 bg-crimson-deep/65 px-3.5 py-2 text-xs text-ink-parchment">
              {errorMessage}
            </div>
          )}

          <button
            type="submit"
            disabled={authMutation.isPending}
            className="crimson-btn mt-1 inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm"
          >
            {mode === "register" ? (
              <UserPlus className="h-4 w-4" />
            ) : (
              <KeyRound className="h-4 w-4" />
            )}
            <span>
              {authMutation.isPending
                ? mode === "register"
                  ? "Creating Account..."
                  : "Signing In..."
                : mode === "register"
                  ? "Create Account"
                  : "Enter the Fog"}
            </span>
          </button>
        </form>
      </div>
    </div>
  );
}
