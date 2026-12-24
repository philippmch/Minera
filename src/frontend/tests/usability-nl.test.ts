// Round NL: the values of a big log's columns are numbered once, when they are counted, and what is found by them goes by
// the numbers; how many different ones there are the server has said already. Everything found is the same.
import { afterEach, describe, expect, it } from "vitest";
import { attributeBreakdowns, attributeBreakdownSlices, durationStandOuts, caseValues, rowsOfCases, waitStandOuts, type AttributeBreakdown } from "../src/attribute-breakdown";
import { columnGrouping } from "../src/case-groups";
import { codedColumn, keptCodes, tellColumnCounts } from "../src/event-codes";
import { helpersFor, useFindingHelpers, type HelpAnswered, type HelpAsked } from "../src/finding-help";
import { findingAnswers } from "../src/finding-jobs";
import { logClock } from "../src/log-clock";
import { longerStepSlices } from "../src/log-findings";
import { pathWaitReasons, stepDurationReasons, stepDurationStandOuts } from "../src/path-reasons";
import { inSlices, wholly } from "../src/slices";
import { ascending, inOrder, orderOf, ranks } from "../src/sorted";
import { findStartSource } from "../src/step-durations";
import type { HelperThread } from "../src/table-work";
import type { Trace } from "../src/types";

/** The same numbers on every run. */
function drawn(seed: number): (below: number) => number {
  return (below) => { seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff; return Math.floor(seed / 0x80000000 * below); };
}
const names = ["Order", "Check", "Pack", "Send", "Bill"];

/** Orders whose steps have a start, with columns of each kind: one that some steps lack, one that is empty now and then, a number for each event. */
function orders(count: number, seed = 5): Trace[] {
  const draw = drawn(seed), minute = 60_000;
  let number = 0;
  return Array.from({ length: count }, (_, index) => {
    const region = ["North", "South", "", "East"][draw(4)];
    let at = Date.UTC(2025, 0, 1) + index * 90 * minute;
    return { case_id: `C${index}`, attributes: { Channel: ["Web", "Shop"][draw(2)] }, events: Array.from({ length: 3 + draw(3) }, (_, step) => {
      const team = `T${draw(3)}`, machine = `M${draw(4)}`, begun = at + (20 + draw(60) + (region === "South" && step === 2 ? 300 : 0)) * minute;
      at = begun + (10 + draw(9) + (team === "T1" && step === 1 ? 40 : 0) + (machine === "M2" && step === 3 ? 25 : 0)) * minute;
      return { activity: step === 4 && draw(2) ? 1 : step, timestamp: new Date(at).toISOString(), resource: draw(9) ? `P${draw(5)}` : null,
        attributes: { start_timestamp: new Date(begun).toISOString(), Region: step === 0 ? null : region, Team: team, ...(step === 3 ? { Machine: machine } : {}), Note: draw(3) ? "" : `n${draw(140)}`, Document: String(700_000 + number++) } };
    }) } as unknown as Trace;
  });
}

/** Whatever the columns are asked for, with its numbers and (a list of the same cases nobody counted) without. */
describe("columns with numbered values", () => {
  const traces = orders(900), entries = attributeBreakdowns(traces), plain = [...traces], source = findStartSource(traces)!;

  it("say the same of each event", () => {
    expect(keptCodes(plain)).toBeNull();
    for (const key of ["Region", "Team", "Machine", "Note"]) {
      const { starts, codes, texts } = codedColumn(traces, key)!;
      traces.forEach(({ events }, index) => { events.forEach(({ attributes }, at) => { const code = codes[starts[index] + at]; expect(code ? texts[code - 1] : "").toBe(attributes![key] ?? ""); }); });
    }
  });

  it("give each case the same value, row and group", () => {
    for (const entry of entries.filter(({ values }) => values.length)) {
      const value = caseValues(traces, entry), own = caseValues(plain, entry), copy = { ...entry, values: [...entry.values] };
      expect(traces.map((_, index) => value(index))).toEqual(traces.map((_, index) => own(index)));
      expect(rowsOfCases(traces, entry)).toEqual(rowsOfCases(plain, copy));
      const placed = (cases: readonly Trace[], of: AttributeBreakdown) => { const grouping = columnGrouping(cases, of); return grouping && cases.map((_, index) => { const there: number[] = []; grouping.placesOf!(index, (place) => { there.push(place); }); return there.sort((a, b) => a - b); }); };
      expect(placed(traces, entry)).toEqual(placed(plain, copy));
    }
  });

  it("are found to go with the same waits and durations", () => {
    expect(source).toBeTruthy();
    const waits = waitStandOuts(traces, entries, names);
    expect(waits).toContainEqual(expect.objectContaining({ key: "Region", value: "South", step: 2 }));
    expect(waitStandOuts(plain, entries, names)).toEqual(waits);
    expect(durationStandOuts(plain, entries, names)).toEqual(durationStandOuts(traces, entries, names));
    const steps = stepDurationStandOuts(traces, names, source);
    expect(steps.map(({ step, reason }) => [names[step], reason.name, reason.value])).toEqual(expect.arrayContaining([["Check", "Team", "T1"], ["Send", "Machine", "M2"]]));
    expect(stepDurationStandOuts(plain, names, source)).toEqual(steps);
    for (let step = 0; step < names.length; step++) expect(stepDurationReasons(plain, names, step, source)).toEqual(stepDurationReasons(traces, names, step, source));
    const why = pathWaitReasons(traces, names, 1, 2);
    expect(why.map(({ value }) => value)).toContain("South");
    expect(pathWaitReasons(plain, names, 1, 2)).toEqual(why);
  });

  it("tell by who did a step where only the event's own field says so, or only its column", () => {
    const by = orders(600, 8).map((trace, index) => ({ ...trace, events: trace.events.map((event, at) => {
      const slow = (index + at) % 4 === 0, start = event.attributes!.start_timestamp!, who = slow ? "Kim" : `P${(index + at) % 4}`;
      return { ...event, timestamp: event.activity === 1 && slow ? new Date(Date.parse(start) + 9_000_000).toISOString() : event.timestamp, resource: index % 2 ? who : null, attributes: { ...event.attributes, ...(index % 2 ? {} : { "org:resource": who }) } };
    }) })) as Trace[], bare = [...by], own = findStartSource(by)!;
    attributeBreakdowns(by);
    const [first] = stepDurationReasons(by, names, 1, own), times = by.flatMap(({ events }, index) => events.filter((event, at) => event.activity === 1 && (index + at) % 4 === 0)).length;
    expect(first).toMatchObject({ name: "org:resource", value: "Kim", times });
    expect(stepDurationReasons(bare, names, 1, own)).toEqual(stepDurationReasons(by, names, 1, own));
  });
});

describe("what the server counted", () => {
  /** Enough different documents for them not to be listed. */
  const many = () => orders(9_000);
  const summary = (entries: readonly AttributeBreakdown[]) => entries.map(({ key, distinct, events, cases, numeric, values }) => ({ key, distinct, events, cases, numeric, rows: values.length }));
  it("is taken for a column too long to list, unless it speaks of other events", () => {
    const counted = attributeBreakdowns(many()), document = counted.find(({ key }) => key === "Document")!, right = { key: "Document", events: document.events, distinct_values: document.distinct };
    expect(document.distinct).toBe(document.events);
    expect(document.values).toHaveLength(0);
    for (const told of [right, { ...right, events: 12, distinct_values: 12 }]) {
      const traces = many();
      tellColumnCounts(traces, [told]);
      expect(summary(attributeBreakdowns(traces))).toEqual(summary(counted));
    }
    // Shown as told, not counted once more.
    const traces = many();
    tellColumnCounts(traces, [{ ...right, distinct_values: document.distinct - 1 }]);
    expect(attributeBreakdowns(traces).find(({ key }) => key === "Document")!.distinct).toBe(document.distinct - 1);
  }, 30_000);
});

describe("a helper thread", () => {
  afterEach(() => { useFindingHelpers(null, { cores: 1 }); });
  it("gets the numbers with the columns the page counted, and finds the same by them", async () => {
    const jobs: string[] = [], read = orders(500), alone = wholly(longerStepSlices({ traces: orders(500), activities: names, breakdowns: [] }));
    expect(alone).toBeTruthy();
    let begin!: () => void;
    const begun = new Promise<void>((resolve) => { begin = resolve; });
    useFindingHelpers(() => {
      const thread: HelperThread = { onmessage: null, onerror: null, onmessageerror: null, terminate() {}, postMessage(message) { const copy = structuredClone(message) as HelpAsked; if ("job" in copy) jobs.push(copy.job); answers(copy); } };
      const answers = findingAnswers((answer: HelpAnswered) => { const data = structuredClone(answer); setTimeout(() => thread.onmessage?.({ data } as MessageEvent)); }, () => begun.then(() => read));
      return thread;
    }, { cores: 4, fewestEvents: 1 });
    const traces = orders(500), wanted = { traces, activities: names, breakdowns: [] };
    helpersFor(traces, { source_id: "s", run_id: "r", trace_count: 500, event_count: 800_000, names }, logClock(traces), new AbortController().signal);
    // Counted by the page while the one helper of a large log still reads the cases.
    const columns = inSlices(attributeBreakdownSlices(traces), undefined, 0), steps = inSlices(longerStepSlices(wanted), undefined, 0);
    await columns;
    begin();
    expect(await steps).toEqual(alone);
    expect(jobs).toContain("steps");
    expect(jobs).not.toContain("columns");
    expect([...keptCodes(read)!.keys()]).toEqual([...keptCodes(traces)!.keys()]);
  });
});

describe("long lists of numbers", () => {
  const draw = drawn(17), size = 3_000;
  const kinds: Record<string, (at: number) => number> = {
    seconds: () => draw(40_000_000), short: () => draw(1_500), same: () => 7, steps: () => draw(9) * 2 ** 22, widest: (at) => at ? draw(2 ** 30) * 4 : 2 ** 32 - 1,
    wider: (at) => at ? draw(90) : 2 ** 32, halves: () => draw(900) / 2, below: () => draw(900) - 450, missing: (at) => at % 7 ? draw(90) : NaN,
  };
  it.each(Object.keys(kinds))("are put in order as by a plain sort: %s", (kind) => {
    const values = Float64Array.from({ length: size }, (_, at) => kinds[kind](at)), plain = values.slice().sort(), given = values.slice();
    expect(ascending(values)).toEqual(plain);
    expect(ascending(Array.from(values))).toEqual(plain);
    expect(values).toEqual(given);
    if (kind !== "missing") {
      const places = [...values.keys()].sort((a, b) => values[a] - values[b] || a - b);
      expect([...orderOf(values)]).toEqual(places);
      const first = new Map<number, number>(), last = new Map<number, number>();
      plain.forEach((value, at) => { if (!first.has(value)) first.set(value, at); last.set(value, at); });
      expect([...ranks(values)]).toEqual(Array.from(values, (value) => (first.get(value)! + last.get(value)!) / 2));
    }
    expect(inOrder(given)).toBe(given);
    expect(given).toEqual(plain);
  });
  it("keep to their own, however long", () => {
    const long = Float64Array.from({ length: 140_000 }, () => draw(5_000_000)), other = Float64Array.from({ length: size }, () => draw(700)), order = orderOf(other), sorted = ascending(other), copies = [order.slice(), sorted.slice()];
    expect(ascending(long)).toEqual(long.slice().sort());
    orderOf(long.subarray(0, 100_000));
    expect([order, sorted]).toEqual(copies);
  });
});
