// Round PB: what is slow in logs whose cases are over in a second or a minute (payments, self-checkouts), where only differences of a minute were told.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, durationStandOuts, waitStandOuts } from "../src/attribute-breakdown";
import { hardlyAny, leastGap, leastGapBeside } from "../src/least-gap";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";

const START = Date.UTC(2025, 0, 1);
/** Numbers from 0 to 1 that look drawn, the same each time. */
const draws = (seed: number) => () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
/** Cases of steps one after the other: what they have, and the seconds from each step to the next. */
const logOf = (cases: { attributes: Record<string, string>; gaps: number[] }[]) => cases.map(({ attributes, gaps }, index) => {
  let at = START + index * 97_001;
  return { case_id: `c${index}`, attributes, events: [0, ...gaps].map((gap, activity) => ({ activity, timestamp: new Date(at += Math.round(gap * 1000)).toISOString(), resource: null, attributes: {} })) };
}) as unknown as Trace[];
const STEPS = ["Received", "Sent to issuer", "Answered", "Booked"];
const ISSUERS = ["Nordbank", "Westbank", "Seabank", "Hillbank"];
/** Payments: `unit` seconds from step to step, the wait for the answer `slow` times as long with one issuer. */
const payments = (unit: number, slow: number, seed = 5) => {
  const draw = draws(seed), gap = () => unit * (0.5 + draw());
  return logOf(Array.from({ length: 2400 }, () => {
    const issuer = ISSUERS[Math.floor(draw() * 4)];
    return { attributes: { issuer, channel: draw() < 0.5 ? "web" : "app" }, gaps: [gap(), gap() * (issuer === "Seabank" ? slow : 1), gap()] };
  }));
};
const findingsOf = (traces: Trace[]) => {
  const activities = STEPS.map((name, step) => ({ name, count: traces.length, start_count: step ? 0 : traces.length, end_count: step === STEPS.length - 1 ? traces.length : 0 }));
  const data = { dataset: "log.csv", trace_count: traces.length, event_count: STEPS.length * traces.length, edges: [], traces, resources: { resources: [] }, variants: [{ activities: STEPS.map((_, step) => step), count: traces.length }], activities };
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
};
const said = (traces: Trace[]) => inShort(findingsOf(traces)).shown.map(({ text }) => plainText(text));

describe("how far apart two durations must lie (round PB)", () => {
  it("is a part of a typical case, a minute at most", () => {
    expect(leastGapBeside(1)).toBeCloseTo(0.03, 6);
    expect(leastGapBeside(300)).toBeCloseTo(9, 6);
    expect(leastGapBeside(86_400)).toBe(60);
    expect(leastGapBeside(0)).toBe(60);
  });
  it("is read off the log, the same from its cases and from its numbers", () => {
    for (const [unit, least] of [[0.3, 0.027], [20, 1.8], [7200, 60]]) {
      const traces = payments(unit, 1), { table } = wholly(logCasesSlices(traces, STEPS));
      expect(leastGap(traces) / least).toBeCloseTo(1, 1);
      expect(leastGap(table) / leastGap(traces)).toBeCloseTo(1, 6);
    }
  });
  it("and a minute where no case takes any time", () => {
    expect(leastGap(logOf(Array.from({ length: 50 }, () => ({ attributes: {}, gaps: [0, 0] }))))).toBe(60);
    expect(leastGap([])).toBe(60);
  });
  it("a time is none beside a case that takes a thousand times as long", () => {
    expect(hardlyAny(0.4, 86_400)).toBe(true);
    expect(hardlyAny(0.4, 0)).toBe(true);
    expect(hardlyAny(0.4, 2)).toBe(false);
    expect(hardlyAny(-0.4, 2)).toBe(false);
    expect(hardlyAny(0.0005, 1)).toBe(true);
  });
});

describe("what is slow where cases are over in seconds (round PB)", () => {
  it.each([["a second", 0.3], ["a minute", 20]])("is told of cases of %s", (_, unit) => {
    const traces = payments(unit, 4), [first] = durationStandOuts(traces, attributeBreakdowns(traces), STEPS), [wait] = waitStandOuts(traces, attributeBreakdowns(traces), STEPS);
    expect(first.label).toBe("issuer “Seabank”");
    expect(wait).toMatchObject({ label: "issuer “Seabank”", step: 2, neighbour: 1 });
    expect(wait.median / wait.othersMedian).toBeGreaterThan(3);
    const lines = said(traces);
    expect(lines.some((line) => line.includes("Cases with issuer “Seabank” take longer"))).toBe(true);
    expect(lines.some((line) => line.includes("“Sent to issuer” to “Answered”"))).toBe(true);
  });
  it("not where nothing is", () => {
    for (const seed of [1, 2, 3]) for (const unit of [0.3, 20]) {
      const traces = payments(unit, 1, seed);
      expect(durationStandOuts(traces, attributeBreakdowns(traces), STEPS)).toEqual([]);
      expect(waitStandOuts(traces, attributeBreakdowns(traces), STEPS)).toEqual([]);
    }
  });
  it("nor half a minute more of a case of days", () => {
    // The wait for the answer is over in 20 or 60 seconds; the others take hours.
    const draw = draws(9), traces = logOf(Array.from({ length: 2400 }, () => {
      const issuer = ISSUERS[Math.floor(draw() * 4)];
      return { attributes: { issuer }, gaps: [36_000 * (0.5 + draw()), (issuer === "Seabank" ? 60 : 20) * (0.8 + 0.4 * draw()), 36_000 * (0.5 + draw())] };
    }));
    expect(waitStandOuts(traces, attributeBreakdowns(traces), STEPS)).toEqual([]);
  });
});
