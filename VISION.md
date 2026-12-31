# Endeavor — Vision, Capabilities & Design Decisions

> A personal reference document capturing what **Endeavor** is, what it can do today, why key technical and product decisions were made, and where the app is headed next.

---

## 1. The Vision

**Endeavor** is a personal, mobile-first productivity Progressive Web App (PWA) designed to be used consistently every day on your phone and desktop—**free to host, private, fast, and safely upgradeable over time without ever losing your data.**

At its core, Endeavor is built around three ideas:
1. **Think recursively, not in flat lists:** Real goals and projects branch into sub-projects and sub-tasks. Endeavor lets you nest lists inside lists to unlimited depth while automatically rolling up progress from the bottom to the top.
2. **One calm hub for tasks, time, and reflection:** Bring together your nested to-dos, your real Google Calendar, and your private Markdown journal in one cohesive, distraction-free space.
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
- **Smooth Daily Editing & Organization:** Collapsible `+ Add List / Task` composer (hidden until clicked to keep lists clean and focused), drag-and-drop reordering on both touch phones and desktop (with dedicated drag handles), automatic sinking of completed tasks to the bottom of each list, multi-line wrapping for long task descriptions, optional due dates, optimistic checkbox toggles, inline editing/renaming, and cascading subtree deletion with confirmation dialogs.

### Direct Google Calendar Integration
- **No Sync Drift:** Talks directly to each user's **primary Google Calendar** rather than keeping a stale local copy.
- **Full Event Control:** Browse dates on an interactive calendar (`react-day-picker`) and view, create, edit, or delete both timed and all-day events.
- **Multi-User OAuth:** One app-level Google OAuth client serves all Endeavor accounts; each user simply clicks **Connect Google Calendar** in their **Account** tab, and their OAuth token is stored encrypted with Fernet in the database.

### Multi-User Accounts, Persistent Login & Privacy
- **Real Accounts:** Email + Argon2id-hashed passwords (`pwdlib[argon2]`) with strict per-user data isolation (`user_id` scoping on every query).
- **Private Signup Gate:** Optional `INVITE_CODE` lets you host publicly while keeping registrations restricted to yourself (and anyone you invite).
- **Stay Signed In:** Optional **"Stay signed in"** checkbox (on by default) backed by persistent signed `HttpOnly` cookies with automatic sliding session renewal so phones stay logged in without constantly re-entering passwords, plus instant login/logout UI transitions without manual page refreshes.
- **Account Management:** Dedicated **Account** tab to edit display name and timezone, manage connected integrations, change password, **export all lists as JSON** anytime, or permanently delete an account.

### Private Journal ("Diary Above the Fog")
- **Zero Server Storage (Google Drive or GitHub) + Built-in Migration:** Zero diary text is ever stored in Neon PostgreSQL or passed through Render. Entries live offline-first on your device (IndexedDB namespaced per user) and sync directly from your browser to either your **Google Drive** (`Endeavor Journal/YYYY-MM-DD.md`, `drive.file` scope) or your own private **GitHub repository** (`journal/YYYY-MM-DD.md`) via a short-lived/encrypted credential broker. When switching platforms, a non-destructive client-side **Drive ↔ GitHub Migration Wizard** copies entries directly between clouds with preview counts, conflict rules, and zero server storage.
- **Connected Daily Context (Tasks & Calendar):**
  - **Live Pending Activity:** Unfinished tasks created on a day and upcoming/in-progress Google Calendar events appear live in a **Day Activity** strip on that Journal day (so cancelling or deleting them before they happen removes them cleanly).
  - **Permanent History in Markdown:** Once a task is completed or a calendar event finishes (ends), it is automatically written directly into that day's `.md` journal entry (deduplicated so it's never logged twice) and preserved permanently in your diary even if the task or calendar event is deleted later.
- **Per-User Journal Styles & Reading Comfort:** Every user can pick their own Journal look from a unified `Aa / Style` picker (synced per-user via a tiny `User.journal_prefs` setting + instant `localStorage` mirror):
  1. **Default (Clean)** *(default for new users)* — unthemed, low-glare Soft Light / Soft Dark design built for calm, effortless daily reading.
  2. **Roselle's Diary** — stretched goatskin parchment with SVG-displaced organic edges, rawhide spine lacing, wax seal, and Daylight / Candlelight modes.
  3. **Sefirah Castle** — live `<canvas>` drifting gray fog and clickable orbiting crimson/gold prayer stars with starlight ripples.
  4. **0-08: Real Notebook** — open 2-page hardcover spread on desktop with baseline-locked lined paper (Cream / Dark Paper).
  5. **Nighthawk Cabinet** — brushed metal filing drawer with pullable manila folder tabs, typed report sheets, rubber stamps, and a red-string detective corkboard (Day / Noir Slate).
- **Writing, Navigation & Rich Markdown UX:** Opens calmly on **Scroll All** (chronological oldest-to-newest stream, scrolled straight to the bottom on your newest entries, with a 1-tap button to write today), alongside **Memory Deck** (visual day-card archive) and **Day Page** (focused single-day reading/writing with **Append / Edit / Rewrite**, **Write / Preview** toggle, mobile Markdown toolbar, collapsible **Day Activity** tucked unobtrusively below the composer, **Focus Mode**, plain-English dates with no Roman numerals, and full rich Markdown rendering — GFM tables, task lists, YAML frontmatter, TOC, syntax-highlighted code blocks, KaTeX math, footnotes, safe `<details>` disclosures, definition lists, and Hebrew+English BiDi).

### Independent LLM Wiki Library ("Personal Knowledge Vault")
- **Completely Separate Space & Storage:** Lives in its own dedicated top-level **`Library / Wiki`** tab and its own configured private GitHub Vault repository (decoupled from Journal storage so it can ingest from Journal today and other sources later; zero wiki text stored in Neon or Render).
- **Versatile BYOK Nightly AI Librarian (`litellm` + Modular Skills + Free Web-Grounded Librarian Annotations):** Runs as a scheduled nightly GitHub Actions cron job inside the user's own vault repository using their own AI provider & key (Gemini free tier including `gemini/gemini-3.5-flash-lite`, OpenAI, Claude, OpenRouter, Groq, or any OpenAI-compatible endpoint via `litellm`). Guided by modular Markdown skill files (`SCHEMA.md`, `skills/ingest.md`, `skills/enrich.md`, `skills/lint.md`, `skills/synthesize.md`), it tracks the last processed Git commit SHA, distills newly edited journal files into interlinked `wiki/*.md` pages (strictly skipping `#no-wiki` entries and never modifying raw sources), updates `index.md` & `log.md`, and commits with full Git diff/revert history. Supports substantive, document-specific **Librarian Annotations** via `--mode enrich` (and optional post-ingest `ENABLE_WEB_ENRICH=true`) powered by `$0` Python-side web search (`scripts/web_search.py` using Tavily free tier or keyless `ddgs` + Wikipedia EN/HE) with hard Python-enforced privacy filtering (`person`, `chronicle`, `hub`, `#no-wiki`, and `#no-enrich` pages are never searched) — strictly separated from user journal facts inside styled Obsidian `> [!librarian]` callout blocks (alongside `[!warning]`, `[!note]`, `[!tip]`, `[!info]` callouts).
- **Obsidian-Style Reading Room & Interactive Graph View (No Split Clutter):** Clean toggle between spacious **Reader** (`remark-wiki-link` clickable `[[wikilinks]]`, `[[YYYY-MM-DD]]` links jumping straight to that Journal day, Backlinks panel, Back/Forward history, folder explorer, Hebrew+English BiDi) and full-canvas **Graph View** (`react-force-graph-2d` with Global/Local graph modes, search, category filters, and Zoom Level-of-Detail).
- **Per-User Selectable 6 Library Styles + Open-Ended `vault.json` Symbols:** Every user chooses their own Wiki style (`User.wiki_prefs` + `localStorage` hybrid, lazy-loaded & excluded from upfront PWA precache):
  1. **Default (Clean)** *(default for new users)* — unthemed Soft Light / Soft Dark Obsidian-minimal reader & graph.
  2. **Hall of Echoes** — Sefirah Castle / Gray Fog sanctum, pulsing **Spirit Threads**, 8-point crimson stars & crescents (*The Chronicler of the Fog*).
  3. **White Tower Athenaeum** — Brass cathedral, rotating degree-ticked **Astral Orrery**, All-Seeing Eyes & open codices (*The Polymath*).
  4. **Chanis Gate Archive** — Bolted steel vault bulkhead, blueprint **Sealed Web**, hex vault locks & sealed scrolls (*The Gatekeeper*).
  5. **Backlund Scriptorium** — Emerald banker's lamp & brass card-catalog drawers, Study Dark / Warm Folio, leather tomes & quill nibs (*The Head Librarian*).
  6. **Mind Island Sanctuary** — Twilight subconscious sea glass pavilion, **Memory Islands**, crystal spires & lotuses (*The Mind Curator*).
  - Supports 6 built-in knowledge archetypes (`hub`, `project`, `person`, `concept`, `chronicle`, `reference`) **plus infinite user-defined archetypes in `wiki/vault.json`** wrapped inside each theme's signature medallion frame with deterministic folder colors.

### AI Librarian Actions & Routine Missions
- **Scoped AI Agent Access (`Account -> AI Agents`):** Generate named `endv_...` Bearer API keys (shown once, SHA-256 hashed on the server) with a per-key toggle between **Review Mode** (auto-manages AI-created lists & Routine Missions while queuing edits to user-created lists and Google Calendar for 1-tap approval) and **Free Range Mode** (direct execution within safe per-call action and delete caps), plus `last_used_at` tracking and 1-click revocation.
- **1-Tap Librarian Proposals Inbox:** Whenever pending proposals exist, compact collapsible **`✦ Librarian Proposals (N)`** banners appear at the top of **Lists** and **Calendar** showing the action (`Add` / `Edit` / `Delete`), target summary/date/time, and the Librarian's reasoning with full Hebrew + English BiDi support for instant **Approve** or **Dismiss**.
- **Dedicated `✦ Missions` Subsection (`Daily` / `Weekly` / `Monthly`):** Switch seamlessly between **`My Lists`** and **`✦ Missions`** inside the **Lists** tab to track Daily, Shabbat-refreshed Weekly, and Monthly routine missions with plain-English period labels, progress bars that turn **Astral Gold** at 100%, expandable 1-line Librarian reasoning (`Why: ...`), automatic logging of completed missions into your Journal's `## Activity Log`, and 1-tap shortcuts straight to `wiki/missions/daily.md`, `weekly.md`, and `monthly.md` in **Library**. Regular AI-created lists and tasks display a subtle **`✦ AI`** badge so user-owned and AI-managed items stay clearly distinguished.

### Direct BYOK Librarian Chat, Multi-Provider Failover, Full Vault Ops & 3-Level Autonomy
- **Floating Anywhere Drawer (Desktop Slide-Over & Full Mobile Sheet):** Summon your AI Librarian from any tab without adding a 6th mobile bottom tab. Conversations stay strictly on-device in per-user IndexedDB multi-thread storage (with 2-step delete + Undo and 1-tap **Save to Wiki** into `wiki/chats/`).
- **Zero-Server Browser-Direct BYOK AI with Ordered Multi-Provider Failover (`Account -> Direct Librarian Chat`):** Connect 1–6 ordered BYOK providers (`#1 Primary`, `#2+ Fallback`, e.g., `Gemini → Groq → OpenRouter`) across Gemini (including `AQ.` keys), Groq, OpenRouter, OpenAI, or custom OpenAI-compatible endpoints. Keys are stored Fernet-encrypted at rest inside `OAuthToken("llm_chat")` and minted strictly to browser RAM while every message and grounded Wiki/Journal/Tasks/Calendar context bundle (`#no-wiki` stripped client-side) travels directly between your browser and your AI providers with chat-tuned exponential backoff on transient errors (`5xx`/network) and immediate cross-provider failover on `408`/`429`/`404`/`401`/`403`—zero chat prose passes through Render or Neon.
- **2-Step On-Demand Vault Read & Atomic Multi-File Vault Edits:** Librarian Chat sees a compact `#no-wiki`-filtered Library Page Directory and can run a bounded 2-step local IndexedDB read (`endeavor-read`, max 4 files / 18,000 chars) to inspect exact full `wiki/*.md` pages before answering or editing. Supports direct single-file (`wiki_create`, `wiki_update` append/replace, `wiki_delete`) and auto-grouped **Multi-File Batch Plan Cards** (`wiki_batch`, landing up to 12 ops / 3 deletes in **1 atomic GitHub commit** via the Git Data API for clean 1-click Git revert history), complete with per-file toggles, expandable/editable Markdown previews, and live `WikiPanel` sync.
- **3-Level Chat Autonomy (`Review` / `Safe Auto` / `Free Range`) & Shared `wiki/INSTRUCTIONS.md` Rulebook:** Clickable `[[wikilink]]` and `[[YYYY-MM-DD]]` citations jump straight to Library and Journal. Choose **Review** (default — Approve / Edit / Dismiss every card), **Safe Auto** (auto-applies non-destructive task/calendar adds, mission adds, append-only journal entries, new wiki pages, and single-file appends), or **Free Range** (executes app actions, mission swaps/replaces, on-demand workflow dispatches, and single/multi-file vault edits within hard safety caps) while **always** hard-locking `wiki/SCHEMA.md`, `wiki/log.md`, `wiki/skills/*`, blocking deletion of `wiki/INSTRUCTIONS.md` and `wiki/index.md`, and keeping `rulebook_append` manual to prevent prompt-injection self-modification. Saved rules append directly to `wiki/INSTRUCTIONS.md` (with graceful fallback to synced Endeavor preferences when the Library PAT is read-only) so both live Chat and nightly GitHub Actions Librarian runs obey the same rulebook.
- **Live Missions Control, Natural-Voice Journal Append & On-Demand GitHub Actions Routines:** Add, swap, or replace Daily / Weekly (Shabbat-anchored) / Monthly Missions live from Chat (`POST /api/todos/missions`, automatically keeping `wiki/missions/{daily,weekly,monthly}.md` aligned when the Library PAT is writable). Dictate or append strictly **append-only**, natural first-person Hebrew/English reflections directly to any Journal day (keeping `## Activity Log` pinned at the bottom and syncing only that target day to your active GitHub or Google Drive storage with safe offline local fallback). Trigger allowlisted GitHub Actions routines (`nightly-wiki.yml`: `ingest`/`enrich`/`lint`/`synthesize`; `librarian-routines.yml`: `all-morning`/`actions`/`missions-*`) directly from Chat with live status polling (`Queued` / `In Progress` / `Completed`), a direct GitHub run link, and a 1-tap **Sync Library** button on completion.
- **9 Smooth, Low-Glare Messenger Styles:** Defaults new users to **Default (Clean)** (plain calm chat, zero stage/mascot/decorations), with live switching to **Archive Keeper** (Medieval Librarian), **Cloister Scribe** (Old Monk Scribe), **Reinette Tinekerr**, **Will's Paper Crane**, **Azik's Skeleton Messenger**, **Fors's Doll Messenger**, **Hela's Silver Skull**, and **Vanna's Sea Lantern** (bespoke SVG scenes & companions lazy-loaded on demand and excluded from upfront PWA precache).

### Bilingual Hebrew + English (BiDi) Support
- **Automatic Per-Item Direction:** User-authored inputs, task titles, list names, breadcrumbs, calendar events, display names, and dialogs use `dir="auto"`, `unicode-bidi: plaintext`, and `<bdi>` isolation.
- **Natural Mixed Text:** Pure Hebrew, pure English, and mixed Hebrew+English sentences maintain proper word order, punctuation placement, and alignment without disturbing the LTR app chrome.

### Installable Mobile PWA & Single-Server Deployment
- **Add to Home Screen:** Installable directly from Safari (iOS) or Chrome (Android) with an auto-updating service worker—no App Store or Play Store required.
- **Adaptive Layout:** Bottom navigation bar on mobile (`Lists` | `Calendar` | `Journal` | `Library` | `Account`) and focused/split views on desktop.
- **Single-Server Production:** FastAPI serves both the REST API (`/api/*`) and the built React frontend (`frontend/dist`) from one container/port.

---

## 4. Key Design & Architecture Decisions (and Why)

| Decision | Choice Made | Why |
|---|---|---|
| **Mobile Distribution** | **PWA** instead of native App Store / Play Store app | Zero store fees or review delays; pushing code updates the app on your phone automatically. |
| **Task Storage** | **Self-referencing `TodoNode` in PostgreSQL/SQLite** instead of Google Tasks | Google Tasks only supports flat 2-level checklists and would break Endeavor's core unlimited nesting, instant speed, and ability to work without Google connected. |
| **Calendar Storage** | **Google Calendar API directly** | Calendars live best in an existing shared ecosystem (invites, phone alerts, other apps) without duplicating and drifting out of sync. |
| **Journal Storage** | **User's own IndexedDB + Google Drive (`drive.file`) or Private GitHub Repo via Backend Credential Broker** | Follows the core principle of using users' own resources for their data: 0 bytes in Neon, zero diary text ever passes through Render, instant offline phone writing, multi-device auto-sync, and optional Git version history on GitHub. |
| **Journal Styles & Preferences** | **5 selectable themes (Default Clean + 4 LOTM) via shared engine + `User.journal_prefs` + `localStorage`** | New users start on a calm, unthemed default; enthusiasts can switch live to any LOTM style. One shared journal engine + CSS tokens + lazy-loaded shells avoids duplicating logic and keeps bundle size lean while syncing preferences across devices. |
| **LLM Wiki Vault & AI Librarian** | **Separate GitHub Vault + `litellm` BYOK Nightly GitHub Action + Modular `wiki/skills/` + `react-force-graph-2d` + `remark-wiki-link` + `vault.json` Symbols** | Keeps the Wiki decoupled from Journal storage (0 bytes in Neon/Render), lets every user plug in any LLM provider with their own key, stays 100% Obsidian-compatible with Git history, uses lean proven packages, and lets users add unlimited custom graph archetypes via `wiki/vault.json` without app code changes. |
| **AI Agent Access & Routine Missions** | **Scoped SHA-256 `AgentApiKey` + AI-List Sandbox / Review Proposals (toggleable to Free Range) + Missions Subsection inside `Lists` + Dedicated `wiki/missions/` Trackers** | Lets the Librarian (and future AI agents) manage tasks & Google Calendar safely: by default it can auto-manage AI-created lists & Daily/Weekly/Monthly Missions while proposing edits to user-owned lists and Calendar for 1-tap approval, with a per-key toggle for full Free Range mode. Weekly missions refresh during Shabbat and stay tracked in readable `wiki/missions/*.md` vault docs. |
| **Direct BYOK Librarian Chat** | **Browser-Direct BYOK (`OAuthToken("llm_chat")` broker) + Per-User IndexedDB Threads + Shared `wiki/INSTRUCTIONS.md` Rulebook + Floating Anywhere Drawer (9 Styles)** | Preserves zero-server privacy (0 bytes of chat/wiki/journal prose on Render or Neon), lets users use free Gemini/Groq/OpenRouter/local models directly from the browser, unifies behavioral rules across live Chat and GitHub Actions Librarian runs, and keeps mobile navigation uncluttered at 5 tabs. |
| **Hosting & Database** | **Render (Free Docker) + Neon PostgreSQL (Free, Frankfurt)** | \$0/month with **no credit card required**, database separated from app container, Neon Postgres never expires, and Frankfurt region keeps latency low for UTC+2. |
| **Safe Updates** | **Alembic Migrations** (`render_as_batch=True`) + Git `dev` -> `main` workflow | Develop and test safely on `dev` (local SQLite or a Neon dev branch); merging to `main` redeploys code and migrates schema safely without wiping existing data. |
| **Code Philosophy** | **Minimal, package-first stack** | Prefer proven libraries (`FastAPI`, `SQLModel`, `Alembic`, `TanStack Query`, `Tailwind v4`, `react-day-picker`, `date-fns`) over custom plumbing so the app stays easy to understand and maintain. |

---

## 5. Planned Features & Future Roadmap

### Planned Iterative Improvements
- **Improving & Polishing Journal Designs:** Continuously refine the 5 Journal styles (tactile materials, mobile ergonomics, micro-interactions, typography, and readability across rich Markdown elements), revisit archived earlier UI concepts when useful, and optionally add new user-selectable journal themes over time.

### Future Lightweight Ideas *(Only Add If Daily Use Calls For Them)*
- **Task-to-Calendar Visibility:** One-way push of dated tasks to Google Tasks, or a simple read-only `.ics` calendar feed (avoiding messy 2-way task sync conflicts).
- **Portable Plain-Text Backups:** Markdown export/sync (e.g., for Obsidian), since indented Markdown checklists map 1-to-1 to Endeavor's unlimited nesting depth.
- **Fast Mobile Capture & Reminders:** Personal API token for Apple Shortcuts / Android Quick Tiles ("quick add to Inbox") and PWA Web Push notifications or a private reminder bot.
- **Speech-to-Text Dictation:** Optional browser Web Speech API microphone button (English & Hebrew, \$0) in the Journal/Task composer, or optional AI audio transcription if cross-browser mixed-language auto-punctuation is ever needed.
- **Additional Integrations:** Microsoft Outlook / Microsoft 365 calendar support if other multi-user accounts need work calendars alongside Google.

---

## 6. Possible Future Architectural Changes

### Switching Journal Sync to Render as a "Butler" (Backend-for-Frontend Pattern)
- **Current choice (V1):** **Token Broker + Direct Phone-to-Drive** — Render holds the encrypted refresh token and hands the phone a short-lived (1-hour), RAM-only `drive.file` access token so journal text travels strictly **Phone ↔ Google Drive** and never passes through Render.
- **Alternative we may switch to later ("Butler" / Backend Proxy):** Keep **both** the refresh token and the 1-hour access token strictly on Render (identical to how Google Calendar already works). When the user taps **Sync to Drive**, the phone sends the entry to FastAPI on Render, which forwards it straight to the user's Google Drive without storing a copy in Neon or on disk.
- **When it makes sense to switch:**
  - If Endeavor ever expands to broader/more sensitive Google scopes or strict enterprise/XSS hardening where **zero** OAuth access tokens should ever exist in browser JavaScript.
  - If Endeavor moves to an always-on host (eliminating Render's free-tier cold-start wait during sync).
- **What stays identical if we switch:** Users' `.md` files in `Endeavor Journal/` on Google Drive, the `oauthtoken` table in Neon, and the entire offline-first IndexedDB + `Append / Edit / Rewrite` + `Write / Preview` UI remain completely untouched—only the sync transport moves from frontend `fetch` to FastAPI routes.
