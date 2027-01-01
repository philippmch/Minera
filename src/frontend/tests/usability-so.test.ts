// Round SO: a log of several processes and the way from one to the next, a gauge that says what the sentence above it says, a timeline where many steps lie on one
// spot, rules for the process that has both steps, and a wait that is twice as long in cases that take weeks.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import type { FilterOptions } from "../src/api";
import { ruleWords } from "../src/case-rules";
import { CheckedCases } from "../src/components/CheckedCases";
import { AlignmentResultView } from "../src/components/Conformance";
import { throughWords } from "../src/components/FlowDiagram";
import { ProcessSwitch } from "../src/components/ProcessSwitch";
import { isCrowded, rasterMixedSlices, type DotLayer } from "../src/dotted-raster";
import { UTC_CLOCK } from "../src/log-clock";
import { outcomeSlices } from "../src/log-findings";
import { casePeriodSlices, plainText } from "../src/log-parts";
import { modelCheck } from "../src/model-check";
import { logCasesSlices } from "../src/over-time";
import { namedProcesses, nothingElse, processSlices, shownProcesses, withoutProcess, withProcess } from "../src/process-switch";
import { turnedRuleSlices } from "../src/rule-suggestions";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Alignments as AlignmentsResult, MineraExport, Trace } from "../src/types";
import { timeChangeSlices, valueChangeSentence } from "../src/value-changes";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2026, 0, 5, 9);
/** Numbers from 0 to 1 without an order, the same each time. */
const noise = (id: number, salt: number) => { let x = Math.imul(id + 1, 0x9e3779b1) ^ Math.imul(salt, 0x85ebca6b); x = Math.imul(x ^ x >>> 15, 0x2c1b3c6d); x = Math.imul(x ^ x >>> 12, 0x297a2d39); return ((x ^ x >>> 15) >>> 0) / 4_294_967_296; };
const NAMES = ["Registration", "Consent signed", "Surgery", "Recovery", "Moved to ward", "Triage", "Diagnosis", "Infusion", "Discharged"];
type Way = readonly (readonly [name: string, hours: number])[];
const trace = (id: number, start: number, way: Way, attributes: Record<string, string>): Trace => { let time = start; return { case_id: `s${id}`, attributes, events: way.map(([name, hours]) => ({ activity: NAMES.indexOf(name), timestamp: new Date(time += hours * HOUR).toISOString(), attributes: {} })) } as unknown as Trace; };

/** Stays in a hospital: surgery, for which a patient signs (one in four of Team C too late), emergencies and a day clinic. */
const stays = Array.from({ length: 1800 }, (_, id) => {
  const kind = ["Surgery", "Emergency", "Emergency", "Day clinic", "Surgery", "Emergency"][id % 6], team = `Team ${"ABCD"[Math.floor(noise(id, 2) * 4)]}`, hours = (salt: number, most: number) => 0.2 + noise(id, salt) * most;
  const late = team === "Team C" && noise(id, 3) < 0.25, end = ["Discharged", 20 + hours(9, 60)] as const;
  const way: Way = kind === "Day clinic" ? [["Registration", 0], ["Infusion", hours(4, 3)], ["Discharged", hours(5, 2)]]
    : kind === "Emergency" ? [["Triage", 0], ["Diagnosis", hours(4, 4)], ["Moved to ward", hours(5, 3)], end]
    : late ? [["Registration", 0], ["Surgery", hours(4, 30)], ["Recovery", hours(5, 2)], ["Moved to ward", hours(6, 3)], ["Consent signed", hours(7, 9)], end]
    : [["Registration", 0], ["Consent signed", hours(7, 9)], ["Surgery", hours(4, 30)], ["Recovery", hours(5, 2)], ["Moved to ward", hours(6, 3)], end];
  return trace(id, START + noise(id, 1) * 200 * DAY, way, { "Kind of stay": kind, Team: team });
});
const casesOf = (traces: readonly Trace[]) => wholly(logCasesSlices(traces, NAMES));
const log = casesOf(stays), found = wholly(processSlices(log.table))!;

describe("round SO: the processes of a log", () => {
  it("are the values of the column whose cases have steps of their own, most cases first", () => {
    expect(found).toMatchObject({ label: "Kind of stay", key: "case:Kind of stay", all: 1800, of: [{ value: "Emergency", cases: 900 }, { value: "Surgery", cases: 600 }, { value: "Day clinic", cases: 300 }] });
    expect(wholly(processSlices(casesOf(stays.filter(({ attributes }) => (attributes as Record<string, string>)["Kind of stay"] === "Emergency")).table))).toBeNull();
  });
  it("are picked one at a time beside whatever else is filtered", () => {
    const other: FilterOptions = { attributeConditions: [{ key: "case:Team", keep: ["Team A"] }], minVariantFrequency: 3 } as FilterOptions;
    const one = withProcess(other, found, "Surgery"), next = withProcess(one, found, "Emergency");
    expect(one.attributeConditions).toEqual([{ key: "case:Team", keep: ["Team A"] }, { key: "case:Kind of stay", keep: ["Surgery"] }]);
    expect(next.attributeConditions).toEqual([{ key: "case:Team", keep: ["Team A"] }, { key: "case:Kind of stay", keep: ["Emergency"] }]);
    expect(withProcess(next, found, null)).toEqual(other);
    expect(withProcess(withProcess(null, found, "Surgery"), found, null)).toEqual({});
  });
  it("are known by each form a filter on that column takes", () => {
    const kept = (applied: FilterOptions) => { const shown = shownProcesses(applied, found); return shown && [...shown]; };
    expect(kept({})).toBeNull();
    expect(kept({ attributeConditions: [{ key: "case:Kind of stay", remove: ["Emergency"] }] } as FilterOptions)).toEqual(["Surgery", "Day clinic"]);
    expect(kept({ caseAttributeKey: "Kind of stay", keepCaseAttributeValues: ["Day clinic"] } as FilterOptions)).toEqual(["Day clinic"]);
    expect(kept({ caseAttributeKey: "Team", keepCaseAttributeValues: ["Team A"] } as FilterOptions)).toBeNull();
    const byStep = { ...found, key: "Kind" };
    expect([...shownProcesses({ attributeKey: "Kind", attributeMode: "traces", keepAttributeValues: ["Surgery"] } as FilterOptions, byStep)!]).toEqual(["Surgery"]);
    // Cases in which one step has that value are not that process.
    expect(shownProcesses({ attributeConditions: [{ key: "Kind", keep: ["Surgery"], activity: "Triage" }] } as FilterOptions, byStep)).toBeNull();
    expect(withoutProcess({ caseAttributeKey: "Kind of stay", keepCaseAttributeValues: ["Day clinic"], minVariantFrequency: 3 } as FilterOptions, found.key)).toEqual({ minVariantFrequency: 3 });
    const ofStep = { attributeConditions: [{ key: "Kind", keep: ["Surgery"], activity: "Triage" }] } as FilterOptions;
    expect(withoutProcess(ofStep, "Kind")).toEqual(ofStep);
    expect(withoutProcess({ attributeKey: "Kind", attributeMode: "traces", keepAttributeValues: ["Surgery"] } as FilterOptions, "Kind")).toEqual({});
  });
  it("go by the names their values are given", () => {
    const renameValues: [string, string, string][] = [["case:Kind of stay", "Day clinic", "Planned"], ["case:Kind of stay", "Surgery", "Planned"], ["case:Team", "Emergency", "x"]];
    expect(namedProcesses(found, { renameValues })!.of).toEqual([{ value: "Emergency", cases: 900 }, { value: "Planned", cases: 900 }]);
    expect(namedProcesses(found, { renameValues: [...renameValues, ["case:Kind of stay", "Emergency", "Planned"]] })).toBeNull();
    expect(namedProcesses(found, {})).toBe(found);
    expect(nothingElse({ renameValues } as FilterOptions, found.key)).toBe(true);
    expect(nothingElse({ attributeConditions: [{ key: "case:Team", keep: ["Team A"] }] } as FilterOptions, found.key)).toBe(false);
  });
  it("stand in one row, with what one alone would tell while all are shown", () => {
    const row = (applied: FilterOptions | null, view = "model", whole = log.table) => renderToStaticMarkup(createElement(ProcessSwitch, { whole, applied, view, busy: false, onFilters: () => {} })), all = row(null);
    expect(all).toContain("3 processes by Kind of stay");
    expect(all.match(/aria-pressed="(true|false)"[^>]*>[^<]+/g)!.map((own) => own.replace(/^aria-pressed="(\w+)"[^>]*>/, "$1 "))).toEqual(["true All", "false Emergency", "false Surgery", "false Day clinic"]);
    expect(all).toContain("Emergency<span class=\"filters-chip-count\">900</span>");
    expect(all).toContain("Pick one to see how it goes by itself.");
    const one = row(withProcess(null, found, "Surgery"));
    expect(one).toMatch(/aria-pressed="true"[^>]*>Surgery/);
    expect(one).not.toContain("Pick one");
    expect(row({ attributeConditions: [{ key: "case:Team", keep: ["Team A"] }] } as FilterOptions)).not.toContain("filters-chip-count");
    expect(row(null, "model", casesOf(stays.slice(0, 1)).table)).toBe("");
  });
});

describe("round SO: a rule for the process that has both steps", () => {
  const rules = (traces: readonly Trace[]) => { const { table, running } = casesOf(traces); return wholly(turnedRuleSlices(traces, table, running, [], wholly(outcomeSlices({ traces, activities: NAMES, breakdowns: attributeBreakdowns(traces) })))); };
  it("names the first step that comes too soon, and counts no case of the others", () => {
    const told = rules(stays);
    expect(told).toHaveLength(1);
    expect(ruleWords(told[0].result.rule)).toBe("“Surgery” only after “Consent signed”");
    const late = stays.filter(({ events }) => { const steps = events.map(({ activity }) => activity as unknown as number); return steps.includes(1) && steps.indexOf(1) > steps.indexOf(2); }).length;
    expect(told[0].result.kept.missed).toBe(late);
  });
  it("is asked of the kind alone that does the earlier step where others come to the later one as well", () => {
    // Nobody has a step before "Moved to ward" but the two: the ward is the first that comes too soon.
    const ward = stays.map((own) => ({ ...own, events: own.events.filter(({ activity }) => ![2, 3].includes(activity as unknown as number)) })) as Trace[], [{ result }] = rules(ward);
    expect(result.rule).toMatchObject({ kind: "before", a: "Consent signed", b: "Moved to ward", when: { column: "case:Kind of stay", test: "is", value: "Surgery" } });
    expect(result.kept.missed + result.kept.met).toBe(600);
  });
});

describe("round SO: Conformance", () => {
  const ACTIVITIES = NAMES.map((name) => ({ name })) as unknown as MineraExport["activities"];
  /** 99 of 100 cases fit, each by way of a silent step that costs a little. */
  const step = (type: string, activity: number | null, more = {}) => ({ type, activity, activity_name: activity === null ? null : NAMES[activity], ...more });
  const fits = [step("sync", 0), step("model", null, { silent: true, label: null, transition: "tau_1" }), step("sync", 8)];
  const given = { computed: true, trace_count: 100, fitting_traces: 0, fitness: 0.99, variants: [{ count: 99, cost: 1, fitness: 0.999, activities: [0, 8], moves: fits }, { count: 1, cost: 10_001, fitness: 0.5, activities: [0, 2, 8], moves: [step("sync", 0), step("log", 2), step("sync", 8)] }] } as unknown as AlignmentsResult;
  const check = modelCheck(given as never, ACTIVITIES);
  it("counts the cases that fit in the gauge as in the sentence above it", () => {
    expect([check.through, check.cases]).toEqual([99, 100]);
    const html = renderToStaticMarkup(createElement(AlignmentResultView, { data: { activities: ACTIVITIES, trace_count: 100 } as unknown as MineraExport, alignments: given }));
    expect(html).toContain("99 of 100 cases do just what the model says.");
    expect(html).not.toContain("0 of 100 cases");
  });
  it("ends the sentence before it says that the model allows nearly anything", () => {
    const words = (loose: boolean) => renderToStaticMarkup(createElement(CheckedCases, { check, loose })).replace(/<[^>]+>/g, "");
    expect(words(true)).toContain("at one step or more. That says little by itself");
    expect(words(false)).toContain("at one step or more:");
  });
  it("begins the line under a diagram with a capital", () => {
    expect(throughWords({ cases: 100_000, through: 99_950, without: [] })).toMatch(/^[A-Z\d]/);
    expect(throughWords({ cases: 100_000, through: 20, without: [] })).toMatch(/^[A-Z\d]/);
  });
});

describe("round SO: a timeline with many steps on one spot", () => {
  const SIDE = 60, many = (color: string, dots: number, salt: number): DotLayer => ({ color, centres: Array.from({ length: 2 * dots }, (_, at) => noise(at, salt) * SIDE) });
  const shares = (layers: readonly DotLayer[]) => {
    const pixels = wholly(rasterMixedSlices(SIDE, SIDE, layers, 1.5, 0.5)), seen = new Map<string, number>();
    for (let at = 0; at < pixels.length; at += 4) if (pixels[at + 3]) { const own = `${pixels[at]},${pixels[at + 1]},${pixels[at + 2]}`; seen.set(own, (seen.get(own) ?? 0) + 1); }
    return { pixels, seen };
  };
  it("is crowded where the dots have no room beside each other", () => {
    expect(isCrowded(1_300_000, 1000, 500, 1.5)).toBe(true);
    expect(isCrowded(20_000, 1000, 500, 1.5)).toBe(false);
  });
  it("shows each step as often as it is there, whichever is drawn last", () => {
    const common = many("#ff0000", 30_000, 1), rare = many("#0000ff", 10_000, 2);
    for (const layers of [[common, rare], [rare, common]]) {
      const { seen } = shares(layers), all = SIDE * SIDE;
      expect(seen.get("255,0,0")! / all).toBeGreaterThan(0.68);
      expect(seen.get("255,0,0")! / all).toBeLessThan(0.82);
      expect(seen.get("255,0,0")! + seen.get("0,0,255")!).toBe(all);
    }
  });
  it("is the same picture each time, and leaves a dot alone as light as elsewhere", () => {
    const layers = [many("#ff0000", 500, 3), many("#0000ff", 500, 4)];
    expect(shares(layers).pixels).toEqual(shares(layers).pixels);
    const one = shares([{ color: "#ff0000", centres: [30.5, 30.5] }]).pixels, two = shares([{ color: "#ff0000", centres: [30.5, 30.5, 30.5, 30.5] }]).pixels, at = 4 * (30 * SIDE + 30) + 3;
    expect(one[at]).toBeLessThan(135);
    expect(two[at]).toBeGreaterThan(230);
    expect(shares([{ color: "#ff0000", centres: [-5, 3, NaN, 2, 900, 900] }]).seen.size).toBe(0);
  });
});

describe("round SO: a wait of hours in cases that take weeks", () => {
  /** Emergencies whose bill goes out after weeks; since the 151st day they wait so many times as long for a bed. */
  const told = (times: number, usual = 1.5) => {
    const traces = Array.from({ length: 1500 }, (_, id) => { const day = noise(id, 1) * 300; return trace(id, START + day * DAY, [["Triage", 0], ["Diagnosis", 1 + noise(id, 4)], ["Moved to ward", usual * (0.7 + 0.6 * noise(id, 5)) * (day > 150 ? times : 1)], ["Discharged", 24 * (20 + 20 * noise(id, 6))]], {}); });
    const cases = casesOf(traces), when = wholly(casePeriodSlices(cases.table, UTC_CLOCK, calendarSeconds, cases.later))!;
    return wholly(timeChangeSlices(cases, [], when, calendarSeconds)).map((change) => plainText(valueChangeSentence(change, NAMES, longDuration)));
  };
  it("is told where it is twice as long and two hours longer", () => {
    expect(told(2.6)).toHaveLength(1);
    expect(told(2.6)[0]).toMatch(/^Since Jun 2026 cases typically spend \d(\.\d)? hours between “Diagnosis” and “Moved to ward”, 1\.5 hours before\.$/);
  });
  it("and not where it is less than that of a month", () => {
    expect(told(1.7)).toEqual([]);
    expect(told(1.7, 5)).toEqual([]);
    expect(told(2.6, 0.5)).toEqual([]);
  });
});
