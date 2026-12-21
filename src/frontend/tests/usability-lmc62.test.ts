import { describe, expect, it } from "vitest";
import { csvHeaderNames, csvRecords } from "../src/app-logic";
import { laterTime } from "../src/csv-activity-join";
import { csvNeedsColumnChoice, peopleColumn } from "../src/csv-column-guess";
import { fileWithMilestoneSteps, milestoneColumns, milestonePlan, milestoneText, stepByColumns, stepNameOf, stepNames, stepUnits } from "../src/csv-milestones";
import { areDatedNotes, areWorkNotes, datedNotes } from "../src/csv-notes";
import { fileWithRepeatedColumnsJoined } from "../src/csv-repeated";
import { stepPairs } from "../src/csv-step-pairs";
import { findStartSource, parseStartTime, stepTiming } from "../src/step-durations";
import { logColumnsText } from "../src/components/LogColumnsLine";
import type { MineraExport, Trace } from "../src/types";

// Round LM-C62: a step's start and end column read as one step, work logged as steps, an order's lines by the order's dates.

const table = (text: string, delimiter = ",") => {
  const records = csvRecords(text, false, Number.POSITIVE_INFINITY).map((record) => csvHeaderNames(record, delimiter));
  return { names: records[0], rows: records.slice(1) };
};
const written = async (text: string, plan: ReturnType<typeof milestonePlan>, columns: readonly string[]) => {
  const out = table(await (await fileWithMilestoneSteps(new File([text], "table.csv"), ",", plan)).text());
  return out.rows.map((row) => columns.map((name) => row[out.names.indexOf(name)]).join(" | "));
};
const steps = (columns: { dates: Array<{ name: string; step: boolean }> }) => columns.dates.filter((date) => date.step).map((date) => date.name);

const WAREHOUSE = [
  "Work order,Customer,Received,Picking Start,Picking End,Packing Start,Packing End,Shipped,Cancelled,Picked by",
  "WO-1,Acme,2025-03-01 08:00,2025-03-01 09:00,2025-03-01 10:30,2025-03-01 11:00,2025-03-01 11:20,2025-03-02 08:00,,ana",
  "WO-2,Bolt,2025-03-01 08:30,2025-03-01 12:00,2025-03-01 13:00,2025-03-01 15:00,,,,ben",
  "WO-3,Acme,2025-03-02 08:00,2025-03-02 09:00,2025-03-02 09:20,,,,2025-03-02 10:00,ana",
  "WO-4,Core,2025-03-03 08:00,2025-03-03 09:00,2025-03-03 09:40,2025-03-03 10:00,2025-03-03 10:15,2025-03-03 12:00,,ben",
  "WO-5,Core,2025-03-04 08:00,2025-03-04 09:00,2025-03-04 09:50,2025-03-04 10:00,2025-03-04 10:20,2025-03-04 12:00,,ben",
  "WO-6,Core,2025-03-05 08:00,2025-03-05 09:00,2025-03-05 09:10,2025-03-05 10:00,2025-03-05 10:20,2025-03-05 12:00,,ana",
].join("\n") + "\n";

describe("round LM-C62: a start and an end column as one step", () => {
  it("pairs the columns by their names", () => {
    const named = (columns: string[]) => stepPairs([...columns, "Closed", "Paid"]).map((pair) => `${pair.name}: ${pair.start} > ${pair.end}`);
    expect(named(["Picking Start", "Picking End", "Packing Start Time", "Packing End Time"])).toEqual(["Picking: Picking Start > Picking End", "Packing: Packing Start Time > Packing End Time"]);
    expect(named(["Beginn Fräsen", "Ende Fräsen"])).toEqual(["Fräsen: Beginn Fräsen > Ende Fräsen"]);
    expect(named(["triage_started_at", "triage_completed_at", "xRayStart", "xRayEnd"])).toEqual(["Triage: triage_started_at > triage_completed_at", "X ray: xRayStart > xRayEnd"]);
    expect(named(["Start of surgery", "End of surgery", "X-Ray Begin", "X-Ray Finish"])).toEqual(["surgery: Start of surgery > End of surgery", "X-Ray: X-Ray Begin > X-Ray Finish"]);
    expect(named(["Station 1 In", "Station 1 Out", "Prüfung von", "Prüfung bis"])).toEqual(["Station 1: Station 1 In > Station 1 Out", "Prüfung: Prüfung von > Prüfung bis"]);
    // The whole case, a start without its end, or with two, a name already taken: columns of their own.
    expect(named(["Start Date", "End Date", "Order Start", "Order End", "Actual Start", "Actual End"])).toEqual([]);
    expect(named(["Picking Start", "Packing End"])).toEqual([]);
    expect(named(["Picking Start", "Picking End", "Picking Finished"])).toEqual([]);
    expect(named(["Paid Start", "Paid End"])).toEqual([]);
    expect(named(["Check-in Date", "Check-out Date", "Guest check in", "Guest check out"])).toEqual([]);
    // One start and one end alone are the two steps of the table.
    expect(stepPairs(["Repair Start", "Repair End"])).toEqual([]);
  });

  it("names HubSpot's stages without the pipeline they share", () => {
    const stage = (edge: string, name: string) => `Date ${edge} "${name} (Sales Pipeline)"`;
    const columns = [stage("entered", "Appointment Scheduled"), stage("exited", "Appointment Scheduled"), stage("entered", "Closed Won")];
    expect(stepNames(columns)).toEqual(["Appointment Scheduled", "Appointment Scheduled", "Closed Won"]);
    expect(stepUnits(columns, true).map((unit) => unit.name)).toEqual([columns[0], columns[1], "Closed Won"].map((_, index) => ["Appointment Scheduled", "Appointment Scheduled exited", "Closed Won"][index]));
    const { names, rows } = table(`Record ID,Deal,Amount,${columns.map((name) => `"${name.replace(/"/g, '""')}"`).join(",")}\n1,A,5,2025-01-01 10:00,2025-01-02 10:00,2025-01-03 10:00\n2,B,6,2025-01-02 10:00,,\n3,C,7,2025-01-02 10:00,2025-01-04 10:00,2025-01-05 10:00\n`);
    // "Scheduled" is the stage's name, not a plan.
    expect(steps(milestoneColumns(names, rows)!)).toEqual(columns);
  });

  it("writes one row a step with its start, one still running at its start, a rare date a step too", async () => {
    const { names, rows } = table(WAREHOUSE);
    const found = milestoneColumns(names, rows)!;
    expect(found.caseColumn).toBe("Work order");
    const picked = steps(found);
    expect(picked).toEqual(["Received", "Picking Start", "Picking End", "Packing Start", "Packing End", "Shipped", "Cancelled"]);
    const by = stepByColumns(names, rows, picked, ["Work order"]);
    expect(by).toEqual([null, "Picked by", "Picked by", null, null, null, null]);
    const plan = milestonePlan(names, found, picked);
    expect(plan.startName).toBe("Start");
    expect((await written(WAREHOUSE, plan, ["Work order", "Activity", "Start", "Timestamp"])).slice(0, 9)).toEqual([
      "WO-1 | Received |  | 2025-03-01 08:00", "WO-1 | Picking | 2025-03-01 09:00 | 2025-03-01 10:30", "WO-1 | Packing | 2025-03-01 11:00 | 2025-03-01 11:20", "WO-1 | Shipped |  | 2025-03-02 08:00",
      "WO-2 | Received |  | 2025-03-01 08:30", "WO-2 | Picking | 2025-03-01 12:00 | 2025-03-01 13:00", "WO-2 | Packing |  | 2025-03-01 15:00",
      "WO-3 | Received |  | 2025-03-02 08:00", "WO-3 | Picking | 2025-03-02 09:00 | 2025-03-02 09:20"]);
    expect(milestoneText(found, picked, { "Picking Start": "Picked by", "Picking End": "Picked by" }, "Customer")).toBe("One row per case (Work order): each date filled in is read as a step named after its column, at that date (“Received”, “Picking” from “Picking Start” to “Picking End”, “Packing” from “Packing Start” to “Packing End”, “Shipped”, “Cancelled”), in time order. A step with a start and an end is read as one step, so Timing shows how long it took; one not ended yet stands at its start. Each step's resource from its own column: “Picking” by “Picked by”; the others by “Customer”.");
    expect(logColumnsText({ caseColumn: "Work order", resourceColumn: "Resource" }, "Start", picked, { "Picking Start": "Picked by", "Picking End": "Picked by" }))
      .toBe("Read with case from “Work order” and resource from “Picked by” for “Picking”; the steps are the dates in “Received”, “Picking Start” to “Picking End”, “Packing Start” to “Packing End”, “Shipped” and “Cancelled”.");
    // Read apart, each column is a step as before.
    const apart = milestonePlan(names, found, picked, "Work order", undefined, undefined, true);
    expect([apart.names, apart.startName]).toEqual([picked, undefined]);
  });

  it("leaves a step without a start out of how long the step takes", () => {
    const at = (hour: number) => new Date(Date.UTC(2025, 0, 6, hour)).toISOString();
    const event = (activity: number, start: number | null, end: number) => ({ activity, timestamp: at(end), attributes: start === null ? {} : { Start: at(start) } });
    const traces = [1, 2, 3].map((id) => ({ case_id: `C${id}`, events: [event(0, 1, 3), event(1, id === 1 ? 4 : null, 8)] })) as unknown as Trace[];
    const data = { activities: [{ name: "Pick" }, { name: "Pack" }] } as unknown as MineraExport;
    const timing = stepTiming(data, traces, findStartSource(traces)!);
    expect(timing.durations.map((row) => [row.activity, row.count, row.median / 3600])).toEqual([["Pick", 3, 2], ["Pack", 1, 4]]);
  });
});

describe("round LM-C62: other trackers' exports", () => {
  it("reads GitLab's and Shopify's column names, and finds who opened an issue", () => {
    expect(["Created At (UTC)", "Paid at", "Fulfilled at", "Erstellt am", "Ship Date"].map(stepNameOf)).toEqual(["Created", "Paid", "Fulfilled", "Erstellt am", "Ship Date"]);
    const { names, rows } = table("Issue ID,Author,Assignee,Created At (UTC),Updated At (UTC),Closed At (UTC)\n1,ana,ben,2025-01-01 10:00:00,2025-01-02 10:00:00,2025-01-02 09:00:00\n2,ben,,2025-01-01 11:00:00,2025-01-01 11:00:00,\n3,ana,ben,2025-01-03 10:00:00,2025-01-04 10:00:00,2025-01-04 10:00:00\n");
    expect(stepByColumns(names, rows, steps(milestoneColumns(names, rows)!), ["Issue ID"])).toEqual(["Author", null]);
  });

  it("does not take a birthday, an expiry or the last state change for a step, and offers an empty date column", () => {
    const { names, rows } = table("Patient ID,Date of Birth,Admission Date,Discharge Date,Card valid until,State Change Date,Refund Date\n1,1980-01-02,2025-01-01,2025-01-05,2027-01-01,2025-01-05,\n2,1990-03-04,2025-01-02,2025-01-03,2028-01-01,2025-01-03,\n3,1970-05-06,2025-01-02,,2026-01-01,2025-01-02,\n");
    const found = milestoneColumns(names, rows)!;
    expect(found.dates.map((date) => `${date.name}: ${date.why ?? "step"}`)).toEqual(["Date of Birth: birth", "Admission Date: step", "Discharge Date: step", "Card valid until: plan", "State Change Date: last", "Refund Date: empty"]);
  });

  it("reads an order's lines by the order's own dates, an event log not", async () => {
    const shopify = "Name,Email,Paid at,Fulfilled at,Created at,Lineitem name\n#1001,a@x.com,2025-01-01 10:05:00 -0500,2025-01-03 10:00:00 -0500,2025-01-01 10:00:00 -0500,Mug\n#1001,a@x.com,,,2025-01-01 10:00:00 -0500,Shirt\n#1002,b@x.com,2025-01-02 10:05:00 -0500,2025-01-04 10:00:00 -0500,2025-01-02 10:00:00 -0500,Mug\n#1002,b@x.com,,,2025-01-02 10:00:00 -0500,Cap\n#1003,c@x.com,2025-01-03 10:05:00 -0500,,2025-01-03 10:00:00 -0500,Cap\n";
    const { names, rows } = table(shopify);
    expect(csvNeedsColumnChoice(names, rows)).toBe(true);
    const found = milestoneColumns(names, rows)!;
    expect([found.caseColumn, found.lines]).toEqual(["Name", true]);
    expect((await written(shopify, milestonePlan(names, found, steps(found)), ["Name", "Activity"]))).toEqual(["#1001 | Created", "#1001 | Paid", "#1001 | Fulfilled", "#1002 | Created", "#1002 | Paid", "#1002 | Fulfilled", "#1003 | Created", "#1003 | Paid"]);
    const log = table("Order ID,What,Opened,Changed\n1,A,2025-01-01,2025-01-01\n1,B,2025-01-01,2025-01-02\n2,A,2025-01-03,2025-01-03\n2,B,2025-01-03,2025-01-05\n");
    expect(milestoneColumns(log.names, log.rows)).toBeNull();
  });

  it("takes a column of people for the resource where the case is another", () => {
    const { names, rows } = table("Record ID,Deal owner,Created by,Stage\n1,ana,x,A\n2,ben,y,B\n3,ana,x,A\n");
    expect(peopleColumn(names, rows, ["Record ID"])).toBe("Deal owner");
  });
});

describe("round LM-C62: work logged (Jira's Log Work) as steps", () => {
  const JIRA = 'Issue key,Status,Assignee,Created,Resolved,Log Work,Log Work\nPAY-1,Done,ana,09/Feb/25 10:00 AM,16/Feb/25 01:45 AM,"Fixing; tests\ntoo;10/Feb/25 11:30 PM;carl;3600",;11/Feb/25 09:30 AM;ben;1800\nPAY-2,Done,ana,09/Feb/25 11:00 AM,10/Feb/25 01:45 AM,,\nPAY-3,Open,ben,10/Feb/25 11:00 AM,12/Feb/25 01:45 AM,Review;10/Feb/25 12:00 PM;ana;900,\n';

  it("reads the entries of a cell with the seconds each took", () => {
    expect(datedNotes("Fixing; tests\ntoo;10/Feb/25 11:30 PM;carl;3600\n;11/Feb/25 09:30 AM;ben;1800")).toEqual([
      { date: "10/Feb/25 11:30 PM", who: "carl", seconds: 3600, text: "Fixing; tests\ntoo" }, { date: "11/Feb/25 09:30 AM", who: "ben", seconds: 1800, text: "" }]);
    expect(datedNotes("a;b;c;12")).toEqual([]);
    expect([areDatedNotes([";10/Feb/25 11:30 PM;carl;3600"]), areWorkNotes([";10/Feb/25 11:30 PM;carl;3600"]), areWorkNotes(["10/Feb/25 11:30 PM;carl;Hi"])]).toEqual([true, true, false]);
  });

  it("writes a later time as the time itself is written", () => {
    expect(laterTime("28/Feb/25 11:30 PM", 3600)).toBe("01/Mar/25 12:30 AM");
    expect(laterTime("2025-02-28T23:30:00+02:00", 5400)).toBe("2025-03-01T01:00:00+02:00");
    expect(laterTime("2025-02-28 23:30", 60)).toBe("2025-02-28 23:31");
    expect(laterTime("28.02.2025 23:30:05", 3600)).toBe("01.03.2025 00:30:05");
    expect(laterTime("2/28/2025 11:30 PM", 3600)).toBe("03/01/2025 12:30 AM");
    expect(laterTime("28/02/2025 23:30", 3600, true)).toBe("01/03/2025 00:30");
    expect([laterTime("2025-02-28", 60), laterTime("soon", 60)]).toEqual(["2025-02-28", "soon"]);
  });

  it("reads a start with its month by name on the log's own clock", () => {
    expect(new Date(parseStartTime("20/Mar/25 12:57 PM", false)).toISOString()).toBe("2025-03-20T12:57:00.000Z");
    expect(new Date(parseStartTime("Mar 20, 2025 09:05", false)).toISOString()).toBe("2025-03-20T09:05:00.000Z");
    expect(new Date(parseStartTime("20-Mar-2025", false)).toISOString()).toBe("2025-03-20T00:00:00.000Z");
    expect(parseStartTime("20/Foo/25 12:57 PM", false)).toBeNaN();
  });

  it("makes each entry a step from its start for the time logged, by its author", async () => {
    const joined = (await fileWithRepeatedColumnsJoined(new File([JIRA], "jira.csv"), JIRA, false))!;
    const text = await joined.file.text(), { names, rows } = table(text);
    const found = milestoneColumns(names, rows)!;
    expect(found.dates.find((date) => date.name === "Log Work")).toMatchObject({ step: false, work: true });
    const picked = ["Created", "Resolved", "Log Work"];
    const plan = milestonePlan(names, found, picked, "Issue key", { "Log Work": "Log Work" }, "Assignee");
    expect((await written(text, plan, ["Issue key", "Activity", "Start", "Timestamp", "Resource"])).slice(0, 4)).toEqual([
      "PAY-1 | Created |  | 09/Feb/25 10:00 AM | ana", "PAY-1 | Log Work | 10/Feb/25 11:30 PM | 11/Feb/25 12:30 AM | carl",
      "PAY-1 | Log Work | 11/Feb/25 09:30 AM | 11/Feb/25 10:00 AM | ben", "PAY-1 | Resolved |  | 16/Feb/25 01:45 AM | ana"]);
    expect(milestoneText(found, picked)).toContain("Each entry of “Log Work” is a step of its own, from its start for the time logged.");
  });
});
