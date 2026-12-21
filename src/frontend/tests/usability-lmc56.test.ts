import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Trace } from "../src/types";
import type { FilterOptions } from "../src/api";
import { mineFormEntries } from "../src/api";
import { caseSearchIndex, hasActiveFilters } from "../src/app-logic";
import { carriedFiltersOffer } from "../src/carry-filters";
import { firstStepSpan, StepSpanTiming, stepSpanDurations } from "../src/components/StepSpanTiming";
import { findCases, parseCaseQuery, queryColumnNames, columnValues, searchFilters } from "../src/case-search";
import { describeFilters, timeFrameWords } from "../src/filter-summary";
import { logClock, parseInstant } from "../src/log-clock";
import { periodRange, periodRangeCounts, workOverTime } from "../src/work-over-time";
import { filterFormSeed } from "../src/filter-form-seed";

// Round LM-C56: the cases started (or ended) in a time frame: the Filters panel's two new ways to read it, the
// search's "Started: 2025-02" kept as that filter, a month picked on Work over time kept as the cases started in it.

const names = ["Ticket created", "Triage", "Resolved"];
const step = (activity: number, timestamp: string, category: string) => ({ activity, timestamp, resource: "Alice", attributes: { Category: category } });
const ticket = (id: string, category: string, times: string[]): Trace => ({ case_id: id, events: times.map((time, i) => step(Math.min(i, 2), time, category)) }) as Trace;

// On a +01:00 clock: INC1 started on the evening of 31 January (22:30 UTC), INC2 half an hour into 1 February
// (23:30 UTC on the 31st), INC3 in mid February and ended in March, INC4 in January and ended in February,
// INC5 on 28 February at 23:59:30 and INC6 has no time.
const traces: Trace[] = [
  ticket("INC1", "VPN", ["2025-01-31T23:30:00+01:00", "2025-02-01T09:00:00+01:00"]),
  ticket("INC2", "VPN", ["2025-02-01T00:30:00+01:00", "2025-02-03T10:00:00+01:00", "2025-02-04T10:00:00+01:00"]),
  ticket("INC3", "Email", ["2025-02-14T08:00:00+01:00", "2025-03-03T12:00:00+01:00"]),
  ticket("INC4", "VPN", ["2025-01-10T08:00:00+01:00", "2025-02-20T17:00:00+01:00"]),
  ticket("INC5", "Email", ["2025-02-28T23:59:30+01:00", "2025-03-01T08:00:00+01:00"]),
  ticket("INC6", "VPN", [""]),
];
const clock = logClock(traces);
const columns = queryColumnNames(traces);
const values = columnValues(traces, names);
const index = caseSearchIndex(traces, names);
const parse = (query: string) => parseCaseQuery(query, columns, values);
const found = (query: string) => findCases(index, parse(query), { activities: names, clock }).map((row) => row.trace.case_id).sort();
const context = { traces, activities: names, working: false, clock };

/** The cases the server keeps: a whole case by its earliest (started) or latest (ended) instant, bounds inclusive. */
function kept(filters: FilterOptions): string[] {
  const from = filters.timeFrom ? parseInstant(filters.timeFrom)! : -Infinity, to = filters.timeTo ? parseInstant(filters.timeTo)! : Infinity;
  return traces.filter((trace) => {
    const times = trace.events.map((event) => parseInstant(event.timestamp)).filter((time): time is number => time !== null);
    if (filters.attributeKey && filters.keepAttributeValues && !trace.events.some((event) => filters.keepAttributeValues!.includes(event.attributes?.[filters.attributeKey!] ?? ""))) return false;
    if (!filters.timeMode) return true;
    if (!times.length) return false;
    const instant = filters.timeMode === "traces_starting" ? Math.min(...times) : Math.max(...times);
    return instant >= from && instant <= to;
  }).map((trace) => trace.case_id).sort();
}

describe("the search's Started and Ended kept as the time frame (round LM-C56)", () => {
  it("keeps the cases the search finds, on the log's own clock", () => {
    const queries = ["Started: 2025-02", "Started: 2025-01", "Ended: 2025-02", "Ended: 2025-03", "Started >= 2025-02-01", "Started < 2025-02",
      "Started > 2025-01", "Started <= 2025-01-31", "Started >= 2025-01-15 Started < 2025-02-02", "Ended: 2025", "Started: 2025-02-01",
      "Started: 2025-02 Category: VPN", "Started: 2025-02-01 00:30", "Started: 2025-02-28", "Ended > 2025-02-28"];
    for (const query of queries) {
      const filters = searchFilters(null, parse(query), true, context);
      expect(filters, query).not.toBeNull();
      expect(kept(filters!), query).toEqual(found(query));
    }
    expect(found("Started: 2025-02")).toEqual(["INC2", "INC3", "INC5"]);
    expect(found("Ended: 2025-02")).toEqual(["INC1", "INC2", "INC4"]);
  });
  it("leaves out one term as the other side of its bound", () => {
    const all = traces.filter((trace) => trace.events.some((event) => event.timestamp)).map((trace) => trace.case_id);
    for (const query of ["Started < 2025-02", "Started >= 2025-02-14", "Ended > 2025-02", "Started != 2025-02"]) {
      const filters = searchFilters(null, parse(query), false, context);
      expect(filters, query).not.toBeNull();
      const out = new Set(found(query));
      expect(kept(filters!), query).toEqual(all.filter((id) => !out.has(id)).sort());
    }
  });
  it("sends the bounds on the log's clock, the last second of the period inclusive", () => {
    expect(searchFilters(null, parse("Started: 2025-02"), true, context)).toEqual({ timeFrom: "2025-02-01T00:00:00+01:00", timeTo: "2025-02-28T23:59:59+01:00", timeMode: "traces_starting" });
    expect(searchFilters(null, parse("Ended >= 2025-02-14"), true, context)).toEqual({ timeFrom: "2025-02-14T00:00:00+01:00", timeMode: "traces_completing" });
    // A log without offsets: the bounds as typed.
    const plain = [ticket("A", "VPN", ["2025-02-03 10:00:00"])];
    expect(searchFilters(null, parse("Started: 2025-02"), true, { traces: plain, activities: names, working: false, clock: logClock(plain) }))
      .toEqual({ timeFrom: "2025-02-01T00:00", timeTo: "2025-02-28T23:59:59", timeMode: "traces_starting" });
    expect(mineFormEntries({ timeFrom: "2025-02-01T00:00", timeTo: "2025-02-28T23:59:59", timeMode: "traces_starting" }))
      .toEqual(expect.arrayContaining([["time_from", "2025-02-01T00:00"], ["time_to", "2025-02-28T23:59:59"], ["time_mode", "traces_starting"]]));
  });
  it("narrows a time frame of the same kind already applied", () => {
    const february = searchFilters(null, parse("Started: 2025-02"), true, context)!;
    // The first half of February left out: from the 15th.
    const later = searchFilters(february, parse("Started < 2025-02-15"), false, context)!;
    expect(later).toEqual({ timeFrom: "2025-02-15T00:00:00+01:00", timeTo: "2025-02-28T23:59:59+01:00", timeMode: "traces_starting" });
    const before = new Set(kept(february)), out = new Set(found("Started < 2025-02-15"));
    expect(kept(later)).toEqual([...before].filter((id) => !out.has(id)).sort());
    expect(describeFilters(later)).toEqual(["cases started 2025-02-15 to 2025-02-28"]);
    // Kept within it: the tighter bounds; outside it: nothing in common, by id.
    expect(searchFilters(february, parse("Started: 2025-02-01"), true, context)).toEqual({ timeFrom: "2025-02-01T00:00:00+01:00", timeTo: "2025-02-01T23:59:59+01:00", timeMode: "traces_starting" });
    expect(searchFilters(february, parse("Started: 2025-03"), true, context)).toBeNull();
  });
  it("goes by id where one time frame cannot say it", () => {
    // Left out, a period is two time frames; Started and Ended together; a time frame already applied; a start column.
    expect(searchFilters(null, parse("Started: 2025-02"), false, context)).toBeNull();
    expect(searchFilters(null, parse("Started: 2025-02 Ended: 2025-02"), true, context)).toBeNull();
    expect(searchFilters({ timeFrom: "2025-01-01T00:00" }, parse("Started: 2025-02"), true, context)).toBeNull();
    expect(searchFilters({ timeFrom: "2025-01-01T00:00", timeMode: "traces_completing" }, parse("Started: 2025-02"), true, context)).toBeNull();
    expect(searchFilters(null, parse("Started: 2025-02"), true, { ...context, startColumn: true })).toBeNull();
    expect(searchFilters(null, parse("Ended: 2025-02"), true, { ...context, startColumn: true })).not.toBeNull();
    expect(searchFilters(null, parse("Started >= 2025-03 Started < 2025-02"), true, context)).toBeNull();
    expect(searchFilters(null, parse("Started: February"), true, context)).toBeNull();
  });
  it("says it in words in the Filters bar and the buttons' titles", () => {
    const say = (query: string, keep = true) => describeFilters(searchFilters(null, parse(query), keep, context)!);
    expect(say("Started: 2025-02")).toEqual(["cases started in February 2025"]);
    expect(say("Ended: 2025")).toEqual(["cases ended in 2025"]);
    expect(say("Started: 2025-02-01")).toEqual(["cases started on 2025-02-01"]);
    expect(say("Started >= 2025-02-01")).toEqual(["cases started from 2025-02-01"]);
    expect(say("Started < 2025-02", false)).toEqual(["cases started from 2025-02-01"]);
    expect(say("Started < 2025-02")).toEqual(["cases started until 2025-01-31"]);
    expect(say("Started >= 2025-01-15 Started < 2025-02-02")).toEqual(["cases started 2025-01-15 to 2025-02-01"]);
    expect(say("Started: 2025-02-01 00:30")).toEqual(["cases started 2025-02-01 00:30 to 2025-02-01 00:30:59"]);
  });
});

describe("a time frame in words (round LM-C56)", () => {
  it("reads whole days, months and years", () => {
    expect(timeFrameWords("2025-02-01T00:00", "2025-02-28T23:59:59")).toBe("in February 2025");
    expect(timeFrameWords("2024-02-01T00:00:00+01:00", "2024-02-29T23:59:59+01:00")).toBe("in February 2024");
    expect(timeFrameWords("2025-01-01T00:00", "2025-03-31T23:59")).toBe("in January to March 2025");
    expect(timeFrameWords("2024-11-01T00:00", "2025-01-31T23:59:59")).toBe("in November 2024 to January 2025");
    expect(timeFrameWords("2025-01-01T00:00", "2025-12-31T23:59:59")).toBe("in 2025");
    expect(timeFrameWords("2024-01-01T00:00", "2025-12-31T23:59:59")).toBe("in 2024 to 2025");
    expect(timeFrameWords("2025-02-18T00:00", "2025-02-18T23:59:59")).toBe("on 2025-02-18");
    expect(timeFrameWords("2025-02-18T00:00", "2025-02-21T23:59")).toBe("2025-02-18 to 2025-02-21");
    expect(timeFrameWords("2025-02-18T00:00", undefined)).toBe("from 2025-02-18");
    expect(timeFrameWords(undefined, "2025-02-21T23:59:59")).toBe("until 2025-02-21");
    expect(timeFrameWords("2025-02-18T10:04", "2025-02-21T23:59")).toBeNull();
    expect(timeFrameWords("2025-02-18T00:00", "2025-02-21T12:00")).toBeNull();
  });
  it("names every mode", () => {
    const frame = { timeFrom: "2025-02-01T00:00", timeTo: "2025-02-28T23:59:59" };
    expect(describeFilters({ ...frame, timeMode: "traces_starting" })).toEqual(["cases started in February 2025"]);
    expect(describeFilters({ ...frame, timeMode: "traces_completing" })).toEqual(["cases ended in February 2025"]);
    expect(describeFilters({ ...frame, timeMode: "traces_intersecting" })).toEqual(["cases touching February 2025"]);
    expect(describeFilters({ ...frame, timeMode: "traces_contained" })).toEqual(["cases fully inside February 2025"]);
    expect(describeFilters({ ...frame, timeMode: "events" })).toEqual(["events in February 2025"]);
    expect(describeFilters({ timeFrom: "2025-02-01T10:04", timeTo: "2025-02-03T08:00", timeMode: "traces_starting" })).toEqual(["cases started 2025-02-01 10:04 to 2025-02-03 08:00"]);
  });
  it("seeds the Filters panel with the mode", () => {
    const { seed } = filterFormSeed({ timeFrom: "2025-02-01T00:00", timeTo: "2025-02-28T23:59:59", timeMode: "traces_completing" });
    expect(seed.timeMode).toBe("traces_completing");
  });
});

describe("a month picked on Work over time (round LM-C56)", () => {
  const plain: Trace[] = [
    ticket("a", "VPN", ["2025-01-30T10:00:00Z", "2025-02-03T10:00:00Z"]),
    ticket("b", "VPN", ["2025-02-02T09:00:00Z", "2025-02-05T12:00:00Z"]),
    ticket("c", "VPN", ["2025-02-27T09:00:00Z", "2025-03-04T12:00:00Z"]),
    ticket("d", "VPN", ["2025-03-05T09:00:00Z"]),
  ];
  const work = workOverTime(plain, "month")!;
  it("counts the cases started in it beside those active in it", () => {
    const february = work.buckets.findIndex((bucket) => new Date(bucket.start).toISOString().startsWith("2025-02"));
    expect(periodRangeCounts(work, february, february)).toEqual({ events: 4, touching: 3, inside: 1, started: 2 });
    expect(periodRange(work, february, february)).toEqual({ from: "2025-02-01T00:00", to: "2025-02-28T23:59:59" });
  });
});

describe("the time from one step to another as a filter (round LM-C56)", () => {
  const steps = ["Ticket created", "Triage", "Resolved", "Reopened"];
  const at = (day: number, hour: number) => `2025-02-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:00:00Z`;
  const ev = (activity: number, time: string) => ({ activity, timestamp: time, resource: "Dan", attributes: { Category: "VPN" } });
  // Triage to Resolved: T1 exactly 2 days, T2 1 hour, T3 from the first Triage 10 days (resolved twice), T4 never resolved,
  // T5 resolved before it was triaged and again 3 days after.
  const log: Trace[] = [
    { case_id: "T1", events: [ev(0, at(3, 8)), ev(1, at(3, 9)), ev(2, at(5, 9))] },
    { case_id: "T2", events: [ev(0, at(3, 8)), ev(1, at(3, 9)), ev(2, at(3, 10))] },
    { case_id: "T3", events: [ev(1, at(4, 9)), ev(1, at(6, 9)), ev(2, at(14, 9)), ev(3, at(15, 9)), ev(2, at(16, 9))] },
    { case_id: "T4", events: [ev(0, at(4, 8)), ev(1, at(4, 9))] },
    { case_id: "T5", events: [ev(2, at(1, 9)), ev(1, at(2, 9)), ev(2, at(5, 9))] },
  ] as Trace[];
  const spanColumns = queryColumnNames(log);
  const spanValues = columnValues(log, steps);
  const spanIndex = caseSearchIndex(log, steps);
  const parseSpan = (query: string) => parseCaseQuery(query, spanColumns, spanValues);
  const foundSpan = (query: string) => findCases(spanIndex, parseSpan(query), { activities: steps }).map((row) => row.trace.case_id).sort();
  const spanContext = { traces: log, activities: steps, working: false };
  /** The cases the server keeps by the step span (see test_review_lmc56.cpp). */
  const keptBySpan = (filters: FilterOptions) => log.filter((trace) => {
    const span = filters.stepSpan!;
    const seconds = stepSpanDurations([trace], steps, span.from, span.to).durations[0]?.seconds;
    const within = seconds !== undefined && (span.min === undefined || seconds >= span.min) && (span.max === undefined || seconds <= span.max);
    return within !== Boolean(span.remove);
  }).map((trace) => trace.case_id).sort();

  it("keeps or leaves out the cases the search finds", () => {
    for (const query of ["Triage → Resolved > 2d", "Triage → Resolved >= 2d", "Triage → Resolved: 2d", "Triage to Resolved < 1d", "Triage → Resolved <= 2d",
      "Triage → Resolved > 1h Triage → Resolved < 5d", "Resolved → Reopened > 0", "triage -> resolved > 1d Category: VPN"]) {
      const filters = searchFilters(null, parseSpan(query), true, spanContext);
      expect(filters, query).not.toBeNull();
      expect(keptBySpan(filters!), query).toEqual(foundSpan(query));
    }
    expect(foundSpan("Triage → Resolved > 2d")).toEqual(["T3", "T5"]);
    for (const query of ["Triage → Resolved > 2d", "Triage → Resolved < 1d"]) {
      const filters = searchFilters(null, parseSpan(query), false, spanContext)!;
      const out = new Set(foundSpan(query));
      expect(keptBySpan(filters), query).toEqual(log.map((trace) => trace.case_id).filter((id) => !out.has(id)));
    }
    expect(searchFilters(null, parseSpan("Triage → Resolved > 2d"), false, spanContext)).toEqual({ stepSpan: { from: "Triage", to: "Resolved", min: 172800.001, remove: true } });
  });
  it("narrows a span already applied on the same two steps", () => {
    const applied = searchFilters(null, parseSpan("Triage → Resolved > 1h"), true, spanContext)!;
    // Kept over 1 hour, then over 5 days left out: 1 hour to 5 days.
    const narrowed = searchFilters(applied, parseSpan("Triage → Resolved > 5d"), false, spanContext)!;
    expect(narrowed.stepSpan).toEqual({ from: "Triage", to: "Resolved", min: 3600.001, max: 432000 });
    const before = new Set(keptBySpan(applied)), out = new Set(foundSpan("Triage → Resolved > 5d"));
    expect(keptBySpan(narrowed)).toEqual([...before].filter((id) => !out.has(id)).sort());
    // Left out below a bound: the lower bound rises; kept again: the tighter bound stays.
    expect(searchFilters({ stepSpan: { from: "Triage", to: "Resolved", max: 432000 } }, parseSpan("Triage → Resolved <= 1d"), false, spanContext)!.stepSpan)
      .toEqual({ from: "Triage", to: "Resolved", min: 86400.001, max: 432000 });
    expect(searchFilters({ stepSpan: { from: "Triage", to: "Resolved", min: 3600 } }, parseSpan("Triage → Resolved >= 2d"), true, spanContext)!.stepSpan)
      .toEqual({ from: "Triage", to: "Resolved", min: 172800 });
    expect(describeFilters(narrowed)).toEqual(["cases where “Triage” to “Resolved” takes 1 hour to 5 days"]);
  });
  it("goes by id where the filter cannot say it", () => {
    // Two pairs, a span already applied, working hours, "!=".
    expect(searchFilters(null, parseSpan("Triage → Resolved > 2d Resolved → Reopened > 1h"), true, spanContext)).toBeNull();
    expect(searchFilters({ stepSpan: { from: "Resolved", to: "Reopened", min: 1 } }, parseSpan("Triage → Resolved > 2d"), true, spanContext)).toBeNull();
    expect(searchFilters({ stepSpan: { from: "Triage", to: "Resolved", min: 1, remove: true } }, parseSpan("Triage → Resolved > 2d"), true, spanContext)).toBeNull();
    expect(searchFilters({ stepSpan: { from: "Triage", to: "Resolved", min: 1, workingSlots: "32400-61200" } }, parseSpan("Triage → Resolved > 2d"), true, spanContext)).toBeNull();
    expect(searchFilters({ stepSpan: { from: "Triage", to: "Resolved", min: 172800 } }, parseSpan("Triage → Resolved < 1d"), true, spanContext)).toBeNull();
    expect(searchFilters(null, parseSpan("Triage → Resolved > 2d"), true, { ...spanContext, working: true })).toBeNull();
    expect(searchFilters(null, parseSpan("Triage → Resolved != 2d"), true, spanContext)).toBeNull();
    expect(searchFilters(null, parseSpan("Triage → Resolved > 5d Triage → Resolved < 1d"), true, spanContext)).toBeNull();
  });
  it("says it in words, sends it and seeds the Filters panel", () => {
    expect(describeFilters({ stepSpan: { from: "Triage", to: "Resolved", min: 172800 } })).toEqual(["cases where “Triage” to “Resolved” takes at least 2 days"]);
    expect(describeFilters({ stepSpan: { from: "Triage", to: "Resolved", min: 3600, max: 86400 } })).toEqual(["cases where “Triage” to “Resolved” takes 1 hour to 1 day"]);
    expect(describeFilters({ stepSpan: { from: "Triage", to: "Resolved", max: 86400, remove: true } })).toEqual(["cases where “Triage” to “Resolved” takes at most 1 day left out"]);
    expect(describeFilters({ stepSpan: { from: "Triage", to: "Resolved" } })).toEqual(["cases reaching “Resolved” after “Triage”"]);
    expect(describeFilters({ stepSpan: { from: "Triage", to: "Resolved", min: 57600, workingSlots: "32400-61200", workingDayHours: 8 } }))
      .toEqual(["cases where “Triage” to “Resolved” takes at least 2 working days"]);
    expect(mineFormEntries({ stepSpan: { from: "Triage", to: "Resolved", min: 172800, remove: true, workingSlots: "32400-61200", workingDayHours: 8, workingText: "Mon 09-17" } }))
      .toEqual(expect.arrayContaining([["step_span_from", "Triage"], ["step_span_to", "Resolved"], ["step_span_min", "172800"], ["step_span_mode", "remove"], ["step_span_business_hour_slots", "32400-61200"]]));
    expect(mineFormEntries({ stepSpan: { from: "Triage", to: "Resolved", max: 60 } }).filter(([key]) => key.startsWith("step_span"))).toEqual([["step_span_from", "Triage"], ["step_span_to", "Resolved"], ["step_span_max", "60"]]);
    expect(hasActiveFilters({ stepSpan: { from: "Triage", to: "Resolved" } })).toBeTruthy();
    const { seed, carried } = filterFormSeed({ stepSpan: { from: "Triage", to: "Resolved", min: 172800 } });
    expect(seed.stepSpan).toEqual({ from: "Triage", to: "Resolved", min: 172800 });
    expect(carried.stepSpan).toBeUndefined();
  });
  it("names its steps when the next log lacks one", () => {
    const offer = carriedFiltersOffer({ from: "a.csv", filters: { stepSpan: { from: "Triage", to: "Solved", min: 3600 } } }, { activities: steps, resources: [] });
    expect(offer.missing).toEqual(["has no activity “Solved”"]);
    expect(offer.keepsNothing).toBe(true);
    expect(carriedFiltersOffer({ from: "a.csv", filters: { stepSpan: { from: "Triage", to: "Solved", remove: true } } }, { activities: steps, resources: [] }).keepsNothing).toBe(false);
  });
  it("shows the times in Timing with a Keep for each band", () => {
    const { durations, reachedFrom } = stepSpanDurations(log, steps, "Triage", "Resolved");
    expect(durations.map((d) => [d.caseId, d.seconds / 3600])).toEqual([["T1", 48], ["T2", 1], ["T3", 240], ["T5", 72]]);
    expect(reachedFrom).toBe(5);
    expect(stepSpanDurations(log, steps, "Triage", "Closed").durations).toEqual([]);
    // In working time: the measure the schedule gives.
    expect(stepSpanDurations(log, steps, "Triage", "Resolved", (from, to) => (to - from) / 3000).durations[1].seconds).toBe(1200);
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); }, removeItem: (key: string) => { stored.delete(key); } });
    const html = (props: Partial<Parameters<typeof StepSpanTiming>[0]> = {}) => renderToStaticMarkup(createElement(StepSpanTiming, {
      traces: log, activities: steps, working: false, dateOnly: false, shown: (seconds: number) => `${seconds / 3600} h`, onFilter: () => undefined, ...props }));
    expect(html()).toContain("pick a step");
    expect(html()).not.toContain("timing-bucket-keep");
    localStorage.setItem("minera.timingStepSpan", JSON.stringify(["Triage", "Resolved"]));
    const shown = html();
    expect(shown).toContain("4 of 5 cases reached “Resolved” after “Triage” (1 reached “Triage” but not “Resolved” after it).");
    expect(shown).toContain("Keep the cases taking");
    expect(firstStepSpan(steps)).toEqual(["Triage", "Resolved"]);
    expect(firstStepSpan(["Other"])).toBeNull();
    vi.unstubAllGlobals();
  });
});
