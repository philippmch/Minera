import { describe, expect, it } from "vitest";
import { attributeBreakdowns, attributeBreakdownSlices, findingColumns } from "../src/attribute-breakdown";
import { amountsOfLogSlices, chosenAmount } from "../src/case-amounts";
import { errorsAmong } from "../src/chance";
import { casesOfLogSlices } from "../src/flat-cases";
import { longerCaseSlices, longerStepSlices, longerThroughSlices, longerWaitSlices, outcomeSlices } from "../src/log-findings";
import { burstSlices } from "../src/log-pauses";
import { suggestedRuleSlices } from "../src/rule-suggestions";
import { wholly, type Slices } from "../src/slices";
import { caseSteps, eventStarts, findStartSource, parseStartTime } from "../src/step-durations";
import { calendarSeconds } from "../src/timing-overview";
import type { Trace } from "../src/types";
import { whereLongerSlices, type PlaceColumn } from "../src/where-longer";

// Round NA: a report on 860,000 events took half a minute, most of it for what the Event log had worked out already. Each
// finding is worked out once for a log now, for all the views that ask, and the times are put in order once.
const random = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const HOUR = 3_600_000, NAMES = ["Received", "Checked", "Approved", "Paid"];

/** Claims whose check takes longer in the North, with a start time beside the end time. */
function claims(count: number): Trace[] {
  const next = random(77);
  return Array.from({ length: count }, (_, at) => {
    const region = ["North", "South", "West"][at % 3], attributes = { Region: region, Amount: String(Math.round(20 + 900 * next())) };
    let time = Date.UTC(2025, 0, 6, 8) + at * HOUR;
    const steps = next() < 0.03 ? [0, 1, 3] : [0, 1, 2, 3];
    return { case_id: `C-${at}`, attributes, events: steps.map((activity) => {
      const start = time + HOUR * (1 + 3 * next()), end = start + HOUR * (activity === 1 && region === "North" ? 9 : 1) * (1 + next());
      time = end;
      return { activity, timestamp: new Date(end).toISOString(), resource: activity === 2 ? `Boss ${at % 3}` : `Clerk ${at % 7}`, attributes: { "Start time": new Date(start).toISOString() } };
    }) };
  }) as unknown as Trace[];
}
/** Two views at once: a slice of the one, a slice of the other. */
function together<T>(a: Slices<T>, b: Slices<T>): [T, T] {
  const answers: T[] = [];
  for (const works = [a, b], done = [false, false]; !done[0] || !done[1];) works.forEach((work, at) => {
    if (done[at]) return;
    const step = work.next();
    if (step.done) { done[at] = true; answers[at] = step.value; }
  });
  return [answers[0], answers[1]];
}

describe("what is found in a log", () => {
  const traces = claims(1200);
  it("is worked out once for the views that ask, each with a list of columns of its own", () => {
    const columns = together(attributeBreakdownSlices(traces), attributeBreakdownSlices(traces));
    expect(columns[0]).toEqual(columns[1]);
    columns[0].forEach((entry, at) => expect(columns[1][at]).toBe(entry));
    for (const find of [longerCaseSlices, longerThroughSlices, longerWaitSlices, outcomeSlices, longerStepSlices] as ((asked: { traces: Trace[]; breakdowns: typeof columns[0]; activities: string[] }) => Slices<unknown[]>)[]) {
      const [here, there] = together(find({ traces, breakdowns: columns[0], activities: NAMES }), find({ traces, breakdowns: columns[1], activities: [...NAMES] }));
      expect(there).toBe(here);
      // Another log's are its own.
      const other = traces.slice(0, 900);
      expect(wholly(find({ traces: other, breakdowns: attributeBreakdowns(other), activities: NAMES }))).not.toBe(here);
      expect(wholly(find({ traces, breakdowns: columns[0], activities: NAMES }))).toBe(here);
    }
    expect(wholly(longerStepSlices({ traces, breakdowns: columns[0], activities: NAMES }))[0]).toMatchObject({ step: 1 });
  });
  it("has the same columns whichever amount is added up", () => {
    const usual = wholly(attributeBreakdownSlices(traces)), amount = chosenAmount(wholly(amountsOfLogSlices(traces, NAMES)), []);
    expect(amount?.values).toBeDefined();
    const added = wholly(attributeBreakdownSlices(traces, { amounts: amount!.values }));
    findingColumns(traces, added).forEach((entry, at) => expect(entry).toBe(usual[at]));
    // A list read in another way is a column of its own.
    const changed = added.map((entry, at) => at ? entry : { ...entry, list: { separator: ";", items: 2 } });
    expect(findingColumns(traces, changed)).toBe(changed);
  });
  it("takes the amounts, the cases, the pauses and the rules from one reading", () => {
    const [amounts, same] = together(amountsOfLogSlices(traces, NAMES), amountsOfLogSlices(traces, NAMES));
    expect(same).toBe(amounts);
    const [table, again] = together(casesOfLogSlices(traces, NAMES), casesOfLogSlices(traces, NAMES));
    expect(again).toBe(table);
    const running = new Uint8Array(traces.length), rules = wholly(suggestedRuleSlices(traces, table, running));
    expect(rules.length).toBeGreaterThan(0);
    expect(wholly(suggestedRuleSlices(traces, table, running, []))).toBe(rules);
    expect(wholly(suggestedRuleSlices(traces, table, running, ["C-0"]))).not.toBe(rules);
    const [bursts, those] = together(burstSlices(traces, null), burstSlices(traces, null));
    expect(those).toBe(bursts);
  });
});

describe("the times steps start", () => {
  it("are read once a case, and again for another column", () => {
    const [trace] = claims(1), source = { kind: "column", key: "Start time", dayFirst: false } as const, starts = eventStarts(trace, source);
    expect([...starts]).toEqual(trace.events.map(({ attributes }) => parseStartTime(attributes!["Start time"]!, false)));
    expect(eventStarts(trace, source)).toBe(starts);
    expect([...eventStarts(trace, { ...source, key: "Begin" })]).toEqual(trace.events.map(() => NaN));
    expect([...eventStarts(trace, source)]).toEqual([...starts]);
  });
  it("are those of the steps", () => {
    const traces = claims(200), source = findStartSource(traces)!;
    expect(source).toMatchObject({ kind: "column", key: "Start time" });
    for (const trace of traces) for (const step of caseSteps(trace, source)) expect(new Date(step.start).toISOString()).toBe(trace.events[step.event].attributes!["Start time"]);
  });
});

describe("where cases take longer", () => {
  const middle = (times: number[]) => { const sorted = [...times].sort((a, b) => a - b), half = sorted.length >> 1; return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2; };
  /** Every value of every column, each side put in order for itself. */
  function plainly(times: Float64Array, own: Int8Array, columns: readonly PlaceColumn[]) {
    const beside = (holds: (index: number) => boolean) => {
      const [a, b] = [1, 0].map((side) => [...times.keys()].filter((index) => own[index] === side && !Number.isNaN(times[index]) && holds(index)).map((index) => times[index]));
      const both = middle([...a, ...b]), share = (side: number[]) => (side.filter((time) => time > both).length + 0.5) / (side.length + 1);
      return { told: { cases: a.length, median: middle(a), others: b.length, othersMedian: middle(b) }, above: share(a) - share(b), error: share(a) * (1 - share(a)) / a.length + share(b) * (1 - share(b)) / b.length };
    };
    const all = beside(() => true).told, whole = all.median - all.othersMedian;
    let tried = 0, best: { sure: number; place: object } | null = null;
    for (const { labels, of } of columns) labels.forEach((label, row) => {
      const there = beside((index) => of[index] === row), elsewhere = beside((index) => of[index] !== row);
      if (label === null || Math.min(there.told.cases, there.told.others, elsewhere.told.cases, elsewhere.told.others) < 30) return;
      tried++;
      const wide = there.told.median - there.told.othersMedian, left = elsewhere.told.median - elsewhere.told.othersMedian;
      if (wide * whole <= 0 || Math.abs(wide) < 1.25 * Math.abs(whole) || Math.abs(left) > 0.3 * Math.abs(wide)) return;
      const sure = Math.abs(there.above - elsewhere.above) / Math.sqrt(there.error + elsewhere.error);
      if (!best || sure > best.sure) best = { sure, place: { label, there: there.told, elsewhere: elsewhere.told } };
    });
    return best && (best as { sure: number }).sure >= errorsAmong(Math.max(1, tried)) ? (best as { place: object }).place : null;
  }
  it("is what every side put in order for itself says", () => {
    let told = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const next = random(seed * 991), size = 300 + Math.floor(700 * next()), rough = seed % 3 === 0;
      const own = Int8Array.from({ length: size }, () => next() < 0.05 ? -1 : next() < 0.4 ? 1 : 0);
      const columns = [3, 5].map((values, at): PlaceColumn => ({ id: `c${at}`, labels: Array.from({ length: values }, (_, row) => row === 4 ? null : `v${row}`), of: Int16Array.from({ length: size }, () => next() < 0.1 ? -1 : Math.floor(values * next())) }));
      const times = Float64Array.from({ length: size }, (_, index) => {
        if (next() < 0.03) return NaN;
        const time = 100 * next() + (own[index] === 1 && columns[seed % 2].of[index] === 1 ? 90 * (seed % 4) : 0);
        // Many of the same time, too.
        return rough ? Math.round(time / 20) * 20 : time;
      });
      const [found] = wholly(whereLongerSlices([{ times, own, column: "own" }], columns));
      expect(found, `seed ${seed}`).toEqual(plainly(times, own, columns));
      if (found) told++;
    }
    expect(told).toBeGreaterThan(10);
    expect(told).toBeLessThan(60);
  });
});

it("counts in calendar time unless told otherwise", () => {
  const traces = claims(300), breakdowns = attributeBreakdowns(traces);
  expect(wholly(longerCaseSlices({ traces, breakdowns, activities: NAMES }))).toBe(wholly(longerCaseSlices({ traces, breakdowns, activities: NAMES, measure: calendarSeconds })));
});
