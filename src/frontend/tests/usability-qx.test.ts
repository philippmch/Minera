// Round QX: more than two exports side by side by the cases that had the same chance in each, whose cases take longer since one of them, and targets held to the time each case has had.
import { describe, expect, it } from "vitest";
import { calendarSeconds } from "../src/calendar-seconds";
import { targetResultSlices, runningCaseSlices, MET, OPEN, type CaseTarget } from "../src/case-target";
import { HELD_BESIDE } from "../src/compare";
import { everyLogSlices } from "../src/every-beside";
import { casesOfLogSlices } from "../src/flat-cases";
import { overviewSentences, overviewTables, type GroupOverview } from "../src/group-overview";
import { UTC_CLOCK } from "../src/log-clock";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";
import { VALUES_BY_LOG } from "../src/value-by-log";

const DAY = 86_400_000, START = Date.UTC(2025, 0, 6, 8), STEPS = ["Received", "Checked", "Repaired", "Paid"], COUNTRIES = ["DE", "FR", "PL", "IT"];
const words = (seconds: number) => `${Math.round(seconds / 8640) / 10} days`;
/** Even numbers from 0 to 1, the same every time. */
const spread = (seed: number) => (seed * 0.6180339887) % 1;
type Timed = { id: string; country: string; days: number[] };
/** Eight cases a day, each over within 8 to 22 days; those begun from day `from` on and of `country`, or all, take `slower` days more up to “Repaired”. */
const processOf = (days: number, from = Infinity, slower = 0, country: string | null = null): Timed[] => Array.from({ length: 8 * days }, (_, at) => {
  const begin = at / 8, own = COUNTRIES[Math.floor(4 * spread(at * 5 + 2))], checked = begin + 1 + spread(at), repaired = checked + 5 + 10 * spread(at * 7 + 3) + (begin >= from && (!country || country === own) ? slower : 0);
  return { id: `C${at}`, country: own, days: [begin, checked, repaired, repaired + 1 + 4 * spread(at * 3 + 1)] };
});
type Way = (cases: readonly Timed[], from: number, to: number, log: number) => Trace[];
const trace = ({ id, country, days }: Timed, holds: (day: number) => boolean): Trace[] => {
  const events = days.flatMap((day, step) => holds(day) ? [{ activity: step, timestamp: new Date(START + day * DAY).toISOString(), attributes: { country } }] : []);
  return events.length ? [{ case_id: id, events }] : [];
};
const events: Way = (cases, from, to) => cases.flatMap((one) => trace(one, (day) => day >= from && day < to));
const renumbered: Way = (cases, from, to, log) => events(cases, from, to, log).map((one, at) => ({ ...one, case_id: `${log}-${at}` }));
const snapshots: Way = (cases, _from, to) => cases.flatMap((one) => trace(one, (day) => day < to));
const closed: Way = (cases, from, to) => cases.filter(({ days }) => days[3] >= from && days[3] < to).flatMap((one) => trace(one, () => true));
const tableOf = (traces: readonly Trace[]) => wholly(casesOfLogSlices(traces, STEPS));
function every(cases: readonly Timed[], cuts: readonly number[], way: Way, targets: readonly CaseTarget[] = []): { value: GroupOverview; said: string[] } {
  const logs = cuts.map((to, log) => ({ group: { id: `log${log + 1}`, name: { short: `q${log + 1}.csv`, words: `cases of “q${log + 1}.csv”` }, holds: () => true }, log: { table: tableOf(way(cases, log ? cuts[log - 1] : 0, to, log)), clock: UTC_CLOCK } }));
  const value = wholly(everyLogSlices(logs, [], { targets, rules: [], measure: calendarSeconds, duration: words, amountPicks: [] })).value!;
  return { value, said: overviewSentences(value, words).map((line) => line.map((run) => typeof run === "string" ? run : run.b).join("")) };
}
const CUTS = [60, 120, 165], NONE = "No group's cases take longer or shorter than the others on average, beyond what chance would have.";

describe("three exports side by side", () => {
  it.each([["of the events of each time", events], ["with new ids in each", renumbered], ["of all up to a day", snapshots], ["of closed cases", closed]] as const)("%s: alike where nothing changed, and the last slower where it is", (_, way) => {
    const same = every(processOf(165), CUTS, way), slower = every(processOf(165, 120, 4), CUTS, way);
    expect(same.said).toEqual([NONE]);
    expect(same.value.rows.map((row) => row.unfinished)).toEqual([false, false, false]);
    expect(same.value.beside).toBeTruthy();
    expect(slower.said[0]).toMatch(/^q3\.csv: [\d.]+ days on average, [34][\d.]* days longer than the other cases: [34][\d.]* days more between “Checked” and “Repaired”\.$/);
  });
  it("count each case in the export it began in and read it on to its end", () => {
    const { value } = every(processOf(165), CUTS, events), [first, second, third] = value.rows;
    expect(value.beside).toMatch(/^Each case counts in the log it began in, and is read on to its end in the later ones\. Left out are the cases started less than [\d.]+ days before the logs end, as only the quick ones of them are over \(\d+ of q3\.csv\)\. No case is read further than one of q3\.csv could be by now\.$/);
    expect(first.whole).toBe(480);
    expect(first.cases).toBe(480);
    expect(second.whole!).toBeGreaterThan(second.cases);
    expect(third.cases).toBeLessThan(360);
    expect((overviewTables(value, "Log")[0].columns).slice(0, 3).map(({ header }) => header)).toEqual(["Log", "Cases", HELD_BESIDE]);
  });
  it("name one too short to be held beside the others", () => {
    const { value } = every(processOf(127), [60, 120, 127], events);
    expect(value.rows.map((row) => row.name.short)).toEqual(["q1.csv", "q2.csv"]);
    expect(value.beside).toMatch(/q3\.csv covers too little time to be held beside the others: half of all cases take [\d.]+ days\.$/);
  });
  it("say so where none can be held against another", () => {
    const { value, said } = every(processOf(24), [8, 16, 24], events);
    expect(value.beside).toBeUndefined();
    expect(said).toEqual(["Whether the cases of one log take longer than those of another cannot be told: too few of them are over."]);
  });
});

describe("the kinds of cases that take longer since one of the exports", () => {
  it("are named, with where the time goes", () => {
    const { value, said } = every(processOf(165, 120, 6, "PL"), CUTS, events);
    expect(said.find((line) => line.includes("country"))).toMatch(/^Since q3\.csv cases with country “PL” take [56][\d.]* days longer than the others in the same log, about as long before\. They spend [56][\d.]* days more between “Checked” and “Repaired”\.$/);
    const table = overviewTables(value, "Log").find(({ name }) => name === VALUES_BY_LOG)!;
    expect((table.rows as unknown[][]).map((row) => row.slice(0, 3))).toEqual([["country", "PL", "q1.csv"], ["country", "PL", "q2.csv"], ["country", "PL", "q3.csv"]]);
  });
  it("are none where a kind takes longer in all of them, or all cases do since the last", () => {
    expect(every(processOf(165, 0, 6, "PL"), CUTS, events).value.kinds).toBeUndefined();
    expect(every(processOf(165, 120, 6), CUTS, events).value.kinds).toBeUndefined();
  });
});

describe("a target of logs held against each other", () => {
  const target = { id: "whole", seconds: 15 * 86_400, name: "15 days" } as unknown as CaseTarget;
  it("does not count a case for it that has not had its time", () => {
    const table = tableOf(events(processOf(40), 0, 40, 0)), running = wholly(runningCaseSlices(table)), end = START + 40 * DAY, ends = [{ until: table.ids.length, end }];
    const [plain] = wholly(targetResultSlices(table, [target], calendarSeconds, running, ends)), [fair] = wholly(targetResultSlices(table, [target], calendarSeconds, running, ends, () => end));
    const begun = (index: number) => (end - table.ends[table.offsets[index]]) / DAY;
    plain.met.forEach((met, index) => expect(fair.met[index]).toBe(met === MET && begun(index) < 15 ? OPEN : met));
    expect(plain.met.filter((met, index) => met === MET && begun(index) < 15).length).toBeGreaterThan(0);
  });
  it("is kept as often in each export of a process in which nothing changed", () => {
    const { value } = every(processOf(165), CUTS, events, [target]), shares = value.rows.map(({ targets: [{ met, missed }] }) => met / (met + missed));
    expect(Math.max(...shares) - Math.min(...shares)).toBeLessThan(0.08);
  });
});
