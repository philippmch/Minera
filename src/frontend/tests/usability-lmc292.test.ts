import { describe, expect, it } from "vitest";
import type { Report } from "../src/report";
import { COVER_NAME, xlsxBlob, type SheetTable } from "../src/sheet-export";
import { figuresCover, SHEET_WORDS, sheetWords } from "../src/workbook-cover";
import { workbookParts, workbookSheets, partText, xlsxTable } from "../src/xlsx-table";

const sources = import.meta.glob<string>(["../src/*.ts", "!../src/original-*.ts", "!../src/ocel*.ts"], { eager: true, query: "?raw", import: "default" });

const report: Report = {
  title: "Approvals: process report", notes: "For Monday.\nWaits first.\n\nThen the rest & <all>",
  about: [[{ b: "approvals.csv" }, " · January to June 2025"], ["A part of the log: 12 of 40 cases, Amount_eur of 1,000 or more."]],
  sections: [{ id: "summary", title: "In short", blocks: [
    { kind: "figures", items: [{ value: "12", label: "cases" }, { value: "2.5 days", label: "typical case duration" }] },
    { kind: "list", items: [["Cases wait ", { b: "3 days" }, " for “CFO”."]] },
  ] }],
};
const tables: SheetTable[] = [
  { name: "Waits", about: "Where the time goes", columns: [{ header: "From" }, { header: "Median (hours)", kind: "hours" }], rows: [["A", 5], ["B", 7]] },
  { name: "Bob's “About”: a/b", columns: [{ header: "x" }, { header: "Beyond chance" }], rows: [["1", "yes"]] },
  { name: "About", columns: [{ header: "x" }], rows: [] },
];
const written = async (cover = figuresCover(report, tables, null)) => await xlsxBlob(tables, { cover });

describe("round LM-C292: a workbook that is sent on says what it is", () => {
  it("begins with the log, what is left out of it, the notes, the findings and a list of its sheets", async () => {
    const [first, ...others] = await workbookSheets(await (await written()).arrayBuffer());
    expect(first.name).toBe(COVER_NAME);
    expect(first.rows.filter((row) => row.some(Boolean))).toEqual([
      ["Approvals: process report"],
      ["Log", "approvals.csv · January to June 2025"], ["", "A part of the log: 12 of 40 cases, Amount of 1,000 EUR or more."],
      ["Notes", "For Monday.\nWaits first."], ["", "Then the rest & <all>"],
      ["In short", "12 cases, 2.5 days typical case duration."], ["", "Cases wait 3 days for “CFO”."],
      ["How to read it", "Durations are in hours: 24 are a day, 168 a week."], ["", "Median and typical both mean the one in the middle: half are below it, half above."], ["", "“Beyond chance” is yes where a difference is larger than luck alone would make it."],
      ["Sheet", "What it holds", "Rows"], ["Waits", "Where the time goes", "2"], ["Bob's “About”  a b", "", "1"], ["About 2", "", "0"],
    ]);
    expect(others.map(({ name }) => name)).toEqual(["Waits", "Bob's “About”  a b", "About 2"]);
    expect(others[0].rows).toEqual([["From", "Median (hours)"], ["A", "5"], ["B", "7"]]);
  });

  it("links each sheet, prints every table on the page's width with its headings, and is not there unasked", async () => {
    const file = await written(), parts = await workbookParts(file), text = async (name: string) => await partText(file, parts.get(name)!);
    expect(await text("xl/worksheets/sheet1.xml")).toContain(`location="'Bob''s “About”  a b'!A1"`);
    const book = await text("xl/workbook.xml");
    expect(book).toContain(`<definedName name="_xlnm.Print_Titles" localSheetId="1">'Waits'!$1:$1</definedName>`);
    expect(await text("xl/worksheets/sheet2.xml")).toMatch(/<worksheet[^>]*><sheetPr><pageSetUpPr fitToPage="1"\/><\/sheetPr>.*<pageSetup [^>]*orientation="landscape"[^>]*fitToHeight="0"\/>/);
    const bare = await xlsxBlob(tables.slice(0, 1)), own = await workbookSheets(await bare.arrayBuffer());
    expect(own.map(({ name }) => name)).toEqual(["Waits"]);
    expect(await partText(bare, (await workbookParts(bare)).get("xl/workbook.xml")!)).toContain(`localSheetId="0">'Waits'!$1:$1`);
  });

  it("says which hours count where a table counts working hours", () => {
    const lines = (headers: string[], hours: string | null) => figuresCover({ ...report, notes: "" }, [{ name: "Waits", columns: headers.map((header) => ({ header })), rows: [] }], hours).rows;
    expect(lines(["Median (working hours)"], "Mon-Fri 09:00-17:00").at(-1)!.lines[0]).toBe("Durations are in hours. Where a heading says “working hours” only those count (Mon-Fri 09:00-17:00); otherwise 24 hours are a day.");
    expect(lines(["Times"], null).at(-1)).toEqual({ head: "How to read it", lines: [] });
    expect(lines(["Times"], null)[1]).toEqual({ head: "Notes", lines: [] });
  });

  it("opens again as its cases alone, without the sheets that count them", async () => {
    const cases: SheetTable = { name: "Cases", columns: ["Case", "First step", "Started", "Ended", "Trade"].map((header) => ({ header })), rows: Array.from({ length: 40 }, (_, i) => [`R-${i}`, "Logged", `2025-03-${10 + i % 20} 09:00:00`, `2025-04-${10 + i % 20} 09:00:00`, ["Roof", "Damp"][i % 2]]) };
    const trades: SheetTable = { name: "Kinds of cases", columns: ["Trade", "Typical (hours)", "Share"].map((header) => ({ header })), rows: [["Roof", 5, 50], ["Damp", 7, 50]] };
    const names = async (cover: boolean) => (await xlsxTable(await (await xlsxBlob([cases, trades], cover ? { cover: figuresCover(report, [cases, trades], null) } : {})).arrayBuffer())).csv.split("\n")[0].trim();
    expect(await names(false)).toContain("Typical (hours)");
    expect(await names(true)).toBe("Case,First step,Started,Ended,Trade");
  });

  it("has a line for every sheet the app names, and for others their headings", () => {
    expect(sheetWords({ name: "Work per week", columns: [] })).toBe("How many events there were and how many cases were in progress in each week");
    expect(sheetWords({ name: "Against budget", columns: ["a", "b", "c", "d", "e", "f", "g"].map((header) => ({ header })) })).toBe("a, b, c, d, e and 2 more");
    const named = Object.values(sources).flatMap((text) => [...text.matchAll(/\bname: "([A-Z][^"]+)",\s+columns: \[\{ header/g)].map(([, name]) => name));
    expect(named.length).toBeGreaterThan(40);
    expect(named.filter((name) => !Object.hasOwn(SHEET_WORDS, name))).toEqual([]);
  });
});
