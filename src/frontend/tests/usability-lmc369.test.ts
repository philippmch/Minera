// Round LM-C369: lists that exist only as a PDF open as logs.
import { describe, expect, it } from "vitest";
import { openableLogFile } from "../src/opened-log-file";
import { pdfPages } from "../src/pdf-read";
import { columnCuts, joinedLines, partedAt, pdfSheets, type PdfPage, type PdfRule, type PdfText } from "../src/pdf-tables";
import { combinedLogFile } from "../src/combined-log";
import { logEntries, partsOfOneLog } from "../src/zip-archive";

/** A PDF with the given drawing on each page, its letters in Courier (0.6 of their size wide). */
function pdf(pages: readonly string[], name = "list.pdf"): File {
  const parts: string[] = [], at: number[] = [], kids = pages.map((_, index) => `${4 + index * 2} 0 R`).join(" ");
  const put = (body: string) => { at.push(parts.join("").length); parts.push(`${at.length} 0 obj\n${body}\nendobj\n`); };
  parts.push("%PDF-1.4\n");
  put("<</Type/Catalog/Pages 2 0 R>>");
  put(`<</Type/Pages/Count ${pages.length}/Kids[${kids}]>>`);
  put("<</Type/Font/Subtype/Type1/BaseFont/Courier/Encoding/WinAnsiEncoding>>");
  pages.forEach((drawn, index) => {
    put(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 800 600]/Resources<</Font<</F 3 0 R>>>>/Contents ${5 + index * 2} 0 R>>`);
    put(`<</Length ${drawn.length}>>\nstream\n${drawn}\nendstream`);
  });
  const start = parts.join("").length;
  parts.push(`xref\n0 ${at.length + 1}\n0000000000 65535 f \n${at.map((place) => `${String(place).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<</Size ${at.length + 1}/Root 1 0 R>>\nstartxref\n${start}\n%%EOF\n`);
  return new File([parts.join("")], name, { type: "application/pdf" });
}
const write = (x: number, y: number, text: string, size = 10) => `BT /F ${size} Tf ${x} ${y} Td (${text.replace(/[()\\]/g, "\\$&")}) Tj ET\n`;
const XS = [40, 120, 300, 460], HEADS = ["Claim", "Step", "Time", "Done by"];
const STEPS = ["Claim reported", "Claim checked", "Claim paid"];
const ROWS = Array.from({ length: 24 }, (_, at) => [`C-${100 + Math.floor(at / 3)}`, STEPS[at % 3], `${String(3 + Math.floor(at / 3) + at % 3).padStart(2, "0")}/03/2025 1${at % 10}:05`, at % 3 ? "Ann Lee" : "portal"]);
const rows = (given: readonly (readonly string[])[], top = 520, step = 14) => given.map((row, at) => row.map((cell, column) => cell ? write(XS[column], top - at * step, cell) : "").join("")).join("");

describe("a PDF as a log", () => {
  it("gives the table of several pages once, without the header again and the page numbers", async () => {
    const page = (number: number, given: string[][]) => write(40, 560, "Claims of March") + write(600, 560, `Page ${number} of 3`) + rows([HEADS, ...given]);
    const file = pdf([page(1, ROWS.slice(0, 9)), page(2, ROWS.slice(9, 18)), page(3, ROWS.slice(18))]);
    const { sheets } = pdfSheets(await pdfPages(file));
    expect(sheets).toHaveLength(1);
    expect(sheets[0].rows).toEqual([HEADS, ...ROWS]);
    const opened = await openableLogFile(file);
    expect(opened.name).toBe("list.pdf.csv");
    const lines = (await opened.text()).replace(/^\uFEFF/, "").trim().split(/\r?\n/);
    expect(lines).toHaveLength(25);
    expect(lines[0]).toBe("Claim,Step,Time,Done by");
    expect(lines[1]).toContain("C-100,Claim reported");
  });
  it("puts a cell of several lines together within the lines drawn around it", async () => {
    const line = (x0: number, y0: number, x1: number, y1: number) => `${x0} ${y0} m ${x1} ${y1} l S\n`;
    const heights = [530, 510, 470, 450, 430], places = [30, 110, 290, 450, 600];
    const drawn = heights.map((y) => line(30, y, 600, y)).join("") + places.map((x) => line(x, 430, x, 530)).join("");
    const text = rows([HEADS], 516) + rows([ROWS[0]], 496) + write(120, 484, "by phone") + rows([ROWS[1]], 456) + rows([ROWS[2]], 436);
    const { sheets } = pdfSheets(await pdfPages(pdf([drawn + text])));
    expect(sheets[0].rows).toEqual([HEADS, [ROWS[0][0], "Claim reported by phone", ...ROWS[0].slice(2)], ROWS[1], ROWS[2]]);
  });
  it("opens one under another name, and several as one log", async () => {
    const first = pdf([rows([HEADS, ...ROWS.slice(0, 12)])], "claims_2025-01.pdf"), second = pdf([rows([HEADS, ...ROWS.slice(12)])], "claims_2025-02.pdf");
    expect((await openableLogFile(new File([first], "claims.csv"))).name).toContain("claims.csv.pdf");
    const joined = await combinedLogFile([second, first]);
    expect((await joined.text()).trim().split(/\r?\n/).filter((line) => /C-1\d\d/.test(line))).toHaveLength(24);
  });
  it("says why one cannot be read, and which of several", async () => {
    await expect(openableLogFile(pdf(["0 0 100 100 re f\n"]))).rejects.toThrow("this PDF holds no text Minera can read");
    await expect(openableLogFile(pdf([write(40, 500, "Dear Ms Lee, thank you for your request of last week.") + write(40, 480, "We will come back to you soon.")]))).rejects.toThrow("no table Minera can find");
    await expect(openableLogFile(new File(["%PDF-1.4\nhalf of"], "a.pdf"))).rejects.toThrow("this PDF is damaged");
    await expect(combinedLogFile([pdf([rows([HEADS, ...ROWS])], "a1.pdf"), pdf(["0 0 9 9 re f\n"], "a2.pdf")])).rejects.toThrow("“a2.pdf” cannot be read: this PDF holds no text");
  });
  it("stops when it is no longer wanted", async () => {
    const stop = new AbortController();
    stop.abort();
    await expect(pdfPages(pdf([rows([HEADS, ...ROWS])]), stop.signal)).rejects.toThrow();
  });
  it("counts among the logs of an archive only where nothing else is one", () => {
    const entry = (path: string) => ({ path, name: path, size: 10 });
    expect(logEntries([entry("manual.pdf"), entry("log.csv")]).map((log) => log.name)).toEqual(["log.csv"]);
    expect(logEntries([entry("manual.pdf"), entry("log.json")]).map((log) => log.name)).toEqual(["log.json"]);
    const months = logEntries([entry("2025-01.pdf"), entry("2025-02.pdf")]);
    expect(partsOfOneLog(months)).toBe(true);
  });
});

const text = (x: number, y: number, said: string, more: Partial<PdfText> = {}): PdfText => ({ text: said, x, y, width: said.length * 6, size: 10, ...more });
const page = (texts: PdfText[], rules: PdfRule[] = []): PdfPage => ({ width: 800, height: 600, texts, rules, told: [] });
const laid = (given: readonly (readonly string[])[], xs: readonly number[] = XS, step = 14, top = 60) => given.flatMap((row, at) => row.flatMap((cell, column) => cell ? [text(xs[column], top + at * step, cell, { own: true })] : []));

describe("rows and columns out of places on a page", () => {
  it("keeps a column with few values apart from its neighbour", () => {
    const given = [["Claim", "Step", "Time", "Note"], ...ROWS.map((row, at) => [row[0], row[1], row[2], at === 5 || at === 9 ? "late" : ""])];
    expect(pdfSheets([page(laid(given))]).sheets[0].rows[6]).toEqual([...ROWS[5].slice(0, 3), "late"]);
  });
  it("parts a piece the browser wrote over two columns where the second begins", () => {
    const parts = partedAt([text(40, 100, "reported 02.01.2025")], [{ x: 40, y: 100 }, { x: 94, y: 100 }]);
    expect(parts.map((part) => [part.text.trim(), part.x])).toEqual([["reported", 40], ["02.01.2025", 94]]);
  });
  it("cuts where pieces stand on both sides in one line", () => {
    const lines = ROWS.map((row, at) => ({ y: at * 14, size: 10, pieces: row.map((cell, column) => text(XS[column], at * 14, cell)) }));
    const cuts = columnCuts(lines);
    expect(cuts).toHaveLength(3);
    cuts.forEach((cut, index) => { expect(cut).toBeGreaterThan(XS[index]); expect(cut).toBeLessThan(XS[index + 1]); });
  });
  it("sets the columns of a sheet wider than the paper beside the others, each row by its height", () => {
    const given = ROWS.map((row, at) => [...row, at % 3 ? "App" : "", at % 2 ? "High" : "Low"]), heads = [...HEADS, "Device", "Priority"];
    const left = [heads, ...given].map((row) => row.slice(0, 4)), right = [heads, ...given].map((row) => row.slice(4));
    const { sheets } = pdfSheets([page(laid(left, XS, 15)), page(laid(right, [40, 110], 15))]);
    expect(sheets).toHaveLength(1);
    expect(sheets[0].rows).toEqual([heads, ...given]);
  });
  it("puts words and numbers cut at the end of a line together", () => {
    expect(joinedLines(["2025-01-", "07 06:46"])).toBe("2025-01-07 06:46");
    expect(joinedLines(["Lieferanten-", "rechnung"])).toBe("Lieferantenrechnung");
    expect(joinedLines(["North -", "South"])).toBe("North - South");
  });
  it("reads hundreds of pages in little time", () => {
    const pages = Array.from({ length: 400 }, (_, number) => page(laid([HEADS, ...Array.from({ length: 30 }, (_, at) => [`C-${1000 + number * 10 + Math.floor(at / 3)}`, STEPS[at % 3], "03/03/2025 10:05", "Ann Lee"])])));
    const from = performance.now(), { sheets } = pdfSheets(pages);
    expect(sheets[0].rows).toHaveLength(12001);
    // A few seconds on a busy machine; over a minute when each page asked for the columns of all before it.
    expect(performance.now() - from).toBeLessThan(15000);
  });
});
