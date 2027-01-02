// Round LM-C141: the amount from which on cases wait longer, ranges of a number told as one, whose cases take far longer among the first things; columns and times of laboratories, clinical trials, forms and shops.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, durationStandOuts, waitStandOuts } from "../src/attribute-breakdown";
import { columnGrouping, endGrouping, OTHERS, pickGroups } from "../src/case-groups";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { writtenTimeText } from "../src/csv-date-time";
import { milestoneColumns } from "../src/csv-milestones";
import { endBoardSentences, endBoardSlices } from "../src/how-they-end";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { looseTimeText } from "../src/loose-times";
import { outcomeStandOutSlices, whereWords, type OutcomeStandOut } from "../src/outcomes";
import { logCasesSlices } from "../src/over-time";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { stepLimitSlices } from "../src/step-limits";
import { calendarSeconds } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";
import { bothWays } from "../src/where-longer";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 1, 8);
/** The same numbers in every run, dealt as by chance. */
const dealer = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
type Step = readonly [step: number, days: number];
/** Four cases a day for 300 days, each with a number. */
const cases = (key: string, number: (chance: () => number) => number, path: (value: number, chance: () => number) => Step[], seed = 11): Trace[] => {
  const chance = dealer(seed);
  return Array.from({ length: 1200 }, (_, index) => {
    const value = number(chance);
    let at = START + Math.floor(index / 4) * DAY + (index % 4) * HOUR / 2;
    return { case_id: `C-${index}`, attributes: { [key]: String(value) }, events: path(value, chance).map(([activity, days]) => ({ activity, timestamp: new Date(at += days * DAY).toISOString() })) };
  }) as unknown as Trace[];
};
const amount = (chance: () => number) => Math.round((20 + 480 * chance() ** 2) * 10) * 100;

describe("the number from which on a step is waited for longer", () => {
  const NAMES = ["Received", "Rated", "Decided", "Paid out"];
  const loans = (wait: (value: number) => number, seed?: number) => cases("Amount", amount, (value, chance) => [[0, 0], [1, 1 + chance()], [2, wait(value) * (0.4 + 1.2 * chance())], [3, 1 + chance()]], seed);
  const jump = (traces: Trace[]) => wholly(stepLimitSlices(traces, { key: "Amount", level: "case" })).jump;
  it("is where a range begins, and durations and waits are told by it", () => {
    const traces = loans((value) => value >= 250_000 ? 14 : 3), columns = attributeBreakdowns(traces);
    expect(jump(traces)).toBe(250_000);
    expect(durationStandOuts(traces, columns, NAMES).map(({ label }) => label)).toEqual(["Amount of 250,000 or more"]);
    expect(waitStandOuts(traces, columns, NAMES).map(({ label }) => label)).toEqual(["Amount of 250,000 or more"]);
  });
  it("lies as well below most cases, whose ranges are one line then", () => {
    const traces = loans((value) => value >= 100_000 ? 12 : 2), labels = durationStandOuts(traces, attributeBreakdowns(traces), NAMES).map(({ label }) => label);
    expect(jump(traces)).toBe(100_000);
    expect(labels).toHaveLength(1);
    expect(labels[0]).toMatch(/^Amount (under 100,000|of 100,000 or more)$/);
  });
  it("is none where all wait as long, or the longer the more it is", () => {
    for (let seed = 0; seed < 12; seed++) {
      expect(jump(loans(() => 4, seed))).toBeNull();
      expect(jump(loans((value) => 1 + value / 50_000, seed))).toBeNull();
    }
  });
});

describe("tools too old for a repair", () => {
  const NAMES = ["Opened", "Rejected", "Received", "Repaired", "Closed"];
  const traces = cases("Age (months)", (chance) => Math.floor(41 * chance()), (age, chance) => age > 24 && chance() < 0.9 ? [[0, 0], [1, 1]] : [[0, 0], [2, 3 + chance()], ...(chance() < 0.75 ? [[3, 2]] as Step[] : []), [4, 3]]);
  const columns = attributeBreakdowns(traces), log = wholly(logCasesSlices(traces, NAMES)), ages = columnGrouping(traces, columns.find(({ key }) => key === "Age (months)")!)!;
  it("are one range on the board of the ends", () => {
    const board = wholly(endBoardSlices(log.table, log.running, endGrouping(log.table, log.running)!, [ages], UTC_CLOCK, calendarSeconds)), told = endBoardSentences(board, NAMES).map(plainText);
    expect(ages.groups.length).toBeGreaterThan(3);
    expect(board.values.map(({ name }) => name).sort()).toEqual(["25 or more", "under 25"]);
    expect(told.filter((text) => text.includes("Age"))).toEqual([expect.stringMatching(/^((89|9\d)% of the cases with Age \(months\) of 25 or more end with “Rejected”, none of the others|All cases with Age \(months\) under 25 end with “Closed”, \d+% of the others)\.$/)]);
    // Clicked there, they are compared as they are named.
    const old = board.values.find(({ name }) => name === "25 or more")!, picked = pickGroups([ages], { by: old.by, a: old.id, b: OTHERS, since: null })!;
    expect(picked.a.name.words).toBe("cases with Age (months) of 25 or more");
    expect(traces.filter((_, index) => picked.a.holds(index))).toHaveLength(old.over);
    expect(pickGroups([ages], { by: old.by, a: `${ages.groups[0].id}|gone`, b: OTHERS, since: null })!.a).toBe(ages.groups[0]);
  });
  it("are not told again by every step they no longer come to", () => {
    const told = wholly(outcomeStandOutSlices(traces, log, columns)).filter(({ limit }) => !limit);
    expect(told.map(({ label }) => label).filter((label) => !/ (of 25 or more|under 25)$/.test(label))).toEqual([]);
  });
});

it("both ways alike are said once", () => {
  expect([bothWays("4 days", "4 days"), bothWays("4 days", "5 days")]).toEqual(["4 days either way", "4 days against 5 days"]);
  const beside = (held: number, othersHeld: number) => ({ held, cases: 100, othersHeld, others: 100 });
  expect(whereWords({ within: { label: "Channel “Fax”", there: beside(60, 11), elsewhere: beside(11, 11) } } as unknown as OutcomeStandOut)).toMatch(/elsewhere 11% either way/);
});

describe("in short", () => {
  const NAMES = ["Received", "Checked", "Decided"];
  const said = (traces: Trace[], performance?: object) => {
    const paths = new Map<string, { activities: number[]; count: number }>();
    for (const { events } of traces) { const activities = events.map(({ activity }) => activity), key = activities.join(), path = paths.get(key) ?? { activities, count: 0 }; path.count++; paths.set(key, path); }
    const data = { dataset: "loans.csv", trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0), activities: NAMES.map((name, at) => ({ name, count: traces.length, start_count: at ? 0 : traces.length, end_count: 0, rework_cases: 0 })),
      edges: [], variants: [...paths.values()], resources: { resources: [] }, performance, traces } as unknown as MineraExport;
    return inShort(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null }))).shown.map(({ text }) => plainText(text));
  };
  const loans = (large: number) => said(cases("Amount", amount, (value, chance) => [[0, 0], [1, 1 + chance()], [2, (value >= 250_000 ? large : 3) * (0.8 + 0.4 * chance())]], 1));
  it("says whose cases take far longer, not whose take a little longer", () => {
    expect(loans(14).filter((text) => text.includes("Amount"))).toEqual([expect.stringMatching(/^Cases with Amount of 250,000 or more take longer: typically 1\d(\.\d)? days, the others 4(\.\d)? days\. Most of that is the wait from “Checked” to “Decided”: 14(\.\d)? days, the others 3(\.\d)? days\.$/)]);
    expect(loans(4).filter((text) => text.includes("Amount"))).toEqual([]);
  });
  it("words the wait from a step to the same step again", () => {
    expect(said(cases("Amount", amount, (_, chance) => [[0, 0], [1, 1], [1, 6 + chance()], [2, 1]]), { edges: [{ source: 1, target: 1, stats: { count: 1200, median: 6.5 * DAY / 1000, mean: 6.5 * DAY / 1000, total: 7800 * DAY / 1000 } }] })).toContainEqual(expect.stringMatching(/^Cases spend most time from one “Checked” to the next: typically 6\.\d days/));
  });
});

it("times of laboratories and clinical trials", () => {
  expect(looseTimeText("03 Mar 2025 08:49:55:000", true)).toBe(looseTimeText("03 Mar 2025 08:49:55.000", true));
  expect(looseTimeText("03 Mar 2025 08:49:55:000", true)).toMatch(/^2025-03-03T08:49:55/);
  expect(writtenTimeText("20250203 08:12:00")).toBe(writtenTimeText("20250203 081200"));
  expect(writtenTimeText("20250203 08:12:00")).toMatch(/^2025-02-03[T ]08:12:00/);
});

describe("columns", () => {
  const WHO = ["Ines Falk", "Tom Reiter", "Jana Wolf", "Omar Said"];
  /** 40 cases of the steps, a row each by its columns, in order of time. */
  const table = (steps: string[], row: (at: { c: number; s: number; step: string; at: Date; who: string }) => string[]) => Array.from({ length: 40 }, (_, c) => steps.map((step, s) => ({ c: 70421 + 3 * c, s, step, who: WHO[(c + s) % 4], at: new Date(START + c * 5 * HOUR + s * (7 + c % 3) * HOUR) }))).flat()
    .sort((a, b) => a.at.getTime() - b.at.getTime()).map(row);
  const sql = (at: Date) => at.toISOString().slice(0, 19).replace("T", " ");
  it("a clinical trial's subject, not its site", () => {
    const rows = table(["Entered", "Verified", "Signed", "Locked"], ({ c, step, at, who }) => ["ONC-1", `10${c % 4}`, `10${c % 4}-${c}`, "SCREEN", "Visit", step, sql(at), who]);
    expect(guessedCsvRoles(["Study", "SiteNumber", "Subject", "Folder", "Form", "AuditSubCategory", "AuditTime", "User"], rows)).toMatchObject({ caseColumn: "Subject", activityColumn: "AuditSubCategory", timestampColumn: "AuditTime", resourceColumn: "User" });
  });
  it("a laboratory's order, by whoever is named in short", () => {
    const rows = table(["Logged", "Resulted", "Reviewed", "Approved"], ({ c, step, at, who }) => [`25-${c}`, "PH", "pH", step, sql(at).replace(/-/g, ""), who.split(" ")[0].toUpperCase(), "CHEM"]);
    expect(guessedCsvRoles(["ORDNO", "TESTCODE", "TESTNO", "STATUS", "ACTIONDT", "USRNAM", "DEPT"], rows)).toMatchObject({ caseColumn: "ORDNO", activityColumn: "STATUS", timestampColumn: "ACTIONDT", resourceColumn: "USRNAM" });
  });
  it("a load's place is nobody", () => {
    const rows = table(["Dispatched", "At pickup", "Departed", "Delivered"], ({ c, s, step, at }) => [`L${c}`, step, sql(at), ["Dallas, TX", "Waco, TX"][s % 2]]);
    const roles = guessedCsvRoles(["Load Number", "Milestone", "Milestone Time", "Location"], rows);
    expect(roles).toMatchObject({ caseColumn: "Load Number", activityColumn: "Milestone" });
    expect(roles.resourceColumn).toBeFalsy();
  });
  it("a form filled in is a visit, not a table with a row a case", () => {
    const names = ["starttime", "endtime", "enumerator", "hh_id", "visit_type", "KEY"], rows = (key: string) => table(["Listing", "Baseline", "Follow-up"], ({ c, s, step, at, who }) => [sql(at), sql(new Date(at.getTime() + HOUR)), who, `HH${c}`, step, `${key}${c}-${s}`]);
    expect(milestoneColumns(names, rows("uuid:"))).toBeNull();
    expect(guessedCsvRoles(names, rows("uuid:"))).toMatchObject({ caseColumn: "hh_id", activityColumn: "visit_type", resourceColumn: "enumerator" });
  });
});
