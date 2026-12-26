// Round LM-C198: a second cause that only says who comes to the step before is not named, nor a pair once more by each of its two; a step
// before the end is held against all cases without it, too; columns are named in words, two amounts are written alike, and a rule is suggested for one tag.
import { describe, expect, it } from "vitest";
import { endGrouping, type Grouping } from "../src/case-groups";
import { ruleWords } from "../src/case-rules";
import { amountLines, type Comparison } from "../src/compare";
import { endBoardSentences, endBoardSlices } from "../src/how-they-end";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { inShort, reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { suggestedRuleSlices } from "../src/rule-suggestions";
import { wholly } from "../src/slices";
import { calendarSeconds } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";
import { namedWithUnit, withUnits } from "../src/unit-words";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
interface Made { attributes: Record<string, string>; start: number; /** Steps and the hours since the one before. */ steps: readonly (readonly [string, number])[] }
/** What "In short" and the report's findings say of such cases. */
function findingsOf(cases: readonly Made[]) {
  const names = [...new Set(cases.flatMap(({ steps }) => steps.map(([name]) => name)))], variants = new Map<string, number>();
  const traces = cases.map(({ attributes, start, steps }, index) => {
    let at = start;
    const events = steps.map(([name, hours]) => ({ activity: names.indexOf(name), resource: null, timestamp: new Date(at += Math.round(hours * 3_600_000)).toISOString(), attributes: {} })), path = events.map(({ activity }) => activity).join(",");
    variants.set(path, (variants.get(path) ?? 0) + 1);
    return { case_id: `C${index}`, attributes, events } as unknown as Trace;
  });
  const count = (test: (steps: Made["steps"], name: string) => number) => names.map((name) => cases.reduce((sum, { steps }) => sum + test(steps, name), 0));
  const all = count((steps, name) => steps.filter(([own]) => own === name).length), starts = count((steps, name) => Number(steps[0][0] === name)), ends = count((steps, name) => Number(steps[steps.length - 1][0] === name));
  const data = {
    dataset: "made.csv", trace_count: cases.length, event_count: all.reduce((sum, own) => sum + own, 0), edges: [], traces, resources: { resources: [] },
    activities: names.map((name, step) => ({ name, count: all[step], start_count: starts[step], end_count: ends[step], rework_cases: 0 })),
    variants: [...variants].sort((a, b) => b[1] - a[1]).map(([path, cases]) => ({ activities: path.split(",").map(Number), count: cases })),
  } as unknown as MineraExport;
  const findings = wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
  const report = reportSections(findings).flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => withUnits(plainText(item))) : []));
  return { traces, names, report, findings, lines: inShort(findings).shown.map(({ text }) => withUnits(plainText(text))) };
}

const START = Date.UTC(2026, 0, 5, 8);
const pick = <T,>(values: readonly T[], at: number): T => values[Math.min(values.length - 1, Math.floor(at * values.length))];

describe("round LM-C198: a second cause that only says who comes that far", () => {
  /** Samples of too little blood are never measured; one analyser has to measure again more often. */
  const samples = (again: (analyser: string, volume: number) => number) => {
    const roll = dice(198);
    return findingsOf(Array.from({ length: 3000 }, (_, index) => {
      const analyser = pick(["A1", "A2", "A3", "A4"], roll()), volume = Math.round(10 + 70 * roll()) / 10, little = volume < 2 && roll() < 0.8;
      return { attributes: { Analyser: analyser, volume_ml: String(volume) }, start: START + index * 3_600_000, steps: [["Received", 0], ...little ? [["New sample requested", 0.5] as const]
        : [["Measured", 0.5 + roll()] as const, ...roll() < again(analyser, volume) ? [["Re-measured", 1] as const] : [], ["Reported", 0.5 + roll()] as const]] };
    }));
  };
  it("is left out, and the one that decides is told alone", () => {
    const { report } = samples((analyser) => analyser === "A2" ? 0.35 : 0.04);
    expect(report.filter((line) => /Re-measured/.test(line) && /volume/.test(line))).toEqual([]);
    expect(report.some((line) => /Analyser “A2”.*Re-measured/.test(line))).toBe(true);
  });
  it("is told where the two do it together", () => {
    const { report } = samples((analyser, volume) => analyser === "A2" && volume >= 5 ? 0.5 : 0.04);
    expect(report.some((line) => /Analyser “A2”.* and volume of .* ml or more .*Re-measured/.test(line))).toBe(true);
  });
});

describe("round LM-C198: a pair is not told again by each of its two", () => {
  const roll = dice(4198), { report } = findingsOf(Array.from({ length: 2400 }, (_, index) => {
    const centre = pick(["CC-1", "CC-2", "CC-3", "CC-4"], roll()), abroad = roll() < 0.35 ? "yes" : "no";
    return { attributes: { "Cost centre": centre, Abroad: abroad }, start: START + index * 3 * 3_600_000, steps: [["Submitted", 0], ["Checked", 10 + 20 * roll()], ["Approved", (centre === "CC-3" && abroad === "yes" ? 4 : 1) * (20 + 40 * roll())], ["Paid", 20 + 20 * roll()]] };
  }));
  it("neither for the wait nor for the whole case", () => {
    expect(report.filter((line) => /^Cases with .*“(?:CC-3|yes)” and .*“(?:CC-3|yes)” typically wait .* from “Checked” to “Approved”/.test(line)).length).toBeGreaterThan(0);
    expect(report.filter((line) => /^(?:Cost centre “CC-3”|Abroad “yes”)/.test(line))).toEqual([]);
  });
});

describe("round LM-C198: a step before the end is held against all cases without it, too", () => {
  const NAMES = ["Return asked for", "Goods checked", "Complaint to the maker", "Refused", "Paid back"];
  /** Refusing is quicker than paying back, and a complaint to the maker takes days, after which it goes on as ever. */
  const told = (refusedAfter: number) => {
    const roll = dice(77);
    const traces = Array.from({ length: 4000 }, (_, at) => {
      const complaint = roll() < 0.15, refused = roll() < (complaint ? refusedAfter : 0.1), days = [0, 1, ...complaint ? [3 + 6 * roll()] : [], refused ? 0.1 + 4.4 * roll() : 0.2 + 8 * roll()];
      let day = at / 20;
      return { case_id: `R${at}`, attributes: {}, events: [0, 1, ...complaint ? [2] : [], refused ? 3 : 4].map((activity, step) => ({ activity, timestamp: new Date(START + (day += days[step]) * 86_400_000).toISOString() })) } as unknown as Trace;
    });
    const { table } = wholly(logCasesSlices(traces, NAMES)), running = new Uint8Array(table.ids.length), byStep: Grouping = { id: "step", label: "The steps they take", column: false, groups: [] };
    return endBoardSentences(wholly(endBoardSlices(table, running, endGrouping(table, running)!, [byStep], UTC_CLOCK, calendarSeconds)), NAMES).map((line) => plainText(line)).filter((line) => line.includes("Complaint"));
  };
  it("says nothing where they end as all the others do", () => { expect(told(0.1)).toEqual([]); });
  it("still tells where they do not", () => { expect(told(0.45)).toEqual([expect.stringMatching(/going through “Complaint to the maker” end with “Refused”/)]); });
});

describe("round LM-C198: names and amounts", () => {
  it("writes a column's name in words where a sentence says its value", () => {
    expect(withUnits("Cases with Amount_requested of 25,000 or more take longer")).toBe("Cases with Amount requested of 25,000 or more take longer");
    expect(withUnits("79% of the cases with volume_ml under 2 end with “New_sample”")).toBe("79% of the cases with volume under 2 ml end with “New_sample”");
    expect(withUnits("Interest_rate_pct of 8 or more, Cost_centre “CC_410”, no device_os")).toBe("Interest rate of 8% or more, Cost centre “CC_410”, no device os");
  });
  it("leaves steps and values as the log has them", () => {
    for (const text of ["go through “order_created”, none of the others", "step_a → step_b in 5 cases", "“pay_now” “x_y”"]) expect(withUnits(text)).toBe(text);
  });
  it("adds up with the unit beside the number", () => {
    const { name, say } = namedWithUnit("volume_ml");
    expect([name, say("27,223"), namedWithUnit("Amount_requested").name]).toEqual(["volume", "27,223 ml", "Amount requested"]);
  });
  it("writes the amounts of two groups alike", () => {
    const figures = (median: number) => ({ cases: 50, total: 50 * median, median, mean: median });
    const lines = (label: string, one: number, other: number) => amountLines({ label, groups: [figures(one), figures(other)], apart: true } as unknown as NonNullable<Comparison["amount"]>);
    expect(lines("Order value", 828.08, 1044.2)[1]).toEqual(["Order value, typical case", "828", "1,044"]);
    expect(lines("Order value", 28.08, 44.2)[1]).toEqual(["Order value, typical case", "28.08", "44.20"]);
    expect(lines("weight_kg", 7.4, 2.25)[1]).toEqual(["weight, typical case", "7.4 kg", "2.25 kg"]);
  });
});

describe("round LM-C198: a rule for the cases with one tag", () => {
  const requests = (missed: number) => {
    const roll = dice(31);
    let left = missed;
    const { traces, names } = findingsOf(Array.from({ length: 900 }, (_, index) => {
      const tags = ["laptop", "access", "security", "phone"].filter(() => roll() < 0.35), secure = tags.includes("security"), reviewed = secure && !(index > 100 && left > 0 && left--);
      return { attributes: { Labels: (tags.length ? tags : ["laptop"]).join("; ") }, start: START + index * 3_600_000, steps: [["Asked", 0], ...reviewed ? [["Security review", 5] as const] : [], ["Ordered", 5], ["Handed over", 20]] };
    }));
    const { table, running } = wholly(logCasesSlices(traces, names));
    return wholly(suggestedRuleSlices(traces, table, running)).filter(({ rule }) => rule.when);
  };
  it("is suggested with the few that break it", () => {
    const found = requests(9);
    expect(found.map(({ rule }) => rule.when)).toEqual([{ column: "case:Labels", test: "holds", value: "security", list: "; " }]);
    expect(found[0].kept.missed).toBe(9);
    expect(ruleWords(found[0].rule)).toContain("“Security review”");
  });
  it("is not where too many do without", () => { expect(requests(120)).toEqual([]); });
});
