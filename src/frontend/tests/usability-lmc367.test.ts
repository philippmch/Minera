// Round LM-C367: how long the cases of a list of tickets, tasks or requests take is told of those that are over: the open ones counted as done on the day they came in.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, durationStandOutTable } from "../src/attribute-breakdown";
import { groupOverviewSlices } from "../src/group-overview";
import { longerCaseSlices, reachByValueSlices } from "../src/log-findings";
import { toDoSlices } from "../src/list-to-do";
import { caseEndings, leaversNote, reachedEnd, reachedStatSlices } from "../src/open-cases";
import { comeToSentence, oneWaySlices, timeGoesSentence } from "../src/one-way";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { durationBuckets } from "../src/timing-overview";
import type { Trace } from "../src/types";

const DAY = 86_400_000, START = Date.UTC(2026, 0, 5), END = START + 200 * DAY, NAMES = ["Created", "Done", "In Progress"];
const event = (activity: number, at: number, attributes: Record<string, string>) => ({ activity, resource: null, timestamp: new Date(at).toISOString(), attributes });
const days = (seconds: number) => `${Math.round(seconds / 86_400)} days`;

/** The latest first: open ones, one in three of them begun, then closed ones. Ann has most of the open ones and takes as long as Bo. */
function list({ open = 40, closed = 120, took = (at: number) => 6 + at % 9 } = {}): Trace[] {
  const cases = [
    ...Array.from({ length: open }, (_, at) => { const from = END - (1 + at) * DAY, own = { Agent: at % 4 ? "Ann" : "Bo" }; return at % 3 ? [event(0, from, own)] : [event(0, from, own), event(2, from + DAY / 4, own)]; }),
    ...Array.from({ length: closed }, (_, at) => { const from = START + at * DAY, own = { Agent: at % 2 ? "Ann" : "Bo" }; return [event(0, from, own), event(1, from + took(at) * DAY, own)]; }),
  ];
  // One closed on the last day sets the log's end.
  cases.push([event(0, END - 9 * DAY, { Agent: "Bo" }), event(1, END, { Agent: "Bo" })]);
  return cases.map((events, at) => ({ case_id: `T${at}`, attributes: {}, events })) as unknown as Trace[];
}
const openOnes = (traces: readonly Trace[], names = NAMES) => { const { table, running } = wholly(logCasesSlices(traces, names)), open = wholly(toDoSlices(table, running)); return open && open.reduce((sum, one) => sum + one, 0); };

describe("round LM-C367: lists of things to do", () => {
  it("knows which cases are not over, those begun included", () => {
    expect(openOnes(list())).toBe(40);
    expect(caseEndings(list(), NAMES).toDo).toHaveLength(40);
  });
  it("is no such list where hardly any is open, hardly any over, or cases take more steps", () => {
    expect(openOnes(list({ open: 3 }))).toBeNull();
    expect(openOnes(list({ closed: 3 }))).toBeNull();
    const longer = list();
    longer[60].events.push(event(1, END - DAY, {}) as never, event(1, END - DAY, {}) as never);
    expect(openOnes(longer)).toBeNull();
    expect(caseEndings(longer, NAMES).toDo).toBeUndefined();
  });
  it("counts those that are over above the log and on Timing", () => {
    const traces = list(), found = wholly(reachedStatSlices(traces, NAMES))!;
    expect(found).toMatchObject({ toDo: true, left: 40 });
    expect(found.stats.count).toBe(121);
    expect(days(found.stats.median)).toBe("10 days");
    const durations = traces.map(({ case_id, events }) => ({ caseId: case_id, seconds: (Date.parse(events[events.length - 1].timestamp!) - Date.parse(events[0].timestamp!)) / 1000 })) as never, reached = reachedEnd(durations, durationBuckets(durations, false), caseEndings(traces, NAMES))!;
    expect(reached.name).toBeNull();
    expect(days(reached.summary.median)).toBe("10 days");
    expect(reached.buckets.reduce((sum, { left = 0 }) => sum + left, 0)).toBe(40);
    expect(leaversNote(reached, 0, days)).toBe("These are the times of the 121 cases that are over. The 40 that have no end yet are marked in the bars.");
  });
  it("sets each value's closed cases side by side, with how many are finished", () => {
    const traces = list(), breakdowns = attributeBreakdowns(traces), entry = breakdowns.find(({ key }) => key === "Agent")!, asked = { traces, breakdowns, activities: NAMES };
    const reach = wholly(reachByValueSlices(asked, entry))!, of = (name: string) => reach.rows.get(entry.values.find(({ value }) => value === name)!)!;
    expect(reach.end).toBeNull();
    expect([of("Ann").cases, of("Ann").got, of("Bo").cases, of("Bo").got]).toEqual([90, 60, 71, 61]);
    expect([days(of("Ann").median!), days(of("Bo").median!)]).toEqual(["10 days", "10 days"]);
    // Ann has most of the open ones, and seemed to be the quicker one.
    expect(wholly(longerCaseSlices(asked))).toEqual([]);
  });
  it("says of those that take longer that they are over", () => {
    const traces = list({ took: (at) => at % 2 ? 20 + at % 5 : 5 + at % 4 }), breakdowns = attributeBreakdowns(traces), [found] = wholly(longerCaseSlices({ traces, breakdowns, activities: NAMES }));
    expect(found).toMatchObject({ key: "Agent", reached: "over" });
    expect([...durationStandOutTable([found]).rows][0].join()).toContain("the other cases, of those that are over");
  });
  it("and on Compare", () => {
    const traces = list(), { table, running } = wholly(logCasesSlices(traces, NAMES)), groups = ["Ann", "Bo"].map((name) => ({ id: name, name: { words: name, short: name }, holds: (index: number) => traces[index].events[0].attributes!.Agent === name }));
    const overview = wholly(groupOverviewSlices(table, groups as never, (from: number, to: number) => (to - from) / 1000, false, { running } as never))!;
    expect(overview.rows.map(({ median }) => days(median))).toEqual(["10 days", "10 days"]);
    expect(overview.all.cases).toBe(161);
  });
  it("says of a short list too how many are closed, and how long those took", () => {
    const say = (traces: readonly Trace[]) => { const way = wholly(oneWaySlices(wholly(logCasesSlices(traces, NAMES)), (from, to) => (to - from) / 1000)); return way && [comeToSentence(way, NAMES, days), timeGoesSentence(way, NAMES, days)].map((text) => text && plainText(text)); };
    expect(say(list({ open: 6, closed: 13 }))).toEqual(["14 of the 20 cases have come to “Done”; 6 are still open, half of them for 4 days or longer.", "From “Created” to “Done” it typically takes 9 days, in nine of ten cases 13 days at most."]);
    // Of six nobody asks what nine in ten take.
    expect(say(list({ open: 4, closed: 5 }))![1]).toBe("From “Created” to “Done” it typically takes 9 days.");
    expect(say(list({ open: 0, closed: 13 }))).toBeNull();
  });
});
