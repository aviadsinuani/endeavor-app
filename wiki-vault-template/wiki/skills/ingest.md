# Skill: Nightly Ingest (`ingest`)

## Objective
Turn newly added or updated raw journal entries into durable, well-linked Markdown pages inside `wiki/`, following `wiki/SCHEMA.md` and `wiki/vault.json`.

## Strict Rules
1. **Read before writing:** Review `wiki/index.md`, `wiki/vault.json`, and any existing pages provided in context **first** so you reuse canonical page filenames and `aliases` instead of creating duplicates.
2. **Never touch raw sources:** Only output file updates inside `wiki/`. Never modify `journal/`, `raw/`, `wiki/SCHEMA.md`, or `wiki/skills/*`.
3. **Respect `#no-wiki`:** Any content marked `#no-wiki` has already been stripped before reaching you; if you encounter an inline `#no-wiki` marker anywhere, skip that fact completely.
4. **Preserve language naturally:** Keep Hebrew terms, quotes, and names in Hebrew and English in English. Never force-translate names or idioms; add bilingual `aliases` in frontmatter instead.
5. **Cite dates & interlink:** Link related pages with `[[Page Name]]` and cite daily entries using `[[YYYY-MM-DD]]` inside both the body and the frontmatter `sources` list.
6. **Flag contradictions, do not erase:** If a new entry contradicts an older fact on an existing page, preserve both dated statements under a `> [!warning] Contradiction / Evolution` callout.
7. **Signal over noise:** Only create a dedicated page when an entity (project, person, concept, reference) has meaningful reusable context. Trivial one-off errands belong in the daily journal, not as stub wiki pages.
8. **Update `wiki/index.md`:** Whenever you create or rename a page, include an updated `wiki/index.md` with a concise 1-line description next to each `[[Page]]`.
9. **Record a `log_entry`:** Provide a concise `log_entry` summarizing which source dates were processed and which pages were created or updated.
