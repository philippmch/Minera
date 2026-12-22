// Round LM-C99: a file a case, workflow histories a file each, changes written into one text, and dates with a dot after the day.
import type { JsonObject } from "../src/json-values";
import { describe, expect, it } from "vitest";

import { amountKind } from "../src/case-amounts";
import { combinedLogFile, combinedLogOf, combinedNotice } from "../src/combined-log";
import { guessedCsvRoles, ownColumnRoles, rolesByFile } from "../src/components/CsvColumnPicker";
import { clockColumns, clockMinutes, clockTimesText, dayNumber, fileWithClockTimes, onDays } from "../src/csv-clock-times";
import { looksLikeDate } from "../src/csv-column-guess";
import { eachFileACase, fileCaseColumn, fileCaseName, fileColumnName } from "../src/csv-file-cases";
import { stepBeside } from "../src/csv-step-beside";
import { fileWithWrittenChanges, writtenChanges, writtenChangesText } from "../src/csv-written-changes";
import { runsOfFiles } from "../src/json-runs";
import { jsonRecordsTable } from "../src/json-table";
import { looseTimeConverter, looseTimeText } from "../src/loose-times";
import { openableLogFile, workbookNote, workbookNoteText } from "../src/opened-log-file";
import { sheetsTable } from "../src/xlsx-table";

const STEPS = ["Charge", "Heat", "React", "Sample", "Clean"], HEAD = ["Step No", "Phase", "Start", "End", "Operator"];
const at = (day: number, hour: number) => `2025-09-${String(1 + day % 28).padStart(2, "0")} ${String(hour).padStart(2, "0")}:00:00`;
const batch = (id: number) => STEPS.filter((_, step) => step % 4 === 0 || (id + step) % 4 !== 0).map((step, row) => [String(row + 1), step, at(id, 6 + 2 * row), at(id, 7 + 2 * row), `OP${1 + (id + row) % 3}`]);
const csv = (rows: readonly (readonly string[])[]) => rows.map((row) => row.join(",")).join("\n") + "\n";
const batches = (name: (id: number) => string, count = 8) => Array.from({ length: count }, (_, id) => new File([csv([HEAD, ...batch(id)])], name(id), { type: "text/csv" }));
const linesOf = async (file: File) => (await file.text()).trim().split("\n");

describe("round LM-C99: a file a case", () => {
  it("names the case of each row by its file", async () => {
    const log = await combinedLogFile(batches((id) => `Batch_${100 + id}.csv`)), lines = await linesOf(log);
    expect(lines[0]).toBe("File,Step No,Phase,Start,End,Operator");
    expect(lines[1]).toBe("Batch_100,1,Charge,2025-09-01 06:00:00,2025-09-01 07:00:00,OP1");
    expect(new Set(lines.slice(1).map((line) => line.split(",")[0])).size).toBe(8);
    expect(fileCaseColumn(log)).toBe("File");
    expect(combinedNotice(combinedLogOf(log)!)).toContain("each file is read as one case, named in the column “File”");
    const rows = lines.slice(1).map((line) => line.split(","));
    expect(rolesByFile(lines[0].split(","), rows, "File")).toMatchObject({ caseColumn: "File", activityColumn: "Phase", timestampColumn: "End", resourceColumn: "Operator" });
    expect(ownColumnRoles(lines[0].split(","), rows, 6, "File")).toMatchObject({ caseColumn: "File", activityColumn: "Phase" });
  });

  it("keeps rows two of the files both have", async () => {
    const same = Array.from({ length: 4 }, (_, id) => new File([csv([HEAD, ...batch(1)])], `run ${id}.csv`));
    expect(await linesOf(await combinedLogFile(same))).toHaveLength(1 + 4 * batch(1).length);
  });

  it("is not a month of many cases, nor a day of a machine's messages", () => {
    const month = (of: number) => ({ name: `export_2025-0${1 + of}.csv`, rows: Array.from({ length: 6 }, (_, id) => batch(id).map(([, ...row]) => [`B${of}${id}`, ...row])).flat() });
    expect(eachFileACase(["Batch", ...HEAD.slice(1)], [0, 1, 2, 3].map(month))).toBe(false);
    // The same under names that say nothing of a month.
    expect(eachFileACase(["Batch", ...HEAD.slice(1)], [0, 1, 2, 3].map((of) => ({ ...month(of), name: `part ${of}.csv` })))).toBe(false);
    const MESSAGES = ["Alarm", "Reset", "Door open", "Door closed", "Start", "Stop"];
    const days = Array.from({ length: 8 }, (_, day) => ({ name: `machine_2025-09-0${1 + day}.csv`, rows: Array.from({ length: 40 }, (_, row) => [at(day, row % 24), MESSAGES[(row * 5 + day * 3 + row * row) % 6]]) }));
    expect(eachFileACase(["Time", "Event"], days)).toBe(false);
    // Shifts that all run from the same first step to the same last are cases by any name.
    expect(eachFileACase(HEAD, Array.from({ length: 6 }, (_, id) => ({ name: `shift_2025-09-0${1 + id}.csv`, rows: batch(id) })))).toBe(true);
  });

  it("is not needed where the files say their case, or are only two", () => {
    const own = Array.from({ length: 5 }, (_, id) => ({ name: `f${id}.csv`, rows: batch(id).map((row) => [...row, `ORD-${id}`]) }));
    expect(eachFileACase([...HEAD, "Order"], own)).toBe(false);
    expect(eachFileACase(HEAD, [0, 1].map((id) => ({ name: `f${id}.csv`, rows: batch(id) })))).toBe(false);
  });

  it("names the column and the case", () => {
    expect(fileCaseName("batches/B-10.42.csv.gz")).toBe("B-10.42");
    expect(fileColumnName(["Step", "file"])).toBe("File name");
    expect(fileColumnName(["Step"], "Sheet")).toBe("Sheet");
  });

  it("reads JSON files so, too", async () => {
    const files = Array.from({ length: 6 }, (_, id) => new File([JSON.stringify(batch(id).map(([, step, start, , by]) => ({ step, at: `${start.replace(" ", "T")}Z`, user: by, reading: { temp: 20 + id } })))], `a${id}f${id * 7}.json`));
    const log = await combinedLogFile(files), lines = await linesOf(log);
    expect(lines[0]).toBe("File,step,at,user,reading.temp");
    expect(lines[1].startsWith("a0f0,Charge,")).toBe(true);
    expect(fileCaseColumn(log)).toBe("File");
  });

  it("and the sheets of a workbook, with what another sheet says of them", () => {
    const sheets = Array.from({ length: 5 }, (_, id) => ({ name: `Order ${700 + id}`, hidden: false, rows: [HEAD, ...batch(id)] }));
    const table = sheetsTable(sheets);
    expect(table.byFile).toBe("Sheet");
    expect(table.csv.split("\n")[1]).toBe("Order 700,1,Charge,2025-09-01 06:00:00,2025-09-01 07:00:00,OP1");
    const overview = { name: "Overview", hidden: false, rows: [["Order", "Customer"], ...sheets.map((sheet, id) => [sheet.name, `C${id}`])] };
    const joined = sheetsTable([overview, ...sheets]);
    expect(joined.csv.split("\n")[0]).toBe("Sheet,Step No,Phase,Start,End,Operator,Customer");
    expect(joined.csv.split("\n")[1].endsWith(",OP1,C0")).toBe(true);
    // Sheets of a month each hold many cases.
    expect(sheetsTable([1, 2, 3].map((of) => ({ name: `P${of}`, hidden: false, rows: [["Batch", ...HEAD.slice(1)], ...[0, 1, 2, 3].flatMap((id) => batch(id).map(([, ...row]) => [`B${of}${id}`, ...row]))] }))).byFile).toBeUndefined();
  });

  it("shortens the list of many sheets", () => {
    const note = { workbook: new File([], "orders.xlsx"), opened: Array.from({ length: 30 }, (_, id) => `Order ${id}`), rows: 90, others: [], picked: false };
    expect(workbookNoteText(note)).toBe("Opened the sheets “Order 0”, “Order 1”, “Order 2” and 27 more of orders.xlsx as one log (90 rows): they have the same columns.");
    expect(workbookNote(null)).toBeUndefined();
  });
});

describe("round LM-C99: workflow histories", () => {
  const stamp = (id: number, second: number) => `2025-09-0${1 + id}T10:00:${String(second).padStart(2, "0")}Z`;
  const temporal = (id: number, fails = false) => ({ events: [
    { eventId: "1", eventTime: stamp(id, 0), eventType: "EVENT_TYPE_WORKFLOW_EXECUTION_STARTED", workflowExecutionStartedEventAttributes: { workflowType: { name: "Order" } } },
    { eventId: "2", eventTime: stamp(id, 1), eventType: "EVENT_TYPE_ACTIVITY_TASK_SCHEDULED", activityTaskScheduledEventAttributes: { activityType: { name: "Charge" } } },
    { eventId: "3", eventTime: stamp(id, 3), eventType: "EVENT_TYPE_ACTIVITY_TASK_STARTED", activityTaskStartedEventAttributes: { scheduledEventId: "2" } },
    { eventId: "4", eventTime: stamp(id, 9), eventType: `EVENT_TYPE_ACTIVITY_TASK_${fails ? "FAILED" : "COMPLETED"}`, activityTaskFailedEventAttributes: { scheduledEventId: "2", ...(fails ? { failure: { message: "card declined" } } : {}) } },
    ...(fails ? [{ eventId: "5", eventTime: stamp(id, 10), eventType: "EVENT_TYPE_WORKFLOW_EXECUTION_FAILED", workflowExecutionFailedEventAttributes: { failure: { message: "card declined" } } }] : []),
  ] });

  it("of Temporal are read with the start and end of each activity, by the name of their file", async () => {
    const log = await combinedLogFile([0, 1, 2].map((id) => new File([JSON.stringify(temporal(id, id === 2))], `order-${id}.json`))), lines = await linesOf(log);
    expect(lines[0]).toBe("case_id,activity,timestamp,start_timestamp,result,workflow,error");
    expect(lines[1]).toBe("order-0,Charge,2025-09-01T10:00:09Z,2025-09-01T10:00:03Z,completed,Order,");
    expect(lines.slice(3)).toEqual(["order-2,Charge,2025-09-03T10:00:09Z,2025-09-03T10:00:03Z,failed,Order,card declined", "order-2,Workflow failed,2025-09-03T10:00:10Z,,,Order,card declined"]);
  });

  it("of AWS Step Functions too, and nothing else", () => {
    const run = (id: number): JsonObject => ({ events: [
      { timestamp: stamp(id, 0), type: "TaskStateEntered", id: 1, previousEventId: 0, stateEnteredEventDetails: { name: "Pay" } }, { timestamp: stamp(id, 5), type: "TaskStateExited", id: 2, previousEventId: 1, stateExitedEventDetails: { name: "Pay" } }] });
    expect(runsOfFiles([0, 1].map((id) => ({ name: `run-${id}`, value: run(id) })))!.map((found) => found.executionName)).toEqual(["run-0", "run-1"]);
    expect(runsOfFiles([{ name: "a", value: { events: [{ id: 1, at: "2025-01-01" }] } }])).toBeNull();
  });

  it("records each under the name of what they are lose that name", async () => {
    const list = Array.from({ length: 12 }, (_, id) => ({ event: { id: `ev_${id}`, occurred_at: 1756716034 + id * 3600, event_type: id % 2 ? "invoice_paid" : "created", content: { subscription: { id: `sub_${id >> 1}` } } } }));
    const table = await jsonRecordsTable(new File([JSON.stringify({ list })], "events.json"));
    expect((await linesOf(table!))[0]).toBe("id,occurred_at,event_type,content.subscription.id");
  });
});

describe("round LM-C99: changes written into one text", () => {
  const ids = Array.from({ length: 12 }, (_, id) => 4100 + id);
  const table = (rows: readonly (readonly string[])[]) => new File([csv(rows)], "history.csv");
  const apart = async (file: File) => fileWithWrittenChanges(file, await file.text(), false);

  it("become the old and the new value, and numbered notes one step", async () => {
    let note = 1000;
    const rows = ids.flatMap((id) => [[id, at(id, 8), "New Issue", ""], [id, at(id, 9), `Note Added: 000${++note}`, ""], [id, at(id, 10), "Status", "new => assigned"], [id, at(id, 11), "Status", "assigned => closed"]].map((row) => row.map(String)));
    const file = await apart(table([["Issue Id", "Date Modified", "Field", "Change"], ...rows])), lines = await linesOf(file!);
    expect(lines.slice(0, 5)).toEqual(["Issue Id,Date Modified,Field,Change,Old value,New value", `4100,${at(4100, 8)},Status,,,New Issue`, `4100,${at(4100, 9)},Note Added,,,`, `4100,${at(4100, 10)},Status,new => assigned,new,assigned`, `4100,${at(4100, 11)},Status,assigned => closed,assigned,closed`]);
    expect(writtenChangesText(file)).toBe("“Change” writes the old and the new value in one text, so they are columns of their own: “new => assigned” is “assigned”.");
  });

  it("are read out of sentences", async () => {
    const rows = ids.flatMap((id) => [[id, at(id, 8), "Status changed from New to In Progress"], [id, at(id, 9), "Assignee changed from Anna to Ben"], [id, at(id, 10), "Status: In Progress → Done"]].map((row) => row.map(String)));
    const lines = await linesOf((await apart(table([["Ticket", "When", "Details"], ...rows])))!);
    expect(lines[0]).toBe("Ticket,When,Details,Field,Old value,New value");
    expect(lines.slice(1, 4).map((line) => line.split(",").slice(3))).toEqual([["Status", "New", "In Progress"], ["Assignee", "Anna", "Ben"], ["Status", "In Progress", "Done"]]);
  });

  it("are unpacked from OTRS's percent signs", async () => {
    const rows = ids.flatMap((id) => [[id, "NewTicket", `%%${id}%%Post%%3 normal%%open%%1`, at(id, 8)], [id, "StateUpdate", "%%new%%open%%", at(id, 9)], [id, "Move", "%%Service%%7%%Post%%1", at(id, 10)]].map((row) => row.map(String)));
    const file = await apart(table([["ticket_id", "history_type", "name", "create_time"], ...rows])), lines = await linesOf(file!);
    expect(lines.slice(1, 4).map((line) => line.split(",")[1])).toEqual(["New ticket", "State: open", "Queue: Service"]);
    expect(writtenChangesText(file)).toContain("“%%new%%open%%” is “State: open”");
  });

  it("are left alone where the values have columns, or a text only holds an arrow", () => {
    const history = ids.map((id) => [String(id), "Status", "New", "Open", "New -> Open"]);
    expect(writtenChanges(["Id", "Field", "From", "To", "Text"], history)).toBeNull();
    // A transition by itself is the step.
    expect(writtenChanges(["Id", "Transition", "When"], ids.map((id) => [String(id), "Open → Done", at(id, 8)]))).toBeNull();
    expect(writtenChanges(["Id", "Note", "When"], ids.map((id) => [String(id), `call ${id} -> back`, at(id, 8)]))).toBeNull();
  });
});

describe("round LM-C99: columns and dates", () => {
  it("takes the approval, not its verdict, for the step", () => {
    const names = ["Requisition ID", "Title", "Approval Reason", "Approval State", "Activation Date", "Approval Date", "Approver"], GATES = ["Supervisor", "Cost Center", "Purchasing", "Finance"];
    const rows = Array.from({ length: 12 }, (_, id) => GATES.map((gate, step) => [`PR${id}`, `Laptops ${id}`, gate, (id + step) % 9 ? "Approved" : "Denied", at(id + step, 8), at(id + step, 12), `u${(id + step) % 5}`])).flat();
    expect(guessedCsvRoles(names, rows)).toMatchObject({ caseColumn: "Requisition ID", activityColumn: "Approval Reason", timestampColumn: "Approval Date", resourceColumn: "Approver" });
    // A history of the document's states has others than verdicts.
    const states = rows.map((row, index) => [row[0], row[2], index % 4 ? "Approved" : "Submitted"]);
    expect(stepBeside(["Doc", "Department", "Status"], states, "Status", "Doc")).toBeUndefined();
  });

  it("reads dates with a dot or a blank after each number, and the half of the day before the hour", () => {
    const read = (text: string) => looseTimeText(text, true);
    expect(read("2025.09.01. 10:48")).toBe("2025-09-01T10:48:00");
    expect(read("2025. 9. 1. 오후 3:48")).toBe("2025-09-01T15:48:00");
    expect(read("2025/9/1 上午 12:05")).toBe("2025-09-01T00:05:00");
    expect(read("2025年9月1日10:48")).toBe("2025-09-01T10:48:00");
    expect(read("1. 9. 2025 10:48")).toBe("2025-09-01T10:48:00");
    expect(looksLikeDate("2025.09.01.")).toBe(true);
    expect(looseTimeConverter(["2025.09.01. 10:48", "2025.09.02. 07:00"])!("2025.09.03. 08:00")).toBe("2025-09-03T08:00:00");
    // Ariba's comma after the month, which the CSV reader does not read; without it it does.
    expect(looseTimeConverter(["Mon, 01 Sep, 2025", "Tue, 02 Sep, 2025"])!("Wed, 03 Sep, 2025")).toBe("2025-09-03T00:00:00");
    expect(looseTimeConverter(["Mon, 01 Sep 2025", "Sep 2, 2025"])).toBeNull();
    expect(read("2025. 13. 1.")).toBeNull();
    expect(read("1. 2. 3")).toBeNull();
  });

  it("opens a Hungarian table", async () => {
    const file = await openableLogFile(new File([csv([["Ügyszám", "Tevékenység", "Időpont"], ["1", "Döntés", "2025.09.01. 10:48"], ["1", "Kifizetés", "2025.09.02. 11:00"]])], "hu.csv"));
    expect((await linesOf(file))[1]).toBe("1,Döntés,2025.09.01. 10:48");
  });
});

describe("round LM-C99: times that say no day", () => {
  const clock = (minutes: number) => `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  const HEADS = ["Patient", "Step", "Time", "Nurse"], VISIT = ["Arrival", "Triage", "Doctor", "Discharge"];
  const read = async (rows: readonly (readonly string[])[], name = "er.csv") => { const text = csv(rows); return fileWithClockTimes(new File([text], name), text, false); };

  it("are put on one day, and past midnight on the next", async () => {
    const file = (await read([HEADS, ...Array.from({ length: 6 }, (_, id) => VISIT.map((step, row) => [`P${id}`, step, clock(22 * 60 + id * 5 + row * 50), "Ann"])).flat()]))!;
    expect((await linesOf(file)).slice(0, 5)).toEqual([HEADS.join(","), "P0,Arrival,2000-01-03 22:00:00,Ann", "P0,Triage,2000-01-03 22:50:00,Ann", "P0,Doctor,2000-01-03 23:40:00,Ann", "P0,Discharge,2000-01-04 00:30:00,Ann"]);
    expect((await linesOf(file))[5]).toBe("P1,Arrival,2000-01-03 22:05:00,Ann");
    expect(clockTimesText(file)).toBe("The times in “Time” say no day, so they are put on a made-up one, 3 January 2000; where the clock starts again it is the next day. How long things took is right; dates and weekdays mean nothing.");
  });

  it("are put on the file's day, the end after the start, and a length stays a length", async () => {
    const rows = Array.from({ length: 5 }, (_, id) => ["Cut", "Weld", "Pack"].map((step, row) => [`W${id}`, step, clock(23 * 60 + row * 25), clock(23 * 60 + row * 25 + 20), "00:20"])).flat();
    const file = (await read([["Order", "Station", "Start", "End", "Duration"], ...rows], "shift 2025-03-04.csv"))!;
    expect((await linesOf(file)).slice(1, 4)).toEqual(["W0,Cut,2025-03-04 23:00:00,2025-03-04 23:20:00,00:20", "W0,Weld,2025-03-04 23:25:00,2025-03-04 23:45:00,00:20", "W0,Pack,2025-03-04 23:50:00,2025-03-05 00:10:00,00:20"]);
    expect(clockTimesText(file)).toContain("the one in the file's name, 4 March 2025");
  });

  it("go on from night to night where all rows follow each other, and a timetable counts past midnight", () => {
    const rows = Array.from({ length: 60 }, (_, row) => [`C${row >> 2}`, clock(8 * 60 + row * 60)]), minutes = onDays(rows, [1], 0).map(([time]) => time);
    expect(minutes).toEqual(rows.map((_, row) => 8 * 60 + row * 60));
    expect(onDays([["T1", "23:50:00"], ["T1", "24:10:00"], ["T1", "25:05:00"]], [1], 0).map(([time]) => time)).toEqual([1430, 1450, 1505]);
    expect([clockMinutes("12:05 AM"), clockMinutes("2:05 PM"), clockMinutes("7:61"), clockMinutes("13:00 PM")]).toEqual([5, 845, NaN, NaN]);
  });

  it("follow a column that says the day", async () => {
    const study = [["A", "2", "In", "08:00"], ["A", "2", "Lab", "09:00"], ["A", "3", "Out", "07:30"], ["B", "4", "In", "10:00"]];
    const file = (await read([["Patient", "Day", "Step", "Time"], ...study]))!;
    expect((await linesOf(file)).slice(1)).toEqual(["A,2,In,2000-01-03 08:00:00", "A,2,Lab,2000-01-03 09:00:00", "A,3,Out,2000-01-04 07:30:00", "B,4,In,2000-01-05 10:00:00"]);
    expect(clockTimesText(file)).toContain("the day “Day” says");
    expect(["Mon", "Tuesday", "Mi", "Sonntag", "Day 12", "soon"].map(dayNumber)).toEqual([0, 1, 2, 6, 12, NaN]);
  });

  it("are left alone beside a date, and where they are no times", () => {
    const rows = Array.from({ length: 8 }, (_, id) => [`P${id >> 1}`, "Lab", "2025-09-01", clock(500 + id * 9)]);
    expect(clockColumns(["Patient", "Step", "Date", "Time"], rows)).toBeNull();
    expect(clockColumns(["Patient", "Step", "Score"], rows.map(([id, step], row) => [id, step, `${row * 5 % 7}:1${row % 3}`]))).toBeNull();
    expect(clockColumns(["Patient", "Step", "Duration"], rows.map(([id, step, , time]) => [id, step, time]))).toBeNull();
  });

  it("measurements and scores are no amounts to add up", () => {
    expect(["phq9_total", "Temperature", "Pressure"].map(amountKind)).toEqual([null, null, null]);
    expect(amountKind("Order total")).not.toBeNull();
  });
});
