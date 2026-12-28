import { describe, expect, it } from "vitest";
import {
  formatMissionPeriod,
  formatProposalSummary,
} from "../agentFormatters";
import type { AgentProposal } from "../../types";

describe("formatMissionPeriod", () => {
  it("formats daily, Shabbat weekly, ISO weekly, and monthly periods in plain English", () => {
    expect(formatMissionPeriod("daily", "2026-12-28")).toBe("Dec 28, 2026");
    expect(formatMissionPeriod("weekly", "shabbat-2026-12-26")).toBe(
      "Week of Dec 26, 2026"
    );
    expect(formatMissionPeriod("weekly", "2026-W01")).toMatch(/^Week of /);
    expect(formatMissionPeriod("monthly", "2026-12")).toBe("December 2026");
    expect(formatMissionPeriod("daily", null)).toBe("No active period yet");
  });
});

describe("formatProposalSummary", () => {
  const baseProposal: AgentProposal = {
    id: 1,
    agent_key_id: 2,
    agent_name: "Wiki Librarian",
    target_type: "todo",
    action: "create",
    payload: {},
    reason: "From [[projects/endeavor]]",
    status: "pending",
    error_detail: null,
    created_at: "2026-12-28T06:00:00Z",
    resolved_at: null,
  };

  it("formats todo create, update, and delete proposals cleanly", () => {
    expect(
      formatProposalSummary({
        ...baseProposal,
        action: "create",
        payload: { title: "Review quarterly goals", due_date: "2026-12-30" },
      })
    ).toEqual({
      actionLabel: "Add",
      title: "Review quarterly goals",
      meta: "Due Dec 30",
    });

    expect(
      formatProposalSummary({
        ...baseProposal,
        action: "update",
        payload: { node_id: 42, is_completed: true },
      })
    ).toEqual({
      actionLabel: "Edit",
      title: "Task #42",
      meta: "Mark complete",
    });

    expect(
      formatProposalSummary({
        ...baseProposal,
        action: "delete",
        payload: { node_id: 9 },
      })
    ).toEqual({
      actionLabel: "Delete",
      title: "Task #9",
      meta: null,
    });
  });

  it("formats calendar all-day and timed proposals cleanly", () => {
    const allDay = formatProposalSummary({
      ...baseProposal,
      target_type: "calendar",
      action: "create",
      payload: {
        summary: "פגישת צוות",
        start: "2026-12-29",
        end: "2026-12-30",
        all_day: true,
        location: "Tel Aviv",
      },
    });
    expect(allDay.actionLabel).toBe("Add");
    expect(allDay.title).toBe("פגישת צוות");
    expect(allDay.meta).toContain("Dec 29, 2026 (All day)");
    expect(allDay.meta).toContain("Tel Aviv");

    const del = formatProposalSummary({
      ...baseProposal,
      target_type: "calendar",
      action: "delete",
      payload: { event_id: "evt_abc123456789" },
    });
    expect(del).toEqual({
      actionLabel: "Delete",
      title: "Event evt_abc12345",
      meta: null,
    });
  });
});
