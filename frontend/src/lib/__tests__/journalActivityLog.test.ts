import { describe, expect, it } from "vitest";
import {
  appendDiaryBlockBeforeActivityLog,
  appendLinesToActivityLog,
  extractActivityLog,
  formatTaskActivityLine,
  isCalendarEventEnded,
} from "../journalActivityLog";
import type { CalendarEvent } from "../../types";

describe("journalActivityLog", () => {
  it("extracts ## Activity Log while ignoring fenced code blocks", () => {
    const content = [
      "### 09:00",
      "Morning notes",
      "```markdown",
      "## Activity Log",
      "- [x] fake inside code block",
      "```",
      "",
      "## Activity Log",
      "",
      "- [x] 10:15 — Real task",
    ].join("\n");

    const { diaryBody, activityLines } = extractActivityLog(content);
    expect(diaryBody).toContain("## Activity Log\n- [x] fake inside code block");
    expect(activityLines).toEqual(["- [x] 10:15 — Real task"]);
  });

  it("stops capturing Activity Log on headings and horizontal rules (conflict copies)", () => {
    const content = [
      "## Activity Log",
      "",
      "- [x] 08:30 — Early task",
      "",
      "---",
      "",
      "### Conflict Copy (2026-12-20)",
      "Recovered text from phone",
    ].join("\n");

    const { diaryBody, activityLines } = extractActivityLog(content);
    expect(activityLines).toEqual(["- [x] 08:30 — Early task"]);
    expect(diaryBody).toContain("---");
    expect(diaryBody).toContain("### Conflict Copy (2026-12-20)");
    expect(diaryBody).toContain("Recovered text from phone");
  });

  it("pins ## Activity Log to the very bottom when appending new diary blocks", () => {
    const existing = [
      "## Activity Log",
      "",
      "- [x] 09:00 — Finished task first",
    ].join("\n");

    const next = appendDiaryBlockBeforeActivityLog(
      existing,
      "### 11:30\nWrote a reflection."
    );
    expect(next).toBe(
      "### 11:30\nWrote a reflection.\n\n## Activity Log\n\n- [x] 09:00 — Finished task first"
    );
  });

  it("appends activity lines at the bottom after existing diary notes", () => {
    const existing = "### 09:00\nCoffee and planning.";
    const next = appendLinesToActivityLog(existing, [
      "- [x] 10:00 — Ship Phase 17",
    ]);
    expect(next).toBe(
      "### 09:00\nCoffee and planning.\n\n## Activity Log\n\n- [x] 10:00 — Ship Phase 17"
    );
  });

  it("formats multi-line tasks cleanly into single-line activity entries", () => {
    const line = formatTaskActivityLine(
      {
        title: "First line\nSecond line",
        listPath: "Work / Backend",
        completedAt: "2026-12-20T14:35:00Z",
      },
      "UTC"
    );
    expect(line).toBe(
      "- [x] 14:35 — First line — Second line *(Work / Backend)*"
    );
  });

  it("determines whether timed and all-day calendar events have ended", () => {
    const nowMs = Date.parse("2026-12-20T15:00:00Z");

    const endedTimed: CalendarEvent = {
      id: "1",
      summary: "Standup",
      start: "2026-12-20T09:00:00Z",
      end: "2026-12-20T09:30:00Z",
      all_day: false,
      description: null,
      location: null,
      html_link: null,
    };
    const futureTimed: CalendarEvent = {
      ...endedTimed,
      id: "2",
      start: "2026-12-20T16:00:00Z",
      end: "2026-12-20T17:00:00Z",
    };
    const allDay: CalendarEvent = {
      ...endedTimed,
      id: "3",
      start: "2026-12-20",
      end: "2026-12-21",
      all_day: true,
    };

    expect(isCalendarEventEnded(endedTimed, "2026-12-20", "2026-12-20", nowMs)).toBe(true);
    expect(isCalendarEventEnded(futureTimed, "2026-12-20", "2026-12-20", nowMs)).toBe(false);
    expect(isCalendarEventEnded(allDay, "2026-12-20", "2026-12-20", nowMs)).toBe(false);
    expect(isCalendarEventEnded(allDay, "2026-12-19", "2026-12-20", nowMs)).toBe(true);
  });
});
