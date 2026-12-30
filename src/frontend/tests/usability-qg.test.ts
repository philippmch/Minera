// Round QG: a slow machine that one line tells of all its steps leaves the waits by step to the others, and what is asked about cases that stand still is answered from what was gathered.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, waitStandOuts, waitWords } from "../src/attribute-breakdown";
import { casesOfLogSlices } from "../src/flat-cases";
import { longerWaitSlices, ownValueSlices } from "../src/log-findings";
import { isOwnLonger, type OwnStandOut } from "../src/own-standouts";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";
import { stillUsualSlices } from "../src/usual-waits";

const dealer = (seed: number) => () => { seed += 0x6D2B79F5; let t = Math.imul(seed ^ seed >>> 15, seed | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const DAY = 86_400_000, B = Date.UTC(2024, 0, 1), NAMES = ["Received", "Checked", "Picked", "Shipped", "Closed", "Paid"], WAIT = [1, 6, 5, 12, 4, 8];
/** After a step with machine M1 the next one takes `slow` times as long; the cases by mail are picked late, those of high priority shipped late. */
const made = (seed: number, slow: number): Trace[] => {
  const next = dealer(seed * 7919);
  return Array.from({ length: 3000 }, (_, index) => {
    const channel = ["mail", "web", "phone", "shop"][Math.floor(next() * 4)], priority = ["High", "Normal", "Low"][Math.floor(next() * 3)];
    let time = B + next() * 365 * DAY, before = "";
    const events = NAMES.map((_, step) => {
      const Machine = `M${Math.floor(next() * 8)}`;
      if (step) time += -Math.log(1 - next()) * WAIT[step] * DAY * (before === "M1" ? slow : 1) * (step === 2 && channel === "mail" || step === 3 && priority === "High" ? 2 : 1);
      before = Machine;
      return { activity: step, timestamp: new Date(time).toISOString(), resource: "", attributes: { Machine } };
    });
    return { case_id: `c${index}`, attributes: { Channel: channel, Priority: priority }, events };
  }) as unknown as Trace[];
};
const askedOf = (traces: Trace[]) => ({ traces, activities: NAMES, breakdowns: attributeBreakdowns(traces) });

describe("round QG: the waits by step beside a slow machine", () => {
  it("do not name it again, and keep the others", () => {
    for (const seed of [1, 2, 3, 4]) {
      const asked = askedOf(made(seed, 2.5)), alone = waitStandOuts(asked.traces, asked.breakdowns, NAMES);
      expect(wholly(ownValueSlices(asked)).map(({ label }) => label), String(seed)).toEqual(["Machine “M1”"]);
      expect(alone.some(({ key, value }) => key === "Machine" && value === "M1"), String(seed)).toBe(true);
      const told = wholly(longerWaitSlices(asked));
      expect(told.filter(({ key, median, othersMedian }) => key === "Machine" && median > othersMedian), String(seed)).toEqual([]);
      const words = told.map((item) => `${item.label} ${waitWords(item, NAMES)}`);
      expect(words, String(seed)).toContain("Channel “mail” from “Checked” to “Picked”");
      expect(words, String(seed)).toContain("Priority “High” from “Picked” to “Shipped”");
    }
  });
  it("are what they were where no machine is slow", () => {
    const asked = askedOf(made(5, 1));
    expect(wholly(longerWaitSlices(asked))).toEqual(waitStandOuts(asked.traces, asked.breakdowns, NAMES));
  });
  it("leave out only what waits longer, of that very value", () => {
    const own = [{ key: "Machine", value: "M1", found: { mean: 5, others: 2, times: 90 } }] as unknown as OwnStandOut[], wait = { key: "Machine", value: "M1", median: 9, othersMedian: 4 };
    expect(isOwnLonger(wait, own)).toBe(true);
    expect(isOwnLonger({ ...wait, median: 3 }, own)).toBe(false);
    expect(isOwnLonger({ ...wait, value: "M2" }, own)).toBe(false);
    expect(isOwnLonger({ ...wait, key: "Room" }, own)).toBe(false);
    // One at whose steps it goes quicker explains no longer wait.
    expect(isOwnLonger(wait, [{ ...own[0], found: { ...own[0].found, mean: 1 } }])).toBe(false);
  });
});

describe("round QG: cases that stand still", () => {
  const HOUR = 3_600_000, names = ["Receive", "Check", "Ship"];
  const orders = Array.from({ length: 900 }, (_, i) => {
    const slow = i % 4 === 0, hours = [0, 2 + i % 5, (slow ? 60 : 9) + i % 7];
    let at = B + i * 7 * HOUR;
    return { case_id: `O-${i}`, attributes: { carrier: slow ? "Snail" : "Kite" }, events: (i > 880 || i % 23 === 0 ? [0, 1] : [0, 1, 2]).map((activity) => ({ activity, timestamp: new Date(at += hours[activity] * HOUR).toISOString(), resource: "", attributes: {} })) };
  }) as unknown as Trace[];
  const tableOf = () => wholly(casesOfLogSlices(orders.map((trace) => ({ ...trace })), names));
  const waiting = (hours: number) => [880, 884, 887, 888, 891].map((index) => ({ index, step: 1, waited: hours * HOUR }));

  it("are answered for how long they wait, not as they were before", () => {
    const table = tableOf(), asked = (hours: number) => { const stalled = new Set<number>(), still = wholly(stillUsualSlices(table, waiting(hours), stalled)); return { still: [...still].sort(), stalled: [...stalled].sort() }; };
    const fresh = (hours: number) => { const stalled = new Set<number>(), still = wholly(stillUsualSlices(tableOf(), waiting(hours), stalled)); return { still: [...still].sort(), stalled: [...stalled].sort() }; };
    const short = asked(40);
    // The Snail's three as others of its kind do, the other two as cases there were never given up so soon.
    expect(short).toEqual({ still: [880, 884, 887, 888, 891], stalled: [887, 891] });
    for (const hours of [40, 5000, 40, 62]) expect(asked(hours), String(hours)).toEqual(fresh(hours));
    expect(asked(5000)).not.toEqual(short);
  });
  it("gives each who asks an answer of their own", () => {
    const table = tableOf(), first = wholly(stillUsualSlices(table, waiting(40)));
    first.clear();
    expect(wholly(stillUsualSlices(table, waiting(40))).size).toBe(5);
  });
});
