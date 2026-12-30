// Round LM-C298: Back takes off a filter, an address names its log, overdue steps in the report, and what five new kinds of logs were told wrongly.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, stepsNamedLike } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { plannedColumnName } from "../src/csv-column-guess";
import { milestoneColumns } from "../src/csv-milestones";
import { entryOf, entryStep, filterEntry, filtersAt } from "../src/filter-entries";
import type { AppliedOptions } from "../src/filter-parts";
import { addressedLog, searchNaming } from "../src/log-address";
import { logChangeSlices } from "../src/log-changes";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { overdueOf, leftOutOverdueText } from "../src/overdue-rows";
import { logCasesSlices } from "../src/over-time";
import { shareChangeSentence } from "../src/share-changes";
import { wholly } from "../src/slices";
import { systemWorkSlices, withoutPersonSentence } from "../src/system-work";
import type { Trace } from "../src/types";

const DAY = 86_400_000, START = Date.UTC(2025, 0, 6, 8);
const made = (id: number, steps: readonly (readonly [activity: number, days: number, who?: string])[], from: number, attributes: Record<string, string> = {}) =>
  ({ case_id: `C${id}`, attributes, events: steps.map(([activity, days, resource]) => ({ activity, resource: resource ?? null, timestamp: new Date(from + days * DAY).toISOString(), attributes: {} })) }) as unknown as Trace;

describe("round LM-C298: Back takes off a filter", () => {
  const north = { attribute_filters: [{ key: "Region", values: ["North"] }] } as unknown as AppliedOptions, state = (applied: AppliedOptions, how = {}) => ({ filters: filterEntry("a.csv", applied, how) });
  it("as each change is an entry of its own", () => {
    expect(entryStep(null, "a.csv", {}, false)).toBe("replace");
    expect(entryStep(state({}), "a.csv", {}, false)).toBe("stay");
    expect(entryStep(state({}), "a.csv", north, true)).toBe("push");
    // Shown again on another view, or while it was still being applied, or of another log: no new entry.
    expect(entryStep(state({}), "a.csv", north, false)).toBe("replace");
    expect(entryStep(state(north), "a.csv", north, true)).toBe("stay");
    expect(entryStep(state(north, { asked: true }), "a.csv", north, true)).toBe("replace");
    expect(entryStep(state({}), "b.csv", north, true)).toBe("replace");
  });
  it("and knows its filters, of its own log only", () => {
    expect(filtersAt(state(north), "a.csv")).toEqual(north);
    expect(filtersAt(state(north), "b.csv")).toBeNull();
    expect([null, 3, {}, { filters: 1 }, { filters: {} }].map(entryOf)).toEqual([null, null, null, null, null]);
    expect(filterEntry("a.csv", { ...north, cases: undefined } as unknown as AppliedOptions).applied).toEqual(north);
  });
  it("keeps thousands of cases out of the browser's history", () => {
    const many = { case_ids: Array.from({ length: 9_000 }, (_, id) => `C${id}`) } as unknown as AppliedOptions, entry = filterEntry("a.csv", many);
    expect(JSON.stringify(entry).length).toBeLessThan(200);
    expect(filterEntry("a.csv", many).large).toBe(entry.large);
    expect(filtersAt({ filters: entry }, "a.csv")).toBe(many);
    // After a reload they are gone: the filters shown stay.
    expect(filtersAt({ filters: { log: "a.csv", large: 9_999 } }, "a.csv")).toBeNull();
  });
});

describe("round LM-C298: the address of a view names its log", () => {
  it("is read of a view only", () => {
    expect(addressedLog({ search: "?log=ab-12", hash: "#/view/timing" })).toEqual({ id: "ab-12", route: "#/view/timing" });
    expect(addressedLog({ search: "?log=ab-12", hash: "" })).toBeNull();
    expect(addressedLog({ search: "?log=a%2Fb", hash: "#/view/timing" })).toBeNull();
    expect(addressedLog({ search: "", hash: "#/view/timing" })).toBeNull();
  });
  it("leaves what else is asked for as it is", () => {
    expect(searchNaming("", "x1")).toBe("?log=x1");
    expect(searchNaming("?a=1&log=x1", "x2")).toBe("?a=1&log=x2");
    expect(searchNaming("?a=1&log=x1", null)).toBe("?a=1");
    expect(searchNaming("?log=x1", null)).toBe("");
  });
});

describe("round LM-C298: overdue steps without a time, in the report", () => {
  const rows = [["A", "Fix", 5], ["B", "Fix", 40], ["B", "Check", 10], ["C", "Fix", 20]].map(([id, step, days]) => ({ id: String(id), step: String(step), since: Number(days) * 86_400 }));
  it("are told of all cases, and of those shown", () => {
    const all = overdueOf({ label: "Due date", rows })!;
    expect(all).toMatchObject({ tasks: 4, cases: ["B", "C", "A"], steps: [{ name: "Fix", tasks: 3 }, { name: "Check", tasks: 1 }], typical: 10 * 86_400 });
    expect(plainText(leftOutOverdueText(all))).toBe("4 steps of 3 cases are overdue as the log ends: their “Due date” has passed, typically 10 days ago, and nobody has done them yet. Most are “Fix” (3). They have no time in the file, so they are in no other figure here.");
    expect(plainText(leftOutOverdueText(overdueOf(all, new Set(["A"]))!))).toMatch(/^1 step of 1 case is overdue as the log ends: its “Due date” has passed, typically 5 days ago, and nobody has done it yet\./);
    expect(overdueOf(all, new Set(["Z"]))).toBeNull();
  });
});

describe("round LM-C298: date columns of callouts and of lost property", () => {
  it("have what was agreed as a plan, and that it was agreed as a step", () => {
    expect(["Agreed arrival", "Agreed delivery date", "Vereinbarter Termin"].map(plannedColumnName)).toEqual([true, true, true]);
    expect(["Agreed on", "Agreed at", "Price agreed", "Agreed price", "Vereinbart am"].map(plannedColumnName)).toEqual([false, false, false, false, false]);
    expect(stepsNamedLike("Agreed arrival", ["Reported", "Dispatched", "Arrived", "Working again"])).toEqual([false, false, true, false]);
  });
  it("have what was found put on a shelf, and a record put in a system", () => {
    const day = (at: number) => new Date(START + at * DAY).toISOString().slice(0, 10), ticked = (...names: string[]) => milestoneColumns(["Item no.", ...names], Array.from({ length: 60 }, (_, id) => [`L${100 + id}`, ...names.map((_, at) => day(id + at * 3))]))!.dates.filter(({ step }) => step).map(({ name }) => name);
    expect(ticked("Found on", "Handed in on", "Stored on", "Returned on")).toContain("Stored on");
    expect(ticked("Ordered on", "Paid on", "Stored on", "Closed on")).not.toContain("Stored on");
  });
});

describe("round LM-C298: cases no person works on", () => {
  const names = ["Applied", "Checked", "Approved", "Abandoned", "Approved by itself"], long = (seconds: number) => `${Math.round(seconds / 86_400)} days`;
  const of = (alone: number, took: number) => {
    const traces = Array.from({ length: 300 }, (_, id) => made(id, id % 5 ? [[0, 0, "Web Bot"], [1, 2, "Eva"], [2, 6, "Tom"]] : [[0, 0, "Web Bot"], [alone, took, "Web Bot"]], START + id * DAY));
    const work = wholly(systemWorkSlices(wholly(logCasesSlices(traces, names)), ["Web Bot"], false, UTC_CLOCK, calendarSeconds))!;
    return { endsAt: work.endsAt, said: plainText(withoutPersonSentence(work, long, names)!) };
  };
  it("are those that were given up, where they end so and wait long", () => {
    expect(of(3, 30)).toEqual({ endsAt: 3, said: "20% of the cases (60 of 300) go through without a person: they end with “Abandoned”." });
    // Round RE: however soon they were given up.
    expect(of(3, 1)).toEqual(of(3, 30));
    // Quick ones are what automation is for, and others that end as all do say nothing by it.
    expect(of(4, 1)).toMatchObject({ endsAt: null, said: expect.stringContaining("typically in 1 days; the others take 6 days") });
    expect(of(2, 30).endsAt).toBeNull();
  });
});

describe("round LM-C298: a decision that comes late", () => {
  const names = ["Submitted", "Desk rejected", "Reviewed", "Rejected", "Accepted"], LAST = 420;
  // Three a day: 15% are turned down on the fifth day, half of the others after 150 days. The decision stands in the row that made it.
  let seed = 77;
  const dice = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
  const traces = Array.from({ length: 3 * LAST }, (_, id) => {
    const early = dice() < 0.15, no = dice() < 0.5, all = (early ? [[0, 0], [1, 5]] : [[0, 0], [2, 60], [no ? 3 : 4, 150]]) as [number, number][], trace = made(id, all.filter(([, days]) => id / 3 + days <= LAST), START + id * DAY / 3);
    for (const event of trace.events) if (event.activity !== 0 && event.activity !== 2) (event as { attributes: Record<string, string> }).attributes = { Decision: early || no ? "Reject" : "Accept" };
    return trace;
  });
  it("is not said to have changed as the first ones to have it were quick", () => {
    const changes = wholly(logChangeSlices(traces, wholly(logCasesSlices(traces, names)), attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds));
    const said = [...changes.ends ?? [], ...changes.steps].map((change) => plainText(shareChangeSentence(change, names, String)));
    expect(said.filter((line) => /Decision/.test(line))).toEqual([]);
  });
});
