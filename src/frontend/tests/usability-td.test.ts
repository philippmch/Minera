// Round TD: a service desk's export: counts of what was done again, tickets that close by themselves, what comes of a close code, who solves what is opened again.
import { beforeAll, describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { caseColumnSlices, kindColumns } from "../src/case-columns";
import { countsSteps } from "../src/done-flags";
import { casesOfLogSlices, type FlatCases } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { furthest } from "../src/numbers-by-value";
import { countedLog } from "../src/ocel-in-short";
import { inShort, type ReportFindings } from "../src/report";
import { reportFindingSlices, type ReportRequest } from "../src/report-findings";
import { wholly } from "../src/slices";
import { stepOutcomeSlices } from "../src/step-outcomes";
import type { Trace } from "../src/types";
import { firstDay, waitingPeriodSlices } from "../src/waiting-period";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2026, 0, 5, 9);
/** Numbers from 0 to 1 that look drawn, the same each time. */
const draws = (seed: number) => () => { seed = seed + 0x6d2b79f5 | 0; let x = Math.imul(seed ^ seed >>> 15, 1 | seed); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4_294_967_296; };
const NAMES = ["New", "In Progress", "Resolved", "Reopened", "Closed"];
type Count = "so far" | "in all" | "attempt";
/** Tickets, closed by themselves seven days after they were solved the last time: gray's come back far more often, and so do those with a workaround. */
function tickets({ size = 3000, count = "so far" as Count, gray = 0.34, workaround = 0.09, others = 0.09, seed = 5 } = {}): Trace[] {
  const draw = draws(seed), pick = <T,>(from: readonly T[]): T => from[Math.floor(draw() * from.length)];
  return Array.from({ length: size }, (_, id) => {
    const who = pick(["gray", "lopez", "rao", "chen", "weber", "moreau"]), around = draw() < 0.25, back = draw() < Math.max(who === "gray" ? gray : others, around ? workaround : others);
    const code = around ? "Workaround" : pick(["For good", "By caller"]), type = pick(["Network", "Mail", "Access"]), rows: [step: number, time: number, by: string][] = [];
    let time = START + Math.floor(draw() * 200) * DAY + draw() * 8 * HOUR;
    const step = (at: number, hours: number, by: string) => { rows.push([at, time += hours * HOUR, by]); };
    step(0, 0, "portal"); step(1, 1 + 5 * draw(), who); step(2, 3 + 30 * draw(), who);
    if (back) { step(3, 10 + 60 * draw(), "portal"); step(1, 1 + 5 * draw(), who); step(2, 3 + 20 * draw(), who); }
    step(4, 7 * 24, "system");
    let done = 0, solved = false;
    return { case_id: `T${id}`, attributes: {}, events: rows.map(([activity, at, resource]) => {
      if (activity === 3) done++;
      if (activity === 2) solved = true;
      return { activity, resource, timestamp: new Date(Math.round(at / 1000) * 1000).toISOString(), attributes: { Type: type, reopen_count: count === "so far" ? String(done) : count === "in all" ? String(Number(back)) : activity ? String(Math.max(1, done + Number(activity !== 3))) : "", ...(solved ? { close_code: code } : {}) } };
    }) } as unknown as Trace;
  });
}
const findings = (traces: Trace[]): ReportFindings => wholly(reportFindingSlices({ data: countedLog({ type: "tickets", names: NAMES, traces }), traces, working: { on: false, text: "" }, map: null, mapNote: null } as unknown as ReportRequest));
const tableOf = (traces: readonly Trace[], names = NAMES): FlatCases => wholly(casesOfLogSlices(traces, names));

describe("round TD: a column that counts how often a step was done", () => {
  it("is known by its numbers, so far in each row or in all", () => {
    expect((["so far", "in all"] as const).map((count) => countsSteps(tickets({ count }), "event", "reopen_count"))).toEqual([true, true]);
  });
  it("is none where all begin with one, where it goes its own way, or where it is called otherwise", () => {
    expect(countsSteps(tickets({ count: "attempt" }), "event", "reopen_count")).toBe(false);
    const other = tickets().map((trace, at) => ({ ...trace, events: trace.events.map((event) => ({ ...event, attributes: { ...event.attributes, reopen_count: String(at % 3) } })) })) as Trace[];
    expect(countsSteps(other, "event", "reopen_count")).toBe(false);
    expect(countsSteps(tickets(), "event", "close_code")).toBe(false);
  });
  it("is no kind of case, and no reason for anything", () => {
    const traces = tickets();
    expect(kindColumns(wholly(caseColumnSlices(traces)), []).map(({ label }) => label)).toEqual(expect.arrayContaining(["Type"]));
    expect(kindColumns(wholly(caseColumnSlices(traces)), []).map(({ label }) => label)).not.toContain("reopen_count");
    expect(attributeBreakdowns(traces).find(({ key }) => key === "reopen_count")?.restates).toBe("path");
  });
});

describe("round TD: tickets that close by themselves", () => {
  const days = (of: Record<number, number>) => { const counts = new Int32Array(401); for (const [day, count] of Object.entries(of)) counts[Number(day)] = count; return counts; };
  it("wait a whole number of weeks where the first step is done on any weekday", () => {
    const counts = days({ 7: 700 });
    expect([firstDay(counts, 700), firstDay(counts, 700, true)]).toEqual([0, 7]);
  });
  it("are counted from the last step before that, not from one that only some come to", () => {
    const traces = tickets({ others: 0.3, gray: 0.3, workaround: 0.3 }), table = tableOf(traces);
    expect(wholly(waitingPeriodSlices(table, UTC_CLOCK, (from, to) => (to - from) / 1000)).map(({ from, to, days: after }) => [table.names[from], table.names[to], after])).toEqual([["Resolved", "Closed", 7]]);
  });
  it("but no such wait is told of two steps of one weekday", () => {
    // Collected on a Monday, and brought back on the next one.
    const draw = draws(8), traces = Array.from({ length: 1500 }, (_, id) => {
      const first = START + 7 * DAY * Math.floor(draw() * 30);
      return { case_id: `W${id}`, attributes: {}, events: [[0, first - DAY * (1 + 4 * draw())], [1, first + draw() * HOUR], [2, first + 7 * DAY + draw() * HOUR]].map(([activity, at]) => ({ activity, timestamp: new Date(at).toISOString(), attributes: {} })) } as unknown as Trace;
    });
    expect(wholly(waitingPeriodSlices(tableOf(traces, ["Asked", "Collected", "Brought back"]), UTC_CLOCK, (from, to) => (to - from) / 1000)).filter(({ from }) => from === 1)).toEqual([]);
  });
});

describe("round TD: what comes of what a step came to", () => {
  const next = (traces: Trace[]) => wholly(stepOutcomeSlices(traces, { names: NAMES }, attributeBreakdowns(traces)));
  it("is told of the step it is given with", () => {
    expect(next(tickets({ gray: 0.07, others: 0.07, workaround: 0.25 }))).toEqual([expect.objectContaining({ next: true, step: 2, key: "close_code", value: "Reopened" })]);
  });
  it("and not where it makes no difference", () => { expect(next(tickets({ gray: 0.09 }))).toEqual([]); });
});

describe("round TD: whose tickets come back", { timeout: 120_000 }, () => {
  let shown: ReturnType<typeof inShort>["shown"] = [];
  beforeAll(() => { shown = inShort(findings(tickets({ size: 4000, gray: 0.23, others: 0.05, workaround: 0.05 }))).shown; });
  it("stands on the first page, before what merely takes longer", () => {
    const told = shown.filter(({ text }) => /^After “Resolved” by gray .*“Reopened” comes next more often than after the others/u.test(plainText(text)));
    expect(told.map(({ at }) => at)).toEqual([expect.objectContaining({ kind: "longer", most: true })]);
  });
});

describe("round TD: the value whose numbers lie furthest from the others'", () => {
  /** The same, a pass through all numbers for each of the values: how far each case is off the mean of its side. */
  function oneByOne(of: Int32Array, labels: string[], places: Float64Array, caseOf: Int32Array | null, errors: number, fewest: number): [value: number, gap: number][] {
    const rows = [...of.keys()].filter((at) => of[at] >= 0 && !Number.isNaN(places[at])), mean = (own: number[]) => own.reduce((sum, at) => sum + places[at], 0) / own.length, all = mean(rows), spread = rows.reduce((sum, at) => sum + (places[at] - all) ** 2, 0) / rows.length;
    return labels.flatMap((_, value): [number, number][] => {
      const own = rows.filter((at) => of[at] === value), rest = rows.filter((at) => of[at] !== value);
      if (own.length < fewest || rest.length < fewest) return [];
      const gap = mean(own) - mean(rest), off = new Map<number, number>(), add = (part: number[], sign: number) => { const middle = mean(part); for (const at of part) { const index = caseOf ? caseOf[at] : at; off.set(index, (off.get(index) ?? 0) + sign * (places[at] - middle) / part.length); } };
      if (Math.abs(gap) < 0.08) return [];
      add(own, 1); add(rest, -1);
      const variance = Math.max([...off.values()].reduce((sum, part) => sum + part * part, 0), spread * (1 / own.length + 1 / rest.length));
      return Math.abs(gap) >= errors * Math.sqrt(variance) ? [[value, gap]] : [];
    }).sort(([a], [b]) => a - b);
  }
  it("is the one of a pass for each value, by rows and by cases", () => {
    let told = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const draw = draws(seed), values = 2 + Math.floor(draw() * 5), labels = Array.from({ length: values }, (_, at) => `v${at}`), cases = 30 + Math.floor(draw() * 60), lean = labels.map(() => draw() * 0.8), of: number[] = [], places: number[] = [], caseOf: number[] = [], byCase = seed % 2 > 0;
      for (let index = 0; index < cases; index++) for (let row = 0, rows = byCase ? 1 + Math.floor(draw() * 4) : 1, own = draw() * 0.5; row < rows; row++) { const value = Math.floor(draw() * (values + 1)) - 1; of.push(value); places.push(draw() < 0.05 ? NaN : own + draw() * 0.5 + (value < 0 ? 0 : lean[value])); caseOf.push(index); }
      const sides = [Int32Array.from(of), Float64Array.from(places), byCase ? Int32Array.from(caseOf) : null] as const, expected = oneByOne(sides[0], labels, sides[1], sides[2], 2.5, 5);
      const found = furthest(sides[0], { column: "", kind: "value", labels, of: sides[0] } as never, sides[1], sides[2], 2.5, 5).map(({ value, gap }) => [value, gap]).sort(([a], [b]) => a - b);
      expect(found.map(([value]) => value)).toEqual(expected.map(([value]) => value));
      found.forEach(([, gap], at) => expect(gap).toBeCloseTo(expected[at][1], 9));
      told += found.length;
    }
    expect(told).toBeGreaterThan(50);
  });
});
