// Round LM-C263: what follows on a step that some leave out or only some take, one doctor's afternoons, floors by their numbers, the rarer
// end, and tables with a row per appointment.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { RulesView } from "../src/components/RulesView";
import { milestoneColumns, milestonePlan, milestoneText, withMilestoneSteps } from "../src/csv-milestones";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { inShort, reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { cameOut, saidOutcomeSlices } from "../src/said-outcomes";
import { extraStepTable, skippedStepSlices, skippedStepTable } from "../src/skipped-steps";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

/** What the report finds in cases made of these steps. */
function findingsOf(names: readonly string[], traces: readonly Trace[]) {
  const paths = new Map<string, number>(), people = new Map<string, number>(), last = new Map<number, number>();
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); paths.set(path, (paths.get(path) ?? 0) + 1); last.set(events.at(-1)!.activity, (last.get(events.at(-1)!.activity) ?? 0) + 1); for (const { resource } of events) if (resource) people.set(resource, (people.get(resource) ?? 0) + 1); }
  const count = (step: number) => traces.reduce((sum, { events }) => sum + events.filter(({ activity }) => activity === step).length, 0), edges = new Map<string, number>();
  for (const { events } of traces) events.forEach(({ activity }, at) => { if (at) { const key = `${events[at - 1].activity},${activity}`; edges.set(key, (edges.get(key) ?? 0) + 1); } });
  const data = { dataset: "made.csv", trace_count: traces.length, event_count: names.reduce((sum, _, step) => sum + count(step), 0), traces, resources: { resources: [...people].map(([name, event_count]) => ({ name, event_count })) },
    edges: [...edges].map(([key, count]) => { const [source, target] = key.split(",").map(Number); return { source, target, count }; }),
    activities: names.map((name, step) => ({ name, count: count(step), start_count: step ? 0 : traces.length, end_count: last.get(step) ?? 0, rework_cases: 0 })),
    variants: [...paths].sort((a, b) => b[1] - a[1]).map(([path, count]) => ({ activities: path.split(",").map(Number), count })) } as unknown as MineraExport;
  const findings = wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
  return { data, told: reportSections(findings).flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map(plainText) : [])), lines: inShort(findings).shown.map(({ text }) => plainText(text)) };
}
const casesOfLog = (traces: readonly Trace[], names: readonly string[]) => wholly(logCasesSlices(traces, names, null));
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6, 8);
type Step = readonly [activity: number, time: number, who?: string];
/** A case of those of its steps that were done before the log ends. */
const made = (id: number, steps: readonly Step[], ends = Infinity, attributes: Record<string, string> = {}) => ({ case_id: `C${id}`, attributes, events: steps.filter(([, time]) => time < ends).map(([activity, time, resource]) => ({ activity, resource: resource ?? null, timestamp: new Date(time).toISOString(), attributes: {} })) }) as unknown as Trace;
const has = (lines: readonly string[], like: RegExp) => lines.filter((line) => like.test(line));

const MINUTE = 60_000;

describe("round LM-C263: a step left out, or taken by only some", () => {
  const VISIT = ["Booked", "Reminder sent", "Checked in", "Seen", "Did not attend"];
  const visits = (() => { const luck = dice(61); return Array.from({ length: 1500 }, (_, index) => {
    const start = START + 300 * luck() * DAY, due = start + (20 + 10 * luck()) * DAY, reminded = luck() < 0.65, steps: Step[] = [[0, start], ...(reminded ? [[1, due - 2 * DAY]] : []) as Step[]];
    return made(index, luck() < (reminded ? 0.06 : 0.27) ? [...steps, [4, due + HOUR]] : [...steps, [2, due - 10 * MINUTE], [3, due + 10 * MINUTE]]);
  }); })();
  const CALL = ["Queue", "Talking", "Transferred", "Wrap-up", "Repeat call"];
  const calls = (() => { const luck = dice(67); return Array.from({ length: 2500 }, (_, index) => {
    const start = START + 200 * luck() * DAY, passed = luck() < 0.2, steps: Step[] = [[0, start], [1, start + 2 * MINUTE], ...(passed ? [[2, start + 6 * MINUTE], [1, start + 8 * MINUTE]] : []) as Step[], [3, start + 14 * MINUTE]];
    return made(index, luck() < (passed ? 0.32 : 0.06) ? [...steps, [4, start + 2 * DAY * luck() + HOUR]] : steps);
  }); })();
  const found = (traces: Trace[], names: string[]) => wholly(skippedStepSlices(casesOfLog(traces, names), null));

  it("says who does not come where no reminder was sent", () => {
    const { told, lines } = findingsOf(VISIT, visits);
    expect(has(lines, /^Where “Reminder sent” is left out, 2\d% of the cases go on to “Did not attend”, otherwise \d%\./)).toHaveLength(1);
    expect(has(told, /“Reminder sent” is left out/).length).toBeGreaterThan(0);
  });
  it("says that those put through call again", () => {
    const { told } = findingsOf(CALL, calls), line = /^3\d% of the cases with “Transferred” before “Wrap-up” go on to “Repeat call”, \d% of those without it\./;
    expect(has(told, line).length).toBeGreaterThan(0);
    // Not that the others left it out.
    expect(has(told, /“Transferred” is left out|Without “Transferred”/)).toEqual([]);
  });
  it("keeps the two apart in Excel, and calls neither a rule the other way round", () => {
    const left = found(visits, VISIT), taken = found(calls, CALL);
    expect(left.map(({ extra }) => Boolean(extra))).toEqual([false]);
    expect(taken.map(({ step, extra }) => [CALL[step], Boolean(extra)])).toEqual([["Transferred", true]]);
    expect([...skippedStepTable(left, VISIT).rows]).toHaveLength(1);
    expect(extraStepTable(taken, CALL).name).toBe("What steps on the way lead to");
  });
  it("offers a rule only for the step that was left out", () => {
    const page = (names: string[], traces: Trace[]) => renderToStaticMarkup(createElement(RulesView, { data: findingsOf(names, traces).data, fileBase: "made", onFilterCases: () => undefined }));
    expect(page(VISIT, visits)).toContain("“Checked in” only after “Reminder sent”");
    expect(page(CALL, calls)).not.toContain("only after “Transferred”");
    expect(page(CALL, calls)).toMatch(/What steps on the way lead to.*Keep only those/);
  });
  it("says nothing where it is luck", () => {
    const luck = dice(71), none = Array.from({ length: 1500 }, (_, index) => { const start = START + 300 * luck() * DAY, steps: Step[] = [[0, start], ...(luck() < 0.6 ? [[1, start + DAY]] : []) as Step[]]; return made(index, luck() < 0.12 ? [...steps, [4, start + 3 * DAY]] : [...steps, [2, start + 3 * DAY], [3, start + 3 * DAY + HOUR]]); });
    expect(found(none, VISIT)).toEqual([]);
  });
});

describe("round LM-C263: whose hours, which floors, which other end", () => {
  it("names the doctor who runs late in the afternoon, not only their department", () => {
    const luck = dice(73), doctors = [["Dr Hale", "Cardiology"], ["Dr Osei", "Cardiology"], ["Dr Lind", "Surgery"], ["Dr Ito", "Surgery"], ["Dr Bell", "Surgery"]];
    const traces = Array.from({ length: 1600 }, (_, index) => { const [who, clinic] = doctors[Math.floor(5 * luck())], start = Date.UTC(2025, 0, 6 + Math.floor(280 * luck()), 8 + Math.floor(9 * luck()), Math.floor(60 * luck())), late = who === "Dr Hale" && new Date(start).getUTCHours() >= 13;
      return made(index, [[0, start, "Desk"], [1, start + (late ? 50 + 20 * luck() : 10 + 8 * luck()) * MINUTE, who], [2, start + 90 * MINUTE + 5 * MINUTE * luck(), "Desk"]], Infinity, { clinic }); });
    const { told } = findingsOf(["Checked in", "Seen", "Left"], traces);
    expect(has(told, /“Checked in” to “Seen” .*Dr Hale/).length).toBeGreaterThan(0);
  });
  it("puts floors together by their numbers", () => {
    const luck = dice(79), traces = Array.from({ length: 1600 }, (_, index) => { const floor = 1 + Math.floor(8 * luck()), trade = ["Plumbing", "Paint", "Electric"][Math.floor(3 * luck())], start = START + 250 * luck() * DAY;
      return made(index, [[0, start], [1, start + (trade === "Plumbing" && floor >= 5 ? 17 + 6 * luck() : 4 + 4 * luck()) * DAY], [2, start + 30 * DAY]], Infinity, { trade, floor: `${floor}. OG` }); });
    const { told } = findingsOf(["Reported", "Repaired", "Checked"], traces);
    expect(has(told, /trade “Plumbing” and floor “5\. OG” to “8\. OG”/).length).toBeGreaterThan(0);
  });
});

describe("round LM-C263: a row per appointment", () => {
  const HEAD = ["Appointment ID", "Clinician", "Booked on", "Appointment date", "Checked in", "Cancelled on", "Refunded on", "Status"];
  const two = (value: number) => String(value).padStart(2, "0"), day = (at: number) => { const date = new Date(at); return `${date.getUTCFullYear()}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())} ${two(date.getUTCHours())}:${two(date.getUTCMinutes())}`; };
  const rows = Array.from({ length: 80 }, (_, at) => { const booked = START + at * 7 * HOUR, due = booked + 30 * DAY, off = at % 5 === 0; return [`A-${100 + at}`, ["Dr Hale", "Dr Osei"][at % 2], day(booked), day(due), off ? "" : day(due - 9 * MINUTE), off ? day(booked + 9 * DAY) : "", off ? day(booked + 12 * DAY) : "", off ? "Cancelled" : "Attended"]; });
  const columns = milestoneColumns(HEAD, rows)!, STEPS = ["Booked on", "Appointment date", "Checked in", "Cancelled on", "Refunded on"], table = (steps: string[]) => withMilestoneSteps([HEAD, ...rows].map((row) => row.join(",")).join("\n"), ",", milestonePlan(HEAD, columns, steps)).trim().split("\n");
  const stepsOf = (lines: string[], id: string) => { const at = lines[0].split(",").indexOf("Activity"); return lines.filter((line) => line.startsWith(`${id},`)).map((line) => line.split(",")[at]); };

  it("has no appointment after its cancellation, but the refund", () => {
    const lines = table(STEPS);
    expect(stepsOf(lines, "A-100")).toEqual(["Booked", "Cancelled", "Refunded"]);
    expect(stepsOf(lines, "A-101")).toEqual(["Booked", "Checked in", "Appointment date"]);
  });
  it("keeps the date where the cancellation is not among the steps, and says what it left out", () => {
    expect(stepsOf(table(["Booked on", "Appointment date"]), "A-100")).toEqual(["Booked", "Appointment date"]);
    expect(milestoneText(columns, STEPS)).toContain("“Appointment date” after “Cancelled on” never came, and is no step.");
    expect(milestoneText(columns, ["Booked on", "Appointment date"])).not.toContain("never came");
  });
  it("keeps what does follow on a cancellation", () => {
    const closed = HEAD.map((name) => name === "Appointment date" ? "Closed on" : name);
    expect(milestoneColumns(closed, rows)?.never).toBeUndefined();
  });

  const luck = dice(83), NAMES = ["Booked", "Appointment", "Checked in", "Left"];
  const traces = Array.from({ length: 1800 }, (_, index) => { const start = START + 200 * luck() * DAY, due = start + 20 * DAY, reminder = luck() < 0.6 ? "Yes" : "No", missed = luck() < (reminder === "Yes" ? 0.05 : 0.19);
    return made(index, [[0, start], [1, due], ...(missed ? [] : [[2, due + 5 * MINUTE], [3, due + 40 * MINUTE]]) as Step[]], Infinity, { reminder, status: missed ? "Did not attend" : "Attended" }); });
  it("says of whom “Did not attend” holds, though those cases stand where the others went on", () => {
    const breakdowns = attributeBreakdowns(traces);
    expect(wholly(saidOutcomeSlices(traces, casesOfLog(traces, NAMES), breakdowns)).map(({ label, value }) => [label, value])).toEqual([["reminder “No”", "Did not attend"]]);
    expect(cameOut(breakdowns, traces.length)?.values.map(({ label }) => label)).toEqual(["Attended", "Did not attend"]);
    expect(has(findingsOf(NAMES, traces).lines, /reminder “No”/).length).toBeGreaterThan(0);
  });
  it("still says nothing of a status that is only how far a case got", () => {
    const open = traces.map((trace) => ({ ...trace, attributes: { ...trace.attributes, status: trace.attributes!.status === "Attended" ? "Closed" : "Open" } })) as Trace[], breakdowns = attributeBreakdowns(open);
    expect(cameOut(breakdowns, open.length)).toBeNull();
    expect(wholly(saidOutcomeSlices(open, casesOfLog(open, NAMES), breakdowns))).toEqual([]);
  });
});
