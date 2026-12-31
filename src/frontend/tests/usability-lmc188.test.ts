// Round LM-C188: what only one kind of case runs into, the stage a move left, cases of a single move, and where two things together lose their time.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, standOuts, stepStandOuts, wholeLogCounts } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { causeSentence, combinedCauseSlices } from "../src/combined-causes";
import { compareCases, comparisonSentences } from "../src/compare";
import { fileWithFirstStages, firstStagesText } from "../src/csv-first-stages";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { casesOfLogSlices } from "../src/flat-cases";
import { logCasesSlices } from "../src/over-time";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { shareText } from "../src/share-words";
import { wholly } from "../src/slices";
import { longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

const randomly = (seed: number) => () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const iso = (hours: number) => new Date(Date.UTC(2026, 0, 5) + Math.round(hours * 60) * 60_000).toISOString();

/** Laptops from order to hand-over; `failing` of one model have to be imaged again. Each step names the stage before it, as a change history does. */
const STAGES = ["Ordered", "Received", "Imaging", "Handed over", "Imaging failed"];
function laptops(failing: number, others = 0): Trace[] {
  const next = randomly(5);
  return Array.from({ length: 600 }, (_, index) => {
    const model = ["Surface", "ThinkPad", "MacBook"][index % 3]!, fails = next() < (model === "Surface" ? failing : others), way = [0, 1, 2, ...(fails ? [4, 2] : []), 3];
    let at = index * 8;
    return { case_id: `A${index}`, attributes: { model }, events: way.map((activity, place) => ({ activity, timestamp: iso(at += 4 + next() * 30), attributes: place ? { from: STAGES[way[place - 1]!]! } : {} })) };
  }) as unknown as Trace[];
}
function linesOf(names: readonly string[], traces: Trace[]): string[] {
  const paths = new Map<string, number>(), ways = traces.map(({ events }) => events.map(({ activity }) => activity));
  for (const way of ways) paths.set(way.join(), (paths.get(way.join()) ?? 0) + 1);
  const having = (holds: (way: number[]) => boolean) => ways.filter(holds).length;
  const data = {
    dataset: "log.csv", trace_count: traces.length, event_count: ways.flat().length, edges: [],
    activities: names.map((name, step) => ({ name, count: ways.flat().filter((own) => own === step).length, start_count: having((way) => way[0] === step), end_count: having((way) => way.at(-1) === step), rework_cases: having((way) => way.filter((own) => own === step).length > 1) })),
    variants: [...paths].sort((a, b) => b[1] - a[1]).map(([way, count]) => ({ activities: way.split(",").map(Number), count })),
    performance: { edges: [] }, resources: { resources: [] }, traces,
  } as unknown as MineraExport;
  return inShort(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null }))).shown.map(({ text }) => plainText(text));
}

describe("round LM-C188: a step that only cases of one kind run into", () => {
  const told = (failing: number) => linesOf(STAGES, laptops(failing)).findIndex((line) => /of the cases with model “Surface” go through “Imaging failed”, none of the others\.$/.test(line));

  it("is among the first lines, before how many cases repeat a step", () => {
    const lines = linesOf(STAGES, laptops(0.4)), repeats = lines.findIndex((line) => line.includes("do a step more than once"));
    expect(told(0.4)).toBeGreaterThanOrEqual(0);
    // Round LM-C333: those that repeat a step are the very ones whose imaging failed: not said a second time.
    expect(repeats).toBe(-1);
    expect(told(0.18)).toBeGreaterThanOrEqual(0);
  });

  it("but not where nearly all of them go through it: that is how the process is laid out", () => {
    expect(told(0.95)).toBe(-1);
    expect(told(1)).toBe(-1);
  });
});

describe("round LM-C188: the stage a move left", () => {
  const traces = laptops(0.4), side = Uint8Array.from(traces, ({ events }) => events.length > 4 ? 1 : 2);

  it("is no kind of case on Compare, and none of the others is said in words", () => {
    const compared = compareCases(wholly(casesOfLogSlices(traces, STAGES)), side, calendarSeconds)!;
    expect(compared.kinds.map(({ label }) => label)).toContain("model");
    expect(compared.kinds.some(({ label }) => label === "from")).toBe(false);
    const lines = comparisonSentences(compared, [{ short: "Again", words: "the cases imaged again" }, { short: "Others", words: "the other cases" }], { duration: longDuration, share: shareText }).map((line) => plainText(line));
    expect(lines.some((line) => line.includes("“Imaging failed”") && line.endsWith("none of the other cases."))).toBe(true);
    expect(lines.join("\n")).not.toMatch(/(?:^|\s)0% /);
  });

  it("is nothing filtered cases differ in", () => {
    const kept = traces.filter(({ attributes }) => attributes!.model === "Surface");
    expect(standOuts(kept, attributeBreakdowns(kept), wholeLogCounts(traces, attributeBreakdowns(traces)), STAGES, 10).map(({ label }) => label)).toEqual([]);
  });
});

describe("round LM-C188: cases of a single move", () => {
  const NAMES = ["Candidate", "From stage", "To stage", "Moved on"], COLUMNS = { id: "Candidate", step: "To stage", time: "Moved on" };
  const text = async (single: number, created = false) => {
    const rows = Array.from({ length: 40 }, (_, index) => {
      const row = (from: string, to: string, day: number) => [`C${index}`, from, to, iso(index * 24 + day * 24).slice(0, 16).replace("T", " "), ...(created ? [iso(index * 24 - 30).slice(0, 16).replace("T", " ")] : [])];
      return index < single ? [row("Applied", "Rejected", 0)] : [row("Applied", "Interview", 0), row("Interview", "Hired", 5)];
    }).flat(), names = created ? [...NAMES, "Created"] : NAMES;
    return firstStagesText(await fileWithFirstStages(new File([`${[names, ...rows].map((row) => row.join(",")).join("\n")}\n`], "moves.csv"), ",", COLUMNS, rows));
  };

  it("are said to last 0 seconds for want of a date, where they are many", async () => {
    expect(await text(12)).toContain("The 12 with a single move therefore last 0 seconds: how long they really took is not known.");
    expect(await text(2)).toMatch(/at the time of the first move\.$/);
    expect(await text(12, true)).toMatch(/They came to it at “Created”\.$/);
  });

  it("are not what the others take longer than", () => {
    const next = randomly(3), traces = Array.from({ length: 400 }, (_, index) => {
      const at = index * 7, gone = next() < 0.55, hours = 30 + next() * 100;
      return { case_id: `C${index}`, attributes: {}, events: gone ? [[0, at], [1, at]] : [[0, at], [2, at], [3, at + hours]] };
    }).map((item) => ({ ...item, events: item.events.map(([activity, at]) => ({ activity: activity!, timestamp: iso(at!), attributes: {} })) })) as unknown as Trace[];
    expect(stepStandOuts(traces, ["Applied", "Rejected", "Interview", "Hired"]).filter(({ median, othersMedian }) => median === 0 || othersMedian === 0)).toEqual([]);
  });
});

it("round LM-C188: two things that make cases longer together are told with the wait that makes up most of it", () => {
  const next = randomly(8), names = ["Filed", "Registered", "Assessed", "Sent"], traces = Array.from({ length: 900 }, (_, index) => {
    const material = ["Steel", "Copper", "Plastic"][index % 3]!, product = ["Pro", "Basic"][Math.floor(next() * 2)]!, slow = material === "Steel" && product === "Pro";
    const first = index * 5, second = first + 10 + next() * 5, third = second + (slow ? 110 : 25) * (0.2 + 1.6 * next()), last = third + (slow ? 45 : 14) * (0.2 + 1.6 * next());
    return { case_id: `K${index}`, attributes: { material, product }, events: [first, second, third, last].map((at, activity) => ({ activity, timestamp: iso(at), attributes: {} })) };
  }) as unknown as Trace[];
  const { table, running, later } = wholly(logCasesSlices(traces, names)), found = wholly(combinedCauseSlices(traces, { table, running, later }, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds));
  expect(found.map((item) => plainText(causeSentence(item, names, longDuration)))[0]).toMatch(/typically take 6[.\d]* days; with only .* Most of that is the wait from “Registered” to “Assessed”: 4[.\d]* days, the others 1[.\d]* days\.$/);
});
