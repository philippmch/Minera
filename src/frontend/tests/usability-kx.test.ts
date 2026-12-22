import { describe, expect, it } from "vitest";
import { textTimeExample, textTimesName, tracesCsv } from "../src/text-times";
import type { Trace } from "../src/types";

const trace = (case_id: string, times: string[], extra: Partial<Trace> = {}): Trace => ({
  case_id,
  events: times.map((timestamp, index) => ({ activity: index % 2, timestamp })),
  ...extra,
});
const activities = [{ name: "create_order" }, { name: "pack, ship" }];

describe("times stored as text", () => {
  it("offers only when the backend found no times and the browser reads them", () => {
    const orders = [trace("3", ["2019/11/03 01:11:19.000", "2019/11/03 08:11:19.000"])];
    expect(textTimeExample({ event_count: 2, performance: { timed_traces: 0 } } as never, orders)).toBe("2019/11/03 01:11:19.000");
    expect(textTimeExample({ event_count: 2, performance: { timed_traces: 1 } } as never, orders)).toBeNull();
    expect(textTimeExample({ event_count: 2, performance: { timed_traces: 0 } } as never, [trace("1", ["soon", "later"])])).toBeNull();
    expect(textTimeExample({ event_count: 0, performance: { timed_traces: 0 } } as never, [])).toBeNull();
  });
  it("writes the events as a pm4py-style CSV and names the columns", () => {
    const traces = [trace("3", ["2019/11/03 01:11:19.000", "2019/11/03 08:11:19.000"], { attributes: { "concept:name": "3", region: "North" } })];
    traces[0].events[0].resource = "Ann";
    traces[0].events[1].attributes = { note: 'said "hi"' };
    const { csv, columns } = tracesCsv({ activities } as never, traces);
    expect(csv.split("\n")).toEqual([
      "case:concept:name,concept:name,time:timestamp,org:resource,case:region,note",
      "3,create_order,2019/11/03 01:11:19.000,Ann,North,",
      '3,"pack, ship",2019/11/03 08:11:19.000,,North,"said ""hi"""',
      "",
    ]);
    expect(columns).toEqual({ caseColumn: "case:concept:name", activityColumn: "concept:name", timestampColumn: "time:timestamp", resourceColumn: "org:resource" });
    expect(textTimesName("10_orders.xes.gz")).toBe("10_orders (times read).csv");
  });
});

import { excelDate, isDateFormat, rowsCsv, sheetRows, xlsxCsv } from "../src/xlsx-table";
import { openableLogFile } from "../src/opened-log-file";

const nodeModule = (name: string): Promise<unknown> => import(/* @vite-ignore */ name);
const { readFileSync } = await nodeModule("node:fs") as { readFileSync(path: string): Uint8Array };
const { fileURLToPath } = await nodeModule("node:url") as { fileURLToPath(url: string): string };
const sheetBytes = () => {
  const bytes = readFileSync(fileURLToPath(new URL("./fixtures/orders-sheet.xlsx", import.meta.url).href));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
};

describe("Excel workbooks open as logs", () => {
  it("reads the first sheet with data, dates as dates", async () => {
    // openpyxl wrote it: a "Notes" sheet with one cell, then "Orders".
    expect((await xlsxCsv(sheetBytes())).split("\n")).toEqual([
      "Case ID,Activity,Timestamp,Resource,Amount,Approved",
      "1001,Create order,2026-03-02 09:15:00,Ann,120.5,TRUE",
      '1001,"Check ""credit"", limit",2026-03-02 11:00:30.250,Bob,,FALSE',
      "1002,Create order,2026-03-03 08:00:00,Änne,99,",
      "",
    ]);
  });
  it("opens an .xlsx as a CSV and still explains other spreadsheets", async () => {
    const opened = await openableLogFile(new File([sheetBytes()], "orders.xlsx"));
    expect(opened.name).toBe("orders.xlsx.csv");
    expect((await opened.text()).startsWith("Case ID,Activity,Timestamp")).toBe(true);
    await expect(openableLogFile(new File(["x"], "orders.numbers"))).rejects.toThrow(/\.xlsx, \.xls and \.ods can/);
  });
  it("reads cell kinds, gaps and date formats", () => {
    expect(isDateFormat("dd.mm.yyyy hh:mm")).toBe(true);
    expect(isDateFormat('0.00 "days"')).toBe(false);
    expect(isDateFormat("[Red]#,##0")).toBe(false);
    expect(isDateFormat("General")).toBe(false);
    expect(excelDate(45000.5)).toBe("2023-03-15 12:00:00");
    expect(excelDate(0, true)).toBe("1904-01-01 00:00:00");
    const sheet = '<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>When</t></is></c></row>'
      + '<row r="2"><c r="A2" t="str"><v>a &amp; b</v></c><c r="C2" s="1"><v>45000.25</v></c></row><row r="3"/></sheetData>';
    const rows = sheetRows(sheet, ["Case"], [false, "date"]);
    expect(rows).toEqual([["Case", "", "When"], ["a & b", "", "2023-03-15 06:00:00"]]);
    expect(rowsCsv([[], ...rows])).toBe("Case,,When\na & b,,2023-03-15 06:00:00\n");
  });
});
