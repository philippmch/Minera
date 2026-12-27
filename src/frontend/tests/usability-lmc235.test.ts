// Round LM-C235: columns of the reader's own, worked out for every case: late or not, a margin, a group, a time, who approved.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mineFormEntries, type FilterOptions } from "../src/api";
import { asCaseAttributes, askAddedColumns } from "../src/added-column-stats";
import { addedColumnRows, columnSources, columnSteps, columnWords, nameTaken, withColumnChanged, withoutOwnedColumns, type AddedColumn } from "../src/added-columns";
import { hasActiveFilters, leavesOut } from "../src/app-logic";
import { attributeBreakdowns, comparedColumns, durationStandOuts, tellingColumns } from "../src/attribute-breakdown";
import { carriedFiltersOffer } from "../src/carry-filters";
import { columnDraft, draftColumn, newColumnDraft, newTerm, readLimits, suggestedName, type ColumnDraft } from "../src/column-drafts";
import { AddColumnButton, AddedColumnsContext, AddedColumnsLine } from "../src/components/AddedColumns";
import { AddColumnForm } from "../src/components/AddColumnForm";
import { addedColumnText } from "../src/components/AddColumnDialog";
import { CarriedFiltersNotice } from "../src/components/CarriedFiltersNotice";
import { newDraft, type DraftSchedule } from "../src/condition-drafts";
import { csvNeedsColumnChoice, guessCsvRoles, plannedColumnName } from "../src/csv-column-guess";
import { milestoneColumns } from "../src/csv-milestones";
import { fileWithStatusesSet, statusRowsText } from "../src/csv-status-rows";
import { codedSteps } from "../src/sap-codes";
import { carriedWithoutFilters, filterFormSeed } from "../src/filter-form-seed";
import { filterParts } from "../src/filter-parts";
import { describeFilters } from "../src/filter-summary";
import { filtersWithRenames } from "../src/rename-carry";
import { needsStartColumn, withDurationStart } from "../src/start-durations";
import { showTimeColumns, timeColumnsOf } from "../src/time-columns";
import type { Trace } from "../src/types";

const LATE: AddedColumn = { name: "Late", kind: "rules", otherwise: "No", rules: [{ value: "Yes", when: [[{ kind: "gap", moment: { kind: "step", name: "Deliver" }, against: { kind: "column", name: "Promised date" }, min: 0.001 }]] }] };
const MARGIN: AddedColumn = { name: "Margin", kind: "number", terms: [{ sign: "+", kind: "value", key: "Invoiced" }, { sign: "-", kind: "value", key: "Ordered" }] };
const DAYS: AddedColumn = { name: "Days", kind: "number", terms: [{ sign: "+", kind: "time", from: { kind: "step", name: "Order" }, to: { kind: "step", name: "Deliver" }, unit: 86400, unitName: "days" }] };
const APPROVER: AddedColumn = { name: "Approver", kind: "taken", key: "org:resource", step: "Approve" };
const SLOW: AddedColumn = { name: "Slow", kind: "rules", rules: [{ value: "slow", when: [[{ kind: "number", key: "case:Days", min: 20 }]] }] };
const ALL = [LATE, MARGIN, DAYS, APPROVER, SLOW];
const HOURS: DraftSchedule = { wire: "32400-61200", dayHours: 8, text: "Mon-Fri 09:00-17:00" };

describe("columns of the reader's own", () => {
  it("are sent as rows, each column followed by what it is worked out from", () => {
    expect(addedColumnRows(ALL)).toEqual([
      ["column", "Late", "rules", "No"], ["value", "Yes"], ["when", "1", "is", "gap", "step", "Deliver", "column", "Promised date", "0.001", ""],
      ["column", "Margin", "number"], ["+", "value", "Invoiced", "", "last"], ["-", "value", "Ordered", "", "last"],
      ["column", "Days", "number"], ["+", "time", "step", "Order", "step", "Deliver", "86400", "", "", ""],
      ["column", "Approver", "taken", "org:resource", "Approve", "last"],
      ["column", "Slow", "rules", ""], ["value", "slow"], ["when", "1", "is", "number", "case:Days", "", "20", ""],
    ]);
    expect(addedColumnRows([{ name: "N", kind: "number", terms: [{ sign: "+", kind: "times", step: "Check" }, { sign: "/", kind: "times" }, { sign: "*", kind: "constant", number: 100 }, { sign: "+", kind: "distinct", key: "org:resource" }] }]))
      .toEqual([["column", "N", "number"], ["+", "times", "Check"], ["/", "times", ""], ["*", "constant", "100"], ["+", "distinct", "org:resource", ""]]);
    expect(JSON.parse(Object.fromEntries(mineFormEntries({ addedColumns: ALL })).own_columns_json)).toHaveLength(12);
    expect(mineFormEntries({ addedColumns: [] })).toEqual(mineFormEntries({}));
  });

  it("are said in words", () => {
    expect(ALL.map(columnWords)).toEqual([
      "“Yes” where “Deliver” is done after Promised date; otherwise “No”", "Invoiced less Ordered", "The days from “Order” to “Deliver”", "Who did it at “Approve”", "“slow” where Days is at least 20",
    ]);
    expect(describeFilters({ addedColumns: ALL.slice(0, 2) })).toEqual(["columns “Late” and “Margin” added"]);
  });

  it("know the steps and columns they are worked out from", () => {
    expect(columnSteps(DAYS)).toEqual(["Order", "Deliver"]);
    expect([LATE, MARGIN, APPROVER, SLOW].map(columnSources)).toEqual([["Promised date"], ["Invoiced", "Ordered"], ["org:resource"], ["Days"]]);
  });

  it("leave no case out", () => {
    expect(hasActiveFilters({ addedColumns: [LATE] })).toBe(true);
    expect(leavesOut({ addedColumns: [LATE] })).toBe(false);
  });

  it("take a name that is free", () => {
    expect(nameTaken(" ", [], [])).toMatch(/give it a name/);
    expect(nameTaken("state", ["case:State"], [])).toMatch(/the log has a column “state”/);
    expect(nameTaken("Late", [], ALL)).toMatch(/you have a column/);
    expect(nameTaken("Late", [], ALL, "Late")).toBeNull();
    expect(nameTaken("time:timestamp", [], [])).toMatch(/cannot be/);
  });
});

describe("filters beside added columns", () => {
  const FILTERS: FilterOptions = { minLength: 2, addedColumns: ALL, caseConditions: [[{ kind: "value", key: "case:Slow", values: ["slow"] }], [{ kind: "number", key: "Ordered", min: 5 }]], attributeConditions: [{ key: "case:Late", keep: ["Yes"] }], numericAttributeKey: "Days", numericAttributeMin: 3 };

  it("go with the column they ask about, and with what is worked out from it", () => {
    const { filters, also } = withColumnChanged(FILTERS, "Days", null);
    expect(filters).toEqual({ minLength: 2, addedColumns: [LATE, MARGIN, APPROVER], caseConditions: [[{ kind: "number", key: "Ordered", min: 5 }]], attributeConditions: [{ key: "case:Late", keep: ["Yes"] }] });
    expect(also).toBe(3);
    expect(withColumnChanged({ addedColumns: [LATE] }, "Late", null)).toEqual({ filters: {}, also: 0 });
  });

  it("follow its new name", () => {
    const { filters } = withColumnChanged(FILTERS, "Days", { ...DAYS, name: "Lead time" });
    expect(filters.addedColumns!.map(({ name }) => name)).toEqual(["Late", "Margin", "Lead time", "Approver", "Slow"]);
    expect(filters.addedColumns![4].rules![0].when[0][0].key).toBe("case:Lead time");
    expect(filters.numericAttributeKey).toBe("Lead time");
  });

  it("are taken off one by one, and cleared without the columns", () => {
    const parts = filterParts(FILTERS);
    expect(parts.filter(({ column }) => column).map(({ text, also }) => [text, also])).toEqual([
      ["column “Late” added", "a filter or column that asks about it"], ["column “Margin” added", undefined], ["column “Days” added", "3 filters or columns that ask about it"], ["column “Approver” added", undefined], ["column “Slow” added", "a filter or column that asks about it"],
    ]);
    const { carried } = filterFormSeed(FILTERS);
    expect(carriedWithoutFilters(carried)).toEqual({ addedColumns: ALL });
  });

  it("and the columns follow a step's new name", () => {
    const { filters } = filtersWithRenames({ addedColumns: ALL }, { renameActivities: [["Deliver", "Ship"], ["Approve", "Release"]] });
    expect(columnSteps(filters.addedColumns![0])).toEqual(["Ship"]);
    expect(columnSteps(filters.addedColumns![2])).toEqual(["Order", "Ship"]);
    expect(filters.addedColumns![3].step).toBe("Release");
  });

  it("count how long a case takes from the first step's start", () => {
    const long: AddedColumn = { name: "Took", kind: "number", terms: [{ sign: "+", kind: "time", from: { kind: "start" }, to: { kind: "end" }, unit: 3600 }] };
    expect(needsStartColumn({ addedColumns: ALL })).toBe(false);
    expect(needsStartColumn({ addedColumns: [long] })).toBe(true);
    const started = withDurationStart({ addedColumns: [MARGIN, long] }, { key: "Begin", dayFirst: true });
    expect(started.addedColumns![0]).toEqual(MARGIN);
    expect(started.addedColumns![1].terms![0]).toMatchObject({ startColumn: "Begin", startDayFirst: true });
    expect(withDurationStart(started, null).addedColumns![1].terms![0]).not.toHaveProperty("startColumn");
  });
});

describe("the next export", () => {
  const log = { activities: ["Order", "Approve", "Deliver"], resources: ["Bo"] };

  it("is given the same columns, and is told what it lacks", () => {
    const offer = carriedFiltersOffer({ from: "nov.csv", filters: { addedColumns: ALL } }, { ...log, columns: ["Ordered", "case:Promised date"] });
    expect(offer.missing).toEqual(["has no column “Invoiced”"]);
    expect(offer.filters.addedColumns).toEqual(ALL);
    expect(offer.keepsNothing).toBe(false);
    const html = renderToStaticMarkup(createElement(CarriedFiltersNotice, { carried: { from: "nov.csv", filters: { addedColumns: [LATE] } }, dataset: "dec.csv", ...log, columns: ["Promised date"], onApply: vi.fn(), onDismiss: vi.fn() }));
    expect(html).toContain("nov.csv was given columns:");
    expect(html).toContain("Add the same column<");
  });

  it("keeps its own column where it has one of that name: a download opened again", () => {
    expect(withoutOwnedColumns({ minLength: 2, addedColumns: [LATE, DAYS] }, ["Order", "case:Late", "Days"])).toEqual({ minLength: 2 });
    expect(carriedFiltersOffer({ from: "nov.csv", filters: { addedColumns: [LATE, MARGIN] } }, { ...log, columns: ["Late", "Ordered", "Invoiced"] }).filters.addedColumns).toEqual([MARGIN]);
  });
});

describe("the form", () => {
  const draft = (change: Partial<ColumnDraft>): ColumnDraft => ({ ...newColumnDraft(change.choice), ...change });

  it("reads a column back as it was put together", () => {
    for (const column of [...ALL, { name: "Area", kind: "rules", otherwise: "East", rules: [{ value: "South", when: [[{ kind: "value", key: "State", values: ["Bayern"] }]] }, { value: "North", when: [[{ kind: "value", key: "State", values: ["Hamburg"] }]] }] } as AddedColumn])
      expect(draftColumn(columnDraft(column), HOURS)).toEqual({ column });
    expect(columnDraft(LATE).choice).toBe("yes");
    expect(columnDraft(SLOW).choice).toBe("groups");
    expect([DAYS, MARGIN, APPROVER].map((column) => columnDraft(column).choice)).toEqual(["time", "number", "taken"]);
  });

  it("puts a number in bands between the limits typed", () => {
    expect(readLimits("1,000; 5,000")).toEqual([1000, 5000]);
    expect(readLimits("0.5, 2, 1")).toEqual([0.5, 1, 2]);
    expect(readLimits("many")).toBeNull();
    const read = draftColumn(draft({ choice: "bands", name: "Size", bandsOf: "Ordered", limits: "1000 5000" }), HOURS);
    if (!("column" in read)) throw new Error(read.lacks);
    expect(read.column.rules!.map(({ value }) => value)).toEqual(["5,000 or more", "1,000 to under 5,000", "under 1,000"]);
    expect(columnDraft(read.column)).toMatchObject({ choice: "bands", bandsOf: "Ordered", limits: "1000; 5000" });
  });

  it("counts a time in working hours between steps, not to a date", () => {
    const time = draft({ choice: "time", name: "T", terms: [{ ...newTerm("+", "time"), from: "step:Order", to: "step:Deliver", unit: "working days" }] });
    expect(draftColumn(time, HOURS)).toMatchObject({ column: { terms: [{ unit: 28800, unitName: "working days", workingSlots: "32400-61200" }] } });
    expect(draftColumn({ ...time, terms: [{ ...time.terms[0], to: "column:Promised date" }] }, HOURS)).toHaveProperty("lacks");
  });

  it("says what is missing", () => {
    const lacks = (own: Partial<ColumnDraft>) => { const read = draftColumn(draft(own), HOURS); return "lacks" in read ? read.lacks : null; };
    expect(lacks({ choice: "yes" })).toMatch(/choose what it is about/);
    expect(lacks({ choice: "groups", rules: [{ value: "", lines: [[newDraft()]] }] })).toBe("name every group");
    expect(lacks({ choice: "groups", rules: [{ value: "A", lines: [] }] })).toBe("say which cases are “A”");
    expect(lacks({ choice: "number" })).toBe("choose what to reckon with");
    expect(lacks({ choice: "time", terms: [{ ...newTerm("+", "time"), from: "start", to: "start" }] })).toBe("pick two different moments");
    expect(lacks({ choice: "taken" })).toBe("pick the column");
  });

  it("offers a name", () => {
    expect([MARGIN, DAYS, APPROVER, LATE].map(suggestedName)).toEqual(["Invoiced less Ordered", "Order to Deliver (days)", "Person at Approve", ""]);
  });

  it("says what a column comes to", () => {
    expect(addedColumnText({ name: "Late", cases: 1390, filled: 1390, distinct: 2, values: [["No", 1078], ["Yes", 312]] })).toBe("No 1,078 cases (78%) · Yes 312 (22%).");
    expect(addedColumnText({ name: "M", cases: 10, filled: 8, distinct: 8, values: [], numbers: { min: -3.456, median: 1, mean: 2, max: 1234.5, sum: 9 } })).toBe("From -3.46 to 1,235, 1 in the middle, 2 on average. 2 of 10 cases have none.");
    expect(addedColumnText({ name: "M", cases: 10, filled: 0, distinct: 0, values: [] })).toBe("No case would have a value in it.");
  });

  it("shows the log's columns and those added before, and none of its own", () => {
    const attributes = [{ key: "Ordered", events: 3, cases: 3, distinct_values: 3, values: [{ value: "1", count: 1 }, { value: "2.5", count: 1 }] }] as never;
    const form = (column?: AddedColumn) => renderToStaticMarkup(createElement(AddColumnForm, {
      column, filters: { addedColumns: [DAYS, SLOW] }, activities: ["Order", "Deliver"], attributes, caseAttributes: [], resources: ["Bo"],
      stats: [{ name: "Days", cases: 3, filled: 3, distinct: 2, values: [["3", 2], ["4", 1]] }, { name: "Slow", cases: 3, filled: 1, distinct: 1, values: [["slow", 1]] }],
      withStarts: async (filters) => filters, onDone: vi.fn(), onCancel: vi.fn(),
    }));
    expect(form()).toContain(">Slow</option>");
    const changing = form(SLOW);
    expect(changing).toContain("Change the column “Slow”");
    expect(changing).toContain(">Days</option>");
    expect(changing).not.toContain(">Slow</option>");
  });
});

describe("in the views", () => {
  afterEach(() => { showTimeColumns(undefined); vi.unstubAllGlobals(); });

  it("the columns stand above the log, to be changed or taken off", () => {
    const show = (columns: AddedColumn[] | null, of: typeof AddColumnButton | typeof AddedColumnsLine = AddedColumnsLine) =>
      renderToStaticMarkup(createElement(AddedColumnsContext.Provider, { value: columns && { columns, busy: false, onForm: vi.fn(), onRemove: vi.fn() } }, createElement(of as typeof AddColumnButton)));
    expect(show([])).toContain("Add a column…");
    expect(show([LATE, DAYS])).toContain("Your columns:");
    expect(show([LATE, DAYS])).toContain("Take off the column Late");
    expect(show(null)).toBe("");
    expect(show(null, AddColumnButton)).toBe("");
  });

  it("the server is asked what they come to, by the names in force and no filter", async () => {
    const sent: Record<string, string>[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      sent.push(Object.fromEntries((init.body as FormData).entries()) as Record<string, string>);
      return new Response(JSON.stringify({ cases: 9, columns: [{ name: "Late", filled: 9, distinct: 2, values: [["No", 7], ["Yes", 2]] }] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }));
    const stats = await askAddedColumns({ addedColumns: [LATE], renameActivities: [["Send", "Deliver"]], minLength: 3 });
    expect(Object.keys(sent[0]).sort()).toEqual(["include_traces", "own_columns_json", "rename_activities_json"]);
    expect(asCaseAttributes(stats)).toEqual([{ key: "Late", cases: 9, distinct_values: 2, values: [{ value: "No", count: 7 }, { value: "Yes", count: 2 }] }]);
    expect(await askAddedColumns({})).toEqual([]);
  });

  it("a time that was added, and what follows from it, are no reason why cases take long", () => {
    expect(timeColumnsOf(ALL)).toEqual({ times: ["Days"], judged: ["Late", "Slow"], between: [], ways: [] });
    const traces: Trace[] = Array.from({ length: 200 }, (_, index) => {
      const days = index % 4 === 0 ? 20 : 2 + index % 3, region = index % 2 ? "Nord" : "West";
      const at = (day: number) => new Date(Date.UTC(2025, 0, 1 + day)).toISOString();
      return { case_id: `c${index}`, attributes: { Behind: days === 20 ? "ja" : "nein", Lead: String(days), Region: region }, events: [{ activity: 0, timestamp: at(0) }, { activity: 1, timestamp: at(days) }, { activity: 2, timestamp: at(days + index % 5) }] };
    }) as unknown as Trace[];
    const told = () => { const columns = attributeBreakdowns([...traces]); return { keys: durationStandOuts(traces, columns, ["Order", "Deliver", "Bill"]).map(({ key }) => key), columns }; };
    expect(told().keys).toContain("Behind");
    showTimeColumns({ times: ["Lead"], judged: ["Behind"], between: [], ways: [] });
    const { keys, columns } = told();
    expect(keys).not.toContain("Behind");
    expect(keys).not.toContain("Lead");
    // They are still there to tell the cases apart by.
    expect(tellingColumns(columns).map(({ key }) => key)).not.toContain("Lead");
    expect(comparedColumns(columns).map(({ key }) => key).sort()).toEqual(["Behind", "Lead", "Region"]);
  });
});

describe("exports not tried before", () => {
  const day = (at: number) => `${String(1 + at % 28).padStart(2, "0")}/0${1 + Math.floor(at / 28) % 9}/2025`;
  const ledger = (reference: (invoice: number, kind: string) => string) => Array.from({ length: 60 }, (_, at) => {
    const invoice = Math.floor(at / 2), kind = at % 2 ? "SR" : "SI";
    return [String(at + 1), kind, `CUST${invoice % 7}`, "4000", kind === "SI" ? "Goods sold" : "Sales Receipt", day(invoice + (at % 2) * 20), reference(invoice, kind), "100.00", kind === "SR" ? day(invoice + 24) : ""];
  });
  const NAMES = ["No", "Type", "Account", "Nominal", "Details", "Date", "Ref", "Net", "Bank Rec. Date"];

  it("Sage's transactions are the steps of their invoice, or of the customer where payments name none", () => {
    const invoices = ledger((invoice) => String(10400 + invoice));
    expect(csvNeedsColumnChoice(NAMES, invoices)).toBe(true);
    expect(milestoneColumns(NAMES, invoices)).toBeNull();
    expect(guessCsvRoles(NAMES, invoices)).toMatchObject({ caseColumn: "Ref", activityColumn: "Type", timestampColumn: "Date" });
    expect(guessCsvRoles(NAMES, ledger((invoice, kind) => kind === "SI" ? String(10400 + invoice) : `BACS${invoice}`))).toMatchObject({ caseColumn: "Account", activityColumn: "Type" });
    // Orders that have a type and a reference are none of Sage's.
    expect(guessCsvRoles(NAMES, invoices.map((row) => row.map((cell, at) => at === 1 ? cell === "SI" ? "New" : "Repair" : cell))).activityColumn).not.toBe("Type");
    expect(codedSteps(["SI", "SR", "SC"], "Type")).toMatchObject({ groups: [{ target: "Sales invoice" }, { target: "Sales receipt" }, { target: "Sales credit" }] });
    expect(codedSteps(["CR", "PR"], "Type")).toBeNull();
  });

  it("the dates SAP plans an order by are no steps", () => {
    for (const name of ["Bas. start date", "Basic fin. date", "Basic finish date", "Eckendtermin", "GLTRP", "Required End", "Sched. start"]) expect(plannedColumnName(name), name).toBe(true);
    for (const name of ["Actual start", "Actual finish", "Created on", "GLTRI", "Requested on", "Basis"]) expect(plannedColumnName(name), name).toBe(false);
  });

  it("SAP's history of statuses is read by the statuses that were set", async () => {
    const text = "OBJNR;STAT;CHGNR;USNAM;UDATE;UTIME;INACT\nOR1;I0001;001;BO;20250106;080000;\nOR1;I0001;002;BO;20250107;090000;X\nOR1;I0002;002;BO;20250107;090000;\nOR1;I0045;003;AN;20250109;100000;\n";
    const read = await fileWithStatusesSet(new File([text], "jcds.csv"), text);
    expect((await read!.text()).trim().split("\n")).toEqual(text.trim().split("\n").filter((line) => !line.endsWith("X")));
    expect(statusRowsText(read)).toContain("The 1 row with an X under “INACT”");
    for (const other of [text.replace(/X/g, ""), text.replace(/I0/g, "S0"), text.replace("INACT", "Note")]) expect(await fileWithStatusesSet(new File([other], "a.csv"), other)).toBeNull();
  });
});
