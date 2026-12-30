// Round QS: the few cases that take far longer than all the others, where the slowest tenth begins at an ordinary time.
import { describe, expect, it } from "vitest";
import { calendarSeconds } from "../src/calendar-seconds";
import { caseSpanSlices, groupingSlices, OTHERS, pickGroups } from "../src/case-groups";
import { farLimit, onlyFewSlow } from "../src/far-longer";
import { UTC_CLOCK } from "../src/log-clock";
import { casePeriodSlices } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { farSlowSentence, slowBesideIntro, slowBesideSlices, slowCaseSlices, slowIntro, slowSharedSlices } from "../src/slow-where";
import { durationBuckets } from "../src/timing-overview";
import type { Trace } from "../src/types";

const DAY = 86_400_000, START = Date.UTC(2025, 2, 3, 8), STEPS = ["Scheduled", "Checked", "Papers asked for", "Approved", "Sent"];
const trace = (id: string, path: readonly (readonly [step: number, days: number])[], day: number, country: string): Trace => {
  let at = START + day * DAY;
  return { case_id: id, events: path.map(([activity, days]) => ({ activity, timestamp: new Date(at += days * DAY).toISOString(), resource: "Ann", attributes: { Country: country } })) };
};
const words = (seconds: number) => `${Math.round(seconds / 8640) / 10} days`;
const read = (traces: readonly Trace[]) => {
  const cases = wholly(logCasesSlices(traces, STEPS)), { seconds } = wholly(caseSpanSlices(cases.table, calendarSeconds)), found = wholly(slowCaseSlices(cases, seconds, calendarSeconds));
  return { cases, seconds, found, shared: found && wholly(slowSharedSlices(cases, found, wholly(casePeriodSlices(cases.table, UTC_CLOCK, calendarSeconds, cases.later)))) };
};
/** Payouts of 14 to 15 days; every `each`th waits for papers for 20 to 40 more, most of them of one country. */
const payouts = (size: number, each: number) => Array.from({ length: size }, (_, at) => {
  const held = at % each === 0, country = held && at % (4 * each) ? "PL" : ["DE", "FR", "IT"][at % 3];
  return trace(`P${at}`, held ? [[0, 0], [1, 12], [2, .1], [3, 20 + at % 21], [4, 1]] : [[0, 0], [1, 12.5 + at % 11 / 11], [3, .5], [4, 1]], at / 10, country);
});

describe("from which case on a few are far slower", () => {
  it("is where they stand far above the others, and nowhere without them", () => {
    const alike = Array.from({ length: 950 }, (_, at) => 100 + at / 100), sorted = [...alike, ...Array.from({ length: 50 }, (_, at) => 300 + at)];
    const limit = onlyFewSlow(sorted)!;
    expect(limit).toBeGreaterThan(109.5);
    expect(limit).toBeLessThan(300);
    expect(onlyFewSlow(alike)).toBeNull();
    expect(onlyFewSlow([...alike, 300, 301, 302])).toBeNull();
    // A fifth of them is no few; and durations spread wide have their slowest tenth.
    expect(onlyFewSlow([...alike.slice(0, 800), ...Array.from({ length: 200 }, (_, at) => 300 + at)])).toBeNull();
    expect(onlyFewSlow(Array.from({ length: 1000 }, (_, at) => at))).toBeNull();
    expect(farLimit(Array.from({ length: 1000 }, (_, at) => at < 990 ? 0 : at))).toBeNull();
  });
});

describe("why the few cases take so long", () => {
  it("tells of them alone, with the reason and what they share", () => {
    const { cases, found, shared } = read(payouts(1200, 30));
    expect(found).toMatchObject({ far: true, over: 1200 });
    expect(found!.slow).toHaveLength(40);
    expect(found!.reasons).toMatchObject([{ kind: "through", step: 2, cases: { length: 40 } }]);
    expect(slowIntro(found!, words)).toMatch(/^Most cases take about as long, but 40 \(3%\) took far longer than the others: over \d+(\.\d)? days, while half of all are over within 14\.\d days\.$/);
    const line = farSlowSentence(found!, shared, cases.table.names, words).map((run) => typeof run === "string" ? run : run.b).join("");
    expect(line).toMatch(/^40 cases \(3%\) took far longer than the others: over .* All of them went through “Papers asked for” \(Country “PL”: 75%, otherwise 0%\)\.$/);
  });
  it("names the two reasons most have where no one holds for half of them", () => {
    const log = Array.from({ length: 1200 }, (_, at) => { const why = at % 20 ? 0 : 1 + at / 20 % 5; return trace(`P${at}`, [[0, 0], [1, 12.5 + at % 11 / 11 + (why === 1 || why === 2 ? 30 : 0)], [3, .5 + (why === 3 || why === 4 ? 25 : 0)], [4, 1 + (why === 5 ? 28 : 0)]], at / 10, "DE"); });
    const { cases, found, shared } = read(log), line = farSlowSentence(found!, shared, cases.table.names, words);
    expect(line[1]).toMatch(/40% of them waited for “(Checked|Approved)”, 40% waited for “(Checked|Approved)”\.$/);
  });
  it("keeps to the slowest tenth where that is clearly slower, and is silent where all are alike", () => {
    expect(read(payouts(1200, 8)).found).toMatchObject({ far: false });
    expect(read(Array.from({ length: 600 }, (_, at) => trace(`P${at}`, [[0, 0], [1, 12.5 + at % 11 / 11], [4, 1]], at / 10, "DE"))).found).toBeNull();
  });
  it("names the rarer of two steps all slow cases take", () => {
    const log = Array.from({ length: 1000 }, (_, at) => { const slow = at % 10 === 0, both = at % 5 === 0; return trace(`A${at}`, [[0, 0], ...both ? [[1, 2 + at % 3] as const] : [], ...slow ? [[2, 1] as const] : [], [3, slow ? 9 : 4 + at % 3], ...slow ? [[3, 9] as const, [3, 9] as const] : [], [4, 1]], at / 4, "DE"); });
    const { found } = read(log);
    expect(found!.reasons.find(({ kind }) => kind === "through" || kind === "wait")).toMatchObject({ kind: "through", step: 2 });
  });
  it("holds two groups' far slower cases against each other", () => {
    const log = payouts(1500, 25), beside = wholly(slowBesideSlices(read(log).cases, Uint8Array.from(log, (_, at) => at % 50 < 25 ? 1 : 2), calendarSeconds, null))!;
    expect(beside.far).toBe(true);
    expect(slowBesideIntro(beside, [{ words: "cases here" }, { words: "the other cases" }], words)).toMatch(/^The few cases that took far longer than the others, over .* days: 30 cases here/);
  });
  it("finds the step that slow cases take instead of another, though they have no more steps", () => {
    const log = Array.from({ length: 600 }, (_, at) => { const other = at % 5 < 2, slow = 30 + at % 37; return trace(`F${at}`, other ? [[0, 0], [1, slow * .4], [2, slow * .3], [4, slow * .3]] : [[0, 0], [1, 2 + at % 7], [3, 1 + at % 5], [4, 1]], at / 4, "DE"); });
    const { found } = read(log), [first] = found!.reasons;
    expect(found!.far).toBe(false);
    expect(first).toMatchObject({ kind: "through", step: 2 });
    expect(first.cases.length).toBeGreaterThan(.8 * found!.slow.length);
  });
});

describe("where the few stand on Compare and in the chart", () => {
  it("Compare begins with them, and offers them last where they are hardly any", () => {
    const first = (log: readonly Trace[]) => { const { cases } = read(log), groupings = wholly(groupingSlices(log, cases.table, [], { duration: words, clock: UTC_CLOCK, measure: calendarSeconds, since: null, running: cases.running })); return { picked: pickGroups(groupings, { by: null, a: null, b: OTHERS, since: null })!, own: groupings.find(({ id }) => id === "duration")! }; };
    const { picked, own } = first(payouts(1200, 30));
    expect(own.groups.map(({ id }) => id)).toEqual(["far", "slow4", "slow10", "fast4"]);
    expect(picked.a).toMatchObject({ id: "far", cases: 40 });
    expect([0, 1, 30].map((at) => picked.a.holds(at))).toEqual([true, false, true]);
    expect(first(payouts(200, 30)).own.groups.map(({ id }) => id)).toEqual(["slow4", "slow10", "far", "fast4"]);
    expect(first(payouts(1200, 8)).own.groups.map(({ id }) => id)).not.toContain("far");
  });
  it("the chart gives them a bar of their own", () => {
    const { cases, seconds } = read(payouts(1200, 30)), bands = durationBuckets(cases.table.ids.map((caseId, at) => ({ caseId, seconds: seconds[at], events: 4 }) as Parameters<typeof durationBuckets>[0][number]));
    expect(bands.at(-1)).toMatchObject({ label: expect.stringMatching(/^\d+ days or more$/), count: 40 });
    expect(bands.reduce((sum, { count }) => sum + count, 0)).toBe(1200);
    for (let at = 1; at < bands.length; at++) expect(bands[at].from).toBe(bands[at - 1].to);
  });
});
