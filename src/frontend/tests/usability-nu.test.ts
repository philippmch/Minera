// Round NU: a big log shows its first cases and how far it is while the others load, and an Undo works out nothing twice.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dropMineAhead, startMineAhead } from "../src/api";
import { columnSteps, eventTimes, logStartSource } from "../src/attribute-breakdown";
import { mapWorthSlices } from "../src/case-worth";
import { EventLogView } from "../src/components/EventLogView";
import { fileHash, hashHere, useHashHelper, type HashThread } from "../src/file-hash";
import { flatCaseSlices, flatSpan } from "../src/flat-cases";
import { eventsIn, eventsOf } from "../src/lean-cases";
import { loadedTraces, loadTraces, markLiveTraces, retainTraces, traceLoad } from "../src/mine-traces";
import { sharedOnce, wholly } from "../src/slices";
import { startPathWaitSlices } from "../src/start-durations";
import type { MineraExport, Trace } from "../src/types";

const RUN = "0123456789abcdef", NAMES = ["Receive", "Check", "Ship"], CASES = 60_000, EACH = 3;
const line = (at: number) => JSON.stringify({ case_id: `O-${at}`, events: [0, 1, 2].map((activity) => [activity, `2025-03-0${activity + 1}T08:00:00Z`]) });
const HEAD = `{"family":"ANALYSIS_TRACES","source_id":"1","run_id":"${RUN}","trace_count":${CASES},"event_count":${CASES * EACH},"shape":"compact","traces":[\n`;
const log = (): MineraExport => {
  const data = {
    dataset: "orders.csv", source_id: "1", active_source: { source_id: "1" }, trace_count: CASES, event_count: CASES * EACH, activities: NAMES.map((name) => ({ name, count: CASES, start_count: 0, end_count: 0 })), edges: [],
    variants: [{ activities: [0, 1, 2], count: CASES }],
    trace_summary: { traces: "on_demand", trace_count: CASES, event_count: CASES * EACH, max_trace_length: EACH, timestamped_trace_count: CASES, has_timestamps: true, has_lifecycles: false, lifecycles: [], run_id: RUN },
  } as unknown as MineraExport;
  markLiveTraces(data);
  return data;
};
const page = (data: MineraExport) => renderToStaticMarkup(createElement(EventLogView, { data } as Parameters<typeof EventLogView>[0]));

afterEach(() => { retainTraces(null); useHashHelper(null); vi.unstubAllGlobals(); });

describe("a big log's cases on their way", () => {
  /** Its cases in two parts, the second sent when `rest` is called. */
  const inTwoParts = (tail = "\n]}") => {
    const lines = Array.from({ length: CASES }, (_, at) => line(at)), cut = 45_000, encoder = new TextEncoder();
    let rest = () => {};
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(HEAD + lines.slice(0, cut).join(",\n") + ",\n"));
        rest = () => { controller.enqueue(encoder.encode(lines.slice(cut).join(",\n") + tail)); controller.close(); };
      },
    }))));
    return () => rest();
  };

  it("are shown from the first ones on, with how many have come", async () => {
    const rest = inTwoParts(), data = log(), loading = loadTraces(data);
    await vi.waitFor(() => expect(page(data)).toContain("O-19<"));
    const html = page(data);
    expect(html).toMatch(/Loading 60,000 cases…<span aria-hidden="true"> (?:[1-6]\d|7[0-5])%<\/span>/);
    expect(html).toContain("O-0<");
    expect(html).not.toContain("O-20<");
    rest();
    await loading;
    expect(loadedTraces(traceLoad(data))).toHaveLength(CASES);
    expect(page(data)).not.toContain("Loading 60,000 cases");
  });

  it("leave nothing behind when another log takes their place", async () => {
    inTwoParts();
    const data = log(), loading = loadTraces(data);
    await vi.waitFor(() => expect(page(data)).toContain("O-0<"));
    retainTraces(null);
    await loading?.catch(() => undefined);
    const html = page(log());
    expect(html).not.toContain("O-0<");
    expect(html).not.toContain("%</span>");
  });
});

describe("a large file's hash", () => {
  const file = new File(["Order,Step\n1,Pay\n"], "orders.csv"), helper = (answer: (thread: HashThread) => void) => {
    const thread: HashThread & { ended: boolean } = { ended: false, onmessage: null, onerror: null, postMessage() { setTimeout(() => answer(thread)); }, terminate() { this.ended = true; } };
    return thread;
  };
  it("comes from a helper thread, which ends", async () => {
    const thread = helper((own) => own.onmessage!({ data: "abc" } as MessageEvent));
    useHashHelper(() => thread, 1);
    expect(await fileHash(file)).toBe("abc");
    expect(thread.ended).toBe(true);
  });
  it("is worked out by the page where there is no helper, or it cannot do it", async () => {
    const own = await hashHere(file), started = vi.fn(() => helper((thread) => thread.onmessage!({ data: "abc" } as MessageEvent)));
    expect(own).toMatch(/^[0-9a-f]{64}$/);
    useHashHelper(started);
    expect(await fileHash(file)).toBe(own);
    expect(started).not.toHaveBeenCalled();
    for (const starter of [() => { throw new Error("no threads"); }, () => helper((thread) => thread.onerror!({} as ErrorEvent)), () => helper((thread) => thread.onmessage!({ data: null } as MessageEvent))]) {
      useHashHelper(starter, 1);
      expect(await fileHash(file)).toBe(own);
    }
  });
  it("is not waited for before the log is sent", async () => {
    let answer = () => {};
    useHashHelper(() => helper((thread) => { answer = () => thread.onmessage!({ data: "abc" } as MessageEvent); }), 1);
    const sent = vi.fn(async (_url: string, _init?: RequestInit) => new Response("{}"));
    vi.stubGlobal("fetch", sent);
    await startMineAhead(file, { caseColumn: "Order", activityColumn: "Step" });
    expect(sent.mock.calls.some(([, init]) => (init?.body as FormData | undefined)?.has("mine_ahead"))).toBe(true);
    answer();
    await dropMineAhead();
  });
});

const HOUR = 3_600_000;
const cases = (count = 40): Trace[] => Array.from({ length: count }, (_, at) => ({
  case_id: `c${at}`, attributes: {}, events: [0, 1, 2].slice(0, 1 + at % 3).map((activity) => ({ activity, resource: "", timestamp: new Date(Date.UTC(2025, 0, 6) + (at * 5 + activity * 4) * HOUR).toISOString(),
    attributes: { "Start time": new Date(Date.UTC(2025, 0, 6) + (at * 5 + activity * 4 - 1) * HOUR).toISOString(), ...(activity === 1 ? { Team: "A" } : {}) } })),
})) as unknown as Trace[];

describe("what is found out about cases", () => {
  it("is worked out once for the same cases and the same question", () => {
    const once = sharedOnce<object, number>(), log = {}, make = vi.fn(() => 7);
    expect([once(log, [1, NaN], make), once(log, [1, NaN], make)]).toEqual([7, 7]);
    expect(make).toHaveBeenCalledTimes(1);
    once(log, [2, NaN], make);
    once(log, [1], make);
    once({}, [1], make);
    expect(make).toHaveBeenCalledTimes(4);
  });

  it("is the same answer for the same cases again, and another for others", () => {
    const traces = cases(), others = cases(41), source = logStartSource(traces);
    expect(source?.kind).toBe("column");
    expect(eventsOf(traces)).toBe(traces.reduce((sum, trace) => sum + eventsIn(trace), 0));
    expect(columnSteps(traces, "Team")).toEqual([{ activity: 1, events: 26 }]);
    expect(columnSteps(traces, "Team")).toBe(columnSteps(traces, "Team"));
    expect(columnSteps(others, "Start time")).toEqual([{ activity: 0, events: 41 }, { activity: 1, events: 27 }, { activity: 2, events: 13 }]);
    const flat = wholly(flatCaseSlices(traces, NAMES)), times = traces.flatMap((trace) => [...eventTimes(trace)]);
    expect(flatSpan(flat)).toEqual([Math.min(...times) - HOUR, Math.max(...times)]);
    expect(flatSpan(flat)).toBe(flatSpan(flat));
  });

  it("tells the map's paths apart by the steps it leaves off", () => {
    const traces = cases(), source = logStartSource(traces), values = Float64Array.from(traces, () => 2);
    if (source?.kind !== "column") throw new Error("no start column");
    const all = wholly(startPathWaitSlices(traces, source)), less = wholly(startPathWaitSlices(traces, source, undefined, new Set([1])));
    expect([...all.keys()]).toHaveLength(2);
    expect([...less.keys()]).toHaveLength(1);
    expect(wholly(startPathWaitSlices(traces, source, undefined, new Set()))).toBe(all);
    expect(wholly(startPathWaitSlices(traces, source, undefined, new Set([1])))).toBe(less);
    expect(wholly(mapWorthSlices(traces, values)).total).toBe(80);
    expect(wholly(mapWorthSlices(traces, values, new Set([1]))).nodes.has(1)).toBe(false);
    expect(wholly(mapWorthSlices(traces, values)).nodes.get(1)).toBe(52);
  });
});

describe("the log's first and last time", () => {
  const shown = (texts: readonly (readonly string[])[]) => {
    const data = { ...log(), trace_summary: undefined, source_id: undefined, trace_count: texts.length, event_count: texts.flat().length, traces: texts.map((own, at) => ({ case_id: `c${at}`, attributes: {}, events: own.map((timestamp, activity) => ({ activity, timestamp, resource: "" })) })) } as unknown as MineraExport;
    return page(data).match(/· ([^<·]*) — ([^<·]*)/u)?.slice(1).map((text) => text.trim());
  };
  it("are days alone, whole minutes or seconds, as the log writes them", () => {
    expect(shown([["2025-03-01", "2025-03-04"], ["2025-02-27"]])).toEqual(["2025-02-27", "2025-03-04"]);
    const minutes = shown([["2025-03-01 08:15:00", "2025-03-04 09:20:00"], ["2025-02-27 00:00:00"]])!, seconds = shown([["2025-03-01 08:15:00", "2025-03-04 09:20:00"], ["2025-02-27 00:00:07"]])!;
    expect(minutes[0]).toMatch(/00:00$/);
    expect(minutes[1]).toMatch(/09:20$/);
    expect(seconds[0]).toMatch(/00:00:07$/);
    expect(seconds[1]).toMatch(/09:20:00$/);
  });
});
