// Round PD: a helper thread finds which cases still run or stopped early, which the page did itself while one had nothing to do, and for whom the cases wait also where some are systems.
import { afterEach, describe, expect, it } from "vitest";
import { calendarSeconds } from "../src/calendar-seconds";
import { laterPartSlices, runningCaseSlices } from "../src/case-target";
import { markEnd, resetEndMarks, unmarkEnd } from "../src/end-marks";
import { askAhead, helpersFor, useFindingHelpers, type FindingJob, type HelpAnswered, type HelpAsked } from "../src/finding-help";
import { findingAnswers } from "../src/finding-jobs";
import { casesOfLogSlices } from "../src/flat-cases";
import { logClock } from "../src/log-clock";
import { caseEndingSlices } from "../src/open-cases";
import { expected, inSlices, onceThere, sharedSlices, wholly } from "../src/slices";
import { whoElse } from "../src/system-work";
import type { HelperThread } from "../src/table-work";
import type { Trace } from "../src/types";
import { stillUsualSlices, usualWait } from "../src/usual-waits";

const NAMES = ["Receive", "Check", "Ship", "Return"], START = Date.UTC(2025, 2, 3, 8), HOUR = 3_600_000;
/** Orders of one carrier wait far longer to be shipped; some stopped after the check, the last ones are still on their way. */
const orders = (count = 900): Trace[] => Array.from({ length: count }, (_, i) => {
  const slow = i % 4 === 0, stops = i > count - 8 || i % 23 === 0, steps = [0, 1, ...(stops ? [] : [2])], hours = [0, 2 + i % 5, (slow ? 60 : 9) + i % 7];
  let at = START + i * 7 * HOUR;
  return { case_id: `O-${i}`, attributes: { carrier: slow ? "Snail" : ["Kite", "Swift", "Arrow"][i % 3] }, events: steps.map((activity) => ({ activity, timestamp: new Date(at += hours[activity] * HOUR).toISOString(), resource: ["ana", "ben", "cem"][(i + activity) % 3], attributes: {} })) };
}) as unknown as Trace[];
const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

describe("what another thread is at (round PD)", () => {
  it("is waited for, and taken from there", async () => {
    const shared = sharedSlices<string>(), log = {}, made: string[] = [], make = () => onceThere(log, function* (): Generator<void, string> { made.push("here"); return "here"; });
    const there = expected(log), asked = inSlices(shared(log, [1], make), undefined, 0);
    await pause(20);
    expect(made).toEqual([]);
    shared.tell(log, [1], "there");
    there();
    expect(await asked).toBe("there");
    expect(wholly(shared(log, [1], make))).toBe("there");
  });

  it("is worked out here where nothing comes, or where it is needed now", async () => {
    const log = {}, make = () => onceThere(log, function* (): Generator<void, string> { return "here"; });
    const over = expected(log), asked = inSlices(make(), undefined, 0);
    expect(wholly(make())).toBe("here");
    over();
    expect(await asked).toBe("here");
    expect(wholly(onceThere({}, function* (): Generator<void, string> { return "at once"; }))).toBe("at once");
  });

  it("is waited for anew where another one is expected meanwhile", async () => {
    const log = {}, first = expected(log), asked = inSlices(onceThere(log, function* (): Generator<void, string> { return "here"; }), undefined, 0);
    let done = false;
    void asked.then(() => { done = true; });
    const second = expected(log);
    first();
    await pause(20);
    expect(done).toBe(false);
    second();
    expect(await asked).toBe("here");
  });
});

describe("the cases' ends by a helper thread (round PD)", () => {
  afterEach(() => { useFindingHelpers(null, { cores: 1 }); });
  const helpers = (asked: FindingJob[], breaks = false) => useFindingHelpers(() => {
    const thread: HelperThread = { onmessage: null, onerror: null, onmessageerror: null, terminate() {}, postMessage(message) {
      const copy = structuredClone(message) as HelpAsked;
      if ("job" in copy) asked.push(copy.job);
      if (breaks && "job" in copy) thread.onerror?.({ preventDefault() {}, message: "broke" } as ErrorEvent); else answers(copy);
    } };
    const answers = findingAnswers((answer: HelpAnswered) => { const data = structuredClone(answer); setTimeout(() => thread.onmessage?.({ data } as MessageEvent)); }, () => Promise.resolve(orders()));
    return thread;
  }, { cores: 4, fewestEvents: 1 });
  const opened = () => { const traces = orders(); helpersFor(traces, { source_id: "s", run_id: "r", trace_count: traces.length, event_count: 2_600, names: NAMES }, logClock(traces), new AbortController().signal); return traces; };
  const endsOf = async (traces: Trace[]) => {
    const table = await inSlices(casesOfLogSlices(traces, NAMES), undefined, 0), end = Math.max(...table.ends);
    return { running: await inSlices(runningCaseSlices(table, end), undefined, 0), later: await inSlices(laterPartSlices(table, end), undefined, 0), endings: await inSlices(caseEndingSlices(traces, NAMES, null), undefined, 0) };
  };

  it("are what the page finds, and found once", async () => {
    const alone = await endsOf(orders()), asked: FindingJob[] = [];
    expect(alone.running.some((state) => state > 0)).toBe(true);
    helpers(asked);
    const traces = opened(), shown = endsOf(traces);
    askAhead({ traces, activities: NAMES, measure: calendarSeconds });
    expect(await shown).toEqual(alone);
    expect(asked.filter((job) => job === "ends")).toHaveLength(1);
  });

  it("are found by the page where no view asks the helpers, or where they break", async () => {
    const alone = await endsOf(orders()), asked: FindingJob[] = [];
    helpers(asked);
    expect(await endsOf(opened())).toEqual(alone);
    expect(asked).not.toContain("ends");
    helpers(asked, true);
    const traces = opened(), shown = endsOf(traces);
    askAhead({ traces, activities: NAMES, measure: calendarSeconds });
    expect(await shown).toEqual(alone);
  });
});

describe("a step marked as an end while a helper is at the cases' ends (round PD)", () => {
  afterEach(() => { useFindingHelpers(null, { cores: 1 }); resetEndMarks(); });
  it("counts at once", async () => {
    const endsOf = async (traces: Trace[]) => (await inSlices(caseEndingSlices(traces, NAMES, null), undefined, 0));
    const unmarked = await endsOf(orders());
    markEnd("Check");
    const marked = await endsOf(orders());
    unmarkEnd("Check");
    expect(marked).not.toEqual(unmarked);
    // This thread and the helper's share what is marked here: it takes nothing more once it has answered.
    let release = () => {}, released = false;
    const held = new Promise<void>((resolve) => { release = resolve; });
    useFindingHelpers(() => {
      const thread: HelperThread = { onmessage: null, onerror: null, onmessageerror: null, terminate() {}, postMessage(message) { if (!released) answers(structuredClone(message) as HelpAsked); } };
      const answers = findingAnswers((answer: HelpAnswered) => { const data = structuredClone(answer); void held.then(() => thread.onmessage?.({ data } as MessageEvent)); }, () => Promise.resolve(orders()));
      return thread;
    }, { cores: 4, fewestEvents: 1 });
    const traces = orders();
    helpersFor(traces, { source_id: "s", run_id: "r", trace_count: traces.length, event_count: 2_600, names: NAMES }, logClock(traces), new AbortController().signal);
    askAhead({ traces, activities: NAMES, measure: calendarSeconds });
    await pause(20);
    markEnd("Check");
    const shown = endsOf(traces);
    await pause(20);
    released = true;
    release();
    expect(await shown).toEqual(marked);
  });
});

describe("who is no member of the staff (round PD)", () => {
  it("is told a helper by name, and not at all where all are staff", () => {
    expect(whoElse(["Ana", "Ben"], {})).toBeNull();
    const found = whoElse(["Ana", "System", "Ben"], {});
    expect(found?.systems).toHaveLength(1);
    expect(found?.apart).toEqual(found?.systems);
  });
});

describe("how long cases of a kind usually wait (round PD)", () => {
  it("is the same asked at once, one by one, and again", () => {
    const table = wholly(casesOfLogSlices(orders(), NAMES)), cases = Array.from({ length: 900 }, (_, index) => index).filter((index) => index % 23 === 0);
    const stopped = cases.map((index) => ({ index, step: 1, waited: (20 + index % 60) * HOUR }));
    const all = wholly(stillUsualSlices(table, stopped));
    // Snail's cases usually wait up to 66 hours for the shipping, the others no longer than the rest.
    const snails = Array.from({ length: 900 }, (_, i) => i).filter((i) => i % 4 === 0 && i % 23 && i <= 892).map((i) => (60 + i % 7) * HOUR), usual = usualWait(snails);
    for (const { index, waited } of stopped) if (index % 4 === 0) expect(all.has(index)).toBe(waited <= usual);
    expect(all.size).toBeGreaterThan(0);
    const again = wholly(casesOfLogSlices(orders(), NAMES)), ofSnail = stopped.filter(({ index }) => index % 4 === 0), single = new Set(ofSnail.flatMap((item) => [...wholly(stillUsualSlices(again, [item]))]));
    // Round LM-C281: of the others it counts how many have stopped there, which one by one is not known.
    expect(single).toEqual(new Set([...all].filter((index) => index % 4 === 0)));
    expect(wholly(stillUsualSlices(table, stopped))).toEqual(all);
  });
});
