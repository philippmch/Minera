// Round LM-C120: more of what people keep by hand (days without a year, a history in one cell, a date on each day's first
// line, a plan with the orders in its cells, a sheet or a file for each step, forms, two tables in one file, notes in a text
// file), and where the cases of a value take longer.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, durationStandOutSlices, waitStandOutSlices, waitStandOutTable } from "../src/attribute-breakdown";
import { csvHeaderNames, csvRecords } from "../src/app-logic";
import { combinedLogFile } from "../src/combined-log";
import { fileWithStepsDown, stepsAcrossText } from "../src/csv-across";
import { eachFileACase, ownParts } from "../src/csv-file-cases";
import { fileWithFilledDown } from "../src/csv-filled-down";
import { dottedClock, fileWithHandTimes, handTimesText, markHeading, withYears, yearlessDate } from "../src/csv-hand-times";
import { fileWithPlainNames, plainNames } from "../src/csv-headerless";
import { milestoneColumns, milestonePlan, stepNames, withMilestoneSteps } from "../src/csv-milestones";
import { areDatedNotes, datedNotes, notesNameSteps } from "../src/csv-notes";
import { signedDate } from "../src/csv-signed-dates";
import { fileWithStepClocks, stepClocks, stepClocksText } from "../src/csv-step-clocks";
import { fileWithStepTexts, stepTexts } from "../src/csv-step-texts";
import { fileOfTablesApart } from "../src/csv-tables-apart";
import { programLogFile } from "../src/program-log";
import { sheetLayoutText, tableOfSheet, tablesOfSheet, tabColumn } from "../src/sheet-layout";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";
import { whereLongerSlices, whereLongerWords } from "../src/where-longer";
import { sheetsTable } from "../src/xlsx-table";

const rows = <T,>(count: number, row: (index: number) => T): T[] => Array.from({ length: count }, (_, index) => row(index));
/** 0 to 1, the same every run. */
const chance = (seed = 7) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
  return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
};
const csv = (name: string, lines: readonly (readonly string[])[], delimiter = ",") => new File([lines.map((line) => line.map((cell) => cell.includes(delimiter) || /["\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell).join(delimiter)).join("\n") + "\n"], name, { type: "text/csv", lastModified: Date.UTC(2025, 11, 1) });
const cellsOf = async (file: File, delimiter = ",") => csvRecords(await file.text(), false, Infinity).map((record) => [...csvHeaderNames(record, delimiter)]);
const run = async (work: (file: File, sample: string, truncated: boolean) => Promise<File | null>, file: File) => work(file, await file.text(), false);
const two = (value: number) => String(value).padStart(2, "0");
/** The day `at` days after 6 January 2025. */
const day = (at: number, how: "de" | "iso" = "iso") => { const text = new Date(Date.UTC(2025, 0, 6 + at)).toISOString().slice(0, 10); return how === "iso" ? text : text.split("-").reverse().join("."); };

describe("days and times as people write them", () => {
  it("reads a day without a year, and a clock with a dot", () => {
    expect(yearlessDate("22.05.")).toMatchObject({ month: 5, day: 22, sure: true });
    expect(yearlessDate("12-Mar")).toMatchObject({ month: 3, day: 12 });
    expect(yearlessDate("3/14")).toMatchObject({ month: 3, day: 14 });
    for (const other of ["22.05.2025", "31.02.", "12.5 kg", "A-12"]) expect(yearlessDate(other)).toBeNull();
    expect([dottedClock("17.00"), dottedClock("9.05 Uhr"), dottedClock("17.75")]).toEqual(["17:00", "09:05", null]);
  });
  it("goes on into the next year where a row does", () => {
    expect(withYears([["O-1", "03.03.", "05.03."], ["O-2", "20.12.", "08.01."], ["O-3", "02.01.", "04.01."]], [1, 2], true, 2025, 0)).toEqual([["O-1", "2025-03-03", "2025-03-05"], ["O-2", "2025-12-20", "2026-01-08"], ["O-3", "2026-01-02", "2026-01-04"]]);
  });
  it("takes the year of the title, and leaves a day that is not known empty", async () => {
    const file = csv("list.csv", [["Nr.", "Eingang", "Erledigt"], ...rows(12, (at) => [`R-${at}`, `${two(at + 1)}.05.`, at === 3 ? "n/a" : `${two(at + 9)}.05.`])]);
    markHeading(file, ["Reklamationen 2024"]);
    const made = (await run(fileWithHandTimes, file))!, table = await cellsOf(made);
    expect(table[1]).toEqual(["R-0", "2024-05-01", "2024-05-09"]);
    expect(table[4]).toEqual(["R-3", "2024-05-04", ""]);
    expect(handTimesText(made)).toBe("The dates in “Eingang” and “Erledigt” name no year: 2024 is taken, the one in the title, and a date that goes back by half a year or more from the one before it is in the next.");
  });
  it("reads who signed a day without a year", () => {
    expect(signedDate("Ann, 12.03.")).toEqual({ date: "12.03.", who: "Ann" });
    expect(signedDate("12.03.2025 AB")).toEqual({ date: "12.03.2025", who: "AB" });
  });
  it("joins the day and the time of day of each step", async () => {
    const names = ["Order", "Received date", "Received time", "Packed date", "Packed time"], table = rows(8, (at) => [`O-${at}`, day(at), "08:15", at === 2 ? "" : day(at + 1), at === 2 ? "" : "10:40"]);
    const made = (await run(fileWithStepClocks, csv("steps.csv", [names, ...table])))!, read = await cellsOf(made);
    expect(read.slice(0, 2)).toEqual([["Order", "Received", "Packed"], ["O-0", `${day(0)} 08:15`, `${day(1)} 10:40`]]);
    expect(read[3]).toEqual(["O-2", `${day(2)} 08:15`, ""]);
    expect(stepClocksText(made)).toBe("The day and the time of day of “Received” and “Packed” stand in two columns each; they are read as one.");
    // The start and the end of a step are its own two times.
    expect(stepClocks(["Order", "Ist-Start Datum", "Ist-Start Zeit", "Ist-Ende Datum", "Ist-Ende Zeit"], table)).toEqual([]);
  });
  it("has the names of a header on one line, without how the dates are typed", async () => {
    expect(plainNames(["Order\nno.", "Received\n(dd/mm/yyyy)", "Weight (kg)", "Time (s)"])).toEqual(["Order no.", "Received", "Weight (kg)", "Time (s)"]);
    expect(plainNames(["Received", "Received (dd/mm/yyyy)"])).toEqual(["Received", "Received (dd/mm/yyyy)"]);
    const made = (await run(fileWithPlainNames, csv("a.csv", [["Order\nno.", "Packed"], ["O-1", day(1)]])))!;
    expect(await cellsOf(made)).toEqual([["Order no.", "Packed"], ["O-1", day(1)]]);
    expect(await run(fileWithPlainNames, csv("a.csv", [["Order no.", "Packed"], ["O-1", day(1)]]))).toBeNull();
  });
});

describe("a history in one cell", () => {
  it("is read by its lines, its semicolons or its arrows, the day first or last", () => {
    expect(datedNotes("16/04/2025: Called\n18/04/2025 AB: sent the offer")).toEqual([{ date: "16/04/2025", who: "", text: "Called" }, { date: "18/04/2025", who: "AB", text: "sent the offer" }]);
    expect(datedNotes("03.03.2025 angerufen; 05.03.2025 Angebot").map((note) => note.text)).toEqual(["angerufen", "Angebot"]);
    expect(datedNotes("Received (03.03.2025) → Checked (05.03.2025) → Shipped (09.03.2025)").map((note) => [note.date, note.text])).toEqual([["03.03.2025", "Received"], ["05.03.2025", "Checked"], ["09.03.2025", "Shipped"]]);
    expect(datedNotes("03.03.2025 Received > 05.03.2025 Checked").map((note) => note.text)).toEqual(["Received", "Checked"]);
    expect(datedNotes("waiting for the supplier")).toEqual([]);
  });
  it("names the steps where its texts come again, and is a remark otherwise", () => {
    const history = rows(20, (at) => `Received (${day(at, "de")}) → Checked (${day(at + 2, "de")})`), remarks = rows(20, (at) => `${day(at, "de")} broken part ${at}`);
    expect([areDatedNotes(history), notesNameSteps(history), areDatedNotes(remarks)]).toEqual([true, true, false]);
    const names = ["Order", "History"], table = history.map((text, at) => [`O-${at}`, text]), found = milestoneColumns(names, table)!;
    const text = withMilestoneSteps([names, ...table].map((row) => row.join(",")).join("\n"), ",", milestonePlan(names, found, ["History"]));
    expect(csvRecords(text, false, Infinity).slice(1, 3).map((record) => csvHeaderNames(record, ",").filter((cell) => /^(Received|Checked)$/.test(cell)))).toEqual([["Received"], ["Checked"]]);
  });
});

describe("sheets and files kept by hand", () => {
  it("offers a review as a step, and names a checklist's steps without the date's word", () => {
    const names = ["Permit", "Submitted", "Reviewed", "Interviewed", "Issued", "Last updated"], table = rows(20, (at) => [`P-${at}`, day(at), day(at + 2), day(at + 4), day(at + 6), day(at + 6)]);
    expect(milestoneColumns(names, table)!.dates.filter((date) => date.step).map((date) => date.name)).toEqual(["Submitted", "Reviewed", "Interviewed", "Issued"]);
    expect(stepNames(["Contract on", "Laptop on", "Training on"])).toEqual(["Contract", "Laptop", "Training"]);
    expect(stepNames(["Wheels on", "Wheels off"])).toEqual(["Wheels on", "Wheels off"]);
  });
  it("carries a logbook's day down to the lines below it", async () => {
    const lines = rows(12, (at) => [at % 3 ? "" : day(at / 3, "de"), `0${7 + at % 3}:10`, `A-${at % 4}`, ["Received", "Packed", "Shipped"][at % 3]]);
    const made = (await run(fileWithFilledDown, csv("logbook.csv", [["Date", "Time", "Order", "What"], ...lines])))!;
    expect((await cellsOf(made)).slice(1, 5).map((row) => row[0])).toEqual([day(0, "de"), day(0, "de"), day(0, "de"), day(1, "de")]);
  });
  it("reads a plan with the orders in its cells, one that stays for days once", async () => {
    const days = rows(8, (at) => day(at)), plan = [["Machine", ...days], ...["Saw", "Mill", "Paint"].map((machine, which) => [machine, ...days.map((_, at) => at >= which && at < which + 5 ? `J-${700 + Math.floor((at - which) / 2)}` : "")])];
    const made = (await run(fileWithStepsDown, csv("plan.csv", plan)))!, table = await cellsOf(made);
    expect(table[0]).toEqual(["Machine", "Case ID", "Date"]);
    expect(table.filter((row) => row[1] === "J-700")).toEqual([["Saw", "J-700", day(0)], ["Mill", "J-700", day(1)], ["Paint", "J-700", day(2)]]);
    expect(stepsAcrossText(made)).toContain("a column for each day (8 from");
  });
  const steps = ["Received", "Checked", "Packed", "Shipped"];
  const held = (step: number) => rows(20, (at) => [`O-${two(at)}`, day(at + step), "Ann"]);
  it("takes the names of sheets that each hold a step of the cases for the steps", () => {
    const sheets = steps.map((name, at) => ({ name, hidden: false, rows: [["Order", "Date", "By"], ...held(at)] })), table = sheetsTable(sheets);
    expect(table.csv.split("\n").slice(0, 2)).toEqual(["Order,Date,By,Step", `O-00,${day(0)},Ann,Received`]);
    expect(table.layout!.tabs).toEqual({ column: "Step", names: steps });
    expect(eachFileACase(["Order", "Date", "By"], sheets.map((sheet) => ({ name: sheet.name, rows: sheet.rows.slice(1) })))).toBe(false);
    // A sheet a month, and sheets nobody named, say nothing.
    expect(tabColumn(["Order", "Date"], ["Jan", "Feb"].map((name, at) => ({ name, rows: held(at) })))).toBeNull();
    expect(tabColumn(["Order", "Date"], ["Sheet1", "Sheet2"].map((name, at) => ({ name, rows: held(at) })))).toBeNull();
  });
  it("takes the names of files for the steps in the same way", async () => {
    expect(ownParts(["2025_received_export.csv", "2025_packed_export.csv"])).toEqual(["Received", "Packed"]);
    const log = await combinedLogFile(steps.map((name, at) => csv(`${name.toLowerCase()}.csv`, [["Order", "Date", "By"], ...held(at)]))), table = await cellsOf(log);
    expect(table[0]).toEqual(["Step", "Order", "Date", "By"]);
    expect(new Set(table.slice(1).map((row) => row[0]))).toEqual(new Set(steps));
    expect(sheetLayoutText(log)).toContain("The files have the same columns and are read as one table; which file each row is from");
    // Parts of one export stay as they are.
    const parts = await combinedLogFile([0, 1].map((part) => csv(`part ${part + 1}.csv`, [["Order", "Step", "Date"], ...rows(20, (at) => [`O-${at}`, steps[part * 2 + at % 2], day(at + part)])])));
    expect((await cellsOf(parts))[0]).toEqual(["Order", "Step", "Date"]);
  });
  it("reads what a form says over its table on each of its rows", () => {
    const form = (at: number) => [["ORDER SHEET"], [], ["Order no.:", `O-${at}`], ["Customer:", "Berg"], ["Signature:"], ["Step", "Date", "Signed"], ["Received", day(at), "Ann"], ["Shipped", day(at + 3), "Bob"]];
    expect(tableOfSheet(form(1))).toEqual({ rows: [["Order no.", "Customer", "Step", "Date", "Signed"], ["O-1", "Berg", "Received", day(1), "Ann"], ["O-1", "Berg", "Shipped", day(4), "Bob"]], note: { beside: [], form: ["Order no.", "Customer"] } });
    const table = sheetsTable(rows(6, (at) => ({ name: `O-${at}`, hidden: false, rows: form(at) })));
    expect(table.csv.trim().split("\n")).toHaveLength(13);
    expect(table.layout!.form).toEqual(["Order no.", "Customer"]);
    // A report's own lines say nothing of a case.
    expect(tableOfSheet([["Period:", "Jan 2025"], ["Printed by:", "Ann"], ["Order", "Step", "Date"], ["O-1", "Received", day(1)], ["O-1", "Shipped", day(2)]])).toBeNull();
  });
  const orders = rows(10, (at) => [`O-${at}`, `Customer ${"ABC"[at % 3]}`, `${100 + at}`]), events = rows(20, (at) => [`O-${at >> 1}`, at % 2 ? "Shipped" : "Received", day(at)]);
  it("tells two tables on one sheet apart, below each other or side by side", () => {
    expect(tablesOfSheet([["Order", "Customer", "Amount"], ...orders, [], ["Order", "Step", "Date"], ...events])!.map((table) => table.filter((row) => row.length).length)).toEqual([11, 21]);
    const beside = [["Order", "Customer", "Amount", "", "Order", "Step", "Date"], ...rows(20, (at) => [...(orders[at] ?? ["", "", ""]), "", ...events[at]])];
    expect(tablesOfSheet(beside)!.map((table) => table.length)).toEqual([11, 21]);
    expect(tablesOfSheet([["Order", "Step", "Date"], ...events])).toBeNull();
  });
  it("does the same in a text file, and leaves one of a single table alone", async () => {
    const both = csv("report.csv", [["Orders"], ["Order", "Customer", "Amount"], ...orders, [], ["Steps"], ["Order", "Step", "Date"], ...events], ";"), made = (await fileOfTablesApart(both, await both.text()))!;
    const table = await cellsOf(made);
    expect(table[0]).toEqual(["Order", "Step", "Date", "Customer", "Amount"]);
    expect(table[1]).toEqual(["O-0", "Received", day(0), "Customer A", "100"]);
    expect(sheetLayoutText(made)).toContain("There are 2 tables here");
    // A row of words within a table is no header.
    const one = csv("one.csv", [["Order", "Step", "Person"], ...rows(6, (at) => [`O-${at}`, "Received", "Ann"]), ["none", "Checked", "Bob"], ...rows(6, (at) => [`O-${at}`, "Shipped", "Ann"]), []]);
    expect(await fileOfTablesApart(one, await one.text())).toBeNull();
  });
  it("reads the subjects of mails as what was done, and which order they are about", async () => {
    const made = (await run(fileWithStepTexts, csv("mails.csv", [["Subject", "Received"], ...rows(60, (at) => [`${["", "RE: ", "FW: "][at % 3]}Order ${471100 + (at >> 2)}: ${["received", "checked", "packed", "shipped"][at % 4]}`, day(at)])])))!, table = await cellsOf(made);
    expect(table[0]).toEqual(["Subject", "Subject (step)", "Subject (id)", "Received"]);
    expect(table[2].slice(1, 3)).toEqual(["checked", "471100"]);
    expect(stepTexts(made)!.steps).toBe(4);
  });
  it("reads notes in a text file, a line each, with who wrote them", async () => {
    const lines = rows(24, (at) => `${day(at, "de")} ${two(8 + at % 8)}:15 O-${100 + (at % 8)} ${["Received", "Checked", "Shipped"][Math.floor(at / 8)]} (${at % 2 ? "Ann" : "Bob"})`);
    const made = (await programLogFile(new File([lines.join("\n")], "notes.txt"), false))!, table = await cellsOf(made);
    expect(table[0].slice(0, 4)).toEqual(["case_id", "activity", "timestamp", "resource"]);
    expect(table[1].slice(0, 4)).toEqual(["O-100", "Received", `${day(0)}T08:15:00`, "Bob"]);
    expect(table).toHaveLength(25);
    expect(await programLogFile(new File(["Dear all,\nthe meeting is on 03.03.2025.\nBest regards\nAnn"], "letter.txt"), false)).toBeNull();
  });
});

describe("where the cases of a value take longer", () => {
  const next = chance(120), of = (list: readonly string[]) => list[Math.floor(next() * list.length)], HOUR = 3_600_000;
  /** Reviews take five days instead of two for dermatology at Eastfield, and everywhere for urgent ones half as long. */
  const traces = rows(1600, (index) => {
    const attributes = { Specialty: of(["Dermatology", "Urology", "Gynaecology"]), Site: of(["Eastfield", "Westfield", "St Mary"]), Priority: of(["Urgent", "Routine", "Routine"]) };
    const wait = (attributes.Specialty === "Dermatology" && attributes.Site === "Eastfield" ? 120 : 48) * (attributes.Priority === "Urgent" ? 0.5 : 1) * (0.6 + 0.8 * next()), start = Date.UTC(2025, 0, 1) + index * 5 * HOUR;
    return { case_id: `S${index}`, attributes, events: [0, 24, 24 + wait].map((after, activity) => ({ activity, resource: "Lab", timestamp: new Date(start + after * HOUR).toISOString(), attributes: {} })) } as unknown as Trace;
  });
  const names = ["Received", "Processed", "Reviewed"], breakdowns = attributeBreakdowns(traces), hours = (seconds: number) => `${Math.round(seconds / 3600)} h`;
  it("names the value of the other column, once for both of them", () => {
    const found = wholly(waitStandOutSlices(traces, breakdowns, names)), placed = found.filter((item) => item.within);
    expect(placed).toHaveLength(1);
    expect([placed[0].label, placed[0].within!.label].sort()).toEqual(["Site “Eastfield”", "Specialty “Dermatology”"]);
    const { there, elsewhere } = placed[0].within!;
    expect(there.median / there.othersMedian).toBeGreaterThan(1.8);
    expect(Math.abs(elsewhere.median / elsewhere.othersMedian - 1)).toBeLessThan(0.15);
    expect(whereLongerWords(placed[0].within, hours)).toMatch(/^Above all with (Site|Specialty) “\w+”: \d+ h against \d+ h for the others there; elsewhere \d+ h against \d+ h$/);
    // What is so everywhere has no place.
    expect(found.find((item) => item.label.startsWith("Priority"))!.within).toBeUndefined();
    expect(waitStandOutTable(found, names).columns.map((column) => column.header)).toContain("Where");
  });
  it("says it of how long cases take, too", () => {
    expect(wholly(durationStandOutSlices(traces, breakdowns, names)).filter((item) => item.within)).toHaveLength(1);
  });
  it("says nothing by chance", () => {
    const draw = chance(9), size = 2000, times = Float64Array.from({ length: size }, () => draw() * 100), own = Int8Array.from({ length: size }, (_, at) => Number(draw() < 0.4 && (times[at] += 20) > 0));
    const columns = rows(12, (at) => ({ id: `c${at}`, labels: ["a", "b", "c", "d"], of: Int16Array.from({ length: size }, () => Math.floor(draw() * 4)) }));
    expect(wholly(whereLongerSlices([{ times, own, column: "own" }], columns))).toEqual([null]);
  });
});
