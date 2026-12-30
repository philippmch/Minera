import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AlignmentResultView, UnalignedNotice, percent } from "../src/components/Conformance";
import { alignmentQuery } from "../src/api";
import { type Alignments, type MineraExport } from "../src/types";

const data = {
  dataset: "t", trace_count: 3, event_count: 9, edges: [], variants: [],
  activities: [{ name: "A", count: 3, start_count: 3, end_count: 0 }, { name: "B", count: 3, start_count: 0, end_count: 3 }],
} as unknown as MineraExport;

function result(extra: Partial<Alignments>): Alignments {
  return {
    computed: true, exhausted: false, fitness: 0.8, precision: 0.9, fitting_traces: 1, trace_count: 3, total_cost: 2,
    variants: [{
      activities: [0, 1], activity_names: ["A", "B"], count: 1, cost: 2, fitness: 0.5,
      moves: [{ type: "log", activity: 0, activity_name: "A", silent: false }, { type: "sync", activity: 1, activity_name: "B", silent: false }],
    }],
    ...extra,
  } as unknown as Alignments;
}

describe("alignments that set aside cases past the state limit (round LD)", () => {
  it("asks the server to set such cases aside", () => {
    expect(alignmentQuery({ skip_unaligned: true })).toContain("skip_unaligned=true");
    expect(alignmentQuery({})).not.toContain("skip_unaligned");
  });

  it("says how many cases are left out and which setting brings them in", () => {
    const html = renderToStaticMarkup(createElement(UnalignedNotice, {
      unaligned: [{ activity_names: Array.from({ length: 118 }, () => "A"), count: 1, time_limit_reached: false },
                  { activity_names: Array.from({ length: 185 }, () => "B"), count: 1, time_limit_reached: false }],
      unalignedCases: 2, alignedCases: 844,
    }));
    expect(html).toContain("<strong>2 cases could not be aligned</strong>");
    expect(html).toContain("could not be aligned");
    expect(html).toContain("the state limit");
    expect(html).toContain("the longest 185 events");
    expect(html).toContain("the other 844 cases");
    expect(html).toContain("<strong>State limit</strong>");
  });

  it("names the per-trace timeout when that stopped the search", () => {
    const html = renderToStaticMarkup(createElement(UnalignedNotice, {
      unaligned: [{ activity_names: ["A", "B"], count: 1, time_limit_reached: true }], unalignedCases: 1, alignedCases: 2,
    }));
    expect(html).toContain("<strong>1 case could not be aligned</strong>");
    expect(html).toContain("the per-trace timeout (2 events)");
    expect(html).toContain("<strong>Per-trace timeout</strong>");
    expect(html).toContain("to include it");
  });

  it("shows the notice and counts only the aligned cases in the result", () => {
    const html = renderToStaticMarkup(createElement(AlignmentResultView, {
      data, alignments: result({ unaligned_traces: 1, unaligned_variants: [{ activity_names: ["A", "A", "B"], count: 1, time_limit_reached: false }] }),
    }));
    expect(html).toContain("could not be aligned");
    expect(html).toContain("1 could not be aligned");
    const plain = renderToStaticMarkup(createElement(AlignmentResultView, { data, alignments: result({}) }));
    expect(plain).not.toContain("could not be aligned");
  });
});

describe("scores below 0% (round LD)", () => {
  it("prints a negative score as below 0%", () => {
    expect(percent(-4.49)).toBe("below 0%");
    expect(percent(-0.0001)).toBe("below 0%");
    expect(percent(0)).toBe("0.0%");
    expect(percent(0.5)).toBe("50.0%");
  });

  // Round QJ: the cases come first, and next to scores below 0% nobody can read the paths' own ones are left out.
  it("explains them once, by the score itself", () => {
    const html = renderToStaticMarkup(createElement(AlignmentResultView, {
      data, alignments: result({ fitness: -0.44, variants: [{ ...result({}).variants[0], fitness: -11 }] }),
    }));
    expect(html.match(/counts below 0%/g)).toHaveLength(1);
    expect(html).not.toContain("1100.0%");
    const plain = renderToStaticMarkup(createElement(AlignmentResultView, { data, alignments: result({}) }));
    expect(plain).not.toContain("below 0%");
  });
});
