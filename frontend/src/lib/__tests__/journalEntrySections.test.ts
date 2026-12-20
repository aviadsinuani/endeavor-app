import { describe, expect, it } from "vitest";
import {
  buildEntrySnippet,
  countDiaryNotes,
  splitEntrySections,
} from "../../components/journal/themes/types";

describe("journal entry section parsing", () => {
  it("splits timestamped notes and pins ## Activity Log at the end with isActivityLog=true", () => {
    const content = [
      "## Activity Log",
      "",
      "- [x] 08:00 — Morning walk",
      "",
      "### 09:15",
      "Started the day with tea.",
      "",
      "### 18:40",
      "Wrapped up refactoring.",
    ].join("\n");

    const sections = splitEntrySections(content);
    expect(sections).toEqual([
      { time: "09:15", body: "Started the day with tea." },
      { time: "18:40", body: "Wrapped up refactoring." },
      {
        time: null,
        body: "## Activity Log\n\n- [x] 08:00 — Morning walk",
        isActivityLog: true,
      },
    ]);
  });

  it("counts only written diary notes in countDiaryNotes (excluding Activity Log)", () => {
    const withBoth = [
      "### 10:00",
      "Note one",
      "",
      "### 14:00",
      "Note two",
      "",
      "## Activity Log",
      "",
      "- [x] 15:00 — Task done",
    ].join("\n");

    const activityOnly = "## Activity Log\n\n- [x] 15:00 — Task done";

    expect(countDiaryNotes(withBoth)).toBe(2);
    expect(countDiaryNotes(activityOnly)).toBe(0);
  });

  it("prefers written diary prose over Activity Log bullets in buildEntrySnippet", () => {
    const withBoth = [
      "## Activity Log",
      "",
      "- [x] 08:00 — Completed laundry",
      "",
      "### 12:00",
      "Quiet afternoon reading in the garden.",
    ].join("\n");

    const activityOnly = "## Activity Log\n\n- [x] 08:00 — Completed laundry";

    expect(buildEntrySnippet(withBoth)).toBe(
      "Quiet afternoon reading in the garden."
    );
    expect(buildEntrySnippet(activityOnly)).toContain("Completed laundry");
  });
});
