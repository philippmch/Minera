// Round PH: which steps ever more cases wait for, counted without putting every time of the log in order first.
import { describe, expect, it } from "vitest";
import { calendarSeconds } from "../src/calendar-seconds";
import { growingWaitSlices, type GrowingWait } from "../src/growing-waits";
import { UTC_CLOCK } from "../src/log-clock";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";

const MINUTE = 60_000, DAY = 1440 * MINUTE, START = Date.UTC(2026, 0, 5), NAMES = ["Ordered", "Checked", "Surveyed", "Closed"];
/** Numbers from 0 to 1 that look drawn, the same each time. */
const draws = (seed: number) => () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };

/** Orders surveyed one after another, `daily` of them a day; from day `more` on 1.6 times as many come. Whole minutes, so that many share one. */
function orders({ seed = 1, days = 160, daily = 20, more = 60 }: { seed?: number; days?: number; daily?: number; more?: number }) {
  const draw = draws(seed), end = START + days * DAY, came: number[] = [], minute = (time: number) => Math.round(time / MINUTE) * MINUTE;
  for (let day = 0; day < days; day++) for (let left = daily * (day < more ? 0.9 : 1.6); left > 0; left--) if (draw() < left) came.push(START + (day + draw()) * DAY);
  let free = 0;
  const traces = came.sort((a, b) => a - b).map((ordered, index) => {
    const checked = ordered + draw() * 60 * MINUTE;
    free = Math.max(free, checked) + (0.8 + 0.4 * draw()) * DAY / daily;
    const times = [ordered, checked, free, free + draw() * DAY].map(minute).filter((time) => time <= end);
    return { case_id: `O-${index}`, attributes: {}, events: times.map((time, activity) => ({ activity, resource: null, timestamp: new Date(time).toISOString(), attributes: {} })) };
  }) as unknown as Trace[];
  return { traces, cases: wholly(logCasesSlices(traces, NAMES)), end };
}
const growing = (cases: ReturnType<typeof orders>["cases"]) => growingWaitSlices(cases, UTC_CLOCK, calendarSeconds, null);

/** How many wait at the end of each part of the course, counted case by case. */
const counted = (traces: Trace[], { step, course: { from, to, counts } }: GrowingWait) => Array.from(counts, (_, place) => {
  const until = place + 1 === counts.length ? to : from + (place + 1) * (to - from) / counts.length;
  return traces.filter(({ events }) => Date.parse(events[step - 1]?.timestamp ?? "") <= until && !(Date.parse(events[step]?.timestamp ?? "") <= until)).length;
});

describe("steps ever more cases wait for (round PH)", () => {
  it("counts who waits at any time as one by one, whatever the seed", () => {
    for (let seed = 1; seed <= 6; seed++) {
      const { traces, cases } = orders({ seed }), found = wholly(growing(cases));
      expect(found.map(({ step }) => NAMES[step])).toEqual(["Surveyed"]);
      const [item] = found, waiting = traces.flatMap(({ events }, index) => events.length === item.step ? [index] : []);
      expect(Array.from(item.course.counts)).toEqual(counted(traces, item));
      expect(Array.from(item.ids)).toEqual(waiting);
      expect(item.waiting[1]).toBe(waiting.length);
      const since = Math.round((item.since - START) / DAY);
      expect(since).toBeGreaterThan(45);
      expect(since).toBeLessThan(80);
    }
  });

  it("says nothing where as many are done as come", () => {
    expect(wholly(growing(orders({ more: 999 }).cases))).toEqual([]);
  });

  it("gives the page its turn while it counts the times of a large log", () => {
    const turns = (daily: number) => { const { cases } = orders({ daily }), slices = growing(cases); let count = 0; while (!slices.next().done) count++; return count; };
    // 4,000 and 100,000 orders or so: the longer lists are gone through in pieces.
    expect(turns(450)).toBeGreaterThan(turns(20) + 5);
  });
});
