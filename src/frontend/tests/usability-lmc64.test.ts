import { describe, expect, it } from "vitest";
import { csvHeaderNames, csvRecords } from "../src/app-logic";
import { amountColumns, amountsText, fileWithPlainAmounts, plainAmount, readAmounts } from "../src/csv-amounts";
import { csvNeedsColumnChoice } from "../src/csv-column-guess";
import { splitDateTimeColumns } from "../src/csv-date-time";
import { durationColumn, durationSeconds, unitOfName, withoutUnit } from "../src/csv-durations";
import { fileWithStatusSteps, statusNames, statusPlan, statusTimes, statusTimesText } from "../src/csv-status-times";
import { fileWithStepDurations, stepDurationColumns, stepDurationText } from "../src/csv-step-duration";
import { logColumnsText, tookColumnOf } from "../src/components/LogColumnsLine";
import type { Trace } from "../src/types";

// Round LM-C64: a duration beside a step's start or end, time-in-status reports, amounts written for people.

const table = (text: string, delimiter = ",") => {
  const records = csvRecords(text, false, Number.POSITIVE_INFINITY).map((record) => csvHeaderNames(record, delimiter));
  return { names: records[0], rows: records.slice(1) };
};
const hours = { unit: "h", dayHours: 24 } as const, none = { unit: null, dayHours: 24 } as const;

describe("round LM-C64: durations", () => {
  it("reads the forms exports write", () => {
    const read = (text: string, reading: Parameters<typeof durationSeconds>[1] = none) => durationSeconds(text, reading);
    expect([read("0:54:48"), read("107:44:00"), read("1:30"), read("1 day, 2:03:04"), read("0 days 00:00:01.500000")]).toEqual([3288, 387840, 5400, 93784, 1.5]);
    expect([read("4d 11h 44m"), read("1h30m"), read("45 min"), read("2 Tage 3 Std."), read("1 hour and 5 minutes"), read("1w"), read("250 ms")]).toEqual([387840, 5400, 2700, 183600, 3900, 604800, 0.25]);
    expect([read("PT1H30M"), read("P1DT2H"), read("P1D")]).toEqual([5400, 93600, 86400]);
    expect([read("0,5", hours), read("1.25", hours), read("1,234.5", { unit: "s", dayHours: 24 })]).toEqual([1800, 4500, 1234.5]);
    // Minutes and seconds where the person says so; a day of 8 hours; nothing for a dash, a bare number without a unit, or text.
    expect([read("5:12", { unit: "min", dayHours: 24 }), read("1d 2h", { unit: null, dayHours: 8 }), read("1w", { unit: null, dayHours: 8 })]).toEqual([312, 36000, 144000]);
    expect([read("-"), read(""), read("12"), read("3 apples"), read("Paint 2h"), read("P"), read("PT")]).toEqual([null, null, null, null, null, null, null]);
  });

  it("takes the unit from the column's name", () => {
    expect(["Duration (min)", "duration_seconds", "Dauer (Std)", "Dauer in Std.", "elapsedMs", "Open [hours]", "Duration", "Machine", "s"].map(unitOfName)).toEqual(["min", "s", "h", "h", "ms", "h", null, null, null]);
    expect(["Open (hours)", "In Progress - days", "open_hours", "Paint (red)", "Hours", "Plan B"].map(withoutUnit)).toEqual(["Open", "In Progress", "open", "Paint (red)", "Hours", "Plan B"]);
    expect(durationColumn("Duration", ["12", "ok", "13"])).toBeNull();
    // Never 8 hours or more beside the days: working days.
    const cells = Array.from({ length: 30 }, (_, index) => `${index % 4 + 1}d ${index % 8}h`);
    expect([durationColumn("Open", cells)!.reading.dayHours, durationColumn("Open", [...cells, "1d 23h"])!.reading.dayHours]).toEqual([8, 24]);
  });
});

const MACHINE = "Order,Operation,Start time,Duration (min),Operator\n"
  + "A,Cut,2025-03-03 07:00:00,30,ana\nA,Drill,2025-03-03 08:00:00,12.5,ben\nA,Pack,2025-03-03 09:00:00,,ana\nB,Cut,2025-03-03 07:30:00,45,ana\nB,Drill,2025-03-03 10:00:00,5,ben\n";

describe("round LM-C64: a step's time and how long it took", () => {
  it("writes the end after the start, and leaves an unknown duration unknown", async () => {
    const { names, rows } = table(MACHINE);
    expect(csvNeedsColumnChoice(names, rows)).toBe(true);
    const [column] = stepDurationColumns(names, rows, "Start time", "Order");
    expect([column.name, column.picked, column.side, column.reading.unit]).toEqual(["Duration (min)", true, "start", "min"]);
    const choice = { column: column.name, side: column.side, unit: column.reading.unit, dayHours: 24 } as const;
    const written = await fileWithStepDurations(new File([MACHINE], "m.csv"), ",", names, "Start time", choice);
    expect(written.timestampColumn).toBe("End");
    expect(table(await written.file.text()).rows.map((row) => [row[2], row[5]].join(" > "))).toEqual(["2025-03-03 07:00:00 > 2025-03-03 07:30:00", "2025-03-03 08:00:00 > 2025-03-03 08:12:30",
      " > 2025-03-03 09:00:00", "2025-03-03 07:30:00 > 2025-03-03 08:15:00", "2025-03-03 10:00:00 > 2025-03-03 10:05:00"]);
    expect(stepDurationText("Start time", choice)).toContain("its end as “Duration (min)” (minutes) later");
    expect(logColumnsText({ caseColumn: "Order", activityColumn: "Operation", timestampColumn: "End" }, null, undefined, undefined, undefined, false, { roles: {}, took: choice }, "Start time"))
      .toBe("Read with case from “Order”, activity from “Operation” and each step's start from “Start time” and its end from “Duration (min)” after it.");
  });

  it("writes the start before the end, keeping the zone", async () => {
    const text = "case_id,activity,completed_at,duration_seconds\n1,a,2025-03-03T08:00:00+01:00,90\n1,b,2025-03-03T09:00:00+01:00,1.5\n2,a,2025-03-04T00:00:30+01:00,60\n2,b,2025-03-04T09:00:00+01:00,60\n";
    const { names, rows } = table(text), [column] = stepDurationColumns(names, rows, "completed_at", "case_id");
    expect([column.side, column.picked]).toEqual(["end", true]);
    const written = await fileWithStepDurations(new File([text], "m.csv"), ",", names, "completed_at", { column: column.name, side: "end", unit: "s", dayHours: 24 });
    expect(written.timestampColumn).toBe("completed_at");
    expect(table(await written.file.text()).rows.map((row) => row[4])).toEqual(["2025-03-03 07:58:30+01:00", "2025-03-03 08:59:58.500+01:00", "2025-03-03 23:59:30+01:00", "2025-03-04 08:59:00+01:00"]);
  });

  it("tells a start from an end by the steps that would overlap, and reads slash dates by the whole file", async () => {
    const text = "Case,Activity,Date,Duration (min)\n1,a,03/04/2025 08:00,50\n1,b,03/04/2025 09:00,5\n2,a,03/04/2025 08:00,55\n2,b,03/04/2025 09:00,5\n";
    const { names, rows } = table(text);
    expect(stepDurationColumns(names, rows, "Date", "Case")[0].side).toBe("end");
    const long = "Case,Activity,Date,Duration (min)\n1,a,03/04/2025 08:00,5\n1,b,03/04/2025 08:10,50\n2,a,03/04/2025 08:00,5\n2,b,03/04/2025 08:10,55\n3,a,25/04/2025 08:00,5\n";
    expect(stepDurationColumns(names, table(long).rows, "Date", "Case")[0].side).toBe("start");
    const written = await fileWithStepDurations(new File([long], "m.csv"), ",", names, "Date", { column: "Duration (min)", side: "start", unit: "min", dayHours: 24 });
    expect(table(await written.file.text()).rows[1].slice(4)).toEqual(["03/04/2025 08:10", "2025-04-03 09:00:00"]);
  });

  it("leaves alone what is no step's duration", () => {
    const pick = (header: string, lines: string[], time: string, caseColumn = "Case") => { const { names, rows } = table([header, ...lines].join("\n")); return stepDurationColumns(names, rows, time, caseColumn).filter((column) => column.picked).map((column) => column.name); };
    const at = (hour: number) => `2025-03-03 ${String(hour).padStart(2, "0")}:00`;
    // One value a case, a wait, an estimate, a unit not known, dates without a time, an end beside the start.
    expect(pick("Case,Activity,Time,Duration (h)", [`1,a,${at(8)},5`, `1,b,${at(9)},5`, `2,a,${at(8)},7`, `2,b,${at(9)},7`], "Time")).toEqual([]);
    expect(pick("Case,Activity,Time,Waiting time (min),Estimated duration (min)", [`1,a,${at(8)},5,4`, `1,b,${at(9)},6,3`, `2,a,${at(8)},7,2`], "Time")).toEqual([]);
    expect(pick("Case,Activity,Time,Duration", [`1,a,${at(8)},5`, `1,b,${at(9)},6`, `2,a,${at(8)},7`], "Time")).toEqual([]);
    expect(pick("Case,Activity,Date,Hours", ["1,a,2025-03-03,5", "1,b,2025-03-04,6", "2,a,2025-03-05,7"], "Date")).toEqual([]);
    // Start and complete events of each step.
    expect(pick("Case,Activity,Time,Status,Duration (h)", [`1,a,${at(8)},start,0`, `1,a,${at(9)},complete,1`, `2,a,${at(8)},start,0`, `2,a,${at(10)},complete,2`], "Time")).toEqual([]);
    expect(pick("Case,Activity,Start,End,Duration (h)", [`1,a,${at(8)},${at(9)},1`, `1,b,${at(9)},${at(11)},2`, `2,a,${at(8)},${at(9)},1`], "End")).toEqual([]);
  });

  it("does not take a call's length for its time of day", () => {
    const { names, rows } = table("Ticket,Type,Date,Start,Handle Time,Agent\n1,In,03/03/2025,07:19 AM,0:54:48,ben\n1,Out,03/03/2025,09:19 AM,0:04:48,ben\n2,In,03/04/2025,07:19 AM,0:10:48,ana\n");
    expect(splitDateTimeColumns(names, rows)).toMatchObject({ date: "Date", time: "Start", name: "Date Start" });
    expect(splitDateTimeColumns(names, rows)!.start).toBeUndefined();
  });
});

const STATUS = "Key,Summary,Assignee,Created,Resolved,To Do,In Progress,Code Review,Done,Total\n"
  + "P-1,One,ana,03/Mar/25 10:00 AM,,1d 2h,3h,-,-,1d 5h\nP-2,Two,ben,04/Mar/25 09:30 AM,,30m,2d,4h 15m,-,2d 4h 45m\nP-3,Three,,05/Mar/25 08:00 AM,,-,-,-,-,-\nP-4,Four,ana,05/Mar/25 08:00 AM,,1h,1h,1h,-,3h\n";

describe("round LM-C64: time in status", () => {
  it("reads each status with time in it as a step from the created date", async () => {
    const { names, rows } = table(STATUS), found = statusTimes(names, rows)!;
    expect(csvNeedsColumnChoice(names, rows)).toBe(true);
    const steps = found.columns.filter((column) => column.step).map((column) => column.name);
    expect([found.caseColumn, found.dateColumn, steps]).toEqual(["Key", "Created", ["To Do", "In Progress", "Code Review", "Done"]]);
    const out = table(await (await fileWithStatusSteps(new File([STATUS], "s.csv"), ",", statusPlan(names, found, steps, "Created"))).text());
    expect(out.names).toEqual(["Key", "Summary", "Assignee", "Created", "Resolved", "Total", "Activity", "Start", "Timestamp"]);
    expect(out.rows.map((row) => [row[0], ...row.slice(6)].join(" | "))).toEqual([
      "P-1 | To Do | 2025-03-03 10:00:00 | 2025-03-04 12:00:00", "P-1 | In Progress | 2025-03-04 12:00:00 | 2025-03-04 15:00:00",
      "P-2 | To Do | 2025-03-04 09:30:00 | 2025-03-04 10:00:00", "P-2 | In Progress | 2025-03-04 10:00:00 | 2025-03-06 10:00:00", "P-2 | Code Review | 2025-03-06 10:00:00 | 2025-03-06 14:15:00",
      // No time in any status yet: the case is kept, at its date.
      "P-3 | Created |  | 2025-03-05 08:00:00",
      "P-4 | To Do | 2025-03-05 08:00:00 | 2025-03-05 09:00:00", "P-4 | In Progress | 2025-03-05 09:00:00 | 2025-03-05 10:00:00", "P-4 | Code Review | 2025-03-05 10:00:00 | 2025-03-05 11:00:00"]);
    expect(statusTimesText(found, steps, "Created")).toContain("does not say when a case entered a status");
    expect(logColumnsText({ caseColumn: "Key", activityColumn: "Activity", timestampColumn: "Timestamp" }, null, undefined, undefined, undefined, false, { roles: {}, statuses: { columns: ["To Do", "Done"], from: "Created" } }))
      .toBe("Read with case from “Key”; the steps are the times in “To Do” and “Done”, one after the other from “Created”.");
  });

  it("names the statuses, and knows such a table from others", () => {
    expect(statusNames(["Time in Open", "Time in Status: QA", "in_progress_hours", "Done (days)", "Done (hours)"])).toEqual(["Open", "QA", "In progress", "Done (days)", "Done (hours)"]);
    const found = (header: string, ...lines: string[]) => { const { names, rows } = table([header, ...lines].join("\n")); return statusTimes(names, rows); };
    // Without a date the statuses are still seen; the picker asks for one.
    expect(found("Key,Open,Doing,Review", "A,1h,2h,3h", "B,1h,2h,3h", "C,1h,2h,3h")!.dateColumn).toBeNull();
    // Clock times of a day, an event log, dates of three milestones, plain numbers.
    expect(found("ID,Name,In,Lunch,Out", "1,a,08:30,12:00,17:00", "2,b,08:31,12:10,17:20", "3,c,08:10,12:00,16:00")).toBeNull();
    expect(found("Key,Activity,Open,Doing,Review", "A,x,1h,2h,3h", "B,y,1h,2h,3h", "C,z,1h,2h,3h")).toBeNull();
    expect(found("Order ID,Ordered,Packed,Shipped,Pick (min),Pack (min),Load (min)", ...["A", "B", "C"].map((id) => `${id},2025-01-01,2025-01-02,2025-01-03,5,6,7`))).toBeNull();
    expect(found("Order ID,Created,Width,Height,Depth", "A,2025-01-01,5,6,7", "B,2025-01-02,5,6,8", "C,2025-01-03,5,6,9")).toBeNull();
  });
});

describe("round LM-C64: amounts", () => {
  const amounts = async (text: string, name = "a.csv") => { const file = await fileWithPlainAmounts(new File([text], name), text, false); return file && { text: await file.text(), columns: readAmounts(file) }; };

  it("reads currencies, thousands, brackets, trailing minus and units", async () => {
    const dollars = await amounts("Case,Activity,Time,Amount,Qty,Weight,Rate\n1,a,2025-01-01,\"$1,234.50\",\"1,200\",11 kg,5%\n1,b,2025-01-02,($18.20),999,2.5 kg,12.5%\n2,a,2025-01-03,$ -,7,-,-3%\n");
    expect(dollars!.text).toBe("Case,Activity,Time,Amount ($),Qty,Weight (kg),Rate (%)\n1,a,2025-01-01,1234.50,1200,11,5\n1,b,2025-01-02,-18.20,999,2.5,12.5\n2,a,2025-01-03,0,7,,-3\n");
    expect(amountsText(dollars!.columns.slice(0, 1))).toBe("“Amount ($)” (written “$1,234.50”) is read as a number, so it can be filtered by size and compared.");
    const sap = await amounts("Beleg;Schritt;Datum;Betrag;Menge\n1;a;03.03.2025;1.234,50-;11,000 KG\n1;b;03.03.2025;20,00;2,500 KG\n");
    expect(sap!.text).toBe("Beleg;Schritt;Datum;Betrag;Menge (KG)\n1;a;03.03.2025;-1234.50;11.000\n1;b;03.03.2025;20.00;2.500\n");
    expect([plainAmount("CHF 1'234.50", "point"), plainAmount("1\u202f234,50\u00a0€", "comma"), plainAmount("1,23,456.00", "point"), plainAmount("-€5", "point"), plainAmount("5 of 7", "point")]).toEqual(["1234.50", "1234.50", "123456.00", "-5", "5 of 7"]);
  });

  it("leaves other columns as they are", async () => {
    const found = (header: string, rows: string[][], delimiter = ",") => amountColumns(header.split(","), rows, delimiter).map((column) => column.newName);
    // Dates, addresses, versions, phone numbers, sizes, several units, codes, plain numbers (several currencies are read since round LM-C283).
    expect(found("Case,Day,IP,Version,Phone,Size,Mixed,Units,Code,Plain", [["1", "03.03.2025", "10.0.0.1", "1.2.3", "+49 123 456 789", "42 L", "$5", "5 kg", "4711-A", "5.5"], ["1", "04.03.2025", "10.0.0.2", "1.2.4", "+49 123 456 788", "40 L", "€5", "500 g", "4712-B", "7"]])).toEqual(["Mixed"]);
    // Thousands both with and without a comma are no thousands; a German file's own numbers are the importer's.
    expect(found("Case,Ref", [["1", "1,234"], ["2", "12345"]])).toEqual([]);
    expect(found("Case,Betrag", [["1", "1.234,50"], ["2", "2,5"]], ";")).toEqual([]);
    // One text far down the file keeps the column as text.
    const rows = Array.from({ length: 600 }, (_, index) => `${index},a,2025-01-01,$${index}`);
    expect(await amounts(["Case,Activity,Time,Amount", ...rows, "601,a,2025-01-01,see mail"].join("\n"))).toBeNull();
    expect((await amounts(["Case,Activity,Time,Amount", ...rows].join("\n")))!.columns[0].newName).toBe("Amount ($)");
  });
});

describe("round LM-C64: a duration without a unit", () => {
  it("is named on the columns line where it is each step's", () => {
    const traces = (values: string[][], time = "10:00:00") => values.map((cells, index) => ({ case_id: String(index), events: cells.map((value, at) => ({ activity: at, timestamp: `2025-03-0${at + 1}T${time}`, attributes: { duration: value } })) })) as unknown as Trace[];
    const names = ["case_id", "activity", "timestamp", "duration"], used = new Set(["case_id", "activity", "timestamp"]);
    expect(tookColumnOf(names, used, traces([["5", "6"], ["7", "8"]]))).toBe("duration");
    // The case's own length, dates without a time, text.
    expect(tookColumnOf(names, used, traces([["5", "5"], ["7", "7"]]))).toBeNull();
    expect(tookColumnOf(names, used, traces([["5", "6"], ["7", "8"]], "00:00:00"))).toBeNull();
    expect(tookColumnOf(names, used, traces([["long", "short"], ["7", "8"]]))).toBeNull();
  });
});
