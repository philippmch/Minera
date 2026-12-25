import { describe, expect, it } from "vitest";
import { csvHeaderNames, csvRecords } from "../src/app-logic";
import { caseTargets, targetColumns, withDueTarget, type TargetSetting } from "../src/case-target";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { changeLogColumns } from "../src/csv-activity-join";
import { milestoneColumns, milestonePlan, milestoneText, withMilestoneSteps } from "../src/csv-milestones";
import { stepPairs } from "../src/csv-step-pairs";
import { togetherSlices } from "../src/flat-cases";
import { logClock } from "../src/log-clock";
import { logCasesSlices, targetsOfLogSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { lateBands, lateSentences, lateWhySlices } from "../src/target-late";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";
import { numberShown, sheetsTable, shownNumber } from "../src/xlsx-table";
import { splitDateTimeColumns } from "../src/csv-date-time";

// Round LM-C71: why cases miss a target and by how many days, more than two logs side by side, sheets of times of day,
// and more exports read right.

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6, 8);
const NAMES = ["Open", "Work", "Escalated", "Closed"];
const iso = (time: number) => new Date(time).toISOString();

/** 120 tickets due 3 days after they open: those of the South wait two days longer after Work, half of them escalated. */
const desk = (due = (time: number) => iso(time + 3 * DAY).slice(0, 10)) => Array.from({ length: 120 }, (_, i) => {
  const at = START + i * DAY, south = i % 4 === 0, steps: [number, number][] = [[0, 0], [1, 10 + i % 7]];
  if (south && i % 8 === 0) steps.push([2, 40]);
  steps.push([3, 40 + i % 11 + (south ? 60 : 0)]);
  return { case_id: `T-${i}`, attributes: {}, events: steps.map(([activity, hours]) => ({ activity, timestamp: iso(at + hours * HOUR), resource: "ana", attributes: { "Due date": due(at), Region: south ? "South" : "North" } })) };
}) as unknown as Trace[];
const held = (traces: Trace[], settings: readonly TargetSetting[], end: number | null = null) => {
  const cases = wholly(logCasesSlices(traces, NAMES, end));
  return { table: cases.table, results: wholly(targetsOfLogSlices(cases, caseTargets(settings, null), calendarSeconds)) };
};
const told = (traces: Trace[], settings: readonly TargetSetting[], end: number | null = null) => {
  const { table, results: [result] } = held(traces, settings, end), why = wholly(lateWhySlices(table, result, calendarSeconds));
  return { why, text: why ? lateSentences(why, result.target, longDuration).map((line) => line.map((run) => typeof run === "string" ? run : run.b).join("")) : [] };
};
const DUE = withDueTarget([], "event:Due date", null);

describe("round LM-C71: why cases are late", () => {
  it("names the value, the time and the step that late cases have and the others do not", () => {
    const { why, text } = told(desk(), DUE);
    expect(why).toMatchObject({ late: 30, met: 90, often: { label: "Region", value: "South", late: 30, of: 30, lateOthers: 0, others: 90 }, waiting: null, given: null });
    expect(text[0]).toBe("Late most often: cases with Region “South”, 100% of them; 0% of the others.");
    expect(text[1]).toMatch(/^The late ones take .* longer on average: .*“Closed”/);
    expect(text.slice(2)).toEqual(["50% of the late ones go through “Escalated”, none of those in time."]);
  });

  it("counts only the time up to the step the target is for", () => {
    // What comes after Work (the escalations, the wait) is no reason for a late Work, and between the two there is only the time itself.
    const { why } = told(desk(), [{ amount: "14", unit: "hours", span: ["Open", "Work"] }]);
    expect(why).not.toBeNull();
    expect(why!.times).toEqual([]);
    expect(why!.steps).toEqual([]);
  });

  it("says nothing with too few late cases, and tells those still waiting apart", () => {
    expect(told(desk((time) => iso(time + 30 * DAY).slice(0, 10)), DUE).why).toBeNull();
    // The last 10 tickets never went on after Work, and their dates have passed.
    const traces = desk().map((trace, i) => i < 110 ? trace : { ...trace, events: trace.events.slice(0, 2) }) as Trace[];
    const { why, text } = told(traces, withDueTarget([], "event:Due date", "Closed"), START + 130 * DAY);
    expect(why!.waiting).toEqual({ cases: 10, step: 1, at: 10 });
    expect(text.at(-1)).toBe("10 of the late ones are not there yet, waiting after “Work”.");
  });

  it("says when the late cases were given less time", () => {
    const { text } = told(desk((time) => iso(time + (Math.round((time - START) / DAY) % 3 ? 6 : 1) * DAY).slice(0, 10)), DUE);
    expect(text.find((line) => line.startsWith("They were given less time"))).toMatch(/to the Due date, those in time/);
  });

  it("counts days early and late as people do, and hours where the date has a time", () => {
    const days = held(desk(), DUE), bands = lateBands(days.results[0], days.table);
    expect(bands.reduce((sum, band) => sum + band.cases.length, 0)).toBe(120);
    expect(bands.filter((band) => band.late).map((band) => [band.label, band.cases.length])).toEqual([["1 day late", 30]]);
    // Closed 40 to 50 hours after 8 in the morning: a day before the date, or two for those done by midnight.
    expect(bands.filter((band) => !band.late && band.cases.length).map((band) => band.label)).toEqual(["1 day early"]);
    const sooner = held(desk((time) => iso(time + 2 * DAY).slice(0, 10)), DUE);
    expect(lateBands(sooner.results[0], sooner.table).filter((band) => band.cases.length).map((band) => [band.label, band.cases.length])).toEqual([["on the day", 90], ["2 to 3 days late", 30]]);
    const times = held(desk((time) => iso(time + 45 * HOUR)), DUE);
    expect(lateBands(times.results[0], times.table).map((band) => band.label).every((label) => /hours?|days? (early|late)/.test(label))).toBe(true);
    const whole = held(desk(), [{ amount: "3", unit: "days" }]);
    expect(lateBands(whole.results[0], whole.table)).toEqual([]);
  });

  it("puts the hours before or after the date into the workbook", () => {
    const { table, results } = held(desk(), DUE), columns = targetColumns(table.ids, results);
    expect(columns.map((column) => [column.header, column.kind])).toEqual([[expect.any(String), undefined], ["Hours after Due date (less than 0: before)", "hours"]]);
    expect(columns[0].of.get("T-0")).toBe("no");
    // Opened at 8, due at the end of the day 3 days on (88 hours), closed after 100.
    expect(columns[1].of.get("T-0")).toBeCloseTo(12, 3);
    expect(columns[1].of.get("T-1")).toBeCloseTo(-47, 3);
  });
});

describe("round LM-C71: more than two logs side by side", () => {
  it("joins them in order and names the steps only one has", () => {
    const log = (names: string[]) => { const traces = desk().slice(0, 20); return { table: wholly(logCasesSlices(traces, names)).table, clock: logClock(traces) }; };
    const all = wholly(togetherSlices([log(NAMES), log(["Open", "Work", "Escalated", "Done"]), log(NAMES)]));
    expect(all.until).toEqual([20, 40, 60]);
    expect(all.table.ids).toHaveLength(60);
    expect(all.only).toEqual([[], ["Done"], []]);
    expect(new Set(all.ends).size).toBe(1);
    expect(wholly(togetherSlices([log(NAMES), log(["Open", "Work", "Escalated", "Done"]), log(NAMES)], [["Closed", "Done"]])).only).toEqual([[], [], []]);
  });
});

const sheet = (lines: string[], delimiter = ",") => {
  const [names, ...rows] = csvRecords(lines.join("\n"), false, Number.POSITIVE_INFINITY).map((record) => csvHeaderNames(record, delimiter));
  return { names, rows };
};
const steps = (lines: string[]) => {
  const { names, rows } = sheet(lines), found = milestoneColumns(names, rows)!, picked = found.dates.filter((date) => date.step).map((date) => date.name);
  return { found, text: milestoneText(found, picked, {}), out: withMilestoneSteps(lines.join("\n"), ",", milestonePlan(names, found, picked)).trim().split("\n") };
};
const clock = (minutes: number) => `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

describe("round LM-C71: sheets of times of day", () => {
  it("reads a theatre list's times on the row's day, past midnight on the next", () => {
    const lines = ["Case No,Date,Patient In,Anaesthesia Start,Knife to Skin,Closure,Patient Out",
      ...Array.from({ length: 12 }, (_, i) => [7000 + i, "2025-02-03", ...[0, 10, 40, 100, 120].map((minute) => clock(8 * 60 + 80 * i + minute))].join(","))];
    const { found, text, out } = steps(lines);
    expect([found.caseColumn, found.caseDay]).toEqual(["Case No", undefined]);
    expect(found.dates.map((date) => [date.name, date.day, date.step])).toEqual(["Patient In", "Anaesthesia Start", "Knife to Skin", "Closure", "Patient Out"].map((name) => [name, "Date", true]));
    expect(text).toMatch(/times of day are read on the day in “Date”, past midnight on the next one/);
    expect(out[1]).toMatch(/2025-02-03 08:00/);
    // The last one begins at 22:40 and ends after midnight.
    const last = out.filter((line) => line.startsWith("7011,"));
    expect(last).toHaveLength(5);
    expect(last[0]).toContain("2025-02-03 22:40");
    expect(last[4]).toMatch(/2025-02-04 00:40/);
  });

  it("takes an id that comes back on other days with its day", () => {
    const lines = ["Flight,Date,On Block,Doors Open,Boarding Start,Off Block",
      ...Array.from({ length: 24 }, (_, i) => [`LX${100 + i % 4}`, `2025-02-0${1 + Math.floor(i / 4)}`, ...[0, 4, 30, 55].map((minute) => clock(480 + 60 * (i % 4) + minute))].join(","))];
    const { found, out } = steps(lines), at = out[0].split(",").indexOf("Case");
    expect([found.caseColumn, found.caseDay]).toEqual(["Flight", "Date"]);
    expect(new Set(out.slice(1).map((line) => line.split(",")[at])).size).toBe(24);
    expect(out[1].split(",")[at]).toBe("LX100 2025-02-01");
  });

  it("leaves an event log with a date, a start and an end alone", () => {
    const { names, rows } = sheet(["Order,Activity,Date,Start,End", ...Array.from({ length: 20 }, (_, i) => `${Math.floor(i / 4)},${["Cut", "Drill", "Paint", "Pack"][i % 4]},2025-02-03,${clock(480 + 30 * i)},${clock(500 + 30 * i)}`)]);
    expect(milestoneColumns(names, rows)).toBeNull();
  });

  it("keeps a start and an end that hold other steps as two", () => {
    expect(stepPairs(["Patient In", "Anaesthesia Start", "Knife to Skin", "Closure", "Patient Out"])).toEqual([]);
    expect(stepPairs(["Doors Open", "Fuelling Start", "Fuelling End", "Off Block"]).map((pair) => pair.name)).toEqual(["Fuelling"]);
  });
});

describe("round LM-C71: more exports", () => {
  it("reads change histories with Removed and Added, or a Column with its old and new value", () => {
    const youtrack = sheet(["Issue,Field,Removed,Added,Author,Timestamp", ...Array.from({ length: 12 }, (_, i) => `YT-${i >> 2},State,${["", "Open", "Doing", "Review"][i % 4]},${["Open", "Doing", "Review", "Done"][i % 4]},ana,${1739146200000 + i * HOUR}`)]);
    expect(changeLogColumns(youtrack.names, youtrack.rows)).not.toBeNull();
    const bugzilla = sheet(["bug_id,who,when,what,removed,added", ...Array.from({ length: 12 }, (_, i) => `${100 + (i >> 2)},ana,2025-03-0${1 + i % 4} 10:00:00,status,${["", "NEW", "ASSIGNED", "RESOLVED"][i % 4]},${["NEW", "ASSIGNED", "RESOLVED", "CLOSED"][i % 4]}`)]);
    expect(changeLogColumns(bugzilla.names, bugzilla.rows)).not.toBeNull();
    const smartsheet = sheet(["Row,Column,Old Value,New Value,Changed By,Changed On", ...Array.from({ length: 12 }, (_, i) => `${i >> 2},Status,${["", "New", "Assigned", "Review"][i % 4]},${["New", "Assigned", "Review", "Done"][i % 4]},ana,2025-03-0${1 + i % 4} 10:00`)]);
    expect(changeLogColumns(smartsheet.names, smartsheet.rows)).not.toBeNull();
  });

  it("knows Greek, Arabic and Hebrew names, and a warehouse's transactions", () => {
    const people = ["Dora Lind", "Ben Cole", "Cy Park"];
    const roles = (header: string, values: string[], code = "") => {
      const { names, rows } = sheet([header, ...Array.from({ length: 24 }, (_, i) => [`A${1000 + (i >> 2)}`, ...(code ? [300 + i % 4] : []), values[i % 4], `2025-02-${10 + i % 4} 09:3${i % 10}:00`, people[i % 3]].join(","))]);
      const guess = guessedCsvRoles(names, rows);
      return [guess.caseColumn, guess.activityColumn, guess.timestampColumn, guess.resourceColumn];
    };
    for (const header of ["Αριθμός υπόθεσης,Ενέργεια,Ημερομηνία,Χρήστης", "رقم الطلب,الإجراء,التاريخ,الموظف", "מספר בקשה,פעולה,תאריך,עובד"]) expect(roles(header, ["Aa", "Bb", "Cc", "Dd"]), header).toEqual(header.split(","));
    expect(roles("IncidentNumber,Status,LastModDateTime,LastModBy", ["Logged", "Active", "Resolved", "Closed"])).toEqual(["IncidentNumber", "Status", "LastModDateTime", "LastModBy"]);
    expect(roles("CARTON_ID,TRAN_TYPE,TRAN_DESC,CREATE_DATE_TIME,USER_ID", ["Pick", "Pack", "Load", "Ship"], "code")).toEqual(["CARTON_ID", "TRAN_DESC", "CREATE_DATE_TIME", "USER_ID"]);
  });
});

describe("round LM-C71: days and times of day in a workbook", () => {
  it("tells a time of day and an amount of time from a date by the cell's format", () => {
    for (const code of ["hh:mm", "h:mm AM/PM", "hh:mm:ss", "mm:ss"]) expect(numberShown(170, code), code).toBe("clock");
    for (const code of ["[h]:mm", "[hh]:mm:ss", "[mm]:ss"]) expect(numberShown(170, code), code).toBe("elapsed");
    for (const code of ["dd.mm.yyyy hh:mm", "yyyy-mm-dd", "mmm yy", "[$-407]d. mmmm yyyy"]) expect(numberShown(170, code), code).toBe("date");
    for (const code of ["0.00", "General", "[Red]#,##0"]) expect(numberShown(170, code), code).toBe(false);
    expect([14, 20, 46, 2].map((id) => numberShown(id))).toEqual(["date", "clock", "elapsed", false]);
    expect([shownNumber(0.336111111, "clock"), shownNumber(1.5, "elapsed"), shownNumber(45000.5, "clock"), shownNumber(45000, "date")]).toEqual(["08:04:00", "36:00:00", "2023-03-15 12:00:00", "2023-03-15 00:00:00"]);
  });

  it("writes days beside times as days, for the two to be joined, and leaves them alone elsewhere", () => {
    const rows = Array.from({ length: 8 }, (_, i) => [`A${i >> 1}`, i % 2 ? "Pack" : "Order", `2025-02-0${1 + i} 00:00:00`, `0${1 + i}:30:00`]);
    const { csv } = sheetsTable([{ name: "Log", hidden: false, rows: [["Case", "Activity", "Date", "Time"], ...rows] }]);
    expect(csv.split("\n")[1]).toBe("A0,Order,2025-02-01,01:30:00");
    const read = sheet(csv.trim().split("\n"));
    expect(splitDateTimeColumns(read.names, read.rows)).toMatchObject({ date: "Date", time: "Time" });
    expect(sheetsTable([{ name: "Log", hidden: false, rows: [["Case", "Activity", "Date"], ...rows.map((row) => row.slice(0, 3))] }]).csv.split("\n")[1]).toBe("A0,Order,2025-02-01 00:00:00");
  });
});
