import { describe, expect, it } from "vitest";
import { csvHeaderNames, csvRecords } from "../src/app-logic";
import { csvNeedsColumnChoice } from "../src/csv-column-guess";
import { dateStepColumns, fileWithMilestoneSteps, milestoneColumns, milestonePlan, milestoneText, withMilestoneSteps } from "../src/csv-milestones";
import { activityJoinText, fileWithJoinedActivity, joinedFileChoice, rememberJoinedFile, type ActivityJoin } from "../src/csv-activity-join";
import { dateMonth, dateWall } from "../src/attribute-breakdown";
import { logColumnsText } from "../src/components/LogColumnsLine";

// Round LM-C59: a table of one row per case with a date for each milestone opens with each date as a step.

const table = (text: string, delimiter = ",") => {
  const records = csvRecords(text, false, Number.POSITIVE_INFINITY).map((record) => csvHeaderNames(record, delimiter));
  return { names: records[0], rows: records.slice(1) };
};

const JIRA = [
  "Summary,Issue key,Issue id,Issue Type,Status,Priority,Assignee,Created,Updated,Last Viewed,Resolved,Due Date",
  "\"Page times out, again\",PAY-1000,50000,Bug,Done,High,Ana Silva,09/Feb/25 12:04 AM,17/Feb/25 12:02 PM,,16/Feb/25 01:45 AM,20/Feb/25",
  "Refund fails,PAY-1001,50001,Bug,Open,Low,Ben Ko,07/May/25 08:36 AM,08/May/25 03:08 AM,09/May/25 10:00 AM,,",
  "Add Apple Pay,PAY-1002,50002,Story,Done,Medium,Ana Silva,01/Mar/25 09:00 AM,05/Mar/25 10:00 AM,,04/Mar/25 05:30 PM,10/Mar/25",
  "Typo on receipt,PAY-1003,50003,Task,Done,Low,Carla M,02/Mar/25 09:00 AM,02/Mar/25 11:00 AM,,02/Mar/25 10:00 AM,",
].join("\n") + "\n";

const ORDERS = [
  "Order ID,Customer,Region,Amount,Order Date,Approval Date,Ship Date,Delivery Date,Invoice Date,Planned Delivery",
  "SO-1,Customer 7,West,3051.67,2025-06-02,2025-06-02,,,,2025-06-12",
  "SO-2,Customer 9,North,2342.13,2025-03-16,2025-03-16,2025-03-19,2025-03-20,2025-03-22,2025-03-26",
  // Invoiced before it shipped: the steps go in time order.
  "SO-3,Customer 7,South,120.00,2025-03-01,2025-03-02,2025-03-06,2025-03-07,2025-03-03,2025-03-11",
  "SO-4,Customer 1,West,80.50,2025-04-01,2025-04-01,2025-04-09,,,2025-04-11",
].join("\n") + "\n";

const rowsOf = async (file: File, delimiter = ",") => {
  const records = csvRecords(await file.text(), false, Number.POSITIVE_INFINITY).map((record) => csvHeaderNames(record, delimiter));
  return { header: records[0], rows: records.slice(1) };
};

describe("round LM-C59: one row per case with a date for each milestone", () => {
  it("sees a Jira issue export: the issue key as the case, Created and Resolved as steps, the last update and due date kept", () => {
    const { names, rows } = table(JIRA);
    const found = milestoneColumns(names, rows)!;
    expect(found.caseColumn).toBe("Issue key");
    expect(found.dates.map((date) => [date.name, date.step, date.why ?? ""])).toEqual([
      ["Created", true, ""], ["Updated", false, "last"], ["Last Viewed", false, "last"], ["Resolved", true, ""], ["Due Date", false, "plan"]]);
    expect(csvNeedsColumnChoice(names, rows)).toBe(true);
    expect(milestoneText(found, ["Created", "Resolved"])).toBe("One row per case (Issue key): each date filled in is read as a step named after its column, at that date (“Created”, “Resolved”), in time order. Kept as columns: “Updated”, “Last Viewed” (when the row last changed, no step); “Due Date” (a plan or due date).");
  });

  it("writes one row per step, in time order, the step columns left out and the others on every step", async () => {
    const { names, rows } = table(ORDERS);
    const found = milestoneColumns(names, rows)!;
    expect(found.caseColumn).toBe("Order ID");
    const steps = found.dates.filter((date) => date.step).map((date) => date.name);
    expect(steps).toEqual(["Order Date", "Approval Date", "Ship Date", "Delivery Date", "Invoice Date"]);
    const plan = milestonePlan(names, found, steps);
    expect([plan.stepName, plan.timeName]).toEqual(["Activity", "Timestamp"]);
    const { header, rows: written } = await rowsOf(await fileWithMilestoneSteps(new File([ORDERS], "orders.csv"), ",", plan));
    expect(header).toEqual(["Order ID", "Customer", "Region", "Amount", "Planned Delivery", "Activity", "Timestamp"]);
    expect(written.filter((row) => row[0] === "SO-1").map((row) => row.slice(5))).toEqual([["Order Date", "2025-06-02"], ["Approval Date", "2025-06-02"]]);
    expect(written.filter((row) => row[0] === "SO-3").map((row) => row[5])).toEqual(["Order Date", "Approval Date", "Invoice Date", "Ship Date", "Delivery Date"]);
    expect(written.filter((row) => row[0] === "SO-3")[0].slice(1, 5)).toEqual(["Customer 7", "South", "120.00", "2025-03-11"]);
    expect(written).toHaveLength(2 + 5 + 5 + 3);
  });

  it("reads Jira's own times and quotes the cells that need it", () => {
    const { names, rows } = table(JIRA);
    const found = milestoneColumns(names, rows)!;
    const text = withMilestoneSteps(JIRA, ",", milestonePlan(names, found, ["Created", "Resolved"]));
    const lines = text.trim().split("\n");
    expect(lines[0]).toBe("Summary,Issue key,Issue id,Issue Type,Status,Priority,Assignee,Updated,Last Viewed,Due Date,Activity,Timestamp");
    expect(lines[1]).toBe("\"Page times out, again\",PAY-1000,50000,Bug,Done,High,Ana Silva,17/Feb/25 12:02 PM,,20/Feb/25,Created,09/Feb/25 12:04 AM");
    expect(lines.filter((line) => line.includes("PAY-1001"))).toHaveLength(1);
    expect(lines).toHaveLength(1 + 2 + 1 + 2 + 2);
  });

  it("reads day-first dates and German names, and leaves event logs alone", () => {
    const german = table("Auftragsnr;Kunde;Bestelldatum;Freigabe am;Versanddatum;Lieferdatum\nA1;Kunde 8;11.05.2025;14.05.2025;19.05.2025;\nA2;Kunde 7;29.01.2025;30.01.2025;31.01.2025;03.02.2025\nA3;Kunde 8;02.02.2025;02.02.2025;05.02.2025;07.02.2025\n", ";");
    const found = milestoneColumns(german.names, german.rows)!;
    expect(found.caseColumn).toBe("Auftragsnr");
    expect(found.dates.map((date) => date.name)).toEqual(["Bestelldatum", "Freigabe am", "Versanddatum", "Lieferdatum"]);
    // An event log: its case repeats in runs.
    const log = table("Case ID,Activity,Start,End\n1,A,2025-01-01 10:00,2025-01-01 11:00\n1,B,2025-01-02 10:00,2025-01-02 11:00\n2,A,2025-01-03 10:00,2025-01-03 11:00\n2,B,2025-01-04 10:00,2025-01-04 12:00\n");
    expect(milestoneColumns(log.names, log.rows)).toBeNull();
    // Sorted by time with an event id beside the case's: the case named as such repeats.
    const sorted = table("Event ID,Case ID,Status,Start,End\n1,7,A,2025-01-01 10:00,2025-01-01 11:00\n2,8,A,2025-01-01 10:30,2025-01-01 11:00\n3,7,B,2025-01-02 10:00,2025-01-02 11:00\n4,8,B,2025-01-03 10:00,2025-01-03 11:00\n");
    expect(milestoneColumns(sorted.names, sorted.rows)).toBeNull();
    // One date a case and a due date: no steps to read.
    const single = table("Ticket,Opened,Due date\nT1,2025-01-01,2025-01-05\nT2,2025-01-02,2025-01-06\nT3,2025-01-03,2025-01-07\n");
    expect(milestoneColumns(single.names, single.rows)).toBeNull();
  });

  it("remembers the date columns read, for Choose other columns", async () => {
    const original = new File([ORDERS], "orders.csv");
    const { names, rows } = table(ORDERS);
    const opened = await fileWithMilestoneSteps(original, ",", milestonePlan(names, milestoneColumns(names, rows)!, ["Order Date", "Ship Date"]));
    rememberJoinedFile(opened, { file: original, roles: { caseColumn: "Order ID" }, steps: ["Order Date", "Ship Date"] });
    expect(joinedFileChoice(opened)?.steps).toEqual(["Order Date", "Ship Date"]);
    expect(joinedFileChoice(opened)?.file).toBe(original);
  });

  it("sees ServiceNow, Salesforce and German exports, their last-change dates kept", () => {
    const now = table("number,short_description,state,assigned_to,opened_at,resolved_at,closed_at,sys_updated_on\nINC001,VPN down,Closed,dev,2025-01-02 10:00:00,2025-01-02 12:00:00,2025-01-05 12:00:00,2025-01-05 12:00:01\nINC002,Mail,Resolved,ana,2025-01-03 10:00:00,2025-01-04 12:00:00,,2025-01-04 12:00:00\nINC003,Printer,New,,2025-01-03 11:00:00,,,2025-01-03 11:00:00\n");
    expect(milestoneColumns(now.names, now.rows)!.dates.map((date) => `${date.name}${date.step ? "" : ` (${date.why})`}`)).toEqual(["opened_at", "resolved_at", "closed_at", "sys_updated_on (last)"]);
    const sales = table("Opportunity ID,Stage,Created Date,Close Date,Last Modified Date\n006A,Closed Won,2025-01-02,2025-02-01,2025-02-02\n006B,Prospecting,2025-01-05,,2025-01-06\n006C,Closed Lost,2025-01-07,2025-01-20,2025-01-20\n");
    const found = milestoneColumns(sales.names, sales.rows)!;
    expect([found.caseColumn, ...found.dates.filter((date) => date.step).map((date) => date.name)]).toEqual(["Opportunity ID", "Created Date", "Close Date"]);
    const german = table("Vorgang;Erstellt am;Erledigt am;Geändert am\nV1;01.02.2025;03.02.2025;04.02.2025\nV2;02.02.2025;;02.02.2025\nV3;03.02.2025;09.02.2025;09.02.2025\n", ";");
    expect(milestoneColumns(german.names, german.rows)!.dates.map((date) => date.step)).toEqual([true, true, false]);
  });

  it("names the date columns a table was read with", () => {
    expect(logColumnsText({ caseColumn: "Issue key", activityColumn: "Activity", timestampColumn: "Timestamp", resourceColumn: "Assignee" }, null, ["Created", "Resolved"]))
      .toBe("Read with case from “Issue key” and resource from “Assignee”; the steps are the dates in “Created” and “Resolved”.");
    expect(logColumnsText({ caseColumn: "Order ID", activityColumn: "Activity", timestampColumn: "Timestamp" }, null, ["Order Date", "Ship Date", "Invoice Date"]))
      .toBe("Read with case from “Order ID”; the steps are the dates in “Order Date”, “Ship Date” and “Invoice Date”.");
  });

  it("reads due dates with the month by name in Cases by attribute (Jira's 20/Feb/25)", () => {
    expect(dateWall("20/Feb/25")).toBe(Date.UTC(2025, 1, 21) - 1);
    expect(dateWall("22/Apr/25 01:43 PM")).toBe(Date.UTC(2025, 3, 22, 13, 43));
    expect(dateWall("Feb 20, 2025")).toBe(Date.UTC(2025, 1, 21) - 1);
    expect(dateWall("20 February 2025 09:30")).toBe(Date.UTC(2025, 1, 20, 9, 30));
    expect(dateMonth("20-Feb-2025")).toEqual({ year: 2025, month: 2 });
    expect(dateMonth("Dec 1, 2024")).toEqual({ year: 2024, month: 12 });
    expect(dateWall("20/Foo/25")).toBeNull();
  });

  it("offers the date columns of an order's lines as steps, each step at each date once a case", async () => {
    const lines = "Sales Order,Item,Material,Created on,Ship date,Billing date\n4711,10,Pump,2025-03-01,2025-03-04,2025-03-05\n4711,20,Valve,2025-03-01,2025-03-09,2025-03-10\n4711,30,Seal,2025-03-01,2025-03-04,2025-03-05\n4712,10,Pump,2025-03-02,2025-03-03,\n";
    const { names, rows } = table(lines);
    expect(milestoneColumns(names, rows)).toBeNull();
    const offered = dateStepColumns(names, rows)!;
    expect(offered.caseColumn).toBeNull();
    const plan = milestonePlan(names, offered, ["Created on", "Ship date", "Billing date"], "Sales Order");
    const { header, rows: written } = await rowsOf(await fileWithMilestoneSteps(new File([lines], "lines.csv"), ",", plan));
    expect(header).toEqual(["Sales Order", "Item", "Material", "Activity", "Timestamp"]);
    expect(written.map((row) => `${row[0]} ${row[3]} ${row[4]} ${row[2]}`)).toEqual([
      "4711 Created 2025-03-01 Pump", "4711 Ship date 2025-03-04 Pump", "4711 Billing date 2025-03-05 Pump",
      "4711 Ship date 2025-03-09 Valve", "4711 Billing date 2025-03-10 Valve",
      "4712 Created 2025-03-02 Pump", "4712 Ship date 2025-03-03 Pump"]);
    expect(milestoneText(offered, plan.steps)).toBe("Each date filled in is read as a step named after its column, at that date (“Created” from “Created on”, “Ship date”, “Billing date”), in time order; a step at the same date in another row of the same case is read once.");
    // An event log with start and end times is offered them too, never picked.
    const log = table("Case ID,Activity,Start,End\n1,A,2025-01-01 10:00,2025-01-01 11:00\n1,B,2025-01-02 10:00,2025-01-02 11:00\n");
    expect(dateStepColumns(log.names, log.rows)?.dates.map((date) => date.name)).toEqual(["Start", "End"]);
    expect(milestoneColumns(log.names, log.rows)).toBeNull();
  });

  it("reads a change history's status with the reassignments between, carrying the other fields", async () => {
    const jira = [
      "Issue Key,Changed By,Changed At,Field,From,To",
      "PAY-1,ana,2025-03-03 09:00:00,status,,Open",
      "PAY-1,ben,2025-03-03 12:00:00,priority,Medium,High",
      "PAY-1,ben,2025-03-04 10:00:00,status,Open,In Progress",
      "PAY-1,ben,2025-03-04 10:00:00,assignee,,carla",
      "PAY-1,carla,2025-03-06 10:00:00,assignee,carla,dev",
      "PAY-1,dev,2025-03-07 10:00:00,status,In Progress,Done",
    ].join("\n") + "\n";
    const join: ActivityJoin = { first: "Field", second: "To", separator: ": ", name: "status", only: "status", also: ["assignee"], history: true,
      carry: { caseColumn: "Issue Key", timeColumns: ["Changed At"], oldColumn: "From" } };
    const { header, rows } = await rowsOf(await fileWithJoinedActivity(new File([jira], "jira.csv"), ",", join));
    expect(header).toEqual(["Issue Key", "Changed By", "Changed At", "From", "status", "assignee", "priority"]);
    expect(rows.map((row) => `${row[4]} | ${row[6]} | ${row[5]}`)).toEqual([
      "Open | Medium | ", "In Progress | High | carla", "assignee: carla | High | carla", "assignee: dev | High | dev", "Done | High | dev"]);
    expect(activityJoinText(join, true)).toBe("The changes of “status” are read as steps (its new values, “To”), and those of “assignee” beside them as the field and its new value (“assignee: …”; a field of more than 20 different values as “assignee changed”).");
    // Without the carried fields, and a field of many values read as changed.
    const many = jira + Array.from({ length: 25 }, (_, index) => `PAY-2,ana,2025-03-0${1 + (index % 9)} 0${index % 10}:00:00,assignee,,person${index}`).join("\n") + "\nPAY-2,ana,2025-03-01 08:00:00,status,,Open\n";
    const plain = await rowsOf(await fileWithJoinedActivity(new File([many], "jira.csv"), ",", { ...join, carry: undefined }));
    expect(new Set(plain.rows.map((row) => row[row.length - 1]))).toEqual(new Set(["Open", "In Progress", "Done", "assignee changed"]));
  });
});
