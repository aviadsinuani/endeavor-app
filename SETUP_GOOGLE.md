# Google Calendar Setup (Multi-User Local & Production)

Endeavor connects each user's **own primary Google Calendar** using **one** app-level Google Cloud OAuth client configured on the server. End users never need to upload `credentials.json` — they simply open **Account -> Integrations** and click **Connect Google Calendar**.

All per-user OAuth tokens are encrypted at rest with Fernet (`cryptography`) and stored in the `oauthtoken` database table scoped strictly to `user_id`.

---

## Step 1: Google Cloud Project & Calendar API
1. Open the [Google Cloud Console](https://console.cloud.google.com/).
2. Create or select a project (e.g., `Endeavor`).
3. Go to **APIs & Services -> Library**, search for **Google Calendar API**, and click **Enable**.
4. Go to **Google Auth Platform -> Overview** (or **APIs & Services -> OAuth consent screen**):
   - Choose **External** and fill in the app name (`Endeavor`) and your support email.
   - **Testing vs. Published mode (Multi-User Important Note):**
     - **Testing mode (fastest for personal / friends & family):** Add up to **100 Gmail addresses** under **Audience -> Test users**. Any listed user can connect their Google Calendar immediately without Google app verification.
     - **Public / Published mode (open to strangers):** Because `https://www.googleapis.com/auth/calendar` is a sensitive scope, allowing arbitrary Google accounts requires publishing the app and completing Google's OAuth verification review.

---

## Option A: Local Development (Desktop OAuth Flow)
1. Go to **APIs & Services -> Credentials -> + Create Credentials -> OAuth client ID**.
2. Set **Application type** to **Desktop app** (e.g., `Endeavor Local`).
3. Click **Create -> Download JSON** and save it as:
   ```text
   endeavor-app/backend/credentials.json
   ```
4. Leave `GOOGLE_REDIRECT_URI` unset in `backend/.env`.
5. Start Endeavor (`npm run dev`), create/sign into your Endeavor account, open **Account -> Integrations**, and click **Connect Google Calendar**.

---

## Option B: Production / Cloud Hosting (Headless Web OAuth Flow)
In cloud environments (Render, Railway, Fly.io, VPS, Tailscale Serve), use the web redirect flow:

1. Go to **APIs & Services -> Credentials -> + Create Credentials -> OAuth client ID**.
2. Set **Application type** to **Web application** (e.g., `Endeavor Web`).
3. Under **Authorized redirect URIs**, add your public callback URL:
   ```text
   https://<your-endeavor-domain>/api/calendar/auth/callback
   ```
4. Click **Create -> Download JSON**.
5. Set these environment variables on your host:
   - `GOOGLE_CREDENTIALS_JSON`: the entire minified JSON contents of the downloaded Web OAuth client file *(or mount the file and set `GOOGLE_CREDENTIALS_FILE`)*.
   - `GOOGLE_REDIRECT_URI`: `https://<your-endeavor-domain>/api/calendar/auth/callback`
   - `FRONTEND_URL`: `/` *(default when FastAPI serves `frontend/dist`)*
   - `SESSION_SECRET`: long random string (used for session cookies and default Fernet token encryption key, or set `TOKEN_ENCRYPTION_KEY` separately).
6. Each signed-in user opens **Account -> Integrations** and clicks **Connect Google Calendar**:
   - Endeavor redirects through `/api/calendar/auth/start` (binding the OAuth `state` cookie to `user_id`) -> Google consent -> `/api/calendar/auth/callback`.
   - Their encrypted refresh token and connected Gmail address are saved in the database (`oauthtoken` table) and refreshed automatically. Users can reconnect or disconnect anytime from **Account -> Integrations**.

> `backend/credentials.json`, `backend/token.json`, and `backend/.session_secret` are listed in `.gitignore` and `.dockerignore`.
