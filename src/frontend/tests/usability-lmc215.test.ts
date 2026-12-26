// Round LM-C215: paths that differ only in how often steps go round can be read as one, and slow values that take about as long are one finding, on a step too.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, durationStandOuts, requestCaseIds, waitStandOuts } from "../src/attribute-breakdown";
import { caseColumnSlices } from "../src/case-columns";
import { stepsNamedTwice } from "../src/csv-step-marks";
import { VariantList } from "../src/components/VariantList";
import { pathWords } from "../src/report";
import { wholly } from "../src/slices";
import { groupsCovering, pathOnce, pathsOnce } from "../src/step-runs";
import { oncePathTable } from "../src/stat-tables";
import type { MineraExport, Trace } from "../src/types";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, START = Date.UTC(2026, 0, 5, 8);
type Step = readonly [activity: number, hours: number, attributes?: Record<string, string>];
const caseOf = (index: number, steps: readonly Step[], attributes: Record<string, string> = {}) => {
  let time = START + index * HOUR;
  return { case_id: `C${index}`, attributes, events: steps.map(([activity, hours, own]) => ({ activity, timestamp: new Date(time += hours * HOUR).toISOString(), attributes: own ?? {} })) } as unknown as Trace;
};
const letters = (path: string) => [...path].map((letter) => letter.charCodeAt(0) - 65), written = (path: readonly number[]) => path.map((step) => String.fromCharCode(65 + step)).join("");

describe("a path with its rounds once", () => {
  it("has each run and each round of steps once", () => {
    expect(written(pathOnce(letters("ABCDCDCDE")))).toBe("ABCDE");
    expect(written(pathOnce(letters("AABBBC")))).toBe("ABC");
    expect(written(pathOnce(letters("ABCABCD")))).toBe("ABCD");
  });
  it("is read until nothing goes round", () => { expect(written(pathOnce(letters("SSPSPPX")))).toBe("SPX"); });
  it("stays as it is where a step only comes back", () => { expect(written(pathOnce(letters("ABCAD")))).toBe("ABCAD"); expect(pathOnce([])).toEqual([]); });
});

const NAMES = ["Quote requested", "Quote sent", "Customer feedback", "Quote revised", "Order received", "Lost"];
/** Quotes that go round 0 to 7 times, and then are won or lost. */
const variants = Array.from({ length: 16 }, (_, at) => ({ activities: [0, 1, ...Array.from({ length: at % 8 }, () => [2, 3]).flat(), at < 8 ? 4 : 5], count: at < 8 ? 60 - 5 * at : 20 - at })).sort((a, b) => b.count - a.count);
const data = { dataset: "quotes.csv", trace_count: variants.reduce((sum, { count }) => sum + count, 0), event_count: 1, activities: NAMES.map((name) => ({ name })), variants } as unknown as MineraExport;

describe("paths that differ in how often steps go round", () => {
  const once = pathsOnce(variants)!;
  it("are one, the one with the most cases first", () => {
    expect(once.groups.map(({ activities, members }) => [activities.length, members.length])).toEqual([[5, 7], [3, 1], [5, 7], [3, 1]]);
    expect(once.groups.reduce((sum, { count }) => sum + count, 0)).toBe(data.trace_count);
    expect(once.groups.map(({ count }) => count)).toEqual([...once.groups.map(({ count }) => count)].sort((a, b) => b - a));
    expect(groupsCovering(once, 0.5)).toBe(1);
    expect(groupsCovering(once, 1)).toBe(4);
  });
  it("are not offered where few cases go round, or where a step in a row says it all", () => {
    expect(pathsOnce(variants.slice(0, 5))).toBeNull();
    expect(pathsOnce(Array.from({ length: 12 }, (_, at) => ({ activities: [0, at + 1, 2], count: 5 })))).toBeNull();
    expect(pathsOnce(Array.from({ length: 12 }, (_, at) => ({ activities: [0, ...Array.from({ length: at + 1 }, () => 1), 2], count: 5 })))).toBeNull();
  });
  it("can be shown as one in Variants", () => {
    const html = renderToStaticMarkup(createElement(VariantList, { data, selected: null, onSelect: () => {} })).replace(/<[^>]*>/g, "");
    expect(html).toContain("If every round counts once, 4 paths are left.");
    expect(html).toContain("Show each round once");
  });
  it("have a sheet of their own beside the variants", () => {
    const rows = [...oncePathTable(data, once).rows];
    expect(rows).toHaveLength(4);
    expect(rows[0]).toEqual([1, once.groups[0].count, once.groups[0].count / data.trace_count, once.groups[0].count / data.trace_count, 7, "Quote requested → Quote sent → Customer feedback → Quote revised → Order received"]);
    expect(rows[3][3]).toBeCloseTo(1);
  });
  it("read in the report as they do in the list", () => { expect(pathWords(once.groups[0].activities.map((id) => NAMES[id]))).toBe("Quote requested → Quote sent → Customer feedback → Quote revised → Order received"); });
});

describe("slow values that take about as long", () => {
  const steps = ["Fault reported", "Part ordered", "Part delivered", "Repaired"];
  const suppliers = ["Vento", "Nordex", "Helix", "Aero", "Windco"];
  const luck = dice(215), spread = () => 0.4 + 1.2 * luck();
  // Half a day apart from each other, two and three days from the others.
  const own = { Vento: 7.6, Nordex: 6.7, Helix: 3, Aero: 3, Windco: 3 } as Record<string, number>;
  const traces = Array.from({ length: 900 }, (_, index) => { const supplier = suppliers[Math.floor(luck() * 5)]; return caseOf(index, [[0, 0], [1, 10 * spread()], [2, 24 * own[supplier] * spread()], [3, 20 * spread()]], { Supplier: supplier }); });
  it("wait for a step as one finding, each held against those with neither", () => {
    const found = waitStandOuts(traces, attributeBreakdowns(traces), steps, 5).filter(({ key }) => key === "Supplier");
    expect(found.map(({ label, step }) => [label, step])).toEqual([["Supplier “Vento” or “Nordex”", 2]]);
    expect(found[0].othersMedian / 86_400).toBeCloseTo(3, 0);
  });

  const machines = ["MILL-1", "MILL-2", "MILL-3", "MILL-4", "MILL-5", "MILL-6"], shop = ["Sawn", "Milled", "Deburred", "Packed"];
  // Every step has a machine of its own, so that the column has another value from row to row.
  const parts = Array.from({ length: 900 }, (_, index) => { const machine = machines[Math.floor(luck() * 6)], slow = machine === "MILL-2" || machine === "MILL-5"; return caseOf(index, [[0, 0, { Machine: `SAW-${1 + index % 2}` }], [1, 9 * spread(), { Machine: machine }], [2, (slow ? 20 : 8) * spread(), { Machine: "BENCH" }], [3, 6 * spread(), { Machine: "LINE" }]]); });
  const breakdowns = attributeBreakdowns(parts);
  it("are one where the value is that of a step", () => {
    const [wait, ...others] = waitStandOuts(parts, breakdowns, shop, 5);
    expect(others).toEqual([]);
    expect(wait).toMatchObject({ label: "Machine “MILL-2” or “MILL-5” on “Milled”", step: 1, direction: "after", onStep: true });
    expect(wait.row.values).toEqual(["MILL-2", "MILL-5"]);
    expect(wait.othersMedian / 3600).toBeCloseTo(8, 0);
    expect(durationStandOuts(parts, breakdowns, shop, 5).map(({ label }) => label)).toEqual(["Machine “MILL-2” or “MILL-5” on “Milled”"]);
  });
  it("keep the cases of both", () => {
    const [{ key, level, row, step }] = waitStandOuts(parts, breakdowns, shop, 5);
    const ids = requestCaseIds(parts, { key, level, row, keep: true, activity: "Milled", activityIndex: step });
    expect(ids).toHaveLength(parts.filter(({ events }) => ["MILL-2", "MILL-5"].includes(String(events[1].attributes!.Machine))).length);
  });
});

describe("a value given on the way", () => {
  it("is none that came with the last step, though a few cases still running end there", () => {
    const traces = Array.from({ length: 200 }, (_, index) => caseOf(index, [[0, 0], [1, 5, { Crane: `Crane ${1 + index % 3}` }], ...(index < 3 ? [] : [[2, 9], [3, 1]] as Step[])]));
    expect(wholly(caseColumnSlices(traces)).get("event:Crane")?.late).toBeUndefined();
    const rated = Array.from({ length: 200 }, (_, index) => caseOf(index, [[0, 0], [1, 5], [2, 9, { Score: String(1 + index % 5) }]]));
    expect(wholly(caseColumnSlices(rated)).get("event:Score")?.late).toBe(true);
  });
});

describe("a step written as its start and its end among others", () => {
  const names = ["booked", "reminder_sent", "consultation_started", "consultation_ended", "invoice_sent"], traces = (...paths: number[][]) => paths.map((path) => ({ events: path.map((activity) => ({ activity })) }));
  it("is offered to be read as one where the end always comes next", () => {
    expect([...stepsNamedTwice(names, traces([0, 1, 2, 3, 4], [0, 1, 2, 3, 4]))!]).toEqual([["consultation", ["consultation_started", "consultation_ended"]]]);
    expect(stepsNamedTwice(names, traces([0, 1, 2, 4, 3], [0, 1, 2, 3, 4]))).toBeNull();
  });
});
