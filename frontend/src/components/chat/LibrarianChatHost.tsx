import { Suspense, useState } from "react";
import { useChatPreferences } from "../../hooks/useChatPreferences";
import { createRetryableLazy } from "../../lib/lazyRetry";
import type { User } from "../../types";
import { ChunkErrorBoundary } from "../ui/ChunkErrorBoundary";
import type { LibrarianChatDrawerProps } from "./LibrarianChatDrawer";
import { LibrarianFab } from "./LibrarianFab";

const lazyLibrarianDrawer = createRetryableLazy<LibrarianChatDrawerProps>(
  () => import("./LibrarianChatDrawer")
);

interface LibrarianChatHostProps {
  user: User;
  isDesktop: boolean;
  onOpenWikiPage: (pageTarget: string) => void;
  onOpenJournalDate: (dateStr: string) => void;
  onOpenAccount: () => void;
}

export function LibrarianChatHost({
  user,
  isDesktop,
  onOpenWikiPage,
  onOpenJournalDate,
  onOpenAccount,
}: LibrarianChatHostProps) {
  const { prefs, updatePrefs } = useChatPreferences(user.id, user.chat_prefs);
  const [open, setOpen] = useState(false);
  const [hasOpened, setHasOpened] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);

  const Drawer = hasOpened ? lazyLibrarianDrawer.get() : null;

  function handleOpen() {
    setHasOpened(true);
    setOpen(true);
  }

  return (
    <>
      <LibrarianFab
        theme={prefs.theme}
        drawerOpen={open}
        pendingCount={pendingCount}
        onOpen={handleOpen}
      />

      {Drawer && (
        <ChunkErrorBoundary
          resetKey={`chat-drawer-${user.id}-${open}`}
          fallback={null}
          onError={() => {
            lazyLibrarianDrawer.reset();
            setOpen(false);
          }}
        >
          <Suspense fallback={null}>
            <Drawer
              open={open}
              onClose={() => setOpen(false)}
              user={user}
              prefs={prefs}
              updatePrefs={updatePrefs}
              isDesktop={isDesktop}
              onOpenWikiPage={onOpenWikiPage}
              onOpenJournalDate={onOpenJournalDate}
              onOpenAccount={onOpenAccount}
              onPendingCountChange={setPendingCount}
            />
          </Suspense>
        </ChunkErrorBoundary>
      )}
    </>
  );
}
