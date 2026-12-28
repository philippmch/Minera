// Round NK: what a big log's page finds takes a quarter less work: each wait noted once, a case's values read once, events
// numbered by their value, lists filled in a loop, medians without sorting. Everything found is the same.
import { afterEach, describe, expect, it } from "vitest";
import { attributeBreakdowns, waitStandOuts } from "../src/attribute-breakdown";
import { columnGrouping } from "../src/case-groups";
import { caseColumnSlices, NO_VALUE } from "../src/case-columns";
import { calendarSeconds } from "../src/calendar-seconds";
import { helpersFor, useFindingHelpers, type HelpAnswered, type HelpAsked } from "../src/finding-help";
import { findingAnswers } from "../src/finding-jobs";
import { logClock } from "../src/log-clock";
import { logCasesSlices } from "../src/over-time";
import { resourceWaitSlices } from "../src/resource-waits";
import { resourceWorkSlices } from "../src/resource-work";
import { inSlices, wholly } from "../src/slices";
import type { HelperThread } from "../src/table-work";
import { numberList, numbersOf, placeList } from "../src/number-list";
import { orderOf, placed, ranks } from "../src/sorted";
import type { Trace } from "../src/types";

/** The same numbers on every run. */
function drawn(seed: number): (below: number) => number {
  return (below) => { seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff; return Math.floor(seed / 0x80000000 * below); };
}

describe("lists of numbers", () => {
  it("that grow beside each other keep to their own", () => {
    const lists = Array.from({ length: 300 }, () => ({ list: numberList(), places: placeList(), own: [] as number[] })), draw = drawn(3);
    for (let at = 0; at < 120_000; at++) {
      const { list, places, own } = lists[draw(draw(3) ? 300 : 2)];
      list.push(at / 4); places.push(at); own.push(at);
    }
    for (const { list, places, own } of lists) {
      expect(list).toHaveLength(own.length);
      expect([...places.all()]).toEqual(own);
      expect([...list.all()]).toEqual(own.map((at) => at / 4));
    }
  });
  it("are made of another list's items or of places alone", () => {
    expect([...numbersOf(Float64Array, ["a", "bb", ""], (text, place) => text.length + place / 10)]).toEqual([1, 2.1, 0.2]);
    expect([...numbersOf(Int32Array, 4, (_, place) => place * place)]).toEqual([0, 1, 4, 9]);
    expect(numbersOf(Int8Array, new Float64Array([-1, 300]), (value) => value < 0 ? -1 : 1)).toEqual(new Int8Array([-1, 1]));
  });
});

describe("numbers in order", () => {
  const draw = drawn(11);
  const kinds: Record<string, (at: number) => number> = {
    seconds: () => draw(500_000), few: () => draw(4), same: () => 7, rising: (at) => at, falling: (at) => 9_000 - at,
    halves: () => draw(900) / 2, below: () => draw(900) - 450, huge: () => draw(50) * 2 ** 48, endless: (at) => at % 5 ? draw(90) : Infinity,
  };
  it.each(Object.keys(kinds))("are those of a plain sort: %s", (kind) => {
    for (const size of [0, 1, 2, 3, 599, 602, 5_000]) {
      const values = Float64Array.from({ length: size }, (_, at) => kinds[kind](at)), plain = [...values.keys()].sort((a, b) => values[a] === values[b] ? a - b : values[a] - values[b]);
      expect([...orderOf(values)]).toEqual(plain);
      const own = ranks(values), sorted = plain.map((at) => values[at]);
      plain.forEach((at) => { expect(own[at]).toBe((sorted.indexOf(values[at]) + sorted.lastIndexOf(values[at])) / 2); });
      for (const place of [0, size >> 1, size - 1]) if (place >= 0 && place < size) expect(placed(values.slice(), place)).toBe(sorted[place]);
    }
  }, 30_000);
});

/** Orders of three to five steps with a column of each kind. */
function orders(count: number): Trace[] {
  const draw = drawn(5), day = 86_400_000;
  return Array.from({ length: count }, (_, index) => {
    const region = ["North", "South", "", "East"][draw(4)], amount = String(50 + draw(9_000)), tags = ["red", "urgent", "late", "export", "sample"].filter(() => draw(3) === 0).join(", "), due = new Date(Date.UTC(2025, draw(8), 1 + draw(27))).toISOString().slice(0, 10);
    let at = Date.UTC(2025, 0, 1) + index * 3_600_000;
    return { case_id: `C${index}`, attributes: { Channel: ["Web", "Shop"][draw(2)] }, events: Array.from({ length: 3 + draw(3) }, (_, step) => {
      at += (1 + draw(3) + (region === "South" && step === 1 ? 9 : 0)) * day / 2;
      return { activity: step, timestamp: new Date(at).toISOString(), resource: `P${draw(5)}`, attributes: { Region: step === 0 ? null : region, Amount: amount, Tags: tags, Due: due, Team: `T${draw(3)}`, Note: draw(3) ? "" : `n${draw(40)}` } };
    }) } as unknown as Trace;
  });
}

describe("a log's columns", () => {
  const traces = orders(900), entries = attributeBreakdowns(traces);
  const of = (key: string) => entries.find((entry) => entry.key === key)!;
  const own = (trace: Trace, key: string) => new Set(key === "Channel" ? [trace.attributes![key]!] : trace.events.map((event) => event.attributes![key]).filter(Boolean) as string[]);

  it("count each value's cases and events", () => {
    for (const key of ["Region", "Team", "Channel", "Note"]) {
      expect(of(key).values.length).toBeGreaterThan(1);
      for (const row of of(key).values) {
        expect(row.cases).toBe(traces.filter((trace) => own(trace, key).has(row.value)).length);
        if (key !== "Channel") expect(row.events).toBe(traces.reduce((sum, trace) => sum + trace.events.filter((event) => event.attributes![key] === row.value).length, 0));
      }
    }
    expect(of("Tags").list).toBeTruthy();
    expect(of("Tags").values.find(({ value }) => value === "urgent")!.cases).toBe(traces.filter((trace) => [...own(trace, "Tags")].some((text) => text.split(", ").includes("urgent"))).length);
  });

  it("group the cases as their rows do, whichever way they are asked", () => {
    for (const key of ["Region", "Amount", "Tags", "Due", "Team", "Channel", "Note"]) {
      const grouping = columnGrouping(traces, of(key))!;
      const counted = grouping.groups.map(() => 0);
      for (let index = 0; index < traces.length; index++) {
        const there: number[] = [];
        grouping.placesOf!(index, (place) => { there.push(place); });
        expect(grouping.groups.flatMap((group, place) => group.holds(index) ? [place] : [])).toEqual(there.sort((a, b) => a - b));
        for (const place of there) counted[place]++;
      }
      expect(counted).toEqual(grouping.groups.map(({ cases }) => cases));
      if (key !== "Channel") expect(grouping.groups.some(({ id }) => id === "\u0000none")).toBe(traces.some((trace) => own(trace, key).size === 0));
    }
  });

  it("hold a case's last value, or its first where only that is there", () => {
    const columns = wholly(caseColumnSlices([
      { case_id: "a", attributes: { Kind: "x" }, events: [{ activity: 0, attributes: { Kind: "one", Only: "first" } }, { activity: 1, attributes: { Kind: "two", Only: "" } }] },
      { case_id: "b", attributes: null, events: [{ activity: 0, attributes: { Kind: "one" } }] },
    ] as unknown as Trace[]));
    expect([...columns.keys()]).toEqual(["case:Kind", "event:Kind", "event:Only"]);
    const read = (id: string) => Array.from(columns.get(id)!.of, (place) => place === NO_VALUE ? null : columns.get(id)!.values[place]);
    expect(read("case:Kind")).toEqual(["x", null]);
    expect(read("event:Kind")).toEqual(["two", "one"]);
    expect(read("event:Only")).toEqual(["first", null]);
  });

  it("tell where a value's cases wait longer, by the waits of just these cases", () => {
    const [found] = waitStandOuts(traces, entries, ["Order", "Check", "Pack", "Send", "Bill"]);
    expect(found).toMatchObject({ key: "Region", value: "South", step: 1, direction: "before" });
    const waits = (south: boolean) => traces.filter((trace) => own(trace, "Region").size > 0 && own(trace, "Region").has("South") === south).map(({ events }) => (Date.parse(events[1].timestamp!) - Date.parse(events[0].timestamp!)) / 1000).sort((a, b) => a - b);
    const middle = (values: number[]) => (values[(values.length - 1) >> 1] + values[values.length >> 1]) / 2;
    expect(found.cases).toBe(waits(true).length);
    expect(found.median).toBe(middle(waits(true)));
    expect(found.othersMedian).toBe(middle(waits(false)));
  });
});

describe("who did the work and whom the cases wait for", () => {
  afterEach(() => { useFindingHelpers(null, { cores: 1 }); });
  it("are found by a helper thread as the page finds them, also where some of them are systems (round PD)", async () => {
    const names = ["Order", "Check", "Pack", "Send", "Bill"], asked: string[] = [];
    const casesOf = (traces: readonly Trace[]) => wholly(logCasesSlices(traces, names));
    const alone = { work: wholly(resourceWorkSlices(orders(400), names)), waits: wholly(resourceWaitSlices(casesOf(orders(400)), calendarSeconds)), apart: wholly(resourceWaitSlices(casesOf(orders(400)), calendarSeconds, ["p1"], ["p1"])) };
    expect(alone.work.size).toBe(5);
    expect(alone.waits!.of.size).toBe(5);
    useFindingHelpers(() => {
      const thread: HelperThread = { onmessage: null, onerror: null, onmessageerror: null, terminate() {}, postMessage(message) { const copy = structuredClone(message) as HelpAsked; if ("job" in copy) asked.push(copy.job); answers(copy); } };
      const answers = findingAnswers((answer: HelpAnswered) => { const data = structuredClone(answer); setTimeout(() => thread.onmessage?.({ data } as MessageEvent)); }, () => Promise.resolve(orders(400)));
      return thread;
    }, { cores: 4, fewestEvents: 1 });
    const traces = orders(400), wanted = { traces, activities: names };
    helpersFor(traces, { source_id: "s", run_id: "r", trace_count: 400, event_count: 1_600, names }, logClock(traces), new AbortController().signal);
    expect(await inSlices(resourceWorkSlices(traces, names, wanted), undefined, 0)).toEqual(alone.work);
    expect(await inSlices(resourceWaitSlices(casesOf(traces), calendarSeconds, [], [], wanted), undefined, 0)).toEqual(alone.waits);
    expect(asked).toEqual(expect.arrayContaining(["people", "hands"]));
    const before = asked.length;
    expect(await inSlices(resourceWaitSlices(casesOf(traces), calendarSeconds, ["p1"], ["p1"], wanted), undefined, 0)).toEqual(alone.apart);
    expect(asked.slice(before)).toEqual(["hands"]);
  });
});
