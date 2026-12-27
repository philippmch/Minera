import { beforeEach, describe, expect, it } from "vitest";
import { analysisBlob, readAnalysisSetup } from "../src/analysis-file";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { caseSpanSlices, groupingSlices } from "../src/case-groups";
import { ruleResultSlices, type CaseRule } from "../src/case-rules";
import { caseTargets, runningCaseSlices, targetResultSlices } from "../src/case-target";
import { chartMarks, crossChart } from "../src/cross-chart";
import { cellText, crossSheets, crossTableSlices, dimensionName, fewIn, figureChoices, figureSlices, figureSteps, firstTable, OTHER_LINE, shades, tableDimensionSlices, tableNotes, tableTitle, type CrossTable, type TableFacts, type TableSpec } from "../src/cross-table";
import { answerSlices } from "../src/components/useTables";
import { casesOfLogSlices } from "../src/flat-cases";
import { setupPhrases } from "../src/log-setups";
import { UTC_CLOCK } from "../src/log-clock";
import { followTables, ownTablesOf, readTables, resetOwnTables, sameTable, setOwnTables } from "../src/own-tables";
import { ownTablesSection, withOwnTables } from "../src/own-tables-report";
import type { Report, ReportSection } from "../src/report";
import { reportPptx, reportSlides } from "../src/report-pptx";
import { crossPicture } from "../src/report-pictures";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";
import { archiveEntries, extractEntry } from "../src/zip-archive";

// Round LM-C230: tables of one's own, of cases by any two things at once, and the report as slides.

const NAMES = ["Received", "Checked", "Paid"], HOUR = 3_600_000, DAY = 24 * HOUR;
const REGIONS = ["North", "South", "West"];
/** 60 claims, one every second day from 2 January 2025: South takes four days, the others one; every fifth is checked twice; West has a claim or two a month. */
const traces = Array.from({ length: 60 }, (_, i) => {
  const at = Date.UTC(2025, 0, 2, 9) + i * 2 * DAY, region = i % 15 === 7 ? "West" : REGIONS[i % 2], long = region === "South" ? 96 : 24;
  const event = (activity: number, hours: number) => ({ activity, timestamp: new Date(at + hours * HOUR).toISOString(), resource: activity !== 1 ? i % 2 ? "ana" : "dora" : hours === 4 ? "cem" : "ben" });
  return { case_id: `C${i}`, attributes: { Region: region, Priority: ["2 - Medium", "1 - High", "10 - None"][i % 3], Amount: String(100 + i) }, events: [event(0, 0), event(1, 2), ...(i % 5 === 0 ? [event(1, 4)] : []), event(2, long)] };
}) as unknown as Trace[];
const of = (index: number) => (traces[index] as unknown as { attributes: Record<string, string> }).attributes;

function setUp(cases: readonly Trace[] = traces, rules: readonly CaseRule[] = []) {
  const table = wholly(casesOfLogSlices(cases, NAMES)), running = wholly(runningCaseSlices(table));
  const targets = wholly(targetResultSlices(table, caseTargets([{ amount: "2", unit: "days" }], null), calendarSeconds, running));
  const held = rules.length ? wholly(ruleResultSlices(cases, table, running, rules)) : [];
  const spans = wholly(caseSpanSlices(table, calendarSeconds));
  const groupings = wholly(groupingSlices(cases, table, attributeBreakdowns(cases), { measure: calendarSeconds, clock: UTC_CLOCK, duration: longDuration, since: null, targets, rules: held, running }));
  const facts: TableFacts = { table, spans, running, measure: calendarSeconds, working: false, targets, rules: held, amount: null };
  return { facts, dimensions: wholly(tableDimensionSlices(groupings, spans, running, UTC_CLOCK)) };
}
const known = setUp();
const answer = (spec: TableSpec, page = false, from = known) => wholly(answerSlices(from, [spec], page))![0];
const cross = (spec: TableSpec, page = false, from = known): CrossTable => answer(spec, page, from).cross!;
const names = (lines: readonly { name: string }[]) => lines.map(({ name }) => name);
const values = (table: CrossTable) => table.cells.map((row) => row.map(({ value }) => value));
const BY_MONTH: TableSpec = { rows: "started:month", columns: "case:Region", show: "cases" };

describe("round LM-C230: what a table can be made of", () => {
  it("offers periods of a useful length, what Minera reads from the log and its columns", () => {
    const ids = known.dimensions.map(({ id }) => id);
    expect(ids).toEqual(expect.arrayContaining(["started:quarter", "started:month", "started:week", "started:day", "ended:month", "weekday", "resource", "case:Region", "case:Priority"]));
    // One year only, and nothing told twice.
    expect(ids).not.toContain("started:year"); expect(ids).not.toContain("duration"); expect(ids).not.toContain("start");
    expect(new Set(ids).size).toBe(ids.length);
    expect(names(known.dimensions.find(({ id }) => id === "started:month")!.groups.map(({ name }) => ({ name: name.short })))).toEqual(["Jan 2025", "Feb 2025", "Mar 2025", "Apr 2025"]);
  });
  it("begins with the months and the first column with a few values", () => expect(firstTable(known.dimensions)).toEqual(expect.objectContaining({ rows: "started:month", show: "cases", columns: expect.stringMatching(/^case:(?:Region|Priority)$/) })));
  it("keeps a period without cases in its place", () => {
    const table = cross({ ...BY_MONTH, columns: null }, false, setUp(traces.filter((_, i) => new Date(traces[i].events[0].timestamp as unknown as string).getUTCMonth() !== 2)));
    expect(names(table.rows)).toEqual(["Jan 2025", "Feb 2025", "Mar 2025", "Apr 2025", "All"]); expect(table.cells[2][0].cases).toBe(0);
  });
  it("names what the cases shown are all alike by", () => {
    expect(dimensionName("started:month", [])).toBe("month started"); expect(dimensionName("case:Region", [])).toBe("Region"); expect(dimensionName("weekday", [])).toBe("the weekday they started");
  });
});

describe("round LM-C230: the figures of its cells", () => {
  it("counts every case once, in all rows and columns", () => {
    const table = cross(BY_MONTH), size = table.columns.length;
    expect(names(table.columns).sort()).toEqual(["All", "North", "South", "West"]);
    table.cells.forEach((row) => expect(row.slice(0, -1).reduce((sum, { cases }) => sum + cases, 0)).toBe(row[size - 1].cases));
    expect(table.cells.at(-1)!.at(-1)!.cases).toBe(60);
    // Each cell against the cases read one by one.
    table.rows.slice(0, -1).forEach((row, at) => table.columns.slice(0, -1).forEach((column, beside) => {
      const own = traces.filter((trace, index) => of(index).Region === column.name && new Date(trace.events[0].timestamp as unknown as string).toLocaleString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }) === row.name);
      expect(table.cells[at][beside].cases).toBe(own.length); expect(traces.filter((_, index) => row.holds(index) && column.holds(index))).toEqual(own);
    }));
    expect(tableTitle(table)).toBe("Number of cases by month started and Region");
  });
  it("tells the share of a row and of a column", () => {
    const rows = cross({ ...BY_MONTH, show: "ofRow" }), columns = cross({ ...BY_MONTH, show: "ofColumn" });
    values(rows).forEach((row) => { expect(row.at(-1)).toBe(1); expect(row.slice(0, -1).reduce((sum, own) => sum + own, 0)).toBeCloseTo(1); });
    values(columns).at(-1)!.forEach((own) => expect(own).toBe(1));
  });
  it("tells typical and average durations, steps, and shares", () => {
    const south = (spec: Partial<TableSpec>) => { const table = cross({ rows: "case:Region", columns: null, show: "median", ...spec }); return table.cells[names(table.rows).indexOf("South")][0]; };
    expect(south({}).value).toBe(4 * 86_400); expect(south({ show: "mean" }).value).toBe(4 * 86_400);
    expect(south({ show: "target:0" }).value).toBe(0);
    expect(south({ show: "between", step: "Checked", to: "Paid" }).value).toBeGreaterThan(90 * 3600);
    const all = cross({ rows: "case:Region", columns: null, show: "again", step: "Checked" }).cells.at(-1)![0];
    expect(all).toEqual({ cases: 60, of: 60, value: 0.2 }); expect(cross({ rows: "case:Region", columns: null, show: "again" }).cells.at(-1)![0].value).toBe(0.2);
    expect(cross({ rows: "case:Region", columns: null, show: "through", step: "Paid" }).cells.at(-1)![0].value).toBe(1);
    expect(cross({ rows: "case:Region", columns: null, show: "steps" }).cells.at(-1)![0].value).toBeCloseTo(3.2);
  });
  it("tells the share that breaks a rule", () => {
    const rule: CaseRule = { kind: "once", a: "Checked", b: "" }, set = setUp(traces, [rule]);
    const item = figureChoices(set.facts).find(({ head }) => head === "Rules")!.items[0];
    expect(cross({ rows: "case:Region", columns: null, show: item.id }, false, set).cells.at(-1)![0].value).toBe(0.2);
  });
  it("adds an amount up", () => {
    const set = setUp(), amount = { id: "case:Amount", how: "last" as const, label: "Amount", values: Float64Array.from({ length: 60 }, (_, i) => 100 + i) };
    const facts = { ...set.facts, amount }, spec = { rows: "case:Region", columns: null, show: "total" };
    expect(wholly(answerSlices({ ...set, facts }, [spec]))![0].cross!.cells.at(-1)![0].value).toBe(60 * 100 + 59 * 30);
    expect(answer(spec).cross).toBeNull();
  });
  it("asks for steps where a figure is about them, and has none for a step that is gone", () => {
    expect([figureSteps("between"), figureSteps("through"), figureSteps("again"), figureSteps("cases")]).toEqual(["two", "one", "any", null]);
    expect(wholly(figureSlices(known.facts, { ...BY_MONTH, show: "through", step: "Gone" }))).toBeNull();
    expect(wholly(figureSlices(known.facts, { ...BY_MONTH, show: "rule:gone" }))).toBeNull();
  });
  it("counts a case in every row it belongs to, and says so", () => {
    const table = cross({ rows: "resource", columns: null, show: "cases" });
    expect(table.overlap).toEqual([true, false]); expect(table.cells.map(([own]) => own.cases)).toEqual([30, 30, 12, 60]);
    expect(tableNotes(table).join(" ")).toContain("can be in several rows");
  });
  it("counts a case in no row under one of its own", () => {
    // Only one of the steps is not in every case.
    const some = setUp(traces.map((trace, i) => i % 4 ? trace : { ...trace, events: trace.events.slice(0, 1).concat(trace.events.slice(-1)) }) as Trace[]), table = cross({ rows: "step", columns: null, show: "cases" }, false, some);
    expect(names(table.rows)).toEqual(["“Checked”", "None of them", "All"]); expect(table.cells.map(([own]) => own.cases)).toEqual([45, 15, 60]);
  });
  it("puts values that begin with a number in its order", () => expect(names(cross({ rows: "case:Priority", columns: null, show: "cases" }).rows)).toEqual(["1 - High", "2 - Medium", "10 - None", "All"]));
  it("puts what is past the longest list in one line, which holds the rest", () => {
    const rows = known.dimensions.find(({ id }) => id === "started:month")!, columns = known.dimensions.find(({ id }) => id === "case:Region")!, figure = wholly(figureSlices(known.facts, BY_MONTH))!;
    const table = wholly(crossTableSlices(known.facts, columns, rows, figure, [2, 12])), others = table.rows.findIndex(({ id }) => id === OTHER_LINE);
    expect(table.left).toEqual([1, 0]); expect(table.cells[others].at(-1)!.cases).toBe(4); expect(traces.filter((_, index) => table.rows[others].holds(index)).every((_, at) => at < 4)).toBe(true);
    expect(tableNotes(table).join(" ")).toContain("“Others”");
  });
  it("writes cells in words, and marks those of a few cases", () => {
    const table = cross({ ...BY_MONTH, show: "median" }), west = names(table.columns).indexOf("West"), few = table.cells[0][west];
    expect(few.of).toBeLessThan(5); expect(fewIn(table.figure, few)).toBe(true); expect(cellText(table.figure, few, longDuration)).toBe("1 day");
    expect(cellText(cross(BY_MONTH).figure, { cases: 0, of: 0, value: 0 }, longDuration)).toBe("–");
    expect(shades(table)[0][west]).toBe(0); expect(Math.max(...shades(cross(BY_MONTH)).flat())).toBe(1);
  });
  it("goes without what the cases are all alike by", () => {
    const north = setUp(traces.filter((_, index) => of(index).Region === "North")), found = answer(BY_MONTH, false, north);
    expect(found.alike).toEqual(["case:Region"]); expect(found.cross!.names).toEqual(["month started", null]);
    expect(answer({ rows: "case:Region", columns: "started:month", show: "cases" }, false, north).cross!.names).toEqual(["month started", null]);
  });
  it("gives a spreadsheet numbers, and the cases behind them", () => {
    const [figures, cases] = crossSheets(cross({ ...BY_MONTH, show: "median" }), false);
    expect(figures.columns.map(({ header }) => header)).toEqual(["Month started", ...names(cross(BY_MONTH).columns)]);
    expect(figures.columns[1].kind).toBe("hours"); expect(cases.name).toBe("Number of cases"); expect(crossSheets(cross(BY_MONTH), false)).toHaveLength(1);
  });
});

describe("round LM-C230: a table over time", () => {
  const box = { left: 0, right: 500, top: 0, floor: 100 };
  it("piles up what adds up and draws the rest as lines", () => {
    const counts = crossChart(cross(BY_MONTH))!, times = crossChart(cross({ ...BY_MONTH, show: "median" }))!;
    expect(counts.stacked).toBe(true); expect(times.stacked).toBe(false); expect(counts.series).toHaveLength(3); expect(crossChart(cross({ rows: "case:Region", columns: null, show: "cases" }))).toBeNull();
    const marks = chartMarks(counts, box, 13, () => false);
    counts.periods.forEach((_, period) => { const own = marks.bars.filter((bar) => bar.period === period), all = cross(BY_MONTH).cells[period].at(-1)!.cases; expect(own.reduce((sum, bar) => sum + bar.height, 0)).toBeCloseTo(all / counts.top * 100); });
    expect(chartMarks(times, box, 13, () => false).lines).toHaveLength(3);
  });
  it("draws the same with the periods across", () => {
    const down = crossChart(cross(BY_MONTH))!, across = crossChart(cross({ rows: "case:Region", columns: "started:month", show: "cases" }))!;
    expect(across.series.map(({ name, points }) => [name, points.map((point) => point?.cases)])).toEqual(down.series.map(({ name, points }) => [name, points.map((point) => point?.cases)]));
  });
  it("draws one line for one column", () => expect(crossChart(cross({ ...BY_MONTH, columns: null }))!.series.map(({ line }) => line)).toEqual([0]));
  it("makes a picture for the report", () => { const table = cross(BY_MONTH), own = crossPicture(crossChart(table)!, table.figure, tableTitle(table), longDuration); expect(own.svg).toContain("Jan 2025"); expect(own.alt).toContain("over time"); });
});

describe("round LM-C230: tables that are kept", () => {
  beforeEach(() => { resetOwnTables(); setOwnTables("a.csv", []); });
  const spec: TableSpec = { ...BY_MONTH, show: "between", step: "Checked", to: "Paid" };
  it("keeps them for each log, and follows a step's new name", () => {
    setOwnTables("a.csv", [spec]); expect(ownTablesOf("a.csv")).toEqual([spec]); expect(ownTablesOf("b.csv")).toEqual([]);
    const renamed = followTables([spec], (name) => name === "Paid" ? ["Money sent"] : [name]);
    expect(renamed[0].to).toBe("Money sent"); expect(followTables(renamed, (name) => [name])).toBe(renamed); expect(sameTable(spec, { ...spec })).toBe(true); expect(sameTable(spec, renamed[0])).toBe(false);
  });
  it("reads only what is a table", () => expect(readTables([spec, null, { rows: 3 }, { rows: "end", show: "cases", columns: 4 }])).toEqual([spec, { rows: "end", columns: null, show: "cases" }]));
  it("goes with a saved analysis, and is named when the next export is offered it", async () => {
    const blob = await analysisBlob({ file: new File(["a"], "a.csv"), dataset: "a.csv", filters: null, route: null, targets: [], tables: [spec], workingHours: null, compare: null, report: null });
    const file = new File([blob], "x.zip"), entry = (await archiveEntries(file)).find(({ path }) => path.endsWith(".json"))!;
    expect(readAnalysisSetup(await (await extractEntry(file, entry)).text())).toEqual(expect.objectContaining({ tables: [spec] }));
    expect(setupPhrases({ targets: [], tables: [spec, spec], compare: null })).toEqual(["2 tables of your own"]);
  });
  it("is a section of the report, where it belongs", () => {
    const own = ownTablesSection(wholly(answerSlices(known, [BY_MONTH, { rows: "case:Gone", columns: null, show: "cases" }], true))!, longDuration)!;
    expect(own.blocks.map(({ kind }) => kind)).toEqual(["subheading", "picture", "table"]);
    const part = (id: string) => ({ id, title: id, blocks: [] }) as unknown as ReportSection;
    expect(withOwnTables([part("summary"), part("steps")], own).map(({ id }) => id)).toEqual(["summary", "tables", "steps"]); expect(ownTablesSection([], longDuration)).toBeNull();
  });
  it("puts many periods down a page, and the latest of them on a slide", () => {
    const wide = answer({ rows: "case:Region", columns: "started:week", show: "ofRow" }, true).cross!;
    expect(wide.names).toEqual(["week started", "Region"]); expect(wide.figure.id).toBe("ofColumn");
    const table = ownTablesSection([answer({ rows: "started:week", columns: null, show: "cases" }, true)], longDuration, 10)!.blocks.find((block) => block.kind === "table")!;
    expect(table.kind === "table" && table.rows).toHaveLength(11); expect(table.kind === "table" && table.rows.at(-1)![0]).toBe("All");
  });
});

describe("round LM-C230: the report as slides", () => {
  const picture = { kind: "picture" as const, svg: "<svg/>", width: 720, height: 200, alt: "A & B" };
  const report = (sections: ReportSection[], notes = ""): Report => ({ title: "Claims <2025>", about: [["claims.csv"]], notes, sections });
  const rows = (count: number) => Array.from({ length: count }, (_, i) => [`Row ${i} & more`, String(i)]);
  const table = (count: number) => ({ kind: "table" as const, columns: [{ header: "What" }, { header: "Cases", right: true }], rows: rows(count) });
  /** Where each thing on a slide ends, in points. */
  const bottoms = (xml: string) => [...xml.matchAll(/<a:off x="\d+" y="(\d+)"\/><a:ext cx="\d+" cy="(\d+)"\/>/g)].map(([, y, height]) => (Number(y) + Number(height)) / 12_700);
  it("has a slide a section, after one with the title", () => {
    const { slides } = reportSlides(report([{ id: "summary", title: "In short", blocks: [{ kind: "list", items: [["One ", { b: "two" }]] }] }, { id: "steps", title: "Steps", blocks: [table(3)] }], "Look here"));
    expect(slides).toHaveLength(3); expect(slides[0]).toContain("Claims &lt;2025&gt;"); expect(slides[0]).toContain("Look here"); expect(slides[1]).toContain("In short"); expect(slides[2]).toContain("Row 2 &amp; more");
  });
  it("goes on over as many slides as it takes, without leaving a row out or running off one", () => {
    const { slides } = reportSlides(report([{ id: "steps", title: "Steps", blocks: [{ kind: "subheading", text: "All of them" }, table(50), { kind: "list", items: Array.from({ length: 40 }, (_, i) => [`Item ${i}: ${"words ".repeat(20)}`]) }] }]));
    const all = slides.join("");
    for (let i = 0; i < 50; i++) expect(all.split(`Row ${i} &amp;`)).toHaveLength(2);
    for (let i = 0; i < 40; i++) expect(all.split(`Item ${i}:`)).toHaveLength(2);
    slides.forEach((slide) => bottoms(slide).forEach((bottom) => expect(bottom).toBeLessThanOrEqual(530)));
    expect(slides.filter((slide) => slide.includes("All of them")).length).toBeGreaterThan(2);
  });
  it("does not part a table that fits a slide, or leave a heading without what it heads", () => {
    const { slides } = reportSlides(report([{ id: "steps", title: "Steps", blocks: [picture, { kind: "subheading", text: "Below" }, table(12)] }]));
    expect(slides).toHaveLength(3); expect(slides[1]).not.toContain("Below"); expect(slides[2]).toContain("Below"); expect(slides[2]).toContain("Row 11");
  });
  it("gives long notes slides of their own", () => { const { slides } = reportSlides(report([], "All that is to say. ".repeat(300))); expect(slides.length).toBeGreaterThan(2); expect(slides[1]).toContain("Notes"); });
  it("writes a file with every part it names", async () => {
    const file = new File([await reportPptx(report([{ id: "map", title: "Map", blocks: [picture] }, { id: "steps", title: "Steps", blocks: [table(2), picture] }]), async () => new Uint8Array([1, 2, 3]))], "r.pptx");
    const entries = await archiveEntries(file), paths = entries.map(({ path }) => path), read = async (path: string) => (await extractEntry(file, entries.find((entry) => entry.path === path)!)).text();
    for (const path of paths.filter((path) => path.endsWith(".rels"))) {
      const folder = path.replace(/_rels\/[^/]*$/, "");
      for (const [, target] of (await read(path)).matchAll(/Target="([^"]+)"/g)) expect(paths).toContain(new URL(target, `http://x/${folder}`).pathname.slice(1));
    }
    for (const [, part] of (await read("[Content_Types].xml")).matchAll(/PartName="\/([^"]+)"/g)) expect(paths).toContain(part);
    expect(paths.filter((path) => path.startsWith("ppt/media/"))).toHaveLength(2);
    expect(await read("ppt/slides/_rels/slide3.xml.rels")).toContain("picture2.png");
  });
});
