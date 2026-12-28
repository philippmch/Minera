// Round LM-C250: steps nobody did for some time, since when the cases of one part take two steps the other way round, what comes
// of few cases many times as often as of the others, and steps that keep to three days of the week.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { combinedCauseSlices } from "../src/combined-causes";
import { UTC_CLOCK } from "../src/log-clock";
import { changesInBrief, logChangeSlices } from "../src/log-changes";
import { plainText } from "../src/log-parts";
import { outcomeStandOutSlices } from "../src/outcomes";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { shareChangeCases, shareChangeSentence } from "../src/share-changes";
import { wholly } from "../src/slices";
import { standstillCases, standstillSentence, standstillSlices, standstillTable } from "../src/standstills";
import { longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";
import { weekSentence, weekTimeSlices } from "../src/week-times";

/** The same numbers on every run. */
function drawn(seed: number): () => number {
  return () => { seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff; return seed / 0x80000000; };
}
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6, 8);
const iso = (at: number) => new Date(at).toISOString();
/** The next time from `at` on that falls on one of the days (0: Monday), at eight in the morning where it is not the day itself. */
const onDays = (at: number, days: readonly number[]) => { const day = (time: number) => (new Date(time).getUTCDay() + 6) % 7; while (!days.includes(day(at))) at = Math.floor(at / DAY) * DAY + DAY + 8 * HOUR; return at; };
const WEEK = [0, 1, 2, 3, 4];

interface Step { step: number; at: number; who?: string | null }
const trace = (id: string, steps: readonly Step[], attributes: Record<string, string>) => ({ case_id: id, attributes: {}, events: steps.map(({ step, at, who = null }) => ({ activity: step, timestamp: iso(at), resource: who, attributes })) }) as unknown as Trace;
const casesOf = (traces: readonly Trace[], names: readonly string[]) => wholly(logCasesSlices(traces, names));
const exported = (traces: readonly Trace[], names: readonly string[]): MineraExport => {
  const variants = new Map<string, number>();
  for (const { events } of traces) { const key = events.map(({ activity }) => activity).join(); variants.set(key, (variants.get(key) ?? 0) + 1); }
  return { dataset: "log", activities: names.map((name) => ({ name, count: 1, start_count: 0, end_count: 0 })), edges: [], trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0),
    variants: [...variants].sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ count, activities: key.split(",").map(Number) })) } as unknown as MineraExport;
};
const shortOf = (traces: readonly Trace[], names: readonly string[]) => inShort(wholly(reportFindingSlices({ data: exported(traces, names), traces, working: { on: false, text: "" }, map: null, mapNote: null } as never))).shown.map(({ text }) => plainText(text as never));

describe("round LM-C250: a step nobody did for some time", () => {
  const NAMES = ["Requested", "Checked", "Approved", "Paid"], AWAY = [START + 100 * DAY, START + 121 * DAY] as const;
  /** 1,500 refunds, six a working day: approved within a day, but for what `rests` puts off. */
  const refunds = (rests: (time: number, step: number, site: string) => boolean, chief: (index: number) => string = () => "M. Keller", days: readonly number[] = WEEK) => { const draw = drawn(250); return Array.from({ length: 1500 }, (_, index) => {
    const site = ["Leipzig", "Venlo", "Poznan"][index % 3], steps: Step[] = [];
    let at = onDays(START + Math.floor(index / 6) * 1.4 * DAY + draw() * 6 * HOUR, WEEK);
    for (const [step, who] of [[0, "shop"], [1, ["Ada", "Ben"][index % 2]], [2, chief(index)], [3, "bank"]] as const) {
      if (step) at = onDays(at + (2 + 12 * draw()) * HOUR, step === 2 ? days : WEEK);
      while (rests(at, step, site)) at = onDays(at + DAY, WEEK);
      steps.push({ step, at, who });
    }
    return trace(`R${index}`, steps, { Site: site });
  }); };
  const away = (time: number) => time >= AWAY[0] && time < AWAY[1];
  const found = (traces: readonly Trace[]) => wholly(standstillSlices(casesOf(traces, NAMES), UTC_CLOCK, calendarSeconds));
  const said = (traces: readonly Trace[]) => found(traces).map((item) => plainText(standstillSentence(item, NAMES, UTC_CLOCK, longDuration)));

  it("is told with how many cases waited, and whose step it is", () => {
    const traces = refunds((time, step) => step === 2 && away(time)), told = found(traces); expect(told).toHaveLength(1);
    expect(said(traces)[0]).toMatch(/^“Approved” was not done between \d+ Apr and \d+ May 2025: \d+ cases waited for it, typically [\d.]+ days instead of [\d.]+ (?:hours|days?)\. Only M\. Keller does it, and did nothing else in the log then\.$/);
    expect(standstillCases(told[0], NAMES, UTC_CLOCK)).toMatch(/^cases that waited for “Approved” between/);
    expect(Array.from(standstillTable(told, NAMES, false).rows)[0].slice(0, 2)).toEqual(["Approved", "all"]);
    // Every one of them came to it while nobody did it.
    expect(told[0].ids.length).toBeGreaterThan(50);
    for (const index of told[0].ids) { const [, checked, approved] = traces[index].events.map(({ timestamp }) => Date.parse(timestamp!)); expect(checked).toBeLessThan(AWAY[1]); expect(approved).toBeGreaterThanOrEqual(AWAY[1]); }
  });
  it("names nobody where several do the step", () => {
    const [text] = said(refunds((time, step) => step === 2 && away(time), (index) => ["Keller", "Koch"][index % 2])); expect(text).toContain("“Approved” was not done"); expect(text).not.toMatch(/Keller|Koch/);
  });
  it("is told of the one site where it was so", () => {
    const told = said(refunds((time, step, site) => step === 2 && site === "Venlo" && away(time))); expect(told).toHaveLength(1);
    expect(told[0]).toMatch(/^With site “Venlo”, “Approved” was not done between/i);
  });
  it("is not where nobody worked at all", () => { expect(found(refunds(away))).toEqual([]); });
  it("is not where a step is done later from some day on", () => {
    // Appointments are given a day ahead, and three weeks ahead from April on: for three weeks nobody comes.
    const draw = drawn(77), traces = Array.from({ length: 1500 }, (_, index) => {
      const at = onDays(START + Math.floor(index / 6) * 1.4 * DAY + draw() * 6 * HOUR, WEEK), seen = onDays(at + (at < AWAY[0] ? 1 : 21) * DAY + draw() * 5 * HOUR, WEEK);
      return trace(`A${index}`, [{ step: 0, at }, { step: 1, at: at + HOUR }, { step: 2, at: seen }, { step: 3, at: onDays(seen + 5 * HOUR, WEEK) }], {});
    });
    expect(found(traces)).toEqual([]);
  });
  it("is not where nothing rested, nor of a step done once a week", () => { expect(found(refunds(() => false))).toEqual([]); expect(found(refunds(() => false, undefined, [3]))).toEqual([]); });
  it("stands in short, in place of the months in which cases took longer for it", () => {
    const lines = shortOf(refunds((time, step) => step === 2 && away(time)), NAMES);
    expect(lines).toContainEqual(expect.stringContaining("“Approved” was not done between"));
    expect(lines.filter((line) => /than those before and after/.test(line))).toEqual([]);
  });
});

describe("round LM-C250: since when one part of the cases takes two steps the other way round", () => {
  const NAMES = ["Requested", "Received", "Inspected", "Calculated", "Paid", "Exchanged"], COUNTRIES = ["DE", "NL", "PL", "AT", "BE"], SINCE = START + 200 * DAY;
  /** 3,000 returns of 300 days; where `early` says so they are paid before they are inspected. */
  const returns = (early: (at: number, country: string) => boolean) => { const draw = drawn(25), country = drawn(7); return Array.from({ length: 3000 }, (_, index) => {
    const at = START + index * DAY / 10, land = COUNTRIES[Math.floor(country() * 5)], order = early(at, land) ? [0, 1, 3, 4, 2] : draw() < 0.1 ? [0, 1, 2, 5] : [0, 1, 2, 3, 4];
    return trace(`N${index}`, order.map((step, place) => ({ step, at: at + place * (12 + 8 * draw()) * HOUR })), { Country: land });
  }); };
  const changed = (traces: readonly Trace[]) => { const cases = casesOf(traces, NAMES), periods = wholly(periodOverviewSlices(cases, UTC_CLOCK, calendarSeconds)); return { periods, changes: wholly(logChangeSlices(traces, cases, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], null, periods)) }; };
  const dutch = () => returns((at, land) => at >= SINCE && land === "NL");

  it("is told of that part, with the steps next to each other", () => {
    const traces = dutch(), { periods, changes } = changed(traces), [order] = changes.order ?? [];
    expect(plainText(shareChangeSentence(order, NAMES))).toMatch(/^Since (?:Jul|Aug) 2025 (?:all|9\d%) of the cases with country “NL” do “Paid” before “Inspected”, (?:none|\d%) before\. Of the other cases none do, as before\.$/i);
    expect(shareChangeCases(order, NAMES)).toMatch(/^cases with country “NL” that do “Paid” before “Inspected” since /i);
    for (const index of order.behind) expect(traces[index].events[1 + 1].activity).toBe(3);
    // What follows from it is for "What changed" alone.
    const lines = changesInBrief(periods, changes, NAMES, longDuration).map(({ text }) => plainText(text));
    expect(lines.filter((line) => /“Paid” before “Inspected”/.test(line))).toHaveLength(1);
    expect(lines.filter((line) => /“Exchanged”/.test(line))).toEqual([]);
  });
  it("is told of all cases where all do", () => {
    const [order] = changed(returns((at) => at >= SINCE)).changes.order ?? []; expect(order.group).toBeNull();
    expect(plainText(shareChangeSentence(order, NAMES))).toMatch(/in all cases with both steps/);
  });
  it("is not where some always did it so, or none do", () => { expect(changed(returns((_, land) => land === "NL")).changes.order).toBeUndefined(); expect(changed(returns(() => false)).changes.order).toBeUndefined(); });
  it("is said once in short", () => { expect(shortOf(dutch(), NAMES).filter((line) => /“Paid” before “Inspected”/.test(line))).toHaveLength(1); });
});

describe("round LM-C250: what comes of some cases", () => {
  it("is not said to come less often after a weekday that mostly comes after it", () => {
    // Paid on Thursdays; what the Dutch send is inspected the day after, from September on.
    const NAMES = ["Received", "Inspected", "Calculated", "Paid"], draw = drawn(3), traces = Array.from({ length: 3000 }, (_, index) => {
      const at = START + index * 2.4 * HOUR, land = ["DE", "PL", "AT", "BE", "NL"][Math.floor(draw() * 5)], early = land === "NL" && index >= 2100, stays = draw() < 0.08;
      if (early) { const paid = onDays(at + 20 * HOUR, [3]); return trace(`F${index}`, [{ step: 0, at }, { step: 2, at: at + HOUR }, { step: 3, at: paid }, { step: 1, at: onDays(paid + (2 + 20 * draw()) * HOUR, WEEK) }], { Country: land }); }
      const seen = onDays(at + (4 + 20 * draw()) * HOUR, WEEK), known = seen + 3 * HOUR;
      return trace(`F${index}`, [{ step: 0, at }, { step: 1, at: seen }, ...(stays ? [] : [{ step: 2, at: known }, { step: 3, at: onDays(known + HOUR, [3]) }])], { Country: land });
    });
    const told = wholly(combinedCauseSlices(traces, casesOf(traces, NAMES), attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds));
    expect(told.filter(({ causes, comes }) => comes && [2, 3].includes(comes.step) && causes.some((cause) => cause.kind === "when" && cause.step === 1))).toEqual([]);
  });
  it("is told by what became of them, not by the steps they are missing at", () => {
    // One carrier loses 8% of its parcels, the others 1%; every fifteenth label is never used.
    const NAMES = ["Label sent", "Handed in", "Received", "Inspected", "Search started", "Parcel lost", "Paid"], draw = drawn(12), CARRIERS = ["DHX", "GLX", "PostNord"];
    const traces = Array.from({ length: 6000 }, (_, index) => {
      const at = START + index * HOUR, carrier = CARRIERS[Math.floor(draw() * 3)], lost = draw() < (carrier === "GLX" ? 0.08 : 0.01), steps = draw() < 0.066 ? [0] : lost ? [0, 1, 4, 5, 6] : draw() < 0.15 ? [0, 1, 2, 6, 3] : [0, 1, 2, 3, 6];
      return trace(`P${index}`, steps.map((step, place) => ({ step, at: at + place * 20 * HOUR })), { Carrier: carrier });
    });
    const [first] = wholly(outcomeStandOutSlices(traces, casesOf(traces, NAMES), attributeBreakdowns(traces)));
    expect(first.row.value).toBe("GLX"); expect([first.step, first.twin]).toEqual([5, 4]); expect(first.held / first.cases).toBeGreaterThan(first.othersHeld / first.others);
  });
});

describe("round LM-C250: a step done on three days of the week", () => {
  const NAMES = ["Received", "Inspected", "Stored"], SITES = ["Leipzig", "Venlo", "Poznan"];
  const told = (days: (site: string) => readonly number[]) => { const draw = drawn(33), traces = Array.from({ length: 1800 }, (_, index) => {
    const site = SITES[index % 3], at = onDays(START + Math.floor(index / 9) * 1.4 * DAY + draw() * 6 * HOUR, WEEK), seen = onDays(at + (14 + 8 * draw()) * HOUR, days(site));
    return trace(`D${index}`, [{ step: 0, at }, { step: 1, at: seen, who: `${site} ${index % 2}` }, { step: 2, at: seen + 2 * HOUR }], { Site: site });
  });
    return wholly(weekTimeSlices(casesOf(traces, NAMES), UTC_CLOCK, calendarSeconds, false)).filter(({ kind }) => kind === "days").map((item) => plainText(weekSentence(item, NAMES, longDuration))); };
  it("is told of the site that does so", () => { expect(told((site) => site === "Leipzig" ? [0, 2, 4] : WEEK)).toEqual([expect.stringMatching(/^With site “Leipzig”, “Inspected” is done on Mondays, Wednesdays and Fridays only: those cases typically wait [\d.]+ (?:hours|days?) for it/i)]); });
  it("names days in a row by the first and the last", () => { expect(told((site) => site === "Leipzig" ? [0, 1, 2] : WEEK)[0]).toContain("on Mondays to Wednesdays only"); });
  it("is not where it is done on every working day", () => { expect(told(() => WEEK)).toEqual([]); });
});
