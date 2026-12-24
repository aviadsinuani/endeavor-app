# Skill: Vault Health Check (`lint`)

## Objective
Audit the existing pages inside `wiki/` for structural drift, broken links, orphans, duplicate entities, contradictions, and schema violations.

## Checks to Perform
1. **Orphan pages:** Identify pages in `wiki/` (excluding `index.md`, `log.md`, `SCHEMA.md`) that have **0 incoming `[[wikilinks]]`** from other pages. Suggest or add natural cross-links where appropriate.
2. **Broken `[[wikilinks]]`:** Find links pointing to non-existent pages (excluding `[[YYYY-MM-DD]]` daily journal citations, which link directly to Endeavor's Journal tab). Fix typos or note missing pages in the lint report.
3. **Duplicate entities (including Hebrew/English pairs):** Detect pages that refer to the same person, project, or concept under different names or languages (e.g., `Project X` and `פרויקט X`). Merge or cross-reference them and consolidate `aliases`.
4. **Contradictions:** Spot conflicting facts, dates, or statuses across pages and flag them with `> [!warning] Contradiction` callouts rather than silently discarding either statement.
5. **Frontmatter hygiene:** Ensure every content page has valid YAML frontmatter with `type:` (matching a built-in archetype or `wiki/vault.json`), `tags:`, `aliases:`, `sources:`, and `updated:`.
6. **Index sync:** Verify `wiki/index.md` lists every content page in `wiki/` and contains no dead links.
7. **Librarian Annotation hygiene:** Ensure any Librarian-added external background context or web citations stay clearly separated inside `> [!librarian] Librarian Annotation` callouts rather than mixed unattributed into user-sourced `[[YYYY-MM-DD]]` claims, and flag or remove any fabricated URLs or inappropriate external lookups about private individuals.

## Output
- Apply safe, conservative fixes directly (missing frontmatter fields, `wiki/index.md` sync, obvious typo links).
- Write/update `wiki/summaries/lint-report.md` (with `type: chronicle`) listing any manual decisions needed (merges, contradictions, stubs to expand or prune).
- Return a concise `log_entry` summarizing findings and fixes.
