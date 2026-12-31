# Setting Up Your Private Endeavor Wiki Vault (`endeavor-wiki`)

Endeavor's **Library / Wiki** feature connects directly from your browser to your own **separate private GitHub repository** (e.g., `endeavor-wiki`). Zero wiki text ever passes through or is stored on Endeavor's servers or database.

Your vault is **100% Obsidian-compatible** (standard Markdown + YAML frontmatter + `[[wikilinks]]`) and includes an optional **BYOK Nightly AI Librarian** running inside your own GitHub Actions.

---

## Step 1: Create Your Private Wiki Repository

1. Go to GitHub and create a new **Private** repository named `endeavor-wiki` (initialize it empty or with a README).
2. Copy the contents of [`wiki-vault-template/`](wiki-vault-template/) into the root of your new `endeavor-wiki` repository and push to `main`:
   ```bash
   git clone https://github.com/<your-username>/endeavor-wiki.git
   cp -r endeavor-app/wiki-vault-template/. endeavor-wiki/
   cd endeavor-wiki
   git add .
   git commit -m "init: Endeavor wiki vault template"
   git push -u origin main
   ```
   *(Make sure hidden files like `.github/workflows/nightly-wiki.yml` and `.gitignore` are copied as well.)*

---

## Step 2: Configure Your BYOK AI Librarian (Optional)

In your **`endeavor-wiki`** repository on GitHub, open **Settings -> Secrets and variables -> Actions** and add:

### Required AI Secret
- **`AI_API_KEY`** — Your API key from any [LiteLLM-supported provider](https://docs.litellm.ai/docs/providers) (Gemini, OpenAI, Anthropic, OpenRouter, Groq, etc.).
  - *(Alternatively, set provider-specific secrets such as `GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, or `GROQ_API_KEY` — also used automatically during cross-provider model failover.)*

### Optional AI Variables (Repository Variables or Secrets)
- **`AI_MODEL`** — Defaults to `gemini/gemini-3.5-flash-lite` (free-tier Gemini Flash-Lite; note that older `gemini/gemini-2.5-flash` IDs are retired for new Google AI Studio projects). Examples:
  - `gemini/gemini-3.5-flash-lite` (Default — Google Gemini free tier, works seamlessly with `--mode enrich`)
  - `groq/llama-3.3-70b-versatile` (Groq — fast free tier with `GROQ_API_KEY`)
  - `openai/gpt-4o-mini` (OpenAI)
  - `anthropic/claude-sonnet-4-20250514` (Anthropic)
  - `openrouter/google/gemini-2.5-flash` (OpenRouter)
- **`AI_FALLBACK_MODELS`** — Optional comma-separated ordered list of failover LiteLLM model IDs tried automatically if the primary model hits `429` (rate limit), `404` (retired/unavailable model), or exhausts transient retries (`502`/`503`/`504`/timeout). Supports both same-provider and cross-provider failovers:
  - Same-provider example: `gemini/gemini-3.1-flash-lite,gemini/gemini-2.5-flash-lite`
  - Cross-provider example: `groq/llama-3.3-70b-versatile,openrouter/google/gemini-2.5-flash` *(add `GROQ_API_KEY` / `OPENROUTER_API_KEY` under **Secrets** — Endeavor automatically selects each provider's matching key during failover).*
- **`AI_MAX_RETRIES`** — Optional integer (default `3`; set `0` to disable retries). On transient `502`/`503`/`504`/timeout errors, the Librarian backs off exponentially (`5s -> 15s -> 30s`) before failing over to `AI_FALLBACK_MODELS`. Auth errors (`401`/`403`) fail fast without retrying.
- **`AI_API_BASE`** — Only needed for custom or self-hosted OpenAI-compatible endpoints (forwarded only to same-provider candidates).
- **`ENABLE_WEB_ENRICH`** *(recommended for free models, `$0` / no credit card)* — Set this repository variable to `true` to automatically run `--mode enrich` after nightly `ingest` (or run `enrich` manually anytime from the **Actions** tab). Python runs the web search directly via `scripts/web_search.py` and sends clean excerpts to your model in strict JSON mode (no paid native Google Search tool required):
  - **Zero-setup free mode (default):** Leave `TAVILY_API_KEY` blank. Python automatically retrieves live web snippets with keyless `ddgs` + `en.wikipedia.org` / `he.wikipedia.org` REST summaries.
  - **Optional Tavily Free Tier (richer paragraph excerpts, no credit card):** Create a free account at [tavily.com](https://tavily.com) (`1,000` free credits/month) and add **`TAVILY_API_KEY`** under **Secrets**.
  - Optional tuning variables: **`WEB_SEARCH_BACKEND`** (`auto` | `tavily` | `ddgs` | `wikipedia`, default `auto`) and **`ENRICH_MAX_PAGES`** (default `5` pages per run).
  - **Privacy Guarantee:** Python filters strictly in code before any search runs—only public archetypes (`concept`, `reference`, `book`, `decision`, `theme`, `project`) are eligible; `person`, `thought`, `chronicle`, `hub`, `#no-wiki`, and `#no-enrich` pages are never searched.
- **`ENABLE_WEB_SEARCH`** — Optional repository variable (`true` / `false`, default `false`) for native provider search grounding during `ingest` (requires a provider plan that allows native search tools). For free models like `gemini/gemini-3.5-flash-lite`, keep `ENABLE_WEB_SEARCH=false` and use `ENABLE_WEB_ENRICH=true` instead.

### Optional: Read From a Separate Private Journal Repo
Because your Journal (`endeavor-journal`) and Wiki (`endeavor-wiki`) stay cleanly decoupled:
1. Create a **Fine-Grained Personal Access Token** with **Contents: Read-only** access scoped **only** to your `endeavor-journal` repository.
2. In **`endeavor-wiki`** -> **Settings -> Secrets and variables -> Actions**:
   - Under **Secrets**, add **`JOURNAL_READ_TOKEN`** = that read-only token.
   - Under **Variables**, add **`JOURNAL_REPO`** = `<your-username>/endeavor-journal`.

*(If you don't set `JOURNAL_REPO`, you can instead drop raw notes into a `raw/` or `journal/` folder inside `endeavor-wiki` directly.)*

### Test a Manual Run
Open the **Actions** tab in `endeavor-wiki` -> **Nightly AI Wiki Librarian** -> **Run workflow**, and pick `ingest`, `enrich`, `lint`, or `synthesize`.

---

## Step 3: Privacy Controls (`#no-wiki` & `#no-enrich`)

- Add `#no-wiki` at the top of a journal entry (or `tags: [no-wiki]` / `no_wiki: true` in YAML frontmatter) to exclude the entire day from AI compilation.
- Add `#no-wiki` inside any individual `##` / `###` section to omit just that block — `scripts/compile_wiki.py` strips it **before** sending anything to your AI model.
- Add `#no-enrich` (or `tags: [no-enrich]` / `no_enrich: true` in frontmatter) on any public wiki page to keep it out of `--mode enrich` web research. People (`type: person`), Thoughts (`type: thought`), Chronicles (`type: chronicle`), and Hubs (`type: hub`) are always excluded automatically.

---

## Step 4: Connect Your Wiki Vault in Endeavor

1. On GitHub, open **Settings -> Developer settings -> Personal access tokens -> Fine-grained tokens -> Generate new token**.
2. Set **Repository access** to **Only select repositories** -> pick **`endeavor-wiki`** *(keep it separate from `endeavor-journal`!)*.
3. Under **Repository permissions**, grant:
   - **Contents: Read and write** *(recommended)* — lets **Direct Librarian Chat** read, create, update, delete, and atomically batch-commit wiki pages, update your shared `wiki/INSTRUCTIONS.md` rulebook, sync `wiki/missions/*.md`, and save chat notes to `wiki/chats/*.md` directly from your browser (**Read-only** works if you only plan to browse, with chat rules falling back gracefully to your synced account preferences).
   - **Actions: Read and write** *(optional — recommended for on-demand Chat routines)* — lets you trigger allowlisted workflows (`nightly-wiki.yml` and `librarian-routines.yml`) and track live run status directly from inside **Direct Librarian Chat** without leaving Endeavor.
4. In Endeavor, open **Account -> Integrations -> Wiki Vault (GitHub)** and enter your token, repository name (`endeavor-wiki`), and branch (`main`).
5. Your token is Fernet-encrypted at rest on the backend and held strictly in browser RAM while reading or updating your vault.

### Shared Librarian Rulebook (`wiki/INSTRUCTIONS.md`)
Your starter vault includes `wiki/INSTRUCTIONS.md` (`## General Behavior`, `## Missions & Actions`, `## Style & Language`). Both live **Direct Librarian Chat** and automated GitHub Actions runs (`ingest`, `enrich`, `lint`, `synthesize`, `actions`, `missions`) automatically read this file on every run, and automated runs are hard-blocked from ever overwriting your rules.

---

## Step 5: Optional AI Agent Routines (Tasks, Calendar & Daily/Weekly/Monthly Missions)

If you want the AI Librarian to read your live Endeavor tasks & calendar, propose/apply task and Google Calendar updates from your vault, and generate **Daily / Weekly (Shabbat) / Monthly Routine Missions** inside **Lists -> ✦ Missions** (while maintaining `wiki/missions/*.md` trackers):

1. In Endeavor, open **Account -> AI Agents** and generate a new Agent API Key (e.g., `"Wiki Librarian"`).
   - **Review Mode (default, `require_review: true`):** The Librarian can create/edit/delete tasks inside its own AI-managed lists & Missions automatically, while any change to your personal lists or Google Calendar is queued for 1-tap approval.
   - **Free Range Mode (`require_review: false`):** Allows direct execution across your lists and Google Calendar (still protected by per-request safety caps).
2. Copy the raw `endv_...` key shown once.
3. In your **`endeavor-wiki`** repository -> **Settings -> Secrets and variables -> Actions**:
   - Under **Secrets**, add **`ENDEAVOR_AGENT_KEY`** = your `endv_...` key.
   - Under **Variables**, add **`ENDEAVOR_API_URL`** = your deployed Endeavor base URL (e.g., `https://your-endeavor.onrender.com`).
4. `.github/workflows/librarian-routines.yml` runs automatically every morning (`03:30 UTC` ≈ `05:30 UTC+2`), refreshing **Daily** missions every day, **Weekly** missions every **Shabbat (Saturday)**, and **Monthly** missions on the **1st of each month** (based on your Endeavor account timezone). You can also trigger `actions`, `missions-daily`, `missions-weekly`, or `missions-monthly` manually from the **Actions** tab.
   *(If `ENDEAVOR_AGENT_KEY` is unset, the workflow safely no-ops so vaults without agent access continue working unchanged.)*

---

## Customizing Archetypes & Graph Icons (`wiki/vault.json`)

Edit `wiki/vault.json` in your repo to add custom page types (e.g., `recipe`, `course`, `book`, `decision`) with custom colors, folders, and glyphs — both the AI Librarian and Endeavor's Graph View pick them up automatically with zero code changes.
