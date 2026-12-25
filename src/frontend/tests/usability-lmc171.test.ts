// Round LM-C171: what comes of a step by the hour or weekday it was done at, alone or with a value, a step done again by what or who did it first, a bare "Name" as who did each step, and filters that are not told as news.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, standOuts, wholeLogCounts } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { causeSentence, combinedCauseSlices, type CombinedCause } from "../src/combined-causes";
import { compareSlices, comparisonSentences, type GroupName, type Pair } from "../src/compare";
import { nameBeside, resourceBeside } from "../src/csv-column-guess";
import { handsNextSentence, handsNextSlices } from "../src/hands-next";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";
import { weekCasesWords, weekSentence, weekTimeSlices } from "../src/week-times";

const HOUR = 3_600_000, NAMES = ["Asked for", "Planned", "Put in", "Rolled back", "Checked", "Closed"], PEOPLE = ["Ann", "Bo", "Cy"];
const randomly = (seed: number) => () => { let t = seed += 0x6D2B79F5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
/** How a change is put in: on which weekday (0 is Sunday), at what hour, to which system, with which tool and by whom. */
interface Put { day: number; hour: number; system: string; tool: string; who: string }
/** 1,500 changes put in at any time: how many of them are `rolled` back afterwards, and how many are put in a second time (`again`). */
function changes(rolled: (put: Put) => number, again: (put: Put) => number = () => 0, seed = 5): Trace[] {
  const next = randomly(seed), pick = <T,>(from: readonly T[]) => from[Math.floor(next() * from.length)];
  return Array.from({ length: 1500 }, (_, index) => {
    const events: Trace["events"] = [], system = pick(["Database", "Network", "Web"]);
    let at = Date.UTC(2026, 0, 5) + next() * 200 * 24 * HOUR;
    const add = (activity: number, hours: number, resource = pick(PEOPLE), attributes = {}) => { at += -Math.log(1 - next()) * hours * HOUR; events.push({ activity, resource, timestamp: new Date(at).toISOString(), attributes } as Trace["events"][number]); };
    add(0, 0); add(1, 30);
    const tool = pick(["Helm", "Script", "Wizard"]), who = pick(PEOPLE);
    add(2, 40, who, { Tool: tool });
    const put = { day: new Date(at).getUTCDay(), hour: new Date(at).getUTCHours(), system, tool, who };
    if (next() < rolled(put)) add(3, 5);
    else if (next() < again(put)) add(2, 10, pick(PEOPLE), { Tool: pick(["Helm", "Script", "Wizard"]) });
    add(4, 20); add(5, 30);
    return { case_id: `C${index}`, attributes: { System: system }, events } as unknown as Trace;
  });
}
const cases = (traces: Trace[]) => wholly(logCasesSlices(traces, NAMES));
const combined = (traces: Trace[]) => wholly(combinedCauseSlices(traces, cases(traces), attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds));
const told = (found: readonly CombinedCause[]) => found.map((item) => plainText(causeSentence(item, NAMES, longDuration)));
const byWeek = (traces: Trace[]) => wholly(weekTimeSlices(cases(traces), UTC_CLOCK, calendarSeconds)).filter((item) => item.kind === "step" && item.at !== undefined);
const said = (traces: Trace[]) => byWeek(traces).map((item) => plainText(weekSentence(item, NAMES, longDuration)));
const weekend = ({ day }: Put) => day % 6 === 0, night = ({ hour }: Put) => hour >= 22 || hour < 6;
const putIn = (trace: Trace) => { const at = new Date(trace.events.find(({ activity }) => activity === 2)!.timestamp!); return { day: at.getUTCDay(), hour: at.getUTCHours() } as Put; };
const has = (trace: Trace, step: number) => trace.events.some(({ activity }) => activity === step);

describe("round LM-C171: what comes of a step by when it was done", () => {
  it("names the hours, over midnight too, with the cases it is true of", () => {
    const traces = changes((put) => night(put) ? 0.35 : 0.06), [item] = byWeek(traces);
    expect(said(traces)).toEqual([expect.stringMatching(/^\d+% of the cases with “Put in” between 2[123]:00 and [567]:00 go through “Rolled back”, \d+% of the others\.$/)]);
    expect(weekCasesWords(item, NAMES)).toMatch(/“Put in” between 2[123]:00 and [567]:00/);
    const { from, length } = item.window, own = traces.map((trace, index) => ({ index, trace })).filter(({ trace }) => (putIn(trace).hour - from + 24) % 24 < length);
    expect([...item.ids].sort((a, b) => a - b)).toEqual(own.map(({ index }) => index));
    expect(item.kind === "step" && item.held[0]).toBe(own.filter(({ trace }) => has(trace, 3)).length);
    expect(item.cases[0]).toBe(own.length);
  });
  it("names a weekend together with the one kind of cases it goes wrong for", () => {
    const traces = changes((put) => weekend(put) && put.system === "Database" ? 0.5 : 0.06), found = combined(traces);
    expect(told(found)[0]).toMatch(/^\d+% of the cases with .*System “Database”.*“Put in” (?:at|on) .*weekend.* go through “Rolled back”; |^\d+% of the cases with .*“Put in” .*weekend.*System “Database”.* go through “Rolled back”; /);
    const own = traces.map((trace, index) => ({ trace, index })).filter(({ trace }) => weekend(putIn(trace)) && trace.attributes!.System === "Database");
    expect([...found[0].ids].sort((a, b) => a - b)).toEqual(own.map(({ index }) => index));
    expect(found[0].comes).toMatchObject({ cases: own.length, held: own.filter(({ trace }) => has(trace, 3)).length });
  });
  it("names the afternoons of one weekday", () => {
    const traces = changes(({ day, hour }) => day === 5 && hour >= 12 && hour < 20 ? 0.6 : 0.05);
    expect(told(combined(traces))[0]).toMatch(/^\d+% of the cases with .*“Put in” on a Friday between 1[0-4]:00 and (?:19|2[012]):00 go through “Rolled back”/);
  });
  it("says that a step has to be done again after such an hour", () => {
    expect(said(changes(() => 0, (put) => night(put) ? 0.35 : 0.05))).toEqual([expect.stringMatching(/^\d+% of the cases with “Put in” between .* do it more than once, \d+% of the others\.$/)]);
  });
  it("says nothing where it goes wrong at any time", () => {
    for (const seed of [1, 2, 3]) { const traces = changes(() => 0.12, () => 0.08, seed); expect(said(traces)).toEqual([]); expect(told(combined(traces))).toEqual([]); }
  });
});

describe("round LM-C171: a step done again by what or who did it first", () => {
  it("names the tool of the first time, not that of the second", () => {
    const traces = changes(() => 0, ({ tool }) => tool === "Script" ? 0.4 : 0.05), [item] = combined(traces);
    expect(told([item])[0]).toMatch(/^\d+% of the cases with Tool “Script” on “Put in” do “Put in” more than once, \d+% of the others\.$/);
    const own = traces.filter(({ events }) => (events.find(({ activity }) => activity === 2)!.attributes as Record<string, string>).Tool === "Script");
    expect(item.comes).toMatchObject({ cases: own.length, held: own.filter(({ events }) => events.filter(({ activity }) => activity === 2).length > 1).length });
  });
  it("says after whom, in words that say what is done again", () => {
    const { table, running } = cases(changes(() => 0, ({ who }) => who === "Bo" ? 0.45 : 0.05));
    const lines = wholly(handsNextSlices(table, running, new Set())).map((item) => plainText(handsNextSentence(item, PEOPLE, NAMES)));
    expect(lines).toContainEqual(expect.stringMatching(/^“Put in” is done again (?:later|right away) more often after Bo \(\d+% of the times\) than after the others \(\d+%\)\.$/));
  });
});

describe("round LM-C171: a bare name as who did each step", () => {
  const roles = { caseColumn: "Case", activityColumn: "Step", timestampColumn: "Time" };
  const rows = (name: (index: number, step: number) => string) => Array.from({ length: 60 }, (_, index) => ["Open", "Check", "Close"].map((step, at) => [String(index), step, `2026-03-01 0${at + 1}:00`, name(index, at)])).flat();
  const people = ["Anna Schmidt", "Ben Weber", "Carla Vogt", "David Lang"];
  it("is read where it changes from step to step and names people", () => {
    for (const header of ["Name", "Full name", "Nom"]) expect(nameBeside(["Case", "Step", "Time", header], rows((index, step) => people[(index + step) % 4]), roles)).toBe(header);
    expect(nameBeside(["Case", "Step", "Time", "Login"], rows((index, step) => ["aschmidt", "bweber", "cvogt", "dlang"][(index + step) % 4]), roles)).toBe("Login");
    expect(resourceBeside(["Case", "Step", "Time", "Name"], rows((index, step) => people[(index + step) % 4]), roles)).toBe("Name");
  });
  it("is not where it is the customer's, a thing's or a picked one stands already", () => {
    expect(nameBeside(["Case", "Step", "Time", "Name"], rows((index) => people[index % 4]), roles)).toBeNull();
    expect(nameBeside(["Case", "Step", "Time", "Name"], rows((index, step) => ["Bolt M8", "Nut M8", "Washer 3", "Plate 20x30"][(index + step) % 4]), roles)).toBeNull();
    expect(nameBeside(["Case", "Step", "Time", "Name"], rows((index, step) => people[(index + step) % 4]), { ...roles, resourceColumn: "By" })).toBeNull();
  });
});

describe("round LM-C171: what the filters say is no news", () => {
  const traces = changes((put) => weekend(put) && put.system === "Database" ? 0.5 : 0.06), left = (trace: Trace) => weekend(putIn(trace)) && trace.attributes!.System === "Database";
  const shown = traces.filter((trace) => !left(trace)), filters = ["without the cases with System “Database” and “Put in” at the weekend"];
  it("in the Event log's values more and less common", () => {
    const own = attributeBreakdowns(shown), whole = wholeLogCounts(traces, attributeBreakdowns(traces)), labels = (words?: string[]) => standOuts(shown, own, whole, NAMES, 5, words).map(({ label }) => label);
    expect(labels().some((label) => label.startsWith("System"))).toBe(true);
    expect(labels(filters).filter((label) => label.startsWith("System"))).toEqual([]);
  });
  it("in what sets the cases shown apart", () => {
    const { table } = cases(traces), found = wholly(compareSlices(table, Uint8Array.from(traces, (trace) => left(trace) ? 2 : 1), calendarSeconds))!;
    const names: Pair<GroupName> = [{ short: "Shown", words: "the cases shown" }, { short: "Left out", words: "the others" }];
    const lines = (keptBy: string[]) => comparisonSentences(found, names, { duration: longDuration, share: (part, all) => `${Math.round(100 * part / all)}%`, keptBy }).map(plainText).join("\n");
    expect(lines([])).toContain("are cases with System “");
    expect(lines(filters)).not.toContain("are cases with System “");
    expect(lines(filters)).toContain("go through “Rolled back”");
  });
});

describe("round LM-C171: the log in short", () => {
  it("opens with what goes wrong several times as often, before the most common path", () => {
    const traces = changes((put) => weekend(put) && put.system === "Database" ? 0.4 : 0.05);
    const paths = new Map<string, number>();
    for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); paths.set(path, (paths.get(path) ?? 0) + 1); }
    const variants = [...paths].sort((a, b) => b[1] - a[1]).map(([path, count]) => ({ activities: path.split(",").map(Number), count }));
    const data = { trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0), activities: NAMES.map((name) => ({ name })), variants } as unknown as MineraExport;
    const lines = inShort(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null }))).shown.map(({ text }) => plainText(text));
    const at = (words: RegExp) => lines.findIndex((line) => words.test(line));
    expect(at(/weekend.*go through “Rolled back”/)).toBeGreaterThanOrEqual(0);
    expect(at(/weekend.*go through “Rolled back”/)).toBeLessThan(at(/the most common path/));
    expect(lines.join("\n")).not.toMatch(/1 of the \d+ different paths/);
  });
});
