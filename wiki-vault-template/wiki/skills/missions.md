# Skill: Routine Missions Planner (`missions`)

## Objective
Generate realistic, motivating **Daily**, **Weekly (Shabbat)**, and **Monthly** routine missions tailored to the user's active projects, habits, personal reflections, upcoming calendar workload, and past completion patterns — pushing them to Endeavor's **`✦ Missions`** subsection (`POST /api/agent/missions`) AND updating the readable tracker docs inside `wiki/missions/`.

## Target Mission Counts & Rhythm
- **Daily (`daily`):** **3–5** concrete, bite-sized missions achievable within today's real schedule (respecting busy calendar days from `/api/agent/context`).
- **Weekly (`weekly`, refreshed every Shabbat):** **3–5** meaningful weekly focus outcomes or recurring habits for the coming week.
- **Monthly (`monthly`, refreshed on the 1st):** **2–4** clear monthly milestones aligned with long-term projects and life themes in the vault.

## Strict Rules
1. **Learn From Completion History (`wiki/missions/*.md` + Live Completion State):**
   - Inspect the current mission bucket's `completed_tasks` / `total_tasks` from `/api/agent/context` AND the rolling completion history in `wiki/missions/<cadence>.md`.
   - Record a brief, honest retro bullet for the previous period in `wiki/missions/<cadence>.md` (what got done, what slipped, and why).
   - If a mission keeps slipping repeatedly, either break it into a smaller first step, adjust its timing, or drop it — **never blindly copy-paste stale uncompleted tasks forever**.
2. **Ground Every Mission in Vault Facts:**
   - Every mission item MUST include a crisp 1-line `reason` citing the relevant vault page(s) (e.g., `"Builds consistency noted in [[wiki/topics/health]]"` or `"Next step on [[wiki/projects/endeavor]]"`).
   - Keep missions concise, specific, and immediately checkable in Endeavor's mobile UI.
3. **Update `wiki/missions/` Docs Cleanly:**
   - Update `wiki/missions/<cadence>.md` with the new active period heading, the newly chosen missions (with `[[wikilinks]]` and brief reasoning), and the updated rolling completion history section.
   - Update `wiki/missions/index.md` if focus areas shifted meaningfully.
   - **Only** output `vault_updates` for files inside `wiki/missions/` (e.g. `wiki/missions/daily.md`, `wiki/missions/weekly.md`, `wiki/missions/monthly.md`, `wiki/missions/index.md`). Never touch `wiki/SCHEMA.md`, `wiki/log.md`, `wiki/skills/*`, or raw sources.
4. **Preserve Language & Privacy:**
   - Match the user's natural Hebrew / English / bilingual style without forcing translation.
   - Strictly respect `#no-wiki` — never surface private `#no-wiki` material in missions or mission docs.
