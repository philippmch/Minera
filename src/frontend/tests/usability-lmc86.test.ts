import { describe, expect, it } from "vitest";
import { csvHeaderNames, csvRecords, isDelimitedTextName } from "../src/app-logic";
import { attributeBreakdowns, durationStandOuts } from "../src/attribute-breakdown";
import { guessCsvRoles } from "../src/csv-column-guess";
import { mendedNote, mendedTable, MendedTable, mendedText, orMended, tableFaults, tooManyValuesMessage } from "../src/csv-mended";
import { outOfView } from "../src/graph-viewport";
import { openableLogFile } from "../src/opened-log-file";
import { wholly } from "../src/slices";
import { readDump } from "../src/sql-dump";
import { databaseSheets } from "../src/sqlite-tables";
import { outOfViewWords } from "../src/components/ProcessMap";
import type { Trace } from "../src/types";

// Round LM-C86: tables written without care for what their texts hold, columns guessed on a table sorted by time, text
// tables that did not open, and a map that says what lies outside its view.

const HEADER = "Ticket ID,Status,Comment,Changed at,Agent,Priority";
const STATUSES = ["Created", "Assigned", "Resolved"], AGENTS = ["Priya Nair", "Sam Doyle"], PRIORITIES = ["Low", "High", "Medium"];
const row = (at: number, comment: string) => `T${100 + Math.floor(at / 3)},${STATUSES[at % 3]},${comment},2025-03-${String(1 + at % 28).padStart(2, "0")} 08:${String(at % 60).padStart(2, "0")},${AGENTS[at % 2]},${PRIORITIES[Math.floor(at / 3) % 3]}`;
const table = (comment: (at: number) => string, rows = 60, end = "") => `${[HEADER, ...Array.from({ length: rows }, (_, at) => row(at, comment(at)))].join(`${end}\n`)}\n`;
const mended = async (text: string, name = "log.csv") => {
  const file = new File([text], name), faults = tableFaults(name, text, false), out = faults && await mendedTable(file, faults);
  if (!out) return null;
  const written = await out.text(), delimiter = written.includes("\t") ? "\t" : ",";
  return { cells: csvRecords(written, false, Infinity).map((record) => csvHeaderNames(record, delimiter)), note: mendedNote(out) };
};

describe("LM-C86: tables put together again", () => {
  it("reads separators inside a text without quotes as part of it", async () => {
    const texts: Record<number, string> = { 0: "Müller, GmbH asked", 7: "called, no answer, left word", 20: "red,green" };
    const { cells, note } = (await mended(table((at) => texts[at] ?? "ok")))!;
    expect(new Set(cells.map((line) => line.length))).toEqual(new Set([6]));
    expect([cells[1][2], cells[8][2], cells[21][2], cells[8][3]]).toEqual(["Müller, GmbH asked", "called, no answer, left word", "red,green", "2025-03-08 08:07"]);
    expect(mendedText(note!)).toBe("3 rows have more values than the table has columns, from a comma without quotes around its text: it was read as part of “Comment”.");
  });
  it("takes away separators at the lines' ends beyond the names", async () => {
    const text = table(() => "ok").split("\n").map((line, at) => at && line ? `${line},` : line).join("\n");
    const { cells, note } = (await mended(text))!;
    expect([cells[1], cells.every((line) => line.length === 6), note]).toEqual([["T100", "Created", "ok", "2025-03-01 08:00", "Priya Nair", "Low"], true, undefined]);
  });
  it("joins the lines of a text that breaks its row, in the middle and at the end", async () => {
    const middle = (await mended(table((at) => at % 13 ? "ok" : "one\ntwo\nthree")))!;
    expect([middle.cells.length, middle.cells[1][2], middle.cells[14][3], middle.note!.lines]).toEqual([61, "one\ntwo\nthree", "2025-03-14 08:13", 5]);
    const last = `Ticket,Status,Changed at,Note\n${Array.from({ length: 20 }, (_, at) => `T${Math.floor(at / 2)},${STATUSES[at % 2]},2025-03-02 08:${at + 10},${at % 6 ? "ok" : "first\nsecond"}`).join("\n")}\nTotal rows: 20\n`;
    const end = (await mended(last))!;
    // The total under the table is no part of the last note.
    expect([end.cells.length, end.cells[1][3], end.cells[20][3], end.cells[21]]).toEqual([22, "first\nsecond", "ok", ["Total rows: 20"]]);
  });
  it("reads quotes written as \\\" and ' and the separators ^ and ~", async () => {
    const escaped = (await mended(table((at) => at % 9 ? "ok" : '"said \\"later, maybe\\" twice"')))!;
    expect([escaped.cells[1][2], new Set(escaped.cells.map((line) => line.length)).size]).toEqual(['said "later, maybe" twice', 1]);
    const single = (await mended(table((at) => at ? "ok" : "don't").split("\n").map((line) => line && line.split(",").map((cell) => `'${cell}'`).join(",")).join("\n")))!;
    expect([single.cells[0][0], single.cells[1]]).toEqual(["Ticket ID", ["T100", "Created", "don't", "2025-03-01 08:00", "Priya Nair", "Low"]]);
    expect((await mended(table(() => "a, b").replace(/,(?! )/g, "^"), "log.txt"))!.cells[1]).toEqual(["T100", "Created", "a, b", "2025-03-01 08:00", "Priya Nair", "Low"]);
  });
  it("leaves tables alone that are well written, or shorter at the end", () => {
    expect(tableFaults("log.csv", table((at) => at % 5 ? "ok" : '"one, two\nthree ""four"""'), false)).toBeNull();
    expect(tableFaults("log.csv", table((at) => at % 5 ? "" : '"C:\\temp\\"'), false)).toBeNull();
    expect(tableFaults("log.csv", `${table(() => "ok")}\nTotal rows: 60\n`, false)).toBeNull();
  });
  it("mends a row the server refused further down, and says a refusal in words", async () => {
    const text = table((at) => at === 50 ? "late, again" : "ok");
    expect(csvHeaderNames(csvRecords(await (await mendedTable(new File([text], "log.csv")))!.text(), false, 99)[51], ",")[2]).toBe("late, again");
    const refusal = new Error("CSV line 52 has 7 fields, but rows of this file have at most 6 fields, as many as the header"), other = new Error("busy"), file = new File([text], "log.csv");
    await expect(orMended(Promise.reject(refusal), file, () => true)).rejects.toBeInstanceOf(MendedTable);
    await expect(orMended(Promise.reject(refusal), file, () => false)).rejects.toBe(refusal);
    await expect(orMended(Promise.reject(other), file, () => true)).rejects.toBe(other);
    await expect(orMended(Promise.resolve(3), file, () => true)).resolves.toBe(3);
    expect(tooManyValuesMessage("CSV line 18 has 7 fields, but rows of this file have at most 6 fields, as many as the header; pandas.read_csv refuses the file: Error tokenizing data.", ";"))
      .toBe("line 18 has 7 values, but the table has 6 columns. Probably a semicolon stands inside a text that has no quotes around it. Export the table again with its texts in quotes, or as an Excel file.");
    expect(tooManyValuesMessage("XML is not well-formed", ",")).toBe("XML is not well-formed");
  });
});

describe("LM-C86: opening", () => {
  it("treats a .txt table as the table it is, so its columns can be chosen", () => {
    expect(["log.txt", "LOG.TXT", "log.csv", "log.tsv", "log.xes"].map(isDelimitedTextName)).toEqual([true, true, true, true, false]);
  });
  it("does not take a few values met in a row by chance for the case", () => {
    const names = ["Date", "Path", "What happened", "Who", "Priority", "Reference"], steps = ["Ticket created", "Assigned", "Resolved", "Closed"];
    // Forty tickets worked on side by side, sorted by time; every third row has the priority of the one above.
    const rows = Array.from({ length: 160 }, (_, at) => {
      const ticket = at % 40, day = 1 + Math.floor(at / 6);
      return [`2025-03-${String(day).padStart(2, "0")} ${String(8 + at % 6).padStart(2, "0")}:00`, ["IT > Laptop", "HR > Leave", "IT > Email"][ticket % 3], steps[Math.floor(at / 40)], AGENTS[at % 2], ["Low", "Low", "High", "High", "High", "Low"][ticket % 6], `INC${ticket}`];
    });
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "Reference", activityColumn: "What happened", timestampColumn: "Date", resourceColumn: "Who" });
  });
  it("shows a dump's statuses by name where their table names no key", () => {
    const changes = Array.from({ length: 30 }, (_, at) => `(${at + 1},${1 + Math.floor(at / 3)},${1 + at % 3},'2025-01-${10 + at % 3} 10:00:00')`).join(",");
    const dump = wholly(readDump(`CREATE TABLE status_changes (id int NOT NULL, order_id int, status_id int, changed_at datetime, PRIMARY KEY (id));\nCREATE TABLE statuses (id int, name varchar(30));\nINSERT INTO statuses VALUES (1,'Placed'),(2,'Paid'),(3,'Shipped');\nINSERT INTO status_changes VALUES ${changes};\n`));
    const [names, first, second] = wholly(databaseSheets(dump))!.sheets.find(({ name }) => name === "status_changes")!.rows;
    expect([names, first[2], second[2]]).toEqual([["id", "order_id", "status", "changed_at"], "Placed", "Paid"]);
  });
  it("takes a number that comes back for the step before the row's own number", () => {
    const rows = Array.from({ length: 30 }, (_, at) => [`${at + 1}`, `${1 + Math.floor(at / 3)}`, `${1 + at % 3}`, `2025-01-${10 + at % 3} 10:00:00`]);
    expect(guessCsvRoles(["id", "order_id", "status_id", "changed_at"], rows)).toMatchObject({ caseColumn: "order_id", activityColumn: "status_id" });
  });
  it("says of a Git history that it holds no cases", async () => {
    const text = `commit ${"19a4a71c".repeat(5)}\nAuthor: A B <a@b.c>\nDate:   Mon Dec 22 12:30:18 2025 +0000\n\n    Fix, again\n`;
    await expect(openableLogFile(new File([text], "history.txt"))).rejects.toThrow(/^this is a Git history: a list of commits/);
  });
});

describe("LM-C86: views", () => {
  it("says what of the map lies outside the view", () => {
    const boxes = [{ x: 50, y: 10, w: 20, h: 10 }, { x: 50, y: 90, w: 20, h: 10 }, { x: 50, y: 190, w: 20, h: 10 }];
    expect(outOfView({ x: 0, y: 0, w: 100, h: 100 }, { left: 0, top: 0, width: 200, height: 200 }, boxes)).toEqual([boxes[2]]);
    // The band above and below a wide view is seen, too.
    expect(outOfView({ x: 0, y: 0, w: 100, h: 100 }, { left: 0, top: 0, width: 200, height: 600 }, boxes)).toEqual([]);
    expect([outOfViewWords(7, 12, ["END"]), outOfViewWords(0, 12, ["END"]), outOfViewWords(12, 12, ["START", "END"]), outOfViewWords(1, 12, []), outOfViewWords(0, 12, [])])
      .toEqual(["7 of 12 activities and the end are out of view.", "The end is out of view.", "All activities, the start and the end are out of view.", "1 of 12 activities is out of view.", null]);
  });
  it("names the ends of a number whose high values go with longer cases, and leaves room for the other columns", () => {
    const amounts = ["2000", "5000", "12000", "30000", "180000"], branches = ["Leeds", "York", "Hull"];
    const traces = Array.from({ length: 600 }, (_, at) => {
      const amount = at % 5, branch = branches[Math.floor(at / 5) % 3], hours = 20 + amount * 24 + (branch === "Hull" ? 30 : 0) + at % 7, start = Date.UTC(2025, 0, 1 + at % 200);
      return { case_id: `L${at}`, attributes: { "Loan amount": amounts[amount], Branch: branch }, events: [{ activity: 0, timestamp: new Date(start).toISOString(), attributes: {} }, { activity: 1, timestamp: new Date(start + hours * 3600_000).toISOString(), attributes: {} }] };
    }) as unknown as Trace[];
    const found = durationStandOuts(traces, attributeBreakdowns(traces), ["Apply", "Pay"]);
    // Round LM-C190: both ends on one line, with the amounts between them.
    expect(found.map((item) => [item.key, item.value, item.median > item.othersMedian, item.numbers?.map(({ label }) => label)])).toEqual([["Loan amount", "180000", true, ["2000", "5000", "12000", "30000"]], ["Branch", "Hull", true, undefined]]);
  });
});
