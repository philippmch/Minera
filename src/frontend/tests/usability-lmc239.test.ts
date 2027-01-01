// Round LM-C239: columns of the reader's own that look at the steps beside one (who did the one before, how long ago, done
// before in the case), a group with one name staying a group, and exports of six more kinds of programs.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { addedColumnRows, columnSources, columnSteps, columnWords, type AddedColumn } from "../src/added-columns";
import { caseConditionRows, conditionSteps, type CaseCondition } from "../src/case-conditions";
import { columnChoices, columnDraft, draftColumn, newColumnDraft, suggestedName } from "../src/column-drafts";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { AddColumnForm } from "../src/components/AddColumnForm";
import { aboutColumn, conditionDraft, draftAbout, draftCondition, newDraft, relationsFor, type DraftSchedule } from "../src/condition-drafts";
import { guessCsvRoles } from "../src/csv-column-guess";
import { milestoneColumns } from "../src/csv-milestones";
import { stepConditionWords } from "../src/filter-summary";
import { filtersWithRenames } from "../src/rename-carry";
import { showTimeColumns, timeColumnsOf } from "../src/time-columns";
import type { Trace } from "../src/types";

const HOURS: DraftSchedule = { wire: "32400-61200", dayHours: 8, text: "Mon-Fri 09:00-17:00" };
const rule = (condition: CaseCondition, name = ""): AddedColumn => ({ name, each: true, kind: "rules", otherwise: "No", rules: [{ value: "Yes", when: [[condition]] }] });
const HANDED = rule({ kind: "unlike", key: "org:resource" }, "Handed over");
const WAIT: AddedColumn = { name: "Wait", each: true, kind: "number", terms: [{ sign: "+", kind: "time", from: { kind: "before" }, to: { kind: "start" }, unit: 3600, unitName: "hours" }] };
const CHANGE: AddedColumn = { name: "Change", each: true, kind: "number", terms: [{ sign: "+", kind: "value", key: "Amount" }, { sign: "-", kind: "value", key: "Amount", which: "before" }] };
const NEXT: AddedColumn = { name: "Next", each: true, kind: "taken", key: "concept:name", beside: "after" };
const TURN: AddedColumn = { name: "Turn", each: true, kind: "number", terms: [{ sign: "+", kind: "turn" }] };

describe("a column that looks at the steps beside each one", () => {
  it("is sent as the server reads it", () => {
    expect(addedColumnRows([HANDED, WAIT, CHANGE, NEXT, TURN])).toEqual([
      ["step column", "Handed over", "rules", "No"], ["value", "Yes"], ["when", "1", "is", "unlike", "org:resource", "before"],
      ["step column", "Wait", "number"], ["+", "time", "before", "", "start", "", "3600", "", "", ""],
      ["step column", "Change", "number"], ["+", "value", "Amount", "", "last"], ["-", "value", "Amount", "", "before"],
      ["step column", "Next", "taken", "concept:name", "", "after"],
      ["step column", "Turn", "number"], ["+", "turn"],
    ]);
    expect(caseConditionRows([[{ kind: "beside", after: true, values: ["Pay"] }, { kind: "beside", not: true }], [{ kind: "repeated" }]])).toEqual([
      ["1", "is", "beside", "after", "Pay"], ["1", "not", "beside", "before"], ["2", "is", "repeated"],
    ]);
  });

  it("is said in words", () => {
    expect(columnWords(HANDED)).toBe("“Yes” where someone else did the step before; otherwise “No”");
    expect(columnWords(WAIT)).toBe("The hours from the step before to the step");
    expect(columnWords(CHANGE)).toBe("Amount less Amount at the step before");
    expect(columnWords(NEXT)).toBe("Which step comes right after it");
    expect(columnWords({ ...NEXT, key: "org:resource", beside: "before" })).toBe("Who did it at the step before");
    expect(columnWords(TURN)).toBe("How often the step was done so far in the case");
    const words: [CaseCondition, string][] = [
      [{ kind: "beside", values: ["Check"] }, "the step before it is “Check”"], [{ kind: "beside", values: ["Check"], not: true, after: true }, "the step after it is not “Check”"],
      [{ kind: "beside", not: true }, "the step is the first of the case"], [{ kind: "beside", after: true }, "the step is not the last of the case"],
      [{ kind: "alike", key: "org:resource" }, "the same person did the step before"], [{ kind: "unlike", key: "Status", after: true }, "Status is not the same as at the step after"],
      [{ kind: "repeated" }, "the step was done before in the case"], [{ kind: "repeated", not: true }, "the step is done for the first time"],
      [{ kind: "gap", moment: { kind: "start" }, against: { kind: "before" }, min: 172_800 }, "the step is done at least 2 days after the step before"],
      [{ kind: "gap", moment: { kind: "start" }, against: { kind: "opening" }, max: 3600 }, "the step is done at most 1 hour after the start of the case"],
    ];
    for (const [condition, said] of words) expect(stepConditionWords(condition)).toBe(said);
  });

  it("comes back in the form as it was asked for", () => {
    for (const column of [HANDED, WAIT, CHANGE, NEXT, TURN]) {
      const read = draftColumn(columnDraft(column), HOURS);
      expect("column" in read && addedColumnRows([read.column])).toEqual(addedColumnRows([column]));
    }
    for (const condition of [{ kind: "beside", values: ["Pay"], after: true }, { kind: "beside", not: true }, { kind: "alike", key: "Status" }, { kind: "unlike", key: "Status", after: true }, { kind: "repeated", not: true }] as CaseCondition[])
      expect(draftCondition(conditionDraft(condition), HOURS)).toEqual({ condition });
    // "Not another one" says the same as "the same".
    expect(conditionDraft({ kind: "unlike", key: "Status" }).relation).toBe("not as before");
  });

  it("begins with the time since the step before, and is named by what it holds", () => {
    const draft = newColumnDraft("time", "", true), read = draftColumn(draft, HOURS);
    expect("column" in read && read.column.terms?.[0]).toMatchObject({ kind: "time", from: { kind: "before" }, to: { kind: "start" } });
    expect([HANDED, WAIT, CHANGE, NEXT, TURN, rule({ kind: "repeated" })].map((column) => suggestedName({ ...column, name: "" }))).toEqual(["Handed over", "Since the step before (hours)", "Change of Amount", "Next step", "Times done so far", "Done again"]);
    // Hours of work can be counted between two steps, not to a date.
    const working = (to: string) => draftColumn({ ...draft, terms: [{ ...draft.terms[0], to, unit: "working hours" }] }, HOURS);
    expect("column" in working("start") && working("start")).toMatchObject({ column: { terms: [{ workingSlots: HOURS.wire }] } });
    expect(working("column:Due")).toEqual({ lacks: expect.stringContaining("no working hours") });
  });

  it("offers these only for steps", () => {
    expect(columnChoices(true).at(-1)?.[1]).toBe("What the step before or after says");
    expect(columnChoices(false).at(-2)?.[1]).toBe("What a column says at one step");
    const said = (about: string, each: boolean) => relationsFor(about, { each }).map(([relation]) => relation);
    expect(said(aboutColumn("Status"), true)).toContain("not as before");
    expect(said(aboutColumn("Status"), false)).not.toContain("not as before");
    expect(said(aboutColumn("case:Region"), true)).not.toContain("not as before");
    // Steps already picked stay from one subject to the other.
    expect(draftAbout({ ...newDraft(), about: "first", values: ["Pay"] }, "before", { each: true }).values).toEqual(["Pay"]);
    expect(draftCondition({ ...newDraft(), about: "before" }, HOURS)).toEqual({ lacks: "pick a step" });
    const form = (column?: AddedColumn) => renderToStaticMarkup(createElement(AddColumnForm, {
      column, filters: { addedColumns: column ? [column] : [] }, activities: ["Order", "Pay"], attributes: [], caseAttributes: [], resources: ["Anna", "Ben"], stats: [],
      withStarts: async (filters) => filters, onDone: vi.fn(), onCancel: vi.fn(),
    }));
    expect(form(HANDED)).toContain("unlike the step before");
    expect(form(NEXT)).toContain("Which step it is");
    expect(form(WAIT)).toContain("the start of the case");
    expect(form()).not.toContain("the step before it");
  });

  it("follows the steps' new names, and knows what it is worked out from", () => {
    const pay = rule({ kind: "beside", values: ["Pay"] }, "After payment");
    expect(conditionSteps({ kind: "beside", values: ["Pay"] })).toEqual(["Pay"]);
    expect(columnSteps(pay)).toEqual(["Pay"]);
    expect(columnSources(CHANGE)).toEqual(["Amount"]);
    const { filters } = filtersWithRenames({ addedColumns: [pay] }, { renameActivities: [["Pay", "Payment"]] }, { activities: ["Order", "Pay"] });
    expect(filters.addedColumns?.[0].rules?.[0].when[0][0].values).toEqual(["Payment"]);
  });

  it("is no reason why a case took long where it is that time, or says which steps it took", () => {
    const after = rule({ kind: "beside", values: ["Order"] }, "After order"), twice: AddedColumn = { name: "Twice", each: true, kind: "number", terms: [{ sign: "+", kind: "value", key: "Wait" }, { sign: "*", kind: "constant", number: 2 }] };
    const left: AddedColumn = { ...WAIT, name: "Left", terms: [{ ...WAIT.terms![0], from: { kind: "start" }, to: { kind: "column", name: "Due" } }] };
    expect(timeColumnsOf([WAIT, twice, left, NEXT, TURN, after, HANDED])).toEqual({ times: ["Wait", "Twice", "Left"], judged: [], between: ["Wait", "Twice"], ways: ["Next", "Turn", "After order"] });
    const traces = Array.from({ length: 40 }, (_, at) => {
      const again = at % 2, gaps = again ? [5, 9, 7] : [4, 6], names = again ? ["Order", "Check", "Check", "Pay"] : ["Order", "Check", "Pay"];
      let hour = 0;
      return { case_id: `c${at}`, attributes: {}, events: names.map((activity, step) => { if (step) hour += gaps[step - 1] + at % 3; return { activity, timestamp: new Date(Date.UTC(2025, 0, 6 + at, 8 + hour)).toISOString().slice(0, 19), resource: `P${(at + step) % 3}`, attributes: { Turn: step === 2 && again ? "2" : "1", Handed: step % 2 ? "Yes" : "No", ...(step ? { Wait: String(gaps[step - 1] + at % 3) } : {}) } }; }) };
    }) as unknown as Trace[];
    const said = () => { showTimeColumns(timeColumnsOf([WAIT, TURN, HANDED])); try { return Object.fromEntries(attributeBreakdowns([...traces]).map(({ key, restates }) => [key, restates])); } finally { showTimeColumns(undefined); } };
    expect(said()).toMatchObject({ Wait: "duration", Turn: "path" });
    expect(said().Handed).toBeUndefined();
  });

  it("keeps a group with one name a group", () => {
    const team: AddedColumn = { name: "Team", kind: "rules", otherwise: "Second line", rules: [{ value: "First line", when: [[{ kind: "step", step: "Call" }]] }] };
    expect(columnDraft(team).choice).toBe("groups");
    expect(columnDraft({ ...team, otherwise: "No" }).choice).toBe("yes");
    expect(columnDraft({ ...team, otherwise: undefined, rules: [{ ...team.rules![0], value: "Yes" }] }).choice).toBe("yes");
  });
});

describe("exports", () => {
  const rowsOf = (count: number, row: (at: number) => string[]) => Array.from({ length: count }, (_, at) => row(at));
  const day = (at: number, plus = 0) => String(1 + (at % 9) + plus).padStart(2, "0");

  it("reads a list of invoices by a number written as one word, and leaves out when they were due", () => {
    const names = ["Belegtyp", "Belegnummer", "Belegdatum", "Fälligkeitsdatum", "Status", "Kunde", "Kundennummer", "Bruttobetrag", "Bezahldatum"];
    const rows = rowsOf(60, (at) => ["Rechnung", `RE${1000 + at}`, `${day(at)}.01.2025`, `${day(at, 14)}.01.2025`, "bezahlt", ["Hansa AG", "Lumen GmbH"][at % 2], String(10000 + at % 20), "119,00", `${day(at, 12)}.01.2025`]);
    const found = milestoneColumns(names, rows);
    expect(found?.caseColumn).toBe("Belegnummer");
    expect(found?.dates.map(({ name, step }) => [name, step])).toEqual([["Belegdatum", true], ["Fälligkeitsdatum", false], ["Bezahldatum", true]]);
    const planned = (head: string[]) => milestoneColumns(head, rowsOf(40, (at) => [String(2000 + at), `2025-01-${day(at)}`, `2025-01-${day(at, 14)}`, `2025-01-${day(at, 12)}`]))?.dates.map(({ step }) => step);
    expect(planned(["Fakturanr", "Fakturadatum", "Förfallodatum", "Slutbetald datum"])).toEqual([true, false, true]);
    expect(planned(["Ordernummer", "Orderdatum", "Gewenste leverdatum", "Leverdatum"])).toEqual([true, false, true]);
  });

  it("takes the stops of a tour for its steps where nearly all are “Completed”", () => {
    const stops = ["Depot Nord", "Hansa AG", "REWE Lager", "Depot Süd"];
    const names = ["Vehicle", "Driver", "Route Name", "Stop Name", "Stop Status", "Actual Arrival", "Distance (mi)"];
    const rows = rowsOf(80, (at) => [`Truck ${1 + Math.floor(at / 4) % 5}`, ["Anna Kurz", "Ben Holt"][Math.floor(at / 4) % 2], `RT-${100 + Math.floor(at / 4)}`, stops[at % 4], at % 20 === 7 ? "Skipped" : "Completed", `03/${day(at)}/2025 0${1 + at % 4}:15 PM`, String(3 + at % 11)]);
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "Route Name", activityColumn: "Stop Name", resourceColumn: "Driver" });
  });

  it("takes whoever tested for who did it, not whom the test was given to", () => {
    const names = ["Test ID", "Title", "Status", "Assigned To", "Tested By", "Tested On"], people = ["Anna Kurz", "Ben Holt", "Carla Diaz"];
    const rows = rowsOf(60, (at) => [`T${4000 + Math.floor(at / 2)}`, ["Login works", "Export to CSV"][Math.floor(at / 2) % 2], ["Failed", "Passed"][at % 2], people[at % 3], people[(at + 1) % 3], `3/${1 + at % 28}/2025 ${1 + at % 9}:15 PM`]);
    expect(guessCsvRoles(names, rows).resourceColumn).toBe("Tested By");
    // When a record was last touched says nothing of who works on it.
    expect(guessCsvRoles(names.map((name) => name.replace("Tested", "Updated")), rows).resourceColumn).toBe("Assigned To");
  });

  it("takes what an audit log's actions were done to for its cases, and nobody for the address they came from", () => {
    const names = ["id", "when", "actor_ip", "actor_email", "resource_type", "action_type", "resource_id"];
    const rows = rowsOf(90, (at) => [(0x74d4194f + at * 7919).toString(16) + "eed64b4a02b197dd", `2025-03-${day(at)}T0${at % 9}:10:00Z`, `198.51.100.${1 + at % 40}`, ["anna.kurz@acme.com", "ben.holt@acme.com", "eva.lind@acme.com"][at % 3], ["zone", "firewall_rule"][Math.floor(at / 3) % 2], ["create", "update", "delete"][at % 3], `0000${(0x1d30172a + Math.floor(at / 3) * 104729).toString(16)}a2ee662d`]);
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "resource_id", activityColumn: "action_type", timestampColumn: "when", resourceColumn: "actor_email" });
  });
});
