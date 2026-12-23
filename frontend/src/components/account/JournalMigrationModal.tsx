import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  Check,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import type { JournalStorageProvider } from "../../types";
import {
  executeJournalMigration,
  planJournalMigration,
  resolveMigrationDates,
  type JournalMigrationPlan,
  type JournalMigrationProgress,
  type JournalMigrationResult,
  type MigrationConflictPolicy,
  type MigrationDirection,
} from "../../lib/journalMigration";

type WizardStage = "configure" | "migrating" | "summary";

interface JournalMigrationModalProps {
  open: boolean;
  userId: number;
  activeProvider: JournalStorageProvider;
  onClose: () => void;
  onSwitchActiveProvider: (provider: JournalStorageProvider) => Promise<void>;
}

const CONFLICT_OPTIONS: Array<{
  value: MigrationConflictPolicy;
  label: string;
  description: string;
}> = [
  {
    value: "skip",
    label: "Skip existing (Recommended)",
    description: "Keep destination files untouched when a date already exists.",
  },
  {
    value: "merge",
    label: "Keep both (Merge)",
    description:
      "Skip identical notes; append differing entries under a Migrated Copy heading.",
  },
  {
    value: "overwrite",
    label: "Overwrite destination",
    description:
      "Replace existing destination dates with the source entry content.",
  },
];

function providerName(provider: JournalStorageProvider): string {
  return provider === "github" ? "GitHub" : "Google Drive";
}

export function JournalMigrationModal({
  open,
  userId,
  activeProvider,
  onClose,
  onSwitchActiveProvider,
}: JournalMigrationModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const scanRequestIdRef = useRef(0);
  const isMountedRef = useRef(true);
  const activeProviderRef = useRef(activeProvider);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
      scanRequestIdRef.current += 1;
    };
  }, []);

  useEffect(() => {
    activeProviderRef.current = activeProvider;
  }, [activeProvider]);

  const defaultDirection: MigrationDirection =
    activeProvider === "github" ? "github_to_drive" : "drive_to_github";

  const [stage, setStage] = useState<WizardStage>("configure");
  const [direction, setDirection] =
    useState<MigrationDirection>(defaultDirection);
  const [conflictPolicy, setConflictPolicy] =
    useState<MigrationConflictPolicy>("skip");
  const [includeLocalUnsynced, setIncludeLocalUnsynced] = useState(true);
  const [switchAfter, setSwitchAfter] = useState(true);

  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [plan, setPlan] = useState<JournalMigrationPlan | null>(null);

  const [progress, setProgress] = useState<JournalMigrationProgress | null>(
    null
  );
  const [cancelling, setCancelling] = useState(false);

  const [result, setResult] = useState<JournalMigrationResult | null>(null);
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [switchedToProvider, setSwitchedToProvider] =
    useState<JournalStorageProvider | null>(null);

  const sourceProvider: JournalStorageProvider =
    direction === "drive_to_github" ? "google_drive" : "github";
  const targetProvider: JournalStorageProvider =
    direction === "drive_to_github" ? "github" : "google_drive";

  const runScan = useCallback(
    async (targetDirection: MigrationDirection) => {
      const reqId = ++scanRequestIdRef.current;
      setScanning(true);
      setScanError(null);
      setPlan(null);
      try {
        const scanned = await planJournalMigration(userId, targetDirection);
        if (!isMountedRef.current || scanRequestIdRef.current !== reqId) return;
        setPlan(scanned);
      } catch (err) {
        if (!isMountedRef.current || scanRequestIdRef.current !== reqId) return;
        setScanError(
          err instanceof Error
            ? err.message
            : "Could not scan your connected journal storage providers."
        );
      } finally {
        if (isMountedRef.current && scanRequestIdRef.current === reqId) {
          setScanning(false);
        }
      }
    },
    [userId]
  );

  // Open/close native <dialog> and reset wizard state cleanly only when `open` changes
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) {
        dialog.showModal();
      }
      const nextDir: MigrationDirection =
        activeProviderRef.current === "github"
          ? "github_to_drive"
          : "drive_to_github";
      setStage("configure");
      setDirection(nextDir);
      setConflictPolicy("skip");
      setIncludeLocalUnsynced(true);
      setSwitchAfter(true);
      setProgress(null);
      setResult(null);
      setFatalError(null);
      setCancelling(false);
      setSwitchedToProvider(null);
      void runScan(nextDir);
    } else {
      abortRef.current?.abort();
      abortRef.current = null;
      if (dialog.open) {
        dialog.close();
      }
    }
  }, [open, runScan]);

  const plannedDates = useMemo(() => {
    if (!plan) return [];
    return resolveMigrationDates(plan, { includeLocalUnsynced });
  }, [plan, includeLocalUnsynced]);

  const estimatedWritesCount = useMemo(() => {
    if (!plan) return 0;
    if (conflictPolicy !== "skip") return plannedDates.length;
    const targetMap =
      plan.targetProvider === "google_drive"
        ? plan.driveByDate
        : plan.githubByDate;
    return plannedDates.filter((date) => !(date in targetMap)).length;
  }, [plan, plannedDates, conflictPolicy]);

  const handleDirectionChange = (nextDir: MigrationDirection) => {
    if (nextDir === direction || stage === "migrating") return;
    setDirection(nextDir);
    void runScan(nextDir);
  };

  const runMigration = async (onlyDates?: string[]) => {
    if (!plan) return;

    const controller = new AbortController();
    abortRef.current = controller;
    setStage("migrating");
    setCancelling(false);
    setFatalError(null);

    const priorResult = onlyDates ? result : null;

    const initialProgress: JournalMigrationProgress = {
      completed: 0,
      total: onlyDates ? onlyDates.length : plannedDates.length,
      currentDate: null,
      copied: 0,
      merged: 0,
      skipped: 0,
      failed: 0,
      failures: [],
    };
    let latestProgress = initialProgress;
    setProgress(initialProgress);

    try {
      const execResult = await executeJournalMigration(
        userId,
        plan,
        {
          conflictPolicy,
          includeLocalUnsynced,
          onlyDates,
          signal: controller.signal,
        },
        (prog) => {
          latestProgress = prog;
          if (isMountedRef.current) {
            setProgress(prog);
          }
        }
      );

      if (!isMountedRef.current) return;

      const combinedResult: JournalMigrationResult = priorResult
        ? {
            direction: execResult.direction,
            copied: priorResult.copied + execResult.copied,
            merged: priorResult.merged + execResult.merged,
            skipped: priorResult.skipped + execResult.skipped,
            failed: execResult.failed,
            cancelled: execResult.cancelled,
            totalAttempted:
              priorResult.totalAttempted + execResult.totalAttempted,
          }
        : execResult;

      setResult(combinedResult);
      setStage("summary");

      if (
        switchAfter &&
        !execResult.cancelled &&
        combinedResult.failed.length === 0 &&
        activeProviderRef.current !== plan.targetProvider
      ) {
        try {
          await onSwitchActiveProvider(plan.targetProvider);
          if (isMountedRef.current) {
            setSwitchedToProvider(plan.targetProvider);
          }
        } catch {
          // Toast already surfaced by IntegrationsCard mutation
        }
      }
    } catch (err) {
      if (!isMountedRef.current) return;
      setFatalError(
        err instanceof Error
          ? err.message
          : "Migration stopped due to an authentication or network error."
      );
      const preservedFailures = new Map(
        (priorResult?.failed ?? []).map((item) => [item.date, item])
      );
      for (const item of latestProgress.failures) {
        preservedFailures.set(item.date, item);
      }
      setResult({
        direction: plan.direction,
        copied: (priorResult?.copied ?? 0) + latestProgress.copied,
        merged: (priorResult?.merged ?? 0) + latestProgress.merged,
        skipped: (priorResult?.skipped ?? 0) + latestProgress.skipped,
        failed: Array.from(preservedFailures.values()),
        cancelled: false,
        totalAttempted:
          (priorResult?.totalAttempted ?? 0) + latestProgress.completed,
      });
      setStage("summary");
    } finally {
      abortRef.current = null;
      if (isMountedRef.current) {
        setCancelling(false);
      }
    }
  };

  const handleCancelMigration = () => {
    setCancelling(true);
    abortRef.current?.abort();
  };

  const isMigrating = stage === "migrating";
  const progressPercent =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.completed / progress.total) * 100))
      : 0;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="journal-migration-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!isMigrating) onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current && !isMigrating) {
          onClose();
        }
      }}
      className="sefirah-dialog sefirah-card m-auto w-[calc(100%-2rem)] max-w-lg rounded-2xl p-0 text-ink-parchment"
    >
      <div className="max-h-[90dvh] overflow-y-auto p-5">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-astral-gold/35 bg-astral-gold/10">
              <ArrowLeftRight className="h-4 w-4 text-astral-gold" />
            </div>
            <div>
              <h3
                id="journal-migration-title"
                className="font-mystic text-base font-semibold text-ink-parchment"
              >
                Migrate Journal Entries
              </h3>
              <p className="text-xs text-ink-silver">
                Direct browser-to-storage copy — zero diary text sent to servers.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isMigrating}
            aria-label="Close migration dialog"
            className="crimson-pill -m-2 flex h-11 w-11 items-center justify-center rounded-xl disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* STAGE 1: SCAN & CONFIGURE */}
        {stage === "configure" && (
          <div className="mt-4 space-y-4">
            {/* Direction Toggle */}
            <div className="grid grid-cols-2 gap-2 rounded-xl border border-ink-silver/15 bg-fog-abyss/70 p-1">
              <button
                type="button"
                onClick={() => handleDirectionChange("drive_to_github")}
                className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition ${
                  direction === "drive_to_github"
                    ? "crimson-pill-active"
                    : "text-ink-silver hover:text-ink-parchment"
                }`}
              >
                <span>Google Drive</span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                <span>GitHub</span>
              </button>
              <button
                type="button"
                onClick={() => handleDirectionChange("github_to_drive")}
                className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition ${
                  direction === "github_to_drive"
                    ? "crimson-pill-active"
                    : "text-ink-silver hover:text-ink-parchment"
                }`}
              >
                <span>GitHub</span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                <span>Google Drive</span>
              </button>
            </div>

            {/* Dry-Run Scan Summary */}
            <div className="rounded-xl border border-ink-silver/15 bg-fog-abyss/65 p-3.5">
              {scanning ? (
                <div className="flex items-center gap-2.5 py-2 text-xs text-ink-silver">
                  <Loader2 className="h-4 w-4 animate-spin text-astral-gold" />
                  <span>
                    Scanning {providerName(sourceProvider)},{" "}
                    {providerName(targetProvider)}, and local device drafts...
                  </span>
                </div>
              ) : scanError ? (
                <div className="space-y-2.5">
                  <div className="flex items-start gap-2 text-xs text-crimson-flare">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{scanError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void runScan(direction)}
                    className="crimson-pill inline-flex min-h-10 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Retry Scan
                  </button>
                </div>
              ) : plan ? (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-ink-ash">
                    <span>Dry-Run Preview</span>
                    <span>
                      {plan.sourceCount} on {providerName(sourceProvider)} ·{" "}
                      {plan.targetCount} on {providerName(targetProvider)}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <div className="rounded-lg border border-ink-silver/10 bg-fog-slate/70 px-2.5 py-2">
                      <p className="text-base font-semibold text-spirit-sage tabular-nums">
                        {plan.toCreate.length}
                      </p>
                      <p className="text-[11px] text-ink-silver">New to copy</p>
                    </div>
                    <div className="rounded-lg border border-ink-silver/10 bg-fog-slate/70 px-2.5 py-2">
                      <p className="text-base font-semibold text-astral-gold tabular-nums">
                        {plan.conflicts.length}
                      </p>
                      <p className="text-[11px] text-ink-silver">On both</p>
                    </div>
                    <div className="rounded-lg border border-ink-silver/10 bg-fog-slate/70 px-2.5 py-2">
                      <p className="text-base font-semibold text-crimson-flare tabular-nums">
                        {plan.localUnsynced.length}
                      </p>
                      <p className="text-[11px] text-ink-silver">Local drafts</p>
                    </div>
                    <div className="rounded-lg border border-ink-silver/10 bg-fog-slate/70 px-2.5 py-2">
                      <p className="text-base font-semibold text-ink-parchment tabular-nums">
                        {plan.targetOnlyCount}
                      </p>
                      <p className="text-[11px] text-ink-silver">
                        Target only
                      </p>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>

            {/* Conflict Policy Selector */}
            <div className="space-y-2">
              <p className="text-xs font-medium text-ink-parchment">
                When a date already exists on {providerName(targetProvider)}
              </p>
              <div className="space-y-1.5">
                {CONFLICT_OPTIONS.map((opt) => {
                  const selected = conflictPolicy === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setConflictPolicy(opt.value)}
                      className={`flex min-h-11 w-full items-start gap-2.5 rounded-xl border px-3 py-2 text-left transition ${
                        selected
                          ? "border-crimson-flare/60 bg-crimson-deep/35"
                          : "border-ink-silver/15 bg-fog-abyss/50 hover:border-ink-silver/30"
                      }`}
                    >
                      <span
                        className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                          selected
                            ? "border-crimson-flare bg-crimson-flare"
                            : "border-ink-ash"
                        }`}
                      >
                        {selected && (
                          <span className="h-1.5 w-1.5 rounded-full bg-white" />
                        )}
                      </span>
                      <span className="min-w-0">
                        <span className="block text-xs font-medium text-ink-parchment">
                          {opt.label}
                        </span>
                        <span className="block text-[11px] text-ink-silver">
                          {opt.description}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Options Checkboxes */}
            <div className="space-y-2.5 pt-0.5">
              <label className="flex min-h-10 cursor-pointer items-center gap-2.5 text-xs text-ink-parchment">
                <input
                  type="checkbox"
                  checked={includeLocalUnsynced}
                  onChange={(e) => setIncludeLocalUnsynced(e.target.checked)}
                  className="sr-only"
                />
                <span
                  aria-hidden="true"
                  className={`crimson-checkbox flex h-5 w-5 shrink-0 items-center justify-center rounded-md ${
                    includeLocalUnsynced ? "crimson-checkbox-checked" : ""
                  }`}
                >
                  {includeLocalUnsynced && (
                    <Check className="h-3.5 w-3.5 text-white" />
                  )}
                </span>
                <span>
                  Include unsynced drafts from this device
                  {plan ? ` (${plan.localUnsynced.length})` : ""}
                </span>
              </label>

              <label className="flex min-h-10 cursor-pointer items-center gap-2.5 text-xs text-ink-parchment">
                <input
                  type="checkbox"
                  checked={switchAfter}
                  onChange={(e) => setSwitchAfter(e.target.checked)}
                  className="sr-only"
                />
                <span
                  aria-hidden="true"
                  className={`crimson-checkbox flex h-5 w-5 shrink-0 items-center justify-center rounded-md ${
                    switchAfter ? "crimson-checkbox-checked" : ""
                  }`}
                >
                  {switchAfter && <Check className="h-3.5 w-3.5 text-white" />}
                </span>
                <span>
                  Switch active Journal storage to{" "}
                  {providerName(targetProvider)} when finished
                </span>
              </label>
            </div>

            {/* Non-destructive reassurance */}
            <div className="flex items-start gap-2 rounded-xl border border-spirit-sage/30 bg-spirit-sage/10 px-3 py-2 text-[11px] text-spirit-sage">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Strictly non-destructive: existing entries on{" "}
                {providerName(sourceProvider)} are never modified or deleted.
              </span>
            </div>

            {/* Actions */}
            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="crimson-pill min-h-11 rounded-xl px-4 py-2 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  scanning || !plan || estimatedWritesCount === 0
                }
                onClick={() => void runMigration()}
                className="crimson-btn min-h-11 rounded-xl px-4 py-2 text-xs disabled:opacity-45"
              >
                {estimatedWritesCount > 0
                  ? `Start Migration (${estimatedWritesCount})`
                  : "Nothing New to Migrate"}
              </button>
            </div>
          </div>
        )}

        {/* STAGE 2: MIGRATING */}
        {stage === "migrating" && (
          <div className="mt-5 space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-ink-parchment">
                  {cancelling
                    ? "Stopping after current entry..."
                    : progress?.currentDate
                      ? `Migrating ${Math.min(progress.completed + 1, progress.total)} of ${progress.total} · ${progress.currentDate}`
                      : "Preparing migration..."}
                </span>
                <span className="tabular-nums text-astral-gold">
                  {progressPercent}%
                </span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-fog-slate">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-crimson-star via-crimson-flare to-astral-gold transition-all duration-200"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl border border-ink-silver/15 bg-fog-abyss/65 px-3 py-2 text-center">
                <p className="text-base font-semibold text-spirit-sage tabular-nums">
                  {progress?.copied ?? 0}
                </p>
                <p className="text-[11px] text-ink-silver">Copied</p>
              </div>
              <div className="rounded-xl border border-ink-silver/15 bg-fog-abyss/65 px-3 py-2 text-center">
                <p className="text-base font-semibold text-astral-gold tabular-nums">
                  {progress?.merged ?? 0}
                </p>
                <p className="text-[11px] text-ink-silver">Merged</p>
              </div>
              <div className="rounded-xl border border-ink-silver/15 bg-fog-abyss/65 px-3 py-2 text-center">
                <p className="text-base font-semibold text-ink-parchment tabular-nums">
                  {progress?.skipped ?? 0}
                </p>
                <p className="text-[11px] text-ink-silver">Skipped</p>
              </div>
            </div>

            {progress && progress.failed > 0 && (
              <p className="text-xs text-crimson-flare">
                {progress.failed}{" "}
                {progress.failed === 1 ? "entry" : "entries"} failed so far —
                you can retry them after completion.
              </p>
            )}

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={handleCancelMigration}
                disabled={cancelling}
                className="crimson-pill min-h-11 rounded-xl px-4 py-2 text-xs text-crimson-flare disabled:opacity-50"
              >
                {cancelling ? "Cancelling..." : "Cancel Migration"}
              </button>
            </div>
          </div>
        )}

        {/* STAGE 3: SUMMARY */}
        {stage === "summary" && result && (
          <div className="mt-5 space-y-4">
            {fatalError ? (
              <div className="flex items-start gap-2.5 rounded-xl border border-crimson-flare/50 bg-crimson-deep/45 p-3 text-xs text-ink-parchment">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-crimson-flare" />
                <div>
                  <p className="font-semibold">Migration Paused — Reconnect Required</p>
                  <p className="mt-0.5 text-ink-silver">{fatalError}</p>
                </div>
              </div>
            ) : result.cancelled ? (
              <div className="flex items-start gap-2.5 rounded-xl border border-astral-gold/40 bg-astral-gold/10 p-3 text-xs text-astral-gold">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  Migration cancelled. Entries already copied remain safely on{" "}
                  {providerName(targetProvider)}.
                </span>
              </div>
            ) : (
              <div className="flex items-start gap-2.5 rounded-xl border border-spirit-sage/40 bg-spirit-sage/12 p-3 text-xs text-spirit-sage">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="font-semibold">
                    Migration to {providerName(targetProvider)} finished
                  </p>
                  <p className="mt-0.5 opacity-90">
                    Your original files on {providerName(sourceProvider)} remain
                    intact as a backup.
                  </p>
                </div>
              </div>
            )}

            {switchedToProvider ? (
              <p className="text-xs text-astral-gold">
                Active Journal storage has been switched to{" "}
                <strong>{providerName(switchedToProvider)}</strong>.
              </p>
            ) : (
              switchAfter &&
              result.failed.length > 0 &&
              !result.cancelled &&
              !fatalError &&
              activeProvider !== targetProvider && (
                <p className="text-xs text-astral-gold">
                  Active Journal storage was kept on{" "}
                  <strong>{providerName(sourceProvider)}</strong> until{" "}
                  <strong>Retry Failed</strong> succeeds.
                </p>
              )
            )}

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-xl border border-ink-silver/15 bg-fog-abyss/65 px-3 py-2 text-center">
                <p className="text-base font-semibold text-spirit-sage tabular-nums">
                  {result.copied}
                </p>
                <p className="text-[11px] text-ink-silver">Copied</p>
              </div>
              <div className="rounded-xl border border-ink-silver/15 bg-fog-abyss/65 px-3 py-2 text-center">
                <p className="text-base font-semibold text-astral-gold tabular-nums">
                  {result.merged}
                </p>
                <p className="text-[11px] text-ink-silver">Merged</p>
              </div>
              <div className="rounded-xl border border-ink-silver/15 bg-fog-abyss/65 px-3 py-2 text-center">
                <p className="text-base font-semibold text-ink-parchment tabular-nums">
                  {result.skipped}
                </p>
                <p className="text-[11px] text-ink-silver">Skipped</p>
              </div>
              <div className="rounded-xl border border-ink-silver/15 bg-fog-abyss/65 px-3 py-2 text-center">
                <p className="text-base font-semibold text-crimson-flare tabular-nums">
                  {result.failed.length}
                </p>
                <p className="text-[11px] text-ink-silver">Failed</p>
              </div>
            </div>

            {result.failed.length > 0 && (
              <div className="max-h-40 space-y-1.5 overflow-y-auto rounded-xl border border-crimson-flare/35 bg-crimson-deep/25 p-3">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-crimson-flare">
                  Failed Entries
                </p>
                {result.failed.map((item) => (
                  <div
                    key={item.date}
                    className="flex flex-col text-xs text-ink-silver sm:flex-row sm:items-baseline sm:gap-2"
                  >
                    <span className="shrink-0 font-mono text-ink-parchment">
                      {item.date}
                    </span>
                    <span className="break-words">{item.message}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
              {result.failed.length > 0 && !fatalError && (
                <button
                  type="button"
                  onClick={() =>
                    void runMigration(result.failed.map((item) => item.date))
                  }
                  className="crimson-pill inline-flex min-h-11 items-center gap-1.5 rounded-xl px-4 py-2 text-xs text-astral-gold"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry Failed ({result.failed.length})
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="crimson-btn min-h-11 rounded-xl px-4 py-2 text-xs"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </div>
    </dialog>
  );
}
