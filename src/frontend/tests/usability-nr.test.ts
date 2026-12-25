// Round NR: a log's columns are numbered while its cases are read, and counted from these numbers, on a very large log by a
// helper thread; the server's work on the models waits for that thread.
import { afterEach, describe, expect, it, vi } from "vitest";
import { attributeBreakdownSlices, OWNER_KEY, type AttributeBreakdown } from "../src/attribute-breakdown";
import { picksGiven } from "../src/case-amounts";
import { calendarSeconds } from "../src/calendar-seconds";
import { codedColumn, readColumns } from "../src/event-codes";
import { askAhead, helped, helpersDone, helpersFor, useFindingHelpers, type HelpAnswered, type HelpAsked } from "../src/finding-help";
import { findingAnswers } from "../src/finding-jobs";
import { logClock, sameClock, UNNAMED_CLOCK, UTC_CLOCK, type LogClock } from "../src/log-clock";
import { combinedSlices } from "../src/log-findings";
import { CompactCases } from "../src/mine-traces";
import { logCasesSlices } from "../src/over-time";
import { inSlices, wholly, type Slices } from "../src/slices";
import type { HelperThread } from "../src/table-work";
import type { Trace } from "../src/types";
import { workingSchedule } from "../src/working-hours";

const NAMES = ["Order", "Check", "Ship", "Bill"], HOUR = 3_600_000;
type Values = Record<string, string | null>;
interface Told { case_id: string; attributes?: Values; events: { step: number; time: number; who: string | null; layout: number | null; values: Values }[]; }

const random = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
/** Two kinds of event with columns, and events with none; each column in a way of its own. */
const LAYOUTS = [["site", "Net amount", "policy", "remark", "step no", "part"], ["site", "policy", "team"]];
const log = (count: number, seed: number): Told[] => {
  const next = random(seed), below = (size: number) => Math.floor(next() * size);
  return Array.from({ length: count }, (_, index) => {
    const start = Date.UTC(2025, 0, 6) + index * 20 * 60_000, amount = 100 + below(4_000), policy = `Policy ${1_000_000 + index}`, site = `Site ${below(5)}`;
    const steps = [0, 1, ...(amount > 2_000 ? [2] : []), ...(next() < 0.3 ? [1] : []), 3];
    return {
      case_id: `C${index}`, ...(index % 5 ? { attributes: { Region: `Region ${index % 3}`, "Case value": `${amount * 2}` } } : {}),
      events: steps.map((step, at) => ({
        step, time: start + at * (2 + below(30)) * HOUR, who: next() < 0.2 ? null : `Person ${below(6)}`, layout: next() < 0.1 ? null : step === 3 ? 1 : 0,
        values: { site: next() < 0.05 ? null : next() < 0.1 ? `Site ${below(5)}` : site, "Net amount": `${amount}`, policy, remark: next() < 0.5 ? "" : `Remark ${below(1_000_000)}`, "step no": `${at + 1}`, part: next() < 0.6 ? null : `Part ${step}`, team: `Team ${below(3)}` },
      })),
    };
  });
};
/** As GET /api/traces writes them: a number for so many values that are those of the event before. */
const body = (cases: readonly Told[]) => `{"family":"ANALYSIS_TRACES","source_id":"7","run_id":"0123456789abcdef","trace_count":${cases.length},"event_count":${eventsOf(cases)},"shape":"compact","traces":[\n${[{ columns: LAYOUTS }, ...cases.map(({ case_id, attributes, events }) => ({
  case_id, ...(attributes ? { attributes } : {}), events: events.map(({ step, time, who, layout, values }, at) => {
    const head = [step, new Date(time).toISOString(), who, null], before = at && events[at - 1].layout === layout ? events[at - 1].values : null, told: unknown[] = [];
    if (layout === null) return head;
    let alike = 0;
    for (const key of LAYOUTS[layout]) if (before && before[key] === values[key]) alike++; else { if (alike) told.push(alike); alike = 0; told.push(values[key]); }
    return [...head, layout, ...told, ...(alike ? [alike] : [])];
  }),
}))].map((line) => JSON.stringify(line)).join(",\n")}\n]}`;
const eventsOf = (cases: readonly Told[]) => cases.reduce((sum, { events }) => sum + events.length, 0);
const read = (cases: readonly Told[], numbered: boolean, events = eventsOf(cases)): Trace[] => {
  const reader = new CompactCases(NAMES.length, numbered ? { events, cases: cases.length } : undefined);
  reader.add(body(cases));
  expect(reader.end()).toBe(true);
  reader.keep();
  return reader.traces!;
};
const count = (traces: readonly Trace[], options = {}): AttributeBreakdown[] => wholly(attributeBreakdownSlices(traces, options));

describe("columns numbered while the cases are read", () => {
  it("give the same cases", () => {
    const cases = log(400, 3);
    expect(read(cases, true)).toEqual(read(cases, false));
  });

  it("are counted as they are by their names", () => {
    for (const [size, seed] of [[1, 5], [40, 11], [700, 17], [2_500, 23]]) {
      const cases = log(size, seed), numbered = read(cases, true), named = read(cases, false), amounts = Float64Array.from(cases, (_, at) => at % 7 ? at : NaN);
      expect(readColumns(named)).toBeNull();
      expect([...readColumns(numbered)!.coded.keys()].sort()).toEqual([...new Set(LAYOUTS.flat())].sort());
      const schedule = workingSchedule({ on: true, text: "Mon-Fri 08:00-17:00" }, logClock(named))!;
      for (const options of [{}, { amounts }, { measure: schedule.measure }, { key: "Net amount" }, { activity: 1 }]) expect(count(numbered, options), JSON.stringify(options)).toEqual(count(named, options));
      for (const key of ["site", "Net amount", "part"]) { const { codes, texts } = codedColumn(numbered, key)!; let at = 0; for (const { events } of named) for (const { attributes } of events) expect(codes[at] ? texts[codes[at++] - 1] : (at++, null)).toBe(attributes?.[key] || null); }
    }
  });

  it("are kept as a text a case, or read by their names, where they have too many values", () => {
    // Every event has all columns, but the number of the policy is missing on some of 12,000 cases' in the second log.
    for (const gaps of [false, true]) {
      const cases = log(12_000, 31).map((own, index) => ({ ...own, events: own.events.map((event, at) => ({ ...event, layout: 0, values: { ...event.values, ...(gaps && at && index % 9 === 0 ? { policy: null } : {}), remark: `Remark ${index} ${at}` } })) }));
      const numbered = read(cases, true), known = readColumns(numbered)!;
      expect([...known.byCase.keys()]).toEqual(gaps ? [] : ["policy"]);
      expect([...known.left].sort()).toEqual(gaps ? ["policy", "remark"] : ["remark"]);
      expect(count(numbered)).toEqual(count(read(cases, false)));
    }
  });

  it("have the cases' owners among them as they are by their names (round LM-C168)", () => {
    const owned = (change: (own: Told, index: number) => Told = (own) => own) => log(600, 37).map((own, index) => change({ ...own, events: own.events.map((event) => ({ ...event, who: event.who && `Person ${index % 7}` })) }, index));
    const everyEvent = (own: Told, key: string, value: string): Told => ({ ...own, events: own.events.map((event) => ({ ...event, layout: 0, values: { ...event.values, [key]: value } })) });
    const logs: [string, Told[], boolean][] = [
      ["one each", owned(), true],
      ["one handed on", owned((own, index) => index === 500 ? { ...own, events: own.events.map((event, at) => ({ ...event, who: `Person ${at % 2}` })) } : own), false],
      ["named by each event", owned((own, index) => ({ ...everyEvent(own, "site", `Person ${index % 7}`), events: everyEvent(own, "site", `Person ${index % 7}`).events.map((event) => ({ ...event, who: `Person ${index % 7}` })) })), false],
      ["named by each case", owned((own, index) => ({ ...own, attributes: { Manager: `Person ${index % 7}` }, events: own.events.map((event) => ({ ...event, who: `Person ${index % 7}` })) })), false],
      ["the same names on other cases", owned((own, index) => ({ ...own, attributes: { Deputy: `Person ${index % 14 >> 1}` } })), true],
      ["one of its own", owned((own, index) => ({ ...own, events: own.events.map((event) => ({ ...event, who: `Person ${index}` })) })), false],
      ["nobody", owned((own) => ({ ...own, events: own.events.map((event) => ({ ...event, who: null })) })), false],
    ];
    for (const [name, cases, is] of logs) {
      const numbered = read(cases, true), named = read(cases, false), found = count(numbered);
      expect(found.some(({ key }) => key === OWNER_KEY), name).toBe(is);
      expect(found, name).toEqual(count(named));
      expect(count(numbered, { key: OWNER_KEY }), name).toEqual(count(named, { key: OWNER_KEY }));
      expect(codedColumn(numbered, OWNER_KEY)?.texts, name).toEqual(codedColumn(named, OWNER_KEY)?.texts);
    }
  });

  it("are left alone where other cases came than were told of", () => {
    const cases = log(50, 41), traces = read(cases, true, eventsOf(cases) + 1);
    expect(readColumns(traces)).toBeNull();
    expect(count(traces)).toEqual(count(read(cases, false)));
  });
});

interface Made { sent: HelpAsked[]; over: boolean; }
let threads: Made[] = [];
const helper = () => {
  const own: Made = { sent: [], over: false };
  threads.push(own);
  const thread: HelperThread = { onmessage: null, onerror: null, onmessageerror: null, terminate() { own.over = true; }, postMessage(message) { const copy = structuredClone(message) as HelpAsked; own.sent.push(copy); answers(copy); } };
  const answers = findingAnswers((answer: HelpAnswered) => { setTimeout(() => { if (!own.over) thread.onmessage?.({ data: structuredClone(answer) } as MessageEvent); }); }, () => new Promise(() => undefined));
  return thread;
};
const big = (traces: readonly Trace[], clock: LogClock = logClock(traces)) => {
  const stop = new AbortController();
  useFindingHelpers(helper, { cores: 4, fewestEvents: 1 });
  helpersFor(traces, { source_id: "1", run_id: "r", trace_count: traces.length, event_count: 2_000_001, names: NAMES }, clock, stop.signal);
  return stop;
};
const jobs = () => threads.flatMap(({ sent }) => sent.flatMap((message) => "ask" in message ? [message.job] : []));

afterEach(() => { vi.useRealTimers(); useFindingHelpers(null, { cores: 1 }); threads = []; picksGiven([]); });

describe("the columns of a very large log", () => {
  it("are counted by a helper that has their numbers and no log", async () => {
    const cases = log(1_500, 53), traces = read(cases, true), alone = count(read(cases, false));
    big(traces);
    const [one, other] = await Promise.all([inSlices(attributeBreakdownSlices(traces, { measure: calendarSeconds })), inSlices(attributeBreakdownSlices(traces, { measure: calendarSeconds }))]);
    expect(jobs()).toEqual(["columns"]);
    expect(threads.some(({ sent }) => sent.some((message) => "log" in message || "table" in message))).toBe(false);
    // The amount to add up, which a helper picks as the page does, is said of them as well.
    const without = (columns: readonly AttributeBreakdown[]) => columns.map((column) => ({ ...column, values: column.values.map(({ amount: _, ...row }) => row) }));
    expect(without(one)).toEqual(without(structuredClone(alone)));
    expect(other).toEqual(one);
  });

  it("have the cases' owners among them", async () => {
    const cases = log(700, 57).map((own, index) => ({ ...own, events: own.events.map((event) => ({ ...event, who: `Person ${index % 7}` })) })), traces = read(cases, true);
    big(traces);
    const found = await inSlices(attributeBreakdownSlices(traces, { measure: calendarSeconds }));
    expect(jobs()).toEqual(["columns"]);
    expect(found.find(({ key }) => key === OWNER_KEY)?.values).toHaveLength(7);
    expect(found.map(({ key, cases, distinct }) => [key, cases, distinct])).toEqual(count(read(cases, false)).map(({ key, cases, distinct }) => [key, cases, distinct]));
  });

  it("are the page's own work where they were not numbered", async () => {
    const cases = log(300, 59), traces = read(cases, false);
    big(traces);
    expect(await inSlices(attributeBreakdownSlices(traces, { measure: calendarSeconds }))).toEqual(count(read(cases, false)));
    expect(jobs()).toEqual([]);
  });

  it("come before the server's work on the models", async () => {
    const traces = read(log(300, 61), true);
    big(traces);
    const done = helpersDone(), over = vi.fn();
    expect(done).not.toBeNull();
    void done!.then(over);
    await inSlices(attributeBreakdownSlices(traces, { measure: calendarSeconds }));
    expect(over).not.toHaveBeenCalled();
    await done;
  });

  it("are not waited for where nobody asks for them", async () => {
    vi.useFakeTimers();
    big(read(log(50, 67), true));
    const over = vi.fn();
    void helpersDone()!.then(over);
    await vi.advanceTimersByTimeAsync(9_000);
    expect(over).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_500);
    expect(over).toHaveBeenCalled();
    expect(threads).toHaveLength(0);
  });
});

describe("what comes together in a very large log", () => {
  /** Of orders of the North handled by Kim nearly half are checked again, of the others hardly any. */
  const orders = (count: number): Told[] => { const next = random(71); return log(count, 73).map((own, index) => {
    const north = next() < 0.4, kim = next() < 0.4, again = next() < (north && kim ? 0.5 : 0.04), start = Date.UTC(2025, 0, 6) + index * 3 * HOUR;
    return { case_id: own.case_id, events: [0, 1, ...(again ? [2] : []), 3].map((step, at) => ({ step, time: start + at * (3 + index % 5) * HOUR, who: step === 1 ? kim ? "Kim" : `Bo ${index % 3}` : "Ann", layout: 0, values: { site: north ? "North" : `Site ${index % 3}`, "Net amount": null, policy: null, remark: null, "step no": null, part: null } })) };
  }); };

  it("is found by a helper that has the case table", async () => {
    const cases = orders(3_000), traces = read(cases, true), alone = read(cases, false), wanted = (own: readonly Trace[], breakdowns: readonly AttributeBreakdown[]) => ({ traces: own, activities: NAMES, breakdowns, measure: calendarSeconds });
    big(traces);
    const found = await inSlices(combinedSlices(wanted(traces, await inSlices(attributeBreakdownSlices(traces, { measure: calendarSeconds })))));
    expect(jobs()).toEqual(["columns", "pairs"]);
    expect(found.some(({ causes }) => causes.length === 2)).toBe(true);
    expect(found).toEqual(wholly(combinedSlices(wanted(alone, count(alone)))));
  });
});

describe("a file whose times name no zone", () => {
  it("shows them as one in UTC does", () => {
    expect(sameClock(UNNAMED_CLOCK, UTC_CLOCK)).toBe(true);
    expect(sameClock(UTC_CLOCK, { starts: [-Infinity], offsets: [60], label: "+01:00", utc: false })).toBe(false);
  });

  it("has its findings from its helpers, not worked out by the page again", async () => {
    const traces = read(log(1_200, 79), true);
    big(traces, UNNAMED_CLOCK);
    const wanted = { traces, activities: NAMES, measure: calendarSeconds, cases: wholly(logCasesSlices(traces, NAMES)) }, mine = vi.fn(function* (): Slices<null> { return null; });
    expect(askAhead(wanted)).toBe(true);
    for (const job of ["week", "queues", "growing", "late"] as const) expect(await inSlices(helped(job, wanted, mine, UNNAMED_CLOCK)), job).not.toBeNull();
    expect(mine).not.toHaveBeenCalled();
  });
});
