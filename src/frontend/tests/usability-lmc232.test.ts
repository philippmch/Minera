import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { chosenAmount } from "../src/case-amounts";
import { caseSpanSlices, groupingSlices } from "../src/case-groups";
import { runningCaseSlices } from "../src/case-target";
import { answerSlices } from "../src/components/useTables";
import { crossBars } from "../src/cross-bars";
import { changeText, changeWords, periodsBack } from "../src/cross-change";
import { crossChart } from "../src/cross-chart";
import { drawnBars, drawnFigures } from "../src/cross-nest";
import { stepSideSlices } from "../src/cross-steps";
import { crossSheets, crossTableSlices, figureChoices, figureSlices, isAll, rowsHead, shades, tableDimensionSlices, tableNotes, tableTitle, type CrossTable, type TableFacts, type TableSpec } from "../src/cross-table";
import { casesOfLogSlices } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { followTables, readTables, sameTable } from "../src/own-tables";
import { ownTablesSection } from "../src/own-tables-report";
import { slowWorkers, type StepDurationStandOut } from "../src/path-reasons";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

// Round LM-C232: rows within rows, the change against the period before, and the steps of one name.

const NAMES = ["Received", "Checked", "Paid"], HOUR = 3_600_000, DAY = 24 * HOUR;
/** Claims from 1 January 2024 to 12 March 2025: in the n-th month (from 0) 10 + n of them, one a day; checked by Ben or Cleo a day later, paid after 2 to 4 days. */
const MONTHS = Array.from({ length: 15 }, (_, n) => ({ n, start: Date.UTC(2024, n, 1, 9), claims: n === 14 ? 8 : 10 + n }));
const claims = MONTHS.flatMap(({ n, start, claims }) => Array.from({ length: claims }, (_, i) => ({ month: n, at: start + i * DAY, region: i % 3 ? "North" : "South", team: ["Car", "Home", "Pet"][(i * 7 + n) % 3], amount: 100 + i, checker: i % 4 ? "Ben" : "Cleo", days: 2 + i % 3 })));
const traces = claims.map((claim, index) => {
  const event = (activity: number, time: number, resource: string) => ({ activity, timestamp: new Date(time).toISOString(), resource, attributes: {} });
  return { case_id: `C${index}`, attributes: { Region: claim.region, Team: claim.team, Amount: String(claim.amount) }, events: [event(0, claim.at, "Ana"), event(1, claim.at + DAY, claim.checker), event(2, claim.at + claim.days * DAY, "Ana")] };
}) as unknown as Trace[];

function setUp(cases: readonly Trace[]) {
  const table = wholly(casesOfLogSlices(cases, NAMES)), running = wholly(runningCaseSlices(table)), spans = wholly(caseSpanSlices(table, calendarSeconds));
  const groupings = wholly(groupingSlices(cases, table, attributeBreakdowns(cases), { measure: calendarSeconds, clock: UTC_CLOCK, duration: longDuration, since: null, targets: [], rules: [], running }));
  const facts: TableFacts = { table, spans, running, measure: calendarSeconds, working: false, targets: [], rules: [], amount: chosenAmount(table.amounts, []) };
  return { facts, dimensions: wholly(tableDimensionSlices(groupings, spans, running, UTC_CLOCK)), stepSides: wholly(stepSideSlices(table, groupings, UTC_CLOCK)) };
}
const known = setUp(traces);
const answer = (spec: TableSpec, page = false, from = known) => wholly(answerSlices(from, [spec], page))![0];
const cross = (spec: TableSpec, from = known): CrossTable => answer(spec, false, from).cross!;
const byName = (found: CrossTable, ...names: string[]) => { const [outer, inner] = names, row = found.rows.findIndex((line) => line.name === outer && line.inside === undefined); return inner === undefined ? row : found.rows.findIndex((line) => line.inside === row && line.name === inner); };
const middle = (values: number[]) => { const own = [...values].sort((a, b) => a - b), half = own.length / 2; return own.length % 2 ? own[Math.floor(half)] : (own[half - 1] + own[half]) / 2; };

describe("round LM-C232: rows within rows", () => {
  const NEST: TableSpec = { rows: "case:Region", within: "case:Team", columns: null, show: "cases", more: [{ show: "median" }, { show: "total" }] };
  it("has the teams of each region under it, counted one by one", () => {
    const found = cross(NEST);
    expect(rowsHead(found)).toBe("Region, Team"); expect(tableTitle(found)).toMatch(/ by Region and Team$/);
    for (const region of ["North", "South"]) {
      const own = claims.filter((claim) => claim.region === region), row = byName(found, region);
      expect(found.cells[row][0].value).toBe(own.length); expect(found.cells[row][2].value).toBe(own.reduce((sum, claim) => sum + claim.amount, 0));
      for (const team of ["Car", "Home", "Pet"]) {
        const part = own.filter((claim) => claim.team === team), at = byName(found, region, team);
        expect(found.cells[at][0].value).toBe(part.length); expect(found.cells[at][1].value).toBe(middle(part.map(({ days }) => days * 86_400))); expect(found.cells[at][2].value).toBe(part.reduce((sum, claim) => sum + claim.amount, 0));
        expect(traces.filter((_, index) => found.rows[at].holds(index)).length).toBe(part.length);
        expect(found.rows[at].parts).toHaveLength(2);
      }
    }
    expect(found.cells.at(-1)![0].value).toBe(claims.length);
  });
  it("tells what is in the others too", () => {
    const of = (id: string) => known.dimensions.find((dimension) => dimension.id === id)!, found = wholly(crossTableSlices(known.facts, of("case:Team"), null, wholly(figureSlices(known.facts, { show: "cases" }))!, [1, 1], undefined, { within: of("case:Region") }));
    const north = byName(found, "Others", "North"), south = byName(found, "Others", "South");
    expect(found.cells[north][0].value + found.cells[south][0].value).toBe(found.cells[byName(found, "Others")][0].value); expect(found.cells[north][0].value).toBeGreaterThan(0);
    expect(traces.filter((_, index) => found.rows[north].holds(index)).length).toBe(found.cells[north][0].value);
  });
  it("goes with columns, and lists only rows with cases", () => {
    const found = cross({ rows: "started:month", within: "case:Team", columns: "case:Region", show: "cases" }, setUp(traces.filter((_, index) => !(claims[index].month === 3 && claims[index].team === "Pet"))));
    expect(byName(found, "Apr 2024", "Pet")).toBe(-1); expect(byName(found, "May 2024", "Pet")).toBeGreaterThan(0);
    const south = found.columns.findIndex(({ name }) => name === "South");
    expect(found.cells[byName(found, "May 2024", "Pet")][south].value).toBe(claims.filter((claim) => claim.month === 4 && claim.team === "Pet" && claim.region === "South").length);
    expect(tableTitle(found)).toBe("Number of cases by month started, Team and Region");
  });
  it("tells the share of the row a row is under", () => {
    const found = cross({ ...NEST, show: "ofGroup", more: undefined }), north = claims.filter(({ region }) => region === "North");
    expect(found.cells[byName(found, "North", "Car")][0].value).toBeCloseTo(north.filter(({ team }) => team === "Car").length / north.length);
    expect(found.cells[byName(found, "North")][0].value).toBeCloseTo(north.length / claims.length);
    expect(figureChoices(known.facts, true)[0].items.map(({ id }) => id)).toContain("ofGroup"); expect(figureChoices(known.facts)[0].items.map(({ id }) => id)).not.toContain("ofGroup");
    const [drawn] = drawnFigures(found); expect(drawn.cross.figure.how).toBe("ofRow");
  });
  it("shades teams beside teams", () => { const found = cross({ ...NEST, more: undefined }), depth = shades(found); expect(depth).toHaveLength(found.rows.length - 1); expect(Math.max(...found.rows.slice(0, -1).flatMap((line, row) => line.inside === undefined ? [] : depth[row]))).toBe(1); });
  it("is drawn as a pile a month, each piece the cell it stands for", () => {
    const found = cross({ rows: "started:month", within: "case:Region", columns: null, show: "cases" }), [drawn] = drawnFigures(found), chart = crossChart(drawn.cross)!;
    expect(chart.stacked).toBe(true); expect(chart.series.map(({ name }) => name).sort()).toEqual(["North", "South"]);
    const south = chart.series.find(({ name }) => name === "South")!;
    expect(south.points[4]!.value).toBe(claims.filter(({ month, region }) => month === 4 && region === "South").length);
    const [row, column] = drawn.at(4, south.line); expect([row, column]).toEqual([byName(found, "May 2024", "South"), 0]);
    expect(drawn.at(4, drawn.cross.columns.length - 1)).toEqual([byName(found, "May 2024"), 0]);
  });
  it("is drawn as bars where it is not over time", () => {
    const one = drawnBars(cross({ ...NEST, more: undefined })), bars = crossBars(one.cross, longDuration)!;
    expect(bars.series).toHaveLength(3); expect(bars.rows).toHaveLength(2); expect(bars.fields[0].marks.reduce((sum, mark) => sum + mark.to - mark.from, 0)).toBe(claims.length);
    expect(crossBars(drawnBars(cross(NEST)).cross, longDuration)!.fields).toHaveLength(3);
  });
  it("takes the place of the rows where the cases are all alike by these", () => {
    const { cross: found, alike } = answer(NEST, false, setUp(traces.filter((_, index) => claims[index].region === "South")));
    expect(alike).toEqual(["case:Region"]); expect(found!.nest).toBeUndefined(); expect(found!.names[0]).toBe("Team");
  });
  it("is a column of its own in a spreadsheet, and set in on a page", () => {
    const [sheet] = crossSheets(cross(NEST), false);
    expect(sheet.columns.slice(0, 2).map(({ header }) => header)).toEqual(["Region", "Team"]); expect([...sheet.rows][0].slice(0, 2)).toEqual([expect.any(String), "All"]);
    const section = ownTablesSection([answer({ rows: "started:month", within: "case:Region", columns: null, show: "cases" }, true)], longDuration, 12)!, table = section.blocks.find(({ kind }) => kind === "table") as { rows: string[][] };
    // Six of the fifteen months, each with its two regions, and all of them.
    expect(table.rows).toHaveLength(6 * 3 + 1); expect(table.rows[0][0]).toBe("Oct 2024"); expect(table.rows[1][0]).toMatch(/^\u2003(North|South)$/); expect(table.rows.at(-2)![0]).toMatch(/^\u2003/);
    expect(JSON.stringify(section.blocks)).toContain("The latest 6 of 15 rows and what is within them");
  });
});

describe("round LM-C232: the change against the period before", () => {
  const MONTHLY: TableSpec = { rows: "started:month", columns: null, show: "cases", change: "before" };
  it("compares each month with the one before, but no part of one", () => {
    const found = cross(MONTHLY), { cells, notes } = found.change!;
    expect(cells[0][0]).toBeNaN(); expect(cells[1][0]).toBeCloseTo(11 / 10 - 1); expect(cells[13][0]).toBeCloseTo(23 / 22 - 1);
    // The log ends on 11 March.
    expect(cells[14][0]).toBeNaN(); expect(notes.join(" ")).toContain("does not hold the whole of the last month"); expect(cells[15][0]).toBeNaN();
    expect(tableTitle(found)).toBe("Number of cases by month started, against the month before");
  });
  it("compares with a year before", () => {
    const { cells } = cross({ ...MONTHLY, change: "year" }).change!;
    expect(cells[11][0]).toBeNaN(); expect(cells[12][0]).toBeCloseTo(22 / 10 - 1); expect(cells[13][0]).toBeCloseTo(23 / 11 - 1);
  });
  it("compares a row within a month with the same one a month before", () => {
    const found = cross({ ...MONTHLY, within: "case:Region" }), of = (month: number) => claims.filter((claim) => claim.month === month && claim.region === "North").length;
    expect(found.change!.cells[byName(found, "Dec 2024", "North")][0]).toBeCloseTo(of(11) / of(10) - 1);
  });
  it("compares periods across, and those within rows", () => {
    const beside = cross({ rows: "case:Region", columns: "started:month", show: "cases", change: "before" }), north = byName(beside, "North"), of = (month: number) => claims.filter((claim) => claim.month === month && claim.region === "North").length;
    expect(beside.change!.cells[north][11]).toBeCloseTo(of(11) / of(10) - 1);
    const under = cross({ rows: "case:Region", within: "started:month", columns: null, show: "cases", change: "before" });
    expect(under.change!.cells[byName(under, "North", "Dec 2024")][0]).toBeCloseTo(of(11) / of(10) - 1); expect(under.change!.cells[byName(under, "North")][0]).toBeNaN();
  });
  it("is in points for shares, and has none of a few cases", () => {
    const found = cross({ ...MONTHLY, columns: "case:Region", show: "ofRow" }), column = found.columns.findIndex(({ name }) => name === "North");
    expect(found.change!.cells[1].at(-1)).toBeNaN(); expect(found.change!.cells[1][column]).toBeCloseTo(found.cells[1][column].value - found.cells[0][column].value); expect(tableNotes(found).join(" ")).toContain("in percentage points (pts)");
    const few = cross({ ...MONTHLY, columns: "case:Region" }), south = few.columns.findIndex(({ name }) => name === "South");
    // Four claims of the South in January.
    expect(few.cells[0][south].value).toBe(4); expect(few.change!.cells[1][south]).toBeNaN(); expect(tableNotes(few).join(" ")).toContain("that one was of fewer than ten");
  });
  it("does not compare the share a part of a month has of all months", () => {
    const { cells } = cross({ ...MONTHLY, show: "ofColumn" }).change!; expect(cells[14][0]).toBeNaN(); expect(cells[13][0]).toBeCloseTo(1 / claims.length);
    const nested = cross({ ...MONTHLY, within: "case:Region", show: "ofGroup" }); expect(nested.change!.cells[byName(nested, "Mar 2025")][0]).toBeNaN(); expect(nested.change!.cells[byName(nested, "Mar 2025", "North")][0]).not.toBeNaN();
  });
  it("is told of each of several figures", () => {
    const found = cross({ ...MONTHLY, more: [{ show: "median" }, { show: "total" }, { show: "through", step: "Checked" }] }), change = found.change!;
    expect(change.cells[1]).toHaveLength(4); expect(change.cells[1][3]).toBe(0); expect(change.notes[0]).toContain("for shares in percentage points (pts)"); expect(change.notes.filter((note) => note.startsWith("The small figures"))).toHaveLength(1);
    const [sheet] = crossSheets(found, false); expect(sheet.columns).toHaveLength(9); expect(sheet.columns[2].header).toBe("Number of cases: change against the month before");
    expect(crossSheets(cross(MONTHLY), false).map(({ name }) => name)).toEqual(["Number of cases", "Change against the month before"]);
  });
  it("is said in words", () => {
    const of = (kind: "count" | "share") => ({ kind }) as Parameters<typeof changeText>[0];
    expect([changeText(of("count"), 0.123), changeText(of("count"), -0.5), changeText(of("count"), 0.001), changeText(of("share"), 0.031), changeText(of("share"), -0.24), changeText(of("count"), NaN)]).toEqual(["+12%", "−50%", "±0%", "+3.1 pts", "−24 pts", ""]);
    expect(changeWords("week", "year")).toBe("the same week a year before");
    const month = known.dimensions.find(({ id }) => id === "started:month")!, year = known.dimensions.find(({ id }) => id === "started:year")!, region = known.dimensions.find(({ id }) => id === "case:Region")!;
    expect([periodsBack(month, "before"), periodsBack(month, "year"), periodsBack(year, "before"), periodsBack(year, "year"), periodsBack(region, "before")]).toEqual([1, 12, 1, null, null]);
  });
  it("stands beside the figure on a page", () => {
    const section = ownTablesSection([answer(MONTHLY, true)], longDuration)!, table = section.blocks.find(({ kind }) => kind === "table") as { rows: string[][] };
    expect(table.rows[1]).toEqual(["Feb 2024", "11, +10%"]); expect(table.rows[0]).toEqual(["Jan 2024", "10"]);
  });
});

describe("round LM-C232: the steps of one name", () => {
  const CHECKS: TableSpec = { count: "steps", only: "Checked", rows: "step:who", columns: "done:month", show: "steps" };
  it("counts them alone, by those who did them", () => {
    const found = cross(CHECKS);
    expect(found.rows.filter((line) => !isAll(line)).map(({ name }) => name)).toEqual(["Ben", "Cleo"]);
    expect(found.cells[0].at(-1)!.value).toBe(claims.filter(({ checker }) => checker === "Ben").length); expect(found.cells.at(-1)!.at(-1)!.value).toBe(claims.length);
    expect(tableTitle(found)).toBe("Number of steps, “Checked” only, by who did it and month done");
  });
  it("tells their waits and shares", () => {
    const found = cross({ ...CHECKS, columns: null, show: "wait", more: [{ show: "ofColumn" }] });
    expect(found.cells[0][0].value).toBe(86_400); expect(found.cells[0][1].value).toBeCloseTo(claims.filter(({ checker }) => checker === "Ben").length / claims.length);
  });
  it("is nothing where no case has the step", () => { expect(answer({ ...CHECKS, only: "Refused" }).cross).toBeNull(); });
});

describe("round LM-C232: who takes longer for a step", () => {
  it("is told where it is notably longer, not where a large log is merely sure of it", () => {
    const own = (median: number, name = "org:resource") => ({ step: 0, reason: { kind: "value", level: "event", name, value: "Ana", short: "Ana", median, othersMedian: 720 } }) as unknown as StepDurationStandOut;
    expect(slowWorkers([own(840), own(900), own(1_260), own(1_260, "Room")]).map(({ reason }) => "median" in reason && reason.median)).toEqual([900, 1_260]);
  });
});

describe("round LM-C232: kept tables", () => {
  const table: TableSpec = { count: "steps", only: "Checked", rows: "done:month", columns: null, within: "step:who", show: "steps", change: "year" };
  it("are read as they were written, without what cannot be read", () => {
    expect(readTables(JSON.parse(JSON.stringify([table])))).toEqual([table]);
    expect(readTables([{ ...table, change: "week", within: 3, only: null }])).toEqual([{ count: "steps", rows: "done:month", columns: null, show: "steps" }]);
    expect(sameTable(table, { ...table, change: undefined })).toBe(false); expect(sameTable(table, { ...table, within: undefined })).toBe(false); expect(sameTable(table, { ...table, only: "Paid" })).toBe(false);
  });
  it("follow a step's new name", () => { expect(followTables([table], (name) => name === "Checked" ? ["Looked at"] : [name])[0].only).toBe("Looked at"); });
});
