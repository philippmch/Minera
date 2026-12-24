// Round LM-C152: exports of one process that follow each other: what became of the cases, those carried over, steps renamed.
import { describe, expect, it } from "vitest";

import { carriedOverSlices } from "../src/carried-over";
import { caseSpanSlices, everyGroup, startGrouping } from "../src/case-groups";
import { runningCaseSlices } from "../src/case-target";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { groupOverview } from "../src/group-overview";
import { casePeriodSlices } from "../src/log-parts";
import { renamedMidwaySlices } from "../src/renamed-midway";
import { joinLogSlices, type FlatCases } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { sinceExportSlices, sinceHead, sinceRows, sinceTables, type SinceExport } from "../src/since-export";
import { wholly } from "../src/slices";

const DAY = 86_400_000, HOUR = 3_600_000, START = Date.UTC(2026, 9, 1), END = START + 30 * DAY;
type Event = [step: string, at: number];
const tableOf = (cases: readonly [string, readonly Event[]][], names = ["Created", "Assigned", "Closed"]): FlatCases => {
  const steps: number[] = [], ends: number[] = [], offsets = new Int32Array(cases.length + 1), own = [...names];
  cases.forEach(([, events], index) => { for (const [step, at] of events) { if (!own.includes(step)) own.push(step); steps.push(own.indexOf(step)); ends.push(at); } offsets[index + 1] = steps.length; });
  return { names: own, ids: cases.map(([id]) => id), offsets, steps: Int32Array.from(steps), ends: Float64Array.from(ends), starts: null };
};
/** 60 tickets, two a day, each closed after six days; `until`: when they are exported. */
const ticket = (index: number): Event[] => { const at = START + index * 12 * HOUR; return [["Created", at], ["Assigned", at + DAY], ["Closed", at + 6 * DAY]]; };
const exported = (until: number, change: (id: string, events: Event[]) => Event[] | null = (_, events) => events) => tableOf(Array.from({ length: 120 }, (_, index): [string, Event[] | null] => {
  const id = `T-${index}`, events = ticket(index).filter(([, at]) => at <= until);
  return [id, events.length ? change(id, events) : null];
}).filter((item): item is [string, Event[]] => item[1] !== null));

const since = (first: FlatCases, second: FlatCases, same: readonly (readonly [string, string])[] = []) => {
  const log = (table: FlatCases) => ({ table, clock: UTC_CLOCK }), both = wholly(joinLogSlices(log(first), log(second), same)), running = new Uint8Array(both.table.ids.length);
  running.set(wholly(runningCaseSlices(first))); running.set(wholly(runningCaseSlices(second)), first.ids.length);
  return { found: wholly(sinceExportSlices(both, running, (from, to) => (to - from) / 1000)), both };
};
const ids = ({ found, both }: ReturnType<typeof since>, kind: Parameters<SinceExport["cases"]["get"]>[0]) => (found!.cases.get(kind) ?? []).map((index) => both.table.ids[index]);
const rows = ({ found, both }: ReturnType<typeof since>, filtered: [boolean, boolean] = [false, false]) => sinceRows(found!, both.table.names, { day: "31 Oct 2026", duration: (seconds) => `${seconds / 86_400} days`, filtered });

const october = exported(END);
/** November's export: one stands still, one is gone, one came back, one has a step entered afterwards, one was missing before. */
const november = exported(END + 30 * DAY, (id, events) => id === "T-55" ? events.filter(([, at]) => at <= END) : id === "T-57" ? null
  : id === "T-3" ? [...events, ["Reopened", END + 2 * DAY], ["Closed", END + 3 * DAY]] : id === "T-7" ? [events[0], ["Escalated", events[0][1] + HOUR], ...events.slice(1)] : events);

describe("round LM-C152: what became of the cases since the export before", () => {
  it("tells those open then by whether they are over, stand still or are gone, and what is new", () => {
    const told = since(october, november);
    expect(told.found).toMatchObject({ earlier: 0, at: END });
    // Tickets 49 to 59 were created and not closed by then; so was the 60th, at the moment the export ends.
    expect(told.found!.wereOpen).toBe(12);
    expect(ids(told, "still")).toEqual(["T-55"]);
    expect(ids(told, "gone")).toEqual(["T-57"]);
    expect(ids(told, "finished")).toHaveLength(10);
    expect(ids(told, "again")).toEqual(["T-3"]);
    expect(told.found!.changed.map((index) => told.both.table.ids[index])).toEqual(["T-7"]);
    expect(ids(told, "newOver").length + ids(told, "newOpen").length).toBe(59);
    expect(sinceHead(told.found!)).toBe("10 of the 12 cases open then are over now");
  });
  it("says the same whichever of the two is open, and keeps cases by the later one", () => {
    const one = since(october, november), other = since(november, october);
    expect(other.found!.earlier).toBe(1);
    expect(rows(other).map(({ what, cases, more }) => [what, cases.length, more])).toEqual(rows(one).map(({ what, cases, more }) => [what, cases.length, more]));
    expect(rows(one).find(({ what }) => what === "Open then, no step since")).toMatchObject({ of: 12, more: "1 at “Assigned”", keep: "open on 31 Oct 2026 and without a step since" });
    expect(rows(one).find(({ what }) => what === "Open then, not in the later export")!.keep).toBeNull();
  });
  it("tells a case that was missing, but not where the filters left it out", () => {
    const less = exported(END, (id, events) => id === "T-20" ? null : events), missed = "Only in the later export, though started before";
    expect(rows(since(less, november)).find(({ what }) => what === missed)!.cases).toHaveLength(1);
    expect(rows(since(less, november), [true, false]).map(({ what }) => what)).not.toContain(missed);
    expect(rows(since(october, november), [false, true]).map(({ what }) => what)).not.toContain("Open then, not in the later export");
  });
  it("reads a step renamed since as the same, and a workbook's seconds as no change", () => {
    const renamed: FlatCases = { ...november, names: november.names.map((name) => name === "Assigned" ? "In work" : name), ends: november.ends.map((time) => time + 20_000) };
    expect(since(october, renamed).found!.changed.length).toBeGreaterThan(40);
    expect(since(october, renamed, [["Assigned", "In work"]]).found!.changed).toHaveLength(1);
  });
  it("says nothing of logs that have no cases in common, or end together", () => {
    expect(since(october, { ...november, ids: november.ids.map((id) => `N${id}`) }).found).toBeNull();
    expect(since(october, october).found).toBeNull();
  });
  it("holds the cases in the workbook, each with what it did", () => {
    const told = since(october, november), tables = sinceTables(rows(told), told.both.table);
    expect(tables.map(({ name }) => name)).toEqual(["Since the earlier export", "Cases since then"]);
    expect([...tables[1].rows]).toContainEqual(["T-57", "Open then, not in the later export"]);
    expect(sinceTables([], told.both.table)).toEqual([]);
  });
});

const seconds = (from: number, to: number) => (to - from) / 1000, carried = (table: FlatCases) => wholly(carriedOverSlices(wholly(caseSpanSlices(table, seconds))));
/** 400 orders, one every six hours, that take from a day to twenty. */
const order = (index: number): Event[] => { const at = START + index * 6 * HOUR, days = 1 + index * 7 % 20; return [["Ordered", at], ["Packed", at + days * DAY / 2], ["Sent", at + days * DAY]]; };
const orders = (from: number, holds: (events: Event[]) => boolean = () => true) => tableOf(Array.from({ length: 400 - from }, (_, index): [string, Event[]] => [`O-${from + index}`, order(from + index)]).filter(([, events]) => holds(events)), []);

describe("round LM-C152: cases carried over into an export", () => {
  const from = START + 40 * DAY, touched = orders(0, (events) => events.some(([, at]) => at >= from));
  it("are those started before its time and still open then", () => {
    const found = carried(touched)!;
    expect(found.at).toBeGreaterThanOrEqual(from);
    expect([...found.cases].every((index) => touched.ends[touched.offsets[index]] < found.at)).toBe(true);
    expect(found.cases.length).toBeGreaterThan(30);
  });
  it("are none where every case is in the log, or its events are cut at its start", () => {
    expect(carried(orders(0))).toBeNull();
    expect(carried(orders(160))).toBeNull();
    const cut = orders(0, (events) => events.some(([, at]) => at >= from)), cases = cut.ids.map((id, index): [string, Event[]] => [id, Array.from(cut.steps.subarray(cut.offsets[index], cut.offsets[index + 1]), (step, at): Event => [cut.names[step], cut.ends[cut.offsets[index] + at]]).filter(([, at]) => at >= from)]);
    expect(carried(tableOf(cases, []))).toBeNull();
  });
  it("belong to no period a change is told by", () => {
    const { cases } = carried(touched)!, when = wholly(casePeriodSlices(touched, UTC_CLOCK, seconds))!;
    expect([...cases].every((index) => when.of[index] === -1)).toBe(true);
    expect(when.of.filter((period) => period >= 0)).toHaveLength(touched.ids.length - cases.length);
  });
  it("make their weeks stand out nowhere where periods are side by side", () => {
    const rows = (table: FlatCases) => groupOverview(table, everyGroup(startGrouping(wholly(caseSpanSlices(table, seconds)), UTC_CLOCK, null)!), seconds, true)!;
    const found = rows(touched), early = found.rows.filter((row) => row.early);
    expect(early.length).toBeGreaterThan(0);
    expect(early.every((row) => row.unfinished && !row.apart && Date.parse(row.from!) < from)).toBe(true);
    expect(found.standOut.filter((id) => early.some((row) => row.id === id))).toEqual([]);
    expect(rows(orders(0)).rows.some((row) => row.early)).toBe(false);
  });
});

describe("round LM-C152: a step renamed while the log goes on", () => {
  const change = START + 50 * DAY;
  const renamed = (name: (step: string, at: number, index: number) => string) => tableOf(Array.from({ length: 400 }, (_, index): [string, Event[]] => [`O-${index}`, order(index).map(([step, at]): Event => [name(step, at, index), at])]), []);
  const found = (table: FlatCases) => wholly(renamedMidwaySlices(table)).map(({ from, to }) => [table.names[from], table.names[to]]);
  it("is found by when each name is used and what comes before and after it", () => {
    const table = renamed((step, at) => step === "Packed" && at >= change ? "Made ready" : step), [pair] = wholly(renamedMidwaySlices(table));
    expect(found(table)).toEqual([["Packed", "Made ready"]]);
    expect(pair.until).toBeLessThan(change);
    expect(pair.since).toBeGreaterThanOrEqual(change);
  });
  it("is found where a neighbour was renamed as well", () => {
    expect(found(renamed((step, at) => at < change ? step : step === "Packed" ? "Made ready" : step === "Sent" ? "Shipped" : step)).sort()).toEqual([["Packed", "Made ready"], ["Sent", "Shipped"]]);
  });
  it("is none where both names are used side by side, or at another place", () => {
    expect(found(renamed((step, _, index) => step === "Packed" && index % 2 ? "Made ready" : step))).toEqual([]);
    const moved = tableOf(Array.from({ length: 400 }, (_, index): [string, Event[]] => { const events = order(index); return [`O-${index}`, events[1][1] < change ? events : [events[0], events[2], ["Reviewed", events[2][1] + HOUR]]]; }), []);
    expect(found(moved)).toEqual([]);
  });
  it("is one step beside a log that has only one of the names", () => {
    const table = renamed((step, at) => step === "Packed" && at >= change ? "Made ready" : step), log = (own: FlatCases) => ({ table: own, clock: UTC_CLOCK });
    for (const [one, two] of [[table, orders(0)], [orders(0), table]]) {
      const { table: both, only } = wholly(joinLogSlices(log(one), log(two), [["Packed", "Made ready"]]));
      expect(new Set(Array.from(both.steps, (step) => both.names[step])).size).toBe(3);
      expect(only).toEqual([[], []]);
    }
  });
});

describe("round LM-C152: a machine's log sorted by machine", () => {
  const row = (index: number, machine: string) => [machine, `2026-09-07 ${String(6 + Math.floor(index / 60)).padStart(2, "0")}:${String(index % 60).padStart(2, "0")}:00`, ["Load", "Fill", "Cap"][index % 3], ["Ivo", "Mina"][index % 5 % 2], ["Cola", "Water", "Juice"][Math.floor(index / 9) % 3]];
  it("goes by the machine, though the rows looked at name one only", () => {
    const names = ["machine", "timestamp", "state", "operator", "product"], rows = Array.from({ length: 200 }, (_, index) => row(index, "Filler 1"));
    expect(guessedCsvRoles(names, rows)).toMatchObject({ caseColumn: "machine", activityColumn: "state", timestampColumn: "timestamp", resourceColumn: "operator" });
    // An order's number is the case all the same.
    expect(guessedCsvRoles([...names, "order_id"], rows.map((own, index) => [...own, `A-${100 + Math.floor(index / 9)}`])).caseColumn).toBe("order_id");
  });
});
