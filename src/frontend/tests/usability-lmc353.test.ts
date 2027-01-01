// Round LM-C353: what one passes on: a short presentation, a slide a finding, and Minera in one folder.
import { describe, expect, it } from "vitest";
import { findingBars } from "../src/finding-bars";
import { findingPicture } from "../src/report-pictures";
import { chartXml, type ChartLook } from "../src/office-chart";
import { reportPptx } from "../src/report-pptx";
import { headlined, shortReport } from "../src/short-slides";
import type { Report, ReportSection, ReportText, SummaryItem } from "../src/report";
import { archiveEntries, extractEntry } from "../src/zip-archive";
import claimsText from "../public/sample-claims.csv?raw";

const { readFileSync }: { readFileSync(path: URL, encoding: string): string } = await import(/* @vite-ignore */ String("node:fs"));
const inRepository = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

const said = (sentence: string, dayHours?: number) => findingBars(sentence, dayHours)?.bars.map(({ name, words, own }) => `${own ? "*" : ""}${name} = ${words}`) ?? null;

describe("the figures a finding sets side by side", () => {
  it.each<[string, string[]]>([
    ["52% of the cases with Channel “Phone” go through “Documents requested”, 12% of the others.", ["*Cases with Channel “Phone” = 52%", "The others = 12%"]],
    ["17% of the cases with A “x” and B “y” end with “z”; with only the first of the two it is 3%, with only the second 4%.", ["*Cases with A “x” and B “y” = 17%", "With only the first of the two = 3%", "With only the second = 4%"]],
    ["Cases with Amount of 3,000 or more take longer: typically 17.9 days, the others 9.8 days. Most of that is “Damage assessed”: 100% of them go through it, 7% of the others.", ["*Cases with Amount of 3,000 or more = 17.9 days", "The others = 9.8 days"]],
    ["When “Claim decided” comes more than 21 days after the start, 28% of the cases go on to “Objection received”, otherwise 8%.", ["*When “Claim decided” comes more than 21 days after the start = 28%", "Otherwise = 8%"]],
    ["“Answered” waits longer for Ada Byrne (typically 3.1 minutes), Sam Ikeda (3 minutes) and Nils Roth (2.9 minutes) than for the others who do it (2 minutes).", ["*For Ada Byrne = 3.1 minutes", "*For Sam Ikeda = 3 minutes", "*For Nils Roth = 2.9 minutes", "For the others who do it = 2 minutes"]],
    ["“Arrived” waits longer for Eastgate staff (typically 9 days) than for the others who do it (2 days).", ["*For Eastgate staff = 9 days", "For the others who do it = 2 days"]],
    ["43% of the times “Legal” is done with Category “Software” its Decision is “Rejected”, 6% of the other times.", ["*“Legal” with Category “Software” = 43%", "The other times = 6%"]],
    ["“Development” typically takes 9.8 hours with Project Key “PAY” between 13:00 and 1:00, 5.3 hours at other times; with the others 2 hours then and 2.5 hours otherwise.", ["*With Project Key “PAY” between 13:00 and 1:00 = 9.8 hours", "*At other times = 5.3 hours", "The others then = 2 hours", "The others otherwise = 2.5 hours"]],
    ["More cases come to “Aanbod gedaan” than get done: 720 waited for it at the end of the log, about 183 until 9 May 2025. Since then about 15 a day came and 13 were done; those done last had typically waited 35 days, those before 14 days.", ["Those before = 14 days", "*Those done last = 35 days"]],
    ["“Citizen informed” has not been done since 14 Nov 2025: 260 cases wait where it usually comes next, typically for 9.3 days so far instead of 6.4 hours.", ["*The cases that wait = 9.3 days", "Usually = 6.4 hours"]],
    ["From “Admission requested” to “Moved to ward” with Department “Medicine” it takes 4 hours on average, with others 1.1 hours.", ["*With Department “Medicine” = 4 hours", "With others = 1.1 hours"]],
    ["Without “Call” before “Rejected”, 62% of the cases go on to “Appeal”, with it 23%.", ["*Without “Call” before “Rejected” = 62%", "With it = 23%"]],
    ["With Amount of 400,000 or more, “Second vote” usually comes before “Offer sent”: T. Brandl leaves it out in 36% of the cases, the others in 3%.", ["*T. Brandl = 36%", "The others = 3%"]],
    ["81% of the hours are billable: 4,090 of 5,031. Of Kim Yun’s it is 63%, of the others’ 88%.", ["*Kim Yun’s = 63%", "The others’ = 88%"]],
    ["Since Jul 2025 “Gift received” comes before “Thank-you letter” in 80% of the cases with both steps, in 9% before.", ["Before = 9%", "*Since Jul 2025 = 80%"]],
  ])("%s", (sentence, bars) => { expect(said(sentence)).toEqual(bars); });

  it("reads names in quotes as one, whatever they hold", () => {
    expect(said("40% of the cases with Plan “50% off, 10% of the others” end with “Paid; with 3%”, none of the others.")).toEqual(["*Cases with Plan “50% off, 10% of the others” = 40%", "The others = none"]);
  });
  it("draws nothing where nothing stands side by side, or in words it does not know", () => {
    for (const sentence of ["“Payment run” is done on Thursdays only: cases typically wait 3.2 days for it, 41% of all the time between steps.", "37% of the cases take the most common path (A → B); 5 of the 26 different paths cover 80%.", "“x” is new since 1 Oct 2025: 57 of the 480 cases with anything done since then have come to it."]) expect(findingBars(sentence)).toBeNull();
  });
  it("counts a working day as long as the days are", () => {
    const sentence = "Cases with A “x” take longer: typically 2 working days, the others 4 working hours.";
    expect(findingBars(sentence, 8)!.bars.map(({ value }) => value)).toEqual([16 * 3600, 4 * 3600]);
  });
});

const sentence = (...text: ReportText[]) => text;
describe("a finding as the title of a slide", () => {
  it("has the first sentence as the title and the rest below it", () => {
    expect(headlined(sentence("Cases with ", { b: "X" }, " take longer: typically 8 days, the others 3 days. Most of that is “A”."))).toEqual({ title: expect.stringMatching(/^Cases with X take longer: .* the others 3.days$/u), rest: ["Most of that is “A”."] });
  });
  it("does not end at the full stop of a name", () => {
    for (const words of ["After “Report” by Dr. Falk (42% of the cases), “Rejected” comes later more often than after the others (13%).", "R. Stein does “Valued” on Wednesdays only.", "Cases where R. Salo does “Approved” typically wait 7 days."]) expect(headlined([words])).toMatchObject({ rest: [] });
    expect(headlined(["“Posted” has not been done since 10 Nov 2025. Only C. Morel does it, and has done nothing else since."]).rest).toEqual(["Only C. Morel does it, and has done nothing else since."]);
    expect(headlined(["“A. B” is late in 5%. With “x. Y” that is 9%."]).title).toBe("“A. B” is late in 5%");
  });
  it("goes on below where a long title has a semicolon", () => {
    const long = `41% of the cases with Menu “${"m".repeat(90)}” and Topic “Billing” go through “Transferred”; with only the first of the two it is 8%, with only the second of them 13%.`, { title, rest } = headlined([long]);
    expect(title).toMatch(/“Transferred”$/); expect(rest).toEqual(["With only the first of the two it is 8%, with only the second of them 13%."]);
  });
});

const unzipped = async (blob: Blob) => { const file = new File([blob], "x.zip"), parts = new Map<string, string>(); for (const entry of await archiveEntries(file)) if (/\.xml$/.test(entry.path)) parts.set(entry.path, await (await extractEntry(file, entry)).text()); return parts; };
const item = (kind: string, words: string, count?: number): SummaryItem => ({ at: { view: "timing", kind } as SummaryItem["at"], text: [words], ...(count ? { cases: { words: "cases with Channel “Phone”", count } as SummaryItem["cases"] } : {}) });
const usual = item("path", "37% of the cases take the most common path."), finding = (n: number) => item("apart", `${50 + n}% of the cases with Channel “Phone” go through “Step ${n}”, 12% of the others.`, 277);
const own = { kind: "picture", ...findingPicture({ kind: "share", bars: [{ name: "Mar", value: 0.1, words: "10%", own: false }] }), alt: "the report's own" };
const sections = [{ id: "summary", title: "In short", blocks: [{ kind: "figures", items: [{ value: "900", label: "cases" }] }, { kind: "list", items: [["all of it"]] }] }, { id: "map", title: "Process map", blocks: [{ kind: "text", text: ["a map"] }] }, { id: "timing", title: "Times", blocks: [{ kind: "text", text: [`Since Sep 2026 cases with Region “South” take 9 days longer: 20 days on average, 11 days before. More words.`] }, own] }] as unknown as ReportSection[];
const whole = { title: "Claims", about: [["claims.csv"]], notes: "", sections } as Report;
const short = (items: SummaryItem[], report = whole) => shortReport(report, { items, sections, total: 900, title: "Claims: what stands out" });

describe("the short presentation", () => {
  it("begins with the figures and the map, then has a slide a finding", () => {
    const { title, sections: slides } = short([usual, finding(1), finding(2)]);
    expect(title).toBe("Claims: what stands out");
    expect(slides.map((slide) => slide.title)).toEqual(["At a glance", "Process map", expect.stringContaining("51% of the cases"), expect.stringContaining("52% of the cases")]);
    expect(slides[0].blocks.map(({ kind }) => kind)).toEqual(["figures", "list"]);
    expect(slides[2]).toMatchObject({ headline: true, blocks: [{ kind: "text", small: true, text: [expect.stringMatching(/^Cases with Channel “Phone”: 277 of 900\.$/u)] }, { kind: "picture", charts: [{ letters: 1.45 }] }] });
  });
  it("leaves the map out where the report does, and puts what is left of many findings on one slide", () => {
    const slides = short(Array.from({ length: 9 }, (_, n) => finding(n)), { ...whole, sections: [sections[0]] }).sections;
    expect(slides.map(({ title }) => title)).not.toContain("Process map");
    expect(slides).toHaveLength(1 + 6 + 1); expect(slides[7]).toMatchObject({ title: "Also found", blocks: [{ kind: "list", items: { length: 3 } }] });
    expect(short(Array.from({ length: 7 }, (_, n) => finding(n))).sections.at(-1)!.headline).toBe(true);
  });
  it("shows the report's own chart of a finding where there is one", () => {
    const slide = short([item("news", "Since Sep 2026 cases with Region “South” take 9 days longer: 20 days on average, 11 days before.")]).sections[2];
    expect(slide.blocks).toMatchObject([{ kind: "picture", alt: "the report's own" }]);
  });
  it("writes slides PowerPoint draws the charts of, with the figures in the sentence's words", async () => {
    const parts = await unzipped(await reportPptx(short([usual, item("apart", "Cases with Channel “Phone” take longer: typically 2.8 days, the others 20 minutes.")]), async () => new Uint8Array([1])));
    const slide = parts.get("ppt/slides/slide4.xml")!, chart = [...parts].find(([path]) => /ppt\/charts\/[^/]+\.xml$/.test(path))![1];
    expect(slide.replace(/\u00a0/g, " ")).toContain("Cases with Channel “Phone” take longer: typically 2.8 days, the others 20 minutes"); expect(slide).toContain('sz="2400"');
    expect(chart.replace(/\u00a0/g, " ")).toMatch(/<a:t>2\.8 days<\/a:t>.*<a:t>20 minutes<\/a:t>/);
  });
  it("makes the words of a chart larger when told", () => {
    const look: ChartLook = { ink: `<a:schemeClr val="tx1"/>`, soft: `<a:schemeClr val="tx2"/>`, rule: `<a:srgbClr val="D9D4C8"/>`, size: 10, colours: null, themed: true }, { charts: [chart] = [] } = findingPicture({ kind: "share", bars: [{ name: "A", value: 0.5, words: "50%", own: true }] });
    expect(chartXml(chart, look, 400, 200)).toContain('sz="1000"'); expect(chartXml({ ...chart, letters: 1.45 }, look, 400, 200)).toContain('sz="1450"');
  });
});

describe("the example claims", () => {
  it("make assessors in the South slow since September, in enough cases to be seen", () => {
    const [head, ...rows] = claimsText.trim().split("\n").map((row) => row.split(",")), at = (name: RegExp) => head.findIndex((column) => name.test(column)), id = 0, step = at(/activity|step/i), time = at(/time|date|when/i), region = at(/region/i);
    const cases = new Map<string, { region: string; ordered?: number; assessed?: number }>();
    for (const row of rows) { const own = cases.get(row[id]) ?? { region: row[region] }; cases.set(row[id], own); if (row[step] === "Assessor ordered") own.ordered = Date.parse(row[time]); if (row[step] === "Damage assessed") own.assessed = Date.parse(row[time]); }
    const waits = [...cases.values()].filter((own) => own.region === "South" && own.ordered && own.assessed), since = Date.parse("2026-09-01"), typical = (late: boolean) => { const days = waits.filter(({ ordered }) => (ordered! >= since) === late).map(({ ordered, assessed }) => (assessed! - ordered!) / 86_400_000).sort((a, b) => a - b); return { cases: days.length, days: days[days.length >> 1] }; };
    expect(typical(true).cases).toBeGreaterThan(15); expect(typical(true).days).toBeGreaterThan(2 * typical(false).days);
  });
});

describe("a folder to pass on", () => {
  it("has a file to start Minera with on each system, which opens its page", () => {
    for (const file of ["Start Minera.bat", "Start Minera.command", "start-minera.sh"]) { const text = inRepository(`packaging/${file}`); expect(text).toContain("minera_server"); expect(text).toContain("http://localhost:"); expect(inRepository("CMakeLists.txt")).toContain(`packaging/${file}`); expect(inRepository("packaging/README.txt")).toContain(file); }
    expect(inRepository("packaging/Start Minera.bat")).toMatch(/\r\n/);
  });
});
