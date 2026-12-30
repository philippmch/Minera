// Round LM-C310: status tables by month, timetables, patients watched for days, Reddit's comments, and who of them is not over.
import { afterEach, describe, expect, it } from "vitest";
import { caseEndings } from "../src/open-cases";
import { runningCaseSlices } from "../src/case-target";
import { acrossPlan, fileWithStepsDown, stepsAcrossText } from "../src/csv-across";
import { fileWithStepsUntil, keepStepsUntil, stepsUntilText, untilPlan } from "../src/days-until";
import { farDates } from "../src/far-dates";
import { figuresOnlyText, oneDayEachText } from "../src/figures-only";
import { casesOfLogSlices } from "../src/flat-cases";
import { isMadeUp, MADE_UP_DAY } from "../src/made-up-day";
import { programLogSlices } from "../src/program-logs";
import type { ProgramTable } from "../src/program-tables";
import { fileWithConversations, repliesText, replyColumns } from "../src/reply-threads";
import { wholly } from "../src/slices";
import { openByRows, openKey, showStillOpen } from "../src/still-open";
import type { Trace } from "../src/types";
import { stillWatched, watchedIn } from "../src/watched-until";

const DAY = 86_400_000, file = (text: string, name = "table.csv") => new File([text], name);
const csv = (rows: readonly (readonly (string | number)[])[]) => rows.map((row) => row.join(",")).join("\n");
const lines = async (opened: File | null) => (await opened!.text()).trim().split("\n");
afterEach(() => showStillOpen(null));

/** The dates the columns of these names stand for, where a state is in each. */
const datesOf = (names: readonly string[]) => {
  const plan = acrossPlan(["Account", ...names], Array.from({ length: 12 }, (_, id) => [`A${id}`, ...names.map((_, at) => at + id < 8 ? "Trial" : "Active")]), true, 2026);
  return plan?.kind === "days" ? plan.days.map(({ date }) => date) : null;
};

describe("round LM-C310: a state for each month, quarter or year", () => {
  it("reads months as Excel, R and people write them", () => {
    const months = ["2024-11-01", "2024-12-01", "2025-01-01", "2025-02-01", "2025-03-01"];
    expect(datesOf(["Nov-24", "Dec-24", "Jan-25", "Feb-25", "Mar-25"])).toEqual(months);
    expect(datesOf(["Nov.24", "Dec.24", "Jan.25", "Feb.25", "Mar.25"])).toEqual(months);
    expect(datesOf(["24-Nov", "24-Dec", "25-Jan", "25-Feb", "25-Mar"])).toEqual(months);
    expect(datesOf(["Nov 93", "Dec 93", "Jan 94", "Feb 94"])?.[0]).toBe("1993-11-01");
    expect(datesOf(["Status 2024-11", "Status 2024-12", "Status 2025-01", "Status 2025-02", "Status 2025-03"])).toEqual(months);
    expect(datesOf(["status_2024_11", "status_2024_12", "status_2025_01", "status_2025_02", "status_2025_03"])).toEqual(months);
    expect(datesOf(["Nov 2024 Stage", "Dec 2024 Stage", "Jan 2025 Stage", "Feb 2025 Stage", "Mar 2025 Stage"])).toEqual(months);
  });
  it("reads quarters and years", () => {
    expect(datesOf(["Q3 2024", "Q4 2024", "Q1 2025", "Q2 2025"])).toEqual(["2024-07-01", "2024-10-01", "2025-01-01", "2025-04-01"]);
    expect(datesOf(["2024Q3", "2024Q4", "2025Q1", "2025Q2"])?.[1]).toBe("2024-10-01");
    expect(datesOf(["2021", "2022", "2023", "2024"])).toEqual(["2021-01-01", "2022-01-01", "2023-01-01", "2024-01-01"]);
  });
  it("still takes days in a row for days", () => {
    expect(datesOf(["03 Mar", "04 Mar", "05 Mar", "06 Mar"])?.map((date) => date.slice(5))).toEqual(["03-03", "03-04", "03-05", "03-06"]);
    // Payday, not the year 2015.
    expect(datesOf(["Jan 15", "Feb 15", "Mar 15", "Apr 15"])?.map((date) => date.slice(5))).toEqual(["01-15", "02-15", "03-15", "04-15"]);
  });
  it("says until when the last state was seen, and passes over cells that say nothing", async () => {
    const months = ["Jan-24", "Feb-24", "Mar-24", "Apr-24"], rows = Array.from({ length: 12 }, (_, id) => [`A${id}`, "Trial", "n/a", "Active", id % 3 ? "Active" : "Cancelled"]);
    const text = csv([["Account", ...months], ...rows]), opened = await fileWithStepsDown(file(text), text, false), read = await lines(opened);
    expect(read[0]).toBe("Account,Status,Date,seen until");
    expect(read.filter((line) => line.startsWith("A1,"))).toEqual(["A1,Trial,2024-01-01,", "A1,Active,2024-03-01,2024-04-01"]);
    expect(read.filter((line) => line.startsWith("A0,"))).toEqual(["A0,Trial,2024-01-01,", "A0,Active,2024-03-01,", "A0,Cancelled,2024-04-01,"]);
    expect(stepsAcrossText(opened)).toContain("a column for each month (4 from 2024-01-01 to 2024-04-01)");
  });
});

/** 60 accounts: the first ten are cancelled in month 5, five more vanish from the sheet, the others stay active to its end. */
const accounts = () => Array.from({ length: 60 }, (_, id): Array<[string, string, string]> => {
  const month = (at: number) => `2024-${String(at).padStart(2, "0")}-01`;
  return [["Trial", month(1), ""], ["Active", month(2), id < 10 ? "" : id < 15 ? month(6) : month(12)], ...(id < 10 ? [["Cancelled", month(5), month(12)] as [string, string, string]] : [])];
});
const END = Date.UTC(2024, 11, 1), STATES = ["Trial", "Active", "Cancelled"], roles = { caseColumn: "Account", activityColumn: "Status", timestampColumn: "Date" };
const accountsFile = (cases = accounts()) => file(csv([["Account", "Status", "Date", "seen until"], ...cases.flatMap((own, id) => own.map((row) => [`A${id}`, ...row]))]));
const accountTraces = (cases = accounts()): Trace[] => cases.map((own, id) => ({ case_id: `A${id}`, attributes: {}, events: own.map(([state, time]) => ({ activity: STATES.indexOf(state), resource: null, timestamp: `${time}T00:00:00Z` })) })) as unknown as Trace[];

describe("round LM-C310: who is still in a state as the file ends", () => {
  it("are those others go on from, seen up to the last column", async () => {
    const found = await watchedIn(accountsFile(), ",", roles, END);
    expect(found).toMatchObject({ seen: true, end: END });
    expect(found?.ids).toEqual(Array.from({ length: 45 }, (_, at) => `A${at + 15}`));
    expect(await watchedIn(file("Account,Status,Date\nA,B,2024-01-01"), ",", roles, END)).toBeNull();
  });
  it("is told of nobody where people come and go between states", () => {
    const row = (step: string, time: string) => ({ step, time, until: "" });
    expect(stillWatched(new Map(Array.from({ length: 30 }, (_, id) => [`P${id}`, id % 2 ? [row("work", "2024-01-01"), row("school", "2024-02-01")] : [row("school", "2024-01-01"), row("work", "2024-02-01")]])), END)).toBeNull();
    // Nor where a single one came to a state nobody has left yet.
    expect(stillWatched(new Map([["P99", [row("work", "2024-01-01"), row("abroad", "2024-02-01")]] as const, ...Array.from({ length: 30 }, (_, id) => [`P${id}`, id % 2 ? [row("work", "2024-01-01"), row("school", "2024-02-01")] : [row("school", "2024-01-01"), row("work", "2024-02-01")]] as const)]), END)).toBeNull();
  });
  it("keeps them running, on every view", async () => {
    const traces = accountTraces(), span = [Date.UTC(2024, 0, 1), END] as const, before = caseEndings(traces, STATES, span);
    expect(before.open?.end?.ids.length ?? 0).toBe(0);
    showStillOpen(await watchedIn(accountsFile(), ",", roles, END));
    const { open } = caseEndings(traces, STATES, span);
    expect(open?.end).toMatchObject({ seen: true, unended: [{ name: "Active", cases: 45 }] });
    expect(open?.end?.openRows).toBeUndefined();
    const running = wholly(runningCaseSlices(wholly(casesOfLogSlices(traces, STATES)), END));
    expect([...running].filter((state) => state === 1)).toHaveLength(45);
    expect([...running.slice(0, 10)]).toEqual(Array(10).fill(0));
  });
  it("tells two such lists apart", () => {
    const one = { ids: ["A"], until: [null], end: 5 };
    expect(new Set([openKey(one), openKey({ ...one, seen: true }), openKey({ ids: [], until: [], end: 5 }), openKey({ ids: [], until: [], end: 5, complete: true })]).size).toBe(4);
    showStillOpen({ ...one, seen: true });
    expect([...openByRows(["A", "B"], () => 5, 5)!]).toEqual([1, 0]);
  });
});

const table = (name: string, columns: string, rows: ReadonlyArray<ReadonlyArray<string | number>>): ProgramTable => ({ name, columns: columns.split(" "), count: rows.length, rows: () => rows.map((row) => row.map(String)) });
/** A line of four stops there and back, on weekdays from Wednesday 1 January 2025, a holiday; one stop of the last trip has no time. */
const gtfs = (stopNames = ["Depot", "Market", "Station", "Harbour"]) => [
  table("agency", "agency_id agency_name", [["1", "City Bus"]]),
  table("calendar", "service_id monday tuesday wednesday thursday friday saturday sunday start_date end_date", [["WD", 1, 1, 1, 1, 1, 0, 0, "20250101", "20251231"]]),
  table("calendar_dates", "service_id date exception_type", [["WD", "20250101", "2"], ["XTRA", "20250105", "1"]]),
  table("routes", "route_id agency_id route_short_name route_long_name route_type", [["r7", "1", "7", "Depot - Harbour", "3"]]),
  table("stops", "stop_id stop_name stop_lat stop_lon", stopNames.map((name, at) => [`s${at}`, name, 47 + at * 0.02, 8])),
  table("trips", "route_id service_id trip_id trip_headsign direction_id", [["r7", "WD", "t1", "Harbour", "0"], ["r7", "XTRA", "t2", "Depot", "1"]]),
  table("stop_times", "trip_id arrival_time departure_time stop_id stop_sequence", [
    ["t1", "23:50:00", "23:50:00", "s0", 1], ["t1", "24:10:00", "24:12:00", "s1", 2], ["t1", "24:30:00", "24:30:00", "s2", 10], ["t1", "24:40:00", "24:40:00", "s3", 11],
    ["t2", "6:00:00", "6:00:00", "s3", 1], ["t2", "06:20:00", "06:20:00", "s1", 3], ["t2", "", "", "s2", 2], ["t2", "06:30:00", "06:30:00", "s0", 4]]),
];
const timetable = (tables = gtfs()) => { const log = wholly(programLogSlices(tables))!; return { log, rows: log.parts.join("").trim().split("\n").map((line) => line.split(",")) }; };

describe("round LM-C310: a timetable (GTFS)", () => {
  it("has a case a trip and a step a stop, on the first day it runs", () => {
    const { log, rows } = timetable(), [head] = rows, at = (name: string) => head.indexOf(name), of = (trip: string) => rows.filter(([id]) => id === trip);
    expect(log.program).toContain("GTFS");
    expect(of("t1").map((row) => [row[at("Activity")], row[at("Timestamp")]])).toEqual([["Depot", "2025-01-02 23:50:00"], ["Market", "2025-01-03 00:12:00"], ["Station", "2025-01-03 00:30:00"], ["Harbour", "2025-01-03 00:40:00"]]);
    expect(of("t1")[1][at("Start Timestamp")]).toBe("2025-01-03 00:10:00");
    // A stop without a time lies between those beside it; a day added by itself counts too.
    expect(of("t2").map((row) => row[at("Timestamp")])).toEqual(["2025-01-05 06:00:00", "2025-01-05 06:10:00", "2025-01-05 06:20:00", "2025-01-05 06:30:00"]);
    expect(["Route", "Destination", "Service id", "Vehicle", "Operator"].map((name) => of("t1")[0][at(name)])).toEqual(["7", "Harbour", "WD", "Bus", "City Bus"]);
  });
  it("tells two places of one name apart where they lie apart", () => {
    const names = timetable(gtfs(["Depot", "86 St", "86 St", "Harbour"])).rows.filter(([id]) => id === "t1").map(([, step]) => step);
    expect(names[1]).toBe("86 St");
    expect(names[2]).toMatch(/^86 St \(s2\)$/);
  });
  it("has no trip that stops early or is still under way", async () => {
    const { log, rows } = timetable(), columns = { caseColumn: "Case ID", activityColumn: "Activity", timestampColumn: "Timestamp" }, found = await watchedIn(file(log.parts.join("")), ",", columns, END);
    expect(found).toEqual({ ids: [], until: [], end: END, complete: true });
    expect(rows[0]).toContain("Route");
    // Sixty trips of which some turn round at the market: by the steps alone they stop early.
    const steps = ["Depot", "Market", "Harbour"], trips = Array.from({ length: 60 }, (_, id) => ({ case_id: `t${id}`, attributes: {}, events: (id % 10 ? [0, 1, 2] : [0, 1]).map((activity, at) => ({ activity, resource: null, timestamp: new Date(Date.UTC(2025, 0, 2 + id % 7, 6 + id % 12, 10 * at)).toISOString() })) })) as unknown as Trace[];
    expect(caseEndings(trips, steps).stopped?.ids.length).toBeGreaterThan(0);
    showStillOpen({ ...found!, end: Infinity });
    expect(caseEndings(trips, steps)).toEqual({ open: null, stopped: null });
    expect(Math.max(...wholly(runningCaseSlices(wholly(casesOfLogSlices(trips, steps)), null)))).toBe(0);
  });
});

const PATIENTS = Array.from({ length: 40 }, (_, id) => [id + 1, 20 + id, id % 4 ? 1 : 0, id % 2 ? 400 + id : 900 + id, id % 2, 900 + id, id % 8 === 1 ? 1 : 0, id % 3 ? "1990-1994" : "1995-1998"]);
const WATCHED = ["id", "rec", "rec.s", "rel", "rel.s", "srv", "srv.s", "year"], rowsOf = (rows: readonly (readonly (string | number)[])[]) => rows.map((row) => row.map(String));

describe("round LM-C310: how long until each thing happened, and whether it did", () => {
  it("is a step for each that did, after a start", async () => {
    const text = csv([WATCHED, ...PATIENTS]), opened = await fileWithStepsUntil(file(text), text, false), read = await lines(opened);
    expect(read[0]).toBe("id,year,Step,Date,seen until");
    // Patient 2: recovered after 21 days, relapsed after 401, died on day 901; patient 1 was only watched for 900.
    expect(read.filter((line) => line.startsWith("2,"))).toEqual(["2,1990-1994,Start,2000-01-03 00:00:00,", "2,1990-1994,Rec,2000-01-24 00:00:00,", "2,1990-1994,Rel,2001-02-07 00:00:00,", "2,1990-1994,Srv,2002-06-22 00:00:00,"]);
    expect(read.filter((line) => line.startsWith("1,"))).toEqual(["1,1995-1998,Start,2000-01-03 00:00:00,2002-06-21 00:00:00"]);
    expect(stepsUntilText(opened)).toMatch(/“rec”.*“rec\.s”.*3 things.*read as days, as the file names no unit, on made-up days from 3 January 2000/);
    const kept = file("x"); keepStepsUntil(opened!, kept);
    expect(stepsUntilText(kept)).toBe(stepsUntilText(opened));
    // Who died is over; the others were watched for as long as they were.
    const found = await watchedIn(opened!, ",", { caseColumn: "id", activityColumn: "Step", timestampColumn: "Date" }, END);
    expect(found?.ids).toHaveLength(35);
    expect(found?.ids).not.toContain("2");
  });
  it("reads the names and units others use", () => {
    const plan = (names: string[]) => { const found = untilPlan(names, rowsOf(PATIENTS)); return found && [found.steps.map(({ name }) => name), found.unit, found.supposed]; };
    expect(plan(["id", "rectime", "recstat", "Relapse time (months)", "Relapse status", "OS_MONTHS", "OS_STATUS", "year"])).toEqual([["Rec", "Relapse", "Os"], "months", false]);
    expect(plan(["id", "a", "b", "c", "d", "e", "f", "year"])).toBeNull();
    // One thing alone is no way through anything.
    expect(plan(["id", "rec", "rec.s", "c", "d", "e", "f", "year"])).toBeNull();
  });
  it("leaves tables with dates, or without a row for each, alone", () => {
    expect(untilPlan([...WATCHED, "seen"], rowsOf(PATIENTS.map((row) => [...row, "2024-05-01"])))).toBeNull();
    expect(untilPlan(WATCHED, rowsOf(PATIENTS.map((row, at) => [1 + at % 5, ...row.slice(1)])))).toBeNull();
  });
  it("is on made-up days for as long as anybody was watched, and none of them is far off", () => {
    const first = Date.parse(MADE_UP_DAY);
    expect([isMadeUp(first, first + 17 * 365 * DAY), isMadeUp(first + 3_600_000, first + 17 * 365 * DAY), isMadeUp(first, first + 70 * 365 * DAY)]).toEqual([true, false, false]);
    const cases = (from: number) => Array.from({ length: 400 }, (_, id) => ({ case_id: `P${id}`, attributes: {}, events: [0, id ? 1 + id % 40 : 15 * 365].map((day, activity) => ({ activity, resource: null, timestamp: new Date(from + day * DAY).toISOString() })) })) as unknown as Trace[];
    expect(farDates(cases(first))).toBeNull();
    expect(farDates(cases(first + 366 * DAY))?.cases).toEqual(["P0"]);
  });
});

describe("round LM-C310: comments of a forum that name their thread", () => {
  const names = ["id", "author", "body", "created_utc", "link_id", "parent_id", "score"];
  /** Four threads of five: two comments, a reply to the first, what its writer answers to that, and what they add to their own. */
  const rows = Array.from({ length: 4 }, (_, thread) => [["a", "ann", null], ["b", "bob", null], ["c", "cid", "a"], ["d", "ann", "c"], ["e", "ann", "a"]].map(([id, who, to], at) => [`${id}${thread}`, who!, "some words", String(1_700_000_000 + thread * 90_000 + at * 600), `t3_p${thread}`, to ? `t1_${to}${thread}` : `t3_p${thread}`, "3"])).flat();
  it("are a case a thread, by what each one answers", async () => {
    expect(replyColumns(names, rows)).toEqual({ own: "id", answers: "parent_id", date: "created_utc", writer: "author", thread: "link_id" });
    const text = csv([names, ...rows]), opened = await fileWithConversations(file(text, "comments.csv"), text, false), read = (await lines(opened)).map((line) => line.split(",").slice(-2));
    expect(read.slice(0, 6)).toEqual([["Conversation", "Message or reply"], ["t3_p0", "Comment"], ["t3_p0", "Comment"], ["t3_p0", "Reply"], ["t3_p0", "Follow-up"], ["t3_p0", "Reply"]]);
    expect(repliesText(opened)).toMatch(/all that was written below one “link_id” \(4 of them\)/);
    const of = { caseColumn: "Conversation", activityColumn: "Message or reply", timestampColumn: "created_utc" };
    expect(await watchedIn(opened!, ",", of, END)).toMatchObject({ complete: true });
    expect(await watchedIn(file((await opened!.text()).replaceAll("Comment", "First message")), ",", of, END)).toBeNull();
  });
  it("but not a ticket's comments, none of which answers another", () => {
    expect(replyColumns(["id", "author", "body", "created", "ticket_id", "parent_id"], rows.map((row, at) => [row[0], row[1], row[2], "2024-05-01 10:00", `T${at % 4}`, `T${at % 4}`]))).toBeNull();
    expect(replyColumns([...names, "topic"], rows.map((row) => [...row, "x"]))).toBeNull();
  });
});

describe("round LM-C310: lists of people with a day each", () => {
  const names = ["id", "age", "sex", "onset", "ill"], rows = Array.from({ length: 60 }, (_, id) => [String(id), String(20 + id % 40), id % 2 ? "F" : "M", "1940-04-18", id % 3 ? "Y" : "N"]);
  it("are no log, and it says why", () => {
    expect(oneDayEachText(names, rows, { caseColumn: "id", activityColumn: "sex" })).toMatch(/“id”.*one time at most.*“sex” does not/);
    expect(oneDayEachText(names, rows, { caseColumn: "id", activityColumn: "ill" })).not.toBeNull();
    expect(oneDayEachText(names, rows.map((row, at) => [String(at % 20), ...row.slice(1)]), { caseColumn: "id", activityColumn: "sex" })).toBeNull();
    expect(oneDayEachText(["id", "step"], rows.map(([id], at) => [id, ["Asked", "Done"][at % 2]]), { caseColumn: "id", activityColumn: "step" })).toBeNull();
    expect(figuresOnlyText(["id", "step"], rows.map(([id], at) => [id, ["Asked", "Done"][at % 2]]), false)).toBeNull();
  });
});
