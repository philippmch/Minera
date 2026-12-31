// Round RU: cases that take longer the more is done in them, whatever it is; and an app that asks no other server for its typefaces.
import { describe, expect, it } from "vitest";
import { stepStandOuts, stepStandOutTable } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { caseSpanSlices, longByStepsOf } from "../src/case-groups";
import { compareCases, comparisonSentences, type CaseSides, type GroupName, type Pair } from "../src/compare";
import { longByStepsSlices } from "../src/long-by-steps";
import { noUsualWay, usualPaths } from "../src/model-paths";
import { logCasesSlices } from "../src/over-time";
import { plainText } from "../src/log-parts";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { mostSlowWords, reasonWords, slowCaseSlices } from "../src/slow-where";
import type { Trace } from "../src/types";

const nodeModule = (name: string): Promise<unknown> => import(/* @vite-ignore */ name);
const { existsSync, readdirSync, readFileSync } = await nodeModule("node:fs") as { existsSync(path: URL): boolean; readdirSync(path: URL): string[]; readFileSync(path: URL, encoding: string): string };

/** The same numbers every time. */
const random = (seed: number) => () => { seed = seed * 1103515245 + 12345 & 0x7fffffff; return seed / 0x7fffffff; };
const HOUR = 3_600_000, START = Date.UTC(2024, 0, 1), TESTS = ["Sodium", "Potassium", "Creatinine", "Urea", "Albumin", "Glucose", "Ward round", "Medication"], NAMES = ["Admission", ...TESTS, "Discharge", "Surgery"];
const words = (seconds: number) => `${Math.round(seconds / 360) / 10} hours`;
/** Stays of 3 to 60 steps in any order, some two hours each; `surgery`: one in eight has an operation too, after which nothing happens for three days. */
function stays(size: number, surgery = false): Trace[] {
  const next = random(7);
  return Array.from({ length: size }, (_, at) => {
    const steps = 1 + Math.floor(58 * next() ** 2), path = [0, ...Array.from({ length: steps }, () => 1 + Math.floor(TESTS.length * next())), 9];
    if (surgery && at % 8 === 0) path.splice(1 + Math.floor(steps * next()), 0, 10);
    let time = START + at * 5 * HOUR;
    return { case_id: `P${at}`, events: path.map((activity, place) => ({ activity, timestamp: new Date(time += place ? (path[place - 1] === 10 ? 72 : 0) * HOUR + 4 * HOUR * next() : 0).toISOString(), resource: "Ann", attributes: {} })) };
  });
}
/** Applicants who come further than others: each stage is reached once and takes its days. */
const applicants = (size: number): Trace[] => { const next = random(3); return Array.from({ length: size }, (_, at) => {
  const far = 2 + Math.floor(8 * next());
  let time = START + at * HOUR;
  return { case_id: `A${at}`, events: Array.from({ length: far }, (_, activity) => ({ activity, timestamp: new Date(time += activity ? (24 + 48 * next()) * HOUR : 0).toISOString(), resource: "Ann", attributes: {} })) };
}); };
/** What the page asks the findings of. */
const askedOf = (traces: readonly Trace[]) => {
  const paths = new Map<string, { activities: number[]; count: number }>(), count = (of: (steps: number[]) => number) => traces.reduce((sum, { events }) => sum + of(events.map(({ activity }) => activity)), 0);
  for (const { events } of traces) { const steps = events.map(({ activity }) => activity), key = steps.join(), own = paths.get(key); if (own) own.count++; else paths.set(key, { activities: steps, count: 1 }); }
  const activities = NAMES.map((name, step) => ({ name, count: count((steps) => steps.filter((own) => own === step).length), start_count: step ? 0 : traces.length, end_count: step === 9 ? traces.length : 0, rework_cases: count((steps) => Number(steps.filter((own) => own === step).length > 1)) }));
  const data = { dataset: "stays.csv", trace_count: traces.length, event_count: count((steps) => steps.length), edges: [], traces, resources: { resources: [] }, variants: [...paths.values()], activities };
  return { data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never;
};
const casesOf = (traces: readonly Trace[]) => wholly(logCasesSlices(traces, NAMES));

describe("cases that take longer the more steps they have (round RU)", () => {
  const log = stays(1500), cases = casesOf(log), { seconds } = wholly(caseSpanSlices(cases.table, calendarSeconds)), found = wholly(longByStepsOf(cases.table, calendarSeconds))!;
  const lengths = log.map(({ events }) => events.length), middle = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1];
  it("says from how many steps on, and what these take beside those with few", () => {
    const sorted = [...lengths].sort((a, b) => a - b), from = sorted[1200], upTo = sorted[300];
    expect(found).toMatchObject({ from, upTo, many: lengths.filter((length) => length >= from).length, few: lengths.filter((length) => length <= upTo).length });
    expect(found.median).toBe(middle([...seconds].filter((_, at) => lengths[at] >= from)));
    expect(found.fewMedian).toBe(middle([...seconds].filter((_, at) => lengths[at] <= upTo)));
    // Going through any of the tests, and doing it again.
    expect(TESTS.map((_, at) => found.nothingMore[1 + at])).toEqual(TESTS.map(() => 1));
    expect(TESTS.map((_, at) => found.nothingMore[NAMES.length + 1 + at])).toEqual(TESTS.map(() => 1));
  });
  it("tells that in place of the single steps on the Event log", () => {
    const told = stepStandOuts(log, NAMES);
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ kind: "many", step: -1, label: `${found.from} steps or more`, cases: found.many, median: found.median, few: { upTo: found.upTo, median: found.fewMedian } });
    expect(told[0].ids).toEqual(log.filter((_, at) => lengths[at] >= found.from).map(({ case_id }) => case_id));
    expect([...stepStandOutTable(told).rows][0][0]).toBe(`${found.from} steps or more`);
  });
  it("still names a step that holds cases up by itself", () => {
    const own = stays(1500, true), told = stepStandOuts(own, NAMES);
    expect(told.map(({ kind, label }) => [kind, label])).toContainEqual(["through", "through “Surgery”"]);
    expect(told.filter(({ label }) => TESTS.some((name) => label.includes(name)))).toEqual([]);
  });
  it("is the reason of the slowest cases, and no test is", () => {
    const slow = wholly(slowCaseSlices(cases, seconds, calendarSeconds))!;
    expect(slow.far).toBe(false);
    expect(slow.reasons.map((reason) => reasonWords(reason, NAMES))[0]).toBe("Many more steps than most cases, whichever they are");
    expect(slow.reasons.filter(({ kind }) => kind === "again" || kind === "through")).toEqual([]);
    expect(mostSlowWords(slow, NAMES, words, "Discharge")).toBe("");
  });
  it("is one line on Compare, not one for each step", () => {
    const limit = [...seconds].sort((a, b) => a - b)[1125], sides: CaseSides = Uint8Array.from(seconds, (value) => value >= limit ? 1 : 2), group: Pair<GroupName> = [{ short: "Slowest quarter", words: "the slowest quarter" }, { short: "The others", words: "the other cases" }];
    const text = comparisonSentences(compareCases(cases.table, sides, calendarSeconds)!, group, { duration: words, share: (part, whole) => `${Math.round(100 * part / whole)}%`, byDuration: true }).map(plainText);
    expect(text.find((line) => line.startsWith("They have"))).toMatch(/^They have more steps: \d+(\.\d)? on average, the other cases \d+(\.\d)?\. The more steps a case of this log has, the longer it takes\. Which steps they are hardly matters\.$/);
    expect(text.filter((line) => /go through|more than once|more often|less often|more between|more steps\. /.test(line))).toEqual([]);
    expect(text.some((line) => line.includes("same steps about as often"))).toBe(false);
  });
  it("is told in short, and no wait of a few percent as where cases spend most time", () => {
    const findings = wholly(reportFindingSlices(askedOf(log)))!, lines = inShort(findings).shown.map(({ text }) => plainText(text));
    expect(lines.filter((line) => line.startsWith("The more steps a case has, the longer it takes: those with"))).toHaveLength(1);
    expect(lines.filter((line) => line.startsWith("Cases spend most time"))).toEqual([]);
    // The longest of all waits may be next to nothing.
    const spent = (share: number) => inShort({ ...findings, waits: [{ from: "Admission", to: "Discharge", count: 1200, total: 1e8 * share, share, median: 7200, mean: 7300 }] }).shown.map(({ text }) => plainText(text)).filter((line) => line.startsWith("Cases spend most time"));
    expect(spent(0.05)).toEqual([]);
    expect(spent(0.3)).toHaveLength(1);
  });
  it("is not said of applicants who get further than others, of few cases, or where all have as many steps", () => {
    expect(wholly(longByStepsOf(casesOf(applicants(1500)).table, calendarSeconds))).toBeNull();
    expect(wholly(longByStepsOf(casesOf(log.slice(0, 90)).table, calendarSeconds))).toBeNull();
    const further = Array.from({ length: 1500 }, (_, at) => Array.from({ length: 2 + at % 14 }, (_, step) => step));
    expect(wholly(longByStepsSlices(further.map((_, at) => at), (at) => further[at], further.map(({ length }) => length), 16))).toBeNull();
    const alike = log.map((trace, at) => ({ ...trace, events: trace.events.slice(0, 2 + at % 2) }));
    expect(wholly(longByStepsOf(casesOf(alike).table, calendarSeconds))).toBeNull();
  });
});

describe("how surely cases take longer by their steps (round RU)", () => {
  const next = random(11), paths = (from: number, more: number) => Array.from({ length: 1200 }, () => Array.from({ length: from + Math.floor(more * next()) }, () => Math.floor(10 * next())));
  const told = (own: number[][], seconds: number[]) => wholly(longByStepsSlices(own.map((_, at) => at), (at) => own[at], seconds, 10));
  it("they must do so nearly throughout, and some have far more steps than others", () => {
    const wide = paths(3, 50), narrow = paths(30, 20);
    expect(told(wide, wide.map(({ length }) => length + 5 * next()))).not.toBeNull();
    expect(told(wide, wide.map(({ length }) => length + 90 * next()))).toBeNull();
    expect(told(narrow, narrow.map(({ length }) => length))).toBeNull();
  });
});

describe("the usual way of a log (round RU)", () => {
  const log = (counts: number[]) => ({ trace_count: counts.reduce((a, b) => a + b, 0), variants: counts.map((count, at) => ({ activities: [at], count })) });
  const twice = (paths: number, once: number) => log([...Array(paths).fill(2), ...Array(once).fill(1)]);
  it("is not made of hundreds of paths that not even half of the cases take", () => {
    expect(usualPaths(twice(300, 700))).toBeNull();
    expect(noUsualWay(twice(300, 700))).toBe(true);
  });
  it("may be many paths that most cases take, or few that some do", () => {
    expect(usualPaths(twice(300, 500))?.variants).toHaveLength(300);
    expect(usualPaths(twice(100, 700))?.variants).toHaveLength(100);
    expect([noUsualWay(twice(300, 500)), noUsualWay(twice(100, 700))]).toEqual([false, false]);
  });
  it("is said to be missing where no two of many cases go alike, and only where every path is known", () => {
    const unlike = twice(0, 200);
    expect([usualPaths(unlike), noUsualWay(unlike), noUsualWay({ ...unlike, trace_count: 900 }), noUsualWay(twice(0, 50))]).toEqual([null, true, false, false]);
  });
});

describe("the app's typefaces (round RU)", () => {
  const root = new URL("../", import.meta.url), read = (name: string) => readFileSync(new URL(name, root), "utf8");
  it("come with it: the page asks no other server for anything before it is drawn", () => {
    expect(read("index.html")).not.toMatch(/(?:href|src)="(?:https?:)?\/\//);
    for (const name of readdirSync(new URL("src/", root)).filter((file) => file.endsWith(".css"))) expect(read(`src/${name}`), name).not.toMatch(/url\(["']?(?:https?:)?\/\/|@import/);
  });
  it("are all there, with their licences", () => {
    const css = read("src/fonts.css"), files = [...css.matchAll(/url\(\.\/(fonts\/[^)]+)\)/g)].map((match) => match[1]);
    expect(files).toHaveLength(14);
    for (const file of files) expect(existsSync(new URL(`src/${file}`, root)), file).toBe(true);
    for (const family of ["Familjen Grotesk", "Spline Sans Mono"]) { expect(css).toContain(`font-family: "${family}"`); expect(read("src/styles.css")).toContain(`"${family}"`); }
    for (const name of ["familjen-grotesk", "spline-sans-mono"]) expect(read(`src/fonts/OFL-${name}.txt`)).toContain("SIL OPEN FONT LICENSE");
  });
});
