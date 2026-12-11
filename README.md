# Endeavor

A multi-user, mobile-first personal productivity Progressive Web App (PWA) styled **Above the Gray Fog** — deep obsidian-to-ash charcoal atmosphere with glowing **Crimson Star** controls.

## Features
- **Multi-User Accounts & Dedicated Account Management:** Users register and sign in with email + Argon2id-hashed passwords (`pwdlib[argon2]`) and signed `HttpOnly`, `SameSite=Lax` cookies (with optional `INVITE_CODE` gating). Each user gets a dedicated **Account** page to manage their profile/timezone, connect or disconnect integrations, change password, export their lists as JSON, or delete their account.
- **Recursive Nested To-Do Lists (Per-User Isolated):** Self-referencing `TodoNode` table managed by **Alembic** migrations (`SQLite` by default via `DATABASE_URL`, ready for PostgreSQL via `psycopg`), strictly scoped to `user_id`, with unlimited nesting depth, breadcrumb drill-down, dynamic descendant completion percentages, inline rename, task toggles, and cascading deletes.
- **Per-User Google Calendar Integration:** One app-level Google OAuth client serves all users. Each user connects their own Google Calendar from **Account -> Integrations**; tokens are encrypted at rest with Fernet (`cryptography`) in the `oauthtoken` table. Supports both desktop dev OAuth and headless cloud web OAuth (`/api/calendar/auth/start` + `/api/calendar/auth/callback`). See [`SETUP_GOOGLE.md`](./SETUP_GOOGLE.md).
- **Single-Server Production Mode & Mobile-First PWA:** FastAPI serves the built React PWA (`frontend/dist`) including `/manifest.json`, `/sw.js`, and `/icon.svg`, with a 3-tab bottom navigation bar (`Lists` | `Calendar` | `Account`) on mobile and a split/focused layout on desktop.

## Monorepo Structure
```text
endeavor-app/
├── backend/                # Python 3.12+ FastAPI + SQLModel + Alembic + Argon2 + Google Calendar
│   ├── alembic/            # Database schema migrations (0001 -> 0003)
│   └── app/                # FastAPI routers (auth, account, todos, calendar), auth/crypto, migrations
├── frontend/               # React + Vite + TypeScript + Tailwind CSS v4 + PWA
├── scripts/                # Cross-platform backend launcher (dev & prod)
├── Dockerfile              # Multi-stage production container (Node build -> Python runtime)
├── SETUP_GOOGLE.md         # Multi-user Google Calendar OAuth2 setup guide
└── package.json            # Root scripts (`dev`, `build`, `start`)
```

---

## Local Development

### 1. One-Time Setup
**Backend (Python 3.12+):**
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```
*(macOS/Linux: `python3 -m venv .venv && .venv/bin/pip install -r requirements.txt`)*

**Frontend & Root Runner (Node.js):**
```powershell
npm install
npm --prefix frontend install
```
> **Windows PowerShell note:** If PowerShell blocks `.ps1` scripts, run `npm.cmd` instead of `npm` (or use Command Prompt / Git Bash).

### 2. Single-Command Dev Startup
From `endeavor-app/`:
```powershell
npm run dev
```
- **Frontend (Vite HMR):** `http://localhost:5173` (proxies `/api/*` to FastAPI)
- **Backend API & Docs:** `http://127.0.0.1:8000` (`http://127.0.0.1:8000/docs`)
- Open the app, click **Create Account**, and start adding lists or connect Google Calendar under **Account -> Integrations**.

### 3. Single-Server Production Preview (Local)
```powershell
npm run build
npm start
```
FastAPI runs on `http://localhost:8000` and serves both the API (`/api/*`) and the built PWA (`frontend/dist`).

---

## Deploying to a Cloud Host (Render, Railway, Fly.io, VPS)

The included multi-stage [`Dockerfile`](./Dockerfile) builds `frontend/dist`, installs Python dependencies, runs Alembic migrations on startup, and launches Uvicorn on `0.0.0.0:${PORT:-8000}`.

### 1. Choose Persistent Database Storage
- **Option A — Managed PostgreSQL (Recommended):**
  Set `DATABASE_URL` to your host's PostgreSQL connection string (`postgres://...` and `postgresql://...` are normalized to `postgresql+psycopg://...`).
- **Option B — SQLite on a Persistent Volume:**
  Mount a persistent disk (e.g., `/data`) and set `DATABASE_URL=sqlite:////data/endeavor.db`.

### 2. Set Environment Variables
Reference [`backend/.env.example`](./backend/.env.example):
```env
DATABASE_URL=postgresql+psycopg://...   # or sqlite:////data/endeavor.db
SESSION_SECRET=<generate with: python -c "import secrets; print(secrets.token_urlsafe(48))">
# Optional: restrict registration to people who have this code
INVITE_CODE=
FRONTEND_URL=/

# Optional — App-level Google Calendar Web OAuth (see SETUP_GOOGLE.md Option B):
GOOGLE_CREDENTIALS_JSON={"web":{"client_id":"...","client_secret":"...",...}}
GOOGLE_REDIRECT_URI=https://your-app.example.com/api/calendar/auth/callback
```

### 3. Deploy with Docker
```bash
docker build -t endeavor-app .
docker run -p 8000:8000 --env-file backend/.env -v endeavor_data:/data endeavor-app
```

---

## Self-Hosting Privately with Tailscale
1. Build and run the single server (`npm run build` then `npm start`).
2. Expose over HTTPS on your Tailnet with **Tailscale Serve**:
   ```bash
   tailscale serve --bg http://127.0.0.1:8000
   ```
3. Open `https://<machine-name>.<tailnet>.ts.net` on your phone to register your account and install as a PWA.

---

## Installing Endeavor as a PWA on Your Phone
- **iPhone (Safari):** Open your HTTPS Endeavor URL -> tap **Share** -> **Add to Home Screen** -> **Add**.
- **Android (Chrome):** Open your HTTPS Endeavor URL -> tap **⋮** -> **Install app** (or **Add to Home screen**).

---

## Safely Updating & Backing Up Data
- **Back up SQLite:** `sqlite3 backend/endeavor.db ".backup 'endeavor-backup-$(date +%F).db'"`
- **Back up PostgreSQL:** `pg_dump "$DATABASE_URL" > endeavor-backup.sql`
- **Automatic Migrations:** Starting the app runs `python -m app.migrations` (`alembic upgrade head`). Existing pre-Alembic Phase 1 databases are auto-stamped safely, and any legacy single-user `TodoNode` rows (`user_id IS NULL`) are automatically claimed by the first account you register.
- **Creating Future Migrations:**
  ```bash
  cd backend
  alembic revision --autogenerate -m "describe your change"
  alembic upgrade head
  ```
