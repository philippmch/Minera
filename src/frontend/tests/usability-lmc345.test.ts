// Round LM-C345: two numbers that should be the same and are not: two columns held against each other, or a column at a step against an earlier one.
import { describe, expect, it } from "vitest";
import { plainText } from "../src/log-parts";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { logCasesSlices } from "../src/over-time";
import { inShort, reportSections, type ReportFindings } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { readingWaitCases, readingWaitSentence, readingWaitTable, withBesideWaits, type ReadingWait } from "../src/reading-waits";
import { wholly } from "../src/slices";
import { besideSlices, besideWords, type BesideWait } from "../src/two-numbers";
import type { MineraExport, Trace } from "../src/types";

const HOUR = 3_600_000, START = Date.UTC(2025, 0, 6, 8);
const draws = (seed: number) => () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const names = ["Ordered", "Delivered", "Billed", "Paid", "Blocked", "Called back"];
type Draw = () => number;
interface Way { /** What each step carries. */ cells: (step: number) => Record<string, string>; /** How often "Blocked" comes after "Billed". */ blocked: number; /** Hours from "Billed" to what comes next. */ wait?: number; /** And from "Ordered" to "Delivered". */ first?: number; /** "Called back" on the way between "Delivered" and "Billed". */ called?: boolean; }
/** Cases that go Ordered, Delivered, Billed, Paid. */
function log(way: (draw: Draw, id: number) => Way, size = 600, seed = 5): Trace[] {
  const draw = draws(seed);
  return Array.from({ length: size }, (_, id) => {
    const { cells, blocked, wait = 20, first = 20, called } = way(draw, id), steps = [0, 1, ...(called ? [5] : []), 2, ...(draw() < blocked ? [4] : []), 3];
    let time = START + id * 5 * HOUR;
    return { case_id: `C${id}`, attributes: {}, events: steps.map((activity, at) => ({ activity, timestamp: new Date(time += (steps[at - 1] === 2 ? wait : steps[at - 1] === 0 ? first : 20) * (0.6 + 0.8 * draw()) * HOUR).toISOString(), attributes: cells(activity) })) } as unknown as Trace;
  });
}
function findings(traces: readonly Trace[]): ReportFindings {
  const variants = new Map<string, number>();
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); variants.set(path, (variants.get(path) ?? 0) + 1); }
  const data = { dataset: "x.csv", trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0), edges: [], performance: { edges: [] }, resources: { resources: [] }, traces,
    activities: names.map((name, step) => ({ name, count: traces.length, start_count: step ? 0 : traces.length, end_count: step === 3 ? traces.length : 0, rework_cases: 0 })), variants: [...variants].sort((a, b) => b[1] - a[1]).map(([path, count]) => ({ count, activities: path.split(",").map(Number) })) } as unknown as MineraExport;
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never)) as ReportFindings;
}
const found = (traces: Trace[], columns = attributeBreakdowns(traces)) => wholly(besideSlices(traces, wholly(logCasesSlices(traces, names)), columns, (from, to) => (to - from) / 1000));
const short = (f: ReportFindings) => inShort(f).shown.map(({ text }) => plainText(text));
const report = (f: ReportFindings) => reportSections(f).flatMap(({ blocks }) => blocks).flatMap((block) => block.kind === "list" ? block.items.map((item) => typeof item === "string" ? item : plainText(item)) : []);
const amount = (draw: Draw) => Math.round(5 + 9000 * draw() ** 3);

/** An invoice above its order in one case of six. */
const billed = (blocked: (over: boolean) => number, wait?: (over: boolean) => number) => (draw: Draw): Way => {
  const order = amount(draw), over = draw() < 1 / 6, invoice = over ? Math.ceil(order * (1.02 + 0.4 * draw())) : draw() < 0.7 ? order : Math.floor(order * (0.8 + 0.2 * draw()));
  return { cells: (step) => ({ "Order value": String(order), ...(step >= 2 ? { "Invoice value": String(invoice) } : {}) }), blocked: blocked(over), wait: wait?.(over) };
};

describe("round LM-C345: two columns that should say the same", () => {
  it("are told of where one is above the other, with the cases it is about", () => {
    const f = findings(log(billed((over) => over ? 0.7 : 0.05))), lines = short(f).filter((line) => line.includes("Invoice value above"));
    expect(lines).toEqual([expect.stringMatching(/^(6|7)\d% of the cases with Invoice value above Order value go on to “Blocked”, [4-7]% of the others\.$/u)]);
    expect(report(f)).toContain(lines[0]);
    const item = inShort(f).shown.find(({ text }) => plainText(text) === lines[0])!, over = f.data.traces!.filter(({ events }) => Number(events.at(-1)!.attributes!["Invoice value"]) > Number(events.at(-1)!.attributes!["Order value"]));
    expect(item.cases?.count).toBe(over.length);
  });
  it("are told of from a part of the first number on", () => {
    const [reading, ...more] = found(log((draw) => { const asked = amount(draw), part = 0.3 + 0.7 * draw(), given = Math.round(asked * part * 100) / 100; return { cells: (step) => ({ Asked: String(asked), ...(step >= 2 ? { Granted: String(given) } : {}) }), blocked: part < 0.6 ? 0.45 : 0.04 }; })).readings;
    expect(more).toEqual([]);
    expect(reading.beside).toMatchObject({ key: "Granted", other: "Asked", by: "share", above: false });
    expect(reading.beside.limit).toBe(40);
  });
  it("are told of the side that goes wrong, held against what was planned", () => {
    const traces = log((draw) => { const plan = amount(draw) + 50, less = draw() < 0.3, actual = Math.round(plan * (less ? 0.7 + 0.25 * draw() : 1.02 + 0.2 * draw())); return { cells: () => ({ "Planned cost": String(plan), "Actual cost": String(actual) }), blocked: less ? 0.6 : 0.05 }; }), columns = attributeBreakdowns(traces);
    for (const order of [columns, [...columns].reverse()]) expect(found(traces, order).readings.map(({ beside }) => beside)).toEqual([{ key: "Actual cost", other: "Planned cost", by: "side", above: false, limit: 0 }]);
  });
  it("are told of where whole cases take longer, but not beside the further step that takes the time", () => {
    const both = (blocked: number) => found(log((draw) => { const order = amount(draw) + 50, over = draw() < 0.3; return { cells: () => ({ Order: String(order), Bill: String(over ? order + 20 : order) }), blocked: over ? blocked : 0.05, wait: over ? 300 : 20 }; }));
    expect(both(0.05)).toMatchObject({ readings: [], waits: [{ step: null, other: null, beside: { by: "side" } }] });
    const { readings, waits } = both(0.7);
    expect([readings.length, waits]).toEqual([1, []]);
  });
  it("are not told of where the others take nearly as long", () => {
    const half = (longer: number) => found(log((draw) => { const order = amount(draw), over = draw() < 0.5; return { cells: (step) => ({ Order: String(order), ...(step >= 2 ? { Bill: String(over ? order + 20 : order) } : {}) }), blocked: 0.05, wait: over ? longer : 20 }; }, 1500)).waits.length;
    expect([half(29), half(40)]).toEqual([0, 1]);
  });
  it("are told of at the step from which on it holds, where one of them grows", () => {
    const [reading] = found(log((draw) => { const budget = 20 * Math.ceil(8 * draw()), part = draw() < 0.25 ? 1.1 + 0.3 * draw() : 0.5 + 0.4 * draw(); return { cells: (step) => ({ "Budget hours": String(budget), "Hours booked": (budget * part * [0.1, 0.5, 1, 1.02, 1][step]).toFixed(1) }), blocked: part > 1 ? 0.6 : 0.05 }; })).readings;
    expect(reading.beside).toEqual({ key: "Hours booked", other: "Budget hours", at: 2, by: "side", above: true, limit: 0 });
    expect(besideWords(reading.beside, names).join("")).toBe("Hours booked above Budget hours at “Billed”");
  });
  it("are told of where it takes longer from there on, though no other step comes", () => {
    const f = findings(log(billed(() => 0.05, (over) => over ? 90 : 20)));
    expect(short(f)).toContainEqual(expect.stringMatching(/^From “Billed” with Invoice value above Order value to “Paid” it typically takes 3\.\d days, otherwise (19|2\d) hours\.$/u));
    expect(f.readings?.some(({ beside }) => beside)).toBeFalsy();
    expect([...readingWaitTable(f.readingWaits!, names).rows][0].slice(0, 3)).toEqual(["Invoice value above Order value", "Billed", "from there to “Paid”"]);
  });
  it("say nothing where neither goes with the other, one of them says it by itself, or a third column is what they lie apart", () => {
    expect(found(log((draw) => ({ cells: () => ({ Height: String(amount(draw)), Rent: String(amount(draw)) }), blocked: 0.2 }))).readings).toEqual([]);
    expect(found(log((draw) => { const [height, rent] = [amount(draw), amount(draw)]; return { cells: () => ({ Height: String(height), Rent: String(rent) }), blocked: height > rent ? 0.5 : 0.05 }; })).readings).toEqual([]);
    expect(found(log((draw) => { const order = amount(draw), bill = Math.round(order * (0.9 + 0.2 * draw())); return { cells: () => ({ Order: String(order), Bill: String(bill) }), blocked: bill > 2000 ? 0.6 : 0.05 }; })).readings).toEqual([]);
    const weighed = (net: boolean) => found(log((draw) => { const tare = 1000 + Math.round(4000 * draw()), gross = tare + Math.round(2500 * draw()); return { cells: () => ({ Gross: String(gross), Tare: String(tare), ...(net ? { Net: String(gross - tare) } : {}) }), blocked: gross - tare > 2000 ? 0.6 : 0.05 }; }, 900)).readings;
    expect(weighed(false)).toHaveLength(1);
    expect(weighed(true)).toEqual([]);
  });
  it("are counted in every case of a log too large to look through whole", () => {
    const traces = log(billed((over) => over ? 0.7 : 0.05), 12_000), [reading] = found(traces).readings, last = (index: number, key: string) => Number(traces[index].events.at(-1)!.attributes![key]);
    expect([...reading.ids]).toEqual([...traces.keys()].filter((index) => last(index, "Invoice value") > last(index, "Order value")));
    expect([reading.cases + reading.others, reading.held + reading.othersHeld]).toEqual([12_000, traces.filter(({ events }) => events.some(({ activity }) => activity === 4)).length]);
  });
  it("say nothing by luck", () => {
    for (let seed = 1; seed <= 25; seed++) { const { readings, waits } = found(log(billed(() => 0.15), 300, seed)); expect([readings, waits]).toEqual([[], []]); }
  });
});

describe("round LM-C345: a column at a step and at an earlier one", () => {
  const loaded = (blocked: (up: boolean) => number) => (draw: Draw): Way => {
    const goods = draw() < 0.5 ? -20 : 5, up = draw() < 0.15, at = [0, 0, up ? 5 + 3 * draw() : draw(), 0, 0].map((off) => (goods + off + draw() - 0.5).toFixed(1));
    return { cells: (step) => ({ Temp: at[step] }), blocked: blocked(up) };
  };
  it("is told of by how much it rose, between the nearest steps, in place of the number itself", () => {
    const f = findings(log(loaded((up) => up ? 0.6 : 0.04))), lines = short(f).filter((line) => line.includes("Temp"));
    expect(lines).toEqual([expect.stringMatching(/^\d\d% of the cases with Temp [2-5](\.\d+)? or more higher at “Billed” than at “Delivered” go on to “Blocked”, [2-6]% of the others\.$/u)]);
  });
  it("is told of a text that is another one, and not of one of its values beside it", () => {
    const f = findings(log((draw) => { const first = 2 + Math.floor(3 * draw()), up = first > 2 && draw() < 0.25; return { cells: (step) => ({ Priority: `P${step >= 2 && up ? first - 1 : first}` }), blocked: up ? 0.6 : 0.06 }; }, 900)), lines = [...short(f), ...report(f)].filter((line) => line.includes("Priority") && line.includes("Blocked"));
    expect(new Set(lines).size).toBe(1);
    expect(lines[0]).toMatch(/^\d\d% of the cases with another Priority at “Billed” than at “Delivered” go on to “Blocked”, [4-9]% of the others\.$/u);
  });
  it("leaves what one of its values waits for beside it", () => {
    const f = findings(log((draw) => { const first = 1 + Math.floor(3 * draw()), other = draw() < 0.25; return { cells: (step) => ({ Priority: `P${step >= 2 && other ? first % 3 + 1 : first}` }), blocked: 0.05, first: first === 1 ? 90 : 20, wait: other ? 90 : 20 }; }, 1200));
    expect(f.readingWaits!.map(({ beside }) => beside?.by)).toEqual(["changed"]);
    expect(report(f)).toContainEqual(expect.stringMatching(/Priority “P1”/u));
  });
  it("is not told where a step in between made it another one", () => {
    const passed = (through: boolean) => found(log((draw) => { const other = draw() < 0.25, queue = 1 + Math.floor(4 * draw()); return { cells: (step) => ({ Queue: `Q${step >= 2 && other ? queue + 1 : queue}` }), called: through && other, blocked: other ? 0.5 : 0.06 }; }, 900)).readings.map(({ beside }) => beside.by);
    expect(passed(false)).toEqual(["changed"]);
    expect(passed(true)).toEqual([]);
  });
  it("is not asked of hours that only add up on the way", () => {
    expect(found(log((draw) => { const own = 5 + 30 * draw(), much = draw() < 0.3; return { cells: (step) => ({ "Hours worked": (own + (step >= 2 && much ? 9 : 1) * step).toFixed(1) }), blocked: much ? 0.6 : 0.05 }; })).readings).toEqual([]);
  });
});

describe("round LM-C345: in words", () => {
  it("names the limit and the steps", () => {
    const words = (beside: object) => besideWords({ key: "Price", by: "share", above: true, limit: 15, ...beside } as never, names).join("");
    expect(words({ since: 0, at: 2 })).toBe("Price 15% or more higher at “Billed” than at “Ordered”");
    expect(words({ since: 0, at: 2, by: "side", above: false, limit: 0 })).toBe("a lower Price at “Billed” than at “Ordered”");
    expect(words({ other: "Quote", limit: 10.01 })).toBe("Price over 10% above Quote");
    expect(besideWords({ key: "Price", since: 0, at: 2, by: "amount", above: true, limit: 3 }, names, true).join("")).toBe("Price 3 or more higher than at “Ordered”");
  });
  it("tells of one wait once, and of whole cases", () => {
    const wait = { beside: { key: "Bill", other: "Order", by: "side", above: true, limit: 0 }, step: 2, other: 3, times: 50, median: 9, others: 90, othersMedian: 3, lost: 500, ids: new Int32Array(0) } as BesideWait, own = { key: "Gauge", from: 5, above: true, way: "after", step: 2, other: 3, times: 40, median: 8, others: 90, othersMedian: 3, lost: 100, ids: new Int32Array(0) } as ReadingWait;
    expect(withBesideWaits([own], [wait]).map(({ key }) => key)).toEqual(["Bill"]);
    expect(withBesideWaits([own], [{ ...wait, step: null, other: null }]).map(({ way }) => way)).toEqual(["whole", "after"]);
    const [whole] = withBesideWaits([], [{ ...wait, step: null, other: null }]);
    expect(plainText(readingWaitSentence(whole, names, (seconds) => `${seconds} s`))).toBe("Cases with Bill above Order typically take 9 s, otherwise 3 s.");
    expect(readingWaitCases(whole, names)).toBe("cases with Bill above Order");
    expect([...readingWaitTable([whole], names).rows][0].slice(0, 3)).toEqual(["Bill above Order", "", "the whole case"]);
    expect(withBesideWaits([own, { ...own, key: "Weight" }], []).map(({ key }) => key)).toEqual(["Gauge", "Weight"]);
  });
});
