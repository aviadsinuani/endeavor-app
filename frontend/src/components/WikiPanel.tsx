import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Library, Link2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import "../styles/wiki-base.css";
import { wikiApi } from "../api";
import { useWikiPreferences } from "../hooks/useWikiPreferences";
import {
  WikiReconnectRequiredError,
  clearWikiGitHubToken,
  githubWikiAdapter,
} from "../lib/githubWiki";
import { createRetryableLazy, type RetryableLazy } from "../lib/lazyRetry";
import {
  WIKI_LOCAL_UPDATED_EVENT,
  getCachedWikiMeta,
  listCachedWikiFiles,
  type CachedWikiFile,
  type CachedWikiMeta,
} from "../lib/wikiDb";
import { buildWikiVaultGraph, type WikiGraphNode } from "../lib/wikiGraph";
import type { WikiPreferences, WikiTheme } from "../types";
import { GitHubConnectForm } from "./journal/GitHubConnectForm";
import { ChunkErrorBoundary } from "./ui/ChunkErrorBoundary";
import { CrimsonStar } from "./ui/CrimsonStar";
import { WikiAppearanceSheet } from "./wiki/WikiAppearanceSheet";
import type { WikiGraphScope, WikiGraphViewProps } from "./wiki/WikiGraphView";
import type { WikiShellProps, WikiViewMode } from "./wiki/themes/types";

const WIKI_THEME_SHELLS: Record<WikiTheme, RetryableLazy<WikiShellProps>> = {
  default: createRetryableLazy<WikiShellProps>(
    () => import("./wiki/themes/WikiDefaultShell")
  ),
  echoes: createRetryableLazy<WikiShellProps>(
    () => import("./wiki/themes/HallOfEchoesShell")
  ),
  tower: createRetryableLazy<WikiShellProps>(
    () => import("./wiki/themes/WhiteTowerShell")
  ),
  chanis: createRetryableLazy<WikiShellProps>(
    () => import("./wiki/themes/ChanisGateShell")
  ),
  scriptorium: createRetryableLazy<WikiShellProps>(
    () => import("./wiki/themes/BacklundScriptoriumShell")
  ),
  mindisland: createRetryableLazy<WikiShellProps>(
    () => import("./wiki/themes/MindIslandShell")
  ),
};

const lazyWikiGraph = createRetryableLazy<WikiGraphViewProps>(
  () => import("./wiki/WikiGraphView")
);

function formatRelativeTime(iso: string): string | null {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return null;
  const diffSec = Math.round((ts - Date.now()) / 1000);
  const absSec = Math.abs(diffSec);
  if (absSec < 45) return "just now";
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (absSec < 3600) return rtf.format(Math.round(diffSec / 60), "minute");
  if (absSec < 86400) return rtf.format(Math.round(diffSec / 3600), "hour");
  if (absSec < 2592000) return rtf.format(Math.round(diffSec / 86400), "day");
  if (absSec < 31536000)
    return rtf.format(Math.round(diffSec / 2592000), "month");
  return rtf.format(Math.round(diffSec / 31536000), "year");
}

interface WikiPanelProps {
  userId: number;
  serverWikiPrefs?: WikiPreferences;
  requestedPage?: string | null;
  onConsumeRequestedPage?: () => void;
  onOpenJournalDate: (dateStr: string) => void;
  onOpenAccount?: () => void;
}

export function WikiPanel({
  userId,
  serverWikiPrefs,
  requestedPage,
  onConsumeRequestedPage,
  onOpenJournalDate,
  onOpenAccount,
}: WikiPanelProps) {
  const queryClient = useQueryClient();
  const { prefs, updatePrefs } = useWikiPreferences(userId, serverWikiPrefs);

  const [files, setFiles] = useState<CachedWikiFile[]>([]);
  const [meta, setMeta] = useState<CachedWikiMeta | null>(null);
  const [loadingCache, setLoadingCache] = useState(true);
  const [needsReconnect, setNeedsReconnect] = useState(false);
  const [showConnectForm, setShowConnectForm] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);

  const [viewMode, setViewMode] = useState<WikiViewMode>("reader");
  const [graphScope, setGraphScope] = useState<WikiGraphScope>("global");
  const [nav, setNav] = useState<{ history: string[]; index: number }>({
    history: [],
    index: -1,
  });

  const initialSyncDoneRef = useRef<number | null>(null);

  const statusQuery = useQuery({
    queryKey: ["wiki", "github", "status"],
    queryFn: ({ signal }) => wikiApi.getGitHubStatus(signal),
    staleTime: 60_000,
  });

  // Load cached vault files from IndexedDB immediately (offline-ready)
  useEffect(() => {
    let active = true;
    setLoadingCache(true);
    void Promise.all([
      listCachedWikiFiles(userId),
      getCachedWikiMeta(userId),
    ])
      .then(([cachedFiles, cachedMeta]) => {
        if (!active) return;
        setFiles(cachedFiles);
        setMeta(cachedMeta);
        setLoadingCache(false);
      })
      .catch(() => {
        if (active) setLoadingCache(false);
      });
    return () => {
      active = false;
    };
  }, [userId]);

  // Reload cached vault if another surface (e.g., Librarian Chat) writes to the Wiki Vault
  useEffect(() => {
    let active = true;
    const onLocalUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ userId?: number }>).detail;
      if (detail?.userId !== userId) return;
      void Promise.all([
        listCachedWikiFiles(userId),
        getCachedWikiMeta(userId),
      ])
        .then(([cachedFiles, cachedMeta]) => {
          if (!active) return;
          setFiles(cachedFiles);
          setMeta(cachedMeta);
        })
        .catch(() => {
          // Best-effort refresh from IndexedDB
        });
    };
    window.addEventListener(WIKI_LOCAL_UPDATED_EVENT, onLocalUpdated);
    return () => {
      active = false;
      window.removeEventListener(WIKI_LOCAL_UPDATED_EVENT, onLocalUpdated);
    };
  }, [userId]);

  const syncMutation = useMutation({
    mutationFn: async (opts?: { silent?: boolean }) => {
      const result = await githubWikiAdapter.syncVault(userId);
      return { result, silent: Boolean(opts?.silent) };
    },
    onSuccess: async ({ result, silent }) => {
      setNeedsReconnect(false);
      setFiles(result.files);
      const freshMeta = await getCachedWikiMeta(userId);
      setMeta(freshMeta);
      if (!silent) {
        if (result.addedOrUpdated === 0 && result.removed === 0) {
          toast.success(`Wiki Vault is up to date (${result.totalFiles} files).`);
        } else {
          toast.success(
            `Wiki synced (${result.addedOrUpdated} updated, ${result.removed} removed).`
          );
        }
      }
    },
    onError: (err, vars) => {
      if (err instanceof WikiReconnectRequiredError) {
        setNeedsReconnect(true);
        toast.error(err.message);
        return;
      }
      if (!vars?.silent) {
        toast.error(
          err instanceof Error ? err.message : "Failed to sync Wiki Vault."
        );
      }
    },
  });

  // Background incremental sync once when connected
  useEffect(() => {
    if (
      statusQuery.data?.authenticated &&
      initialSyncDoneRef.current !== userId &&
      !syncMutation.isPending
    ) {
      initialSyncDoneRef.current = userId;
      syncMutation.mutate({ silent: true });
    }
  }, [statusQuery.data?.authenticated, userId, syncMutation]);

  const connectMutation = useMutation({
    mutationFn: (payload: {
      token: string;
      owner?: string;
      repo?: string;
      branch?: string;
    }) => wikiApi.connectGitHub(payload),
    onSuccess: async (next) => {
      clearWikiGitHubToken();
      setNeedsReconnect(false);
      setShowConnectForm(false);
      queryClient.setQueryData(["wiki", "github", "status"], next);
      await queryClient.invalidateQueries({ queryKey: ["wiki"] });
      toast.success(`Connected Wiki Vault (${next.owner}/${next.repo}).`);
      initialSyncDoneRef.current = userId;
      syncMutation.mutate({ silent: false });
    },
    onError: (err) => {
      toast.error(
        err instanceof Error ? err.message : "Failed to connect Wiki Vault."
      );
    },
  });

  const vaultGraph = useMemo(() => buildWikiVaultGraph(files), [files]);

  // Seed initial active page (prefer index.md) once pages load
  useEffect(() => {
    if (vaultGraph.pages.length === 0) return;
    setNav((prev) => {
      const currentId =
        prev.index >= 0 && prev.index < prev.history.length
          ? prev.history[prev.index]
          : null;
      if (currentId && vaultGraph.pageById.has(currentId)) return prev;
      const defaultPage =
        vaultGraph.pageById.get("index") ?? vaultGraph.pages[0];
      return { history: [defaultPage.id], index: 0 };
    });
  }, [vaultGraph]);

  const activePageId =
    nav.index >= 0 && nav.index < nav.history.length
      ? nav.history[nav.index]
      : null;
  const activePage = activePageId
    ? vaultGraph.pageById.get(activePageId) ?? vaultGraph.pages[0] ?? null
    : vaultGraph.pages[0] ?? null;

  const activeBacklinks = useMemo(
    () => (activePage ? vaultGraph.backlinks.get(activePage.id) ?? [] : []),
    [activePage, vaultGraph.backlinks]
  );

  const navigateToPage = useCallback((pageId: string) => {
    setNav((prev) => {
      const current =
        prev.index >= 0 && prev.index < prev.history.length
          ? prev.history[prev.index]
          : null;
      if (current === pageId) return prev;
      const trimmed = prev.history.slice(0, prev.index + 1);
      const nextHistory = [...trimmed, pageId];
      return { history: nextHistory, index: nextHistory.length - 1 };
    });
    setViewMode("reader");
  }, []);

  // Deep-link support (e.g. ?tab=wiki&page=missions/daily from Missions subsection)
  useEffect(() => {
    if (!requestedPage || loadingCache) return;
    const normalized = requestedPage
      .replace(/^wiki\//i, "")
      .replace(/\.md$/i, "");

    if (vaultGraph.pages.length > 0) {
      const direct = vaultGraph.pageById.get(normalized);
      if (direct) {
        navigateToPage(direct.id);
        onConsumeRequestedPage?.();
        return;
      }
      const resolved = vaultGraph.resolveTarget(normalized);
      if (resolved.kind === "page") {
        navigateToPage(resolved.pageId);
        onConsumeRequestedPage?.();
        return;
      }
      if (!syncMutation.isPending) {
        toast.info(
          `Page "wiki/${normalized}.md" is not in your synced Wiki Vault yet.`
        );
        onConsumeRequestedPage?.();
      }
      return;
    }

    if (!syncMutation.isPending && !statusQuery.isLoading) {
      onConsumeRequestedPage?.();
    }
  }, [
    requestedPage,
    loadingCache,
    vaultGraph,
    navigateToPage,
    onConsumeRequestedPage,
    syncMutation.isPending,
    statusQuery.isLoading,
  ]);

  const handleGoBack = useCallback(() => {
    setNav((prev) => ({ ...prev, index: Math.max(0, prev.index - 1) }));
    setViewMode("reader");
  }, []);

  const handleGoForward = useCallback(() => {
    setNav((prev) => ({
      ...prev,
      index: Math.min(prev.history.length - 1, prev.index + 1),
    }));
    setViewMode("reader");
  }, []);

  const handleWikiLinkClick = useCallback(
    (rawTarget: string) => {
      const resolved = vaultGraph.resolveTarget(rawTarget);
      if (resolved.kind === "page") {
        navigateToPage(resolved.pageId);
        return;
      }
      if (resolved.kind === "journal") {
        onOpenJournalDate(resolved.date);
        return;
      }
      toast.info(`Page "${resolved.target}" is not in this vault yet.`);
    },
    [vaultGraph, navigateToPage, onOpenJournalDate]
  );

  const handleOpenGraphNode = useCallback(
    (node: WikiGraphNode) => {
      if (node.isJournalDate && node.journalDate) {
        onOpenJournalDate(node.journalDate);
        return;
      }
      if (node.pageId && vaultGraph.pageById.has(node.pageId)) {
        navigateToPage(node.pageId);
      }
    },
    [navigateToPage, onOpenJournalDate, vaultGraph.pageById]
  );

  const handleOpenLocalGraph = useCallback((pageId: string) => {
    setNav((prev) => {
      const current =
        prev.index >= 0 && prev.index < prev.history.length
          ? prev.history[prev.index]
          : null;
      if (current === pageId) return prev;
      const nextHistory = [...prev.history.slice(0, prev.index + 1), pageId];
      return { history: nextHistory, index: nextHistory.length - 1 };
    });
    setGraphScope("local");
    setViewMode("graph");
  }, []);

  const isConnected = Boolean(statusQuery.data?.authenticated);
  const repoLabel =
    statusQuery.data?.owner && statusQuery.data?.repo
      ? `${statusQuery.data.owner}/${statusQuery.data.repo}`
      : meta
        ? `${meta.owner}/${meta.repo}`
        : null;

  const lastSyncedLabel = useMemo(() => {
    if (!meta?.lastSyncedAt) return null;
    return formatRelativeTime(meta.lastSyncedAt);
  }, [meta?.lastSyncedAt]);

  const ActiveGraph = lazyWikiGraph.get();
  const graphSlot = (
    <ChunkErrorBoundary
      resetKey={`graph-${prefs.theme}-${viewMode}`}
      onError={() => {
        lazyWikiGraph.reset();
        toast.error("Connect to the internet once to load Graph View.");
      }}
      fallback={
        <div className="rounded-2xl border border-ink-silver/20 bg-fog-abyss/80 p-8 text-center text-xs text-ink-silver">
          Graph View requires an internet connection once to cache its engine.
          Switch to <strong>Reader</strong> to browse your cached pages offline.
        </div>
      }
    >
      <Suspense
        fallback={
          <div className="flex min-h-[360px] items-center justify-center gap-3 rounded-2xl border border-ink-silver/15 bg-fog-abyss/60 text-xs text-ink-silver">
            <CrimsonStar size={14} pulse />
            <span>Weaving knowledge graph...</span>
          </div>
        }
      >
        <ActiveGraph
          theme={prefs.theme}
          mode={prefs.mode}
          nodes={vaultGraph.nodes}
          links={vaultGraph.links}
          folders={vaultGraph.folders}
          activePageId={activePage?.id ?? null}
          scope={graphScope}
          onChangeScope={setGraphScope}
          onOpenNode={handleOpenGraphNode}
        />
      </Suspense>
    </ChunkErrorBoundary>
  );

  // Unconnected & no cached local files: show clean onboarding card
  if (!loadingCache && !isConnected && files.length === 0) {
    return (
      <div className="sefirah-card mx-auto max-w-2xl space-y-5 rounded-3xl p-6 sm:p-8">
        <div className="flex items-start gap-3.5">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-astral-gold/40 bg-fog-abyss/80 text-astral-gold">
            <Library className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <h2 className="font-mystic text-lg font-bold text-ink-parchment">
              Personal Library &amp; Wiki Vault
            </h2>
            <p className="text-xs leading-relaxed text-ink-silver">
              Connect your own separate private GitHub wiki repository (e.g.{" "}
              <code className="text-ink-parchment">endeavor-wiki</code>) to
              browse Obsidian-compatible Markdown notes, clickable{" "}
              <code className="text-ink-parchment">[[wikilinks]]</code>,
              backlinks, and an interactive Knowledge Graph — completely
              independent from your Journal storage.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowConnectForm((prev) => !prev)}
            className="crimson-btn inline-flex min-h-11 items-center gap-1.5 rounded-xl px-4 py-2 text-xs"
          >
            <Link2 className="h-3.5 w-3.5" />
            {showConnectForm ? "Hide Form" : "Connect Wiki Vault"}
          </button>
          {onOpenAccount && (
            <button
              type="button"
              onClick={onOpenAccount}
              className="crimson-pill inline-flex min-h-11 items-center gap-1.5 rounded-xl px-4 py-2 text-xs text-ink-silver"
            >
              Manage in Account → Integrations
            </button>
          )}
        </div>

        {showConnectForm && (
          <GitHubConnectForm
            defaultRepo="endeavor-wiki"
            submitting={connectMutation.isPending}
            showHelpText
            helpText={
              <p className="text-[11px] leading-relaxed text-ink-ash">
                Copy <code className="text-ink-silver">wiki-vault-template/</code>{" "}
                into a private GitHub repo (e.g.{" "}
                <code className="text-ink-silver">endeavor-wiki</code>), then
                create a Fine-Grained PAT scoped to that repo with{" "}
                <code className="text-ink-silver">Contents: Read-only</code> (or
                Read &amp; write). Zero wiki text touches Endeavor&apos;s server.
              </p>
            }
            onSubmit={async (payload) => {
              await connectMutation.mutateAsync(payload);
            }}
          />
        )}
      </div>
    );
  }

  const shellProps: WikiShellProps = {
    prefs,
    vaultTitle: vaultGraph.vaultConfig.title || "Personal Library",
    repoLabel,
    pageCount: vaultGraph.pages.length,
    linkCount: vaultGraph.links.length,
    viewMode,
    syncing: syncMutation.isPending,
    lastSyncedLabel,
    pages: vaultGraph.pages,
    folders: vaultGraph.folders,
    activePage,
    backlinks: activeBacklinks,
    canGoBack: nav.index > 0,
    canGoForward: nav.index >= 0 && nav.index < nav.history.length - 1,
    graphSlot,
    onSelectViewMode: (nextMode) => {
      if (nextMode === "graph" && viewMode !== "graph") {
        setGraphScope("global");
      }
      setViewMode(nextMode);
    },
    onSelectPage: navigateToPage,
    onWikiLinkClick: handleWikiLinkClick,
    onGoBack: handleGoBack,
    onGoForward: handleGoForward,
    onOpenLocalGraph: handleOpenLocalGraph,
    onSync: () => {
      if (!isConnected) {
        setShowConnectForm(true);
        return;
      }
      syncMutation.mutate({ silent: false });
    },
    onOpenAppearance: () => setAppearanceOpen(true),
    onToggleMode: () =>
      updatePrefs({ mode: prefs.mode === "light" ? "dark" : "light" }),
  };

  const ActiveShell = (
    WIKI_THEME_SHELLS[prefs.theme] ?? WIKI_THEME_SHELLS.default
  ).get();
  const FallbackDefaultShell = WIKI_THEME_SHELLS.default.get();

  return (
    <div className="space-y-4">
      {needsReconnect && (
        <div className="sefirah-card flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-crimson-flare/45 px-4 py-3 text-xs">
          <span className="text-ink-parchment">
            Your GitHub Wiki Vault token needs reconnection. Cached pages stay
            readable offline.
          </span>
          <button
            type="button"
            onClick={() => setShowConnectForm((prev) => !prev)}
            className="crimson-btn inline-flex min-h-10 items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Reconnect
          </button>
        </div>
      )}

      {showConnectForm && (
        <div className="sefirah-card rounded-2xl p-4">
          <GitHubConnectForm
            initialOwner={statusQuery.data?.owner}
            initialRepo={statusQuery.data?.repo}
            initialBranch={statusQuery.data?.branch}
            defaultRepo="endeavor-wiki"
            submitting={connectMutation.isPending}
            showHelpText
            onSubmit={async (payload) => {
              await connectMutation.mutateAsync(payload);
            }}
          />
        </div>
      )}

      <ChunkErrorBoundary
        resetKey={prefs.theme}
        onError={() => {
          WIKI_THEME_SHELLS[prefs.theme]?.reset();
          toast.error("Connect to the internet once to load this style.");
        }}
        fallback={
          <Suspense fallback={null}>
            <FallbackDefaultShell {...shellProps} />
          </Suspense>
        }
      >
        <Suspense
          fallback={
            <div className="sefirah-card flex min-h-[300px] items-center justify-center gap-3 rounded-3xl p-8 text-sm text-ink-silver">
              <CrimsonStar size={16} pulse />
              <span className="font-mystic">Opening Library...</span>
            </div>
          }
        >
          <ActiveShell {...shellProps} />
        </Suspense>
      </ChunkErrorBoundary>

      <WikiAppearanceSheet
        open={appearanceOpen}
        prefs={prefs}
        onUpdate={updatePrefs}
        onClose={() => setAppearanceOpen(false)}
      />
    </div>
  );
}
