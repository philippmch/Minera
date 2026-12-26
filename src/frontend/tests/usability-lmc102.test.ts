// Round LM-C102: dates kept in pieces, tables with blanks between their columns, ten-minute bars, weeks on made-up days.
import { describe, expect, it } from "vitest";

import { attributeBreakdowns } from "../src/attribute-breakdown";
import { blankTable, blankTableFile } from "../src/blank-table";
import { startGrouping, type CaseSpans } from "../src/case-groups";
import { workOverTimeCsv } from "../src/components/WorkOverTime";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import type { ComparisonText } from "../src/compare";
import { guessCsvRoles, measures } from "../src/csv-column-guess";
import { dateOfPieces, dateParts, datePartsText, fileWithDateParts, pieceNumber } from "../src/csv-date-parts";
import { UTC_CLOCK } from "../src/log-clock";
import { openableLogFile } from "../src/opened-log-file";
import { logCasesSlices } from "../src/over-time";
import { partChangeSentence, partChangesOfLogSlices } from "../src/part-changes";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";
import { periodRangeLabel, periodsText, workLabel, workOverTime, workPeriod, workTicks } from "../src/work-over-time";

const HOUR = 3_600_000, DAY = 24 * HOUR;
const trace = (id: string, times: readonly string[]) => ({ case_id: id, attributes: {}, events: times.map((timestamp, activity) => ({ activity, timestamp, resource: null, attributes: {} })) }) as unknown as Trace;
const table = (names: string, rows: readonly string[], name = "log.csv") => new File([[names, ...rows].join("\n") + "\n"], name);
const read = async (file: File) => { const text = await file.text(), found = await fileWithDateParts(file, text, false); return found && { file: found, lines: (await found.text()).trim().split("\n") }; };

describe("round LM-C102: dates kept in pieces", () => {
  it("puts year, month and day together, with the hour and minute beside them", async () => {
    const rows = Array.from({ length: 8 }, (_, at) => `A${at >> 1},${at % 2 ? "Paid" : "Sent"},2024,${at + 1},3,${at + 8},5,Ann`);
    const found = (await read(table("case,step,year,month,day,hour,minute,person", rows)))!;
    expect(found.lines.slice(0, 2)).toEqual(["case,step,date,person", "A0,Sent,2024-01-03 08:05:00,Ann"]);
    expect(datePartsText(found.file)).toBe("“year”, “month”, “day”, “hour” and “minute” are read together as “date” (2024-01-03 08:05:00).");
  });

  it("reads other languages, months by name and a start beside an end", async () => {
    const german = Array.from({ length: 6 }, (_, at) => `V${at >> 1};Prüfung;2024;${["Januar", "Februar", "März", "Mai", "Oktober", "Dezember"][at]};${at + 1}`);
    expect((await read(table("Vorgang;Schritt;Jahr;Monat;Tag", german)))!.lines[3]).toBe("V1;Prüfung;2024-03-03");
    const pairs = Array.from({ length: 6 }, (_, at) => `A${at >> 1},x,2024,1,${at + 1},2024,2,${at + 1}`);
    expect((await read(table("case,step,start_year,start_month,start_day,end_year,end_month,end_day", pairs)))!.lines[0]).toBe("case,step,start date,end date");
  });

  it("reads weeks and years without a day as their first day where the cases go on in them", async () => {
    const careers = ["E1,Trainee,1999", "E1,Analyst,2001", "E1,Manager,2004", "E2,Trainee,2000", "E2,Analyst,2003", "E2,Senior,2006"];
    const found = (await read(table("employee_id,position,year", careers)))!;
    expect(found.lines[2]).toBe("E1,Analyst,2001-01-01");
    expect(datePartsText(found.file)).toContain("The only times are the years in “year”");
    // The year a car was built stays the same, and says nothing of its services.
    expect(await read(table("car_id,service,year", careers.map((row, at) => row.replace(/\d{4}$/, at < 3 ? "1999" : "2000"))))).toBeNull();
    expect(dateOfPieces({ year: 2025, week: 1 })).toBe("2024-12-30");
  });

  it("leaves tables alone that have the date whole, and values that are no pieces", async () => {
    const both = Array.from({ length: 6 }, (_, at) => `A${at >> 1},x,2024,1,${at + 1},2024-01-0${at + 1}`);
    expect(await read(table("case,step,year,month,day,date", both))).toBeNull();
    expect(dateParts(["case", "year", "month", "day_of_week"], Array.from({ length: 6 }, (_, at) => [`A${at}`, "2024", "1", String(at + 1)]))).toBeNull();
    expect(dateOfPieces({ year: 2024, month: 2, day: 31 })).toBeNull();
    expect([pieceNumber("3.0", "month"), pieceNumber("Sept.", "month"), pieceNumber("KW 14", "week"), pieceNumber("Q3", "quarter")]).toEqual([3, 9, 14, 3]);
    expect(pieceNumber("13", "month")).toBeNaN();
  });

  it("takes a table of flights for the ways of the aircraft", () => {
    const rows = Array.from({ length: 60 }, (_, at) => ["2013-01-01", String(5 + (at >> 4)), `N${14000 + (at * 7) % 50}`, ["EWR", "JFK", "LGA"][at % 3]]);
    expect(guessCsvRoles(["date", "hour", "tailnum", "origin"], rows)).toMatchObject({ caseColumn: "tailnum", activityColumn: "origin" });
  });
});

describe("round LM-C102: blanks between the columns", () => {
  const page = ["  ORDER_ID STATUS     CHANGED_AT", "---------- ---------- -------------------"];
  const lines = ["", "SQL*Plus: Release 19.0.0.0.0", "", ...page, "     40008 Created    2025-02-04 00:15:38", "     40008 Picked up  2025-02-04 03:15:38", "", ...page, "     40009 Created    2025-02-05 00:15:38", "", "3 rows selected."];

  it("reads what sqlplus prints, page by page", async () => {
    const found = await openableLogFile(new File([lines.join("\n")], "orders.txt"));
    expect((await found.text()).trim().split("\n")).toEqual(["ORDER_ID,STATUS,CHANGED_AT", "40008,Created,2025-02-04 00:15:38", "40008,Picked up,2025-02-04 03:15:38", "40009,Created,2025-02-05 00:15:38"]);
  });

  it("reads columns kept apart by several tabs", async () => {
    const found = (await blankTableFile(new File(["Start time\t\tEnd time\t\tActivity\n-----\t-----\t-----\n2011-11-28 02:27:59\t\t2011-11-28 10:18:11\t\tSleeping\t\n2011-11-28 10:21:24\t2011-11-28 10:23:36\tToileting\t\n"], "adl.txt")))!;
    expect((await found.text()).split("\n")[1]).toBe("2011-11-28 02:27:59,2011-11-28 10:18:11,Sleeping");
  });

  it("numbers the columns of a sensor's records and of purchases without names", async () => {
    const sensors = Array.from({ length: 60 }, (_, at) => `2009-10-16 00:${String(at).padStart(2, "0")}:04.000059\tM00${at % 3}\t${at % 2 ? "ON" : "OFF"}${at % 10 ? "" : "\tSleeping begin"}`);
    const found = (await blankTableFile(new File([sensors.join("\n")], "home.txt")))!;
    expect((await found.text()).split("\n").slice(0, 3)).toEqual(["Column 1,Column 2,Column 3,Column 4,Column 5", "2009-10-16 00:00:04.000059,M000,OFF,Sleeping,begin", "2009-10-16 00:01:04.000059,M001,ON,,"]);
    const bought = Array.from({ length: 20 }, (_, at) => ` 0000${at % 5} 199701${String(at + 1).padStart(2, "0")}  2   29.33`);
    expect((await (await blankTableFile(new File([bought.join("\n")], "cdnow.txt")))!.text()).split("\n")[1]).toBe("00000,1997-01-01,2,29.33");
  });

  it("leaves a program's log and plain writing to their readers", () => {
    const log = Array.from({ length: 40 }, (_, at) => `2025-03-04 08:00:${String(at).padStart(2, "0")} INFO started`);
    expect(blankTable(log.join("\n"))).toBeNull();
    expect(blankTable(log.map((line, at) => line.replace("INFO", `order-${1000 + at}`)).join("\n"))).toBeNull();
    expect(blankTable("Dear all,\nthe meeting on 2025-03-03 10:00:00 was moved.\n")).toBeNull();
  });
});

describe("round LM-C102: work over time", () => {
  it("counts a shift by ten minutes", () => {
    const cases = [trace("a", ["2025-03-04T06:05:00Z", "2025-03-04T09:12:00Z"]), trace("b", ["2025-03-04T06:09:00Z", "2025-03-04T12:41:00Z"])];
    // Four events are no picture of ten-minute bars.
    expect(workOverTime(cases)!.period).toBe("hour");
    const shift = workOverTime([...cases, ...Array.from({ length: 30 }, (_, at) => trace(`c${at}`, ["2025-03-04T08:00:00Z", "2025-03-04T08:35:00Z"]))])!;
    expect(shift.period).toBe("10 minutes");
    expect(shift.buckets).toHaveLength(41);
    expect(shift.buckets[0]).toMatchObject({ events: 2, started: 2 });
    expect(periodRangeLabel(shift, 0, 2)).toBe("4 Mar 2025, 06:00 to 06:30");
    expect(workOverTimeCsv(shift).split("\n")[1]).toMatch(/^2025-03-04 06:00,2,2/);
    expect([periodsText(1, "10 minutes"), periodsText(41, "10 minutes"), periodsText(1, "hour"), periodsText(3, "week")]).toEqual(["1 span of 10 minutes", "41 spans of 10 minutes", "1 hour", "3 weeks"]);
    expect([workPeriod(3 * HOUR, "minute"), workPeriod(8 * HOUR, "minute"), workPeriod(9 * HOUR, "minute"), workPeriod(5 * HOUR, "hour")]).toEqual(["minute", "10 minutes", "hour", "hour"]);
  });

  it("counts the weeks of a log on made-up days", () => {
    const course = workOverTime([trace("a", ["2000-01-03", "2000-01-25"]), trace("b", ["2000-01-05", "2000-05-30"])], "week")!;
    expect(workLabel(course, course.buckets[3].start)).toBe("week 4");
    expect(periodRangeLabel(course, 1, 3)).toBe("week 2 to week 4");
    expect(workTicks(course, 12).every(({ label }) => /^week \d+$/.test(label))).toBe(true);
    const start = Date.parse("2000-01-03"), first = Float64Array.from([0, 1, 9, 30, 31, 40], (day) => start + day * DAY);
    const groups = startGrouping({ first, last: first } as unknown as CaseSpans, UTC_CLOCK, null)!.groups;
    expect(groups.map(({ name }) => name.short)).toEqual(["From day 31 on", "Before day 31", "Week 1", "Week 2", "Week 5", "Week 6"]);
    expect(groups[4].name.words).toBe("cases started in week 5");
  });
});

describe("round LM-C102: the part of the cases that became slower", () => {
  const START = Date.UTC(2025, 0, 1, 8), NAMES = ["Open", "Close"];
  /** Four cases a day for 300 days, one in five of them the network team's; `slow` says how many hours a case takes. */
  const desk = (slow: (team: string, day: number) => number) => Array.from({ length: 1200 }, (_, i) => {
    const day = Math.floor(i / 4), team = i % 5 === 0 ? "Network" : i % 5 < 3 ? "First line" : "Field", at = START + day * DAY + (i % 4) * HOUR;
    return { case_id: `T-${i}`, attributes: {}, events: [0, slow(team, day) + (i * 7) % 11].map((hours, activity) => ({ activity, timestamp: new Date(at + hours * HOUR).toISOString(), attributes: { Team: team, Channel: i % 7 < 3 ? "Web" : "Phone" } })) };
  }) as unknown as Trace[];
  const told = (traces: Trace[]) => wholly(partChangesOfLogSlices(traces, wholly(logCasesSlices(traces, NAMES)), attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds));
  const words = (line: readonly ComparisonText[]) => line.map((run) => typeof run === "string" ? run : run.b).join("");

  it("says which part it is and since when, beside the others, who take as long as before", () => {
    const found = told(desk((team, day) => team === "Network" && day >= 181 ? 60 : 30));
    expect(found).toHaveLength(1);
    expect(words(partChangeSentence(found[0], longDuration))).toBe("Since Jul 2025 cases with Team “Network” take 1.3 days longer: 2.7 days on average, 1.5 days before. The other cases take 1.5 days as before.");
    expect(found[0].cases.reduce((sum, cases) => sum + cases, 0)).toBe(240);
  });

  it("says nothing where all cases became slower, or none did", () => {
    expect(told(desk((_, day) => day >= 181 ? 60 : 30))).toEqual([]);
    expect(told(desk((team) => team === "Network" ? 60 : 30))).toEqual([]);
  });
});

describe("round LM-C102: tables of measurements", () => {
  const rows = Array.from({ length: 200 }, (_, i) => [String(22.5 + (i * 37 % 91) / 10), `2010-03-24 09:${String(i % 60).padStart(2, "0")}:00`, String(100 + i * 53 % 170)]);
  it("takes no measured number for the step", () => {
    expect(guessedCsvRoles(["isig", "datetime", "glucose"], rows).activityColumn).toBeUndefined();
    expect([measures(rows, 0, "isig"), measures(rows, 2, "glucose"), measures(rows, 1, "datetime")]).toEqual([true, true, false]);
  });
  it("leaves the numbers of steps alone", () => {
    const steps = Array.from({ length: 200 }, (_, i) => [String(i % 4 * 10 + 10), String(1000 + i)]);
    expect([measures(steps, 0, "Op"), measures(steps, 1, "Step ID")]).toEqual([false, false]);
  });
});
