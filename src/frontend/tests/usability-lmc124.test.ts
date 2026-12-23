// Round LM-C124: the steps on the way that go with how the cases end.
import { describe, expect, it } from "vitest";
import { attributeBreakdownSlices } from "../src/attribute-breakdown";
import { endGrouping, type Grouping } from "../src/case-groups";
import { laterCaseSlices } from "../src/case-target";
import { endStepSlices } from "../src/end-steps";
import { besideValue, endBoardSentences, endBoardSlices, endBoardTables } from "../src/how-they-end";
import { logChangeSlices, shareChanges, wholeChangeSentence } from "../src/log-changes";
import { UTC_CLOCK } from "../src/log-clock";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { shareChangeSentence } from "../src/share-changes";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

const DAY = 86_400_000;
const words = (line: readonly (string | { b: string })[]) => line.map((run) => typeof run === "string" ? run : run.b).join("");
/** Cases of these steps, one every six hours. */
const flat = (names: readonly string[], steps: (at: number) => readonly number[], count = 1000) => wholly(logCasesSlices(Array.from({ length: count }, (_, at) => ({
  case_id: `C-${at}`, attributes: {}, events: steps(at).map((activity, step) => ({ activity, timestamp: new Date(Date.UTC(2025, 0, 1) + (at / 4 + step * (1 + at % 7 / 5)) * DAY).toISOString() })),
}) as unknown as Trace), names)).table;
const byStep: Grouping = { id: "step", label: "The steps they take", column: false, groups: [] };
const board = (table: ReturnType<typeof flat>, groupings: readonly Grouping[] = [byStep]) => wholly(endBoardSlices(table, new Uint8Array(table.ids.length), endGrouping(table, new Uint8Array(table.ids.length))!, groupings, UTC_CLOCK, calendarSeconds));
const told = (table: ReturnType<typeof flat>) => endBoardSentences(board(table), table.names).map(words).slice(1);

describe("the steps that go with how the cases end", () => {
  const names = ["New", "Rejected", "Scheduled", "Rescheduled", "Cancelled", "Implement", "Closed"];
  // A tenth is rejected. Of the rest a fifth is put off, and four in ten of those are cancelled, of the others one in twenty.
  const change = (at: number) => at % 10 === 0 ? [0, 1] : at % 5 === 1 ? [0, 2, 3, ...at % 25 < 11 ? [4] : [5, 6]] : [0, 2, ...at % 20 === 7 ? [4] : [5, 6]];
  it("says how those that went through it end, beside those that came as far and went on without it", () => {
    const lines = told(flat(names, change));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^\d\d% of the cases going through “Rescheduled” end with “Cancelled”, \d% of those that go on without it\.$/);
  });
  it("holds it against the cases that came to the step before it only", () => {
    const table = flat(names, change), over = endGrouping(table, new Uint8Array(1000))!, of = new Int16Array(1000);
    of.forEach((_, index) => over.placesOf!(index, (place) => { of[index] = place; }));
    const step = wholly(endStepSlices(table, of, over.groups.length, 20)).find((item) => table.names[item.step] === "Rescheduled")!;
    expect(step.cases.map((counts) => counts.reduce((sum, own) => sum + own, 0))).toEqual([700, 200]);
    // The rejected one, one that was put off, and one that was not.
    expect([0, 1, 2].map(step.side)).toEqual([-1, 1, 0]);
  });
  it("says nothing of the steps every case takes on its way to an end", () => {
    expect(told(flat(names, (at) => at % 10 === 0 ? [0, 1] : at % 10 < 3 ? [0, 2, 4] : [0, 2, 5, 6]))).toEqual([]);
  });
  it("says nothing where the cases without the step are of another kind", () => {
    // Paid in advance: no credit check, and another last step.
    const orders = ["Order", "Paid in advance", "Credit check", "Shipped", "Done", "Paid", "Cancelled"];
    expect(told(flat(orders, (at) => at % 4 === 0 ? [0, 1, 3, 4] : at % 4 === 1 ? [0, 2, 3, 5] : at % 10 === 3 ? [0, 6] : [0, 3, 5])).filter((line) => line.includes("Credit check"))).toEqual([]);
  });
  it("tells of a step done more than once", () => {
    const review = ["Handed in", "Review", "Changes asked for", "Accepted", "Withdrawn"];
    const value = board(flat(review, (at) => at % 4 === 0 ? [0, 1, 2, 1, at % 12 === 0 ? 4 : 3] : [0, 1, at % 20 === 3 ? 4 : 3]));
    const again = value.values.find(({ way, name }) => way === "again" && name === "Review")!;
    expect([again.id, again.over, again.others.over, besideValue(again)]).toEqual(["again:Review", 250, 750, "those that do it once"]);
    expect([...endBoardTables(value).find(({ name }) => name === "Which cases end how")!.rows].map((row) => [...row].join(" ")).join(" ")).toContain("Withdrawn: more often than those that do it once");
  });
  it("leaves steps alone where they cannot be compared by", () => {
    expect(board(flat(names, change), []).values).toEqual([]);
  });
});

describe("cases that may go on long after they seem to be over", () => {
  /** Twelve a day for a year; each step with the days since the one before, and what lies after the log's end left out. */
  const LAST = Date.UTC(2025, 11, 14);
  const log = (steps: (at: number) => readonly (readonly [step: number, days: number])[], count = 4000) => Array.from({ length: count }, (_, at) => {
    let time = LAST - (count - at) / 12 * DAY;
    return { case_id: `C-${at}`, attributes: {}, events: steps(at).flatMap(([activity, days]) => (time += days * DAY) < LAST ? [{ activity, timestamp: new Date(time).toISOString() }] : []) };
  }).filter(({ events }) => events.length > 0) as unknown as Trace[];
  const changes = (traces: readonly Trace[], names: readonly string[]) => {
    const cases = wholly(logCasesSlices(traces, names)), measure = calendarSeconds;
    const breakdown = wholly(attributeBreakdownSlices(traces, { measure })), periods = wholly(periodOverviewSlices(cases, UTC_CLOCK, measure));
    const found = wholly(logChangeSlices(traces, cases, breakdown, UTC_CLOCK, measure, [], [], null, periods)), whole = wholeChangeSentence(periods, found, names, longDuration);
    return { periods, lines: [...whole ? [words(whole)] : [], ...shareChanges(found).map((change) => words(shareChangeSentence(change, names, longDuration)))] };
  };
  const pick = (at: number, of: number) => { const value = Math.sin(at * 12.9898) * 43758.5453; return (value - Math.floor(value)) * of; };

  // Three in ten have a service visit 70 to 130 days after the end; nothing changes all year.
  const installed = ["Ordered", "Installed", "Handed over", "Service visit"];
  const visits = log((at) => [[0, 0], [1, 5 + pick(at, 4)], [2, 3 + pick(at + 5, 3)], ...pick(at + 77, 1) < 0.3 ? [[3, 70 + pick(at + 31, 60)] as const] : []]);
  it("knows how likely a case goes on after all", () => {
    const { table } = wholly(logCasesSlices(visits, installed)), later = wholly(laterCaseSlices(table, LAST));
    const stopped = visits.map(({ events }, index) => ({ index, days: (LAST - Date.parse(String(events[events.length - 1].timestamp))) / DAY, last: Number(events[events.length - 1].activity) })).filter(({ last }) => last === 2);
    const mean = (from: number, to: number) => { const own = stopped.filter(({ days }) => days >= from && days < to); return own.reduce((sum, { index }) => sum + later[index], 0) / own.length; };
    expect(mean(0, 60)).toBeCloseTo(0.3, 1);
    expect(mean(95, 105)).toBeGreaterThan(0.1);
    expect(mean(95, 105)).toBeLessThan(0.25);
    expect(mean(131, 400)).toBe(0);
  });
  it("tells no change where the visits of the last months are only still to come", () => {
    const { periods, lines } = changes(visits, installed);
    expect(lines).toEqual([]);
    expect(periods!.rows.filter(({ recent }) => recent).length).toBeGreaterThanOrEqual(3);
    expect(periods!.rows[0].recent).toBeUndefined();
  });

  const shop = ["Ordered", "Shipped", "Delivered", "Return requested", "Return received", "Refunded"];
  // Twice as many are sent back from the 2,000th on.
  const returns = log((at) => [[0, 0], [1, 1 + pick(at, 1)], [2, 2 + pick(at + 5, 2)], ...pick(at + 77, 1) < (at < 2000 ? 0.2 : 0.42) ? [[3, 4 + pick(at + 31, 8)], [4, 4], [5, 2]] as const : []]);
  it("still tells of what did change, once and by the step the cases come to first", () => {
    const { lines } = changes(returns, shop), told = lines.join(" ");
    expect(told).toContain("“Return requested”");
    expect(told).not.toContain("“Refunded”");
    // As many fewer stay at "Delivered": the same news.
    expect(told).not.toContain("go no further than “Delivered”");
  });
});
