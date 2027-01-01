// Round SN: the many small groups as one row, and groups put together called by a name of the reader's own.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { everyGroup, groupingSlices, OTHERS, pickGroups, type CompareChoice } from "../src/case-groups";
import { GroupOverviewPanel } from "../src/components/GroupOverviewPanel";
import { GroupPicker } from "../src/components/GroupPicker";
import { NameGroup } from "../src/components/NameGroup";
import { groupOverview, overviewTables } from "../src/group-overview";
import { groupsTogether, togetherId, valuesTogether } from "../src/joined-groups";
import { UTC_CLOCK } from "../src/log-clock";
import { filtersWithGroup, namedGroups, showNamedGroups, withNamedGroup } from "../src/named-groups";
import { logCasesSlices } from "../src/over-time";
import { reportFindingSlices } from "../src/report-findings";
import { reportSections } from "../src/report";
import { partAsked } from "../src/report-part";
import { wholly } from "../src/slices";
import { largestGroups, OVERVIEW_GROUPS, SMALLER, smallerGroup } from "../src/smaller-groups";
import { longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

const HOUR = 3_600_000, NAMES = ["Received", "Checked", "Approved"];
// Of 420 vendors the first have by far the most cases; those of the rest wait twice as long.
const vendorOf = (index: number) => `V${1000 + Math.floor(420 * ((index * 7919 % 2400) / 2400) ** 2.2)}`;
const traces: Trace[] = Array.from({ length: 2400 }, (_, index) => {
  const began = Date.UTC(2025, 0, 1) + index * 4 * HOUR, vendor = vendorOf(index), wait = (Number(vendor.slice(1)) > 1060 ? 60 : 30) + index % 9;
  return { case_id: `C-${index}`, attributes: { Vendor: vendor, Region: ["North", "South", "East"][index % 3] },
    events: [[0, 0], [1, 10], [2, 10 + wait]].map(([activity, at]) => ({ activity, resource: `Clerk ${(index + activity) % 90}`, timestamp: new Date(began + at * HOUR).toISOString() })) } as unknown as Trace;
});
const { table, running } = wholly(logCasesSlices(traces, NAMES)), size = traces.length;
const groupings = wholly(groupingSlices(traces, table, attributeBreakdowns(traces), { measure: calendarSeconds, clock: UTC_CLOCK, duration: longDuration, since: null, running }));
const by = (id: string) => groupings.find((grouping) => grouping.id === id)!, vendors = by("case:Vendor");
const pick = (choice: Partial<CompareChoice>) => pickGroups(groupings, { by: null, a: null, b: OTHERS, since: null, ...choice }, size)!;
const distinct = new Set(traces.map(({ attributes }) => attributes!.Vendor)).size, top = new Set(largestGroups(everyGroup(vendors)).map(({ id }) => id));
const rest = smallerGroup(vendors, size)!;
afterEach(() => showNamedGroups(undefined));

describe("round SN: the smaller groups together", () => {
  it("are every case of a value that has no row", () => {
    expect(top.size).toBe(OVERVIEW_GROUPS);
    const own = traces.flatMap(({ attributes }, index) => top.has(attributes!.Vendor!) ? [] : [index]);
    expect(traces.flatMap((_, index) => rest.holds(index) ? [index] : [])).toEqual(own);
    expect(rest.cases).toBe(own.length);
    expect(rest.smaller).toBe(distinct - OVERVIEW_GROUPS);
    expect(rest.name.words).toBe(`cases with one of the ${distinct - OVERVIEW_GROUPS} less common values of Vendor`);
    expect(valuesTogether(rest)!.length).toBe(distinct - OVERVIEW_GROUPS);
  });
  it("are not offered where all have a row, or where people share the cases", () => {
    expect(smallerGroup(by("case:Region"), size)).toBeNull();
    expect(everyGroup(by("resource")).length).toBeGreaterThan(OVERVIEW_GROUPS);
    expect(smallerGroup(by("resource"), size)).toBeNull();
    expect(smallerGroup(by("start"), size)).toBeNull();
    // A hundred days are no values to filter by: "the other 60 days together" is no group.
    expect(smallerGroup({ ...vendors, id: "start" }, size)).toBeNull();
  });
  it("can be compared, also together with a large one", () => {
    expect(pick({ by: "case:Vendor", a: SMALLER }).a).toBe(rest);
    const one = vendors.groups[0], both = pick({ by: "case:Vendor", a: togetherId([one.id, SMALLER]) }).a;
    expect(both.cases).toBe(one.cases! + rest.cases!);
    expect(valuesTogether(both)).toHaveLength(distinct - OVERVIEW_GROUPS + 1);
  });
  const overview = groupOverview(table, [...everyGroup(vendors), rest], calendarSeconds, false, { running, traces })!;
  it("are the last row, whatever their time, and the rows come to all the cases", () => {
    expect(overview.rows).toHaveLength(OVERVIEW_GROUPS + 1);
    expect(overview.rows.at(-1)!.id).toBe(SMALLER);
    expect(overview.rows.reduce((sum, row) => sum + row.cases, 0)).toBe(size);
    expect([overview.more, overview.smaller, overview.overlap]).toEqual([0, distinct - OVERVIEW_GROUPS, false]);
    expect(overview.standOut).toContain(SMALLER);
    expect([...overviewTables(overview, "Vendor")[0].rows].at(-2)![0]).toBe(rest.name.short);
  });
  it("are the last row before all cases in the report, which says how many of the others it shows", () => {
    const data = { dataset: "log.csv", trace_count: size, event_count: size * 3, edges: [], resources: { resources: [] }, traces, variants: [{ activities: [0, 1, 2], count: size }],
      activities: NAMES.map((name, step) => ({ name, count: size, start_count: step ? 0 : size, end_count: step === 2 ? size : 0, rework_cases: 0 })) } as unknown as MineraExport;
    const findings = wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null }));
    const { blocks } = reportSections({ ...findings, overview: { value: overview, label: "Vendor" } }).find(({ id }) => id === "comparison")!;
    const own = blocks.find((block) => block.kind === "table")!;
    expect(own.rows).toHaveLength(22);
    expect(own.rows.at(-2)![0]).toBe(rest.name.short);
    expect(JSON.stringify(blocks)).toContain(`20 of the 40 with the most cases; the other ${distinct - OVERVIEW_GROUPS} are together in the last row before all cases.`);
    expect(JSON.stringify(blocks)).not.toContain("more groups are left out");
  });
  it("stand in the table while only the first rows do", () => {
    const html = renderToStaticMarkup(createElement(GroupOverviewPanel, { overview, label: "Vendor", byStart: false, duration: longDuration, working: false, onPick: () => {}, onPickOf: () => {}, onPart: () => {} }));
    expect(html).toContain(`${distinct} groups by Vendor`);
    expect(html).toContain(`The 40 with the most cases, and the other ${distinct - OVERVIEW_GROUPS} together in the last row.`);
    expect(html).toContain("Show all 40<");
    expect(html.match(/compare-rest/g)).toHaveLength(1);
    expect(html).not.toContain("left out");
  });
});

describe("round SN: groups with a name of one's own", () => {
  const three = ["V1000", "V1001", "V1300"];
  it("are a column: these values, and all else", () => {
    const { columns, column } = withNamedGroup([], "case:Vendor", three, "Partners", ["case:Vendor", "case:Region"]);
    expect(column).toBe("Vendor group");
    expect(columns).toEqual([{ name: "Vendor group", kind: "rules", otherwise: "Others", rules: [{ value: "Partners", when: [[{ kind: "value", key: "case:Vendor", values: three }]] }] }]);
  });
  it("go into one column, each value into one of them", () => {
    const first = withNamedGroup([], "case:Vendor", three, "Partners", []), { columns } = withNamedGroup(first.columns, "case:Vendor", ["V1300", "V1400"], "On watch", []);
    expect(columns).toHaveLength(1);
    expect(namedGroups(columns, "case:Vendor")).toEqual([{ column: "Vendor group", name: "Partners", values: ["V1000", "V1001"] }, { column: "Vendor group", name: "On watch", values: ["V1300", "V1400"] }]);
    // Given again the name stands for the values given last; one left with none is gone.
    expect(namedGroups(withNamedGroup(columns, "case:Vendor", three, "On watch", []).columns, "case:Vendor")).toEqual([{ column: "Vendor group", name: "On watch", values: three }]);
  });
  it("take no name the log has, and leave other columns alone", () => {
    const late = { name: "Late", kind: "rules" as const, otherwise: "no", rules: [{ value: "yes", when: [[{ kind: "value" as const, key: "case:Region", values: ["North"] }, { kind: "duration" as const, min: 5 }]] }] };
    const { columns, column } = withNamedGroup([late], "case:Region", ["North", "South"], "Inland", ["case:region GROUP"]);
    expect(column).toBe("Region group 2");
    expect(columns[0]).toBe(late);
    // A column that leaves the rest empty, or says which values it is not, was made for something else.
    const region = { kind: "value" as const, key: "case:Region", values: ["North"] };
    for (const own of [{ name: "Cold", kind: "rules" as const, rules: [{ value: "yes", when: [[region]] }] }, { name: "Warm", kind: "rules" as const, otherwise: "no", rules: [{ value: "yes", when: [[{ ...region, not: true }]] }] }]) {
      expect(withNamedGroup([own], "case:Region", ["South"], "Inland", []).columns[0]).toBe(own);
      expect(namedGroups([own], "case:Region")).toEqual([]);
    }
    expect(withNamedGroup([], "org:resource", ["Ann"], "Night shift", []).column).toBe("Worked on by");
  });
  it("keep a filter on their old name", () => {
    const { filters } = filtersWithGroup({}, "case:Vendor", three, "Partners", []), kept = { ...filters, attributeConditions: [{ key: "case:Vendor group", keep: ["Partners"] }, { key: "case:Region", keep: ["Partners"] }] };
    const after = filtersWithGroup(kept, "case:Vendor", [...three].reverse(), "Key suppliers", []).filters;
    expect(after.attributeConditions).toEqual([{ key: "case:Vendor group", keep: ["Key suppliers"] }, { key: "case:Region", keep: ["Partners"] }]);
    expect(filtersWithGroup(kept, "case:Vendor", ["V1400"], "On watch", []).filters.attributeConditions).toEqual(kept.attributeConditions);
  });
  it("are called by it in Compare from then on", () => {
    const own = three.map((id) => everyGroup(vendors).find((group) => group.id === id) ?? vendors.rest!.groups().find((group) => group.id === id)!), named = () => groupsTogether(vendors, own, everyGroup(vendors), size).name;
    expect(named().short).not.toBe("Partners");
    showNamedGroups(withNamedGroup([], "case:Vendor", three, "Partners", []).columns);
    expect(named()).toEqual({ short: "Partners", words: "cases with Vendor group “Partners”" });
    expect(groupsTogether(vendors, own.slice(1), everyGroup(vendors), size).name.short).toBe("V1001 and V1300");
  });
  it("can be picked again, and named where they are picked", () => {
    showNamedGroups(withNamedGroup([], "case:Vendor", three, "Partners", []).columns);
    const naming = createElement(NameGroup, { them: "3 of Vendor", column: "Vendor group", name: "Partners", busy: false, onName: () => {} });
    const html = renderToStaticMarkup(createElement(GroupPicker, { label: "Vendor", side: "Compare", groups: everyGroup(vendors), chosen: three, named: [{ column: "Vendor group", name: "Partners", values: ["V1000", "V1001"] }, { column: "Vendor group", name: "Gone", values: ["X"] }], naming, onChange: () => {}, onDone: () => {} }));
    expect(html).toContain(">Partners (2)<");
    expect(html).not.toContain("Gone");
    expect(html).toContain("Rename…");
  });
});

describe("round SN: the part of the report it was opened for", () => {
  const sections = (["summary", "ends", "tables"] as const).map((id) => ({ id }));
  it("is the first asked for that is there", () => {
    expect(partAsked(["comparison", "ends"], sections)).toBe(sections[1]);
    expect(partAsked(["tables", "ends"], sections)).toBe(sections[2]);
    expect(partAsked(["comparison"], sections)).toBeNull();
    expect(partAsked(null, sections)).toBeNull();
    expect(partAsked(["tables"], null)).toBeNull();
  });
});
