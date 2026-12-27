import { beforeEach, describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { chosenAmount } from "../src/case-amounts";
import { caseSpanSlices, groupingSlices } from "../src/case-groups";
import { runningCaseSlices, RUNNING } from "../src/case-target";
import { besideCell, CELL, cellGrouping, pickCell } from "../src/compared-cell";
import { answerSlices } from "../src/components/useTables";
import { barPlaces, barTicks, crossBars } from "../src/cross-bars";
import { crossChart } from "../src/cross-chart";
import { firstStepTable, stepCaseWords, stepFigureChoices, stepSideSlices } from "../src/cross-steps";
import { cellText, crossSheets, figuresOf, isAll, oneFigure, readsShort, shades, showsAll, tableDimensionSlices, tableNotes, tableTitle, type CrossTable, type TableFacts, type TableSpec } from "../src/cross-table";
import { casesOfLogSlices } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { followTables, readTables, sameTable, tableKey } from "../src/own-tables";
import { ownTablesSection } from "../src/own-tables-report";
import type { Report } from "../src/report";
import { reportSlides } from "../src/report-pptx";
import { barsPicture } from "../src/report-pictures";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

// Round LM-C231: tables with several figures side by side, of the cases open at the end of each month, and of the steps.

const NAMES = ["Received", "Checked", "Paid"], HOUR = 3_600_000, DAY = 24 * HOUR;
/** 60 claims, one every second day from 2 January 2025, checked after a day and paid after two; those of the South after forty. The last three of the South are not paid yet. */
const START = Date.UTC(2025, 0, 2, 9), LOG_END = START + 59 * 2 * DAY + 2 * DAY;
const traces = Array.from({ length: 60 }, (_, i) => {
  const at = START + i * 2 * DAY, south = i % 2 === 1, paid = at + (south ? 40 : 2) * DAY;
  const event = (activity: number, time: number, resource: string, team: string) => ({ activity, timestamp: new Date(time).toISOString(), resource, attributes: { Team: team, start_timestamp: new Date(time - 30 * 60_000).toISOString() } });
  return { case_id: `C${i}`, attributes: { Region: south ? "South" : "North", Amount: String(100 + i) }, events: [event(0, at, i % 3 ? "Ana" : "Dora", "Desk"), event(1, at + DAY, "Ben", i % 4 ? "Desk" : "Back office"), ...(paid <= LOG_END ? [event(2, paid, "Ana", "Back office")] : [])] };
}) as unknown as Trace[];

function setUp(cases: readonly Trace[] = traces) {
  const table = wholly(casesOfLogSlices(cases, NAMES)), running = wholly(runningCaseSlices(table)), spans = wholly(caseSpanSlices(table, calendarSeconds));
  const groupings = wholly(groupingSlices(cases, table, attributeBreakdowns(cases), { measure: calendarSeconds, clock: UTC_CLOCK, duration: longDuration, since: null, targets: [], rules: [], running }));
  const facts: TableFacts = { table, spans, running, measure: calendarSeconds, working: false, targets: [], rules: [], amount: chosenAmount(table.amounts, []) };
  return { facts, dimensions: wholly(tableDimensionSlices(groupings, spans, running, UTC_CLOCK)), stepSides: wholly(stepSideSlices(table, groupings, UTC_CLOCK)) };
}
const known = setUp(), { table, running } = known.facts;
const cross = (spec: TableSpec, page = false, from = known): CrossTable => wholly(answerSlices(from, [spec], page))![0].cross!;
const names = (lines: readonly { name: string }[]) => lines.map(({ name }) => name);
const column = (found: CrossTable, at: number) => found.cells.map((row) => row[at].value);

describe("round LM-C231: cases open at the end of each month", () => {
  const OPEN: TableSpec = { rows: "open:month", columns: "case:Region", show: "cases" };
  /** Read one by one: started by the end of the month, and not over by then. */
  const byHand = (until: number, region?: string) => traces.map((trace, index) => ({ trace, index })).filter(({ trace, index }) => {
    const times = trace.events.map((event) => Date.parse(event.timestamp as string)), own = (trace.attributes as Record<string, string>).Region;
    return (!region || own === region) && times[0] - HOUR < until && (running[index] === RUNNING || times.at(-1)! >= until);
  });
  const ENDS = [Date.UTC(2025, 1, 1), Date.UTC(2025, 2, 1), Date.UTC(2025, 3, 1), Date.UTC(2025, 4, 1), LOG_END + 1];
  it("counts each case at the end of every month it was open at", () => {
    const found = cross(OPEN), at = names(found.columns);
    expect(names(found.rows).slice(0, -1)).toEqual(["Jan 2025", "Feb 2025", "Mar 2025", "Apr 2025", "May 2025"].slice(0, found.rows.length - 1));
    found.rows.slice(0, -1).forEach((_, row) => {
      const until = Math.min(ENDS[row], LOG_END + 1);
      expect(found.cells[row][at.indexOf("All")].cases).toBe(byHand(until).length);
      expect(found.cells[row][at.indexOf("South")].cases).toBe(byHand(until, "South").length);
      expect(table.ids.filter((_, index) => found.rows[row].holds(index))).toEqual(byHand(until).map(({ trace }) => trace.case_id));
    });
  });
  it("shows no line of all of them, nor one of cases that were never open then", () => {
    const found = cross(OPEN); expect(showsAll(found, 0)).toBe(false); expect(showsAll(found, 1)).toBe(true);
    expect(found.rows.filter(isAll)).toHaveLength(1); expect(names(found.rows)).not.toContain("None of them");
    expect(crossSheets(found, false)[0].rows).toHaveLength(found.rows.length - 1);
    const turned = cross({ rows: "case:Region", columns: "open:month", show: "cases" }); expect(showsAll(turned, 1)).toBe(false); expect(crossSheets(turned, false)[0].columns).toHaveLength(turned.columns.length);
  });
  it("says how long they had been open by then", () => {
    const found = cross({ ...OPEN, show: "mean" }), all = found.columns.length - 1, own = byHand(ENDS[1]);
    const mean = own.reduce((sum, { index }) => sum + (ENDS[1] - known.facts.spans.first[index]) / 1000, 0) / own.length;
    expect(found.cells[1][all].value).toBeCloseTo(mean, 3); expect(found.figure.label).toBe("Average time open"); expect(readsShort(found, 0, found.rows.length - 2)).toBe(false);
  });
  it("adds up what they are worth", () => {
    const found = cross({ ...OPEN, show: "total" }), all = found.columns.length - 1;
    expect(found.cells[0][all].value).toBe(byHand(ENDS[0]).reduce((sum, { index }) => sum + 100 + index, 0));
  });
  it("is told in words", () => {
    expect(tableTitle(cross(OPEN))).toBe("Cases open at the end of each month, by Region"); expect(tableTitle(cross({ ...OPEN, columns: null }))).toBe("Cases open at the end of each month");
    expect(tableTitle(cross({ ...OPEN, show: "median" }))).toBe("Typical time open so far, of the cases open at the end of each month, by Region");
    expect(cross(OPEN).rows[1].words).toBe("cases open at the end of Feb 2025"); expect(tableNotes(cross(OPEN)).join(" ")).toContain("at the end of every month it was open at"); expect(tableNotes(cross(OPEN)).join(" ")).not.toContain("add up to more");
  });
  it("is drawn on top of each other, as the regions add up to all", () => { const chart = crossChart(cross(OPEN))!; expect(chart.stacked).toBe(true); expect(chart.series.map(({ name }) => name).sort()).toEqual(["North", "South"]); });
});

describe("round LM-C231: several figures side by side", () => {
  const THREE: TableSpec = { rows: "case:Region", columns: null, show: "cases", more: [{ show: "median" }, { show: "through", step: "Paid" }] };
  it("has a column a figure, each as in a table of its own", () => {
    const found = cross(THREE);
    expect(found.figures!.map(({ id }) => id)).toEqual(["cases", "median", "through"]);
    figuresOf(THREE).forEach((figure, at) => { const alone = cross({ rows: "case:Region", columns: null, ...figure }); expect(column(found, at)).toEqual(column(alone, 0)); expect(oneFigure(found, at).cells).toEqual(alone.cells); expect(shades(found).map((row) => row[at])).toEqual(shades(alone).map(([own]) => own)); });
    expect(tableTitle(found)).toBe("Number of cases, typical duration and share that goes through “Paid” by Region");
  });
  it("leaves the further figures out where something stands across, and one that is gone", () => {
    expect(cross({ ...THREE, columns: "started:month" }).figures).toBeUndefined();
    expect(cross({ ...THREE, more: [{ show: "through", step: "Gone" }, { show: "median" }] }).figures!.map(({ id }) => id)).toEqual(["cases", "median"]);
    expect(cross({ ...THREE, more: [] }).figures).toBeUndefined();
  });
  it("gives a spreadsheet one table, each figure in its own kind", () => {
    const [sheet, ...rest] = crossSheets(cross(THREE), false); expect(rest).toEqual([]);
    expect(sheet.columns.map(({ kind }) => kind)).toEqual([undefined, "count", "hours", "percent"]); expect(sheet.columns[2].header).toBe("Typical duration (hours)");
    expect(crossSheets(cross({ ...THREE, show: "mean", more: [{ show: "median" }] }), false)[0].columns.at(-1)!.header).toBe("Number of cases");
  });
  it("is kept with its figures, and follows a step's new name", () => {
    expect(readTables(JSON.parse(JSON.stringify([THREE])))).toEqual([THREE]); expect(sameTable(THREE, { ...THREE, more: THREE.more!.slice(1) })).toBe(false);
    expect(readTables([{ ...THREE, more: [3, null, { show: 1 }, { show: "median", step: 4 }], count: "rows" }])).toEqual([{ rows: "case:Region", columns: null, show: "cases", more: [{ show: "median" }] }]);
    expect(followTables([THREE], (name) => name === "Paid" ? ["Settled"] : [name])[0].more![1]).toEqual({ show: "through", step: "Settled" });
    const same = [THREE]; expect(followTables(same, (name) => [name])).toBe(same);
    // Tables kept before this round are the same tables.
    expect(tableKey({ rows: "a", columns: null, show: "cases" })).toBe(tableKey({ rows: "a", columns: null, show: "cases", more: [] }));
  });
  it("is drawn in the report: a picture a figure over time, else one of bars", () => {
    const kinds = (spec: TableSpec) => ownTablesSection([{ spec, alike: [], cross: cross(spec, true) }], longDuration)!.blocks.map(({ kind }) => kind);
    expect(kinds({ ...THREE, rows: "started:month" }).filter((kind) => kind === "picture")).toHaveLength(3); expect(kinds(THREE).filter((kind) => kind === "picture")).toHaveLength(1);
  });
});

describe("round LM-C231: a table of the steps", () => {
  const events = traces.flatMap((trace, index) => trace.events.map((event, at) => ({ ...event, index, at, team: (event as unknown as { attributes: Record<string, string> }).attributes.Team })));
  const WHO: TableSpec = { count: "steps", rows: "step:who", columns: "step:name", show: "steps" };
  it("offers when a step was done, which it is, by whom and with what, and its case's columns", () => {
    const ids = known.stepSides.dimensions.map(({ id }) => id);
    expect(ids).toEqual(expect.arrayContaining(["done:month", "done:week", "step:name", "step:who", "step:weekday", "step:Team", "case:Region"]));
    expect(ids).not.toContain("event:Team"); expect(new Set(ids).size).toBe(ids.length);
    expect(firstStepTable(known.stepSides.dimensions)).toEqual({ count: "steps", rows: "done:month", columns: "step:who", show: "steps" });
    expect(stepFigureChoices(known.facts).flatMap(({ items }) => items.map(({ id }) => id))).toEqual(expect.arrayContaining(["people", "work", "worked"]));
  });
  it("counts every step once", () => {
    const found = cross(WHO); expect(found.steps).toBe(true); expect(found.cells.at(-1)!.at(-1)!.cases).toBe(events.length);
    found.rows.slice(0, -1).forEach((row, at) => found.columns.slice(0, -1).forEach((step, beside) => expect(found.cells[at][beside].cases).toBe(events.filter((event) => event.resource === row.name && NAMES[event.activity] === step.name).length)));
    expect(tableTitle(found)).toBe("Number of steps by who did it and step");
  });
  it("tells them apart by the team that did them, not by their case's", () => {
    const found = cross({ ...WHO, rows: "step:Team", columns: "case:Region" }), row = names(found.rows).indexOf("Back office");
    expect(found.cells[row].at(-1)!.cases).toBe(events.filter(({ team }) => team === "Back office").length);
    expect(found.cells[row][names(found.columns).indexOf("South")].cases).toBe(events.filter(({ team, index }) => team === "Back office" && index % 2).length);
  });
  it("counts the different cases and people, and the steps a case", () => {
    const found = cross({ count: "steps", rows: "step:Team", columns: null, show: "inCases", more: [{ show: "people" }, { show: "perCase" }] }), back = names(found.rows).indexOf("Back office"), own = events.filter(({ team }) => team === "Back office");
    expect(found.cells[back].map(({ value }) => value)).toEqual([new Set(own.map(({ index }) => index)).size, new Set(own.map(({ resource }) => resource)).size, own.length / new Set(own.map(({ index }) => index)).size]);
    expect(column(found, 0).at(-1)).toBe(60); expect(column(found, 1).at(-1)).toBe(3);
  });
  it("tells how long steps wait and take, and the hours that went into them", () => {
    const found = cross({ count: "steps", rows: "step:name", columns: null, show: "wait", more: [{ show: "work" }, { show: "worked" }] }), checked = names(found.rows).indexOf("Checked"), received = names(found.rows).indexOf("Received");
    expect(found.cells[checked][0].value).toBe(86_400 - 1_800); expect(found.cells[received][0].value).toBeNaN();
    expect(found.cells[checked][1].value).toBe(1_800); expect(found.cells[checked][2].value).toBe(60 * 1_800); expect(cellText(found.figures![2], found.cells[checked][2], longDuration)).toBe("30 h");
  });
  it("is worked out once it is known what steps are told apart by", () => { expect(wholly(answerSlices({ ...known, stepSides: null }, [WHO]))).toBeNull(); expect(wholly(answerSlices({ ...known, stepSides: null }, [{ rows: "case:Region", columns: null, show: "cases" }]))).toHaveLength(1); });
  it("names the cases of a cell", () => {
    expect(stepCaseWords(["“Checked”", "by Ben"])).toBe("cases with “Checked” by Ben"); expect(stepCaseWords(["done in Jan 2025", "“Checked”"])).toBe("cases with “Checked” done in Jan 2025");
    expect(stepCaseWords(["done in Jan 2025", "by Ben"])).toBe("cases with a step done in Jan 2025, by Ben"); expect(stepCaseWords(["cases with Region “South”", "by Ben"])).toBe("cases with Region “South” that have a step by Ben"); expect(stepCaseWords(["cases with Region “South”"])).toBe("cases with Region “South”");
  });
});

describe("round LM-C231: bars", () => {
  it("puts parts that add up on top of each other", () => {
    const found = cross({ count: "steps", rows: "step:who", columns: "step:name", show: "steps" }), bars = crossBars(found, longDuration)!, [field] = bars.fields;
    expect(field.dots).toBe(false); bars.rows.forEach(({ line }, row) => { const own = field.marks.filter((mark) => mark.row === row); expect(own.reduce((sum, { from, to }) => sum + to - from, 0)).toBe(found.cells[line].at(-1)!.value); own.slice(1).forEach((mark, at) => expect(mark.from).toBe(own[at].to)); });
    expect(barTicks(field)).toEqual([]);
  });
  it("sets figures that do not add up beside each other as dots", () => { const [field] = crossBars(cross({ rows: "resource", columns: "case:Region", show: "median" }), longDuration)?.fields ?? []; expect(field.dots).toBe(true); expect(barTicks(field)).toHaveLength(2); });
  it("keeps bars and their words within their field", () => {
    const bars = crossBars(cross({ rows: "case:Region", columns: null, show: "cases", more: [{ show: "median" }] }), longDuration)!; expect(bars.fields).toHaveLength(2);
    for (const field of bars.fields) { const place = barPlaces(field, 100, 400, 8); expect(place(0)).toBe(100); field.words.forEach((words) => expect(place(field.top) + 6 + words!.length * 6).toBeLessThanOrEqual(400)); }
    expect(barsPicture(bars, "Two", longDuration).svg).not.toMatch(/NaN|undefined/);
  });
  it("has none over time, nor of one row", () => { expect(crossBars(cross({ rows: "started:month", columns: null, show: "cases" }), longDuration)).toBeNull(); expect(crossBars(cross({ rows: "case:Region", columns: "started:month", show: "cases" }), longDuration)).toBeNull(); });
});

describe("round LM-C231: a cell's cases compared with the others", () => {
  beforeEach(() => pickCell("log", { ids: ["C1", "C3"], words: "cases with Region “South”", by: ["case:Region", "step:who"], step: "Paid" }));
  it("is a group of its own, without quotes in its name", () => {
    const own = cellGrouping({ ids: new Set(["C1", "C3", "gone"]), words: "cases with Region “South”", step: "Paid" }, table)!;
    expect(own.groups).toHaveLength(1); expect(own.groups[0]).toMatchObject({ id: CELL, cases: 2, given: 2, name: { short: "Cases with Region South", words: "cases with Region “South”" } });
    expect(table.ids.filter((_, index) => own.groups[0].holds(index))).toEqual(["C1", "C3"]);
    expect(cellGrouping({ ids: new Set(["gone"]), words: "" }, table)).toBeNull(); expect(cellGrouping({ ids: new Set(table.ids), words: "" }, table)).toBeNull();
  });
  it("does not tell what was picked as a finding", () => {
    const beside = besideCell(table, [{ id: "case:Region" }, { id: "case:Other" }] as never);
    expect([...table.columns!.keys()]).toContain("case:Region"); expect([...beside.table.columns!.keys()]).not.toContain("case:Region"); expect(beside.missing).toHaveLength(1); expect(beside.by).toBe("resource");
  });
});

describe("round LM-C231: slides", () => {
  const slidesOf = (items: number) => reportSlides({ title: "T", about: [], notes: "", sections: [{ id: "summary", title: "In short", blocks: [{ kind: "list", items: Array.from({ length: items }, (_, at) => [`Line ${at}`]) }] }] } as unknown as Report).slides.filter((slide) => slide.includes("Line "));
  it("leave no line alone on the next one", () => { for (let items = 8; items < 40; items++) { const last = slidesOf(items); if (last.length > 1) expect(last.at(-1)!.match(/Line \d+/g)!.length, `${items} lines`).toBeGreaterThan(1); } });
});
