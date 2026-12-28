// Round PG: what refused cases do again, and logs of millions of events in one browser tab.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { causeSentence } from "../src/combined-causes";
import ModelsPending from "../src/components/ModelsPending";
import { plainText } from "../src/log-parts";
import { casesMemory, casesMustFit } from "../src/mine-traces";
import { loadModels, modelsLoad } from "../src/pending-models";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

const moment = (minutes: number) => new Date(Date.UTC(2025, 0, 1) + minutes * 60_000).toISOString();
/** Numbers from 0 to 1 that look drawn, the same each time. */
const draws = (seed: number) => () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const findingsOf = (traces: Trace[], steps: string[]) => {
  const count = (own: (trace: Trace) => boolean) => traces.filter(own).length, ways = new Map<string, { activities: number[]; count: number }>();
  for (const { events } of traces) { const activities = events.map(({ activity }) => activity as number), key = activities.join(), way = ways.get(key); if (way) way.count++; else ways.set(key, { activities, count: 1 }); }
  const data = { dataset: "log.csv", trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0), edges: [], traces, resources: { resources: [] }, variants: [...ways.values()].sort((a, b) => b.count - a.count),
    activities: steps.map((name, step) => ({ name, count: count(({ events }) => events.some(({ activity }) => activity === step)), start_count: count(({ events }) => events[0].activity === step), end_count: count(({ events }) => events.at(-1)!.activity === step) })) };
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
};

describe("what cases do more than once, by why they were refused (round PG)", () => {
  const names = ["Ordered", "Registered", "Refused", "Confirmed", "Canceled"], reasons = ["Name", "Meter", "Bound by contract"];
  /** Orders for another power supplier: a refused one is registered again, but for customers who are still bound, which are canceled. */
  const orders = (often: number) => {
    const draw = draws(3);
    return Array.from({ length: 6000 }, (_, at) => {
      const grid = Math.floor(draw() * 5), events: object[] = [];
      let after = 0;
      const add = (activity: number, attributes = {}) => events.push({ activity, timestamp: moment(at * 7 + (after += 60 + Math.floor(draw() * 600))), resource: null, attributes });
      add(0);
      for (;;) {
        add(1);
        if (draw() >= (grid === 1 ? often : 0.12)) { add(3); break; }
        const why = Math.floor(draw() * 3);
        add(2, { reason: reasons[why] });
        if (why === 2) { add(4); break; }
      }
      return { case_id: `c${at}`, attributes: { grid: `Grid ${grid}` }, events } as unknown as Trace;
    });
  };
  const again = (often: number) => {
    const { combined = [] } = findingsOf(orders(often), names) as unknown as { combined?: Parameters<typeof causeSentence>[0][] };
    return combined.filter(({ comes }) => comes?.again).map((item) => plainText(causeSentence(item, names, String)));
  };
  it("is not told of the reason that ends a case", () => {
    for (const said of [...again(0.12), ...again(0.5)]) expect(said).not.toMatch(/Bound by contract/);
  });
  it("is told of the grid that refuses more often", () => {
    expect(again(0.5)).toContainEqual(expect.stringMatching(/grid “Grid 1”.*“Registered” more than once/));
  });
});

describe("a log of millions of events in one browser tab (round PG)", () => {
  const GB = 2 ** 30;
  it("is shown whole where it was refused by its events alone", () => {
    // 6.8 million parcel scans of 600,000 cases: 1.0 GB in use in the heap and 4.4 GB in the page.
    expect(() => casesMustFit(6_775_234, 600_000, 29, 3.5 * GB)).not.toThrow();
    const { heap, page } = casesMemory(6_775_234, 600_000, 29);
    expect(heap / GB).toBeCloseTo(2.4, 1);
    expect(page / GB).toBeCloseTo(3.7, 1);
  });
  it("is refused for its cases, or for what the whole page holds", () => {
    expect(() => casesMustFit(6_000_000, 3_000_000, 29, 4 * GB)).toThrow("their cases would take about 7.3 GB of the 4.0 GB it may use");
    expect(() => casesMustFit(6_000_000, 600_000, 200, 4 * GB)).toThrow("their cases would take about 12.9 GB of the 8.0 GB it may use");
    expect(() => casesMustFit(6_775_234, 600_000, 29, 2 * GB)).toThrow("too many for one browser tab");
  });
});

describe("a log whose models need more memory than there is (round PG)", () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it("says so and what to do", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "the models of this log need about 9.4 GB of memory, and Minera takes up to 7.9 GB here" }), { status: 413, headers: { "Content-Type": "application/json" } })));
    const log = { dataset: "scans.csv", source_id: "7", trace_count: 2, event_count: 4, activities: [], variants: [], models_pending: true } as unknown as MineraExport;
    await expect(loadModels(log)).rejects.toThrow("9.4 GB");
    expect(modelsLoad(log)).toMatchObject({ status: "error", tooLarge: true });
    const shown = renderToStaticMarkup(createElement(ModelsPending, { data: log }));
    expect(shown).toContain("Too many events for a model");
    expect(shown).toContain("The models of this log need about 9.4 GB of memory, and Minera takes up to 7.9 GB here.");
    expect(shown).toContain("Filter the log to fewer cases");
    expect(shown).not.toContain("Try again");
    expect(shown).not.toContain("Choose other columns");
  });
});
