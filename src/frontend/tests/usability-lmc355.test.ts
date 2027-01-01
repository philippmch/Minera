// Round LM-C355: a time frame on the Filters panel, and exports that hold a few weeks of cases that take longer.
import { describe, expect, it } from "vitest";
import { flatCaseSlices } from "../src/flat-cases";
import { shownCasesText } from "../src/filter-summary";
import { beginsFromTheStart, comesFromBefore, withoutLateBeginnings } from "../src/late-beginnings";
import { newStepSlices } from "../src/new-steps";
import { caseEndings } from "../src/open-cases";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";
import { underWaySlices } from "../src/under-way";
import { calendarSeconds } from "../src/calendar-seconds";
import { carriedOverSlices } from "../src/carried-over";
import { caseSpanSlices } from "../src/case-groups";
import { amountsNotCutAtEndSlices } from "../src/cut-at-end";
import type { ValueChange } from "../src/value-changes";
import { keptFrom, showKeptFrom, watchedSpan } from "../src/watched-span";

const flatCases = (traces: readonly Trace[], names: readonly string[]) => wholly(flatCaseSlices(traces, names));
const DAY = 86_400_000, T0 = Date.UTC(2025, 2, 1), span = [Date.UTC(2025, 0, 1), Date.UTC(2025, 11, 31)] as const;

describe("how long the cases of a time frame were watched", () => {
  const march = { timeFrom: "2025-03-01T00:00:00Z", timeTo: "2025-03-31T23:59:59Z" }, from = Date.parse(march.timeFrom), to = Date.parse(march.timeTo);
  it("ends with the frame where the cases are cut at its edges or lie in it", () => {
    for (const timeMode of ["events", "traces_contained", undefined] as const) expect(watchedSpan(span, { ...march, timeMode })).toEqual([from, to]);
    expect(watchedSpan(span, { timeTo: march.timeTo, timeMode: "events" })).toEqual([span[0], to]);
  });
  it("of cases that ended in it, the time before is known too", () => {
    expect(watchedSpan(span, { ...march, timeMode: "traces_completing" })).toEqual([span[0], to]);
  });
  it("is the whole log's where the cases are kept whole, or there is no frame", () => {
    for (const timeMode of ["traces_starting", "traces_intersecting"] as const) expect(watchedSpan(span, { ...march, timeMode })).toBe(span);
    expect(watchedSpan(span, { timeMode: "events" })).toBe(span);
    expect(watchedSpan(span, null)).toBe(span);
    expect(watchedSpan(null, { ...march, timeMode: "events" })).toBeNull();
    expect(watchedSpan(span, { timeFrom: "2027-01-01T00:00:00Z", timeMode: "events" })).toBe(span);
  });
});

/** Cases of a process that never changed, ten a day: each is asked for, is offered a price the day after and, `gap` days later, done and then paid. */
const NAMES = ["Asked", "Offered", "Done", "Paid"];
function removals(days: number, gap: number): Trace[] {
  const found: Trace[] = [];
  for (let n = 0; n < days * 10; n++) {
    const begin = T0 + n / 10 * DAY, done = begin + (gap + n * 7 % 11 - 5) * DAY;
    found.push({ case_id: `c${n}`, attributes: {}, events: [begin, begin + DAY, done, done + 2 * DAY].map((time, activity) => ({ activity, timestamp: new Date(time).toISOString(), resource: null, attributes: {} })) } as unknown as Trace);
  }
  return found;
}
/** Of them what was done from one day to another, as an export of those weeks has it. */
const weeks = (traces: readonly Trace[], from: number, to: number): Trace[] => traces.flatMap((trace) => {
  const events = trace.events.filter(({ timestamp }) => Date.parse(timestamp!) >= T0 + from * DAY && Date.parse(timestamp!) < T0 + to * DAY);
  return events.length ? [{ ...trace, events }] : [];
});

describe("a step that only seems a beginning", () => {
  const all = removals(200, 30), month = weeks(all, 80, 125);
  it("is one more and more cases come to from another", () => {
    const times = Array.from({ length: 300 }, (_, at) => at);
    expect(comesFromBefore(times, times.map((at) => Number(at > 150)))).toBe(true);
    // Half of them from the first day on: two ways to begin.
    expect(comesFromBefore(times, times.map((at) => at % 2))).toBe(false);
    expect(comesFromBefore(times, times.map(() => 0))).toBe(false);
    expect(comesFromBefore(times.slice(0, 20), times.slice(0, 20).map((at) => Number(at > 10)))).toBe(false);
    // Since some day a third of them: cases begin with it still.
    expect(comesFromBefore(times, times.map((at) => Number(at > 120 && at % 3 === 0)))).toBe(false);
  });
  it("needs another step cases begin with from the start on", () => {
    expect(beginsFromTheStart(Array.from({ length: 60 }, (_, at) => at), [0, 60])).toBe(true);
    expect(beginsFromTheStart(Array.from({ length: 60 }, (_, at) => 30 + at / 2), [0, 60])).toBe(false);
  });
  it("is found in six weeks of cases that take a month", () => {
    const table = flatCases(month, NAMES), starting = [0, 0, 0, 0], having = [0, 0, 0, 0];
    for (const { events } of month) { starting[events[0].activity]++; for (const own of new Set(events.map(({ activity }) => activity))) having[own]++; }
    expect(2 * starting[2]).toBeGreaterThan(having[2]);
    const begins = Uint8Array.from(starting, (count, step) => Number(2 * count >= having[step]));
    const real = wholly(withoutLateBeginnings(begins, having, starting, { cases: table.ids.length, step: (c) => table.steps[table.offsets[c]], time: (c) => table.ends[table.offsets[c]], span: [T0 + 80 * DAY, T0 + 125 * DAY],
      eachOf: (c, tell) => { for (let at = table.offsets[c]; at < table.offsets[c + 1]; at++) tell(table.steps[at], table.ends[at]); } }));
    expect([...begins].slice(0, 3)).toEqual([1, 0, 1]);
    expect([...real]).toEqual([1, 0, 0, 0]);
  });
  it("makes the cases that begin there ones that had begun before", () => {
    const begun = month.filter(({ events }) => events[0].activity > 0), { open } = caseEndings(month, NAMES, [T0 + 80 * DAY, T0 + 125 * DAY]);
    expect(open?.start?.ids.length).toBe(begun.length);
    expect(open!.start!.usual).toEqual(["Asked"]);
    expect(wholly(underWaySlices(flatCases(month, NAMES)))?.halfway.length).toBe(begun.length);
  });
  it("is left alone in a log that has all its cases", () => {
    expect(caseEndings(all, NAMES).open?.start ?? null).toBeNull();
  });
});

describe("a step that is new", () => {
  const all = removals(200, 30), news = (traces: readonly Trace[]) => wholly(newStepSlices({ table: flatCases(traces, NAMES) })).map(({ step }) => NAMES[step]);
  const last = ({ events }: Trace) => Date.parse(events.at(-1)!.timestamp!), first = ({ events }: Trace) => Date.parse(events[0].timestamp!);
  it("is none in an export of the cases that were open at some time in two months", () => {
    expect(news(all.filter((trace) => last(trace) >= T0 + 100 * DAY && first(trace) < T0 + 160 * DAY))).toEqual([]);
  });
  it("is still told where it came in", () => {
    const changed = all.map((trace) => ({ ...trace, events: trace.events.filter(({ activity, timestamp }) => activity !== 2 || Date.parse(timestamp!) >= T0 + 120 * DAY) }));
    expect(news(changed)).toEqual(["Done"]);
  });
});

describe("cases kept because they ended in a month", () => {
  const filters = { timeFrom: "2025-06-01T00:00:00Z", timeTo: "2025-06-30T23:59:59Z" }, from = Date.parse(filters.timeFrom);
  it("are known by the filter to have only the slow ones of those begun before", () => {
    for (const timeMode of ["traces_completing", "traces_intersecting"] as const) expect(keptFrom({ ...filters, timeMode })).toBe(from);
    for (const timeMode of ["events", "traces_starting", "traces_contained", undefined] as const) expect(keptFrom({ ...filters, timeMode })).toBeNull();
    expect(keptFrom({ timeMode: "traces_completing" })).toBeNull();
    expect(keptFrom(null)).toBeNull();
  });
  it("are left out of what is set side by side by when the cases began", () => {
    const all = removals(200, 30), last = ({ events }: Trace) => Date.parse(events.at(-1)!.timestamp!), kept = all.filter((trace) => last(trace) >= T0 + 92 * DAY && last(trace) < T0 + 122 * DAY);
    const carried = (traces: readonly Trace[]) => { const table = flatCases(traces, NAMES); return wholly(carriedOverSlices(wholly(caseSpanSlices(table, calendarSeconds)), table)); };
    const begun = kept.filter(({ events }) => Date.parse(events[0].timestamp!) < T0 + 92 * DAY).length;
    try {
      showKeptFrom(T0 + 92 * DAY);
      expect(carried(kept)?.cases.length).toBe(begun);
      // Another log beside it was not kept by that.
      expect(carried(all)).toBeNull();
    } finally { showKeptFrom(null); }
  });
});

describe("what a case is worth at the end of a list of closed cases", () => {
  // Every other case is of a private customer, small and paid the same day; the large ones are paid after 20 days.
  const at = (n: number) => T0 + n / 20 * DAY, size = 1200, end = T0 + 60 * DAY, places = [...Array(size).keys()], small = (n: number) => n % 2 === 0;
  const list = (which: (n: number) => boolean, amount: (n: number) => number) => {
    const held = places.filter(which), traces = held.map((n) => ({ case_id: `w${n}`, attributes: {}, events: [0, small(n) ? 0.1 : 20].map((days, activity) => ({ activity, timestamp: new Date(at(n) + days * DAY).toISOString(), resource: null, attributes: {} })) }) as unknown as Trace);
    const table = flatCases(traces, ["Weighed", "Paid"]), weeks = [...Array(9).keys()], of = Int16Array.from(held, (n) => Math.min(8, Math.floor(n / 140)));
    const change = { value: { kind: "amount", label: "Net" }, group: null, at: 6, periods: weeks.map(() => ({ usable: true })) } as unknown as ValueChange;
    const ranks = function* () { const values = held.map(amount), order = [...values].sort((a, b) => a - b); return Float64Array.from(values, (value) => (order.indexOf(value) + order.lastIndexOf(value)) / 2 / order.length); };
    return wholly(amountsNotCutAtEndSlices([change], ranks as never, { table, running: new Uint8Array(held.length), end }, { of, seconds: Float64Array.from(held, (n) => (small(n) ? 0.1 : 20) * DAY / 1000) } as never)).length;
  };
  const closed = (n: number) => at(n) + (small(n) ? 0.1 : 20) * DAY <= end;
  it("is no change where only the large ones are missing", () => { expect(list(closed, (n) => small(n) ? 300 : 1800)).toBe(0); });
  it("is one where the small ones are smaller too", () => { expect(list(closed, (n) => n < 840 ? small(n) ? 1800 : 1900 : 300)).toBe(1); });
});

it("does not call 897 of 900 cases 100%", () => {
  expect(shownCasesText(897, 900)).toBe("Showing 897 of 900 cases (over 99%)");
  expect(shownCasesText(890, 900)).toBe("Showing 890 of 900 cases (99%)");
});
