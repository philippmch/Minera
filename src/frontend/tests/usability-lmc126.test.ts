// Round LM-C126: the amount from which on a step is taken, subtotals between the rows of a sheet, and notes on a few cases in one line.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { stoodFor } from "../src/case-worth";
import { CaseEndNotes } from "../src/components/OpenCasesNote";
import { closingText, subtotalRows, withoutClosing } from "../src/csv-closing";
import { describeFilters } from "../src/filter-summary";
import { clockText, clockWall, UTC_CLOCK } from "../src/log-clock";
import { bandLabel, numberBandsOf } from "../src/number-bands";
import { caseEndings } from "../src/open-cases";
import { outcomeShares, outcomeStandOutSlices } from "../src/outcomes";
import { logCasesSlices } from "../src/over-time";
import { reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { stepLimitSlices } from "../src/step-limits";
import { longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";
import { whereLongerSlices } from "../src/where-longer";
import { sheetsTable } from "../src/xlsx-table";

const HOUR = 3_600_000, NAMES = ["Submitted", "Manager approval", "Director approval", "Paid", "Withdrawn"];
const [SUBMITTED, MANAGER, DIRECTOR, PAID, WITHDRAWN] = NAMES.map((_, at) => at);
/** A number from 0 to 1 for each case that follows no pattern of the others. */
const chance = (at: number, seed: number) => { const value = Math.sin(at * 12.9898 + seed * 78.233) * 43758.5453; return value - Math.floor(value); };
const claims = (count: number, amount: (at: number) => number, steps: (at: number, amount: number) => readonly number[], more: (at: number, amount: number) => Record<string, string> = () => ({})) => Array.from({ length: count }, (_, at) => ({
  case_id: `EXP-${at}`, attributes: { Amount: String(amount(at)), ...more(at, amount(at)) }, events: steps(at, amount(at)).map((activity, place) => ({ activity, timestamp: new Date(Date.UTC(2025, 0, 6, 8) + (at + 24 * place) * HOUR).toISOString() })),
})) as unknown as Trace[];
const cost = (at: number) => Number((20 * Math.exp(5 * chance(at, 1))).toFixed(2));
const director = (from: (amount: number) => boolean) => (at: number, amount: number) => at % 25 === 0 ? [SUBMITTED, WITHDRAWN] : [SUBMITTED, MANAGER, ...from(amount) ? [DIRECTOR] : [], PAID];
const limitsOf = (traces: readonly Trace[]) => wholly(stepLimitSlices(traces, { key: "Amount", level: "case" })).limits;
const outcomes = (traces: Trace[]) => wholly(outcomeStandOutSlices(traces, wholly(logCasesSlices(traces, NAMES)), attributeBreakdowns(traces)));

describe("the number a step is for", () => {
  it("is found from it on, over it, and below it", () => {
    expect(limitsOf(claims(1500, cost, director((amount) => amount >= 1000)))).toEqual([{ step: DIRECTOR, above: true, from: 1000 }]);
    // Some cost exactly 1,000 and need none.
    expect(limitsOf(claims(1500, (at) => at % 40 === 1 ? 1000 : at % 40 === 2 ? 1000.01 : cost(at), director((amount) => amount > 1000)))).toEqual([{ step: DIRECTOR, above: true, from: 1000.01 }]);
    expect(limitsOf(claims(1500, (at) => at % 40 === 1 ? 1000 : Math.round(cost(at)), director((amount) => amount > 1000)))).toEqual([{ step: DIRECTOR, above: true, from: 1001 }]);
    expect(limitsOf(claims(1500, cost, director((amount) => amount < 250)))).toEqual([{ step: DIRECTOR, above: false, from: 250 }]);
  });
  it("is none where the step only comes more often with it, at random, or for too few", () => {
    expect(limitsOf(claims(1500, cost, (at, amount) => director(() => chance(at, 2) < (amount >= 1000 ? 0.7 : 0.05))(at, amount)))).toEqual([]);
    expect(limitsOf(claims(1500, cost, (at, amount) => director(() => chance(at, 2) < 0.4)(at, amount)))).toEqual([]);
    // Round LM-C196: a limit without an exception is told from eight cases a side on (thirty before), as of these nine in 100; of 30 claims only two are for so much.
    expect(limitsOf(claims(100, cost, director((amount) => amount >= 2000)))).toEqual([{ step: DIRECTOR, above: true, from: 2000 }]);
    expect(limitsOf(claims(30, cost, director((amount) => amount >= 2000)))).toEqual([]);
    // Yes and no, written as numbers.
    expect(limitsOf(claims(600, (at) => at % 2, director((amount) => amount === 1)))).toEqual([]);
  });
  it("is where the ranges of the column end", () => {
    const values = Array.from({ length: 1000 }, (_, at) => [at + 1, 1] as const), bands = numberBandsOf(values, [900]), label = (at: number) => bandLabel(bands[at], true, at === 0, at === bands.length - 1);
    expect(label(bands.length - 1)).toBe("900 or more");
    expect(label(bands.length - 2)).toMatch(/ – 899$/);
    expect(bands.length).toBeLessThanOrEqual(5);
    expect(numberBandsOf(values, [])).toEqual(numberBandsOf(values));
    const amount = attributeBreakdowns(claims(1500, cost, director((value) => value >= 1000))).find(({ key }) => key === "Amount")!;
    expect(amount.values.map(({ label }) => label)).toContain("1,000 or more");
  });
});

describe("a step for some cases only", () => {
  // Training is dear, so its cases go to the director more often: that is what the amount says already.
  const traces = claims(1500, cost, director((amount) => amount >= 1000), (at, amount) => ({ Category: amount > 700 && at % 2 ? "Training" : ["Travel", "Meals", "Office"][at % 3] }));
  it("is told first, by its number and by nothing else", () => {
    const found = outcomes(traces), [first] = found;
    expect(first).toMatchObject({ step: DIRECTOR, limit: true });
    expect(first.label).toContain("of 1,000 or more");
    expect(outcomeShares(first)[1]).toBe("none");
    expect(found.filter(({ step }) => step === DIRECTOR)).toHaveLength(1);
  });
  it("is told of the category where no number decides", () => {
    const byCategory = claims(1500, cost, (at, amount) => director(() => at % 3 === 0)(at, amount), (at) => ({ Category: ["Travel", "Meals", "Office"][at % 3] }));
    const [first] = outcomes(byCategory);
    expect(first).toMatchObject({ step: DIRECTOR });
    expect(first.limit).toBeUndefined();
    expect(first.label).toContain("Travel");
  });
  it("has its own line in the report", () => {
    const events = traces.reduce((sum, trace) => sum + trace.events.length, 0), uses = (step: number) => traces.filter((trace) => trace.events.some(({ activity }) => activity === step)).length;
    const data = { dataset: "claims.csv", trace_count: traces.length, event_count: events, activities: NAMES.map((name, at) => ({ name, count: uses(at), start_count: at ? 0 : traces.length, end_count: 0, rework_cases: 0 })), edges: [],
      variants: [{ activities: [SUBMITTED, MANAGER, PAID], count: traces.length }], resources: { resources: [] }, traces } as unknown as MineraExport;
    const text = JSON.stringify(reportSections(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null }))).find(({ id }) => id === "differences")?.blocks);
    expect(text).toContain("One step is for some cases only, by a number they carry:");
  });
});

describe("a column of remarks", () => {
  it("comes after those that sort the cases", () => {
    const traces = claims(300, cost, director(() => false), (at) => ({ Comment: ["ok", "see mail", "urgent"][at % 3], Department: ["Sales", "Finance"][at % 2], Region: ["North", "South", "West"][at % 3] }));
    expect(attributeBreakdowns(traces).map(({ key }) => key).at(-1)).toBe("Comment");
  });
});

describe("subtotals between the rows", () => {
  const header = ["Region", "Invoice", "Step", "Date", "Amount"], group = (region: string, from: number) => Array.from({ length: 24 }, (_, at) => [region, `INV-${from + (at >> 1)}`, at % 2 ? "Paid" : "Received", `2025-03-${String(at + 1).padStart(2, "0")} 10:00:00`, String(100 + at)]);
  const written = (name: (region: string) => string, last: string[] | null = ["Total", "", "", "", "9000"]) => ["North", "South", "West"].flatMap((region, at) => [...group(region, 100 * (at + 1)), [name(region), "", "", "", "3000"]]).concat(last ? [last] : []);
  const opened = async (rows: string[][]) => { const text = [header, ...rows].map((row) => row.join(";")).join("\r\n"), file = new File([text, "\r\n"], "invoices.csv"), closed = await withoutClosing(file, text); return closed && { lines: closed.lines, text: await closed.file.text() }; };
  const events = ["North", "South", "West"].flatMap((region, at) => group(region, 100 * (at + 1)));
  it("are left out of a CSV and of a sheet, however they are written", async () => {
    for (const name of [(region: string) => `Subtotal ${region}`, (region: string) => `${region} Total`, (region: string) => `Summe ${region}`, (region: string) => `${region} Ergebnis`, () => "Subtotal"]) {
      const csv = (await opened(written(name)))!;
      expect(csv.text.trimEnd().split("\r\n"), name("North")).toEqual([header, ...events].map((row) => row.join(";")));
      expect(csv.lines).toEqual([...["North", "South", "West"].map((region) => `${name(region)} 3000`), "Total 9000"]);
      const sheet = sheetsTable([{ name: "Q1", hidden: false, rows: [header, ...written(name)] }]);
      expect(sheet.rows).toBe(72);
      expect(sheet.closing).toEqual(csv.lines);
    }
    expect((await opened(written((region) => `Subtotal ${region}`, null)))!.lines).toHaveLength(3);
  });
  it("are told as what they are", () => {
    expect(closingText(["Subtotal North 3000", "Subtotal South 3000", "Total 6000"])).toBe("3 subtotals and other lines between and under the rows are no events and were left out: “Subtotal North 3000”, “Subtotal South 3000” and “Total 6000”.");
    expect(closingText(["North Total 3000"])).toBe("A subtotal between the rows is no event and was left out: “North Total 3000”.");
    expect(closingText(["Total 6000"])).toBe("The line under the table is no event and was left out: “Total 6000”.");
  });
  it("are no events with a name like one, nor rows with a fault", async () => {
    for (const row of [["North", "INV-100", "Total", "2025-03-05 10:00:00", "7"], ["North", "INV-100", "", "", ""], ["Total loss", "INV-100", "Received", "2025-03-05 10:00:00", ""], ["", "INV-100", "Stock count", "2025-03-05 10:00:00", ""]]) expect(await opened([...events.slice(0, 30), row, ...events.slice(30)]), row.join("|")).toBeNull();
    expect(subtotalRows([["a", "Total"], ["Total", "1"]], 2)).toEqual([]);
  });
});

describe("a few cases that end otherwise", () => {
  const start = Date.UTC(2025, 0, 1), log = (count: number, stop: (at: number) => boolean) => Array.from({ length: count }, (_, at) => ({ case_id: `C-${at}`, attributes: {}, events: (stop(at) ? [SUBMITTED, MANAGER] : [SUBMITTED, MANAGER, PAID]).map((activity, place) => ({ activity, timestamp: new Date(start + (4 * at + 24 * place) * HOUR).toISOString() })) })) as unknown as Trace[];
  const notes = (traces: Trace[]) => renderToStaticMarkup(createElement(CaseEndNotes, { endings: caseEndings(traces, NAMES), timeText: String, onFilter: () => {} }));
  it("are one line, with all that can be done about them behind it", () => {
    const html = notes(log(1000, (at) => at % 200 === 7));
    expect(html).toMatch(/<details class="few-case-ends"><summary>[^<]*5 cases stop early: too few to change the figures\.<\/summary>/);
    expect(html).toContain("Leave them out");
  });
  it("keep their note where they are many, or of a small log", () => {
    for (const traces of [log(1000, (at) => at % 10 === 7), log(60, (at) => at === 7)]) {
      const html = notes(traces);
      expect(html).toContain("stop");
      expect(html).not.toContain("few-case-ends");
    }
  });
});

describe("smaller things said", () => {
  it("writes the numbers of a filter as the ranges do, and a year as a year", () => {
    expect(describeFilters({ numericAttributeKey: "Amount", numericAttributeMin: 4000 })).toEqual(["Amount at least 4,000"]);
    expect(describeFilters({ numericAttributeKey: "Amount", numericAttributeMin: 1000, numericAttributeMax: 2499.5 })).toEqual(["Amount between 1,000 and 2,499.5"]);
    expect(describeFilters({ numericAttributeKey: "Model year", numericAttributeMax: 2019 })).toEqual(["Model year at most 2019"]);
  });
  it("says of a case whose step is the last of the log that it just arrived", () => {
    expect([0, 0.4, 86_400].map((seconds) => stoodFor(seconds, longDuration))).toEqual(["just arrived", "just arrived", longDuration(86_400)]);
  });
  it("writes times as before, a day at a time", () => {
    for (const time of [0, -1, -86_400_001, 951_782_399_999, 1_740_787_199_000, Date.UTC(1899, 11, 30, 4, 5, 6), 253_402_300_799_000]) for (const unit of ["second", "minute"] as const) for (let again = 0; again < 2; again++) {
      expect(clockText(UTC_CLOCK, time, unit)).toBe(clockWall(UTC_CLOCK, time).toISOString().slice(0, unit === "minute" ? 16 : 19).replace("T", " "));
    }
    expect(clockText(UTC_CLOCK, NaN)).toBe("NaN");
  });
  it("still finds where the cases of a value take longer", () => {
    const size = 1200, own = Int8Array.from({ length: size }, (_, at) => at % 2), site = Int16Array.from({ length: size }, (_, at) => at % 3), times = Float64Array.from({ length: size }, (_, at) => (at % 6 === 1 ? 90 : 40) + 10 * chance(at, 3));
    const [place] = wholly(whereLongerSlices([{ times, own, column: "own" }], [{ id: "site", labels: ["Site “A”", "Site “B”", "Site “C”"], of: site }]));
    const middle = (holds: (at: number) => boolean) => { const sorted = [...times].filter((_, at) => holds(at)).sort((a, b) => a - b), half = sorted.length >> 1; return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2; };
    expect(place).toEqual({ label: "Site “B”", there: { cases: 200, median: middle((at) => at % 6 === 1), others: 200, othersMedian: middle((at) => at % 6 === 4) }, elsewhere: { cases: 400, median: middle((at) => at % 2 === 1 && at % 3 !== 1), others: 400, othersMedian: middle((at) => at % 2 === 0 && at % 3 !== 1) } });
  });
});
