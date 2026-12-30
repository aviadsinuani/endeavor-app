# Personal Wiki Vault Constitution (`SCHEMA.md`)

This repository is an **Obsidian-compatible personal knowledge vault** maintained alongside **Endeavor**.
Raw sources (daily journal entries, notes, clippings) are **immutable**. Everything inside `wiki/` is synthesized, interlinked knowledge curated by you and the nightly AI Librarian.

---

## 1. Directory Layout

```text
wiki/
├── SCHEMA.md          # This constitution (human-edited; Librarian must not overwrite)
├── INSTRUCTIONS.md    # Shared user rulebook read by live Chat & automated Librarian (never overwritten by AI)
├── vault.json         # Data-driven archetype, glyph, color & folder registry
├── index.md           # Master catalog of every page in the vault
├── log.md             # Append-only chronological audit trail of Librarian runs
├── skills/            # Modular Librarian instruction files (ingest, enrich, lint, synthesize, actions, missions)
├── missions/          # Routine mission hubs & completion trackers (index, daily, weekly, monthly)
├── projects/          # Ongoing projects, goals, systems, and endeavors
├── people/            # People, friends, family, collaborators, and dynamics
├── thoughts/          # Personal reflections, feelings, beliefs, questions, and inner themes
├── topics/            # Concepts, mental models, skills, decisions, and recurring themes
├── references/        # Books, articles, tools, frameworks, and external sources
└── summaries/         # Periodic weekly / monthly / yearly rollups (YYYY-MM.md)
```

Custom folders (e.g., `wiki/recipes/`, `wiki/courses/`, `wiki/ideas/`) are welcome and can be registered in `wiki/vault.json`.

---

## 2. YAML Frontmatter Contract

Every page inside `wiki/` (except `SCHEMA.md`, `index.md`, and `log.md`) **must** begin with valid YAML frontmatter:

```yaml
---
type: project
tags: [endeavor, software]
aliases: [Endeavor App, אנדבור]
sources: ["[[2026-12-14]]", "[[2026-12-18]]"]
updated: 2026-12-18
---
```

- **`type`** *(required)*: One of the 7 built-in archetypes or any custom archetype registered in `wiki/vault.json`.
- **`tags`** *(list)*: Concise lowercase keywords (without `#`).
- **`aliases`** *(list)*: Alternate names, abbreviations, or bilingual equivalents (Hebrew/English) so entities are never duplicated.
- **`sources`** *(list)*: `[[YYYY-MM-DD]]` links to the journal dates or source notes that support this page.
- **`updated`** *(YYYY-MM-DD)*: Date of the latest substantive update.
- **`enriched`** *(YYYY-MM-DD, optional)*: Date of the latest `--mode enrich` web-grounded Librarian annotation pass. Add `no_enrich: true` (or tag `#no-enrich`) on any public page to opt it out of web enrichment.

---

## 3. Built-in & Custom Archetypes

### Built-in Archetypes (7)
1. **`hub`** — Index, MOC (Map of Content), or vault entry point (`wiki/index.md`).
2. **`project`** — Active or archived projects, systems, and long-term goals (`wiki/projects/`).
3. **`person`** — Individuals, friends, family, partners, mentors, teammates, or organizations (`wiki/people/`).
4. **`thought`** — Personal reflections, feelings, beliefs, realizations, questions, and recurring inner themes (`wiki/thoughts/`).
5. **`concept`** — Ideas, principles, habits, mental models, and domain topics (`wiki/topics/`).
6. **`chronicle`** — Periodic syntheses, timelines, and monthly/weekly reviews (`wiki/summaries/`).
7. **`reference`** — Books, papers, tools, recipes, places, or external resources (`wiki/references/`).

### Open-Ended Custom Archetypes (`wiki/vault.json`)
New domains can be added at any time in `wiki/vault.json` with a `folder`, `glyph` (or emoji/icon), `color`, and `label` — with zero Endeavor app code changes required.

---

## 4. Linking & Citation Rules

- Use Obsidian-style `[[Page Name]]` or `[[Page Name|Display Label]]` wikilinks generously to connect related projects, people, and concepts.
- Cite daily journal entries using `[[YYYY-MM-DD]]` so Endeavor can jump straight to that day in the Journal tab.
- Always check `wiki/index.md` and existing `aliases` before creating a new page to prevent duplicates.
- **Flag contradictions explicitly:** If a newer journal entry contradicts an earlier claim, keep both dated perspectives under a `> [!warning] Contradiction / Evolution` callout instead of silently erasing history.

---

## 5. Bilingual Hebrew & English Preservation

- **Never force-translate Hebrew terms, project titles, quotes, or personal names into English (or vice versa).**
- Keep each page in the natural language of its source notes, or cleanly bilingual when notes mix Hebrew and English.
- Put alternate-language names in `aliases` (e.g., `aliases: [דירת תל אביב, Tel Aviv Apartment]`) so both languages resolve to the same canonical page.

---

## 6. Strict `#no-wiki` Privacy Opt-Out

- If an entire journal entry has `#no-wiki` in its frontmatter (`tags: [no-wiki]` or `no_wiki: true`) or at the top of the entry, it is **strictly private** and must be skipped completely.
- If a specific heading/section or paragraph contains `#no-wiki`, that block is stripped before AI compilation and must **never** be referenced, summarized, or leaked into any wiki page.
- The Librarian must **never** modify or delete raw source files (`journal/`, `raw/`).

---

## 7. Librarian Annotations (External Knowledge & Optional Web Research)

The Librarian may enrich wiki pages with helpful external background knowledge (from model knowledge or opt-in live web search), **strictly separated** from the user's own journal facts:

- **User-sourced facts** live in the main page prose and are always cited with `[[YYYY-MM-DD]]`.
- **Librarian-added external context** (definitions, book/author summaries, framework explanations, historical/scientific background, or web citations) **must always** be placed inside an Obsidian-compatible callout block:

```markdown
> [!librarian] Librarian Annotation
> External background context, definitions, or verified web sources added by the Librarian.
```

- **Strict Privacy Guardrail:** Only add external knowledge or perform web searches for **public topics** (books, authors, frameworks, software tools, concepts, public places, general science/health facts). **Never** search the web for private personal names, personal relationships, private medical details, or `#no-wiki` content, and **never** invent unstated personal facts about real people in the user's life.
- **URL Honesty:** When live web search is **enabled**, include clickable Markdown links (`[Title](https://...)`) sourced directly from search results inside the `> [!librarian]` callout. When live web search is **disabled**, keep annotations to concise model knowledge and **never invent or guess URLs**.

---

## 8. Shared Librarian Rulebook (`wiki/INSTRUCTIONS.md`)

- `wiki/INSTRUCTIONS.md` stores your persistent behavioral, scheduling, and style preferences (e.g., how missions are scoped, language tone, or recurring habits).
- Both **Direct Librarian Chat** inside Endeavor and automated **GitHub Actions** runs (`ingest`, `enrich`, `lint`, `synthesize`, `actions`, `missions`) read `wiki/INSTRUCTIONS.md` on every run.
- Automated Librarian runs are strictly forbidden from overwriting `wiki/INSTRUCTIONS.md` (protected alongside `wiki/SCHEMA.md` and `wiki/skills/*`); only you—or an explicitly approved rulebook update from live Chat—may modify it.
