// Round LM-C200: which cases have more waste or cost more, and with what; the staff of a German clinic; the week in a sentence.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { amountLines } from "../src/compare";
import { CarriedCasesNote } from "../src/components/OpenCasesNote";
import { guessCsvRoles } from "../src/csv-column-guess";
import { plainText } from "../src/log-parts";
import { comesOfWork, numberLine, numberSentence, numberStandOutSlices, numberStandOutTable, type NumberStandOut } from "../src/numbers-by-value";
import { inShort, reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";
import { busyWeekWords } from "../src/week-times";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const START = Date.UTC(2026, 0, 5, 8), HOUR = 3_600_000;
const pick = <T,>(values: readonly T[], at: number): T => values[Math.min(values.length - 1, Math.floor(at * values.length))];

interface Made { attributes?: Record<string, string>; steps: readonly { name: string; who?: string; attributes?: Record<string, string> }[] }
function logOf(cases: readonly Made[]) {
  const names = [...new Set(cases.flatMap(({ steps }) => steps.map(({ name }) => name)))];
  const traces = cases.map(({ attributes = {}, steps }, index) => ({ case_id: `C${index}`, attributes, events: steps.map(({ name, who, attributes: own = {} }, at) => ({
    activity: names.indexOf(name), resource: who ?? null, timestamp: new Date(START + (index + at) * HOUR).toISOString(), attributes: own })) }) as unknown as Trace);
  return { names, traces };
}
const foundIn = (cases: readonly Made[]) => { const { names, traces } = logOf(cases); return wholly(numberStandOutSlices(traces, attributeBreakdowns(traces), names)); };
const findingsOf = (cases: readonly Made[]) => {
  const { names, traces } = logOf(cases), counts = names.map((_, step) => traces.reduce((sum, { events }) => sum + events.filter(({ activity }) => activity === step).length, 0));
  const data = { dataset: "made.csv", trace_count: traces.length, event_count: counts.reduce((sum, own) => sum + own, 0), edges: [], traces, resources: { resources: [] },
    activities: names.map((name, step) => ({ name, count: counts[step], start_count: step ? 0 : traces.length, end_count: step === names.length - 1 ? traces.length : 0, rework_cases: 0 })),
    variants: [{ activities: names.map((_, step) => step), count: traces.length }] } as unknown as MineraExport;
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
};

/** Batches of three lines and three shifts; those of `line` lose `times` as much. */
const batches = (line: string, times: number, seed = 200) => {
  const roll = dice(seed);
  return Array.from({ length: 600 }, (): Made => {
    const own = pick(["Line 1", "Line 2", "Line 3"], roll()), waste = (2 + 3 * roll()) * (own === line ? times : 1);
    return { attributes: { Line: own, Shift: pick(["Early", "Late", "Night"], roll()), "Waste kg": waste.toFixed(1) }, steps: [{ name: "Mixing" }, { name: "Baking" }, { name: "Packing" }] };
  });
};

describe("which numbers are higher or lower, and with what", () => {
  it("tells the line whose batches lose more, with what both typically lose", () => {
    const [first, ...others] = foundIn(batches("Line 3", 2.5));
    expect(others).toEqual([]);
    expect(first).toMatchObject({ label: "Line “Line 3”", result: true, kind: "value", steps: false, mean: false });
    expect(first.times + first.others).toBe(600);
    expect(first.ids).toHaveLength(first.times);
    expect(plainText(numberSentence(first))).toMatch(/^Cases with Line “Line 3” have higher Waste: typically \d+(\.\d+)? kg, the others \d(\.\d+)? kg\.$/u);
    expect(plainText(numberLine(first))).toMatch(/^Line “Line 3”: higher Waste, typically [\d.]+ kg \(\d+ cases\), the others [\d.]+ kg \(\d+\)$/u);
  });
  it("says nothing where the lines lose the same", () => {
    for (let seed = 1; seed <= 12; seed++) expect(foundIn(batches("none", 1, seed))).toEqual([]);
  });
  it("tells it in In short and in the report", () => {
    const findings = findingsOf(batches("Line 3", 2.5)), lines = inShort(findings).shown.map(({ text }) => plainText(text));
    expect(lines.filter((line) => line.includes("higher Waste"))).toHaveLength(1);
    const items = reportSections(findings).flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map(plainText) : []));
    expect(items.some((item) => item.startsWith("Line “Line 3”: higher Waste, typically"))).toBe(true);
  });
  it("compares single steps where each has a number of its own, by who or what did them", () => {
    const roll = dice(77), cases = Array.from({ length: 300 }, (): Made => ({ steps: ["Turning", "Milling", "Grinding"].map((name) => { const shift = pick(["Day", "Night"], roll()); return { name, attributes: { Shift: shift, "Scrap pcs": String(Math.floor(roll() * (shift === "Night" ? 5 : 2))) } }; }) }));
    const [first] = foundIn(cases);
    expect(first).toMatchObject({ steps: true, result: true, mean: true });
    expect(first.label).toMatch(/^Shift “(?:Day|Night)”$/u);
    // An average of so few whole pieces has one figure after the point.
    expect(plainText(numberSentence(first))).toMatch(/^Steps with Shift “\w+” have (?:higher|lower) Scrap pcs: on average \d(\.\d)?, the others \d(\.\d)?\.$/u);
  });
  it("leaves what an order is worth to the report", () => {
    const roll = dice(5), cases = Array.from({ length: 600 }, (): Made => { const service = pick(["Express", "Standard", "Economy"], roll()); return { attributes: { Service: service, "Order value": ((20 + 100 * roll()) * (service === "Express" ? 2.5 : 1)).toFixed(2) }, steps: [{ name: "Ordered" }, { name: "Packed" }, { name: "Sent" }] }; });
    const findings = findingsOf(cases);
    expect(findings.numbers).toMatchObject([{ label: "Service “Express”", result: false }]);
    expect(inShort(findings).shown.some(({ text }) => plainText(text).includes("Order value"))).toBe(false);
  });
  it("knows what comes of the work by its name", () => {
    for (const name of ["Waste kg", "scrap_pcs", "Ausschuss", "CSAT", "Satisfaction score", "Rework hours"]) expect(comesOfWork(name), name).toBe(true);
    for (const name of ["Order value", "Reject reason", "Error code", "Amount"]) expect(comesOfWork(name), name).toBe(false);
  });
  it("writes a sheet of them", () => {
    const item: NumberStandOut = { id: "case:Waste kg", name: "Waste kg", result: true, label: "Line “Line 3”", kind: "value", steps: false, times: 20, figure: 7.3, others: 40, othersFigure: 2.85, mean: false, ids: new Int32Array(20) };
    expect(numberStandOutTable([item]).rows).toEqual([["Waste kg", "Line “Line 3”", "cases", 20, "median", 7.3, 40, 2.85]]);
    expect(plainText(numberSentence({ ...item, name: "Order value" }))).toContain("have a higher Order value");
  });
});

describe("a clinic's Personal", () => {
  const names = ["Fallnummer", "Maßnahme", "Zeitpunkt", "Personal", "Triage"];
  const rows = Array.from({ length: 60 }, (_, index) => { const visit = Math.floor(index / 3), step = index % 3; return [String(2_600_000 + visit), ["Aufnahme", "Triage", "Arztkontakt"][step], `2026-12-0${1 + visit % 9} 1${step}:0${visit % 6}`, [["Leitstelle"], ["Pfl. Engel", "Pfl. Baum"], ["Dr. Yildiz", "Dr. Peters"]][step][visit % (step ? 2 : 1)], ["Gelb", "Grün"][visit % 2]]; });
  it("is who did each step", () => expect(guessCsvRoles(names, rows).resourceColumn).toBe("Personal"));
  it("is not, where it says the same of a whole case", () => expect(guessCsvRoles(names, rows.map((row, index) => [row[0], row[1], row[2], ["privat", "geschäftlich", "gemischt"][Math.floor(index / 3) % 3], row[4]])).resourceColumn).not.toBe("Personal"));
});

describe("the week in a sentence", () => {
  const week = (of: (day: number, hour: number) => number) => Array.from({ length: 7 }, (_, day) => Array.from({ length: 24 }, (_, hour) => of(day, hour)));
  const share = (part: number, all: number) => `${Math.round(100 * part / all)}%`;
  it("tells the days and hours that hold nearly all", () => expect(busyWeekWords(week((day, hour) => day < 5 && hour >= 8 && hour < 17 ? day === 4 && hour === 8 ? 60 : 40 : 0), share)).toMatch(/^\d+% of the 1,820 are from Monday to Friday between \d+:00 and \d+:00, most of all on Fridays from 8:00 to 9:00 \(60\)\.$/u));
  it("tells the hours alone where every day is alike", () => expect(busyWeekWords(week((_, hour) => hour >= 6 && hour < 14 ? 10 : 0), share)).toMatch(/are on any day between 6:00 and 14:00/u));
  it("tells the busiest hour where nothing is empty", () => expect(busyWeekWords(week((day, hour) => day === 2 && hour === 9 ? 50 : 10), share)).toBe("Most often on Wednesdays from 9:00 to 10:00: 50 of 1,720 (3%)"));
});

describe("small things", () => {
  const note = (of: number, typical: [string, string]) => renderToStaticMarkup(createElement(CarriedCasesNote, { ids: ["a", "b", "c"], of, day: "1 Oct 2026", typical }));
  it("folds a few cases older than the log into one line where they change no figure", () => {
    expect(note(400, ["5 days", "5 days"])).toContain("<summary>3 cases are older than the log&#x27;s own time: too few to change the figures.</summary>");
    expect(note(400, ["5 days", "4 days"])).not.toContain("too few to change");
    expect(note(20, ["5 days", "5 days"])).not.toContain("too few to change");
  });
  it("gives an average of whole things one figure after the point", () => {
    const figures = (total: number, cases: number) => ({ cases, total, median: 1, mean: total / cases });
    expect(amountLines({ label: "Dose ml", groups: [figures(148, 100), figures(310, 100)] } as never)[2].slice(1)).toEqual(["1.5 ml", "3.1 ml"]);
    // Two that would read the same keep their figures.
    expect(amountLines({ label: "Dose ml", groups: [figures(148, 100), figures(152, 100)] } as never)[2].slice(1)).toEqual(["1.48 ml", "1.52 ml"]);
  });
});
