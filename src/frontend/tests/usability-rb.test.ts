// Round RB: "In short" tells one cause once, a slow person who is the only one for their cases is named, and a sentence of Resources keeps its cases.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { casesTogether, handsNextCases, slowHandsCases } from "../src/hands-cases";
import { handsNextSentence, type HandsNext } from "../src/hands-next";
import { changesInBrief, logChangeSlices } from "../src/log-changes";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { inShort, type SummaryItem } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { resourceWaitSlices, slowHandsSentences } from "../src/resource-waits";
import { wholly } from "../src/slices";
import { longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";
import { oddLines, type OddCases } from "../src/usual-lines";
import { weekTimeSlices } from "../src/week-times";

/** The same numbers on every run. */
const drawn = (seed: number) => () => { seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff; return seed / 0x80000000; };
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6, 8);
type Step = readonly [step: number, at: number, who?: string];
const trace = (id: string, steps: readonly Step[], attributes: Record<string, string> = {}) => ({ case_id: id, attributes: {}, events: steps.map(([activity, at, resource = null]) => ({ activity, timestamp: new Date(at).toISOString(), resource, attributes })) }) as unknown as Trace;
const casesOf = (traces: readonly Trace[], names: readonly string[]) => wholly(logCasesSlices(traces, names, null));
const exported = (traces: readonly Trace[], names: readonly string[]): MineraExport => {
  const variants = new Map<string, number>(), people = new Map<string, number>();
  for (const { events } of traces) { const key = events.map(({ activity }) => activity).join(); variants.set(key, (variants.get(key) ?? 0) + 1); for (const { resource } of events) if (resource) people.set(resource, (people.get(resource) ?? 0) + 1); }
  return { dataset: "log", activities: names.map((name) => ({ name, count: 1, start_count: 0, end_count: 0 })), edges: [], trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0),
    resources: { resources: [...people].map(([name, count]) => ({ name, count })) }, variants: [...variants].sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ count, activities: key.split(",").map(Number) })) } as unknown as MineraExport;
};
const briefly = (traces: readonly Trace[], names: readonly string[]) => inShort(wholly(reportFindingSlices({ data: exported(traces, names), traces, working: { on: false, text: "" }, map: null, mapNote: null } as never))).shown;

describe("round RB: somebody who is the only one for their cases", () => {
  const NAMES = ["Reported", "Quote received", "Quote approved", "Completed"], APPROVES: Record<string, string> = { North: "P. Okafor", South: "R. Lind", East: "R. Lind", West: "M. Sato" }, PEOPLE = ["P. Okafor", "R. Lind", "M. Sato"];
  /** Each district's quotes are approved by its own person; with `helps` R. Lind does a third of the North's too, as slowly as `theirs` says. */
  const quotes = (slower: number, helps?: number) => { const draw = drawn(9); return Array.from({ length: 900 }, (_, index) => {
    const district = ["North", "South", "East", "West"][Math.floor(draw() * 4)], other = helps !== undefined && district === "North" && draw() < 1 / 3, at = START + index * DAY / 4, received = at + (1 + draw()) * DAY;
    const approved = received + (1 + draw()) * DAY * (district !== "North" ? 1 : other ? helps : slower);
    return trace(`R${index}`, [[0, at, "Desk"], [1, received, "Firm"], [2, approved, other ? "R. Lind" : APPROVES[district]], [3, approved + 20 * DAY, "Firm"]], { District: district });
  }); };
  const waits = (traces: Trace[]) => wholly(resourceWaitSlices(casesOf(traces, NAMES), calendarSeconds))!.slow.filter(({ step }) => step === 2);
  it("is named, and that nobody else does it there", () => {
    const slow = waits(quotes(4));
    expect(slow).toHaveLength(1);
    expect(slow[0].only).toEqual({ label: "District", values: ["North"] });
    expect(slowHandsSentences(slow, PEOPLE, NAMES, longDuration).map(plainText)[0]).toMatch(/^“Quote approved” waits longer for P\. Okafor \(typically [\d.]+ days\) than for the others who do it \([\d.]+ days\)\. Nobody else does it for cases with District “North”, so these may wait longer whoever does it\.$/);
  });
  it("is not where it is little longer", () => { expect(waits(quotes(1.3))).toEqual([]); });
  it("is told as before where others do it there too, and are quicker", () => { const [slow] = waits(quotes(4, 1)); expect(slow.people.map(({ name }) => name.toLowerCase())).toEqual(["p. okafor"]); expect(slow.only).toBeUndefined(); });
  it("is told as hardly anybody else, where somebody stands in now and then", () => {
    const traces = quotes(4), first = traces.findIndex(({ events }) => events[2].resource === "P. Okafor"); traces[first] = { ...traces[first], events: traces[first].events.map((event, at) => at === 2 ? { ...event, resource: "R. Lind" } : event) };
    expect(plainText(slowHandsSentences(waits(traces), PEOPLE, NAMES, longDuration)[0])).toContain("Hardly anybody else does it for cases with District “North”");
  });
  it("is nobody's doing where two share the district, and both take as long", () => {
    let at = 0; const traces = quotes(4).map((trace) => trace.events[2].resource === "P. Okafor" && at++ % 2 ? { ...trace, events: trace.events.map((event, step) => step === 2 ? { ...event, resource: "N. Adeyemi" } : event) } : trace);
    expect(waits(traces)).toEqual([]);
  });
  it("is nobody's doing where the others take as long there", () => { expect(waits(quotes(4, 4)).flatMap(({ people }) => people)).toEqual([]); });
  it("is among the first lines, with the cases to keep, and the district is no second line", () => {
    const traces = quotes(4), lines = briefly(traces, NAMES), told = lines.filter(({ text }) => /Okafor/.test(plainText(text as never)));
    expect(told).toHaveLength(1);
    expect(told[0].cases!.count).toBe(traces.filter(({ events }) => events[2].resource === "P. Okafor").length);
    expect(lines.filter(({ text }) => /^Cases with District “North” typically wait/.test(plainText(text as never)))).toEqual([]);
  });
});

describe("round RB: the cases a sentence of Resources is about", () => {
  const NAMES = ["Opened", "Resolved", "Confirmed", "Closed"], WHO = ["Ann", "Ben"];
  const traces = Array.from({ length: 200 }, (_, index) => { const at = START + index * DAY, who = WHO[index % 2], skips = who === "Ben" ? index % 4 === 1 : index % 40 === 0;
    return trace(`T${index}`, [[0, at, "Desk"], [1, at + DAY, who], ...(skips ? [] : [[2, at + 2 * DAY, "Desk"] as const]), [3, at + 3 * DAY, "Desk"]]); });
  const { table } = casesOf(traces, NAMES), steps = (place: number) => traces[place].events.map(({ activity }) => activity);
  const next = (more: Partial<HandsNext>): HandsNext => ({ step: 1, then: 3, people: [{ name: "ben", times: 50, of: 100 }], others: { times: 5, of: 100 }, ...more });
  it("are those in which they did the step", () => {
    const found = wholly(slowHandsCases({ step: 1, people: [{ name: "ben", typical: 2, times: 100 }] }, table))!;
    expect(found.words).toBe("cases with “Resolved” by Ben");
    expect(Array.from(found.places)).toEqual(traces.flatMap((_, index) => index % 2 ? [index] : []));
    // Of all cases keeping them would change nothing.
    expect(wholly(slowHandsCases({ step: 0, people: [{ name: "desk", typical: 2, times: 200 }] }, table))).toBeNull();
  });
  it("are those that go on that way after somebody's work, as many as the sentence says", () => {
    const item = next({}), found = wholly(handsNextCases(item, table))!;
    expect(found.words).toBe("cases with “Closed” after “Resolved” by Ben");
    expect(found.places).toHaveLength(item.people[0].times);
    for (const place of found.places) expect([traces[place].events[1].resource, steps(place)]).toEqual(["Ben", [0, 1, 3]]);
  });
  it("are those that go straight on where a step is left out", () => {
    const item = next({ skips: 2 }), found = wholly(handsNextCases(item, table))!;
    expect(plainText(handsNextSentence(item, WHO, NAMES))).toMatch(/^“Confirmed” is left out more often after “Resolved” by Ben \(50% of the cases\)/);
    expect(found).toMatchObject({ words: "cases that go straight from “Resolved” by Ben to “Closed”" });
    expect(found.places).toHaveLength(50);
  });
  it("are none where the sentence is of what comes less often", () => { expect(wholly(handsNextCases(next({ less: true }), table))).toBeNull(); expect(wholly(handsNextCases(next({ own: true }), table))).toBeNull(); });
  it("are kept together where a sentence is about two steps", () => {
    const [a, b] = [[1, 3, 5], [3, 4]].map((places, at) => ({ places: Int32Array.from(places), words: `cases with “${NAMES[at]}” by Ben` }));
    expect(casesTogether([a, b], 10)).toEqual({ places: Int32Array.from([1, 3, 4, 5]), words: "cases with “Opened” by Ben or with “Resolved” by Ben" });
    expect(casesTogether([a], 10)).toBe(a);
    expect(casesTogether([a, null], 10)).toBeNull();
    // Together they are all there are.
    expect(casesTogether([a, { places: Int32Array.from([0, 2, 4]), words: "cases with “Closed”" }], 6)).toBeNull();
  });
});

describe("round RB: one cause is told once", () => {
  const NAMES = ["Applied", "Checked", "Papers asked for", "Decided"];
  it("of a step fewer cases go through, that fewer do it twice is of little weight", () => {
    const draw = drawn(12), since = START + 200 * DAY, traces = Array.from({ length: 3000 }, (_, index) => {
      const at = START + index * DAY / 8, asked = draw() < (at < since ? 0.45 : 0.15), twice = asked && draw() < (at < since ? 0.5 : 0.25), end = at + (90 + 20 * draw()) * HOUR, way = [0, 1, ...(asked ? [2] : []), ...(twice ? [2] : []), 3];
      return trace(`A${index}`, way.map((step, place) => [step, step === 3 ? end : at + place * (10 + 6 * draw()) * HOUR]));
    });
    const cases = casesOf(traces, NAMES), periods = wholly(periodOverviewSlices(cases, UTC_CLOCK, calendarSeconds)), changes = wholly(logChangeSlices(traces, cases, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], null, periods));
    const lines = changesInBrief(periods, changes, NAMES, longDuration), of = (what: RegExp) => lines.filter(({ text }) => what.test(plainText(text)));
    expect(of(/more than once/).map(({ slight }) => slight)).toEqual([true]);
    expect(of(/go through “Papers asked for”/).map(({ slight }) => slight)).toEqual([undefined]);
  });
  it("cases told of by another value they have are not told of by this one", () => {
    const found: OddCases = { kind: "way", cases: [1, 2, 3], of: 30, over: null, often: { label: "Contractor", value: "DryHomes", broken: 3, of: 4, others: { broken: 0, of: 26 } } as unknown as OddCases["often"] }, told = (also?: string[]): SummaryItem[] => [{ at: { view: "log" }, text: ["30% of the cases with ", { b: "Trade “Damp and mould”" }, " are reported again."], ...(also ? { also } : {}) }];
    expect(oddLines([found], told())).toHaveLength(1);
    expect(oddLines([found], told(["Contractor “DryHomes”"]))).toEqual([]);
  });
  it("of a kind that takes over a night anyway, no hour of the day is told", () => {
    // Routine jobs wait 10 hours, urgent ones two: what comes after 11:00 lies until the next morning.
    const names = ["Reported", "Triaged"], draw = drawn(4), log = Array.from({ length: 2400 }, (_, index) => {
      const urgent = draw() < 0.3, day = START - 8 * HOUR + Math.floor(index / 12) * DAY, at = day + (7 + 10 * draw()) * HOUR; let done = at + (urgent ? 1 + draw() : 9 + 2 * draw()) * HOUR;
      if ((done - day) / HOUR > 19) done += 12 * HOUR;
      return trace(`J${index}`, [[0, at, "Desk"], [1, done, "Desk"]], { Priority: urgent ? "Urgent" : "Routine" });
    });
    const told = wholly(weekTimeSlices(casesOf(log, names), UTC_CLOCK, calendarSeconds, false));
    expect(told.filter((item) => JSON.stringify(item).includes("Routine"))).toEqual([]);
  });
});

describe("round RB: a contractor who has to come again", () => {
  const NAMES = ["Reported", "Visit made", "Follow-up needed", "Completed"], FIRMS = ["Plumbline", "Dyer", "Warmfix", "Volt"];
  it("is told of once", () => {
    const draw = drawn(31), since = START + 150 * DAY, traces = Array.from({ length: 1900 }, (_, index) => {
      const firm = FIRMS[Math.floor(draw() * 4)], start = START + index * DAY / 4.5, chance = firm === "Plumbline" && start >= since ? 0.5 : 0.1; let at = start;
      const go = (step: number): Step => [step, at += (step === 1 ? 5 + 4 * draw() : 0.5 + draw()) * DAY, step ? firm : "Desk"], steps: Step[] = [[0, at, "Desk"], go(1)];
      for (let visits = 1; visits < 4 && draw() < chance; visits++) steps.push(go(2), go(1));
      return trace(`R${index}`, [...steps, go(3)], { Contractor: firm });
    });
    const lines = briefly(traces, NAMES), of = (what: RegExp) => lines.filter(({ text }) => what.test(plainText(text as never)));
    expect(of(/Plumbline.*more cases going through “Follow-up needed”/)).toHaveLength(1);
    // Only where nothing else is left to say.
    const again = of(/Plumbline.*more than once/);
    expect(again.map(({ at }) => at?.kind)).toEqual(["slight"]);
    expect(lines.indexOf(again[0])).toBeGreaterThan(0);
  });
});
