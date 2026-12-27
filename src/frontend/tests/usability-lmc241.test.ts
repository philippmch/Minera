// Round LM-C241: a table's row leaves out or keeps only its steps, a condition on what a column adds up to, and exports of four more programs.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { FilterOptions } from "../src/api";
import { caseConditionRows, type CaseCondition } from "../src/case-conditions";
import { CaseConditions } from "../src/components/CaseConditions";
import { StepsOnlyChoice } from "../src/components/StepsOnly";
import { conditionDraft, draftCondition, relationsFor, type DraftSchedule } from "../src/condition-drafts";
import { guessCsvRoles, plannedColumnName } from "../src/csv-column-guess";
import { stepBeside } from "../src/csv-step-beside";
import { shiftColumns } from "../src/csv-shifts-and-prospects";
import { describeFilters } from "../src/filter-summary";
import { stepsFoundSlices, stepsOf, type StepsWith, withStepsOnly } from "../src/steps-only";
import type { Trace } from "../src/types";

const HOURS: DraftSchedule = { wire: "32400-61200", dayHours: 8, text: "Mon-Fri 09:00-17:00" };
const step = (activity: number, resource: string, attributes: Record<string, string>) => ({ activity, timestamp: "2025-03-10T08:00:00", resource, attributes });
const traces = [
  { case_id: "a", events: [step(0, "Bot", { Team: "Systems", Minutes: "0" }), step(1, "Ann", { Team: "First", Minutes: "50" }), step(1, "Bob", { Team: "First", Minutes: "150" })] },
  { case_id: "b", events: [step(0, "Bot", { Team: "Systems", Minutes: "0" }), step(2, "Bot", { Team: "Systems" })] },
  { case_id: "c", events: [step(1, "Ann", { Team: "Second", Minutes: "90" })] },
] as unknown as Trace[];
const NAMES = ["Open", "Work", "Close"];
const found = (steps: StepsWith) => { const run = stepsFoundSlices(traces, steps, NAMES); for (;;) { const next = run.next(); if (next.done) return next.value; } };

describe("only the steps of a row", () => {
  const bot = stepsOf("org:resource", ["Bot"]);

  it("are left out or kept as a condition on steps, beside what is filtered already", () => {
    const applied: FilterOptions = { minLength: 2 };
    expect(withStepsOnly(applied, bot, false)).toEqual({ minLength: 2, stepConditions: [[{ kind: "value", key: "org:resource", values: ["Bot"], not: true }]] });
    expect(describeFilters(withStepsOnly({} as FilterOptions, bot, false))).toEqual(["only steps where “Bot” did not do it"]);
    expect(describeFilters(withStepsOnly({} as FilterOptions, stepsOf("Team", ["First"]), true))).toEqual(["only steps where Team is “First”"]);
    expect(applied).toEqual({ minLength: 2 });
  });

  it("join those left out before, and are taken off those kept", () => {
    const two = withStepsOnly(withStepsOnly({} as FilterOptions, bot, false), stepsOf("org:resource", ["Ann", "Bot"]), false);
    expect(two.stepConditions).toEqual([[{ kind: "value", key: "org:resource", values: ["Bot", "Ann"], not: true }]]);
    const kept: FilterOptions = { stepConditions: [[{ kind: "value", key: "Team", values: ["First", "Second"] }]] };
    expect(withStepsOnly(kept, stepsOf("Team", ["Second"]), false).stepConditions).toEqual([[{ kind: "value", key: "Team", values: ["First"] }]]);
    expect(describeFilters(two)).toEqual(["only steps where neither “Bot” nor “Ann” did it"]);
    expect(describeFilters({ caseConditions: [[{ kind: "value", key: "org:resource", values: ["Ann", "Bob", "Cy"], not: true, step: "Work" }]] })).toEqual(["cases where none of “Ann”, “Bob” and “Cy” did “Work”"]);
    // Of one step, or of another column, they are a line of their own.
    expect(withStepsOnly(two, { ...bot, step: "Close" }, false).stepConditions).toHaveLength(2);
    expect(withStepsOnly(two, stepsOf("Team", ["First"]), false).stepConditions).toHaveLength(2);
    expect(withStepsOnly(kept, stepsOf("Team", ["First"]), true).stepConditions).toHaveLength(2);
    expect(withStepsOnly(kept, stepsOf("Team", ["First", "Second"]), true)).toBe(kept);
  });

  it("are counted before, with the cases that have no other step", () => {
    expect(found(bot)).toEqual({ events: 3, all: 6, cases: 2, only: 1 });
    expect(found({ kind: "number", key: "Minutes", min: 50, max: 100 })).toEqual({ events: 2, all: 6, cases: 2, only: 1 });
    expect(found({ ...stepsOf("Team", ["Systems"]), step: "Open" })).toEqual({ events: 2, all: 6, cases: 2, only: 0 });
    expect(found({ kind: "blank", key: "Minutes" })).toEqual({ events: 1, all: 6, cases: 1, only: 0 });
  });

  it("say what is left before anything is filtered", () => {
    const html = renderToStaticMarkup(createElement(StepsOnlyChoice, { of: "of “Bot”", steps: bot, traces, activities: NAMES, onFilterSteps: vi.fn(), onCancel: vi.fn() })).replace(/<!-- -->/g, "");
    expect(html).toContain("The 3 events of “Bot” alone; the other steps of their 2 cases stay. 1 case has no other step and would go with them.");
    expect(html).toContain("Leave out these steps");
  });
});

describe("what a column adds up to", () => {
  const condition: CaseCondition = { kind: "number", key: "Minutes", added: true, min: 600 };

  it("is asked of numbers on the steps, not of a case's own nor of one step", () => {
    const offered = (about: string, kind = {}) => relationsFor(about, { numeric: true, ...kind }).map(([relation]) => relation);
    expect(offered("column:Minutes")).toContain("adds least");
    expect(offered("column:case:Amount")).not.toContain("adds least");
    expect(offered("column:Minutes", { each: true })).not.toContain("adds least");
    expect(relationsFor("column:Team").map(([relation]) => relation)).not.toContain("adds least");
  });

  it("is sent, said and shown again", () => {
    expect(caseConditionRows([[condition]])).toEqual([["1", "is", "number", "Minutes", "", "600", "", "sum"]]);
    expect(caseConditionRows([[{ kind: "number", key: "Minutes", min: 600 }]])).toEqual([["1", "is", "number", "Minutes", "", "600", ""]]);
    expect(describeFilters({ caseConditions: [[condition], [{ ...condition, step: "Work", min: undefined, max: 90 }]] })).toEqual(["cases where Minutes adds up to at least 600", "cases where Minutes on “Work” adds up to at most 90"]);
    for (const each of [condition, { ...condition, step: "Work" }, { kind: "number", key: "Minutes", added: true, max: 0.5 } as CaseCondition])
      expect(draftCondition(conditionDraft(each), HOURS)).toEqual({ condition: each });
    expect(draftCondition({ ...conditionDraft(condition), min: "" }, HOURS)).toEqual({ lacks: "type a number" });
  });

  it("has a field for its number in the panel", () => {
    const html = renderToStaticMarkup(createElement(CaseConditions, { lines: [[conditionDraft(condition)]], onChange: vi.fn(), activities: NAMES, columns: [{ key: "Minutes", label: "Minutes", values: ["50"], distinct: 1 }], numeric: new Set(["Minutes"]), schedule: HOURS, counts: { "0.0": 7 }, hours: null } as unknown as Parameters<typeof CaseConditions>[0]));
    expect(html).toContain("adds up to at least");
    expect(html).toMatch(/aria-label="Number" value="600"/);
    expect(html).toContain("7 cases");
  });
});

describe("exports", () => {
  const rowsOf = (count: number, row: (at: number) => string[]) => Array.from({ length: count }, (_, at) => row(at));
  const two = (value: number) => String(value).padStart(2, "0"), people = ["anna@acme.com", "ben@acme.com", "carla@acme.com"];

  it("reads hours clocked by whose they are and what for", () => {
    const names = ["username", "payroll_id", "fname", "lname", "local_date", "local_day", "local_start_time", "local_end_time", "hours", "jobcode_1", "jobcode_2", "approved_status"];
    const rows = rowsOf(60, (at) => { const day = `2025-03-${two(1 + Math.floor(at / 3))}`; return [people[at % 3], "", "A", "K", day, ["Mon", "Tue", "Wed"][Math.floor(at / 3) % 3], `${day} 08:${two(at)}:00`, `${day} 12:${two(at)}:00`, "4.00", ["Smith Kitchen", "Shop"][at % 2], ["Framing", "Paint", "Drywall", "Demolition"][(at * 3 + Math.floor(at / 4)) % 4], at % 4 ? "approved" : "submitted"]; });
    expect(shiftColumns(names, rows)).toEqual({ employee: "username", worked: "jobcode_2" });
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "username", activityColumn: "jobcode_2" });
    // A user who is only the user of something has no hours of theirs.
    expect(shiftColumns(["username", "hours", "start time", "end time", "job"], rows.map((row) => [row[0], row[8], row[6], row[7], row[9]]))).toBeNull();
  });

  it("takes the module a batch went through, not that it was ready", () => {
    const names = ["Batch Name", "Module", "Batch Status", "Start Date/Time"], modules = ["Scan", "Recognition Server", "Validation", "Export"];
    const rows = rowsOf(80, (at) => [`Batch ${Math.floor(at / 4)}`, modules[at % 4], at % 4 === 3 ? "Completed" : "Ready", `03/${two(1 + Math.floor(at / 4))}/2025 0${1 + at % 4}:15 AM`]);
    expect(stepBeside(names, rows, "Batch Status", "Batch Name")).toBe("Module");
    expect(stepBeside(names, rows.map((row, at) => [row[0], row[1], ["New", "Checked", "Approved", "Paid"][at % 4], row[3]]), "Batch Status", "Batch Name")).toBeUndefined();
  });

  it("takes whoever used an app for the case, not their browser", () => {
    const names = ["uuid", "event", "$browser", "timestamp", "distinct_id", "person_id"], steps = ["$pageview", "signed_up", "project_created", "subscribed"];
    const rows = rowsOf(120, (at) => { const user = Math.floor(at / 4); return [`0190-${1000 + at}`, steps[at % 4], ["Chrome", "Firefox"][(at + user) % 2], `2025-02-${two(1 + user % 28)} 0${1 + at % 4}:15:00`, `d-${500 + user}`, `p-${900 + user}`]; });
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "distinct_id", activityColumn: "event", timestampColumn: "timestamp" });
  });

  it("does not take a sprint's dates or a target date for steps", () => {
    for (const name of ["Iteration Start", "Iteration End", "Sprint start date", "Streefdatum"]) expect(plannedColumnName(name), name).toBe(true);
    for (const name of ["Iteration", "Started at", "Datum gereed", "Aanmaakdatum"]) expect(plannedColumnName(name), name).toBe(false);
  });
});
