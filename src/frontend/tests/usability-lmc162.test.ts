// Round LM-C162: whole cases and single steps that two things together make longer, cases without a value, and weekdays that only a weekend makes slow.
import { describe, expect, it } from "vitest";
import { attributeBreakdownSlices, findingColumns } from "../src/attribute-breakdown";
import { parseBusinessHours, workingSeconds } from "../src/business-hours";
import { calendarSeconds } from "../src/calendar-seconds";
import { saysOutcome } from "../src/case-columns";
import { groupingSlices, NO_VALUE_GROUP, pickGroups } from "../src/case-groups";
import { causeSentence, causeTable, combinedCauseSlices, saysLongerPartOf, withoutLongerParts } from "../src/combined-causes";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { bandWords } from "../src/number-bands";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";
import { weekSentence, weekTimeSlices } from "../src/week-times";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2026, 0, 5), NAMES = ["Registered", "Checked", "Repaired", "Closed"];
/** The same numbers in every run, dealt as by chance. */
const dealer = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
interface Order { hall: string; urgent: string; number: string; who: string }
interface Kind { seed?: number; /** Of every wait. */ slow?: (order: Order) => number; /** Of the repair itself. */ work?: (order: Order) => number; }
function log({ seed = 1, slow = () => 1, work = () => 1 }: Kind): Trace[] {
  const chance = dealer(seed), pick = (list: readonly string[]) => list[Math.floor(chance() * list.length)], some = (hours: number) => (0.4 + chance() + chance()) / 1.4 * hours * HOUR;
  return Array.from({ length: 1500 }, (_, index) => {
    const order: Order = { hall: pick(["North", "South", "West"]), urgent: pick(["Yes", "No"]), number: chance() < 0.15 ? "" : `N${Math.floor(chance() * 1e8)}`, who: pick(["Ann", "Ben", "Cyd"]) }, attributes = { Hall: order.hall, Urgent: order.urgent, ...(order.number ? { "Order number": order.number } : {}) };
    let at = START + chance() * 200 * DAY;
    const events = NAMES.flatMap((_, activity) => {
      const begun = at += activity ? some(12) * slow(order) : 0, resource = activity === 2 ? order.who : "Desk";
      at += some(1) * (activity === 2 ? work(order) : 1);
      return [["start", begun], ["complete", at]].map(([lifecycle, time]) => ({ activity, resource, lifecycle, timestamp: new Date(time as number).toISOString(), attributes: {} }));
    });
    return { case_id: `O-${index}`, attributes, events };
  }) as unknown as Trace[];
}
const columnsOf = (traces: Trace[]) => findingColumns(traces, wholly(attributeBreakdownSlices(traces, {})));
const found = (kind: Kind) => { const traces = log(kind); return wholly(combinedCauseSlices(traces, wholly(logCasesSlices(traces, NAMES)), columnsOf(traces), UTC_CLOCK, calendarSeconds)); };
const said = (kind: Kind) => found(kind).map((item) => plainText(causeSentence(item, NAMES, longDuration)));

describe("what takes longer where two things come together", () => {
  const whole: Kind = { slow: ({ hall, urgent }) => hall === "West" && urgent === "No" ? 1.45 : 1 }, step: Kind = { work: ({ hall, who }) => hall === "West" && who === "Ben" ? 2.5 : 1 };
  it("is told of the whole case where each wait is a little longer", () => {
    expect(said(whole)).toHaveLength(1);
    expect(said(whole)[0]).toMatch(/^Cases with (Hall “West” and Urgent “No”|Urgent “No” and Hall “West”) typically take 2\.\d days; with only (?:one of the two it is 1\.\d days|the first of the two it is 1\.\d days, with only the second 1\.\d days)\.$/);
  });
  it("is told of a step itself, by who does it", () => {
    expect(said(step)).toHaveLength(1);
    expect(said(step)[0]).toMatch(/^“Repaired” typically takes 2\.\d hours in cases with Hall “West” where Ben does it; with only (?:one of the two it is .+|the first of the two it is .+, with only the second .+)\.$/);
  });
  it("is told of the cases without a value", () => {
    expect(said({ slow: ({ number }) => number ? 1 : 1.45 })).toEqual([expect.stringMatching(/^Cases with no Order number typically take 2\.\d days; the others 1\.\d days\.$/)]);
  });
  it("is not told where nothing does it, or either by itself", () => {
    for (let seed = 1; seed < 6; seed++) {
      expect(said({ seed })).toEqual([]);
      expect(said({ seed, slow: ({ hall, urgent }) => (hall === "West" ? 1.5 : 1) * (urgent === "No" ? 1.4 : 1), work: ({ who }) => who === "Ben" ? 2 : 1 })).toEqual([]);
    }
  });
  it("is said once, not of either thing as well", () => {
    const [item] = found(whole), [work] = found(step);
    expect(withoutLongerParts([{ label: "Hall “West”" }, { label: "Hall “North”" }], [item])).toEqual([{ label: "Hall “North”" }]);
    expect(withoutLongerParts([{ label: "Hall “West”" }], [work])).toHaveLength(1);
    expect(saysLongerPartOf(work, { from: null, to: 2 }, { name: "ben" })).toBe(true);
    expect(saysLongerPartOf(work, { from: 1, to: 2 }, { name: "ben" })).toBe(false);
    const rows = [...causeTable([item, work], NAMES, false).rows];
    expect(rows.map((row) => row[1])).toEqual([...Array(3).fill("the whole case"), ...Array(3).fill("Repaired itself")]);
  });
});

describe("the cases without a value", () => {
  const groupings = (traces: Trace[]) => wholly(groupingSlices(traces, wholly(logCasesSlices(traces, NAMES)).table, columnsOf(traces), { measure: calendarSeconds, clock: UTC_CLOCK, duration: longDuration, since: null }));
  it("can be compared with those that have one, though each value is a number of its own", () => {
    const traces = log({}), all = groupings(traces), without = traces.filter(({ attributes }) => !attributes!["Order number"]).length;
    const picked = pickGroups(all, { by: "case:Order number", a: NO_VALUE_GROUP, b: "others", since: null })!;
    expect(picked.a.name).toEqual({ short: "No Order number", words: "cases without Order number" });
    expect(picked.a.cases).toBe(without);
    expect(traces.filter((_, index) => picked.a.holds(index))).toHaveLength(without);
    expect(picked.grouping.groups.map(({ name }) => name.short)).toEqual(["No Order number", "With Order number"]);
  });
  it("are no group where every case has one", () => {
    const traces = log({}).map((trace, index) => ({ ...trace, attributes: { ...trace.attributes, "Order number": `N${index * 7919}` } })) as Trace[];
    expect(groupings(traces).some(({ label }) => label === "Order number")).toBe(false);
  });
});

describe("a wait of some days of the calendar", () => {
  /** Approved in office hours and paid so many hours later, or on the next working day; `tuesday`: two days more of what is approved then. */
  const payments = (seed: number, least: number, more: number, tuesday = 0) => {
    const chance = dealer(seed), some = (hours: number) => -Math.log(1 - chance()) * hours * HOUR;
    const inOffice = (time: number): number => { const at = new Date(time), midnight = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()), free = at.getUTCDay() % 6 === 0; return free || at.getUTCHours() >= 17 ? inOffice(midnight + DAY + 8 * HOUR + chance() * HOUR) : at.getUTCHours() < 8 ? midnight + 8 * HOUR + chance() * HOUR : time; };
    return Array.from({ length: 900 }, (_, index) => {
      const received = inOffice(START + chance() * 200 * DAY), approved = inOffice(received + some(10)), paid = inOffice(approved + least * HOUR + some(more) + (new Date(approved).getUTCDay() === 2 ? tuesday * HOUR : 0));
      return { case_id: `P-${index}`, attributes: {}, events: [received, approved, paid].map((time, activity) => ({ activity, timestamp: new Date(time).toISOString(), attributes: {} })) };
    }) as unknown as Trace[];
  };
  const names = ["Received", "Approved", "Paid"], parsed = parseBusinessHours("Mon-Fri 08:00-17:00");
  if ("error" in parsed) throw new Error(parsed.error);
  const office = workingSeconds(parsed.slots);
  const told = (traces: Trace[], working: boolean) => wholly(weekTimeSlices(wholly(logCasesSlices(traces, names)), UTC_CLOCK, working ? office : calendarSeconds, working)).map((item) => plainText(weekSentence(item, names, longDuration)));
  it("has no slow Mondays because it holds no weekend from there", () => {
    for (let seed = 1; seed < 6; seed++) for (const working of [false, true]) expect(told(payments(seed, 72, 30), working).filter((line) => line.startsWith("From “Approved”"))).toEqual([]);
  });
  it("still has a slow Tuesday where there is one", () => {
    for (const working of [false, true]) expect(told(payments(3, 5, 20, 48), working)[0]).toMatch(/^From “Approved” to “Paid” it typically takes .+ where “Approved” is on a Tuesday, /);
  });
});

it("a range of one number is of that number, and Accepted is what came of a case", () => {
  expect([bandWords("0"), bandWords("1 – 20"), bandWords("under 5")]).toEqual(["of 0", "in 1 – 20", "under 5"]);
  expect(["Accepted", "case:Selected", "Is approved?", "Approved by", "Approved amount", "Selection"].map(saysOutcome)).toEqual([true, true, true, false, false, false]);
});
