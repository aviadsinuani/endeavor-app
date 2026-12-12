# Endeavor — Vision, Capabilities & Design Decisions

> A personal reference document capturing what **Endeavor** is, what it can do today, why key technical and product decisions were made, and where the app is headed next.

---

## 1. The Vision

**Endeavor** is a personal, mobile-first productivity Progressive Web App (PWA) designed to be used consistently every day on your phone and desktop—**free to host, private, fast, and safely upgradeable over time without ever losing your data.**

At its core, Endeavor is built around three ideas:
1. **Think recursively, not in flat lists:** Real goals and projects branch into sub-projects and sub-tasks. Endeavor lets you nest lists inside lists to unlimited depth while automatically rolling up progress from the bottom to the top.
2. **One calm hub for tasks, time, and reflection:** Bring together your nested to-dos, your real Google Calendar, and (next) a personal journal in one cohesive, distraction-free space.
3. **Evolve the software without risking your information:** Code updates ship effortlessly over the web to your phone while your data stays safely separated, backed up, and migrated without data loss.

---

## 2. Aesthetic & Feel: "Above the Gray Fog"

Inspired by *Lord of the Mysteries* (Sefirah Castle / Above the Gray Fog), Endeavor is intentionally atmospheric yet crisp and practical for daily mobile use:

- **Atmosphere:** Deep obsidian-to-ash charcoal canvas (`#08090d` -> `#12151e` -> `#1d2230`) with drifting, GPU-composited gray fog layers and subtle mist particles.
- **Crimson Stars:** Interactive buttons, checkboxes, active tabs, and focus states glow in deep crimson (`#b91c2b` / `#e63946`).
- **Parchment, Gold & Sage Accents:** Warm parchment text (`#ece7dc`) for effortless readability, **Astral Gold** (`#c8a96e`) for dates and 100%-completed lists, and **Spirit Sage** (`#6ea88b`) for confirmations.
- **Typography:** `Cinzel` for display headings, `Plus Jakarta Sans` for clean UI text, and `Heebo` for crisp Hebrew glyphs.
- **Mobile-First Comfort:** 44px+ touch targets, iOS safe-area padding, battery-friendly particle caps on mobile, and full support for `prefers-reduced-motion`.

---

## 3. Current Capabilities (Built Today)

### Recursive Nested To-Do Lists
- **Unlimited Nesting:** Create top-level lists and nest sub-lists and tasks inside them as deep as you need.
- **Breadcrumb Drill-Down:** Navigate effortlessly through nested lists and jump back to any parent level.
- **Live Recursive Progress:** Every list automatically calculates completed/total descendant tasks and displays a live completion percentage bar (shifting to **Astral Gold** when 100% complete).
- **Smooth Daily Editing:** Quick-add tasks or sub-lists, optional due dates, optimistic checkbox toggles, inline editing/renaming, and cascading subtree deletion with confirmation dialogs.

### Direct Google Calendar Integration
- **No Sync Drift:** Talks directly to each user's **primary Google Calendar** rather than keeping a stale local copy.
- **Full Event Control:** Browse dates on an interactive calendar (`react-day-picker`) and view, create, edit, or delete both timed and all-day events.
- **Multi-User OAuth:** One app-level Google OAuth client serves all Endeavor accounts; each user simply clicks **Connect Google Calendar** in their **Account** tab, and their OAuth token is stored encrypted with Fernet in the database.

### Multi-User Accounts, Persistent Login & Privacy
- **Real Accounts:** Email + Argon2id-hashed passwords (`pwdlib[argon2]`) with strict per-user data isolation (`user_id` scoping on every query).
- **Private Signup Gate:** Optional `INVITE_CODE` lets you host publicly while keeping registrations restricted to yourself (and anyone you invite).
- **Stay Signed In:** Optional **"Stay signed in"** checkbox (on by default) backed by persistent signed `HttpOnly` cookies with automatic sliding session renewal so phones stay logged in without constantly re-entering passwords, plus instant login/logout UI transitions without manual page refreshes.
- **Account Management:** Dedicated **Account** tab to edit display name and timezone, manage connected integrations, change password, **export all lists as JSON** anytime, or permanently delete an account.

### Bilingual Hebrew + English (BiDi) Support
- **Automatic Per-Item Direction:** User-authored inputs, task titles, list names, breadcrumbs, calendar events, display names, and dialogs use `dir="auto"`, `unicode-bidi: plaintext`, and `<bdi>` isolation.
- **Natural Mixed Text:** Pure Hebrew, pure English, and mixed Hebrew+English sentences maintain proper word order, punctuation placement, and alignment without disturbing the LTR app chrome.

### Installable Mobile PWA & Single-Server Deployment
- **Add to Home Screen:** Installable directly from Safari (iOS) or Chrome (Android) with an auto-updating service worker—no App Store or Play Store required.
- **Adaptive Layout:** Bottom navigation bar on mobile (`Lists` | `Calendar` | `Account`) and a multi-column **Split** or focused layout on desktop.
- **Single-Server Production:** FastAPI serves both the REST API (`/api/*`) and the built React frontend (`frontend/dist`) from one container/port.

---

## 4. Key Design & Architecture Decisions (and Why)

| Decision | Choice Made | Why |
|---|---|---|
| **Mobile Distribution** | **PWA** instead of native App Store / Play Store app | Zero store fees or review delays; pushing code updates the app on your phone automatically. |
| **Task Storage** | **Self-referencing `TodoNode` in PostgreSQL/SQLite** instead of Google Tasks | Google Tasks only supports flat 2-level checklists and would break Endeavor's core unlimited nesting, instant speed, and ability to work without Google connected. |
| **Calendar Storage** | **Google Calendar API directly** | Calendars live best in an existing shared ecosystem (invites, phone alerts, other apps) without duplicating and drifting out of sync. |
| **Hosting & Database** | **Render (Free Docker) + Neon PostgreSQL (Free, Frankfurt)** | \$0/month with **no credit card required**, database separated from app container, Neon Postgres never expires, and Frankfurt region keeps latency low for UTC+2. |
| **Safe Updates** | **Alembic Migrations** (`render_as_batch=True`) + Git `dev` -> `main` workflow | Develop and test safely on `dev` (local SQLite or a Neon dev branch); merging to `main` redeploys code and migrates schema safely without wiping existing data. |
| **Code Philosophy** | **Minimal, package-first stack** | Prefer proven libraries (`FastAPI`, `SQLModel`, `Alembic`, `TanStack Query`, `Tailwind v4`, `react-day-picker`, `date-fns`) over custom plumbing so the app stays easy to understand and maintain. |

---

## 5. Planned Features & Future Roadmap

### Next Major Feature Under Consideration: **Journal ("Diary Above the Fog")**
- A distraction-free personal journal tab inside Endeavor (expanding mobile nav to `Lists` | `Calendar` | `Journal` | `Account`).
- **Key goals:** Auto-save while typing on mobile, full Hebrew/English BiDi support, clean calendar/date browsing, and privacy-first storage.
- **Storage strategy decided:**
  - **Primary (recommended for speed & reliability):** Store in **Neon PostgreSQL** (`journalentry` table via Alembic, optionally **Fernet-encrypted at rest** using Endeavor's existing encryption utilities, and included in JSON Account Export).
  - **Optional Google Drive integration (`drive.file` scope):** Mirror or store entries inside each user's own `Endeavor Journal/` folder in Google Drive (non-sensitive permission—Endeavor can only see files it created, giving users direct ownership in Drive/Docs).

### Future Lightweight Ideas *(Only Add If Daily Use Calls For Them)*
- **Task-to-Calendar Visibility:** One-way push of dated tasks to Google Tasks, or a simple read-only `.ics` calendar feed (avoiding messy 2-way task sync conflicts).
- **Portable Plain-Text Backups:** Markdown export/sync (e.g., for Obsidian), since indented Markdown checklists map 1-to-1 to Endeavor's unlimited nesting depth.
- **Fast Mobile Capture & Reminders:** Personal API token for Apple Shortcuts / Android Quick Tiles ("quick add to Inbox") and PWA Web Push notifications or a private reminder bot.
- **Additional Integrations:** Microsoft Outlook / Microsoft 365 calendar support if other multi-user accounts need work calendars alongside Google.
