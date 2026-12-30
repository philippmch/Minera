// Round QH: a month in which more was done is told of the lot whose cases did it; a few more of one kind of cases come last; a status that comes with a later step is not there yet.
import { describe, expect, it } from "vitest";
import { BEFORE, SINCE, statusAsSoonSlices } from "../src/as-soon";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import type { FlatCases } from "../src/flat-cases";
import { changesInBrief, logChangeSlices, passedShares, passedSpells } from "../src/log-changes";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

const dealer = (seed: number) => () => { seed += 0x6D2B79F5; let t = Math.imul(seed ^ seed >>> 15, seed | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const HOUR = 3_600_000, DAY = 24 * HOUR, NAMES = ["Placed", "Burn-in", "Tested", "Packed"], B = Date.UTC(2024, 6, 1, 8);
interface Board { Part: string; Lot: string; Weather: string; again: boolean }
/** Twelve boards a day for sixteen months; `board`: what each is, by its month and what chance says. */
const made = (seed: number, board: (month: string, next: () => number) => Board): Trace[] => {
  const next = dealer(seed * 104729), traces: Trace[] = [];
  for (let day = 0; day < 488; day++) for (let n = 0; n < 12; n++) {
    let at = B + day * DAY + n * HOUR / 2;
    const { again, ...attributes } = board(new Date(at).toISOString().slice(0, 7), next), steps = [0, 1, ...(again ? [1] : []), 2, 3];
    traces.push({ case_id: `B-${traces.length}`, attributes, events: steps.map((activity, place) => ({ activity, timestamp: new Date(at += place ? (2 + 8 * next()) * HOUR : 0).toISOString(), resource: "", attributes: {} })) } as unknown as Trace);
  }
  return traces;
};
const changesOf = (traces: Trace[]) => {
  const cases = wholly(logCasesSlices(traces, NAMES)), periods = wholly(periodOverviewSlices(cases, UTC_CLOCK, calendarSeconds)), changes = wholly(logChangeSlices(traces, cases, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], null, periods));
  return { spells: [...passedSpells(changes, NAMES, longDuration), ...passedShares(changes, NAMES, longDuration)], brief: changesInBrief(periods, changes, NAMES, longDuration) };
};
const shortOf = (traces: Trace[]) => {
  const paths = new Map<string, number>(), counts = NAMES.map(() => 0);
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); paths.set(path, (paths.get(path) ?? 0) + 1); for (const { activity } of events) counts[activity]++; }
  const data = {
    dataset: "boards.csv", trace_count: traces.length, event_count: counts.reduce((sum, count) => sum + count, 0), activities: NAMES.map((name, at) => ({ name, count: counts[at], start_count: at ? 0 : traces.length, end_count: at === 3 ? traces.length : 0 })), edges: [],
    variants: [...paths].map(([path, count]) => ({ activities: path.split(",").map(Number), count })), resources: { resources: [] }, traces,
  } as unknown as MineraExport;
  return inShort(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null }))).shown.map(({ text }) => plainText(text));
};
const part = (next: () => number) => `P${Math.floor(next() * 4)}`, lots = (next: () => number) => `L${10 + Math.floor(next() * 12)}`, weather = (next: () => number) => next() < 0.7 ? "dry" : "wet";
/** Lot L99 is used up in April 2025, a few of it at any time; two in three of it are burned in again, 4% of the others. */
const badLot = (month: string, next: () => number): Board => { const Lot = next() < (month === "2025-04" ? 0.45 : 0.01) ? "L99" : lots(next); return { Part: part(next), Lot, Weather: weather(next), again: next() < (Lot === "L99" ? 0.66 : 0.04) }; };

describe("round QH: a month in which more was done", () => {
  it("names the lot whose cases did it, once", () => {
    for (const seed of [1, 2, 3]) {
      const { spells } = changesOf(made(seed, badLot)), told = spells.filter(({ text }) => plainText(text).includes("“Burn-in” more than once"));
      expect(told, String(seed)).toHaveLength(1);
      expect(plainText(told[0].text), String(seed)).toMatch(/^\d\d% of the cases started in Apr 2025 did “Burn-in” more than once, \d% of those before and after\..* That comes from the cases with Lot “L99”: \d\d% of them did, \d% of the others then\.$/);
      expect(told[0].because).toBe("cases with Lot “L99”");
    }
  });

  it("is not what In short says of it, where a line says what the lot does", () => {
    const told = shortOf(made(1, badLot));
    expect(told.some((line) => line.includes("Lot “L99”"))).toBe(true);
    const month = told.findIndex((line) => line.includes("started in Apr 2025 did “Burn-in”")), lot = told.findIndex((line) => line.includes("Lot “L99”") && !line.includes("Apr 2025"));
    expect(lot).toBeGreaterThanOrEqual(0);
    expect(month === -1 || month > lot).toBe(true);
  });

  it("is told of the month where all lots do it, or one does it only then", () => {
    const all = changesOf(made(4, (month, next) => ({ Part: part(next), Lot: lots(next), Weather: weather(next), again: next() < (month === "2025-04" ? 0.35 : 0.04) }))).spells;
    expect(all.map(({ text }) => plainText(text)).some((text) => /^3\d% of the cases started in Apr 2025 did “Burn-in” more than once/.test(text))).toBe(true);
    const then = changesOf(made(5, (month, next) => { const Lot = `L${Math.floor(next() * 3)}`; return { Part: part(next), Lot, Weather: weather(next), again: next() < (month === "2025-04" && Lot === "L1" ? 0.8 : 0.04) }; })).spells;
    expect(then.length).toBeGreaterThan(0);
    for (const { because } of [...all, ...then]) expect(because).toBeUndefined();
  });

  it("does not name a column that only says that it was done", () => {
    const { spells } = changesOf(made(6, (month, next) => { const again = next() < (month === "2025-04" ? 0.35 : 0.04); return { Part: part(next), Lot: again ? "extra" : lots(next), Weather: weather(next), again }; }));
    expect(spells.length).toBeGreaterThan(0);
    for (const { because } of spells) expect(because).toBeUndefined();
  });

  it("tells a few more of one kind of cases last", () => {
    const some = (more: number) => changesOf(made(7, (month, next) => ({ Part: part(next), Lot: lots(next), Weather: next() < (month >= "2025-02" && month < "2025-05" ? 0.8 + more : 0.8) ? "dry" : "wet", again: next() < 0.04 }))).brief.filter(({ text }) => plainText(text).includes("Weather"));
    expect(some(0.08).map(({ slight }) => slight)).toEqual([true]);
    expect(some(0.15).map(({ slight }) => slight)).toEqual([undefined]);
  });
});

describe("round QH: a status read as soon", () => {
  /** Filed, reviewed, and done with the last step; the first `early` cases of before are cut back to "Filed". */
  const table = (steps: number[][]): FlatCases => { const offsets = new Int32Array(steps.length + 1); steps.forEach((own, at) => { offsets[at + 1] = offsets[at] + own.length; }); return { names: ["Filed", "Reviewed", "Completed"], ids: steps.map((_, at) => `P${at}`), offsets, steps: Int32Array.from(steps.flat()), ends: new Float64Array(offsets[steps.length]) } as unknown as FlatCases; };
  const side = (index: number) => index < 40 ? BEFORE : SINCE, cut = Uint8Array.from({ length: 60 }, (_, index) => Number(index < 15));

  it("is not there yet where it comes with a later step and no earlier case stayed at that one", () => {
    const whole = table(Array.from({ length: 60 }, () => [0, 1, 2])), short = table(Array.from({ length: 60 }, (_, index) => index < 15 ? [0] : [0, 1, 2]));
    expect(Array.from(wholly(statusAsSoonSlices(new Uint8Array(60).fill(1), whole, { table: short, cut }, side))).map(Number)).toEqual(Array.from({ length: 60 }, (_, index) => index < 15 ? 0 : 1));
  });

  it("stays as it is where it comes with no step, and is that of the cases that stayed there where there are some", () => {
    // Every other case has it, whatever it did: "done" is no step of it.
    const has = Uint8Array.from({ length: 60 }, (_, index) => index % 2), steps = Array.from({ length: 60 }, (_, index) => index % 4 < 2 ? [0, 1] : [0, 1, 2]), short = table(steps.map((own, index) => index < 15 ? [0] : own));
    expect(Array.from(wholly(statusAsSoonSlices(has, table(steps), { table: short, cut }, side)))).toEqual(Array.from(has));
    // Twenty stand at "Filed" for good, a quarter of them with the status.
    const stay = Array.from({ length: 60 }, (_, index) => index >= 20 && index < 40 ? [0] : [0, 1, 2]), held = Uint8Array.from({ length: 60 }, (_, index) => Number(index < 20 || index >= 35));
    const would = wholly(statusAsSoonSlices(held, table(stay), { table: table(stay.map((own, index) => index < 15 ? [0] : own)), cut }, side));
    expect(Array.from(would.slice(0, 16))).toEqual([...new Array(15).fill(0.25), 1]);
  });
});
