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
- **`AI_API_KEY`** — Your API key from any [LiteLLM-supported provider](https://docs.litellm.ai/docs/providers) (Gemini, OpenAI, Anthropic, OpenRouter, etc.).
  - *(Alternatively, set a provider-native secret such as `GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, or `OPENROUTER_API_KEY`.)*

### Optional AI Variables (Repository Variables or Secrets)
- **`AI_MODEL`** — Defaults to `gemini/gemini-2.5-flash`. Examples:
  - `gemini/gemini-3.5-flash-lite` (Free-tier Gemini Flash-Lite — works seamlessly with `--mode enrich`!)
  - `gemini/gemini-2.5-flash` (Google Gemini)
  - `openai/gpt-4o-mini` (OpenAI)
  - `anthropic/claude-sonnet-4-20250514` (Anthropic)
  - `openrouter/google/gemini-2.5-flash` (OpenRouter)
- **`AI_API_BASE`** — Only needed for custom or self-hosted OpenAI-compatible endpoints.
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
3. Under **Repository permissions**, grant **Contents: Read and write** (or Read-only if you only plan to browse).
4. In Endeavor, open **Account -> Integrations -> Wiki Vault (GitHub)** and enter your token, repository name (`endeavor-wiki`), and branch (`main`).
5. Your token is Fernet-encrypted at rest on the backend and held strictly in browser RAM while reading your vault.

---

## Customizing Archetypes & Graph Icons (`wiki/vault.json`)

Edit `wiki/vault.json` in your repo to add custom page types (e.g., `recipe`, `course`, `book`, `decision`) with custom colors, folders, and glyphs — both the AI Librarian and Endeavor's Graph View pick them up automatically with zero code changes.
