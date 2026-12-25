// Round NS: a big log's cases are kept as numbers that look like the cases the views read, on the page and in its helper
// threads, which find out what changed as well.
import { afterEach, describe, expect, it, vi } from "vitest";
import { attributeBreakdownSlices } from "../src/attribute-breakdown";
import { amountsOfLogSlices, chosenAmount } from "../src/case-amounts";
import { calendarSeconds } from "../src/calendar-seconds";
import { snapshotSlices } from "../src/csv-snapshots";
import { helpersFor, useFindingHelpers, type HelpAnswered, type HelpAsked, type HelpedLog } from "../src/finding-help";
import { findingAnswers } from "../src/finding-jobs";
import { cellAt } from "../src/lean-cases";
import { eventInstants, logClock } from "../src/log-clock";
import { logChangeSlices, type LogChanges } from "../src/log-changes";
import { CompactCases, loadedTraces, loadTraces, markLiveTraces, requestTraces, retainTraces, traceLoad } from "../src/mine-traces";
import { caseEndingSlices } from "../src/open-cases";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { forgetPageLog } from "../src/page-log";
import { reportSections } from "../src/report";
import { reportFindingSlices, type ReportRequest } from "../src/report-findings";
import { inSlices, wholly } from "../src/slices";
import type { HelperThread } from "../src/table-work";
import type { MineraExport, Trace } from "../src/types";

const NAMES = ["Order", "Check", "Ship", "Bill"], HOUR = 3_600_000;
type Values = Record<string, string | null>;
interface Told { case_id: string; attributes?: Values; events: { step: number; time: string; who?: string | null; lifecycle?: string | null; layout: number | null; values: Values }[]; }
const LAYOUTS = [["site", "Net amount", "policy", "remark", "part", "begun"], ["part", "site", "team"]];

const random = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
/** Orders with columns of every kind; from their middle on those of Site 1 take longer and are checked twice. */
const log = (count: number, seed: number): Told[] => {
  const next = random(seed), below = (size: number) => Math.floor(next() * size);
  return Array.from({ length: count }, (_, index) => {
    const site = below(4), late = index > count / 2 && site === 1, amount = 100 + below(4_000), steps = [0, 1, ...(late ? [1] : []), ...(next() < 0.7 ? [2] : []), 3];
    let time = Date.UTC(2025, 0, 6) + index * 4 * HOUR;
    return {
      case_id: `C${index}`, ...(index % 5 ? { attributes: { Region: `Region ${index % 3}` } } : {}),
      events: steps.map((step, at) => {
        const from = time += (1 + below(late ? 200 : 20)) * HOUR, to = time += (1 + below(3)) * HOUR, who = below(7), odd = below(50);
        return {
          step, time: odd === 1 ? "no time" : new Date(to).toISOString(), who: who === 0 ? null : who === 1 ? undefined : `Person ${who}`, ...(below(9) ? {} : { lifecycle: "complete" }), layout: odd === 2 ? null : step === 3 ? 1 : 0,
          values: { site: `Site ${site}`, "Net amount": `${amount}`, policy: `Policy ${index}`, remark: odd % 3 ? `Remark ${index} ${at}` : odd % 2 ? "" : null, part: odd % 4 ? `Part ${step}` : odd % 8 ? "" : null, begun: new Date(from).toISOString(), team: `Team ${below(3)}` },
        };
      }),
    };
  });
};
const eventsOf = (cases: readonly Told[]) => cases.reduce((sum, { events }) => sum + events.length, 0);
/** As GET /api/traces writes them: a number for so many values that are those of the event before. */
const body = (cases: readonly Told[]) => `{"family":"ANALYSIS_TRACES","source_id":"7","run_id":"0123456789abcdef","trace_count":${cases.length},"event_count":${eventsOf(cases)},"shape":"compact","traces":[\n${[{ columns: LAYOUTS }, ...cases.map(({ case_id, attributes, events }) => ({
  case_id, ...(attributes ? { attributes } : {}), events: events.map(({ step, time, who = null, lifecycle = null, layout, values }, at) => {
    const head = [step, time, who, lifecycle], before = at && events[at - 1].layout === layout ? events[at - 1].values : null, told: unknown[] = [];
    if (layout === null) return head;
    let alike = 0;
    for (const key of LAYOUTS[layout]) if (before && before[key] === values[key]) alike++; else { if (alike) told.push(alike); alike = 0; told.push(values[key]); }
    return [...head, layout, ...told, ...(alike ? [alike] : [])];
  }),
}))].map((line) => JSON.stringify(line)).join(",\n")}\n]}`;
const read = (cases: readonly Told[], lean: boolean): Trace[] => {
  const reader = new CompactCases(NAMES.length, { events: eventsOf(cases), cases: cases.length }, lean), text = body(cases);
  // In pieces, as it comes.
  for (let at = 0; at < text.length; at += 5_003) reader.add(text.slice(at, at + 5_003));
  expect(reader.end()).toBe(true);
  expect(reader.events).toBe(eventsOf(cases));
  reader.keep();
  return reader.traces!;
};
/** The cases as plain objects, whatever holds them. */
const plain = (traces: readonly Trace[]) => traces.map(({ case_id, attributes, events }) => ({ case_id, attributes, events: events.map(({ activity, timestamp, resource, lifecycle, attributes: own }) => ({ activity, timestamp, resource, lifecycle, attributes: own })) }));

describe("cases kept as numbers", () => {
  it("are the cases as objects, each event with its columns, empty texts and what is missing", () => {
    for (const [size, seed] of [[1, 5], [300, 11], [2_000, 23]]) {
      const cases = log(size, seed), lean = read(cases, true), whole = read(cases, false);
      expect(plain(lean)).toEqual(plain(whole));
      expect(JSON.stringify(plain(lean))).toBe(JSON.stringify(plain(whole)));
    }
  });

  it("are also where a column turns out to have more values than are numbered", () => {
    // Every remark is another one, a tenth of them empty, others missing: more than 10,000 of them.
    const cases = log(7_000, 31), lean = read(cases, true), whole = read(cases, false);
    expect(new Set(whole.flatMap(({ events }) => events.map(({ attributes }) => attributes?.remark))).size).toBeGreaterThan(10_000);
    expect(plain(lean)).toEqual(plain(whole));
  });

  it("can be read in any order, several at once, and held on to", () => {
    const cases = log(200, 41), lean = read(cases, true), whole = read(cases, false), next = random(43);
    const held = [3, 77, 150].map((index) => ({ index, events: lean[index].events }));
    for (let turn = 0; turn < 500; turn++) {
      const index = Math.floor(next() * 200), at = Math.floor(next() * whole[index].events.length), event = lean[index].events[at], other = whole[index].events[at];
      for (const key of ["site", "part", "team", "remark", "no such column"]) expect(cellAt(event, key)).toBe(other.attributes?.[key]);
      expect(event.attributes).toEqual(other.attributes);
      expect(eventInstants(lean[index].events)).toEqual(eventInstants(whole[index].events));
    }
    for (const { index, events } of held) {
      expect(events.map(({ timestamp, attributes }) => [timestamp, attributes])).toEqual(whole[index].events.map(({ timestamp, attributes }) => [timestamp, attributes]));
      expect(eventInstants(events)).toEqual(eventInstants(whole[index].events));
    }
    expect(lean[5].events).toBe(lean[5].events);
  });

  it("say that other cases came than were told of", () => {
    const cases = log(20, 47), reader = new CompactCases(NAMES.length, { events: eventsOf(cases) + 1, cases: 20 }, true);
    reader.add(body(cases));
    expect(reader.end()).toBe(true);
    expect(reader.events).toBeNaN();
  });

  it("have the same found out about them", () => {
    const cases = log(1_500, 53), lean = read(cases, true), whole = read(cases, false), report = (traces: Trace[]) => reportSections(wholly(reportFindingSlices(asked(traces))));
    expect(wholly(attributeBreakdownSlices(lean))).toEqual(wholly(attributeBreakdownSlices(whole)));
    expect(wholly(amountsOfLogSlices(lean, NAMES))).toEqual(wholly(amountsOfLogSlices(whole, NAMES)));
    expect(wholly(snapshotSlices(lean))).toEqual(wholly(snapshotSlices(whole)));
    const told = report(whole);
    expect(JSON.stringify(told)).toContain("Site 1");
    expect(report(lean)).toEqual(told);
  }, 30_000);
});

function asked(traces: Trace[]): ReportRequest {
  const paths = new Map<string, number>(), counts = NAMES.map(() => 0);
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); paths.set(path, (paths.get(path) ?? 0) + 1); for (const { activity } of events) counts[activity]++; }
  const data = {
    dataset: "orders.csv", trace_count: traces.length, event_count: counts.reduce((sum, count) => sum + count), activities: NAMES.map((name, at) => ({ name, count: counts[at], start_count: at ? 0 : traces.length, end_count: 0, rework_cases: 0 })),
    edges: [], variants: [...paths].map(([path, count]) => ({ activities: path.split(",").map(Number), count })), resources: { resources: [2, 3, 4, 5, 6].map((who) => ({ name: `Person ${who}`, event_count: 1 })) }, traces,
  } as unknown as MineraExport;
  return { data, traces, working: { on: false, text: "" }, map: null, mapNote: "as set" };
}

interface Made { sent: HelpAsked[]; answered: HelpAnswered[]; over: boolean; }
let threads: Made[] = [];
/** Helpers that work in this thread; `cases`: what they read. */
const helper = (cases: () => Promise<Trace[]>) => () => {
  const own: Made = { sent: [], answered: [], over: false };
  threads.push(own);
  const thread: HelperThread = { onmessage: null, onerror: null, onmessageerror: null, terminate() { own.over = true; }, postMessage(message, handedOver) { const copy = structuredClone(message, { transfer: handedOver }) as HelpAsked; own.sent.push(copy); answers(copy); } };
  const answers = findingAnswers((answer: HelpAnswered) => { const copy = structuredClone(answer); own.answered.push(copy); setTimeout(() => { if (!own.over) thread.onmessage?.({ data: copy } as MessageEvent); }); }, cases);
  return thread;
};
const jobs = () => threads.flatMap(({ sent }) => sent.flatMap((message) => "ask" in message ? [message.job] : []));

afterEach(() => { retainTraces(null); useFindingHelpers(null, { cores: 1 }); forgetPageLog(); threads = []; vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("the helper threads of a very large log", () => {
  it("find what the page finds, what changed among it, each only once", async () => {
    const cases = log(1_500, 59), alone = reportSections(wholly(reportFindingSlices(asked(read(cases, false)))));
    for (const cores of [4, 8]) {
      threads = [];
      useFindingHelpers(helper(async () => read(cases, true)), { cores, fewestEvents: 1 });
      const traces = read(cases, true);
      helpersFor(traces, { source_id: "1", run_id: "r", trace_count: traces.length, event_count: 3_000_000, names: NAMES }, logClock(traces), new AbortController().signal);
      expect(threads).toHaveLength(cores === 4 ? 2 : 3);
      expect(reportSections(await inSlices(reportFindingSlices(asked(traces)), undefined, 0))).toEqual(alone);
      expect(jobs()).toContain("changes");
      expect(new Set(jobs()).size).toBe(jobs().length);
      // None of them had to be left to the page.
      expect(threads.flatMap(({ answered }) => answered).every(({ answer }) => answer !== undefined)).toBe(true);
    }
  }, 60_000);

  it("say of each group what cases it holds", async () => {
    const cases = log(1_500, 61), alone = read(cases, false), traces = read(cases, true);
    const find = function* (own: Trace[], wanted?: { traces: Trace[]; activities: string[] }) {
      const breakdowns = yield* attributeBreakdownSlices(own, { measure: calendarSeconds }), cases = yield* logCasesSlices(own, NAMES), clock = logClock(own), endings = yield* caseEndingSlices(own, NAMES, null);
      return yield* logChangeSlices(own, cases, breakdowns, clock, calendarSeconds, [], endings.open?.start?.ids, chosenAmount(cases.table.amounts), yield* periodOverviewSlices(cases, clock, calendarSeconds), null, wanted);
    };
    useFindingHelpers(helper(async () => read(cases, true)), { cores: 4, fewestEvents: 1 });
    helpersFor(traces, { source_id: "1", run_id: "r", trace_count: traces.length, event_count: 3_000_000, names: NAMES }, logClock(traces), new AbortController().signal);
    const found = wholly(find(alone));
    const byHelper = await inSlices(find(traces, { traces, activities: NAMES }), undefined, 0), groups = ({ parts, steps, times }: LogChanges) => [...parts, ...steps, ...times].flatMap(({ group }) => group ? [group] : []);
    expect(jobs()).toContain("changes");
    expect(groups(found).length).toBeGreaterThan(0);
    expect(groups(byHelper).map(({ id, holds }) => [id, alone.map((_, index) => holds(index))])).toEqual(groups(found).map(({ id, holds }) => [id, alone.map((_, index) => holds(index))]));
  }, 30_000);

  it("read along with the page, which keeps its own cases as numbers too", async () => {
    const cases = log(400, 67), text = body(cases), given: Promise<Trace[]>[] = [];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(text.replace(/"event_count":\d+/, `"event_count":${eventsOf(cases)}`))));
    const data = { source_id: "7", trace_count: 400, event_count: eventsOf(cases), activities: NAMES.map((name) => ({ name })), trace_summary: { run_id: "0123456789abcdef" } } as unknown as MineraExport;
    markLiveTraces(data);
    useFindingHelpers(() => {
      const thread: HelperThread = { onmessage: null, onerror: null, onmessageerror: null, terminate() {}, postMessage(message, handedOver) { answers(structuredClone(message, { transfer: handedOver })); } };
      const answers = findingAnswers(() => undefined, ({ names, counts, run_id, ...own }: HelpedLog, along) => { const traces = requestTraces({ ...own, event_attributes: counts, activities: new Array(names.length), trace_summary: { run_id } as never }, undefined, "compact", { given: along, lean: true }); given.push(traces); return traces; });
      return thread;
    }, { cores: 4, fewestEvents: 1 });
    await loadTraces(data);
    expect(plain(loadedTraces(traceLoad(data)))).toEqual(plain(read(cases, false)));
    expect(given).toHaveLength(2);
    for (const traces of given) expect(plain(await traces)).toEqual(plain(read(cases, false)));
  });
});
