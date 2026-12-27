// Round LM-C234: two things of one case held against each other in the Filters panel: a step's time against a date of
// the case, one column against another, who did one step against who did another, and how many people worked on it.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { combinedLogFile } from "../src/combined-log";
import { datevDate, datevPeriod, datevText, fileOfDatev } from "../src/csv-datev";
import { fileWithOutline, outlineOf, outlineText } from "../src/csv-outline";
import { guessCsvRoles, looksLikeDate } from "../src/csv-column-guess";
import { codedSteps } from "../src/sap-codes";
import { describe, expect, it } from "vitest";
import type { FilterOptions } from "../src/api";
import { caseConditionRows, conditionColumns, conditionSteps, holdsDates, type CaseCondition } from "../src/case-conditions";
import { carriedFiltersOffer } from "../src/carry-filters";
import { CaseConditions } from "../src/components/CaseConditions";
import { conditionDraft, draftAbout, draftCondition, newDraft, relationsFor, type ConditionDraft, type DraftSchedule } from "../src/condition-drafts";
import { describeFilters } from "../src/filter-summary";
import { filtersWithRenames } from "../src/rename-carry";

const HOURS: DraftSchedule = { wire: "32400-61200", dayHours: 8, text: "Mon-Fri 09:00-17:00" };
const LATE: CaseCondition = { kind: "gap", moment: { kind: "step", name: "Deliver" }, against: { kind: "column", name: "Promised date" }, min: 0.001 };
const draft = (change: Partial<ConditionDraft>): ConditionDraft => ({ ...newDraft(), ...change });
const read = (change: Partial<ConditionDraft>) => draftCondition(draft(change), HOURS);
const words = (condition: CaseCondition) => describeFilters({ caseConditions: [[condition]] })[0].replace("cases where ", "");

describe("two things of a case held against each other", () => {
  it("are sent as rows", () => {
    expect(caseConditionRows([[
      LATE, { kind: "gap", not: true, moment: { kind: "end" }, against: { kind: "date", name: "2025-03-31" }, max: 0 },
      { kind: "difference", key: "Invoiced", otherKey: "case:Ordered", min: 1e-6 }, { kind: "same", key: "org:resource", step: "Order", otherKey: "org:resource", other: "Approve" },
      { kind: "distinct", key: "org:resource", min: 3 },
    ]])).toEqual([
      ["1", "is", "gap", "step", "Deliver", "column", "Promised date", "0.001", ""], ["1", "not", "gap", "end", "", "date", "2025-03-31", "", "0"],
      ["1", "is", "difference", "Invoiced", "", "case:Ordered", "", "0.000001", ""], ["1", "is", "same", "org:resource", "Order", "org:resource", "Approve"],
      ["1", "is", "distinct", "org:resource", "", "3", ""],
    ]);
  });

  it("are said in words", () => {
    const gap = (change: Partial<CaseCondition>) => words({ ...LATE, min: undefined, ...change });
    expect(words(LATE)).toBe("“Deliver” is done after Promised date");
    expect(gap({ max: 0 })).toBe("“Deliver” is done on or before Promised date");
    expect(gap({ max: -0.001 })).toBe("“Deliver” is done before Promised date");
    expect(gap({ min: 2 * 86400 })).toBe("“Deliver” is done at least 2 days after Promised date");
    expect(gap({ max: -3600, moment: { kind: "end" } })).toBe("the case ends at least 1 hour before Promised date");
    expect(gap({ min: 0, moment: { kind: "column", name: "case:Due date" }, against: { kind: "date", name: "2025-03-31" } })).toBe("Due date is on or after 2025-03-31");
    expect(gap({ min: 0.001, against: { kind: "column", name: "Decide before" } })).toBe("“Deliver” is done after “Decide before”");
    expect(words({ kind: "difference", key: "Invoiced", otherKey: "Ordered", min: 1e-6 })).toBe("Invoiced is more than Ordered");
    expect(words({ kind: "difference", key: "Invoiced", otherKey: "Ordered", max: -1e-6 })).toBe("Invoiced is less than Ordered");
    expect(words({ kind: "same", key: "From", otherKey: "To" })).toBe("From is the same as To");
    expect(words({ kind: "differ", key: "From", otherKey: "case:To" })).toBe("From is not the same as To");
    expect(words({ kind: "same", key: "org:resource", step: "Order", otherKey: "org:resource", other: "Approve" })).toBe("“Order” and “Approve” are done by the same person");
    expect(words({ kind: "distinct", key: "org:resource", min: 3 })).toBe("at least 3 people work on it");
    expect(words({ kind: "distinct", key: "org:resource", max: 1, step: "Pay" })).toBe("at most 1 person works on “Pay”");
    expect(words({ kind: "distinct", key: "Team", min: 2 })).toBe("Team has at least 2 different values");
  });

  it("read back as they were set", () => {
    const conditions: CaseCondition[] = [
      LATE, { ...LATE, min: undefined, max: 0 }, { ...LATE, min: undefined, max: -0.001 }, { ...LATE, min: 0 }, { ...LATE, min: 172800 }, { ...LATE, min: undefined, max: -5400 },
      { kind: "gap", moment: { kind: "end" }, against: { kind: "date", name: "2025-03-31" }, min: 0.001 }, { kind: "gap", moment: { kind: "start" }, against: { kind: "column", name: "case:Wanted" }, max: 0 },
      { kind: "gap", moment: { kind: "column", name: "Due" }, against: { kind: "step", name: "Pay" }, min: 0 }, { kind: "gap", moment: { kind: "column", name: "Due" }, against: { kind: "end" }, min: 86400 },
      { kind: "difference", key: "Invoiced", otherKey: "Ordered", min: 1e-6 }, { kind: "difference", key: "Invoiced", otherKey: "Ordered", max: -1e-6 },
      { kind: "same", key: "From", otherKey: "To" }, { kind: "differ", key: "From", otherKey: "To" }, { kind: "differ", key: "org:resource", step: "Order", otherKey: "org:resource", other: "Approve" },
      { kind: "distinct", key: "org:resource", min: 3 }, { kind: "distinct", key: "Team", step: "Pay", max: 1 },
    ].map((condition) => JSON.parse(JSON.stringify(condition)) as CaseCondition);
    for (const condition of conditions) expect(draftCondition(conditionDraft(condition), HOURS)).toEqual({ condition });
  });

  it("say what they lack", () => {
    expect(read({ about: "moment", relation: "after" })).toEqual({ lacks: "pick a step" });
    expect(read({ about: "end", relation: "after" })).toEqual({ lacks: "pick a date or a column" });
    expect(read({ about: "end", relation: "later by", than: "column:Due" })).toEqual({ lacks: "type how much" });
    expect(read({ about: "end", relation: "later by", than: "column:Due", min: "2", unit: "working days" })).toEqual({ lacks: "type how much" });
    expect(read({ about: "people", relation: "same column", step: "Pay", other: "Pay" })).toEqual({ lacks: "pick two different steps" });
    expect(read({ about: "column:From", relation: "same column" })).toEqual({ lacks: "pick the column to compare with" });
    expect(read({ about: "column:From", relation: "many", min: "1.5" })).toEqual({ lacks: "type a whole number" });
  });

  it("are offered where the column holds what they compare", () => {
    const about = (kind: Parameters<typeof relationsFor>[1], column = "column:Amount") => relationsFor(column, kind).map(([relation]) => relation);
    expect(about({ dated: true })[0]).toBe("after");
    expect(about({ dated: true, numeric: true })).not.toContain("more");
    expect(about({ numeric: true, others: true })).toContain("above column");
    expect(about({ others: true })).not.toContain("above column");
    expect(about({ others: true })).toContain("same column");
    expect(about({})).not.toContain("same column");
    expect(about({}, "column:case:Region")).not.toContain("many");
    expect(relationsFor("column:org:resource", { others: true }).map(([, text]) => text)).toContain("are at least");
    expect(draftAbout(draft({ about: "end", relation: "before", than: "column:Due" }), "moment")).toMatchObject({ relation: "before", than: "column:Due" });
    expect(draftAbout(draft({ about: "end", relation: "before", than: "column:Due" }), "column:Due", { dated: true })).toMatchObject({ relation: "before", than: "" });
  });

  it("know the dates the server reads", () => {
    for (const written of ["2025-03-04", "2025-03-04 00:00:00", "2025-03-04T10:00:00Z", "04.03.2025", "3/4/2025 2:10 PM", "20/Feb/25 2:10 PM", "20 February 2025", "Feb 20, 2025", "20250304"]) expect(holdsDates([written]), written).toBe(true);
    for (const written of ["1234", "4711-2025", "P1", "10:30", "20259999", ""]) expect(holdsDates([written]), written).toBe(false);
  });

  it("follow a renamed step, and say what the next log lacks", () => {
    const { filters } = filtersWithRenames({ caseConditions: [[LATE]] }, { renameActivities: [["Deliver", "Ship"]] });
    expect(filters.caseConditions).toEqual([[{ ...LATE, moment: { kind: "step", name: "Ship" } }]]);
    const merged: FilterOptions = { renameActivities: [["Post", "Deliver"], ["Van", "Deliver"]], caseConditions: [[LATE]] };
    expect(filtersWithRenames(merged, { renameActivities: undefined }, { activities: ["Post", "Van"] }).lost).toEqual(["caseConditions"]);
    expect(conditionSteps(LATE)).toEqual(["Deliver"]);
    expect(conditionColumns([[LATE, { kind: "difference", key: "A", otherKey: "B", min: 1 }]])).toEqual(["Promised date", "A", "B"]);
    const offer = (condition: CaseCondition) => carriedFiltersOffer({ from: "a.csv", filters: { caseConditions: [[condition]] } }, { activities: ["Order", "Pay"], resources: ["Ann"] });
    expect(offer(LATE)).toMatchObject({ missing: ["has no activity “Deliver”"], keepsNothing: true });
    expect(offer({ kind: "distinct", key: "org:resource", max: 2 }).keepsNothing).toBe(false);
  });

  it("read as a sentence in the panel", () => {
    const columns = [{ key: "org:resource", label: "Who worked on it", values: ["Ann", "Bo"], distinct: 2 }, { key: "Promised date", label: "Promised date", values: ["2025-03-04"], distinct: 1 }, { key: "From", label: "From", values: ["Graz"], distinct: 1 }, { key: "To", label: "To", values: ["Graz"], distinct: 1 }];
    const shown = (line: ConditionDraft[], own = columns) => renderToStaticMarkup(createElement(CaseConditions, {
      lines: [line], onChange: () => undefined, activities: ["Order", "Deliver"], columns: own, numeric: new Set<string>(), dated: new Set(["Promised date"]), schedule: HOURS, counts: { "0.0": 356 }, hours: null,
    }));
    const late = shown([conditionDraft(LATE)]);
    expect(late).toContain("356 cases");
    expect(late).toContain('<option value="column:Promised date" selected="">Promised date</option>');
    expect(late).not.toContain('type="date"');
    expect(shown([draft({ about: "end", relation: "before" })])).toContain('type="date"');
    expect(shown([conditionDraft({ ...LATE, min: 172800 })])).not.toContain("working days");
    const people = shown([draft({ about: "column:org:resource", relation: "many", min: "3" })]);
    expect(people).toContain(">people<");
    const same = shown([draft({ about: "column:From", relation: "same column" })]);
    expect(same).toContain("pick a column…");
    expect(same).toContain('<option value="column:To">To</option>');
    expect(late).toContain("Who did two of the steps");
    expect(shown([draft({ about: "end", relation: "before" })], columns.slice(1))).not.toContain("Who did two of the steps");
    // A column the open log does not hold dates in stays readable.
    expect(shown([conditionDraft({ ...LATE, against: { kind: "column", name: "case:Wanted" } })])).toContain(">Wanted</option>");
  });
});

describe("LM-C234: kinds of exports not tried before", () => {
  const first = '"EXTF";700;21;"Buchungsstapel";13;20250901093012000;;"RE";"";"";29098;55003;20240701;4;20240701;20250630;"Buchungen";"";1;0;0;"EUR"';
  it("reads the bookings of DATEV, their days without a year from the file's first line", async () => {
    const text = [first, 'Umsatz (ohne Soll/Haben-Kz);Konto;Belegdatum;Belegfeld 1;Buchungstext',
      '100,00;10001;301;"RE1";"Rechnung; Teil 1"', '100,00;1200;3009;"RE1";"Zahlung"', '5,00;1200;3102;"RE2";""'].join("\r\n") + "\r\n";
    const file = await fileOfDatev(new File([text], "EXTF_Buchungsstapel.csv"), text);
    // The financial year begins in July: January is of the next calendar year. The 31st of February is left as it stands.
    expect((await file!.text()).split("\n").slice(0, 4)).toEqual(["Umsatz (ohne Soll/Haben-Kz);Konto;Belegdatum;Belegfeld 1;Buchungstext",
      '100,00;10001;2025-01-03;RE1;"Rechnung; Teil 1"', "100,00;1200;2024-09-30;RE1;Zahlung", "5,00;1200;3102;RE2;"]);
    expect(datevText(file)).toContain("the financial year from 01.07.2024, bookings up to 30.06.2025");
    expect(datevDate("03012025", datevPeriod(first)!)).toBe("2025-01-03");
    // Each month's file says its own year.
    const month = (year: string, day: string) => new File([`"EXTF";700;21;"Buchungsstapel";13;;;"RE";"";"";1;1;${year}0101;4;${year}0101;${year}1231;""\r\nKonto;Belegdatum;Belegfeld 1;Buchungstext\r\n1;${day};"RE1";"Rechnung"\r\n2;${day};"RE2";"Zahlung"\r\n`], `EXTF_${year}.csv`);
    const together = await (await combinedLogFile([month("2024", "3012"), month("2025", "701")])).text();
    expect(together).toContain("1;2024-12-30;RE1;Rechnung");
    expect(together).toContain("2;2025-01-07;RE2;Zahlung");
    expect(await fileOfDatev(new File(["a;b\n1;2\n"], "a.csv"), "a;b\n1;2\n")).toBeNull();
  });
  it("reads a plan's tasks under the summaries they belong to", async () => {
    const plan = ["ID,Name,Start,Finish,Outline Level", "1,All houses,Mon 3/3/25,Fri 5/30/25,1", "2,   House 1,Mon 3/3/25,Fri 3/28/25,2", "3,      Survey,Mon 3/3/25,Fri 3/7/25,3", "4,      Design,Mon 3/10/25,Fri 3/28/25,3",
      "5,   House 2,Mon 4/7/25,Fri 5/30/25,2", "6,      Survey,Mon 4/7/25,Fri 4/11/25,3", "7,      Design,Mon 4/14/25,Fri 5/30/25,3", ""].join("\n");
    const file = await fileWithOutline(new File([plan], "plan.csv"), plan);
    expect((await file!.text()).trim().split("\n")).toEqual(["Case,ID,Name,Start,Finish", "House 1,3,Survey,Mon 3/3/25,Fri 3/7/25", "House 1,4,Design,Mon 3/10/25,Fri 3/28/25", "House 2,6,Survey,Mon 4/7/25,Fri 4/11/25", "House 2,7,Design,Mon 4/14/25,Fri 5/30/25"]);
    expect(outlineText(file)).toContain("2 of them");
    // A list without levels, or whose levels jump, is no plan.
    expect(outlineOf(["Name", "Outline Level"], ["1", "3", "2", "1", "1", "2"].map((level, at) => [`t${at}`, level]))).toBeNull();
    expect(looksLikeDate("Fri 3/7/25")).toBe(true);
    expect(looksLikeDate("Lot 3/7/25")).toBe(false);
  });
  it("knows the warehouse's short names and says what Marketo's numbers stand for", () => {
    const names = ["dlytrn_id", "trndte", "actcod", "prtnum", "lodnum", "usr_id"], steps = ["RCV", "PUTAWAY", "PCK", "SSHIP"];
    const rows = Array.from({ length: 40 }, (_, at) => [`D${at}`, `202503${String(at % 28 + 1).padStart(2, "0")}081500`, steps[Math.floor(at / 10)], `PRT${at % 7}`, `L${at % 10}`, ["ANNA", "BEN"][at % 2]]);
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "lodnum", activityColumn: "actcod", timestampColumn: "trndte", resourceColumn: "usr_id" });
    expect(codedSteps(["12", "2", "6", "10"], "activityTypeId")?.groups.map(({ target }) => target)).toEqual(["New lead", "Fill out form", "Send email", "Open email"]);
    expect(codedSteps(["1", "2", "3"], "activityTypeId")).toBeNull();
  });
});
