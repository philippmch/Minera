// Round LM-C95: where the money is: the unfinished cases by step, what waits on an average day, amounts over time and on the map.
import { describe, expect, it } from "vitest";

import { amountKind, amountShort, type ChosenAmount } from "../src/case-amounts";
import { amountOrders, orderCases } from "../src/case-order";
import { runningCaseSlices } from "../src/case-target";
import { caseTable } from "../src/case-table";
import { mapWorthSlices, standingSlices, standingTable, standingTotal, tiedUpSlices, worthOverTime } from "../src/case-worth";
import { guessCsvRoles } from "../src/csv-column-guess";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { casesOfLogSlices } from "../src/flat-cases";
import { edgeKey } from "../src/layout";
import { UTC_CLOCK } from "../src/log-clock";
import { wholly } from "../src/slices";
import { waitTable } from "../src/stat-tables";
import { END, START, type Trace } from "../src/types";
import { workOverTimeCsv, workOverTimeTable } from "../src/components/WorkOverTime";
import { workOverTime, workSplit } from "../src/work-over-time";

const DAY = 86_400, NAMES = ["Order", "Approve", "Pay"];
const at = (day: number) => new Date(Date.UTC(2025, 0, 1) + day * DAY * 1000).toISOString();
/** A case that orders on `day`, then does the other steps after so many days each. */
const order = (id: string, day: number, worth: number | null, ...waits: number[]): Trace => {
  let time = day;
  const attributes: Record<string, string> = { Team: worth !== null && worth > 500 ? "Big" : "Small", ...(worth === null ? {} : { "Order value": String(worth) }) };
  return { case_id: id, attributes, events: [0, ...waits].map((wait, activity) => ({ activity, timestamp: at(time += wait) })) } as unknown as Trace;
};
const calendar = (from: number, to: number) => (to - from) / 1000;
/** 20 finished orders over 40 days, one at "Approve" since yesterday, one stuck at "Order" for a month, one there without an amount. */
const traces = [...Array.from({ length: 20 }, (_, index) => order(`o${index}`, 2 * index, 100, 1, 1)), order("new", 38, 1000, 1), order("stuck", 10, 250), order("bare", 12, null)];
const table = wholly(casesOfLogSlices(traces, NAMES)), values = Float64Array.from(traces, (trace) => Number(trace.attributes?.["Order value"] ?? NaN));
const amount: ChosenAmount = { id: "case:Order value", how: "last", label: "Order value", values };
const end = Date.parse(at(40)), running = wholly(runningCaseSlices(table, end));

describe("round LM-C95: where the unfinished cases are", () => {
  it("counts them at the step they got to, with what they are worth, the most money first", () => {
    const rows = wholly(standingSlices(table, running, end, calendar, amount));
    expect(rows.map((row) => [row.activity, row.cases.map((index) => table.ids[index]), row.long, row.median, row.max, row.worth?.total])).toEqual([
      ["Approve", ["new"], 0, DAY, DAY, 1000], ["Order", ["stuck", "bare"], 2, 29 * DAY, 30 * DAY, 250],
    ]);
    expect(rows[1].since).toEqual([30 * DAY, 28 * DAY]);
    expect(standingTotal(rows)).toEqual({ cases: 3, long: 2, worth: 1250, carrying: 2 });
    expect([...standingTable(rows, "Order value", false).rows][1]).toEqual(["Order", 2, 2, 29 * 24, 30 * 24, 250]);
  });

  it("puts the step with the most cases first in a log without amounts, and says nothing where no case gets to an end", () => {
    const rows = wholly(standingSlices(table, running, end, calendar, null));
    expect(rows.map((row) => [row.activity, row.worth])).toEqual([["Order", null], ["Approve", null]]);
    expect(standingTable(rows, null, true).columns.at(-1)!.header).toBe("Longest there (working hours)");
    expect(wholly(standingSlices(table, new Uint8Array(table.ids.length).fill(2), end, calendar, null))).toEqual([]);
  });

  it("spreads an amount over the days it waits", () => {
    const tied = wholly(tiedUpSlices(table, amount))!;
    // 20 orders of 100 wait a day for approval and another for payment, 1,000 a day for approval, in a log of 40 days.
    expect(tied.waits.get("Order\u0000Approve")).toBeCloseTo((20 * 100 + 1000) / 40);
    expect(tied.steps.get("Approve")).toBeCloseTo(20 * 100 / 40);
    expect(tied.all).toBeCloseTo((20 * 200 + 1000) / 40);
    expect(wholly(tiedUpSlices(table, null))).toBeNull();
    const sheet = waitTable([{ from: "Order", to: "Approve", count: 21, median: DAY, mean: DAY, total: 21 * DAY, share: 1 }], false, undefined, { label: "Order value", tied });
    expect(sheet.columns.at(-1)!.header).toBe("Order value waiting there on an average day");
    expect([...sheet.rows][0].at(-1)).toBeCloseTo(75);
  });
});

describe("round LM-C95: amounts on the map, over time and in the case list", () => {
  it("adds a case up once on each path it takes, also through steps the map leaves off", () => {
    const twice = { ...order("t", 0, 10, 1), events: [0, 1, 0, 1].map((activity, day) => ({ activity, timestamp: at(day) })) } as unknown as Trace;
    const worth = wholly(mapWorthSlices([twice, traces[0], traces[22]], Float64Array.of(10, 100, NaN)));
    expect(worth.edges.get(edgeKey(0, 1))).toBe(110);
    expect(worth.edges.get(edgeKey(1, 0))).toBe(10);
    expect([worth.edges.get(edgeKey(START, 0)), worth.edges.get(edgeKey(2, END)), worth.nodes.get(1), worth.total]).toEqual([110, 100, 110, 110]);
    const without = wholly(mapWorthSlices([traces[0]], Float64Array.of(100), new Set([1])));
    expect([...without.edges.keys()]).toEqual([edgeKey(START, 0), edgeKey(0, 2), edgeKey(2, END)]);
  });

  it("says what the cases of each period are worth, in all and by a value of the cases", () => {
    const work = workOverTime(traces, "month")!, worth = worthOverTime(work, values);
    expect([...worth.started]).toEqual([1600 + 250, 400 + 1000]);
    expect([...worth.finished].reduce((sum, value) => sum + value, 0)).toBe(3250);
    expect(worth.open[1]).toBe(worth.open[0] - worth.finished[0] + worth.started[1]);
    const split = workSplit(traces, work, { kind: "case", key: "Team" }, NAMES), parts = worthOverTime(work, values, split).parts!;
    expect(split.labels).toEqual(["Small", "Big"]);
    expect([...parts.started]).toEqual([1850, 0, 400, 1000]);
    expect(worthOverTime(work, values, workSplit(traces, work, { kind: "step" }, NAMES)).parts).toBeNull();
  });

  it("gives a split's amounts to the downloads as well, and leaves no crumbs where nothing stays open", () => {
    const cents = Float64Array.from(values, (value) => value / 1000 + 0.1), work = workOverTime(traces, "month")!;
    const split = workSplit(traces, work, { kind: "case", key: "Team" }, NAMES), worth = worthOverTime(work, cents, split);
    const sheet = workOverTimeTable(work, undefined, { split, label: "Team" }, { worth, label: "Value" }), headers = sheet.columns.map((column) => column.header);
    expect(headers.slice(-4)).toEqual(["Value of the cases started · Team Small", "Value of the cases started · Team Big", "Value of the cases in progress · Team Small", "Value of the cases in progress · Team Big"]);
    for (const row of sheet.rows) expect(row).toHaveLength(headers.length);
    const csv = workOverTimeCsv(work, undefined, { split, label: "Team" }, { worth, label: "Value" }).trim().split("\n").map((line) => line.split(","));
    expect(csv.every((cells) => cells.length === csv[0].length)).toBe(true);
    expect(csv[csv.length - 1][csv[0].indexOf("Value of the cases open at the end")]).toBe("0");
  });

  it("sorts the cases by it, those without one last, and adds it to the table where no column holds it", () => {
    const of = new Map<unknown, number>(traces.map((trace, index) => [trace, values[index]])), rows = traces.slice(19).map((trace) => ({ trace })), ids = (found: typeof rows) => found.map((row) => row.trace.case_id);
    expect(ids(orderCases(rows, "largest", undefined, null, of))).toEqual(["new", "stuck", "o19", "bare"]);
    expect(ids(orderCases(rows, "smallest", undefined, null, of))).toEqual(["o19", "stuck", "new", "bare"]);
    expect(ids(orderCases(rows, "largest"))).toEqual(["o19", "new", "stuck", "bare"]);
    expect(amountOrders("Order value")[0].label).toBe("Largest Order value first");
    const sheet = caseTable(traces.slice(20), { activities: NAMES, clock: UTC_CLOCK, amount: { header: "Payments (all of a case added up)", of } }), place = sheet.columns.findIndex((column) => column.header.startsWith("Payments"));
    expect([...sheet.rows].map((row) => row[place])).toEqual([1000, 250, null]);
  });

  it("writes amounts short on the map", () => expect([950, 9340.2, 48_230, 1_274_000].map(amountShort)).toEqual(["950", "9,340", "48.2K", "1.27M"]));
});

describe("round LM-C95: exports that carry money open by the right columns", () => {
  const day = (index: number) => `0${1 + (index % 9)}/${10 + (index % 18)}/2025`;

  it("takes when a row was last changed for the time, not a deal's close date that moves with it", () => {
    const names = ["Opportunity Name", "Amount", "Close Date", "From Stage", "To Stage", "Last Modified"], stages = ["Prospecting", "Proposal", "Closed Won"];
    const rows = Array.from({ length: 30 }, (_, index) => [`Deal ${Math.floor(index / 3)}`, "5000", day(index + 4), stages[index % 3 - 1] ?? "", stages[index % 3], day(index)]);
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "Opportunity Name", activityColumn: "To Stage", timestampColumn: "Last Modified" });
  });

  it("takes the kind of booking for the step where the status says the same on nearly every row", () => {
    const names = ["Date", "Type", "Status", "Gross", "Invoice Number"], kinds = ["Express Checkout Payment", "Payment Refund", "General Withdrawal"];
    const rows = Array.from({ length: 30 }, (_, index) => [day(index), kinds[index % 3], index === 7 ? "Pending" : "Completed", "20.00", `INV-${Math.floor(index / 3)}`]);
    expect(guessedCsvRoles(names, rows)).toMatchObject({ caseColumn: "Invoice Number", activityColumn: "Type" });
    // A ticket's type stays the same through it: its status is the step, however often it says "Open".
    const tickets = Array.from({ length: 30 }, (_, index) => [day(index), index < 15 ? "Bug" : "Feature", index % 6 === 5 ? "Closed" : "Open", "1", `T-${Math.floor(index / 6)}`]);
    expect(guessedCsvRoles(names, tickets)).toMatchObject({ activityColumn: "Status" });
  });

  it("knows more amounts by their names", () => {
    for (const name of ["Brutto", "Net", "Debit", "Credit", "Haben", "Estimated value", "Kreditsumme", "金額"]) expect([name, amountKind(name)]).toEqual([name, 2]);
    expect([amountKind("Gross weight"), amountKind("Credit limit"), amountKind("Soll-Zeit")]).toEqual([1, null, null]);
  });
});
