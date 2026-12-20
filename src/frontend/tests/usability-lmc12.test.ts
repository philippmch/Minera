import { describe, expect, it } from "vitest";
import { sheetLogScore, workbookSheets, xlsxCsv, xlsxTable } from "../src/xlsx-table";
import { openableLogFile, workbookNote, workbookNoteText, workbookSheetFile } from "../src/opened-log-file";
import { textTimeExample, textTimesReader, tracesCsv } from "../src/text-times";
import { caseLevelDate, guessCsvRoles } from "../src/csv-column-guess";
import { startingCsvRoles } from "../src/components/CsvColumnPicker";
import { logColumnRoles, logColumnsText } from "../src/components/LogColumnsLine";
import { xesExportQuery } from "../src/api";
import type { Trace } from "../src/types";

const nodeModule = (name: string): Promise<unknown> => import(/* @vite-ignore */ name);
const { readFileSync } = await nodeModule("node:fs") as { readFileSync(path: string): Uint8Array };
const { fileURLToPath } = await nodeModule("node:url") as { fileURLToPath(url: string): string };
// Sheets: "Lists" (hidden lookup), "Info" (report title lines), "Summary" (a pivot of counts), then the log split
// over "2023" (2 cases) and "2024" (1 case) with the same columns.
const workbookBytes = () => {
  const bytes = readFileSync(fileURLToPath(new URL("./fixtures/orders-workbook.xlsx", import.meta.url).href));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
};

describe("the sheet with the log (round LM-C12)", () => {
  it("skips a title sheet, a pivot and a hidden list, and joins the sheets of one log", async () => {
    const sheets = await workbookSheets(workbookBytes());
    expect(sheets.map(sheet => [sheet.name, sheet.hidden])).toEqual([["Lists", true], ["Info", false], ["Summary", false], ["2023", false], ["2024", false]]);
    const table = await xlsxTable(workbookBytes());
    expect(table.opened).toEqual(["2023", "2024"]);
    expect(table.rows).toBe(6);
    expect(table.others).toEqual([{ name: "Info", rows: 2 }, { name: "Summary", rows: 2 }]);
    expect(table.csv.split("\n")).toEqual([
      "Case ID,Activity,Resource,Time",
      "C1,Create,R1,2023-03-01 09:00:00", "C1,Ship,R2,2023-03-02 11:00:00",
      "C2,Create,R1,2023-03-02 09:00:00", "C2,Ship,R2,2023-03-03 11:00:00",
      "C3,Create,R1,2024-03-01 09:00:00", "C3,Ship,R2,2024-03-02 11:00:00", "",
    ]);
  });

  it("opens one named sheet alone", async () => {
    expect((await xlsxCsv(workbookBytes(), "2024")).split("\n")).toEqual(["Case ID,Activity,Resource,Time", "C3,Create,R1,2024-03-01 09:00:00", "C3,Ship,R2,2024-03-02 11:00:00", ""]);
    expect(await xlsxCsv(workbookBytes(), "Summary")).toBe("Activity,Count\nCreate,3\nShip,3\n");
    await expect(xlsxTable(workbookBytes(), "Nope")).rejects.toThrow(/no sheet “Nope”/);
  });

  it("ranks dated, wide, long sheets first", () => {
    expect(sheetLogScore([["Activity", "Count"], ["A", "3"], ["B", "4"]])).toEqual([0, 0, 2]);
    expect(sheetLogScore([["Report"], ["Generated", "2024-05-01"], ["Rows", "6"]])).toEqual([0, 0, 2]);
    expect(sheetLogScore([["Title"], [], ["Case", "Activity", "Time"], ["1", "A", "2024-01-01 10:00"], ["1", "B", "18.04.2024 08:16"]])).toEqual([1, 1, 3]);
    expect(sheetLogScore([["Case", "Activity", "Time"], ["1", "A", "45400.34"]])).toEqual([1, 1, 1]);
  });

  it("says which sheets opened and opens another on request", async () => {
    const opened = await openableLogFile(new File([workbookBytes()], "orders.xlsx"));
    const note = workbookNote(opened)!;
    expect(workbookNoteText(note)).toBe("Opened the sheets “2023” and “2024” of orders.xlsx as one log (6 rows): they have the same columns. Its other sheets: “Info” (2 rows), “Summary” (2 rows).");
    const only = await openableLogFile(workbookSheetFile(note.workbook, "2024"));
    expect(await only.text()).toContain("C3,Ship");
    expect(await only.text()).not.toContain("C1,");
    expect(workbookNoteText(workbookNote(only)!)).toBe("Opened the sheet “2024” of orders.xlsx (2 rows). Its other sheets: “Info” (2 rows), “Summary” (2 rows), “2023” (4 rows).");
  });
});

describe("XES times written by Oracle or as compact digits (round LM-C12)", () => {
  const trace = (id: string, stamps: string[]): Trace => ({ case_id: id, events: stamps.map((timestamp) => ({ activity: 0, timestamp })) } as unknown as Trace);
  const untimed = { event_count: 2, performance: { timed_traces: 0 } } as never;
  it("offers to read them and writes them as ISO times", () => {
    const oracle = [trace("1", ["18-APR-24 08.16.00.000000 AM", "18-APR-24 01.05.00.000000 PM"])];
    expect(textTimeExample(untimed, oracle)).toBe("18-APR-24 08.16.00.000000 AM");
    const reader = textTimesReader(untimed, oracle)!;
    expect(tracesCsv({ activities: [{ name: "A" }] } as never, oracle, reader.convert).csv).toContain("1,A,2024-04-18T13:05:00");
    const compact = [trace("2", ["20240418081600", "20240418130500"])];
    expect(tracesCsv({ activities: [{ name: "A" }] } as never, compact, textTimesReader(untimed, compact)!.convert).csv).toContain("2,A,2024-04-18T08:16:00");
    expect(textTimeExample(untimed, [trace("3", ["08h16 le 18/04", "13h05 le 18/04"])])).toBeNull();
    // Dates the browser reads stay as written (round KX).
    const plain = [trace("4", ["2019/11/03 01:11:19.000"])];
    expect(tracesCsv({ activities: [{ name: "A" }] } as never, plain, textTimesReader(untimed, plain)!.convert).csv).toContain("4,A,2019/11/03 01:11:19.000");
  });
});

describe("a case's date is not the event time (round LM-C12)", () => {
  const names = ["Ticket", "Status", "Changed By", "Created", "Changed", "Priority"];
  const rows = [
    ["T1", "Open", "Ann", "2024-04-18 08:00:00", "2024-04-18 08:00:00", "Low"],
    ["T1", "In progress", "Ben", "2024-04-18 08:00:00", "2024-04-18 13:17:20", "Low"],
    ["T1", "Closed", "Ann", "2024-04-18 08:00:00", "2024-04-19 09:00:00", "High"],
    ["T2", "Open", "Cy", "2024-05-02 10:00:00", "2024-05-02 10:00:00", "Low"],
    ["T2", "Closed", "Cy", "2024-05-02 10:00:00", "2024-05-03 10:00:00", "Low"],
  ];
  it("takes the date that changes within the cases", () => {
    expect(caseLevelDate(rows, 0, 3)).toBe(true);
    expect(caseLevelDate(rows, 0, 4)).toBe(false);
    expect(guessCsvRoles(names, rows).timestampColumn).toBe("Changed");
    // One date column, or the only dated column being per case: it stays.
    expect(guessCsvRoles(["Ticket", "Status", "Created"], rows.map(row => [row[0], row[1], row[3]])).timestampColumn).toBe("Created");
    // An end column still wins over a start column that changes too.
    expect(guessCsvRoles(["Case", "Step", "Start", "End"], rows.map(row => [row[0], row[1], row[4], row[4]])).timestampColumn).toBe("End");
  });
});

describe("the columns a table was read with (round LM-C12)", () => {
  it("names them and opens the picker on them", () => {
    const names = ["Case ID", "Activity", "Resource", "Time", "Amount"];
    const roles = logColumnRoles(names, { caseColumn: "Case ID", activityColumn: "Activity", timestampColumn: "Time", resourceColumn: "Resource" });
    expect(roles).toEqual({ caseColumn: "Case ID", activityColumn: "Activity", timestampColumn: "Time", resourceColumn: "Resource", lifecycleColumn: "" });
    expect(logColumnsText(roles)).toBe("Read with case from “Case ID”, activity from “Activity”, timestamp from “Time” and resource from “Resource”.");
    // Native names are read without options.
    expect(logColumnRoles(["case_id", "activity", "timestamp"], {})).toMatchObject({ caseColumn: "case_id", activityColumn: "activity", timestampColumn: "timestamp", resourceColumn: "" });
    // The picker starts from them: "" stays none even where a guess would fill it.
    const guessed = { caseColumn: "Case ID", activityColumn: "Activity", timestampColumn: "Time", resourceColumn: "Resource" };
    expect(startingCsvRoles(guessed, { ...roles, timestampColumn: "Amount", resourceColumn: "" }, names)).toEqual({ caseColumn: "Case ID", activityColumn: "Activity", timestampColumn: "Amount" });
    expect(startingCsvRoles(guessed, {}, names)).toEqual(guessed);
    expect(startingCsvRoles(guessed, undefined)).toBe(guessed);
  });
});

describe("XES download keys (round LM-C12)", () => {
  it("asks for org:resource and lifecycle:transition", () => {
    expect(xesExportQuery({ keepOffsets: true, standardRoles: true })).toBe("xes_keep_offsets=true&xes_standard_roles=true");
    expect(xesExportQuery({})).toBe("");
  });
});
