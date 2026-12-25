// Round LM-C169: the one tool behind a detour, an amount from which bills wait longer, and a page on people where each has their own cases.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, type AttributeBreakdown } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { causeSentence, combinedCauseSlices, combinedHead, withoutSentOn, type CombinedCause } from "../src/combined-causes";
import { fromTheNumber } from "../src/limit-sides";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { endsText, oneOwnerLog, ownerCaseSlices, ownerEndSlices } from "../src/owner-cases";
import { wholly } from "../src/slices";
import { resourceTable } from "../src/stat-tables";
import { longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

const HOUR = 3_600_000, DAY = 24 * HOUR;
const randomly = (seed: number) => () => { let t = seed += 0x6D2B79F5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };

const LAB = ["Received", "Measured", "Repeat ordered", "Released"];
/** 1,200 samples of a laboratory: each measurement on one of three instruments, `again` says how often one with it is done again. */
function samples(again: (instrument: string, matrix: string) => number, instruments: (matrix: string) => readonly string[] = () => ["LC-1", "LC-2", "LC-3"], seed = 5): Trace[] {
  const next = randomly(seed), pick = <T,>(from: readonly T[]) => from[Math.floor(next() * from.length)];
  return Array.from({ length: 1200 }, (_, index) => {
    let at = Date.UTC(2026, 0, 1) + index * 3 * HOUR;
    const matrix = pick(["Soil", "Water", "Food"]), events: object[] = [], add = (activity: number, hours: number, own = {}) => { at += -Math.log(1 - next()) * hours * HOUR; events.push({ activity, timestamp: new Date(at).toISOString(), attributes: { ...own } }); };
    add(0, 1);
    for (let turn = 0; turn < 3; turn++) { const instrument = pick(instruments(matrix)); add(1, 24, { Instrument: instrument }); if (next() >= again(instrument, matrix)) break; add(2, 6); }
    add(3, 24);
    return { case_id: `S${index}`, attributes: { Matrix: matrix }, events };
  }) as unknown as Trace[];
}
const causes = (traces: Trace[]) => wholly(combinedCauseSlices(traces, wholly(logCasesSlices(traces, LAB)), attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds));
const said = (found: readonly CombinedCause[]) => found.map((item) => plainText(causeSentence(item, LAB, longDuration)));

describe("round LM-C169: what a step was done with", () => {
  const alone = causes(samples((instrument) => instrument === "LC-2" ? 0.35 : 0.05));
  it("names the one instrument whose samples are measured again", () => {
    expect(said(alone).filter((line) => /^\d+% of the cases with Instrument “LC-2” on “Measured” go through “Repeat ordered”, \d+% of the others\.$/.test(line))).toHaveLength(1);
    expect(combinedHead(alone)).toBe("Where a step is done with one thing");
  });
  it("names it with the kind of sample where it is only that one, and once", () => {
    const lines = said(causes(samples((instrument, matrix) => instrument === "LC-2" && matrix === "Soil" ? 0.45 : 0.05)));
    expect(lines.filter((line) => line.includes("LC-2"))).toHaveLength(1);
    expect(lines.find((line) => line.includes("LC-2"))).toMatch(/Soil.*LC-2|LC-2.*Soil/);
  });
  it("says nothing of an instrument where all are alike, nor of one that only gets the kind that is done again", () => {
    expect(said(causes(samples(() => 0.12)))).toEqual([]);
    const lines = said(causes(samples((_, matrix) => matrix === "Soil" ? 0.4 : 0.05, (matrix) => matrix === "Soil" ? ["LC-2", "LC-2", "LC-2", "LC-1"] : ["LC-1", "LC-2", "LC-3"])));
    expect(lines.filter((line) => line.includes("LC-2") && !line.includes("Soil"))).toEqual([]);
  });
  it("leaves out the shorter wait after it, which is only the order to repeat", () => {
    const wait = { label: "Instrument “LC-2” on “Measured”", direction: "after" as const, neighbour: null }, other = { ...wait, label: "Instrument “LC-1” on “Measured”" }, before = { ...wait, direction: "before" as const };
    expect(withoutSentOn([wait, other, before], alone, LAB)).toEqual([other, before]);
    expect(withoutSentOn([wait], [], LAB)).toEqual([wait]);
  });
});

describe("round LM-C169: a number that parts the times", () => {
  const band = (min: number, max: number) => ({ label: `${min} – ${max}`, value: `${min}..${max}`, band: { min, max }, cases: 100, events: 100, median: null, mean: null });
  // Bills up to 19,999 wait 9 days, those from 20,000 on 18; the range found is the one that chance made the quickest.
  const entry = { key: "Fee", level: "case", jump: 20_000, values: [band(2_000, 9_999), band(10_000, 19_999), band(20_000, 49_999), band(50_000, 90_000)] } as unknown as AttributeBreakdown;
  const days = [9, 8.5, 18, 18], timesOf = (_: unknown, rows: readonly number[]) => Float64Array.from(rows.flatMap((at) => Array<number>(100).fill(days[at] * DAY / 1000)));
  const found = { key: "Fee", level: "case" as const, label: "Fee in 10,000 – 19,999", value: "x", row: entry.values[1], cases: 100, median: 8.5 * DAY / 1000, others: 300, othersMedian: 18 * DAY / 1000 };
  const told = (longer: number) => fromTheNumber([found], [entry], timesOf, (times) => ({ cases: times.length, median: longer * DAY / 1000, others: 200, othersMedian: 9 * DAY / 1000 }));
  it("is told from that number on, not as one range of the quicker side", () => {
    const [item, ...more] = told(18);
    expect(more).toEqual([]);
    expect(item.label).toContain("20,000 or more");
    expect([item.cases, item.others, item.row.band]).toEqual([200, 200, { min: 20_000, max: 90_000, from: 20_000 }]);
  });
  it("is not where that side says much less than the range does, or the column has no such number", () => {
    expect(told(11)).toEqual([found]);
    expect(fromTheNumber([found], [{ ...entry, jump: undefined }], timesOf, () => null)).toEqual([found]);
  });
});

describe("round LM-C169: people who have their own cases", () => {
  const STEPS = ["Application", "Offer", "Paid out", "Declined"], OWNERS = ["Kern", "Lang", "Pohl", "Voss"], next = randomly(8);
  const traces = Array.from({ length: 800 }, (_, index) => {
    const owner = OWNERS[index % 4], declined = next() < (owner === "Voss" ? 0.4 : 0.12), slow = owner === "Kern" ? 2 : 1;
    let at = Date.UTC(2026, 0, 1) + index * 6 * HOUR;
    return { case_id: `L${index}`, attributes: {}, events: [0, 1, declined ? 3 : 2].map((activity) => { at += slow * (3 + 4 * next()) * DAY; return { activity, timestamp: new Date(at).toISOString(), resource: owner, attributes: {} }; }) };
  }) as unknown as Trace[];
  const owned = wholly(ownerCaseSlices({ traces, activities: STEPS }, longDuration));
  const network = (handovers: [number, number][]) => ({ total_handovers: handovers.length, resources: OWNERS.map((name) => ({ name, event_count: 600 })), handovers: handovers.map(([source, target]) => ({ source, target, count: 1 })) }) as unknown as MineraExport["resources"];
  it("are known by work that is only ever passed to oneself", () => {
    expect(oneOwnerLog(network([[0, 0], [1, 1]]))).toBe(true);
    expect(oneOwnerLog(network([[0, 0], [1, 2]]))).toBe(false);
    expect(oneOwnerLog(network([]))).toBe(false);
    expect(oneOwnerLog(null)).toBe(false);
  });
  it("are told by whose cases are declined and whose take longer", () => {
    const lines = owned.lines.map(plainText);
    expect(lines.some((line) => /^\d+% of the cases of Voss .*“Declined”, \d+% of the others/.test(line))).toBe(true);
    expect(lines.some((line) => /^The cases of Kern typically take .*, the others .*\.$/.test(line))).toBe(true);
    expect(lines.join("\n")).not.toMatch(/\.\.|Lang|Pohl/);
  });
  it("each show how their cases end, in the table and the workbook", () => {
    const voss = owned.ends!.get("Voss")!;
    expect(endsText(voss, STEPS)).toMatch(/^Paid out \d+% · Declined \d+%$/);
    expect(voss.last.reduce((sum, { cases }) => sum + cases, 0)).toBe(voss.over);
    const table = resourceTable({ resources: network([[0, 0]]), activities: STEPS.map((name) => ({ name })) } as unknown as MineraExport, new Map(), null, owned.ends), at = table.columns.findIndex(({ header }) => header === "How their cases end");
    expect(at).toBeGreaterThan(0);
    expect([...table.rows].every((row) => row.length === table.columns.length && /Paid out/.test(String(row[at])))).toBe(true);
  });
  it("show their main steps instead where every case ends alike", () => {
    const alike = traces.map((trace) => ({ ...trace, events: trace.events.map((event, at) => at === 2 ? { ...event, activity: 2 } : event) })) as Trace[];
    expect(wholly(ownerEndSlices({ traces: alike, activities: STEPS })).ends).toBeNull();
  });
});
