// Round LM-C356: an export of some weeks has only the later steps of the cases that were under way when it begins; what they did before is not known, not left out.
import { describe, expect, it } from "vitest";
import { attributeBreakdownSlices } from "../src/attribute-breakdown";
import { ruleResultSlices } from "../src/case-rules";
import { flatCaseSlices } from "../src/flat-cases";
import { logClock } from "../src/log-clock";
import { longerCaseSlices, longerThroughSlices, outcomeSlices, weekToldSlices } from "../src/log-findings";
import { begunCaseSlices } from "../src/open-cases";
import { logCasesSlices } from "../src/over-time";
import { earlySlices } from "../src/rule-suggestions";
import { halfwayLeftOutSlices, seenWholeSlices, uncountedWords } from "../src/seen-whole";
import { wholly } from "../src/slices";
import { slowCaseSlices } from "../src/slow-where";
import { caseSpanSlices } from "../src/case-groups";
import type { Trace } from "../src/types";
import { inShort, inShortSoon, type ReportFindings } from "../src/report";
import { UTC_CLOCK } from "../src/log-clock";
import { wayCaseSlices } from "../src/usual-lines";
import type { ProcessTreeNode } from "../src/types";
import { topMayBeCut, wholePathSlices } from "../src/whole-paths";
import { firstStepsUnknownSlices, underWaySlices } from "../src/under-way";

const DAY = 86_400_000, HOUR = 3_600_000, T0 = Date.UTC(2025, 2, 3), NAMES = ["Received", "Checked", "Approved", "Payment sent"];
/** Claims, eight a day at office hours: checked within hours, approved by a nightly run after `slow` or `quick` days, paid by another three days later. Every one of them goes the same way. */
function claims(days: number, quick = 6, slow = 20): Trace[] {
  const found: Trace[] = [];
  for (let n = 0; n < days * 8; n++) {
    const begin = T0 + Math.floor(n / 8) * DAY + (8 + n % 8) * HOUR, long = n % 3 === 0, approved = T0 + (Math.floor(n / 8) + (long ? slow : quick) + n * 7 % 5 - 2) * DAY + 22 * HOUR;
    found.push({ case_id: `c${n}`, attributes: { Branch: long ? "North" : "South" }, events: [begin, begin + 2 * HOUR, approved, approved + 3 * DAY + HOUR].map((time, activity) => ({ activity, timestamp: new Date(time).toISOString(), resource: null, attributes: {} })) } as unknown as Trace);
  }
  return found;
}
/** What was done from one day to another, as an export of those weeks has it. */
const weeks = (traces: readonly Trace[], from: number, to: number): Trace[] => traces.flatMap((trace) => {
  const events = trace.events.filter(({ timestamp }) => Date.parse(timestamp!) >= T0 + from * DAY && Date.parse(timestamp!) < T0 + to * DAY);
  return events.length ? [{ ...trace, events }] : [];
});
const casesOf = (traces: readonly Trace[]) => wholly(logCasesSlices(traces, NAMES));
const askedOf = (traces: readonly Trace[]) => ({ traces, activities: NAMES, breakdowns: wholly(attributeBreakdownSlices(traces)) });
const all = claims(200), cut = weeks(all, 60, 130);

describe("the cases a log shows from halfway on", () => {
  it("are those that begin with a later step, and have no steps where it is asked what cases come to", () => {
    const cases = casesOf(cut), whole = wholly(seenWholeSlices(cases)), halfway = wholly(halfwayLeftOutSlices(cases))!;
    expect(halfway.length).toBeGreaterThan(40);
    for (const index of halfway) expect(cut[index].events[0].activity).toBeGreaterThan(0);
    const { table } = cases, left = new Set(halfway);
    for (let index = 0; index < cut.length; index++) {
      const steps = Array.from(whole.table.steps.subarray(whole.table.offsets[index], whole.table.offsets[index + 1]));
      expect(steps).toEqual(left.has(index) ? [] : Array.from(table.steps.subarray(table.offsets[index], table.offsets[index + 1])));
    }
    expect(whole.table.ids).toBe(table.ids);
    // Asked again it is the same object, by which what is found in it is kept.
    expect(wholly(seenWholeSlices(cases))).toBe(whole);
  });
  it("count as before in a whole log, and where hardly any others are over", () => {
    const whole = casesOf(all), month = casesOf(weeks(all, 60, 74));
    expect(wholly(seenWholeSlices(whole))).toBe(whole);
    expect(wholly(underWaySlices(month.table))).not.toBeNull();
    expect(wholly(halfwayLeftOutSlices(month))).toBeNull();
    expect(wholly(seenWholeSlices(month))).toBe(month);
    // But never where something is counted from the first step on.
    expect(wholly(halfwayLeftOutSlices(month, true))!.length).toBeGreaterThan(0);
    expect(wholly(seenWholeSlices(month, true))).not.toBe(month);
  });
});

describe("what is told of an export of ten weeks of a process where every case goes the same way", () => {
  it("is not that one branch's cases come to the first steps less often", () => {
    const asked = askedOf(cut), halves = wholly(halfwayLeftOutSlices(casesOf(cut)))!, north = Array.from(halves).filter((index) => cut[index].attributes!.Branch === "North").length;
    // Twice as many cases are South's, and most of those under way are North's.
    expect(north).toBeGreaterThan(halves.length / 2);
    expect(wholly(outcomeSlices(asked)).filter(({ step }) => step < 2)).toEqual([]);
  });
  it("is not that cases that start by day go through the first step", () => {
    expect(wholly(weekToldSlices(askedOf(cut), casesOf(cut), logClock(cut), null)).filter(({ kind }) => kind === "step" || kind === "case")).toEqual([]);
  });
  it("is not that cases take longer through the first steps, which those under way have before the log", () => {
    const log = weeks(claims(200, 18, 26), 60, 110), halfway = wholly(halfwayLeftOutSlices(casesOf(log)))!;
    expect(halfway.length).toBeGreaterThan(100);
    expect(wholly(longerThroughSlices(askedOf(log)))).toEqual([]);
  });
  it("is not that North's leave the usual way, which all go", () => {
    const tree = { operator: "sequence", children: [0, 1, 2, 3].map((activity) => ({ operator: "activity", activity })) } as unknown as ProcessTreeNode, ways = new Map<string, number>();
    for (const { events } of cut) { const way = events.map(({ activity }) => activity).join(); ways.set(way, (ways.get(way) ?? 0) + 1); }
    const variants = Array.from(ways, ([way, count]) => ({ count, activities: way.split(",").map(Number) })) as unknown as Parameters<typeof wayCaseSlices>[1];
    expect(wholly(wayCaseSlices(tree, variants, cut, casesOf(cut), UTC_CLOCK))).toBeNull();
  });
  it("is still which cases take longer, by the whole ones", () => {
    const [first] = wholly(longerCaseSlices(askedOf(weeks(all, 30, 170))));
    expect(first.label).toContain("North");
  });
});

describe("a payment without its approval", () => {
  // The last one waited longer for its payment than nearly all, and is paid weeks after the log begins.
  const late = { ...all[60 * 8 - 1], case_id: "late", events: [all[60 * 8 - 1].events[3]] } as Trace;
  it("is not told of a case approved before the log begins", () => {
    const cases = casesOf(cut), begun = wholly(firstStepsUnknownSlices(cases.table));
    expect(begun.length).toBeGreaterThan(0);
    expect(wholly(earlySlices(cut, cases.table, cases.running, begun))).toBeNull();
    expect(Array.from(wholly(begunCaseSlices(cut, NAMES))).reduce((sum, is) => sum + is, 0)).toBeGreaterThanOrEqual(begun.length);
  });
  it("is told of one that came long after", () => {
    const end = T0 + 128 * DAY, never = Array.from({ length: 6 }, (_, n) => ({ ...late, case_id: `never${n}`, events: [{ ...late.events[0], timestamp: new Date(end + n * HOUR).toISOString() }] }) as Trace), log = [...cut, ...never], cases = casesOf(log);
    const begun = wholly(firstStepsUnknownSlices(cases.table)), [result] = wholly(ruleResultSlices(log, cases.table, cases.running, [{ kind: "before", a: "Approved", b: "Payment sent" }], begun));
    expect(result.broken.map((index) => log[index].case_id)).toEqual(never.map(({ case_id }) => case_id));
  });
  it("counts what the log's start already cut short, once", () => {
    const { table } = casesOf(cut), [id] = wholly(firstStepsUnknownSlices(table));
    expect(wholly(firstStepsUnknownSlices(table, [id, "other"])).filter((own) => own === id)).toHaveLength(1);
    const whole = wholly(flatCaseSlices(all, NAMES)), own = ["c1"];
    expect(wholly(firstStepsUnknownSlices(whole, own))).toBe(own);
  });
});

describe("an export of visits booked weeks ahead", () => {
  const variantsOf = (log: readonly Trace[]) => {
    const ways = new Map<string, number>();
    for (const { events } of log) { const way = events.map(({ activity }) => activity).join(); ways.set(way, (ways.get(way) ?? 0) + 1); }
    return { variants: [...ways].sort((a, b) => b[1] - a[1]).map(([way, count]) => ({ count, activities: way.split(",").map(Number) })), trace_count: log.length } as unknown as Parameters<typeof wholePathSlices>[1];
  };
  /** Visits: booked two or three weeks ahead, then seen and told by letter, a third of them checked before, a third after. */
  const visits = Array.from({ length: 24 * 200 }, (_, n) => {
    const begin = T0 + Math.floor(n / 24) * DAY + 9 * HOUR, seen = begin + (14 + n % 10) * DAY, [way, times] = [[[0, 2, 3], [begin, seen, seen + DAY]], [[0, 1, 2, 3], [begin, seen - HOUR, seen, seen + DAY]], [[0, 2, 1, 3], [begin, seen, seen + HOUR, seen + DAY]]][n % 3];
    return { case_id: `v${n}`, attributes: {}, events: times.map((time, at) => ({ activity: way[at], timestamp: new Date(time).toISOString(), resource: null, attributes: {} })) } as unknown as Trace;
  });
  const told = (log: readonly Trace[]) => wholly(wholePathSlices(casesOf(log), variantsOf(log)));
  it("does not have its slowest cases go through the first step and half of the others do not", () => {
    const log = weeks(visits, 60, 98), cases = casesOf(log), measure = (from: number, to: number) => (to - from) / 1000;
    const slow = wholly(slowCaseSlices(cases, wholly(caseSpanSlices(cases.table, measure)).seconds, measure));
    // All visits are booked; no other reason is found, as nothing else makes them long.
    expect(slow?.reasons.filter(({ kind }) => kind === "through") ?? []).toEqual([]);
  });
  it("has for its most common path that of the cases it shows from start to end, where the one most take is cut short", () => {
    const log = weeks(visits, 60, 120), data = variantsOf(log), found = told(log);
    expect(data.variants[0].activities).toEqual([0]);
    expect(found).toMatchObject({ covering: 3, paths: 3 });
    if (found === null || found === "untold") throw new Error("no path");
    expect(found.activities.length).toBeGreaterThan(2);
    expect(found.activities[0]).toBe(0);
    expect(found.cases).toBeLessThan(log.length);
  });
  it("has the log's own path where cases do take it from start to end", () => {
    expect(topMayBeCut(variantsOf(visits))).toBe(false);
    expect(told(visits)).toBeNull();
  });
  it("has none told where hardly any case is seen whole", () => {
    const log = weeks(visits, 60, 120), { table } = casesOf(log);
    expect(wholly(wholePathSlices({ table, running: new Uint8Array(log.length).fill(1) }, variantsOf(log)))).toBe("untold");
  });
  it("has its paths told as before where hardly two cases go the same way", () => {
    const own = { trace_count: 100, variants: [{ count: 4, activities: [0] }, ...Array.from({ length: 96 }, (_, n) => ({ count: 1, activities: [0, ...Array<number>(n + 1).fill(1), 2] }))] } as unknown as Parameters<typeof topMayBeCut>[0];
    expect(topMayBeCut(own)).toBe(false);
    expect(topMayBeCut({ ...own, variants: own.variants.slice(0, 40) })).toBe(true);
  });
  it("has none told in \u201cIn short\u201d until it is known whose it is", () => {
    const activities = NAMES.map((name) => ({ name, count: 1, start_count: 0, end_count: 0 }));
    const data = { dataset: "x", trace_count: 900, event_count: 2000, activities, edges: [], resources: null, variants: [{ count: 400, activities: [0] }, { count: 300, activities: [0, 2, 3] }, { count: 200, activities: [3] }] };
    const of = (wholePath: ReportFindings["wholePath"]) => ({ data, duration: String, waits: [], stepDurations: [], stays: null, repeats: null, longer: [], byStep: [], waitingLonger: [], endings: null, resourceWork: null, summary: null, buckets: [], filters: [], wholePath }) as unknown as ReportFindings;
    const lines = (items: readonly { text: readonly (string | { b: string })[] }[]) => items.map(({ text }) => text.map((run) => typeof run === "string" ? run : run.b).join(""));
    expect(lines(inShortSoon(of("untold")))).toEqual([]);
    expect(lines(inShortSoon(of(null)))[0]).toContain("take the most common path (Received)");
    expect(lines(inShort(of({ cases: 312, count: 300, activities: [0, 2, 3], paths: 2, covering: 1 })).shown)[0]).toBe("96% of the cases that the log shows from start to end (312 of 900) take the most common path (Received \u2192 Approved \u2192 Payment sent); the others all take the same other path.");
  });
});

it("says which cases are not counted", () => {
  expect(uncountedWords(false)).toBe("those still running are not counted");
  expect(uncountedWords(true)).toBe("neither those still running are counted nor those under way when the log begins, which lacks their first steps");
});
