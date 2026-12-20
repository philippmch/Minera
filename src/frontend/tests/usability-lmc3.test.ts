import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { MineraExport, Trace } from "../src/types";
import {
  UTC_CLOCK, clockCaption, clockFromRuns, clockFromSamples, clockOffset, clockText, clockZone, dataClock,
  logClock, parseInstant, timestampOffset, wallInputText, wallInputWithOffset, wallToInstant,
} from "../src/log-clock";
import { workOverTime } from "../src/work-over-time";
import { workOverTimeCsv } from "../src/components/WorkOverTime";
import { Batches, batchKind, batchSpan } from "../src/components/Batches";
import { momentFromInput, momentInput, momentText } from "../src/case-paths";
import { cubeLogRoles, cubeLogSql } from "../src/process-cube-log";
import { DOTTED_COLORED_STEPS, OTHER_STEPS, dotColor, dottedPalette } from "../src/components/DottedChart";
import { buildDottedChart } from "../src/dotted-chart";
import { describeFilters } from "../src/filter-summary";
import { xesExportQuery } from "../src/api";
import { caseDurationSeconds } from "../src/case-order";

const trace = (id: string, times: string[], activities: number[] = times.map(() => 0)): Trace =>
  ({ case_id: id, events: times.map((timestamp, i) => ({ activity: activities[i], timestamp })) }) as unknown as Trace;

// Receipt in CSV form: Central European time, winter +01:00 and summer +02:00.
const receipt = [
  trace("a", ["2010-10-20T12:56:58.348+02:00", "2010-10-30T23:30:00+02:00", "2010-11-08T14:07:42.36+01:00"]),
  trace("b", ["2010-11-16T10:06:20+01:00", "2010-11-16T10:29:07+01:00"]),
];

describe("the log's own clock (round LM-C3)", () => {
  it("reads a time without an offset as UTC, whatever the browser's zone", () => {
    // Node reads TZ again when it changes (the frontend build carries no Node types).
    const { env } = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process;
    const zone = env.TZ;
    env.TZ = "America/New_York";
    try {
      expect(parseInstant("2011-10-11T00:30:40.276")).toBe(Date.UTC(2011, 9, 11, 0, 30, 40, 276));
      expect(parseInstant("2011-10-11 00:30:40")).toBe(Date.UTC(2011, 9, 11, 0, 30, 40));
      expect(parseInstant("2011-10-11")).toBe(Date.UTC(2011, 9, 11));
      expect(caseDurationSeconds({ events: [{ timestamp: "2011-03-13 01:00:00" }, { timestamp: "2011-03-13 05:00:00" }] })).toBe(4 * 3600);
    } finally {
      if (zone === undefined) delete env.TZ; else env.TZ = zone;
    }
    expect(parseInstant("2011-10-11T13:45:40.276123+0200")).toBe(Date.UTC(2011, 9, 11, 11, 45, 40, 276));
    expect(parseInstant("not a date")).toBeNull();
  });

  it("learns summer and winter offsets from the events", () => {
    expect(timestampOffset("2010-11-16T10:06:20+01:00")).toBe(60);
    expect(timestampOffset("2010-11-16 10:06:20-0530")).toBe(-330);
    expect(timestampOffset("2010-11-16T10:06:20Z")).toBe(0);
    expect(timestampOffset("2010-11-16T10:06:20")).toBeNull();
    const clock = logClock(receipt);
    expect(clock.utc).toBe(false);
    expect(clock.label).toBe("+01:00/+02:00");
    expect(clockCaption(clock)).toBe("log time, +01:00/+02:00");
    const summer = Date.parse("2010-10-20T12:56:58.348+02:00"), winter = Date.parse("2010-11-16T10:06:20+01:00");
    expect(clockText(clock, summer)).toBe("2010-10-20 12:56:58");
    expect(clockZone(clock, summer)).toBe(" +02:00");
    expect(clockText(clock, winter)).toBe("2010-11-16 10:06:20");
    expect(clockZone(clock, winter)).toBe(" +01:00");
    expect(logClock(receipt)).toBe(clock);
    // UTC and offset-free logs keep UTC.
    expect(logClock([trace("z", ["2010-11-16T10:06:20Z", "2010-11-16T10:06:21+00:00"])])).toBe(UTC_CLOCK);
    expect(logClock([trace("n", ["2010-11-16 10:06:20"])])).toBe(UTC_CLOCK);
    expect(clockFromSamples([[0, 330]]).label).toBe("+05:30");
    expect(clockFromSamples([[0, 60], [1, 120], [2, -300], [3, 330]]).label).toBe("-05:00 to +05:30");
  });

  it("turns a wall-clock time typed on the log's clock into its instant", () => {
    const clock = logClock(receipt);
    expect(wallToInstant(clock, Date.UTC(2010, 10, 16, 10, 6, 20))).toBe(Date.parse("2010-11-16T10:06:20+01:00"));
    expect(wallInputWithOffset(clock, "2010-10-20T12:00")).toBe("2010-10-20T12:00:00+02:00");
    expect(wallInputWithOffset(clock, "2010-11-16T10:06")).toBe("2010-11-16T10:06:00+01:00");
    expect(wallInputWithOffset(UTC_CLOCK, "2010-11-16T10:06")).toBe("2010-11-16T10:06");
    expect(wallInputText("2010-11-16T10:06:00+01:00")).toBe("2010-11-16T10:06");
    expect(wallInputText("2010-11-16T10:06:30+01:00")).toBe("2010-11-16T10:06:30");
    expect(describeFilters({ timeFrom: "2010-11-16T10:06:00+01:00", timeTo: "2010-11-30T08:00:00+01:00" })).toEqual(["events 2010-11-16 10:06 to 2010-11-30 08:00"]);
  });

  it("takes the server's change points without loading the cases", () => {
    const runs: [number | null, number][] = [[null, 120], [Date.parse("2010-10-31T01:00:00Z") / 1000, 60]];
    const clock = clockFromRuns(runs);
    expect(clock.label).toBe("+01:00/+02:00");
    expect(clockOffset(clock, Date.parse("2010-10-31T00:59:59Z"))).toBe(120);
    expect(clockOffset(clock, Date.parse("2010-10-31T01:00:00Z"))).toBe(60);
    const data = { trace_summary: { clock: runs } } as unknown as MineraExport;
    expect(dataClock(data).label).toBe("+01:00/+02:00");
    expect(dataClock(data)).toBe(dataClock(data));
    expect(dataClock({ trace_summary: { lifecycles: [] } } as unknown as MineraExport)).toBe(UTC_CLOCK);
    expect(clockFromRuns([[null, 0]])).toBe(UTC_CLOCK);
    expect(dataClock({ traces: receipt } as unknown as MineraExport).label).toBe("+01:00/+02:00");
  });

  it("writes batch times on the log's clock", () => {
    const clock = logClock(receipt);
    const start = Date.parse("2010-11-16T10:06:20+01:00") / 1000, end = Date.parse("2010-11-16T10:29:07+01:00") / 1000;
    expect(batchSpan(start, end, clock)).toBe("2010-11-16 10:06:20 – 10:29:07 +01:00");
    expect(batchSpan(start, end)).toBe("2010-11-16 09:06:20 – 09:29:07 UTC");
    const across = Date.parse("2010-10-30T23:30:00+02:00") / 1000;
    expect(batchSpan(across, start, clock)).toBe("2010-10-30 23:30:00 +02:00 – 2010-11-16 10:06:20 +01:00");
    const data = {
      dataset: "receipt.csv", activities: [{ name: "T05" }], trace_summary: { clock: [[null, 60]] },
      batch_discovery: { groups: [{ activity: 0, resource: "admin1", batch_count: 1, event_count: 2, batches: [
        { type: "concurrent", start, complete: end, events: [
          { start, complete: start, case_id: "a", trace_index: 0, event_index: 0 },
          { start: end, complete: end, case_id: "b", trace_index: 1, event_index: 0 }] }] }] },
    } as unknown as MineraExport;
    const html = renderToStaticMarkup(createElement(Batches, { data }));
    expect(html).toContain("2010-11-16 10:06:20 – 10:29:07 +01:00");
    expect(html).toContain("One after another");
    expect(html).not.toContain(">Concurrent<");
  });

  it("names a batch of moments for what it is", () => {
    const moment = { start: 1, complete: 1, case_id: "a", trace_index: 0, event_index: 0 };
    expect(batchKind({ type: "concurrent", start: 1, complete: 5, events: [moment, { ...moment, start: 5, complete: 5 }] }).label).toBe("One after another");
    expect(batchKind({ type: "concurrent", start: 1, complete: 5, events: [{ ...moment, complete: 3 }] }).label).toBe("Concurrent");
    expect(batchKind({ type: "simultaneous", start: 1, complete: 1, events: [moment] }).label).toBe("Simultaneous");
  });

  it("counts days, weeks and months on the log's clock", () => {
    // 23:30 local on 30 Oct is 21:30 UTC: the same day either way; 00:30 local on 1 Nov is 31 Oct 23:30 UTC.
    const traces = [trace("a", ["2010-11-01T00:30:00+01:00", "2010-11-01T09:00:00+01:00"])];
    const clock = logClock(traces);
    const local = workOverTime(traces, "day", clock)!;
    expect(local.buckets.map((bucket) => new Date(bucket.start).toISOString().slice(0, 10))).toEqual(["2010-11-01"]);
    const utc = workOverTime(traces, "day")!;
    expect(utc.buckets.length).toBe(2);
    expect(workOverTimeCsv(local, clock).split("\n")[0]).toBe("day starting (log time, +01:00),events,cases in progress,cases started,cases finished,cases open at the end");
  });

  it("shows waiting moments and reads picked moments on the log's clock", () => {
    const clock = logClock(receipt);
    const seconds = Date.parse("2010-11-16T10:06:00+01:00") / 1000;
    expect(momentText(seconds, clock)).toBe("2010-11-16 10:06");
    expect(momentInput(seconds, clock)).toBe("2010-11-16T10:06");
    expect(momentFromInput("2010-11-16T10:06", clock)).toBe(seconds);
    expect(momentText(seconds)).toBe("2010-11-16 09:06");
  });

  it("reads the Process cube's start hour from the written time", () => {
    const columns = ["case:concept:name", "concept:name", "time:timestamp", "__minera_event_index"];
    const sql = cubeLogSql(columns, cubeLogRoles(columns)!, "__minera_event_index");
    expect(sql).toContain(`strftime('%H', substr(MIN("time:timestamp"), 1, 19))`);
    expect(sql).toContain(`julianday(MAX("time:timestamp"))`);
  });

  it("asks the XES download to keep the log's offsets", () => {
    expect(xesExportQuery({ keepOffsets: true })).toBe("xes_keep_offsets=true");
    expect(xesExportQuery({})).toBe("");
  });
});

describe("dotted chart colours (round LM-C3)", () => {
  const steps = 12;
  // Step i has 12 - i events: the first eight get colours, four go grey.
  const traces = Array.from({ length: steps }, (_, step) => trace(`c${step}`,
    Array.from({ length: steps - step }, (_, i) => `2024-01-0${1 + (i % 9)}T10:00:00Z`), Array(steps - step).fill(step)));
  const chart = buildDottedChart(traces);
  const palette = dottedPalette(chart);
  it("colours the most frequent steps and folds the rest into grey", () => {
    expect(palette.legend.map(([id]) => id)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(palette.colors.size).toBe(DOTTED_COLORED_STEPS);
    expect(new Set(palette.colors.values()).size).toBe(DOTTED_COLORED_STEPS);
    expect(palette.other).toEqual({ events: 4 + 3 + 2 + 1, steps: 4 });
    expect(dotColor(palette, 9, null)).toBe(dotColor(palette, 11, null));
    expect(dotColor(palette, 0, null)).not.toBe(dotColor(palette, 9, null));
  });
  it("shows one picked step in colour and mutes the rest", () => {
    expect(dotColor(palette, 0, 0)).toBe(palette.colors.get(0));
    expect(dotColor(palette, 1, 0)).toBe(dotColor(palette, 9, 0));
    expect(dotColor(palette, 9, OTHER_STEPS)).not.toBe(dotColor(palette, 0, OTHER_STEPS));
  });
});
