import { Suspense, lazy, useCallback, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Toaster, toast } from "sonner";
import { useLocation, useSearch } from "wouter";
import {
  BookOpen,
  CalendarDays,
  Columns2,
  Library,
  ListTree,
  LogOut,
  UserRound,
} from "lucide-react";
import { AUTH_REQUIRED_EVENT, authApi } from "./api";
import { GrayFogBackground } from "./components/GrayFogBackground";
import { LibrarianChatHost } from "./components/chat/LibrarianChatHost";
import { CrimsonStar } from "./components/ui/CrimsonStar";
import { useMediaQuery } from "./hooks/useMediaQuery";
import {
  clearAllJournalTokens,
  clearJournalToken,
} from "./lib/journalTokenCache";
import type { AuthMeResponse, User } from "./types";

const TodoPanel = lazy(() =>
  import("./components/TodoPanel").then((m) => ({ default: m.TodoPanel }))
);
const CalendarPanel = lazy(() =>
  import("./components/CalendarPanel").then((m) => ({
    default: m.CalendarPanel,
  }))
);
const JournalPanel = lazy(() =>
  import("./components/JournalPanel").then((m) => ({ default: m.JournalPanel }))
);
const WikiPanel = lazy(() =>
  import("./components/WikiPanel").then((m) => ({ default: m.WikiPanel }))
);
const AccountPanel = lazy(() =>
  import("./components/AccountPanel").then((m) => ({ default: m.AccountPanel }))
);
const LoginScreen = lazy(() =>
  import("./components/LoginScreen").then((m) => ({ default: m.LoginScreen }))
);

type AppTab = "lists" | "calendar" | "journal" | "wiki" | "account";
type DesktopLayout =
  | "split"
  | "lists"
  | "calendar"
  | "journal"
  | "wiki"
  | "account";

const CALENDAR_OAUTH_ERROR_MESSAGES: Record<string, string> = {
  access_denied: "Google Calendar access was cancelled.",
  oauth_denied: "Google Calendar authorization was denied.",
  invalid_oauth_state:
    "Calendar authorization expired or failed verification. Please try connecting again.",
  token_exchange_failed:
    "Could not complete Google Calendar connection. Please try again.",
  session_required:
    "Please sign in to Endeavor before connecting Google Calendar.",
};

const JOURNAL_OAUTH_ERROR_MESSAGES: Record<string, string> = {
  access_denied: "Google Drive access was cancelled.",
  oauth_denied: "Google Drive authorization was denied.",
  invalid_oauth_state:
    "Google Drive authorization expired or failed verification. Please try connecting again.",
  token_exchange_failed:
    "Could not complete Google Drive connection. Please try again.",
  session_required:
    "Please sign in to Endeavor before connecting Google Drive.",
};

function parseNavParams(search: string): {
  tab: AppTab;
  listId: number | null;
  journalDate: string | null;
  wikiPage: string | null;
} {
  const params = new URLSearchParams(search);
  const rawTab = params.get("tab");
  const tab: AppTab =
    rawTab === "calendar" ||
    rawTab === "journal" ||
    rawTab === "wiki" ||
    rawTab === "account" ||
    rawTab === "lists"
      ? rawTab
      : "lists";
  const rawList = params.get("list");
  const parsed = rawList ? Number.parseInt(rawList, 10) : NaN;
  const listId = Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  const rawDate = params.get("date");
  const journalDate =
    rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : null;
  const rawPage = params.get("page")?.trim() ?? "";
  const wikiPage =
    rawPage.length > 0 && rawPage.length <= 200 ? rawPage : null;
  return { tab, listId, journalDate, wikiPage };
}

export default function App() {
  const queryClient = useQueryClient();
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const [location, setLocation] = useLocation();
  const search = useSearch();
  const [desktopLayout, setDesktopLayout] = useState<DesktopLayout>(() => {
    const initialTab = parseNavParams(window.location.search).tab;
    if (
      initialTab === "journal" ||
      initialTab === "wiki" ||
      initialTab === "account"
    ) {
      return initialTab;
    }
    return "split";
  });
  const [journalAutoSyncToken, setJournalAutoSyncToken] = useState(0);

  const { tab, listId, journalDate, wikiPage } = parseNavParams(search);

  const navigateParams = useCallback(
    (
      next: {
        tab?: AppTab;
        listId?: number | null;
        journalDate?: string | null;
        wikiPage?: string | null;
      },
      options?: { replace?: boolean }
    ) => {
      const current = parseNavParams(window.location.search);
      const targetTab = next.tab ?? current.tab;
      const targetListId =
        next.listId !== undefined ? next.listId : current.listId;
      const targetDate =
        next.journalDate !== undefined ? next.journalDate : current.journalDate;
      const targetWikiPage =
        next.wikiPage !== undefined ? next.wikiPage : current.wikiPage;

      if (
        targetTab === current.tab &&
        targetListId === current.listId &&
        targetDate === current.journalDate &&
        targetWikiPage === current.wikiPage
      ) {
        return;
      }

      const params = new URLSearchParams(window.location.search);
      params.set("tab", targetTab);
      if (targetListId !== null) {
        params.set("list", String(targetListId));
      } else {
        params.delete("list");
      }
      if (targetDate !== null && targetTab === "journal") {
        params.set("date", targetDate);
      } else {
        params.delete("date");
      }
      if (targetWikiPage !== null && targetTab === "wiki") {
        params.set("page", targetWikiPage);
      } else {
        params.delete("page");
      }

      const query = params.toString();
      const basePath = location || "/";
      setLocation(`${basePath}${query ? `?${query}` : ""}`, {
        replace: options?.replace ?? false,
      });
    },
    [location, setLocation]
  );

  const setTab = useCallback(
    (nextTab: AppTab, options?: { replace?: boolean }) => {
      navigateParams({ tab: nextTab }, options);
    },
    [navigateParams]
  );

  const setListId = useCallback(
    (nextListId: number | null, options?: { replace?: boolean }) => {
      navigateParams({ listId: nextListId }, options);
    },
    [navigateParams]
  );

  const openJournalDate = useCallback(
    (dateStr: string) => {
      setDesktopLayout("journal");
      navigateParams({ tab: "journal", journalDate: dateStr });
    },
    [navigateParams]
  );

  const clearJournalDateParam = useCallback(() => {
    navigateParams({ journalDate: null }, { replace: true });
  }, [navigateParams]);

  const openWikiPage = useCallback(
    (pageId: string) => {
      setDesktopLayout("wiki");
      navigateParams({ tab: "wiki", wikiPage: pageId });
    },
    [navigateParams]
  );

  const clearWikiPageParam = useCallback(() => {
    navigateParams({ wikiPage: null }, { replace: true });
  }, [navigateParams]);

  // Parse and strip OAuth redirect params (?calendar=... / ?journal=...) once at top level
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const calConnected = params.get("calendar");
    const calError = params.get("calendar_error");
    const journalConnected = params.get("journal");
    const journalError = params.get("journal_error");

    if (calConnected || calError) {
      params.delete("calendar");
      params.delete("calendar_error");
      params.set("tab", "calendar");
      const nextQuery = params.toString();
      setLocation(
        `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ""}`,
        { replace: true }
      );

      if (calConnected === "connected") {
        toast.success("Google Calendar connected successfully.");
        void queryClient.invalidateQueries({ queryKey: ["calendar"] });
      } else if (calError) {
        toast.error(
          CALENDAR_OAUTH_ERROR_MESSAGES[calError] ??
            "Google Calendar authorization did not complete. Please try again."
        );
      }
      return;
    }

    if (journalConnected || journalError) {
      params.delete("journal");
      params.delete("journal_error");
      params.set("tab", "journal");
      const nextQuery = params.toString();
      setLocation(
        `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ""}`,
        { replace: true }
      );
      setDesktopLayout("journal");

      if (journalConnected === "connected") {
        clearJournalToken("google_drive");
        toast.success("Google Drive connected for Journal.");
        void queryClient.invalidateQueries({ queryKey: ["journal"] });
        setJournalAutoSyncToken((prev) => prev + 1);
      } else if (journalError) {
        toast.error(
          JOURNAL_OAUTH_ERROR_MESSAGES[journalError] ??
            "Google Drive authorization did not complete. Please try again."
        );
      }
    }
  }, [queryClient, setLocation]);

  const authQuery = useQuery({
    queryKey: ["auth", "me"],
    queryFn: ({ signal }) => authApi.me(signal),
    retry: false,
    staleTime: 60 * 60 * 1000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });

  const clearNonAuthQueries = useCallback(() => {
    const predicate = (query: { queryKey: readonly unknown[] }) =>
      query.queryKey[0] !== "auth";
    void queryClient.cancelQueries({ predicate });
    queryClient.removeQueries({ predicate });
  }, [queryClient]);

  const finishLocalSignOut = useCallback(
    (nextAuth?: AuthMeResponse) => {
      clearAllJournalTokens();
      clearNonAuthQueries();
      queryClient.setQueryData<AuthMeResponse>(
        ["auth", "me"],
        nextAuth ?? {
          authenticated: false,
          invite_required: authQuery.data?.invite_required ?? false,
          user: null,
        }
      );
      setLocation("/", { replace: true });
      setDesktopLayout("split");
    },
    [authQuery.data?.invite_required, clearNonAuthQueries, queryClient, setLocation]
  );

  useEffect(() => {
    const onUnauthorized = () => {
      clearAllJournalTokens();
      clearNonAuthQueries();
      queryClient.setQueryData<AuthMeResponse>(["auth", "me"], (prev) => ({
        authenticated: false,
        invite_required: prev?.invite_required ?? false,
        user: null,
      }));
    };
    window.addEventListener(AUTH_REQUIRED_EVENT, onUnauthorized);
    return () => window.removeEventListener(AUTH_REQUIRED_EVENT, onUnauthorized);
  }, [clearNonAuthQueries, queryClient]);

  const logoutMutation = useMutation({
    mutationFn: () => authApi.logout(),
    onSettled: (next) => {
      finishLocalSignOut(next);
    },
  });

  function handleUserUpdated(updatedUser: User) {
    queryClient.setQueryData<AuthMeResponse>(["auth", "me"], (prev) =>
      prev ? { ...prev, user: updatedUser } : prev
    );
  }

  function openAccountView() {
    setTab("account");
    setDesktopLayout("account");
  }

  function selectDesktopLayout(next: DesktopLayout) {
    setDesktopLayout(next);
    if (
      next === "lists" ||
      next === "calendar" ||
      next === "journal" ||
      next === "wiki" ||
      next === "account"
    ) {
      setTab(next);
    }
  }

  const auth = authQuery.data;
  const showLists = isDesktop
    ? desktopLayout === "split" || desktopLayout === "lists"
    : tab === "lists";
  const showCalendar = isDesktop
    ? desktopLayout === "split" || desktopLayout === "calendar"
    : tab === "calendar";
  const showJournal = isDesktop
    ? desktopLayout === "journal"
    : tab === "journal";
  const showWiki = isDesktop ? desktopLayout === "wiki" : tab === "wiki";
  const showAccount = isDesktop
    ? desktopLayout === "account"
    : tab === "account";

  return (
    <div className="relative min-h-dvh text-ink-parchment">
      <GrayFogBackground />

      <Toaster
        theme="dark"
        position="top-center"
        toastOptions={{
          classNames: {
            toast:
              "sefirah-card !rounded-2xl !border-ink-silver/20 !text-ink-parchment !text-xs",
            success: "!border-spirit-sage/55 !text-spirit-sage",
            error: "!border-crimson-flare/55 !text-crimson-flare",
            info: "!border-astral-gold/45 !text-ink-parchment",
          },
        }}
      />

      {authQuery.isLoading ? (
        <div className="relative z-10 flex min-h-dvh items-center justify-center">
          <div className="sefirah-card flex items-center gap-3 rounded-2xl px-5 py-3 text-sm text-ink-silver">
            <CrimsonStar size={16} pulse />
            <span className="font-mystic">Entering Endeavor...</span>
          </div>
        </div>
      ) : !auth?.authenticated || !auth.user ? (
        <Suspense
          fallback={
            <div className="relative z-10 flex min-h-dvh items-center justify-center">
              <div className="sefirah-card flex items-center gap-3 rounded-2xl px-5 py-3 text-sm text-ink-silver">
                <CrimsonStar size={16} pulse />
                <span className="font-mystic">Opening gates...</span>
              </div>
            </div>
          }
        >
          <LoginScreen
            inviteRequired={auth?.invite_required ?? false}
            onAuthenticated={(nextAuth) => {
              clearAllJournalTokens();
              clearNonAuthQueries();
              queryClient.setQueryData<AuthMeResponse>(["auth", "me"], nextAuth);
            }}
          />
        </Suspense>
      ) : (
        <>
          <div className="relative z-10 mx-auto flex min-h-dvh max-w-7xl flex-col px-4 pb-24 pt-[calc(1rem+env(safe-area-inset-top))] sm:px-6 lg:pb-8 lg:pt-6">
            {/* Header */}
            <header className="sefirah-card mb-5 flex items-center justify-between gap-4 rounded-2xl px-4 py-3 sm:px-5">
              <div className="flex items-center gap-3">
                <div className="relative flex h-10 w-10 items-center justify-center rounded-xl border border-crimson-flare/40 bg-fog-abyss/90 shadow-[0_0_20px_rgba(185,28,43,0.28)]">
                  <CrimsonStar size={20} pulse />
                </div>
                <div>
                  <h1 className="font-mystic text-base font-bold tracking-wider text-ink-parchment sm:text-lg">
                    Endeavor
                  </h1>
                  <p className="text-[10px] uppercase tracking-[0.2em] text-ink-ash">
                    Above the Gray Fog
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {isDesktop && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => selectDesktopLayout("split")}
                      className={`inline-flex min-h-10 items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs transition ${
                        desktopLayout === "split"
                          ? "crimson-pill-active"
                          : "crimson-pill"
                      }`}
                    >
                      <Columns2 className="h-3.5 w-3.5" />
                      Split
                    </button>
                    <button
                      type="button"
                      onClick={() => selectDesktopLayout("lists")}
                      className={`inline-flex min-h-10 items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs transition ${
                        desktopLayout === "lists"
                          ? "crimson-pill-active"
                          : "crimson-pill"
                      }`}
                    >
                      <ListTree className="h-3.5 w-3.5" />
                      Lists
                    </button>
                    <button
                      type="button"
                      onClick={() => selectDesktopLayout("calendar")}
                      className={`inline-flex min-h-10 items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs transition ${
                        desktopLayout === "calendar"
                          ? "crimson-pill-active"
                          : "crimson-pill"
                      }`}
                    >
                      <CalendarDays className="h-3.5 w-3.5" />
                      Calendar
                    </button>
                    <button
                      type="button"
                      onClick={() => selectDesktopLayout("journal")}
                      className={`inline-flex min-h-10 items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs transition ${
                        desktopLayout === "journal"
                          ? "crimson-pill-active"
                          : "crimson-pill"
                      }`}
                    >
                      <BookOpen className="h-3.5 w-3.5" />
                      Journal
                    </button>
                    <button
                      type="button"
                      onClick={() => selectDesktopLayout("wiki")}
                      className={`inline-flex min-h-10 items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs transition ${
                        desktopLayout === "wiki"
                          ? "crimson-pill-active"
                          : "crimson-pill"
                      }`}
                    >
                      <Library className="h-3.5 w-3.5" />
                      Library
                    </button>
                    <button
                      type="button"
                      onClick={() => selectDesktopLayout("account")}
                      className={`inline-flex min-h-10 items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs transition ${
                        desktopLayout === "account"
                          ? "crimson-pill-active"
                          : "crimson-pill"
                      }`}
                    >
                      <UserRound className="h-3.5 w-3.5" />
                      <bdi
                        dir="auto"
                        className="bidi-isolate max-w-[110px] truncate"
                      >
                        {auth.user.display_name}
                      </bdi>
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => logoutMutation.mutate()}
                  disabled={logoutMutation.isPending}
                  aria-label="Sign out"
                  title="Sign out"
                  className="crimson-pill inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 py-2 text-xs text-ink-silver"
                >
                  <LogOut className="h-4 w-4 text-crimson-flare" />
                  <span className="hidden sm:inline">Sign Out</span>
                </button>
              </div>
            </header>

            {/* Main Content — Single-mounted lazy panels */}
            <main className="flex-1">
              <Suspense
                fallback={
                  <div className="sefirah-card mx-auto flex min-h-[240px] max-w-3xl items-center justify-center gap-3 rounded-2xl p-8 text-sm text-ink-silver">
                    <CrimsonStar size={16} pulse />
                    <span className="font-mystic">Loading view...</span>
                  </div>
                }
              >
                <div
                  className={
                    isDesktop
                      ? desktopLayout === "split"
                        ? "grid grid-cols-12 gap-6"
                        : desktopLayout === "wiki"
                          ? "mx-auto grid max-w-5xl grid-cols-1 gap-6"
                          : "mx-auto grid max-w-3xl grid-cols-1 gap-6"
                      : "block"
                  }
                >
                  {showLists && (
                    <div
                      className={
                        isDesktop && desktopLayout === "split" ? "col-span-7" : ""
                      }
                    >
                      <TodoPanel
                        userId={auth.user.id}
                        timezone={auth.user.timezone || "UTC"}
                        parentId={listId}
                        onSelectParent={setListId}
                        onOpenWikiPage={openWikiPage}
                      />
                    </div>
                  )}

                  {showCalendar && (
                    <div
                      className={
                        isDesktop && desktopLayout === "split" ? "col-span-5" : ""
                      }
                    >
                      <CalendarPanel
                        timezone={auth.user.timezone || "UTC"}
                        onOpenAccount={openAccountView}
                      />
                    </div>
                  )}

                  {showJournal && (
                    <JournalPanel
                      userId={auth.user.id}
                      timezone={auth.user.timezone || "UTC"}
                      serverJournalPrefs={auth.user.journal_prefs}
                      autoSyncToken={journalAutoSyncToken}
                      requestedDate={journalDate}
                      onConsumeRequestedDate={clearJournalDateParam}
                      onOpenAccount={openAccountView}
                    />
                  )}

                  {showWiki && (
                    <WikiPanel
                      userId={auth.user.id}
                      serverWikiPrefs={auth.user.wiki_prefs}
                      requestedPage={wikiPage}
                      onConsumeRequestedPage={clearWikiPageParam}
                      onOpenJournalDate={openJournalDate}
                      onOpenAccount={openAccountView}
                    />
                  )}

                  {showAccount && (
                    <AccountPanel
                      user={auth.user}
                      onUserUpdated={handleUserUpdated}
                      onSignedOut={() => logoutMutation.mutate()}
                      onSessionRevoked={() => finishLocalSignOut()}
                    />
                  )}
                </div>
              </Suspense>
            </main>
          </div>

          {/* Anywhere Direct Librarian Chat (Floating Trigger + Lazy Drawer) */}
          <LibrarianChatHost
            user={auth.user}
            isDesktop={isDesktop}
            onOpenWikiPage={openWikiPage}
            onOpenJournalDate={openJournalDate}
            onOpenAccount={openAccountView}
          />

          {/* Mobile Bottom Navigation Bar */}
          {!isDesktop && (
            <nav
              aria-label="Primary navigation"
              className="fixed inset-x-0 bottom-0 z-20 border-t border-ink-silver/15 bg-fog-abyss/90 px-2.5 pt-2 pb-[calc(0.6rem+env(safe-area-inset-bottom))] backdrop-blur-xl"
            >
              <div className="mx-auto grid max-w-md grid-cols-5 gap-1">
                <button
                  type="button"
                  onClick={() => setTab("lists")}
                  className={`flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-2xl px-1 py-1.5 text-[10px] transition sm:text-xs ${
                    tab === "lists" ? "crimson-pill-active" : "crimson-pill"
                  }`}
                >
                  <ListTree className="h-4 w-4" />
                  <span>Lists</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTab("calendar")}
                  className={`flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-2xl px-1 py-1.5 text-[10px] transition sm:text-xs ${
                    tab === "calendar" ? "crimson-pill-active" : "crimson-pill"
                  }`}
                >
                  <CalendarDays className="h-4 w-4" />
                  <span>Calendar</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTab("journal")}
                  className={`flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-2xl px-1 py-1.5 text-[10px] transition sm:text-xs ${
                    tab === "journal" ? "crimson-pill-active" : "crimson-pill"
                  }`}
                >
                  <BookOpen className="h-4 w-4" />
                  <span>Journal</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTab("wiki")}
                  className={`flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-2xl px-1 py-1.5 text-[10px] transition sm:text-xs ${
                    tab === "wiki" ? "crimson-pill-active" : "crimson-pill"
                  }`}
                >
                  <Library className="h-4 w-4" />
                  <span>Library</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTab("account")}
                  className={`flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-2xl px-1 py-1.5 text-[10px] transition sm:text-xs ${
                    tab === "account" ? "crimson-pill-active" : "crimson-pill"
                  }`}
                >
                  <UserRound className="h-4 w-4" />
                  <span>Account</span>
                </button>
              </div>
            </nav>
          )}
        </>
      )}
    </div>
  );
}
