// Round SL: in Compare any value of a column can be picked, what the groups do differently is told, and a difference whose times do not add up names what goes the other way.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, standOuts, wholeLogCounts } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { groupingSlices, pickGroups, OTHERS } from "../src/case-groups";
import { RUNNING } from "../src/case-target";
import { compareSlices, comparisonSentences, kindsBesides } from "../src/compare";
import { doingHead } from "../src/group-doings";
import { groupOverview, overviewSentences, overviewTables } from "../src/group-overview";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

const HOUR = 3_600_000, NAMES = ["Ordered", "Booked", "Block set", "Block removed", "Paid", "Chased"];
// Spare parts are blocked often: they wait for the block to be removed, and less from the booking to the payment.
const traces: Trace[] = Array.from({ length: 2400 }, (_, index) => {
  const category = ["Spare parts", "Services", "IT"][index % 3], blocked = category === "Spare parts" && index % 9 < 6 || index % 31 === 0, chased = index % 5 === 0;
  const path: [number, number][] = blocked ? [[0, 0], [1, 24], [2, 25], [3, 25 + 300 + index % 7], [4, 25 + 320 + index % 11]] : [[0, 0], [1, 24], [4, 24 + 240 + index % 13]];
  if (chased) path.push([5, path.at(-1)![1] + 1], [5, path.at(-1)![1] + 2]);
  const open = index % 40 === 7 ? path.slice(0, 2) : path, began = Date.UTC(2025, 0, 1) + index * 2 * HOUR;
  return { case_id: `L-${index}`, attributes: { Vendor: `V${1000 + Math.floor(420 * (index % 97) * (index % 89) / (97 * 89))}`, Category: category, Value: String(category === "Spare parts" ? 20 + index * 7 % 380 : 20 + index * 53 % 2000) },
    events: open.map(([activity, at]) => ({ activity, resource: `Clerk ${(index + 90 * activity) % 260}`, timestamp: new Date(began + at * HOUR).toISOString() })) } as unknown as Trace;
});
const cases = wholly(logCasesSlices(traces, NAMES)), { table, running } = cases, breakdowns = attributeBreakdowns(traces);
const groupings = wholly(groupingSlices(traces, table, breakdowns, { measure: calendarSeconds, clock: UTC_CLOCK, duration: longDuration, since: null, running }));
const by = (id: string) => groupings.find((grouping) => grouping.id === id)!;
const holding = (holds: (index: number) => boolean) => traces.filter((_, index) => holds(index)).length;

describe("round SL: any value of a column in Compare", () => {
  const vendors = by("case:Vendor"), all = new Map<string, number>();
  for (const { attributes } of traces) all.set(attributes!.Vendor!, (all.get(attributes!.Vendor!) ?? 0) + 1);
  it("finds the vendors beyond the hundred listed, each with its cases", () => {
    expect(all.size).toBeGreaterThan(300);
    expect(vendors.groups).toHaveLength(100);
    const rest = vendors.rest!.groups();
    expect(vendors.rest!.size).toBe(all.size - 100);
    expect(rest).toHaveLength(all.size - 100);
    expect(new Set([...vendors.groups, ...rest].map(({ id }) => id)).size).toBe(all.size);
    for (const group of [rest[0], rest.at(-1)!]) { expect(group.cases).toBe(all.get(group.id)); expect(holding(group.holds)).toBe(group.cases); expect(group.name.words).toBe(`cases with Vendor “${group.id}”`); }
  });
  it("compares one of them, on either side", () => {
    const [first, second] = vendors.rest!.groups(), picked = pickGroups(groupings, { by: "case:Vendor", a: first.id, b: second.id, since: null })!;
    expect([picked.a.id, picked.b!.id]).toEqual([first.id, second.id]);
    expect(pickGroups(groupings, { by: "case:Vendor", a: first.id, b: OTHERS, since: null })!.b).toBeNull();
    // A name no case has is the first of the list, as before.
    expect(pickGroups(groupings, { by: "case:Vendor", a: "V9999", b: OTHERS, since: null })!.a.id).toBe(vendors.groups[0].id);
  });
  it("and the people beyond the first two hundred", () => {
    const people = by("resource"), rest = people.rest!.groups();
    expect(people.groups.length + rest.length).toBe(260);
    expect(holding(rest[0].holds)).toBe(rest[0].cases);
  });
  it("has no more where all are listed", () => { expect(by("case:Category").rest).toBeUndefined(); });
});

describe("round SL: what the groups do differently", () => {
  const overview = groupOverview(table, by("case:Category").groups, calendarSeconds, false, { running, doings: true })!, said = overviewSentences(overview, longDuration).map(plainText);
  it("is a table of the steps they take more or less often, those of the same cases as one", () => {
    expect(overview.doings!.doings.map((doing) => doingHead(doing, NAMES))).toEqual(["Block set and Block removed"]);
    const own = overview.doings!.rows.get("Spare parts")!, over = traces.filter((trace, index) => trace.attributes!.Category === "Spare parts" && running![index] !== RUNNING);
    expect(own.over).toBe(over.length);
    expect(own.cases[0]).toBe(over.filter(({ events }) => events.some(({ activity }) => activity === 2)).length);
    expect(own.apart[0]).toBe(true);
  });
  it("counts none that still run, which may come to a step yet", () => {
    const still = Uint8Array.from(traces, (_, index) => index >= 1800 ? RUNNING : 0), found = groupOverview(table, by("case:Category").groups, calendarSeconds, false, { running: still, doings: true })!;
    expect([found.doings!.all.over, found.doings!.rows.get("IT")!.over]).toEqual([1800, 600]);
  });
  it("is told of the group that does so most", () => { expect(said.filter((line) => line.includes("go through"))).toEqual([expect.stringMatching(/^Spare parts: 6\d% of its cases go through “Block set”, \d(\.\d)?% of the others\.$/)]); });
  it("is in the Excel file", () => { expect(overviewTables(overview, "Category").find(({ name }) => name === "Steps by group")!.rows).toHaveLength(4); });
  it("is not asked where a group is what its cases do", () => { expect(groupOverview(table, by("step").groups, calendarSeconds, false, { running, doings: true })!.doings).toBeUndefined(); });
  it("names what a longer case spends less time on, where the rest does not add up", () => {
    expect(said[0]).toMatch(/^Spare parts: .* longer than the other cases: .* more between “Block set” and “Block removed”.*, but .* less between “Booked” and “Paid”\.$/);
    const spare = by("case:Category").groups.find(({ id }) => id === "Spare parts")!, found = wholly(compareSlices(table, Uint8Array.from(traces, (_, index) => spare.holds(index) ? 1 : 2), calendarSeconds))!;
    expect(comparisonSentences(found, [spare.name, { short: "The others", words: "the other cases" }], { duration: longDuration, share: (part, of) => `${Math.round(100 * part / of)}%` }).map(plainText).join("\n")).toMatch(/longer: .*, but .* less between “Booked” and “Paid”/);
  });
});

it("round SL: the first step to compare by parts the cases that are over, not them from those still running", () => {
  expect(by("step").first).toBe("through:Block set");
  // Four in ten still run and are not paid; of the others a fifth was blocked.
  const own = traces.slice(0, 600).map((trace, index) => ({ ...trace, events: trace.events.slice(0, 2).concat(index % 5 === 0 ? [{ ...trace.events[1], activity: 2 }] : [], index >= 360 ? [] : [{ ...trace.events[1], activity: 4 }]) }) as Trace);
  const table = wholly(logCasesSlices(own, NAMES)).table, still = Uint8Array.from(own, (_, index) => index >= 360 ? RUNNING : 0);
  expect(wholly(groupingSlices(own, table, attributeBreakdowns(own), { measure: calendarSeconds, clock: UTC_CLOCK, duration: longDuration, since: null, running: still })).find(({ id }) => id === "step")!.first).toBe("through:Block set");
});

it("round SL: what the cases were kept by is no kind of theirs", () => {
  const found = wholly(compareSlices(table, Uint8Array.from(traces, ({ attributes }) => attributes!.Category === "IT" ? 1 : 2), calendarSeconds))!;
  expect(found.kinds.some(({ label }) => label === "Category")).toBe(true);
  expect(kindsBesides(found.kinds, ["only cases with Category “IT”"]).some(({ label }) => label === "Category")).toBe(false);
  expect(kindsBesides(found.kinds, ["only cases with Vendor “V1000”"])).toEqual(found.kinds);
});

it("round SL: neighbouring ranges that set the cases shown apart are one line, and say of the whole log what their name says", () => {
  const shown = traces.filter(({ attributes }) => attributes!.Category === "Spare parts"), found = standOuts(shown, attributeBreakdowns(shown), wholeLogCounts(traces, breakdowns), NAMES), values = found.filter(({ key }) => key === "Value");
  expect(values).toHaveLength(1);
  const [one] = values, below = Number(/under ([\d,]+)|up to ([\d,]+)/.exec(one.label)?.slice(1).find(Boolean)?.replace(/,/g, ""));
  expect(Number.isNaN(below), one.label).toBe(false);
  expect(one.wholeCases).toBe(traces.filter(({ attributes }) => Number(attributes!.Value) < below).length);
});
