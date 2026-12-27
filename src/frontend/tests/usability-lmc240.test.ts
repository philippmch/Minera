// Round LM-C240: which steps count, by conditions on each step in the Filters panel, and exports of five more kinds of programs.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mineFormEntries, type FilterOptions } from "../src/api";
import { hasActiveFilters } from "../src/app-logic";
import { stoppedCasesFiltered } from "../src/open-cases";
import { otherHalfOfName } from "../src/csv-split-names";
import { carriedFiltersOffer } from "../src/carry-filters";
import type { CaseCondition } from "../src/case-conditions";
import { CaseConditions } from "../src/components/CaseConditions";
import { conditionDraft, type DraftSchedule } from "../src/condition-drafts";
import { guessCsvRoles } from "../src/csv-column-guess";
import { milestoneColumns } from "../src/csv-milestones";
import { countFiltered } from "../src/filter-count";
import { filterFormSeed } from "../src/filter-form-seed";
import { filterParts } from "../src/filter-parts";
import { describeFilters } from "../src/filter-summary";
import { filtersWithRenames } from "../src/rename-carry";

const HOURS: DraftSchedule = { wire: "32400-61200", dayHours: 8, text: "Mon-Fri 09:00-17:00" };
const STEPS: CaseCondition[][] = [
  [{ kind: "value", key: "org:resource", not: true, values: ["System"] }],
  [{ kind: "repeated", not: true }, { kind: "number", key: "Amount", min: 100 }],
];
const SAID = ["only steps where “System” did not do it", "only steps where it is done for the first time or Amount is at least 100"];

describe("only some of the steps", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("are sent beside the conditions on cases, and said a line each", () => {
    const sent = Object.fromEntries(mineFormEntries({ stepConditions: STEPS, caseConditions: [[{ kind: "step", step: "Pay" }]] }));
    expect(JSON.parse(sent.step_conditions_json)).toEqual([["1", "not", "value", "org:resource", "", "System"], ["2", "not", "repeated"], ["2", "is", "number", "Amount", "", "100", ""]]);
    expect(JSON.parse(sent.case_conditions_json)).toHaveLength(1);
    expect(mineFormEntries({ stepConditions: [] })).toEqual(mineFormEntries({}));
    expect(describeFilters({ stepConditions: STEPS })).toEqual(SAID);
  });

  it("count as filters, are taken off line by line, and come back into the form", () => {
    expect(hasActiveFilters({ stepConditions: STEPS })).toBe(true);
    const parts = filterParts({ stepConditions: STEPS });
    expect(parts.map(({ text }) => text)).toEqual(SAID);
    expect(parts[0].without).toEqual({ stepConditions: [STEPS[1]] });
    expect(filterFormSeed({ stepConditions: STEPS })).toMatchObject({ seed: { stepConditions: STEPS }, carried: {} });
  });

  it("follow a step or a value given another name, and say what the next log lacks", () => {
    const applied: FilterOptions = { stepConditions: [[{ kind: "beside", values: ["Approve"] }], [{ kind: "value", key: "Region", values: ["Nord"] }]] };
    const { filters } = filtersWithRenames(applied, { renameActivities: [["Approve", "Release"]], renameValues: [["Region", "Nord", "North"]] });
    expect(filters.stepConditions).toEqual([[{ kind: "beside", values: ["Release"] }], [{ kind: "value", key: "Region", values: ["North"] }]]);
    expect(carriedFiltersOffer({ from: "a.csv", filters: applied }, { activities: ["Order", "Pay"], resources: ["Ann"] }).missing.join()).toContain("has no activity “Approve”");
  });

  it("make no case one that stopped early where its last step was taken out", () => {
    expect(stoppedCasesFiltered({ stepConditions: STEPS })).toBe(true);
    expect(stoppedCasesFiltered({ removeResources: ["System"] })).toBe(true);
    expect(stoppedCasesFiltered({ stepConditions: [] })).toBe(false);
  });

  it("are counted before they are applied, each by the events that stay", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ counted: true, cases: 4, events: 9, total_cases: 5, total_events: 20, conditions: [], step_conditions: [12, 9, 1] }))));
    expect(await countFiltered({ stepConditions: STEPS })).toMatchObject({ whole: { cases: 4, events: 9 }, conditions: [], steps: [12, 9, 1] });
    const panel = (counts: Record<string, number>) => renderToStaticMarkup(createElement(CaseConditions, {
      each: true, lines: STEPS.map((line) => line.map(conditionDraft)), onChange: vi.fn(), activities: ["Order", "Pay"], columns: [], numeric: new Set<string>(), schedule: HOURS, counts, hours: null,
    } as unknown as Parameters<typeof CaseConditions>[0]));
    const html = panel({ "0.0": 12, "1.0": 1 });
    expect(html).toContain("A step stays when every line is true of it");
    expect(html).not.toContain("A case is kept");
  });
});

describe("exports", () => {
  const rowsOf = (count: number, row: (at: number) => string[]) => Array.from({ length: count }, (_, at) => row(at));
  const day = (at: number) => String(1 + at % 27).padStart(2, "0"), people = ["Anna Kurz", "Ben Holt", "Carla Diaz", "Dev Rao"];

  it("reads a timesheet by whose shifts they are, and what they worked at", () => {
    const names = ["Employee", "Location", "Area", "Start Date", "Start Time", "End Date", "End Time", "Meal Break", "Total Hours", "Cost", "Status"];
    const rows = rowsOf(80, (at) => { const date = `03/${day(Math.floor(at / 4))}/2025`; return [people[at % 4], ["Store Wien", "Store Graz"][at % 2], ["Till", "Floor", "Stock"][(at * 5 + Math.floor(at / 4)) % 3], date, `08:${10 + at % 40}`, date, `17:${10 + at % 40}`, "0:30", "8.10", "120.00", at % 5 ? "Approved" : "Pending"]; });
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "Employee", activityColumn: "Area" });
  });

  it("follows each person sales wrote to, not their company", () => {
    const names = ["Activity Date", "Activity Type", "Prospect Name", "Prospect Email", "Account", "Sequence", "User"], types = ["Email Sent", "Email Opened", "Call", "Email Replied"];
    const rows = rowsOf(120, (at) => { const who = Math.floor(at / 4); return [`05/${day(who + at % 4)}/2025 0${1 + at % 9}:15 AM`, types[at % 4], `Person ${who % 12}`, `p${who}@corp${who % 10}.com`, `Corp ${who % 10}`, "Q1 Outbound", people[who % 3]]; });
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "Prospect Email", activityColumn: "Activity Type" });
  });

  it("takes what a service desk did for the step, not the status it left the ticket in", () => {
    const names = ["Ticket ID", "Action Number", "Summary", "Outcome", "New Status", "Who", "Date"], acts = [["First User Email", "New"], ["Assigned", "In Progress"], ["Private Note", "In Progress"], ["Email User", "In Progress"], ["Resolve", "Closed"]];
    const rows = rowsOf(100, (at) => [String(52000 + Math.floor(at / 5)), String(1 + at % 5), ["VPN down", "New laptop"][Math.floor(at / 5) % 2], ...acts[at % 5], people[at % 4], `2025-02-${day(Math.floor(at / 5))} 0${1 + at % 5}:34:00`]);
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "Ticket ID", activityColumn: "Outcome" });
  });

  it("takes when a weakness was introduced and resolved for its steps", () => {
    const names = ["ISSUE_ID", "PROBLEM_TITLE", "ISSUE_SEVERITY", "PROJECT_NAME", "ISSUE_STATUS", "FIRST_INTRODUCED", "LAST_RESOLVED"];
    const rows = rowsOf(60, (at) => [`SNYK-JS-AXIOS-${560000 + at}`, "Prototype Pollution", ["high", "low"][at % 2], ["api", "web-app"][at % 2], at % 3 ? "Resolved" : "Open", `2025-03-${day(at)}T10:47:00Z`, at % 3 ? `2025-04-${day(at)}T12:02:27Z` : ""]);
    expect(milestoneColumns(names, rows)?.dates.filter(({ step }) => step).map(({ name }) => name)).toEqual(["FIRST_INTRODUCED", "LAST_RESOLVED"]);
  });

  it("tells people of one family name apart", () => {
    const rows = [["WOLF", "Max", "Vu"], ["WOLF", "Lea", "Vu"], ["KING", "Tom", "Absent"]];
    expect(otherHalfOfName(["Nom", "Prénom", "Statut"], rows, "Nom")).toBe("Prénom");
    expect(otherHalfOfName(["Student Last Name", "Student First Name", "Status"], rows, "Student Last Name")).toBe("Student First Name");
    expect(otherHalfOfName(["Student Last Name", "First Name", "Status"], rows, "Student Last Name")).toBeNull();
    expect(otherHalfOfName(["Nom", "Prénom", "Statut"], rows.slice(1), "Nom")).toBeNull();
    expect(otherHalfOfName(["Nom", "Prénom", "Statut"], rows, "Statut")).toBeNull();
  });
});
