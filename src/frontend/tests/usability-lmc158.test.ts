// Round LM-C158: queues of one plant's cases, and steps ever more cases wait for as more come than get done.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, stepStandOutSlices, waitStandOuts } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { endGrouping, type Grouping } from "../src/case-groups";
import { compareSlices, comparisonSentences } from "../src/compare";
import { growingCasesWords, growingSentence, growingTable, growingWaitSlices, growingWorkWords } from "../src/growing-waits";
import { endBoardSentences, endBoardSlices } from "../src/how-they-end";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { stepDurationStandOuts } from "../src/path-reasons";
import { whoDidLines, type HandShare } from "../src/who-did";
import { queueCasesWords, queueCourseSlices, queueSentence, queueTable, queueWaitSlices } from "../src/queue-waits";
import { inShort } from "../src/report";
import { reportFindingSlices, reportTables } from "../src/report-findings";
import { wholly } from "../src/slices";
import { longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2026, 1, 2), NAMES = ["Opened", "Checked", "Tested", "Closed"], SITES = ["Ulm", "Kassel", "Jena"];
/** The same numbers in every run, dealt as by chance. */
const dealer = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
interface Kind {
  seed?: number; days?: number;
  /** How many come a day, by the day. */ perDay?: (day: number) => number;
  /** Test benches of each site, or (one number) of all together; each part takes two hours. */ benches: readonly number[] | number;
  /** The share of the cases that are never closed. */ never?: number;
  /** Only the cases that are through. */ finished?: boolean;
}
/** Parts tested round the clock by nobody the log names; cut off at its last day, as an export is. */
function log({ seed = 1, days = 200, perDay = () => 16, benches, never = 0, finished = false }: Kind) {
  const chance = dealer(seed), exp = (hours: number) => -Math.log(1 - chance()) * hours * HOUR, end = START + days * DAY, came: { opened: number; site: string }[] = [];
  for (let day = 0; day < days; day++) for (let left = perDay(day); left > 0; left--) if (chance() < left) came.push({ opened: START + (day + chance()) * DAY, site: SITES[Math.floor(chance() * 3)] });
  const free = SITES.map((_, at) => new Array<number>(typeof benches === "number" ? benches : benches[at]).fill(0));
  const cases = came.map((one) => ({ ...one, checked: one.opened + exp(0.5), tested: 0 }));
  for (const one of [...cases].sort((a, b) => a.checked - b.checked)) {
    const own = free[typeof benches === "number" ? 0 : SITES.indexOf(one.site)], at = own.indexOf(Math.min(...own));
    one.tested = own[at] = Math.max(one.checked, own[at]) + (1.2 + 1.6 * chance()) * HOUR;
  }
  const traces = cases.map(({ opened, checked, tested, site }, index) => ({ case_id: `T-${index}`, attributes: { site }, events: [opened, checked, tested, ...(chance() < never ? [] : [tested + exp(20)])].flatMap((time, activity) => time <= end ? [{ activity, resource: "", timestamp: new Date(time).toISOString(), attributes: {} }] : []) }))
    .filter(({ events }) => events.length && (!finished || events.length === 4)) as unknown as Trace[];
  return { traces, cases: wholly(logCasesSlices(traces, NAMES)) };
}
const queues = (kind: Kind) => wholly(queueWaitSlices(log(kind).cases, UTC_CLOCK, calendarSeconds, null));
const growing = (kind: Kind) => wholly(growingWaitSlices(log(kind).cases, UTC_CLOCK, calendarSeconds, null));

describe("a queue of some of the cases", () => {
  const ulm: Kind = { benches: [1, 4, 4], perDay: (day) => day % 30 < 8 ? 45 : 22 };
  it("is told of the plant whose cases queue, with its own numbers", () => {
    const { cases } = log(ulm), [item, ...more] = queues(ulm);
    expect(more).toEqual([]);
    expect(item.where).toEqual({ label: "site", values: ["Ulm"] });
    expect(plainText(queueSentence(item, NAMES, longDuration))).toMatch(/^Once more than \d+ cases wait for “Tested” with site “Ulm”, the next one typically waits /);
    expect(queueCasesWords(item, NAMES)).toBe(`cases with site “Ulm” that came to wait for “Tested” behind more than ${item.cut} others`);
    const site = [...cases.table.columns!.values()].find(({ label }) => label === "site")!;
    expect(new Set(Array.from(item.ids, (index) => site.values[site.of[index]]))).toEqual(new Set(["Ulm"]));
    expect(Math.max(...wholly(queueCourseSlices(cases.table, item))!.counts)).toBe(item.most);
    const table = queueTable([item], NAMES, false);
    expect([...table.rows][0]).toHaveLength(table.columns.length);
  });
  it("is told of the step where all share it, and of nothing where nobody queues", () => {
    expect(queues({ benches: 2, perDay: (day) => day % 30 < 8 ? 40 : 14 }).map(({ step, where }) => [step, where])).toEqual([[2, undefined]]);
    for (let seed = 1; seed < 5; seed++) expect(queues({ seed, benches: [6, 6, 6], perDay: (day) => day % 30 < 8 ? 45 : 22 })).toEqual([]);
  });
});

describe("ever more cases waiting", () => {
  const behind: Kind = { benches: 2, perDay: (day) => day < 90 ? 17 : 30 };
  it("says since when, how many wait and what comes and gets done", () => {
    const { traces, cases } = log(behind), [item, ...more] = growing(behind);
    expect(more).toEqual([]);
    expect(item.step).toBe(2);
    expect(Math.abs(item.since - (START + 90 * DAY))).toBeLessThan(6 * DAY);
    // Those that came as far as the check, and no further.
    expect(item.ids).toHaveLength(traces.filter(({ events }) => events.length === 2).length);
    expect(item.waiting[1]).toBe(item.ids.length);
    expect(item.course.counts.at(-1)).toBe(item.ids.length);
    expect(plainText(growingSentence(item, NAMES, UTC_CLOCK, longDuration))).toMatch(/^More cases come to “Tested” than get done: \d+ waited for it at the end of the log, (about \d+|hardly any) until \d+ (?:Apr|May) 2026\. Since then about (29|30|31) a day came and 2[3-5] were done; those done last had typically waited [\d.]+ days, those before [\d.]+ hours\.$/);
    expect(growingWorkWords(item, longDuration)).toMatch(/^Cases waiting for it\. At 2[3-5] a day, the \d+ are the work of [\d.]+ (days|weeks)\.$/);
    expect(growingCasesWords(item, NAMES)).toBe("cases that waited for “Tested” at the end of the log");
    const table = growingTable([item], NAMES, false);
    expect([...table.rows][0]).toHaveLength(table.columns.length);
    expect(cases.table.ids).toHaveLength(traces.length);
  });
  it("says that it was so all along", () => {
    const [item] = growing({ benches: 2, perDay: () => 30 });
    expect(item.always).toBe(true);
    expect(plainText(growingSentence(item, NAMES, UTC_CLOCK, longDuration))).toContain("waited for it at the end of the log, and they became more all the time. About ");
  });
  it("is no news where they are got through, are never closed, or the log has finished cases only", () => {
    for (let seed = 1; seed < 5; seed++) {
      expect(growing({ seed, benches: 2, perDay: () => 21 })).toEqual([]);
      expect(growing({ seed, benches: 3, perDay: (day) => day < 90 ? 10 : 28 })).toEqual([]);
      expect(growing({ seed, benches: 3, perDay: () => 20, never: 0.25 })).toEqual([]);
      expect(growing({ ...behind, seed, finished: true })).toEqual([]);
    }
  });
  it("comes first among what a log says, and not of a filtered one", () => {
    const { traces } = log(behind), count = (at: number) => traces.filter(({ events }) => events.length > at).length, variants = [4, 3, 2, 1].map((long) => ({ activities: [0, 1, 2, 3].slice(0, long), count: traces.filter(({ events }) => events.length === long).length })).filter((variant) => variant.count);
    const data = { dataset: "parts.csv", trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0), activities: NAMES.map((name, at) => ({ name, count: count(at), start_count: at ? 0 : traces.length, end_count: count(at) - count(at + 1), rework_cases: 0 })), edges: [], variants, resources: { resources: [] }, traces } as unknown as MineraExport;
    const request = { data, traces, working: { on: false, text: "" }, map: null, mapNote: null }, findings = wholly(reportFindingSlices(request)), [first] = inShort(findings).shown;
    expect(first.at).toEqual({ view: "timing", kind: "news", part: "Where ever more cases wait" });
    expect(plainText(first.text)).toMatch(/^More cases come to “Tested” than get done: /);
    expect(reportTables(request, findings, new Set(["differences"])).map(({ name }) => name)).toContain("Ever more waiting");
    expect(wholly(reportFindingSlices({ ...request, allCases: 9000 })).growing).toEqual([]);
  });
});

describe("findings that were chance, half the truth or told twice", () => {
  const HOURS = (...at: number[]) => at.map((hour) => new Date(START + hour * HOUR).toISOString()), percent = (part: number, whole: number) => `${Math.round(100 * part / whole)}%`;
  const made = (size: number, of: (index: number) => { attributes?: Record<string, string>; steps: readonly (readonly [number, number])[]; starts?: readonly number[] }) => Array.from({ length: size }, (_, index) => { const { attributes = {}, steps, starts } = of(index), at = HOURS(...steps.map(([, hour]) => hour)), from = starts && HOURS(...starts);
    return { case_id: `C-${index}`, attributes, events: steps.map(([activity], place) => ({ activity, resource: "", timestamp: at[place], attributes: from ? { start_timestamp: from[place], ...attributes } : {} })) }; }) as unknown as Trace[];

  it("ask whether the old take longer, not whether those of 62 do", () => {
    // Whoever is 62 takes a sixth less, as by chance; the older half of the ages takes as long as the younger. Of the second log the oldest fifth takes twice as long.
    const visits = (long: (age: number) => number, column = "age") => { const chance = dealer(7); return made(3000, (index) => { const age = 1 + Math.floor(chance() * 95), begin = index, work = (0.6 + 0.3 * chance()) * long(age); return { attributes: { [column]: String(age) }, steps: [[0, begin], [1, begin + 0.2 + work]], starts: [begin, begin + 0.2] }; }); };
    const found = (traces: Trace[]) => stepDurationStandOuts(traces, ["Triage", "Seen by doctor"], { kind: "column", key: "start_timestamp", dayFirst: false }).map(({ reason }) => reason.short);
    expect(found(visits((age) => age === 62 ? 0.8 : 1))).toEqual([]);
    expect(found(visits((age) => age > 75 ? 2 : 1))).toEqual(["age of 80 or more"]);
    // The numbers of machines are their names.
    expect(found(visits((age) => age === 62 ? 0.5 : 1, "machine"))).toEqual(["machine “62”"]);
  });
  it("tell once what goes with one of two ends", () => {
    // Of the two most urgent kinds two in five are admitted, of the least urgent hardly any. Round LM-C173: both are named.
    const names = ["Registered", "Discharged", "Admitted"], ADMITTED = [0.42, 0.4, 0.12, 0.1, 0.02], chance = dealer(3), triage = Uint8Array.from({ length: 4000 }, () => { const one = chance(); return one < 0.03 ? 0 : one < 0.15 ? 1 : one < 0.5 ? 2 : one < 0.8 ? 3 : 4; });
    const { table } = wholly(logCasesSlices(made(4000, (index) => ({ steps: [[0, index], [chance() < ADMITTED[triage[index]] ? 2 : 1, index + 3]] })), names)), running = new Uint8Array(4000);
    const column = { id: "triage", label: "triage", column: true, groups: ADMITTED.map((_, place) => ({ id: String(place), name: { short: String(place), words: `cases with triage “${place + 1}”` }, holds: (index: number) => triage[index] === place })) } as unknown as Grouping;
    const said = endBoardSentences(wholly(endBoardSlices(table, running, endGrouping(table, running)!, [column], UTC_CLOCK, calendarSeconds)), names).map(plainText).filter((line) => line.includes("triage"));
    expect(said).toEqual([expect.stringMatching(/^\d\d% of the cases with triage “2” end with “Admitted”, \d+% of the others; also with “0” \(4\d%\)\.$/)]);
  });
  it("do not take the others for quicker as many of them still run", () => {
    // Refused as quickly as granted, 20 days after they came; of those that came last only the first step is known.
    const traces = made(600, (index) => { const day = 24 * index / 5, chance = (index * 7919 % 101) / 101; return { steps: index >= 420 ? [[0, day], [1, day + 24 + 48 * chance]] : [[0, day], [1, day + 24], [index % 6 ? 2 : 3, day + 24 * (15 + 10 * chance)]] }; });
    const open = new Set(traces.slice(420).map(({ case_id }) => case_id)), found = (unfinished?: () => Generator<undefined, Set<string>>) => wholly(stepStandOutSlices(traces, ["Received", "Checked", "Granted", "Refused"], 5, calendarSeconds, unfinished as never)).map(({ label }) => label);
    expect(found(function* () { return open; })).toEqual([]);
    expect(found(function* () { return new Set<string>(); }).length).toBeGreaterThan(0);
  });
  it("tell a wait of the same cases from one of its ends only", () => {
    // Parcels to Memphis wait a day longer for customs. The depot is where a parcel is at each step.
    const chance = dealer(5), DEPOTS = ["Memphis", "Ulm", "Jena", "Osaka"], any = () => DEPOTS[Math.floor(chance() * 4)], goes = Array.from({ length: 1200 }, any);
    const traces = made(1200, (index) => { const left = index + 20 + 30 * chance(), here = left + (goes[index] === "Memphis" ? 30 : 5) * (0.7 + 0.6 * chance()); return { attributes: { goes: goes[index] }, steps: [[0, index], [1, left], [2, here], [3, here + 10 + 5 * chance()]] }; });
    traces.forEach(({ events }, index) => { events.forEach((event, place) => { event.attributes = { depot: place ? goes[index] : any() }; }); });
    const found = waitStandOuts(traces, attributeBreakdowns(traces), ["Sent", "Arrived", "Cleared", "Delivered"]);
    expect(found.map(({ step, direction, neighbour }) => [step, direction, neighbour])).toEqual([[2, "before", 1]]);
  });
  it("say who does a step where enough of the cases come to it", () => {
    const hand = (of: readonly [number, number]): HandShare => ({ step: 0, who: "Amy", cases: [of[0], Math.round(of[1] / 3)], of, notable: true }), said = (of: readonly [number, number]) => whoDidLines([hand(of)], [400, 4000], ["Solved"], "the other cases", percent).length;
    expect([said([20, 900]), said([120, 900])]).toEqual([0, 1]);
  });
  it("do not hold how long cases took that still run against those that are through", () => {
    const names = ["Received", "Checked", "Granted"], traces = made(400, (index) => ({ steps: index < 100 ? [[0, 2000 + index], [1, 2010 + index]] : [[0, index], [1, index + 10], [2, index + 600]] })), { table } = wholly(logCasesSlices(traces, names));
    const lines = (running: Uint8Array) => comparisonSentences(wholly(compareSlices(table, Uint8Array.from({ length: 400 }, (_, index) => index < 100 ? 1 : 2), calendarSeconds, [], null, null, [], running))!, [{ short: "Shown", words: "the cases shown" }, { short: "Left out", words: "the cases left out" }], { duration: longDuration, share: percent }).map(plainText);
    expect(lines(Uint8Array.from({ length: 400 }, (_, index) => index < 97 ? 1 : 0))[0]).toBe("97% of the cases shown probably still run, none of the cases left out: how long they have taken so far does not compare.");
    expect(lines(Uint8Array.from({ length: 400 }, (_, index) => index < 97 ? 1 : 0)).join(" ")).not.toMatch(/typically|On average/);
    expect(lines(new Uint8Array(400))[0]).toBe("The cases shown typically take 10 hours, as none of them comes to “Granted”; the cases left out typically take 25 days, and 100% of them come to “Granted”.");
  });
});
