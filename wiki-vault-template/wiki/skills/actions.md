# Skill: Librarian Task & Calendar Actions (`actions`)

## Objective
Review the user's knowledge vault alongside their live Endeavor state (`/api/agent/context`: existing lists/tasks, routine missions, upcoming 7-day Google Calendar events, and currently pending proposals) and propose or execute **concrete, high-signal task or calendar actions** directly grounded in vault conclusions.

## Strict Rules
1. **High Signal Only — No Busywork:**
   - Only emit actions when the vault reveals a clear, actionable commitment, follow-up, deadline, resolved item to check off, or calendar event worth scheduling/updating.
   - If nothing genuinely actionable is missing or outdated, return an empty `"actions": []` list! Returning zero actions is far better than creating noise.
2. **Never Duplicate Existing Items or Pending Proposals:**
   - Check `todos`, `missions`, `upcoming_events`, and `pending_proposals` in `/api/agent/context` carefully before emitting any `todo_create` or `calendar_create`.
   - Never re-propose a task or event that already exists (even phrased slightly differently in Hebrew or English) or is already waiting in `pending_proposals`.
3. **Respect the AI Sandbox & User Lists:**
   - For general suggestions or research follow-ups that do not belong inside a specific existing user list, create or use an AI-managed list (`created_by: "agent"`, e.g., `"Librarian Suggestions"`).
   - When adding, editing, or deleting inside a **user-created** list (`created_by: "user"`) or modifying **Google Calendar**, keep changes conservative and crystal clear — under Review mode, Endeavor queues them for 1-tap user approval.
   - Never delete a non-empty user list unless the vault explicitly confirms the project is cancelled/archived and you set `allow_non_empty_list_delete: true`.
4. **Cite Your Reasoning:**
   - Every action MUST include a concise 1-line `reason` explaining *why* and citing the supporting vault page(s) or journal date (e.g., `"Follow-up from [[wiki/projects/endeavor]] and [[2026-12-27]]"`).
5. **Preserve Language & Privacy:**
   - Match the user's natural language (Hebrew, English, or bilingual) for titles, summaries, and reasons.
   - Strictly respect `#no-wiki`: never reference or act on private content marked `#no-wiki`.
6. **Valid Timestamps for Calendar Actions:**
   - For timed events (`all_day: false`), always emit timezone-aware ISO-8601 `start` and `end` strings (e.g. `"2026-12-30T09:00:00+02:00"` using the user's timezone from `/api/agent/context`) with `end > start`.
   - For all-day events (`all_day: true`), use `"YYYY-MM-DD"` strings with `end > start` (exclusive end date).
