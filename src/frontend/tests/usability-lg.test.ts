import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { alignProgressText, parseAlignProgress } from "../src/align-progress";
import { AlignProgressLine, MoreVariants, VARIANT_PAGE, mostCasesFirst } from "../src/components/Conformance";
import { alignmentQuery } from "../src/api";
import { formatClusterNumber, numericClusterFeature, numericClusterTraits } from "../src/cluster-overview";
import type { Trace } from "../src/types";

describe("alignment progress while the view waits (round LG)", () => {
  it("reads the backend's answer", () => {
    expect(parseAlignProgress({ family: "ALIGN_PROGRESS", running: false })).toEqual({ running: false });
    expect(parseAlignProgress({ family: "ALIGN_PROGRESS", running: true, cases_settled: 664, cases_total: 1020, elapsed_seconds: 34.2 }))
      .toEqual({ running: true, casesSettled: 664, casesTotal: 1020, elapsedSeconds: 34.2 });
    expect(parseAlignProgress({ family: "ALIGN_PROGRESS", running: true, cases_settled: null, cases_total: null, elapsed_seconds: 1 }))
      .toEqual({ running: true, casesSettled: null, casesTotal: null, elapsedSeconds: 1 });
    expect(parseAlignProgress({ family: "MINE_PROGRESS", running: true })).toBeNull();
    expect(parseAlignProgress(null)).toBeNull();
  });

  it("says how many cases are aligned, and when precision is being measured", () => {
    expect(alignProgressText({ running: true, casesSettled: 664, casesTotal: 1020, elapsedSeconds: 34.2 })).toBe("664 of 1,020 cases checked · 0:34");
    expect(alignProgressText({ running: true, casesSettled: null, casesTotal: null, elapsedSeconds: 3 })).toBe("Preparing the model · 0:03");
    expect(alignProgressText({ running: true, casesSettled: 1020, casesTotal: 1020, elapsedSeconds: 61 })).toBe("All 1,020 cases done; measuring precision · 1:01");
    expect(alignProgressText({ running: false })).toBeNull();
    expect(alignProgressText(null)).toBeNull();
  });

  it("draws a bar with the line", () => {
    const html = renderToStaticMarkup(createElement(AlignProgressLine, { progress: { running: true, casesSettled: 10, casesTotal: 40, elapsedSeconds: 2 } }));
    expect(html).toContain('<progress class="conf-progress-bar" max="40" value="10"');
    expect(html).toContain("10 of 40 cases checked · 0:02");
    expect(renderToStaticMarkup(createElement(AlignProgressLine, { progress: null }))).toBe("");
  });

  it("names the request only when asked", () => {
    expect(alignmentQuery({ progress_id: "0f1e2d3c-aaaa-bbbb-cccc-0123456789ab" })).toContain("progress_id=0f1e2d3c-aaaa-bbbb-cccc-0123456789ab");
    expect(alignmentQuery({})).not.toContain("progress_id");
  });
});

const trace = (id: string, amount: string | null, score?: string): Trace => ({
  case_id: id,
  attributes: amount === null ? {} : { OfferedAmount: amount },
  events: [
    { activity: 0, timestamp: "2020-01-01T00:00:00", ...(score !== undefined ? { attributes: { CreditScore: "1" } } : {}) },
    { activity: 1, timestamp: "2020-01-02T00:00:00", ...(score !== undefined ? { attributes: { CreditScore: score } } : {}) },
  ],
});

describe("numbers that differ on the clustering cards (round LG)", () => {
  it("knows numeric features from presence features", () => {
    expect(numericClusterFeature("trace:OfferedAmount")).toEqual({ name: "OfferedAmount", scope: "case" });
    expect(numericClusterFeature("event:CreditScore")).toEqual({ name: "CreditScore", scope: "event" });
    expect(numericClusterFeature("event:concept:name@A")).toBeNull();
    expect(numericClusterFeature("succession:concept:name@A#B")).toBeNull();
  });

  it("names the attributes whose averages set a group apart, in the log's own units", () => {
    const traces = [trace("a", "30000", "900"), trace("b", "32000", "880"), trace("c", "5000", "870"), trace("d", "6000", "890"), trace("e", null, "885")];
    const traits = numericClusterTraits(["trace:OfferedAmount", "event:CreditScore", "event:concept:name@A"],
      [[0, 1], [2, 3, 4]], ["a", "b", "c", "d", "e"], traces);
    expect(traits[0]).toEqual([{ name: "OfferedAmount", scope: "case", here: 31000, elsewhere: 5500 }]);
    expect(traits[1]).toEqual([{ name: "OfferedAmount", scope: "case", here: 5500, elsewhere: 31000 }]);
  });

  it("reads an event attribute as the case's last value and stays quiet without the cases", () => {
    const traces = [trace("a", "1", "100"), trace("b", "1", "110"), trace("c", "1", "900"), trace("d", "1", "910")];
    const traits = numericClusterTraits(["event:CreditScore"], [[0, 1], [2, 3]], ["a", "b", "c", "d"], traces);
    expect(traits[1]).toEqual([{ name: "CreditScore", scope: "event", here: 905, elsewhere: 105 }]);
    expect(numericClusterTraits(["event:CreditScore"], [[0, 1], [2, 3]], ["a", "b", "c", "d"], [])).toEqual([[], []]);
  });

  it("formats averages for reading", () => {
    expect(formatClusterNumber(18432.7)).toBe("18,433");
    expect(formatClusterNumber(2_450_000)).toBe("2.5 million");
    expect(formatClusterNumber(3.14159)).toBe("3.1");
    expect(formatClusterNumber(0.0734)).toBe("0.073");
  });
});

describe("long deviation lists (round LG)", () => {
  it("lists the paths with the most cases first, keeping the order of equal counts", () => {
    expect(mostCasesFirst([{ count: 1, id: "a" }, { count: 5, id: "b" }, { count: 1, id: "c" }, { count: 5, id: "d" }]).map(v => v.id))
      .toEqual(["b", "d", "a", "c"]);
  });

  it("offers the next paths instead of drawing all of them", () => {
    expect(VARIANT_PAGE).toBe(50);
    const html = renderToStaticMarkup(createElement(MoreVariants, { shown: 50, total: 11973, onMore: () => {} }));
    expect(html).toContain("Showing 50 of 11,973 paths, most cases first.");
    expect(html).toContain("Show 50 more");
    expect(renderToStaticMarkup(createElement(MoreVariants, { shown: 100, total: 120, onMore: () => {} }))).toContain("Show 20 more");
    expect(renderToStaticMarkup(createElement(MoreVariants, { shown: 50, total: 50, onMore: () => {} }))).toBe("");
  });
});
