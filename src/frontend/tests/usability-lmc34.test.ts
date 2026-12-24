import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { COMPACT_SLICE_CHARS, CompactCases, loadTraces, loadedTraces, markLiveTraces, requestTraces, retainTraces, traceLoad } from "../src/mine-traces";
import { csvField, logCsvSlices, logCsvText } from "../src/log-csv";
import { inSlices } from "../src/slices";
import { caseDurations, parseTime, traceWaits } from "../src/timing-overview";
import { findStartSource, stepTiming } from "../src/step-durations";
import { Kpis } from "../src/components/Kpis";
import type { MineraExport, Trace } from "../src/types";

const RUN = "0123456789abcdef";
const ACTIVITIES = ["Create order", "Check credit", "Approve", "Ship"];

/** `cases` cases of 3-4 events with a resource, a lifecycle on some, attributes on events and cases, text with line breaks and quotes. */
function cases(count: number): Trace[] {
  const traces: Trace[] = [];
  for (let c = 0; c < count; c++) {
    const events: Trace["events"] = [];
    for (let e = 0; e < 3 + (c % 2); e++) {
      const event: Trace["events"][number] = { activity: e, timestamp: new Date(Date.UTC(2024, 0, 1) + c * 3_600_000 + e * 1_800_000 * (1 + (c % 5))).toISOString().slice(0, 19) };
      if (c % 7) event.resource = `u${c % 4}`;
      if (c % 3 === 0) event.lifecycle = e % 2 ? "complete" : "start";
      if (c % 2) event.attributes = { note: c % 11 ? `n${c}` : "line one\n{\"case_id\":\"fake\"},\n{x", amount: String(c * 3), empty: null as unknown as string };
      events.push(event);
    }
    const trace: Trace = { case_id: `SO${c}`, events };
    if (c % 4 === 0) trace.attributes = { region: ["North", "South"][c % 2], quote: "say \"hi\"" };
    traces.push(trace);
  }
  return traces;
}

/** The columns of the events of `cases`. */
const COLUMNS = '{"columns":[["note","amount","empty"]]}';
/** A compact case as the backend writes it (analysis_traces_compact_json). */
const compactCase = (trace: Trace) => {
  const events = trace.events.map((event, index) => {
    const item: unknown[] = [event.activity, event.timestamp];
    if (event.resource !== undefined || event.lifecycle !== undefined || event.attributes) item.push(event.resource ?? null);
    if (event.lifecycle !== undefined || event.attributes) item.push(event.lifecycle ?? null);
    if (event.attributes) item.push(0, ...index ? [3] : Object.values(event.attributes));
    return item;
  });
  return JSON.stringify(trace.attributes ? { case_id: trace.case_id, attributes: trace.attributes, events } : { case_id: trace.case_id, events });
};

/** A GET /api/traces?shape=compact body in the backend's layout (traces_route.hpp): one case a line. */
function compactBody(traces: Trace[], sourceId = "7", events = traces.reduce((sum, trace) => sum + trace.events.length, 0)) {
  const list = traces.length ? `[\n${COLUMNS},${traces.map((trace) => `\n${compactCase(trace)}`).join(",")}\n]` : "[\n]";
  return `{"family":"ANALYSIS_TRACES","source_id":"${sourceId}","run_id":"${RUN}","trace_count":${traces.length},"event_count":${events},"shape":"compact","traces":${list}}`;
}

/** The body read in pieces of so many characters, or null where it is not in the backend's layout. */
function read(body: string, activities: number, size = COMPACT_SLICE_CHARS): CompactCases | null {
  const cases = new CompactCases(activities);
  for (let from = 0; from < body.length; from += size) cases.add(body.slice(from, from + size));
  if (cases.end()) return cases;
  if (!cases.head) expect(cases.rest()).toBe(body);
  return null;
}

function lazy(traces: Trace[], sourceId = "7"): MineraExport {
  const events = traces.reduce((sum, trace) => sum + trace.events.length, 0);
  const data = {
    dataset: "orders.csv", trace_count: traces.length, event_count: events, source_id: sourceId,
    activities: ACTIVITIES.map((name) => ({ name, count: 1, start_count: 0, end_count: 0 })), edges: [], variants: [],
    trace_summary: { traces: "on_demand", trace_count: traces.length, event_count: events, max_trace_length: 4, timestamped_trace_count: traces.length, has_timestamps: true, has_lifecycles: true, lifecycles: ["start", "complete"], run_id: RUN },
  } as unknown as MineraExport;
  markLiveTraces(data);
  return data;
}

afterEach(() => { retainTraces(null); vi.unstubAllGlobals(); });

describe("round LM-C34: a big log's cases read a megabyte at a time", () => {
  it("reads the backend's layout into the same cases as one JSON.parse, in slices", () => {
    const traces = cases(40_000);
    const body = compactBody(traces);
    expect(body.length).toBeGreaterThan(3 * COMPACT_SLICE_CHARS);
    const whole = read(body, ACTIVITIES.length);
    expect(whole?.traces).toEqual(traces);
    expect(whole?.head).toMatchObject({ family: "ANALYSIS_TRACES", source_id: "7", run_id: RUN, trace_count: 40_000, shape: "compact" });
    // Wherever the pieces are cut.
    const few = traces.slice(0, 50);
    for (const size of [1, 2, 3, 7, 100, 333, 1e6]) expect(read(compactBody(few), ACTIVITIES.length, size)?.traces).toEqual(few);
  });
  it("reads a log without cases, and leaves other layouts to the whole read", () => {
    expect(read(compactBody([]), 4)).toMatchObject({ traces: [] });
    const other = JSON.stringify({ family: "ANALYSIS_TRACES", source_id: "7", run_id: RUN, trace_count: 1, event_count: 3, shape: "compact", traces: [COLUMNS, ...cases(1).map(compactCase)].map((line) => JSON.parse(line)) });
    expect(read(other, 4)).toBeNull();
    expect(read(compactBody(cases(3)).replace(/\}\n\]\}$/, "}]}"), 4)).toBeNull();
    expect(read(compactBody(cases(3)).replace('"run_id"', '"run_id" x'), 4)).toBeNull();
  });
  it("says when a case cannot be read", () => {
    expect(read(compactBody(cases(3)), 2)).toMatchObject({ traces: null });
  });
  it("loads the cases through GET /api/traces as before", async () => {
    const traces = cases(30_000);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(compactBody(traces), { status: 200, headers: { "Content-Type": "application/json" } })));
    const data = lazy(traces);
    await loadTraces(data);
    expect(loadedTraces(traceLoad(data))).toEqual(traces);
  });
  it("still refuses cases that are not this log's or cannot be read", async () => {
    const traces = cases(20);
    for (const [body, error] of [
      [compactBody(traces, "8"), /do not belong/],
      [compactBody(traces.slice(1)), /do not belong/],
      [compactBody([{ ...traces[0], events: traces[0].events.map((event) => ({ ...event, activity: 9 })) }, ...traces.slice(1)]), /unreadable cases/],
    ] as const) {
      retainTraces(null);
      vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status: 200 })));
      const data = lazy(traces);
      await loadTraces(data);
      const state = traceLoad(data);
      expect(state.status).toBe("error");
      expect(state.status === "error" && state.error).toMatch(error);
    }
  });
  it("reads while the answer arrives, and stops when the load is aborted", async () => {
    const traces = cases(40_000), body = new TextEncoder().encode(compactBody(traces)), stop = new AbortController();
    let sent = 0;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new ReadableStream({
      pull(to) { if (sent > body.length / 2) stop.abort(); to.enqueue(body.slice(sent, sent += 100_001)); if (sent >= body.length) to.close(); },
    }), { status: 200 })));
    await expect(requestTraces(lazy(traces), stop.signal, "compact")).rejects.toThrow(/abort/i);
    expect(sent).toBeLessThan(body.length);
  });
});

/** The CSV as logCsvText wrote it before round LM-C34. */
function oldCsv(traces: readonly Trace[], activityNames: readonly string[]): string {
  let resource = false, lifecycle = false;
  const eventKeys: string[] = [], seenEvent = new Set<string>(["case_id", "activity", "timestamp", "resource", "lifecycle"]);
  const caseKeys: string[] = [], seenCase = new Set<string>();
  for (const trace of traces) {
    for (const key of Object.keys(trace.attributes ?? {})) if (!seenCase.has(key)) { seenCase.add(key); caseKeys.push(key); }
    for (const event of trace.events) {
      resource ||= event.resource !== undefined;
      lifecycle ||= event.lifecycle !== undefined;
      for (const key of Object.keys(event.attributes ?? {})) if (!seenEvent.has(key)) { seenEvent.add(key); eventKeys.push(key); }
    }
  }
  const header = ["case_id", "activity", "timestamp", ...(resource ? ["resource"] : []), ...(lifecycle ? ["lifecycle"] : []), ...eventKeys, ...caseKeys.map((key) => `case:${key}`)];
  const lines = [header.map(csvField).join(",")];
  for (const trace of traces) {
    const caseCells = caseKeys.map((key) => csvField(trace.attributes?.[key]));
    for (const event of trace.events) {
      const row = [csvField(trace.case_id), csvField(activityNames[event.activity] ?? ""), csvField(event.timestamp)];
      if (resource) row.push(csvField(event.resource));
      if (lifecycle) row.push(csvField(event.lifecycle));
      for (const key of eventKeys) row.push(csvField(event.attributes?.[key]));
      row.push(...caseCells);
      lines.push(row.join(","));
    }
  }
  return lines.join("\r\n") + "\r\n";
}

describe("round LM-C34: the log's CSV written in slices", () => {
  it("writes the same text as before, in parts, with its progress", async () => {
    const traces = cases(5_000);
    expect(logCsvText(traces, ACTIVITIES)).toBe(oldCsv(traces, ACTIVITIES));
    expect(logCsvText([], ACTIVITIES)).toBe(oldCsv([], ACTIVITIES));
    const seen: number[] = [];
    const parts = await inSlices(logCsvSlices(traces, ACTIVITIES, (share) => seen.push(share)), undefined, 0);
    expect(parts.length).toBeGreaterThan(10);
    expect(parts.join("")).toBe(oldCsv(traces, ACTIVITIES));
    expect(seen.length).toBeGreaterThan(10);
    expect(seen.every((share, index) => index === 0 || share > seen[index - 1])).toBe(true);
    expect(seen.at(-1)).toBe(1);
  });
});

describe("round LM-C34: Timing reads each case's times once", () => {
  it("measures cases and waits as when every event's time was parsed again", () => {
    const traces = cases(500);
    traces[3].events[1].timestamp = "not a time";
    const durations = caseDurations(traces);
    traces.forEach((trace, index) => {
      const times = trace.events.map((event) => parseTime(event.timestamp)).filter(Number.isFinite);
      const found = durations.find((duration) => duration.caseId === trace.case_id);
      expect(found?.seconds, `case ${index}`).toBe((Math.max(...times) - Math.min(...times)) / 1000);
    });
    const data = { activities: ACTIVITIES.map((name) => ({ name })) } as unknown as MineraExport;
    const waits = traceWaits(data, traces, (start, end) => (end - start) / 1000, Infinity);
    expect(waits.length).toBeGreaterThan(0);
    for (const wait of waits) {
      const values: number[] = [];
      for (const trace of traces) {
        let previous: { activity: number; time: number } | null = null;
        for (const event of trace.events) {
          const time = parseTime(event.timestamp);
          if (!Number.isFinite(time)) continue;
          if (previous && ACTIVITIES[previous.activity] === wait.from && ACTIVITIES[event.activity] === wait.to) values.push(time > previous.time ? (time - previous.time) / 1000 : 0);
          previous = { activity: event.activity, time };
        }
      }
      const sorted = values.sort((a, b) => a - b), mid = sorted.length >> 1;
      expect(wait.count).toBe(values.length);
      expect(wait.median).toBe(sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2);
    }
    // Step times paired from start and complete events.
    const steps: Trace[] = [0, 1, 2].map((c) => ({ case_id: `S${c}`, events: [
      { activity: 0, timestamp: "2024-01-01T08:00:00", lifecycle: "complete" },
      { activity: 1, timestamp: "2024-01-01T09:00:00", lifecycle: "start" },
      { activity: 1, timestamp: `2024-01-01T09:${String(20 + 10 * c)}:00`, lifecycle: "complete" },
    ] }));
    const source = findStartSource(steps);
    expect(source?.kind).toBe("lifecycle");
    const timing = stepTiming(data, steps, source!, Infinity);
    expect(timing.durations.find((step) => step.activity === "Check credit")).toMatchObject({ count: 3, median: 1800, mean: 1800 });
    expect(timing.waits).toMatchObject([{ from: "Create order", to: "Check credit", count: 3, median: 3600 }]);
  });
});

describe("round LM-C34: headline figures fit their tiles", () => {
  it("tells each figure its length, so a long one shrinks instead of running into the next", () => {
    const data = { dataset: "o2c.csv", trace_count: 130_000, event_count: 1_057_687, activities: [], edges: [], variants: [] } as unknown as MineraExport;
    const html = renderToStaticMarkup(createElement(Kpis, { data }));
    expect(html).toContain('style="--kpi-chars:9">1,057,687<');
    expect(html).toContain('style="--kpi-chars:7">130,000<');
  });
});
