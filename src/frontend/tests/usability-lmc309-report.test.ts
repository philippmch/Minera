// Round LM-C309: what the report says of trips, a company car's days and a shop's visits, and an "In short" that is short.
import { describe, expect, it } from "vitest";
import { endGrouping, type Grouping } from "../src/case-groups";
import { endBoardSlices } from "../src/how-they-end";
import { UTC_CLOCK } from "../src/log-clock";
import { logCasesSlices } from "../src/over-time";
import { calendarSeconds } from "../src/timing-overview";
import { caseEndings } from "../src/open-cases";
import { markEnd, overSteps, unmarkEnd } from "../src/end-marks";
import { plainText } from "../src/log-parts";
import { bandWords, joinedBandLabel } from "../src/number-bands";
import { inShort, reportSections, summaryBlocks, type SummaryItem } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { shopGoal } from "../src/shop-goal";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

/** The time between steps, as the server adds it up. */
function waited(traces: readonly Trace[]) {
  const all = new Map<string, number[]>();
  for (const { events } of traces) events.forEach(({ activity, timestamp }, at) => { if (at) { const key = `${events[at - 1].activity},${activity}`; all.set(key, [...all.get(key) ?? [], (Date.parse(timestamp!) - Date.parse(events[at - 1].timestamp!)) / 1000]); } });
  return [...all].map(([key, took]) => { const [source, target] = key.split(",").map(Number), total = took.reduce((sum, own) => sum + own, 0); took.sort((a, b) => a - b); return { source, target, stats: { count: took.length, total, mean: total / took.length, median: took[took.length >> 1], min: took[0], max: took[took.length - 1] } }; });
}
/** What the report finds in cases made of these steps. */
function findingsOf(names: readonly string[], traces: readonly Trace[]) {
  const paths = new Map<string, number>(), people = new Map<string, number>(), last = new Map<number, number>();
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); paths.set(path, (paths.get(path) ?? 0) + 1); last.set(events.at(-1)!.activity, (last.get(events.at(-1)!.activity) ?? 0) + 1); for (const { resource } of events) if (resource) people.set(resource, (people.get(resource) ?? 0) + 1); }
  const count = (step: number) => traces.reduce((sum, { events }) => sum + events.filter(({ activity }) => activity === step).length, 0), edges = new Map<string, number>();
  for (const { events } of traces) events.forEach(({ activity }, at) => { if (at) { const key = `${events[at - 1].activity},${activity}`; edges.set(key, (edges.get(key) ?? 0) + 1); } });
  const data = { dataset: "made.csv", trace_count: traces.length, event_count: names.reduce((sum, _, step) => sum + count(step), 0), traces, resources: { resources: [...people].map(([name, event_count]) => ({ name, event_count })) },
    performance: { timed_traces: traces.length, edges: waited(traces) },
    edges: [...edges].map(([key, count]) => { const [source, target] = key.split(",").map(Number); return { source, target, count }; }),
    activities: names.map((name, step) => ({ name, count: count(step), start_count: step ? 0 : traces.length, end_count: last.get(step) ?? 0, rework_cases: 0 })),
    variants: [...paths].sort((a, b) => b[1] - a[1]).map(([path, count]) => ({ activities: path.split(",").map(Number), count })) } as unknown as MineraExport;
  const findings = wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
  return { data, findings, sections: reportSections(findings), told: reportSections(findings).flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map(plainText) : [])), lines: inShort(findings).shown.map(({ text }) => plainText(text)) };
}
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6, 8);
type Step = readonly [activity: number, time: number, who?: string];
/** A case of those of its steps that were done before the log ends. */
const made = (id: number, steps: readonly Step[], ends = Infinity, attributes: Record<string, string> = {}) => ({ case_id: `C${id}`, attributes, events: steps.filter(([, time]) => time < ends).map(([activity, time, resource]) => ({ activity, resource: resource ?? null, timestamp: new Date(time).toISOString(), attributes: {} })) }) as unknown as Trace;
const has = (lines: readonly string[], like: RegExp) => lines.filter((line) => like.test(line));

describe("round LM-C309: trips from place to place", () => {
  const PLACES = Array.from({ length: 12 }, (_, at) => `Station ${String.fromCharCode(65 + at)}`);
  // Two of the stations are where trips begin, one of them where few end; one bike is brought back after two weeks.
  const trips = (() => { const luck = dice(309); return Array.from({ length: 900 }, (_, id) => {
    const start = START + id * 3 * HOUR, from = luck() < 0.6 ? Math.floor(luck() * 2) : 2 + Math.floor(luck() * 10), to = luck() < 0.25 ? Math.floor(luck() * 2) : from < 2 && luck() < 0.6 ? 2 : 3 + Math.floor(luck() * 9);
    return id === 400 ? made(id, [[11, start], [10, start + 60 * DAY]]) : made(id, [[from, start], [from === 11 && to === 10 ? 9 : to === from ? 11 : to, start + (4 + 10 * luck()) * MINUTE]]);
  }); })();
  const { told, sections } = findingsOf(PLACES, trips);

  it("says of no trip that it stops early or is unfinished", () => {
    expect(caseEndings(trips, PLACES)).toMatchObject({ open: null, stopped: null });
    expect(caseEndings([...trips, made(900, [[0, START]])], PLACES).stopped).not.toBeNull();
    expect(JSON.stringify(sections)).not.toContain("Where the unfinished cases are");
  });
  it("names no two places as where the time goes by one trip", () => {
    expect(has(told, /Cases spend most time between/)).toEqual([]);
    // Three bikes that were kept so long are told of.
    const kept = trips.map((trip, id) => [401, 402].includes(id) ? { ...trips[400], case_id: trip.case_id } : trip);
    expect(has(findingsOf(PLACES, kept).told, /^Cases spend most time between “Station L” and “Station K”/).length).toBeGreaterThan(0);
  });
  const byStep: Grouping = { id: "step", label: "The steps they take", column: false, groups: [] };
  it("says nothing of a step on the way where a trip has two", () => {
    // From Station A a quarter of them go to Station B, from anywhere else more than half; one in ten goes to Station A.
    const luck = dice(26), ways = Array.from({ length: 3000 }, (_, id) => { const start = START + id * HOUR, from = [0, 2, 3, 4, 5][Math.floor(luck() * 5)], to = luck() < 0.1 && from ? 0 : luck() < (from ? 0.57 : 0.26) ? 1 : 2 + (from + 1 + Math.floor(luck() * 3)) % 4; return made(id, [[from, start], [to, start + (4 + 10 * luck()) * MINUTE]]); });
    const { table } = wholly(logCasesSlices(ways, PLACES, null)), running = new Uint8Array(table.ids.length);
    expect(wholly(endBoardSlices(table, running, endGrouping(table, running)!, [byStep], UTC_CLOCK, calendarSeconds)).values.map(({ words }) => words)).toEqual([]);
  });
  it("takes the last place of a day for its end where no end is more usual than others", () => {
    const names = PLACES, ends = [...Array(6).fill(10), ...Array(6).fill(4)], come = [...Array(6).fill(12), ...Array(6).fill(20)];
    expect([...overSteps(names, ends, come, false)]).toEqual([1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0]);
    expect([...overSteps(names, [...Array(10).fill(10), 4, 4], [...Array(10).fill(12), 20, 20], false)]).toEqual(Array(12).fill(1));
    expect([...overSteps(names, [60, ...Array(9).fill(10), 4, 4], [60, ...Array(9).fill(12), 20, 20], false)].slice(-2)).toEqual([0, 0]);
    // Ten ways to end among thirty steps are ends.
    expect([...overSteps([...names, ...Array.from({ length: 18 }, (_, at) => `Step ${at}`)], [...Array(10).fill(10), 4, 4, ...Array(18).fill(0)], [...Array(10).fill(12), 20, 20, ...Array(18).fill(90)], false)].slice(8, 12)).toEqual([1, 1, 0, 0]);
    markEnd("Station A");
    try { expect([...overSteps(names, [...Array(10).fill(10), 4, 4], [...Array(10).fill(12), 20, 20], false)].slice(-2)).toEqual([0, 0]); } finally { unmarkEnd("Station A"); }
    expect([...overSteps(["Asked", "Paid", "Sent"], [5, 0, 60], [100, 80, 60], false)]).toEqual([0, 0, 1]);
    expect([...overSteps(["Asked", "Paid", "Sent"], [5, 0, 60], [100, 80, 60], true)]).toEqual([1, 0, 1]);
  });
});

describe("round LM-C309: visits to a shop", () => {
  const PAGES = ["home", "search", "product_view", "add_to_cart", "cart", "purchase", "review_page"];
  const visits = (() => { const luck = dice(77); return Array.from({ length: 1200 }, (_, id) => {
    let at = START + 90 * luck() * DAY; const steps: Step[] = [], go = (step: number) => steps.push([step, at += (1 + 3 * luck()) * MINUTE]);
    go(0); if (luck() < 0.5) go(1);
    // Some look into their cart from last time before anything else, and put something into it then.
    const last = luck() < 0.12; if (last) go(4);
    go(2);
    if (last || luck() < 0.3) { go(3); if (last ? luck() < 0.2 : luck() < 0.8) { go(4); if (luck() < 0.5) { go(5); if (luck() < 0.5) go(6); else go(0); } } } else if (luck() < 0.4) go(1);
    return made(id, steps);
  }); })();
  const { data, told, lines } = findingsOf(PAGES, visits);

  it("says how many buy, before where the others leave", () => {
    const bought = visits.filter(({ events }) => events.some(({ activity }) => activity === 5)).length, line = lines.findIndex((text) => / of the cases come to “purchase”: /.test(text)), ends = lines.findIndex((text) => /end with “/.test(text));
    expect(lines[line]).toBe(`${Math.round(100 * bought / 1200)}% of the cases come to “purchase”: ${bought} of 1,200.`);
    expect(ends < 0 || line < ends).toBe(true);
  });
  it("leaves it to how the visits end where they end with it", () => {
    const over = visits.map((visit) => { const at = visit.events.findIndex(({ activity }) => activity === 5); return at < 0 ? visit : { ...visit, events: visit.events.slice(0, at + 1) }; });
    expect(has(findingsOf(PAGES, over).told, /of the cases come to “purchase”: /)).toEqual([]);
  });
  it("does not say that a cart looked at first leads to filling it", () => {
    expect(has(told, /with “cart” before “product_view” go on to “add_to_cart”/)).toEqual([]);
  });
  it("asks it of shops alone, and of steps that some come to", () => {
    const of = (names: readonly string[], paths: readonly (readonly [readonly number[], number])[], trace_count = paths.reduce((sum, [, count]) => sum + count, 0)) => shopGoal({ activities: names.map((name) => ({ name })), variants: paths.map(([activities, count]) => ({ activities, count })), trace_count });
    expect(shopGoal(data)?.step).toBe(5);
    expect(of(["Page View", "Search", "Cart", "Order Completed"], [[[0, 1], 80], [[0, 2, 3, 0], 20]])).toEqual({ step: 3, cases: 20, of: 100 });
    expect(of(["Page View", "Search", "Cart", "Order Completed"], [[[0, 1], 80], [[0, 2, 3, 0], 20]], 120)).toBeNull();
    expect(of(["Page View", "Search", "Cart", "Order Completed"], [[[0, 1], 10], [[0, 2, 3, 0], 90]])).toBeNull();
    expect(of(["Page View", "Search", "Cart", "Checkout completed", "Purchase"], [[[0, 1], 60], [[0, 2, 3, 0], 10], [[0, 2, 3, 4, 0], 30]])?.step).toBe(4);
    expect(of(["Order placed", "Picked", "Packed", "Sent"], [[[0, 1], 80], [[1, 2, 3], 80]])).toBeNull();
  });
});

describe("round LM-C309: an In short that is short", () => {
  const item = (at: SummaryItem["at"], text: string): SummaryItem => ({ at, text: [text] }), told = (blocks: ReturnType<typeof summaryBlocks>) => blocks.map((block) => block.kind === "list" ? block.items.map(plainText) : block.kind === "subheading" ? block.text : block.kind);
  const items = [item(null, "all cases"), ...Array.from({ length: 19 }, (_, at) => item({ view: "log", kind: "news" }, `finding ${at}`))];

  it("opens with what the Event log says and has the rest below", () => {
    const first = ["all cases", "finding 3", "finding 7"], rest = items.map(({ text }) => plainText(text)).filter((text) => !first.includes(text));
    // As the Event log words and orders them, which are lines of their own.
    expect(told(summaryBlocks(items, [item(items[8].at, "finding 7"), item(items[4].at, "finding 3")]))).toEqual([first, "Also found", rest]);
  });
  it("is one list up to sixteen lines, and where one would be left", () => {
    expect(told(summaryBlocks(items.slice(0, 16), []))).toHaveLength(1);
    expect(told(summaryBlocks(items.slice(0, 17), []))).toHaveLength(3);
    // Round SE: two or three that the Event log does not open with stand apart as well (four before).
    expect(told(summaryBlocks(items, items.slice(2)))).toHaveLength(1);
    expect(told(summaryBlocks(items, items.slice(3)))).toHaveLength(3);
  });
  it("keeps one list where little was found", () => {
    const calm = findingsOf(["Asked", "Done"], Array.from({ length: 60 }, (_, id) => made(id, [[0, START + id * DAY], [1, START + id * DAY + HOUR]]))).sections.find(({ id }) => id === "summary")!;
    expect(calm.blocks.map(({ kind }) => kind)).toEqual(["figures", "list"]);
  });
  it("says over 0, not of 0.01 or more", () => {
    expect(bandWords(joinedBandLabel("0.01 – 250", "1,000 or more"))).toBe("over 0");
    expect(joinedBandLabel("250 – 500", "1,000 or more")).toBe("250 or more");
    expect(joinedBandLabel("1,000.01 – 2,000", "3,000", undefined, true)).toBe("over 1,000");
  });
});
