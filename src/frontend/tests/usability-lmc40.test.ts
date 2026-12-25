import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { rewriteXesBlob, rewriteXesHead, rewriteXesTrace, rewriteXesTraces, startDate, xesDate, xesStartRewrite, xesStartStream, xmlUnescape } from "../src/xes-starts";
import { startCaseDurationStats } from "../src/start-durations";
import { caseDurationsWithStarts } from "../src/step-durations";
import { logStartSource } from "../src/attribute-breakdown";
import { durationStats } from "../src/working-hours";
import { Kpis, kpiBaseline } from "../src/components/Kpis";
import type { MineraExport, Trace } from "../src/types";

// The app's XES download of a log opened from "Auftrag;Tätigkeit;Beginn;Ende" as the server writes it: naive ends,
// the start column as the text the CSV held.
const event = (activity: string, end: string, start: string, indent = "    ") =>
  `${indent}<event>\n${indent}  <string key="concept:name" value="${activity}"/>\n${indent}  <date key="time:timestamp" value="${end}"/>\n` +
  `${indent}  <string key="org:resource" value="Huber"/>\n${indent}  <string key="Beginn" value="${start}"/>\n${indent}</event>\n`;
const trace = (name: string, events: string) => `  <trace>\n    <string key="concept:name" value="${name}"/>\n${events}  </trace>\n`;
const HEAD = `<?xml version="1.0" encoding="UTF-8"?>\n<log xes.version="1849-2016" xes.features="nested-attributes" xmlns="http://www.xes-standard.org/">\n`;
const typed = { key: "Beginn", dayFirst: true, lifecycle: false };
const steps = { ...typed, lifecycle: true };

describe("round LM-C40: the XES download writes the start column as a time", () => {
  const a1 = trace("A1", event("Aufnahme", "2024-03-23T17:27:00", "23.03.2024 13:55") + event("Prüfung", "2024-03-23T22:58:00", "23.03.2024 20:51"));
  it("as a date on the end's clock and in its form", () => {
    const out = rewriteXesTrace(a1, typed);
    expect(out).toContain(`<date key="Beginn" value="2024-03-23T13:55:00"/>`);
    expect(out).toContain(`<date key="Beginn" value="2024-03-23T20:51:00"/>`);
    expect(out).not.toContain(`<string key="Beginn"`);
    // Nothing else moves.
    expect(out.replace(/<date key="Beginn" value="[^"]*"\/>/g, "")).toBe(a1.replace(/<string key="Beginn" value="[^"]*"\/>/g, ""));
  });
  it("takes the end's offset and fraction, and keeps an instant that has its own", () => {
    expect(startDate("23.03.2024 13:55", "2024-03-23T17:27:00.000+01:00", true)).toEqual({ text: "2024-03-23T13:55:00.000+01:00", time: Date.UTC(2024, 2, 23, 12, 55) });
    expect(startDate("2024-03-23T12:55:00Z", "2024-03-23T17:27:00.000+01:00", true)!.text).toBe("2024-03-23T13:55:00.000+01:00");
    expect(startDate("3/23/2024 1:55 PM", "2024-03-23T17:27:00Z", false)!.text).toBe("2024-03-23T13:55:00Z");
    expect(startDate("unbekannt", "2024-03-23T17:27:00", true)).toBeNull();
    expect(xesDate(Date.UTC(2024, 0, 2, 3, 4, 5, 60), "-05:00", 6)).toBe("2024-01-01T22:04:05.060000-05:00");
  });
  it("leaves a cell that reads as no time, and an event without a timestamp, as they are", () => {
    const odd = trace("A2", event("Aufnahme", "2024-03-23T17:27:00", "—"));
    expect(rewriteXesTrace(odd, typed)).toBe(odd);
    const untimed = odd.replace(/ *<date key="time:timestamp"[^\n]*\n/, "");
    expect(rewriteXesTrace(untimed, steps)).toBe(untimed);
  });
  it("on request writes each step as a start and a complete event, in time order", () => {
    // Prüfung starts before Aufnahme ends: the starts and ends interleave.
    const overlap = trace("A3", event("Aufnahme", "2024-03-23T17:27:00", "23.03.2024 13:55") + event("Prüfung", "2024-03-23T18:00:00", "23.03.2024 17:00"));
    const out = rewriteXesTrace(overlap, steps);
    const rows = [...out.matchAll(/value="(Aufnahme|Prüfung)"[\s\S]*?time:timestamp" value="([^"]*)"[\s\S]*?transition" value="(\w+)"/g)].map((m) => `${m[1]} ${m[3]} ${m[2]}`);
    expect(rows).toEqual(["Aufnahme start 2024-03-23T13:55:00", "Prüfung start 2024-03-23T17:00:00", "Aufnahme complete 2024-03-23T17:27:00", "Prüfung complete 2024-03-23T18:00:00"]);
    expect((out.match(/<event>/g) ?? []).length).toBe(4);
    // A step's transition replaces one the event had.
    const had = overlap.replace(/(<string key="org:resource" value="Huber"\/>)/, `$1\n      <string key="lifecycle:transition" value="complete"/>`);
    expect((rewriteXesTrace(had, steps).match(/lifecycle:transition/g) ?? []).length).toBe(4);
  });
  it("keeps a start after its own end on its one event", () => {
    const late = trace("A4", event("Aufnahme", "2024-03-23T17:27:00", "24.03.2024 08:00"));
    const out = rewriteXesTrace(late, steps);
    expect((out.match(/<event>/g) ?? []).length).toBe(1);
    expect(out).toContain(`<string key="lifecycle:transition" value="complete"/>`);
  });
  it("rewrites each trace on its own", () => {
    const two = a1 + trace("B1", event("Versand", "2024-03-20T09:00:00", "20.03.2024 08:00"));
    const out = rewriteXesTraces(two, steps);
    expect((out.match(/<trace>/g) ?? []).length).toBe(2);
    expect(out.indexOf("B1")).toBeGreaterThan(out.indexOf("Prüfung"));
  });
  it("declares the column as a date and the lifecycle extension in the head", () => {
    const head = HEAD + `  <global scope="event">\n    <string key="Beginn" value="__INVALID__"/>\n  </global>\n`;
    const out = rewriteXesHead(head, steps);
    expect(out).toContain(`<date key="Beginn" value="1970-01-01T00:00:00.000+00:00"/>`);
    expect(out).toContain(`<extension name="Lifecycle" prefix="lifecycle"`);
    expect(rewriteXesHead(out, steps).match(/prefix="lifecycle"/g)).toHaveLength(1);
    expect(rewriteXesHead(head, typed)).not.toContain("Lifecycle");
  });
  it("streams in any chunks to the same document, gzipped when asked", async () => {
    const doc = HEAD + a1 + trace("B1", event("Versand", "2024-03-20T09:00:00", "20.03.2024 08:00")) + "</log>\n";
    const whole = rewriteXesHead(HEAD, steps) + rewriteXesTraces(doc.slice(HEAD.length), steps);
    for (const size of [7, 64, 1 << 20]) {
      const chunks = new ReadableStream<string>({ start(c) { for (let i = 0; i < doc.length; i += size) c.enqueue(doc.slice(i, i + size)); c.close(); } });
      expect(await new Response(chunks.pipeThrough(xesStartStream(steps)).pipeThrough(new TextEncoderStream())).text()).toBe(whole);
    }
    const bytes = () => new Response(doc).body!;
    expect(await (await rewriteXesBlob(bytes(), steps, false)).text()).toBe(whole);
    const gz = await rewriteXesBlob(bytes(), steps, true);
    expect(new Uint8Array(await gz.slice(0, 2).arrayBuffer())).toEqual(new Uint8Array([0x1f, 0x8b]));
    expect(await new Response(gz.stream().pipeThrough(new DecompressionStream("gzip"))).text()).toBe(whole);
  });
  it("matches escaped keys and applies only to a start column", () => {
    const key = "Beginn & Start";
    const t = trace("C1", event("Aufnahme", "2024-03-23T17:27:00", "23.03.2024 13:55").replace(`key="Beginn"`, `key="Beginn &amp; Start"`));
    expect(rewriteXesTrace(t, { ...typed, key })).toContain(`<date key="Beginn &amp; Start" value="2024-03-23T13:55:00"/>`);
    expect(xmlUnescape("a&amp;b&#9;&#x41;")).toBe("a&b\tA");
    expect(xesStartRewrite({ kind: "lifecycle" }, true)).toBeNull();
    expect(xesStartRewrite({ kind: "column", key: "Beginn", dayFirst: true }, true)).toEqual(steps);
  });
});

// Confirmations as the Event log loads them: set-up 06:00-07:30, then a second step to (11 + i % 5):00.
const START = "Beginn";
const pad = (n: number) => String(n).padStart(2, "0");
const confirmations = (cases = 30): Trace[] => Array.from({ length: cases }, (_, index) => {
  const day = 1 + index % 28;
  return { case_id: `A${pad(index)}`, events: [
    { activity: 0, timestamp: `2024-03-${pad(day)}T07:30:00`, attributes: { [START]: `${pad(day)}.03.2024 06:00` } },
    { activity: 1, timestamp: `2024-03-${pad(day)}T${pad(11 + index % 5)}:00:00`, attributes: { [START]: `${pad(day)}.03.2024 08:00` } },
  ] };
});

describe("round LM-C40: the overview and the Process map measure cases from their first step's start", () => {
  const traces = confirmations();
  it("as Timing does", () => {
    const stats = startCaseDurationStats(traces)!;
    expect(stats).toEqual(durationStats(caseDurationsWithStarts(traces, logStartSource(traces)!).map((entry) => entry.seconds)));
    expect(stats.median).toBe(7 * 3600);
    expect(startCaseDurationStats(traces)).toBe(stats);
    // In working time too (a measure of its own), and nothing for a log without a start column.
    expect(startCaseDurationStats(traces, (a, b) => (b - a) / 2000)!.median).toBe(3.5 * 3600);
    expect(startCaseDurationStats(traces.map((trace) => ({ ...trace, events: trace.events.map(({ attributes: _, ...rest }) => rest) })))).toBeNull();
    expect(startCaseDurationStats([])).toBeNull();
  });
  it("says it in the overview, and compares a filtered view with the whole log's figure from the starts", () => {
    const data = { dataset: "log.csv", trace_count: 30, event_count: 60, activities: [{ name: "Rüsten", count: 30 }, { name: "Drehen", count: 30 }], variants: [], edges: [],
      performance: { case_duration: { count: 30, total: 30 * 5.5 * 3600, mean: 5.5 * 3600, median: 5.5 * 3600, min: 3.5 * 3600, max: 7.5 * 3600 } }, traces } as unknown as MineraExport;
    const baseline = kpiBaseline(data);
    const whole = renderToStaticMarkup(createElement(Kpis, { data, baseline, filtered: false }));
    expect(whole).toContain("7 hours");
    expect(whole).toContain("from each case&#x27;s first step start to its last event");
    expect(baseline.startMedian).toBe(7 * 3600);
    const kept = traces.filter((_, index) => index % 5 === 4);  // 9 h each
    const filtered = { ...data, trace_count: 6, event_count: 12, traces: kept } as unknown as MineraExport;
    const html = renderToStaticMarkup(createElement(Kpis, { data: filtered, baseline, filtered: true }));
    expect(html).toContain("9 hours");
    expect(html).toContain("unfiltered 7 hours");
    expect(html).toContain("6 of the unfiltered log&#x27;s 30 cases");
    expect(html).toContain("of 30");
    // Unfiltered: no comparison line.
    expect(whole).not.toContain("unfiltered");
  });
});

describe("round LM-C40: an XES log whose starts are dates already", () => {
  it("still writes each step as a start and a complete event", () => {
    const dated = trace("D1", event("Aufnahme", "2024-03-23T17:27:00+01:00", "x").replace(`<string key="Beginn" value="x"/>`, `<date key="Beginn" value="2024-03-23T13:55:00+01:00"/>`));
    expect(rewriteXesTraces(dated, typed)).toBe(dated);
    const out = rewriteXesTraces(dated, steps);
    expect(out).toContain(`<date key="time:timestamp" value="2024-03-23T13:55:00+01:00"/>`);
    expect((out.match(/<event>/g) ?? []).length).toBe(2);
  });
});
