# Google Calendar & Google Drive (Journal) Setup (Multi-User Local & Production)

Endeavor connects each user's **own primary Google Calendar** and **own Google Drive (`Endeavor Journal` folder)** using **one** app-level Google Cloud OAuth client configured on the server. End users never need to upload `credentials.json` — they simply open **Account -> Integrations** (or the **Journal** tab) and click **Connect**.

All per-user OAuth tokens are encrypted at rest with Fernet (`cryptography`) and stored in the `oauthtoken` database table scoped strictly to `user_id` (`provider = "google_calendar"` and `provider = "google_drive"`). Journal entries themselves are **never** stored on the server or database — they sync directly from the browser to the user's own Google Drive using the narrow `drive.file` scope.

---

## Step 1: Google Cloud Project & APIs
1. Open the [Google Cloud Console](https://console.cloud.google.com/).
2. Create or select a project (e.g., `Endeavor`).
3. Go to **APIs & Services -> Library** and enable **both**:
   - **Google Calendar API** (for Calendar view)
   - **Google Drive API** (for Journal sync via `https://www.googleapis.com/auth/drive.file`)
4. Go to **Google Auth Platform -> Overview** (or **APIs & Services -> OAuth consent screen**):
   - Choose **External** and fill in the app name (`Endeavor`) and your support email.
   - **Testing vs. Published mode (Multi-User Important Note):**
     - **Testing mode (fastest for personal / friends & family):** Add up to **100 Gmail addresses** under **Audience -> Test users**. Any listed user can connect Google Calendar and Google Drive immediately without Google app verification (note: Google Testing-mode refresh tokens expire after 7 days; Endeavor keeps unsynced Journal drafts safely on-device and offers a 1-tap Reconnect banner).
     - **Public / Published mode (open to strangers):** Allowing arbitrary Google accounts for `calendar` requires publishing the app and completing Google's OAuth verification review. (`drive.file` is a non-sensitive per-file scope that only grants access to files created by Endeavor.)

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
3. Under **Authorized redirect URIs**, add **both** public callback URLs:
   ```text
   https://<your-endeavor-domain>/api/calendar/auth/callback
   https://<your-endeavor-domain>/api/journal/auth/callback
   ```
4. Click **Create -> Download JSON**.
5. Set these environment variables on your host:
   - `GOOGLE_CREDENTIALS_JSON`: the entire minified JSON contents of the downloaded Web OAuth client file *(or mount the file and set `GOOGLE_CREDENTIALS_FILE`)*.
   - `GOOGLE_REDIRECT_URI`: `https://<your-endeavor-domain>/api/calendar/auth/callback`
   - `GOOGLE_DRIVE_REDIRECT_URI` *(optional)*: automatically derived as `https://<your-endeavor-domain>/api/journal/auth/callback` from `GOOGLE_REDIRECT_URI` when left unset.
   - `FRONTEND_URL`: `/` *(default when FastAPI serves `frontend/dist`)*
   - `SESSION_SECRET`: long random string (used for session cookies and default Fernet token encryption key, or set `TOKEN_ENCRYPTION_KEY` separately).
6. Each signed-in user opens **Account -> Integrations** (or the **Journal** tab) and clicks **Connect Google Calendar** / **Connect Google Drive**:
   - Endeavor redirects through `/api/calendar/auth/start` or `/api/journal/auth/start` (binding isolated OAuth `state` cookies to `user_id` and `provider`) -> Google consent -> callback.
   - Their encrypted refresh tokens and connected Gmail addresses are saved in the database (`oauthtoken` table) and refreshed automatically. Users can reconnect or disconnect anytime from **Account -> Integrations**.

> `backend/credentials.json`, `backend/token.json`, and `backend/.session_secret` are listed in `.gitignore` and `.dockerignore`.
