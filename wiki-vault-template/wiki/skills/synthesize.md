# Skill: Periodic Synthesis (`synthesize`)

## Objective
Distill recent journal entries and updated wiki pages into a cohesive periodic chronicle under `wiki/summaries/YYYY-MM.md` (using `type: chronicle`).

## Instructions
1. Review the active month's (or provided date window's) journal entries, recent `wiki/log.md` entries, and relevant `wiki/` pages.
2. Create or update `wiki/summaries/YYYY-MM.md` with YAML frontmatter:
   ```yaml
   ---
   type: chronicle
   tags: [summary, monthly]
   aliases: []
   sources: ["[[YYYY-MM-DD]]"]
   updated: YYYY-MM-DD
   ---
   ```
3. Organize the summary into concise, high-signal sections:
   - **Key Themes & Highlights**
   - **Project Progress** (linking to `[[Project]]` pages)
   - **People & Collaborations** (linking to `[[Person]]` pages)
   - **Insights, Decisions & Open Questions**
   - **Source Days** (`[[YYYY-MM-DD]]` links)
4. Preserve original Hebrew and English terms naturally without forced translation, and strictly ignore anything marked `#no-wiki`.
5. If you add helpful external background context or public references to the synthesis, place them strictly inside a `> [!librarian] Librarian Annotation` callout (public topics only; never search private names/relationships/medical details; never fabricate URLs when live web search is disabled).
6. Update `wiki/index.md` to include the new summary page if it is not already listed, and provide a concise `log_entry`.
