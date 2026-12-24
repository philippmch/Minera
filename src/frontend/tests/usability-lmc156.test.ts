// Round LM-C156: what waits longer at the turn of the month, steps done on a few weekdays only, who is slow at some hours only, own approvals, and the working hours of logs with a weekly run.
import { describe, expect, it } from "vitest";
import { ownApprovalSentence, brokenMostOften } from "../src/broken-rules";
import { groupingSlices } from "../src/case-groups";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { measureNamed } from "../src/measures";
import { logCasesSlices } from "../src/over-time";
import { ownApprovalSlices, suggestedRuleSlices } from "../src/rule-suggestions";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";
import { monthPlace, slowHandsLines, weekCasesWords, weekSentence, weekTable, weekTimeSlices, windowWords } from "../src/week-times";
import { workCalendarSlices } from "../src/work-calendar";

const HOUR = 3_600_000, DAY = 24 * HOUR, WEEK = [1, 2, 3, 4, 5];
/** The same numbers in every run, dealt as by chance. */
const dealer = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
/** The next moment between 8:00 and `until` on one of these days of the week. */
const open = (at: number, days: readonly number[] = WEEK, until = 17): number => {
  const day = Math.floor(at / DAY) * DAY, hour = (at - day) / HOUR;
  return !days.includes(new Date(at).getUTCDay()) || hour >= until ? open(day + DAY + 8 * HOUR + at % HOUR, days, until) : hour < 8 ? day + 8 * HOUR + at % HOUR : at;
};

const NAMES = ["Entered", "Approved", "Paid", "Posted"], START = Date.UTC(2026, 2, 2);
interface Kind { seed?: number; size?: number; days?: number; wait?: (from: Date, who: string) => number; payOn?: readonly number[]; payWait?: number; until?: (who: string) => number; approver?: (clerk: string, plant: string, chance: number) => string | null; }
/** Invoices in office hours; `wait`: the hours until the approval. */
function log({ seed = 5, size = 1200, days = 260, wait = () => 6, payOn = WEEK, payWait = 8, until = () => 17, approver = () => null }: Kind) {
  const chance = dealer(seed), one = <T>(values: readonly T[]) => values[Math.floor(chance() * values.length)];
  const traces = Array.from({ length: size }, (_, index) => {
    let at = open(START + chance() * days * DAY);
    const plant = one(["Ulm", "Kassel", "Jena"]), clerk = one(["Roth", "Petrovic", "Sander"]), who = approver(clerk, plant, chance()) ?? one(["Maurer", "Yilmaz", "Vogel"]), events: unknown[] = [];
    const step = (activity: number, resource: string, hours: number, on = WEEK as readonly number[], closes = 17) => { at = open(at - Math.log(1 - chance()) * hours * HOUR, on, closes); events.push({ activity, resource, timestamp: new Date(at).toISOString(), attributes: {} }); };
    step(0, clerk, 0.1); step(1, who, wait(new Date(at), who), WEEK, until(who)); step(2, "Cash", payWait, payOn); step(3, "Batch", 0.2);
    return { case_id: `R-${index}`, attributes: { plant, mileage: String(10_000 + Math.floor(chance() * 60_000)) }, events };
  }) as unknown as Trace[];
  return { traces, cases: wholly(logCasesSlices(traces, NAMES)) };
}
const findings = (kind: Kind) => wholly(weekTimeSlices(log(kind).cases, UTC_CLOCK, calendarSeconds));
const said = (kind: Kind) => findings(kind).map((item) => plainText(weekSentence(item, NAMES, longDuration)));

describe("the turn of the month", () => {
  it("counts the last days from the end of each month", () => {
    const place = (text: string) => monthPlace(UTC_CLOCK, Date.parse(text));
    expect([place("2026-02-28T12:00Z")[0], place("2026-03-31T12:00Z")[0], place("2028-02-29T12:00Z")[0], place("2026-04-29T12:00Z")[0], place("2026-04-01T12:00Z")[0], place("2026-12-15T12:00Z")[0]]).toEqual([30, 30, 30, 29, 0, 14]);
    expect(place("2026-03-31T12:00Z")[1]).toBe(place("2026-04-01T12:00Z")[1]);
  });
  it("is told where approvals wait longer then, month after month", () => {
    const items = findings({ wait: (from) => from.getUTCDate() >= 26 ? 50 : 6 });
    expect(items.map((item) => plainText(weekSentence(item, NAMES, longDuration)))).toEqual([expect.stringMatching(/^From “Entered” to “Approved” it typically takes [12](\.\d)? days where “Entered” is in the last [567] days of a month, [\d.]+ hours in the rest of the month\.$/)]);
    expect(weekCasesWords(items[0], NAMES)).toMatch(/^cases with “Entered” in the last [567] days of a month, then “Approved”$/);
    expect(items[0].ids.length).toBeGreaterThan(100);
    expect(said({ wait: (from) => from.getUTCDate() <= 4 ? 50 : 6 })).toEqual([expect.stringMatching(/in the first \d days of a month/)]);
  });
  it("is no news of one bad week at the end of one month, nor of a log without", () => {
    for (let seed = 0; seed < 6; seed++) {
      expect(said({ seed, wait: (from) => from.getUTCMonth() === 4 && from.getUTCDate() >= 25 ? 120 : 6 }).filter((line) => line.includes("month"))).toEqual([]);
      expect(said({ seed })).toEqual([]);
    }
  });
  it("is named over the end of it", () => {
    expect(windowWords({ unit: "month", from: 30, length: 1 })).toBe("on the last day of a month");
    expect(windowWords({ unit: "month", from: 0, length: 1 })).toBe("on the first day of a month");
    expect(windowWords({ unit: "month", from: 29, length: 5 })).toBe("in the last 2 days of a month or the first 3 days of the next");
  });
  it("can be compared by, in logs that have enough months", () => {
    const parts = (days: number) => ((of: ReturnType<typeof log>) => wholly(groupingSlices(of.traces, of.cases.table, [], { clock: UTC_CLOCK, measure: calendarSeconds, duration: longDuration, since: null })))(log({ days })).find(({ id }) => id === "monthpart")?.groups.map(({ name }) => name.short);
    expect(parts(260)).toEqual(["First 5 days", "In between", "Last 5 days"]);
    expect(parts(60)).toBeUndefined();
  });
});

describe("a step done on some days of the week only", () => {
  it("is told instead of the days from which cases wait longest for it", () => {
    const items = findings({ payOn: [4] });
    expect(items.map((item) => plainText(weekSentence(item, NAMES, longDuration)))).toEqual([expect.stringMatching(/^“Paid” is done on Thursdays only: cases typically wait [23](\.\d)? days for it, 8\d% of all the time between steps\.$/)]);
    expect([...weekTable(items, NAMES, longDuration).rows][0].slice(1, 4)).toEqual(["on Thursdays", 1200, 0]);
    expect(said({ payOn: [2, 5], payWait: 12 })).toEqual([expect.stringMatching(/^“Paid” is done on Tuesdays and Fridays only: /)]);
  });
  it("does not make the other days free of work", () => {
    for (const payOn of [[4], [5], [2, 5], WEEK]) expect(wholly(workCalendarSlices(log({ payOn }).cases.table, UTC_CLOCK)).hours).toBe("Mon-Fri 08:00-17:00");
  });
  it("is not told of an office open on two days", () => {
    expect(wholly(workCalendarSlices(log({ payOn: [2, 3], size: 900 }).cases.table, UTC_CLOCK)).hours).toBe("Mon-Fri 08:00-17:00");
  });
});

describe("answers that take days whatever the week", () => {
  it("are not told as slower from Monday to Wednesday", () => {
    for (let seed = 0; seed < 4; seed++) expect(said({ seed, wait: () => 60 })).toEqual([]);
  });
});

describe("somebody who is slow at some hours only", () => {
  const kind: Kind = { wait: () => 1.5, until: (who) => who === "Maurer" ? 13 : 17, size: 2400 };
  it("is told with the hours, though what is left waits over the night", () => {
    expect(said(kind)).toEqual([expect.stringMatching(/^From “Entered” to “Approved” it typically takes [\d.]+ hours with Maurer where “Entered” is between 1[1-3]:00 and 1[67]:00, [\d.]+ (hours|minutes) at other times; with the others .*\.$/)]);
  });
  it("is not called slow all day", () => {
    const week = findings(kind), slow = (others: number) => [{ step: 1, people: [{ name: "maurer", typical: 9000, times: 700 }], others }];
    expect(slowHandsLines(slow(4300), [], ["Maurer"], NAMES, longDuration).map(plainText)).toEqual([expect.stringMatching(/^“Approved” waits longer for Maurer /)]);
    expect(slowHandsLines(slow(4300), week, ["Maurer"], NAMES, longDuration).map(plainText)).toEqual([expect.stringMatching(/^From “Entered” to “Approved” .* with Maurer where “Entered” is between /)]);
    // One who is much slower than the others at any other time as well is.
    expect(slowHandsLines(slow(600), week, ["Maurer"], NAMES, longDuration).map(plainText)).toEqual([expect.stringMatching(/^“Approved” waits longer for Maurer /)]);
  });
});

describe("approvals of one's own work", () => {
  const own = (kind: Kind) => { const { traces, cases } = log(kind), found = wholly(ownApprovalSlices(traces, cases.table, cases.running)); return found && plainText(ownApprovalSentence(found, brokenMostOften(found, traces, cases.table))); };
  it("are told where hardly anybody does that, with where most of them are", () => {
    expect(own({ approver: (clerk, plant, chance) => plant === "Ulm" && chance < 0.15 ? clerk : null })).toMatch(/^In \d\d of 1,200 cases \([45]\.?\d?%\) the same person did “Entered” and “Approved”, all of them with plant “Ulm”\.$/);
  });
  it("are no news where nobody does, or the same people do both as it comes", () => {
    expect(own({})).toBeNull();
    const people = Array.from({ length: 12 }, (_, index) => `Person ${index}`);
    for (let seed = 0; seed < 6; seed++) {
      const { traces } = log({ seed }), chance = dealer(seed + 50), dealt = traces.map((trace) => ({ ...trace, events: trace.events.map((event) => ({ ...event, resource: people[Math.floor(chance() * people.length)] })) })), cases = wholly(logCasesSlices(dealt, NAMES));
      expect(wholly(ownApprovalSlices(dealt, cases.table, cases.running))).toBeNull();
    }
  });
});

describe("what is measured", () => {
  it("is no number of a document that may not come twice", () => {
    expect([measureNamed("Mileage"), measureNamed("case:Floor area"), measureNamed("Invoice no.")]).toEqual([true, true, false]);
    const { traces, cases } = log({});
    expect(wholly(suggestedRuleSlices(traces, cases.table, cases.running)).filter(({ rule }) => rule.kind === "unlike")).toEqual([]);
  });
});
