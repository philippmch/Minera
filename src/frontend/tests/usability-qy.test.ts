// Round QY: two exports read on from one another in Compare, the kinds of cases that take longer since the later one, who does the late step of a target, and what was found of a newer export kept over a reload.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readAnalysisSetup } from "../src/analysis-file";
import { begunBesideSlices } from "../src/begun-beside";
import { calendarSeconds } from "../src/calendar-seconds";
import { runningCaseSlices, targetResultSlices, type CaseTarget } from "../src/case-target";
import { compareSlices, comparisonSentences, comparisonTables, tooSoonToTell, type Comparison } from "../src/compare";
import { heldPairSlices, type HeldPair } from "../src/every-beside";
import { casesOfLogSlices, flatSpan, joinLogSlices, type FlatCases } from "../src/flat-cases";
import { forgetHeld, heldBeside, readHeld, resetHeld, setHeld, type HeldBeside } from "../src/held-beside";
import { UTC_CLOCK } from "../src/log-clock";
import { shareText } from "../src/share-words";
import { wholly } from "../src/slices";
import { lateSentences, lateWhySlices } from "../src/target-late";
import type { Trace } from "../src/types";
import { kindsToKeep, VALUES_BY_LOG } from "../src/value-by-log";

const DAY = 86_400_000, START = Date.UTC(2025, 0, 6, 8), STEPS = ["Received", "Checked", "Repaired", "Paid"], COUNTRIES = ["DE", "FR", "PL", "IT"], STAFF = ["Ann", "Ben", "Cem"];
const words = (seconds: number) => `${Math.round(seconds / 8640) / 10} days`;
/** Even numbers from 0 to 1, the same every time. */
const spread = (seed: number) => (seed * 0.6180339887) % 1;
type Timed = { id: string; country: string; days: number[] };
/** Eight cases a day, each over within 8 to 22 days; those begun from day `from` on and of `country`, or all, take `slower` days more up to “Repaired”. */
const processOf = (days: number, from = Infinity, slower = 0, country: string | null = null): Timed[] => Array.from({ length: 8 * days }, (_, at) => {
  const begin = at / 8, own = COUNTRIES[Math.floor(4 * spread(at * 5 + 2))], checked = begin + 1 + spread(at), repaired = checked + 5 + 10 * spread(at * 7 + 3) + (begin >= from && (!country || country === own) ? slower : 0);
  return { id: `C${at}`, country: own, days: [begin, checked, repaired, repaired + 1 + 4 * spread(at * 3 + 1)] };
});
type Way = (cases: readonly Timed[], from: number, to: number) => Trace[];
const trace = ({ id, country, days }: Timed, holds: (day: number) => boolean): Trace[] => {
  const events = days.flatMap((day, step) => holds(day) ? [{ activity: step, timestamp: new Date(START + day * DAY).toISOString(), attributes: { country } }] : []);
  return events.length ? [{ case_id: id, events }] : [];
};
const eventsOf: Way = (cases, from, to) => cases.flatMap((one) => trace(one, (day) => day >= from && day < to));
const snapshots: Way = (cases, _from, to) => cases.flatMap((one) => trace(one, (day) => day < to));
const tableOf = (traces: readonly Trace[]): FlatCases => wholly(casesOfLogSlices(traces, STEPS));

/** The later export beside the earlier one, or the other way round, as Compare holds them. */
function pair(cases: readonly Timed[], cuts: readonly [number, number], way: Way, { turned = false, targets = [] }: { turned?: boolean; targets?: readonly CaseTarget[] } = {}) {
  const older = { name: "old.csv", table: tableOf(way(cases, 0, cuts[0])) }, newer = { name: "new.csv", table: tableOf(way(cases, ...cuts)) }, [a, b] = turned ? [older, newer] : [newer, older];
  const joined = wholly(joinLogSlices({ table: a.table, clock: UTC_CLOCK }, { table: b.table, clock: UTC_CLOCK }, [])), parts = a.table.ids.length, size = joined.table.ids.length;
  const read = wholly(begunBesideSlices(joined.table, [parts, size])), running = new Uint8Array(size);
  running.set(wholly(runningCaseSlices(a.table))); running.set(wholly(runningCaseSlices(b.table)), parts);
  const held: HeldPair = wholly(heldPairSlices({ table: read.table, sides: joined.sides, read, logs: [a.table, b.table], names: [a.name, b.name], running, targets, measure: calendarSeconds, duration: words,
    logEnds: [{ until: parts, end: flatSpan(a.table)![1] }, { until: size, end: flatSpan(b.table)![1] }] }));
  const plain = wholly(compareSlices(held.asFar?.table ?? read.table, held.sides, calendarSeconds, [], null, null, [], held.asFar?.running ?? running, []))!;
  const compared: Comparison = { ...(held.soon ? tooSoonToTell(plain, held.soon) : plain), ...(held.kinds ? { byLog: held.kinds } : {}), ...(held.within ? { within: held.within } : {}) };
  const names = [a, b].map(({ name }) => ({ short: name, words: `cases of “${name}”` })) as unknown as Parameters<typeof comparisonSentences>[1];
  const said = comparisonSentences(compared, names, { duration: words, share: shareText }).map((line) => line.map((run) => typeof run === "string" ? run : run.b).join(""));
  return { held, compared, names, said, tables: [a.table, b.table] as const };
}
const CUTS = [120, 165] as const;

describe("an export of six weeks beside the four months before it", () => {
  it.each([["of the events of each time", eventsOf, false], ["opened the other way round", eventsOf, true], ["of all up to a day", snapshots, false]] as const)("%s: is held to the end of its cases", (_, way, turned) => {
    const same = pair(processOf(165), CUTS, way, { turned }), slower = pair(processOf(165, 120, 4), CUTS, way, { turned });
    for (const { held } of [same, slower]) { expect(held.moved).toBe(true); expect(held.soon).toBeFalsy(); }
    expect([same.compared.durationsApart, same.compared.meansApart, same.compared.steps.some(({ notable }) => notable)]).toEqual([false, false, false]);
    expect(slower.compared.meansApart).toBe(true);
    const gap = slower.compared.groups[0].mean - slower.compared.groups[1].mean;
    expect((turned ? -gap : gap) / 86_400).toBeGreaterThan(3);
    expect(Math.abs(gap) / 86_400).toBeLessThan(5);
  });
  it("says how the two are held against each other", () => {
    const { held } = pair(processOf(165), CUTS, eventsOf);
    expect(held.note).toMatch(/^Each case counts in the log it began in, and is read on to its end in the later one\. /);
  });
  it("does not take cases that wait longer than before for cases that are over", () => {
    const { compared } = pair(processOf(165, 120, 4), CUTS, eventsOf);
    expect(compared.steps.some(({ notable }) => notable)).toBe(false);
  });
  it("is told as before where the later one is too short", () => {
    const { held } = pair(processOf(124), [120, 124], eventsOf);
    expect(held.moved).toBeUndefined();
  });
  it("asks the targets of the cases as they are read on, and only of those that had the time", () => {
    const target = { seconds: 12 * 86_400, words: "12 days", span: null, by: null, all: { amount: "12", unit: "days" }, allWords: "12 days" } as unknown as CaseTarget;
    const { held, tables: [newer] } = pair(processOf(165), CUTS, eventsOf, { targets: [target] }), [{ met }] = held.targets!, share = (from: number, to: number) => { let kept = 0, of = 0; for (let index = from; index < to; index++) if (held.sides[index] && met[index] >= 0) { of++; kept += met[index]; } return kept / of; };
    const parts = newer.ids.length;
    expect(Math.abs(share(0, parts) - share(parts, met.length))).toBeLessThan(0.1);
  });
});

describe("the kinds of cases that take longer in the later of two exports", () => {
  const { compared, said, names, tables: [newer, older] } = pair(processOf(165, 120, 7, "PL"), CUTS, eventsOf);
  it("are named, in the sentences and in a table", () => {
    expect(said.find((line) => line.startsWith("Since new.csv"))).toMatch(/^Since new\.csv cases with country “PL” take [67][\d.]* days longer than the others in the same log, about as long before\. They spend [67][\d.]* days more between “Checked” and “Repaired”\.$/);
    expect(comparisonTables(compared, names, false).map(({ name }) => name)).toContain(VALUES_BY_LOG);
  });
  it("can be kept in the log that has them, and not in the one before", () => {
    const [kind, ...others] = kindsToKeep(compared.byLog!, "new.csv", newer);
    expect([kind.words, others]).toEqual(["cases with country “PL”", []]);
    const column = [...newer.columns!.values()].find(({ label }) => label === "country")!, ids = kind.ids();
    expect(ids.length).toBeGreaterThan(50);
    expect(ids.every((id) => column.values[column.of[newer.ids.indexOf(id)]] === "PL")).toBe(true);
    expect([kindsToKeep(compared.byLog!, "old.csv", older), kindsToKeep(compared.byLog!, undefined, newer)]).toEqual([[], []]);
  });
  it("are not made up where nothing changed", () => { expect(pair(processOf(165), CUTS, eventsOf).compared.byLog).toBeUndefined(); });
});

describe("the late cases of a target", () => {
  /** `Ben` takes four days for what the others do in one. */
  const traces: Trace[] = Array.from({ length: 120 }, (_, at) => {
    const who = STAFF[at % 3], days = [0, 1 + spread(at), 0, 0];
    days[2] = days[1] + (who === "Ben" ? 4 : 1) + spread(at * 3 + 1) / 2; days[3] = days[2] + 1;
    return { case_id: `C${at}`, events: days.map((day, step) => ({ activity: step, timestamp: new Date(START + (at + day) * DAY).toISOString(), attributes: {}, resource: step === 2 ? who : "Desk" })) };
  });
  it("name who did the step it is for", () => {
    const table = tableOf(traces), target = { seconds: 2 * 86_400, words: "2 days", span: ["Checked", "Repaired"], by: null, all: { amount: "2", unit: "days" }, allWords: "2 days" } as unknown as CaseTarget;
    const [result] = wholly(targetResultSlices(table, [target], calendarSeconds, new Uint8Array(traces.length))), why = wholly(lateWhySlices(table, result, calendarSeconds))!;
    const said = lateSentences(why, target, words).map((line) => line.map((run) => typeof run === "string" ? run : run.b).join(""));
    expect(said).toContain("Ben does “Repaired” in all of the late ones, in none of those in time.");
  });
});

describe("what was found of a newer export", () => {
  const found: HeldBeside = { against: "old.csv", cases: 40, ids: ["N1", "N2"], section: { id: "unusual", title: "Beside the earlier export", blocks: [{ kind: "text", text: [{ b: "2" }, " of 40 cases"] }, { kind: "subheading", text: "Whole cases" }, { kind: "list", items: [["One"]] }, { kind: "table", columns: [{ header: "Case" }], rows: [["N1"]] }] } };
  beforeEach(() => {
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value), removeItem: (key: string) => void stored.delete(key) });
    resetHeld();
  });
  afterEach(() => { vi.unstubAllGlobals(); resetHeld(); });
  it("is still known after a reload, until the log is forgotten", () => {
    setHeld("new.csv", found);
    resetHeld();
    expect([heldBeside("new.csv", 40), heldBeside("new.csv", 41)]).toEqual([found, null]);
    forgetHeld("new.csv");
    resetHeld();
    expect(heldBeside("new.csv", 40)).toBeNull();
  });
  it("keeps the ten latest, and one too long only while the page is open", () => {
    setHeld("long.csv", { ...found, ids: Array.from({ length: 60_000 }, (_, at) => `Case ${at}`) });
    for (let at = 0; at < 9; at++) setHeld(`${at}.csv`, found);
    expect(heldBeside("long.csv", 40)!.ids.length).toBe(60_000);
    resetHeld();
    expect([heldBeside("long.csv", 40), heldBeside("0.csv", 40)]).toEqual([null, found]);
    for (let at = 9; at < 14; at++) setHeld(`${at}.csv`, found);
    expect([heldBeside("0.csv", 40), heldBeside("13.csv", 40)]).toEqual([null, found]);
  });
  it("goes with a saved analysis, and what cannot be read is left out", () => {
    const setup = (unusual: unknown) => { const read = readAnalysisSetup(JSON.stringify({ minera: "analysis", version: 1, log: "new.csv", unusual })); return "error" in read ? read.error : read.unusual; };
    expect(setup(found)).toEqual(found);
    expect([setup(undefined), setup({ ...found, ids: [1] }), setup({ ...found, section: { blocks: [{ kind: "picture", bytes: "x" }] } })]).toEqual([null, null, null]);
    expect(readHeld({ ...found, section: { ...found.section, blocks: [{ kind: "table", columns: [{}], rows: [] }] } })).toBeNull();
    localStorage.setItem("minera.heldBeside", "{broken");
    expect(heldBeside("new.csv", 40)).toBeNull();
  });
});
