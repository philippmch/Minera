// Round NP: on a big log the table of the columns comes before what nobody waits for, helper threads read a log's cases from
// what the page reads, as it comes, and cases too short for rounds are not gone through for them.
import { afterEach, describe, expect, it, vi } from "vitest";
import { helpersAhead, helpersDone, helpersFor, useFindingHelpers, type HelpAnswered, type HelpAsked, type HelpedLog } from "../src/finding-help";
import { findingAnswers } from "../src/finding-jobs";
import * as clocks from "../src/log-clock";
import { roundSlices } from "../src/log-rounds";
import { loadedTraces, loadTraces, markLiveTraces, requestTraces, retainTraces, traceLoad } from "../src/mine-traces";
import { forgetPageLog } from "../src/page-log";
import { inSlices, wholly, type Quietly, type Slices } from "../src/slices";
import type { HelperThread } from "../src/table-work";
import type { MineraExport, Trace } from "../src/types";

const NAMES = ["Order", "Pack", "Ship"];
const at = (minute: number) => new Date(Date.UTC(2025, 0, 6) + minute * 60_000).toISOString().slice(0, 19) + "Z";
const cases = (count: number, steps = NAMES.length): Trace[] => Array.from({ length: count }, (_, index) => ({
  case_id: `C${index}`, events: Array.from({ length: steps }, (_, step) => ({ activity: step % NAMES.length, timestamp: at(index * 30 + step * (10 + index % 7)), attributes: { Region: index % 2 ? "Süd" : "Nord", Slot: `${index % 5}` } })),
}));
/** What the server answers GET /api/traces?shape=compact with. */
const compact = (traces: readonly Trace[]) => {
  const lines = traces.map(({ case_id, events }) => JSON.stringify({ case_id, events: events.map(({ activity, timestamp, attributes }) => [activity, timestamp, null, null, 0, ...Object.values(attributes!)]) }));
  return `{"family":"ANALYSIS_TRACES","source_id":"1","run_id":"r","trace_count":${traces.length},"event_count":${traces.reduce((sum, { events }) => sum + events.length, 0)},"shape":"compact","traces":[\n${['{"columns":[["Region","Slot"]]}', ...lines].join(",\n")}\n]}`;
};
/** A body whose pieces all come in the same memory, as the page reads them. */
const inPieces = (text: string, size: number) => {
  const bytes = new TextEncoder().encode(text);
  let from = 0;
  return new ReadableStream({ type: "bytes", pull(controller) {
    if (from >= bytes.length) { controller.close(); controller.byobRequest?.respond(0); return; }
    controller.enqueue(bytes.slice(from, from += size));
  } });
};
const opened = (traces: readonly Trace[]): MineraExport => {
  const data = { source_id: "1", trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0), activities: NAMES.map((name) => ({ name })), trace_summary: { run_id: "r" } } as unknown as MineraExport;
  markLiveTraces(data);
  return data;
};

/** Helpers that work in this thread, by what they were sent and what they asked the server for. */
interface Made { sent: HelpAsked[]; over: boolean; read: Promise<Trace[]> | null; }
let threads: Made[] = [];
const helper = () => {
  const own: Made = { sent: [], over: false, read: null };
  threads.push(own);
  const thread: HelperThread = { onmessage: null, onerror: null, onmessageerror: null, terminate() { own.over = true; }, postMessage(message, handedOver) { const copy = structuredClone(message, { transfer: handedOver }) as HelpAsked; own.sent.push("piece" in copy && copy.piece ? { piece: copy.piece.slice(0) } : copy); answers(copy); } };
  const answers = findingAnswers((answer: HelpAnswered) => { setTimeout(() => { if (!own.over) thread.onmessage?.({ data: structuredClone(answer) } as MessageEvent); }); },
    ({ names, counts, run_id, ...log }: HelpedLog, given?: ReadableStream<Uint8Array>) => own.read = requestTraces({ ...log, event_attributes: counts, activities: new Array(names.length), trace_summary: { run_id } as never }, undefined, "compact", { given }));
  return thread;
};
const hire = () => useFindingHelpers(helper, { cores: 4, fewestEvents: 1 });
const asked = ({ sent }: Made) => sent.flatMap((message) => "ask" in message ? [message.job] : []);

afterEach(() => { retainTraces(null); useFindingHelpers(null, { cores: 1 }); forgetPageLog(); threads = []; vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe("which work comes first", () => {
  it("is what is said at once, then what stands on the page still empty, then the rest", async () => {
    const order: string[] = [];
    function* work(name: string): Slices<void> { for (let turn = 0; turn < 3; turn++) yield; order.push(name); }
    const begin = (name: string, quietly?: Quietly) => inSlices(work(name), undefined, 0, quietly);
    await Promise.all([begin("last", "last"), begin("quiet", true), begin("rest"), begin("next", "next"), begin("first", "first")]);
    expect(order).toEqual(["first", "next", "rest", "quiet", "last"]);
  });

  it("goes on with the rest once that is stopped", async () => {
    const stop = new AbortController();
    function* endless(): Slices<void> { for (;;) yield; }
    function* short(): Slices<string> { yield; return "done"; }
    const stopped = inSlices(endless(), stop.signal, 0, "next").catch(() => "stopped"), rest = inSlices(short(), undefined, 0);
    setTimeout(() => stop.abort(), 20);
    expect(await Promise.all([stopped, rest])).toEqual(["stopped", "done"]);
  });
});

describe("helper threads that read along", () => {
  it("get the cases from what the page reads, whole, without asking the server", async () => {
    const traces = cases(400), fetched = vi.fn(async () => new Response(inPieces(compact(traces), 1_001)));
    vi.stubGlobal("fetch", fetched);
    hire();
    const data = opened(traces);
    await loadTraces(data);
    expect(loadedTraces(traceLoad(data))).toEqual(traces);
    expect(threads).toHaveLength(2);
    for (const { sent, read } of threads) {
      expect(sent[0]).toMatchObject({ log: { source_id: "1", run_id: "r" }, follows: true });
      expect(await read).toEqual(traces);
    }
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it("count the columns first, for the page's table", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => undefined)));
    hire();
    const traces = cases(20), stop = new AbortController(), log: HelpedLog = { source_id: "1", run_id: "r", trace_count: 20, event_count: 800_000, names: NAMES };
    const ahead = helpersAhead(log, stop.signal)!;
    helpersFor(traces, log, clocks.logClock(traces), stop.signal);
    await Promise.resolve();
    // Round OV: each of them a half.
    expect(threads.map(asked)).toEqual([["columns2"], ["columns1"]]);
    ahead.stop();
    expect(threads[0].over).toBe(true);
  });

  it("are not let go for having nothing to do while the cases still come", () => {
    vi.useFakeTimers();
    hire();
    const ahead = helpersAhead({ source_id: "1", run_id: "r", trace_count: 1, event_count: 800_000, names: NAMES }, new AbortController().signal)!;
    vi.advanceTimersByTime(60_000);
    expect(threads[0].over).toBe(false);
    ahead.give(null);
    vi.advanceTimersByTime(60_000);
    expect(threads[0].over).toBe(true);
    expect(helpersDone()).toBeNull();
  });

  it("are let go where the page cannot read the cases", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response('{"error":"gone"}', { status: 409 })));
    hire();
    const data = opened(cases(50));
    await loadTraces(data);
    expect(traceLoad(data).status).toBe("error");
    expect(threads.every(({ over }) => over)).toBe(true);
  });

  it("read the cases of more than two million events as well (round NS)", () => {
    hire();
    expect(helpersAhead({ source_id: "1", run_id: "r", trace_count: 1, event_count: 3_000_000, names: NAMES }, new AbortController().signal)).not.toBeNull();
    expect(threads.map(({ sent }) => sent[0])).toEqual([expect.objectContaining({ follows: true }), expect.objectContaining({ follows: true })]);
  });
});

describe("rounds in the cases", () => {
  it("are not looked for step by step where the cases are too short for them", () => {
    const read = vi.spyOn(clocks, "eventInstants");
    expect(wholly(roundSlices(cases(300, 8), NAMES))).toBeNull();
    expect(wholly(roundSlices(cases(300, 8), NAMES, true))).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it("are found as before, empty cases left out", () => {
    const long = cases(3, 300);
    expect(wholly(roundSlices([...long, { case_id: "empty", events: [] }], NAMES))).toMatchObject({ whole: 3, starts: [{ cases: 300 }, { cases: 303 }, { cases: 303 }] });
    // Cases made of pauses are one again.
    const pieces = long.flatMap(({ case_id, events }) => [0, 100, 200].map((from) => ({ case_id: `${case_id} 2025-01-06 0${from / 100}:00`, events: events.slice(from, from + 100) })));
    expect(wholly(roundSlices(pieces, NAMES, true))?.whole).toBe(3);
  });
});
