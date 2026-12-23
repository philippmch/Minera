import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AlignmentNotice, UnalignedNotice } from "../src/components/Conformance";
import { longerAlignmentBudget } from "../src/types";

describe("more time for a check that ran out of it (round MS)", () => {
  it("goes from the app's minute to five, then to thirty", () => {
    expect(longerAlignmentBudget(undefined)).toBe(300);
    expect(longerAlignmentBudget(10)).toBe(300);
    expect(longerAlignmentBudget(300)).toBe(1800);
    expect(longerAlignmentBudget(1800)).toBeNull();
    expect(longerAlignmentBudget(0)).toBeNull();
  });

  const searchLonger = { seconds: 300, start: () => {} };

  it("offers it beside the cases left out", () => {
    const late = { activity_names: ["A", "B"], count: 5, time_limit_reached: true, total_time_reached: true };
    const html = renderToStaticMarkup(createElement(UnalignedNotice, { unaligned: [late], unalignedCases: 5, alignedCases: 9, searchLonger }));
    expect(html).toContain("5 cases were not finished");
    expect(html).toContain("Search for up to 5 minutes</button>");
    // Not where the state limit left them out: time would not bring them in.
    const bounded = { ...late, time_limit_reached: false, total_time_reached: false };
    expect(renderToStaticMarkup(createElement(UnalignedNotice, { unaligned: [bounded], unalignedCases: 5, alignedCases: 9, searchLonger })))
      .not.toContain("<button");
  });

  it("offers it when nothing was aligned in time", () => {
    const render = (timeLimitReached: boolean) => renderToStaticMarkup(createElement(AlignmentNotice,
      { minerName: "Heuristic Miner", exhausted: true, timeLimitReached, budgetSeconds: 60, searchLonger }));
    expect(render(true)).toContain("Search for up to 5 minutes</button>");
    expect(render(false)).not.toContain("<button");
  });
});
