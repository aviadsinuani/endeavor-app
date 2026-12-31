# Endeavor — Engineering & UI/UX Improvement Plan

This document is an actionable implementation blueprint derived from a full-stack audit of `endeavor-app` (FastAPI + SQLModel + Alembic backend; React 19 + Vite + TypeScript + Tailwind v4 PWA frontend).

Execute the phases in order so structural bugs, security issues, and data-layer changes are resolved before the UI/UX overhaul.

---

## Global Guardrails

- **Never modify, log, or commit local secret/runtime files:** `backend/credentials.json`, `backend/.session_secret`, `backend/endeavor.db`, `.env.local`, `.neon`.
- **Dual-database compatibility:** Every SQLModel/Alembic change must work on both **SQLite** (local dev) and **PostgreSQL/Neon** (`psycopg3`). Use `op.batch_alter_table(...)` in Alembic migrations for SQLite compatibility.
- **No breaking API surprises:** Keep existing API routes backward-compatible unless both backend and `frontend/src/api.ts` are updated together.
- **Verify after every phase:**
  - Backend: verify Python imports, Alembic upgrade (`python -m app.migrations`), and API behavior.
  - Frontend: run `npm --prefix frontend run build` (`tsc -b && vite build`) with zero TypeScript or Vite errors.

---

## Phase 1: Backend Architecture, Refactoring & Security Hardening

### 1.1 Dependencies & Configuration
- [x] **Declare all direct dependencies in `backend/requirements.txt`:**
  - Explicitly add `cryptography` (used in `backend/app/auth.py`) and `requests` (used in `backend/app/google_calendar.py`).
  - Add `pydantic-settings` and `pydantic[email]` (for `EmailStr`).
  - Add `slowapi` (or lightweight rate-limiting middleware) for auth endpoint throttling.
- [x] **Refactor `backend/app/config.py` with `pydantic-settings`:**
  - Replace manual `os.getenv(...)` parsing, string splitting, and `int(...)` casting with a typed `Settings(BaseSettings)` class using `SecretStr` for `SESSION_SECRET` and `TOKEN_ENCRYPTION_KEY`.
  - Remove module-import-time disk writes (`_load_or_create_session_secret()` writing `backend/.session_secret` at import time); load or initialize local dev fallback cleanly during app startup/settings resolution.
  - Add an `AUTO_MIGRATE: bool = True` (dev default; set `AUTO_MIGRATE=false` in `Dockerfile` since `Dockerfile` already runs `python -m app.migrations` before Uvicorn) so multi-worker production boots do not race on Alembic DDL locks.
- [x] **Tighten `.gitignore` and `.dockerignore`:**
  - Ignore `backend/.env*` with `!backend/.env.example` so `backend/.env.local` or `backend/.env.production` cannot be accidentally committed.

### 1.2 Schema Separation, Validation & Database Migration
- [x] **Split `backend/app/models.py` into ORM models and API schemas:**
  - Keep SQLModel table models (`User`, `TodoNode`, `OAuthToken`) in `backend/app/models.py` and move all request/response DTOs into `backend/app/schemas.py`.
- [x] **Replace custom validation boilerplate with standard validators:**
  - Replace `_EMAIL_RE` in `backend/app/routers/auth.py` with Pydantic `EmailStr` on `AuthRegisterRequest` and `AuthLoginRequest`.
  - Validate `timezone` on `AuthRegisterRequest` and `AccountProfileUpdate` against Python's stdlib `zoneinfo.available_timezones()`.
  - Validate `start` and `end` on `CalendarEventPayload` and `CalendarEventUpdate` (valid `YYYY-MM-DD` when `all_day=True`, valid ISO-8601 datetime with timezone offset/Z when `all_day=False`).
  - Remove duplicated `_serialize_user()` functions in `backend/app/routers/auth.py` and `backend/app/routers/account.py`; return `User` directly against `response_model=UserRead` or use `UserRead.model_validate(user, from_attributes=True)`.
- [x] **Create Alembic migration `0004_session_version_and_tz_timestamps.py`:**
  - Add `token_version: int = Field(default=1, nullable=False)` (`server_default="1"`) to `users` table for session revocation.
  - Ensure `DateTime(timezone=True)` is used on `users.created_at` and `oauthtoken.updated_at` (compatible with both SQLite and PostgreSQL).

### 1.3 Security Hardening
- [x] **Implement revocable sessions via `token_version` (`backend/app/auth.py`, `backend/app/routers/account.py`):**
  - Embed `"tv": user.token_version` alongside `"uid": user.id` in `create_session_token(user)`.
  - In `get_optional_user`, verify that `payload.get("tv") == user.token_version`; otherwise treat the session as invalid.
  - Increment `current_user.token_version += 1` inside `POST /api/account/password` and reissue the session cookie on the current response so other devices are immediately signed out.
- [x] **Eliminate login email-enumeration timing oracle & add rate limiting (`backend/app/routers/auth.py`, `backend/app/routers/account.py`):**
  - When `user is None` in `auth_login`, run a dummy Argon2 `verify_password(payload.password, DUMMY_PASSWORD_HASH)` so invalid emails take the same time as invalid passwords.
  - Add rate limiting on `POST /api/auth/login`, `POST /api/auth/register`, and `DELETE /api/account`.
  - Catch `sqlalchemy.exc.IntegrityError` on `auth_register` commit, roll back, and return `409 Conflict` instead of `500`.
- [x] **Remove automatic orphan-node claiming during open signup (`backend/app/routers/auth.py`):**
  - Remove lines 101–109 that assign all `TodoNode.user_id IS NULL` rows to the first registrant (security risk if `INVITE_CODE` is unset). If legacy claiming is still desired, provide an explicit CLI helper command instead.
- [x] **Revoke upstream Google OAuth token on account deletion (`backend/app/routers/account.py`):**
  - Call `disconnect_calendar(session, current_user.id)` before deleting the user in `DELETE /api/account` so refresh tokens are revoked with Google.
- [x] **Harden OAuth callback & proxy/CORS config (`backend/app/routers/calendar.py`, `backend/app/main.py`, `Dockerfile`, `scripts/run-backend.mjs`):**
  - In `calendar_auth_callback`, never pass raw `str(exc)` into `?calendar_error=...`. Log the exception server-side and redirect with a safe error code (e.g., `token_exchange_failed`, `session_expired`).
  - Use `Depends(get_optional_user)` in `calendar_auth_callback`; if `current_user is None`, redirect cleanly to `_frontend_redirect({"calendar_error": "session_required"})` instead of returning raw JSON `401`.
  - Replace wildcard `allow_methods=["*"]` and `allow_headers=["*"]` in `CORSMiddleware` with explicit methods (`["GET", "POST", "PATCH", "DELETE", "OPTIONS"]`) and headers (`["Content-Type", "Authorization", "X-Requested-With"]`).
  - Make `--forwarded-allow-ips` configurable via env var (`FORWARDED_ALLOW_IPS`, default `127.0.0.1` locally and configurable in Docker/cloud).

### 1.4 Clean Service Layer & Calendar / Todo Backend Fixes
- [x] **Inject `Session` into `backend/app/google_calendar.py`:**
  - Pass `session: Session` from FastAPI `Depends(get_session)` into `save_credentials`, `disconnect_calendar`, `load_credentials`, `get_calendar_status`, and `get_calendar_service` instead of creating `Session(engine)` internally.
- [x] **Prevent concurrent OAuth token refresh races (`backend/app/google_calendar.py`):**
  - Protect per-user token refresh + DB persistence with a per-user `threading.Lock` (or DB row lock `with_for_update()` on Postgres) so simultaneous requests with an expired token do not race to refresh and overwrite each other.
  - Add a reasonable timeout/guard around `InstalledAppFlow.run_local_server()` (e.g., `timeout_seconds=120`) so abandoned desktop OAuth flows do not leak worker threads.
- [x] **Fix Google Calendar `list_events` & `update_event` (`backend/app/routers/calendar.py`):**
  - Follow `nextPageToken` in `list_events` (up to a sensible safety cap) so users with >250 events in a range aren't silently truncated.
  - Switch `update_event` from read-modify-write (`events().get` + `events().update`) to Google's native `events().patch(...)` to avoid overwriting concurrent edits made in Google Calendar.
  - When `all_day` changes in `update_event`, require or convert both `start` and `end` consistently so Google never receives a mismatched `{date}` + `{dateTime}` pair.
- [x] **Centralize Google error mapping (`backend/app/main.py` & `backend/app/routers/calendar.py`):**
  - Register FastAPI `@app.exception_handler` handlers for `GoogleCalendarNotConfiguredError`, `GoogleCalendarNotAuthenticatedError`, and `googleapiclient.errors.HttpError`, removing repetitive `try/except` wrappers across `routers/calendar.py`.
- [x] **Extract `backend/app/services/todo_service.py` & fix todo edge cases (`backend/app/routers/todos.py`, `backend/app/routers/account.py`):**
  - Move tree indexing, descendant stats calculation, cycle detection, and recursive export building into `services/todo_service.py` so `todos.py` and `account.py` share one implementation.
  - Replace all production `assert current_user.id is not None` / `assert node.id is not None` statements with proper helper guards or non-optional types.
  - In `PATCH /api/todos/{node_id}`, ignore or reject `is_completed=True` when `node.is_list` is `True` (consistent with `POST`).
  - Avoid redundant full-table reloads in `POST /api/todos` (a newly created node has `0` children/descendants) and double reloads in `PATCH /api/todos/{node_id}`.

---

## Phase 2: Frontend Architecture, State Management & Bug Fixes

### 2.1 Eliminate Double-Mounted Panels & Handle OAuth Redirects Properly
- [x] **Fix dual mobile/desktop mounting in `frontend/src/App.tsx`:**
  - Currently `App.tsx` renders `<div className="lg:hidden">` and `<div className="hidden lg:grid">` simultaneously, mounting two live instances of `TodoPanel` and `CalendarPanel` at once (firing duplicate API calls and causing state divergence).
  - Add a `useMediaQuery("(min-width: 1024px)")` hook (or render a single panel instance per view) so only one `TodoPanel` and one `CalendarPanel` mount at any time.
- [x] **Move `?calendar=connected` / `?calendar_error=...` handling to `frontend/src/App.tsx`:**
  - Parse and strip `calendar` and `calendar_error` query parameters once at the top level in `App.tsx`.
  - Automatically switch to the Calendar tab (or show a top-level dismissible toast/banner with human-readable error mapping) so mobile users always see OAuth feedback.

### 2.2 Data Fetching, Race Conditions & URL Navigation
- [x] **Adopt `@tanstack/react-query` (recommended) or implement `AbortController` + request guards:**
  - Install `@tanstack/react-query` and wrap `<App />` in `QueryClientProvider`.
  - Deduplicate `calendarStatus` across `CalendarPanel` and `AccountPanel`.
  - Prevent stale-response overwrites when rapidly drilling into nested lists (`TodoPanel`) or paging months (`CalendarPanel`).
  - Implement **optimistic updates** with rollback on error for task checkbox toggling (`handleToggleTask`) and guard against rapid double-taps / double-submits on inline edits.
- [x] **Sync navigation state with URL search params (`?tab=lists&list=12`):**
  - Persist `parentId` and active tab in the URL via `history.pushState` / `popstate` (or lightweight router) so:
    1. Pressing the mobile **Back** button goes up one list level instead of closing the PWA.
    2. Switching `Lists -> Calendar -> Lists` on mobile preserves the user's current nested list.
- [x] **Graceful `404` recovery in `TodoPanel`:**
  - If `GET /api/todos?parent_id=X` returns `404` (e.g., list deleted on another device), automatically reset `parentId` to `null` and show a subtle notice.
- [x] **Fix `accountApi.downloadExport()` auth handling (`frontend/src/api.ts`):**
  - Check for `response.status === 401 && response.headers.get("X-App-Auth-Required") === "1"` and dispatch `AUTH_REQUIRED_EVENT` consistently with `request()`.

### 2.3 Calendar Bug Fixes (`frontend/src/components/CalendarPanel.tsx`)
- [x] **Fix multi-day event display & editing:**
  - Expand multi-day events across every day they span (`start` through exclusive `end` for all-day events, or inclusive end day for timed events) so `eventDates` dots and `dayEvents` list show the event on *every* active day, not just Day 1.
  - Add an optional `endDate` field to `EventFormState` so editing a multi-day event preserves (and allows changing) its duration instead of truncating it to 1 day.
- [x] **Respect `user.timezone` preference:**
  - Pass `user.timezone` from `App.tsx` into `CalendarPanel`.
  - Format event times and construct ISO payloads respecting `user.timezone` (e.g., using `Intl.DateTimeFormat` or `@date-fns/tz`).
  - Validate end time vs. start time explicitly instead of silently clamping cross-midnight times (`23:00`–`01:00`) to `start + 1h`.

### 2.4 Component Modularity & Missing UX
- [x] **Decompose monolithic panels into focused components:**
  - `frontend/src/components/todos/`: `TodoBreadcrumbs.tsx`, `TodoComposer.tsx`, `TodoListCard.tsx`, `TodoTaskRow.tsx`.
  - `frontend/src/components/calendar/`: `CalendarStatusBanner.tsx`, `CalendarEventForm.tsx`, `CalendarEventCard.tsx`.
  - `frontend/src/components/account/`: `ProfileCard.tsx`, `IntegrationsCard.tsx`, `SecurityCard.tsx`, `DangerZoneCard.tsx`.
  - `frontend/src/components/ui/ConfirmDialog.tsx`: Glassmorphic themed modal replacing all native `window.confirm()` calls (`TodoPanel`, `CalendarPanel`, `AccountPanel`).
- [x] **Allow editing/clearing task `due_date` inline** inside `TodoTaskRow` (already supported by `PATCH /api/todos/{node_id}`).

---

## Phase 3: PWA & Mobile-First Readiness

- [x] **Replace manual `frontend/public/sw.js` with `vite-plugin-pwa`:**
  - Install `vite-plugin-pwa` as a devDependency and configure it in `frontend/vite.config.ts` with `registerType: "autoUpdate"`.
  - Automatically precache Vite-hashed JS/CSS/font assets, exclude `/api/` routes from caching (`navigateFallbackDenylist: [/^\/api\//]`), and provide proper SPA offline navigation fallback to `index.html`.
  - Remove the hand-written `frontend/public/sw.js` and manual registration in `frontend/src/main.tsx` (use `virtual:pwa-register`).
- [x] **Generate proper raster PWA icons & fix `manifest.json` / `index.html`:**
  - Generate PNG icons from `frontend/public/icon.svg`:
    - `public/icons/apple-touch-icon-180.png` (`180x180`, no transparency)
    - `public/icons/icon-192.png` (`192x192`, `purpose: "any"`)
    - `public/icons/icon-512.png` (`512x512`, `purpose: "any"`)
    - `public/icons/icon-512-maskable.png` (`512x512`, full-bleed background with star centered inside the 80% safe zone, `purpose: "maskable"`)
  - Update `frontend/public/manifest.json` to reference the PNG icons (keeping `icon.svg` as an extra entry if desired) and update `theme_color` / `background_color` to `#08090d`.
  - Update `frontend/index.html` to point `<link rel="apple-touch-icon">` to `/icons/apple-touch-icon-180.png` and add `<meta name="mobile-web-app-capable" content="yes" />`.
- [x] **Fix mobile touch targets, iOS zoom & safe areas:**
  - Add top safe-area inset to the main wrapper in `frontend/src/App.tsx`: `pt-[calc(1rem+env(safe-area-inset-top))]`.
  - Expand all mobile interactive controls (task checkboxes, rename/delete/external-link icon buttons) to at least **44×44px** tap targets (e.g., wrapping visual 20px checkboxes inside an `h-11 w-11 -m-2.5 flex items-center justify-center` button).
  - Use `text-base sm:text-sm` (`16px` on mobile) on all `<input>`, `<textarea>`, and `<select>` elements to prevent iOS Safari auto-zoom on focus.
  - Remove `background-attachment: fixed` from `frontend/src/index.css` (move the base gradient onto the `fixed inset-0` layer inside `GrayFogBackground.tsx`).

---

## Phase 4: UI/UX Overhaul — "Lord of the Mysteries" & Sefirah Castle Gray Fog

### Design Direction
Move away from neon-red cyberpunk dark mode toward **Sefirah Castle above the Gray Fog**:
- **80% cool obsidian/slate/ash mist** (`#08090d` → `#1d2230`)
- **15% warm parchment & muted silver** typography and hairline borders (`#ece7dc`, `#b6bfce`, `rgba(198,207,222,0.14)`)
- **5% deep crimson-star focal accents** (`#b91c2b`, `#e63946`) reserved for active states, checkboxes, focus rings, and star indicators—plus subtle **Astral Brass** (`#c8a96e`) for 100% completion / ornamental dividers and **Spirit Sage** (`#6ea88b`) for success/connected notices (eliminating red success text).

### 4.1 Typography (`frontend/index.html`, `frontend/src/index.css`)
- [x] Load **`Cinzel`** (weights 500, 600, 700) for ceremonial Victorian headers (`Endeavor`, login title, list titles, calendar month caption) and **`Plus Jakarta Sans`** (weights 400, 500, 600, 700) for clean mobile body legibility:

```html
<!-- frontend/index.html -->
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link
  href="https://fonts.googleapis.com/css2?family=Cinzel:wght@500;600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap"
  rel="stylesheet"
/>
```

- [x] Apply `font-variant-numeric: tabular-nums` on completion percentages, task counters, and calendar event times.

### 4.2 Design Tokens, Layered Gray Fog & Sefirah Frosted Glass (`frontend/src/index.css`, `frontend/src/components/GrayFogBackground.tsx`)
- [x] Define Tailwind v4 `@theme` tokens and layered fog/glass primitives in `frontend/src/index.css`:

```css
@theme {
  --font-display: "Cinzel", Georgia, "Times New Roman", serif;
  --font-sans: "Plus Jakarta Sans", system-ui, -apple-system, sans-serif;

  --color-fog-abyss: #08090d;
  --color-fog-slate: #12151e;
  --color-fog-ash: #1d2230;
  --color-ink-parchment: #ece7dc;
  --color-ink-silver: #b6bfce;
  --color-ink-ash: #7d8699;
  --color-crimson-deep: #881320;
  --color-crimson-star: #b91c2b;
  --color-crimson-flare: #e63946;
  --color-astral-gold: #c8a96e;
  --color-spirit-sage: #6ea88b;
}

.font-mystic {
  font-family: var(--font-display);
  letter-spacing: 0.04em;
}

/* Multi-plane Gray Fog */
.fog-base {
  background: radial-gradient(ellipse 80% 55% at 50% -10%, #232836 0%, #11141c 48%, #08090d 100%);
}

.fog-bank-a {
  background: radial-gradient(ellipse 60% 45% at 20% 30%, rgba(182, 192, 210, 0.16), transparent 70%);
  filter: blur(56px);
  animation: fog-drift-a 32s ease-in-out infinite;
  will-change: transform;
}

.fog-bank-b {
  background: radial-gradient(ellipse 65% 40% at 82% 70%, rgba(148, 158, 178, 0.13), transparent 72%);
  filter: blur(64px);
  animation: fog-drift-b 42s ease-in-out infinite;
  will-change: transform;
}

.fog-vignette {
  background:
    radial-gradient(ellipse at 50% 105%, rgba(154, 165, 186, 0.12) 0%, transparent 55%),
    radial-gradient(circle at 50% 45%, transparent 45%, rgba(5, 6, 9, 0.78) 100%);
}

.fog-grain {
  background-image: url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.8' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.04'/%3E%3C/svg%3E");
}

/* Sefirah Castle translucent glass surfaces (silver rim at rest, crimson on interaction) */
.sefirah-card {
  background: linear-gradient(155deg, rgba(28, 32, 43, 0.62) 0%, rgba(14, 17, 24, 0.74) 100%);
  border: 1px solid rgba(198, 207, 222, 0.13);
  box-shadow:
    0 12px 32px rgba(0, 0, 0, 0.5),
    inset 0 1px 0 rgba(226, 232, 240, 0.11);
  backdrop-filter: blur(18px) saturate(115%);
  -webkit-backdrop-filter: blur(18px) saturate(115%);
  transition: border-color 180ms ease, box-shadow 200ms ease, transform 150ms ease;
}

.sefirah-card-interactive:hover {
  border-color: rgba(200, 30, 43, 0.45);
  box-shadow:
    0 14px 36px rgba(0, 0, 0, 0.58),
    0 0 24px rgba(200, 30, 43, 0.14),
    inset 0 1px 0 rgba(244, 212, 214, 0.18);
}

/* Refined Crimson interactive states (warm parchment ink for WCAG AA+ contrast) */
.crimson-btn {
  background: linear-gradient(145deg, #c92434 0%, #a31624 58%, #7f101c 100%);
  color: #f9f3eb;
  font-weight: 600;
  border: 1px solid rgba(255, 160, 168, 0.32);
  box-shadow:
    0 4px 18px rgba(185, 28, 43, 0.35),
    inset 0 1px 0 rgba(255, 224, 224, 0.25);
}

.crimson-pill {
  background: rgba(18, 21, 30, 0.62);
  border: 1px solid rgba(198, 207, 222, 0.14);
  color: var(--color-ink-silver);
}

.crimson-pill-active {
  background: linear-gradient(145deg, rgba(185, 28, 43, 0.34), rgba(127, 16, 28, 0.48));
  border: 1px solid rgba(230, 57, 70, 0.65);
  color: #f9f3eb;
  font-weight: 600;
  box-shadow: 0 0 18px rgba(217, 38, 56, 0.28), inset 0 1px 0 rgba(255, 200, 204, 0.2);
}

.crimson-input {
  background: rgba(10, 12, 18, 0.72);
  border: 1px solid rgba(198, 207, 222, 0.16);
  color: var(--color-ink-parchment);
}

.crimson-input::placeholder {
  color: var(--color-ink-ash);
}

.crimson-input:focus {
  outline: none;
  border-color: rgba(230, 57, 70, 0.78);
  box-shadow: 0 0 0 3px rgba(217, 38, 56, 0.16), 0 0 16px rgba(217, 38, 56, 0.18);
}
```

- [x] Update `frontend/src/components/GrayFogBackground.tsx`:
  - Render `.fog-base`, `.fog-bank-a`, `.fog-bank-b`, `.fog-vignette`, and `.fog-grain`.
  - Shrink `tsParticles` sizes to `{ min: 1, max: 3 }` (subtle starlight & distant crimson motes instead of large 22px solid circles) with colors `["#cbd5e1", "#94a3b8", "#e63946"]` and soft opacity animation.

### 4.3 Mystical Micro-Interactions & Component Updates
- [x] **Create `frontend/src/components/ui/CrimsonStar.tsx`:**
  - Reusable 4-pointed star SVG matching `frontend/public/icon.svg` (`M256 92 L286 226 L420 256 L286 286 L256 420 L226 286 L92 256 L226 226 Z`), supporting `size`, `pulse`, and `variant="crimson" | "gold" | "dim"`.
  - Use it in `App.tsx` header emblem, `LoginScreen.tsx`, `TodoPanel.tsx` list indicators & empty states, and `CalendarPanel.tsx` status beacon / event items.
- [x] **Add GPU-only keyframes in `frontend/src/index.css` (all disabled under `@media (prefers-reduced-motion: reduce)`):**
  - `star-breathe` (`4.5s ease-in-out infinite`) for active list stars and connected calendar indicators.
  - `crimson-ripple` (`380ms`) on `.crimson-checkbox-checked::after` for satisfying task completion feedback.
  - `mist-emerge` (`240ms`, opacity + `translateY(6px)` + `blur(3px)` → clear) keyed on `parentId ?? "root"` in `TodoPanel.tsx` when drilling into or out of sub-lists.
- [x] **Upgrade progress bars & semantic badges:**
  - In `TodoPanel.tsx`, add a subtle glowing tip on active progress bars and transition the fill to `--color-astral-gold` (`#c8a96e`) when `completion_percent === 100`.
  - In `AccountPanel.tsx`, style `"Profile saved."`, `"Password updated successfully."`, and `"Connected"` badges using `--color-spirit-sage` (`#6ea88b`) instead of red.
  - Add ceremonial hairline dividers (`bg-gradient-to-r from-transparent via-slate-400/25 to-transparent` with a tiny centered `<CrimsonStar />`) in `LoginScreen.tsx` and empty states.
  - Update `DayPicker` styles in `frontend/src/index.css` so selected dates use warm parchment `#f9f3eb` text on deep crimson `#b91c2b`, weekday labels use `--color-ink-silver`, and `.rdp-month_caption` uses `.font-mystic`.

---

## Phase 5: Verification Checklist

- [x] Backend: install updated `requirements.txt`, run `python -m app.migrations` cleanly on SQLite, confirm `/api/health`, auth register/login/logout/password-change (verifying old token is invalidated), todo CRUD (verifying `is_completed` cannot be set on lists), and calendar status/events error handling.
- [x] Frontend: run `npm --prefix frontend run build` (`tsc -b && vite build`) with zero errors and verify generated PWA manifest & service worker in `frontend/dist`.
- [x] Responsive & visual check: verify single-mounted panels across `< 1024px` and `>= 1024px`, URL back-button navigation through nested lists, 44×44px mobile touch targets, no iOS input zoom (`16px` inputs), top/bottom safe-area padding, and `prefers-reduced-motion` compliance.


---

## Phase 6: Lean Code & Library Consolidation Pass

Goal: Strip remaining dead code, reduce bundle bloat, and replace hand-rolled utilities with established packages or native platform APIs.

### 6.1 Backend Trimming & Built-in Simplifications
- [x] **Remove unused `python-dotenv` from `backend/requirements.txt`:**
  - `pydantic-settings` reads `.env` natively via `SettingsConfigDict(env_file=...)`; `python-dotenv` has zero imports in `backend/`.
- [x] **Deduplicate secret resolution & remove 8 unused module constants in `backend/app/config.py`:**
  - Delete unused constants `CORS_ORIGINS`, `SESSION_COOKIE_NAME`, `SESSION_MAX_AGE_SECONDS`, `GOOGLE_CREDENTIALS_FILE`, `GOOGLE_REDIRECT_URI`, `FRONTEND_URL`, `FRONTEND_DIST_DIR`, and `AUTO_MIGRATE` (keep `DATABASE_URL` only if needed by `database.py`/`migrations.py`/`alembic/env.py`, or switch those to `settings.database_url`).
  - Merge `init_runtime_secrets()` and `get_session_secret()` into a single clean helper (e.g., `get_session_secret(persist_if_missing: bool = False)`).
- [x] **Cache serializers & lazy-compute `DUMMY_PASSWORD_HASH` in `backend/app/auth.py`:**
  - Cache `_get_session_serializer()`, `_get_oauth_serializer()`, and `_get_fernet()` with `@functools.lru_cache(maxsize=1)` (clearing/initializing once after `init_runtime_secrets()` on startup) instead of re-hashing SHA-256 and constructing `Fernet` / `URLSafeTimedSerializer` on every request.
  - Lazy-compute `get_dummy_password_hash()` via `@functools.lru_cache(maxsize=1)` (or a static precomputed Argon2id hash string) so module imports don't run Argon2 synchronously.
- [x] **Use Pydantic v2 built-in string stripping & datetime types (`backend/app/schemas.py`, `backend/app/routers/todos.py`):**
  - Set `model_config = ConfigDict(str_strip_whitespace=True)` on request schemas (`TodoNodeCreate`, `TodoNodeUpdate`, `AuthRegisterRequest`, `AccountProfileUpdate`, `CalendarEventPayload`, `CalendarEventUpdate`).
  - Delete manual `_clean_display_name` validators in `schemas.py` and redundant `title.strip()` / blank-check `HTTPException(422)` blocks in `routers/todos.py` (`min_length=1` now rejects whitespace-only strings automatically).
  - Simplify `_validate_calendar_bound` using Pydantic's `AwareDatetime` / stdlib `date.fromisoformat` and Python 3.11+ native `"Z"` support in `datetime.fromisoformat`.
- [x] **Use `weakref.WeakValueDictionary` for per-user OAuth refresh locks (`backend/app/google_calendar.py`):**
  - Replace the unbounded `_user_refresh_locks: dict[int, threading.Lock]` with a `WeakValueDictionary` (or bounded LRU cache) so locks for inactive/deleted users don't leak memory.
- [x] **Delete duplicate `serialize_fresh_node()` & simplify deletes (`backend/app/services/todo_service.py`, `backend/app/routers/todos.py`):**
  - Remove `serialize_fresh_node(node)` and call `serialize_node(node, {}, {})` directly.
  - Rely on the database's `ON DELETE CASCADE` foreign key on `TodoNode.parent_id` (verified with `PRAGMA foreign_keys=ON` on SQLite and PostgreSQL) so `DELETE /api/todos/{node_id}` deletes the target node without loading the entire user tree into Python (remove `collect_subtree_ids` if unused after verifying cascade behavior on SQLite).

### 6.2 Frontend Trimming & Library Adoption
- [x] **Remove `@tsparticles/*` (3 packages) and replace with lightweight pure-CSS starlight motes:**
  - Uninstall `@tsparticles/engine`, `@tsparticles/react`, and `@tsparticles/slim` from `frontend/package.json`.
  - In `frontend/src/components/GrayFogBackground.tsx`, replace `<Particles />` with ~18 lightweight GPU-composited pure-CSS motes (tiny `1–3px` silver/crimson dots with gentle drift/twinkle animations, disabled under `prefers-reduced-motion`). Target a significant reduction from the current `557 KB` main JS bundle.
  - Reuse `useMediaQuery` inside `GrayFogBackground.tsx` instead of duplicating `window.matchMedia` and `resize` listeners (and simplify `frontend/src/hooks/useMediaQuery.ts` using React's `useSyncExternalStore`).
- [x] **Replace hand-rolled `useUrlNavigation.ts` (101 lines) with `wouter` (fixes StrictMode double-`pushState` bug):**
  - Install `wouter` (`~2 KB`) and replace `frontend/src/hooks/useUrlNavigation.ts` (which currently calls `window.history.pushState` inside a `setState` updater—causing duplicate history entries under React 19 StrictMode).
  - Keep clean URL query/path navigation for `tab` (`lists` / `calendar` / `account`) and `listId` so mobile Back button navigates up the list hierarchy cleanly.
- [x] **Replace hand-rolled `ConfirmDialog` div with native `<dialog>` (or `@radix-ui/react-alert-dialog`):**
  - Refactor `frontend/src/components/ui/ConfirmDialog.tsx` to use the native HTML `<dialog>` element with `.showModal()` / `.close()` and styled `::backdrop` (giving built-in focus trapping, Escape handling, top-layer stacking, and scroll isolation with less code) — OR adopt `@radix-ui/react-alert-dialog`.
- [x] **Replace custom toast in `App.tsx` & repetitive transient notices with `sonner`:**
  - Install `sonner`, mount `<Toaster />` once in `App.tsx` styled to match the Sefirah Castle dark theme (`sefirah-card` aesthetic, spirit-sage success, crimson-flare errors), and replace the custom `toast` state in `App.tsx` plus transient success/error notices in account cards (`ProfileCard`, `SecurityCard`, `DangerZoneCard`) and `TodoPanel` 404 recovery.
- [x] **Use `@tanstack/react-query` consistently across Auth & Account components:**
  - Refactor `authApi.me()` in `App.tsx` to `useQuery`, and convert manual `useState(saving/error)` + `try/catch/finally` mutations in `LoginScreen.tsx`, `ProfileCard.tsx`, `SecurityCard.tsx`, and `DangerZoneCard.tsx` to `useMutation`.
- [x] **Consolidate `api.ts` error handling:**
  - Extract a shared `assertOk(response, fallbackMessage)` helper in `frontend/src/api.ts` used by both `request()` and `accountApi.downloadExport()`.
- [x] **Use Tailwind v4 `@theme` utilities instead of hardcoded hex codes & drop dead CSS:**
  - Replace hardcoded hex arbitrary classes (`text-[#ece7dc]`, `text-[#b6bfce]`, `text-[#7d8699]`, `text-[#e63946]`, `text-[#c8a96e]`, `text-[#6ea88b]`, etc.) across `frontend/src/**/*.tsx` with the generated `@theme` utilities (`text-ink-parchment`, `text-ink-silver`, `text-ink-ash`, `text-crimson-flare`, `text-astral-gold`, `text-spirit-sage`, etc.).
  - Remove the unused `.crimson-card` and `.crimson-card-interactive` aliases from `frontend/src/index.css` and remove the redundant `crimson-card` class from `ConfirmDialog.tsx`.

### 6.3 Phase 6 Verification
- [x] Backend: install updated `requirements.txt`, run `python -m app.migrations`, and verify auth login/register/password-change, Pydantic whitespace rejection (`"   "` -> `422`), calendar event validation, and cascading nested list deletion on SQLite.
- [x] Frontend: run `npm --prefix frontend run build` (`tsc -b && vite build`) with zero errors, verify the main JS chunk in `frontend/dist/assets/` is substantially smaller than `557 KB`, and verify `wouter` back-button navigation, `<dialog>` focus/Escape behavior, and `sonner` toasts.


---

## Phase 7: Final Bug Fix & Polish

- [x] **Fix password whitespace stripping mismatch in `backend/app/schemas.py`:**
  - Remove `model_config = ConfigDict(str_strip_whitespace=True)` from `AuthRegisterRequest` so `password` is never silently trimmed during registration (matching `AuthLoginRequest` and `AccountPasswordChange`).
  - Use `Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]` on `display_name` and `Annotated[Optional[str], StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]` on `timezone` (and strip `invite_code` or keep `verify_invite_code` stripping it) while leaving `password` untouched.
- [x] **Fix `<dialog>` padding backdrop-click false positive in `frontend/src/components/ui/ConfirmDialog.tsx`:**
  - Set `p-0` on `<dialog>` and wrap its inner contents in `<div className="p-5">` so `e.target === dialogRef.current` only fires when clicking the backdrop outside the card, not on the 20px inner padding.
- [x] **Skip duplicate `wouter` history entries in `frontend/src/App.tsx`:**
  - In `navigateParams`, return early without calling `setLocation(...)` if `targetTab === current.tab && targetListId === current.listId`.
- [x] **Verify:**
  - Backend: confirm registering + logging in with a password containing a leading/trailing space succeeds, and whitespace-only `display_name` (`"   "`) still returns `422`.
  - Frontend: run `npm --prefix frontend run build` with zero errors.


---

## Phase 8: Session Hardening, BiDi Polish & Auth Test Coverage

### 8.1 Backend Session Security & Validation
- [x] **Add `get_current_session` dependency (`backend/app/auth.py`, `backend/app/routers/account.py`):**
  - Mirror `get_optional_session` with a `get_current_session` dependency returning `tuple[User, SessionInfo]` (raising the same `401` with `X-App-Auth-Required: 1` when unauthenticated).
  - Use `get_current_session` in `POST /api/account/password` instead of manually decoding the session cookie a second time.
  - Tighten `decode_session_token` integer checks to `type(payload.get("uid")) is int and type(payload.get("tv")) is int` (so booleans are not accepted as ints).
- [x] **Add "Sign out all devices" endpoint (`backend/app/routers/account.py`, `frontend/src/api.ts`, `frontend/src/components/account/SecurityCard.tsx`):**
  - Add `POST /api/account/logout-all` (`204 No Content`) that increments `current_user.token_version += 1`, commits, clears the current session cookie, and sets `Cache-Control: no-store`.
  - Expose a "Sign Out All Devices" button in `SecurityCard` (with `ConfirmDialog` confirmation) so users have a quick way to revoke lost/stolen 90-day persistent sessions without changing their password.
- [x] **Add cross-field session TTL validation in `backend/app/config.py`:**
  - Add a `@model_validator(mode="after")` on `Settings` ensuring `session_ephemeral_max_age_seconds <= session_max_age_seconds` and `session_renew_after_seconds < session_max_age_seconds`.
- [x] **Add `.gitattributes` at repository root (`endeavor-app/.gitattributes`):**
  - Set `* text=auto eol=lf` to eliminate CRLF/LF drift warnings across Windows and Linux/Docker builds.
- [x] **Add focused backend auth/session test suite (`backend/tests/test_auth_sessions.py`):**
  - Add `pytest` (and `httpx` if needed for FastAPI `TestClient`) to a dev requirements file or verify in `.venv`, and test against an in-memory SQLite DB:
    1. `remember_me=True` sets persistent cookie (`Max-Age` / `Expires`), `remember_me=False` sets session cookie and expires server-side after `session_ephemeral_max_age_seconds`.
    2. Sliding renewal on `GET /api/auth/me` reissues the cookie once older than `session_renew_after_seconds` (and never renews `remember_me=False` cookies).
    3. `POST /api/account/password` and `POST /api/account/logout-all` increment `token_version` and immediately reject previously issued tokens.
    4. `Cache-Control: no-store` is present on `/api/auth/me`, `/api/auth/login`, `/api/auth/register`, and `/api/auth/logout`.
    5. Passwords with leading/trailing spaces register and log in identically, while whitespace-only `display_name` returns `422`.

### 8.2 Frontend Session Reliability & BiDi Polish
- [x] **Enable sliding session renewal for long-lived PWA sessions (`frontend/src/App.tsx`):**
  - On `authQuery` (`["auth", "me"]`), set `staleTime: 60 * 60 * 1000` (1 hour), `refetchOnWindowFocus: true`, and `refetchOnReconnect: true` so installed mobile PWAs and pinned tabs periodically hit `/api/auth/me` and renew the 90-day cookie without requiring full page reloads.
- [x] **Cancel in-flight non-auth queries on logout / 401 (`frontend/src/App.tsx`):**
  - Inside `clearNonAuthQueries()`, call `void queryClient.cancelQueries({ predicate })` immediately before `queryClient.removeQueries({ predicate })` so slow in-flight requests from a signed-out user cannot repopulate the cache after logout/account switch.
- [x] **Prevent initial-load checkbox ripple flash on `LoginScreen.tsx`:**
  - Because `rememberMe` defaults to `true`, `.crimson-checkbox-checked::after` fires `crimson-ripple` on mount. Avoid running the ripple animation on initial render (e.g., use a dedicated `crimson-checkbox-checked-static` class or only apply the ripple class after user interaction).
- [x] **Fix Unicode surrogate-pair slicing for avatar initial (`frontend/src/components/AccountPanel.tsx`):**
  - Replace `user.display_name.slice(0, 1).toUpperCase()` with `Array.from(user.display_name.trim())[0]?.toUpperCase() ?? "?"` so emoji/surrogate-pair display names don't render a broken character.
- [x] **Refine compact row BiDi alignment (`frontend/src/components/todos/TodoTaskRow.tsx`, `frontend/src/components/todos/TodoListCard.tsx`, `frontend/src/components/calendar/CalendarEventCard.tsx`):**
  - Keep `dir="auto"` (for accurate Hebrew/mixed-text BiDi ordering and punctuation) on single-line titles, and ensure inputs, textareas, and multi-line descriptions keep `.bidi-text` (`text-align: start`), while keeping compact single-line task/list/event rows aligned cleanly next to their left-side checkboxes/icons (`text-left` with `dir="auto"`) so short Hebrew items do not detach across wide cards.

### 8.3 Phase 8 Verification
- [x] Backend: run `pytest backend/tests/test_auth_sessions.py` and confirm all tests pass cleanly.
- [x] Frontend: run `npm --prefix frontend run build` (`tsc -b && vite build`) with zero TypeScript or Vite errors.


---

## Phase 9: Journal Feature ("Diary Above the Fog" — Token Broker + Direct Drive + IndexedDB Vault)

> **Core Principle:** Users' own resources hold their journal data. Zero journal text is ever stored in Neon PostgreSQL or passed through/logged by the FastAPI/Render backend.

### 9.1 Backend Google Drive OAuth & Token Broker
- [x] **Reuse existing `oauthtoken` table (zero new DB tables / migrations needed):**
  - Store each user's Google Drive refresh token Fernet-encrypted under `provider = "google_drive"`, strictly scoped to `https://www.googleapis.com/auth/drive.file` (independent from `google_calendar`).
- [x] **Configuration (`backend/app/config.py`, `backend/.env.example`, `SETUP_GOOGLE.md`):**
  - Add optional `google_drive_redirect_uri: Optional[str] = None` to `Settings`. When unset but `google_redirect_uri` is set, automatically derive `https://<same-origin>/api/journal/auth/callback`.
  - Document enabling **Google Drive API** and registering `https://<your-domain>/api/journal/auth/callback` in Google Cloud Console in `SETUP_GOOGLE.md`.
- [x] **Drive OAuth service (`backend/app/google_drive.py`):**
  - Mirror `google_calendar.py`'s clean architecture: injected `Session`, per-user `threading.Lock` on token refresh to avoid race conditions, `InstalledAppFlow` timeout guard for local desktop dev, and PKCE web OAuth flow (`endeavor_drive_oauth_state` or provider-tagged signed state cookie bound to `user_id`).
  - Add `disconnect_drive(session, user_id)` with best-effort token revocation and call it inside `DELETE /api/account` (`backend/app/routers/account.py`) alongside `disconnect_calendar`.
  - Register centralized exception handlers in `backend/app/main.py` for Drive not-configured / not-authenticated errors (ensuring `401` responses **never** include `X-App-Auth-Required: 1`).
- [x] **Journal auth & token router (`backend/app/routers/journal.py`, `backend/app/schemas.py`):**
  - Register under `/api/journal` (all endpoints set `Cache-Control: no-store` and use `Depends(get_current_user)` except OAuth callback using `Depends(get_optional_user)` with clean frontend error redirects):
    - `GET /api/journal/status` -> `{ configured, authenticated, auth_mode, auth_start_url, account_email, message }`
    - `POST /api/journal/auth` -> local desktop OAuth flow
    - `GET /api/journal/auth/start` & `GET /api/journal/auth/callback` -> cloud web OAuth redirect back to `/?tab=journal&journal=connected` (or `journal_error=<code>` — never raw exception text)
    - `DELETE /api/journal/auth` -> disconnect & revoke Drive token
    - `POST /api/journal/token` (rate-limited via `slowapi`) -> decrypts `google_drive` token, refreshes if expired, and returns ONLY `{ access_token, expires_in, account_email }`. Returns `401` (without `X-App-Auth-Required: 1`) if unconnected or revoked.

### 9.2 Frontend IndexedDB Vault, Offline Outbox & Direct Phone-to-Drive Client
- [x] **In-memory-only Drive token handling (`frontend/src/lib/googleDriveJournal.ts`, `frontend/src/api.ts`):**
  - Keep `access_token` strictly in JS memory (RAM) with expiry tracking—**never** write it to `localStorage`, `sessionStorage`, or IndexedDB. Clear it immediately on logout and `AUTH_REQUIRED_EVENT`.
- [x] **On-device IndexedDB vault & offline outbox (`frontend/src/lib/journalDb.ts`):**
  - Use a minimal package (e.g., `idb-keyval`) or clean IndexedDB wrapper, strictly namespaced by `user.id` + `YYYY-MM-DD` so multiple accounts on one device never share drafts.
  - Store `{ date, title, content, updatedAt, driveFileId?, driveModifiedTime?, dirty: boolean }` locally so reading cached entries and writing/appending/editing is 0ms instant (works offline, works while Render sleeps, and lets non-Google users journal immediately on-device).
  - Queue unsynced edits across multiple days safely—never discard local drafts on page reload, network drop, or 7-day OAuth expiry.
- [x] **Direct Phone ↔ Google Drive REST client (`frontend/src/lib/googleDriveJournal.ts`):**
  - Call Google Drive REST v3 (`https://www.googleapis.com/drive/v3/files` & `https://www.googleapis.com/upload/drive/v3/files`) directly from the browser over HTTPS/CORS with `Authorization: Bearer <access_token>`.
  - Find or create the `Endeavor Journal` folder tagged with `appProperties: { endeavor_role: "journal_root" }` (so renaming/moving the folder in Drive still works; re-resolve if 404).
  - Store one UTF-8 Markdown file per day (`YYYY-MM-DD.md`) with clean YAML frontmatter (`date`, `title`) + body, and Drive `appProperties` (`endeavor_date`, `endeavor_title`) so listing all dates/titles requires **1 single Drive `files.list` call**.
  - On Drive `401`, refresh the in-memory token once via `POST /api/journal/token`; if that fails with `401`, keep all local drafts untouched and surface the inline 1-tap **Reconnect Google Drive** banner inside Journal.
  - Explicit **Sync to Drive** flow: uploads all `dirty` local entries to Drive, pulls remote metadata/entries without overwriting unsynced local drafts, and updates sync status cleanly.

### 9.3 Journal UI, Navigation & Account Integrations
- [x] **Navigation & URL State (`frontend/src/App.tsx`, `frontend/src/components/account/IntegrationsCard.tsx`):**
  - Expand mobile bottom nav to 4 tabs (`Lists` | `Calendar` | `Journal` | `Account`, 44px+ touch targets) and add a `Journal` pill in the desktop header (`Split | Lists | Calendar | Journal | Account`).
  - Support `?tab=journal` in `parseNavParams`, handle `?journal=connected` / `?journal_error=...` toasts, and clear in-memory Drive tokens on logout/401.
  - Add **Google Drive (Journal)** connect/disconnect card in `Account -> Integrations` alongside Google Calendar.
- [x] **Journal Panel (`frontend/src/components/JournalPanel.tsx` + focused subcomponents under `frontend/src/components/journal/`):**
  - **Minimal V1 (NO Mood strip).**
  - **Date Navigation & Archive:** `< Prev` | clickable date opening a compact `react-day-picker` popover marking dates with entries (Astral Gold indicators) | `Next >` | `Today` + an **Archive** view with instant search across local/synced entries.
  - **Three Writing Modes — `Append` | `Edit` | `Rewrite`:**
    - **Append (default quick mode):** Displays the day's existing entry above and a quick bottom composer box. Tapping **Append** adds a timestamped Markdown section (`### HH:MM\n<text>`) to that day's entry in IndexedDB immediately.
    - **Edit:** Opens the full day's title & Markdown body in an auto-growing textarea to modify existing text in place.
    - **Rewrite:** Prompts via `ConfirmDialog` before clearing the body to start a fresh version safely.
  - **Write / Preview Toggle:** Toggle between raw Markdown editing and rendered Markdown preview using `react-markdown` (**strictly NO raw HTML rendering — no `rehype-raw`, no `dangerouslySetInnerHTML`**), styled for Gray Fog / Parchment / Astral Gold headings.
  - **Sync & Onboarding Controls:** Status pill (`On device` / `Pending sync (N)` / `Synced to Drive` in Spirit Sage), explicit **Sync to Drive** button, inline 1-tap **Connect / Reconnect Google Drive** banner (preserving unsynced drafts), and 1-click **Download `.md`** export.
  - **Full Hebrew + English BiDi Support:** Apply `dir="auto"`, `.bidi-text`, and `<bdi>` on journal titles, composer/edit textareas, rendered Markdown paragraphs/headings/list items, and archive snippets.

### 9.4 Phase 9 Verification & Doc Sync
- [x] Backend: add `backend/tests/test_journal_auth.py` verifying `/api/journal/status`, `/api/journal/token` (`Cache-Control: no-store`, `401` without `X-App-Auth-Required`, token refresh, rate limit), disconnect, account deletion revocation, and multi-tenant isolation; run `pytest` and confirm all tests pass.
- [x] Frontend: run `npm --prefix frontend run build` (`tsc -b && vite build`) with zero errors, and verify offline IndexedDB `Append`/`Edit`/`Rewrite`, `Write`/`Preview` toggle (no raw HTML execution), Hebrew + English BiDi rendering, and `.md` download.
- [x] Update `AGENTS.md` (and `VISION.md` if anything changed during implementation) per Rule #7.


---

## Phase 10: Per-User Journal Styles, Rich Markdown & Reading UX

> **Goal:** Let every user choose their own Journal style (`Default (Clean)` + 4 LOTM themes) with instant local load + cross-device sync, zero duplicated Journal logic, and complete rich `.md` Markdown rendering across every style.

### 10.1 Backend Per-User Journal Preferences (`User.journal_prefs`)
- [x] **Database & Migration (`backend/app/models.py`, `backend/alembic/versions/0005_user_journal_prefs.py`):**
  - Add nullable `journal_prefs: Optional[str] = Field(default=None, sa_column=Column(Text, nullable=True))` on `User` storing compact JSON (`{"theme":"default","mode":"light","font":"sans","size":"md"}`), strictly preference metadata only (zero diary text).
  - Create Alembic migration `0005_user_journal_prefs.py` (batch-safe for SQLite and PostgreSQL).
- [x] **Schemas & API (`backend/app/schemas.py`, `backend/app/routers/account.py`):**
  - Define strict Pydantic `JournalPreferences` (`theme: Literal["default", "roselle", "sefirah", "quill", "nighthawk"] = "default"`, `mode: Literal["light", "dark"] = "light"`, `font: Literal["sans", "serif"] = "sans"`, `size: Literal["sm", "md", "lg"] = "md"`) and `JournalPreferencesUpdate` (all fields optional).
  - Include resolved `journal_prefs: JournalPreferences` in `UserRead` (so `GET /api/auth/me` hydrates preferences automatically with no extra round-trip).
  - Add `PATCH /api/account/preferences` (`Depends(get_current_user)`, `Cache-Control: no-store`) returning updated `UserRead` (or `JournalPreferences`).

### 10.2 Frontend Preference Store, Unified Appearance Picker & 5 Lazy-Loaded Shells
- [x] **Hybrid Preference Hook (`frontend/src/hooks/useJournalPreferences.ts`, `frontend/src/api.ts`, `frontend/src/types.ts`):**
  - Read `localStorage` (`endeavor:journal_prefs:${userId}`) synchronously on mount for zero theme flash and full offline support; hydrate/reconcile from `user.journal_prefs` (`["auth", "me"]`).
  - Optimistically apply changes immediately (UI + `localStorage` + TanStack Query cache) and persist via `PATCH /api/account/preferences` in the background.
  - Default new users to `{ theme: "default", mode: "light", font: "sans", size: "md" }`.
- [x] **Unified `Aa / Style` Appearance Sheet (`frontend/src/components/journal/JournalAppearanceSheet.tsx`):**
  - Single header button (`Aa / Style`) opening a bottom sheet on mobile / popover on desktop:
    - 5 visual mini-preview swatch cards (`Default (Clean)`, `Roselle's Diary`, `Sefirah Castle`, `0-08: Real Notebook`, `Nighthawk Cabinet`) with instant live preview on tap.
    - Light / Dark toggle (hidden/disabled for `sefirah`, which is always dark), Font (`Sans` / `Serif`), and Size (`Small` / `Medium` / `Large`).
- [x] **Shared Journal Engine + 5 Lazy-Loaded Theme Shells (`frontend/src/components/journal/themes/`):**
  - Keep **one** shared data/state engine (`JournalPanel.tsx`, `journalDb.ts`, `googleDriveJournal.ts`, `JournalSyncBanner.tsx`, `JournalMarkdownPreview.tsx`) — never duplicate Drive/IndexedDB/composer logic across themes.
  - Drive shared colors & Markdown styling via semantic CSS custom properties (`[data-journal-theme][data-journal-mode]`) with explicit base ink `color` on every shell and `.md-prose` container (preventing body text inheritance bugs).
  - Implement 5 `React.lazy` theme shells with plain-English dates (**no Roman numerals**), **Day Page / Scroll All / Cards (Tarot Deck)** views, **Focus Mode**, bookmark pinning, and Hebrew/English BiDi:
    1. `DefaultShell`: Unthemed, low-glare Soft Light (`#f7f7f5` / `#20242a`) & Soft Dark (`#171a21` / `#dce2ec`), clean sans hierarchy, simple day pill strip.
    2. `RoselleShell`: Dedicated background layer warped with SVG `<feTurbulence>` + `<feDisplacementMap>` for organic ragged goatskin edges (keeping text sharp), rawhide spine lacing, wax seal CTA, silk bookmark ribbon, Daylight / Candlelight modes.
    3. `SefirahShell`: Live interactive `<canvas>` gray fog & clickable glowing crimson/gold prayer stars with ripple waves (respecting `prefers-reduced-motion`), obsidian-bronze altar.
    4. `QuillNotebookShell`: Open 2-page hardcover spread on desktop (left Index page + right writing page), mathematically baseline-locked lined paper (`line-height === background-size`, `background-attachment: local`), Cream / Dark Paper modes.
    5. `NighthawkShell`: Brushed metal filing drawer with pullable overlapping manila folder tabs, typed report sheet, angled rubber sync stamp, and red-string detective Corkboard archive (Day / Noir Slate modes).

### 10.3 Rich `.md` Markdown Support & Mobile Formatting Toolbar
- [x] **Rich Markdown Pipeline (`frontend/src/components/journal/JournalMarkdownPreview.tsx`):**
  - Upgrade `react-markdown` pipeline with `remark-gfm`, `remark-math`, `rehype-katex` (importing `katex/dist/katex.min.css`), `remark-frontmatter` (rendered as a compact metadata card when YAML frontmatter is present), `rehype-highlight` (with light/dark token contrast matched to each theme's code block background), and `rehype-slug` (enabling `#anchor` links and clickable `[[TOC]]` / `[[*TOC*]]` Table of Contents).
  - Support nested unordered/ordered/mixed lists (numeric/alpha, **no Roman numerals**), nested task checklists, aligned horizontally scrollable tables, multi-paragraph & nested blockquotes, footnotes (`[^1]` with `↩` return links), definition lists (`Term` / `: Definition`), images with alt/fallback, escaped characters, long unbroken token wrapping, full Unicode/Hebrew/English BiDi (`dir="auto"`, `.bidi-text`), and **safe** collapsible `<details><summary>` disclosures (**strictly NO `rehype-raw` or arbitrary raw HTML execution**).
- [x] **Compact Mobile Markdown Formatting Toolbar (`frontend/src/components/journal/JournalMarkdownToolbar.tsx`):**
  - 1-tap snippet buttons (`H2`, `B`, `I`, `S`, `Quote`, `List`, `Task`, `Code`) inserting/wrapping around the current composer selection cleanly on mobile and desktop.

### 10.4 Phase 10 Verification & Future Polish
- [x] Backend: add unit tests in `backend/tests/test_journal_prefs.py` covering default prefs on `/api/auth/me`, `PATCH /api/account/preferences` persistence, invalid enum rejection (`422`), and migration `0005`; run `pytest`.
- [x] Frontend: run `npm --prefix frontend run build` (`tsc -b && vite build`) with zero errors; verify all 5 themes (Light & Dark where applicable), instant live switching, offline persistence, Focus Mode, Day / Scroll All / Cards views, and every construct in the Markdown Feature Lab fixture.
- [x] Update `AGENTS.md` and `VISION.md` per Rule #7.

### 10.5 On-Demand Theme Chunk Caching (Only Active Style on Device)
- [x] **Exclude optional LOTM theme chunks from PWA precache (`frontend/vite.config.ts`):**
  - Name the 4 optional LOTM theme shells with a `journal-theme-<name>` prefix via Rollup `manualChunks` (`RoselleShell` -> `journal-theme-roselle`, `SefirahShell` -> `journal-theme-sefirah`, `QuillNotebookShell` -> `journal-theme-quill`, `NighthawkShell` -> `journal-theme-nighthawk`), keeping `DefaultShell` precached for guaranteed offline availability.
  - Add `globIgnores: ["**/journal-theme-*.{js,css}"]` to Workbox so unused styles are never pre-downloaded onto users' phones.
  - Add a Workbox `runtimeCaching` `CacheFirst` rule (`cacheName: "endeavor-journal-themes"`) for `/\/assets\/journal-theme-.*\.(?:js|css)$/` so whichever optional style a user selects is fetched once on demand and cached for offline use.
- [x] **Evict previous unused theme chunks & handle offline switch gracefully (`frontend/src/hooks/useJournalPreferences.ts`, `frontend/src/components/JournalPanel.tsx`):**
  - When the user switches themes, best-effort prune stale `journal-theme-*` entries from the `endeavor-journal-themes` Cache Storage that do not match the newly selected theme so only the active style stays cached on the phone.
  - Wrap the lazy `<ThemeShell />` in a lightweight error boundary that catches offline dynamic-import failures, shows a friendly Sonner toast (*"Connect to the internet once to load this style."*), and falls back cleanly to `DefaultShell` instead of crashing.

---

## Phase 11: Journal Sync Hardening, OAuth Deduplication & Bundle Optimization

> **Goal:** Eliminate data-loss/conflict races in Drive sync & autosave, fix React 19 `setState` purity and shared Google OAuth revocation bugs, slash the 631 KB Markdown/KaTeX precache payload, and deduplicate the backend OAuth broker and frontend theme shells.

### 11.1 Data Integrity, Sync Safety & React 19 Purity
- [x] **Prevent clobbering in-flight local edits during Drive sync (`frontend/src/lib/googleDriveJournal.ts`):**
  - After `await uploadEntryToDrive(userId, entryToUpload)` resolves, re-read `getLocalEntry(userId, local.date)` before writing back to IndexedDB.
  - Only set `dirty: false` if `latest?.updatedAt === local.updatedAt`; if the user kept typing while the upload was in flight, preserve `latest.title`, `latest.content`, `latest.updatedAt`, and `dirty: true` while attaching `driveFileId` and `driveModifiedTime`.
- [x] **Add remote conflict detection before overwriting Drive files (`frontend/src/lib/googleDriveJournal.ts`):**
  - Before `PATCH`ing a dirty entry when `remoteMatch` exists, check whether `local.driveModifiedTime && remoteMatch.modifiedTime > local.driveModifiedTime` (or `!local.driveFileId && remoteMatch` with non-empty remote content).
  - On conflict, download the remote entry and preserve both versions (e.g., append a clearly marked conflict section or save a conflict copy without silently overwriting the newer remote edits) and surface a clear toast notice so the user never loses multi-device work.
- [x] **Fix premature debounce flush in `frontend/src/components/JournalPanel.tsx`:**
  - Store `entriesByDate` in a ref (`entriesByDateRef`) so `persistEntry` depends only on `[userId]` (not `[entriesByDate, userId]`), preventing the unmount flush `useEffect` from firing on every save/state change.
  - Track `justSaved` and `justSynced` timeouts in refs and clear them before rescheduling and on unmount.
  - Refresh `todayDate` on `visibilitychange` / window focus so long-lived PWA sessions roll over cleanly past midnight.
- [x] **Remove side effects from `setState` updater in `frontend/src/hooks/useJournalPreferences.ts`:**
  - Track current `prefs` in a `prefsRef` and compute `next` *outside* `setPrefs(...)`.
  - Perform `writeLocalPrefs`, `pruneUnusedThemeCache`, `queryClient.setQueryData`, `pendingWritesRef`, and `accountApi.updatePreferences(patch)` directly inside `updatePrefs` (never inside a `setPrefs(prev => ...)` updater) so React 19 StrictMode does not fire duplicate `PATCH` requests or render-phase warnings.
- [x] **Purge local IndexedDB journal entries on account deletion (`frontend/src/lib/journalDb.ts`, `frontend/src/components/account/DangerZoneCard.tsx`):**
  - Add `clearUserJournalData(userId: number)` in `journalDb.ts` (deleting all entries + cached folder ID for `userId`) and call it when `deleteAccount` succeeds so deleted accounts do not leave plaintext diary data in browser storage.
- [x] **Security & privacy hardening in `frontend/src/lib/googleDriveJournal.ts` & `frontend/src/components/journal/JournalMarkdownPreview.tsx`:**
  - Validate cached `folderId` matches `/^[a-zA-Z0-9_-]+$/` before interpolating into Google Drive `q` queries (falling back to folder search if invalid).
  - Use `crypto.randomUUID()` (with fallback) for the multipart upload boundary in `uploadEntryToDrive`.
  - Add `referrerPolicy="no-referrer"` to `<img />` in `SafeMarkdownImage` so external image URLs do not leak the app URL.

### 11.2 Backend Shared OAuth Broker & Revocation Fix
- [x] **Fix shared-client Google OAuth revocation bug (`backend/app/google_calendar.py`, `backend/app/google_drive.py`, `backend/app/services/google_oauth.py`):**
  - Because Google Calendar and Google Drive share one app-level OAuth `client_id`, calling `https://oauth2.googleapis.com/revoke` when disconnecting Drive can silently revoke the user's Calendar grant too (and vice versa).
  - Extract a shared `backend/app/services/google_oauth.py` module consolidating `_UserLock`, token lookup/save/disconnect, locked refresh, web OAuth flow, and status helpers used by both `google_calendar.py` and `google_drive.py`.
  - Inside `disconnect`, delete the target provider's `OAuthToken` row first and **only** call `https://oauth2.googleapis.com/revoke` when **no other Google `OAuthToken` rows remain for that `user_id`** (e.g., disconnecting the last Google integration or deleting the account).
- [x] **Minor backend polish & tests:**
  - Include `journal_prefs` in `GET /api/account/export` (`backend/app/routers/account.py`).
  - Generalize `_handle_google_http_error` log/detail message in `backend/app/main.py` from `"Google Calendar API ..."` to `"Google API ..."`.
  - Add `path_separator = os` to `backend/alembic.ini` to eliminate Alembic deprecation warnings in `pytest`.
  - Add a pytest test in `backend/tests/test_journal_auth.py` verifying that disconnecting Drive while Calendar is connected deletes only the Drive row and does **not** call `/revoke`, whereas disconnecting when it is the sole remaining Google token (or deleting the account) **does** call `/revoke`.

### 11.3 Bundle Size Reduction, Lazy Markdown Preview & Theme Shell Deduplication
- [x] **Slash the 631 KB Markdown/Highlight/KaTeX chunk & exclude from upfront PWA precache (`frontend/src/components/journal/JournalMarkdownPreview.tsx`, `frontend/vite.config.ts`):**
  - Restrict `rehype-highlight` (`lowlight`) to `common` languages (or a curated ~15-language set) instead of bundling all ~190 highlight.js languages.
  - Lazy-load `JournalMarkdownPreview` via `React.lazy` (with a lightweight loading placeholder) so users in Write mode or outside Journal do not download Markdown/KaTeX/Highlight JS upfront.
  - Give the lazy Markdown preview chunk a dedicated prefix (e.g., `journal-markdown-preview`) and exclude both `**/journal-markdown-preview-*.{js,css}` and `**/KaTeX_*.{woff,woff2,ttf}` from Workbox `globPatterns` via `globIgnores`, caching them on demand with `CacheFirst` `runtimeCaching` instead.
- [x] **Deduplicate shared UI across the 5 theme shells & consolidate frontmatter parsing:**
  - Extract shared functional subcomponents (`JournalDayStrip`, `JournalEditorPane`, `JournalStreamList`) driven by lightweight theme class/slot configs so `DefaultShell`, `RoselleShell`, `SefirahShell`, `QuillNotebookShell`, and `NighthawkShell` shed ~2,500+ lines of copy-pasted JSX while preserving every theme's distinct visual identity and lazy-loaded chunks.
  - Consolidate the duplicate YAML frontmatter parsing between `journalDb.ts` and `JournalMarkdownPreview.tsx` into one shared helper (and remove redundant `remark-frontmatter` if no longer needed).
- [x] **Untrack TypeScript buildinfo cache:**
  - Add `*.tsbuildinfo` to `.gitignore` and remove `frontend/tsconfig.app.tsbuildinfo` from git tracking (`git rm --cached frontend/tsconfig.app.tsbuildinfo`).

### 11.4 Phase 11 Verification
- [x] Backend: run `pytest -v` (all existing + new shared-client revoke tests pass, zero Alembic `path_separator` warnings).
- [x] Frontend: run `npm --prefix frontend run build` (`tsc -b && vite build`) with zero errors; report the new chunk sizes in `frontend/dist/assets/` (comparing against the previous `630.8 KB` `JournalMarkdownToolbar` chunk) and verify Workbox precache manifest no longer includes KaTeX fonts or the lazy preview chunk.

---

## Phase 12: Task Ergonomics, Multi-Device Journal Sync Fix, GitHub Journal Storage & Live Tasks/Calendar Journal Context

> **Goal:** Make daily task management effortless (drag-and-drop reordering, completed tasks at bottom, full multi-line task descriptions, collapsible Add composer), fix multi-device Google Drive journal syncing, add a private GitHub repository storage option for the Journal, and connect live Tasks & Calendar activity into each Journal day (automatically excluding deleted items).

### 12.1 Backend: Task Timestamps, Reorder Endpoint & Longer Task Descriptions
- [x] **Schema & Migration (`backend/app/models.py`, `backend/app/schemas.py`, `backend/alembic/versions/0006_todo_activity_and_long_titles.py`):**
  - Add timezone-aware UTC `created_at` (non-null, defaulting to UTC now) and nullable `completed_at` (`DateTime(timezone=True)`) columns to `TodoNode`.
  - Raise `TodoNode.title` limit from `255` to `1000` characters (`String(1000)` / `max_length=1000`) so multi-line task descriptions are never truncated.
  - Create batch-safe Alembic migration `0006_todo_activity_and_long_titles.py` (works on SQLite and PostgreSQL; backfills existing rows' `created_at` safely).
- [x] **Auto-Sort Finished Tasks, Timestamp Tracking & Batch Reorder (`backend/app/routers/todos.py`, `backend/app/services/todo_service.py`):**
  - In `update_todo`, set `node.completed_at = _utc_now()` when a task transitions to `is_completed=True` and clear `node.completed_at = None` when unchecked.
  - Update sibling sorting in `build_tree_index` to `(0 if n.is_list else (2 if n.is_completed else 1), n.position, n.id or 0)` so unfinished tasks stay in custom dragged order at the top and finished tasks automatically sit at the bottom.
  - Add `POST /api/todos/reorder` accepting `{ parent_id: Optional[int], ordered_ids: list[int] }`: validate every ID belongs to `current_user` and shares `parent_id`, then update `position = 0, 1, 2, ...` atomically.
  - Add `GET /api/todos/activity?date=YYYY-MM-DD`: using `current_user.timezone` (`zoneinfo.ZoneInfo` with UTC fallback), convert local day `[00:00, 24:00)` to UTC bounds and return `{ date, created: [...], completed: [...] }` of non-list `TodoNode` items (each with `id`, `title`, `list_path`, `is_completed`, `created_at`, `completed_at`). Deleted tasks are hard-deleted from `TodoNode` so they never appear.

### 12.2 Frontend: Task UX Upgrades (Drag-and-Drop, Auto-Bottom, Multi-Line, Collapsible Composer)
- [x] **Multi-Line Task Descriptions (`frontend/src/components/todos/TodoTaskRow.tsx`, `TodoListCard.tsx`, `TodoPanel.tsx`):**
  - Remove `truncate` on task text in `TodoTaskRow.tsx`; render with `whitespace-pre-wrap break-words leading-snug` and `items-start` row alignment so the full task description is always visible across multiple rows.
  - Use an auto-growing multi-line `<textarea>` when editing/creating tasks (`Enter` submits, `Shift+Enter` inserts newline on desktop; wraps naturally on mobile).
  - Replace single-line `truncate` on `TodoListCard.tsx` and `TodoPanel.tsx` header titles with `line-clamp-2 break-words`.
- [x] **Automatically Move Finished Tasks to Bottom (`frontend/src/components/TodoPanel.tsx`):**
  - Partition/sort tasks by `(is_completed ASC, position ASC, id ASC)` including inside `toggleMutation`'s optimistic update so checking a task moves it to the bottom immediately and unchecking brings it back to active tasks.
- [x] **Touch + Desktop Drag-and-Drop Reordering (`frontend/src/components/TodoPanel.tsx`, `TodoTaskRow.tsx`, `TodoListCard.tsx`):**
  - Install `@dnd-kit/core`, `@dnd-kit/sortable`, and `@dnd-kit/utilities`.
  - Add an explicit `GripVertical` drag handle (`touch-action: none`, 44px mobile touch target) on active tasks and lists so vertical page scrolling on phones never accidentally triggers a drag.
  - Restrict dragging within active (unfinished) tasks and within lists separately; optimistically reorder in TanStack Query cache and persist via `POST /api/todos/reorder` (rolling back on error).
- [x] **Collapsible Add List / Task Composer (`frontend/src/components/todos/TodoComposer.tsx`, `TodoPanel.tsx`):**
  - Hide the composer form by default behind a sleek `+ New List` (root) or `+ Add Task / Sub-list` button at the top of the list view.
  - Clicking expands the composer inline with auto-focus and a `Cancel` / `Esc` collapse control (auto-collapsing cleanly or letting users close it in 1 tap).

### 12.3 Multi-Device Journal Sync Bug Fix (Google Drive & GitHub)
- [x] **Automatic Initial Pull on New Devices (`frontend/src/components/JournalPanel.tsx`, `frontend/src/lib/googleDriveJournal.ts`):**
  - Automatically trigger a background sync when `JournalPanel` mounts and the user's active storage provider is authenticated (and on window/tab refocus after a ~2-minute cooldown), so logging into the same Endeavor account on a computer or second phone immediately pulls all remote `.md` entries into the new device's IndexedDB.
  - Track `hasSyncedThisSession` / `initialSyncing` so a fresh device with 0 local entries shows `"Syncing from Google Drive..."` (or GitHub) instead of falsely displaying a green `"Synced"` pill on an empty page.
  - In `googleDriveJournal.ts`, sort `ensureJournalFolder` queries by `createdTime asc` so all devices deterministically select the original folder, and scan across all matching `endeavor_role='journal_root'` folders in `listRemoteEntries` so no entry is ever stranded if duplicate folders existed.

### 12.4 Optional GitHub Repository Storage for Journal
- [x] **Backend GitHub Journal Credential Broker (`backend/app/github_journal.py`, `backend/app/routers/journal.py`, `backend/app/schemas.py`, `backend/app/config.py`):**
  - Extend `JournalPreferences` (`User.journal_prefs`) with `storage_provider: Literal["google_drive", "github"] = "google_drive"`.
  - Reuse the existing `oauthtoken` table under `provider = "github"` storing Fernet-encrypted `{ token, owner, repo, branch, account_login }` (zero new DB tables, zero diary text on server).
  - Support connecting via **Fine-Grained GitHub Personal Access Token (scoped to a single private repo)** + `owner/repo` (default `endeavor-journal`) + `branch` (default `main`) right out of the box, AND optionally support GitHub OAuth App (`GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`) when configured.
  - Expose `/api/journal/github/status`, `POST /api/journal/github/connect` (validates token + repo access via GitHub API before saving encrypted), `DELETE /api/journal/github/auth` (disconnect; also called on `DELETE /api/account`), and `POST /api/journal/github/token` (`Cache-Control: no-store`, rate-limited, returns RAM-only `{ access_token, owner, repo, branch, account_login }`).
- [x] **Direct Browser ↔ GitHub REST Sync Client (`frontend/src/lib/githubJournal.ts`, `frontend/src/lib/journalDb.ts`, `frontend/src/components/account/IntegrationsCard.tsx`, `JournalPanel.tsx`):**
  - Read/write `journal/YYYY-MM-DD.md` directly from browser to `https://api.github.com/repos/{owner}/{repo}/contents/journal/YYYY-MM-DD.md` using UTF-8 base64 encoding, keeping the GitHub token strictly in RAM (cleared on logout/401).
  - Store `githubSha` on `JournalEntry` in IndexedDB for clean conflict detection (on 409 SHA mismatch, fetch remote file and preserve both versions as a conflict copy — zero silent overwrites).
  - Add a **Storage Provider** switcher (`Google Drive` | `GitHub`) + **GitHub (Journal)** connect card in `Account -> Integrations` and inline setup banner in `JournalPanel`.

### 12.5 Connect Tasks & Calendar Entries to the Journal (Live Pending + Permanent Finished History)
- [x] **Live Pending Day Activity (`frontend/src/components/journal/JournalDayActivity.tsx`, `JournalPanel.tsx`, theme shells):**
  - Query `GET /api/todos/activity?date=${selectedDate}` and (when Google Calendar is connected) `GET /api/calendar/events?date=${selectedDate}` for the active journal date.
  - Render a clean, collapsible **"Day Activity"** section inside the Journal Day Page (styled via semantic CSS tokens across all 5 themes) showing **only still-pending items**:
    - Unfinished tasks created on `selectedDate` (with local creation time + list path) — deleted unfinished tasks automatically disappear.
    - Upcoming / still-in-progress calendar events on `selectedDate` — deleted upcoming events automatically disappear.
- [x] **Write Finished Tasks & Finished Calendar Events Directly into the `.md` Entry (`frontend/src/lib/journalActivityLog.ts`, `frontend/src/lib/journalDb.ts`, `TodoPanel.tsx`, `JournalPanel.tsx`):**
  - Track deduplication keys (`loggedActivityIds?: string[]`, e.g., `task:<id>`, `cal:<eventId>`) in `JournalEntry` (persisted in IndexedDB + YAML frontmatter `logged_activity` so multi-device sync never logs the same item twice).
  - **When a task is marked completed** in `TodoPanel.tsx`: automatically append a clean Markdown line into today's local journal entry (e.g., under a `## Activity Log` section: `- [x] HH:MM — <task title> *(List Name)*`), mark the entry `dirty: true` so it syncs to Drive/GitHub, and **never delete it** from the `.md` entry if the task is deleted later.
  - **When a calendar event finishes** (timed event `end <= now`, or all-day event on a past date `date < todayDate`): when viewing/loading that journal date while Google Calendar is connected, automatically append any unlogged finished calendar events directly into that day's `.md` entry (e.g., `- 🗓️ HH:MM–HH:MM — <summary>` or `- 🗓️ All day — <summary>`), mark `dirty: true`, and keep it permanently even if deleted from Google Calendar later.
  - Avoid showing already-logged finished items in the live pending Day Activity strip so nothing is visually duplicated.

### 12.6 Phase 12 Verification & Doc Sync
- [x] Backend: add tests in `backend/tests/test_todo_enhancements.py` and `backend/tests/test_github_journal.py` covering `POST /api/todos/reorder`, auto-sorting finished tasks to bottom, `created_at`/`completed_at` & `GET /api/todos/activity` timezone boundaries (and confirming deleted tasks are excluded), 1000-char titles, migration `0006`, and GitHub journal connect/token/disconnect/multi-tenant isolation. Run full `pytest -v`.
- [x] Frontend: run `npm --prefix frontend run build` (`tsc -b && vite build`) with zero errors; verify drag-and-drop reordering on mouse & touch, completed tasks sinking to bottom, multi-line long tasks, collapsible composer, automatic multi-device Drive pull, GitHub storage sync, and live Tasks + Calendar activity in all 5 Journal themes.
- [x] Update `AGENTS.md` (and `VISION.md` if anything shifts) per Rule #7.

---

## Phase 13: Phase 12 Review Fixes (Activity Log Crash, IndexedDB Races, GitHub Sync & Cleanup)

> **Goal:** Fix the critical `TodoActivityItem.list_path` runtime crash, eliminate IndexedDB read-modify-write races and stale-closure reorder rollbacks, tighten GitHub sync error/401/422 handling and scaling, clean up duplicated PAT forms and unused OAuth scaffolding, and remove migration `0006` sqlite3 deprecation warnings.

### 13.1 Critical: Fix `TodoActivityItem.list_path` Contract Mismatch & Unhandled Rejections
- [x] **Align `TodoActivityItem.list_path` to `string[]` (`frontend/src/types.ts`, `frontend/src/lib/journalActivityLog.ts`, `frontend/src/components/journal/JournalDayActivity.tsx`):**
  - Update `TodoActivityItem.list_path` in `frontend/src/types.ts` from `string` to `string[]` to match backend `schemas.TodoActivityItem.list_path: list[str]`.
  - In `frontend/src/lib/journalActivityLog.ts` (`syncFinishedActivityToDayEntry`), convert `task.list_path` with `task.list_path.join(" / ")` before passing `listPath` to `formatTaskActivityLine` (avoiding `TypeError: text.replace is not a function`).
  - In `frontend/src/components/journal/JournalDayActivity.tsx`, render the `·` separator and `<bdi>` list path only when `task.list_path.length > 0`, displaying `task.list_path.join(" / ")`.
  - Add `.catch(...)` error handling (e.g. `console.error` / non-blocking toast) on `syncFinishedActivityToDayEntry(...)` in `frontend/src/components/JournalPanel.tsx` and `logCompletedTaskToJournal(...)` in `frontend/src/components/TodoPanel.tsx` so IndexedDB or activity-logging failures never surface as unhandled promise rejections.

### 13.2 High: Concurrency, Cache Safety & GitHub Sync Error Handling
- [x] **Serialize local IndexedDB entry updates per `(userId, date)` (`frontend/src/lib/journalDb.ts`, `frontend/src/lib/journalActivityLog.ts`, `frontend/src/components/JournalPanel.tsx`):**
  - Add a per-key in-memory promise queue helper in `journalDb.ts` (e.g., `updateLocalEntry(userId, date, updater)`) so concurrent `logCompletedTaskToJournal`, `syncFinishedActivityToDayEntry`, and `persistEntry` calls cannot overwrite each other when tasks are checked off rapidly or while a debounced editor draft flushes.
  - Inside `JournalPanel.tsx`'s `persistEntry`, use `updateLocalEntry` so background `loggedActivityIds`, `driveFileId`, `driveModifiedTime`, and `githubSha` written to IndexedDB since the last render are always preserved instead of reading stale React state from `entriesByDateRef`.
- [x] **Fix GitHub `PUT` HTTP `422` conflict misclassification & redundant `401` retry (`frontend/src/lib/githubJournal.ts`):**
  - In `putGitHubFile`, only return `{ conflict: true }` on HTTP `409`, or on HTTP `422` **only** when GitHub's error message explicitly indicates a `sha` mismatch / existing file conflict (e.g. mentions `"sha"` or `"already exists"`). Surface the actual GitHub `422` error message for branch/path/validation failures instead of falling through to a misleading `404` on `fetchRemoteGitHubFile`.
  - In `githubFetch`, stop retrying HTTP `401` by re-calling `mintGitHubToken()` when the newly returned PAT is identical to the failing token (clear RAM cache and throw `GitHubReconnectRequiredError` immediately so a revoked PAT does not trigger a wasted second GitHub API call).
- [x] **Fix stale-closure cache rollback on failed todo reorder (`frontend/src/components/TodoPanel.tsx`):**
  - In `reorderMutation.onError`, restore `variables.previous` to `["todos", variables.targetParentId]` instead of the closed-over `queryKey`, preventing cache corruption if the user navigates to another list before a slow reorder fails.

### 13.3 Medium & Low: UX Polish, Scaling, Frontmatter & Backend Hygiene
- [x] **Deduplicate GitHub PAT form & hydrate existing repo/branch on reconnect (`frontend/src/components/journal/GitHubConnectForm.tsx`, `JournalSyncBanner.tsx`, `IntegrationsCard.tsx`):**
  - Extract a shared `<GitHubConnectForm />` component used by both `JournalSyncBanner.tsx` and `IntegrationsCard.tsx`.
  - Hydrate `owner`, `repo`, and `branch` from `githubStatus` whenever the form opens (fixing `JournalSyncBanner.tsx` showing default `"endeavor-journal"`/`"main"` on reconnect).
  - Add `autoComplete="off"` and `spellCheck={false}` on the Fine-Grained PAT password input so browsers/password managers do not offer to autofill or save the PAT as the Endeavor account password.
- [x] **Use Git Trees API for listing remote GitHub journal files (`frontend/src/lib/githubJournal.ts`):**
  - Replace `/contents/journal` directory listing (capped at 1,000 files) with `GET /repos/{owner}/{repo}/git/trees/{branch}?recursive=1` filtered to `^journal/\d{4}-\d{2}-\d{2}\.md$` (handling `404`/`409` empty-repo responses cleanly) so long-running journals never silently truncate past 1,000 daily entries.
- [x] **Robust inline array parsing in frontmatter (`frontend/src/lib/frontmatter.ts`):**
  - For `[...]` inline YAML arrays (`tags`, `logged_activity`), attempt `JSON.parse(rawValue)` first and fall back to comma-splitting only for unquoted legacy values so items containing literal commas are never corrupted.
- [x] **Reuse shared local journal preference helper (`frontend/src/hooks/useJournalPreferences.ts`, `frontend/src/components/account/IntegrationsCard.tsx`):**
  - Export a small `patchLocalJournalPrefs(userId, patch)` helper from `useJournalPreferences.ts` and call it from `IntegrationsCard.tsx` instead of duplicating `localStorage` read/merge/write logic.
- [x] **Backend migration & config cleanup (`backend/alembic/versions/0006_todo_activity_and_long_titles.py`, `backend/app/config.py`, `backend/app/github_journal.py`, `backend/.env.example`):**
  - In migration `0006`, bind `now.isoformat()` (or a typed `sa.table(...)` update) for the `created_at` backfill to eliminate Python 3.12+ sqlite3 datetime adapter deprecation warnings in `pytest`, and guard `downgrade()` against titles longer than 255 characters on PostgreSQL (e.g., truncate `SUBSTR(title, 1, 255)` before shrinking the column).
  - Remove unused GitHub OAuth scaffolding (`github_client_id`, `github_client_secret`, `github_redirect_uri`, `oauth_available`, `auth_start_url`) until a real GitHub OAuth flow is implemented, keeping the backend lean and aligned with `frontend/src/types.ts`.

### 13.4 Phase 13 Verification
- [x] Backend: run `pytest -v` — all tests pass with **zero** sqlite3 datetime adapter deprecation warnings from `0005`/`0006` migrations (also check `0005` if it emits the same warning).
- [x] Frontend: run `npm --prefix frontend run build` (`tsc -b && vite build`) with zero errors; verify completing a task in a nested list logs cleanly into the day's `.md` entry without crashing, pending tasks display `Work / Q4` properly (and no dangling `·` for root tasks), rapid task completions don't clobber each other, and reconnecting GitHub from the banner pre-fills the saved repo/branch.

---

## Phase 14: Bundle Slimming, CSS Splitting, Conditional Markdown Engines & Dead-Code Cleanup

> **Goal:** Slash initial JS (`586 KB` → ~`250–300 KB`), initial CSS (`109 KB` → ~`55–65 KB`), and typical Journal Markdown Preview weight (`637 KB` → ~`150–170 KB`) while trimming ~700–900 lines of dead/duplicated UI code — with zero features removed and zero visual regressions.

### 14.1 Route/Tab Code-Splitting & Main Entry Slimming
- [x] **Lazy-load top-level panels in `frontend/src/App.tsx`:**
  - Convert `TodoPanel`, `CalendarPanel`, `JournalPanel`, `AccountPanel`, and `LoginScreen` to `React.lazy()` wrapped in a lightweight `<Suspense>` fallback (`CrimsonStar` loading card), so the unauthenticated login screen and each active tab only load the JS they actually need.
- [x] **Decouple RAM token clearing from `App.tsx` (`frontend/src/lib/journalTokenCache.ts`, `googleDriveJournal.ts`, `githubJournal.ts`, `App.tsx`):**
  - Move the tiny RAM-only token clear/reset hooks (or dispatch a `JOURNAL_TOKENS_CLEAR_EVENT` `CustomEvent` / tiny 20-line `journalTokenCache.ts` module) out of `googleDriveJournal.ts` and `githubJournal.ts` so `App.tsx` never statically pulls the 1,000+ lines of Drive & GitHub sync engines into the main entry bundle.
- [x] **Drop `date-fns` from `TodoTaskRow.tsx` (`frontend/src/components/todos/TodoTaskRow.tsx`):**
  - Replace the 3-line `formatDueDate` (`parseISO`/`isValid`/`format`) with native `Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" })` parsing `YYYY-MM-DD` safely, keeping `date-fns` and `@date-fns/tz` 100% out of the main & Tasks chunks.
  - Also pass `targetKey: queryKey` through `toggleMutation.onMutate` context in `frontend/src/components/TodoPanel.tsx` so `toggleMutation.onError` rolls back against `context.targetKey` instead of a stale closure.

### 14.2 Split `journal-themes.css` & `react-day-picker/style.css` Out of `index.css`
- [x] **Move `react-day-picker/style.css` out of `frontend/src/index.css`:**
  - Remove `@import "react-day-picker/style.css";` from `index.css` and import it inside `CalendarPanel.tsx` and `JournalPanel.tsx` (so it only loads with Calendar or Journal).
- [x] **Split `frontend/src/styles/journal-themes.css` (1,201 lines) along its existing section boundaries:**
  - `frontend/src/styles/journal-base.css`: shared theme chrome & shell base styles → imported by lazy `JournalPanel.tsx`.
  - `frontend/src/styles/journal-markdown.css`: Markdown prose, lists, tables, frontmatter, TOC, details, footnotes, KaTeX, and Highlight.js token contrast rules → imported only by lazy `JournalMarkdownPreviewImpl.tsx`.
  - Per-theme CSS files (`theme-default.css`, `theme-roselle.css`, `theme-sefirah.css`, `theme-quill.css`, `theme-nighthawk.css`) → imported inside each respective lazy shell (`DefaultShell.tsx`, `RoselleShell.tsx`, `SefirahShell.tsx`, `QuillNotebookShell.tsx`, `NighthawkShell.tsx`), and delete the monolithic `journal-themes.css` + remove its `@import` from `index.css`.
  - Keep every CSS rule/selector/token 100% identical so all 5 themes look unchanged in light & dark mode.

### 14.3 Deduplicate KaTeX & Make KaTeX + Syntax Highlighting Conditional
- [x] **Deduplicate `katex` in `frontend/package.json` & `package-lock.json`:**
  - Pin `"katex": "^0.16.21"` in `frontend/package.json` (matching `rehype-katex@7`'s peer/dependency range `^0.16.0`) and run `npm install` so `node_modules` has one single deduplicated KaTeX version (eliminating the duplicate 4.1 MB nested copy and CSS/JS version mismatch).
- [x] **Conditionally load KaTeX and a curated Highlight.js subset (`frontend/src/components/journal/JournalMarkdownPreviewImpl.tsx`, `frontend/vite.config.ts`):**
  - Check whether the prepared Markdown body actually contains math delimiters (`\$`, `\\(`, `\\[`) before dynamically importing `remark-math`, `rehype-katex`, and `katex/dist/katex.min.css` (split into a dedicated `journal-markdown-math-*` chunk).
  - Check whether the body actually contains fenced code blocks (```` ``` ```` or `~~~`) before dynamically importing `rehype-highlight` configured with a curated ~12-language subset (`javascript`, `typescript`, `python`, `bash`, `json`, `css`, `xml`, `sql`, `yaml`, `markdown`, `diff`, `plaintext` via `highlight.js/lib/languages/*`, split into a dedicated `journal-markdown-highlight-*` chunk) instead of all 37 `lowlight/common` languages.
  - Ensure plain Markdown previews render immediately with zero extra network waterfall for math/code, and entries with math or code seamlessly upgrade once the on-demand chunk resolves (still strictly no `rehype-raw` / no `dangerouslySetInnerHTML`).
- [x] **Update Workbox PWA precache & runtime caching (`frontend/vite.config.ts`):**
  - Exclude the new on-demand chunks (`**/journal-markdown-math-*.{js,css}`, `**/journal-markdown-highlight-*.{js,css}`, and per-theme CSS `**/journal-theme-*.css`) from Workbox `globPatterns` via `globIgnores`, and cover them with `CacheFirst` `runtimeCaching` rules (preserving offline support for whichever theme/features the user actually uses).

### 14.4 Dead Code Removal & Theme Shell Slimming
- [x] **Remove dead `!bannerOnly` code from `frontend/src/components/journal/JournalSyncBanner.tsx`:**
  - `JournalSyncBanner` is only ever rendered with `bannerOnly={true}` in `JournalPanel.tsx`. Remove the dead `!bannerOnly` action bar (~75 lines) and its unused props (`dirtyCount`, `hasCurrentEntry`, `syncing`, `onSync`, `onDownload`, `bannerOnly`), updating `JournalPanel.tsx` accordingly.
- [x] **Deduplicate repeated chrome across the 5 theme shells (`frontend/src/components/journal/shared/`, `frontend/src/components/journal/themes/`):**
  - Extract shared `JournalFocusBar` and `JournalDayStrip` helpers (configurable via theme class/label props) where identical wiring is duplicated across `DefaultShell`, `RoselleShell`, `SefirahShell`, `QuillNotebookShell`, and `NighthawkShell`, trimming ~600+ lines of repetitive JSX without altering any theme's unique visual aesthetic.

### 14.5 Phase 14 Verification
- [x] Backend: run `pytest -v` (ensure nothing regressed; 23 passed).
- [x] Frontend: run `npm --prefix frontend run build` (`tsc -b && vite build`) with zero errors; report exact before-vs-after sizes for `index-*.js`, `index-*.css`, `journal-markdown-preview-*.js`, `journal-markdown-math-*.js`, `journal-markdown-highlight-*.js`, and Workbox precache total KiB, and confirm `node_modules/rehype-katex/node_modules/katex` no longer exists.
- [x] Smoke-verify Login, Tasks (including drag-and-drop & due date display), Calendar, Account, and all 5 Journal themes (light/dark, Write/Preview with plain text, fenced code block, and LaTeX math).

---

## Phase 15: Journal UX Flow, Chronological Scroll All, Memory Deck & Selective Day Sync

> **Goal:** Make opening the Journal feel calm and effortless (defaulting to chronological `Scroll All` at the bottom, renaming the card view to `Memory Deck`, tucking `Day Activity` unobtrusively below the composer), and let users explicitly choose **which days** to sync to Google Drive / GitHub instead of auto-pushing everything.

### 15.1 Journal Reading & Writing Flow (`JournalPanel.tsx`, `JournalDayActivity.tsx`, `JournalStreamList.tsx`, 5 theme shells)
- [x] **Default to `Scroll All` in chronological order (oldest at top → newest at bottom):**
  - Change initial `viewTab` in `JournalPanel.tsx` from `"day"` to `"stream"` so opening the Journal lands calmly on reading your recent entries instead of an empty write box.
  - Flip `Scroll All` sorting in `JournalStreamList.tsx` / `JournalPanel.tsx` to ascending chronological order (`a.date.localeCompare(b.date)` — oldest at top, newest at bottom).
  - Auto-scroll to the bottom of the stream when entering `Scroll All` (when `streamSearch` is empty and after initial entries load/sync), while keeping the Search + `★ Pinned` header cleanly accessible and never jumping the scroll position while the user is typing a search filter.
  - Add a clean 1-tap **`+ Write Today`** action button near the bottom of `Scroll All` (opening Today's Day Page in Append mode).
- [x] **Rename "Tarot Deck" / "Cards" → `Memory Deck`:**
  - Replace `"Tarot Deck"`, `"✦ Tarot Deck"`, `"✦ Tarot Seats"`, `"Journal Tarot Deck"`, and `"Cards"` tab labels and section titles with **`Memory Deck`** consistently across all 5 theme shells (`DefaultShell`, `RoselleShell`, `SefirahShell`, `QuillNotebookShell`, `NighthawkShell`) — keeping Nighthawk's Corkboard aesthetic/sub-label cleanly aligned if desired, while using plain English everywhere.
  - Fix singular/plural count formatting (`1 note` vs `12 notes`) across all 5 shells.
- [x] **Move `Day Activity` out of the way of writing (`JournalDayActivity.tsx`, 5 theme shells):**
  - Move `{dayActivitySlot}` **below `<JournalEditorPane />`** (at the bottom of the Day Page) across all 5 theme shells so the user's entries and Append/Write composer sit immediately in view with zero scrolling past pending tasks/events.
  - Default `JournalDayActivity` to **collapsed** (`useState(false)`) as a sleek 1-line bar (`Day Activity · N pending · Show ▾`) that expands on tap.

### 15.2 Selective Manual Day Sync (`JournalPanel.tsx`, `JournalSyncPickerModal.tsx`, `googleDriveJournal.ts`, `githubJournal.ts`)
- [x] **Keep uploads strictly manual (NO auto-push on edit):**
  - Parameterize `syncJournalWithDrive(userId, options)` and `syncJournalWithGitHub(userId, options)` with `options?: { uploadDates?: string[] | "all" | "none"; pullRemote?: boolean }` (defaulting to `{ uploadDates: "all", pullRemote: true }`).
  - Automatic background mount / refocus checks run **pull-only** (`{ uploadDates: "none", pullRemote: true }`) so a second device pulls remote updates without ever silently uploading local drafts the user hasn't chosen to sync.
- [x] **Add a compact "Choose Days to Sync" Picker (`frontend/src/components/journal/JournalSyncPickerModal.tsx`):**
  - When the user clicks the **Sync / Seal** button:
    - If there are **0 unsynced local days**, immediately run a pull check (`{ uploadDates: "none", pullRemote: true }`) with zero extra modal friction.
    - If there are **1 or more unsynced local days**, open a clean native `<dialog>` / bottom-sheet modal listing each unsynced local day (date, title or snippet, word/note count) with checkboxes (all selected by default, plus `Select all` / `Select none` quick toggles), an optional **"Also pull updates from Drive/GitHub"** checkbox (checked by default), and a **`Sync Selected (N)`** button.
  - Only the checked dates are uploaded (unchecked days remain safely marked `dirty: true` in IndexedDB on the device until the user decides to sync them later).

### 15.3 Phase 15 Verification & Doc Sync
- [x] Frontend: run `npm --prefix frontend run build` (`tsc -b && vite build`) with zero errors; verify Journal opens on `Scroll All` at the bottom (oldest → newest), `Memory Deck` naming & `1 note` pluralization across all 5 themes, collapsed `Day Activity` below the composer, pull-only background refresh (zero auto-push), and selective per-day sync picker leaving unchecked days unsynced locally.
- [x] Update `AGENTS.md` and check off Phase 15 in `IMPROVEMENT_PLAN.md` per Rule #7.

### 15.4 Phase 15 Review Fixes
- [x] **Reset auto-scroll refs when stream becomes inactive (`frontend/src/components/journal/shared/JournalStreamList.tsx`):**
  - In `useAutoScrollStreamBottom`, when `entryCount === 0`, reset `hasScrolledRef.current = false` and `lastCountRef.current = 0` before returning so `QuillNotebookShell` (which stays mounted across tab switches) scrolls back to the bottom whenever the user re-enters `Scroll All`.
- [x] **Prevent double-tap sync race & stale picker counts (`frontend/src/components/JournalPanel.tsx`, `frontend/src/components/journal/JournalSyncPickerModal.tsx`):**
  - Guard `handleRequestSync` in `JournalPanel.tsx` with a `syncRequestingRef` (`try { ... } finally { syncRequestingRef.current = false }`) so rapid double-taps during `flushPendingEdit()` / `listLocalEntries()` cannot fire duplicate sync mutations.
  - In `JournalSyncPickerModal.tsx`, intersect `selectedDates` against the current `dirtyEntries` dates when computing `selectedCount` and calling `onConfirm` so the counter never drifts if `dirtyEntries` updates while open.
- [x] **Accurate pull-only toast when local unsynced drafts remain (`frontend/src/components/JournalPanel.tsx`):**
  - Return `uploadDates` (or `pullOnly: boolean`) from `syncMutation.mutationFn`; when `uploaded === 0 && downloaded === 0 && !silent`, show `"No new updates on ${storageProviderLabel}."` if it was a pull-only sync with unsynced local entries still remaining, rather than `"Journal is up to date"`.
- [x] **No-op early return in Drive & GitHub sync clients (`frontend/src/lib/googleDriveJournal.ts`, `frontend/src/lib/githubJournal.ts`):**
  - When `!pullRemote && (uploadDates === "none" || (Array.isArray(uploadDates) && uploadDates.length === 0))`, return `{ uploaded: 0, downloaded: 0, conflicts: 0, totalEntries: localEntries.length }` without making an unnecessary remote list API call.
- [x] Run `npm --prefix frontend run build` (`tsc -b && vite build`) with zero errors and check off 15.4.

### 15.5 Activity Log Bottom-Pinning & Edge-Case Polish
- [x] **Prevent `extractActivityLog` from swallowing conflict copies or headings (`frontend/src/lib/journalActivityLog.ts`):**
  - Broaden `NEXT_SECTION_RE` so capturing an `## Activity Log` block stops at **any** top-level Markdown heading (`/^(?:#{1,6}\s+)/`) or horizontal rule (`/^(?:---|\*\*\*|___)[ \t]*$/`), ensuring Drive/GitHub `---\n\n### Conflict Copy (...)` blocks and user-written headings below `## Activity Log` are never pulled into `activityLines`.
- [x] **Tag `## Activity Log` sections & exclude from diary note counts (`frontend/src/components/journal/themes/types.ts`, `JournalCardDeck.tsx`, `NighthawkShell.tsx`, `JournalSyncPickerModal.tsx`, `JournalPanel.tsx`):**
  - Add `isActivityLog?: boolean` to `JournalSection` and set `isActivityLog: true` on the extracted `## Activity Log` section returned by `splitEntrySections`.
  - Add a `countDiaryNotes(content: string)` helper (counting sections where `!s.isActivityLog`) and use it in `JournalCardDeck`, `NighthawkShell` corkboard, `JournalSyncPickerModal`, and `JournalPanel` (`recentDays.sectionCount`) so auto-logged tasks/events never inflate the user's diary note count.
- [x] **Render `## Activity Log` below the Append composer on Day Page (all 5 theme shells):**
  - In `Append` mode across `DefaultShell`, `RoselleShell`, `SefirahShell`, `QuillNotebookShell`, and `NighthawkShell`, render non-activity diary sections (`!sec.isActivityLog`) above `<JournalEditorPane />`, and render the `isActivityLog` section cleanly **below** `<JournalEditorPane />` (right alongside collapsed `{dayActivitySlot}`), so the user always writes directly beneath their last diary note while keeping `## Activity Log` pinned at the very bottom of the Day Page, `Scroll All`, and the saved `.md` file.
- [x] Run `npm --prefix frontend run build` (`tsc -b && vite build`) with zero errors and check off 15.5.

---

## Phase 16A: Independent GitHub Wiki Vault, Versatile BYOK AI Librarian & Backend Wiki Broker

> **Goal:** Build the standalone, Obsidian-compatible GitHub Wiki Vault template powered by a versatile BYOK nightly AI Librarian (`litellm` + Pydantic + modular `SCHEMA.md` & `wiki/skills/`), plus the decoupled backend storage broker (`github_wiki`) and per-user `User.wiki_prefs` preferences (zero wiki content on Neon or Render).

### 16A.1 Standalone GitHub Wiki Vault Template & Versatile Nightly AI Librarian (`wiki-vault-template/`, `SETUP_WIKI.md`)
- [x] **Create ready-to-use Vault starter kit (`wiki-vault-template/`):**
  - `wiki/SCHEMA.md`: Vault constitution covering folder conventions, YAML frontmatter (`type`, `tags`, `aliases`, `sources`, `updated`), the 6 built-in archetypes (`hub`, `project`, `person`, `concept`, `chronicle`, `reference`), custom `wiki/vault.json` archetypes, bilingual Hebrew + English preservation (do not forcibly translate Hebrew terms/names), and strict `#no-wiki` opt-out rules.
  - `wiki/vault.json`: Starter data-driven archetype & folder symbol/color registry (demonstrating custom archetypes with built-in glyph names, colors, and folder mappings).
  - `wiki/index.md` and `wiki/log.md`: Starter master catalog and standardized append-only audit log (`## [YYYY-MM-DD] <mode> | ...`).
  - **Modular Librarian Skills (`wiki/skills/`):**
    - `wiki/skills/ingest.md`: Nightly ingest procedure (read `index.md` & `vault.json` first to prevent duplicate entities, strictly read-only source files, skip `#no-wiki`, update/create interlinked pages with `[[wikilinks]]` and `[[YYYY-MM-DD]]` date citations, flag contradictions rather than silently overwriting, update `index.md` and `log.md`).
    - `wiki/skills/lint.md`: Health-check procedure (detect orphan pages, broken `[[wikilinks]]`, duplicate entities across Hebrew/English aliases, contradictory claims, and missing frontmatter `type:`).
    - `wiki/skills/synthesize.md`: Weekly/monthly rollup synthesis (`wiki/summaries/YYYY-MM.md`).
  - **Provider-Agnostic Compiler Script (`scripts/compile_wiki.py`, `scripts/requirements.txt`):**
    - Built on `litellm`, `pydantic`, and `python-frontmatter` so any user can bring their own AI via env vars: `AI_MODEL` (default `gemini/gemini-2.5-flash`), `AI_API_KEY` (or provider-native `GEMINI_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `OPENROUTER_API_KEY`), and optional `AI_API_BASE` (custom/local OpenAI-compatible endpoints).
    - Supports `--mode ingest | lint | synthesize` and `--source-dir <path>` (reading from a checked-out separate Journal repository or local `raw/` directory).
    - Tracks the last ingested source commit SHA (in `wiki/.state.json`) so each nightly run catches **every** journal file modified since the previous run (`git diff --name-only <last_sha> HEAD -- journal/`), filters out `#no-wiki` sections/files before sending anything to the LLM, enforces strict Pydantic structured JSON output with safe path validation (only allowing writes inside `wiki/`), and updates `index.md` & `log.md`.
  - **GitHub Actions Cron Workflow (`.github/workflows/nightly-wiki.yml`):**
    - Scheduled nightly (`cron: '55 21 * * *'` UTC = `23:55 UTC+2`, easily adjustable) + manual `workflow_dispatch` with mode picker (`ingest` | `lint` | `synthesize`).
    - Supports checking out a separate private Journal repo via optional `JOURNAL_REPO` + `JOURNAL_READ_TOKEN` secrets (decoupled storage!), runs `scripts/compile_wiki.py`, and commits updates back to the Wiki repo with `[skip ci]`.
  - **Setup Guide (`SETUP_WIKI.md`):** Clear step-by-step instructions to create the private `endeavor-wiki` repo, copy `wiki-vault-template/`, add `AI_API_KEY` + `AI_MODEL` + optional `JOURNAL_REPO`/`JOURNAL_READ_TOKEN` GitHub Secrets, and connect it in Endeavor.

### 16A.2 Backend: Independent Wiki Storage Broker & Per-User Wiki Preferences
- [x] **Database & Migration (`backend/app/models.py`, `backend/app/schemas.py`, `backend/alembic/versions/0007_user_wiki_prefs.py`):**
  - Add nullable `wiki_prefs: Optional[str] = Field(default=None, sa_column=Column(Text, nullable=True))` on `User` + batch-safe Alembic migration `0007_user_wiki_prefs.py` (works on SQLite & PostgreSQL).
  - Add strict Pydantic schemas `WikiPreferences` (`theme: Literal["default", "echoes", "tower", "chanis", "scriptorium", "mindisland"] = "default"`, `mode: Literal["light", "dark"] = "light"`, `font: Literal["sans", "serif"] = "sans"`, `size: Literal["sm", "md", "lg"] = "md"`) and `WikiPreferencesUpdate`.
  - Include resolved `wiki_prefs` in `UserRead` (`GET /api/auth/me`) and `GET /api/account/export`, and add `PATCH /api/account/wiki-preferences` (`Depends(get_current_user)`, `Cache-Control: no-store`) returning updated `UserRead`.
- [x] **Independent GitHub Wiki Credential Broker (`backend/app/github_journal.py`, `backend/app/routers/wiki.py`, `backend/app/routers/account.py`, `backend/app/main.py`):**
  - Generalize `backend/app/github_journal.py` (or extract a shared `github_pat_store.py`) by `provider_key` so Journal uses `provider = "github"` and Wiki uses an entirely independent `provider = "github_wiki"` (default repo `endeavor-wiki`, branch `main`) in `oauthtoken` — disconnecting or changing one never affects the other.
  - Ensure `DELETE /api/account` also disconnects/deletes `github_wiki`.
  - Register `/api/wiki` router with `GET /api/wiki/github/status`, `POST /api/wiki/github/connect` (validates PAT + repo access via GitHub API before Fernet-encrypting), `DELETE /api/wiki/github/auth`, and rate-limited `POST /api/wiki/github/token` (`Cache-Control: no-store`, returns RAM-only `{ access_token, owner, repo, branch, account_login }`, `401` without `X-App-Auth-Required: 1` when disconnected).

### 16A.3 Phase 16A Verification
- [x] Backend: add `backend/tests/test_wiki_backend.py` testing `github_wiki` isolation from Journal's `github` token, connect/token/disconnect/account-delete cleanup, `wiki_prefs` defaults/PATCH/422 validation, migration `0007`, and `compile_wiki.py` unit tests (Pydantic validation, `#no-wiki` stripping, path traversal guard inside `wiki/`). Run `pytest -v`.
- [x] Update `AGENTS.md` and check off Phase 16A in `IMPROVEMENT_PLAN.md` per Rule #7.

### 16A.4 Phase 16A Review Fixes (`nightly-wiki.yml`, `compile_wiki.py`, `SETUP_WIKI.md`, `.gitignore`)
- [x] **Fix invalid GitHub Actions `secrets.*` inside `if:` & harden workflow (`wiki-vault-template/.github/workflows/nightly-wiki.yml`, `SETUP_WIKI.md`):**
  - Remove `secrets.JOURNAL_REPO` from the step-level `if:` expression (GitHub Actions rejects `secrets.*` inside `if:` with `Unrecognized named-value: 'secrets'`); use `vars.JOURNAL_REPO` cleanly (and update `SETUP_WIKI.md` to specify `JOURNAL_REPO` as a Repository Variable).
  - Add top-level `concurrency: { group: wiki-librarian, cancel-in-progress: false }` so overlapping cron/manual runs cannot race on `git push`.
  - Pass `LIBRARIAN_MODE: ${{ inputs.mode || 'ingest' }}` via step `env:` instead of interpolating `${{ ... }}` directly inside `run:` shell commands.
- [x] **Close `#no-wiki` privacy bypass in frontmatter fallback (`wiki-vault-template/scripts/compile_wiki.py`):**
  - Extend `_parse_frontmatter`'s regex fallback to parse YAML block-list items (`- no-wiki`) under `tags:`.
  - Fail closed in `strip_no_wiki`: if `python-frontmatter` fails to parse YAML frontmatter and the raw frontmatter header mentions `no-wiki` or `no_wiki`, skip the entire file (`return None`).
- [x] **Protect append-only `wiki/log.md` & validate `wiki/vault.json` JSON (`wiki-vault-template/scripts/compile_wiki.py`):**
  - Add `"wiki/log.md"` to `_PROTECTED_WIKI_PATHS` (and update the system prompt to instruct the LLM to emit `"log_entry"` only, never overwrite `wiki/log.md`) so the 60-line truncated `log.md` context can never clobber historical audit logs.
  - When an LLM update targets `wiki/vault.json`, validate `json.loads(content)` parses to a `dict` (and `archetypes`/`folders`, if present, are dicts) during upfront validation in `apply_updates` before writing any files.
- [x] **Improve BYOK model compatibility, Unicode git diff & context cap (`wiki-vault-template/scripts/compile_wiki.py`):**
  - Pass `drop_params=True` to `litellm.completion(**kwargs)` so Anthropic Claude and other models that don't accept OpenAI's `response_format={"type": "json_object"}` work cleanly instead of raising `UnsupportedParamsError`.
  - Pass `-c core.quotepath=false` in `discover_source_files`'s `git diff --name-only` call so Hebrew/non-ASCII `.md` filenames are never octal-escaped and skipped.
  - Add a configurable `AI_MAX_CONTEXT_CHARS` budget (e.g., default `120_000`) in `_load_existing_wiki_context` that always preserves `wiki/index.md`, `wiki/vault.json`, and recent `wiki/log.md` while prioritizing newest pages when a vault grows large.
- [x] **Hygiene & tests (`.gitignore`, `backend/tests/test_wiki_backend.py`):**
  - Replace hardcoded `backend/.../__pycache__/` lines in root `.gitignore` with a global `__pycache__/` rule.
  - Add unit tests in `backend/tests/test_wiki_backend.py` covering YAML block-list `tags:\n  - no-wiki` (including malformed YAML frontmatter fail-closed), `wiki/log.md` direct-overwrite rejection, `wiki/vault.json` invalid-JSON rejection, and `core.quotepath=false` non-ASCII diff handling. Run `pytest -v` and check off 16A.4.

---

## Phase 16B: Independent `Library / Wiki` Tab — 6 Per-User Themes, Obsidian Reader & Interactive Graph View

> **Goal:** Add a dedicated top-level `Library / Wiki` tab in Endeavor connected to the user's independent GitHub Wiki Vault, featuring an Obsidian-style Reading Room (`remark-wiki-link` + Backlinks + History), an interactive force-directed Graph View (`react-force-graph-2d` with custom LOTM symbols + extensible `wiki/vault.json` medallions), and all 6 per-user selectable styles (lazy-loaded & excluded from upfront PWA precache).

### 16B.1 Navigation, Account Integrations & Hybrid Wiki Preferences
- [x] **Top-Level `Library / Wiki` Tab (`frontend/src/App.tsx`, `frontend/src/api.ts`, `frontend/src/types.ts`):**
  - Add `"wiki"` to `AppTab` (`?tab=wiki`, plus optional `?tab=journal&date=YYYY-MM-DD` support so clicking a `[[2026-12-14]]` journal link in the Wiki jumps straight to that day in the Journal tab!).
  - Add the 5th tab (`Library` / `Wiki`) to both desktop navigation and mobile bottom nav (keeping 44px+ touch targets), lazy-loading `WikiPanel.tsx` and clearing RAM wiki GitHub tokens on logout / `AUTH_REQUIRED_EVENT`.
  - Add an independent **Wiki Vault (GitHub)** connection card inside `Account -> Integrations` (`IntegrationsCard.tsx`), clearly separate from Journal storage.
- [x] **Hybrid Wiki Preference Store & Appearance Sheet (`frontend/src/hooks/useWikiPreferences.ts`, `frontend/src/components/wiki/WikiAppearanceSheet.tsx`):**
  - Mirror `useJournalPreferences`: read `localStorage` (`endeavor:wiki_prefs:${userId}`) synchronously on mount, reconcile with `user.wiki_prefs`, optimistically update UI + `localStorage` + TanStack Query cache, and persist via `PATCH /api/account/wiki-preferences`.
  - Default new users to `{ theme: "default", mode: "light", font: "sans", size: "md" }`.
  - Unified `Aa / Style` button opening a clean bottom sheet (mobile) / popover (desktop) with 6 visual swatch cards (`Default (Clean)`, `Hall of Echoes`, `White Tower Athenaeum`, `Chanis Gate Archive`, `Backlund Scriptorium`, `Mind Island Sanctuary`), Light/Dark toggle (for `default` & `scriptorium`), Font (`Sans` / `Serif`), and Size (`S` / `M` / `L`).

### 16B.2 Fast Incremental GitHub Vault Sync, IndexedDB Cache & Graph Builder
- [x] **Storage Adapter & Offline Cache (`frontend/src/lib/githubWiki.ts`, `frontend/src/lib/wikiDb.ts`, `frontend/src/lib/wikiGraph.ts`):**
  - Define a clean `WikiStorageAdapter` interface (GitHub implemented now; ready for Google Drive / in-app BYOK later).
  - Fetch the entire vault structure in **1 GitHub Git Trees API call** (`GET /repos/{owner}/{repo}/git/trees/{branch}?recursive=1`), cache pages (`wiki/**/*.md`) + `wiki/vault.json` in IndexedDB (`endeavor:wiki:v1:{userId}:...`) keyed by file `sha`, and only download files whose `sha` changed (plus remove deleted paths cleanly and purge on account deletion in `DangerZoneCard.tsx`).
  - Parse YAML frontmatter (`type`, `tags`, `aliases`, `updated`) and extract `[[wikilinks]]` (ignoring fenced code blocks) to build normalized `{ nodes, links, backlinks, folders, vaultConfig }` in memory.
  - Resolve node symbols via the **open-ended 4-level pipeline**:
    1. Built-in 6 archetypes (`hub`, `project`, `person`, `concept`, `chronicle`, `reference`)
    2. Custom archetypes defined in `wiki/vault.json` (`glyph` from ~20 reusable vector icons, or `icon`/`emoji`/`svg` + `color`, rendered inside each theme's signature medallion frame!)
    3. Folder-name heuristics & deterministic folder color hashing
    4. Graceful fallback to `concept` / framed monogram badge so unknown types never break.

### 16B.3 Obsidian-Style Reader (`remark-wiki-link`) & Interactive Graph View (`react-force-graph-2d`)
- [x] **NO Split View — Clean 2-Mode Toggle (`Graph View` ↔ `Reader`):**
  - Match the approved V2 visual prototype (`C:\Users\aviad\.gemini\antigravity\brain\5ab400aa-388c-498d-acde-49efb858dfd1\scratch\lotm-wiki-library-themes-v2-browser.html`): spacious full-canvas **Graph View** and clean **Reader** (no crowded 3-column split).
- [x] **Obsidian-Style Reading Room (`frontend/src/components/wiki/WikiReaderView.tsx`):**
  - Install `remark-wiki-link` and integrate clickable `[[Page]]`, `[[Page|Alias]]`, and `[[YYYY-MM-DD]]` links cleanly into `JournalMarkdownPreview` (via an optional `onWikiLinkClick` prop — strictly NO `rehype-raw` / raw HTML!).
  - Collapsible folder file tree (`Index & Log`, `Projects`, `People`, `Topics`, `Summaries`, plus any custom folders) with live search, Back / Forward navigation history, frontmatter metadata bar (archetype badge, `#tags`, last updated), **`◎ View Local Graph`** button, **Backlinks** section at the bottom, and full Hebrew + English BiDi.
- [x] **Obsidian-Style Interactive Graph View (`frontend/src/components/wiki/WikiGraphView.tsx`, `wikiGraphSymbols.ts`):**
  - Install `react-force-graph-2d` (lazy-loaded via `React.lazy` in its own chunk `wiki-graph-*`, excluded from upfront Workbox precache and cached on demand via `CacheFirst`).
  - Render custom on-theme vector symbols via `nodeCanvasObject` and themed edges (e.g., pulsing Spirit Threads in Hall of Echoes, rotating Astral Orrery rings in White Tower, Vault Grid in Chanis Gate, Banker's Lamp glow in Scriptorium, Memory Island halos in Mind Island, clean minimal circles in Default) + Zoom Level-of-Detail (LOD) simplification when zoomed far out on large vaults.
  - Support Global vs Local (1-hop neighbor) graph toggle, folder/category filter pills, node search, zoom/reset controls, hover/tap neighborhood highlighting, bottom preview bar (`Read Page →`), and double-click to open.
- [x] **6 Lazy-Loaded Wiki Theme Shells & On-Demand PWA Caching (`frontend/src/components/wiki/themes/`, `frontend/vite.config.ts`):**
  - Implement 6 `React.lazy` shells (`WikiDefaultShell`, `HallOfEchoesShell`, `WhiteTowerShell`, `ChanisGateShell`, `BacklundScriptoriumShell`, `MindIslandShell`) with per-theme CSS files (`wiki-theme-*.css`), explicit base ink colors on every surface, and offline error-boundary fallback to `WikiDefaultShell`.
  - Exclude optional LOTM wiki theme chunks (`**/wiki-theme-*.{js,css}`) and `**/wiki-graph-*.{js,css}` from Workbox `globPatterns` via `globIgnores`, covering them with `CacheFirst` `runtimeCaching` and pruning stale unused wiki theme chunks on switch (matching Phase 10.5).

### 16B.4 Phase 16B Verification & Doc Sync
- [x] Frontend: run `npm --prefix frontend run build` (`tsc -b && vite build`) with zero TypeScript or Vite errors; verify Workbox precache excludes `wiki-theme-*` and `wiki-graph-*` chunks, verify all 6 themes (Light/Dark where applicable), clickable `[[wikilinks]]` + `[[YYYY-MM-DD]]` jump to Journal, Backlinks, Back/Forward history, Global/Local Graph View, custom `vault.json` archetype rendering, and Hebrew+English BiDi.
- [x] Update `AGENTS.md`, `VISION.md`, and check off Phase 16B in `IMPROVEMENT_PLAN.md` per Rule #7.

### 16B.5 Phase 16B Review Fixes
- [x] **Fix React 19 impure nested `setState` in `frontend/src/components/WikiPanel.tsx`:**
  - Combine `history` and `historyIdx` into a single atomic `nav` state (`{ history: string[]; index: number }`) so `seed`, `navigateToPage`, `handleGoBack`, `handleGoForward`, and `handleOpenLocalGraph` perform pure single-state transitions with zero nested `setState` calls inside updater functions.
- [x] **Normalize `wiki/vault.json` colors to valid 6-digit hex (`frontend/src/lib/wikiGraph.ts`):**
  - Add a `normalizeHexColor(raw: string | undefined, fallback: string): string` helper that expands 3-digit `#rgb` → `#rrggbb`, validates `/^#[0-9a-fA-F]{6}$/`, and falls back to a valid 6-digit hex color before assigning `page.color` / `folder.color` so `CanvasGradient.addColorStop` (`${color}88`) in `wikiGraphSymbols.ts` can never throw `SyntaxError` on custom `vault.json` colors.
  - Remove the unused `customSvg` field if not rendered (keeping `wikiGraph.ts` lean).
- [x] **Make `.font-reading-sans` / `.font-reading-serif` available in Wiki without visiting Journal (`frontend/src/styles/wiki-base.css` or `frontend/src/index.css`):**
  - Define `.font-reading-sans` and `.font-reading-serif` in `index.css` (or `wiki-base.css`) so toggling Sans ↔ Serif in `WikiAppearanceSheet` works immediately even if `JournalPanel` / `journal-base.css` has not loaded yet.
- [x] **Guard `decodeURIComponent`, clear stale cache on empty repo, and deduplicate H1 titles (`JournalMarkdownPreviewImpl.tsx`, `githubWiki.ts`, `WikiReaderView.tsx`):**
  - Wrap `decodeURIComponent(href.slice(6))` in `JournalMarkdownPreviewImpl.tsx` in `try/catch` so malformed `%` sequences in `#wiki:` links never throw `URIError`.
  - In `githubWiki.ts`, call `await clearUserWikiData(userId)` before `saveCachedWikiMeta(...)` on HTTP `404`/`409` (empty repo/branch) so deleted cached files do not reappear on reload.
  - In `WikiReaderView.tsx`, strip a redundant leading `# <title>` line from `activePage.body` when it matches `activePage.title` (case-insensitively) so standard Obsidian pages don't show the title twice.
- [x] **Small performance trims (`frontend/src/lib/wikiDb.ts`, `frontend/src/components/WikiPanel.tsx`):**
  - Replace `Promise.all(matching.map((k) => get(k)))` in `wikiDb.ts` (`listCachedWikiFiles`) with a single batched `getMany<CachedWikiFile | undefined>(matching)` call.
  - Replace `formatDistanceToNow` from `date-fns` in `WikiPanel.tsx` with a tiny native `Intl.RelativeTimeFormat` helper to drop the extra `en-US` locale chunk from `WikiPanel`.
- [x] Run `npm --prefix frontend run build` (`tsc -b && vite build`) with zero errors and check off 16B.5.

### 16B.6 Graph View Camera Polish (`frontend/src/components/wiki/WikiGraphView.tsx`)
- [x] **Eliminate two-step zoom bounce on small graphs:**
  - In `fitGraphSafely`, compute the bounding box via `fg.getGraphBbox()` (when available and finite) and transition directly to `centerAt((x[0] + x[1]) / 2, (y[0] + y[1]) / 2, durationMs)` + `zoom(Math.min(1.2, Math.max(0.35, targetZoom)), durationMs)` using the padded viewport dimensions `(width - 136, height - 136)` — falling back to `zoomToFit(durationMs, 68)` only if `getGraphBbox()` returns `null`. This removes the delayed `fitClampTimerRef` timeout and the visible zoom-in-then-bounce-out animation on small graphs / Local view.
- [x] **Avoid overlapping fit animations on `Reset camera`:**
  - In the `Reset camera` button handler, check whether `folderFilter !== "all" || searchQuery.trim().length > 0`. If filters were active, reset them and let `handleEngineStop` auto-fit the newly unfiltered graph (avoiding a competing `fitGraphSafely(320)` call on the stale filtered graph); otherwise call `fitGraphSafely(320)` directly.
- [x] Run `npm --prefix frontend run build` (`tsc -b && vite build`) with zero errors and check off 16B.6.

---

## Phase 17: Codebase Consolidation, Deduplication & Frontend Unit Test Suite

> **Goal:** Eliminate ~1,000+ lines of frontend duplication across Journal and Wiki, break up oversized orchestrator components (`JournalPanel`, `IntegrationsCard`, `JournalMarkdownPreviewImpl`), shrink the on-demand syntax-highlighting chunk from `175 KB` → ~`50 KB`, polish minor backend consistency, and bring frontend test coverage up to production standard with `vitest` — with zero feature or visual changes.

### 17.1 Consolidate Duplicated Frontend Infrastructure
- [x] **Shared `ChunkErrorBoundary` & `createRetryableLazy` (`frontend/src/components/ui/ChunkErrorBoundary.tsx`, `frontend/src/lib/lazyRetry.ts`):**
  - Replace the 3 duplicated error-boundary classes (`PreviewChunkErrorBoundary` in `JournalMarkdownPreview.tsx`, `ThemeChunkErrorBoundary` in `JournalPanel.tsx`, `ChunkErrorBoundary` in `WikiPanel.tsx`) and duplicated `createRetryableLazy` / `createRetryableShell` helpers with one shared `ChunkErrorBoundary` and `createRetryableLazy`.
- [x] **Unified YAML frontmatter & GitHub helper utilities (`frontend/src/lib/frontmatter.ts`, `frontend/src/lib/wikiGraph.ts`, `frontend/src/lib/githubCommon.ts`, `githubJournal.ts`, `githubWiki.ts`):**
  - Extend `frontmatter.ts` (`parseYamlFrontmatter` / `parseInlineYamlArray`) to also parse `type`, `aliases`, `sources`, and `updated` (supporting both inline arrays and block lists), then remove the duplicated `parseInlineList` & `parseWikiFrontmatter` implementation from `wikiGraph.ts` so there is one single frontmatter parser across the frontend.
  - Extract shared `encodeUtf8Base64`, `decodeUtf8Base64`, and `buildGitHubHeaders` into `frontend/src/lib/githubCommon.ts` and reuse in both `githubJournal.ts` and `githubWiki.ts`.
- [x] **Generic hybrid preference hook (`frontend/src/hooks/useSyncedPreferences.ts`, `useJournalPreferences.ts`, `useWikiPreferences.ts`):**
  - Extract the shared `localStorage` + Cache Storage theme pruning + optimistic TanStack Query + background `PATCH` reconciliation engine into one generic `useSyncedPreferences<T, TPatch>(...)` hook, reducing `useJournalPreferences.ts` and `useWikiPreferences.ts` to thin typed wrappers (~40–50 lines each).
- [x] **Shared `<AppearanceSheet />` component (`frontend/src/components/ui/AppearanceSheet.tsx`, `JournalAppearanceSheet.tsx`, `WikiAppearanceSheet.tsx`):**
  - Extract the identical modal backdrop, Escape handler, theme swatch grid, Light/Dark toggle, Font toggle, and Size toggle into one shared `<AppearanceSheet />` driven by a `swatches` config array so `JournalAppearanceSheet` and `WikiAppearanceSheet` become thin config wrappers.

### 17.2 Modularize Oversized Components & Shrink Highlight Chunk
- [x] **Split `JournalPanel.tsx` (1,133 lines) into focused hooks (`frontend/src/hooks/useJournalSync.ts` or similar, `JournalPanel.tsx`):**
  - Extract the Drive/GitHub sync mutation, OAuth/PAT connect mutations, auto-pull/refocus effects, and selective sync picker trigger logic out of `JournalPanel.tsx` so `JournalPanel.tsx` focuses on layout, draft editing, and shell wiring (~500–600 lines max).
- [x] **Extract pure Markdown preprocessing from `JournalMarkdownPreviewImpl.tsx` (`frontend/src/lib/markdownPreprocess.ts`):**
  - Move `hasMathDelimiters`, `hasFencedCodeBlocks`, `normalizeLatexMath`, `extractHeadings`, `splitSpecialBlocks`, and `remarkDefinitionLists` out of `JournalMarkdownPreviewImpl.tsx` into `frontend/src/lib/markdownPreprocess.ts` so they are clean, decoupled, and directly unit-testable.
- [x] **Deduplicate `IntegrationsCard.tsx` (744 lines) & 6 Wiki shell headers:**
  - Extract a small reusable `<IntegrationRowCard />` inside `frontend/src/components/account/` to eliminate the 4x repeated status-badge/action-button/card wrapper boilerplate in `IntegrationsCard.tsx`.
  - Extract shared `WikiHeaderActions` (or `WikiViewToggle`) across the 6 wiki shells so the `Reader | Graph View` toggle, sync button, and `Aa / Style` button aren't copy-pasted 6 times while preserving every theme's exact styling and lazy chunks.
- [x] **Replace `rehype-highlight` with direct curated `lowlight` (`frontend/src/components/journal/markdownHighlightPlugins.ts`, `frontend/package.json`):**
  - Replace `rehype-highlight` (which statically pulls all 37 `lowlight/common` languages internally, bloating `journal-markdown-highlight-*.js` to `174.6 KB`) with a tiny ~25-line custom rehype plugin calling `createLowlight(CURATED_LANGUAGES)` directly (and remove `rehype-highlight` from `package.json`, adding `lowlight` explicitly if needed), shrinking `journal-markdown-highlight-*.js` to ~`50–70 KB` while preserving identical syntax highlighting and `.hljs` classes.

### 17.3 Backend Consistency & Hardening
- [x] **Add `Cache-Control: no-store` to Calendar OAuth redirects (`backend/app/routers/calendar.py`):**
  - Set `Cache-Control: no-store` and `Pragma: no-cache` on `/api/calendar/auth/start` and `/api/calendar/auth/callback` (matching `routers/journal.py` and `routers/wiki.py`).
- [x] **Align GitHub PAT service location (`backend/app/services/github_pat.py`, `backend/app/github_journal.py`):**
  - Move the shared GitHub PAT logic (now serving both Journal `github` and Wiki `github_wiki`) into `backend/app/services/github_pat.py` (matching `services/google_oauth.py` and `services/todo_service.py`), updating router and test imports cleanly (remove the misleading `github_journal.py` filename).

### 17.4 Frontend Unit Test Suite (`vitest`)
- [x] **Add `vitest` (`frontend/package.json`) and unit tests for pure frontend engines (`frontend/src/lib/__tests__/`):**
  - Install `vitest` as a devDependency and add `"test": "vitest run"` to `frontend/package.json`.
  - Write fast, focused unit tests covering:
    - `frontmatter.ts`: quoted/unquoted values, inline JSON arrays with commas, block lists, `logged_activity`, `aliases`, `sources`, `type`.
    - `journalActivityLog.ts`: `extractActivityLog` (fence-awareness, stopping on headings & `---` conflict copies), `appendDiaryBlockBeforeActivityLog`, `appendLinesToActivityLog`, `formatTaskActivityLine`, `isCalendarEventEnded`.
    - `wikiGraph.ts`: `normalizeHexColor` (`#rgb`, `#rrggbb`, invalid CSS names), `extractWikiLinks` (aliases, `#heading`, fenced code ignored, `[[TOC]]` ignored), `buildWikiVaultGraph` (backlinks, `[[YYYY-MM-DD]]` journal nodes, custom `vault.json` archetypes, case-insensitive alias resolution).
    - `markdownPreprocess.ts`: `hasMathDelimiters` (ignoring code blocks & single `$50`), `normalizeLatexMath`, `splitSpecialBlocks` (`[[TOC]]`, `<details>`).
    - `themes/types.ts`: `splitEntrySections` (`isActivityLog: true` at bottom), `countDiaryNotes` (excludes Activity Log), `buildEntrySnippet` (prefers diary prose over activity bullets).

### 17.5 Phase 17 Verification
- [x] Backend: run `pytest -v` — all 34+ tests pass (including Calendar `no-store` assertion).
- [x] Frontend: run `npm --prefix frontend run test` (`vitest run`) — all unit tests pass; run `npm --prefix frontend run build` (`tsc -b && vite build`) with zero errors and report updated chunk sizes (confirming `journal-markdown-highlight-*.js` dropped significantly) and total LOC trimmed.
- [x] Update `AGENTS.md` (reflecting `services/github_pat.py` and `vitest` test command) and check off Phase 17 in `IMPROVEMENT_PLAN.md` per Rule #7.

### 17.6 Phase 17 Review Polish
- [x] **Stabilize sync listener dependencies (`frontend/src/hooks/useJournalSync.ts`):**
  - Destructure `const { mutate: runSync, isPending: isSyncPending } = syncMutation` and mirror `isSyncPending` in a ref (`isSyncPendingRef`) for the `focus`/`visibilitychange` listener, so the event-listener `useEffect` depends only on `[isStorageConnected, runSync]` instead of re-attaching listeners on every `syncMutation` state transition, and update the remaining effects/callbacks to reference `runSync` / `isSyncPending` instead of the full `syncMutation` object.
- [x] **Avoid false-positive auto-highlighting on explicit unknown or `nohighlight` code fences (`frontend/src/components/journal/markdownHighlightPlugins.ts`):**
  - Lowercase `lang` before calling `lowlight.registered(lang)`.
  - Skip highlighting when `classes` contains `nohighlight`/`no-highlight` or `lang` is `"nohighlight"`/`"no-highlight"`.
  - When an explicit `lang` is specified (`lang !== null`) and not registered in the curated `lowlight` set, leave the block unhighlighted (plain code with `.hljs` styling) instead of running `lowlight.highlightAuto(rawCode)`; only call `lowlight.highlightAuto(rawCode)` for unlabeled fenced blocks (`lang === null`).
- [x] Run `npm --prefix frontend run test` and `npm --prefix frontend run build` with zero errors, and check off 17.6 in `IMPROVEMENT_PLAN.md`.

### 17.7 Bounded Scroll All Review Fixes (`JournalStreamList.tsx` & `QuillNotebookShell.tsx`)
- [x] **Fix `useAutoScrollStreamBottom` StrictMode / pre-frame cancellation bug (`frontend/src/components/journal/shared/JournalStreamList.tsx`):**
  - Move `hasScrolledRef.current = true` and `lastCountRef.current = entryCount` *inside* the `requestAnimationFrame` callback (right after `el.scrollTop = el.scrollHeight` runs when `el` is present), so React `<StrictMode>` double-invocation or a pre-frame re-render cancelling `rafId` does not permanently suppress the initial scroll-to-bottom.
- [x] **Keep initial bottom scroll pinned during lazy Markdown chunk expansion (`frontend/src/components/journal/shared/JournalStreamList.tsx`):**
  - When the initial auto-scroll runs, attach a short-lived `ResizeObserver` on the scroll container's child content wrapper (or observe `el` + its first element child) that re-applies `el.scrollTop = el.scrollHeight` as lazy `JournalMarkdownPreviewImpl` content finishes rendering, disconnecting automatically after ~500ms or immediately on any user scroll/interaction (`wheel`, `touchstart`, `pointerdown`, `keydown`) and on effect cleanup.
- [x] **Add keyboard accessibility to bounded Scroll All containers (`JournalStreamList.tsx` & `QuillNotebookShell.tsx`):**
  - Add `tabIndex={0}` and `aria-label` (`aria-label={heading}` in `JournalStreamList.tsx`, `aria-label="All Notebook Pages"` in `QuillNotebookShell.tsx`) to the `overflow-y-auto` scroll container so keyboard users can focus and scroll the stream with Arrow/Page keys.
- [x] Run `npm --prefix frontend run test` and `npm --prefix frontend run build` with zero errors, and check off 17.7 in `IMPROVEMENT_PLAN.md`.

---

## Phase 18: Bidirectional Journal Storage Migration (`Google Drive ↔ GitHub`)

> **Goal:** Let users migrate their journal entries safely between **Google Drive** and **GitHub** directly from the browser (zero backend changes, zero diary text on Render/Neon, non-destructive backup preserved on the old platform).

### 18.1 Storage Client Exports & Client-Side Migration Engine (`githubJournal.ts`, `journalMigration.ts`)
- [x] **Export matching low-level helpers from `frontend/src/lib/githubJournal.ts`:**
  - Export `listRemoteGitHubEntries`, `fetchRemoteGitHubFile`, and `uploadEntryToGitHub` (wrapping `putGitHubFile` with clean `sha` handling) alongside `googleDriveJournal.ts`'s existing `listRemoteEntries`, `fetchRemoteEntryContent`, and `uploadEntryToDrive`.
- [x] **Create `frontend/src/lib/journalMigration.ts`:**
  - **Dry-run planner (`planJournalMigration(userId, direction)`):**
    - Read-only scan listing all dates on Source, all dates on Target, and any unsynced local IndexedDB drafts (`dirty: true` or local-only).
    - Classify dates into `toCreate`, `conflicts` (present on both Source and Target), `localUnsynced`, and `targetOnlyCount` without modifying any files.
  - **Sequential cancellable executor (`executeJournalMigration(userId, plan, options, onProgress)`):**
    - Support `conflictPolicy: "skip" | "merge" | "overwrite"`, `includeLocalUnsynced: boolean`, optional `onlyDates?: string[]` (for retrying failed dates), and `signal?: AbortSignal`.
    - Copy entries sequentially (with a ~150ms pacing delay between GitHub `PUT` commits to avoid branch-ref races / secondary rate limits), preserving full frontmatter (`title`, `bookmarked`, `loggedActivityIds`, `updatedAt`) and Markdown body.
    - On `"merge"`, compare normalized bodies first (skipping silently if already identical; otherwise merging cleanly with `### Migrated Copy (<Source>)` and unioning `loggedActivityIds` & `bookmarked`).
    - Update local IndexedDB metadata via serialized `updateLocalEntry` to record the destination's `githubSha` or `driveFileId`/`driveModifiedTime` without clobbering mid-flight edits.
    - **Strictly non-destructive:** Never delete files from the source provider.
    - Isolate per-entry non-auth failures into `failed: Array<{ date: string; message: string }>` while re-throwing `DriveReconnectRequiredError` / `GitHubReconnectRequiredError` immediately.

### 18.2 Account Integrations UI & Migration Wizard Modal (`JournalMigrationModal.tsx`, `IntegrationsCard.tsx`)
- [x] **Create `frontend/src/components/account/JournalMigrationModal.tsx`:**
  - Native `<dialog>` modal (`p-0` backdrop-safe pattern matching `ConfirmDialog.tsx`) with 3 clean stages:
    1. **Scan & Configure:** Direction toggle (`Google Drive → GitHub` / `GitHub → Google Drive`, defaulting from active provider to the other), dry-run counts preview, conflict rule selector (**Skip existing (Recommended)** | **Keep both (Merge)** | **Overwrite**), **"Include unsynced drafts from this device"** checkbox, **"Switch active Journal storage to <Target> when finished"** checkbox (checked by default), and clear reassurance that source files are never deleted.
    2. **Migrating:** Live progress bar (`Migrating X of N · YYYY-MM-DD`), running counters (`Copied`, `Merged`, `Skipped`), and a **Cancel** button.
    3. **Summary:** Final tally, list of any failed dates with a 1-tap **Retry Failed** button, and automatic storage switch if selected and no fatal errors occurred.
- [x] **Wire into `frontend/src/components/account/IntegrationsCard.tsx`:**
  - Show a compact **`Migrate Entries (Drive ↔ GitHub)`** button in the Journal Storage section whenever both Google Drive and GitHub are connected.
  - Refresh local Journal state / switch active provider cleanly on completion.

### 18.3 Phase 18 Verification & Tests
- [x] Add unit tests in `frontend/src/lib/__tests__/journalMigration.test.ts` covering `planJournalMigration` classification (`toCreate`, `conflicts`, `localUnsynced`), all 3 conflict policies (`skip`, identical-body `merge`, differing-body `merge`, `overwrite`), `AbortSignal` cancellation, per-entry error isolation + retry, and immediate stop on reconnect-required errors.
- [x] Run `npm --prefix frontend run test` (`vitest run`) and `npm --prefix frontend run build` (`tsc -b && vite build`) with zero errors.
- [x] Update `AGENTS.md` and check off Phase 18 in `IMPROVEMENT_PLAN.md` per Rule #7.

### 18.4 Phase 18 Review Fixes (`IntegrationsCard.tsx`, `journalMigration.ts`, `JournalMigrationModal.tsx`)
- [x] **Remove duplicate `<JournalMigrationModal />` mounts & lazy-load modal (`frontend/src/components/account/IntegrationsCard.tsx`):**
  - Remove the 3 duplicate `<JournalMigrationModal />` instances (lines 653–721 currently mount 4 identical modals simultaneously above each `<ConfirmDialog>`).
  - `React.lazy`-load `JournalMigrationModal` and render it only when `showMigrationModal` is `true` inside `<Suspense fallback={null}>` so `AccountPanel-*.js` stays lean (~`27 KB` instead of `52 KB`) for users who are not migrating.
- [x] **Respect `conflictPolicy` on GitHub SHA-conflict retry (`frontend/src/lib/journalMigration.ts`, `frontend/src/lib/__tests__/journalMigration.test.ts`):**
  - In the `if (putRes.conflict)` branch of `executeJournalMigration`:
    - When `conflictPolicy === "skip"`, do **not** overwrite the newly discovered remote file—increment `skipped` and `completed`, call `emitProgress(date)`, and `continue`.
    - When `conflictPolicy === "merge"` merges against `latestRemote`, set `didMerge = true` so the summary tallies it under `merged` instead of `copied`.
  - Add unit test coverage in `journalMigration.test.ts` for both late-conflict `"skip"` (no overwrite) and late-conflict `"merge"` (`merged: 1, copied: 0`).
- [x] **Defer auto-switch when partial failures exist & preserve partial failures on reconnect abort (`frontend/src/components/account/JournalMigrationModal.tsx`, `frontend/src/lib/journalMigration.ts`):**
  - Only invoke `onSwitchActiveProvider(plan.targetProvider)` when `switchAfter && !execResult.cancelled && combinedResult.failed.length === 0 && activeProviderRef.current !== plan.targetProvider`. When `switchAfter` is checked and `result.failed.length > 0`, show a brief note in Stage 3 that active storage was kept on the source provider until *Retry Failed* succeeds.
  - Preserve any earlier per-entry failures in the summary if a subsequent entry throws `DriveReconnectRequiredError` / `GitHubReconnectRequiredError` (e.g., include `failures` in `JournalMigrationProgress` or track failed entries alongside progress).
- [x] **Harden modal lifecycle & mobile viewport ergonomics (`frontend/src/components/account/JournalMigrationModal.tsx`):**
  - Add an unmount cleanup effect (`useEffect(() => () => { abortRef.current?.abort(); scanRequestIdRef.current += 1; }, [])`) and guard post-await state updates / `onSwitchActiveProvider` when `isMountedRef.current === false` so pressing browser Back mid-migration cleanly aborts and never mutates state after unmount.
  - Add `max-h-[90dvh] overflow-y-auto` to the `<dialog>` (or inner content wrapper) so Stage 1 stays scrollable and never clips the *Start Migration* button on smaller phones.
- [x] Run `npm --prefix frontend run test` and `npm --prefix frontend run build` (confirming `AccountPanel-*.js` drops back down near ~`27–30 KB` with zero errors) and check off 18.4 in `IMPROVEMENT_PLAN.md`.

---

## Phase 19: Wiki Compiler JSON Repair & `thoughts` Archetype Polish

### 19.1 Review Polish (`compile_wiki.py`, `test_wiki_backend.py`, `wikiGraph.ts`)
- [x] **Escape all RFC 8259 control characters (`< 0x20`) inside JSON strings (`wiki-vault-template/scripts/compile_wiki.py`):**
  - In `_repair_llm_json`, add an `elif ord(ch) < 0x20: out.append(f"\\u{ord(ch):04x}")` branch right after the `\n` / `\r` / `\t` checks so stray control characters (e.g., `\x0b`, `\x0c`, `\x1b`) inside LLM-emitted JSON strings never break `model_validate_json`.
- [x] **Test literal unescaped newlines/control chars in `parse_llm_output` (`backend/tests/test_wiki_backend.py`):**
  - In `test_compile_wiki_repairs_invalid_json_escapes_from_llm`, include an actual raw unescaped newline (`"\n"`, not `"\\n"`) and a raw tab/control char inside the JSON string fixture so the control-character repair branches of `_repair_llm_json` are directly exercised by pytest.
- [x] **Add `thoughts` fallback heuristic in `frontend/src/lib/wikiGraph.ts`:**
  - Add `thoughts: { archetype: "concept", label: "Thoughts", color: "#f472b6" }` (or register `thought` fallback metadata consistently) in `FOLDER_HEURISTICS` so vaults that adopt `wiki/thoughts/` without updating `vault.json` still render with the `#f472b6` color and `"Thoughts"` folder label (while vaults with `vault.json` continue using `glyph: "lightbulb"` and `type: "thought"`).
- [x] Run backend `pytest -v`, `npm --prefix frontend run test`, and `npm --prefix frontend run build` with zero errors, and check off Phase 19 in `IMPROVEMENT_PLAN.md`.

---

## Phase 20: Librarian Annotations (External Knowledge + Optional Live Web Search) & Styled Callouts

> **Goal:** Let the AI Wiki Librarian enrich vault pages with helpful background knowledge and optional live web research while keeping its additions visually and structurally separated from the user's own journal facts via Obsidian-compatible `> [!librarian]` callout annotations.

### 20.1 Vault Constitution & Librarian Skills (`wiki-vault-template/wiki/SCHEMA.md`, `wiki/skills/{ingest,synthesize,lint}.md`)
- [x] **Define the Librarian Annotations contract in `wiki-vault-template/wiki/SCHEMA.md` and `wiki-vault-template/wiki/skills/ingest.md` (plus `synthesize.md` / `lint.md`):**
  - Enforce a strict separation between **user-sourced journal facts** (always cited with `[[YYYY-MM-DD]]`) and **Librarian-added external context** (model knowledge or web search results).
  - Require every Librarian addition to be placed inside an Obsidian-compatible callout block:
    ```markdown
    > [!librarian] Librarian Annotation
    > External context, definitions, background info, or clickable web sources added by the Librarian.
    ```
  - Enforce a **privacy guardrail**: only add external knowledge or perform web searches for **public topics** (books, authors, frameworks, concepts, places, general health/science facts, tools). Never search the web for private personal names, private relationships, personal medical details, or `#no-wiki` content, and never invent unstated personal facts about real people in the user's life.
  - When live web search is disabled, allow concise model-knowledge Librarian Annotations without fabricating URLs; when live web search is enabled, include clickable Markdown source links `[Title](https://...)` inside the callout.

### 20.2 Optional Live Web Search Grounding (`wiki-vault-template/scripts/compile_wiki.py`, `.github/workflows/nightly-wiki.yml`)
- [x] **Add opt-in `ENABLE_WEB_SEARCH` support in `wiki-vault-template/scripts/compile_wiki.py` and `.github/workflows/nightly-wiki.yml`:**
  - Wire `ENABLE_WEB_SEARCH: ${{ vars.ENABLE_WEB_SEARCH || 'false' }}` in `nightly-wiki.yml` and parse boolean env values (`1`, `true`, `yes`, case-insensitive) in `resolve_ai_config()`.
  - When `enable_web_search` is enabled in `call_llm()`:
    - For `gemini/` / `google/` models: enable Google Search grounding (`tools=[{"googleSearch": {}}]`) and omit `response_format={"type": "json_object"}` when grounded tools are active (relying on the JSON system prompt + existing `_repair_llm_json()` / `parse_llm_output()` parser so Gemini does not reject JSON-mode + search-grounding combinations).
    - For other supported LiteLLM providers (`openai/`, `anthropic/`, `openrouter/`, etc.): pass provider-compatible search options with `drop_params=True`.
    - Add a clean fallback: if the provider rejects web search parameters at runtime, log a clear warning and retry once without web search so nightly runs never break.
  - Inject an explicit status line into `_build_prompt()` informing the Librarian whether live web search is active or inactive for the current run.
  - Keep `ENABLE_WEB_SEARCH` disabled by default (`false`) so existing vaults remain 100% backward-compatible.

### 20.3 Styled Callout Rendering in Endeavor (`JournalMarkdownPreviewImpl.tsx`, `journal-markdown.css`)
- [x] **Render Obsidian-style callouts (`[!librarian]`, `[!warning]`, `[!note]`, `[!tip]`, `[!info]`) cleanly in `frontend/src/components/journal/JournalMarkdownPreviewImpl.tsx` & `frontend/src/styles/journal-markdown.css`:**
  - Extract a pure, unit-testable helper (e.g., in `frontend/src/lib/markdownPreprocess.ts`) to detect callout markers on `blockquote` children (`[!librarian]`, `[!warning]`, `[!note]`, `[!tip]`, `[!info]` with optional custom title) while leaving normal blockquotes untouched—strictly **without** `rehype-raw` or `dangerouslySetInnerHTML`.
  - Render `> [!librarian]` blocks with a distinct **Librarian Annotation** header badge/icon (e.g., `Sparkles` or `BookOpen` from `lucide-react`), accent border, and subtle tinted background so users can immediately distinguish Librarian additions from their own journal facts across Light/Dark modes, all 6 Wiki themes, and Hebrew+English BiDi (`dir="auto"`).
  - Style `> [!warning]` (used for `Contradiction / Evolution` callouts in `SCHEMA.md`) and standard `[!note]` / `[!tip]` / `[!info]` callouts cohesively using CSS variables compatible with all Journal & Wiki themes.

### 20.4 Phase 20 Verification, Tests & Docs
- [x] Backend / compiler tests (`backend/tests/test_wiki_backend.py`): test `ENABLE_WEB_SEARCH` config parsing, Gemini Google Search grounding kwargs (including omitting `response_format` when tools are active and graceful non-search fallback on provider error), and system prompt Librarian Annotation instructions.
- [x] Frontend tests (`frontend/src/lib/__tests__/`): add unit tests covering Obsidian callout detection (`[!librarian]`, `[!warning]`, custom titles, default titles, non-callout blockquotes).
- [x] Run `pytest -v`, `npm --prefix frontend run test`, and `npm --prefix frontend run build` with zero errors.
- [x] Update `AGENTS.md`, `VISION.md` (move Librarian Annotations from Planned to Current Capabilities), `SETUP_WIKI.md` (confirm final `ENABLE_WEB_SEARCH` & annotation behavior), and check off Phase 20 in `IMPROVEMENT_PLAN.md` per Rule #7.

### 20.5 Phase 20 Review Fixes (`compile_wiki.py`, `markdownPreprocess.ts`, Tests)
- [x] **Harden web-search fallback prompt, non-JSON recovery, and auth-error pass-through (`wiki-vault-template/scripts/compile_wiki.py`, `backend/tests/test_wiki_backend.py`):**
  - Extract the `web_search_status_line` helper so `call_llm` accepts an optional `fallback_system_prompt: Optional[str] = None` (passed from `main()` via `_build_prompt(..., enable_web_search=False)` when `enable_web_search` is `True`), ensuring the non-search retry tells the model *"Live web search is INACTIVE... NEVER invent or fabricate URLs"* instead of reusing the `"ACTIVE"` prompt.
  - Move `raw_content` extraction and `parse_llm_output(raw_content)` inside the `enable_web_search` `try` block so if a grounded Gemini call (without `response_format`) returns non-JSON prose or an empty message, `call_llm` retries once cleanly in strict `response_format={"type": "json_object"}` mode using `fallback_system_prompt`—while still **immediately re-raising** `UnsafeWikiPathError` / path-traversal validation failures and provider auth/quota errors (`getattr(exc, "status_code", None) in (401, 403, 429)`).
  - Add unit test coverage in `backend/tests/test_wiki_backend.py` asserting: (a) non-search retry uses `fallback_system_prompt`, (b) grounded non-JSON prose triggers fallback to JSON-mode and succeeds, and (c) 401/429 errors fail fast without a misleading retry.
- [x] **Handle inline-formatted custom callout titles cleanly (`frontend/src/lib/markdownPreprocess.ts`, `frontend/src/lib/__tests__/markdownPreprocess.test.ts`):**
  - In `remarkObsidianCallouts`, when `parsed.restText === ""` and the first text node did not end with `\n`, consume any following sibling inline nodes on line 1 up to the first `\n` or `break` node into the callout title (extracting their plain text) so titles like ``> [!librarian] About `React` `` don't leak `` `React` `` into the callout body.
  - Add a unit test in `markdownPreprocess.test.ts` covering a custom callout title containing inline formatting followed by body text.
- [x] Run backend `pytest -v`, `npm --prefix frontend run test`, and `npm --prefix frontend run build` with zero errors, and check off 20.5 in `IMPROVEMENT_PLAN.md`.

---

## Phase 21: Free Python-Side Web Search & Substantive Librarian Annotations (`--mode enrich`)

> **Goal:** Give any free BYOK model (including `gemini/gemini-3.5-flash-lite`) real, \$0 / no-credit-card web access from Python inside GitHub Actions—bypassing paid native Google Search Grounding—and generate genuinely meaningful `> [!librarian]` prose annotations tailored to each document (not bare link dumps).

### 21.1 Free Python Web Search Client (`wiki-vault-template/scripts/web_search.py`, `scripts/requirements.txt`)
- [x] **Implement a clean, zero-credit-card search module (`wiki-vault-template/scripts/web_search.py`):**
  - Support `WEB_SEARCH_BACKEND` (`auto` | `tavily` | `ddgs` | `wikipedia`, default `auto`):
    1. **Tavily Free Tier** (`1,000` free credits/month, no credit card) when `TAVILY_API_KEY` is set — calls `https://api.tavily.com/search` (`search_depth="basic"`, `max_results=4`) returning clean titles, URLs, and full paragraph excerpts.
    2. **Free Keyless Fallback (`ddgs` + Wikipedia REST API EN/HE):** Uses `ddgs` (`pip install ddgs`) for live web snippets + `en.wikipedia.org` / `he.wikipedia.org` REST summary API for reliable bilingual background context with zero API keys required.
  - Add safe timeouts, polite rate-limiting, deduplication by URL, and strict character caps per snippet so Flash-Lite context stays fast and clean.
  - Add `ddgs` and `requests` to `wiki-vault-template/scripts/requirements.txt`.

### 21.2 Dedicated `--mode enrich` Pass & `wiki/skills/enrich.md` (`compile_wiki.py`, `.github/workflows/nightly-wiki.yml`, `SETUP_WIKI.md`)
- [x] **Create `wiki-vault-template/wiki/skills/enrich.md`:**
  - Instruct the Librarian to write **substantive, document-specific `> [!librarian]` callout annotations** — NEVER bare link lists:
    - Tie every annotation directly to concepts, tools, books, trade-offs, or questions mentioned in the user's document (2–5 sentences of real explanatory value, practical context, or helpful nuance).
    - Cite only verified URLs returned by Python's web search results (inline `[Source](https://...)` links inside/under the callout — never fabricate URLs).
    - Match the page's natural language (English, Hebrew, or bilingual).
    - Preserve all user/journal notes completely untouched; only add or refresh clearly marked `> [!librarian]` callouts and stamp `enriched: YYYY-MM-DD` in YAML frontmatter.
- [x] **Add `--mode enrich` (and optional post-ingest enrichment) to `wiki-vault-template/scripts/compile_wiki.py`:**
  - **Hard Privacy Filter in Python (before any web search runs):** Only select pages whose frontmatter `type` is in public knowledge archetypes (`concept`, `reference`, `book`, `decision`, `theme`, `project`), strictly excluding `person`, `chronicle`, `hub`, `SCHEMA.md`, `index.md`, `log.md`, and anything tagged `#no-wiki` or `no-enrich` / `#no-enrich`. Skip already-enriched pages whose `enriched` date >= `updated` date unless `--force-enrich` is passed (cap per run via `ENRICH_MAX_PAGES`, default `5`).
  - **2-Step Tool-Free Pipeline (100% compatible with `gemini/gemini-3.5-flash-lite` in strict JSON mode):**
    - *Pass 1 (Query Planning):* Send the page's title + non-private summary to the LLM (`response_format={"type": "json_object"}`) to produce 1–3 short, strictly impersonal web search queries.
    - *Pass 2 (Search + Substantive Annotation):* Run Python `web_search.py` on those queries, then feed the page + retrieved text excerpts + `wiki/skills/enrich.md` to the LLM (`response_format={"type": "json_object"}`) to output the updated Markdown containing meaningful `> [!librarian]` annotations.
  - Update `.github/workflows/nightly-wiki.yml` to expose `enrich` in `workflow_dispatch` mode choices, pass optional `TAVILY_API_KEY` + `WEB_SEARCH_BACKEND` + `ENRICH_MAX_PAGES` env vars, and optionally run `--mode enrich` after nightly `ingest` when `ENABLE_WEB_ENRICH` is enabled.
  - Update `SETUP_WIKI.md` documenting how to use `gemini/gemini-3.5-flash-lite` + free `ddgs`/Wikipedia (zero setup) or optional free `TAVILY_API_KEY` (no credit card).

### 21.3 Phase 21 Verification & Doc Sync
- [x] Add unit tests in `backend/tests/test_wiki_backend.py` covering: (a) privacy filter skipping `person`, `chronicle`, `hub`, `#no-wiki`, and `#no-enrich` pages, (b) `web_search.py` Tavily vs `ddgs`/Wikipedia fallback with mocked HTTP responses, (c) `--mode enrich` 2-step flow running cleanly in strict JSON mode (no `googleSearch` tool param sent to `gemini/gemini-3.5-flash-lite`), and (d) `enriched` frontmatter skipping unchanged pages.
- [x] Run `pytest -v` with zero errors, update `AGENTS.md` / `VISION.md` / `SETUP_WIKI.md`, and check off Phase 21 in `IMPROVEMENT_PLAN.md` per Rule #7.

### 21.4 Phase 21 Review Fixes (`compile_wiki.py`, `web_search.py`, `nightly-wiki.yml`, `enrich.md`, Tests)
- [x] **Deterministic annotation splicing & programmatic URL verification (`wiki-vault-template/scripts/compile_wiki.py`, `wiki/skills/enrich.md`):**
  - Change Pass 2 (`enrich_single_page`) so the LLM returns **only** the new `> [!librarian]` callout block(s) via a small Pydantic schema (e.g., `EnrichAnnotationOutput` with `annotations: str`, `summary: str`, `skip_reason: str`), rather than echoing back the entire wiki page.
  - Validate programmatically in Python that:
    1. `annotations` actually contains at least one `> [!librarian]` callout (returning `None` / skipping if empty or missing).
    2. Every `http(s)://...` URL cited in `annotations` matches a normalized URL returned by `web_search.py` for this page (rejecting/skipping or stripping unverified/fabricated URLs; never writing hallucinated links).
  - Deterministically splice/replace only the `## Librarian Annotations` section at the bottom of the original `raw_content` (leaving the user's original frontmatter, body, headings, and `[[YYYY-MM-DD]]` citations **100% byte-for-byte untouched**) and stamp `enriched: YYYY-MM-DD` via `stamp_enriched_frontmatter`. Update `wiki/skills/enrich.md` to match.
- [x] **Protect nightly `ingest` commits from post-ingest `enrich` failures & accept case-insensitive `ENABLE_WEB_ENRICH` (`wiki-vault-template/.github/workflows/nightly-wiki.yml`):**
  - Normalize `ENABLE_WEB_ENRICH` case-insensitively (`true|1|yes|on`) to match `_parse_bool_env()`.
  - Isolate optional post-ingest `--mode enrich` so a non-zero exit logs a warning (`continue-on-error: true` in its own step or guarded shell command) and still runs `Commit updated wiki pages` for the completed `ingest`.
- [x] **Preserve already-enriched pages on mid-batch `429` rate limit (`wiki-vault-template/scripts/compile_wiki.py`):**
  - In `run_enrich_mode`, keep failing fast on `401` / `403` / `UnsafeWikiPathError`, but on HTTP `429` log a warning, `break` out of the candidate loop, and still call `apply_updates` for any pages already collected in `updates` (only re-raising if `updates` is empty).
- [x] **Hardening & hygiene (`compile_wiki.py`, `web_search.py`, `SETUP_WIKI.md`, `test_wiki_backend.py`):**
  - Explicitly add `"thought"` to `EXCLUDED_ENRICH_ARCHETYPES`, mention it in `SETUP_WIKI.md`, and assert `wiki/thoughts/*.md` is skipped in `test_enrich_privacy_filter_and_freshness_skip`.
  - Pass an explicit `timeout=90` to `litellm.completion` in `call_llm` and `_call_llm_json`.
  - Avoid reading/parsing eligible files twice inside `select_enrich_candidates`.
  - Pass Tavily auth via `Authorization: Bearer <key>` header in `web_search.py` (`search_tavily`) instead of embedding `api_key` in the JSON body.
  - Update & expand `backend/tests/test_wiki_backend.py` to test: (a) deterministic user-body preservation + replacing existing `## Librarian Annotations`, (b) rejection of hallucinated URLs not in search results, (c) mid-batch `429` committing already-completed enrichments, and (d) `thought` page exclusion.
- [x] Run backend `pytest -v` with zero errors and check off 21.4 in `IMPROVEMENT_PLAN.md`.

---

## Phase 22: AI Librarian Resilience — Transient Backoff Retries, Ordered Model Failover & Updated Default Model

> **Goal:** Make the BYOK AI Wiki Librarian (`wiki-vault-template/scripts/compile_wiki.py` and `.github/workflows/nightly-wiki.yml`) resilient against Gemini Free-Tier `503 Service Unavailable` spikes, `429` quota limits, and retired model IDs (`404 NOT_FOUND`) across both `ingest`/`lint`/`synthesize` (`call_llm`) and `--mode enrich` (`_call_llm_json`).

### 22.1 Configuration, Updated Default Model & Cross-Provider Key Resolution (`compile_wiki.py`)
- [x] **Update `DEFAULT_AI_MODEL`:**
  - Replace the retired `gemini/gemini-2.5-flash` default with `gemini/gemini-3.5-flash-lite` in `DEFAULT_AI_MODEL` and the module docstring of `wiki-vault-template/scripts/compile_wiki.py`.
- [x] **Extend `resolve_ai_config(env=None)` with retry & failover settings:**
  - Parse `AI_FALLBACK_MODELS` (comma-separated LiteLLM model IDs, trimming whitespace, dropping blanks, deduplicating while preserving order, and skipping duplicates of the primary `model`) into `fallback_models: list[str]`.
  - Parse `AI_MAX_RETRIES` (non-negative integer, default `DEFAULT_AI_MAX_RETRIES = 3`, clamped safely so invalid strings fall back to `3` and `0` disables retries) into `max_retries: int`.
  - Extract a clean `resolve_api_key_for_model(model: str, env: Mapping[str, str], *, is_primary: bool = True, explicit_api_key: Optional[str] = None) -> Optional[str]` helper supporting `GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, and `GROQ_API_KEY`:
    - For the **primary model**: honor explicit `AI_API_KEY` first, then the matching provider key, then the general provider fallback list (preserving full backward compatibility).
    - For a **fallback model** on a **different provider** (e.g., `gemini/...` -> `groq/...` or `openrouter/...`): prefer that fallback model's matching provider-specific key first (`GROQ_API_KEY`, `OPENROUTER_API_KEY`, etc.), falling back to `AI_API_KEY` only if the provider-specific key is unset (or when staying on the same provider). Store resolved per-model keys (or a `provider_keys` snapshot) in `cfg` so failover never loses access to `env` when `cfg` is passed directly.
    - Scope `AI_API_BASE` cleanly so a custom base URL set for the primary model is only sent on same-provider candidates unless explicitly appropriate.

### 22.2 Transient Retry with Exponential Backoff & Ordered Model Failover (`compile_wiki.py`)
- [x] **Error Classification Helpers & Injectable Sleep:**
  - Add a module-level `_sleep = time.sleep` helper (or optional `sleep_fn` hook) and backoff schedule `DEFAULT_RETRY_BACKOFF_SECONDS = (5, 15, 30)` so unit tests execute instantly without real delays.
  - Classify exceptions cleanly using both `getattr(exc, "status_code", None)` and exception types/names (working with both real `litellm` exceptions and lightweight test fakes):
    - **Hard fail-fast (NEVER retry, NEVER failover):** `UnsafeWikiPathError`, `ValidationError` (outside grounded non-JSON prose recovery), and HTTP `401` / `403` (`AuthenticationError`, `PermissionDeniedError`).
    - **Immediate failover (NO backoff wait on the same model; advance directly to next fallback model if available, or raise immediately if none remain):** HTTP `429` (`RateLimitError`) and HTTP `404` (`NotFoundError`).
    - **Transient retryable (exponential backoff up to `max_retries`, then advance to next fallback model if exhausted):** HTTP `502`, `503`, `504` (`ServiceUnavailableError`, `BadGatewayError`), `TimeoutError`, `ConnectionError`, and LiteLLM `Timeout` / `APIConnectionError`.
- [x] **Unified Resilience Wrapper Shared by `call_llm` and `_call_llm_json`:**
  - Extract a shared internal executor (e.g., `_run_with_retry_and_failover(...)`) used by **both** `call_llm` (`ingest`/`lint`/`synthesize`) and `_call_llm_json` (`--mode enrich` Pass 1 & Pass 2):
    - Iterates through `[primary_model, *fallback_models]`.
    - For each candidate model, retries transient errors up to `max_retries` times with backoff (`5s -> 15s -> 30s`), logging concise warnings to `stderr` (`model`, error/status, attempt, wait seconds).
    - On `429`, `404`, or exhausted transient retries, logs a clear failover warning to `stderr` and tries the next candidate model with its resolved provider API key.
    - **Clean `ENABLE_WEB_SEARCH` interaction (no retry multiplication):**
      - When `enable_web_search=True` on a candidate model, transient `503`/`502`/`504`/timeout errors retry the grounded call (within the model's `max_retries` budget) rather than immediately abandoning web search; if retries are exhausted (or `429`/`404`), fail over to the next candidate model.
      - When `enable_web_search=True` fails due to a non-transient tool/grounding rejection (e.g., unsupported `googleSearch` tool) or returns non-JSON prose, perform the existing single fallback call without web search using `fallback_system_prompt` (protected by the same transient retry helper if the fallback call itself hits a transient `503`, without re-running grounding).
      - Preserve `run_enrich_mode`'s mid-batch `429` partial-commit behavior when all candidate models are rate-limited.

### 22.3 Workflow & Documentation Updates (`nightly-wiki.yml`, `SETUP_WIKI.md`, `AGENTS.md`)
- [x] **Update `wiki-vault-template/.github/workflows/nightly-wiki.yml`:**
  - Change both default `AI_MODEL` fallbacks (ingest/main step and post-ingest enrich step) from `'gemini/gemini-2.5-flash'` to `'gemini/gemini-3.5-flash-lite'`.
  - Pass `AI_FALLBACK_MODELS: ${{ vars.AI_FALLBACK_MODELS || secrets.AI_FALLBACK_MODELS }}`, `AI_MAX_RETRIES: ${{ vars.AI_MAX_RETRIES }}`, and `GROQ_API_KEY: ${{ secrets.GROQ_API_KEY }}` into both workflow steps.
- [x] **Update `SETUP_WIKI.md` (and `AGENTS.md` if applicable):**
  - Update the default `AI_MODEL` documentation from `gemini/gemini-2.5-flash` to `gemini/gemini-3.5-flash-lite` (removing/noting retired `gemini-2.5-flash` for new Google AI Studio projects).
  - Document `AI_FALLBACK_MODELS` (including same-provider and cross-provider examples like `gemini/gemini-3.8-flash,gemini/gemini-3.1-flash-lite` or `groq/llama-3.3-70b-versatile` with `GROQ_API_KEY`) and `AI_MAX_RETRIES` (default `3`, `5s -> 15s -> 30s`).

### 22.4 Phase 22 Verification (`backend/tests/test_wiki_backend.py`)
- [x] **Add focused unit tests in `backend/tests/test_wiki_backend.py` (with mocked `_sleep` for instant runs):**
  1. `DEFAULT_AI_MODEL` updated assertion (`gemini/gemini-3.5-flash-lite`) + `resolve_ai_config` parsing of `AI_FALLBACK_MODELS` (trim/dedupe/skip primary) and `AI_MAX_RETRIES` (default `3`, `0`, invalid fallback).
  2. Transient `503` (and `502`/`504`/timeout) backoff retry: fails twice with `503`, succeeds on attempt 3, asserting exact sleep durations `[5, 15]` and stderr warnings (tested on both `call_llm` and `_call_llm_json`).
  3. Ordered failover across `AI_FALLBACK_MODELS` on: (a) exhausted `503` retries, (b) immediate failover on `429` without backoff sleep, and (c) immediate failover on `404 NotFoundError` without backoff sleep.
  4. Cross-provider key resolution on failover: e.g., primary `gemini/gemini-3.5-flash-lite` (using `GEMINI_API_KEY` or `AI_API_KEY`) fails over to `groq/llama-3.3-70b-versatile` (using `GROQ_API_KEY`) and `openrouter/...` (using `OPENROUTER_API_KEY`).
  5. Hard fail-fast: `401`, `403`, and `UnsafeWikiPathError` / invalid Pydantic output fail immediately with zero retries and zero failover even when `AI_FALLBACK_MODELS` is populated.
  6. Existing `ENABLE_WEB_SEARCH` grounding + non-search fallback tests remain 100% green (and verify transient `503` during web-search grounding retries cleanly without multiplying retries).
- [x] Run `pytest -v` with zero errors, update `AGENTS.md` if applicable, and check off Phase 22 in `IMPROVEMENT_PLAN.md` per Rule #7.

### 22.5 Phase 22 Review Fixes (`compile_wiki.py`, `SETUP_WIKI.md`, `test_wiki_backend.py`)
- [x] **Prevent leaking provider-specific primary keys to unconfigured cross-provider fallbacks (`wiki-vault-template/scripts/compile_wiki.py`, `backend/tests/test_wiki_backend.py`):**
  - In `_resolve_candidate_credentials`, for a different-provider fallback candidate when `"provider_keys"` is present in `resolved`, set `fallback_explicit = provider_keys.get("AI_API_KEY")` (do **not** fall back to `resolved.get("api_key")`, which may hold a provider-specific key like `GEMINI_API_KEY`). That way an unconfigured cross-provider fallback resolves to `(None, None)`, logs `Skipping fallback model ...`, and advances to the next configured candidate instead of sending `GEMINI_API_KEY` to another provider and failing fast on `401`.
  - Add a unit test in `backend/tests/test_wiki_backend.py` asserting that with only `GEMINI_API_KEY` set (no `AI_API_KEY`, no `GROQ_API_KEY`) and `AI_FALLBACK_MODELS="groq/llama-3.3-70b-versatile,gemini/gemini-3.1-flash-lite"`, a `429` on primary skips `groq/...` without calling Groq or leaking `GEMINI_API_KEY`, and succeeds on `gemini/gemini-3.1-flash-lite`.
- [x] **Minor polish (`compile_wiki.py`, `SETUP_WIKI.md`):**
  - Reject `bool` in `_get_status_code` (`isinstance(status_code, int) and not isinstance(status_code, bool)`).
  - Fix typo `"cross-provider fallovers"` → `"cross-provider failovers"` in `SETUP_WIKI.md`.
- [x] Run backend `pytest -v` with zero errors and check off 22.5 in `IMPROVEMENT_PLAN.md`.

---

## Phase 23: AI Agent Access, Librarian Task/Calendar Actions & Daily/Weekly/Monthly Routine Missions

> **Goal:** Enable AI agents—specifically the Wiki Librarian—to read Endeavor context, add/edit/delete tasks and Google Calendar entries from vault conclusions, and generate **Daily / Weekly (Shabbat) / Monthly Routine Missions** in a dedicated **`✦ Missions`** subsection inside **Lists** while maintaining readable mission-tracking documents inside `wiki/missions/`.

### Phase 23A: Backend — Scoped Agent API Keys, Review/Free-Range Engine & Mission Data Model
- [x] **Database Models & Migration (`backend/app/models.py`, `backend/alembic/versions/0008_agent_keys_proposals_and_missions.py`):**
  - Extend `TodoNode` with lightweight provenance & mission columns (batch-safe defaults for existing rows):
    - `created_by: str = Field(default="user", max_length=32)` (`"user"` | `"agent"` — server-enforced; any node created inside an `"agent"` parent list or via agent list creation is tracked accurately).
    - `is_mission_root: bool = Field(default=False)` (marks the 3 system-managed `daily` / `weekly` / `monthly` mission container lists so they stay cleanly excluded from regular `My Lists` root view and appear in the dedicated `✦ Missions` subsection!).
    - `mission_cadence: Optional[str] = Field(default=None, max_length=16)` (`"daily"` | `"weekly"` | `"monthly"`).
    - `mission_period: Optional[str] = Field(default=None, max_length=32)` (e.g., `"2026-12-28"`, `"2026-W53"`, `"2026-12"` for idempotent period rotation).
    - `agent_reason: Optional[str] = Field(default=None, sa_column=Column(Text, nullable=True))` (short 1-line explanation + vault citation of why the Librarian created this task/mission).
  - Add **`AgentApiKey`** table (`agent_api_keys`):
    - `id`, `user_id` (FK `users.id` ON DELETE CASCADE, indexed), `name` (e.g., `"Wiki Librarian"`), `key_prefix` (`endv_xxxxxxxx`), `key_hash` (SHA-256 hex digest, unique, indexed — raw secret is NEVER stored!), `scopes` (JSON list: `["todos:read", "todos:write", "calendar:read", "calendar:write", "missions:write"]`), `require_review: bool = True` (**toggleable per key**: `True` = auto-apply inside AI-created lists & Missions, queue non-AI lists & Calendar for user approval; `False` = Free Range direct execution!), `is_revoked: bool = False`, `last_used_at`, `created_at`.
  - Add **`AgentActionProposal`** table (`agent_action_proposals`):
    - `id`, `user_id` (FK `users.id` ON DELETE CASCADE, indexed), `agent_key_id` (nullable FK `agent_api_keys.id` ON DELETE SET NULL), `agent_name`, `target_type` (`"todo"` | `"calendar"`), `action` (`"create"` | `"update"` | `"delete"`), `payload_json` (validated structured JSON for the target operation), `reason` (Librarian's explanation & vault references), `status` (`"pending"` | `"approved"` | `"dismissed"` | `"applied"` | `"failed"`), `error_detail` (nullable), `created_at`, `resolved_at`.
  - Create batch-safe Alembic migration `0008_agent_keys_proposals_and_missions.py` (works on SQLite & PostgreSQL).
- [x] **Agent Bearer Auth & Key Management (`backend/app/auth.py`, `backend/app/routers/account.py`, `backend/app/schemas.py`):**
  - Add `get_agent_auth` FastAPI dependency authenticating `Authorization: Bearer endv_...` via constant-time SHA-256 lookup against non-revoked `AgentApiKey` rows, updating `last_used_at`, enforcing required scopes, and returning `(User, AgentApiKey)` (never accepting session cookies on `/api/agent/*` endpoints and returning `401` without `X-App-Auth-Required: 1`).
  - Add user-session endpoints under `/api/account/agent-keys` (`Cache-Control: no-store`):
    - `GET /api/account/agent-keys` — list user's keys (prefix, name, scopes, `require_review`, `last_used_at`, never raw key).
    - `POST /api/account/agent-keys` — mint a new key and return the plaintext `api_key` **once**.
    - `PATCH /api/account/agent-keys/{key_id}` — toggle `require_review` (`True` ↔ `False` Free Range) or update `name`/`scopes`.
    - `DELETE /api/account/agent-keys/{key_id}` — revoke/delete key immediately.
- [x] **Exclude Mission Roots From Regular Root Lists + Dedicated Missions Read Endpoint (`backend/app/routers/todos.py`, `backend/app/services/todo_service.py`):**
  - When `GET /api/todos` is called with `parent_id=None`, exclude `is_mission_root == True` lists so regular `My Lists` stays clean.
  - Add `GET /api/todos/missions` (`Depends(get_current_user)`): ensures/returns the user's 3 mission buckets (`daily`, `weekly`, `monthly`) with their tasks, completion percentages, `mission_period`, and `agent_reason`.
- [x] **Agent Context, Actions, Proposals & Missions Router (`backend/app/routers/agent.py`, `backend/app/services/agent_service.py`, `backend/app/main.py`):**
  - Register `/api/agent` (rate-limited via `slowapi`, `Cache-Control: no-store`):
    - `GET /api/agent/context` (Bearer agent key): returns a compact snapshot of the user's `timezone`, full task/list tree (tagging `created_by: "user" | "agent"` and `is_mission_root`), active `missions` (`daily`/`weekly`/`monthly` with completion state), upcoming 7-day Google Calendar events (if connected, gracefully omitted if not), and currently pending proposals (so the agent avoids proposing duplicates!).
    - `POST /api/agent/actions` (Bearer agent key): accepts a batch of validated `AgentActionItem` operations (`todo_create`, `todo_update`, `todo_delete`, `calendar_create`, `calendar_update`, `calendar_delete`, each with `reason: str`).
      - **Enforcement of the User's Exact Sandbox Rule:**
        - Determine whether a target is **AI-owned**: a `todo_create` creating a new list (`is_list=True` at root or inside an AI-created list) OR a `todo_create`/`todo_update`/`todo_delete` targeting a node whose `created_by == "agent"` (and for creates, whose parent list has `created_by == "agent"`).
        - If `agent_key.require_review is True`:
          - **AI-owned todo operations** → execute immediately (`status="applied"`, recorded in `agent_action_proposals` for transparent auditability!).
          - **Non-AI (user-created) todo operations & ALL Google Calendar operations** → queue as `status="pending"` in `agent_action_proposals` for 1-tap user approval!
        - If `agent_key.require_review is False` (**Free Range mode**):
          - Execute all validated todo and Google Calendar operations immediately (`status="applied"`), enforcing safe per-request caps (e.g., max `15` total actions and max `5` deletes per call; never cascade-delete a non-empty user list without explicit `allow_non_empty_list_delete: true`).
    - `POST /api/agent/missions` (Bearer agent key, requires `missions:write`): accepts `{ cadence: "daily" | "weekly" | "monthly", period: str, missions: [{ title, reason, due_date? }], replace_previous: bool = True }`. Idempotently finds/creates the user's `is_mission_root=True, mission_cadence=cadence, created_by="agent"` list, rotates out previous periods' missions cleanly without duplicating if `period` already exists, and creates the new mission tasks tagged `created_by="agent"`, `mission_cadence`, `mission_period`, `agent_reason`.
  - User-session proposal review endpoints under `/api/account/agent-proposals` (`Depends(get_current_user)`):
    - `GET /api/account/agent-proposals?status=pending` (plus recent applied/resolved audit history).
    - `POST /api/account/agent-proposals/{proposal_id}/approve` — executes the queued todo or Google Calendar action immediately (verifying ownership and handling missing target gracefully) and marks `"approved"`.
    - `POST /api/account/agent-proposals/{proposal_id}/dismiss` — marks `"dismissed"`.
- [x] **Phase 23A Tests (`backend/tests/test_agent_api.py`):**
  - Test key generation (SHA-256 hash stored, plaintext returned once), Bearer auth + scope enforcement + revoke, `require_review=True` auto-applying inside AI-created lists while queuing user-created lists & Calendar events, toggling `require_review=False` (Free Range) executing directly with delete safety caps, proposal approve/dismiss execution, `POST /api/agent/missions` idempotency & period rotation, `GET /api/todos` hiding `is_mission_root` from regular root lists, `GET /api/todos/missions`, and migration `0008`. Run `pytest -v`.

### Phase 23B: Librarian Vault Skills, Dedicated Mission Tracking Docs & GitHub Actions Routines
- [x] **Dedicated Vault Mission Documents (`wiki-vault-template/wiki/missions/`):**
  - Add starter templates inside `wiki-vault-template/wiki/missions/` (registered in `wiki/vault.json` and `wiki/SCHEMA.md`):
    - `wiki/missions/index.md` (`type: hub`) — Overview of active routines, focus areas, Shabbat weekly cadence, and links to the 3 trackers.
    - `wiki/missions/daily.md` (`type: chronicle`) — Current Daily Missions + Librarian reasoning (`[[wikilinks]]`) + rolling recent completion history (synced from Endeavor's live completion stats so the Librarian learns what sticks and avoids stale repeats).
    - `wiki/missions/weekly.md` (`type: chronicle`) — Current Weekly Missions (generated every Shabbat) + recent weekly completion retro.
    - `wiki/missions/monthly.md` (`type: chronicle`) — Current Monthly Missions + monthly reflection & milestone tracking.
- [x] **New Modular Librarian Skills (`wiki-vault-template/wiki/skills/actions.md`, `wiki-vault-template/wiki/skills/missions.md`):**
  - `wiki/skills/actions.md`: Instructs the Librarian how to inspect the vault + Endeavor's current tasks, calendar, and pending proposals, conclude concrete task/calendar add/edit/delete actions grounded in vault facts (avoiding duplicates, preserving Hebrew/English, respecting `#no-wiki`), and explain every action with a concise `reason` citing `[[wiki/...]]` pages.
  - `wiki/skills/missions.md`: Instructs the Librarian how to generate achievable, realistic **Daily** (3–5), **Weekly** (3–5, refreshed during Shabbat), and **Monthly** (2–4) missions from the user's vault + current workload/calendar + previous completion history in `wiki/missions/*.md`, AND how to update `wiki/missions/index.md`, `daily.md`, `weekly.md`, and `monthly.md` cleanly so both the Librarian and the user can track progress over time.
- [x] **Endeavor Agent Client & Compiler Modes (`wiki-vault-template/scripts/endeavor_client.py`, `compile_wiki.py`, `.github/workflows/nightly-wiki.yml`, `SETUP_WIKI.md`):**
  - Create `scripts/endeavor_client.py` talking to `ENDEAVOR_API_URL` with `Authorization: Bearer $ENDEAVOR_AGENT_KEY`, including automatic Render cold-start wake-up retry (60s timeout + backoff on 502/503/504).
  - Add `--mode actions` and `--mode missions --cadence auto|daily|weekly|monthly` to `compile_wiki.py` (reusing Phase 22's `_run_with_retry_and_failover` resilient BYOK `litellm` engine!):
    - `--cadence auto` uses the user's timezone from `/api/agent/context`: always runs `daily`, runs `weekly` on **Shabbat (Saturday, `weekday() == 5`)**, and runs `monthly` on the **1st of the month (`day == 1`)** (compute ISO/Shabbat-anchored week period string cleanly so Saturday runs don't collide with prior weeks!).
    - In `--mode missions`, read `wiki/missions/*.md` + `/api/agent/context` + relevant vault index/projects, ask the LLM for structured `{ missions, vault_updates, log_entry }`, push missions to `POST /api/agent/missions`, and write the updated `wiki/missions/*.md` + `wiki/log.md` back to the vault!
    - In `--mode actions`, fetch `/api/agent/context`, analyze recent vault changes + existing tasks/calendar, submit validated actions to `POST /api/agent/actions`, and log applied vs queued-for-review actions in `wiki/log.md`.
  - Update `.github/workflows/nightly-wiki.yml` (or add a dedicated `.github/workflows/librarian-routines.yml`):
    - Add a daily morning cron (`cron: '30 3 * * *'` UTC ≈ `05:30 UTC+2`) + Shabbat weekly window (`Saturday`) + manual `workflow_dispatch` options (`actions`, `missions-daily`, `missions-weekly`, `missions-monthly`) passing `ENDEAVOR_API_URL` and `ENDEAVOR_AGENT_KEY` (gracefully no-oping if `ENDEAVOR_AGENT_KEY` is unset so existing vaults keep working!).
  - Update `SETUP_WIKI.md` documenting how to generate an Agent API Key in Endeavor and set `ENDEAVOR_API_URL` + `ENDEAVOR_AGENT_KEY` in GitHub Actions.
- [x] **Phase 23B Tests (`backend/tests/test_wiki_backend.py`):**
  - Test `endeavor_client.py` cold-start retry, `--cadence auto` triggering `weekly` specifically on Saturday (Shabbat) and `monthly` on day 1, `--mode actions` & `--mode missions` strict Pydantic output validation, and updating `wiki/missions/*.md` safely inside `wiki/`. Run `pytest -v`.

### Phase 23C: Frontend UI — AI Agent Keys, Librarian Proposals Inbox & `✦ Missions` Subsection
- [x] **Account → AI Agents Management (`frontend/src/components/account/AgentKeysCard.tsx`, `AccountPanel.tsx`, `api.ts`, `types.ts`):**
  - Add an **AI Agents** card in `Account` letting users:
    - Generate a named Agent API Key (shows raw `endv_...` key once with 1-click Copy button + setup hint).
    - Toggle **Require review for user lists & Calendar** ON / OFF (**Free Range mode** with a clear explanation of what each mode allows!).
    - View `last_used_at` and revoke/delete any key in 1 click (with `ConfirmDialog`).
- [x] **Dedicated `✦ Missions` Subsection inside the `Lists` Tab (`frontend/src/components/TodoPanel.tsx`, `frontend/src/components/todos/MissionsSection.tsx`):**
  - Add a clean top segmented switcher inside the **Lists** tab: **`My Lists`** | **`✦ Missions`** (showing a compact active completion indicator).
  - Inside **`✦ Missions`**, display **3 cadence tabs (`Daily` | `Weekly` | `Monthly`)** with progress bar (turning **Astral Gold** at 100%), the current period label (e.g., `Dec 28, 2026`, `Week of Dec 27`, `December 2026`), checkboxes wired to the exact same `TodoNode` toggle mutation (so completing a mission automatically logs to the Journal's `## Activity Log`!), subtle expandable 1-line Librarian reasoning (`Why: ...`), and an optional shortcut link straight to `wiki/missions/daily.md` / `weekly.md` / `monthly.md` in the **Library** tab!
  - Regular AI-created lists (if any outside Missions) display a subtle `✦ AI` badge so users always know which lists are AI-managed vs user-created.
- [x] **Librarian Proposals Approval Inbox (`frontend/src/components/agent/LibrarianProposalsBanner.tsx`, `TodoPanel.tsx`, `CalendarPanel.tsx`):**
  - Whenever `pending` proposals exist for Tasks or Calendar, display a sleek collapsible **"✦ Librarian Proposals (N)"** card at the top of `Lists` (todo proposals) and `Calendar` (calendar proposals) showing:
    - Action badge (`Add` / `Edit` / `Delete`), target title/date/time, and the Librarian's 1-line `reason` (with Hebrew/English BiDi support).
    - 1-tap **Approve** (executes immediately & refreshes `todos`/`calendar` queries via TanStack Query) and **Dismiss** buttons.
- [x] **Phase 23C Verification & Doc Sync:**
  - Run `pytest -v`, `npm --prefix frontend run test`, and `npm --prefix frontend run build` (`tsc -b && vite build`) with zero errors.
  - Smoke-verify creating an Agent Key, toggling Review vs Free Range, approving/dismissing Task & Calendar proposals, switching between `My Lists` and `✦ Missions` (`Daily` / `Weekly` / `Monthly`), checking off a mission and seeing it logged in the Journal's `## Activity Log`, and reading `wiki/missions/*.md` in the Library tab.
  - Update `AGENTS.md`, `VISION.md`, and check off Phase 23A/23B/23C in `IMPROVEMENT_PLAN.md` per Rule #7.

### Phase 23D: Phase 23 Review Fixes (Sandbox Hardening, Proposal Locking, Idempotency & Frontend Polish)
- [x] **Close sandbox & mission-root escapes (`backend/app/services/agent_service.py`, `backend/app/routers/todos.py`):**
  - On `todo_delete` (in both `_is_ai_owned_todo_action` and `execute_todo_payload`), inspect the entire subtree (`_collect_subtree_ids`): if ANY descendant has `created_by != "agent"`, treat it as user-owned (queue for review in Review mode, and require `allow_non_empty_list_delete=True` in Free Range mode) so an agent can never silently cascade-delete user-created tasks inside an AI-created list.
  - Reject `/api/agent/actions` operations targeting or writing into `is_mission_root` lists (`todo_create` with `parent.is_mission_root`, `todo_update` targeting `node.is_mission_root` or moving a node into `is_mission_root`), and reject moving an `is_mission_root` to a non-null `parent_id` in both `execute_todo_payload` and `backend/app/routers/todos.py` (`PATCH /api/todos/{node_id}`).
- [x] **Atomic proposal approval lock & transient Calendar retry safety (`backend/app/services/agent_service.py`):**
  - Before executing an approved proposal in `approve_proposal`, atomically claim it via a conditional `UPDATE agent_action_proposals SET status = 'processing' WHERE id = :id AND user_id = :uid AND status = 'pending'` (returning `409 Conflict` if `rowcount != 1`) to prevent double-execution on concurrent clicks.
  - On transient Calendar errors (`GoogleCalendarNotAuthenticatedError`, `GoogleCalendarNotConfiguredError`, or transient Google `HttpError` 5xx/429), revert `proposal.status` back to `"pending"` while storing `error_detail` so the user can retry approval after reconnecting instead of permanently locking the proposal as `"failed"`. Keep marking `"failed"` on permanent payload/404/400 errors.
- [x] **Prevent non-idempotent duplicate retries on `POST /api/agent/actions` (`wiki-vault-template/scripts/endeavor_client.py`):**
  - Add an `idempotent: bool = True` parameter to `EndeavorClient._request` and pass `idempotent=False` in `submit_actions(...)` (since `get_context()` has already woken Render immediately prior), avoiding duplicate task/event/proposal execution on read timeouts or `504` after request submission.
- [x] **Clean up agent context, soft-revocation, rate limits & single-commit missions (`agent_service.py`, `account.py`, `agent.py`):**
  - In `build_agent_context`, exclude `is_mission_root` subtrees from `context.todos` (so missions are not duplicated inside `todos` or targeted by `--mode actions`) and cap `pending_proposals` with `.limit(100)`.
  - In `backend/app/routers/account.py` (`revoke_agent_key`), soft-revoke (`key_row.is_revoked = True`) instead of `session.delete(key_row)` so historical `AgentActionProposal.agent_key_id` audit links remain intact.
  - Add `@limiter.limit("10/minute")` + a per-user active key cap (e.g., max `20` active keys) on `POST /api/account/agent-keys`, and `@limiter.limit("30/minute")` on `POST /api/account/agent-proposals/{proposal_id}/approve`.
  - In `push_agent_missions`, use `session.flush()` instead of an intermediate `session.commit()` when creating a new mission root so root creation + initial missions commit atomically.
- [x] **Prevent mission tracker drift & batch-422 drops in compiler (`wiki-vault-template/scripts/compile_wiki.py`):**
  - In `run_missions_mode`, pre-check whether `context["missions"][target_cadence]` already matches `period` with active tasks (skipping the redundant LLM call) and skip overwriting `wiki/missions/*.md` if `push_res.get("skipped_existing")` is `True`.
  - Mirror the backend's "at least one update field" validation for `todo_update` and `calendar_update` inside `AgentActionPlanItem` (or filter invalid actions with a warning before calling `submit_actions`) so one malformed LLM action does not reject the entire batch with HTTP 422.
- [x] **Frontend polish (`LibrarianProposalsBanner.tsx`, `AgentKeysCard.tsx`):**
  - In `LibrarianProposalsBanner.tsx`, track in-flight proposal IDs in a `Set<number>` (instead of a single `busyId: number | null`) so approving one proposal while another is in flight never re-enables the first row's button.
  - In `AgentKeysCard.tsx`, store the `copied` reset timeout in a ref and clear it on re-copy / unmount.
- [x] **Repo hygiene & regression tests (`.gitignore`, `test_agent_api.py`, `test_wiki_backend.py`):**
  - Add `.agents/` to `.gitignore` (unless intentionally tracked).
  - Add unit tests covering: (a) cascade-deleting an AI list containing a user-created task requires review / `allow_non_empty_list_delete`, (b) `todos:write` cannot mutate/create inside `is_mission_root`, (c) `approve_proposal` reverts to `"pending"` on `GoogleCalendarNotAuthenticatedError`, (d) soft-revocation preserves `agent_key_id` on proposals while blocking Bearer auth, (e) `context.todos` excludes mission roots, (f) `EndeavorClient.submit_actions` does not retry non-idempotent POST timeouts, and (g) `run_missions_mode` skips redundant LLM/file overwrite when the period is already active.
- [x] Run backend `pytest -v`, `npm --prefix frontend run test`, and `npm --prefix frontend run build` with zero errors, and check off Phase 23D in `IMPROVEMENT_PLAN.md`.

## Phase 24: Direct BYOK Librarian Chat, Inline Actions & Shared Vault Rulebook

> **Goal:** Enable direct, real-time conversation with the AI Librarian from any tab in Endeavor so users can (1) ask questions grounded in their Wiki Vault, Journal, Tasks/Missions, and Google Calendar, (2) delegate task & calendar actions via 1-tap Inline Action Cards, and (3) give persistent behavioral instructions stored in a shared `wiki/INSTRUCTIONS.md` rulebook obeyed by both live Chat and automated GitHub Actions Librarian runs — strictly preserving Endeavor's **zero-server privacy** (browser-direct BYOK LLM calls + per-user IndexedDB chat threads, 0 bytes of chat/wiki/journal prose in Neon/Render) and shipping the **9 approved smooth Messenger styles** from `.agents/design-previews/librarian-chat-v5.html`.

### Phase 24A: Backend BYOK AI Broker, Chat Preferences & Vault Compiler `wiki/INSTRUCTIONS.md`
- [x] **Alembic Migration `0009_user_chat_prefs.py` (`backend/alembic/versions/0009_user_chat_prefs.py`):**
  - Revision ID `0009_user_chat_prefs` (`<= 32` chars, `down_revision = "0008_agent_keys_missions"`, `render_as_batch=True`).
  - Add nullable `chat_prefs: Optional[str]` (`Text`) column to `users` storing ONLY lightweight non-secret UI/fallback settings: `{ theme: "default" | "medieval" | "monk" | "reinette" | "crane" | "azik" | "doll" | "hela" | "lantern", stage_collapsed: bool, auto_apply_safe: bool, fallback_instructions: str }` (zero chat prose).
  - Update `backend/app/models.py` (`User.chat_prefs`), `backend/app/schemas.py` (`ChatTheme`, `ChatPreferences`, `ChatPreferencesUpdate`, `resolve_chat_prefs`, `UserRead.chat_prefs`, plus `LlmProvider`, `ChatProviderConnectRequest`, `ChatProviderStatusResponse`, `ChatProviderTokenResponse`), `backend/app/routers/account.py` (`PATCH /api/account/chat-preferences` + include `chat_prefs` in `/api/account/export`), and `backend/app/routers/auth.py` (automatically included via `UserRead`).
- [x] **Encrypted BYOK LLM Credential Broker (`backend/app/services/llm_chat_broker.py`, `backend/app/routers/chat.py`, `backend/app/main.py`):**
  - Reuse `OAuthToken` table with `provider = "llm_chat"` (Fernet-encrypted JSON `{ provider, api_key, model, fallback_model, api_base }`; automatically cleaned up on `DELETE /api/account`).
  - Validate provider (`"gemini" | "groq" | "openrouter" | "openai" | "custom"`), non-empty `api_key` (accepting all real key formats including Gemini `AQ.` keys — never reject by `AIza` regex!), valid `model`, optional `fallback_model`, and safe `api_base` (`https://` required for custom base URLs, permitting `http://localhost` / `http://127.0.0.1` for local servers; reject control chars / non-HTTP schemes).
  - Register `routers/chat.py` under `/api/chat`:
    - `GET /api/chat/provider/status` (`Cache-Control: no-store`, returns `{ connected, provider, model, fallback_model, api_base, key_hint }` — never echoes full API key).
    - `POST /api/chat/provider/connect` (`@limiter.limit("10/minute")`, `Cache-Control: no-store`, encrypts & saves).
    - `DELETE /api/chat/provider` (`Cache-Control: no-store`, deletes `llm_chat` credential).
    - `POST /api/chat/provider/token` (`@limiter.limit("30/minute")`, `Cache-Control: no-store`, returns RAM-only `{ provider, api_key, model, fallback_model, api_base }`; returns `401` **without** `X-App-Auth-Required: 1` when unconnected so it never logs the user out of Endeavor).
  - Register custom exception handlers (`LlmChatNotConfiguredError` -> `401` without `X-App-Auth-Required`, `LlmChatValidationError` -> `400`) in `backend/app/main.py`.
- [x] **Shared Vault Rulebook (`wiki-vault-template/wiki/INSTRUCTIONS.md`, `wiki/SCHEMA.md`, `scripts/compile_wiki.py`, `SETUP_WIKI.md`):**
  - Add starter `wiki-vault-template/wiki/INSTRUCTIONS.md` (with YAML frontmatter `type: hub` and clear sections for `## General Behavior`, `## Missions & Actions`, `## Style & Language`).
  - Document `wiki/INSTRUCTIONS.md` in `wiki-vault-template/wiki/SCHEMA.md` and note optional `Contents: Read and write` permission on the Library GitHub PAT in `SETUP_WIKI.md` so live Chat can commit rulebook edits & saved chat notes.
  - Update `wiki-vault-template/scripts/compile_wiki.py`:
    - Add `"wiki/instructions.md"` to `_PROTECTED_WIKI_PATHS` so automated Librarian runs NEVER overwrite or erase user rules.
    - Read `wiki/INSTRUCTIONS.md` (when present) and inject `=== USER LIBRARIAN INSTRUCTIONS (wiki/INSTRUCTIONS.md) ===` into all Librarian prompts (`ingest`, `enrich`, `lint`, `synthesize`, `actions`, `missions`), directing the LLM to follow user rules while strictly preserving `#no-wiki` privacy and path-safety invariants.
- [x] **Phase 24A Tests (`backend/tests/test_chat_broker.py` + `backend/tests/test_wiki_backend.py`):**
  - Test migration `0009_user_chat_prefs` on fresh & pre-existing DBs, Fernet encryption at rest, `Cache-Control: no-store`, `401` omitting `X-App-Auth-Required`, Gemini `AQ.` key acceptance, custom `api_base` URL scheme validation, cross-user isolation, `PATCH /api/account/chat-preferences`, account deletion cleanup of `llm_chat`, and `compile_wiki.py` reading `wiki/INSTRUCTIONS.md` while refusing writes to it. Run `pytest -v`.

### Phase 24B: Browser-Direct BYOK Engine, Local IndexedDB Threads, Context Assembler & Vault Writer
- [x] **Token Cache, Types & API Client (`frontend/src/lib/journalTokenCache.ts`, `frontend/src/types.ts`, `frontend/src/api.ts`, `frontend/src/hooks/useChatPreferences.ts`):**
  - Add `"llm_chat"` to `JournalTokenProvider` in `journalTokenCache.ts` so logout / 401 / disconnect / account deletion clears the RAM-only LLM key immediately.
  - Add TypeScript types for `ChatTheme` (all 9 styles), `ChatPreferences`, `LlmProvider`, `ChatProviderStatus`, `ChatProviderToken`, `ChatThread`, `ChatMessage`, `ChatProposedAction`, and `chatApi` methods in `api.ts`.
  - Add `useChatPreferences.ts` (reusing `useSyncedPreferences` pattern, defaulting to `theme: "default"`, `stage_collapsed: false`, `auto_apply_safe: false`, `fallback_instructions: ""`).
- [x] **Per-User On-Device Chat Persistence (`frontend/src/lib/chatDb.ts`):**
  - Store multi-thread chat history strictly in per-user namespaced IndexedDB (`endeavor:chat:v1:{userId}:...`) via `idb-keyval` with helpers (`listChatThreads`, `getChatThread`, `saveChatThread`, `deleteChatThread`, `clearUserChatData`), wired into account deletion cleanup alongside `clearUserJournalData` / `clearUserWikiData`.
- [x] **Direct Browser-to-AI Client (`frontend/src/lib/directLlmClient.ts`):**
  - Hold minted provider token strictly in JS RAM (cleared via `registerJournalTokenClearer("llm_chat", ...)`).
  - Talk **directly** from the browser to the user's configured provider (zero server proxy):
    - `gemini`: `POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent` using `x-goog-api-key` header (never putting API key in URL query params!).
    - `groq` (`https://api.groq.com/openai/v1/chat/completions`), `openrouter` (`https://openrouter.ai/api/v1/chat/completions`), `openai` (`https://api.openai.com/v1/chat/completions`), and `custom` (`{api_base}/chat/completions`) using `Authorization: Bearer ...`.
  - Support automatic failover to `fallback_model` on `429`/`503`/transient errors, `AbortSignal` cancellation, and resilient structured output parsing returning `{ reply: string, actions: ChatProposedAction[] }` (gracefully falling back to plain Markdown reply if the model emits plain text without actions).
- [x] **Local Grounded Context Assembler (`frontend/src/lib/chatContext.ts`):**
  - Build a compact, privacy-filtered system prompt & context bundle strictly client-side based on active source toggles (`vault`, `journal`, `tasks`, `calendar`):
    - **Wiki Vault:** Always load `wiki/INSTRUCTIONS.md` (plus `fallback_instructions` if set), `wiki/index.md`, and top relevant wiki pages ranked by bilingual Hebrew/English keyword overlap within a clean char budget.
    - **Journal (7d):** Load recent entries from `journalDb.ts` and **strip `#no-wiki` entries/sections/paragraphs before sending to the AI** (mirroring `compile_wiki.py`'s privacy guardrail).
    - **Live Tasks & Missions:** Fetch root lists/sub-lists + active Missions via `todoApi` (graceful partial fallback on error).
    - **Upcoming Calendar (7d):** Fetch via `calendarApi` when Calendar is connected (gracefully omitted if unconnected).
  - Instruct the model to preserve Hebrew/English naturally, cite vault pages as `[[Page Name]]` and journal dates as `[[YYYY-MM-DD]]`, and emit structured inline actions (`todo_create`, `todo_update`, `todo_delete`, `calendar_create`, `calendar_update`, `calendar_delete`, `rulebook_append`) only when genuinely requested or high-signal.
- [x] **Direct Browser-to-GitHub Vault Writer & Action Executor (`frontend/src/lib/githubWiki.ts`, `frontend/src/lib/chatActions.ts`):**
  - Add `writeWikiVaultFile(userId, relPath, content, commitMessage)` in `githubWiki.ts` (strict `wiki/` path validation, GitHub Contents API `GET` sha + `PUT` UTF-8 base64, immediate IndexedDB `wikiDb.ts` cache update, and typed `WikiReadOnlyTokenError` on HTTP `403`).
  - Add `appendVaultInstructions(userId, ruleLines, fallbackUpdater)` in `chatActions.ts`: appends cleanly under `wiki/INSTRUCTIONS.md` in GitHub when write access is available; if the Library PAT is read-only or unconnected, gracefully offers/saves into synced `chat_prefs.fallback_instructions` with a clear actionable note about enabling `Contents: Read and write` for GitHub Actions sync.
  - Add `saveChatNoteToWiki(userId, title, markdown)` saving to `wiki/chats/<slug>.md` with valid Obsidian YAML frontmatter (`type: reference`, `updated: YYYY-MM-DD`).
  - Execute approved task & calendar actions directly via existing `todoApi` & `calendarApi` endpoints and invalidate `["todos"]`, `["calendar"]`, and `["wiki"]` TanStack Query caches. Enforce safety boundary: **Auto-apply** only auto-executes non-destructive `todo_create` and `calendar_create`; deletes and `rulebook_append` ALWAYS require explicit user tap!
- [x] **Phase 24B Unit Tests (`frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Test `#no-wiki` stripping, structured JSON + fallback reply parsing, Gemini vs OpenAI-compatible request formatting (including no API key in Gemini URL), per-user `chatDb` isolation, `writeWikiVaultFile` path-traversal rejection & `WikiReadOnlyTokenError`, and auto-apply safety guards. Run `npm.cmd --prefix frontend run test` & `npm.cmd --prefix frontend run build`.

### Phase 24C: Anywhere Messenger Drawer UI (All 9 Approved Styles), Account BYOK Setup & App Wiring
- [x] **Account BYOK AI Provider Card (`frontend/src/components/account/ChatProviderCard.tsx`, `frontend/src/components/AccountPanel.tsx`):**
  - Add a clean **Direct Librarian Chat (BYOK AI)** card inside `Account -> AI Agents` (alongside `AgentKeysCard`) with provider selector (`Gemini`, `Groq`, `OpenRouter`, `OpenAI`, `Custom`), model preset & custom input (defaulting Gemini to `gemini-2.5-flash` or `gemini-3.5-flash-lite`), optional fallback model, optional custom base URL, masked API key input, Connect / Update / Disconnect with `ConfirmDialog`, and a concise privacy badge (*"Direct browser-to-AI — zero chat text passes through Endeavor's server"*).
- [x] **Smooth 9-Style Anywhere Messenger Drawer (`frontend/src/components/chat/`, `frontend/src/styles/chat-messenger.css`, `frontend/vite.config.ts`):**
  - Match the exact smooth, low-glare aesthetic approved in `.agents/design-previews/librarian-chat-v5.html` across all **9 selectable styles**:
    1. `default` (**Default Clean** — plain calm chat, zero stage/mascot/decorations; default for new users)
    2. `medieval` (**Archive Keeper** — Medieval Librarian)
    3. `monk` (**Cloister Scribe** — Old Monk Scribe)
    4. `reinette` (**Reinette Tinekerr** — Miss Messenger)
    5. `crane` (**Will's Paper Crane**)
    6. `azik` (**Azik's Skeleton Messenger**)
    7. `doll` (**Fors's Doll Messenger**)
    8. `hela` (**Hela's Silver Skull**)
    9. `lantern` (**Vanna's Sea Lantern**)
  - Split cleanly into maintainable modules:
    - `components/chat/messengerCatalog.ts` — metadata, calm color tokens, labels, whispers, send labels, and courier reactions for all 9 styles.
    - `components/chat/messengerArt.tsx` — lazy-loaded bespoke SVG 154px scenic stage illustrations, perched composer companions, and floating FAB icons (excluded from upfront Workbox precache in `vite.config.ts` as `chat-messenger-art-*` with `CacheFirst` runtime caching!).
    - `components/chat/ChatActionCard.tsx` — silky low-elevation inline action cards for Task, Calendar, and `wiki/INSTRUCTIONS.md` Shared Rulebook diffs with 1-tap `Apply`/`Save Rule`, `Dismiss`, loading/error/retry, and `Undo` for applied actions where supported.
    - `components/chat/ChatThreadsOverlay.tsx` — clean local multi-thread switcher (`Back`, `+ New Chat`, thread list with Hebrew/English BiDi, 2-step delete + drawer-level `Undo` toast above `z-index` of overlay).
    - `components/chat/LibrarianChatDrawer.tsx` — lazy-loaded main Anywhere Drawer (desktop floating rounded slide-over `min(540px, calc(100%-24px))`, mobile full-height sheet with `16px` input font & `44px+` touch targets, collapsible 154px dissolving Messenger Stage, spacious Markdown message stream with `react-markdown` + `remark-gfm` and **NO `rehype-raw`**, clickable `[[wikilink]]` & `[[YYYY-MM-DD]]` citations jumping to Library/Journal, `Save to Wiki` & `Copy` hover/tap tools, Context & Controls popover with click-outside & composer-focus auto-dismiss + live 9-style picker, unconfigured BYOK onboarding prompt linking straight to `Account`, and `prefers-reduced-motion` support).
    - `components/chat/LibrarianFab.tsx` — lightweight floating **Anywhere Trigger** button mounted in `App.tsx` (desktop bottom-right, mobile cleanly above the 5-tab bottom bar with `env(safe-area-inset-bottom)` — never adding a 6th tab!).
- [x] **Wire into `App.tsx` & `AccountPanel.tsx`:**
  - Mount `LibrarianFab` + lazy `Suspense`-wrapped `LibrarianChatDrawer` inside `App.tsx` (passing `user`, `onOpenWikiPage`, `onOpenJournalDate`, `onOpenAccount`), clearing `"llm_chat"` RAM token on logout/401 and clearing IndexedDB chat data on account delete.
- [x] **Verification & Living Docs (Rule #7):**
  - Run `Push-Location backend; .\.venv\Scripts\python.exe -m pytest -v; Pop-Location`, `npm.cmd --prefix frontend run test`, `npm.cmd --prefix frontend run build`, and `git diff --check` with zero errors.
  - Update `AGENTS.md` and `VISION.md` (moving Phase 24 capabilities into Current Capabilities) and check off Phase 24A–24C in `IMPROVEMENT_PLAN.md`.

### 24A.R1 Review Fixes
- [x] **Handle malformed IPv6 URLs and invalid/out-of-range ports in `_validate_api_base` (`backend/app/services/llm_chat_broker.py`, `backend/tests/test_chat_broker.py`):**
  - Wrap `urlsplit(clean)` and `parsed.port` (plus hostname access) in `try ... except ValueError` raising `LlmChatValidationError("API base URL is malformed or has an invalid port.")`, and reject `port is not None and port < 1`.
  - Add regression tests for `http://[::1:11434/v1`, `https://example.com:abc/v1`, `https://example.com:99999/v1`, `https://example.com:0/v1`, and valid `http://[::1]:11434/v1`.
- [x] **Reject non-ASCII characters and internal whitespace in `_validate_api_key` (`backend/app/services/llm_chat_broker.py`, `backend/tests/test_chat_broker.py`):**
  - Require visible ASCII characters without spaces (`0x21 <= ord(ch) <= 0x7E`) so masked `key_hint` values containing `…` (U+2026) and pasted keys with internal spaces fail fast with HTTP 400 while preserving all valid key formats (`AQ.*`, `AIza*`, Groq, OpenRouter, OpenAI, custom).
  - Add regression tests for `AQ.A…9988` and keys containing internal spaces.

### 24B.R1 Review Fixes
- [x] **Close `#no-wiki` privacy leaks in Journal titles and `wiki/INSTRUCTIONS.md` (`frontend/src/lib/chatContext.ts`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Skip any Journal entry in `formatJournalContext` when `lineHasNoWikiTag(entry.title)` is true before processing `entry.content`.
  - Pass `instrFile.content` through `stripNoWikiContent(instrFile.content)` in `assembleLibrarianContext` (preserving inline-code mentions such as `` `#no-wiki` ``).
  - Add regression tests covering `#no-wiki` in Journal `title` and unquoted `#no-wiki` sections/paragraphs in `wiki/INSTRUCTIONS.md`.
- [x] **Fix in-flight RAM token race and provider HTTP 401 stale-key stickiness (`frontend/src/lib/directLlmClient.ts`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Add a monotonic `tokenGeneration` counter incremented in `clearLlmChatToken()` (and on `forceRefresh`), gating `cachedLlmToken` writes on `gen === tokenGeneration` and `inFlightLlmTokenPromise = null` on `inFlightLlmTokenPromise === pending`.
  - Clear `cachedLlmToken` in `sendLibrarianChatMessage` when `!params.tokenOverride && err instanceof LlmProviderApiError && err.status === 401` before rethrowing (without failing over).
  - Add regression tests for mid-flight `clearLlmChatToken()` and provider HTTP 401 cache invalidation.
- [x] **Harden `normalizeProposedAction` validation for `parent_id` and ISO `due_date` (`frontend/src/lib/directLlmClient.ts`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Add `asIsoDate(value)` validating `/^\d{4}-\d{2}-\d{2}$/` and real calendar date validity; use it in `todo_create` and `todo_update`.
  - In `todo_update`, only include `parent_id` when `obj.parent_id === null` or `asOptionalInt(obj.parent_id) !== null`, only include `due_date` when `obj.due_date === null || obj.due_date === ""` or `asIsoDate(obj.due_date) !== null`, and compute `hasUpdate` strictly from accepted fields.
  - Add regression tests covering malformed `parent_id`, invalid `due_date`, explicit clears, and valid dates.
- [x] **Protect `wiki/SCHEMA.md` & `wiki/log.md` and prevent same-day `saveChatNoteToWiki` overwrites (`frontend/src/lib/githubWiki.ts`, `frontend/src/lib/chatActions.ts`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Reject `wiki/schema.md` and `wiki/log.md` inside `validateWikiWritePath` with `UnsafeWikiWritePathError`.
  - Add collision-safe `createOnly` support in `writeWikiVaultFile` (`WikiFileAlreadyExistsError`) and update `saveChatNoteToWiki` (when `options.slug` is omitted) to check cached/remote paths and append `-2`, `-3`, etc. on collision instead of overwriting earlier notes.
  - Add regression tests for protected path rejection and non-destructive duplicate-title saves.
- [x] **Scope `wiki/missions/*` boost in `rankWikiFilesForQuery` to mission/schedule queries (`frontend/src/lib/chatContext.ts`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Only apply the `+0.5` `missions/` boost when the query matches EN/HE mission/schedule/routine keywords so general or unrelated queries are not crowded out by `wiki/missions/*.md`.
  - Add unit tests confirming general/unrelated queries rank other vault pages without mission hijacking, while mission queries still boost `wiki/missions/*`.
- [x] **Sanitize multi-line rulebook text and reuse validated `effectiveTz` for Calendar context (`frontend/src/lib/chatActions.ts`, `frontend/src/lib/chatContext.ts`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Collapse `/[\r\n]+/g` to a single space in `normalizeRuleBullet` and `targetSection` so multi-line LLM strings cannot inject Markdown headings into `wiki/INSTRUCTIONS.md`.
  - Have `todayInTimezone` return `{ today, effectiveTz }` (falling back to `"UTC"` for invalid timezones) and reuse `effectiveTz` in the system prompt date line, Journal window, and Calendar `TZDate` bounds.
  - Add regression tests for newline sanitization and invalid `userTimezone` Calendar fallback.

### 24C.R1 Review Fixes
- [x] **Exclude shared 173.74 kB Markdown engine chunk from upfront Workbox precache (`frontend/vite.config.ts`):**
  - Detect the shared lazy Markdown chunk (`react-markdown`, `remark-gfm`, `remark-wiki-link`) in `build.rollupOptions.output.chunkFileNames` and name it `assets/journal-markdown-core-[hash].js`.
  - Add `**/journal-markdown-core-*.{js,css}` to `workbox.globIgnores`, update `endeavor-journal-markdown` runtimeCaching pattern to `/\/assets\/journal-markdown-(?:preview|core|math|highlight)-.*\.(?:js|css)$/`, and confirm `dist/sw.js` excludes the ~174 kB Markdown chunk from `precacheAndRoute`.
- [x] **Refresh mounted `WikiPanel` immediately after browser-direct vault writes (`frontend/src/lib/wikiDb.ts`, `frontend/src/lib/githubWiki.ts`, `frontend/src/components/WikiPanel.tsx`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Export `WIKI_LOCAL_UPDATED_EVENT` (and `notifyLocalWikiUpdated`) from `wikiDb.ts`, dispatch it at the end of `writeWikiVaultFile` after `saveCachedWikiFiles(...)`, listen in `WikiPanel.tsx` to reload `listCachedWikiFiles(userId)` and `getCachedWikiMeta(userId)` when `detail?.userId === userId`, and add a regression unit test verifying the event fires on vault writes.
- [x] **Fix async races in `LibrarianChatDrawer` `handleSend` (`frontend/src/components/chat/LibrarianChatDrawer.tsx`):**
  - Track `prefs.auto_apply_safe` via `autoApplySafeRef` (synced immediately on toggle and via effect), capture `const persisted = persistThreadUpdate(...)` and gate auto-apply on `persisted && !controller.signal.aborted && autoApplySafeRef.current`, check `controller.signal.aborted` / `autoApplySafeRef.current` / thread existence before each `await handleApplyAction(...)`, and gate both `handleSend` and the Send button's `disabled` state on `threadsLoaded`.
- [x] **Make hidden `ChatThreadsOverlay` non-focusable (`frontend/src/components/chat/ChatThreadsOverlay.tsx`):**
  - Add `inert={!open}` to the root `.chat-threads-overlay` container so off-screen buttons inside the `aria-hidden="true"` subtree cannot receive keyboard focus.
- [x] **Ensure 44px mobile touch targets across chat controls and `ChatProviderCard` (`frontend/src/components/chat/LibrarianChatDrawer.tsx`, `frontend/src/styles/chat-messenger.css`, `frontend/src/components/account/ChatProviderCard.tsx`):**
  - Remove `!min-h-[30px]` / `!min-h-[28px]` `!important` utility classes from drawer toast buttons and Context popover `Done` button, moving desktop sizing to non-`!important` classes in `chat-messenger.css` so `@media (max-width: 780px)` enforces `min-height: 44px`.
  - Add `.chat-bot-tools button` to the `@media (max-width: 780px)` `min-height: 44px` rule in `chat-messenger.css`.
  - Update `ChatProviderCard.tsx` model preset buttons to `min-h-11 sm:min-h-9` and the Show/Hide API key button to `h-11 w-11`.

### 24C.R2 Review Fixes
- [x] **Exclude `LibrarianChatDrawer` chunk + CSS from upfront Workbox precache (`frontend/vite.config.ts`):**
  - Map `LibrarianChatDrawer` in `CHUNK_NAME_MAP` and `LibrarianChatDrawer` / `chat-messenger` in `ASSET_PREFIX_MAP` to `chat-drawer`.
  - Add `**/chat-drawer-*.{js,css}` to `workbox.globIgnores` and add a matching `CacheFirst` runtimeCaching rule (or extend the existing chat runtime cache pattern to `/\/assets\/chat-(?:messenger-art|drawer)-.*\.(?:js|css)$/`), bringing PWA precache back well under 1 MiB.
- [x] **Reuse TanStack Query cache when assembling chat task & calendar context (`frontend/src/lib/chatContext.ts`, `frontend/src/components/chat/LibrarianChatDrawer.tsx`):**
  - Accept an optional `queryClient?: QueryClient` in `assembleLibrarianContext` (passed from `LibrarianChatDrawer`) and resolve `todosApi.getView(null)`, `todosApi.getMissions()`, list-children `todosApi.getView(list.id)`, and `calendarApi.listEvents(startIso, endIso)` via `queryClient.fetchQuery({ queryKey, queryFn, staleTime: 45_000 })` (falling back to direct API calls when `queryClient` is omitted in tests) so rapid chat turns do not fire up to 11 redundant backend requests per message.
- [x] **Add per-attempt timeout to `callSingleModel` so hung BYOK providers fail over cleanly (`frontend/src/lib/directLlmClient.ts`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Wrap the caller's `AbortSignal` with a per-attempt timeout (e.g. `60_000ms` via a timeout `AbortController` linked to caller `signal`).
  - If the timeout triggers while caller `signal?.aborted` is false, throw a retryable `LlmProviderApiError` (`status: 408`, `retryable: true`) so `fallback_model` failover runs automatically; if the caller aborted, continue throwing `AbortError`. Add a unit test verifying timeout failover.
- [x] **Normalize `google/` (Gemini) and `openrouter/<vendor>/<model>` prefixes in `normalizeModelForProvider` (`frontend/src/lib/directLlmClient.ts`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Strip leading `google/` when `provider === "gemini"` (matching `compile_wiki.py`), and strip leading `openrouter/` when `provider === "openrouter"` and the remainder still contains `/` (e.g. `openrouter/google/gemini-2.5-flash` -> `google/gemini-2.5-flash`) while keeping `openrouter/free` and `openrouter/auto` intact. Add unit tests for all cases.
- [x] **Use a string-aware JSON repair scanner in `tryParseJsonLoose` (`frontend/src/lib/directLlmClient.ts`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Replace the naive `.replace(/\\(['_])/g, "$1")` regex with a small character-level string scanner that preserves valid `\\` escapes, strips only invalid single-backslash `\'` / `\_` escapes inside JSON strings, and escapes raw unescaped `\n` / `\r` / `\t` inside quoted strings before falling back to `JSON.parse`. Add regression tests for `\\'` and multi-line string values in `endeavor-actions`.
- [x] **Mirror Chat `todo_update` completions into the local Journal Activity Log (`frontend/src/lib/chatActions.ts`):**
  - When `executeChatAction` handles `todo_update` with `action.is_completed === true`, call `logCompletedTaskToJournal(userId, updated.title)` (best-effort) so task completions approved in Chat stay consistent with `TodoPanel` and `MissionsSection`.
- [x] **Trim whole lines cleanly in `mergeFallbackInstructions` (`frontend/src/lib/chatActions.ts`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Drop whole oldest lines from the front of `[...existingLines, ...additions]` until `lines.join("\n").length <= MAX_FALLBACK_INSTRUCTIONS_CHARS` (only hard-slicing if the final single line itself exceeds `4000` chars). Add a unit test verifying no mid-word truncation.
- [x] **Allow updating BYOK model / fallback / base URL without re-entering the API key (`backend/app/schemas.py`, `backend/app/services/llm_chat_broker.py`, `backend/tests/test_chat_broker.py`, `frontend/src/components/account/ChatProviderCard.tsx`, `frontend/src/types.ts`):**
  - Make `api_key` optional on `ChatProviderConnectRequest` (`Optional[str] = Field(default=None, max_length=512)`). When omitted/blank on `POST /api/chat/provider/connect`, reuse the existing encrypted key only if a config already exists for the same `provider` (otherwise return HTTP 400 requiring an API key); if `provider` changes or no key is stored, require a new `api_key`.
  - Update `ChatProviderCard.tsx` so editing an already-connected provider with the same provider selected allows leaving the API key field blank to keep the saved key (with clear helper text and `required` toggled dynamically when provider changes or not yet connected). Add backend tests for same-provider metadata update without key and provider-change requiring key.

---

## Phase 25: Resilient Standby Librarian & Full Vault Operations
**Goal:** Turn Direct Librarian Chat into a resilient **Standby Librarian Operator** for the Vault: (25A, shipped in `512193e`) ordered multi-provider BYOK failover + chat-tuned exponential backoff, and (25B) bounded 2-step on-demand full-page vault reading, single & grouped **Multi-File Batch Plan Cards** committed atomically via the GitHub Git Data API, and a **3-level Chat Autonomy Mode** (`review` / `safe_auto` / `free_range`) with **zero database migrations**.

### Stage 25A: Multi-Provider Chat Failover Chain & Chat-Tuned Exponential Backoff *(Committed in `512193e`)*
- [x] **Backward-compatible multi-provider credential broker (`backend/app/services/llm_chat_broker.py`, `backend/app/schemas.py`, `backend/app/routers/chat.py`, `backend/tests/test_chat_broker.py`):**
  - Extend the Fernet-encrypted `llm_chat` JSON payload in `OAuthToken` to store an ordered `providers` list (`1..6` entries), where each entry has `{ id, provider, api_key, model, fallback_model, api_base }`.
  - Maintain 100% backward compatibility with legacy single-provider payloads: `_parse_stored_payload` normalizes legacy `{ provider, api_key, ... }` dicts into a 1-element `providers` list (`id: "legacy-1"`) on read, and `get_llm_chat_status` / `mint_llm_chat_token` continue returning top-level `provider`, `model`, `fallback_model`, `api_base`, `key_hint` (from `providers[0]`) alongside the new `providers` array (`ChatProviderEntryStatus` / `ChatProviderEntryToken`).
  - Update `ChatProviderConnectRequest` so `POST /api/chat/provider/connect` accepts either the legacy single-provider fields OR a `providers: list[ChatProviderEntryConnect]` array (rejecting payloads that mix both). Validate every entry with `_validate_api_key` (visible ASCII, no prefix regex so Gemini `AQ.` and `AIza` keys both work), `_validate_model_id`, `_validate_api_base`, and safe non-duplicate entry `id`s.
  - When an entry omits `api_key`, reuse an existing encrypted key ONLY when matching an existing entry's `id` with the same `provider` — or when matching a single legacy `"legacy-1"` row with the same `provider` (strictly preventing `"legacy-1"` key cloning into a second entry or duplicate IDs); otherwise raise `LlmChatValidationError` (HTTP `400`).
  - Keep `Cache-Control: no-store` and `401` omitting `X-App-Auth-Required: 1` when unconnected.
  - Add pytest coverage for: multi-provider save/status/mint, key preservation on metadata/reorder updates without re-entering keys, rejecting missing key on new/changed provider, rejecting `"legacy-1"` key cloning and duplicate IDs, enforcing max `6` providers, and backward compatibility with legacy single-provider rows.
- [x] **Ordered cross-provider failover & chat-tuned exponential backoff (`frontend/src/lib/directLlmClient.ts`, `frontend/src/types.ts`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Update `ChatProviderStatus`, `ChatProviderToken`, and `ChatProviderConnectInput` types in `frontend/src/types.ts` to include the ordered `providers` array.
  - Build a flat ordered candidate queue across all configured provider entries (each entry's `model`, followed by its optional `fallback_model`, in priority order).
  - Implement chat-tuned retry + failover in `sendLibrarianChatMessage`:
    - Transient server/network/timeout errors (`status` in `0, 408, 500, 502, 503, 504`): retry the current candidate up to `2` times with short cancellable exponential backoff + jitter (`1000ms`, `2000ms`, aborted cleanly via `AbortSignal`), then fail over to the next candidate. Do NOT misclassify upstream `LlmProviderApiError` messages containing `"aborted"` (e.g., Gemini gRPC `ABORTED` on HTTP `503`/`500`) as client aborts.
    - Rate limit (`429`), missing/retired model (`404`), or auth error (`401`/`403`): **skip backoff and fail over immediately** to the next candidate (on `401`/`403`, skip remaining models on that same provider entry). Only clear the cached RAM token if *all* attempted candidates fail with `401`.
    - Accept optional `onStatus?: (message: string) => void` and `sleepFn` override (for fast deterministic unit tests) so the chat drawer can show live progress (e.g., `"Gemini busy — retrying (1/2)…"` / `"Gemini rate-limited — switching to Groq…"`).
  - Add Vitest tests covering: transient `503` backoff recovery, upstream `"aborted"` `503` retry/failover, `429` immediate cross-provider failover (`Gemini -> Groq -> OpenRouter`), `401` on primary failing over to valid secondary without clearing RAM cache, and `AbortSignal` cancelling mid-backoff cleanly.
- [x] **Multi-provider management UI & live status (`frontend/src/components/account/ChatProviderCard.tsx`, `frontend/src/components/chat/LibrarianChatDrawer.tsx`):**
  - Upgrade `ChatProviderCard.tsx` to display and manage the ordered fallback chain (`#1 Primary`, `#2 Fallback` … up to `6`):
    - Each row displays provider badge, model (+ optional same-provider fallback & endpoint), masked `key_hint`, and `Move Up` / `Move Down` / `Edit` / `Remove` buttons (`44px+` touch targets on mobile).
    - Include an **Add Fallback Provider** button and an inline editor form that allows leaving the API key blank when editing an existing entry on the same provider.
    - Handle transient `statusQuery.isError` explicitly with an inline Retry alert (`min-h-11` Retry button) and suppress the empty connect form so saved providers can never be overwritten on transient fetch errors.
    - Save the full ordered `providers` array via `chatApi.connectProvider({ providers })` and clear the `"llm_chat"` RAM token cache on save/disconnect.
  - Wire `onStatus` in `LibrarianChatDrawer.tsx` into the in-flight assistant thinking/status banner (`role="status"`).
- [x] **Stage 25A Verification & Doc Sync:**
  - Run `Push-Location backend; .\.venv\Scripts\python.exe -m pytest -v; Pop-Location`, `npm.cmd --prefix frontend run test`, and `npm.cmd --prefix frontend run build` with zero errors.
  - Check off Stage 25A in `IMPROVEMENT_PLAN.md` and update `AGENTS.md` per Rule #7.

### 25A.R1 Review Fixes
- [x] **Fail over immediately on client-side timeout (`408`) instead of retrying 3× × 60s (`frontend/src/lib/directLlmClient.ts`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Remove `408` from `TRANSIENT_RETRY_STATUSES` (keeping `2` short exponential-backoff retries for `0, 500, 502, 503, 504`) and handle `err.status === 408` in the immediate-failover branch alongside `429` and `404` (with a clear `formatFailoverStatus` message like `"${failedCandidate.providerLabel} timed out — switching to ${targetDesc}…"`).
  - Update the timeout failover unit test in `chatEngine.test.ts` to assert immediate failover (`2` fetch calls total: 1 timed-out primary + 1 backup) without backoff sleep.
- [x] **Deduplicate normalized primary vs fallback model names in `buildAttemptCandidates` (`frontend/src/lib/directLlmClient.ts`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Compare `normalizeModelForProvider(entry.provider, fallbackModel) !== normalizeModelForProvider(entry.provider, primaryModel)` so equivalent aliases (e.g. `gemini/gemini-2.5-flash` vs `gemini-2.5-flash` or `openrouter/google/gemini-2.5-flash` vs `google/gemini-2.5-flash`) are not queued twice.
  - Add a unit test verifying aliased primary/fallback pairs only issue a single candidate attempt.
- [x] **Preserve open editor state on row reorder and reset form fields on `Disconnect All` (`frontend/src/components/account/ChatProviderCard.tsx`):**
  - Pass `closeForm?: boolean` (default `true`, `false` for `handleMoveEntry`) into `saveChainMutation` so reordering rows does not wipe an open Add/Edit form (and only close the form on remove if the removed entry is currently being edited).
  - Reset `provider`, `model`, `fallbackModel`, and `apiBase` back to `CHAT_PROVIDER_PRESETS.gemini` defaults inside `disconnectMutation.onSuccess`.

### Stage 25B: 2-Step On-Demand Vault Read, Atomic Multi-File Vault Edits & 3-Level Chat Autonomy
- [x] **3-level Chat Autonomy Mode — Zero DB Migration (`backend/app/schemas.py`, `backend/app/routers/account.py`, `backend/tests/test_chat_broker.py`, `frontend/src/types.ts`, `frontend/src/hooks/useChatPreferences.ts`, `frontend/src/components/chat/LibrarianChatDrawer.tsx`):**
  - Add `ChatAutonomyMode = Literal["review", "safe_auto", "free_range"]` to `backend/app/schemas.py` and `autonomy_mode: ChatAutonomyMode = "review"` to `ChatPreferences` and `ChatPreferencesUpdate` (stored inside existing `User.chat_prefs` JSON text column — **zero Alembic migration**).
  - Backward compatibility in `resolve_chat_prefs`: if `autonomy_mode` is absent on legacy rows, derive `"safe_auto"` when `auto_apply_safe` is `True`, else `"review"`. In `PATCH /api/account/chat-preferences`, keep `autonomy_mode` and legacy `auto_apply_safe` mutually synced (setting `autonomy_mode` updates `auto_apply_safe = (autonomy_mode != "review")`; legacy `auto_apply_safe`-only patches map `True -> "safe_auto"`, `False -> "review"`).
  - Mirror `ChatAutonomyMode` in `frontend/src/types.ts` and `useChatPreferences.ts` (falling back safely on older cached prefs).
  - Replace the single checkbox in `LibrarianChatDrawer.tsx` (Context & Controls popover) with a clean 3-mode segmented selector (`Review` | `Safe Auto` | `Free Range`, `44px+` mobile touch targets) with clear descriptions and a subtle warning badge when `Free Range` is active.
  - Add backend pytest coverage in `backend/tests/test_chat_broker.py` verifying legacy `auto_apply_safe` migration on read, `PATCH /api/account/chat-preferences` for all 3 modes, and invalid mode rejection (HTTP `422`).
- [x] **Browser-direct Library delete & atomic 1-commit Multi-File Git Data API engine (`frontend/src/lib/githubWiki.ts`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Export `validateWikiDeletePath(relPath)` (enforcing `validateWikiWritePath(relPath)` — blocking `wiki/SCHEMA.md`, `wiki/log.md`, `wiki/skills/*`, traversal, non-`.md` — AND additionally blocking `wiki/INSTRUCTIONS.md` and `wiki/index.md` via `PROTECTED_WIKI_DELETE_PATHS`) and `deleteWikiVaultFile(userId, relPath, commitMessage)` (Contents API `GET` SHA + `DELETE`, mapping `401 -> WikiReconnectRequiredError`, `403 -> WikiReadOnlyTokenError`, calling `deleteCachedWikiFiles` + `notifyLocalWikiUpdated`).
  - Export `commitWikiVaultBatch(userId, operations, commitMessage)` for atomic **1-commit** multi-file writes directly from the browser using GitHub's Git Data API (same `Contents: Read and write` PAT):
    - Validate every operation upfront before any remote mutation: `validateWikiWritePath` (for `create`/`update`) or `validateWikiDeletePath` (for `delete`), reject duplicate normalized target paths within a single batch, and enforce hard safety caps (**max `12` file operations** and **max `3` deletes** per batch).
    - Flow: `GET /git/ref/heads/{branch}` -> `GET /git/commits/{headSha}` (`baseTreeSha`) -> for `create` verify target does not already exist in remote tree (throwing `WikiFileAlreadyExistsError`), for `update` (`mode: "append"`) fetch live remote blob content and merge cleanly (stamping frontmatter `updated: YYYY-MM-DD`) -> `POST /git/blobs` (UTF-8) for each created/updated file -> `POST /git/trees` with `{ base_tree, tree }` (using `{ path, mode: "100644", type: "blob", sha: null }` for deletes) -> `POST /git/commits` with `{ message, tree, parents: [headSha] }` -> `PATCH /git/refs/heads/{branch}` with `{ sha: newCommitSha, force: false }`.
    - Map `401 -> WikiReconnectRequiredError`, `403 -> WikiReadOnlyTokenError`, and `422` non-fast-forward conflict -> clear retry message (*"Library Vault changed remotely — sync Library and retry"*).
    - Immediately sync local IndexedDB (`saveCachedWikiFiles` + `deleteCachedWikiFiles`) and fire `notifyLocalWikiUpdated(userId, ...)` so mounted `WikiPanel` updates live; return `{ commitSha, parentCommitSha, changedPaths, deletedPaths, commitUrl }`.
  - Add Vitest coverage for protected-path lockouts (including `wiki/SCHEMA.md`, `wiki/log.md`, `wiki/INSTRUCTIONS.md`, `wiki/index.md`, `wiki/skills/*`, traversal), batch caps (max 12 ops / max 3 deletes / duplicate path rejection), `deleteWikiVaultFile`, `commitWikiVaultBatch` atomic Git Data API flow + `422` conflict + `403` read-only error, and `WIKI_LOCAL_UPDATED_EVENT` dispatch.
- [x] **Compact `#no-wiki`-filtered Vault Directory & bounded 2-step On-Demand Vault Read loop (`frontend/src/lib/chatContext.ts`, `frontend/src/lib/directLlmClient.ts`, `frontend/src/components/chat/LibrarianChatDrawer.tsx`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Export `buildWikiDirectory(files, maxChars)` in `chatContext.ts` listing cached `wiki/**/*.md` paths & titles while strictly excluding any `#no-wiki` page (frontmatter, title, or preamble).
  - Upgrade `rankWikiFilesForQuery` to inspect both the latest prompt and recent conversation turns for explicit `[[wikilink]]` mentions, exact `wiki/...` paths, and bilingual EN/HE keyword matches.
  - Add a bounded **2-step on-demand vault read protocol**:
    - Teach the system prompt in `chatContext.ts` to emit a fenced ` ```endeavor-read\n{"paths": ["wiki/..."]}\n``` ` block whenever it needs the exact full text of specific pages from the directory before answering or proposing edits.
    - Parse `readRequests: string[]` in `parseLibrarianResponse` (`directLlmClient.ts`), validating every path (must stay inside `wiki/*.md`, no traversal, no `wiki/skills/*`).
    - Add a testable helper (`loadRequestedWikiPages(userId, requestedPaths, limits)` in `chatContext.ts`) that reads strictly from local IndexedDB `wikiDb.ts`, runs every page through fail-closed `stripNoWikiContent`, and bounds reads to **max `4` files / max `18,000` chars combined**.
    - In `LibrarianChatDrawer.tsx`, when Pass 1 returns `readRequests` (and `sources.vault` is enabled), execute **at most 1 follow-up read round** (max 2 LLM calls per user turn), update `sendingStatus` (e.g., `"Reading 2 Library pages…"`), inject the exact full pages as read-only context, and run Pass 2 for the final grounded reply + action card(s).
  - Teach the system prompt about `wiki_create`, `wiki_update` (`append` | `replace`), `wiki_delete`, and `wiki_batch`, enforcing `wiki/SCHEMA.md` frontmatter, `> [!librarian]` separation for external AI notes, and protected path rules.
- [x] **Single & Grouped Multi-File Batch Plan Cards + 3-Level Autonomy Enforcement (`frontend/src/types.ts`, `frontend/src/lib/directLlmClient.ts`, `frontend/src/lib/chatActions.ts`, `frontend/src/components/chat/ChatActionCard.tsx`, `frontend/src/components/chat/LibrarianChatDrawer.tsx`, `frontend/src/styles/chat-messenger.css`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Add `wiki_create`, `wiki_update` (`mode: "append" | "replace"`), `wiki_delete`, and `wiki_batch` (`operations: WikiBatchOperation[]`, `commit_message`, `summary`, `reason`) to `ChatProposedActionType`, `VALID_ACTION_TYPES`, and `normalizeProposedAction` in `directLlmClient.ts`. When an assistant reply emits 2+ standalone wiki write actions (`wiki_create` / `wiki_update` / `wiki_delete`), auto-group them into a single atomic `wiki_batch` plan card so multi-file refactors always land as 1 clean Git commit.
  - Export `shouldAutoApplyAction(action, autonomyMode)` in `chatActions.ts` (keeping `isSafeForAutoApply(action)` as a wrapper for `"safe_auto"`):
    - `"review"`: always `false`.
    - `"safe_auto"`: `true` ONLY for `todo_create`, `calendar_create`, `wiki_create`, and single-file `wiki_update` (`mode === "append"`). Never auto-applies `replace`, `delete`, `wiki_batch`, `todo_update`/`delete`, `calendar_update`/`delete`, or `rulebook_append`.
    - `"free_range"`: `true` for app actions and single/multi-file vault edits (`wiki_create`, `wiki_update`, `wiki_delete`, `wiki_batch`) strictly within hard caps (max `12` ops / max `3` deletes per batch; protected paths always hard-blocked). Keep `rulebook_append` requiring explicit user tap even in Free Range to prevent prompt-injection self-modification of `wiki/INSTRUCTIONS.md`.
  - Implement execution in `executeChatAction` (`chatActions.ts`): `wiki_create` (`createOnly: true`), `wiki_update` (`append` or `replace`), `wiki_delete`, and `wiki_batch` (`commitWikiVaultBatch`), invalidating `["wiki"]` and returning `commitSha` / `commitUrl` on `appliedResult`.
  - Upgrade `ChatActionCard.tsx` + `chat-messenger.css`:
    - Single wiki cards: clear badge (`Create Wiki Page` / `Append to Wiki Page` / `Replace Wiki Page` / `Delete Wiki Page`), `wiki/...` path pill, `dir="auto"` BiDi, expandable & editable Markdown `<textarea>` (`16px` mobile font, `44px+` touch targets), **Approve / Edit / Dismiss**, and **Open** button once applied.
    - **Multi-File Batch Plan Card (`wiki_batch`)**: file count + summary, per-file include/exclude checkboxes, per-file operation badge (`Create` / `Append` / `Replace` / `Delete`), per-file expandable & editable Markdown preview, editable commit message, single **Approve & Commit (N files)** action, and applied state showing short commit SHA + **Open** links for created/updated pages.
  - Add Vitest coverage for `shouldAutoApplyAction` across all 3 autonomy modes, 2-step `endeavor-read` parsing & bounded IndexedDB read helper (`#no-wiki` skipped), auto-grouping 2+ wiki ops into `wiki_batch`, `wiki_create`/`wiki_update`/`wiki_delete`/`wiki_batch` execution, and read-only PAT / conflict error handling.
- [x] **Stage 25B Verification & Doc Sync:**
  - Run `Push-Location backend; .\.venv\Scripts\python.exe -m pytest -v; Pop-Location`, `npm.cmd --prefix frontend run test`, `npm.cmd --prefix frontend run build`, and `git diff --check` with zero errors.
  - Check off Stage 25B in `IMPROVEMENT_PLAN.md` and update `AGENTS.md`, `VISION.md`, and `.agents/brain/active-context.md` per Rule #7.

---

## Phase 26: Live App Control (Missions, Natural Journal Append & On-Demand Routines)
**Goal:** Complete the **Standby Librarian Operator** across the rest of Endeavor so users can command Chat to manage Daily / Weekly / Monthly Missions live (keeping `Lists -> ✦ Missions` and `wiki/missions/*.md` aligned), append natural-voice prose to any Journal day (strictly append-only, synced to active cloud storage), and trigger GitHub Actions Librarian routines (`nightly-wiki.yml` & `librarian-routines.yml`) directly from inside the Chat drawer — with **zero database migrations** and **zero diary/wiki prose ever passing through Render or Neon**.

### Stage 26A: Live Missions Control & Natural-Voice Journal Append
- [x] **User-session Missions mutation endpoint — Zero DB Migration (`backend/app/schemas.py`, `backend/app/services/agent_service.py`, `backend/app/routers/todos.py`, `backend/tests/test_agent_api.py`, `frontend/src/api.ts`, `frontend/src/types.ts`):**
  - Add `UserMissionsManageRequest` in `backend/app/schemas.py` supporting `cadence: MissionCadence` (`"daily" | "weekly" | "monthly"`), `mode: Literal["add", "swap", "replace"]`, optional `period: str` (computed automatically in `current_user.timezone` using Shabbat-anchored Saturday weeks when omitted), optional `replace_node_id: int` (required for `mode="swap"`), and `missions: list[AgentMissionItemInput]` (`min_length=1, max_length=7`, `max_length=1` for `swap`).
  - Implement `manage_user_missions(session, user, payload)` in `backend/app/services/agent_service.py` (reusing mission-root lookup/creation and `build_missions_response` while preserving `is_mission_root` invariants):
    - `mode="add"`: appends 1..7 missions to the cadence root (creating root if absent) without deleting existing missions.
    - `mode="swap"`: verifies `replace_node_id` belongs to `user_id` AND is a direct non-list child of that cadence's `is_mission_root`, replacing its title/reason/due_date (and resetting `is_completed=False`, `completed_at=None`) at the same `position`.
    - `mode="replace"`: explicitly replaces the current cadence root's missions with the new set for `period` (single atomic commit).
  - Expose `POST /api/todos/missions` (cookie-authenticated via `get_current_user`, `@limiter.limit("30/minute")`, returning `MissionsResponse`) in `backend/app/routers/todos.py`.
  - Add `todosApi.manageMissions(...)` in `frontend/src/api.ts` and matching types in `frontend/src/types.ts`.
  - Add pytest coverage in `backend/tests/test_agent_api.py` for `add`, `swap` (including cross-user & non-mission-node rejection with `404`/`400`), `replace`, and Shabbat-anchored period auto-resolution.
- [x] **Live Missions Chat actions & Vault tracker sync (`frontend/src/types.ts`, `frontend/src/lib/directLlmClient.ts`, `frontend/src/lib/chatContext.ts`, `frontend/src/lib/chatActions.ts`, `frontend/src/components/chat/ChatActionCard.tsx`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Add `mission_upsert` (`cadence`, `mode: "add" | "replace"`, `period?`, `missions: [{ title, reason, due_date? }]`) and `mission_swap` (`cadence`, `replace_node_id`, `title`, `reason`, `due_date?`) to `ChatProposedActionType`, parser (`directLlmClient.ts`), and system prompt (`chatContext.ts`, including each active mission's `id` and cadence in `formatTodoTreeContext` so swaps target exact IDs).
  - In `executeChatAction` (`chatActions.ts`): call `todosApi.manageMissions(...)`, invalidate `["todos"]`, and best-effort update `wiki/missions/{daily|weekly|monthly}.md` via `writeWikiVaultFile` so the human-readable Vault tracker stays synced with `Lists -> ✦ Missions` (if the Library PAT is read-only or unconnected, keep the Endeavor mission update succeeded and surface a non-blocking notice).
  - Autonomy rules in `shouldAutoApplyAction`: `review` asks; `safe_auto` auto-applies `mission_upsert` (`mode === "add"`) only; `free_range` auto-applies `mission_upsert` (`add`/`replace`) and `mission_swap`.
  - Render clean Mission action cards in `ChatActionCard.tsx` showing cadence pill (`Daily` / `Weekly` / `Monthly`), mission titles + reasons (`dir="auto"` BiDi), and a 1-tap jump or summary once applied.
- [x] **Natural-voice, strictly append-only Journal action (`frontend/src/types.ts`, `frontend/src/lib/directLlmClient.ts`, `frontend/src/lib/chatContext.ts`, `frontend/src/lib/chatActions.ts`, `frontend/src/components/chat/ChatActionCard.tsx`, `frontend/src/components/chat/LibrarianChatDrawer.tsx`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Add `journal_append` (`{ type: "journal_append", date?: "YYYY-MM-DD", text: string, reason }`) — **strictly append-only** (intentionally NO `journal_replace` or `journal_delete` action type!).
  - Instruct the system prompt in `chatContext.ts` that `journal_append` MUST be written in **plain, natural first-person prose matching the user's Hebrew/English voice** as if the user typed it directly—never adding `> [!librarian]` callouts, prefixes, or robotic AI attribution unless explicitly requested.
  - Implement execution in `executeChatAction` (`chatActions.ts`):
    - Resolve `date` (defaulting to today in `userTimezone` via `getLocalDateKey`, validating strict `YYYY-MM-DD`).
    - Write via serialized `updateLocalEntry(userId, date, ...)` (`journalDb.ts`) using `appendDiaryBlockBeforeActivityLog(existing?.content ?? "", text)` (`journalActivityLog.ts`) so `## Activity Log` always stays pinned at the bottom, preserving existing `title`, `bookmarked`, `loggedActivityIds`, `driveFileId`, `githubSha`, and setting `dirty: true`.
    - Dispatch `JOURNAL_LOCAL_UPDATED_EVENT` so a mounted `JournalPanel` refreshes immediately.
    - Best-effort push ONLY that target day (`uploadDates: [date], pullRemote: false`) through the user's active storage provider (`user.journal_prefs.storage_provider`: `syncWithGitHub` in `githubJournal.ts` or `syncWithGoogleDrive` in `googleDriveJournal.ts`). If offline or cloud auth is expired, keep the entry safely persisted locally (`dirty: true`) with a clear notice (*"Saved locally to Journal (YYYY-MM-DD) — tap Sync in Journal when reconnected"*).
  - Render `journal_append` in `ChatActionCard.tsx` with target date badge, expandable & editable natural-prose `<textarea>` (`dir="auto"`, `16px` mobile font, `44px+` touch targets), **Append to Journal** / **Dismiss**, and a 1-tap **Open Day** button (`onOpenJournalDate(date)`) once applied.
  - Autonomy rules in `shouldAutoApplyAction`: `review` asks; `safe_auto` and `free_range` auto-apply `journal_append` (non-destructive append-only).
- [x] **Stage 26A Verification & Doc Sync:**
  - Add Vitest coverage for `mission_upsert` / `mission_swap` (including read-only PAT graceful fallback), `journal_append` (preserving existing prose + bottom-pinned `## Activity Log`, active GitHub vs Google Drive targeted single-day push, offline local fallback), and autonomy policies.
  - Run full backend `pytest -v`, `npm.cmd --prefix frontend run test`, `npm.cmd --prefix frontend run build`, and `git diff --check`. Update `IMPROVEMENT_PLAN.md` and `AGENTS.md` per Rule #7.

### Stage 26B: Trigger GitHub Actions Librarian Routines From Inside Chat
- [x] **Browser-direct GitHub Actions dispatch & run polling (`frontend/src/lib/githubWiki.ts`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Export `WikiActionsPermissionError` (actionable message explaining how to grant **`Actions: Read and write`** on the `Endeavor-Library` Fine-Grained PAT in GitHub settings) and `WikiWorkflowNotFoundError`.
  - Export strict allowlisted workflow registry matching `wiki-vault-template/.github/workflows/`:
    - `nightly-wiki.yml` -> `inputs: { mode }` where `mode` ∈ `["ingest", "enrich", "lint", "synthesize"]`
    - `librarian-routines.yml` -> `inputs: { routine }` where `routine` ∈ `["all-morning", "actions", "missions-auto", "missions-daily", "missions-weekly", "missions-monthly"]`
  - Export `dispatchWikiWorkflow(userId, workflowFile, inputValue)`: validates against the allowlist, uses the existing RAM-only `github_wiki` PAT (`getWikiToken`), calls `POST /repos/{owner}/{repo}/actions/workflows/{workflowFile}/dispatches` with `{ ref: branch, inputs }`, and maps `401 -> WikiReconnectRequiredError`, `403 -> WikiActionsPermissionError`, `404 -> WikiWorkflowNotFoundError`.
  - Export `pollWikiWorkflowRun(userId, workflowFile, triggeredAfterIso)`: calls `GET /repos/{owner}/{repo}/actions/workflows/{workflowFile}/runs?branch={branch}&event=workflow_dispatch&per_page=5` and matches the newest run created at/after `triggeredAfterIso - 15s`, returning `{ id, status, conclusion, htmlUrl, createdAt, updatedAt }` (handling `403 -> WikiActionsPermissionError` cleanly).
- [x] **`workflow_dispatch` Chat action, live status polling & 1-tap Sync Library (`frontend/src/types.ts`, `frontend/src/lib/directLlmClient.ts`, `frontend/src/lib/chatContext.ts`, `frontend/src/lib/chatActions.ts`, `frontend/src/components/chat/ChatActionCard.tsx`, `frontend/src/components/chat/LibrarianChatDrawer.tsx`, `frontend/src/styles/chat-messenger.css`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Add `workflow_dispatch` (`{ type: "workflow_dispatch", workflow: "nightly-wiki.yml" | "librarian-routines.yml", input_value: string, label?: string, reason }`) to `ChatProposedActionType`, strictly validated against the allowlist in `directLlmClient.ts`.
  - Teach the system prompt in `chatContext.ts` natural routine triggers (*"Ingest today's journal now"*, *"Enrich my vault"*, *"Lint my wiki"*, *"Synthesize my wiki"*, *"Run morning routines"*, *"Refresh weekly missions"*).
  - Execute `workflow_dispatch` in `executeChatAction` (`chatActions.ts`), storing `{ workflow, inputValue, dispatchedAt }` on `appliedResult`.
  - Upgrade `ChatActionCard.tsx` (and `LibrarianChatDrawer.tsx`) to show a live routine status lifecycle once dispatched:
    - Polls `pollWikiWorkflowRun` with bounded intervals (`5s -> 10s`, capping at 5 minutes, stopping immediately on `completed` or unmount/drawer close).
    - Displays live status pill (`Queued` / `In Progress` / `Completed` / `Failed`), a direct link to open the run on GitHub (`rel="noopener noreferrer"`), and on completion a prominent 1-tap **Sync Library** button (`syncWikiWithGitHub(userId)` + `notifyLocalWikiUpdated` + invalidating `["todos"]` and `["agent-proposals"]` when `librarian-routines.yml` ran!).
    - When `WikiActionsPermissionError` (`403`) occurs, renders a clear inline helper explaining how to add **`Actions: Read and write`** to the `Endeavor-Library` Fine-Grained PAT (and reconnect in `Account -> Integrations`).
  - Autonomy rules in `shouldAutoApplyAction`: requires explicit tap in `review` & `safe_auto`; auto-dispatches in `free_range` (strictly once per action ID — never re-triggered on reload).
  - Add Vitest coverage for workflow allowlist validation, `dispatchWikiWorkflow` (`204`, `401`, `403 -> WikiActionsPermissionError`, `404`), `pollWikiWorkflowRun` run matching, autonomy gating, and post-run sync invalidation.
- [x] **Stage 26B Verification & Doc Sync:**
  - Run `Push-Location backend; .\.venv\Scripts\python.exe -m pytest -v; Pop-Location`, `npm.cmd --prefix frontend run test`, `npm.cmd --prefix frontend run build`, and `git diff --check` with zero errors.
  - Check off Stage 26B in `IMPROVEMENT_PLAN.md` and update `AGENTS.md`, `VISION.md` (moving Phases 25B & 26 into Current Capabilities), `wiki-vault-template/SETUP_WIKI.md` (noting optional `Actions: Read and write` permission for chat-triggered routines), and `.agents/brain/active-context.md` per Rule #7.

### Stage 26C: Post-Review Security, Cache & Polling Hardening
- [x] **Block `wiki/INSTRUCTIONS.md` self-modification outside `rulebook_append` (`frontend/src/lib/githubWiki.ts`, `frontend/src/lib/directLlmClient.ts`, `frontend/src/lib/chatActions.ts`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Add `"wiki/instructions.md"` to `PROTECTED_WIKI_WRITE_PATHS` in `githubWiki.ts` (or gate it by default in `validateWikiWritePath(relPath, { allowInstructions?: boolean })`) so `writeWikiVaultFile` / `commitWikiVaultBatch` reject LLM-originated `wiki_create`, `wiki_update`, and `wiki_batch` writes to `wiki/INSTRUCTIONS.md`.
  - Allow only `appendVaultInstructions` (invoked exclusively by user-approved `rulebook_append` actions) to pass `{ allowInstructions: true }`.
  - Ensure `isWikiActionValidForAutoApply` and `normalizeProposedAction` also reject `wiki_create` / `wiki_update` / `wiki_batch` targeting `wiki/INSTRUCTIONS.md` so prompt injection can never bypass the `rulebook_append` approval gate in `safe_auto` or `free_range` mode.
  - Add Vitest regression tests verifying `wiki_update` (`append` and `replace`), `wiki_create`, and `wiki_batch` targeting `wiki/INSTRUCTIONS.md` are blocked from auto-apply and write execution, while `rulebook_append` still works normally.
- [x] **Fix post-routine proposals query invalidation key (`frontend/src/lib/chatActions.ts`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - In `syncLibraryAfterWorkflowRun`, change `queryClient?.invalidateQueries({ queryKey: ["agent-proposals"] })` to `queryClient?.invalidateQueries({ queryKey: ["agent", "proposals"] })` so it matches `LibrarianProposalsBanner.tsx`'s `["agent", "proposals", "pending"]` query key.
  - Update the unit test assertion in `frontend/src/lib/__tests__/chatEngine.test.ts` to expect `["agent", "proposals"]`.
- [x] **Fix `WorkflowDispatchStatusPanel` post-5-min & error status handling (`frontend/src/components/chat/ChatActionCard.tsx`, `frontend/src/styles/chat-messenger.css`):**
  - On mount (when `drawerOpen && userId != null && !run`), always execute one immediate `pollWikiWorkflowRun` fetch even if `Date.now() >= deadlineMs`, so reopening the drawer >5 minutes after dispatch reflects `Completed` + `Sync Library` instead of staying stuck on `Queued` with *"Auto-refresh paused after 5 min"*. Only set `timedOut = true` if that initial check returns `"continue"` past the deadline.
  - When `run === null && (pollError || permissionError)`, render an `"Unavailable"` / `"Error"` status pill tone instead of `"Queued"`.
- [x] **Always perform tree lookup in `commitWikiVaultBatch` (`frontend/src/lib/githubWiki.ts`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Remove the `needsTreeLookup` skip in `commitWikiVaultBatch` so pure-`replace` batches also inspect `baseTreeSha` (`GET /git/trees/{baseTreeSha}?recursive=1`) and preserve canonical remote casing (`targetPath = remoteExisting?.path ?? op.path`) instead of creating case-duplicate files on GitHub.
  - Add a unit test verifying a pure-`replace` batch targeting `wiki/projects/endeavor.md` resolves to an existing `wiki/Projects/Endeavor.md` path.
- [x] **Cleanup & modularization (`frontend/src/lib/chatActions.ts`, `frontend/src/components/chat/ChatActionCard.tsx`):**
  - Delete duplicate `stampUpdatedDateInFrontmatter` in `chatActions.ts` and reuse the already-imported `stampWikiUpdatedDate` from `githubWiki.ts`.
  - Optionally extract `WorkflowDispatchStatusPanel` (and batch/mission sub-views if clean) out of `ChatActionCard.tsx` (`1,298` lines) into sibling component(s) under `frontend/src/components/chat/` without changing behavior.
- [x] **Stage 26C Verification:**
  - Run `Push-Location backend; .\.venv\Scripts\python.exe -m pytest -v; Pop-Location`, `npm.cmd --prefix frontend run test`, `npm.cmd --prefix frontend run build`, and `git diff --check` with zero errors.
  - Check off Stage 26C in `IMPROVEMENT_PLAN.md`.

### Stage 26D: Librarian Chat UI Deduplication
- [x] **Share a single `LazyMessengerArt` wrapper (`frontend/src/components/chat/LazyMessengerArt.tsx`, `frontend/src/components/chat/LibrarianFab.tsx`, `frontend/src/components/chat/LibrarianChatDrawer.tsx`):**
  - Extract a small `LazyMessengerArt` component owning a single `createRetryableLazy(() => import("./messengerArt"))` instance and the `ChunkErrorBoundary` + `Suspense` wrapper (`theme`, `variant`, `fallback?`, `resetKey?`).
  - Replace all 3 duplicated call sites (FAB in `LibrarianFab.tsx`, stage & composer companion in `LibrarianChatDrawer.tsx`) with `LazyMessengerArt`.
- [x] **Consolidate duplicated action/UI helpers (`frontend/src/components/chat/WorkflowDispatchStatusPanel.tsx`, `frontend/src/components/chat/ChatActionCard.tsx`, `frontend/src/components/chat/LibrarianChatDrawer.tsx`, `frontend/src/lib/chatActions.ts`):**
  - Export a small `WorkflowActionsPermissionHelp` component from `WorkflowDispatchStatusPanel.tsx` and reuse it in `ChatActionCard.tsx` (removing the duplicate `chat-workflow-perm-help` JSX block).
  - Import `isActionReversible` from `ChatActionCard.tsx` into `LibrarianChatDrawer.tsx` and replace both inline `todo_create` / `calendar_create` undo checks (`handleApplyAction` and the auto-apply toast block).
  - Export `MISSION_CADENCE_LABELS` from `chatActions.ts` and import it in `ChatActionCard.tsx` instead of defining a second copy. Also fix the stale JSDoc comment on `syncLibraryAfterWorkflowRun` in `chatActions.ts` (`["agent-proposals"]` -> `["agent", "proposals"]`).
  - Collapse the 3 identical applied-state fallback notice `<p>` blocks (`rulebook_append`, `isMissionAction`, `isJournalAppend`) in `ChatActionCard.tsx` into one clean check.
- [x] **Deduplicate shared themed typography rules in `frontend/src/styles/chat-messenger.css`:**
  - Move the shared non-default theme typography defaults (`.chat-stage-identity h2`, `.chat-stage-whisper`, `.chat-bot-prose`, `.chat-act-kicker`) onto `.chat-drawer:not(.chat-world-default)` and remove the identical repeated font declarations across all 8 themed `.chat-world-*` blocks while preserving every theme's exact colors, accents, and special styles (e.g., `crane`'s sans `.chat-act-kicker` and `monk`'s `1.68` line-height if distinct).
- [x] **Stage 26D Verification:**
  - Run `npm.cmd --prefix frontend run test`, `npm.cmd --prefix frontend run build`, and `git diff --check` with zero errors.
  - Check off Stage 26D in `IMPROVEMENT_PLAN.md`.
- [x] **Stage 26D CSS Specificity Fix (`frontend/src/styles/chat-messenger.css`):**
  - Wrap the 4 shared themed typography selectors (lines 1621–1634) in zero-specificity `:where(.chat-drawer:not(.chat-world-default))` so their specificity drops from `(0,3,0)` to `(0,1,0)` and no longer overrides `.chat-world-crane .chat-act-kicker` (`font-family: var(--font-sans)`) or `.chat-world-monk .chat-bot-prose` (`line-height: 1.68`).
  - Re-run `npm.cmd --prefix frontend run build` and `git diff --check`, then check off this item.

### Stage 26E: Librarian Chat ↔ Endeavor Service Interface Hardening
- [x] **All-day calendar inclusive `end` date normalization (`frontend/src/lib/chatActions.ts`, `frontend/src/lib/chatContext.ts`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Already applied in working tree: `addOneIsoCalendarDay` + `normalizeAllDayCalendarBounds` automatically converts inclusive all-day dates (`end <= start` or missing `end`) to Google Calendar's exclusive next-day `end` (`YYYY-MM-DD`), and `chatContext.ts` documents exclusive next-day `end` for `all_day: true`. Keep this intact while implementing the items below.
- [x] **Timed calendar timezone-offset normalization & live offset in prompt (`frontend/src/lib/chatActions.ts`, `frontend/src/lib/chatContext.ts`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - In `chatContext.ts`, include the user's current live UTC offset alongside their IANA timezone (e.g., `Asia/Jerusalem (UTC+02:00)`) so the LLM emits timezone-aware ISO-8601 timestamps directly.
  - In `chatActions.ts`, add a helper (using `@date-fns/tz`'s `TZDate` or `Intl.DateTimeFormat` with `params.userTimezone || "UTC"`) that detects naive local ISO timestamps (`YYYY-MM-DDTHH:MM` or `YYYY-MM-DDTHH:MM:SS` without `Z` or `±HH:MM`) on `calendar_create` and `calendar_update` and attaches the correct offset for that date in `userTimezone` before calling `/api/calendar/events` (preventing Pydantic `AwareDatetime` `422` errors).
  - Add Vitest coverage for naive local timestamps (both standard time and DST-aware offsets) on `calendar_create` and `calendar_update`.
- [x] **`calendar_update` `all_day` & date-only guard (`frontend/src/lib/chatActions.ts`, `frontend/src/lib/chatContext.ts`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - In `chatActions.ts`, only include `patch.all_day` in the `PATCH /api/calendar/events/{id}` payload when **both** `patch.start` and `patch.end` are present (preventing backend `422: Both start and end must be provided when changing all_day` when the LLM copies `"all_day": false` during a title/location/description-only edit).
  - Also run `normalizeAllDayCalendarBounds` on `calendar_update` whenever `patch.start` is a date-only `YYYY-MM-DD` string (even if `patch.all_day` was omitted).
  - Update the `calendar_update` example in `chatContext.ts` so it doesn't nudge the LLM to emit `"all_day": false` on non-time edits.
  - Add Vitest coverage for title-only `calendar_update` with `all_day: false` (verifying `all_day` is stripped) and date-only `calendar_update` with `start === end` and omitted `all_day`.
- [x] **`calendar_create` missing `end` / `end <= start` resilience (`frontend/src/lib/directLlmClient.ts`, `frontend/src/lib/chatActions.ts`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - In `directLlmClient.ts` (`normalizeProposedAction` for `calendar_create`), compute `allDay` before checking required fields and allow `end` to be omitted when `start` is present (so all-day or timed events without `end` are not silently dropped):
    - For all-day events with missing `end`, default `end` to `start` (or `start + 1 day`, normalized by `chatActions.ts`).
    - For timed events with missing `end` or `end <= start`, default `end` to `start + 60 minutes` (preserving the timezone offset) so reminder-style events don't fail with `422: end time must be after start time`.
  - Add Vitest coverage for `calendar_create` parsing & execution when `end` is omitted (both all-day and timed) and when timed `end === start`.
- [x] **Validate & sanitize `mission_period` on `mission_upsert` / `mission_swap` (`frontend/src/lib/directLlmClient.ts`, `frontend/src/lib/chatContext.ts`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - In `chatContext.ts`, replace `"period":"optional"` in the `mission_upsert` schema example with `null` (or omit it with a brief format note) so LLMs don't copy the literal word `"optional"`.
  - In `directLlmClient.ts`, validate `mission_period` against the strict pattern for its `cadence` (`daily`: `/^\d{4}-\d{2}-\d{2}$/`, `weekly`: `/^\d{4}-W\d{2}$/`, `monthly`: `/^\d{4}-\d{2}$/`), coercing any invalid or placeholder string (e.g. `"optional"`, `"this week"`) to `undefined`/`null` so the backend auto-resolves the real period in `user.timezone`.
  - Add Vitest coverage verifying `"optional"` / invalid strings are stripped to `undefined` while valid cadence periods pass through.
- [x] **Prevent accidental top-level List creation & invalid targets on `todo_create` / `todo_update` (`frontend/src/lib/chatContext.ts`, `frontend/src/lib/chatActions.ts`, `frontend/src/components/chat/ChatActionCard.tsx`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Clarify in `chatContext.ts` that `todo_create` for a task (`is_list: false`) MUST specify an existing list's `parent_id` (and `parent_id: null` is strictly for creating a new top-level List folder), and that `todo_update` must never set `is_completed: true` on a list ID.
  - In `chatActions.ts` (and/or `ChatActionCard.tsx` preview), if an action has `todo_create` with `parent_id == null` and `is_list === false`, surface a clear label/warning (e.g. showing that it will create a top-level List unless a parent list is chosen) rather than silently hiding the coercion, or allow picking an existing list in edit mode if straightforward without bloating `ChatActionCard.tsx`.
  - Add Vitest coverage for the `todo_create` coercion/guard behavior.
- [x] **Use `userTimezone` consistently for Wiki frontmatter `updated:` dates (`frontend/src/lib/chatActions.ts`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - In `chatActions.ts`, replace `todayIsoDate()` calls in `wiki_create`, `wiki_update`, and `wiki_batch` with `getLocalDateKey(new Date(), params.userTimezone || "UTC")` so frontmatter `updated:` dates match the user's configured Endeavor timezone (consistent with `mission_upsert` and `journal_append`).
- [x] **Stage 26E Verification & Doc Sync:**
  - Run `npm.cmd --prefix frontend run test`, `npm.cmd --prefix frontend run build`, and `git diff --check` with zero errors (and backend `pytest -v` if any backend file is touched).
  - Check off Stage 26E in `IMPROVEMENT_PLAN.md` and update `AGENTS.md` / `.agents/brain/active-context.md` if any new conventions were added.

### Stage 26E.R1 Review Fixes
- [x] **Accept `shabbat-YYYY-MM-DD` weekly mission periods (`frontend/src/lib/directLlmClient.ts`, `frontend/src/lib/chatContext.ts`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Update `asValidMissionPeriod` for `cadence === "weekly"` to accept both `shabbat-YYYY-MM-DD` (validated via `asIsoDate`) and `YYYY-W##` (`01`–`53`) so valid Shabbat-anchored weekly periods echoed from `### Routine Missions` (or targeting a specific Shabbat week) are not stripped to `undefined`.
  - Mention `shabbat-YYYY-MM-DD` in the `mission_upsert` format hint in `chatContext.ts` and add a Vitest assertion verifying `shabbat-2027-01-02` passes through while invalid `shabbat-2026-02-30` is rejected.
- [x] **Harden `calendar_update` against empty `{}` patches and date-only bounds paired with `all_day: false` (`frontend/src/lib/directLlmClient.ts`, `frontend/src/lib/chatActions.ts`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - In `directLlmClient.ts` (`normalizeProposedAction` for `calendar_update`), do not treat `allDay !== null` alone as a valid non-empty update when `start` or `end` is missing (drop `all_day`-only updates at parse time).
  - In `chatActions.ts` (`executeChatAction` for `calendar_update`):
    - When `startIsDateOnly && (!trimmedEnd || endIsDateOnly)`, treat the update as all-day (`normalizeAllDayCalendarBounds`) and coerce `patch.all_day = true` if `patch.all_day` was set, preventing backend `422` errors when an LLM emits date-only strings alongside a copied `"all_day": false`.
    - Before calling `calendarApi.updateEvent(eventId, patch)`, guard `if (Object.keys(patch).length === 0)` with a clear error instead of firing a no-op `{}` PATCH.
  - Add Vitest coverage for `all_day`-only `calendar_update` rejection and date-only `calendar_update` with `all_day: false`.
- [x] **Use `user.timezone` in `saveChatNoteToWiki` (`frontend/src/lib/chatActions.ts`, `frontend/src/components/chat/LibrarianChatDrawer.tsx`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Accept optional `userTimezone?: string` in `saveChatNoteToWiki` (falling back to `getLocalDateKey(new Date(), options.userTimezone || "UTC")` when `options.date` is omitted) and pass `{ userTimezone: user.timezone }` from `handleSaveToWiki` in `LibrarianChatDrawer.tsx`.
  - Add a post-midnight Vitest assertion verifying `saveChatNoteToWiki` stamps the local date in both path (`wiki/chats/YYYY-MM-DD-*.md`) and frontmatter `updated:`.
- [x] **Stage 26E.R1 Verification:**
  - Run `npm.cmd --prefix frontend run test`, `npm.cmd --prefix frontend run build`, and `git diff --check` with zero errors, then check off Stage 26E.R1 in `IMPROVEMENT_PLAN.md`.

### Stage 26E.R2 Review Follow-Up
- [x] **Fix `dispatchWikiWorkflow` GitHub headers (`frontend/src/lib/githubWiki.ts`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Already applied in working tree: pass `{ "Content-Type": "application/json" }` as the second argument to `buildGitHubHeaders(access_token, ...)` instead of spreading a `Headers` instance (`{ ...buildGitHubHeaders(access_token) }`), and assert `Authorization`, `Accept`, `X-GitHub-Api-Version`, and `Content-Type` headers in `chatEngine.test.ts`.
- [x] **Add unit tests for turn-level response language guard (`frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Add Vitest assertions in `chatEngine.test.ts` verifying `assembleLibrarianContext` emits the expected `=== RESPONSE LANGUAGE FOR THIS TURN ===` instruction for English-only, Hebrew-only, and mixed Hebrew+Latin queries (e.g., `"עדכן את Endeavor"`).
  - Run `npm.cmd --prefix frontend run test`, `npm.cmd --prefix frontend run build`, and `git diff --check`, then check off this item.

### Stage 26F: Action Honesty & Parser Consistency Fixes
- [x] **Keep `[Action status: ...]` annotations out of `rankWikiFilesForQuery` (`frontend/src/components/chat/LibrarianChatDrawer.tsx`):**
  - Pass raw unannotated message turns (`activeThread.messages.map((m) => ({ role: m.role, content: m.content })).slice(-(MAX_HISTORY_TURNS - 1))`) into `assembleLibrarianContext({ recentMessages })` so synthetic `[Action status: ...]` boilerplate never biases wiki page ranking, while still sending `formatChatHistoryForLlm(...)` (`historyTurns`) to `sendLibrarianChatMessage`.
- [x] **Make `droppedActionBlock` consistent across all action-extraction paths and avoid false positives on valid empty `{"actions": []}` (`frontend/src/lib/directLlmClient.ts`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - In `parseLibrarianResponse`:
    - Path 1 (```` ```endeavor-actions ````): set `droppedActionBlock: true` only when JSON parsing failed (`parsed === null`) OR at least one raw action item was present and rejected (`rawActionCount > 0 && cappedActions.length === 0`), so an explicitly valid empty `{"actions": []}` block does NOT trigger the invalid-action warning.
    - Path 2 (whole-response JSON `{ "reply": "...", "actions": [...] }`) and Path 3 (trailing ```` ```json ```` block with `{ "actions": [...] }`, a single action, or an action array): when raw actions were present (`rawActionCount > 0`) and `sanitizeActionList` rejected all of them (`actions.length === 0`), set `droppedActionBlock: true` just like Path 1.
  - Add Vitest coverage in `frontend/src/lib/__tests__/chatEngine.test.ts` for:
    1. valid empty ```` ```endeavor-actions\n{"actions": []}\n``` ```` (`droppedActionBlock` is falsy),
    2. malformed ```` ```endeavor-actions ```` JSON (`droppedActionBlock: true`), and
    3. trailing ```` ```json ```` / whole-response JSON with all-invalid actions (`droppedActionBlock: true`).
- [x] **Stage 26F Verification:**
  - Run `npm.cmd --prefix frontend run test`, `npm.cmd --prefix frontend run build`, and `git diff --check` with zero errors, then check off Stage 26F in `IMPROVEMENT_PLAN.md`.

### Stage 26G: Clear Missions Safety & UI Polish
- [x] **Reject unknown cadences in `expandMissionClearAlias` (`frontend/src/lib/directLlmClient.ts`, `frontend/src/lib/__tests__/chatEngine.test.ts`):**
  - Only expand `mission_clear` / `clear_missions` into `["daily", "weekly", "monthly"]` when `rawCadence === "" || rawCadence === "all"`. For any other unrecognized cadence string (e.g. `"yearly"` or `"sprint"`), return `[raw]` so `normalizeProposedAction` rejects it (and `droppedActionBlock` triggers when appropriate) instead of destructively clearing all 3 buckets.
  - Add a Vitest assertion verifying `mission_clear` with an invalid cadence like `"yearly"` is rejected (`actions: []`, `droppedActionBlock: true`), while omitted cadence (`""`) and `"all"` still expand to `daily`/`weekly`/`monthly`.
- [x] **Match clear-missions preview badge text (`frontend/src/components/chat/ChatActionCard.tsx`):**
  - When `action.type === "mission_upsert"` has `mission_mode === "replace"` and `(action.missions?.length ?? 0) === 0`, render `"Clear active list"` in the pill badge instead of `"Replace active list"`.
- [x] **Stage 26G Verification:**
  - Run `npm.cmd --prefix frontend run test`, `npm.cmd --prefix frontend run build`, and `git diff --check` with zero errors, then check off Stage 26G in `IMPROVEMENT_PLAN.md`.

### Future Polish Backlog
- [ ] **Iterative Journal Design Improvements:** Ongoing visual refinement of all 5 journal styles (material realism, mobile touch ergonomics, animation polish, contrast tuning, and potential future themes) as daily usage highlights improvements.
