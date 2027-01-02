// Round LM-C248: what one value of three takes, at which hours a step takes longer since then, whole words on the map, and a
// long map in lines that fit the window's width.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attributeBreakdowns, durationStandOuts, waitStandOuts } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { withHoursSlices } from "../src/change-hours";
import { shiftColumns } from "../src/csv-shifts-and-prospects";
import type { FlatCases } from "../src/flat-cases";
import { handsNextSentence, handsNextSlices } from "../src/hands-next";
import { computeLayout, ACROSS_GAP, nameLines } from "../src/layout";
import { UTC_CLOCK } from "../src/log-clock";
import { casePeriodSlices, plainText } from "../src/log-parts";
import { mapInDirection } from "../src/model-layouts";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";
import { timeChangeSlices, valueChangeSentence } from "../src/value-changes";

/** The same numbers on every run. */
function drawn(seed: number): () => number {
  return () => { seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff; return seed / 0x80000000; };
}
const MINUTE = 60_000, HOUR = 60 * MINUTE, START = Date.UTC(2025, 0, 6);
const iso = (at: number) => new Date(at).toISOString();
const spoken = (seconds: number) => `${Math.round(seconds / 60)} min`;

describe("round LM-C248: one value that takes longer than the others", () => {
  const NAMES = ["Seen", "Bed asked for", "Bed given", "Sent home"], WARDS = ["Medicine", "Surgery", "Cardiology"];
  /** Three of four patients go home; a little over half of the others are for Medicine. */
  const patients = (hours: Record<string, number>) => { const draw = drawn(3); return Array.from({ length: 2400 }, (_, index) => {
    const own = index >> 2, ward = index % 4 ? null : WARDS[own % 20 < 11 ? 0 : 1 + own % 2], at = START + index * HOUR, asked = at + (0.5 + draw()) * HOUR;
    const steps = ward ? [[0, at], [1, asked], [2, asked + hours[ward] * HOUR * (0.4 + 1.2 * draw())]] : [[0, at], [3, asked + 2 * draw() * HOUR]];
    return { case_id: `P${index}`, attributes: {}, events: steps.map(([activity, when]) => ({ activity, timestamp: iso(when), resource: null, attributes: ward ? { Ward: ward } : {} })) } as unknown as Trace;
  }); };
  const said = (traces: Trace[]) => { const columns = attributeBreakdowns(traces); return {
    waits: waitStandOuts(traces, columns, NAMES, 5).map(({ label, median, othersMedian }) => `${label} ${median > othersMedian ? "longer" : "shorter"}`),
    durations: durationStandOuts(traces, columns, NAMES, 5).map(({ label, median, othersMedian }) => `${label} ${median > othersMedian ? "longer" : "shorter"}`) }; };
  it("is told, though half the cases have it, instead of the others as quick", () => {
    expect(said(patients({ Medicine: 3.6, Surgery: 1, Cardiology: 1 }))).toEqual({ waits: [expect.stringMatching(/Medicine” longer$/)], durations: [expect.stringMatching(/Medicine” longer$/)] });
  });
  it("is not where it is the usual and one other is quick", () => {
    const { durations } = said(patients({ Medicine: 3.6, Surgery: 3.6, Cardiology: 1 }));
    expect(durations).toEqual([expect.stringMatching(/Cardiology” shorter$/)]);
  });
});

describe("round LM-C248: of two people the one after whom the rare thing comes", () => {
  const NAMES = ["Scan", "Report", "Scan again"], PEOPLE = ["CT-1", "CT-2", "Doctor"];
  it("is named, not the other after whom it comes less often", () => {
    const cases = Array.from({ length: 800 }, (_, index) => { const who = index % 2, again = who === 1 && index % 8 === 1; return [[0, who], [1, 2], ...(again ? [[2, 2]] : [])]; }), offsets = new Int32Array(cases.length + 1);
    cases.forEach((own, index) => { offsets[index + 1] = offsets[index] + own.length; });
    const table = { names: NAMES, offsets, steps: Int32Array.from(cases.flat().map(([step]) => step)), ends: Float64Array.from(cases.flat().keys()), ids: cases.map((_, index) => `c${index}`), people: { names: PEOPLE, of: Int32Array.from(cases.flat().map(([, who]) => who)) }, columns: [] } as unknown as FlatCases;
    const told = wholly(handsNextSlices(table, new Uint8Array(cases.length), new Set())).map((item) => plainText(handsNextSentence(item, PEOPLE, NAMES))).filter((text) => text.includes("Scan again"));
    expect(told).toHaveLength(1); expect(told[0]).toContain("more often"); expect(told[0]).toContain("CT-2 (25% of the cases)");
  });
});

describe("round LM-C248: at which hours a step takes longer since then", () => {
  const NAMES = ["Taken", "Analysed"];
  /** Samples around the clock for ten months; from the seventh on they take `night` minutes between 21:00 and 6:00 and `day` otherwise. */
  const samples = (night: number, day: number) => { const draw = drawn(7); return Array.from({ length: 3000 }, (_, index) => {
    const at = START + index * 2.3 * HOUR, hour = new Date(at).getUTCHours(), since = index >= 1800, minutes = (since ? hour >= 21 || hour < 6 ? night : day : 45) * (0.8 + 0.4 * draw());
    return { case_id: `S${index}`, attributes: {}, events: [{ activity: 0, timestamp: iso(at), resource: null, attributes: {} }, { activity: 1, timestamp: iso(at + minutes * MINUTE), resource: null, attributes: {} }] } as unknown as Trace;
  }); };
  const changed = (traces: Trace[]) => { const cases = wholly(logCasesSlices(traces, NAMES)), when = wholly(casePeriodSlices(cases.table, UTC_CLOCK, calendarSeconds))!;
    return wholly(withHoursSlices(wholly(timeChangeSlices(cases, [], when, calendarSeconds)), cases.table, when, UTC_CLOCK, calendarSeconds)); };
  it("are told with what it takes then and at other times", () => {
    const [change, ...others] = changed(samples(120, 45)); expect(others).toEqual([]);
    expect(change.hours?.window).toEqual({ unit: "hour", from: 21, length: 9 });
    expect(plainText(valueChangeSentence(change, NAMES, spoken))).toMatch(/typically spend 1[12]\d min .*between 21:00 and 6:00, 4[3-7] min before\. At other times it is 4[3-7] min/);
  });
  it("are left out where it takes longer around the clock", () => {
    const [change] = changed(samples(120, 120)); expect(change).toBeDefined(); expect(change.hours).toBeUndefined();
    expect(plainText(valueChangeSentence(change, NAMES, spoken))).not.toContain("At other times");
  });
});

describe("round LM-C248: the map", () => {
  const STEPS = ["Application received", "Completeness check", "Neighbours notified", "Zoning review", "Structural review", "Fire safety review", "Fee paid", "Decision drafted", "Permit granted", "Inspection booked", "File closed"];
  const permits = { dataset: "t", trace_count: 100, event_count: 1100, activities: STEPS.map((name, id) => ({ name, count: 100, start_count: id ? 0 : 100, end_count: id === STEPS.length - 1 ? 100 : 0 })), edges: STEPS.slice(1).map((_, source) => ({ source, target: source + 1, count: 100 })), variants: [{ count: 100, activities: STEPS.map((_, id) => id) }] } as unknown as MineraExport;
  beforeEach(() => { const context = { font: "", measureText: (text: string) => ({ width: text.length * 7 }) }; vi.stubGlobal("document", { createElement: () => ({ getContext: () => context }) }); });
  afterEach(() => { vi.unstubAllGlobals(); });
  const width = (text: string) => text.length * 7;
  it("parts no word that fits a line", () => {
    for (const name of [...STEPS, "Vollständigkeitsprüfung abgeschlossen", "Neighbourhood notified"]) expect(nameLines(name, width, 104).join(" "), name).toBe(name);
    expect(nameLines("Completeness check", width, 104)).toEqual(["Completeness", "check"]);
    expect(nameLines("A".repeat(50), width, 104).length).toBeGreaterThan(1);
  });
  it("goes on in lines that fit the width where it cannot be read whole", () => {
    const straight = computeLayout(permits, undefined, ACROSS_GAP, true), map = mapInDirection(permits, undefined, 700, 260);
    expect(straight.fit.w).toBeGreaterThan(1200); expect(map.folded).toBe(true); expect(map.nodes).toHaveLength(STEPS.length); expect(map.fit.w).toBeLessThan(straight.fit.w * 0.7);
  });
});

describe("round LM-C248: the column picker", () => {
  const two = (value: number) => String(value).padStart(2, "0");
  const NAMES = ["Timesheet ID", "Employee", "Area", "Shift Start", "Shift End", "Total Hours", "Event", "Event Time"], STAGES = ["Clocked in", "Clocked out", "Submitted", "Approved"];
  const PEOPLE = ["Ann", "Bob", "Cem", "Dora", "Eve"], AREAS = ["Kitchen", "Bar", "Floor"];
  const shift = (of: number) => [`T-${900 + of}`, PEOPLE[of % 5], AREAS[of % 3], `2025-03-${two(1 + of % 28)} 08:${two(of % 60)}`, `2025-03-${two(1 + of % 28)} 16:${two(of * 7 % 60)}`, "8.00"];
  it("follows timesheets whose shift is said again on every row, not the people", () => {
    const history = Array.from({ length: 480 }, (_, row) => { const of = Math.floor(row / 4); return [...shift(of), STAGES[row % 4], `2025-03-${two(1 + of % 28)} ${two(8 + row % 4 * 4)}:${two(of % 60)}`]; });
    expect(shiftColumns(NAMES, history)).toBeNull();
  });
  it("knows shifts from nine to five by their days, where those have a column of their own", () => {
    const rows = Array.from({ length: 100 }, (_, row) => [PEOPLE[row % 5], AREAS[row % 3], `2025-03-${two(1 + Math.floor(row / 5))}`, "09:00", "17:00", "8.00"]);
    expect(shiftColumns(["Employee", "Area", "Date", "Start Time", "End Time", "Total Hours"], rows)).toEqual({ employee: "Employee", worked: "Area" });
  });
  it("still takes a list of shifts by whose they are", () => {
    expect(shiftColumns(NAMES.slice(0, 6), Array.from({ length: 120 }, (_, row) => shift(row)))).toEqual({ employee: "Employee", worked: "Area" });
  });
});
