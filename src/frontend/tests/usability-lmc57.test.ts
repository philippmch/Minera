import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Trace } from "../src/types";
import { caseSearchIndex } from "../src/app-logic";
import { columnValues, findCases, latestWall, parseCaseQuery, PART_VALUES, queryColumnNames, queryPeriod, queryReading, searchFilters } from "../src/case-search";
import { describeFilters } from "../src/filter-summary";
import { logClock } from "../src/log-clock";
import { StepSpanToAnother, stepsAfter } from "../src/components/StepSpanTiming";
import { activityJoinText, changeLogColumns, joinedActivity, joinedName, withJoinedActivity } from "../src/csv-activity-join";
import { guessCsvRoles } from "../src/csv-column-guess";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { csvHeaderNames } from "../src/app-logic";

// Round LM-C57: the search reads months and quarters in words and keeps a part of a value as the values holding it;
// the Process map's details of a step give the time to another step; change histories open with their new values.

const month = (year: number, m: number, months = 1) => [Date.UTC(year, m - 1, 1), Date.UTC(year, m - 1 + months, 1)];
const day = (year: number, m: number, d: number) => [Date.UTC(year, m - 1, d), Date.UTC(year, m - 1, d + 1)];

describe("dates in words (round LM-C57)", () => {
  it("reads months, quarters and days as people write them", () => {
    expect(queryPeriod("February 2025")).toEqual(month(2025, 2));
    expect(queryPeriod("feb. 2025")).toEqual(month(2025, 2));
    expect(queryPeriod("Februar 2025")).toEqual(month(2025, 2));
    expect(queryPeriod("März 2025")).toEqual(month(2025, 3));
    expect(queryPeriod("2025 February")).toEqual(month(2025, 2));
    expect(queryPeriod("Q1 2025")).toEqual(month(2025, 1, 3));
    expect(queryPeriod("2025-Q2")).toEqual(month(2025, 4, 3));
    expect(queryPeriod("2/2025")).toEqual(month(2025, 2));
    expect(queryPeriod("2025/02")).toEqual(month(2025, 2));
    expect(queryPeriod("18.02.2025")).toEqual(day(2025, 2, 18));
    expect(queryPeriod("Feb 18, 2025")).toEqual(day(2025, 2, 18));
    expect(queryPeriod("18 Feb 2025")).toEqual(day(2025, 2, 18));
    expect(queryPeriod("18th February 2025")).toEqual(day(2025, 2, 18));
    // The ISO forms read as before.
    expect(queryPeriod("2025-02")).toEqual(month(2025, 2));
    expect(queryPeriod("2025")).toEqual(month(2025, 1, 12));
  });
  it("gives a month or quarter without its year the last one the log reached", () => {
    const latest = Date.UTC(2025, 5, 3, 12);
    expect(queryPeriod("February")).toBeNull();
    expect(queryPeriod("February", latest)).toEqual(month(2025, 2));
    expect(queryPeriod("June", latest)).toEqual(month(2025, 6));
    expect(queryPeriod("December", latest)).toEqual(month(2024, 12));
    expect(queryPeriod("Q3", latest)).toEqual(month(2024, 7, 3));
    expect(queryPeriod("18 Feb", latest)).toEqual(day(2025, 2, 18));
  });
  it("reads no date in other words or in days that do not exist", () => {
    for (const text of ["Februray", "hello", "30.02.2025", "13/2025", "Feb 32 2025", "Q5 2025", "Marching"]) expect(queryPeriod(text, Date.UTC(2025, 5, 1)), text).toBeNull();
  });

  const names = ["Ticket created", "Resolved"];
  const ticket = (id: string, category: string, start: string, end: string): Trace =>
    ({ case_id: id, events: [{ activity: 0, timestamp: start, attributes: { Category: category } }, { activity: 1, timestamp: end, attributes: { Category: category } }] }) as Trace;
  const traces = [
    ticket("INC1", "VPN", "2025-01-30T10:00:00", "2025-02-02T10:00:00"),
    ticket("INC2", "Wi-Fi", "2025-02-18T09:00:00", "2025-03-01T10:00:00"),
    ticket("INC3", "VPN", "2025-02-18T15:00:00", "2025-02-19T10:00:00"),
    ticket("INC4", "Email", "2025-03-05T08:00:00", "2025-04-02T10:00:00"),
    ticket("INC5", "wifi", "2024-12-20T08:00:00", "2025-01-03T10:00:00"),
  ];
  const clock = logClock(traces);
  const columns = queryColumnNames(traces), values = columnValues(traces, names), index = caseSearchIndex(traces, names);
  const latest = latestWall(traces, clock);
  const parse = (query: string) => parseCaseQuery(query, columns, values, { latest });
  const found = (query: string) => findCases(index, parse(query), { activities: names, clock }).map((row) => row.trace.case_id).sort();

  it("finds the cases of a month in words, the words after it read with it", () => {
    expect(latest).toBe(Date.UTC(2025, 3, 2, 10));
    expect(found("Started: February 2025")).toEqual(["INC2", "INC3"]);
    expect(found("Started: February")).toEqual(["INC2", "INC3"]);
    expect(found("Started: Feb 18, 2025 Category: VPN")).toEqual(["INC3"]);
    expect(found("Started: 18.02.2025")).toEqual(["INC2", "INC3"]);
    expect(found("Started: December")).toEqual(["INC5"]);
    expect(found("Ended: Q1")).toEqual(["INC1", "INC2", "INC3", "INC5"]);
    expect(found("Started: Q1 2025 -VPN")).toEqual(["INC2", "INC4"]);
    expect(queryReading(parse("Started: February"))).toBe("started in February 2025");
    expect(queryReading(parse("Started: 18.02.2025"))).toBe("started on 18.02.2025");
    expect(queryReading(parse("Started: Q1"))).toBe("started in Q1 2025");
    expect(queryReading(parse("Started: Februray"))).toContain("no date: write 2025-02-18, February 2025, Q1 2025 or 2025");
  });
  it("keeps a month in words as the time frame of the cases started in it", () => {
    const filters = searchFilters(null, parse("Started: February"), true, { traces, activities: names, working: false, clock })!;
    expect(filters).toMatchObject({ timeMode: "traces_starting", timeFrom: "2025-02-01T00:00", timeTo: "2025-02-28T23:59:59" });
    expect(describeFilters(filters)).toEqual(["cases started in February 2025"]);
  });

  it("keeps a part of a value as the values holding it, not by id", () => {
    const context = { traces, activities: names, working: false, clock };
    const wifi = searchFilters(null, parse("Category: wi"), true, context)!;
    expect(wifi).toMatchObject({ attributeKey: "Category", attributeMode: "traces", keepAttributeValues: ["Wi-Fi", "wifi"] });
    expect(found("Category: wi")).toEqual(["INC2", "INC5"]);
    const out = searchFilters(null, parse("Category: wi"), false, context)!;
    expect(out).toMatchObject({ attributeKey: "Category", removeAttributeValues: ["Wi-Fi", "wifi"] });
    // A step's part, beside a column: one more condition.
    const step = searchFilters(null, parse("Category: VPN Step: resol"), true, context)!;
    expect(step.attributeConditions).toEqual([{ key: "concept:name", keep: ["Resolved"] }]);
    // A part no value holds, "!=" of a part, or too many values: by id.
    expect(searchFilters(null, parse("Category: xyz"), true, context)).toBeNull();
    expect(searchFilters(null, parse("Category != wi"), true, context)).toBeNull();
    const many = Array.from({ length: PART_VALUES + 1 }, (_, i) => ticket(`M${i}`, `Code ${i}`, "2025-01-01T00:00:00", "2025-01-02T00:00:00"));
    const manyValues = columnValues(many, names);
    // Round LM-C233: more of them than that are cases whose value contains it.
    expect(searchFilters(null, parseCaseQuery("Category: code", queryColumnNames(many), manyValues), true, { traces: many, activities: names, working: false })).toEqual({ caseConditions: [[{ kind: "text", key: "Category", values: ["code"] }]] });
  });
});

describe("the time from a step to another on the Process map (round LM-C57)", () => {
  const names = ["Created", "Triage", "Resolved", "Reopened"];
  const at = (hours: number) => new Date(Date.UTC(2025, 1, 1) + hours * 3_600_000).toISOString();
  const trace = (id: string, steps: Array<[number, number]>): Trace => ({ case_id: id, events: steps.map(([activity, hours]) => ({ activity, timestamp: at(hours) })) }) as Trace;
  const traces = [
    trace("A", [[0, 0], [1, 2], [2, 30]]),
    trace("B", [[0, 0], [1, 5], [2, 100], [3, 110], [2, 120]]),
    trace("C", [[0, 0], [2, 3], [1, 4]]),
    trace("D", [[0, 0], [1, 1]]),
  ];
  it("lists the steps reached after it, most cases first", () => {
    expect(stepsAfter(traces, names, "Triage")).toEqual([{ name: "Resolved", cases: 2 }, { name: "Reopened", cases: 1 }]);
    expect(stepsAfter(traces, names, "Created")).toEqual([{ name: "Triage", cases: 4 }, { name: "Resolved", cases: 3 }, { name: "Reopened", cases: 1 }]);
    expect(stepsAfter(traces, names, "Nowhere")).toEqual([]);
  });
  it("shows the figures and the bands with Keep in the step's details", () => {
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); }, removeItem: (key: string) => { stored.delete(key); } });
    localStorage.setItem("minera.timingStepSpan", JSON.stringify(["Triage", "Resolved"]));
    const html = renderToStaticMarkup(createElement(StepSpanToAnother, { traces, activities: names, from: "Triage", dateOnly: false, shown: (s: number) => `${s / 3600}h`, onFilter: () => undefined }));
    expect(html).toContain("Time from here to");
    expect(html).toContain("Resolved (2 cases)");
    expect(html).toContain("2 of 4 cases reached “Resolved” after “Triage”");
    expect(html).toContain("(2 reached “Triage” but not “Resolved” after it)");
    expect(html).toContain("timing-bucket-keep");
    // Another first step: nothing picked yet.
    const other = renderToStaticMarkup(createElement(StepSpanToAnother, { traces, activities: names, from: "Created", dateOnly: false, shown: String }));
    expect(other).toContain("pick a later step");
    expect(other).not.toContain("cases reached");
    vi.unstubAllGlobals();
  });
});

describe("change histories and the activity from two columns (round LM-C57)", () => {
  const jira = [
    "Issue Key,Changed By,Changed At,Field,From,To",
    "PAY-1,eli,2025-03-07 04:56:30,status,,Open",
    "PAY-1,dev,2025-03-09 00:55:04,assignee,,carla",
    "PAY-1,dev,2025-03-09 00:55:04,status,Open,In Progress",
    "PAY-1,eli,2025-03-10 23:04:33,priority,Medium,High",
    "PAY-1,eli,2025-03-12 02:32:48,status,In Progress,Done",
    "PAY-2,ana,2025-03-08 10:00:00,status,,Open",
    "PAY-2,ana,2025-03-09 10:00:00,status,Open,\"In Review, waiting\"",
  ].join("\n") + "\n";
  const lines = jira.trim().split("\n");
  const names = csvHeaderNames(lines[0], ",");
  const rows = lines.slice(1).map((line) => csvHeaderNames(line, ","));

  it("sees a change history and its state field", () => {
    const history = changeLogColumns(names, rows)!;
    expect(history).toMatchObject({ field: "Field", value: "To", old: "From", preferred: "status" });
    expect(history.fields.map((field) => field.name)).toEqual(["status", "assignee", "priority"]);
    // SAP change documents and a ServiceNow audit table.
    expect(changeLogColumns(["OBJECTID", "USERNAME", "UDATE", "UTIME", "FNAME", "VALUE_NEW", "VALUE_OLD"], [["1", "A", "07.03.2025", "04:56", "STATUS", "Open", ""], ["1", "A", "08.03.2025", "04:56", "STATUS", "Done", "Open"]]))
      .toMatchObject({ field: "FNAME", value: "VALUE_NEW", old: "VALUE_OLD", preferred: "STATUS" });
    expect(changeLogColumns(["documentkey", "fieldname", "oldvalue", "newvalue", "user", "sys_created_on"], [["1", "state", "", "New", "a", "2025-01-01"], ["1", "state", "New", "Closed", "a", "2025-01-02"]]))
      .toMatchObject({ field: "fieldname", value: "newvalue", preferred: "state" });
    // An ordinary log: none.
    expect(changeLogColumns(["Case", "Activity", "Time"], [["1", "A", "2025-01-01"]])).toBeNull();
  });
  it("never guesses the old values as the activity", () => {
    expect(guessCsvRoles(names, rows).activityColumn).toBe("Field");
    expect(guessedCsvRoles(names, rows)).toMatchObject({ caseColumn: "Issue Key", activityColumn: "Field", timestampColumn: "Changed At", resourceColumn: "Changed By" });
    expect(guessCsvRoles(["Case", "Time", "From", "To"], [["1", "2025-01-01", "a", "b"], ["1", "2025-01-02", "b", "c"], ["2", "2025-01-01", "a", "c"]]).activityColumn).not.toBe("From");
  });
  it("reads one field's changes alone, its new values as the steps", () => {
    const text = withJoinedActivity(jira, ",", { first: "Field", second: "To", name: "status", separator: ": ", only: "status" });
    expect(text.split("\n").filter(Boolean)).toEqual([
      // Round LM-C58: without the field column and the new values (now the activity).
      "Issue Key,Changed By,Changed At,From,status",
      "PAY-1,eli,2025-03-07 04:56:30,,Open",
      "PAY-1,dev,2025-03-09 00:55:04,Open,In Progress",
      "PAY-1,eli,2025-03-12 02:32:48,In Progress,Done",
      "PAY-2,ana,2025-03-08 10:00:00,,Open",
      "PAY-2,ana,2025-03-09 10:00:00,Open,\"In Review, waiting\"",
    ]);
  });
  it("joins every field with its new value, or any two columns", () => {
    const text = withJoinedActivity(jira, ",", { first: "Field", second: "To", name: "Activity", separator: ": " });
    expect(text.split("\n").filter(Boolean).map((line) => csvHeaderNames(line, ",")[6])).toEqual(["Activity", "status: Open", "assignee: carla", "status: In Progress", "priority: High", "status: Done", "status: Open", "status: In Review, waiting"]);
    expect(joinedActivity("Approve", "Invoice", " - ")).toBe("Approve - Invoice");
    expect(joinedActivity("Approve", " ", " - ")).toBe("Approve");
    expect(joinedActivity("", "Invoice", " - ")).toBe("Invoice");
    expect(joinedName(["Case", "Activity", "Object"], "Activity", "Object")).toBe("Activity + Object");
    expect(joinedName(["Case", "Field", "To"], "Field", "To", "status")).toBe("status");
    expect(joinedName(["Case", "Field", "To"], "Field", "To")).toBe("Activity");
    expect(activityJoinText({ first: "Field", second: "To", name: "status", separator: ": ", only: "status" }, true)).toContain("Only the changes of “status” are read");
    expect(activityJoinText({ first: "Action", second: "Object", name: "Activity", separator: " - " }, false)).toBe("The activity joins “Action” and “Object” (“Action - Object”), in a new column “Activity”.");
  });
});
