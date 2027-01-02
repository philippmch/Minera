// Round LM-C121: a chat, a journal and a Word document as a log, months without a year, ticked dates, lists side by side and
// two people's lists of the same orders; and how the cases of two groups end, on Compare.
import { describe, expect, it } from "vitest";
import { csvHeaderNames, csvRecords } from "../src/app-logic";
import { RUNNING } from "../src/case-target";
import { comparisonSentences, comparisonTables, compareSlices, type ComparisonText } from "../src/compare";
import { fileWithStepsDown, stepsAcrossText } from "../src/csv-across";
import { fileWithHandTimes, handTimesText, withoutTick } from "../src/csv-hand-times";
import { documentParts } from "../src/docx-tables";
import { openableLogFile } from "../src/opened-log-file";
import { logCasesSlices } from "../src/over-time";
import { programLogFile, programLogNote, programLogNoteText } from "../src/program-log";
import { monthDays } from "../src/sheet-layout";
import { wholly } from "../src/slices";
import { notedText } from "../src/text-notes";
import { blankTable } from "../src/blank-table";
import { ownColumnRoles } from "../src/components/CsvColumnPicker";
import { pastedLogFile } from "../src/pasted-log";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";
import { sheetsTable } from "../src/xlsx-table";

const rows = <T,>(count: number, row: (index: number) => T): T[] => Array.from({ length: count }, (_, index) => row(index));
const two = (value: number) => String(value).padStart(2, "0");
const text = (name: string, lines: readonly string[]) => new File([lines.join("\n") + "\n"], name);
const cellsOf = async (file: File, delimiter = ",") => csvRecords(await file.text(), false, Infinity).map((record) => [...csvHeaderNames(record, delimiter)]);
const run = async (work: (file: File, sample: string, truncated: boolean) => Promise<File | null>, file: File) => work(file, await file.text(), false);

describe("notes people write to each other, and day by day", () => {
  const steps = ["received", "packed", "shipped"], people = ["Ann", "Bob"];
  it("reads the lines of a chat that name an order", async () => {
    const said = rows(12, (order) => steps.map((step, at) => `[${two(order + 1 + at)}.03.25, 08:${two(10 + at)}:00] ${people[at % 2]}: O-${100 + order} ${step}`)).flat(), chat = ["[01.03.25, 07:00:00] Ann: good morning all", ...said, "[20.03.25, 18:00:00] Bob: thanks, see you tomorrow!"];
    expect(notedText(chat)!.kind).toBe("chat");
    const made = (await programLogFile(text("_chat.txt", chat), false))!, table = await cellsOf(made);
    expect(table).toHaveLength(37);
    expect(table[1].join("|")).toMatch(/O-100/);
    expect(table[1].join("|")).toMatch(/2025-03-01.08:10:00/);
    expect(new Set(table.slice(1).map((row) => row.find((cell) => steps.includes(cell.toLowerCase()))?.toLowerCase()))).toEqual(new Set(steps));
    expect(programLogNoteText(programLogNote(made)!)).toMatch(/chat/i);
  });
  it("knows the clocks of phones", () => {
    const read = (line: string) => notedText(rows(4, () => line))!.read(line);
    expect(read("03/13/2025, 1:15 PM - Ann: O-12 packed")).toEqual({ time: "2025-03-13T13:15:00", who: "Ann", text: "O-12 packed" });
    expect(read("[2025-03-13, 08:15:10] Ann: O-12 packed")).toEqual({ time: "2025-03-13T08:15:10", who: "Ann", text: "O-12 packed" });
  });
  it("takes the day over the lines of a journal", () => {
    const lines = ["Monday, 3 March 2025", "08:15 O-12 received (Ann)", "09:40 O-14 packed (Bob)", "Tuesday, 4 March 2025", "8:05 O-12 packed", "Wednesday, 5 March 2025", "10:00 O-12 shipped"], { kind, read } = notedText(lines)!;
    expect(kind).toBe("journal");
    expect(lines.map(read).filter(Boolean)).toEqual([
      { time: "2025-03-03T08:15:00", who: "Ann", text: "O-12 received" }, { time: "2025-03-03T09:40:00", who: "Bob", text: "O-14 packed" },
      { time: "2025-03-04T08:05:00", who: "", text: "O-12 packed" }, { time: "2025-03-05T10:00:00", who: "", text: "O-12 shipped" },
    ]);
  });
  it("leaves a letter, a table and a program's lines alone", () => {
    expect(notedText(rows(9, (at) => `2025-03-03 08:1${at}:10 - ${at % 3 ? "INFO" : "WARN"}: order O-${at} packed`))).toBeNull();
    expect(notedText(["Dear all,", "the meeting is on 03.03.2025.", "Best regards", "Ann"])).toBeNull();
    expect(notedText(["Order,Step,Date", ...rows(9, (at) => `O-${at},Packed,2025-03-0${at + 1}`)])).toBeNull();
  });
});

describe("a Word document", () => {
  const cell = (value: string, span = "") => `<w:tc><w:tcPr>${span}</w:tcPr><w:p><w:r><w:t xml:space="preserve">${value}</w:t></w:r></w:p></w:tc>`;
  const table = (lines: readonly (readonly string[])[]) => `<w:tbl>${lines.map((line) => `<w:tr>${line.map((value) => cell(value)).join("")}</w:tr>`).join("")}</w:tbl>`;
  it("gives its tables, named by the line over them", () => {
    const { sheets, lines } = documentParts(`<w:p><w:r><w:t>Orders &amp; returns:</w:t></w:r></w:p>${table([["Order", "Step", "Date"], ["O-1", "Packed", "03.03.2025"]])}<w:p><w:r><w:t>Kept </w:t></w:r><w:r><w:t>by Ann</w:t></w:r></w:p>`);
    expect(sheets).toMatchObject([{ name: "Orders & returns", rows: [["Order", "Step", "Date"], ["O-1", "Packed", "03.03.2025"]] }]);
    expect(lines).toEqual(["Orders & returns:", "Kept by Ann"]);
  });
  it("says what to do with a document that cannot be read", async () => {
    await expect((async () => openableLogFile(text("report.pdf", ["%PDF-1.7"])))()).rejects.toThrow(/this PDF is damaged/);
  });
});

describe("more of what people keep by hand", () => {
  it("dates the days of a month by the sheet they are on", () => {
    const list = (month: string) => ({ name: month, hidden: false, rows: [["Day", "Order", "Step"], ...rows(6, (at) => [String(at + 1), `O-${at % 3}`, month === "March 2025" ? "Received" : "Shipped"])] });
    expect(sheetsTable([list("March 2025"), list("April 2025")]).csv.split(/\r?\n/).slice(0, 2)).toEqual(["Day,Order,Step", "2025-03-01,O-0,Received"]);
    expect(sheetsTable([list("March 2025"), list("April 2025")]).csv).toContain("2025-04-06,O-2,Shipped");
    expect(monthDays(["Day", "Order"], [{ title: "Berlin", rows: [["1", "a"], ["2", "b"], ["3", "c"]] }])).toBeNull();
    expect(monthDays(["Day", "Order"], [{ title: "May", rows: [["1", "a"], ["2", "b"], ["33", "c"]] }])).toBeNull();
  });
  it("leaves out the tick beside a date", async () => {
    expect(["✓ 12/03/2025", "12.03.2025 done", "x", "[x] 12.03.", "12 kg"].map(withoutTick)).toEqual(["12/03/2025", "12.03.2025", "", "12.03.", "12 kg"]);
    const made = (await run(fileWithHandTimes, text("ticks.csv", ["Order,Received,Packed", ...rows(8, (at) => `O-${at},✓ 1${at}/03/2025,${at % 4 ? `✓ 2${at}/03/2025` : "x"}`)])))!, table = await cellsOf(made);
    expect(table.slice(1, 3)).toEqual([["O-0", "10/03/2025", ""], ["O-1", "11/03/2025", "21/03/2025"]]);
    expect(handTimesText(made)).toMatch(/tick/i);
  });
  it("reads a list for each step, side by side", async () => {
    const made = (await run(fileWithStepsDown, text("board.csv", ["Received,Packed,Shipped", ...rows(6, (at) => [0, 1, 2].map((step) => at + step < 7 ? `O-${100 + (at + step) % 6} (${two(at + 1 + step)}.03.2025)` : "").join(","))])))!, table = await cellsOf(made);
    expect(table[0]).toEqual(["Case ID", "Step", "Date"]);
    expect(table[1]).toEqual(["O-100", "Received", "01.03.2025"]);
    expect(stepsAcrossText(made)).toContain("a list for each of its 3 steps");
  });
  it("unites two people's lists of the same orders under their own words", () => {
    const sales = [["Order", "Step", "Date"], ...rows(9, (at) => [`O-${100 + at}`, "Received", `2025-03-0${at + 1}`])], stock = [["Order no.", "What", "When"], ...rows(9, (at) => [`O-${100 + at}`, at % 2 ? "Packed" : "Shipped", `2025-03-1${at}`])];
    const table = sheetsTable([{ name: "Sales", hidden: false, rows: sales }, { name: "Stock", hidden: false, rows: stock }]);
    expect(table.csv.trim().split(/\r?\n/)).toHaveLength(19);
    // Other orders altogether are another list.
    const other = sheetsTable([{ name: "Sales", hidden: false, rows: sales }, { name: "Stock", hidden: false, rows: stock.map((row, at) => at ? [`X-${at}`, ...row.slice(1)] : row) }]);
    expect(other.csv.trim().split(/\r?\n/)).toHaveLength(10);
  });
});

describe("how the cases of two groups end", () => {
  const DAY = 86_400, names = ["Received", "Checked", "Approved", "Declined"];
  const trace = (id: string, steps: readonly number[], start: number): Trace => ({ case_id: id, events: steps.map((activity, at) => ({ activity, timestamp: new Date((start + at * DAY) * 1000).toISOString() })) }) as unknown as Trace;
  // Of the first group 30% of the cases that are over are declined, of the second 10%; as many of both still run.
  const made = (open: readonly [number, number]) => {
    const traces: Trace[] = [], sides: number[] = [], running: number[] = [];
    for (const side of [0, 1]) for (let at = 0; at < 400; at++) { const still = at % 100 < open[side]; traces.push(trace(`${side}-${at}`, still ? [0, 1] : [0, 1, (at * 7) % 10 < (side ? 1 : 3) ? 3 : 2], at * DAY)); sides.push(side + 1); running.push(still ? RUNNING : 0); }
    return wholly(compareSlices(wholly(logCasesSlices(traces, names)).table, Uint8Array.from(sides), calendarSeconds, [], null, null, [], Uint8Array.from(running)))!;
  };
  const said = (compared: ReturnType<typeof made>) => comparisonSentences(compared, [{ short: "Broker", words: "cases from brokers" }, { short: "Others", words: "the other cases" }], { duration: longDuration, share: (part, whole) => `${Math.round(100 * part / whole)}%` })
    .map((line) => line.map((run: ComparisonText) => typeof run === "string" ? run : run.b).join(""));
  it("counts those that are over, and says it once", () => {
    const compared = made([20, 20]), lines = said(compared);
    expect(compared.ends).toMatchObject({ over: [320, 320], running: [80, 80], early: false });
    expect(lines.filter((line) => line.includes("“Declined”"))).toEqual(["30% of those that are over end with “Declined”, 10% of the other cases."]);
    expect(comparisonTables(compared, [{ short: "Broker", words: "" }, { short: "Others", words: "" }]).find(({ name }) => name === "How they end")!.rows).toHaveLength(3);
  });
  it("leaves it open where more of one group still run", () => {
    const compared = made([45, 5]);
    expect(compared.ends.early).toBe(true);
    expect(said(compared).join(" ")).not.toContain("end with");
  });
});

describe("printed reports and lists of codes", () => {
  const steps = ["Received", "Checked in", "Shipped"], entries = rows(30, (at) => [`O-${100 + Math.floor(at / 3)}`, steps[at % 3], `${two(at % 28 + 1)}/03/2025 1${at % 10}:15`, String(at * 7), at % 4 ? "Ann" : ""]);
  const line = ([order, step, date, qty, by]: readonly string[]) => `${order.padEnd(9)}${step.padEnd(14)}${date.padEnd(18)}${qty.padStart(5)}  ${by}`, names = line(["Order no.", "Step", "Date", "Qty", "Name"]).replace("Order no.", "Order    ");
  const page = (number: number) => ["ACME Logistics Ltd          Order history", `Printed 14/06/2025 09:12           Page ${number} of 3`, "", names, "-".repeat(60)];
  it("cuts the columns of a printed list where blanks keep them apart, on every page", async () => {
    const report = [0, 1, 2].flatMap((at) => [...page(at + 1), ...entries.slice(at * 10, at * 10 + 10).map(line), ""]), table = blankTable(report.join("\n"))!;
    expect(table.names).toEqual(["Order", "Step", "Date", "Qty", "Name"]);
    expect(report.map(table.row).filter(Boolean)).toHaveLength(30);
    const read = await cellsOf(await openableLogFile(text("history.prn", report)));
    expect(read).toHaveLength(31);
    expect(read[2]).toEqual(["O-100", "Checked in", "02/03/2025 11:15", "7", "Ann"]);
  });
  it("reads what is copied out of a PDF, pasted too", async () => {
    const copied = ["Order history", "Printed 14/06/2025 Page 1 of 1", ...entries.map(([order, step, date]) => `${order} ${step} ${date} Ann`)], pasted = pastedLogFile(copied.join("\n"))!;
    expect(pasted.name).toBe("Pasted text.txt");
    expect((await cellsOf(await openableLogFile(pasted))).slice(0, 3)).toEqual([["Case ID", "Step", "Date", "Further"], ["O-100", "Received", "01/03/2025 10:15", "Ann"], ["O-100", "Checked in", "02/03/2025 11:15", "Ann"]]);
    expect(pastedLogFile("Dear Ann,\nthe meeting is on 03/03/2025 at 10:00, in room 4.\nBest regards")).toBeNull();
  });
  it("leaves a letter alone", () => {
    expect(blankTable(["Dear customer,", "", "your order O-12   was sent on 03/03/2025.", ...rows(12, () => "It will come with the usual   carrier, in   three days.")].join("\n"))).toBeNull();
  });
  it("names the steps by the sheet that says what their codes mean", () => {
    const log = [["Order", "Code", "Date"], ...rows(30, (at) => [`O-${100 + Math.floor(at / 3)}`, `S${10 + 10 * (at % 3)}`, `2025-03-${two(at % 28 + 1)}`])], codes = [["Code", "Meaning"], ...steps.map((step, at) => [`S${10 + 10 * at}`, step])];
    const table = sheetsTable([{ name: "Log", hidden: false, rows: log }, { name: "Codes", hidden: false, rows: codes }]), read = csvRecords(table.csv, false, Infinity).map((record) => [...csvHeaderNames(record, ",")]);
    expect(read[0]).toEqual(["Order", "Code", "Date", "Meaning"]);
    expect(ownColumnRoles(read[0], read.slice(1), table.own!)).toMatchObject({ caseColumn: "Order", activityColumn: "Meaning", timestampColumn: "Date" });
  });
});
