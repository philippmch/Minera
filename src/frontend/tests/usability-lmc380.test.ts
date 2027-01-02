// Round LM-C380: the files of a report as read by somebody who was sent them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { analysisBlob, readAnalysisFile } from "../src/analysis-file";
import { caseNamer, coverIn, guessedNoun, keepNoun, keptNoun, nounFrom, reportIn, sheetIn } from "../src/case-noun";
import { plainText } from "../src/log-parts";
import { readingNote, summaryBlocks, type Report, type ReportBlock, type SummaryItem } from "../src/report";
import { reportDocx } from "../src/report-docx";
import { reportSlides } from "../src/report-pptx";
import { keepReportWords, reportWords, resetReportWords } from "../src/report-words";
import { archiveEntries, extractEntry } from "../src/zip-archive";

const say = (word: string, names: string[] = []) => caseNamer(nounFrom(word)!, names);

describe("what one case is called", () => {
  it("is mostly said by the column the cases were read from", () => {
    const of = (columns: string[]) => columns.map(guessedNoun);
    expect(of(["Application No.", "Order ID", "orderId", "PO Number", "RMA", "Claim", "TICKET_ID", "Patients", "Work Order", "Incident Number", "applicationNumberText"])).toEqual(["application", "order", "order", "purchase order", "return", "claim", "ticket", "patient", "work order", "incident", "application"]);
    expect(of(["Auftragsnummer", "Bestellnummer", "Rechnungsnr", "Kundennummer", "Antrag-Nr."])).toEqual(["order", "order", "invoice", "customer", "application"]);
    // What may be anything is not guessed.
    expect([...of(["Case ID", "case:concept:name", "ID", "Number", "Document", "VBELN", "Ward", "paid"]), guessedNoun(undefined)]).toEqual(Array(9).fill(null));
  });
  it("is typed as one or as several", () => {
    const both = (typed: string) => { const noun = nounFrom(typed); return noun && [noun.one, noun.many]; };
    expect([both("permit"), both("Permits"), both("a policy"), both("policies"), both("batch"), both("batches"), both("purchases"), both("RMA"), both("person"), both("people"), both("process")])
      .toEqual([["permit", "permits"], ["permit", "permits"], ["policy", "policies"], ["policy", "policies"], ["batch", "batches"], ["batch", "batches"], ["purchase", "purchases"], ["RMA", "RMAs"], ["person", "people"], ["person", "people"], ["process", "processes"]]);
    expect([both(""), both("  "), both("case"), both("Cases"), both("–")]).toEqual([null, null, null, null, null]);
  });
  it("stands for “case” in the app's own sentences", () => {
    const order = say("order"), permit = say("permit");
    expect(order("Cases spend most time here: 1 case, 12 cases, the case's first step, those cases' time. Fee: typically 620 a case.")).toBe("Orders spend most time here: 1 order, 12 orders, the order's first step, those orders' time. Fee: typically 620 an order.");
    expect(permit("In short: a case is over; such cases: two")).toBe("In short: a permit is over; such permits: two");
    expect([say("unit")("a case"), say("RMA")("a case"), say("hour")("A case"), say("user")("a case")]).toEqual(["a unit", "an RMA", "An hour", "a user"]);
    // Twice is once.
    expect(say("court case")("3 cases")).toBe("3 court cases");
  });
  it("leaves the log's own names alone", () => {
    const named = say("order", ["Close case", "Case worker", "case", "Ward"]);
    expect(named("33% of the cases go through “Case closed” (Open → Close case), with Case worker “Ann”: a case each")).toBe("33% of the orders go through “Case closed” (Open → Close case), with Case worker “Ann”: an order each");
    expect(named("case:concept:name, case_id, case-insensitive, showcase")).toBe("case:concept:name, case_id, case-insensitive, showcase");
  });
  const report: Report = { title: "My cases", about: [["log.csv, cases with Ward “A”"]], notes: "These cases matter.", sections: [{ id: "durations", title: "How long cases take", blocks: [
    { kind: "subheading", text: "Slow cases" }, { kind: "text", text: ["The ", { b: "12 cases" }, " of “Case X”"] },
    { kind: "table", columns: [{ header: "Step" }, { header: "Cases", right: true }], rows: [["Close cases", "3"], ["All cases", "12"], ["More steps than most cases", "1"], ["Going through “x”, as 25% of all cases do", "2"]] },
    { kind: "picture", svg: "<svg><text x=\"1\">Close cases</text><text>Cases in progress</text></svg>", width: 10, height: 10, alt: "Cases by duration", charts: [{ head: "Cases", names: ["Cases with Ward “A”", "Close cases"], kind: "count", series: [{ name: "Cases", values: [1, 2], color: "#000", as: "bar" }] }] } as unknown as ReportBlock,
  ] }] };
  it("goes through a whole report, but not through what its writer typed nor the cells of the log", () => {
    const said = reportIn(report, say("order")), [heading, text, table, picture] = said.sections[0].blocks as [ReportBlock & { kind: "subheading" }, ReportBlock & { kind: "text" }, ReportBlock & { kind: "table" }, ReportBlock & { kind: "picture" }];
    expect([said.title, said.notes, plainText(said.about[0]), said.sections[0].title, heading.text, plainText(text.text)]).toEqual(["My cases", "These cases matter.", "log.csv, orders with Ward “A”", "How long orders take", "Slow orders", "The 12 orders of “Case X”"]);
    expect([table.columns.map(({ header }) => header), table.rows.map(([cell]) => cell)]).toEqual([["Step", "Orders"], ["Close cases", "All orders", "More steps than most orders", "Going through “x”, as 25% of all orders do"]]);
    expect([picture.svg, picture.alt, picture.charts![0].head, picture.charts![0].names, picture.charts![0].series[0].name]).toEqual(["<svg><text x=\"1\">Close cases</text><text>Orders in progress</text></svg>", "Orders by duration", "Orders", ["Orders with Ward “A”", "Close cases"], "Orders"]);
    expect(reportIn(report, null)).toBe(report);
  });
  it("and through the workbook behind it", () => {
    const sheet = sheetIn({ name: "Unfinished cases", about: "At which step the cases stand", columns: [{ header: "Case" }, { header: "Cases" }], rows: [["Close case", 3], ["All cases", 4]] }, say("order"));
    expect([sheet.name, sheet.about, sheet.columns.map(({ header }) => header), [...sheet.rows], [...sheet.rows].length]).toEqual(["Unfinished orders", "At which step the orders stand", ["Order", "Orders"], [["Close case", 3], ["All orders", 4]], 2]);
    // A sentence of the app in a cell, and what it counts by.
    const changed = sheetIn({ name: "What changed", columns: [{ header: "Finding" }, { header: "Since" }], rows: [["Since May cases take 9 days. The other cases take 2.", "my cases"]] }, say("order")), numbers = sheetIn({ name: "Numbers by value", columns: [{ header: "With" }, { header: "Compared" }], rows: [["cases", "cases"]] }, say("order"));
    expect([...changed.rows, ...numbers.rows]).toEqual([["Since May orders take 9 days. The other orders take 2.", "my cases"], ["cases", "orders"]]);
    expect(coverIn({ title: "My cases", rows: [{ head: "Notes", lines: ["my cases"] }, { head: "In short", lines: ["12 cases."] }] }, say("order")).rows.map(({ lines }) => lines[0])).toEqual(["my cases", "12 orders."]);
  });
});

describe("what was typed is kept", () => {
  const stored = new Map<string, string>();
  beforeEach(() => { stored.clear(); resetReportWords(); vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); }, removeItem: (key: string) => { stored.delete(key); } }); });
  afterEach(() => { vi.unstubAllGlobals(); resetReportWords(); });
  it("for the log, and for the next export by its column", () => {
    keepReportWords("june", { title: null, notes: "", caseName: "permit" }); keepNoun("Application No.", "permit"); keepNoun("Other", "x"); keepNoun("Application No.", "permits");
    resetReportWords();
    expect([reportWords("june"), keptNoun("Application No."), keptNoun("Ward"), keptNoun(undefined)]).toEqual([{ title: null, notes: "", caseName: "permit" }, "permits", null, null]);
    // Emptied on purpose: "case" again, also where the column says what it is.
    keepReportWords("june", { title: null, notes: "", caseName: "" }); resetReportWords();
    expect(reportWords("june")?.caseName).toBe("");
  });
  it("in a saved analysis", async () => {
    const file = new File(["a,b\n1,2\n"], "june.csv"), blob = await analysisBlob({ file, filters: null, route: null, dataset: "june.csv", targets: [], workingHours: null, compare: null, report: { title: "T", notes: "", caseName: "permit" } });
    expect((await readAnalysisFile(new File([blob], "june - analysis.zip")))?.report).toEqual({ title: "T", notes: "", caseName: "permit" });
  });
});

describe("a report begins with what somebody who never saw the log needs", () => {
  const figures: ReportBlock = { kind: "figures", items: [{ value: "12", label: "cases" }] }, summary = { median: 10, max: 50 } as never;
  const note = (column: string | undefined, f: Parameters<typeof readingNote>[1]) => { const [, block] = readingNote({ id: "summary", title: "In short", blocks: [figures] }, f, column).blocks; return block?.kind === "text" ? plainText(block.text) : null; };
  it("what a case is, and what typical means", () => {
    expect(note("Application No.", { summary, reached: null })).toBe("Each case is one “Application No.”, timed from its first step to its last. “Typical” is the one in the middle: half of them take less, half take longer.");
    expect(note("case:concept:name", { summary, reached: null })).toBe("Each case is timed from its first step to its last. “Typical” is the one in the middle: half of them take less, half take longer.");
    expect([note("Order", { summary: null, reached: null }), note(undefined, { summary: null, reached: null })]).toEqual(["Each case is one “Order”.", null]);
  });
  const item = (kind: string | null, ...text: SummaryItem["text"]): SummaryItem => ({ at: kind === null ? null : { view: "log", kind } as SummaryItem["at"], text });
  it("then what stands out, how it usually goes, and last what else was found and was not said yet", () => {
    const facts = [item(null, "Half finish"), item(null, "Fee")], news = [item("news", "Since May “Old Town” goes through “Heritage”"), item("plain", "Of “Paper” most ask again")], usual = [item("path", "The usual path"), item("wait", "Most time")];
    const more = [item("longer", "“Nobody” knows"), item("longer", "Through “Heritage” it takes longer"), item("longer", "With “Old Town” and ", { b: "Fee of 200 or more" }, " through “Heritage”"), item(null, "3 cases still run")];
    const told = (blocks: ReportBlock[]) => blocks.flatMap((block) => block.kind === "list" ? block.items.map(plainText) : block.kind === "subheading" ? [`# ${block.text}`] : []);
    expect(told(summaryBlocks([...facts, usual[0], ...news, usual[1], ...more], [...news, ...usual]))).toEqual(["Half finish", "Fee", "# What stands out", plainText(news[0].text), plainText(news[1].text), "# How it usually goes", "The usual path", "Most time",
      "# Also found", "“Nobody” knows", "With “Old Town” and Fee of 200 or more through “Heritage”", "3 cases still run"]);
    // Nothing to say is no empty list.
    expect(summaryBlocks([], [])).toEqual([]);
    // A few lines are one list.
    expect(told(summaryBlocks([...facts, ...news], news))).toEqual(["Half finish", "Fee", plainText(news[0].text), plainText(news[1].text)]);
  });
});

describe("tables are not torn apart", () => {
  const table = (rows: number): ReportBlock => ({ kind: "table", columns: [{ header: "Step" }, { header: "Times", right: true }], rows: Array.from({ length: rows }, (_, at) => [`Row ${at + 1}`, String(at)]) });
  const report = (blocks: ReportBlock[]): Report => ({ title: "T", about: [], notes: "", sections: [{ id: "steps", title: "Steps", blocks }] });
  const rowsOf = (slide: string) => (slide.match(/Row \d+/g) ?? []).length;
  it("on slides: no row or two go on alone", () => {
    for (let rows = 8; rows < 60; rows++) {
      const each = reportSlides(report([table(rows)])).slides.slice(1).map(rowsOf);
      expect(each.reduce((sum, own) => sum + own, 0)).toBe(rows);
      if (each.length > 1) expect(each.at(-1)).toBeGreaterThan(2);
    }
  });
  it("on slides: a heading goes with the texts below it to the table they are about", () => {
    const { slides } = reportSlides(report([table(9), { kind: "subheading", text: "How old" }, { kind: "text", small: true, text: ["By the days."] }, { kind: "text", text: ["26 are past."] }, table(10)]));
    const at = slides.findIndex((slide) => slide.includes("How old"));
    expect([slides[at].includes("By the days."), slides[at].includes("26 are past."), slides[at].includes("Row 10")]).toEqual([true, true, true]);
  });
  it("in Word: a small one stays whole, a longer one leaves no single row", async () => {
    const kept = async (rows: number) => {
      const blob = await reportDocx(report([table(rows)]), async () => new Uint8Array()), entry = (await archiveEntries(blob)).find(({ path }) => path === "word/document.xml")!;
      const xml = await (await extractEntry(blob, entry)).text();
      return [...xml.matchAll(/<w:tr>.*?<\/w:tr>/gs)].map(([row]) => row.includes("<w:keepNext/>"));
    };
    expect(await kept(4)).toEqual([true, true, true, true, false]);
    expect(await kept(12)).toEqual([true, true, true, false, false, false, false, false, false, false, false, true, false]);
  });
});
