import { describe, expect, it } from "vitest";
import { csvHeaderNames, csvRecords } from "../src/app-logic";
import { fileWithMilestoneSteps, milestoneColumns, milestonePlan, milestoneText, stepByColumns, stepNameOf, stepNames } from "../src/csv-milestones";
import { logColumnsText } from "../src/components/LogColumnsLine";
import { fileWithRepeatedColumnsJoined, repeatedColumnGroups, repeatedColumnsText, withRepeatedColumnsJoined } from "../src/csv-repeated";

// Round LM-C60: a table of one row per case reads its steps under readable names, each by whoever did it.

const table = (text: string, delimiter = ",") => {
  const records = csvRecords(text, false, Number.POSITIVE_INFINITY).map((record) => csvHeaderNames(record, delimiter));
  return { names: records[0], rows: records.slice(1) };
};
const rowsOf = async (file: File) => { const read = table(await file.text()); return { header: read.names, rows: read.rows }; };

const INCIDENTS = [
  "number,short_description,state,assigned_to,opened_by,opened_at,resolved_by,resolved_at,closed_by,closed_at,sys_created_on,sys_updated_on",
  "INC001,VPN down,Closed,dev,desk1,2025-01-02 10:00:00,dev,2025-01-02 12:00:00,system,2025-01-05 12:00:00,2025-01-02 10:00:01,2025-01-05 12:00:01",
  "INC002,Mail,Resolved,ana,desk2,2025-01-03 10:00:00,ben,2025-01-04 12:00:00,,,2025-01-03 10:00:01,2025-01-04 12:00:00",
  "INC003,Printer,New,,desk1,2025-01-03 11:00:00,,,,,2025-01-03 11:00:01,2025-01-03 11:00:00",
].join("\n") + "\n";

const JIRA = [
  "Issue key,Status,Assignee,Reporter,Created,Updated,Resolved",
  "PAY-1,Done,Ana Silva,Ben Ko,09/Feb/25 12:04 AM,17/Feb/25 12:02 PM,16/Feb/25 01:45 AM",
  "PAY-2,Open,Carla M,Ana Silva,07/May/25 08:36 AM,08/May/25 03:08 AM,",
  "PAY-3,Done,Ana Silva,Dev Patel,01/Mar/25 09:00 AM,05/Mar/25 10:00 AM,04/Mar/25 05:30 PM",
].join("\n") + "\n";

describe("round LM-C60: readable step names and who did each step", () => {
  it("reads a column name written for a program as a word, and keeps names written with spaces", () => {
    expect(["opened_at", "sys_created_on", "CreatedDate", "ClosedDate", "resolved_date", "u_approved_at", "first_response_time", "resolved"].map(stepNameOf))
      .toEqual(["Opened", "Created", "Created", "Closed", "Resolved", "Approved", "First response", "Resolved"]);
    // Round LM-C290: "Erstellt am" reads as "Created at" does since LM-C62, without the word before its day.
    expect(["Ship Date", "Created", "Erstellt am", "Bestelldatum", "DATE", "at", "ID"].map(stepNameOf)).toEqual(["Ship Date", "Created", "Erstellt", "Bestelldatum", "DATE", "at", "ID"]);
    // Two columns that would read the same keep their own names.
    expect(stepNames(["created_at", "created_on", "closed_at"])).toEqual(["created_at", "created_on", "Closed"]);
  });

  it("leaves a record's system dates unticked beside the steps", () => {
    const { names, rows } = table(INCIDENTS);
    const found = milestoneColumns(names, rows)!;
    expect(found.caseColumn).toBe("number");
    expect(found.dates.map((date) => `${date.name}${date.step ? "" : ` (${date.why})`}`)).toEqual(["opened_at", "resolved_at", "closed_at", "sys_created_on (system)", "sys_updated_on (last)"]);
  });

  it("finds the column of who did each step", () => {
    const now = table(INCIDENTS);
    expect(stepByColumns(now.names, now.rows, ["opened_at", "resolved_at", "closed_at"], ["number"])).toEqual(["opened_by", "resolved_by", "closed_by"]);
    const jira = table(JIRA);
    expect(stepByColumns(jira.names, jira.rows, ["Created", "Resolved"])).toEqual(["Reporter", null]);
    const sales = table("Id,StageName,OwnerId,CreatedById,CreatedDate,CloseDate\n006A,Closed Won,005O1,005U1,2025-01-02T10:00:00.000+0000,2025-02-01\n006B,Prospecting,005O2,005U2,2025-01-05T10:00:00.000+0000,\n");
    expect(stepByColumns(sales.names, sales.rows, ["CreatedDate", "CloseDate"])).toEqual(["CreatedById", null]);
    const orders = table("Order ID,Order Date,Approval Date,Approved by,Ship Date,Shipped By,Carrier\nSO-1,2025-01-02,2025-01-03,kim,2025-01-05,lee,DHL\nSO-2,2025-01-04,2025-01-04,kim,,,\n");
    expect(stepByColumns(orders.names, orders.rows, ["Order Date", "Approval Date", "Ship Date"])).toEqual([null, "Approved by", "Shipped By"]);
    const german = table("Auftragsnr;Erstellt am;Erstellt von;Freigabe am;Freigegeben von\nA1;01.02.2025;anna;02.02.2025;bernd\nA2;02.02.2025;carl;;\n", ";");
    expect(stepByColumns(german.names, german.rows, ["Erstellt am", "Freigabe am"])).toEqual(["Erstellt von", "Freigegeben von"]);
    // A date column or a step column is no one's name.
    const dated = table("Case,Created,Created by,Closed,Closed by\nC1,2025-01-01,2025-01-01,2025-01-02,ann\n");
    expect(stepByColumns(dated.names, dated.rows, ["Created", "Closed"])).toEqual([null, "Closed by"]);
  });

  it("writes each step under its readable name, by whoever did it", async () => {
    const { names, rows } = table(INCIDENTS);
    const found = milestoneColumns(names, rows)!;
    const steps = ["opened_at", "resolved_at", "closed_at"];
    const plan = milestonePlan(names, found, steps, "number", { opened_at: "opened_by", resolved_at: "resolved_by", closed_at: "closed_by" }, "assigned_to");
    expect([plan.names, plan.resourceName]).toEqual([["Opened", "Resolved", "Closed"], "Resource"]);
    const out = await rowsOf(await fileWithMilestoneSteps(new File([INCIDENTS], "incident.csv"), ",", plan));
    const at = (name: string) => out.header.indexOf(name);
    expect(out.rows.map((row) => `${row[at("number")]} ${row[at("Activity")]} ${row[at("Resource")]}`)).toEqual([
      "INC001 Opened desk1", "INC001 Resolved dev", "INC001 Closed system", "INC002 Opened desk2", "INC002 Resolved ben", "INC003 Opened desk1"]);
    // The resource picked stays a column of its own.
    expect(out.rows[1][at("assigned_to")]).toBe("dev");
    expect(milestoneText(found, steps, plan.by ? Object.fromEntries(steps.map((step, index) => [step, plan.by![index]!])) : {}, "assigned_to"))
      .toContain("(“Opened” from “opened_at”, “Resolved” from “resolved_at”, “Closed” from “closed_at”), in time order. Each step's resource from its own column: “Opened” by “opened_by”, “Resolved” by “resolved_by”, “Closed” by “closed_by”.");
  });

  it("takes the resource picked for a step without a column of its own", async () => {
    const { names, rows } = table(JIRA);
    const found = milestoneColumns(names, rows)!;
    const plan = milestonePlan(names, found, ["Created", "Resolved"], "Issue key", { Created: "Reporter" }, "Assignee");
    const out = await rowsOf(await fileWithMilestoneSteps(new File([JIRA], "jira.csv"), ",", plan));
    const at = (name: string) => out.header.indexOf(name);
    expect(out.rows.map((row) => `${row[at("Issue key")]} ${row[at("Activity")]} ${row[at("Resource")]}`)).toEqual([
      "PAY-1 Created Ben Ko", "PAY-1 Resolved Ana Silva", "PAY-2 Created Ana Silva", "PAY-3 Created Dev Patel", "PAY-3 Resolved Ana Silva"]);
    expect(milestoneText(found, ["Created", "Resolved"], { Created: "Reporter" }, "Assignee")).toContain("Each step's resource from its own column: “Created” by “Reporter”; the other by “Assignee”.");
    // Without its own columns the table opens as before: no column added.
    const plain = milestonePlan(names, found, ["Created", "Resolved"], "Issue key", {}, "Assignee");
    expect(plain.resourceName).toBeUndefined();
    expect((await rowsOf(await fileWithMilestoneSteps(new File([JIRA], "jira.csv"), ",", plain))).header).toEqual(["Issue key", "Status", "Assignee", "Reporter", "Updated", "Activity", "Timestamp"]);
  });

  it("names the resource of each step in the columns line", () => {
    expect(logColumnsText({ caseColumn: "Issue key", activityColumn: "Activity", timestampColumn: "Timestamp", resourceColumn: "Resource" }, null, ["Created", "Resolved"], { Created: "Reporter" }, "Assignee"))
      .toBe("Read with case from “Issue key” and resource from “Reporter” for “Created” and “Assignee” for the other steps; the steps are the dates in “Created” and “Resolved”.");
    expect(logColumnsText({ caseColumn: "number", activityColumn: "Activity", timestampColumn: "Timestamp", resourceColumn: "Resource" }, null, ["opened_at", "closed_at"], { opened_at: "opened_by", closed_at: "closed_by" }, "assigned_to"))
      .toBe("Read with case from “number” and resource from “opened_by” for “Opened”, “closed_by” for “Closed”; the steps are the dates in “opened_at” and “closed_at”.");
  });

  it("reads Jira's columns of one name as one column, each issue's values joined", async () => {
    const text = [
      "Issue key,Status,Created,Resolved,Labels,Labels,Labels,Sprint,Sprint,Story Points,Story Points",
      "PAY-1,Done,2025-02-01 10:00,2025-02-03 10:00,backend,urgent,,PAY Sprint 1,PAY Sprint 2,3,5",
      "PAY-2,Open,2025-02-02 10:00,,urgent,,,PAY Sprint 2,,1,",
      "PAY-3,Done,2025-02-03 10:00,2025-02-04 10:00,,,,,,,",
      "\"PAY-4\",Done,2025-02-03 10:00,2025-02-05 10:00,\"ux, web\",urgent,urgent,,,2,",
    ].join("\n") + "\n";
    const { names, rows } = table(text);
    // Text columns are joined; two columns of numbers of one name stay apart.
    expect(repeatedColumnGroups(names, rows)).toEqual([{ name: "Labels", indices: [4, 5, 6] }, { name: "Sprint", indices: [7, 8] }]);
    const out = table(withRepeatedColumnsJoined(text, ",", repeatedColumnGroups(names, rows)));
    expect(out.names).toEqual(["Issue key", "Status", "Created", "Resolved", "Labels", "Sprint", "Story Points", "Story Points"]);
    expect(out.rows.map((row) => `${row[4]}|${row[5]}`)).toEqual(["backend, urgent|PAY Sprint 1, PAY Sprint 2", "urgent|PAY Sprint 2", "|", "ux, web, urgent|"]);
    const joined = await fileWithRepeatedColumnsJoined(new File([text], "jira.csv"), text, false);
    expect(joined!.joined).toEqual([{ name: "Labels", count: 3 }, { name: "Sprint", count: 2 }]);
    expect(table(await joined!.file.text()).names).toEqual(out.names);
    expect(repeatedColumnsText(joined!.joined)).toBe("Columns of the same name are read as one, each row's values joined (“backend, urgent”): “Labels” (3 columns) and “Sprint” (2 columns).");
    // A header naming each column once, or only unnamed columns twice, is left alone.
    expect(await fileWithRepeatedColumnsJoined(new File(["a,b,,\n1,2,,\n"], "x.csv"), "a,b,,\n1,2,,\n", false)).toBeNull();
    expect(await fileWithRepeatedColumnsJoined(new File(["a,b\n1,2\n"], "x.csv"), "a,b\n1,2\n", false)).toBeNull();
    // A column read as the activity is no list.
    const log = table("case_id,activity,activity,timestamp\none,A,X,2026-01-01T00:00:00Z\n");
    expect(repeatedColumnGroups(log.names, log.rows)).toEqual([]);
  });
});
