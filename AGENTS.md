---
description: Comprehensive architecture, design philosophy, data model, security invariants, and development guide for Endeavor (endeavor-app). Automatically read by AI agents working on this project.
---

# Endeavor (`endeavor-app`) — Project Context & Engineering Guide

> This document explains what **Endeavor** is, the ideas and aesthetic behind it, how every part of the codebase works, and the invariants every future change must preserve.

---

## 1. Vision & Guiding Ideas

**Endeavor** is a multi-user, mobile-first personal productivity Progressive Web App (PWA) built in a single monorepo so it works seamlessly on desktop browsers and installed on phones via **"Add to Home Screen"**.

### Core Design Ideas
1. **Unlimited Recursive Thinking for To-Dos:** Real projects rarely fit into flat two-level checklists. Endeavor models all lists and tasks in a **single self-referencing tree (`TodoNode`)** with unlimited nesting depth, breadcrumb drill-down navigation, and live completion percentages rolled up recursively from all descendant tasks.
2. **User-Owned Cloud Resources (Google Calendar & Drive/GitHub Journal):** Rather than duplicating external data into a local database copy, Endeavor talks directly to each user's **primary Google Calendar** via OAuth2, and stores personal **Journal** Markdown files strictly in the user's on-device **IndexedDB** + either their own **Google Drive** (`Endeavor Journal/YYYY-MM-DD.md`, `drive.file` scope) or their own private **GitHub repository** (`journal/YYYY-MM-DD.md`) via a backend credential broker—zero diary text ever touches Neon PostgreSQL or FastAPI. One server-level Google OAuth client serves every Endeavor user.
3. **Minimal Code, Package-First Rule:** Always prefer well-maintained open-source packages over hand-written widgets, date math, CSS resets, cryptography, or OAuth plumbing. Keep every file concise, readable, and focused.
4. **Upgradeable Without Data Loss:** Every schema change goes through **Alembic** migrations (`render_as_batch=True`), and `DATABASE_URL` works identically on local SQLite (`sqlite:///./endeavor.db`) and cloud PostgreSQL (`postgresql+psycopg://...`).
5. **Single-Server Simplicity in Production:** In development, Vite HMR proxies `/api/*` to FastAPI; in production (and Docker), FastAPI serves both the REST API and the built `frontend/dist` PWA from one process/port.

### Core Aesthetic: "Above the Gray Fog" (LOTM-Inspired)
- **Atmosphere & Canvas:** Deep obsidian-to-ash charcoal backdrop (`#08090d` -> `#12151e` -> `#1d2230`) with lightweight, GPU-composited CSS drifting gray-fog layers (`.fog-layer-a`, `.fog-layer-b`, `.fog-veil`) and `.sefirah-card` surfaces.
- **Mobile Performance Budget:** Never add heavy full-screen WebGL smoke or high-particle canvases that drain phone batteries; respect `prefers-reduced-motion: reduce`.
- **Interactive Controls ("Crimson Stars") & Accents:** Interactive controls (`.crimson-btn`, `.crimson-checkbox`, `.crimson-pill` / `.crimson-pill-active`, `.crimson-input`) use glowing crimson (`#b91c2b` / `#e63946`), paired with parchment ink (`#ece7dc`), Astral Gold (`#c8a96e`) for dates & 100% completion, and Spirit Sage (`#6ea88b`) for confirmations. Typography uses `Cinzel`, `Plus Jakarta Sans`, and `Heebo` (Hebrew).
- **Bilingual BiDi (Hebrew + English):** App chrome stays LTR while all user-authored text inputs and displays use `dir="auto"`, `.bidi-text` (`unicode-bidi: plaintext; text-align: start`), and `<bdi>` isolation so Hebrew, English, and mixed sentences render cleanly.

---

## 2. Tech Stack & Monorepo Layout

### Minimal Dependency Stack
- **Backend (`/backend` — Python 3.12+):** `fastapi`, `uvicorn[standard]`, `sqlmodel`, `alembic`, `psycopg[binary]`, `pydantic-settings`, `pydantic[email]`, `slowapi`, `itsdangerous`, `pwdlib[argon2]`, `cryptography`, `requests`, `tzdata`, `google-api-python-client`, `google-auth-oauthlib`.
- **Frontend (`/frontend` — Node.js / TypeScript):** `react` 19, `react-dom`, `vite` 6, `typescript`, `tailwindcss` v4 + `@tailwindcss/vite`, `vite-plugin-pwa`, `@tanstack/react-query` v5, `wouter`, `sonner`, `lucide-react`, `@dnd-kit/core` + `@dnd-kit/sortable` + `@dnd-kit/utilities`, `react-day-picker` v9, `date-fns` v4 + `@date-fns/tz`, `idb-keyval`, `react-markdown`, `remark-gfm`, `remark-wiki-link`, `remark-math`, `rehype-katex`, `katex`, `lowlight` (curated 12-language subset), `rehype-slug`, `github-slugger`, `react-force-graph-2d`, `vitest` (dev).
- **Root Dev Runner (`/package.json`):** `concurrently` + `scripts/run-backend.mjs`.

### Repository Structure
```text
endeavor-app/
├── .agents/
│   ├── brain/                       # Project Second Brain (index.md, active-context.md, architecture/, decisions/, gotchas/, log.md)
│   └── skills/                      # Workspace skills (endeavor-pipeline, project-second-brain, brainstorming, systematic-debugging, verification-before-completion, receiving-code-review)
├── AGENTS.md                        # This file (auto-read project context for AI chats)
├── VISION.md                        # Human-facing product vision, capabilities & roadmap (don't read unless updating)
├── README.md                        # Setup, local dev, cloud/Tailscale deployment & backups
├── SETUP_GOOGLE.md                  # Multi-user Google Cloud OAuth setup (local & cloud)
├── SETUP_WIKI.md                    # Standalone private GitHub Wiki Vault & BYOK AI Librarian setup
├── wiki-vault-template/             # Starter Obsidian-compatible vault + BYOK compile_wiki.py + nightly workflow
├── Dockerfile                       # Multi-stage build (Node frontend build -> Python runtime)
├── .dockerignore / .gitignore       # Keeps secrets, DBs, venvs, .neon, .env.local, and builds out of git/Docker
├── package.json                     # Root scripts: dev, dev:backend, dev:frontend, build, start
├── scripts/
│   └── run-backend.mjs              # Cross-platform launcher for backend/.venv (dev & --prod)
├── backend/
│   ├── requirements.txt
│   ├── .env.example
│   ├── alembic.ini
│   ├── alembic/
│   │   ├── env.py                   # Wired to app.config.settings.database_url & SQLModel.metadata
│   │   └── versions/
│   │       ├── 0001_initial_todonode.py
│   │       ├── 0002_add_oauth_token.py
│   │       ├── 0003_multi_user_accounts.py
│   │       ├── 0004_session_version_and_tz_timestamps.py
│   │       ├── 0005_user_journal_prefs.py
│   │       ├── 0006_todo_activity_and_long_titles.py
│   │       ├── 0007_user_wiki_prefs.py
│   │       ├── 0008_agent_keys_proposals_and_missions.py
│   │       └── 0009_user_chat_prefs.py
│   └── app/
│       ├── main.py                  # FastAPI app, lifespan migrations, rate limiter, CORS, routers, SPA serving
│       ├── config.py                # pydantic-settings config, Postgres URL normalization, secrets, Fernet key
│       ├── database.py              # SQLModel engine (pool_pre_ping) + SQLite PRAGMA foreign_keys=ON
│       ├── migrations.py            # Safe startup/CLI Alembic runner + legacy DB auto-stamp
│       ├── claim_legacy.py          # Legacy single-user node claiming helper
│       ├── rate_limit.py            # slowapi rate limiter
│       ├── models.py                # SQLModel tables (User, TodoNode, OAuthToken, AgentApiKey, AgentActionProposal)
│       ├── schemas.py               # Pydantic request/response schemas & validators
│       ├── auth.py                  # Argon2id hashing, signed cookies, Fernet crypto, scoped Bearer Agent API keys
│       ├── google_calendar.py       # App-level client config + per-user encrypted OAuth & API client
│       ├── google_drive.py          # Per-user encrypted Google Drive (drive.file) OAuth & token broker
│       ├── services/
│       │   ├── agent_service.py     # AI agent context, Review/Free-Range action sandbox, proposals & missions
│       │   ├── github_pat.py        # Parameterized per-user encrypted GitHub PAT broker ("github" & "github_wiki")
│       │   ├── llm_chat_broker.py   # Per-user encrypted BYOK AI Chat credential broker ("llm_chat", zero chat prose)
│       │   ├── todo_service.py      # Recursive todo tree, auto-sorting, local day bounds & export builders
│       │   └── google_oauth.py      # Shared Google OAuth broker (locks, refresh, shared-client-safe revoke)
│       └── routers/
│           ├── auth.py              # /api/auth/{me,register,login,logout}
│           ├── account.py           # /api/account/{profile,preferences,wiki-preferences,chat-preferences,password,logout-all,export,agent-keys,""}
│           ├── agent.py             # /api/agent/{context,actions,missions} + /api/account/agent-proposals/{approve,dismiss}
│           ├── todos.py             # /api/todos recursive CRUD, /missions, /reorder, and /activity?date=
│           ├── calendar.py          # /api/calendar/{status,auth,auth/start,auth/callback,events}
│           ├── chat.py              # /api/chat/provider/{status,connect,"",token} (BYOK AI credential broker)
│           ├── journal.py           # /api/journal/{status,auth,token,github/*} (zero diary text)
│           └── wiki.py              # /api/wiki/github/{status,connect,auth,token} (independent Wiki Vault broker)
└── frontend/
    ├── index.html                   # PWA meta tags, Google Fonts (Cinzel, Plus Jakarta Sans, Heebo), manifest link
    ├── vite.config.ts               # Tailwind v4 + VitePWA (autoUpdate Workbox) + /api proxy to 127.0.0.1:8000
    ├── public/
    │   ├── manifest.json            # "Endeavor" PWA manifest ("Add to Home Screen")
    │   ├── icon.svg                 # Maskable Crimson Star vector app icon
    │   └── icons/                   # PNG app & Apple touch icons
    └── src/
        ├── main.tsx                 # React mount, QueryClientProvider, virtual:pwa-register
        ├── index.css                # Tailwind v4, Gray Fog keyframes, Crimson Star, BiDi & DayPicker styles
        ├── styles/                  # Split journal-base/markdown + 5 journal themes, wiki-base + 6 wiki themes & chat-messenger.css
        ├── types.ts                 # TypeScript interfaces matching FastAPI schemas
        ├── api.ts                   # Fetch wrapper (credentials: include, 401 session event handling)
        ├── App.tsx                  # Auth gate, lazy-loaded panels, wouter nav params (?tab=wiki, ?tab=journal&date=), 5-tab mobile nav
        ├── hooks/                   # useMediaQuery, useSyncedPreferences, useJournalPreferences, useWikiPreferences, useChatPreferences, useJournalSync
        ├── lib/                     # frontmatter.ts, lazyRetry.ts, githubCommon.ts, markdownPreprocess.ts, agentFormatters.ts, journalTokenCache.ts, journalDb.ts, googleDriveJournal.ts, githubJournal.ts, journalMigration.ts, journalActivityLog.ts, wikiDb.ts, githubWiki.ts, wikiGraph.ts, chatDb.ts, directLlmClient.ts, chatContext.ts, chatActions.ts, __tests__/
        └── components/
            ├── GrayFogBackground.tsx
            ├── LoginScreen.tsx      # Sign In / Create Account tabs, Stay signed in toggle, optional invite code
            ├── TodoPanel.tsx        # Nested todo view, My Lists | ✦ Missions switcher, LibrarianProposalsBanner & subcomponents in components/todos/
            ├── CalendarPanel.tsx    # react-day-picker v9, LibrarianProposalsBanner & Google Calendar CRUD in components/calendar/
            ├── JournalPanel.tsx     # Shared journal engine + 5 React.lazy theme shells in components/journal/themes/
            ├── WikiPanel.tsx        # Shared Library/Wiki engine (?tab=wiki&page= deep-links), Reader, lazy Graph View & 6 lazy theme shells in components/wiki/
            ├── AccountPanel.tsx     # Profile, Integrations (Calendar, Drive, Journal GitHub, Wiki GitHub), Direct Librarian Chat (ChatProviderCard), AI Agents (AgentKeysCard), Security, Export & Delete in components/account/
            ├── agent/               # LibrarianProposalsBanner (todo & calendar 1-tap approve/dismiss inbox)
            ├── chat/                # LibrarianChatHost, LibrarianFab, lazy LibrarianChatDrawer, ChatActionCard, ChatThreadsOverlay, messengerCatalog & lazy messengerArt (9 styles)
            └── ui/                  # AppearanceSheet, ChunkErrorBoundary, ConfirmDialog, CrimsonStar
```

---

## 3. How the App Works in Detail

### A. Database & Alembic Migrations (`backend/app/models.py`, `backend/app/migrations.py`)
Five SQLModel tables power Endeavor:
1. **`users`**: `id`, `email` (unique, indexed), `display_name`, `password_hash` (Argon2id), `timezone` (default `"UTC"`), `token_version`, `journal_prefs` (nullable JSON string storing only `{ theme, mode, font, size, storage_provider }` — zero diary text), `wiki_prefs` (nullable JSON string storing only `{ theme, mode, font, size }` — zero wiki text), `chat_prefs` (nullable JSON string storing only `{ theme, stage_collapsed, auto_apply_safe, autonomy_mode, fallback_instructions }` — zero chat prose), `created_at`.
2. **`todonode`**: `id`, `user_id` (FK -> `users.id` `ON DELETE CASCADE`, indexed), `parent_id` (self-referencing FK -> `todonode.id` `ON DELETE CASCADE`, indexed), `title` (up to 1000 chars), `is_list`, `is_completed`, `due_date`, `position`, `created_at` (tz-aware UTC), `completed_at` (tz-aware UTC, nullable), `created_by` (`"user"` | `"agent"`), `is_mission_root` (`bool`), `mission_cadence` (`"daily"` | `"weekly"` | `"monthly"`), `mission_period`, `agent_reason`.
3. **`oauthtoken`**: `id`, `user_id` (FK -> `users.id` `ON DELETE CASCADE`, indexed), `provider` (e.g., `"google_calendar"`, `"google_drive"`, `"github"`, `"github_wiki"`, `"llm_chat"`), `account_email`, `token_json` (Fernet-encrypted ciphertext), `updated_at`, with unique constraint `(user_id, provider)`.
4. **`agent_api_keys`**: `id`, `user_id` (FK -> `users.id` `ON DELETE CASCADE`, indexed), `name`, `key_prefix` (`endv_xxxxxxxx`), `key_hash` (SHA-256 hex digest, unique, indexed — plaintext never stored), `scopes` (JSON list), `require_review` (`bool`, default `True`), `is_revoked`, `last_used_at`, `created_at`.
5. **`agent_action_proposals`**: `id`, `user_id` (FK -> `users.id` `ON DELETE CASCADE`, indexed), `agent_key_id` (nullable FK -> `agent_api_keys.id` `ON DELETE SET NULL`), `agent_name`, `target_type` (`"todo"` | `"calendar"`), `action` (`"create"` | `"update"` | `"delete"`), `payload_json`, `reason`, `status` (`"pending"` | `"approved"` | `"dismissed"` | `"applied"` | `"failed"`), `error_detail`, `created_at`, `resolved_at`.

**Migration safety design:**
- `app/config.py` normalizes cloud `postgres://` and `postgresql://` URLs to `postgresql+psycopg://` automatically.
- `app/migrations.py` runs on FastAPI startup (lifespan) and as the Docker entrypoint (`python -m app.migrations`).
- It uses a dedicated SQLAlchemy engine without SQLite's `PRAGMA foreign_keys=ON` listener during migrations so Alembic's `batch_alter_table` copy-and-drop works cleanly on self-referencing tables (`todonode`), then runs `PRAGMA foreign_key_check`.
- If a pre-Alembic Phase 1 `endeavor.db` is detected (`todonode` exists without `alembic_version`), it automatically stamps `0001_initial_todonode` and upgrades to `head` without losing rows. Any orphaned `todonode` rows with `user_id IS NULL` are automatically claimed by the first user who registers.

### B. Multi-User Authentication & Account Management (`auth.py`, `routers/auth.py`, `routers/account.py`)
- **Passwords:** Hashed with Argon2id via `pwdlib.PasswordHash.recommended()`.
- **Sessions:** `itsdangerous.URLSafeTimedSerializer` signed cookie (`endeavor_session`, 30-day lifetime, `HttpOnly`, `SameSite=Lax`, `Secure` enabled automatically when `request.url.scheme == "https"` or `X-Forwarded-Proto: https`).
- **Local Dev Secret Persistence:** If `SESSION_SECRET` is not set in the environment, `config.py` generates and saves one in gitignored `backend/.session_secret` so local hot-reloads don't invalidate sessions or encrypted tokens. In production, always set `SESSION_SECRET` (and optionally `TOKEN_ENCRYPTION_KEY`) via environment variables.
- **Optional Signup Gate:** Setting `INVITE_CODE` in env requires an invite code during registration; leaving it blank allows open registration.
- **Session vs. Integration 401 Distinction:** App-level `401` errors from `get_current_user` include header `X-App-Auth-Required: 1`. The frontend (`api.ts`) only triggers a sign-out/login screen redirect when that header is present—preventing an unconnected Google Calendar `401` from signing the user out of Endeavor.
- **Account Management (`/api/account`):** Users can update `display_name` & `timezone` (`PATCH /profile`), change password (`POST /password`), download a nested JSON backup of all their lists (`GET /export`), or delete their account with password confirmation (`DELETE /api/account`, cleanly breaking `TodoNode.parent_id` links before bulk-deleting their nodes, tokens, and user record).

### C. Recursive Nested To-Do Lists (`routers/todos.py`, `TodoPanel.tsx`)
- Every `/api/todos` endpoint injects `current_user = Depends(get_current_user)` and scopes all queries, validations, and mutations strictly to `TodoNode.user_id == current_user.id` (cross-user IDs return `404`).
- Top-level nodes (`parent_id = None`) are always lists (`is_list = True`). Inside any list, users can add either tasks (`is_list = False`, with optional `due_date`) or nested sub-lists (`is_list = True`) to unlimited depth.
- `GET /api/todos?parent_id=<id>` loads the user's nodes in one query, builds an O(N) in-memory adjacency map, computes memoized recursive descendant stats (`total_tasks`, `completed_tasks`, `completion_percent`), excludes `is_mission_root == True` lists from root (`parent_id=None`), sorts siblings (`lists` -> active tasks by `position` -> completed tasks at bottom), and returns `{ current, breadcrumbs, items }`. `GET /api/todos/missions` returns the user's 3 routine mission buckets (`daily`, `weekly`, `monthly`) with tasks, completion stats, `mission_period`, and `agent_reason`, and rate-limited `POST /api/todos/missions` (`Cache-Control: no-store`) lets the signed-in user `add`, `swap`, or `replace` cadence missions (auto-computing local day / Shabbat-anchored Saturday week / month periods in `current_user.timezone` while preserving `is_mission_root` invariants).
- `POST /api/todos/reorder` validates ownership & shared `parent_id` and atomically persists drag-and-drop `position` indices. `GET /api/todos/activity?date=YYYY-MM-DD` returns non-list tasks created or completed on that local day (in `current_user.timezone`).
- `TodoPanel.tsx` supports multi-line auto-growing task descriptions (`whitespace-pre-wrap`), a collapsible `+ New List / + Add Task` composer, `@dnd-kit` drag-and-drop with `GripVertical` touch handles, optimistic auto-bottom sorting on completion, and permanent logging of finished tasks into today's local journal `.md` entry (`journalActivityLog.ts`).
- `PATCH /api/todos/{id}` prevents self-parenting, moving a list into its own descendant, or placing a non-list at root.
- `DELETE /api/todos/{id}` collects the full descendant subtree, clears `parent_id` on those IDs, and bulk-deletes them in one transaction (zero SQLite/Postgres FK or SQLAlchemy `SAWarning` issues).

### D. Per-User Google Calendar Integration (`google_calendar.py`, `routers/calendar.py`, `CalendarPanel.tsx`)
- **App-Level Client vs. Per-User Tokens:** The server owner configures ONE Google Cloud OAuth client (`backend/credentials.json` or `GOOGLE_CREDENTIALS_JSON`). End users never upload files—they click **Connect Google Calendar** in **Account -> Integrations**.
- **Two OAuth Modes:**
  - **Local Desktop Mode** (`GOOGLE_REDIRECT_URI` unset): `POST /api/calendar/auth` runs `InstalledAppFlow.run_local_server(port=0, open_browser=True)` on the host machine.
  - **Cloud / Headless Web Mode** (`GOOGLE_REDIRECT_URI` set): `GET /api/calendar/auth/start` creates a PKCE-enabled `Flow`, saves `{ uid, state, code_verifier }` in a short-lived signed `HttpOnly` cookie (`endeavor_oauth_state`), and redirects to Google. `GET /api/calendar/auth/callback` verifies both `state` and `uid == current_user.id` before exchanging the code and saving the encrypted token.
- **Encryption & Refresh:** Tokens are encrypted with `cryptography.fernet.Fernet` before writing to `oauthtoken` and decrypted on load; expired tokens auto-refresh via `google.auth.transport.requests.Request` and re-save encrypted.
- **Disconnect:** `DELETE /api/calendar/auth` deletes the user's `OAuthToken` row and performs best-effort token revocation with Google.
- **Events CRUD:** `GET/POST/PATCH/DELETE /api/calendar/events` reads/mutates the user's `primary` Google Calendar directly (`singleEvents=True`, `orderBy="startTime"`, supporting both timed ISO datetimes and all-day dates).

### E. Private Journal — "Diary Above the Fog" (`google_drive.py`, `services/github_pat.py`, `routers/journal.py`, `journalDb.ts`, `googleDriveJournal.ts`, `githubJournal.ts`, `journalActivityLog.ts`, `useJournalSync.ts`, `JournalPanel.tsx`)
- **Zero Server/DB Diary Storage (Google Drive or GitHub):** Reuses `oauthtoken` with `provider = "google_drive"` (`drive.file` scope) or `provider = "github"` (Fernet-encrypted Fine-Grained PAT + `owner/repo/branch`). No journal table exists in Neon/SQLite and no diary text ever passes through FastAPI.
- **Credential Brokers (`POST /api/journal/token`, `POST /api/journal/github/token`):** Rate-limited (`30/minute`), `Cache-Control: no-store`. Unconnected/expired errors return `401` **without** `X-App-Auth-Required: 1` so storage expiry never signs the user out of Endeavor.
- **RAM-Only Frontend Tokens, Pull-Only Background Sync, Selective Manual Upload & Bidirectional Migration:** `googleDriveJournal.ts` and `githubJournal.ts` hold tokens strictly in JS memory (cleared via `journalTokenCache.ts` on logout/401/disconnect/delete) and sync `.md` files (`Endeavor Journal/YYYY-MM-DD.md` or `journal/YYYY-MM-DD.md`) directly from the browser with conflict-copy preservation. When both Google Drive and GitHub are connected, `journalMigration.ts` + `JournalMigrationModal.tsx` (in `Account -> Integrations`) support strictly non-destructive, cancellable browser-to-storage migration (`Drive ↔ GitHub`) with dry-run previews, `skip`/`merge`/`overwrite` conflict policies, local unsynced draft inclusion, and per-entry retry. `JournalPanel` opens on chronological `Scroll All` (oldest → newest, auto-scrolled to bottom with `+ Write Today`), runs **pull-only** background refreshes on mount/refocus (`uploadDates: "none"`), and opens `JournalSyncPickerModal` on manual Sync whenever unsynced local days exist so users explicitly choose which days to upload (leaving unchecked days `dirty: true` locally).
- **Connected Tasks & Calendar Context:** For each Journal day, `JournalDayActivity.tsx` renders a collapsed-by-default live strip below the editor showing **still-pending** tasks created that day and upcoming calendar events (`GET /api/todos/activity?date=` & `GET /api/calendar/events?date=`), while finished tasks and ended calendar events are automatically appended once under `## Activity Log` inside that day's `.md` entry (deduplicated via `logged_activity` YAML frontmatter) so they remain permanent even if deleted later.
- **Per-User Styles, Shared Engine & Rich Markdown:** `JournalPanel.tsx` owns all state and lazily loads 5 visual shells (`DefaultShell`, `RoselleShell`, `SefirahShell`, `QuillNotebookShell`, `NighthawkShell`) backed by shared UI subcomponents (`components/journal/shared/`) and split CSS files (`styles/journal-base.css`, `styles/journal-markdown.css`, `styles/theme-*.css`), synced via `useJournalPreferences.ts` (`localStorage` + `PATCH /api/account/preferences`, defaulting to `default`/`light`/`sans`/`md`/`google_drive`). The 4 optional LOTM shells (`journal-theme-*.{js,css}`), the lazy `JournalMarkdownPreviewImpl` (`journal-markdown-preview-*.{js,css}`), conditional KaTeX (`journal-markdown-math-*.{js,css}`), conditional curated syntax highlighting (`journal-markdown-highlight-*.{js,css}`), and KaTeX fonts are excluded from upfront Workbox precaching and cached on demand (`CacheFirst`), with stale-theme cache pruning on switch and offline Error Boundary fallbacks. `JournalMarkdownPreview` renders GFM tables/task-lists/footnotes, KaTeX math, YAML frontmatter cards (via shared `lib/frontmatter.ts`), `[[TOC]]`, syntax-highlighted code blocks, definition lists, safe `<details>` disclosures, and styled Obsidian callouts (`[!librarian]`, `[!warning]`, `[!note]`, `[!tip]`, `[!info]` via `remarkObsidianCallouts` in `markdownPreprocess.ts`) with **no `rehype-raw`** and **no Roman numerals**.

### F. Independent Library / Wiki Vault & BYOK AI Librarian (`routers/wiki.py`, `WikiPanel.tsx`, `wiki-vault-template/`, `SETUP_WIKI.md`)
- **Decoupled Storage & Zero Server Wiki Content:** Reuses `services/github_pat.py` parameterized by `provider_key = "github_wiki"` (default repo `endeavor-wiki`, branch `main`, allowing read-only or read-write PATs) completely isolated from Journal's `provider = "github"` token and cleaned up on `DELETE /api/account`. Exposes `GET /api/wiki/github/status`, `POST /api/wiki/github/connect`, `DELETE /api/wiki/github/auth`, and rate-limited `POST /api/wiki/github/token` (`Cache-Control: no-store`, `401` without `X-App-Auth-Required: 1` when disconnected). Per-user appearance preferences (`theme`, `mode`, `font`, `size`) persist on `User.wiki_prefs` via `PATCH /api/account/wiki-preferences` and appear in `/api/auth/me` and `/api/account/export`.
- **Fast Incremental Browser Sync, Obsidian Reader & Interactive Graph (`githubWiki.ts`, `wikiDb.ts`, `wikiGraph.ts`, `WikiPanel.tsx`):** Fetches the vault tree in 1 Git Trees API call (`?recursive=1`), caches `wiki/**/*.md` + `wiki/vault.json` in IndexedDB (`endeavor:wiki:v1:{userId}:...`) keyed by blob `sha` (purged on disconnect or account deletion), and clears RAM-only tokens via `journalTokenCache.ts`. Switches cleanly between full-canvas **Graph View** (`react-force-graph-2d` with Global/Local modes, custom per-theme LOTM symbols, open-ended 4-level `wiki/vault.json` medallion resolver, and Zoom LOD) and spacious **Reader** (`remark-wiki-link` clickable `[[wikilinks]]`, `[[YYYY-MM-DD]]` jumping to `?tab=journal&date=YYYY-MM-DD`, Backlinks, Back/Forward history, collapsible folder explorer, and Hebrew+English BiDi). Lazily loads 6 theme shells (`WikiDefaultShell`, `HallOfEchoesShell`, `WhiteTowerShell`, `ChanisGateShell`, `BacklundScriptoriumShell`, `MindIslandShell`) synced via `useWikiPreferences.ts`; excludes `wiki-theme-*.{js,css}` and `wiki-graph-*.{js,css}` from upfront Workbox precache (`CacheFirst` on demand + stale-theme cache pruning).
- **Standalone Obsidian Vault Starter (`wiki-vault-template/`):** Ships `wiki/SCHEMA.md`, `wiki/INSTRUCTIONS.md` (shared user Librarian rulebook read across all 6 modes and protected in `_PROTECTED_WIKI_PATHS` so automated runs never overwrite it), `wiki/vault.json`, `wiki/index.md`, `wiki/log.md`, `wiki/missions/{index,daily,weekly,monthly}.md`, modular `wiki/skills/{ingest,enrich,lint,synthesize,actions,missions}.md`, a free Python web search helper (`scripts/web_search.py` supporting Tavily free tier with keyless `ddgs` + Wikipedia EN/HE fallback), a resilient Endeavor Agent API client (`scripts/endeavor_client.py` with 60s Render cold-start wake-up retries), a BYOK compiler (`scripts/compile_wiki.py` defaulting to `gemini/gemini-3.5-flash-lite`, using `litellm`, `pydantic`, `python-frontmatter` with incremental `wiki/.state.json` git diff tracking, pre-LLM `#no-wiki` stripping, strict `wiki/` path-traversal guards, transient `502`/`503`/`504`/timeout exponential-backoff retries via `AI_MAX_RETRIES`, ordered same/cross-provider failover via `AI_FALLBACK_MODELS` including `GROQ_API_KEY`, `> [!librarian]` external-knowledge separation, opt-in `ENABLE_WEB_SEARCH` native grounding, `--mode enrich` 2-step tool-free JSON enrichment with hard Python privacy filtering and deterministic annotation splicing, plus `--mode actions` and `--mode missions --cadence auto|daily|weekly|monthly` with Shabbat-anchored Saturday weekly scheduling), `.github/workflows/nightly-wiki.yml`, and `.github/workflows/librarian-routines.yml`.
- **Direct BYOK Librarian Chat, Anywhere Messenger Drawer, Vault Operations & Shared Rulebook (`services/llm_chat_broker.py`, `routers/chat.py`, `account.py`, `useChatPreferences.ts`, `chatDb.ts`, `directLlmClient.ts`, `chatContext.ts`, `chatActions.ts`, `githubWiki.ts`, `components/account/ChatProviderCard.tsx`, `components/chat/`, `styles/chat-messenger.css`):** Reuses `OAuthToken(provider="llm_chat")` with Fernet encryption at rest to store an ordered fallback chain of `1..6` user BYOK providers (`gemini`, `groq`, `openrouter`, `openai`, `custom` with `https://` or `http://localhost`/`127.0.0.1`/`::1` base URL validation; accepts all visible ASCII key formats including Gemini `AQ.` and `AIza` keys; backward-compatible with legacy single-provider payloads normalized to `id: "legacy-1"`). Exposes `GET /api/chat/provider/status` (ordered `providers` with masked `key_hint`s + top-level primary fields), `POST /api/chat/provider/connect` (`10/minute`, accepts `providers` list or legacy fields with strict same-entry-id key reuse), `DELETE /api/chat/provider`, and `POST /api/chat/provider/token` (`30/minute`, `Cache-Control: no-store`, `401` without `X-App-Auth-Required` when unconnected), plus `PATCH /api/account/chat-preferences` for lightweight per-user UI, `autonomy_mode` (`"review"` | `"safe_auto"` | `"free_range"`, mutually synced with legacy `auto_apply_safe` — zero DB migration), and fallback rule settings (`User.chat_prefs`). On the client, `ChatProviderCard` manages the ordered `#1 Primary` / `#2+ Fallback` chain (with transient fetch-error retry protection), `directLlmClient.ts` holds minted credentials strictly in RAM (cleared via `journalTokenCache.ts` `"llm_chat"` or only when all attempted candidates fail with `401`), talks directly from the browser to Gemini (`x-goog-api-key` header, never in URL) or OpenAI-compatible providers with 2x cancellable exponential backoff + jitter (`1000ms`, `2000ms`) on transient errors (`0, 500, 502, 503, 504`), immediate cross-provider failover on `408`/`429`/`404`/`401`/`403` (skipping same-entry fallbacks on auth errors), and live `onStatus` feedback in `LibrarianChatDrawer`'s `role="status"` banner; `chatDb.ts` persists per-user multi-thread history in IndexedDB (`endeavor:chat:v1:{userId}:...`, purged on account deletion); `chatContext.ts` assembles grounded Wiki/Journal/Tasks/Calendar prompts strictly client-side with a compact `#no-wiki`-filtered Library Page Directory, multi-turn `[[wikilink]]`/path ranking, and a bounded **2-step on-demand vault read loop** (`endeavor-read` -> local IndexedDB `loadRequestedWikiPages` capped at 4 files / 18,000 chars, max 1 follow-up round); and `githubWiki.ts` (`writeWikiVaultFile`, `deleteWikiVaultFile`, atomic 1-commit Git Data API `commitWikiVaultBatch` capped at 12 ops / 3 deletes with `PROTECTED_WIKI_DELETE_PATHS` hard locks, plus allowlisted GitHub Actions `dispatchWikiWorkflow` & `pollWikiWorkflowRun` for `nightly-wiki.yml` and `librarian-routines.yml`) + `chatActions.ts` (`shouldAutoApplyAction`, `syncLibraryAfterWorkflowRun`) support direct `wiki_create`, `wiki_update` (`append`/`replace`), `wiki_delete`, auto-grouped multi-file `wiki_batch` plan cards (with per-file toggles & editable Markdown previews), live `mission_upsert` (`add`/`replace`) & `mission_swap` (calling `POST /api/todos/missions` with best-effort `wiki/missions/{cadence}.md` Vault tracker sync), natural-voice strictly append-only `journal_append` (persisted via serialized `updateLocalEntry` + `appendDiaryBlockBeforeActivityLog` keeping `## Activity Log` at the bottom, dispatching `JOURNAL_LOCAL_UPDATED_EVENT`, and pushing only that day via active GitHub/Drive storage with safe local fallback), on-demand `workflow_dispatch` routine cards (bounded 5s->10s polling capped at 5 min, 1-tap `Sync Library` invalidating `["wiki"]` plus `["todos"]`/`["agent", "proposals"]` for routines, and inline `Actions: Read and write` PAT guidance on `403`), `wiki/INSTRUCTIONS.md` updates (hard-locked from generic `wiki_*` writes and always manual via `rulebook_append` even in `free_range`, with read-only PAT fallback to `chat_prefs.fallback_instructions`), collision-safe `wiki/chats/<slug>.md` Save-to-Wiki, and inline todo/calendar actions with Undo. `LibrarianChatHost` mounts a floating `LibrarianFab` (above the 5-tab mobile nav) and a lazy-loaded `LibrarianChatDrawer` shipping all 9 smooth styles (`default`, `medieval`, `monk`, `reinette`, `crane`, `azik`, `doll`, `hela`, `lantern`, defaulting to `default`) with clickable `[[wikilink]]`/`[[YYYY-MM-DD]]` citations (no `rehype-raw`), 2-step thread deletion + drawer-level Undo toast, and lazy `chat-messenger-art-*` SVG chunks excluded from upfront Workbox precache (`CacheFirst`). Zero chat prose passes through FastAPI or Neon.

### G. AI Agent Access, Proposal Review & Routine Missions (`auth.py`, `services/agent_service.py`, `routers/agent.py`, `routers/account.py`)
- **Scoped Bearer Agent Keys (`/api/account/agent-keys`):** Users mint named `endv_...` Bearer keys (plaintext shown once; only SHA-256 hash stored in `agent_api_keys`), toggle `require_review` (`True` Review mode ↔ `False` Free Range mode), and revoke keys anytime (`Cache-Control: no-store`). `/api/agent/*` strictly requires `Authorization: Bearer endv_...` (never accepts session cookies; `401` omits `X-App-Auth-Required`).
- **Context, Sandbox Actions & Missions (`/api/agent/{context,actions,missions}`):** Rate-limited, `Cache-Control: no-store`. `GET /api/agent/context` returns `timezone`, full todo tree (with `created_by` & `is_mission_root`), active `missions`, upcoming 7-day Calendar events (omitted cleanly if unconnected), and `pending_proposals`. `POST /api/agent/actions` enforces per-key scopes, delete caps (max 15 actions, max 5 deletes, non-empty user list delete guard), and the sandbox boundary (`require_review=True` auto-applies AI-owned todo operations and queues user-owned todos + all Calendar operations as `"pending"` proposals; `require_review=False` applies directly). `POST /api/agent/missions` idempotently upserts/rotates `daily`/`weekly`/`monthly` mission lists without duplicating periods.
- **Proposal Review Inbox (`/api/account/agent-proposals`) & Frontend UI (`AgentKeysCard.tsx`, `MissionsSection.tsx`, `LibrarianProposalsBanner.tsx`):** User-session `GET`, `POST /{id}/approve` (executes queued todo/calendar action), and `POST /{id}/dismiss`. In the UI, `Account -> AI Agents` mints one-time `endv_...` keys, toggles Review ↔ Free Range per key, and revokes keys via `ConfirmDialog`; `Lists` provides a `My Lists` | `✦ Missions` segmented switcher (`Daily` | `Weekly` | `Monthly` with plain-English period labels, Astral Gold 100% progress, expandable `Why:` Librarian reasoning, automatic Journal `## Activity Log` recording on check-off, `Library Log` deep-links to `?tab=wiki&page=missions/{cadence}`, and `✦ AI` badges on AI-created lists/tasks); and collapsible `✦ Librarian Proposals (N)` banners sit at the top of `Lists` and `Calendar` for 1-tap Approve/Dismiss with Hebrew+English BiDi support.

### H. Frontend PWA & Single-Server Serving (`main.py`, `App.tsx`)
- In `backend/app/main.py`, all `/api/*` routers are registered first. When `frontend/dist/index.html` exists, FastAPI mounts `/assets` and serves root static PWA files (`/manifest.json`, `/sw.js`, `/icon.svg` with `Cache-Control: no-cache` on `sw.js`, `manifest.json`, and `index.html`), falling back to `index.html` for client routes while ensuring unknown `/api/*` paths always return JSON `404`.
- **Responsive Navigation:** Mobile (`< lg`) uses a fixed 5-tab bottom bar (`Lists` | `Calendar` | `Journal` | `Library` | `Account`) with iOS safe-area inset padding; desktop (`>= lg`) defaults to a 12-column **Split** view (`Lists` 7 cols + `Calendar` 5 cols) with header pills to switch between `Split`, `Lists`, `Calendar`, `Journal`, `Library`, and `Account`.

---

## 4. Development & Deployment Commands

- **Local Dev (single command, from `endeavor-app/`):**
  - `npm run dev` (or `npm.cmd run dev` on Windows PowerShell if `.ps1` scripts are blocked).
  - Launches FastAPI (`127.0.0.1:8000` with `--reload`) and Vite (`localhost:5173`, proxying `/api/*`).
- **Testing:**
  - Backend: `cd backend && pytest -v` (or `.\.venv\Scripts\python.exe -m pytest -v` on Windows).
  - Frontend unit tests: `npm --prefix frontend run test` (`vitest run`).
- **Production Build & Single-Server Start:**
  - `npm run build` (`tsc -b && vite build` -> `frontend/dist`)
  - `npm start` (runs Uvicorn on `0.0.0.0:${PORT:-8000}` with `--proxy-headers --forwarded-allow-ips=*`).
- **Docker:** `Dockerfile` runs a 2-stage build (Node 22 -> Python 3.12-slim) that runs `python -m app.migrations` before `exec uvicorn ...`.
- **Self-Hosting with Tailscale:** Run `npm run build && npm start`, then `tailscale serve --bg http://127.0.0.1:8000` for automatic HTTPS (required for mobile PWA install & service workers).

---

## 5. Non-Negotiable Rules for Future Changes

1. **Always use Alembic for DB schema changes:** Never rely on `SQLModel.metadata.create_all()` in app code. Create a new revision (`alembic revision --autogenerate -m "..."`), verify `render_as_batch=True` works on SQLite with existing rows, and preserve backward compatibility with existing user data.
2. **Never break multi-tenant isolation:** Every new table containing user data must have a `user_id` FK (`ondelete="CASCADE"`), and every endpoint must use `current_user = Depends(get_current_user)` and verify ownership before returning, modifying, or deleting records.
3. **Never commit or leak secrets:** `backend/.env`, `backend/.session_secret`, `backend/credentials.json`, `backend/token.json`, and `backend/*.db` must stay gitignored and dockerignored. Always encrypt third-party OAuth tokens at rest with `encrypt_secret`.
4. **Stay package-first & minimal:** Check current library docs before adding code; reuse existing packages (`date-fns`, `react-day-picker`, `lucide-react`, `sqlmodel`, `pwdlib`, `itsdangerous`, etc.) rather than writing custom utilities.
5. **Preserve the Gray Fog & Crimson Star aesthetic and mobile smoothness:** Keep interactive elements cohesive with the `.crimson-*` tokens in `frontend/src/index.css`, maintain high text contrast, respect `prefers-reduced-motion`, and never add battery-heavy background shaders on mobile.
6. **Verify both dev and prod builds:** After changes, confirm `npm run build` (`tsc -b && vite build`) passes cleanly and backend migrations/endpoints work on both fresh and pre-existing databases.
7. **Keep `AGENTS.md`, `VISION.md`, and `.agents/brain/` up to date (without wasting context):** Do **not** read `VISION.md` during routine bug fixes or minor tasks. Read `.agents/brain/index.md` and `.agents/brain/active-context.md` when starting substantial planning, coding, or reviews. Only when adding/changing user-facing features, architecture decisions, tables, gotchas, or dependencies, make small targeted updates to `AGENTS.md` (technical reference), the relevant section of `VISION.md` (user-facing capabilities & roadmap), and `.agents/brain/` (per `.agents/skills/project-second-brain/SKILL.md`) at the end of the task.
