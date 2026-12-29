// Round LM-C293: every workbook the app writes says which log it is of and what the filters leave out; dates without times are dates
import { describe, expect, it } from "vitest";
import { perCaseKeySlices } from "../src/case-table";
import { reportDocx } from "../src/report-docx";
import { reportSlides } from "../src/report-pptx";
import type { Report, ReportBlock } from "../src/report";
import { countsInDays, sheetInDays } from "../src/sheet-days";
import { COVER_NAME, tableTsv, xlsxBlob, type SheetTable } from "../src/sheet-export";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";
import { sheetWords, tableCoverSlices } from "../src/workbook-cover";
import { partText, workbookParts, workbookSheets, xlsxTable } from "../src/xlsx-table";

const traces: Trace[] = Array.from({ length: 12 }, (_, index) => ({
  case_id: `R-${index}`, attributes: {},
  events: [0, 1].map((step) => ({ activity: step, resource: "Ann", timestamp: new Date(Date.UTC(2025, 0, 6 + index + step, 9)).toISOString(), attributes: { Branch: index % 2 ? "South" : "North", Note: `n${step}` } })),
}) as unknown as Trace);
const data = { dataset: "repairs.xlsx.csv", trace_count: 12, event_count: 24, activities: [{ name: "Logged" }, { name: "Closed" }], traces } as unknown as MineraExport;
const working = { on: true, text: "Mon-Fri 09:00-17:00" };
const waits: SheetTable = { name: "Waits", columns: [{ header: "From" }, { header: "Median (working hours)", kind: "hours" }], rows: [["Logged", 5]] };
const cover = (tables: readonly SheetTable[], filters: string[] = ["cases where Branch is “South”"], shows?: string) => wholly(tableCoverSlices(tables, "repairs (filtered) - waits", { data, filters, allCases: filters.length ? 40 : null }, traces, working, shows));
const day = (text: string) => ({ date: Date.parse(`${text}Z`) });

describe("round LM-C293: a workbook of one table says what it is of", () => {
  it("behind the table: the log, its time frame, what the filters leave out, how to read the hours", async () => {
    const page = cover([waits], undefined, "Süd beside Nord."), [first, second, ...more] = await workbookSheets(await (await xlsxBlob([{ ...waits, about: sheetWords(waits) }], { cover: page })).arrayBuffer());
    expect(more).toEqual([]);
    expect([first.name, second.name]).toEqual(["Waits", COVER_NAME]);
    expect(first.rows).toEqual([["From", "Median (working hours)"], ["Logged", "5"]]);
    const rows = second.rows.filter((row) => row.some(Boolean));
    expect(rows[0]).toEqual(["repairs (filtered) - waits"]);
    expect(rows[1][1]).toMatch(/^repairs\.xlsx · 6 to 18 January 2025 · written on |^repairs\.xlsx · 6 January 2025 to 18 January 2025 · written on /);
    expect(rows[2]).toEqual(["", "A part of the log: 12 of 40 cases, those where Branch is “South”."]);
    expect(rows[3]).toEqual(["Shows", "Süd beside Nord."]);
    expect(rows[4][1]).toContain("only those count (Mon-Fri 09:00-17:00)");
    expect(rows.at(-1)).toEqual(["Waits", "Where the time goes: how long cases wait between two steps, the most time in all first", "1"]);
  });
  it("names no filter where there is none, and comes first where the sheets are many", async () => {
    expect(cover([waits], []).rows[0].lines).toHaveLength(1);
    expect(cover([waits]).last).toBe(true);
    const many = ["A", "B", "C", "D"].map((name) => ({ ...waits, name })), file = await xlsxBlob(many, { cover: cover(many) });
    expect((await workbookSheets(await file.arrayBuffer())).map(({ name }) => name)).toEqual([COVER_NAME, "A", "B", "C", "D"]);
  });
  it("links its sheets and repeats the headings of the right one when printed", async () => {
    const file = await xlsxBlob([waits], { cover: cover([waits]) }), parts = await workbookParts(file), text = async (name: string) => await partText(file, parts.get(name)!);
    expect(await text("xl/workbook.xml")).toContain(`localSheetId="0">'Waits'!$1:$1`);
    expect(await text("xl/worksheets/sheet2.xml")).toContain(`location="'Waits'!A1"`);
  });
  it("opens again as the log it holds, whatever its sheet is called", async () => {
    const log: SheetTable = { name: "Event log", columns: ["Case ID", "Activity", "Timestamp"].map((header) => ({ header })), rows: Array.from({ length: 30 }, (_, i) => [`R-${i >> 1}`, i % 2 ? "Closed" : "Logged", `2025-03-${10 + i % 20} 09:00:00`]) };
    const table = await xlsxTable(await xlsxBlob([log], { cover: cover([log]) }));
    expect(table.opened).toEqual(["Event log"]);
    expect(table.others).toEqual([]);
    expect(table.rows).toBe(30);
  });
});

describe("round LM-C293: dates without a time of day", () => {
  const table = (rows: SheetTable["rows"]): SheetTable => ({ name: "Cases", columns: [{ header: "Case" }, { header: "Started", kind: "date" }], rows });
  const styles = async (rows: SheetTable["rows"]) => { const file = await xlsxBlob([table(rows)]), parts = await workbookParts(file); return [...(await partText(file, parts.get("xl/worksheets/sheet1.xml")!)).matchAll(/r="B[2-9]" s="(\d+)"/g)].map(([, style]) => style); };
  it("are written as dates, and with their time as soon as one of the column has one", async () => {
    expect(await styles([["a", day("2025-09-01")], ["b", Date.parse("2025-09-02Z")]])).toEqual(["10", "10"]);
    expect(await styles([["a", day("2025-09-01")], ["b", day("2025-09-02T08:30")]])).toEqual(["5", "5"]);
    const file = await xlsxBlob([table([["a", day("2025-09-01")]])]), parts = await workbookParts(file);
    expect(await partText(file, parts.get("xl/styles.xml")!)).toMatch(/numFmtId="166" formatCode="yyyy-mm-dd"/);
  });
  it("and copied the same way", () => {
    expect(tableTsv(table([["a", day("2025-09-01")], ["b", null]]), "en")).toBe("Case\tStarted\r\na\t2025-09-01\r\nb\t\r\n");
    expect(tableTsv(table([["a", day("2025-09-01")], ["b", day("2025-09-02T08:30")]]), "en")).toBe("Case\tStarted\r\na\t2025-09-01 00:00:00\r\nb\t2025-09-02 08:30:00\r\n");
    const late = [...Array.from({ length: 250 }, (_, i) => [`c${i}`, day("2025-09-01")]), ["z", day("2025-09-02T08:30")]];
    expect(tableTsv(table(late), "en").trim().split("\r\n").at(-1)).toBe("z\t2025-09-02 08:30:00");
    expect(tableTsv(table([]), "en")).toBe("Case\tStarted\r\n");
  });
});

it("round LM-C293: which columns are the same on every step of a case", () => {
  expect([...wholly(perCaseKeySlices(traces))]).toEqual(["Branch"]);
});

describe("round LM-C293: durations of weeks are in days", () => {
  const cases = (days: number, hour = 9): Trace[] => Array.from({ length: 9 }, (_, i) => ({ case_id: `C${i}`, attributes: {}, events: [0, days * 24].map((after, step) => ({ activity: step, timestamp: new Date(Date.UTC(2025, 0, 6 + i, hour + after, hour ? i * 5 : 0)).toISOString(), attributes: {} })) }) as unknown as Trace);
  it("where a case typically takes two weeks, or the log knows dates alone", () => {
    expect([20, 14, 13, 1].map((days) => wholly(countsInDays(cases(days))))).toEqual([true, true, false, false]);
    expect(wholly(countsInDays(cases(1, 0)))).toBe(true);
    expect(wholly(countsInDays([]))).toBe(false);
  });
  it("in every column that names hours, but for the hours somebody worked and working hours", () => {
    const table: SheetTable = { name: "Waits", columns: [{ header: "From" }, { header: "Median (hours)", kind: "hours" }, { header: "Hours from A to B", kind: "hours" }, { header: "Booked (hours)", kind: "hours", worked: true }, { header: "Median (working hours)", kind: "hours" }, { header: "Times", kind: "count" }], rows: [["Logged (hours)", 48, 12, 8, 8, 24], ["Closed", null, "–", 1, 1, 1]] };
    const found = sheetInDays(table);
    expect(found.columns.map(({ header }) => header)).toEqual(["From", "Median (days)", "Days from A to B", "Booked (hours)", "Median (working hours)", "Times"]);
    expect([...found.rows]).toEqual([["Logged (hours)", 2, 0.5, 8, 8, 24], ["Closed", null, "–", 1, 1, 1]]);
    expect([...found.rows]).toHaveLength(2);
    const untouched: SheetTable = { ...table, columns: table.columns.filter(({ header }) => !/\(hours|^Hours/.test(header)) };
    expect(sheetInDays(untouched)).toBe(untouched);
  });
  it("in the rows of a sheet whose rows have units of their own, and by the name of a sheet", () => {
    const comparison: SheetTable = { name: "Comparison", lines: ["count", "hours", "hours"], columns: [{ header: "" }, { header: "South", kind: "number" }], rows: [["Cases", 48], ["Typical duration (hours)", 48], ["Typical duration (working hours)", 48]] };
    expect([...sheetInDays(comparison).rows]).toEqual([["Cases", 48], ["Typical duration (days)", 2], ["Typical duration (working hours)", 48]]);
    expect(sheetInDays({ name: "Median (hours)", columns: [{ header: "" }, { header: "Jan", kind: "hours" }], rows: [["A", 24]] })).toMatchObject({ name: "Median (days)", columns: [{ header: "" }, { header: "Jan" }] });
    expect(cover([sheetInDays(comparison)]).rows.at(-1)!.lines[0]).toMatch(/^Durations are in days of 24 hours\. Where a heading says “working hours” only those count/);
  });
});

describe("round LM-C293: slides without a stray line", () => {
  const slidesOf = (...blocks: ReportBlock[]) => reportSlides({ title: "T", about: [], notes: "", sections: [{ id: "differences", title: "What cases differ by", blocks }] } as unknown as Report).slides.slice(1);
  const lines = (count: number, name = "Line") => ({ kind: "list" as const, items: Array.from({ length: count }, (_, at) => [`${name} ${at} of it`]) });
  const lead = { kind: "text" as const, text: ["Cases take longer with:"] }, note = { kind: "text" as const, small: true, text: ["They need not be caused by them."] };
  const found = (slide: string, words: RegExp) => slide.match(words)?.length ?? 0;
  it("the note at the end stands a little lower, or takes lines along", () => {
    const before: ReportBlock[][] = [[], [{ kind: "subheading", text: "Below" }], [lead], [{ ...note, text: ["Of all cases."] }], [lead, { ...note, text: ["Of all cases."] }]];
    for (let count = 4; count < 40; count++) for (const first of before) {
      const slides = slidesOf(...first, lines(count), note), last = slides.at(-1)!;
      expect(last).toContain("They need not");
      expect(found(last, /Line \d+ of/g), `${count} lines`).toBeGreaterThan(1);
      expect(slides.join("").match(/Line \d+ of/g)).toHaveLength(count);
      for (const [, y, height] of last.matchAll(/<a:off x="\d+" y="(\d+)"\/><a:ext cx="\d+" cy="(\d+)"\/>/g)) expect((Number(y) + Number(height)) / 12_700).toBeLessThanOrEqual(519);
    }
  });
  it("words stay with the lines they lead on to", () => {
    for (let count = 1; count < 18; count++) for (const more of [1, 2, 3, 6]) {
      const slides = slidesOf(lines(count, "First"), lead, lines(more)), own = slides.find((slide) => slide.includes("Cases take longer"))!;
      expect(found(own, /Line \d+ of/g), `${count} and ${more}`).toBeGreaterThanOrEqual(more <= 3 ? more : 2);
    }
  });
  it("a heading goes on to the next slide with its chart", () => {
    const chart = { kind: "picture", svg: "<svg/>", width: 720, height: 300, alt: "How they ended", charts: [{ type: "bars", stacked: true, percent: true, categories: ["Jan", "Feb"], series: [{ name: "Paid", values: [1, 2] }] }] } as unknown as ReportBlock;
    for (let count = 1; count < 12; count++) {
      const slides = slidesOf(lines(count), { kind: "subheading", text: "By when they started" }, chart);
      expect(slides.findIndex((slide) => slide.includes("By when they started")), `${count} lines`).toBe(slides.findIndex((slide) => slide.includes("c:chart")));
    }
  });
  it("words behind a column of figures keep their distance", () => {
    const [slide] = slidesOf({ kind: "table", columns: [{ header: "Step" }, { header: "Amount", right: true }, { header: "Next" }, { header: "Cases", right: true }], rows: [["A", "€20,470", "B", "3"]] });
    expect([...slide.matchAll(/marR="(\d+)"/g)].slice(0, 4).map(([, room]) => Number(room) / 12_700)).toEqual([10, 22, 10, 10]);
  });
  it("in the Word report too, but not behind the numbers of the lines", async () => {
    const table = { kind: "table" as const, columns: [{ header: "", right: true }, { header: "Path" }, { header: "Amount", right: true }, { header: "Next" }], rows: [["1", "A", "€20,470", "B"]] };
    const file = await reportDocx({ title: "T", about: [], notes: "", sections: [{ id: "variants", title: "Paths", blocks: [table] }] } as unknown as Report, async () => new Uint8Array());
    const cells = (await partText(file, (await workbookParts(file)).get("word/document.xml")!)).match(/<w:tc>.*?<\/w:tc>/g)!;
    expect(cells.map((cell) => cell.includes("<w:tcMar>"))).toEqual([false, false, false, true, false, false, false, true]);
  });
});
