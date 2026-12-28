// Round LM-C260: a chart of one's own table draws many empty periods as one, and two things that only matter together are told in one reading.
import { describe, expect, it } from "vitest";
import { causeSentence, type Cause, type CombinedCause } from "../src/combined-causes";
import { chartMarks, crossChart, mainPeriods, mainText, periodMark } from "../src/cross-chart";
import { ALL_LINE, foldedRuns, type CrossTable } from "../src/cross-table";
import { plainText } from "../src/log-parts";
import { inShort, reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { crossPicture } from "../src/report-pictures";
import { wholly } from "../src/slices";
import { stepLimitSlices } from "../src/step-limits";
import { longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

describe("round LM-C260: a chart over time with empty periods", () => {
  const FIGURE = { kind: "count", how: "cases", label: "Cases" };
  /** Months with so many cases each, half of them of either kind, down the rows or across the columns. */
  const table = (cases: readonly number[], down = true) => {
    const months = [...cases.map((_, at) => ({ id: `m${at}`, name: `Month ${at}` })), { id: ALL_LINE, name: "All" }], kinds = [{ id: "a", name: "A" }, { id: "b", name: "B" }, { id: ALL_LINE, name: "All" }];
    const cell = (of: number, part: number) => ({ value: of * part, cases: of * part, of: of * part }), sum = cases.reduce((a, b) => a + b, 0), cells = [...cases, sum].map((own) => [cell(own, 0.5), cell(own, 0.5), cell(own, 1)]);
    return { rows: down ? months : kinds, columns: down ? kinds : months, cells: down ? cells : kinds.map((_, kind) => cells.map((row) => row[kind])), inOrder: [down, !down], overlap: [false, false], short: [[], []], figure: FIGURE, left: [0, 0] } as unknown as CrossTable;
  };
  const CASES = [2, 0, 0, 0, 0, 8, 0, 0, 6, 4];
  it("draws three or more of them as one, down the rows and across the columns", () => {
    for (const down of [true, false]) {
      const chart = crossChart(table(CASES, down))!;
      expect(chart.periods.map(({ name, line, empty }) => [name, line, empty])).toEqual([["Month 0", 0, undefined], ["Month 1 to Month 4", 1, 4], ["Month 5", 5, undefined], ["Month 6", 6, undefined], ["Month 7", 7, undefined], ["Month 8", 8, undefined], ["Month 9", 9, undefined]]);
      expect(chart.series.map(({ points }) => points.map((point) => point?.value ?? null))).toEqual([[1, 0, 4, 0, 0, 3, 2], [1, 0, 4, 0, 0, 3, 2]]);
      expect(chart.periods.map(periodMark)[1]).toBe("…");
    }
  });
  it("gives the others the room, and marks where it is", () => {
    const chart = crossChart(table(CASES))!, marks = chartMarks(chart, { left: 0, right: 700, top: 0, floor: 100 }, 13, () => false);
    expect(marks.gaps).toEqual([{ period: 1, x: 100, width: 100 }]);
    expect(chartMarks(crossChart(table([2, 0, 0, 8]))!, { left: 0, right: 400, top: 0, floor: 100 }, 13, () => false).gaps).toEqual([]);
    const { svg } = crossPicture(chart, FIGURE as never, "Cases by month", longDuration);
    expect(svg).toContain("…"); expect(svg).not.toContain("Month 2"); expect(svg).toContain("Month 5");
  });
  it("draws the time nearly everything lies in where that is a short part of it", () => {
    const thin = [1, 0, 0, 0, 0, 2, 1, 0, 3, 0, 1, 2, 0, 4, 300, 400, 20], short = crossChart(table(thin))!, whole = crossChart(table(thin), true)!;
    expect(short.periods.map(({ name }) => name)).toEqual(["Month 14", "Month 15", "Month 16"]);
    expect(mainText(short.main!, false)).toBe("Nearly all cases fall between Month 14 and Month 16; only that time is drawn.");
    expect(whole.periods.length).toBeGreaterThan(10); expect(whole.main).toEqual({ from: "Month 14", to: "Month 16", whole: true });
    expect(crossChart(table(thin, false))!.periods).toHaveLength(3);
  });
  it("draws all of it where the work is spread, there are few cases or few periods", () => {
    expect(mainPeriods(new Array(24).fill(50))).toBeNull();
    expect(mainPeriods([...new Array(20).fill(1), 80, 90])).toBeNull();
    expect(mainPeriods([1, 1, 1, 1, 400, 500])).toBeNull();
    // A thin end as much as a thin beginning, and never one bar alone.
    expect(mainPeriods([...new Array(10).fill(1), 900, ...new Array(10).fill(1)])).toEqual([8, 11]);
    expect(mainPeriods([900, ...new Array(19).fill(1)])).toEqual([0, 3]);
  });
  it("folds nothing but runs of what holds nothing", () => expect(foldedRuns([1, 0, 0, 0, 2, 0, 0], (line) => !line)).toEqual([[1], [0, 0, 0], [2], [0], [0]]));
});

describe("round LM-C260: two things together, each alone in a word", () => {
  const NAMES = ["Accepted", "Queued"], days = longDuration;
  const value = (key: string, words: string): Cause => ({ kind: "value", key, words }), role: Cause = { kind: "on", key: "Role", words: "“V3_2”", step: 0 }, who: Cause = { kind: "who", name: "Ben", step: 0 };
  const item = (causes: readonly [Cause, Cause], one: number, two: number) => ({ causes, ids: new Int32Array(0), comes: { step: 1, cases: 100, held: 33, others: 900, othersHeld: 560, alone: [{ cases: 100, held: one }, { cases: 100, held: two }] } }) as CombinedCause;
  const said = (own: CombinedCause) => plainText(causeSentence(own, NAMES, days));
  it("names both things once", () => {
    expect(said(item([value("Country", "“pl”"), role], 69, 58))).toBe("33% of the cases with Country “pl” and Role “V3_2” on “Accepted” go through “Queued”; with only the first of the two it is 69%, with only the second 58%.");
    expect(said(item([value("Country", "“pl”"), role], 58, 58))).toMatch(/; with only one of the two it is 58%\.$/);
  });
  it("counts them in the order they are said in", () => {
    // Who does a step is said last, wherever it was found.
    expect(said(item([who, value("Country", "“pl”")], 7, 12))).toBe("33% of the cases with Country “pl” where Ben does “Accepted” go through “Queued”; with only the first of the two it is 12%, with only the second 7%.");
  });
  it("names them where the sentence has them as one", () => {
    expect(said(item([{ kind: "when", step: 0, window: { unit: "hour", from: 22, to: 6 } } as unknown as Cause, who], 7, 12))).toMatch(/where Ben does “Accepted” between .+; 7% of the others with “Accepted” between .+, 12% of the others where Ben does “Accepted”\.$/);
  });
  it("says times the same way", () => {
    const waits = (from: number | null, to: number | null): CombinedCause => ({ causes: [value("Hall", "“3”"), value("Priority", "“Low”")], ids: new Int32Array(0), waits: { from, to, cases: 50, median: 9 * 86400, others: 500, othersMedian: 5 * 86400, alone: [{ cases: 90, median: 6 * 86400 }, { cases: 90, median: 4 * 86400 }] } });
    expect(said(waits(null, null))).toMatch(/^Cases with Hall “3” and Priority “Low” typically take 9(\.0)? days; with only the first of the two it is 6(\.0)? days, with only the second 4(\.0)? days\.$/);
    expect(said(waits(null, 1))).toMatch(/^“Queued” typically takes 9(\.0)? days in cases with Hall “3” and Priority “Low”; with only the first of the two it is 6/);
  });
});

/** What the report finds in cases made of these steps. */
function findingsOf(names: readonly string[], traces: readonly Trace[]) {
  const paths = new Map<string, number>(), people = new Map<string, number>();
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); paths.set(path, (paths.get(path) ?? 0) + 1); for (const { resource } of events) if (resource) people.set(resource, (people.get(resource) ?? 0) + 1); }
  const count = (step: number) => traces.filter(({ events }) => events.some(({ activity }) => activity === step)).length;
  const data = { dataset: "made.csv", trace_count: traces.length, event_count: names.reduce((sum, _, step) => sum + count(step), 0), edges: [], traces, resources: { resources: [...people].map(([name, event_count]) => ({ name, event_count })) },
    activities: names.map((name, step) => ({ name, count: count(step), start_count: step ? 0 : traces.length, end_count: step === names.length - 1 ? traces.length : 0, rework_cases: 0 })),
    variants: [...paths].sort((a, b) => b[1] - a[1]).map(([path, count]) => ({ activities: path.split(",").map(Number), count })) } as unknown as MineraExport;
  const findings = wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
  return { told: reportSections(findings).flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map(plainText) : [])).join("\n"), lines: inShort(findings).shown.map(({ text }) => plainText(text)).join("\n") };
}
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, START = Date.UTC(2026, 0, 5, 8);

describe("round LM-C260: a second number of a column, among the cases that come to a step", () => {
  const STEPS = ["Bring in", "Send quote", "Decline", "Repair", "Hand over"];
  /** Bikes: those under 3,000 km are mostly under warranty, the others get a quote, which is declined far more often from 6,000 km on. */
  function bikes(late: number) {
    const luck = dice(17), traces = Array.from({ length: 4000 }, (_, index) => {
      const km = Math.round(300 + 9000 * luck() ** 1.6), warranty = km < 3000 && luck() < 0.7, declined = !warranty && luck() < (km >= 6000 ? late : 0.08);
      const steps = [0, ...(warranty ? [] : [1]), ...(declined ? [2] : [3]), 4];
      return { case_id: `C${index}`, attributes: { "Mileage km": String(km), Warranty: warranty ? "yes" : "no" }, events: steps.map((activity, at) => ({ activity, resource: null, timestamp: new Date(START + (index + at) * HOUR).toISOString(), attributes: {} })) } as unknown as Trace;
    });
    return traces;
  }
  const limitsOf = (traces: readonly Trace[]) => wholly(stepLimitSlices(traces, { key: "Mileage km", level: "case" }));
  it("finds it beside the number that decides whether they come there", () => {
    const { limits, jump, after } = limitsOf(bikes(0.36));
    expect(limits.length > 0 || jump !== null).toBe(true);
    expect(after).toBeGreaterThan(5500); expect(after).toBeLessThan(6500);
    // Where the quotes are declined as often either way there is none.
    expect(limitsOf(bikes(0.08)).after).toBeNull();
  });
  it("tells it, and before what is only how the process is laid out", () => {
    const { told, lines } = findingsOf(STEPS, bikes(0.36));
    expect(told).toMatch(/Mileage km of (5,[5-9]|6,[0-4])\d\d or more go through “Decline”/);
    expect(lines).toMatch(/Mileage km of [\d,]+ or more go through “Decline”/);
  });
});

describe("round LM-C260: the amount from which on a step is meant to be done", () => {
  it("is a round one where a round one parts the cases as well", () => {
    const luck = dice(29), traces = Array.from({ length: 1500 }, (_, index) => {
      // Contracts with cents, none of exactly 25,000.
      const amount = Math.round(100 * (1000 + 40_000 * luck())) / 100, buyer = ["Ada", "Ben", "Cem", "Dora"][Math.floor(4 * luck())], looked = amount >= 25_000 && luck() > (buyer === "Ada" ? 0.45 : 0.03);
      return { case_id: `C${index}`, attributes: {}, events: [0, ...(looked ? [1] : []), 2, 3].map((activity, at) => ({ activity, resource: activity === 1 ? "Eva" : buyer, timestamp: new Date(START + (index + at) * HOUR).toISOString(), attributes: { Amount: amount.toFixed(2) } })) } as unknown as Trace;
    });
    expect(findingsOf(["Drafted", "Second look", "Awarded", "Signed"], traces).told).toMatch(/With Amount of 25,000 or more, “Second look” usually comes before “Awarded”: Ada leaves it out/);
  });
});
