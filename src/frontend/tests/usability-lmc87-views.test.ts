import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, onSteps, standOuts, wholeLogCounts } from "../src/attribute-breakdown";
import { CaseEndNotes } from "../src/components/OpenCasesNote";
import { outOfViewWords, readableViewBox, readableViewBoxAt, viewBoxScale } from "../src/graph-viewport";
import { mostStop } from "../src/open-cases";
import type { Trace } from "../src/types";

const HOUR = 3_600_000, START = Date.UTC(2025, 0, 1);
const at = (hours: number) => new Date(START + hours * HOUR).toISOString().replace("Z", "+00:00");

describe("LM-C87: filtered cases beside the whole log, by step", () => {
  // Every case is registered and paid; the 30 of the broker are checked too. In the whole log "Paid" comes before "Checked".
  const cases = (names: readonly string[], kept: (index: number) => boolean) => Array.from({ length: 90 }, (_, index) => index).filter(kept).map((index) => {
    const steps = index % 3 === 0 ? ["Registered", "Checked", "Checked", "Paid"] : ["Registered", "Paid"];
    return { case_id: `c${index}`, attributes: { Channel: index % 3 === 0 ? "Broker" : "Web" }, events: steps.map((name, place) => ({
      activity: names.indexOf(name), timestamp: at(index * 10 + place),
      attributes: { Handler: name === "Checked" ? (index % 2 ? "Lee" : "Mia") : name === "Paid" && index % 9 === 0 ? "Ann" : "Tom" } })) };
  }) as unknown as Trace[];
  const opened = ["Registered", "Paid", "Checked"], filtered = ["Checked", "Registered", "Paid"];
  const log = cases(opened, () => true), kept = cases(filtered, (index) => index % 3 === 0);
  const whole = wholeLogCounts(log, attributeBreakdowns(log));

  it("counts a step's values as that step's, whatever number the filtered log gives it", () => {
    const moved = onSteps(whole, opened, filtered).steps.get("Handler")!;
    expect(moved.get(0)!.get("Lee")).toBe(15);
    expect(moved.get(1)!.get("Tom")).toBe(90);
    expect(moved.get(2)!.get("Ann")).toBe(10);
    for (const found of standOuts(kept, attributeBreakdowns(kept), onSteps(whole, opened, filtered), filtered)) expect(found.wholeCases).toBeGreaterThanOrEqual(found.cases);
  });

  it("leaves the counts as they are while the steps keep their numbers, and drops steps no longer there", () => {
    expect(onSteps(whole, opened, opened)).toBe(whole);
    expect(onSteps(whole, opened, ["Registered", "Paid"])).toBe(whole);
    expect([...onSteps(whole, opened, ["Paid"]).steps.get("Handler")!.keys()]).toEqual([0]);
  });
});

describe("LM-C87: logs whose cases mostly leave off", () => {
  it("says how many get to the end instead of calling the others an exception", () => {
    const most = { ids: Array.from({ length: 120 }, (_, index) => `v${index}`), steps: [{ activity: 1, name: "Basket", cases: 120, within: 60 }], usual: ["Purchase"], median: 60, finishedMedian: 120, allMedian: 60, othersMedian: 120, total: 200, finished: 80 };
    expect(mostStop(most)).toBe(true);
    const html = renderToStaticMarkup(createElement(CaseEndNotes, { endings: { open: null, stopped: most } as never, timeText: () => "", onFilter: () => {} })).replace(/<[^>]+>/g, "");
    expect(html).toContain("80 of 200 cases (40%) end with “Purchase”");
    expect(html).toContain("Keep those that end");
    expect(html).not.toContain("stop early");
    expect(mostStop({ ...most, ids: most.ids.slice(0, 100) })).toBe(false);
    expect(mostStop(null)).toBe(false);
  });
});

describe("LM-C87: small graphs", () => {
  const rect = { left: 0, top: 0, width: 1200, height: 600 };
  it("are drawn at their own size, not blown up to fill the panel", () => {
    const small = { x: 0, y: 0, w: 200, h: 100 };
    for (const view of [readableViewBox(small, rect), readableViewBoxAt(small, rect, 0)]) {
      expect(viewBoxScale(view, rect)).toBeGreaterThan(0.8); // at most 1.2 times its size
      expect(view.x).toBeLessThanOrEqual(0);
      expect(view.x + view.w).toBeGreaterThanOrEqual(200);
    }
  });
  it("name what is out of view", () => {
    expect(outOfViewWords(3, 14, ["END"])).toBe("3 of 14 activities and the end are out of view.");
    expect(outOfViewWords(0, 14, [])).toBeNull();
  });
});
