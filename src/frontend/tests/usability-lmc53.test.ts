import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Trace } from "../src/types";
import { caseSearchIndex, searchCases } from "../src/app-logic";
import { caseTable, perCaseEventKeys } from "../src/case-table";
import { logClock } from "../src/log-clock";
import { tableTsv } from "../src/sheet-export";
import { TableExport } from "../src/components/TableExport";
import { logExportNames } from "../src/components/LogColumnsLine";
import { logCsvText, logSheet } from "../src/log-csv";

// Round LM-C53: the Event log's search finds a case by who worked on it and by its events' values, and the cases
// shown come out as a table (one row per case), the cases found kept or left out.

const names = ["Ticket created", "Assigned to group", "Work started", "Resolved", "Closed"];
const at = (day: number, hour: number) => `2025-01-${String(day).padStart(2, "0")} ${String(hour).padStart(2, "0")}:00:00`;
const step = (activity: number, time: string, resource: string, group: string, category: string, extra: Record<string, string> = {}) =>
  ({ activity, timestamp: time, resource, attributes: { "Assignment Group": group, Category: category, Priority: "P3", ...extra } });

const traces: Trace[] = [
  { case_id: "INC100001", events: [step(0, at(6, 8), "Alice Moore", "Service Desk", "VPN"), step(1, at(6, 9), "Alice Moore", "Service Desk", "VPN"),
    step(2, at(7, 9), "Dan Evans", "Network", "VPN"), step(3, at(8, 9), "Dan Evans", "Network", "VPN"), step(4, at(9, 8), "System", "Service Desk", "VPN")] },
  { case_id: "INC100002", events: [step(0, at(6, 10), "Ben Carter", "Service Desk", "Password", { Note: "User could not log in after the password change on Monday morning, asked twice" }),
    step(3, at(6, 12), "Ben Carter", "Service Desk", "Password"), step(4, at(7, 12), "System", "Service Desk", "Password")] },
  { case_id: "INC100003", attributes: { Region: "West" }, events: [step(0, at(6, 11), "Chloe Diaz", "Service Desk", "Wi-Fi"),
    step(2, at(6, 15), "Eva Fox", "Network", "Wi-Fi"), step(3, at(6, 17), "Eva Fox", "Network", "Wi-Fi")] },
];

describe("the Event log's search (round LM-C53)", () => {
  const index = caseSearchIndex(traces, names);
  const ids = (query: string) => searchCases(index, query).map((row) => row.trace.case_id);
  it("finds a case by a value its events carry, not only by its case attributes", () => {
    // "VPN" is written on each row of the ticket (an event column): it found nothing before.
    expect(ids("vpn")).toEqual(["INC100001"]);
    expect(ids("Network")).toEqual(["INC100001", "INC100003"]);
    expect(ids("west")).toEqual(["INC100003"]);
  });
  it("finds a case by who worked on it", () => {
    expect(ids("dan evans")).toEqual(["INC100001"]);
    expect(ids("Fox")).toEqual(["INC100003"]);
  });
  it("leaves long texts and times out of the index", () => {
    expect(ids("password change")).toEqual([]);
    expect(ids("2025-01-06")).toEqual([]);
    // Ids and steps are found first, as before.
    expect(ids("inc100002")).toEqual(["INC100002"]);
    expect(ids("work started")).toEqual(["INC100001", "INC100003"]);
  });
});

describe("the cases as a table (round LM-C53)", () => {
  const clock = logClock(traces);
  it("keeps the event columns with one value per case and leaves out those that change within a case", () => {
    expect(perCaseEventKeys(traces)).toEqual(["Category", "Priority", "Note"]);
  });
  it("writes one row per case: start, end, duration, events, first and last step, path, resources and its columns", () => {
    const table = caseTable(traces, { activities: names, clock, endings: new Map([["INC100003", "end" as const]]) });
    expect(table.columns.map((column) => column.header)).toEqual(["Case ID", "Started", "Ended", "Duration (hours)", "Events", "First step", "Last step",
      "Path", "Resources", "Cut short", "Region", "Category", "Priority", "Note"]);
    const rows = [...table.rows];
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual(["INC100001", { date: Date.UTC(2025, 0, 6, 8) }, { date: Date.UTC(2025, 0, 9, 8) }, 72, 5, "Ticket created", "Closed",
      "Ticket created → Assigned to group → Work started → Resolved → Closed", "Alice Moore, Dan Evans, System", null, null, "VPN", "P3", null]);
    expect(rows[1][3]).toBe(26);
    expect(rows[1][13]).toMatch(/^User could not log in/);
    expect(rows[2].slice(0, 10)).toEqual(["INC100003", { date: Date.UTC(2025, 0, 6, 11) }, { date: Date.UTC(2025, 0, 6, 17) }, 6, 3, "Ticket created", "Resolved",
      "Ticket created → Work started → Resolved", "Chloe Diaz, Eva Fox", "running at the end"]);
    expect(rows[2][10]).toBe("West");
  });
  it("adds working hours when they are on, and copies as a sheet", () => {
    const table = caseTable(traces.slice(0, 1), { activities: names, clock, measure: (start, end) => (end - start) / 1000 / 3 });
    expect(table.columns[4]).toEqual({ header: "Working hours", kind: "hours" });
    expect([...table.rows][0][4]).toBe(24);
    const text = tableTsv(table, "en-US");
    expect(text.split("\r\n")[0]).toBe("Case ID\tStarted\tEnded\tDuration (hours)\tWorking hours\tEvents\tFirst step\tLast step\tPath\tResources\tCategory\tPriority\tAssignment Group".split("\t").filter((header) => header !== "Assignment Group").join("\t"));
  });
  it("takes the first and last step by time when a case's events are out of order", () => {
    const unsorted: Trace = { case_id: "X", events: [{ activity: 3, timestamp: at(8, 9) }, { activity: 0, timestamp: at(6, 8) }] };
    const [row] = [...caseTable([unsorted], { activities: names, clock: logClock([unsorted]) }).rows];
    expect(row.slice(4, 8)).toEqual([2, "Ticket created", "Resolved", "Resolved → Ticket created"]);
    expect(row[3]).toBe(49);
  });
  it("names its buttons apart from the log's own exports", () => {
    const html = renderToStaticMarkup(createElement(TableExport, { tables: () => [], file: "tickets - cases", label: "the cases", names: { copy: "Copy cases", excel: "Cases as Excel" } }));
    expect(html).toContain(">Copy cases<");
    expect(html).toContain(">Cases as Excel<");
  });
});

describe("the log's downloads keep its own column names (round LM-C53)", () => {
  const names = ["Ticket ID", "Activity", "Date", "Agent", "Assignment Group", "Category"];
  const options = { caseColumn: "Ticket ID", activityColumn: "Activity", timestampColumn: "Date", resourceColumn: "Agent" };
  it("names the case, activity, time and resource columns as the table did", () => {
    expect(logExportNames(names, options)).toEqual({ case_id: "Ticket ID", activity: "Activity", timestamp: "Date", resource: "Agent" });
    // A table with Minera's own names, or none known, keeps them.
    expect(logExportNames(["case_id", "activity", "timestamp"], {})).toBeNull();
    expect(logExportNames(null, options)).toBeNull();
    // The same column in two roles keeps Minera's name for the second.
    expect(logExportNames(names, { ...options, resourceColumn: "Ticket ID" })).toEqual({ case_id: "Ticket ID", activity: "Activity", timestamp: "Date" });
  });
  it("writes them as the CSV's and the workbook's header", () => {
    const one = [traces[2]];
    const exportNames = logExportNames(names, options);
    expect(logCsvText(one, ["Ticket created", "Assigned to group", "Work started", "Resolved", "Closed"], exportNames).split("\r\n")[0])
      .toBe("Ticket ID,Activity,Date,Agent,Assignment Group,Category,Priority,case:Region");
    expect(logSheet(one, ["a", "b", "c", "d", "e"], exportNames).columns.map((column) => column.header).slice(0, 4)).toEqual(["Ticket ID", "Activity", "Date", "Agent"]);
    // Without names, Minera's.
    expect(logCsvText(one, ["a", "b", "c", "d", "e"]).split("\r\n")[0]).toBe("case_id,activity,timestamp,resource,Assignment Group,Category,Priority,case:Region");
  });
  it("keeps Minera's name where the table's name is another column's", () => {
    const clash = [{ case_id: "1", events: [{ activity: 0, timestamp: "2025-01-06 08:00:00", resource: "Ann", attributes: { Date: "2025-01-01" } }] }] as Trace[];
    expect(logCsvText(clash, ["a"], { case_id: "Ticket ID", timestamp: "Date" }).split("\r\n")[0]).toBe("Ticket ID,activity,timestamp,resource,Date");
  });
});
