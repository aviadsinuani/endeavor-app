import { useEffect, useState } from "react";

interface GitHubConnectFormProps {
  initialOwner?: string | null;
  initialRepo?: string | null;
  initialBranch?: string | null;
  submitting: boolean;
  submitLabel?: string;
  showHelpText?: boolean;
  onSubmit: (payload: {
    token: string;
    owner?: string;
    repo?: string;
    branch?: string;
  }) => Promise<void>;
}

export function GitHubConnectForm({
  initialOwner,
  initialRepo,
  initialBranch,
  submitting,
  submitLabel = "Verify & Save",
  showHelpText = false,
  onSubmit,
}: GitHubConnectFormProps) {
  const [token, setToken] = useState("");
  const [owner, setOwner] = useState(initialOwner ?? "");
  const [repo, setRepo] = useState(initialRepo || "endeavor-journal");
  const [branch, setBranch] = useState(initialBranch || "main");

  useEffect(() => {
    setOwner(initialOwner ?? "");
    setRepo(initialRepo || "endeavor-journal");
    setBranch(initialBranch || "main");
  }, [initialOwner, initialRepo, initialBranch]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleanedToken = token.trim();
    if (!cleanedToken || submitting) return;
    try {
      await onSubmit({
        token: cleanedToken,
        owner: owner.trim() || undefined,
        repo: repo.trim() || "endeavor-journal",
        branch: branch.trim() || "main",
      });
      setToken("");
    } catch {
      // Error feedback is handled by the caller's mutation
    }
  }

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      autoComplete="off"
      className="flex flex-col gap-2.5 border-t border-ink-silver/15 pt-3"
    >
      {showHelpText && (
        <p className="text-[11px] leading-relaxed text-ink-ash">
          Create a private GitHub repo (e.g.{" "}
          <code className="text-ink-silver">endeavor-journal</code>), then
          generate a{" "}
          <strong className="text-ink-silver">
            Fine-Grained Personal Access Token
          </strong>{" "}
          scoped only to that repo with{" "}
          <code className="text-ink-silver">Contents: Read and write</code>.
        </p>
      )}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
        <input
          type="password"
          name="github-pat"
          required
          autoComplete="off"
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="none"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="GitHub Fine-Grained PAT (github_pat_...)"
          className="crimson-input min-h-11 rounded-xl px-3 py-2 text-base sm:col-span-6 sm:text-xs"
        />
        <input
          type="text"
          name="github-repo"
          autoComplete="off"
          spellCheck={false}
          value={repo}
          onChange={(e) => setRepo(e.target.value)}
          placeholder="Repo name (endeavor-journal)"
          className="crimson-input min-h-11 rounded-xl px-3 py-2 text-base sm:col-span-3 sm:text-xs"
        />
        <input
          type="text"
          name="github-branch"
          autoComplete="off"
          spellCheck={false}
          value={branch}
          onChange={(e) => setBranch(e.target.value)}
          placeholder="Branch (main)"
          className="crimson-input min-h-11 rounded-xl px-3 py-2 text-base sm:col-span-3 sm:text-xs"
        />
        <input
          type="text"
          name="github-owner"
          autoComplete="off"
          spellCheck={false}
          value={owner}
          onChange={(e) => setOwner(e.target.value)}
          placeholder="Owner / Org (optional — defaults to your GitHub username)"
          className="crimson-input min-h-11 rounded-xl px-3 py-2 text-base sm:col-span-9 sm:text-xs"
        />
        <button
          type="submit"
          disabled={submitting || !token.trim()}
          className="crimson-btn min-h-11 rounded-xl px-4 py-2 text-xs sm:col-span-3"
        >
          {submitting ? "Verifying..." : submitLabel}
        </button>
      </div>
    </form>
  );
}
