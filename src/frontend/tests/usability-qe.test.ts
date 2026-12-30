// Round QE: what is marked in small groups side by side, what it takes at the steps of a machine or a person themselves, and groups of logs with many different sets of values.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { everyGroup, groupingSlices } from "../src/case-groups";
import { errorsAmong } from "../src/chance";
import { compareSlices, comparisonSentences, QUESTIONS } from "../src/compare";
import { groupOverviewSlices, overviewSentences } from "../src/group-overview";
import { UTC_CLOCK } from "../src/log-clock";
import { logCasesSlices } from "../src/over-time";
import { ownStepsSentence, ownStepsSlices } from "../src/own-steps";
import { shareText } from "../src/report";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

const dealer = (seed: number) => () => { seed += 0x6D2B79F5; let t = Math.imul(seed ^ seed >>> 15, seed | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const DAY = 86_400_000, B = Date.UTC(2024, 0, 1), NAMES = ["Received", "Checked", "Picked", "Shipped", "Closed"], WAIT = [1, 6, 2, 12, 4];
const text = (lines: readonly (readonly (string | { b: string })[])[]) => lines.map((line) => line.map((run) => typeof run === "string" ? run : run.b).join(""));

interface Made { cases?: number; machines?: number; steps?: number; /** Waits after a step with M1, and until one, are so many times as long. */ after?: number; until?: number; /** Vendors of about so many cases each; those of V1 wait four times as long for "Picked". */ perVendor?: number; slowVendor?: boolean; }
const made = (seed: number, { cases = 800, machines = 8, steps = 5, after = 1, until = 1, perVendor = 0, slowVendor = false }: Made = {}) => {
  const next = dealer(seed * 7919);
  return Array.from({ length: cases }, (_, index) => {
    const vendor = perVendor ? `V${Math.floor(next() * cases / perVendor)}` : "", events: { activity: number; timestamp: string; resource: string; attributes: Record<string, string> }[] = [];
    let time = B + next() * 365 * DAY, before = "";
    for (let step = 0; step < steps; step++) {
      const machine = `M${Math.floor(next() * machines)}`;
      if (step) time += -Math.log(1 - next()) * WAIT[step % 5] * DAY * (before === "M1" ? after : 1) * (machine === "M1" ? until : 1) * (slowVendor && vendor === "V1" && step === 2 ? 4 : 1);
      events.push({ activity: step % 5, timestamp: new Date(time).toISOString(), resource: `Ana ${machine}`, attributes: { Machine: machine, ...(vendor ? { Vendor: vendor } : {}) } });
      before = machine;
    }
    return { case_id: `c${index}`, attributes: {}, events };
  }) as unknown as Trace[];
};
const groupsOf = (traces: Trace[], by: string) => {
  const { table, running, later } = wholly(logCasesSlices(traces, NAMES)) as ReturnType<typeof logCasesSlices> extends Generator<unknown, infer T> ? T : never;
  const grouping = wholly(groupingSlices(traces, table, attributeBreakdowns(traces), { measure: calendarSeconds, clock: UTC_CLOCK, duration: longDuration, since: null })).find(({ id }) => id === by)!;
  return { table, running, later, grouping };
};
const sideBySide = (traces: Trace[], by: string) => {
  const { table, running, later, grouping } = groupsOf(traces, by);
  return wholly(groupOverviewSlices(table, everyGroup(grouping), calendarSeconds, false, { running, later, traces }))!;
};
/** What stands beside a value's cases about its own steps, as useComparison.ts asks for it. */
const atOwn = (traces: Trace[], by: string, a: string, b?: string) => {
  const { table, grouping } = groupsOf(traces, by), one = grouping.groups.find(({ id }) => id === a)!, two = grouping.groups.find(({ id }) => id === b), groups = two ? [one, two] : [one, ...grouping.groups.filter((group) => group !== one && group.inEvent)];
  const [told] = wholly(ownStepsSlices(table, traces, calendarSeconds, groups, { errors: errorsAmong(QUESTIONS * groups.length), asked: { group: 0, errors: errorsAmong(QUESTIONS) } }, two !== undefined)) ?? [];
  const line = told && ownStepsSentence(told.found, one.name.words, two ? two.name.words : null, false, NAMES, longDuration);
  return line ? text([line])[0] : null;
};
const SEEDS = [1, 2, 3, 4, 5, 6];

describe("round QE: the times marked side by side", () => {
  it("are not marked in groups of a few cases that happen to be quick or slow", () => {
    // Before: some 100 cells, as a few quick cases lie close to each other.
    for (const seed of SEEDS) expect(sideBySide(made(seed, { cases: 400, perVendor: 10 }), "event:Vendor").rows.flatMap(({ name, notable }) => notable.some(Boolean) ? [name.short] : []), String(seed)).toEqual([]);
  });
  it("are marked where a small group does wait longer", () => {
    for (const seed of SEEDS) {
      const { rows, times } = sideBySide(made(seed, { cases: 1500, perVendor: 50, slowVendor: true }), "event:Vendor");
      expect(rows.flatMap(({ name, notable, gaps }) => notable.flatMap((marked, at) => marked ? [`${name.short} ${NAMES[times[at].to]} ${gaps[at] > 0 ? "more" : "less"}`] : [])), String(seed)).toContain("V1 Picked more");
    }
  });
});

describe("round QE: what it takes at a value's own steps", () => {
  it("is told of a machine after which everything waits longer, though its cases come to others as well", () => {
    for (const seed of SEEDS) {
      expect(atOwn(made(seed, { after: 2.5 }), "event:Machine", "M1"), String(seed)).toMatch(/^After a step with Machine “M1” the next one is done [\d.]+ days later on average, after the same steps with others [\d.]+ days later\./);
      expect(text(overviewSentences(sideBySide(made(seed, { after: 2.5 }), "event:Machine"), longDuration)).filter((line) => /its steps/.test(line)), String(seed)).toEqual([expect.stringMatching(/^M1: after its steps the next one is done [\d.]+ days later on average, after the same steps of others [\d.]+ days later\./)]);
    }
  });
  it("is told of one whose own steps take long, and of a person in their own words", () => {
    const traces = made(3, { until: 3 });
    expect(atOwn(traces, "event:Machine", "M1")).toMatch(/^A step with Machine “M1” is done [\d.]+ days after the one before it on average, the same steps with others [\d.]+ days after\./);
    expect(atOwn(traces, "resource", "Ana M1")).toMatch(/^A step by “Ana M1” is done [\d.]+ days after the one before it on average, the same steps by others [\d.]+ days after\./);
    expect(atOwn(traces, "event:Machine", "M1", "M4")).toMatch(/the same steps with Machine “M4” [\d.]+ days after\./);
    expect(atOwn(traces, "event:Machine", "M4", "M1")).toMatch(/^A step with Machine “M4” is done .* the same steps with Machine “M1” [\d.]+ days after\./);
  });
  it("does not make the other machines quick where one is slow", () => {
    const traces = made(5, { cases: 6000, machines: 4, until: 6 });
    expect(atOwn(traces, "event:Machine", "M1")).not.toBeNull();
    for (const other of ["M0", "M2", "M3"]) expect(atOwn(traces, "event:Machine", other), other).toBeNull();
  });
  it("is nothing where the machine has nothing to do with it, nor of a value the whole case has", () => {
    for (const seed of SEEDS) {
      const traces = made(seed, { perVendor: 100 });
      expect(sideBySide(traces, "event:Machine").ownSteps, String(seed)).toBeUndefined();
      expect(sideBySide(traces, "event:Vendor").ownSteps, String(seed)).toBeUndefined();
    }
  });
  it("names the two steps most of it lies between, and stands with what is said of the cases", () => {
    const found = { way: "after" as const, times: 40, mean: 5 * 86400, others: 2 * 86400, at: { from: 1, to: 2, mean: 9 * 86400, others: 3 * 86400 } };
    expect(text([ownStepsSentence(found, "cases with Machine “M1”", null, true, NAMES, longDuration)!])).toEqual(["After a step with Machine “M1” the next one starts 5 days later on average, after the same steps with others 2 days later. Most of that is between “Checked” and “Picked”: 9 days, 3 days with others."]);
    const traces = made(1), { table, grouping } = groupsOf(traces, "event:Machine"), sides = Uint8Array.from(traces, (_, index) => grouping.groups[0].holds(index) ? 1 : 2);
    const compared = wholly(compareSlices(table, sides, calendarSeconds, [], null, "event:Machine", [], null))!;
    const lines = text(comparisonSentences({ ...compared, ownSteps: found }, [{ short: "M1", words: "cases with Machine “M1”" }, { short: "The others", words: "the other cases" }], { duration: longDuration, share: shareText }));
    expect(lines.filter((line) => line.startsWith("After a step with Machine “M1”"))).toHaveLength(1);
  });
});

describe("round QE: groups of a log with many different sets of values", () => {
  it("keep all their cases", () => {
    // 12,000 cases that come to 14 of 24 machines each, hardly two to the same ones: past 10,000 sets all but the first group lost theirs.
    const traces = made(7, { cases: 12_000, machines: 24, steps: 14 }), { grouping } = groupsOf(traces, "event:Machine");
    const counted = grouping.groups.map(() => 0);
    for (let index = 0; index < traces.length; index++) grouping.groups.forEach((group, place) => { if (group.holds(index)) counted[place]++; });
    expect(counted).toEqual(grouping.groups.map(({ cases }) => cases));
    expect(grouping.groups.length).toBeGreaterThan(20);
  });
});
