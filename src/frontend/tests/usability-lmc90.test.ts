import { describe, expect, it } from "vitest";
import { csvPreambleRecords } from "../src/csv-preamble";
import { csvHeaderNames, csvRecords } from "../src/app-logic";
import { acrossPlan, fileWithStepsDown, stepsAcrossText } from "../src/csv-across";
import { guessCsvRoles } from "../src/csv-column-guess";
import { milestoneColumns, milestonePlan, stepNames, withMilestoneSteps } from "../src/csv-milestones";
import { fileWithOpenEnds, hasOpenEnds, openEndsText } from "../src/csv-open-ends";
import { openableLogFile } from "../src/opened-log-file";
import { fileWithNumberedSteps, numberedStepsText } from "../src/csv-numbered-steps";
import { everyText, fileWithChangesOnly, snapshotSlices } from "../src/csv-snapshots";
import { stepsReadTogether } from "../src/csv-step-marks";
import { wholly } from "../src/slices";
import { xesInUsualOrder } from "../src/xes-step-marks";

const SAVED = Date.UTC(2025, 5, 30);
const csv = (rows: string[][], delimiter = ",", saved = SAVED) => new File([rows.map((row) => row.join(delimiter)).join("\n") + "\n"], "board.csv", { type: "text/csv", lastModified: saved });
const table = async (file: File, delimiter = ",") => csvRecords(await file.text(), false, Number.POSITIVE_INFINITY).map((record) => csvHeaderNames(record, delimiter));
const down = async (rows: string[][], delimiter = ",", saved = SAVED) => { const file = csv(rows, delimiter, saved); return fileWithStepsDown(file, await file.text(), false); };

describe("round LM-C90: a column for each day or week", () => {
  const board = [
    ["Order", "Customer", "2025-03-03", "2025-03-04", "2025-03-05", "2025-03-06"],
    ["SO-1", "Acme", "Ordered", "Ordered", "Picking", "Shipped"],
    ["SO-2", "Globex", "", "Ordered", "", "Ordered"],
    ["SO-3", "Acme", "Ordered", "Picking", "Ordered", ""],
  ];
  it("gives each state a row on the first day it is seen", async () => {
    const read = await down(board), rows = await table(read!);
    expect(rows).toEqual([
      // Round LM-C310: and until when the last one was seen, where that is later.
      ["Order", "Customer", "Status", "Date", "seen until"],
      ["SO-1", "Acme", "Ordered", "2025-03-03", ""], ["SO-1", "Acme", "Picking", "2025-03-05", ""], ["SO-1", "Acme", "Shipped", "2025-03-06", ""],
      ["SO-2", "Globex", "Ordered", "2025-03-04", "2025-03-06"],
      ["SO-3", "Acme", "Ordered", "2025-03-03", ""], ["SO-3", "Acme", "Picking", "2025-03-04", ""], ["SO-3", "Acme", "Ordered", "2025-03-05", ""],
    ]);
    expect(guessCsvRoles(rows[0], rows.slice(1))).toMatchObject({ caseColumn: "Order", activityColumn: "Status", timestampColumn: "Date" });
    expect(stepsAcrossText(read)).toContain("a column for each day (4 from 2025-03-03 to 2025-03-06)");
  });

  // Round LM-C378: saved in January, when its weeks had been seen; of a board saved in June they would be those of the year before.
  it("reads calendar weeks without a year as the last ones before the file was saved, and on into the next", async () => {
    const read = await down([["Bauteil", "KW 51", "KW 52", "KW 1", "KW 2"], ["B-1", "offen", "in Arbeit", "in Arbeit", "fertig"], ["B-2", "offen", "offen", "geprüft", "fertig"]], ";", Date.UTC(2026, 0, 9));
    expect((await table(read!, ";")).slice(1, 4)).toEqual([["B-1", "offen", "2025-12-15", ""], ["B-1", "in Arbeit", "2025-12-22", ""], ["B-1", "fertig", "2026-01-05", ""]]);
    expect(stepsAcrossText(read)).toContain("2025 is taken");
  });

  it("knows days as sheets write them", () => {
    const states = [["A", "new", "new", "done", "done"], ["B", "new", "done", "done", "done"]];
    const dates = (names: string[]) => { const plan = acrossPlan(["Item", ...names], states, true, 2025); return plan?.kind === "days" ? plan.days.map(({ date }) => date) : null; };
    const days = ["2025-03-03", "2025-03-04", "2025-03-05", "2025-03-13"];
    expect(dates(["03.03.2025", "04.03.2025", "05.03.2025", "13.03.2025"])).toEqual(days);
    expect(dates(["3/3/2025", "3/4/2025", "3/5/2025", "3/13/2025"])).toEqual(days);
    expect(dates(["03/03/2025", "04/03/2025", "05/03/2025", "13/03/2025"])).toEqual(days);
    expect(dates(["3-Mar", "4-Mar", "5-Mar", "13-Mar"])).toEqual(days);
    expect(dates(["Mo 03.03.", "Di 04.03.", "Mi 05.03.", "Do 13.03."])).toEqual(days);
    expect(dates(["2025-03-03 00:00:00", "2025-03-04 00:00:00", "2025-03-05 00:00:00", "2025-03-13 00:00:00"])).toEqual(days);
    expect(dates(["Jan 2025", "Feb 2025", "März 2025", "April 2025"])).toEqual(["2025-01-01", "2025-02-01", "2025-03-01", "2025-04-01"]);
    expect(dates(["2025-W10", "2025-W11", "2025-W12", "2025-W13"])).toEqual(["2025-03-03", "2025-03-10", "2025-03-17", "2025-03-24"]);
  });

  it("leaves hours, ticks and dates in such columns alone", () => {
    const names = board[0];
    for (const value of ["8", "7.5", "x", "2025-03-01"]) expect(acrossPlan(names, [["SO-1", "Acme", value, value, value, value], ["SO-2", "Acme", value, value, value, ""]])).toBeNull();
  });
});

describe("round LM-C90: a whole way in one cell or across numbered columns", () => {
  it("reads each step of a path as an event, in its order", async () => {
    const read = await down([["Session", "Path", "Device"], ["S1", "Landing > Search > Cart", "mobile"], ["S2", "Landing > Search", "desktop"], ["S3", "Landing > Cart > Search > Cart", "mobile"]]);
    expect((await table(read!)).slice(0, 5)).toEqual([["Session", "Device", "Step", "Step no"], ["S1", "mobile", "Landing", "1"], ["S1", "mobile", "Search", "2"], ["S1", "mobile", "Cart", "3"], ["S2", "desktop", "Landing", "1"]]);
    expect(stepsAcrossText(read)).toContain("“Path” holds all steps of a case in one cell");
  });

  it("does not take a category's place or a list of variants for a path", () => {
    const rows = [["P1", "Home > Garden > Tools", "1"], ["P2", "Home > Garden > Chairs", "2"], ["P3", "Home > Garden > Tools", "3"]];
    expect(acrossPlan(["Product", "Category path", "Stock"], rows)).toBeNull();
    expect(acrossPlan(["Variant", "Path", "Count"], rows)).toBeNull();
    expect(acrossPlan(["Product", "Breadcrumb", "Stock"], rows)).toBeNull();
  });

  it("reads “Step 1, Step 2, Step 3” without dates, if each row is a case filled from the first on", async () => {
    const file = csv([["Session", "Step 1", "Step 2", "Step 3", "Device"], ["S1", "Landing", "Search", "Cart", "mobile"], ["S2", "Landing", "Search", "", "mobile"], ["S3", "Landing", "Cart", "", "desktop"]]);
    const read = await fileWithNumberedSteps(file, await file.text(), false);
    expect((await table(read!)).slice(0, 4)).toEqual([["Session", "Device", "Step", "Step no"], ["S1", "mobile", "Landing", "1"], ["S1", "mobile", "Search", "2"], ["S1", "mobile", "Cart", "3"]]);
    expect(numberedStepsText(read)).toContain("nothing about when");
    const gaps = csv([["Session", "Step 1", "Step 2", "Step 3", "Device"], ["S1", "", "Search", "Cart", "mobile"], ["S2", "", "Search", "", "mobile"], ["S3", "Landing", "Cart", "", "desktop"]]);
    expect(await fileWithNumberedSteps(gaps, await gaps.text(), false)).toBeNull();
  });
});

describe("round LM-C90: steps down the side, a case in each column", () => {
  it("is turned over", async () => {
    const read = await down([["Milestone", "P-101", "P-102", "P-103"], ["Offer", "2025-01-06", "2025-01-08", "2025-02-01"], ["Order", "2025-01-10", "2025-01-15", ""], ["Delivery", "2025-02-01", "2025-02-03", ""], ["Manager", "Kim", "Lee", "Kim"]]);
    expect(await table(read!)).toEqual([["Case ID", "Offer", "Order", "Delivery", "Manager"], ["P-101", "2025-01-06", "2025-01-10", "2025-02-01", "Kim"], ["P-102", "2025-01-08", "2025-01-15", "2025-02-03", "Lee"], ["P-103", "2025-02-01", "", "", "Kim"]]);
    expect(stepsAcrossText(read)).toContain("a case in each column");
  });
  it("is told from a table with a date column for each step", () => {
    expect(acrossPlan(["Name", "Date 1", "Date 2", "Date 3"], [["Anna", "2025-01-06", "2025-01-08", "2025-02-01"], ["Ben", "2025-01-06", "2025-01-08", "2025-02-01"], ["Cleo", "2025-01-06", "2025-01-08", "2025-02-01"]])).toBeNull();
    expect(acrossPlan(["Order", "Created", "Sent", "Paid"], [["O-101", "2025-01-06", "2025-01-08", "2025-02-01"], ["O-102", "2025-01-06", "2025-01-08", "2025-02-01"], ["O-103", "2025-01-06", "2025-01-08", "2025-02-01"]])).toBeNull();
  });
});

describe("round LM-C90: every open case, day after day", () => {
  const states = ["New", "New", "In progress", "In progress", "In progress", "Closed"], on = (n: number) => `2025-03-${String(3 + n).padStart(2, "0")}`;
  const trace = (from: number) => ({ events: states.map((state, at) => ({ activity: ["New", "In progress", "Closed"].indexOf(state), timestamp: `${on(from + at)}T00:00:00Z` })) });
  it("is told from a log of events", () => {
    expect(wholly(snapshotSlices(Array.from({ length: 10 }, (_, i) => trace(i % 5))))).toEqual({ repeated: 30, of: 60, hours: 24 });
    // Rework on days of its own: the next event of a case is not on the log's next day.
    expect(wholly(snapshotSlices(Array.from({ length: 10 }, (_, i) => ({ events: trace(i).events.map((event, at) => ({ ...event, timestamp: `${on(at * 3 + i % 5)}T00:00:00Z` })) }))))).toBeNull();
    // No step twice in a row.
    expect(wholly(snapshotSlices(Array.from({ length: 10 }, (_, i) => ({ events: trace(i % 5).events.map((event, at) => ({ ...event, activity: at })) }))))).toBeNull();
    expect([24, 72, 168, 730, 4, 1].map(everyText)).toEqual(["every day", "every day", "every week", "every month", "every 4 hours", "every hour"]);
  });

  it("keeps the rows in which a case's state changes, whatever the order of the rows, and the way back", async () => {
    const rows = states.map((state, at) => [on(at), "T1", state, "x"]), file = csv([["snapshot_date", "ticket", "status", "team"], ...rows.reverse(), [on(0), "T2", "New", "x"], [on(1), "T2", "New", "y"]]);
    const read = await fileWithChangesOnly(file, ",", { id: "ticket", step: "status", time: "snapshot_date" }, file);
    expect(await table(read)).toEqual([["snapshot_date", "ticket", "status", "team", "seen until"], [on(5), "T1", "Closed", "x", ""], [on(2), "T1", "In progress", "x", ""], [on(0), "T1", "New", "x", ""], [on(0), "T2", "New", "x", on(1)]]);
    expect(stepsReadTogether(read)).toMatchObject({ apart: file, back: "Read every row" });
  });
});

describe("round LM-C90: the usual order of an XES log's steps within a day", () => {
  it("moves the events of a day only", async () => {
    const event = (name: string, date: string) => `<event><string key="concept:name" value="${name}"/><date key="time:timestamp" value="${date}T00:00:00.000+00:00"/></event>`;
    const traces = Array.from({ length: 6 }, (_, i) => `<trace><string key="concept:name" value="c${i}"/>${event("Ask", `2025-03-0${i + 1}`)}\n${event("Check", `2025-03-1${i}`)}</trace>`);
    const file = new File([`<?xml version="1.0"?><log>${traces.join("\n")}<trace><string key="concept:name" value="odd"/>${event("Check", "2025-03-05")}\n${event("Ask", "2025-03-05")}</trace></log>`], "log.xes");
    const read = await xesInUsualOrder(file, file), text = await read.text();
    expect(text).toContain(`value="odd"/>${event("Ask", "2025-03-05")}\n${event("Check", "2025-03-05")}</trace></log>`);
    expect(text).toContain(traces.join("\n"));
    expect(stepsReadTogether(read)).toMatchObject({ apart: file, text: expect.stringContaining("(1 case changed)") });
  });
});

describe("round LM-C90: title lines over a header", () => {
  it("are told from it by the delimiter that shows the most columns", () => {
    const rows = Array.from({ length: 12 }, (_, i) => `A-${i};Angelegt;03.03.2025;Kim;4.902,${10 + i} €`);
    expect(csvPreambleRecords(["Auftragsliste Werk Süd", "Stand:;30.06.2025", "Auftrag;Vorgang;Datum;Bearbeiter;Betrag", ...rows])).toEqual({ count: 2, delimiter: ";" });
  });
});

const opened = async (name: string, text: string, step = "activity") => {
  const file = await openableLogFile(new File([text], name, { type: "application/json" })), rows = await table(file), at = [rows[0].indexOf("case_id"), rows[0].indexOf(step)];
  return { file, header: rows[0], rows: rows.slice(1), steps: rows.slice(1).map((row) => at.map((index) => row[index]).join(" ")) };
};

describe("round LM-C90: exports of tools no round had tried", () => {
  const event = (id: number, type: string, second: number, name?: string) => ({ timestamp: `2025-05-31T09:48:${String(second).padStart(2, "0")}Z`, type, id, previousEventId: id - 1,
    ...(name ? { [`state${type.endsWith("Entered") ? "Entered" : "Exited"}EventDetails`]: { name } } : {}) });

  it("reads the states of AWS Step Functions, and where a run failed", async () => {
    const run = (name: string, events: unknown[]) => ({ executionArn: `arn:aws:states:eu-west-1:1:execution:orders:${name}`, events });
    const { steps, header, rows } = await opened("histories.json", JSON.stringify([
      run("a", [event(1, "ExecutionStarted", 0), event(2, "TaskStateEntered", 1, "Check"), event(3, "LambdaFunctionScheduled", 2), event(4, "TaskStateExited", 5, "Check"), event(5, "ExecutionSucceeded", 6)]),
      run("b", [event(1, "ExecutionStarted", 0), event(2, "TaskStateEntered", 1, "Check"), event(3, "ExecutionFailed", 9)]),
    ]));
    expect(steps).toEqual(["a Check", "b Check", "b Execution failed"]);
    expect([rows[0][header.indexOf("start_timestamp")], rows[0][header.indexOf("timestamp")]]).toEqual(["2025-05-31T09:48:01Z", "2025-05-31T09:48:05Z"]);
  });

  it("reads the tasks of Argo's workflows, without the groups they are in", async () => {
    const node = (displayName: string, type: string, minute: number) => ({ id: displayName, displayName, type, phase: "Succeeded", startedAt: `2025-03-29T04:0${minute}:00Z`, finishedAt: `2025-03-29T04:0${minute + 1}:00Z` });
    const flow = (name: string) => ({ metadata: { name }, status: { phase: "Succeeded", nodes: { x: node(name, "DAG", 0), y: node("checkout", "Pod", 1), z: node("compile", "Pod", 2) } } });
    expect((await opened("argo.json", JSON.stringify({ kind: "List", items: [flow("build-1"), flow("build-2")] }))).steps.sort()).toEqual(["build-1 checkout", "build-1 compile", "build-2 checkout", "build-2 compile"]);
  });

  it("opens Gerrit's JSON behind its guard against scripts", async () => {
    const change = (id: string) => ({ id, status: "MERGED", messages: [{ id: `${id}-1`, date: "2025-05-12 14:42:00", message: "Uploaded patch set 1" }, { id: `${id}-2`, date: "2025-05-13 14:42:00", message: "Merged" }] });
    const file = await openableLogFile(new File([`)]}'\n${JSON.stringify([change("a"), change("b"), change("c")])}`], "changes.json"));
    expect((await table(file)).length).toBe(7);
  });

  it("names Pipedrive's steps without what they belong to", () => {
    expect(stepNames(["Deal - Deal created", "Deal - Won time", "Deal - Lost time"])).toEqual(["Deal created", "Won", "Lost"]);
    expect(stepNames(["Deal - Won time"])).toEqual(["Deal - Won"]);
  });

  const names = ["subject_id", "hadm_id", "admittime", "dischtime"];
  const stays = Array.from({ length: 8 }, (_, at) => [`P${at % 5}`, `H${at}`, `2165-03-${10 + at} 08:00:00`, `2165-03-${12 + at} 09:00:00`]);
  it("takes hospital dates moved into the next century for real ones, and 9999-12-31 for none", () => {
    const columns = milestoneColumns(names, stays)!;
    expect(columns.caseColumn).toBe("hadm_id");
    const written = withMilestoneSteps([names, ...stays].map((row) => row.join(",")).join("\n"), ",", milestonePlan(names, columns, ["admittime", "dischtime"]));
    expect(written.trim().split("\n")).toHaveLength(17);
    expect(written).toContain("2165-03-10 08:00:00");
    const never = stays.map((row) => [...row.slice(0, 3), "9999-12-31 00:00:00"]);
    expect(milestoneColumns(names, never)).toBeNull();
  });

  it("reads one stay a row as events of who comes back", () => {
    const moves = Array.from({ length: 12 }, (_, at) => [`H${at % 4}`, `T${at}`, ["ED", "Ward", "ICU"][at % 3], `2025-03-${10 + at} 08:00:00`, `2025-03-${11 + at} 08:00:00`]);
    expect(milestoneColumns(["hadm_id", "transfer_id", "careunit", "intime", "outtime"], moves)).toBeNull();
    // A rental's own dates stay its steps.
    expect(milestoneColumns(["customer_id", "rental_id", "bike", "rented_date", "returned_date"], moves)?.caseColumn).toBe("rental_id");
  });

  it("prefers the step every row has, and the person before their role", () => {
    const rows = Array.from({ length: 12 }, (_, at) => [`S${at >> 2}`, ["Start", "Launch", "Check", "End"][at % 4], at % 4 === 1 ? "Click" : at % 4 === 2 ? "Read" : "", `2025-06-0${1 + (at >> 2)} 09:5${at % 4}:00`]);
    expect(guessCsvRoles(["Session Number", "Stage Name", "Action Name", "Resource End"], rows).activityColumn).toBe("Stage Name");
    const approvals = rows.map((row, at) => [row[0], ["Requester", "Manager", "Finance", "Buyer"][at % 4], ["Nina Brandt", "Omar Diaz", "Lea Roth"][at % 3], ["Submitted", "Approved", "Approved", "Ordered"][at % 4], row[3]]);
    expect(guessCsvRoles(["Requisition #", "Approver Role", "Approver", "Approval Status", "Approval Date"], approvals).resourceColumn).toBe("Approver");
  });
});

describe("round LM-C90: steps without an end", () => {
  const rows = [["case", "step", "start", "end"], ["1", "Discharge", "2025-03-02 08:00", ""], ["1", "Ward, north", "2025-03-01 08:00", "2025-03-02 08:00"], ["2", "Ward", "", ""]];
  const file = new File([rows.map((row) => row.map((value) => value.includes(",") ? `"${value}"` : value).join(",")).join("\n")], "stays.csv");
  it("stand at their start, after the steps that end then, their duration not known", async () => {
    expect(hasOpenEnds(rows[0], rows.slice(1), "start", "end")).toBe(true);
    expect(hasOpenEnds(rows[0], rows.slice(2), "start", "end")).toBe(false);
    expect(hasOpenEnds(rows[0], rows.slice(1), null, "end")).toBe(false);
    const written = await fileWithOpenEnds(file, ",", "start", "end");
    expect(await table(written)).toEqual([rows[0], rows[2], rows[3], ["1", "Discharge", "", "2025-03-02 08:00"]]);
    expect(openEndsText(written)).toBe("1 step has no “end”: it is in the log at its “start”, and how long it took is not known.");
    expect(openEndsText(file)).toBeNull();
  });
});
