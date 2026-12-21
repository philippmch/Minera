import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Trace } from "../src/types";
import { caseSearchIndex, searchCases } from "../src/app-logic";
import { columnValues, findCases, parseCaseQuery, queryColumnNames, queryDuration, queryNumber, queryPeriod, queryReading } from "../src/case-search";
import { caseTable } from "../src/case-table";
import { logClock } from "../src/log-clock";
import { CaseColumnsPicker } from "../src/components/EventLogView";

// Round LM-C54: the Event log's search reads several words and a column's value, and the case table's columns are
// chosen, with the time each case reached a step.

const names = ["Ticket created", "Assigned to group", "Work started", "Resolved", "Closed", "Reopened"];
const at = (day: number, hour: number) => `2025-01-${String(day).padStart(2, "0")} ${String(hour).padStart(2, "0")}:00:00`;
const step = (activity: number, time: string, resource: string, group: string, category: string, priority: string, extra: Record<string, string> = {}) =>
  ({ activity, timestamp: time, resource, attributes: { "Assignment Group": group, Category: category, Priority: priority, ...extra } });

const traces: Trace[] = [
  { case_id: "INC100001", events: [step(0, at(6, 8), "Alice Moore", "Service Desk", "VPN", "P1", { Amount: "1200" }), step(1, at(6, 9), "Alice Moore", "Service Desk", "VPN", "P1"),
    step(2, at(7, 9), "Dan Evans", "Network", "VPN", "P1"), step(3, at(8, 9), "Dan Evans", "Network", "VPN", "P1"), step(4, at(9, 8), "System", "Service Desk", "VPN", "P1")] },
  { case_id: "INC100002", events: [step(0, at(6, 10), "Ben Carter", "Service Desk", "Password", "P10", { Note: "VPN user locked out" }),
    step(3, at(6, 12), "Ben Carter", "Service Desk", "Password", "P10"), step(4, at(7, 12), "System", "Service Desk", "Password", "P10")] },
  { case_id: "INC100003", attributes: { Region: "West" }, events: [step(0, at(6, 11), "Chloe Diaz", "Service Desk", "Wi-Fi", "P2", { Amount: "80,5" }),
    step(2, at(6, 15), "Eva Fox", "Network", "Wi-Fi", "P2"), step(3, at(6, 17), "Eva Fox", "Network", "Wi-Fi", "P2"),
    step(5, at(7, 9), "Eva Fox", "Network", "Wi-Fi", "P2"), step(3, at(7, 11), "Eva Fox", "Network", "Wi-Fi", "P2")] },
];

describe("the Event log's search with several words and columns (round LM-C54)", () => {
  const index = caseSearchIndex(traces, names);
  const columns = queryColumnNames(traces, { case_id: "Ticket ID", resource: "Agent", activity: "Action" });
  const values = columnValues(traces, names);
  const parse = (query: string) => parseCaseQuery(query, columns, values);
  const ids = (query: string) => findCases(index, parse(query), { activities: names }).map((row) => row.trace.case_id);
  it("needs every word, reads a quoted phrase as one and leaves out a word with a minus", () => {
    // "VPN" alone finds the VPN ticket and the password ticket whose note names VPN... except the note is a value too.
    expect(ids("vpn")).toEqual(["INC100001", "INC100002"]);
    expect(ids("vpn network")).toEqual(["INC100001"]);
    expect(ids("vpn -network")).toEqual(["INC100002"]);
    expect(ids('"dan evans"')).toEqual(["INC100001"]);
    expect(ids('"evans dan"')).toEqual([]);
    // As before through searchCases: one word, ids first.
    expect(searchCases(index, "inc100002").map((row) => row.trace.case_id)).toEqual(["INC100002"]);
    expect(searchCases(index, "work started").map((row) => row.trace.case_id)).toEqual(["INC100001", "INC100003"]);
  });
  it("reads one column by its name and a colon, a value of several words included", () => {
    expect(ids("Category: VPN")).toEqual(["INC100001"]);
    expect(ids("category:vpn")).toEqual(["INC100001"]);
    expect(ids("Assignment Group: Network")).toEqual(["INC100001", "INC100003"]);
    expect(ids("Assignment Group: Service Desk west")).toEqual(["INC100003"]);
    const parsed = parse("Assignment Group: Service Desk west");
    expect(parsed.terms.map((term) => term.kind === "text" ? term.text : `${term.name}=${term.value}`)).toEqual(["Assignment Group=Service Desk", "west"]);
    // A whole value is matched as it is: P1 is not P10.
    expect(ids("Priority: P1")).toEqual(["INC100001"]);
    expect(ids("Priority: p")).toEqual(["INC100001", "INC100002", "INC100003"]);
    expect(ids("-Priority: P1")).toEqual(["INC100002", "INC100003"]);
    expect(ids("Priority != P1")).toEqual(["INC100002", "INC100003"]);
  });
  it("reads the steps, the resources, the id and the file's own names for them", () => {
    expect(ids("Step: Reopened")).toEqual(["INC100003"]);
    expect(ids("Action: Reopened")).toEqual(["INC100003"]);
    expect(ids("Resource: Dan Evans")).toEqual(["INC100001"]);
    expect(ids("Agent: Ben Carter")).toEqual(["INC100002"]);
    expect(ids("Ticket ID: INC100003")).toEqual(["INC100003"]);
    expect(ids("Region: West")).toEqual(["INC100003"]);
  });
  it("compares numbers, durations and event counts", () => {
    expect(queryNumber("1,234.50")).toBe(1234.5);
    expect(queryNumber("80,5")).toBe(80.5);
    expect(queryDuration("5d")).toBe(5 * 86400);
    expect(queryDuration("90 min")).toBe(5400);
    expect(queryDuration("12")).toBe(12 * 3600);
    expect(ids("Amount > 1000")).toEqual(["INC100001"]);
    expect(ids("Amount < 100")).toEqual(["INC100003"]);
    expect(ids("Duration > 2d")).toEqual(["INC100001"]);
    expect(ids("Duration < 1d")).toEqual([]);
    expect(ids("Duration <= 26h")).toEqual(["INC100002", "INC100003"]);
    expect(ids("Duration > 25h Duration < 30h")).toEqual(["INC100002"]);
    expect(ids("Events >= 5")).toEqual(["INC100001", "INC100003"]);
    expect(ids("Events: 3")).toEqual(["INC100002"]);
    // Working hours on: the duration counts working time.
    expect(findCases(index, parse("Duration > 2d"), { activities: names, measure: (start, end) => (end - start) / 1000 / 3 }).length).toBe(0);
  });
  it("reads a case's start and end by day, month or year on the log's clock", () => {
    const clock = logClock(traces);
    const dated = (query: string) => findCases(index, parse(query), { activities: names, clock }).map((row) => row.trace.case_id);
    expect(queryPeriod("2025-02")).toEqual([Date.UTC(2025, 1, 1), Date.UTC(2025, 2, 1)]);
    expect(queryPeriod("2025-13")).toBeNull();
    expect(dated("Started: 2025-01-06")).toEqual(["INC100001", "INC100002", "INC100003"]);
    expect(dated("Ended: 2025-01-07")).toEqual(["INC100002", "INC100003"]);
    expect(dated("Ended > 2025-01-07")).toEqual(["INC100001"]);
    expect(dated("Ended <= 2025-01-07")).toEqual(["INC100002", "INC100003"]);
    expect(dated("Started >= 2025-01-06 10:00")).toEqual(["INC100002", "INC100003"]);
    expect(dated("Started: 2025-02")).toEqual([]);
    expect(queryReading(parse("Ended > 2025-01-07"))).toBe("ended after 2025-01-07");
    expect(queryReading(parse("Started: 2025-01-06 Ended: 2025-01"))).toBe("started on 2025-01-06, ended in 2025-01");
    // Offsets: the case's times as the log writes them (09:30+01:00 is the 6th, 08:30 UTC).
    const offset: Trace[] = [{ case_id: "A", events: [{ activity: 0, timestamp: "2025-01-06T00:30:00+01:00" }, { activity: 4, timestamp: "2025-01-06T09:30:00+01:00" }] }];
    const rows = findCases(caseSearchIndex(offset, names), parseCaseQuery("Started: 2025-01-06", queryColumnNames(offset)), { activities: names, clock: logClock(offset) });
    expect(rows.map((row) => row.trace.case_id)).toEqual(["A"]);
  });
  it("says what it understood, and that a name before a colon is no column", () => {
    expect(queryReading(parse("vpn"))).toBe("");
    expect(queryReading(parse("Category: VPN high -closed Duration > 5d"))).toBe("Category is “VPN”, with “high”, without “closed”, taking over 5d");
    expect(queryReading(parse("Priority: p"))).toBe("Priority has “p”");
    const wrong = parse("Categry: VPN");
    expect(wrong.unknown).toEqual(["Categry"]);
    expect(ids("Categry: VPN")).toEqual([]);
    // A time or an id with a colon in a plain search is no column name.
    expect(parse("08:00").unknown).toEqual([]);
  });
});

describe("the case table's columns and step times (round LM-C54)", () => {
  const clock = logClock(traces);
  it("adds when each case first reached a step and the hours from its start", () => {
    const table = caseTable(traces, { activities: names, clock, steps: ["Resolved", "Nope"], hidden: new Set(["Path", "First step", "Last step", "Region", "Note", "Amount", "Case ID"]) });
    expect(table.columns.map((column) => column.header)).toEqual(["Case ID", "Started", "Ended", "Duration (hours)", "Events", "Resolved at", "Hours to Resolved",
      "Resources", "Category", "Priority"]);
    const rows = [...table.rows];
    expect(rows[0].slice(5, 7)).toEqual([{ date: Date.UTC(2025, 0, 8, 9) }, 49]);
    expect(rows[1].slice(5, 7)).toEqual([{ date: Date.UTC(2025, 0, 6, 12) }, 2]);
    // Resolved twice: the first time.
    expect(rows[2].slice(5, 7)).toEqual([{ date: Date.UTC(2025, 0, 6, 17) }, 6]);
  });
  it("counts the step's hours in working time when that is on, and leaves a step the case never reached empty", () => {
    const table = caseTable(traces, { activities: names, clock, steps: ["Reopened"], measure: (start, end) => (end - start) / 1000 / 2 });
    const headers = table.columns.map((column) => column.header);
    expect(headers).toContain("Working hours to Reopened");
    const position = headers.indexOf("Reopened at");
    const rows = [...table.rows];
    expect(rows[0].slice(position, position + 2)).toEqual([null, null]);
    expect(rows[2][position + 1]).toBe(11);
  });
  it("draws the picker closed with its summary", () => {
    const html = renderToStaticMarkup(createElement(CaseColumnsPicker, { headers: () => [], activities: names, choice: { hidden: ["Path"], steps: [] }, onChoose: () => {}, working: false }));
    expect(html).toContain("Columns (chosen)");
  });
});
