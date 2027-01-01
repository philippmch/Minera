// Round LM-C362: what falls due day by day, week by week and month by month.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OpenAges } from "../src/components/OpenAges";
import { dueByNameSheet, dueListSheet, dueMostText, dueNames, dueNamesText, duePeriodCases, duePlanSlices, dueSheet, type DueUnit } from "../src/due-plan";
import type { FlatCases } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { ageChoiceSlices, duePlanSheets, openAgeSlices, reportAgeSlices } from "../src/open-ages";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";
import { logColumnsText } from "../src/components/LogColumnsLine";
import { tableDimensionSlices } from "../src/cross-table";
import { fileWithRowsNamed, namesBlankRows } from "../src/csv-no-number";

const DAY = 86_400_000, MONDAY = Date.UTC(2026, 6, 13, 9), CUSTOMERS = ["Adler", "Birk", "Celik"];
/** Open invoices due so many days after `end` (past: less). */
const tableOf = (dues: readonly number[], end = MONDAY): FlatCases => ({
  names: ["Invoice sent"], ids: dues.map((_, n) => `R${n}`), offsets: Int32Array.from({ length: dues.length + 1 }, (_, n) => n), steps: new Int32Array(dues.length), starts: null, ends: Float64Array.from(dues, () => end - 400 * DAY),
  dates: new Map([["case:Due date", { label: "Due date", at: Float64Array.from(dues, (due) => (Math.floor(end / DAY) + due + 1) * DAY - 1), named: true, begins: false, days: true }]]),
  columns: new Map([["case:Customer", { label: "Customer", values: CUSTOMERS, of: Uint8Array.from(dues, (_, n) => n % 3), tells: true }]]),
}) as unknown as FlatCases;
const textOf = (said: readonly (string | { b: string })[] | null) => (said ?? []).map((run) => typeof run === "string" ? run : run.b).join("");
const worthOf = (values: readonly number[]) => ({ label: "Amount", values });
function planOf(dues: readonly number[], { unit = null as DueUnit | null, worth = null as readonly number[] | null, end = MONDAY } = {}) {
  const ages = wholly(openAgeSlices(tableOf(dues, end), dues.map((_, n) => n), end, UTC_CLOCK)), due = ages.due![0];
  return { ages, due, plan: wholly(duePlanSlices(ages, due, end, UTC_CLOCK, unit, worth && worthOf(worth))) };
}
const shown = (plan: ReturnType<typeof planOf>["plan"]) => plan!.rows.map((row) => `${row.label}: ${row.at.length}`);

describe("round LM-C362: what falls due when", () => {
  const LIST = [-40, -3, 0, 6, 7, 21, 27, 30];
  it("goes by the weeks of the calendar, those without any too, with what is overdue first", () => {
    const { plan } = planOf(LIST);
    expect(plan!.unit).toBe("week");
    expect(shown(plan)).toEqual(["Overdue: 2", "13 to 19 Jul 2026: 2", "20 to 26 Jul 2026: 1", "27 Jul to 2 Aug 2026: 0", "3 to 9 Aug 2026: 2", "10 to 16 Aug 2026: 1"]);
  });
  it("adds up what is needed by then", () => {
    const { plan } = planOf(LIST, { worth: [100, 50, 10, 20, 30, 40, NaN, -5] });
    expect(plan!.rows.map(({ worth, byThen }) => [worth, byThen])).toEqual([[150, 150], [30, 180], [30, 210], [0, 210], [40, 250], [-5, 245]]);
  });
  it("is told by days where all is due soon, and by months where it is far off", () => {
    expect(shown(planOf([0, 0, 1, 3]).plan)).toEqual(["Mon 13 Jul 2026: 2", "Tue 14 Jul 2026: 1", "Wed 15 Jul 2026: 0", "Thu 16 Jul 2026: 1"]);
    const far = planOf([1, 20, 60, 150, 200]).plan!;
    expect(far.unit).toBe("month");
    expect(far.rows[0].label).toBe("13 to 31 Jul 2026");
    expect(far.rows[1].label).toBe("Aug 2026");
    expect(duePeriodCases(far, far.rows[1])).toBe("open cases whose “Due date” is in Aug 2026");
  });
  it("can be asked for otherwise, and says what lies beyond", () => {
    const { plan } = planOf([0, 1, 2, 40], { unit: "day" });
    expect(plan!.rows).toHaveLength(13);
    expect(plan!.rows[12]).toMatchObject({ label: "after 24 Jul 2026", kind: "later" });
    expect(duePeriodCases(plan!, plan!.rows[12])).toBe("open cases whose “Due date” is after 24 Jul 2026");
    expect(duePeriodCases(plan!, plan!.rows[0])).toBe("open cases whose “Due date” is on Mon 13 Jul 2026");
  });
  it("names both years where a week lies in two, and begins on the last day of one", () => {
    expect(shown(planOf([0, 1, 9], { unit: "week", end: Date.UTC(2026, 11, 27, 9) }).plan)).toEqual(["Sun 27 Dec 2026: 1", "28 Dec 2026 to 3 Jan 2027: 1", "4 to 10 Jan 2027: 1"]);
  });
  it("is not shown for a few, nor where all is due on one day or past", () => {
    expect(planOf([-5, -4, -3, 2, 3]).plan).toBeNull();
    expect(planOf([0, 0, 0, 0, -2]).plan).toBeNull();
  });
  it("says which period stands out", () => {
    const { plan } = planOf([1, 8, 8, 8, 15], { worth: [10, 100, 100, 100, 20] });
    expect(textOf(dueMostText(plan!))).toBe("Of what is not due yet the most falls due 20 to 26 Jul 2026: 300 of 330 in “Amount”, 3 cases.");
    expect(dueMostText(planOf([1, 8, 15]).plan!)).toBeNull();
  });
  it("says whose it is, in the table and the workbook", () => {
    const worth = [100, 50, 10, 20, 30, 40, NaN, -5], { plan, ages, due } = planOf(LIST, { worth }), nameOf = (at: number) => CUSTOMERS[at % 3];
    expect(dueNamesText(dueNames(plan!.rows[0], ages.cases, nameOf, worth), true)).toBe("Adler 100; Birk 50");
    expect(dueNamesText([1, 2, 3, 4].map((n) => ({ name: `C${n}`, cases: n, worth: 0 })), false)).toBe("C1 1; C2 2; 2 others");
    expect([...dueSheet(plan!).rows][1]).toEqual(["13 to 19 Jul 2026", 2, 4, 30, 180]);
    const by = [...dueByNameSheet(plan!, "Customer", ages.cases, nameOf, worth).rows];
    expect(by[0]).toEqual(["Adler", 100, 20, 0, 0, 0, 0, 120]);
    expect(by[by.length - 1]).toEqual(["All", 150, 30, 30, 0, 40, -5, 245]);
    const list = [...dueListSheet(plan!, due, { ids: tableOf(LIST).ids, cases: ages.cases, end: MONDAY, clock: UTC_CLOCK }, "Customer", nameOf, worth).rows];
    expect(list[0]).toEqual(["R0", "Adler", { date: Date.UTC(2026, 5, 3) }, "Overdue", 40, 100]);
    expect(list[7]).toEqual(["R7", "Birk", { date: Date.UTC(2026, 7, 12) }, "10 to 16 Aug 2026", null, -5]);
  });
  it("is in the report's workbook, by customer and case by case", () => {
    const cases = { table: tableOf(LIST), end: MONDAY }, open = LIST.map((_, n) => n), traces = LIST.map((_, n) => ({ case_id: `R${n}`, attributes: {}, events: [] })) as unknown as Trace[], amount = worthOf([100, 50, 10, 20, 30, 40, 60, 70]);
    const ages = wholly(reportAgeSlices(cases, traces, open, amount, undefined, UTC_CLOCK))!, sheets = wholly(duePlanSheets(ages, cases, traces, open, amount, UTC_CLOCK));
    expect(sheets.map(({ name }) => name)).toEqual(["When the open cases fall due", "Due by Customer", "Due one by one"]);
    expect(ages.plan!.rows[0]).toMatchObject({ worth: 150 });
    expect([...sheets[2].rows]).toHaveLength(8);
  });
  it("stands on Timing below the ages", () => {
    const html = renderToStaticMarkup(createElement(OpenAges, { open: LIST.map((_, n) => n), cases: { table: tableOf(LIST), running: new Uint8Array(8).fill(1), end: MONDAY }, traces: LIST.map((_, n) => ({ case_id: `R${n}`, attributes: {}, events: [{ activity: 0, timestamp: "" }] })) as unknown as Trace[], clock: UTC_CLOCK, amount: null, small: true }));
    expect(html).toContain("When the open cases fall due");
    expect(html).toContain("27 Jul to 2 Aug 2026");
    expect(html).toContain("week by week");
  });
});

describe("round LM-C362: whose the open cases are", () => {
  it("comes before what kind of document they are", () => {
    const table = { ...tableOf([1, 2, 3, 4, 5, 6]), columns: new Map([["case:Document Type", { label: "Document Type", values: ["RV", "DZ"], of: Uint8Array.from([0, 1, 0, 0, 1, 0]), tells: true }], ["case:Customer", { label: "Customer", values: ["10034", "10017"], of: Uint8Array.from([0, 0, 1, 1, 0, 1]), tells: true }]]) } as unknown as FlatCases;
    const ages = wholly(openAgeSlices(table, [0, 1, 2, 3, 4, 5], MONDAY, UTC_CLOCK)), traces = table.ids.map((id) => ({ case_id: id, attributes: {}, events: [] })) as unknown as Trace[];
    expect(wholly(ageChoiceSlices(table, traces, ages)).map(({ label }) => label)).toEqual(["Customer", "Document Type", "the step they are at"]);
  });
});

describe("round LM-C362: what falls due when, on Tables", () => {
  it("is a column for each week", () => {
    const dues = [-40, -3, 0, 6, 7, 21, 27, 30], table = tableOf(dues), at = Float64Array.from(dues, () => MONDAY - 400 * DAY);
    const found = wholly(tableDimensionSlices([], { first: at, last: at, seconds: new Float64Array(dues.length) } as never, new Uint8Array(dues.length).fill(1), UTC_CLOCK, { table, end: MONDAY })), weeks = found.find(({ id }) => id === "due:week")!;
    expect(weeks.label).toBe("Week of their “Due date”");
    expect(weeks.groups.map(({ id, cases }) => [id, cases])).toEqual([["Overdue", 2], ["13 to 19 Jul 2026", 2], ["20 to 26 Jul 2026", 1], ["27 Jul to 2 Aug 2026", 0], ["3 to 9 Aug 2026", 2], ["10 to 16 Aug 2026", 1]]);
    expect(weeks.groups[1].name.words).toBe("cases whose “Due date” is 13 to 19 Jul 2026");
    expect(dues.map((_, index) => weeks.groups[1].holds!(index))).toEqual(dues.map((due) => due === 0 || due === 6));
  });
});

describe("round LM-C362: bills without a number", () => {
  const names = ["Num", "Vendor", "Due date", "Open balance"], rows = [["1020", "Birk", "2026-07-13", "10"], ["", "Birk", "2026-07-14", "20"], ["1022", "Adler, Ltd", "2026-07-15", "30"], ["1023", "Adler, Ltd", "2026-07-15", "30"], ["1024", "Celik", "2026-07-15", "30"]];
  it("are items of their own, named by their day and amount, and a line of totals is none", async () => {
    expect(namesBlankRows(names, rows, "Num")).toBe(true);
    const text = [names, ...rows, ["", "", "", "120"]].map((row) => row.map((cell) => cell.includes(",") ? `"${cell}"` : cell).join(",")).join("\n"), made = await fileWithRowsNamed(new File([text], "bills.csv"), ",", "Num"), lines = (await made.file.text()).trim().split("\n");
    expect(made.count).toBe(1);
    expect(lines[2]).toBe('"No number (2026-07-14, 20)",Birk,2026-07-14,20');
    expect(lines[3]).toBe('1022,"Adler, Ltd",2026-07-15,30');
    expect(lines[6]).toBe(",,,120");
  });
  it("keep their names in next week's list, and two alike are two", async () => {
    const wide = ["Date", "Num", "Vendor", "Due date", "Amount", "Open balance"], list = (open: string) => [wide, ["05/20/2026", "", "Birk", "06/19/2026", "543.62", open], ["05/20/2026", "", "Adler", "06/19/2026", "543.62", "543.62"]].map((row) => row.join(",")).join("\n");
    for (const open of ["543.62", "100.00"]) expect((await (await fileWithRowsNamed(new File([list(open)], "bills.csv"), ",", "Num")).file.text()).match(/No number[^"]*/g)).toEqual(["No number (05/20/2026, 543.62)", "No number (05/20/2026, 543.62) (2)"]);
  });
  it("leave the file as it is where each row has one", async () => {
    const file = new File(["Num,Vendor\n1,Birk\n"], "bills.csv");
    expect(await fileWithRowsNamed(file, ",", "Num")).toEqual({ file, count: 0 });
  });
  it("are looked for in lists of bills alone, where few have none", () => {
    expect(namesBlankRows(["Order", "Vendor", "Due date", "Open balance"], rows, "Order")).toBe(false);
    expect(namesBlankRows(["Num", "Vendor", "City", "Open balance"], rows, "Num")).toBe(false);
    expect(namesBlankRows(names, rows.map((row, at) => at < 3 ? ["", ...row.slice(1)] : row), "Num")).toBe(false);
  });
  it("are told of beside the columns", () => {
    const said = (unnumbered: number) => logColumnsText({ caseColumn: "Num + Vendor" }, null, undefined, undefined, undefined, false, { roles: { caseColumn: "Num" }, unnumbered });
    expect(said(4)).toBe("Read with case from “Num + Vendor”. 4 rows have no “Num”: each is a case of its own, called “No number” with its date and amount.");
    expect(said(1)).toContain("1 row has no “Num”: it is a case of its own");
  });
});
