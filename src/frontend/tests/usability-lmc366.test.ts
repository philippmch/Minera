// Round LM-C366: lists of tickets, tasks and requests with the latest one first: how many are over and with what, how many are open and for how long, and how long those closed took.
import { describe, expect, it } from "vitest";
import { milestoneColumns, milestoneText } from "../src/csv-milestones";
import { logCasesSlices } from "../src/over-time";
import { plainText } from "../src/log-parts";
import { comeToSentence, oneWaySlices, timeGoesSentence } from "../src/one-way";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2026, 0, 5);
const NAMES = ["Created", "Done", "Won't Do", "Duplicate"];
const days = (seconds: number) => `${Math.round(seconds / 86_400)} days`;

/** A list as it is exported, the latest first: `open` cases of one step, then `took` days to the end with the step beside it. */
function listOf(open: readonly number[], closed: readonly (readonly [end: number, took: number])[], names = NAMES) {
  const until = START + 200 * DAY, event = (activity: number, at: number) => ({ activity, resource: null, timestamp: new Date(at).toISOString(), attributes: {} });
  const traces = [
    ...open.map((age) => [event(0, until - age * DAY)]),
    ...closed.map(([end, took], at) => { const from = START + at * DAY; return [event(0, from), event(end, from + took * DAY)]; }),
  ].map((events, at) => ({ case_id: `T${1000 - at}`, attributes: {}, events })) as unknown as Trace[];
  // One that is closed on the last day sets the log's end.
  traces.push({ case_id: "T0", attributes: {}, events: [event(0, until - 5 * DAY), event(1, until)] } as unknown as Trace);
  return wholly(oneWaySlices(wholly(logCasesSlices(traces, names)), (from, to) => (to - from) / 1000));
}
const many = (count: number, end: number, took: (at: number) => number) => Array.from({ length: count }, (_, at) => [end, took(at)] as const);

describe("round LM-C366: a list of tickets, the latest first", () => {
  it("says how many are closed and how many are open though the first one is", () => {
    const way = listOf([1, 2, 3, 12, 15, 20, 25], many(99, 1, (at) => 2 + at % 9))!;
    expect(way.over).toMatchObject({ cases: 100, open: 7 });
    expect(way.ends).toBeUndefined();
    expect(plainText(comeToSentence(way, NAMES, days)!)).toBe("100 of the 107 cases have come to “Done”; 7 have no end yet, half of them for 12 days or longer.");
    expect([...way.over!.ids]).toEqual([0, 1, 2, 3, 4, 5, 6]);
    // What tickets lay open for adds up to nothing anybody spent.
    expect(plainText(timeGoesSentence(way, NAMES, days))).toBe("From “Created” to “Done” it typically takes 6 days, in nine of ten cases 10 days at most.");
  });
  it("and with what, where there are several ends", () => {
    const way = listOf([1, 2, 3], [...many(79, 1, (at) => 8 + at % 5), ...many(20, 2, (at) => 8 + at % 5)])!;
    expect(way.ends!.map(({ step, cases }) => [step, cases])).toEqual([[1, 80], [2, 20]]);
    expect(plainText(comeToSentence(way, NAMES, days)!)).toBe("100 of the 103 cases are over, 80% with “Done” and 20% with “Won't Do”; 3 are still open, half of them for 2 days or longer.");
    expect(plainText(timeGoesSentence(way, NAMES, days))).toBe("From “Created” to the end it typically takes 10 days, in nine of ten cases 12 days at most.");
  });
  it("tells the time to each end where one is reached sooner beyond luck", () => {
    const way = listOf([1, 2, 3], [...many(79, 1, (at) => 8 + at % 5), ...many(40, 2, (at) => 1 + at % 2)])!;
    expect(plainText(timeGoesSentence(way, NAMES, days))).toMatch(/: 10 days to “Done” and 2 days to “Won't Do”\.$/);
  });
  it("keeps to what was said where all are over and end alike", () => {
    const way = listOf([], many(99, 1, (at) => 2 + at % 9))!;
    expect(comeToSentence(way, NAMES, days)).toBeNull();
  });
  it("counts those that stand at “Pending” as open, not as an end", () => {
    const names = ["Created", "Closed", "Pending", "In Progress"], way = listOf([1, 2], [...many(79, 1, () => 5), ...many(20, 2, () => 1), ...many(10, 3, () => 1)], names)!;
    expect(way.ends).toBeUndefined();
    expect([way.over!.cases, way.over!.open]).toEqual([80, 32]);
    expect(way.took.typical).toBe(5 * 86_400);
  });
  it("is not asked where a case goes back to the first step, or begins with another", () => {
    expect(listOf([1], [...many(80, 1, () => 3), [0, 2]])).toBeNull();
  });
});

describe("round LM-C366: the picker", () => {
  const names = ["Issue key", "Summary", "Status", "Created", "Resolved"], stamp = (day: number) => new Date(START + day * DAY).toISOString().slice(0, 16).replace("T", " ");
  const rows = Array.from({ length: 60 }, (_, at) => { const state = at % 6 === 0 ? "To Do" : at % 5 === 0 ? "Won't Do" : "Done"; return [`APP-${100 + at}`, `Ticket ${at}`, state, stamp(at), state === "To Do" ? "" : stamp(at + 3)]; });
  it("names the ends a ticket is closed with", () => {
    const found = milestoneColumns(names, rows)!, text = milestoneText(found, found.dates.filter(({ step }) => step).map(({ name }) => name));
    expect(text).toContain("“Done” or “Won't Do” from “Resolved”, as “Status” says");
    expect(text).not.toContain("each “Status”");
  });
});
