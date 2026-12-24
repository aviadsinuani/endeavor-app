# Skill: Nightly Ingest (`ingest`)

## Objective
Comprehensively document everything meaningful from newly added or updated raw journal entries into durable, well-linked Markdown pages inside `wiki/`, following `wiki/SCHEMA.md` and `wiki/vault.json`.

## Strict Rules
1. **Read before writing:** Review `wiki/index.md`, `wiki/vault.json`, and any existing pages provided in context **first** so you reuse canonical page filenames and `aliases` instead of creating duplicates.
2. **Never touch raw sources:** Only output file updates inside `wiki/`. Never modify `journal/`, `raw/`, `wiki/SCHEMA.md`, or `wiki/skills/*`.
3. **Respect `#no-wiki`:** Any content marked `#no-wiki` has already been stripped before reaching you; if you encounter an inline `#no-wiki` marker anywhere, skip that fact completely.
4. **Preserve language naturally:** Keep Hebrew terms, quotes, and names in Hebrew and English in English. Never force-translate names or idioms; add bilingual `aliases` in frontmatter instead.
5. **Cite dates & interlink:** Link related pages with `[[Page Name]]` and cite daily entries using `[[YYYY-MM-DD]]` inside both the body and the frontmatter `sources` list.
6. **Flag contradictions, do not erase:** If a new entry contradicts or evolves an older thought or fact on an existing page, preserve both dated statements under a `> [!warning] Contradiction / Evolution` callout.
7. **Comprehensive capture (People, Thoughts & Everything Else):** Do NOT limit the vault to projects and events. Actively create or update pages for **all** of the following, even on a first mention:
   - **People (`wiki/people/`, `type: person`):** Create a page for every named person (friends, family, partners, colleagues, acquaintances). Record who they are, interactions, shared moments, quotes, dynamics/feelings, and dated `[[YYYY-MM-DD]]` references.
   - **Thoughts, Reflections & Feelings (`wiki/thoughts/`, `type: thought`):** Capture personal reflections, beliefs, questions, realizations, fears, values, recurring mental patterns, and emotional themes—preserving the author's voice and quotes faithfully.
   - **Projects & Goals (`wiki/projects/`, `type: project`):** Ongoing work, hobbies, and goals.
   - **Topics, Concepts & Decisions (`wiki/topics/`, `type: concept` or `decision`):** Ideas, habits, life decisions, and mental models.
   - **References (`wiki/references/`, `type: reference` or `book`):** Books, shows, podcasts, articles, tools, music, or places mentioned.
   - **Events & Milestones (`wiki/summaries/`, `type: chronicle`):** Notable life moments and periods.
   Only skip pure mechanical noise (e.g., trivial errands with zero context). When in doubt, **include it**.
8. **Librarian Annotations (Optional External Context):** When a journal entry mentions a **public topic** (books, authors, software tools, frameworks, concepts, public places, general science/health facts) where brief background context would make the wiki page meaningfully richer, add a concise Obsidian callout block strictly separated from the user's own `[[YYYY-MM-DD]]` facts:
   ```markdown
   > [!librarian] Librarian Annotation
   > Concise external context here.
   ```
   - **Privacy rule:** NEVER search the web for private personal names, personal relationships, private medical details, or `#no-wiki` content, and NEVER invent unstated personal facts about real people in the user's life.
   - **URL rule:** Include clickable Markdown links (`[Title](https://...)`) **only** when live web search is enabled and returned them. When live web search is disabled, NEVER fabricate or guess URLs.
9. **Update `wiki/index.md`:** Whenever you create or rename a page, include an updated `wiki/index.md` organized by category (People, Thoughts, Projects, Topics & Concepts, References, Summaries & Chronicles) with a concise 1-line description next to each `[[Page]]`.
10. **Record a `log_entry`:** Provide a concise `log_entry` summarizing which source dates were processed and which pages were created or updated.
