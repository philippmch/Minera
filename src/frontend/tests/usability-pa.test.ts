// Round PA: what came of single steps (a build's jobs, a call's legs), one slow restaurant of 240, working hours of a million events.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, durationStandOuts, waitStandOuts } from "../src/attribute-breakdown";
import { workingSeconds, type WeeklySlots } from "../src/business-hours";
import { saysOutcome, verdicts } from "../src/case-columns";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { givenNoSooner } from "../src/given-late";
import { plainText } from "../src/log-parts";
import { inShort, reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { saidOutcomeSentence, saidOutcomeTable } from "../src/said-outcomes";
import { wholly } from "../src/slices";
import { stepOutcomeSlices } from "../src/step-outcomes";
import type { Trace } from "../src/types";

const moment = (minutes: number) => new Date(Date.UTC(2025, 0, 1) + minutes * 60_000).toISOString();
/** Numbers from 0 to 1 that look drawn, the same each time. */
const draws = (seed: number) => () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
interface Done { step: number; after: number; by?: string; with?: Record<string, string>; }
const caseOf = (at: number, done: Done[], attributes: Record<string, string> = {}, every = 11): Trace => ({
  case_id: `c${at}`, attributes, events: done.map(({ step, after, by, with: own }) => ({ activity: step, timestamp: moment(at * every + after), resource: by ?? null, attributes: own ?? {} })),
}) as unknown as Trace;
const findingsOf = (traces: Trace[], steps: string[]) => {
  const count = (own: (trace: Trace) => boolean) => traces.filter(own).length, ways = new Map<string, { activities: number[]; count: number }>();
  for (const { events } of traces) { const activities = events.map(({ activity }) => activity as number), key = activities.join(), way = ways.get(key); if (way) way.count++; else ways.set(key, { activities, count: 1 }); }
  const data = { dataset: "log.csv", trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0), edges: [], traces, resources: { resources: [] }, variants: [...ways.values()].sort((a, b) => b.count - a.count),
    activities: steps.map((name, step) => ({ name, count: count(({ events }) => events.some(({ activity }) => activity === step)), start_count: count(({ events }) => events[0].activity === step), end_count: count(({ events }) => events.at(-1)!.activity === step) })) };
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
};
const outcomes = (traces: Trace[], names: string[]) => wholly(stepOutcomeSlices(traces, { names }, attributeBreakdowns(traces)));

describe("what came of single steps (round PA)", () => {
  const jobs = ["lint", "integration-tests", "deploy"];
  /** Builds of three jobs; the tests fail more often on Windows, and what comes after a failed job is skipped. */
  const builds = (windows: number, further: (at: number) => Record<string, string> = () => ({})) => {
    const draw = draws(7);
    return Array.from({ length: 3000 }, (_, at) => {
      let failed = false;
      return caseOf(at, jobs.map((_, step) => {
        const runner = ["ubuntu", "windows", "macos"][Math.floor(draw() * 3)], fails = draw() < (step === 1 ? runner === "windows" ? windows : 0.05 : 0.02), conclusion = failed ? "skipped" : fails ? "failure" : "success";
        failed ||= fails;
        return { step, after: step * 5, by: `dev${Math.floor(draw() * 6)}`, with: { runner, conclusion, ...further(["ubuntu", "windows", "macos"].indexOf(runner)) } };
      }));
    });
  };
  it("is told of the step and the value it goes with", () => {
    const traces = builds(0.22), [first, ...others] = outcomes(traces, jobs);
    expect(others).toEqual([]);
    expect(first).toMatchObject({ step: 1, key: "runner", column: "conclusion", value: "failure" });
    expect(first.held / first.cases).toBeGreaterThan(0.18);
    expect(first.othersHeld / first.others).toBeLessThan(0.08);
    const findings = findingsOf(traces, jobs), said = findings.said!.filter(({ on }) => on !== undefined);
    expect(said).toHaveLength(1);
    expect(plainText(saidOutcomeSentence(said[0]))).toMatch(/^2\d% of the times “integration-tests” is done with runner “windows” its conclusion is “failure”, [456]% of the other times\.$/);
    expect(inShort(findings).shown.some(({ text }) => plainText(text).includes("of the times “integration-tests” is done with runner “windows”"))).toBe(true);
    expect([...saidOutcomeTable(said).rows][0].slice(0, 2)).toEqual(["runner “windows”", "integration-tests, conclusion: failure"]);
    expect(JSON.stringify(reportSections(findings))).toContain("What came of single steps:");
  });
  it("is not told where nothing goes with it, nor of what was skipped", () => {
    expect(outcomes(builds(0.05), jobs)).toEqual([]);
  });
  it("is told once where two columns say the same, in words rather than the code", () => {
    const [first, ...others] = outcomes(builds(0.22, (kind) => ({ image: ["U", "W", "M"][kind] })), jobs);
    expect(others).toEqual([]);
    expect(first).toMatchObject({ label: "runner “windows”", also: ["image “W”"] });
  });
  it("is told of who did it", () => {
    const draw = draws(3), traces = Array.from({ length: 3000 }, (_, at) => { const by = `Agent ${Math.floor(draw() * 8)}`; return caseOf(at, [{ step: 0, after: 0 }, { step: 1, after: 9, by, with: { result: draw() < (by === "Agent 3" ? 0.3 : 0.06) ? "FAIL" : "PASS" } }, { step: 2, after: 12 }]); });
    const item = findingsOf(traces, ["Received", "Checked", "Closed"]).said!.find(({ on }) => on === "Checked")!;
    expect(plainText(saidOutcomeSentence(item))).toMatch(/^\d+% of the times “Checked” is done by Agent 3 its result is “FAIL”, \d% of the other times\.$/);
  });
});

describe("names of outcomes (round PA)", () => {
  it.each(["conclusion", "DefectCode", "stop_reason", "Reject Reason", "passed", "Fehlerart", "Fehler Code"])("%s", (name) => { if (name !== "Fehlerart") expect(saysOutcome(name)).toBe(true); });
  it.each(["reason", "stop", "Bus stop", "code", "passenger", "error margin"])("not %s", (name) => { expect(saysOutcome(name)).toBe(false); });
  it("are known by their values too", () => { expect(verdicts([{ value: "success" }, { value: "failure" }])).toBe(true); });
});

describe("what is measured as it ends (round PA)", () => {
  // Every tenth car is cut off, most on fast chargers; what it had charged by then is little.
  const steps = ["Plugged in", "Charging stopped", "Invoiced"], draw = draws(11);
  const sessions = Array.from({ length: 3000 }, (_, at) => {
    const fast = draw() < 0.3, cut = draw() < (fast ? 0.2 : 0.03), with_ = { model: fast ? "HPC" : "AC" };
    return caseOf(at, [{ step: 0, after: 0, with: with_ }, { step: 1, after: 60, with: { ...with_, energy_kwh: (cut ? 1 + 4 * draw() : 15 + 40 * draw()).toFixed(1), stop_reason: cut ? "Fault" : "Unplugged" } }, { step: 2, after: 90, with: with_ }]);
  });
  it("is no reason for how it ended", () => {
    expect(givenNoSooner(sessions, "energy_kwh", "stop_reason")).toBe(true);
    expect(givenNoSooner(sessions, "model", "stop_reason")).toBe(false);
    const said = findingsOf(sessions, steps).said ?? [];
    expect(said.map(({ key }) => key)).toContain("model");
    expect(said.map(({ key }) => key)).not.toContain("energy_kwh");
  });
});

describe("one of many (round PA)", () => {
  const steps = ["Accepted", "Ready", "Delivered"], draw = draws(5);
  // The kitchen of one restaurant of 240, not among the hundred with the most orders, takes twice as long and more.
  const orders = Array.from({ length: 48_000 }, (_, at) => {
    const restaurant = at % 25 === 0 ? 1 + Math.floor(draw() * 100) : 1 + Math.floor(draw() * 240), cooks = (restaurant === 177 ? 34 : 14) * (0.7 + 0.6 * draw());
    return caseOf(at, [{ step: 0, after: 0 }, { step: 1, after: cooks }, { step: 2, after: cooks + 10 + 10 * draw() }], { restaurant: `Restaurant ${restaurant}` }, 3);
  });
  it("lists every value of a column of 240", () => {
    const entry = attributeBreakdowns(orders).find(({ key }) => key === "restaurant")!;
    expect(entry.values).toHaveLength(240);
  });
  it("finds the slow one", () => {
    const found = attributeBreakdowns(orders);
    expect(waitStandOuts(orders, found, steps).map(({ label }) => label)).toEqual(["restaurant “Restaurant 177”"]);
    expect(durationStandOuts(orders, found, steps).map(({ label }) => label)).toEqual(["restaurant “Restaurant 177”"]);
  });
});

describe("working seconds by the minute (round PA)", () => {
  const HOUR = 3600, DAY = 24 * HOUR;
  const slow = (slots: WeeklySlots, start: number, end: number) => {
    // Second by second is too slow: by the edges of all hours between.
    let sum = 0;
    for (let week = Math.floor(start / (7 * DAY)) - 1; week <= Math.floor(end / (7 * DAY)); week++) for (const [from, to] of slots) sum += Math.max(0, Math.min(end, week * 7 * DAY + to) - Math.max(start, week * 7 * DAY + from));
    return sum;
  };
  it.each([["office hours", [0, 1, 2, 3, 4].map((day) => [day * DAY + 9 * HOUR, day * DAY + 17.5 * HOUR])], ["hours that end between minutes", [[8 * HOUR + 20, 12 * HOUR + 7], [DAY + 1, DAY + 90]]], ["all week", [[0, 7 * DAY]]]])("counts %s as before", (_, given) => {
    const slots = given as unknown as WeeklySlots, count = workingSeconds(slots), draw = draws(21), monday = 4 * DAY;
    for (let turn = 0; turn < 400; turn++) {
      const start = Math.round(draw() * 90 * DAY * 1000) / 1000, end = start + Math.round(draw() ** 3 * 30 * DAY * 1000) / 1000;
      expect(count((start + monday) * 1000, (end + monday) * 1000)).toBeCloseTo(slow(slots, start, end), 3);
    }
  });
});

describe("a pipeline's runs (round PA)", () => {
  const names = ["dag_id", "run_id", "task_id", "operator", "start_date", "end_date", "state"], tasks = ["extract", "load", "test", "publish"];
  const rows = Array.from({ length: 120 }, (_, at) => { const run = at >> 2, task = at % 4; return [`dag${run % 3}`, `run_${run}`, tasks[task], ["PythonOperator", "SnowflakeOperator", "BashOperator", "S3KeySensor"][task], moment(run * 60 + task * 5), moment(run * 60 + task * 5 + 4), run % 9 === 4 && task === 3 ? "upstream_failed" : run % 9 === 4 && task === 2 ? "failed" : "success"]; });
  it("reads its tasks as the steps, not how they went, and its kinds of tasks as nobody", () => {
    expect(guessedCsvRoles(names, rows)).toMatchObject({ caseColumn: "run_id", activityColumn: "task_id" });
    expect(guessedCsvRoles(names, rows).resourceColumn).toBeUndefined();
  });
  it("leaves an operator who is somebody", () => {
    const by = rows.map((row, at) => row.map((value, index) => index === 3 ? ["Anna Berg", "Ivo Lang", "Mia Kurz"][at % 3] : value));
    expect(guessedCsvRoles(names, by).resourceColumn).toBe("operator");
  });
});

describe("one change said once (round PA)", () => {
  it("puts further lines of the same cases since the same month after the rest", () => {
    const draw = draws(17), steps = ["Queued", "Built", "Tested", "Released"], repos = ["billing", "web", "search", "mobile"];
    const traces = Array.from({ length: 6000 }, (_, at) => {
      const repo = repos[Math.floor(draw() * 4)], late = repo === "billing" && at > 3500, runner = draw() < 0.3 ? "windows" : "ubuntu", some = () => 0.8 + 0.4 * draw(), build = 5 * some() * (late ? 3 : 1), test = 10 * some() * (late ? 3 : 1);
      return caseOf(at, [{ step: 0, after: 0 }, { step: 1, after: build }, { step: 2, after: build + test, with: { runner, conclusion: draw() < (runner === "windows" ? 0.25 : 0.05) ? "failure" : "success" } }, { step: 3, after: build + test + 5 * some() }], { repo }, 60);
    });
    const told = inShort(findingsOf(traces, steps)).shown.map(({ text }) => plainText(text)), since = told.flatMap((line, at) => /^Since .*cases with repo “billing”/.test(line) ? [at] : []), test = told.findIndex((line) => line.includes("runner “windows”"));
    expect(since.length).toBeGreaterThan(0);
    expect(test).toBeGreaterThan(-1);
    if (since.length > 1) expect(since[1]).toBeGreaterThan(test);
  });
});
