import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { MineraExport, Trace } from "../src/types";
import { stepStay, stepStays, stepStayTable } from "../src/step-stays";
import { StepStayLine } from "../src/components/PathWhy";
import { describe, expect, it } from "vitest";
import { csvHeaderNames, csvRecords } from "../src/app-logic";
import { activityJoinText, carriedFieldsText, changeTime, wideFields, FieldHistory, fileWithJoinedActivity, joinedFileChoice, rememberJoinedFile, slashDatesDayFirst, withJoinedActivity, type ActivityJoin } from "../src/csv-activity-join";
import { COMBINED_TIMESTAMP, fileRewrittenInPieces, forEachPieceOf, splitDateTimeColumns, withDateTimeColumn } from "../src/csv-date-time";
import { looksLikeDate } from "../src/csv-column-guess";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";

// Round LM-C58: a change history read for one field keeps the other fields as they stood at each of its changes,
// and its columns can be chosen again on the file as picked.

const JIRA = [
  "Issue Key,Changed By,Changed At,Field,From,To",
  "PAY-1,ana,2025-03-03 09:00:00,status,,Open",
  "PAY-1,ben,2025-03-03 12:00:00,priority,Medium,High",
  // The assignee is set in the same entry as the move to In Progress, and written after it.
  "PAY-1,ben,2025-03-04 10:00:00,status,Open,In Progress",
  "PAY-1,ben,2025-03-04 10:00:00,assignee,,carla",
  "PAY-1,carla,2025-03-05 10:00:00,description,,\"The payment page times out after the card details are entered, every time, on every browser we tried\"",
  "PAY-1,carla,2025-03-06 10:00:00,assignee,carla,dev",
  "PAY-1,dev,2025-03-07 10:00:00,status,In Progress,Done",
  "PAY-2,ana,2025-03-03 10:00:00,status,,Open",
  "PAY-2,eli,2025-03-08 10:00:00,priority,Low,Medium",
  "PAY-2,eli,2025-03-05 10:00:00,status,Open,Done",
].join("\n") + "\n";

const join = (carry = true): ActivityJoin => ({ first: "Field", second: "To", separator: ": ", name: "status", only: "status",
  ...(carry ? { carry: { caseColumn: "Issue Key", timeColumns: ["Changed At"], oldColumn: "From" } } : {}) });

const rowsOf = async (file: File, delimiter = ",") => {
  const records = csvRecords(await file.text(), false, Number.POSITIVE_INFINITY).map((record) => csvHeaderNames(record, delimiter));
  return { header: records[0], rows: records.slice(1) };
};

describe("the other fields at each change (round LM-C58)", () => {
  it("keeps each field as it stood when the status changed", async () => {
    const { header, rows } = await rowsOf(await fileWithJoinedActivity(new File([JIRA], "jira.csv"), ",", join()));
    // The long description is not carried; the most changed fields first.
    // The field column and the new values (now the activity) are left out.
    expect(header).toEqual(["Issue Key", "Changed By", "Changed At", "From", "status", "assignee", "priority"]);
    expect(rows.map((row) => row.slice(4).join("|"))).toEqual([
      "Open||Medium",
      // Same time as the status change: the new assignee counts.
      "In Progress|carla|High",
      "Done|dev|High",
      // Before a field's first change: its old value.
      "Open||Low",
      "Done||Low",
    ]);
  });
  it("orders a case's changes by their time, not the file's order", async () => {
    const lines = JIRA.trim().split("\n");
    const shuffled = [lines[0], ...lines.slice(1).reverse()].join("\n") + "\n";
    const { rows } = await rowsOf(await fileWithJoinedActivity(new File([shuffled], "jira.csv"), ",", join()));
    const byStep = new Map(rows.map((row) => [`${row[0]} ${row[4]}`, row.slice(5).join("|")]));
    expect(byStep.get("PAY-1 In Progress")).toBe("carla|High");
    expect(byStep.get("PAY-1 Done")).toBe("dev|High");
    expect(byStep.get("PAY-2 Done")).toBe("|Low");
  });
  it("reads SAP's date and time columns, and leaves the other fields out when asked", async () => {
    const sap = ["OBJECTID;USERNAME;UDATE;UTIME;FNAME;VALUE_NEW;VALUE_OLD",
      "4711;ANA;20250303;090000;STAT;Open;", "4711;BEN;20250304;100000;STAT;Released;Open", "4711;BEN;20250303;120000;PRIO;1;3"].join("\n");
    const carried = await fileWithJoinedActivity(new File([sap], "cdpos.csv"), ";", { first: "FNAME", second: "VALUE_NEW", separator: ": ", name: "STAT", only: "STAT",
      carry: { caseColumn: "OBJECTID", timeColumns: ["UDATE", "UTIME"], oldColumn: "VALUE_OLD" } });
    const { header, rows } = await rowsOf(carried, ";");
    expect(header).toEqual(["OBJECTID", "USERNAME", "UDATE", "UTIME", "VALUE_OLD", "STAT", "PRIO"]);
    expect(rows.map((row) => row.slice(5).join("|"))).toEqual(["Open|3", "Released|1"]);
    const plain = await rowsOf(await fileWithJoinedActivity(new File([JIRA], "jira.csv"), ",", join(false)));
    expect(plain.header).toEqual(["Issue Key", "Changed By", "Changed At", "From", "status"]);
  });
  it("names a field's column apart from a column the file has", () => {
    const history = new FieldHistory(join());
    history.read("Issue Key,Changed By,Changed At,Field,From,To\nPAY-1,a,2025-03-03,status,,Open\nPAY-1,a,2025-03-03,Changed By,x,y\n", ",");
    history.settle();
    expect(history.fields).toEqual([{ field: "Changed By", column: "Changed By (at this step)" }]);
  });
  it("reads the times change histories are written with", () => {
    const at = Date.UTC(2025, 1, 18, 10, 5);
    expect(changeTime("2025-02-18 10:05:00")).toBe(at);
    expect(changeTime("2025-02-18T11:05:00+01:00")).toBe(at);
    expect(changeTime("18/Feb/25 10:05 AM")).toBe(at);
    expect(changeTime("18/Feb/25 10:05 PM")).toBe(at + 12 * 3_600_000);
    expect(changeTime("18.02.2025 10:05")).toBe(at);
    expect(changeTime("2/18/2025 10:05 AM")).toBe(at);
    expect(changeTime("18/02/2025 10:05", true)).toBe(at);
    expect(changeTime("20250218100500")).toBe(at);
    expect(changeTime("Feb 18, 2025 10:05 AM")).toBe(at);
    expect(changeTime("18 Feb 2025 10:05")).toBe(at);
    expect(Number.isNaN(changeTime("soon"))).toBe(true);
    expect(slashDatesDayFirst(["02/12/2025", "18/02/2025"])).toBe(true);
    expect(slashDatesDayFirst(["02/12/2025", "2/18/2025"])).toBe(false);
  });
  it("guesses Jira's own times as the timestamp", () => {
    for (const value of ["22/Apr/25 01:43 PM", "18-Feb-2025 10:00", "18 Feb 2025", "Feb 18, 2025 10:09 AM", "Sept 3 2025"]) expect(looksLikeDate(value), value).toBe(true);
    for (const value of ["12 Pcs 2024", "May", "A-12"]) expect(looksLikeDate(value), value).toBe(false);
    const rows = [["PAY-1", "ana", "22/Apr/25 01:43 PM", "status", "", "Open"], ["PAY-1", "ben", "23/Apr/25 09:10 AM", "status", "Open", "Done"]];
    expect(guessedCsvRoles(["Issue Key", "Changed By", "Changed At", "Field", "From", "To"], rows).timestampColumn).toBe("Changed At");
  });
  it("says which fields are kept", () => {
    expect(carriedFieldsText(["assignee", "priority"], "status")).toBe("The other fields (“assignee”, “priority”) are kept at each step as they stood when status changed, as columns of their own; long text fields are left out.");
  });
  it("rewrites in pieces as before", async () => {
    const pieces: string[] = [];
    await forEachPieceOf(new File([JIRA], "jira.csv"), (text) => pieces.push(text));
    expect(pieces).toEqual([JIRA]);
    expect(await (await fileRewrittenInPieces(new File([JIRA], "jira.csv"), (text) => withJoinedActivity(text, ",", join(false)))).text()).toBe(withJoinedActivity(JIRA, ",", join(false)));
  });
  it("remembers the file as picked for choosing the columns again", () => {
    const picked = new File([JIRA], "jira.csv"), rewritten = new File(["x"], "jira.csv");
    rememberJoinedFile(rewritten, { file: picked, roles: { caseColumn: "Issue Key", activityColumn: "Field" }, join: { second: "To", only: "status", carry: true } });
    expect(joinedFileChoice(rewritten)?.file).toBe(picked);
    expect(joinedFileChoice(picked)).toBeUndefined();
  });
});

describe("how long cases stay at each step (round LM-C58)", () => {
  const at = (hours: number) => new Date(Date.UTC(2025, 2, 3) + hours * 3_600_000).toISOString();
  const trace = (id: string, steps: Array<[number, number]>): Trace => ({ case_id: id, events: steps.map(([activity, hours]) => ({ activity, timestamp: at(hours) })) }) as Trace;
  const names = ["Open", "In Progress", "In Review", "Done"];
  const traces = [
    trace("A", [[0, 0], [1, 2], [2, 10], [3, 12]]),
    trace("B", [[0, 0], [1, 4], [2, 6], [1, 30], [2, 32], [3, 33]]),
    // Still in review.
    trace("C", [[0, 0], [1, 1], [2, 3]]),
  ];
  it("times each step from reaching it to the case's next step", () => {
    const stays = stepStays(names, traces);
    expect(stays.map((stay) => [stay.activity, stay.count, stay.median / 3600, stay.mean / 3600, stay.max / 3600, stay.last])).toEqual([
      ["In Review", 3, 2, 9, 24, 1],
      ["In Progress", 4, 2, 3.5, 8, 0],
      ["Open", 3, 2, 7 / 3, 4, 0],
    ]);
    expect(stays.reduce((sum, stay) => sum + stay.share, 0)).toBeCloseTo(1);
    expect(stepStay(names, traces, "Done")).toBeNull();
    expect(stepStay(names, traces, "In Review")?.count).toBe(3);
    const sheet = stepStayTable(stays, false);
    expect([...sheet.rows][0]).toEqual(["In Review", 3, 2, 9, 24, 27 / 48, 1]);
  });
  it("shows on the Process map's details of a step and in Timing", () => {
    const data = { activities: names.map((name) => ({ name })), edges: [], variants: [], trace_count: 3, event_count: 13, dataset: "x" } as unknown as MineraExport;
    expect(renderToStaticMarkup(createElement(StepStayLine, { cases: { data }, step: "In Review" }))).toBe("");
  });
});

describe("every field of a change history, and SAP's change documents (round LM-C58)", () => {
  it("reads a field of many values as the field changed", async () => {
    const lines = ["Issue Key,Changed By,Changed At,Field,From,To"];
    for (let issue = 0; issue < 30; issue++) {
      lines.push(`PAY-${issue},ana,2025-03-03 09:00:00,status,,Open`);
      lines.push(`PAY-${issue},ana,2025-03-03 10:00:00,description,,The page times out on card ${issue}`);
    }
    const file = new File([lines.join("\n") + "\n"], "jira.csv");
    expect([...await wideFields(file, ",", { first: "Field", second: "To" })]).toEqual(["description"]);
    const { header, rows } = await rowsOf(await fileWithJoinedActivity(file, ",", { first: "Field", second: "To", separator: ": ", name: "Activity", history: true }));
    const activities = new Set(rows.map((row) => row[header.indexOf("Activity")]));
    expect([...activities]).toEqual(["status: Open", "description changed"]);
    expect(activityJoinText({ first: "Field", second: "To", separator: ": ", name: "Activity" }, true)).toContain("(“description changed”)");
  });
  it("joins SAP's eight-digit dates and six-digit times, and guesses the case on rows in any order", () => {
    const names = ["OBJECTID", "USERNAME", "UDATE", "UTIME", "FNAME", "VALUE_NEW", "VALUE_OLD"];
    const rows = [
      ["PAY-2300", "ANA", "20250422", "134338", "assignee", "ana", ""], ["PAY-1033", "CARLA", "20250507", "033833", "status", "In Review", "In Progress"],
      ["PAY-2368", "FINN", "20250310", "234405", "status", "In Review", "In Progress"], ["PAY-2219", "ELI", "20250511", "043500", "status", "Done", "In Review"],
      ["PAY-1080", "DEV", "20250413", "123400", "assignee", "dev", ""], ["PAY-1033", "DEV", "20250508", "093833", "status", "Done", "In Review"],
    ];
    const split = splitDateTimeColumns(names, rows);
    expect(split).toEqual({ date: "UDATE", time: "UTIME", name: "UDATE UTIME" });
    const roles = guessedCsvRoles(names, rows);
    expect([roles.caseColumn, roles.activityColumn, roles.timestampColumn]).toEqual(["OBJECTID", "FNAME", COMBINED_TIMESTAMP]);
    const text = withDateTimeColumn([names.join(";"), ...rows.map((row) => row.join(";"))].join("\n"), ";", split!);
    expect(text.split("\n")[1]).toBe("PAY-2300;ANA;2025-04-22 13:43:38;assignee;ana;");
    // Six digits under another name (an order number) are no time of day.
    expect(splitDateTimeColumns(["Order", "Date", "Number"], [["1", "20250422", "134338"], ["2", "20250423", "100000"]])).toBeNull();
  });
});
