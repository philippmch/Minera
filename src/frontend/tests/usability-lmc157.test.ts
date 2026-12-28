// Round LM-C157: steps that keep cases waiting because many wait at once, steps done on some days of the month, weekdays that only a few bad weeks fell on, and filters that are no finding.
import { describe, expect, it } from "vitest";
import { FILTER_NAMES } from "../src/case-groups";
import { calendarSeconds } from "../src/calendar-seconds";
import { compareSlices, comparisonSentences } from "../src/compare";
import { casesOfLogSlices } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { queueCasesWords, queueCourseSlices, queueMostWords, queueSentence, queueTable, queueWaitSlices } from "../src/queue-waits";
import { inShort } from "../src/report";
import { reportFindingSlices, reportTables } from "../src/report-findings";
import { shareText } from "../src/share-words";
import { wholly } from "../src/slices";
import { longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";
import { weekSentence, weekTimeSlices } from "../src/week-times";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2026, 1, 2), NAMES = ["Opened", "Checked", "Solved", "Closed"];
/** The same numbers in every run, dealt as by chance. */
const dealer = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
interface Kind {
  seed?: number; size?: number; days?: number;
  /** So many people solve them, two hours each, first come first served; without: as long as `wait` says, however many come. */
  hands?: number; wait?: (from: Date) => number;
  /** Whether each has cases of their own, and only the first one more than there is time for. */
  own?: boolean;
  /** Bursts after a release. */ bursts?: number;
  /** When it is solved at the earliest. */ on?: (from: number) => number;
}
/** Tickets round the clock. */
function log({ seed = 1, size = 3000, days = 200, hands = 0, wait = () => 6, own = false, bursts = 0, on = (at) => at }: Kind) {
  const chance = dealer(seed), exp = (hours: number) => -Math.log(1 - chance()) * hours * HOUR;
  const cases = Array.from({ length: size }, (_, index) => { const hot = bursts && chance() < 0.4, opened = START + (hot ? (Math.floor(chance() * bursts) + 0.5) * days / bursts + chance() * 5 : chance() * days) * DAY; return { index, opened, checked: opened + exp(0.5), site: ["Leeds", "York", "Hull"][Math.floor(chance() * 3)], solved: 0, by: "" }; });
  const free = new Array<number>(hands).fill(0), names = ["Dev", "Elif", "Finn", "Gus", "Hana"];
  for (const one of [...cases].sort((a, b) => a.checked - b.checked)) {
    if (!hands) { one.by = names[Math.floor(chance() * 4)]; one.solved = on(one.checked + exp(wait(new Date(one.checked)))); continue; }
    const who = own ? Math.floor(chance() * hands) : free.indexOf(Math.min(...free));
    one.by = names[who]; one.solved = free[who] = Math.max(one.checked, free[who]) + (own && who ? 0.3 : 1) * (1.2 + 1.6 * chance()) * HOUR;
  }
  const traces = cases.map(({ index, opened, checked, solved, by, site }) => ({ case_id: `T-${index}`, attributes: { site }, events: [[opened, "Portal"], [checked, "Amy"], [solved, by], [solved + exp(5), "System"]].map(([time, resource], activity) => ({ activity, resource, timestamp: new Date(time as number).toISOString(), attributes: {} })) })) as unknown as Trace[];
  return { traces, cases: wholly(logCasesSlices(traces, NAMES)) };
}
const queues = (kind: Kind) => wholly(queueWaitSlices(log(kind).cases, UTC_CLOCK, calendarSeconds, null));
const week = (kind: Kind) => wholly(weekTimeSlices(log(kind).cases, UTC_CLOCK, calendarSeconds)).map((item) => plainText(weekSentence(item, NAMES, longDuration)));

describe("many waiting at once", () => {
  const busy: Kind = { hands: 2, bursts: 6, size: 3400 };
  it("is told of the step that gets no more done, with how much that is", () => {
    const { cases } = log(busy), [item, ...more] = queues(busy);
    expect(more).toEqual([]);
    expect(item.step).toBe(2);
    expect(plainText(queueSentence(item, NAMES, longDuration))).toMatch(/^Once more than \d+ cases wait for “Solved”, the next one typically waits [\d.]+ days, otherwise [\d.]+ hours\. About 2[2-5] a day get done(, however many wait| then)\.$/);
    expect(item.median[0]).toBeGreaterThan(3 * item.median[1]);
    expect(item.waits[0] + item.waits[1]).toBe(3400);
    expect(item.ids).toHaveLength(item.waits[0]);
    expect(queueCasesWords(item, NAMES)).toBe(`cases that came to wait for “Solved” behind more than ${item.cut} others`);
    expect(queueMostWords(item, UTC_CLOCK)).toMatch(/^It came to that \d+ times; the most at once were \d+, on \d+ [A-Z][a-z]{2} 2026\.$/);
    const course = wholly(queueCourseSlices(cases.table, item))!;
    expect(Math.max(...course.counts)).toBe(item.most);
    const table = queueTable([item], NAMES, false);
    expect([...table.rows][0]).toHaveLength(table.columns.length);
  });
  it("names the one whose cases queue while the others keep up", () => {
    const items = queues({ hands: 3, own: true, size: 5600 });
    expect(items.map(({ by }) => by)).toEqual(["Dev"]);
    expect(plainText(queueSentence(items[0], NAMES, longDuration))).toContain("wait for “Solved” with Dev, the next one");
  });
  it("is no news where it takes long for another reason", () => {
    for (let seed = 1; seed < 5; seed++) {
      expect(queues({ seed })).toEqual([]);
      expect(queues({ seed, bursts: 6 })).toEqual([]);
      // Slow weeks, whatever comes in; and a month's end.
      expect(queues({ seed, wait: (from) => Math.floor(+from / (7 * DAY)) % 3 ? 4 : 30 })).toEqual([]);
      expect(queues({ seed, wait: (from) => from.getUTCDate() > 25 ? 40 : 6 })).toEqual([]);
    }
  });
  it("comes among the first things a log says, and not of a filtered one", () => {
    const { traces } = log(busy), data = { dataset: "tickets.csv", trace_count: traces.length, event_count: 4 * traces.length, activities: NAMES.map((name, at) => ({ name, count: traces.length, start_count: at ? 0 : traces.length, end_count: at === 3 ? traces.length : 0, rework_cases: 0 })), edges: [], variants: [{ activities: [0, 1, 2, 3], count: traces.length }], resources: { resources: [] }, traces } as unknown as MineraExport;
    const request = { data, traces, working: { on: false, text: "" }, map: null, mapNote: null }, findings = wholly(reportFindingSlices(request));
    expect(inShort(findings).shown.filter(({ text }) => plainText(text).startsWith("Once more than")).map(({ at }) => at)).toEqual([{ view: "timing", part: "When many cases wait at once" }]);
    expect(reportTables(request, findings, new Set(["differences"])).map(({ name }) => name)).toContain("Many waiting at once");
    // The cases the filters leave out wait as well.
    expect(wholly(reportFindingSlices({ ...request, allCases: 9000 })).queues).toEqual([]);
  });
});

describe("days of the month", () => {
  const next = (at: number, from: number, to: number) => { let day = Math.floor(at / DAY) * DAY + DAY; while (new Date(day).getUTCDate() < from || new Date(day).getUTCDate() > to) day += DAY; return day + 10 * HOUR; };
  it("tells a step done on the same date each month", () => {
    expect(week({ on: (at) => next(at, 25, 25) })).toEqual([expect.stringMatching(/^“Solved” is done on the 25th of a month only: cases typically wait 1\d(\.\d)? days for it, 9\d% of all the time between steps\.$/)]);
    // On the working day before, where it is a weekend.
    const payday = (at: number): number => { const date = new Date(next(at, 25, 25)), day = date.getUTCDay(), paid = +date - (day === 6 ? DAY : day === 0 ? 2 * DAY : 0); return paid > at ? paid : payday(at + 4 * DAY); };
    expect(week({ on: payday })).toEqual([expect.stringMatching(/^“Solved” is done on the 24th or 25th of a month only: /)]);
  });
  it("counts from the end where it goes by that", () => {
    const last = (at: number) => { let day = Math.floor(at / DAY) * DAY + DAY; while (new Date(day + DAY).getUTCDate() !== 1) day += DAY; return day + 10 * HOUR; };
    expect(week({ on: last })).toEqual([expect.stringMatching(/^“Solved” is done on the last day of a month only: /)]);
  });
});

describe("a weekday or the end of a month", () => {
  it("is told where it comes again, not where a queue happened to be long", () => {
    expect(week({ wait: (from) => from.getUTCDay() === 5 ? 20 : 6 })).toEqual([expect.stringMatching(/on a Friday/)]);
    for (let seed = 1; seed < 7; seed++) expect(week({ seed, hands: 2, bursts: 5, size: 3400 })).toEqual([]);
  });
});

describe("what a filter keeps", () => {
  /** Half the approvals ask a question first; `filters` keep those that do not, or some of a high amount. */
  const lines = (keptBy: readonly string[]) => {
    const chance = dealer(3), names = ["Entered", "Question", "Approved"], traces = Array.from({ length: 900 }, (_, index) => { let at = START + chance() * 100 * DAY; const steps = index % 2 ? [0, 1, 2] : [0, 2]; return { case_id: `R-${index}`, attributes: {}, events: steps.map((activity) => ({ activity, timestamp: new Date(at += (5 + (index % 2 ? 0 : 20)) * HOUR * (0.5 + chance())).toISOString(), attributes: {} })) }; }) as unknown as Trace[];
    const compared = wholly(compareSlices(wholly(casesOfLogSlices(traces, names)), Uint8Array.from(traces, (_, index) => index % 2 ? 2 : 1), calendarSeconds))!;
    return comparisonSentences(compared, FILTER_NAMES, { duration: longDuration, share: shareText, keptBy }).map(plainText);
  };
  it("is not told as what they do", () => {
    const told = lines(["cases with “Entered” in the last 6 days of a month, then “Approved”"]);
    expect(told.join(" ")).not.toMatch(/none of them|100% of|same steps/i);
    expect(told[0]).toMatch(/^The cases shown typically take/);
  });
  it("is told where the filters say nothing of steps", () => expect(lines(["cases with Site “Hull”"]).join(" ")).toContain("None of them go through “Question”"));
});
