// Round LM-C168: who has each case as a column of its own, what is news before how the process is laid out, one slow person said once.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, breakdownFilters, renamedCounts, requestCaseIds, waitStandOuts, wholeCases, wholeLogCounts, OWNER_KEY, type AttributeValueRow, type BreakdownFilterRequest } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { endGrouping, groupingSlices } from "../src/case-groups";
import { endBoardSentences, endBoardSlices, endsInShort, type EndBoard } from "../src/how-they-end";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { newsFirst, outcomeStandOutSlices, type OutcomeStandOut } from "../src/outcomes";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { longDuration } from "../src/timing-overview";
import { whoDidLines, type HandShare } from "../src/who-did";
import type { Trace } from "../src/types";

const HOUR = 3_600_000, DAY = 24 * HOUR, NAMES = ["Qualification", "Proposal sent", "Won", "Lost"], OWNERS = ["Dana Ruiz", "Eli Park", "Faye Osei", "Greg Lund"];
/** 800 deals, each one owner's from start to end. Of Greg Lund's a quarter are won, of the others' three in five. */
function deals(change: (trace: { case_id: string; attributes: Record<string, string>; events: { activity: number; timestamp: string; resource?: string; attributes: Record<string, string> }[] }, index: number) => void = () => {}): Trace[] {
  let seed = 11; const next = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  return Array.from({ length: 800 }, (_, index) => {
    const owner = OWNERS[index % 4], won = next() < (index % 4 === 3 ? 0.25 : 0.6), begin = Date.UTC(2026, 0, 1) + index * 6 * HOUR;
    let at = begin; const events = [0, 1, won ? 2 : 3].map((activity) => { at += (1 + 4 * next()) * DAY; return { activity, timestamp: new Date(at).toISOString(), resource: owner, attributes: {} }; });
    const trace = { case_id: `D${index}`, attributes: { Region: ["North", "South"][Math.floor(index / 4) % 2] } as Record<string, string>, events };
    change(trace, index);
    return trace;
  }) as unknown as Trace[];
}
const ownerOf = (traces: Trace[]) => attributeBreakdowns(traces).find(({ key }) => key === OWNER_KEY);

describe("round LM-C168: whose case it is", () => {
  const traces = deals(), owners = ownerOf(traces)!;
  it("is a column where one person has each case from start to end", () => {
    expect(owners.level).toBe("event");
    expect(owners.values.map(({ value, cases }) => [value, cases]).sort()).toEqual(OWNERS.map((name) => [name, 200]));
  });
  it("is none where a case is handed on, where the file names them itself, or where each case has its own", () => {
    expect(ownerOf(deals((trace, index) => { if (index === 700) trace.events[1].resource = "Eli Park", trace.events[0].resource = "Dana Ruiz"; }))).toBeUndefined();
    expect(ownerOf(deals((trace) => { trace.attributes.Manager = trace.events[0].resource!; }))).toBeUndefined();
    expect(ownerOf(deals((trace, index) => { for (const event of trace.events) event.resource = `P${index}`; }))).toBeUndefined();
    expect(ownerOf(deals((trace) => { for (const event of trace.events) delete event.resource; }))).toBeUndefined();
  });
  it("gives way to a column of the file with that name", () => {
    const named = deals((trace, index) => { for (const event of trace.events) event.attributes[OWNER_KEY] = ["Team A", "Team B"][index % 2]; });
    expect(ownerOf(named)!.values.map(({ value }) => value).sort()).toEqual(["Team A", "Team B"]);
  });
  it("is filtered as the resource, with the same cases", () => {
    const request = { key: OWNER_KEY, level: "event", row: owners.values.find(({ value }) => value === "Greg Lund")!, keep: true } as unknown as BreakdownFilterRequest;
    expect(JSON.stringify(breakdownFilters({}, request))).toContain("Greg Lund");
    expect(JSON.stringify(breakdownFilters({}, request))).not.toContain(OWNER_KEY);
    expect(requestCaseIds(traces, request)!.length).toBe(200);
  });
  it("says whose cases end otherwise, once in Compare's list of groups", () => {
    const cases = wholly(logCasesSlices(traces, NAMES)), breakdowns = attributeBreakdowns(traces);
    expect(wholly(outcomeStandOutSlices(traces, cases, breakdowns)).map(({ label }) => label).join()).toContain("Greg Lund");
    const groupings = wholly(groupingSlices(traces, cases.table, breakdowns, { measure: calendarSeconds, clock: UTC_CLOCK, duration: longDuration, since: null, running: cases.running }));
    expect(groupings.filter(({ groups }) => groups.some(({ name }) => name.short.includes("Greg Lund"))).map(({ id }) => id)).toEqual(["resource"]);
    const board = wholly(endBoardSlices(cases.table, cases.running, endGrouping(cases.table, cases.running)!, groupings, UTC_CLOCK, calendarSeconds));
    expect(endsInShort(board, NAMES).map(plainText).join("\n")).toMatch(/Greg Lund.* end with “(Lost|Won)”/);
    expect(board.goal).toBeUndefined();
  });
});

describe("round LM-C168: the cases left with one owner's left out", () => {
  const hand = (who: string, cases: [number, number]): HandShare => ({ step: 1, who, cases, of: [600, 200], notable: true }), told = (...hands: HandShare[]) => whoDidLines(hands, [600, 200], NAMES, "the others", (part, whole) => `${Math.round(100 * part / whole)}%`).map(plainText);
  it("are not told by whose they are", () => {
    expect(told(hand("Dana Ruiz", [210, 0]), hand("Eli Park", [200, 0]), hand("Faye Osei", [190, 0]), hand("Greg Lund", [0, 200]))).toEqual([]);
    expect(told(hand("Dana Ruiz", [330, 20]), hand("Eli Park", [270, 0]), hand("Greg Lund", [0, 180]))[0]).toBe("Dana Ruiz does “Proposal sent” in 55% of them, in 10% of the others.");
  });
});

describe("round LM-C168: news first", () => {
  const item = (key: string, held: number, othersHeld: number, more: object = {}) => ({ key, label: key, step: 3, held, cases: 300, othersHeld, others: 1000, ...more }) as unknown as OutcomeStandOut;
  it("puts what the process lays down after what stands out", () => {
    const listed = newsFirst([item("limit", 290, 10, { limit: true }), item("always", 300, 120), item("branch", 100, 120), item("moved", 290, 10, { limit: true, moved: {} }), item("source", 60, 400)]);
    expect(listed.map(({ key }) => key)).toEqual(["branch", "moved", "source", "limit", "always"]);
  });
});

describe("round LM-C168: a slow reader among many columns", () => {
  /** 480 theses; one of six professors takes twice as long to read, and eight columns say nothing. */
  const theses = (slow: number): Trace[] => { let seed = 5; const next = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    return Array.from({ length: 480 }, (_, index) => { const reader = `Prof. ${"ABCDEF"[index % 6]}`, begin = Date.UTC(2026, 0, 1) + index * 5 * HOUR, read = (-Math.log(1 - next()) * 12 + 5) * (index % 6 === 0 ? slow : 1);
      return { case_id: `T${index}`, attributes: { Reader: reader, ...Object.fromEntries(Array.from({ length: 8 }, (_, column) => [`c${column}`, `v${Math.floor(next() * 5)}`])) }, events: [0, read].map((days, activity) => ({ activity, timestamp: new Date(begin + days * DAY).toISOString(), attributes: {} })) }; }) as unknown as Trace[]; };
  const told = (traces: Trace[]) => waitStandOuts(traces, attributeBreakdowns(traces), ["Handed in", "Read"], 10).map(({ value }) => value);
  it("is told, and nothing where all read alike", () => {
    expect(told(theses(2))).toContain("Prof. A");
    expect(told(theses(1))).toEqual([]);
  });
});

describe("round LM-C168: Compare in a log people drop out of", () => {
  const steps = ["Account created", "Email confirmed", "Details filled in", "Plan active"];
  const board = (goal?: number) => ({ ends: [{ id: "3", name: steps[3], step: 3 }, { id: "1", name: steps[1], step: 1 }, { id: "2", name: steps[2], step: 2 }], all: { name: "", over: 200, cases: [120, 50, 30] }, running: 0, periods: [], changes: [], values: [], told: [], together: [], tooLong: null, ...(goal !== undefined && { goal }) }) as unknown as EndBoard;
  it("says where they leave off, elsewhere that they end there", () => {
    expect(plainText(endBoardSentences(board(3), steps)[0])).toBe("60% of the cases end with “Plan active”, 25% leave off after “Email confirmed” and 15% after “Details filled in”.");
    expect(plainText(endBoardSentences(board(), steps)[0])).toBe("60% of the cases end with “Plan active”, 25% with “Email confirmed” and 15% with “Details filled in”.");
  });
  it("knows the end of the way from the cases", () => {
    let seed = 7; const next = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, way = [...steps.slice(0, 3), "Identity checked", "Plan active"];
    const traces = Array.from({ length: 1000 }, (_, index) => { const events: object[] = []; for (let step = 0; step < 5; step++) { events.push({ activity: step, timestamp: new Date(Date.UTC(2026, 0, 1) + (index / 10) * DAY + step * HOUR).toISOString() }); if (next() < 0.15) break; } return { case_id: `U${index}`, events }; }) as unknown as Trace[];
    const { table, running } = wholly(logCasesSlices(traces, way));
    expect(wholly(endBoardSlices(table, running, endGrouping(table, running)!, [], UTC_CLOCK, calendarSeconds)).goal).toBe(4);
  });
});

describe("round LM-C168: the whole log's shares beside a filter, with values named anew", () => {
  const whole = deals((trace, index) => { trace.events[0].attributes.Team = index % 4 < 2 ? "A" : "B"; trace.events[1].attributes.Team = index % 4 < 3 ? "C" : "D"; trace.events[2].attributes.Team = index % 2 ? "A" : "C"; });
  const counts = wholeLogCounts(whole, attributeBreakdowns(whole)), of = (all: typeof counts, key: string, level: "case" | "event", value: string, step: number | null = null) => wholeCases(all, { key, level }, { value } as AttributeValueRow, step);
  const named = renamedCounts(counts, { renameResources: [["Eli Park", "Dana Ruiz"], ["Faye Osei", "F. Osei"]], renameValues: [["Region", "South", "North"], ["Team", "B", "A"]] });
  it("adds up what was merged and follows a new name", () => {
    expect([of(counts, OWNER_KEY, "event", "Dana Ruiz"), of(named, OWNER_KEY, "event", "Dana Ruiz"), of(named, OWNER_KEY, "event", "F. Osei"), of(named, OWNER_KEY, "event", "Greg Lund")]).toEqual([200, 400, 200, 200]);
    expect([of(counts, "Region", "case", "North"), of(named, "Region", "case", "North")]).toEqual([400, 800]);
  });
  it("does not guess where a case can hold both", () => {
    expect(of(counts, "Team", "event", "A")).toBeGreaterThan(0);
    expect(of(named, "Team", "event", "A")).toBeNull();
    expect(of(named, "Team", "event", "C")).toBe(of(counts, "Team", "event", "C"));
    expect(of(named, "Team", "event", "A", 2)).toBe(of(counts, "Team", "event", "A", 2));
    expect(of(named, "Team", "event", "A", 0)).toBeNull();
  });
  it("is the same without renames", () => { expect(renamedCounts(counts, {})).toBe(counts); });
});
