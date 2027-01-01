// Round SM: several groups put together as one side of Compare, and their cases kept by the values of their column.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { groupingSlices, groupSides, OTHERS, pickGroups, type CompareChoice } from "../src/case-groups";
import { RUNNING } from "../src/case-target";
import { compareSlices, comparisonSentences } from "../src/compare";
import { isGiven } from "../src/given-steps";
import { idsTogether, togetherId, valuesTogether, wordsTogether } from "../src/joined-groups";
import { describeFilters } from "../src/filter-summary";
import { filterKey, withValues } from "../src/keep-groups";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

const HOUR = 3_600_000, NAMES = ["Received", "Checked", "Declined", "Withdrawn", "Approved"];
const traces: Trace[] = Array.from({ length: 1800 }, (_, index) => {
  const end = index % 5 === 0 ? 2 : index % 5 === 1 ? 3 : 4, began = Date.UTC(2025, 0, 1) + index * 4 * HOUR, slow = index % 3 === 0 ? 90 : 20;
  const path: [number, number][] = index % 50 === 9 ? [[0, 0]] : [[0, 0], [1, 10], [end, 10 + slow + index % 7]];
  return { case_id: `C-${index}`, attributes: { Vendor: `V${1000 + Math.floor(420 * (index % 97) * (index % 89) / (97 * 89))}`, Region: ["North", "South", "East", "West"][index % 4], Amount: String(10 + index * 37 % 5000) },
    events: path.map(([activity, at]) => ({ activity, resource: `Clerk ${(index + activity) % 9}`, timestamp: new Date(began + at * HOUR).toISOString() })) } as unknown as Trace;
});
const cases = wholly(logCasesSlices(traces, NAMES)), { table, running } = cases, size = traces.length;
const groupings = wholly(groupingSlices(traces, table, attributeBreakdowns(traces), { measure: calendarSeconds, clock: UTC_CLOCK, duration: longDuration, since: null, running }));
const by = (id: string) => groupings.find((grouping) => grouping.id === id)!;
const pick = (choice: Partial<CompareChoice>) => pickGroups(groupings, { by: null, a: null, b: OTHERS, since: null, ...choice }, size)!;
const held = (holds: (index: number) => boolean) => traces.flatMap((_, index) => holds(index) ? [index] : []);
const region = (...names: string[]) => traces.flatMap(({ attributes }, index) => names.includes(attributes!.Region!) ? [index] : []);

describe("round SM: groups put together", () => {
  it("are one side of the comparison, and two more the other", () => {
    const { a, b } = pick({ by: "case:Region", a: togetherId(["North", "East"]), b: togetherId(["South", "West"]) });
    expect(held(a.holds)).toEqual(region("North", "East"));
    expect(a.cases).toBe(900);
    expect(held(b!.holds)).toEqual(region("South", "West"));
    expect(a.name.words).toMatch(/^cases with Region “(North|East)” or “(North|East)”$/);
    expect(groupSides(size, a, b).both).toBe(0);
  });
  it("are found among those beyond the listed ones too, each case once", () => {
    const vendors = by("case:Vendor"), ids = [vendors.groups[0].id, ...vendors.rest!.groups().slice(0, 3).map(({ id }) => id)], { a } = pick({ by: "case:Vendor", a: togetherId(ids) });
    expect(held(a.holds)).toEqual(traces.flatMap(({ attributes }, index) => ids.includes(attributes!.Vendor!) ? [index] : []));
    expect(a.cases).toBe(held(a.holds).length);
    expect(a.name.short).toBe(`${ids[0]}, ${ids[1]} and 2 more`);
    const people = pick({ by: "resource", a: togetherId(["Clerk 1", "Clerk 2"]) }).a;
    expect(held(people.holds)).toEqual(traces.flatMap(({ events }, index) => events.some(({ resource }) => resource === "Clerk 1" || resource === "Clerk 2") ? [index] : []));
    expect(people.name.words).toBe("cases “Clerk 1” or “Clerk 2” worked on");
  });
  it("go on without one a filter left out, and alone where only one is there", () => {
    expect(pick({ by: "case:Region", a: togetherId(["North", "gone"]) }).a).toBe(by("case:Region").groups.find(({ id }) => id === "North"));
    expect(idsTogether(pick({ by: "case:Region", a: togetherId(["North", "gone", "East"]) }).a.id).sort()).toEqual(["East", "North"]);
    expect(pick({ by: "case:Region", a: togetherId(["gone", "lost"]) }).a.id).toBe(by("case:Region").groups[0].id);
  });
  it("of months that follow each other are a span", () => {
    const months = by("start").groups.filter(({ id }) => id.startsWith("period:"));
    expect(pick({ by: "start", a: togetherId(months.slice(1, 5).map(({ id }) => id)) }).a.name.short).toBe(`${months[1].name.short} to ${months[4].name.short}`);
    expect(pick({ by: "start", a: togetherId([months[4], months[0], months[2]].map(({ id }) => id)) }).a.name.short).toBe([months[0], months[2], months[4]].map(({ name }) => name.short).join(", ").replace(/, ([^,]*)$/, " and $1"));
  });
  it("does not tell of the ends they were picked by", () => {
    const { a } = pick({ by: "end", a: togetherId(["ends:Declined", "ends:Withdrawn"]) });
    expect([...a.givens!].sort()).toEqual([2, 3]);
    const found = wholly(compareSlices(table, groupSides(size, a, null).sides, calendarSeconds))!, told = (given: readonly number[] | null) => comparisonSentences(found, [a.name, { short: "The others", words: "the other cases" }], { duration: longDuration, share: (part, of) => `${Math.round(100 * part / of)}%`, given, byEnd: true }).map(plainText).join("\n").replaceAll(a.name.words.slice(1), "");
    expect(told(null)).toMatch(/“Declined”|“Withdrawn”/);
    expect(told(a.givens!)).not.toMatch(/“Declined”|“Withdrawn”/);
    expect(held(a.holds).every((index) => running![index] !== RUNNING)).toBe(true);
  });
});

it("round SM: what the names of several begin and end with is said once", () => {
  expect(wordsTogether(["cases with Category “Raw material”", "cases with Category “Raw steel”"])).toBe("cases with Category “Raw material” or “Raw steel”");
  expect(wordsTogether(["cases started in Jan 2025", "cases started in Feb 2025"])).toBe("cases started in Jan or Feb 2025");
  expect(wordsTogether(["cases started in Jan 2025", "cases started in Feb 2025"], 4)).toBe("cases started in Jan 2025, Feb 2025 or 4 more");
  expect(wordsTogether(["cases started in Jan 2025", "cases started in Dec 2025"], 0, true)).toBe("cases started in Jan to Dec 2025");
  expect(wordsTogether(["cases with Region “North”", "cases without Region"])).toBe("cases with Region “North” or without Region");
  expect(wordsTogether(["cases “Ann” worked on", "cases “Bo” worked on"], 5)).toBe("cases “Ann”, “Bo” or 5 more worked on");
});

it("round SM: a step is given by itself or among several", () => {
  expect([isGiven(2, 2), isGiven([1, 2], 2), isGiven(null, 2), isGiven(undefined, undefined), isGiven([1], 2)]).toEqual([true, true, false, false, false]);
});

describe("round SM: the cases of several groups are kept by the values of their column", () => {
  it("where the groups are values, not ranges, months or cases without one", () => {
    expect(valuesTogether(pick({ by: "case:Region", a: togetherId(["North", "East"]) }).a)!.sort()).toEqual(["East", "North"]);
    expect(valuesTogether(by("case:Region").groups[0])).toHaveLength(1);
    const amounts = by("case:Amount").groups;
    expect(valuesTogether(amounts[0])).toBeNull();
    expect(valuesTogether(by("start").groups[0])).toBeNull();
    const unlisted = by("case:Vendor").rest!.groups()[0];
    expect(valuesTogether(unlisted)).toEqual([unlisted.id]);
  });
  it("as a filter names the column", () => { expect(["case:Region", "event:Team", "resource", "start"].map(filterKey)).toEqual(["case:Region", "Team", "org:resource", null]); });
  it("beside the other filters, and of those kept before only these", () => {
    expect(withValues({ maxCases: 5 }, "case:Region", ["North", "East"], true)).toEqual({ maxCases: 5, attributeConditions: [{ key: "case:Region", keep: ["North", "East"] }] });
    const three = { attributeConditions: [{ key: "case:Region", keep: ["North", "East", "West"] }, { key: "Team", remove: ["A"] }] };
    expect(withValues(three, "case:Region", ["East"], true)).toEqual({ attributeConditions: [{ key: "case:Region", keep: ["East"] }, { key: "Team", remove: ["A"] }] });
    expect(withValues({ attributeConditions: [{ key: "Team", remove: ["A"] }] }, "Team", ["B", "C"], false)).toEqual({ attributeConditions: [{ key: "Team", remove: ["A", "B", "C"] }] });
  });
  it("are named in the filter's line up to three", () => {
    const line = (...values: string[]) => describeFilters(withValues(null, "case:Region", values, true)!);
    expect(line("North", "East", "West")).toEqual(["only cases with Region “North”, “East” or “West”"]);
    expect(line("North", "East", "West", "South")).toEqual(["only cases with Region any of 4 values"]);
  });
  it("not where the column is filtered in a way that would be lost", () => {
    expect(withValues({ attributeConditions: [{ key: "Team", keep: ["A"] }] }, "Team", ["B"], true)).toBeNull();
    expect(withValues({ attributeConditions: [{ key: "Team", keep: ["A"] }] }, "Team", ["A"], false)).toBeNull();
    expect(withValues({ attributeConditions: [{ key: "Team", remove: ["A"] }] }, "Team", ["B"], true)).toBeNull();
    expect(withValues({ attributeKey: "Team", keepAttributeValues: ["A"] }, "Team", ["A"], true)).toBeNull();
    expect(withValues({ caseAttributeKey: "Region" }, "case:Region", ["A"], true)).toBeNull();
  });
});
