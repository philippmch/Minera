// Round QB: what is told of logs in which nothing has to do with anything, exports of a period, and the objects still at a value.
import { afterEach, describe, expect, it, vi } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { sharesApart } from "../src/compare";
import { logChangeSlices, shareChanges } from "../src/log-changes";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { newStepSlices } from "../src/new-steps";
import { ocelLogOfValue, requestOcelValueHistory, requestOcelValueReasons } from "../src/ocel-values";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { shareChangeSentence } from "../src/share-changes";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";
import { underWaySlices } from "../src/under-way";
import { valueChangeSentence } from "../src/value-changes";

const dealer = (seed: number) => () => { seed += 0x6D2B79F5; let t = Math.imul(seed ^ seed >>> 15, seed | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const DAY = 86_400_000, B = Date.UTC(2024, 0, 1), NAMES = ["Received", "Checked", "Picked", "Shipped", "Closed"];
type Kept = "all" | "window" | "closed";

/** Orders of `days` days whose five steps are about `wait` days apart; `keep`: the events of the time from day 150 on alone, or the cases closed since then; `slower`: from day 260 on every wait is so many times as long. */
const orders = (seed: number, { cases = 4000, days = 365, wait = 9, keep = "all" as Kept, until = Infinity, slower = 1 }) => {
  const next = dealer(seed * 7919), from = B + 150 * DAY;
  return Array.from({ length: cases }, (_, index) => {
    let time = B + next() * days * DAY;
    const late = time > B + 260 * DAY, attributes = { shop: `S${Math.floor(next() * 12)}` };
    const events = NAMES.map((_, activity) => ({ activity, timestamp: new Date(time += activity ? -Math.log(1 - next()) * wait * DAY * (late ? slower : 1) : 0).toISOString() }));
    return { case_id: `c${index}`, attributes, events };
  }).map((item) => ({ ...item, events: item.events.filter(({ timestamp }) => { const at = Date.parse(timestamp); return at < B + until * DAY && (keep !== "window" || at >= from); }) }))
    .filter(({ events }) => events.length && (keep !== "closed" || events.length === NAMES.length && Date.parse(events[4].timestamp) >= from)) as unknown as Trace[];
};
const changesOf = (traces: Trace[]) => {
  const cases = wholly(logCasesSlices(traces, NAMES)), periods = wholly(periodOverviewSlices(cases, UTC_CLOCK, calendarSeconds));
  const changes = wholly(logChangeSlices(traces, cases, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], null, periods));
  return { cases, periods, change: periods?.change ?? null, told: [...changes.parts.map(({ group }) => group.name.words), ...shareChanges(changes).map((item) => plainText(shareChangeSentence(item, NAMES, longDuration))), ...changes.times.map((item) => plainText(valueChangeSentence(item, NAMES, longDuration)))] };
};

describe("round QB: an export of a period", () => {
  it("holds the later steps only of the cases under way when it begins: nothing has changed since", () => {
    for (const seed of [1, 2, 3]) {
      const traces = orders(seed, { keep: "window", until: 365 }), { cases, periods, change, told } = changesOf(traces);
      expect(change).toBeNull();
      expect(told).toEqual([]);
      const underWay = wholly(underWaySlices(cases.table))!;
      expect(underWay.cases.length).toBeGreaterThan(200);
      expect(underWay.halfway.length).toBeGreaterThanOrEqual(underWay.cases.length);
      for (const index of underWay.halfway) expect(traces[index].events[0].activity).not.toBe(0);
      expect(periods!.rows[0]).toMatchObject({ unfinished: true, early: true, halfway: true });
      expect(periods!.rows.filter((row) => row.halfway).length).toBeLessThan(4);
    }
  });
  it("tells still what did change in it", () => {
    const { change } = changesOf(orders(4, { keep: "window", slower: 2 }));
    expect(change).not.toBeNull();
    expect(new Date(change!.from).getUTCMonth()).toBeGreaterThanOrEqual(7);
  });
  it("is none where cases start halfway at any time, or all with the first step", () => {
    expect(wholly(underWaySlices(changesOf(orders(5, {})).cases.table))).toBeNull();
    const some = orders(6, {}).map((trace, index) => index % 5 ? trace : { ...trace, events: trace.events.slice(1) }) as Trace[];
    expect(wholly(underWaySlices(wholly(logCasesSlices(some, NAMES)).table))).toBeNull();
  });
  it("of the cases closed in it holds none that ended before: the last step is not new", () => {
    const of = (traces: Trace[]) => wholly(newStepSlices(wholly(logCasesSlices(traces, NAMES)))).map(({ step }) => NAMES[step]);
    expect(of(orders(7, { keep: "closed" }))).toEqual([]);
    // Where cases were over without it before, it is.
    const since = B + 180 * DAY, added = orders(8, {}).map((trace) => ({ ...trace, events: trace.events.filter(({ activity, timestamp }) => activity !== 4 || Date.parse(timestamp!) >= since) })) as Trace[];
    expect(of(added)).toEqual(["Closed"]);
  });
});

describe("round QB: waits by when they began", () => {
  it("do not grow because only the old cases are left when no new ones come", () => {
    // Cases of three months, followed until all are over: whatever begins at the end is of cases that were slow before.
    const slowOnes = (seed: number) => {
      const next = dealer(seed);
      return Array.from({ length: 6000 }, (_, index) => {
        let time = B + next() * 90 * DAY;
        const own = Math.exp(Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(6.2832 * next()));
        return { case_id: `c${index}`, attributes: {}, events: NAMES.map((_, activity) => ({ activity, timestamp: new Date(time += activity ? -Math.log(1 - next()) * 5 * own * DAY : 0).toISOString() })) };
      }) as unknown as Trace[];
    };
    // Before: “Since Apr 2024 cases typically spend 7.9 days between “Shipped” and “Closed”, 2.4 days before.”
    for (const seed of [11, 12, 13]) expect(changesOf(slowOnes(seed)).told).toEqual([]);
  }, 20_000);
});

describe("round QB: shares of small groups", () => {
  it("are apart only beyond what luck does to so few", () => {
    // 25 of 32 beside 96%: seven of 32 without it are too many by a normal curve, but not by counting.
    expect(sharesApart(25, 32, 9600, 10_000, 4)).toBe(false);
    expect(sharesApart(16, 32, 9600, 10_000, 4)).toBe(true);
    expect(sharesApart(270, 320, 9600, 10_000, 4)).toBe(true);
  });
});

describe("round QB: a log of objects still at a value", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("is asked for with the steps that end them in the log it was taken from, and that log's end", async () => {
    const asked: URLSearchParams[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      asked.push(new URL(String(url), "http://localhost").searchParams);
      const body = String(url).includes("/filter") ? { objectTypes: [], eventTypes: [], objects: [], events: [] }
        : String(url).includes("reasons") ? { family: "OCEL_VALUE_REASONS" } : { family: "OCEL_VALUE_HISTORY", object_type: "repair", ended_by: asked.length === 1 ? ["Close"] : [], end_ms: asked.length === 1 ? 5000 : 5001 };
      return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
    }));
    const file = new File(["{}"], "repairs.json"), whole = (of: URLSearchParams) => [of.get("ended_by_json"), of.get("until_ms")];
    await requestOcelValueHistory(file, "repair", "status");
    const stuck = await ocelLogOfValue(file, "repair", "status", "waiting");
    await requestOcelValueHistory(stuck, "repair", "status");
    await requestOcelValueReasons(stuck, "repair", "status");
    // Taken from that one again: the first log says it still.
    await requestOcelValueHistory(await ocelLogOfValue(stuck, "repair", "status", "waiting"), "repair", "status");
    await requestOcelValueHistory(stuck, "workshop", "city");
    expect(asked.map(whole)).toEqual([[null, null], [null, null], ['["Close"]', "5000"], ['["Close"]', "5000"], [null, null], ['["Close"]', "5000"], [null, null]]);
  });
});
