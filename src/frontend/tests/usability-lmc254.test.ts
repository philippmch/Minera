// Round LM-C254: whose turn the unfinished cases are, how many of the picked cases the next export still holds, who leaves a step out,
// the instrument a step is repeated on, and an hour of the day that only says who did the step.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, attributeBreakdownSlices, findingColumns } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { carriedFiltersOffer } from "../src/carry-filters";
import { standingSlices } from "../src/case-worth";
import { causeSentence, combinedCauseSlices } from "../src/combined-causes";
import { UTC_CLOCK } from "../src/log-clock";
import { logChangeSlices } from "../src/log-changes";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { repeatsBySlices } from "../src/repeats-by-kind";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { shareChangeSentence } from "../src/share-changes";
import { skippedStepSentence, skippedStepSlices, skippedStepTable } from "../src/skipped-steps";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";
import { comesNextSlices, nextWords, turnsOf, turnsTable } from "../src/work-list";

/** The same numbers on every run. */
function drawn(seed: number): () => number {
  return () => { seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff; return seed / 0x80000000; };
}
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6, 8);

interface Step { step: number; at: number; who?: string | null; own?: Record<string, string> }
const trace = (id: string, steps: readonly Step[], attributes: Record<string, string> = {}) => ({ case_id: id, attributes: {}, events: steps.map(({ step, at, who = null, own }) => ({ activity: step, timestamp: new Date(at).toISOString(), resource: who, attributes: { ...attributes, ...own } })) }) as unknown as Trace;
const casesOf = (traces: readonly Trace[], names: readonly string[], end: number | null = null) => wholly(logCasesSlices(traces, names, end));
const exported = (traces: readonly Trace[], names: readonly string[]): MineraExport => {
  const variants = new Map<string, number>();
  for (const { events } of traces) { const key = events.map(({ activity }) => activity).join(); variants.set(key, (variants.get(key) ?? 0) + 1); }
  return { dataset: "log", activities: names.map((name) => ({ name, count: 1, start_count: 0, end_count: 0 })), edges: [], trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0),
    variants: [...variants].sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ count, activities: key.split(",").map(Number) })) } as unknown as MineraExport;
};
const findings = (traces: readonly Trace[], names: readonly string[]) => wholly(reportFindingSlices({ data: exported(traces, names), traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));

describe("round LM-C254: whose turn it usually is", () => {
  const NAMES = ["Opened", "Work started", "User answered", "Closed"], END = START + 150 * DAY;
  /** 900 tickets, six a day, until the log ends. Whoever starts on one closes it, after an answer of the user that nobody is named for. */
  const tickets = (() => { const draw = drawn(8); return Array.from({ length: 900 }, (_, index) => {
    const who = ["Ann", "Bob"][Math.floor(2 * draw())], steps: Step[] = [];
    let at = START + index / 6 * DAY;
    for (const step of [0, 1, 2, 3]) { if (step) at += (20 + 20 * draw()) * HOUR; if (at > END) break; steps.push({ step, at, who: step === 1 || step === 3 ? who : null }); }
    return trace(`T${index}`, steps);
  }); })();
  const cases = casesOf(tickets, NAMES, END), standing = wholly(standingSlices(cases.table, cases.running, cases.end, calendarSeconds, null)), next = wholly(comesNextSlices(standing, cases.table, null)), turns = turnsOf(standing, next, null);
  const starter = (index: number) => tickets[index].events[1]?.resource;
  it("says it by who had the case last, also past a step of nobody", () => {
    const answered = standing.find(({ activity }) => activity === "User answered")!; expect(answered.cases.length).toBeGreaterThan(2);
    expect(nextWords(answered.cases, next)).toBe("Closed");
    for (const index of answered.cases) expect(next.get(index)!.who).toEqual([starter(index)]);
  });
  it("puts the cases of one person together, and those of nobody last", () => {
    const all = standing.flatMap((row) => row.cases); expect(turns.length).toBeGreaterThanOrEqual(2);
    expect(turns.flatMap((row) => row.cases).sort((a, b) => a - b)).toEqual([...all].sort((a, b) => a - b));
    for (const row of turns) { expect([...row.since]).toEqual([...row.since].sort((a, b) => b - a)); expect(row.max).toBe(row.since[0]); }
    expect(turns.findIndex(({ who }) => !who.length)).toBe(turns.some(({ who }) => !who.length) ? turns.length - 1 : -1);
    const sheet = turnsTable(turns, next, null, false); expect(sheet.columns[0].header).toBe("Usually goes on with them"); expect(Array.from(sheet.rows, (row) => Array.from(row)[2])).toEqual(turns.map((row) => row.cases.length));
  });
  it("is left out where it is not known of half the cases, or all are one person's", () => {
    expect(turnsOf(standing, new Map(), null)).toEqual([]);
    expect(turnsOf(standing, new Map([...next].map(([index, own]) => [index, { ...own, who: ["Ann"] }])), null)).toEqual([]);
  });
  it("names how many where cases of one step go on to different ones", () => {
    const three = new Map([[1, { steps: ["A"], who: [] }], [2, { steps: ["A"], who: [] }], [3, { steps: ["C", "B"], who: [] }]]) as never;
    expect(nextWords([1, 2], three)).toBe("A"); expect(nextWords([1, 2, 3], three)).toBe("A (2), B or C (1)"); expect(nextWords([1, 2, 3], three, 1)).toBe("A (2), …"); expect(nextWords([1, 9], three)).toBe("A (1)");
  });
});

describe("round LM-C254: cases picked by their id in the export before", () => {
  const offer = (caseIds: string[] | null, dataset = "december.csv") => carriedFiltersOffer({ from: "november.csv", filters: { keepCaseIds: ["a", "b", "c"] } }, { activities: [], resources: [], dataset, caseIds });
  it("are counted in the next one", () => {
    expect(offer(["b", "c", "x"]).missing).toEqual(["holds 2 of the 3 cases picked by their id in november.csv"]); expect(offer(["b", "c", "x"]).keepsNothing).toBeFalsy();
    expect(offer(["a", "b", "c", "x"]).missing).toEqual([]);
    expect(offer(["x"]).missing).toEqual(["holds none of the 3 cases picked by their id in november.csv"]); expect(offer(["x"]).keepsNothing).toBe(true);
  });
  it("may not be there as long as the ids are not known, and are in the same file", () => {
    expect(offer(null).missing).toEqual(["may not hold the cases picked by their id in november.csv"]); expect(offer(null, "november.csv").missing).toEqual([]);
  });
});

describe("round LM-C254: who leaves a step out", () => {
  const NAMES = ["Applied", "Phone screen", "Interview", "Second interview", "Offer", "Rejected"], PEOPLE = ["Ann", "Bob", "Cem", "Lena"];
  /** 1,200 applicants: Lena phones a third of hers, and two in three of those not phoned are turned down right after the interview; of the others one in five. */
  const applicants = (alone: boolean) => { const draw = drawn(21); return Array.from({ length: 1200 }, (_, index) => {
    const who = PEOPLE[Math.floor(4 * draw())], phoned = draw() < (alone ? who === "Lena" ? 0.33 : 1 : 0.8), out = draw() < (phoned ? 0.2 : 0.66), path = [0, ...(phoned ? [1] : []), 2, ...(out ? [5] : [3, draw() < 0.4 ? 4 : 5])];
    return trace(`A${index}`, path.map((step, place) => ({ step, at: START + index * 6 * HOUR + place * 2 * DAY, who })));
  }); };
  const skipped = (alone: boolean) => wholly(skippedStepSlices(casesOf(applicants(alone), NAMES), null)).filter(({ step }) => step === 1);
  it("is told with the step, and what comes right after it", () => {
    const [found] = skipped(true); expect(found).toMatchObject({ step: 1, to: 2, then: 5, straight: true }); expect(found.mostly?.label).toContain("“Lena”"); expect(found.mostly?.cases).toBe(found.without.cases);
    expect(plainText(skippedStepSentence(found, NAMES))).toMatch(/^Where “Phone screen” is left out before “Interview”, 6\d% of the cases go straight on to “Rejected”, otherwise (?:1|2)\d%\. All \d+ cases without it are with .*“Lena”\.$/);
    expect(Array.from(skippedStepTable([found], NAMES).rows, (row) => Array.from(row)[2])).toEqual(["Rejected (right after it)"]);
  });
  it("is nobody where all of them do", () => { const [found] = skipped(false); expect(found).toBeDefined(); expect(found.mostly).toBeUndefined(); });
});

describe("round LM-C254: a step repeated for what is only in its own rows", () => {
  const NAMES = ["Received", "Measured", "Reported"];
  const samples = (often: number, column = "Instrument") => { const draw = drawn(31); return Array.from({ length: 2400 }, (_, index) => {
    const instrument = `ICP-${1 + Math.floor(3 * draw())}`, own = { [column]: instrument }, again = draw() < (instrument === "ICP-2" ? 0.21 : often), at = START + index * HOUR;
    return trace(`S${index}`, [{ step: 0, at }, { step: 1, at: at + HOUR, own }, ...(again ? [{ step: 1, at: at + 5 * HOUR, own }] : []), { step: 2, at: at + 9 * HOUR }], { Matrix: ["Drinking", "Waste"][index % 2] });
  }); };
  const by = (traces: readonly Trace[]) => wholly(repeatsBySlices(casesOf(traces, NAMES).table, "Measured", traces));
  it("names the instrument", () => {
    const traces = samples(0.04), found = by(traces)!; expect(found.label).toBe("Instrument “ICP-2”"); expect(found.cases).toBeGreaterThan(100);
    expect(inShort(findings(traces, NAMES)).shown.map(({ text }) => plainText(text as never)).filter((line) => /most often “Measured” \(\d+ cases, 7\d% of them with Instrument “ICP-2”\)\.$/.test(line))).toHaveLength(1);
  });
  it("names none where each has its part of them, nor what came of the step", () => { expect(by(samples(0.21))).toBeNull(); expect(by(samples(0.04, "Result"))).toBeNull(); });
});

describe("round LM-C254: an hour of the day that only says who did the step", () => {
  const NAMES = ["Reported", "Confirmed", "Estimate received", "Paid"];
  /**
   * 4,800 claims: seven in ten of those for glass are confirmed and paid by a system, at any hour; the others are confirmed by people from 8 to 17 h,
   * those that came in at night first thing in the morning, and one in ten is declined.
   */
  const claims = (() => { const draw = drawn(77); return Array.from({ length: 4800 }, (_, index) => {
    const glass = draw() < 0.18, system = glass && draw() < 0.7, spread = Math.sqrt(-2 * Math.log(draw() || 0.5)) * Math.cos(2 * Math.PI * draw()), amount = Math.round((glass ? 450 : 2600) * Math.exp(0.75 * spread));
    const reported = START - 8 * HOUR + (Math.floor(index / 14) + (6 + 17 * draw()) / 24) * DAY, later = reported + 9 * HOUR * Math.exp(1.2 * (draw() - 0.5)), hour = (later % DAY) / HOUR;
    const at = system ? reported + HOUR / 10 : hour >= 17 ? later + (32 + draw() - hour) * HOUR : hour < 8 ? later + (8 + draw() - hour) * HOUR : later;
    return trace(`C${index}`, [{ step: 0, at: reported }, { step: 1, at, who: system ? "system" : ["Ada", "Ben", "Cem"][index % 3] }, ...(!system && draw() < 0.9 ? [{ step: 2, at: at + (2 + 2 * draw()) * DAY }] : []), { step: 3, at: at + (9 + 9 * draw()) * DAY }], { kind: glass ? "Glass" : ["Collision", "Theft"][index % 2], amount: String(amount) });
  }); })();
  it("is not told as what decides the next step", () => {
    const causes = wholly(combinedCauseSlices(claims, casesOf(claims, NAMES), findingColumns(claims, wholly(attributeBreakdownSlices(claims, {}))), UTC_CLOCK, calendarSeconds)).map((item) => plainText(causeSentence(item, NAMES, String)));
    expect(causes.filter((line) => / between \d+:00 and /.test(line))).toEqual([]);
  });
});

describe("round LM-C254: a limit that moved for two steps of the same cases", () => {
  it("is said once, of both", () => {
    const draw = drawn(3), names = ["Asked", "Assessor ordered", "Damage assessed", "Paid"], moved = Date.UTC(2025, 6, 1);
    const traces = Array.from({ length: 3000 }, (_, index) => { const at = START + index / 3000 * 340 * DAY, amount = Math.round(500 + 9500 * draw()), large = amount >= (at < moved ? 6000 : 3000);
      return trace(`L${index}`, [0, ...(large ? [1, 2] : []), 3].map((step, place) => ({ step, at: at + place * 20 * HOUR })), { amount: String(amount) }); });
    const changes = wholly(logChangeSlices(traces, casesOf(traces, names), attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds)), limits = changes.steps.filter(({ limit }) => limit);
    expect(limits).toHaveLength(1);
    expect(plainText(shareChangeSentence(limits[0], names))).toMatch(/^Since July 2025 “Assessor ordered” and “Damage assessed” are for cases with amount of 3,000 or more\. Before, they were for those of 6,000 or more\. \d+% of all cases go through them since then, \d+% before\./);
    expect(changes.steps.filter(({ deed, limit }) => !limit && deed.kind === "through" && (deed.step === 1 || deed.step === 2))).toEqual([]);
  });
});
