// Round QD: what Compare tells of two groups between which there is no difference, and of those between which there is one.
import { describe, expect, it } from "vitest";
import { alikeGroupsSlices } from "../src/alike-groups";
import { alikeSidesSlices, stillThere } from "../src/as-many-steps";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { everyGroup, groupingSlices, groupNames, groupSides, OTHERS, pickGroups } from "../src/case-groups";
import { compareSlices, comparisonSentences, tooSoonToTell } from "../src/compare";
import { groupOverviewSlices, overviewSentences } from "../src/group-overview";
import { startSidesSlices } from "../src/late-starts";
import { UTC_CLOCK } from "../src/log-clock";
import { logCasesSlices } from "../src/over-time";
import { shareText } from "../src/report";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

const dealer = (seed: number) => () => { seed += 0x6D2B79F5; let t = Math.imul(seed ^ seed >>> 15, seed | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const DAY = 86_400_000, B = Date.UTC(2024, 0, 1), NAMES = ["Received", "Checked", "Picked", "Shipped", "Closed"];

interface Made { cases?: number; /** The log is made on day 365, or only years later. */ cut?: boolean; /** Only the cases closed by then. */ closed?: boolean; /** Days between steps, before and since day 182. */ wait?: readonly [number, number]; /** Waits after a step done with machine M1 are so many times as long. */ slow?: number; /** How likely "Checked" is done again after a step with M1. */ again?: number; /** Every step of a case on the same machine. */ one?: boolean; }
const made = (seed: number, { cases = 3000, cut = true, closed = false, wait = [20, 20], slow = 1, again = 0.35, one = false }: Made = {}) => {
  const next = dealer(seed * 7919), end = B + 365 * DAY;
  return Array.from({ length: cases }, (_, index) => {
    const start = B + next() * 365 * DAY, own = wait[start < B + 182 * DAY ? 0 : 1], ofCase = `M${Math.floor(next() * 8)}`, events: { activity: number; timestamp: string; attributes: Record<string, string> }[] = [];
    let time = start, machine = ofCase, late = false;
    for (let step = 0; step < 5; step++) {
      if (events.length) time += -Math.log(1 - next()) * own * DAY * (machine === "M1" ? slow : 1);
      if (cut && time > end) { late = true; break; }
      machine = one ? ofCase : `M${Math.floor(next() * 8)}`;
      events.push({ activity: step, timestamp: new Date(time).toISOString(), attributes: { Machine: machine } });
      if (step === 1 && next() < (machine === "M1" ? again : 0.35)) step--;
    }
    return { case_id: `c${index}`, attributes: {}, events, late };
  }).filter(({ late }) => !closed || !late) as unknown as Trace[];
};
/** What the page says of a group beside the others, as useComparison.ts puts it together. */
const say = (traces: Trace[], by: string, a: string) => {
  const { table, running } = wholly(logCasesSlices(traces, NAMES)), groupings = wholly(groupingSlices(traces, table, attributeBreakdowns(traces), { measure: calendarSeconds, clock: UTC_CLOCK, duration: longDuration, since: "2024-07-01" }));
  const picked = pickGroups(groupings, { by, a, b: OTHERS, since: "2024-07-01" })!, names = groupNames(picked.a, picked.b), all = groupSides(traces.length, picked.a, picked.b).sides;
  const { sides, note, soon } = by === "start" ? wholly(startSidesSlices(table, all, [names[0].words, names[1].words], running, null, UTC_CLOCK)) : { sides: all, note: null, soon: undefined };
  const compare = (own: Uint8Array) => wholly(compareSlices(table, own, calendarSeconds, [], null, by, [], running))!, alike = wholly(alikeSidesSlices(traces, NAMES.length, sides, picked.a, picked.b)), whole = compare(sides);
  const compared = soon ? tooSoonToTell(whole, soon) : alike ? stillThere(whole, compare(alike)) : whole;
  return { note, sides, compared, lines: comparisonSentences(compared, names, { duration: longDuration, share: shareText, given: picked.a.given ?? null }).map((line) => line.map((run) => typeof run === "string" ? run : run.b).join("")) };
};
const SEEDS = [1, 2, 3, 4], APART = /longer|shorter|typically spend|more than once|go through “|go on to|end with/;

describe("round QD: cases started before a day and since, up to the day the log was made", () => {
  it("are not said to have become quicker where the slow ones are not over yet", () => {
    // Before: "On average they take 11.5 days shorter: …" of a process in which nothing changed.
    for (const seed of SEEDS) {
      const { lines, note } = say(made(seed, { wait: [8, 8] }), "start", "since");
      expect(lines.filter((line) => APART.test(line)), String(seed)).toEqual([]);
      expect(note).toMatch(/^[\d,]+ cases started since \d+ \w+ 2024 are left out here: of the cases from then only the quick ones are over yet\.$/);
    }
  });
  it("are held to the same time where too few of the later ones had enough", () => {
    for (const seed of SEEDS) {
      const { lines, compared, note } = say(made(seed, { wait: [30, 30] }), "start", "since");
      expect(note).toBeNull();
      expect(compared.soon?.within?.step).toBe(4);
      expect(lines[0]).toMatch(/^Within [\d.]+ days of their start \d+% of the cases started from 1 Jul 2024 on had come to “Closed”, \d+% of the other cases: no notable difference\. The later ones have not had more time yet/);
      expect(lines).toHaveLength(1);
    }
  });
  it("are told apart where the process did change", () => {
    expect(say(made(1, { wait: [8, 4] }), "start", "since").lines[0]).toMatch(/^Cases started from 1 Jul 2024 on typically take 1\d.* days, the other cases [23]\d.* days\.$/);
    expect(say(made(1, { wait: [30, 15] }), "start", "since").lines.join(" ")).toMatch(/days shorter|^Within [\d.]+ days of their start [\d]+% of the cases started from 1 Jul 2024 on had come to “Closed”, \d+% of the other cases\. /);
  });
  it("of a list of closed cases are not held to the same time, as it has none that are not over", () => {
    const { lines, compared } = say(made(2, { wait: [30, 30], closed: true }), "start", "since");
    expect(compared.soon).toEqual({ within: null });
    expect(lines).toEqual(["How long cases take does not compare: of those that started late the log has only the quick ones, which are over already."]);
  });
  it("are all there where every case had its time", () => {
    const traces = made(3, { cut: false }), { sides, note, compared } = say(traces, "start", "since");
    expect(note).toBeNull();
    expect(compared.soon).toBeUndefined();
    expect(sides.every(Boolean)).toBe(true);
  });
});

describe("round QD: cases some step of which was on a machine", () => {
  it("are not told as slow for having more steps", () => {
    // Before: "Cases with Machine “M1” typically take …, the other cases …", "…% of them do “Checked” more than once", and so of every machine.
    for (const seed of SEEDS) for (const machine of ["M1", "M2"]) {
      const { lines, compared } = say(made(seed, { cut: false }), "event:Machine", machine);
      expect(compared.groups[0].steps).toBeGreaterThan(compared.groups[1].steps + 0.1);
      expect(compared.steps.some(({ notable, notableAgain }) => notable || notableAgain), `${seed} ${machine}`).toBe(false);
      expect(compared.durationsApart).toBe(false);
      if (compared.asManySteps) expect(lines[0]).toMatch(/^Cases with Machine “M\d” typically take .* days, the other cases .* days, but /);
    }
  });
  it("are where the machine does it", () => {
    for (const seed of SEEDS) {
      const slow = say(made(seed, { cut: false, slow: 2.5 }), "event:Machine", "M1");
      expect(slow.compared.durationsApart, String(seed)).toBe(true);
      expect(slow.lines[0]).toMatch(/^Cases with Machine “M1” typically take [\d.]+ days, the other cases [\d.]+ days\.$/);
      expect(say(made(seed, { cut: false, again: 0.8 }), "event:Machine", "M1").lines.join(" ")).toMatch(/do “Checked” more than once/);
    }
  });
  it("are left as they are where a case stays on one machine", () => {
    const traces = made(1, { cut: false, one: true }), { table } = wholly(logCasesSlices(traces, NAMES));
    // A column with one value a case is not asked of its steps; one that is, but does not change, takes nothing away.
    const holds = (index: number) => traces[index].events[0].attributes!.Machine === "M1", group = { id: "M1", name: { short: "M1", words: "cases with M1" }, holds, inEvent: (index: number) => holds(index) };
    const { sides } = groupSides(table.ids.length, group, null);
    expect(wholly(alikeSidesSlices(traces, NAMES.length, sides, group, null))).toBeNull();
    expect(wholly(alikeSidesSlices(traces, NAMES.length, sides, { ...group, inEvent: undefined }, null))).toBeNull();
  });
});

describe("round QD: the steps two groups go through", () => {
  const log = (paths: readonly (readonly number[])[]) => paths.map((steps, index) => ({ case_id: `c${index}`, attributes: { Shop: index % 2 ? "Nord" : "Süd" }, events: steps.map((activity, at) => ({ activity, timestamp: new Date(B + index * 3_600_000 + at * DAY).toISOString() })) })) as unknown as Trace[];
  // Where they go on from each step is told first: without it, what is left to say.
  const last = (paths: readonly (readonly number[])[]) => { const { compared } = say(log(paths), "case:Shop", "Nord"); return comparisonSentences({ ...compared, next: [] }, [{ short: "Nord", words: "Nord" }, { short: "Süd", words: "Süd" }], { duration: longDuration, share: shareText }).at(-1)!.join(""); };
  it("are in another order only where the same steps are", () => {
    // Nord: 97% to the end, Süd 92%: before, "They go through the same steps about as often, but not in the same order."
    expect(last(Array.from({ length: 4000 }, (_, index) => index % 100 < (index % 2 ? 4 : 16) ? [0, 1, 2, 3] : [0, 1, 2, 3, 4]))).not.toContain("not in the same order");
    expect(last(Array.from({ length: 400 }, (_, index) => index % 10 < (index % 2 ? 8 : 3) ? [0, 2, 1, 3] : [0, 1, 2, 3]))).toContain("same steps about as often, but not in the same order");
  });
});

describe("round QD: groups by a value of single steps, side by side", () => {
  const beside = (traces: Trace[], held = true) => {
    const { table, running } = wholly(logCasesSlices(traces, NAMES)), groupings = wholly(groupingSlices(traces, table, attributeBreakdowns(traces), { measure: calendarSeconds, clock: UTC_CLOCK, duration: longDuration, since: null }));
    const overview = wholly(groupOverviewSlices(table, everyGroup(groupings.find(({ id }) => id === "event:Machine")!), calendarSeconds, false, { running, ...(held ? { traces } : {}) }))!;
    return { overview, lines: overviewSentences(overview, longDuration).map((line) => line.map((run) => typeof run === "string" ? run : run.b).join("")) };
  };
  it("are not told as slow for the many steps of their cases", () => {
    let before = 0;
    for (const seed of SEEDS) {
      const { overview, lines } = beside(made(seed, { cut: false }));
      expect(lines.filter((line) => /(days|hours) (longer|shorter) than|end with/.test(line)), String(seed)).toEqual([]);
      expect(overview.rows.some(({ apart, notable }) => apart || notable.some(Boolean))).toBe(false);
      if (overview.asManySteps) expect(lines[0]).toBe("No group’s cases take longer or shorter than others that go through as many steps. Cases with many steps come to more of the groups, so the groups’ averages are above that of all cases.");
      before += Number(Boolean(overview.asManySteps));
      expect(beside(made(seed, { cut: false }), false).overview.asManySteps).toBeUndefined();
    }
    expect(before).toBeGreaterThan(0);
  });
  it("are told where the machine is slow", () => {
    for (const seed of SEEDS) {
      const { overview, lines } = beside(made(seed, { cut: false, slow: 2.5 }));
      expect(overview.standOut, String(seed)).toEqual(["M1"]);
      expect(lines[0]).toMatch(/^M1: [\d.]+ days on average, [\d.]+ days longer than the other cases/);
    }
  });
  it("are asked only of such values", () => {
    const traces = made(1, { cut: false }), group = { id: "a", name: { short: "a", words: "a" }, holds: () => true };
    expect(wholly(alikeGroupsSlices(traces, NAMES.length, [group], [() => 1], 3))).toBeNull();
    expect(wholly(alikeGroupsSlices(traces, NAMES.length, [], [() => 1], 3))).toBeNull();
  });
});
