// Round PJ: what a big log's "In short" asks of every event is worked out in numbers, once, with the same answers.
import { describe, expect, it } from "vitest";
import { everyGroup, startGrouping, startGroupingSlices } from "../src/case-groups";
import { clockFromRuns, clockText, UTC_CLOCK, type LogClock } from "../src/log-clock";
import { ascending, orderOf } from "../src/sorted";
import { wholly } from "../src/slices";
import { likeOnesSlices } from "../src/work-list";
import { hasMonths, weekUnits } from "../src/week-times";

const draws = (seed: number) => (below: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return Math.floor(seed / 0x80000000 * below); };
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, START = Date.UTC(2025, 2, 3);

describe("times put in order (round PJ)", () => {
  const roll = draws(35), SIZE = 6000;
  const lists: Array<[string, () => number]> = [
    ["to the second", () => START + roll(200 * 86_400) * 1000],
    ["to the millisecond, of a few days", () => START + roll(5 * DAY)],
    ["to the millisecond, of a year", () => START + roll(365) * DAY + roll(DAY)],
    ["before 1970", () => -roll(100 * 365) * DAY - roll(86_400) * 1000],
    ["around 1970", () => (roll(2000) - 1000) * HOUR],
    ["over centuries", () => Date.UTC(1600, 0, 1) + roll(500 * 365) * DAY],
    ["with parts of a millisecond", () => START + roll(1e6) / 8],
    ["not all of them known", () => roll(9) ? START + roll(1e6) * 1000 : NaN],
    ["without an end", () => roll(99) ? START + roll(1e6) * 1000 : Infinity],
    ["too large to be held exactly", () => 2 ** 53 + roll(1e6) * 4],
    ["all the same", () => START],
  ];
  it.each(lists)("%s", (_, time) => {
    const times = Float64Array.from({ length: SIZE }, time), plain = Float64Array.from(times).sort();
    expect(ascending(times)).toEqual(plain);
    const order = orderOf(times);
    expect(Float64Array.from(order, (at) => times[at])).toEqual(plain);
    // Equal times stay in the order they came.
    for (let at = 1; at < SIZE; at++) if (times[order[at]] === times[order[at - 1]]) expect(order[at]).toBeGreaterThan(order[at - 1]);
  });
});

describe("when cases started, told by minutes (round PJ)", () => {
  // Summer time from 30 March 2025, 01:00 UTC on.
  const berlin = clockFromRuns([[Date.UTC(2025, 0, 1), 60], [Date.UTC(2025, 2, 30, 1), 120]]), india = clockFromRuns([[Date.UTC(2025, 0, 1), 330]]);
  const grouped = (first: Float64Array, clock: LogClock, since: string | null = null, byMonth = false) => wholly(startGroupingSlices({ first, last: first, seconds: new Float64Array(first.length) }, clock, since, byMonth))!;
  const spread = (days: number, seed: number) => { const roll = draws(seed); return Float64Array.from({ length: 900 }, () => roll(20) ? START + roll(days * 1440) * MINUTE + roll(MINUTE) : NaN); };

  it.each([["UTC", UTC_CLOCK], ["summer time", berlin], ["half an hour beside", india]])("each case is in one period, by what its clock said (%s)", (_, clock) => {
    for (const days of [0.3, 1, 2, 3, 9, 30, 90, 400, 1500]) for (const byMonth of [false, true]) {
      const first = spread(days, 7 + days), found = grouped(first, clock, null, byMonth), known = Array.from(first, (_, index) => index).filter((index) => !Number.isNaN(first[index]));
      const text = (index: number) => clockText(clock, first[index], "minute").replace(" ", "T");
      const each = everyGroup(found), wholes = found.groups.filter((group) => group.whole);
      for (const groups of [each, wholes]) {
        if (!groups.length) continue;
        for (let index = 0; index < first.length; index++) {
          const own = groups.filter((group) => group.holds(index));
          expect(own).toHaveLength(Number.isNaN(first[index]) ? 0 : 1);
          // The latest period that begins before it.
          if (own.length) expect(own[0]).toBe(groups.filter((group) => group.from! <= text(index)).at(-1));
        }
        for (const group of groups) expect(known.filter((index) => group.holds(index))).toHaveLength(group.cases!);
      }
      const [since, before] = found.groups;
      expect(known.filter((index) => since.holds(index))).toEqual(known.filter((index) => text(index) >= since.from!));
      expect(known.filter((index) => before.holds(index))).toEqual(known.filter((index) => text(index) < since.from!));
      expect([since.cases, since.cases! + before.cases!]).toEqual([known.filter((index) => since.holds(index)).length, known.length]);
    }
  });

  it("parts the cases at a moment that was picked, on the day the clocks change as well", () => {
    const first = spread(60, 3), text = (index: number) => clockText(berlin, first[index], "minute").replace(" ", "T");
    for (const since of ["2025-03-30", "2025-03-30T03:00", "2025-04-02T12:30", "2025-03-03T14:20"]) {
      const [from, before] = grouped(first, berlin, since).groups;
      expect(from.from).toBe(since);
      for (let index = 0; index < first.length; index++) expect([from.holds(index), before.holds(index)]).toEqual(Number.isNaN(first[index]) ? [false, false] : [text(index) >= since, text(index) < since]);
    }
  });

  it("says nothing of cases that all start at once, or never", () => {
    const at = (first: Float64Array) => startGrouping({ first, last: first, seconds: new Float64Array(first.length) }, UTC_CLOCK, null);
    expect(at(new Float64Array(50).fill(START))).toBeNull();
    expect(at(new Float64Array(50).fill(NaN))).toBeNull();
  });
});

describe("what is kept of a log's times (round PJ)", () => {
  it("goes by the log and its clock, not by who asked first", () => {
    const hourly = Float64Array.from({ length: 5000 }, (_, at) => START + at * HOUR), dates = Float64Array.from({ length: 400 }, (_, at) => START + at * DAY);
    expect(weekUnits({ ends: hourly }, UTC_CLOCK)).toContain("hour");
    expect(weekUnits({ ends: dates }, UTC_CLOCK)).not.toContain("hour");
    // Midnight somewhere else is an hour here.
    expect(weekUnits({ ends: dates }, clockFromRuns([[START, 60]]))).toContain("hour");
    expect(weekUnits({ ends: dates }, UTC_CLOCK)).not.toContain("hour");
    expect([hasMonths({ ends: hourly }), hasMonths({ ends: hourly.subarray(0, 500) }), hasMonths({ ends: hourly })]).toEqual([true, false, true]);
  });
});

describe("what cases of the same kind came to (round PJ)", () => {
  it("is counted by the value that says most, outcomes in the order they came", () => {
    const roll = draws(11), size = 900, of = Int32Array.from({ length: size }, () => roll(3)), noise = Int32Array.from({ length: size }, () => roll(4));
    const cases = Array.from({ length: 1200 }, () => roll(size)), outcomes = cases.map((index) => roll(5) ? 70 + of[index] * 10 : 5 + roll(3));
    const column = (label: string, of: Int32Array, values: string[]) => [label, { label, values, of }] as const;
    const table = { columns: new Map([column("Noise", noise, ["a", "b", "c", "d"]), column("Kind", of, ["x", "y", "z"])]), people: null, amounts: { columns: [] } } as unknown as Parameters<typeof likeOnesSlices>[0];
    const like = wholly(likeOnesSlices(table, cases, outcomes));
    for (let index = 0; index < size; index++) {
      const wanted = new Map<number, number>();
      cases.forEach((own, at) => { if (of[own] === of[index]) wanted.set(outcomes[at], (wanted.get(outcomes[at]) ?? 0) + 1); });
      expect([...like(index)]).toEqual([...wanted]);
    }
  });
});
