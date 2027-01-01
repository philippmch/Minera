// Round LM-C238: columns of the reader's own with a value for every step, the phases of an opened case and taking a change of
// them back, the first and last step among the further filters, and seven kinds of exports that opened with the wrong columns.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { asCaseAttributes, asEventAttributes, type AddedColumnStat } from "../src/added-column-stats";
import { addedColumnRows, columnWords, type AddedColumn } from "../src/added-columns";
import { caseStays } from "../src/case-phases";
import { amountKind } from "../src/case-amounts";
import { columnChoices, columnDraft, draftColumn, newColumnDraft, suggestedName } from "../src/column-drafts";
import { addedColumnText } from "../src/components/AddColumnDialog";
import { AddColumnForm } from "../src/components/AddColumnForm";
import { Filters } from "../src/components/Filters";
import { type DraftSchedule } from "../src/condition-drafts";
import { guessCsvRoles } from "../src/csv-column-guess";
import { splitDateTimeColumns } from "../src/csv-date-time";
import { dateStepColumns, stepNameOf } from "../src/csv-milestones";
import { stepConditionWords } from "../src/filter-summary";
import { looseTimeConverter } from "../src/loose-times";
import { notePhaseChange, phaseChangeBack, type Phase } from "../src/phases";
import { codedSteps } from "../src/sap-codes";
import type { Trace } from "../src/types";

// SSR selects the disclosure of the filters as open; every other hook remains real.
const disclosure = vi.hoisted(() => ({ open: false, index: 0 }));
vi.mock("react", async (original) => { const actual = await original<typeof import("react")>(); return { ...actual, useState: ((initial: unknown) => actual.useState(disclosure.open && disclosure.index++ === 0 ? true : initial)) as typeof actual.useState }; });

const TEAM: AddedColumn = { name: "Team", each: true, kind: "rules", otherwise: "Second line", rules: [{ value: "First line", when: [[{ kind: "value", key: "org:resource", values: ["Anna", "Ben"] }]] }] };
const LEFT: AddedColumn = { name: "Left", each: true, kind: "number", terms: [{ sign: "+", kind: "time", from: { kind: "start" }, to: { kind: "column", name: "Due" }, unit: 3600, unitName: "hours" }] };
const HOURS: DraftSchedule = { wire: "32400-61200", dayHours: 8, text: "Mon-Fri 09:00-17:00" };

describe("a column with a value for every step", () => {
  it("is sent as such and said in words of a step", () => {
    expect(addedColumnRows([TEAM, LEFT])).toEqual([
      ["step column", "Team", "rules", "Second line"], ["value", "First line"], ["when", "1", "is", "value", "org:resource", "", "Anna", "Ben"],
      ["step column", "Left", "number"], ["+", "time", "start", "", "column", "Due", "3600", "", "", ""],
    ]);
    expect(columnWords(TEAM)).toBe("“First line” where “Anna” or “Ben” did it; otherwise “Second line”");
    expect(columnWords(LEFT)).toBe("The hours from the step to Due");
    expect(stepConditionWords({ kind: "first", values: ["Check"], not: true })).toBe("the step is not “Check”");
    expect(stepConditionWords({ kind: "gap", moment: { kind: "start" }, against: { kind: "column", name: "Due" }, min: 0.001 })).toBe("the step is done after Due");
  });

  it("is put together with the choices a step has, and changed again", () => {
    expect(columnChoices(true).map(([choice]) => choice)).toEqual(["yes", "groups", "bands", "time", "number", "taken"]);
    expect(columnChoices(false)).toHaveLength(7);
    for (const column of [TEAM, LEFT]) expect(draftColumn(columnDraft(column), HOURS)).toEqual({ column });
    expect(suggestedName(LEFT)).toBe("Step to Due (hours)");
    const draft = { ...newColumnDraft("yes", "", true), rules: [{ value: "Yes", lines: [] }] };
    expect(draftColumn(draft, HOURS)).toEqual({ lacks: expect.stringContaining("steps") });
    // One for every case is as it was.
    expect(draftColumn(columnDraft({ ...TEAM, each: undefined }), HOURS)).toEqual({ column: { ...TEAM, each: undefined } });
  });

  it("counts steps, and is offered where the log's columns of steps are", () => {
    const team: AddedColumnStat = { name: "Team", cases: 100, steps: 600, filled: 600, distinct: 2, values: [["Second line", 400], ["First line", 200]] };
    const late: AddedColumnStat = { name: "Late", cases: 100, filled: 90, distinct: 2, values: [["No", 60], ["Yes", 30]] };
    expect(addedColumnText(team)).toBe("Second line 400 steps (67%) · First line 200 (33%).");
    expect(addedColumnText({ ...team, filled: 590 })).toContain("10 of 600 steps have none.");
    expect(asCaseAttributes([team, late]).map(({ key }) => key)).toEqual(["Late"]);
    expect(asEventAttributes([team, late])).toEqual([{ key: "Team", events: 600, distinct_values: 2, values: [{ value: "Second line", count: 400 }, { value: "First line", count: 200 }] }]);
  });

  it("is asked for in the dialog, and stays one when it is changed", () => {
    const form = (column?: AddedColumn) => renderToStaticMarkup(createElement(AddColumnForm, {
      column, filters: { addedColumns: column ? [column] : [] }, activities: ["Order"], attributes: [], caseAttributes: [], resources: ["Anna", "Ben"], stats: [],
      withStarts: async (filters) => filters, onDone: vi.fn(), onCancel: vi.fn(),
    }));
    expect(form()).toContain("every step (such as the team of whoever did it)");
    expect(form(TEAM)).toContain("Worked out for every step.");
    expect(form(TEAM)).not.toContain("every step (such as");
  });

  it("does not add up how long is left", () => {
    expect(amountKind("Hours left")).toBe(0);
    expect(amountKind("Hours booked")).toBe(1);
  });
});

describe("phases", () => {
  const phases: Phase[] = [{ name: "Intake", steps: ["Receive", "Scan"] }, { name: "Check", steps: ["Assess"] }];
  it("are said of an opened case, each time it was in one", () => {
    const at = (hour: number) => `2026-03-02 ${String(hour).padStart(2, "0")}:00:00`, names = ["Receive", "Scan", "Assess", "Note"];
    const trace = { case_id: "1", events: [[0, 8], [1, 9], [2, 11], [3, 12], [1, 15], [2, 16], [2, 18]].map(([activity, hour]) => ({ activity, timestamp: at(hour) })) } as unknown as Trace;
    const { stays, of } = caseStays(trace, names, phases, (from, to) => (to - from) / 1000);
    expect(stays.map(({ phase, from, seconds }) => [phase, from, seconds / 3600])).toEqual([[0, 0, 3], [1, 2, 4], [0, 4, 1], [1, 5, 2]]);
    // A step of no phase lies in the one the case is in.
    expect([...of]).toEqual([0, 0, 1, 1, 0, 1, 1]);
  });

  it("go back to what they were before the last change, and forth again", () => {
    const changed: Phase[] = [{ name: "Arrival", steps: ["Receive", "Scan"] }];
    notePhaseChange(phases, changed, new Map([["Intake", "Arrival"]]));
    const back = phaseChangeBack(changed);
    expect(back).toEqual({ phases, renamed: new Map([["Arrival", "Intake"]]) });
    expect(phaseChangeBack(phases)).toBeNull();
    notePhaseChange(changed, back!.phases, back!.renamed);
    expect(phaseChangeBack(phases)?.phases).toEqual(changed);
    notePhaseChange(phases, phases, new Map());
    expect(phaseChangeBack(phases)).toBeNull();
  });
});

describe("the filters", () => {
  it("have the first and last step under “More log filters” unless one is filtered by", () => {
    const shown = (initialFilters: object) => { disclosure.open = true; disclosure.index = 0; const html = renderToStaticMarkup(createElement(Filters, { activities: ["Order", "Pay"], resources: [], lifecycles: [], attributes: [], caseAttributes: [], active: false, mining: false, onApply: vi.fn(), initialFilters } as never)); disclosure.open = false; return html; };
    const place = (html: string) => [html.indexOf("Start and end"), html.indexOf("More log filters")];
    const [plain, more] = place(shown({})), [used, below] = place(shown({ startActivities: ["Order"] }));
    expect(more).toBeGreaterThan(0);
    expect(plain === -1 || plain > more).toBe(true);
    expect(used).toBeGreaterThan(0);
    expect(used).toBeLessThan(below);
  });
});

describe("exports", () => {
  const rowsOf = (count: number, row: (at: number) => string[]) => Array.from({ length: count }, (_, at) => row(at));
  const day = (at: number) => String(1 + at % 28).padStart(2, "0");

  it("takes what was booked at a time clock for the step, not whose card it was", () => {
    const names = ["Personalnummer", "Name", "Abteilung", "Datum", "Zeit", "Buchungsart", "Terminal"], kinds = ["Kommen", "Pause Beginn", "Pause Ende", "Gehen"], who = ["Kurz, Anna", "Holt, Ben", "Lind, Eva"];
    const rows = rowsOf(120, (at) => [`${1000 + (at >> 2) % 3}`, who[(at >> 2) % 3], "Lager", `${day(at >> 3)}.03.2025`, ["07:05", "11:08", "11:45", "15:08"][at % 4], kinds[at % 4], "Terminal 1"]);
    expect(guessCsvRoles([...names, "case_id"], rows.map((row, at) => [...row, `c${at >> 2}`]))).toMatchObject({ caseColumn: "case_id", activityColumn: "Buchungsart" });
  });

  it("reads the movements of a hospital's patients in SAP, and says them in words", () => {
    const names = ["MANDT", "FALNR", "LFDNR", "BEWTY", "BWART", "BWIDT", "BWIZT", "ORGFA"];
    const rows = rowsOf(90, (at) => ["100", `000700${100 + Math.floor(at / 3)}`, `0000${at % 3 + 1}`, ["1", "3", "2"][at % 3], ["NA", "VL", "EN"][at % 3], `202503${day(at)}`, "183100", "MED"]);
    expect(splitDateTimeColumns(names, rows)).toMatchObject({ date: "BWIDT", time: "BWIZT" });
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "FALNR", activityColumn: "BEWTY" });
    expect(codedSteps(["1", "2", "3"], "BEWTY")?.groups.map(({ target }) => target)).toEqual(["Admission", "Discharge", "Transfer"]);
  });

  it("takes who a payment went to for the case of a bank statement, and the day it was booked", () => {
    const names = ["Auftragskonto", "Buchungstag", "Valutadatum", "Buchungstext", "Verwendungszweck", "Beguenstigter/Zahlungspflichtiger", "Betrag"];
    const rows = rowsOf(80, (at) => ["DE12", `${day(at)}.0${1 + at % 6}.25`, `${day(at + 1)}.0${1 + at % 6}.25`, ["KARTENZAHLUNG", "FOLGELASTSCHRIFT", "DAUERAUFTRAG"][at % 3], ["Gehalt 07/2025", "Miete", "Abschlag Strom", "Einkauf"][at % 4], ["Nordlicht GmbH", "Stadtwerke", "REWE", "Vermieter"][at % 4], "-89,00"]);
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "Beguenstigter/Zahlungspflichtiger", activityColumn: "Buchungstext", timestampColumn: "Buchungstag" });
  });

  it("reads each finding of a scanner from when it was found to when it was fixed", () => {
    const names = ["IP", "DNS", "QID", "Title", "Vuln Status", "Severity", "First Detected", "Last Detected", "Date Last Fixed", "Times Detected"];
    const rows = rowsOf(60, (at) => [`10.0.1.${at % 9}`, `srv${at % 9}`, `${38000 + at % 7}`, "TLS 1.0 enabled", at % 4 ? "Active" : "Fixed", "4", `04/${day(at)}/2025 04:59:00`, `05/${day(at)}/2025 17:03:00`, at % 4 ? "" : `06/${day(at)}/2025 09:28:00`, "3"]);
    const read = dateStepColumns(names, rows);
    expect(read).toMatchObject({ caseColumn: null, likely: true, eachRow: true });
    expect(read!.dates.filter(({ step }) => step).map(({ name }) => name)).toEqual(["First Detected", "Date Last Fixed"]);
    // First and last seen alone are no process.
    expect(dateStepColumns(names.slice(0, 8), rows.map((row) => row.slice(0, 8)))).toBeNull();
  });

  it("reads times that name their zone behind a date written in any way", () => {
    const read = (value: string) => looseTimeConverter([value])?.(value);
    expect(read("Jan 6, 2025 5:33:00 PM PST")).toBe("2025-01-06T17:33:00-08:00");
    expect(read("Jul 7, 2025 8:57:00 AM PDT")).toBe("2025-07-07T08:57:00-07:00");
    expect(read("06.01.2025 17:33 Uhr MEZ")).toBe("2025-01-06T17:33:00+01:00");
    expect(read("6 Jan 2025 17:33 ABC")).toBeUndefined();
  });

  it("takes who looked into an alert for who did it, not who sat at the computer", () => {
    const names = ["Detection ID", "Hostname", "User name", "First behavior", "Status", "Assigned to"];
    const rows = rowsOf(40, (at) => [`ldt:${at >> 1}`, `WKS-${at % 5}`, ["anna", "eva", "ben"][(at >> 1) % 3], `2025-06-${day(at)}T16:59:00Z`, at % 2 ? "closed" : "new", ["Lind, Eva", "Holt, Ben"][(at >> 1) % 2]]);
    expect(guessCsvRoles(names, rows).resourceColumn).toBe("Assigned to");
    expect(guessCsvRoles(names.slice(0, 5), rows.map((row) => row.slice(0, 5))).resourceColumn).toBe("User name");
  });

  it("spells out SAP's “TechCompl.”", () => {
    expect(stepNameOf("TechCompl.")).toBe("Technically completed");
    expect(stepNameOf("Tech. completion date")).toBe("Technically completed");
    expect(stepNameOf("Technical check")).toBe("Technical check");
  });
});
