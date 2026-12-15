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
- **Frontend (`/frontend` — Node.js / TypeScript):** `react` 19, `react-dom`, `vite` 6, `typescript`, `tailwindcss` v4 + `@tailwindcss/vite`, `vite-plugin-pwa`, `@tanstack/react-query` v5, `wouter`, `sonner`, `lucide-react`, `@dnd-kit/core` + `@dnd-kit/sortable` + `@dnd-kit/utilities`, `react-day-picker` v9, `date-fns` v4 + `@date-fns/tz`, `idb-keyval`, `react-markdown`, `remark-gfm`, `remark-math`, `rehype-katex`, `katex`, `rehype-highlight`, `rehype-slug`, `github-slugger`.
- **Root Dev Runner (`/package.json`):** `concurrently` + `scripts/run-backend.mjs`.

### Repository Structure
```text
endeavor-app/
├── AGENTS.md                        # This file (auto-read project context for AI chats)
├── VISION.md                        # Human-facing product vision, capabilities & roadmap (don't read unless updating)
├── README.md                        # Setup, local dev, cloud/Tailscale deployment & backups
├── SETUP_GOOGLE.md                  # Multi-user Google Cloud OAuth setup (local & cloud)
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
│   │       └── 0006_todo_activity_and_long_titles.py
│   └── app/
│       ├── main.py                  # FastAPI app, lifespan migrations, rate limiter, CORS, routers, SPA serving
│       ├── config.py                # pydantic-settings config, Postgres URL normalization, secrets, Fernet key
│       ├── database.py              # SQLModel engine (pool_pre_ping) + SQLite PRAGMA foreign_keys=ON
│       ├── migrations.py            # Safe startup/CLI Alembic runner + legacy DB auto-stamp
│       ├── claim_legacy.py          # Legacy single-user node claiming helper
│       ├── rate_limit.py            # slowapi rate limiter
│       ├── models.py                # SQLModel tables (User + journal_prefs, TodoNode + timestamps, OAuthToken)
│       ├── schemas.py               # Pydantic request/response schemas & validators
│       ├── auth.py                  # Argon2id hashing, signed cookies (remember_me + sliding renewal), Fernet crypto
│       ├── google_calendar.py       # App-level client config + per-user encrypted OAuth & API client
│       ├── google_drive.py          # Per-user encrypted Google Drive (drive.file) OAuth & token broker
│       ├── github_journal.py        # Per-user encrypted GitHub PAT journal credential broker
│       ├── services/
│       │   ├── todo_service.py      # Recursive todo tree, auto-sorting, local day bounds & export builders
│       │   └── google_oauth.py      # Shared Google OAuth broker (locks, refresh, shared-client-safe revoke)
│       └── routers/
│           ├── auth.py              # /api/auth/{me,register,login,logout}
│           ├── account.py           # /api/account/{profile,preferences,password,logout-all,export,""}
│           ├── todos.py             # /api/todos recursive CRUD, /reorder, and /activity?date=
│           ├── calendar.py          # /api/calendar/{status,auth,auth/start,auth/callback,events}
│           └── journal.py           # /api/journal/{status,auth,token,github/*} (zero diary text)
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
        ├── styles/                  # Split journal-base.css, journal-markdown.css & 5 per-theme CSS files
        ├── types.ts                 # TypeScript interfaces matching FastAPI schemas
        ├── api.ts                   # Fetch wrapper (credentials: include, 401 session event handling)
        ├── App.tsx                  # Auth gate, lazy-loaded panels, wouter nav params, 4-tab mobile nav
        ├── hooks/                   # useMediaQuery, useJournalPreferences (hybrid localStorage + PATCH sync)
        ├── lib/                     # frontmatter.ts, journalTokenCache.ts, journalDb.ts, googleDriveJournal.ts, githubJournal.ts, journalActivityLog.ts
        └── components/
            ├── GrayFogBackground.tsx
            ├── LoginScreen.tsx      # Sign In / Create Account tabs, Stay signed in toggle, optional invite code
            ├── TodoPanel.tsx        # Nested todo view + subcomponents in components/todos/
            ├── CalendarPanel.tsx    # react-day-picker v9 + Google Calendar CRUD in components/calendar/
            ├── JournalPanel.tsx     # Shared journal engine + 5 React.lazy theme shells in components/journal/themes/
            ├── AccountPanel.tsx     # Profile, Integrations, Security, Export & Delete in components/account/
            └── ui/                  # ConfirmDialog, CrimsonStar
```

---

## 3. How the App Works in Detail

### A. Database & Alembic Migrations (`backend/app/models.py`, `backend/app/migrations.py`)
Three SQLModel tables power Endeavor:
1. **`users`**: `id`, `email` (unique, indexed), `display_name`, `password_hash` (Argon2id), `timezone` (default `"UTC"`), `token_version`, `journal_prefs` (nullable JSON string storing only `{ theme, mode, font, size, storage_provider }` — zero diary text), `created_at`.
2. **`todonode`**: `id`, `user_id` (FK -> `users.id` `ON DELETE CASCADE`, indexed), `parent_id` (self-referencing FK -> `todonode.id` `ON DELETE CASCADE`, indexed), `title` (up to 1000 chars), `is_list`, `is_completed`, `due_date`, `position`, `created_at` (tz-aware UTC), `completed_at` (tz-aware UTC, nullable).
3. **`oauthtoken`**: `id`, `user_id` (FK -> `users.id` `ON DELETE CASCADE`, indexed), `provider` (e.g., `"google_calendar"`, `"google_drive"`, `"github"`), `account_email`, `token_json` (Fernet-encrypted ciphertext), `updated_at`, with unique constraint `(user_id, provider)`.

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
- `GET /api/todos?parent_id=<id>` loads the user's nodes in one query, builds an O(N) in-memory adjacency map, computes memoized recursive descendant stats (`total_tasks`, `completed_tasks`, `completion_percent`), sorts siblings (`lists` -> active tasks by `position` -> completed tasks at bottom), and returns `{ current, breadcrumbs, items }`.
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

### E. Private Journal — "Diary Above the Fog" (`google_drive.py`, `github_journal.py`, `routers/journal.py`, `journalDb.ts`, `googleDriveJournal.ts`, `githubJournal.ts`, `journalActivityLog.ts`, `JournalPanel.tsx`)
- **Zero Server/DB Diary Storage (Google Drive or GitHub):** Reuses `oauthtoken` with `provider = "google_drive"` (`drive.file` scope) or `provider = "github"` (Fernet-encrypted Fine-Grained PAT + `owner/repo/branch`). No journal table exists in Neon/SQLite and no diary text ever passes through FastAPI.
- **Credential Brokers (`POST /api/journal/token`, `POST /api/journal/github/token`):** Rate-limited (`30/minute`), `Cache-Control: no-store`. Unconnected/expired errors return `401` **without** `X-App-Auth-Required: 1` so storage expiry never signs the user out of Endeavor.
- **RAM-Only Frontend Tokens, Pull-Only Background Sync & Selective Manual Upload:** `googleDriveJournal.ts` and `githubJournal.ts` hold tokens strictly in JS memory (cleared via `journalTokenCache.ts` on logout/401/disconnect/delete) and sync `.md` files (`Endeavor Journal/YYYY-MM-DD.md` or `journal/YYYY-MM-DD.md`) directly from the browser with conflict-copy preservation. `JournalPanel` opens on chronological `Scroll All` (oldest → newest, auto-scrolled to bottom with `+ Write Today`), runs **pull-only** background refreshes on mount/refocus (`uploadDates: "none"`), and opens `JournalSyncPickerModal` on manual Sync whenever unsynced local days exist so users explicitly choose which days to upload (leaving unchecked days `dirty: true` locally).
- **Connected Tasks & Calendar Context:** For each Journal day, `JournalDayActivity.tsx` renders a collapsed-by-default live strip below the editor showing **still-pending** tasks created that day and upcoming calendar events (`GET /api/todos/activity?date=` & `GET /api/calendar/events?date=`), while finished tasks and ended calendar events are automatically appended once under `## Activity Log` inside that day's `.md` entry (deduplicated via `logged_activity` YAML frontmatter) so they remain permanent even if deleted later.
- **Per-User Styles, Shared Engine & Rich Markdown:** `JournalPanel.tsx` owns all state and lazily loads 5 visual shells (`DefaultShell`, `RoselleShell`, `SefirahShell`, `QuillNotebookShell`, `NighthawkShell`) backed by shared UI subcomponents (`components/journal/shared/`) and split CSS files (`styles/journal-base.css`, `styles/journal-markdown.css`, `styles/theme-*.css`), synced via `useJournalPreferences.ts` (`localStorage` + `PATCH /api/account/preferences`, defaulting to `default`/`light`/`sans`/`md`/`google_drive`). The 4 optional LOTM shells (`journal-theme-*.{js,css}`), the lazy `JournalMarkdownPreviewImpl` (`journal-markdown-preview-*.{js,css}`), conditional KaTeX (`journal-markdown-math-*.{js,css}`), conditional curated syntax highlighting (`journal-markdown-highlight-*.{js,css}`), and KaTeX fonts are excluded from upfront Workbox precaching and cached on demand (`CacheFirst`), with stale-theme cache pruning on switch and offline Error Boundary fallbacks. `JournalMarkdownPreview` renders GFM tables/task-lists/footnotes, KaTeX math, YAML frontmatter cards (via shared `lib/frontmatter.ts`), `[[TOC]]`, syntax-highlighted code blocks, definition lists, and safe `<details>` disclosures with **no `rehype-raw`** and **no Roman numerals**.

### F. Frontend PWA & Single-Server Serving (`main.py`, `App.tsx`)
- In `backend/app/main.py`, all `/api/*` routers are registered first. When `frontend/dist/index.html` exists, FastAPI mounts `/assets` and serves root static PWA files (`/manifest.json`, `/sw.js`, `/icon.svg` with `Cache-Control: no-cache` on `sw.js`, `manifest.json`, and `index.html`), falling back to `index.html` for client routes while ensuring unknown `/api/*` paths always return JSON `404`.
- **Responsive Navigation:** Mobile (`< lg`) uses a fixed 4-tab bottom bar (`Lists` | `Calendar` | `Journal` | `Account`) with iOS safe-area inset padding; desktop (`>= lg`) defaults to a 12-column **Split** view (`Lists` 7 cols + `Calendar` 5 cols) with header pills to switch between `Split`, `Lists`, `Calendar`, `Journal`, and `Account`.

---

## 4. Development & Deployment Commands

- **Local Dev (single command, from `endeavor-app/`):**
  - `npm run dev` (or `npm.cmd run dev` on Windows PowerShell if `.ps1` scripts are blocked).
  - Launches FastAPI (`127.0.0.1:8000` with `--reload`) and Vite (`localhost:5173`, proxying `/api/*`).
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
7. **Keep `AGENTS.md` and `VISION.md` up to date (without wasting context):** Do **not** read `VISION.md` during routine bug fixes or minor tasks. Only when adding/changing user-facing features, architecture decisions, tables, or dependencies, make small targeted updates to `AGENTS.md` (technical reference) and the relevant section of `VISION.md` (user-facing capabilities & roadmap) at the end of the task.
