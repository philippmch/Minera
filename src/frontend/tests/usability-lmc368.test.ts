// Round LM-C368: lists with three or more dates a case (a helpdesk's first response, resolved, closed; applicants; purchase requests): how long cases take is told of those that are
// over, and "In short" says how many are, where the others stand and which way the closed ones went.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { groupOverviewSlices } from "../src/group-overview";
import { mayBeListed, toDoSlices } from "../src/list-to-do";
import { longerCaseSlices, reachByValueSlices } from "../src/log-findings";
import { plainText } from "../src/log-parts";
import { caseEndings, reachedStatSlices } from "../src/open-cases";
import { comeToSentence, listedSlices, oneWaySlices, overPathSentence, timeGoesSentence } from "../src/one-way";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { variantTable } from "../src/stat-tables";
import type { MineraExport, Trace } from "../src/types";
import { keepsOpenOnes, OPEN_ONES, showKeptOpen } from "../src/watched-span";

const DAY = 86_400_000, START = Date.UTC(2026, 0, 5), END = START + 200 * DAY, NAMES = ["Created", "Answered", "Resolved", "Closed", "Rejected"];
const event = (activity: number, at: number, attributes: Record<string, string>) => ({ activity, resource: null, timestamp: new Date(at).toISOString(), attributes });
const days = (seconds: number) => `${Math.round(seconds / 86_400)} days`, seconds = (from: number, to: number) => (to - from) / 1000;

interface Made { open?: number; closed?: number; took?: (at: number) => number; rejected?: (at: number) => boolean; skips?: (at: number) => boolean; lying?: number }
/** A helpdesk's list, the latest first: open ones that are answered, resolved or neither, then those closed. Ann has three in four of the open ones and every second of the others. */
function desk({ open = 40, closed = 120, took = (at) => 6 + at % 9, rejected = () => false, skips = () => false, lying = 0 }: Made = {}): Trace[] {
  const cases = Array.from({ length: open }, (_, at) => {
    const from = END - (at < lying ? 90 + at : 0.1 + 0.05 * at) * DAY, own = { Agent: at % 4 ? "Ann" : "Bo" };
    return [event(0, from, own), ...(at % 4 ? [event(1, from + DAY / 50, own)] : []), ...(at % 4 === 3 ? [event(2, from + DAY / 25, own)] : [])];
  });
  for (let at = 0; at < closed; at++) {
    const from = START + at * DAY, own = { Agent: at % 2 ? "Ann" : "Bo" }, end = from + took(at) * DAY;
    cases.push([event(0, from, own), event(1, from + DAY, own), ...(rejected(at) ? [event(4, end, own)] : [...(skips(at) ? [] : [event(2, end - 2 * DAY, own)]), event(3, end, own)])]);
  }
  return cases.map((events, at) => ({ case_id: `T${at}`, attributes: {}, events })) as unknown as Trace[];
}
const openOnes = (traces: readonly Trace[], names = NAMES) => { const { table, running } = wholly(logCasesSlices(traces, names)), open = wholly(toDoSlices(table, running)); return open && open.reduce((sum, one) => sum + one, 0); };
const say = (traces: readonly Trace[]) => {
  const list = wholly(listedSlices(wholly(logCasesSlices(traces, NAMES)), seconds));
  return list && [comeToSentence(list, NAMES, days, true)!, timeGoesSentence(list, NAMES, days), overPathSentence(list, (path) => path.map((step) => NAMES[step]).join(" → "))].map(plainText);
};

describe("round LM-C368: lists with more than two dates a case", () => {
  it("knows which cases are not over, on the log and on its flat cases", () => {
    expect(openOnes(desk())).toBe(40);
    expect(caseEndings(desk(), NAMES).toDo).toHaveLength(40);
  });
  it("is no such list where a step comes twice, cases begin differently, or more were left lying than go on", () => {
    const twice = desk(), elsewhere = desk();
    twice[60].events.push(event(1, END - DAY, {}) as never);
    for (let at = 50; at < 60; at++) (elsewhere[at] as unknown as { events: unknown[] }).events = elsewhere[at].events.slice(1);
    for (const traces of [twice, elsewhere, desk({ lying: 30 })]) { expect(openOnes(traces)).toBeNull(); expect(caseEndings(traces, NAMES).toDo).toBeUndefined(); }
    expect(wholly(mayBeListed(twice))).toBe(false);
    expect(openOnes(desk({ open: 3 }))).toBeNull();
  });
  it("is one though a ticket or two lack their first date, whose time nobody knows", () => {
    const traces = desk();
    for (const at of [50, 90]) (traces[at] as unknown as { events: unknown[] }).events = traces[at].events.slice(1);
    expect(openOnes(traces)).toBe(40);
    expect(wholly(listedSlices(wholly(logCasesSlices(traces, NAMES)), seconds))).toMatchObject({ from: 0, to: 3, took: { cases: 118 }, over: { cases: 120, open: 40 } });
  });
  it("says how many are closed, where the others stand, how long it took and which way they went", () => {
    expect(say(desk())).toEqual([
      "120 of the 160 cases have come to “Closed”, typically after 10 days; 40 have no end yet, half of them for 1 days or longer: 20 at “Answered”, 10 at “Created” and 10 at “Resolved”.",
      "From “Created” to “Closed” it typically takes 10 days, in nine of ten cases 14 days at most.",
      "All of those that are over took the same path (Created → Answered → Resolved → Closed).",
    ]);
    const [over, , path] = say(desk({ rejected: (at) => at % 4 === 0, skips: (at) => at % 4 === 1 }))!;
    expect(over).toMatch(/^120 of the 160 cases are over, typically after 10 days: 75% with “Closed” and 25% with “Rejected”; 40 /u);
    expect(path).toBe("Of those that are over, 50% take the most common path (Created → Answered → Resolved → Closed); the others take 2 different paths.");
  });
  it("leaves lists of two dates to the sentences they have, and other logs as they were", () => {
    const short = desk().map((trace) => ({ ...trace, events: [trace.events[0], ...(trace.events.length > 3 ? [trace.events[3]] : [])] })) as unknown as Trace[], cases = wholly(logCasesSlices(short, NAMES));
    expect(wholly(listedSlices(cases, seconds))).toBeNull();
    expect(wholly(oneWaySlices(cases, seconds))).not.toBeNull();
    expect(say(desk({ open: 0 }))).toBeNull();
  });
  it("counts those that are over above the log, by value and on Compare", () => {
    const traces = desk(), breakdowns = attributeBreakdowns(traces), entry = breakdowns.find(({ key }) => key === "Agent")!, { table, running } = wholly(logCasesSlices(traces, NAMES));
    expect(wholly(reachedStatSlices(traces, NAMES))).toMatchObject({ toDo: true, left: 40, stats: { count: 120, median: 10 * 86_400 } });
    const reach = wholly(reachByValueSlices({ traces, breakdowns, activities: NAMES }, entry))!, of = (name: string) => reach.rows.get(entry.values.find(({ value }) => value === name)!)!;
    expect([of("Ann").cases, of("Ann").got, days(of("Ann").median!)]).toEqual([90, 60, "10 days"]);
    const groups = ["Ann", "Bo"].map((name) => ({ id: name, name: { words: name, short: name }, holds: (index: number) => traces[index].events[0].attributes!.Agent === name }));
    expect(wholly(groupOverviewSlices(table, groups as never, seconds, false, { running } as never))!.rows.map(({ median }) => days(median))).toEqual(["10 days", "10 days"]);
  });
  it("finds who takes longer though most of the open ones are theirs too", () => {
    // Nine in ten open ones are Ann's: among all of hers the typical time was that of a ticket opened today.
    const traces = desk({ open: 100, took: (at) => at % 2 ? 16 + at % 5 : 8 + at % 4 }), breakdowns = attributeBreakdowns(traces), [found] = wholly(longerCaseSlices({ traces, breakdowns, activities: NAMES }));
    expect(found).toMatchObject({ key: "Agent", reached: "over" });
    expect([found.median > found.othersMedian, found.cases + found.others]).toEqual([found.value === "Ann", 120]);
  });
  it("names the end that is all that makes them longer or shorter", () => {
    // Every rejected case is over within two days, and most of Ann's are rejected.
    const traces = desk({ rejected: (at) => at % 2 === 1 && at % 10 !== 1 || at % 10 === 0, took: (at) => at % 2 === 1 && at % 10 !== 1 || at % 10 === 0 ? 2 : 10 + at % 4 }), breakdowns = attributeBreakdowns(traces);
    expect(wholly(longerCaseSlices({ traces, breakdowns, activities: NAMES }))[0]).toMatchObject({ key: "Agent", reached: "over", ends: { name: "Closed" } });
  });
  it("counts none of the open cases as over where a filter keeps those alone", () => {
    const traces = desk().slice(0, 40), kept = { keepCaseIds: traces.map(({ case_id }) => case_id), keepCaseIdsText: "cases that are still open" };
    expect([keepsOpenOnes(kept), keepsOpenOnes({ ...kept, keepCaseIdsText: "cases with “Closed”" }), keepsOpenOnes(null)]).toEqual([true, false, false]);
    const { table } = wholly(logCasesSlices(traces, NAMES)), running = traces.map(({ events }) => Number(events.length < 3));
    expect(wholly(toDoSlices(table, running))?.reduce((sum, one) => sum + one, 0)).toBe(30);
    showKeptOpen(true);
    try { expect(wholly(toDoSlices(table, running))).toBeNull(); } finally { showKeptOpen(false); }
  });
  it("gives a path of one step no time, and knows a filter by what is open", () => {
    const duration = { count: 5, total: 0, mean: 0, median: 0, min: 0, max: 0 }, data = { trace_count: 10, activities: NAMES.map((name) => ({ name })), variants: [{ count: 5, activities: [0, 3], duration: { ...duration, median: 7200, mean: 7200 } }, { count: 5, activities: [0], duration }] } as unknown as MineraExport;
    const { rows } = variantTable(data);
    expect([[...rows][0].includes(2), [...rows][1].filter((cell) => cell === null).length]).toEqual([true, 2]);
    expect(["without cases without an end yet (93)", "only cases that are still open (4)", "with Status “Open”"].map((text) => OPEN_ONES.test(text))).toEqual([true, true, false]);
  });
});
