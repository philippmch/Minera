// Round NQ: a log of more than two million events has a helper thread too, which is given its case table and nothing else; and
// long lists are sorted in space that is kept.
import { afterEach, describe, expect, it, vi } from "vitest";
import { calendarSeconds } from "../src/calendar-seconds";
import { amountPicks, picksGiven } from "../src/case-amounts";
import { askAhead, helped, helpersDone, helpersFor, useFindingHelpers, type HelpAnswered, type HelpAsked, type HelpedLog, type SentCases } from "../src/finding-help";
import { findingAnswers } from "../src/finding-jobs";
import { growingWaitSlices } from "../src/growing-waits";
import { lateOutcomeSlices } from "../src/late-outcomes";
import { logClock } from "../src/log-clock";
import { casePeriodSlices } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { queueWaitSlices } from "../src/queue-waits";
import { resourceWaitSlices } from "../src/resource-waits";
import { inSlices, wholly, type Slices } from "../src/slices";
import { ascending, orderOf, ranks, shareRanks } from "../src/sorted";
import type { HelperThread } from "../src/table-work";
import type { Trace } from "../src/types";
import { weekTimeSlices } from "../src/week-times";

const NAMES = ["Order", "Check", "Ship"];
const HOUR = 3_600_000, DAY = 24 * HOUR;
/** A shop whose orders of a Friday wait for the check until Monday, and whose Kim has far more waiting than the others. */
const cases = (count: number): Trace[] => Array.from({ length: count }, (_, index) => {
  const start = Date.UTC(2025, 0, 6) + (index % 200) * DAY + (index * 7 % 60) * 60_000 + 9 * HOUR, friday = new Date(start).getUTCDay() === 5, kim = index % 4 === 0;
  const checked = start + (friday ? 3 * DAY : 2 * HOUR) + (kim ? 20 * HOUR : 0) + (index % 11) * 60_000;
  const event = (activity: number, time: number, who: string) => ({ activity, timestamp: new Date(time).toISOString().slice(0, 19) + "Z", resource: who, attributes: { "org:resource": who, Amount: `${100 + index % 90}.5` } });
  return { case_id: `C${index}`, events: [event(0, start, "Ann"), event(1, checked, kim ? "Kim" : `Bo ${index % 3}`), ...(index % 13 ? [event(2, checked + 3 * HOUR + index % 7 * 60_000, "Cy")] : [])] };
});

interface Made { sent: HelpAsked[]; over: boolean; }
let threads: Made[] = [], reads = 0;
const helper = () => {
  const own: Made = { sent: [], over: false };
  threads.push(own);
  const thread: HelperThread = { onmessage: null, onerror: null, onmessageerror: null, terminate() { own.over = true; }, postMessage(message) { const copy = structuredClone(message) as HelpAsked; own.sent.push(copy); answers(copy); } };
  const answers = findingAnswers((answer: HelpAnswered) => { setTimeout(() => { if (!own.over) thread.onmessage?.({ data: structuredClone(answer) } as MessageEvent); }); }, () => { reads++; return new Promise(() => undefined); });
  return thread;
};
const asked = ({ sent }: Made) => sent.flatMap((message) => "ask" in message ? [message.job] : []);
const big = (traces: readonly Trace[], events = 2_000_001) => {
  const log: HelpedLog = { source_id: "1", run_id: "r", trace_count: traces.length, event_count: events, names: NAMES }, stop = new AbortController();
  useFindingHelpers(helper, { cores: 4, fewestEvents: 1 });
  helpersFor(traces, log, logClock(traces), stop.signal);
  return stop;
};

afterEach(() => { useFindingHelpers(null, { cores: 1 }); threads = []; reads = 0; picksGiven([]); vi.restoreAllMocks(); });

describe("the helper thread of a very large log", () => {
  it("is started once there is a case table, and is given that and no log", async () => {
    const traces = cases(60), stop = big(traces), wanted = { traces, activities: NAMES, measure: calendarSeconds };
    expect(threads).toHaveLength(0);
    // Round NR: they are to come, and waited for.
    expect(helpersDone()).not.toBeNull();
    // Whoever has no table starts none, and does the work itself.
    expect(askAhead(wanted)).toBe(false);
    expect(threads).toHaveLength(0);
    const table = wholly(logCasesSlices(traces, NAMES));
    expect(askAhead({ ...wanted, cases: table })).toBe(true);
    await Promise.resolve();
    expect(threads).toHaveLength(2);
    expect(threads.some(({ sent }) => sent.some((message) => "log" in message))).toBe(false);
    const given = threads[0].sent.flatMap((message) => "table" in message ? [message.table as SentCases] : []);
    expect(given).toHaveLength(1);
    expect(given[0].count).toBe(60);
    expect(given[0].table).not.toHaveProperty("ids");
    expect(given[0].table.steps).toEqual(table.table.steps);
    stop.abort();
    expect(threads[0].over).toBe(true);
  });

  it("finds what the page finds, each only once", async () => {
    const traces = cases(2_400), clock = logClock(traces), alone = cases(2_400), measure = calendarSeconds;
    big(traces);
    const table = wholly(logCasesSlices(traces, NAMES)), own = wholly(logCasesSlices(alone, NAMES)), wanted = { traces, activities: NAMES, measure, cases: table };
    expect(askAhead(wanted)).toBe(true);
    const mine = vi.fn(function* (): Slices<never> { throw new Error("the page does it itself"); });
    const week = await inSlices(weekTimeSlices(table, clock, measure, false, wanted));
    const queues = await inSlices(helped("queues", wanted, mine)), growing = await inSlices(helped("growing", wanted, mine));
    const late = await inSlices(helped("late", wanted, mine)), hands = await inSlices(helped("hands", wanted, mine));
    expect(threads.flatMap(asked).sort()).toEqual(["growing", "hands", "late", "queues", "week"]);
    expect(mine).not.toHaveBeenCalled();
    expect(week).toEqual(wholly(weekTimeSlices(own, clock, measure, false)));
    expect(week.length).toBeGreaterThan(0);
    expect(queues).toEqual(wholly(queueWaitSlices(own, clock, measure, null)));
    expect(growing).toEqual(wholly(growingWaitSlices(own, clock, measure, null)));
    expect(late).toEqual(wholly((function* () { return yield* lateOutcomeSlices(own, yield* casePeriodSlices(own.table, clock, measure, own.later), measure, null); })()));
    expect(hands).toEqual(wholly(resourceWaitSlices(own, measure)));
    expect(reads).toBe(0);
    // What needs the log itself is the page's own work.
    expect(await inSlices(helped("steps", wanted, function* () { return "mine"; }))).toBe("mine");
  });

  it("reads the cases themselves up to two million events, as before", () => {
    const traces = cases(20);
    useFindingHelpers(helper, { cores: 4, fewestEvents: 1 });
    helpersFor(traces, { source_id: "1", run_id: "r", trace_count: 20, event_count: 2_000_000, names: NAMES }, logClock(traces), new AbortController().signal);
    expect(threads).toHaveLength(1);
    expect(threads[0].sent[0]).toHaveProperty("log");
  });
});

describe("the amount picked on the page", () => {
  it("is the one a helper goes by", () => {
    const picks = [{ ids: ["case:Amount"], how: "last" as const }];
    picksGiven(picks);
    expect(amountPicks()).toBe(picks);
    picksGiven([{ ids: ["case:Amount"], how: "last" }]);
    expect(amountPicks()).toBe(picks);
  });
});

describe("long lists in order", () => {
  it("are sorted right in the space of the lists before them", () => {
    let seed = 7;
    const next = () => (seed = (seed * 48_271) % 2_147_483_647);
    for (const size of [3_000, 200_000, 5_000, 300_000, 140_000]) {
      const values = Float64Array.from({ length: size }, () => next() % 50_000), sorted = Float64Array.from(values).sort();
      expect(ascending(values)).toEqual(sorted);
      const order = orderOf(values);
      expect(order.every((place, at) => values[place] === sorted[at] && (!at || values[order[at - 1]] < values[place] || order[at - 1] < place))).toBe(true);
      const places = ranks(values), shares = shareRanks(values);
      expect(shares.every((share, at) => share === (places[at] + 0.5) / size)).toBe(true);
    }
  });
});
