import { describe, expect, it } from "vitest";
import { columnLetters, crc32, decimalMark, sheetName, tableTsv, wallClockMs, xlsxBlob, type SheetTable } from "../src/sheet-export";
import { workbookSheets, xlsxTable } from "../src/xlsx-table";
import { activityTable, caseDurationTable, handoverTable, pathTable, resourceTable, variantTable, waitTable } from "../src/stat-tables";
import { attributeCell, logSheet } from "../src/log-csv";
import { logColumnsText } from "../src/components/LogColumnsLine";
import { edgeKey } from "../src/layout";
import type { MineraExport, Trace } from "../src/types";

const bytes = async (blob: Blob) => await blob.arrayBuffer();

const data = {
  dataset: "orders.csv", trace_count: 4, event_count: 11,
  activities: [
    { name: "Create", count: 4, start_count: 4, end_count: 0, rework_cases: 0 },
    { name: "Approve", count: 3, start_count: 0, end_count: 0, rework_cases: 0 },
    { name: "Ship", count: 4, start_count: 0, end_count: 4, rework_cases: 0 },
  ],
  edges: [{ source: 0, target: 1, count: 3 }, { source: 1, target: 2, count: 3 }, { source: 0, target: 2, count: 1 }],
  variants: [
    { activities: [0, 1, 2], count: 3, duration: { count: 3, total: 3 * 7200, mean: 7200, median: 7200, min: 3600, max: 10800 } },
    { activities: [0, 2], count: 1, duration: { count: 1, total: 1800, mean: 1800, median: 1800, min: 1800, max: 1800 } },
  ],
  performance: {
    timed_traces: 4, case_duration: { count: 4, total: 0, mean: 0, median: 0, min: 0, max: 0 },
    edges: [
      { source: 0, target: 1, stats: { count: 3, total: 5400, mean: 1800, median: 1800, min: 900, max: 2700 } },
      { source: 1, target: 2, stats: { count: 3, total: 10800, mean: 3600, median: 3600, min: 3600, max: 3600 } },
      { source: 0, target: 2, stats: { count: 1, total: 1800, mean: 1800, median: 1800, min: 1800, max: 1800 } },
    ],
  },
  resources: {
    resources: [{ name: "Ann", event_count: 6 }, { name: "Bob", event_count: 5 }],
    handovers: [{ source: 0, target: 1, count: 4 }, { source: 1, target: 1, count: 2 }],
    total_handovers: 6,
  },
} as unknown as MineraExport;

describe("statistics tables as Excel workbooks (round LM-C13)", () => {
  it("writes a workbook Minera's own reader and Excel's layout agree on", async () => {
    const table: SheetTable = {
      name: "Waits: A/B?",
      columns: [{ header: "From" }, { header: "Times", kind: "count" }, { header: "Median (hours)", kind: "hours" }, { header: "Share", kind: "percent" }, { header: "First", kind: "date" }],
      rows: [["Größe & <Prüfung>", 3, 1.5, 0.25, Date.UTC(2024, 2, 31, 2, 30)], ["Ship", 1, null, 1, null]],
    };
    const sheets = await workbookSheets(await bytes(await xlsxBlob([table, { name: "Waits: A/B?", columns: [{ header: "x" }], rows: [] }])));
    expect(sheets.map((sheet) => sheet.name)).toEqual(["Waits  A B", "Waits  A B 2"]);
    expect(sheets[0].rows).toEqual([
      ["From", "Times", "Median (hours)", "Share", "First"],
      ["Größe & <Prüfung>", "3", "1.5", "0.25", "2024-03-31 02:30:00"],
      ["Ship", "1", "", "1"],
    ]);
  });

  it("names columns and sheets as Excel does", () => {
    expect([0, 25, 26, 51, 52, 701, 702].map(columnLetters)).toEqual(["A", "Z", "AA", "AZ", "BA", "ZZ", "AAA"]);
    expect(sheetName("a".repeat(40))).toHaveLength(31);
    expect(sheetName("Cases", new Set(["cases"]))).toBe("Cases 2");
    expect(crc32([new TextEncoder().encode("123456789")])).toBe(0xcbf43926);
  });

  it("copies with the reader's decimal mark, quoting cells Excel would split", () => {
    expect(decimalMark("de-DE")).toBe(",");
    expect(decimalMark("en-US")).toBe(".");
    const table: SheetTable = { name: "t", columns: [{ header: "Step" }, { header: "Hours", kind: "hours" }, { header: "Share", kind: "percent" }, { header: "At", kind: "date" }],
      rows: [["Ship\tfast", 1.23456, 0.125, Date.UTC(2024, 0, 2, 3, 4, 5)], ['say "hi"', null, null, null]] };
    expect(tableTsv(table, "de-DE")).toBe('Step\tHours\tShare\tAt\r\n"Ship\tfast"\t1,2346\t12,5%\t2024-01-02 03:04:05\r\n"say ""hi"""\t\t\t\r\n');
    expect(tableTsv(table, "en-US").split("\r\n")[1]).toBe('"Ship\tfast"\t1.2346\t12.5%\t2024-01-02 03:04:05');
  });

  it("lists every activity, path and variant with durations in hours", () => {
    const activities = activityTable(data);
    expect(activities.columns.map((column) => column.header)).toEqual(["Activity", "Events", "Share of events", "Cases starting with it", "Cases ending with it", "Cases repeating it"]);
    expect([...activities.rows][0]).toEqual(["Create", 4, 4 / 11, 4, 0, 0]);
    const paths = pathTable(data, new Map([[edgeKey(1, 2), { count: 3, total: 3, mean: 1200, median: 900, min: 0, max: 0 }]]));
    expect(paths.columns.map((column) => column.header)).toEqual(["From", "To", "Times", "Median wait (hours)", "Mean wait (hours)", "Longest wait (hours)", "Median wait (working hours)", "Mean wait (working hours)"]);
    expect([...paths.rows]).toEqual([
      ["Create", "Approve", 3, 0.5, 0.5, 0.75, null, null],
      ["Approve", "Ship", 3, 1, 1, 1, 0.25, 1200 / 3600],
      ["Create", "Ship", 1, 0.5, 0.5, 0.5, null, null],
    ]);
    expect([...pathTable(data).rows][0]).toHaveLength(6);
    expect([...variantTable(data).rows]).toEqual([
      [1, 3, 0.75, 0.75, 3, 2, 2, "Create → Approve → Ship"],
      [2, 1, 0.25, 1, 2, 0.5, 0.5, "Create → Ship"],
    ]);
  });

  it("lists resources and handovers, work passed to oneself only on request", () => {
    expect([...resourceTable(data).rows]).toEqual([["Ann", 6, 6 / 11], ["Bob", 5, 5 / 11]]);
    expect([...handoverTable(data, false).rows]).toEqual([["Ann", "Bob", 4]]);
    expect([...handoverTable(data, true).rows]).toEqual([["Ann", "Bob", 4], ["Bob", "Bob", 2]]);
  });

  it("lists every case of the Timing view with its first and last time on the log's clock", () => {
    const traces = [
      { case_id: "C1", events: [{ activity: 0, timestamp: "2024-03-01T09:00:00+01:00" }, { activity: 2, timestamp: "2024-03-01T17:00:00+01:00" }] },
      { case_id: "C2", events: [{ activity: 0, timestamp: "2024-03-02T10:00:00+01:00" }] },
    ] as Trace[];
    const table = caseDurationTable(traces, [{ caseId: "C1", seconds: 4 * 3600, events: 2 }, { caseId: "C2", seconds: 0, events: 1 }], [{ caseId: "C1", seconds: 8 * 3600, events: 2 }, { caseId: "C2", seconds: 0, events: 1 }]);
    expect(table.columns.map((column) => column.header)).toEqual(["Case", "Duration (working hours)", "Duration (calendar hours)", "Events", "First event", "Last event"]);
    expect([...table.rows][0]).toEqual(["C1", 4, 8, 2, Date.UTC(2024, 2, 1, 9), Date.UTC(2024, 2, 1, 17)]);
    expect(waitTable([{ from: "A", to: "B", count: 2, median: 3600, mean: 5400, total: 10800, share: 1 }], false).columns[3].header).toBe("Median wait (hours)");
  });
});

describe("the event log as an Excel workbook (round LM-C13)", () => {
  const traces = [
    { case_id: "00123", attributes: { amount: "1250.50", customer: "Müller" }, events: [
      { activity: 0, timestamp: "2024-03-01T09:00:00+01:00", resource: "561", attributes: { start: "2024-03-01T08:30:00+01:00", note: "=SUM(A1)" } },
      { activity: 1, timestamp: "2024-03-04T10:15:30.250+01:00", resource: "Bob" },
    ] },
  ] as unknown as Trace[];

  it("types amounts as numbers and times as dates, keeping ids as text", () => {
    expect(attributeCell("1250.50")).toBe(1250.5);
    expect(attributeCell("00123")).toBe("00123");
    expect(attributeCell("12345678901234567")).toBe("12345678901234567");
    expect(attributeCell("2024-03-01 08:30")).toEqual({ date: Date.UTC(2024, 2, 1, 8, 30) });
    expect(attributeCell("")).toBeNull();
    expect(wallClockMs("2024-03-04T10:15:30.250+01:00")).toBe(Date.UTC(2024, 2, 4, 10, 15, 30, 250));
  });

  it("reopens in Minera with the same cases, steps and wall-clock times", async () => {
    const sheet = logSheet(traces, ["Create", "Ship"]);
    expect(sheet.columns.map((column) => column.header)).toEqual(["case_id", "activity", "timestamp", "resource", "start", "note", "case:amount", "case:customer"]);
    const table = await xlsxTable(await bytes(await xlsxBlob([sheet])));
    expect(table.csv.split("\n")).toEqual([
      "case_id,activity,timestamp,resource,start,note,case:amount,case:customer",
      "00123,Create,2024-03-01 09:00:00,561,2024-03-01 08:30:00,=SUM(A1),1250.5,Müller",
      "00123,Ship,2024-03-04 10:15:30.250,Bob,,,1250.5,Müller",
      "",
    ]);
  });

  it("refuses a log longer than a sheet, in words", async () => {
    const many = { name: "Events", columns: [{ header: "n", kind: "count" as const }], rows: { *[Symbol.iterator]() { for (let i = 0; i < 1_048_576; i++) yield [i]; } } };
    await expect(xlsxBlob([many])).rejects.toThrow(/more than 1,048,575 rows.*CSV/);
  }, 60_000);
});

describe("the columns line names the start column (round LM-C13)", () => {
  it("adds each step's start when a start column is used", () => {
    const roles = { caseColumn: "Case", activityColumn: "Step", timestampColumn: "End" };
    expect(logColumnsText(roles, "Start")).toBe("Read with case from “Case”, activity from “Step”, timestamp from “End” and each step's start from “Start”.");
    expect(logColumnsText(roles, null)).toBe("Read with case from “Case”, activity from “Step” and timestamp from “End”.");
    expect(logColumnsText({ ...roles, timestampColumn: "Start" }, "Start")).toBe("Read with case from “Case”, activity from “Step” and timestamp from “Start”.");
  });
});

describe("a case's date is not each step's start (round LM-C13)", () => {
  it("leaves out a start-like column that keeps one value through each case", async () => {
    const { findStartSource, caseLevelColumn } = await import("../src/step-durations");
    const ev = (activity: number, created: string, changed: string) => ({ activity, timestamp: changed, attributes: { Created: created } });
    const tickets = [
      { case_id: "T1", events: [ev(0, "2024-04-18 08:16:00", "2024-04-18 08:16:00"), ev(1, "2024-04-18 08:16:00", "2024-04-18 13:17:20")] },
      { case_id: "T2", events: [ev(0, "2024-04-19 09:00:00", "2024-04-19 09:00:00"), ev(1, "2024-04-19 09:00:00", "2024-04-20 10:00:00")] },
    ] as unknown as Trace[];
    expect(caseLevelColumn(tickets, "Created")).toBe(true);
    expect(findStartSource(tickets)).toBeNull();
    const steps = [
      { case_id: "T1", events: [ev(0, "2024-04-18 07:41:00", "2024-04-18 08:16:00"), ev(1, "2024-04-18 11:57:20", "2024-04-18 13:17:20")] },
      { case_id: "T2", events: [ev(0, "2024-04-19 08:30:00", "2024-04-19 09:00:00"), ev(1, "2024-04-20 09:10:00", "2024-04-20 10:00:00")] },
    ] as unknown as Trace[];
    expect(caseLevelColumn(steps, "Created")).toBe(false);
    expect(findStartSource(steps)).toEqual({ kind: "column", key: "Created", dayFirst: false });
  });
});
