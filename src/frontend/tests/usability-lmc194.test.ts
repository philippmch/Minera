// Round LM-C194: a change is found though one month of few cases went the other way, what sets a part apart is asked since when,
// and a tracker's row whose name stands on an earlier one too is a case of its own.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { endGrouping, type Grouping } from "../src/case-groups";
import { logColumnsText } from "../src/components/LogColumnsLine";
import { milestoneColumns, milestonePlan, milestoneText, namesOwnRows, withMilestoneSteps } from "../src/csv-milestones";
import { casesOfLogSlices } from "../src/flat-cases";
import { changePoint, groupOverview } from "../src/group-overview";
import { endBoardSlices } from "../src/how-they-end";
import { logChangeSlices } from "../src/log-changes";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { shareChangeSentence } from "../src/share-changes";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

/** Of so many cases a month, how many are refused. */
const months = (cases: number, refused: readonly number[], errors = 4) => changePoint(refused.map(() => cases), refused, refused, errors, (before, after) => Math.abs(after - before) >= 0.1);

describe("round LM-C194: a change with a month that went the other way", () => {
  it("is found where so few cases a month put it there by luck", () => {
    // 11% of 44 claims a month until July, then 32%, 16%, 34%, 36%.
    expect(months(44, [5, 4, 6, 5, 4, 5, 5, 14, 7, 15, 16])).toMatchObject({ at: 7 });
  });
  it("is none where that month is no luck, or where the change is one month's", () => {
    expect(months(400, [44, 40, 48, 44, 40, 44, 44, 128, 40, 136])).toBeNull();
    expect(months(44, [5, 4, 6, 5, 4, 5, 5, 6, 5, 40])).toBeNull();
  });
});

const DAY = 86_400_000, START = Date.UTC(2025, 0, 1), NAMES = ["Filed", "Decided", "Appealed", "Closed"];
/** Decisions over 330 days, four offices: one case in eleven is appealed against, in Graz one in four from July on (or none, or always). */
function decisions(graz: (day: number) => boolean): Trace[] {
  return Array.from({ length: 2400 }, (_, index) => {
    const day = index * 330 / 2400, office = index % 4, turn = Math.floor(index / 4), appealed = office === 0 && graz(day) ? turn % 4 === 1 : turn % 11 === office;
    const steps = appealed ? [0, 1, 2, 3] : [0, 1, 3];
    return { case_id: `c${index}`, attributes: { Office: ["Graz", "Linz", "Wien", "Wels"][office] }, events: steps.map((activity) => ({ activity, timestamp: new Date(START + (day + activity * 2) * DAY).toISOString() })) } as unknown as Trace;
  });
}
function told(traces: Trace[]): string[] {
  const cases = wholly(logCasesSlices(traces, NAMES)), periods = wholly(periodOverviewSlices(cases, UTC_CLOCK, calendarSeconds));
  const changes = wholly(logChangeSlices(traces, cases, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], null, periods));
  return changes.steps.map((change) => plainText(shareChangeSentence(change, NAMES, longDuration)));
}

describe("round LM-C194: what sets a part of the cases apart", () => {
  it("is told since when it does", () => {
    expect(told(decisions((day) => day >= 181)).join("\n")).toMatch(/Since Jul 2025 2\d% of the cases with Office “Graz” go through “Appealed”, (8|9|10)% before/);
  });
  it("is no change where it always did, or where nothing differs", () => {
    expect(told(decisions(() => true))).toEqual([]);
    expect(told(decisions(() => false))).toEqual([]);
  });
});

const CLAIM = ["Reported", "Checked", "Paid", "Rejected"];
/** Claims over ten months, five regions: one in ten is rejected, in the South three in ten from July on. */
const claims = Array.from({ length: 2500 }, (_, index) => {
  const day = index * 300 / 2500, region = index % 5, turn = Math.floor(index / 5), end = (region === 0 && day >= 181 ? turn % 10 < 3 : turn % 10 === region) ? 3 : 2;
  return { case_id: `c${index}`, attributes: { Region: ["South", "North", "East", "West", "Centre"][region] }, events: [0, 1, end].map((activity, at) => ({ activity, attributes: {}, timestamp: new Date(START + (day + at * 2 + turn % 7 / 10) * DAY).toISOString() })) } as unknown as Trace;
});
const short = (traces: Trace[], names: readonly string[]) => {
  const paths = new Map<string, number>(), count = (of: (events: Trace["events"]) => number) => traces.reduce((sum, { events }) => sum + of(events), 0);
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); paths.set(path, (paths.get(path) ?? 0) + 1); }
  const data = { dataset: "x.csv", trace_count: traces.length, event_count: count((events) => events.length), edges: [], traces,
    activities: names.map((name, step) => ({ name, count: count((events) => events.filter(({ activity }) => activity === step).length), start_count: 0, end_count: count((events) => Number(events.at(-1)!.activity === step)) })),
    variants: [...paths].sort(([, a], [, b]) => b - a).map(([path, cases]) => ({ activities: path.split(",").map(Number), count: cases })) } as unknown as MineraExport;
  const findings = wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never)), table = wholly(casesOfLogSlices(traces, names)), running = new Uint8Array(traces.length), ends = endGrouping(table, running)!;
  const regions = [...new Set(traces.map(({ attributes }) => attributes!.Region as string))], region: Grouping = { id: "column Region", label: "Region", column: true, groups: regions.map((value) => ({ id: value, name: { short: value, words: `cases with Region “${value}”` }, holds: (index: number) => traces[index].attributes!.Region === value })) } as never;
  const board = wholly(endBoardSlices(table, running, ends, [region], UTC_CLOCK, calendarSeconds));
  return inShort({ ...findings, overview: { value: { ...groupOverview(table, ends.groups, calendarSeconds)!, board }, label: "how they end" } }).shown.map(({ text }) => plainText(text));
};

describe("round LM-C194: \"In short\"", () => {
  it("does not say once more how a part's cases end where it has just told since when", () => {
    const lines = short(claims, CLAIM).filter((line) => line.includes("“South”"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^Since Jul 2025 29% of the cases with Region “South”.*“Rejected”/);
  });
});

const HEADER = ["Name", "Department", "Contract signed", "Laptop ordered", "First day"];
const PEOPLE = [
  ["Lena Haas", "Sales", "2026-03-02", "2026-03-04", "2026-04-01"], ["Tim Roth", "Sales", "2026-03-05", "2026-03-06", "2026-04-01"],
  ["Ewa Abel", "Finance", "2026-03-09", "2026-03-12", "2026-05-04"], ["Jan Wolf", "Sales", "2026-04-01", "2026-04-03", "2026-05-04"],
  ["Mia Kern", "Finance", "2026-04-07", "2026-04-08", "2026-06-01"], ["Lena Haas", "Finance", "2026-08-03", "2026-08-05", "2026-09-01"],
  ["Ole Beck", "Sales", "2026-08-10", "2026-08-11", "2026-10-01"], ["Ida Vogt", "Sales", "2026-08-12", "2026-08-14", "2026-10-01"],
];
const csv = (rows: readonly string[][]) => [HEADER, ...rows].map((row) => row.join(",")).join("\n");

describe("round LM-C194: a tracker with two people of one name", () => {
  const columns = milestoneColumns(HEADER, PEOPLE)!, steps = columns.dates.map(({ name }) => name);
  it("has a case for each of them", () => {
    expect(columns.caseColumn).toBe("Name");
    expect(namesOwnRows(HEADER, PEOPLE, "Name", columns.dates, false)).toBe(true);
    const counted = { again: 0 }, written = withMilestoneSteps(csv(PEOPLE), ",", { ...milestonePlan(HEADER, columns, steps), ownRows: true }, undefined, counted);
    expect(counted.again).toBe(1);
    expect(written.split("\n").filter((line) => line.startsWith("Lena Haas,"))).toHaveLength(3);
    expect(written.split("\n").filter((line) => line.startsWith("Lena Haas (2),"))).toHaveLength(3);
    // Asked for, they are one.
    expect(withMilestoneSteps(csv(PEOPLE), ",", milestonePlan(HEADER, columns, steps))).not.toContain("(2)");
  });
  it("keeps rows that begin on the same day together, and leaves numbers and columns of a few values alone", () => {
    const twice = [...PEOPLE.slice(0, 5), ["Lena Haas", "Sales", "2026-03-02", "2026-03-04", "2026-04-02"]];
    expect(namesOwnRows(HEADER, twice, "Name", columns.dates, false)).toBe(false);
    expect(withMilestoneSteps(csv(twice), ",", { ...milestonePlan(HEADER, columns, steps), ownRows: true })).not.toContain("(2)");
    expect(namesOwnRows(HEADER, PEOPLE, "Department", columns.dates, false)).toBe(false);
    expect(namesOwnRows(["Order no", ...HEADER.slice(1)], PEOPLE.map((row, at) => [`O-${at % 6}`, ...row.slice(1)]), "Order no", columns.dates, false)).toBe(false);
  });
  it("says so before the file is opened and after", () => {
    expect(milestoneText(columns, steps, {}, undefined, false, "Name")).toContain("comes again with other dates is another case");
    expect(milestoneText(columns, steps)).not.toContain("another case");
    const line = (namesAgain?: number) => logColumnsText({ caseColumn: "Name" }, undefined, steps, undefined, undefined, false, { namesAgain } as never);
    expect(line(1)).toContain("1 row has a Name that stands on an earlier row too, with other dates: it is a case of its own, with “(2)” behind the name.");
    expect(line(6)).toContain("6 rows have a Name");
    expect(line()).not.toContain("earlier row");
  });
});
