import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Trace } from "../src/types";
import type { FilterOptions } from "../src/api";
import { caseSearchIndex } from "../src/app-logic";
import { caseSpan } from "../src/attribute-breakdown";
import { columnValues, findCases, parseCaseQuery, queryColumnNames, searchFilters } from "../src/case-search";
import { caseTable, spanHeader, stepToStep } from "../src/case-table";
import { describeFilters } from "../src/filter-summary";
import { logClock } from "../src/log-clock";
import { CaseColumnsPicker, readCaseTableChoice } from "../src/components/EventLogView";
import { ConditionFilterList } from "../src/components/StepRenameFields";
import { mineFormEntries } from "../src/api";
import { hasActiveFilters } from "../src/app-logic";
import { filterFormSeed } from "../src/filter-form-seed";
import { carriedFiltersOffer } from "../src/carry-filters";
import { withCondition } from "../src/attribute-breakdown";

// Round LM-C55: a search of column terms kept or left out as the filters themselves, and the time between two steps
// in the case table.

const names = ["Ticket created", "Triage", "Work started", "Resolved", "Closed", "Reopened"];
const at = (day: number, hour: number) => `2025-01-${String(day).padStart(2, "0")} ${String(hour).padStart(2, "0")}:00:00`;
const step = (activity: number, time: string, resource: string, group: string, category: string, priority: string) =>
  ({ activity, timestamp: time, resource, attributes: { "Assignment Group": group, Category: category, Priority: priority } });

const traces: Trace[] = [
  { case_id: "INC1", events: [step(0, at(6, 8), "Alice Moore", "Service Desk", "VPN", "P1"), step(1, at(6, 9), "Alice Moore", "Service Desk", "VPN", "P1"),
    step(2, at(7, 9), "Dan Evans", "Network", "VPN", "P1"), step(3, at(8, 9), "Dan Evans", "Network", "VPN", "P1"), step(4, at(9, 8), "System", "Service Desk", "VPN", "P1")] },
  { case_id: "INC2", events: [step(0, at(6, 10), "Ben Carter", "Service Desk", "Password", "P10"), step(1, at(6, 11), "Ben Carter", "Service Desk", "Password", "P10"),
    step(3, at(6, 12), "Ben Carter", "Service Desk", "Password", "P10"), step(4, at(7, 12), "System", "Service Desk", "Password", "P10")] },
  { case_id: "INC3", attributes: { Region: "West" }, events: [step(0, at(6, 11), "Chloe Diaz", "Service Desk", "vpn", "P2"),
    step(2, at(6, 15), "Eva Fox", "Network", "vpn", "P2"), step(3, at(6, 17), "Eva Fox", "Network", "vpn", "P2"),
    step(5, at(7, 9), "Eva Fox", "Network", "vpn", "P2"), step(1, at(7, 10), "Eva Fox", "Network", "vpn", "P2"), step(3, at(17, 11), "Eva Fox", "Network", "vpn", "P2")] },
  { case_id: "INC4", attributes: { Region: "East" }, events: [step(0, at(8, 8), "Alice Moore", "Service Desk", "Wi-Fi", "P3")] },
];

const columns = queryColumnNames(traces, { case_id: "Ticket ID", resource: "Agent", activity: "Action" });
const values = columnValues(traces, names);
const index = caseSearchIndex(traces, names);
const parse = (query: string) => parseCaseQuery(query, columns, values);
const found = (query: string) => findCases(index, parse(query), { activities: names }).map((row) => row.trace.case_id).sort();

/** The cases the server's filters keep, as they read (attribute filter in "traces" mode, case attribute, duration, length). */
function kept(filters: FilterOptions): string[] {
  return traces.filter((trace) => {
    const valueOf = (event: Trace["events"][number], key: string) => key === "concept:name" ? names[event.activity] : key === "org:resource" ? event.resource : event.attributes?.[key];
    if (filters.attributeKey) {
      const key = filters.attributeKey;
      const has = (set: string[] | undefined) => trace.events.some((event) => set!.includes(valueOf(event, key) ?? ""));
      if (filters.keepAttributeValues?.length && !has(filters.keepAttributeValues)) return false;
      if (filters.removeAttributeValues?.length && has(filters.removeAttributeValues)) return false;
    }
    if (filters.caseAttributeKey) {
      const value = trace.attributes?.[filters.caseAttributeKey];
      if (filters.keepCaseAttributeValues?.length && (value == null || !filters.keepCaseAttributeValues.includes(value))) return false;
      if (filters.removeCaseAttributeValues?.length && value != null && filters.removeCaseAttributeValues.includes(value)) return false;
    }
    for (const condition of filters.attributeConditions ?? []) {
      const values = condition.key.startsWith("case:") ? [trace.attributes?.[condition.key.slice(5)] ?? ""]
        : trace.events.filter((event) => !condition.activity || names[event.activity] === condition.activity).map((event) => valueOf(event, condition.key) ?? "");
      if (condition.keep?.length && !values.some((value) => condition.keep!.includes(value))) return false;
      if (condition.remove?.length && values.some((value) => condition.remove!.includes(value))) return false;
    }
    const span = caseSpan(trace)!, seconds = (span.last - span.first) / 1000;
    if (filters.caseDurationMin !== undefined && seconds < filters.caseDurationMin) return false;
    if (filters.caseDurationMax !== undefined && seconds > filters.caseDurationMax) return false;
    if (filters.minLength && trace.events.length < filters.minLength) return false;
    if (filters.maxLength && trace.events.length > filters.maxLength) return false;
    // Round LM-C233: lines of conditions, one of each line being enough.
    for (const line of filters.caseConditions ?? []) if (!line.some(({ kind, not, step, key = "", values = [], min = -Infinity, max = Infinity }) => {
      const cells = key.startsWith("case:") ? [trace.attributes?.[key.slice(5)] ?? ""] : trace.events.map((event) => valueOf(event, key) ?? "");
      const met = kind === "step" ? trace.events.some((event) => names[event.activity] === step) : kind === "duration" ? seconds >= min && seconds <= max
        : kind === "value" ? cells.some((value) => values.includes(value)) : null;
      if (met === null) throw new Error(`no test of ${kind}`);
      return met !== Boolean(not);
    })) return false;
    return true;
  }).map((trace) => trace.case_id).sort();
}

const context = { traces, activities: names, working: false };

describe("a search kept or left out as the filters themselves (round LM-C55)", () => {
  it("keeps a column's value through the attribute filter, in every spelling the log has", () => {
    const filters = searchFilters(null, parse("Category: VPN"), true, context)!;
    expect(filters).toMatchObject({ attributeKey: "Category", attributeMode: "traces", keepAttributeValues: ["VPN", "vpn"] });
    expect(describeFilters(filters)).toEqual(["only cases with Category any of “VPN” and “vpn”"]);
    expect(describeFilters(searchFilters(null, parse("priority: p1"), true, context)!)).toEqual(["only cases with Priority “P1”"]);
  });
  it("finds with the filters the same cases as the search, kept or left out", () => {
    const queries = ["Category: VPN", "Priority: P1", "-Priority: P1", "Priority != P1", "Step: Reopened", "Resource: Dan Evans", "Agent: Eva Fox",
      "Region: West", "-Region: West", "Duration > 1d", "Duration < 2d", "Duration: 1d", "Duration >= 1d Duration <= 3d", "Events >= 5", "Events < 5", "Events: 4",
      "Category: VPN Duration > 2d", "Region: East Events <= 1", "Assignment Group: Service Desk", "Priority: P1 Region: West",
      "Category: VPN Priority: P1", "Category: VPN -Step: Reopened", "Category: VPN Agent: Eva Fox", "Region: West -Region: East", "Step: Triage Step: Reopened Duration < 20d"];
    for (const query of queries) {
      const keep = searchFilters(null, parse(query), true, context);
      expect(keep, query).not.toBeNull();
      expect(kept(keep!), query).toEqual(found(query));
      const all = traces.map((trace) => trace.case_id).sort();
      const leave = searchFilters(null, parse(query), false, context);
      // Leaving out the cases with exactly 4 events is no single filter. Round LM-C233: several terms at once are a line
      // of conditions, where each term can be one.
      if (query !== "Events: 4" && (parse(query).terms.length === 1 || !query.includes("Events"))) {
        expect(leave, query).not.toBeNull();
        expect(kept(leave!), query).toEqual(all.filter((id) => !found(query).includes(id)));
      } else expect(leave, query).toBeNull();
    }
  });
  it("adds a condition when the filter for the column's kind holds one already", () => {
    const applied = { attributeKey: "Priority", attributeMode: "traces" as const, keepAttributeValues: ["P1", "P2"] };
    const filters = searchFilters(applied, parse("Step: Reopened"), false, context)!;
    expect(filters).toEqual({ ...applied, attributeConditions: [{ key: "concept:name", remove: ["Reopened"] }] });
    expect(describeFilters(filters)).toEqual(["only cases with Priority any of “P1” and “P2”", "cases without “Reopened”"]);
    const two = searchFilters(null, parse("Category: VPN Priority: P1"), true, context)!;
    expect(two.attributeConditions).toEqual([{ key: "Priority", keep: ["P1"] }]);
    expect(describeFilters(two)).toEqual(["only cases with Category any of “VPN” and “vpn”", "only cases with Priority “P1”"]);
  });
  it("goes by id for words, parts of values, dates, numbers compared, two event columns or a filter already in use", () => {
    for (const query of ["vpn", "Category: VPN vpn", "Events != 4", "Case ID: INC1", "Categry: VPN", "Duration > 1d Duration > 2d"])
      expect(searchFilters(null, parse(query), true, context), query).toBeNull();
    // A duration bound already applied: by id; a time frame applied stays beside the new filter.
    expect(searchFilters({ caseDurationMin: 3600 }, parse("Duration > 1d"), true, context)).toBeNull();
    expect(searchFilters({ timeFrom: "2025-01-01T00:00:00" }, parse("Category: VPN"), true, context)).toMatchObject({ timeFrom: "2025-01-01T00:00:00", attributeKey: "Category" });
    // Working hours on: the search counts working time, which this filter is not given.
    expect(searchFilters(null, parse("Duration > 1d"), true, { ...context, working: true })).toBeNull();
    expect(searchFilters(null, parse("Category: VPN"), true, { ...context, working: true })).not.toBeNull();
  });
  it("says the filter in words, as the Filters bar will", () => {
    expect(describeFilters(searchFilters(null, parse("Step: Reopened"), true, context)!)).toEqual(["cases with “Reopened”"]);
    expect(describeFilters(searchFilters(null, parse("Duration > 10d Events >= 5"), true, context)!)).toEqual(["duration at least 10 days", "at least 5 events per case"]);
    expect(describeFilters(searchFilters(null, parse("Region: West"), false, context)!)).toEqual(["Region: “West” removed"]);
  });
});

describe("the time between two steps in the case table (round LM-C55)", () => {
  const clock = logClock(traces);
  it("runs from the first time a case reached the first step to the first time it reached the second after it", () => {
    const table = caseTable(traces, { activities: names, clock, spans: [["Triage", "Resolved"], ["Resolved", "Triage"], ["Triage", "Nope"]], hidden: new Set(["Path", "Resources"]) });
    const headers = table.columns.map((column) => column.header);
    expect(headers).toContain(spanHeader("Triage", "Resolved", false));
    expect(headers).toContain("Hours from Resolved to Triage");
    expect(headers.some((header) => header.includes("Nope"))).toBe(false);
    const rows = [...table.rows], a = headers.indexOf("Hours from Triage to Resolved"), b = headers.indexOf("Hours from Resolved to Triage");
    // INC1: Triage day 6 09:00, Resolved day 8 09:00. INC2: 1 hour. INC3: Triage day 7 10:00, then Resolved day 17 11:00 (the earlier one comes before it).
    expect(rows.map((row) => row[a])).toEqual([48, 1, 241, null]);
    expect(rows.map((row) => row[b])).toEqual([null, null, 17, null]);
  });
  it("in working hours when that is on", () => {
    const table = caseTable(traces.slice(0, 1), { activities: names, clock, spans: [["Triage", "Resolved"]], measure: (from, to) => (to - from) / 1000 / 3 });
    const header = spanHeader("Triage", "Resolved", true);
    expect(header).toBe("Working hours from Triage to Resolved");
    expect([...table.rows][0][table.columns.findIndex((column) => column.header === header)]).toBe(16);
  });
  it("stepToStep gives null when the second never follows", () => {
    const trace = traces[1];
    const times = new Float64Array(trace.events.map((event) => Date.parse(event.timestamp.replace(" ", "T") + "Z")));
    expect(stepToStep(trace.events, times, 3, 1)).toBeNull();
    expect(stepToStep(trace.events, times, 1, 3)).toEqual([times[1], times[2]]);
  });
  it("keeps the pairs chosen and offers them in the column picker", () => {
    const stored = new Map([["minera.caseTableColumns", JSON.stringify({ hidden: [], steps: [], spans: [["Triage", "Resolved"], ["bad"], 3] })]]);
    vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); } });
    expect(readCaseTableChoice()).toEqual({ hidden: [], steps: [], spans: [["Triage", "Resolved"]] });
    vi.unstubAllGlobals();
    const html = renderToStaticMarkup(createElement(CaseColumnsPicker, { headers: () => ["Case ID"], activities: names, choice: { hidden: [], steps: [], spans: [["Triage", "Resolved"]] }, onChoose: () => undefined, working: false }));
    expect(html).toContain("Columns (chosen)");
  });
});

describe("the search for the time between two steps (round LM-C55)", () => {
  it("reads “Triage → Resolved > 2d”, “Triage to Resolved”, “->” and quoted names", () => {
    // INC1 48 h, INC2 1 h, INC3 241 h, INC4 never.
    expect(found("Triage → Resolved > 2d")).toEqual(["INC3"]);
    expect(found("Triage → Resolved >= 2d")).toEqual(["INC1", "INC3"]);
    expect(found("triage to resolved < 1d")).toEqual(["INC2"]);
    expect(found('"Triage" -> "Resolved": 48h')).toEqual(["INC1", "INC3"]);
    expect(found("Resolved → Triage > 1h")).toEqual(["INC3"]);
    expect(found("Triage → Resolved > 1d Category: VPN")).toEqual(["INC1", "INC3"]);
    const parsed = parse("Triage → Resolved > 2d");
    expect(parsed.terms).toHaveLength(1);
    expect(parsed.terms[0]).toMatchObject({ kind: "column", column: { kind: "between", from: "triage", to: "resolved" }, op: ">", number: 172800 });
    // Round LM-C56: a filter of its own (the cases go by id no more).
    expect(searchFilters(null, parsed, true, context)).toEqual({ stepSpan: { from: "Triage", to: "Resolved", min: 172800.001 } });
    // Without an operator the words are words.
    expect(parse("Triage to Resolved").terms.every((term) => term.kind === "text")).toBe(true);
  });
  it("counts working time when that is on", () => {
    const rows = findCases(index, parse("Triage → Resolved > 20h"), { activities: names, measure: (from, to) => (to - from) / 1000 / 3 });
    expect(rows.map((row) => row.trace.case_id).sort()).toEqual(["INC3"]);
  });
});

describe("more columns' values on whole cases (round LM-C55)", () => {
  const conditions = [{ key: "Priority", keep: ["P1", "P2"] }, { key: "Team", activity: "Approve", remove: ["North, East"] }, { key: "concept:name", keep: ["A"], remove: ["B"] }];
  it("sends them as [column, step, keep or remove, values] rows, counts them as a filter and says them", () => {
    expect(mineFormEntries({ attributeConditions: conditions })).toContainEqual(["attribute_conditions_json",
      JSON.stringify([["Priority", "", "keep", "P1", "P2"], ["Team", "Approve", "remove", "North, East"], ["concept:name", "", "keep", "A"], ["concept:name", "", "remove", "B"]])]);
    expect(mineFormEntries({ attributeConditions: [] }).some(([key]) => key.includes("conditions"))).toBe(false);
    expect(hasActiveFilters({ attributeConditions: conditions })).toBeTruthy();
    expect(describeFilters({ attributeConditions: conditions })).toEqual([
      "only cases with Priority any of “P1” and “P2”", "cases with Team “North, East” on “Approve” left out", "cases with “A”", "cases without “B”"]);
    expect(describeFilters({ attributeConditions: [{ key: "org:resource", keep: ["Dan Evans"] }] })).toEqual(["only cases “Dan Evans” worked on"]);
  });
  it("joins a value to a condition on the same column and step, a value kept no longer left out", () => {
    let filters = withCondition({}, { key: "Priority" }, ["P1"], true);
    filters = withCondition(filters, { key: "Priority" }, ["P2"], true);
    expect(filters.attributeConditions).toEqual([{ key: "Priority", keep: ["P1", "P2"] }]);
    filters = withCondition(filters, { key: "Priority", activity: "Approve" }, ["P3"], false);
    expect(filters.attributeConditions).toEqual([{ key: "Priority", keep: ["P1", "P2"] }, { key: "Priority", activity: "Approve", remove: ["P3"] }]);
    filters = withCondition(filters, { key: "Priority", activity: "Approve" }, ["P3"], true);
    expect(filters.attributeConditions).toEqual([{ key: "Priority", keep: ["P1", "P2"] }, { key: "Priority", activity: "Approve", keep: ["P3"] }]);
  });
  it("brings them back into the Filters form, each to drop", () => {
    const { seed, carried } = filterFormSeed({ attributeConditions: conditions });
    expect(seed.attributeConditions).toEqual(conditions);
    expect(carried).toEqual({});
    const html = renderToStaticMarkup(createElement(ConditionFilterList, { conditions, onChange: () => {} }));
    expect(html).toContain("Picked");
    expect(html).toContain("cases with Team “North, East” on “Approve” left out");
    expect(html).toContain("Drop the filter: only cases with Priority any of “P1” and “P2”");
    expect(renderToStaticMarkup(createElement(ConditionFilterList, { conditions: [], onChange: () => {} }))).toBe("");
  });
  it("checks a carried condition's steps and resources on the next log", () => {
    const log = { activities: ["Triage", "Resolved"], resources: ["Dan Evans"] };
    const offer = carriedFiltersOffer({ from: "tickets_jan.csv", filters: { attributeConditions: [{ key: "concept:name", keep: ["Reopened"] }, { key: "org:resource", remove: ["Eva Fox"] }] } }, log);
    expect(offer.missing).toEqual(["has no activity “Reopened”", "has no resource “Eva Fox”"]);
    expect(offer.keepsNothing).toBe(true);
    const fine = carriedFiltersOffer({ from: "tickets_jan.csv", filters: { attributeConditions: [{ key: "Category", keep: ["VPN"] }, { key: "concept:name", remove: ["Reopened"] }] } }, log);
    expect(fine.keepsNothing).toBe(false);
    expect(fine.phrases).toEqual(["only cases with Category “VPN”", "cases without “Reopened”"]);
  });
});
