import { beforeEach, describe, expect, it, vi } from "vitest";
import { calendarSeconds } from "../src/calendar-seconds";
import { runningCaseSlices } from "../src/case-target";
import { flatCaseSlices, flatSpan } from "../src/flat-cases";
import { gaveWay } from "../src/handover";
import { UTC_CLOCK } from "../src/log-clock";
import { followRemedies, readRemedies, remediesOf, remedyLimit, resetRemedies, setRemedies, withoutWas, type Remedy } from "../src/remedies";
import { chainSlices, finishedOnly } from "../src/remedy-effects";
import { partNote, sinceBlocks, sinceHeadline, sinceNote, sinceSheet, STATE_WORDS } from "../src/remedy-since-report";
import { proposedBefore, sinceSlices, timesSlices, wasSlices, wholeTarget } from "../src/remedy-since";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";

// Round LM-C377: whether what was proposed with one export has come about in the next.

const DAY = 86_400_000, ORIGIN = Date.UTC(2026, 0, 1, 8);
type Step = readonly [name: string, day: number];
const at = (day: number) => ORIGIN + day * DAY;
function log(cases: readonly (readonly Step[])[]) {
  const names = [...new Set(cases.flatMap((steps) => steps.map(([name]) => name)))], table = wholly(flatCaseSlices(cases.map((steps, n) => ({ case_id: `c${n}`, attributes: {}, events: steps.map(([name, day]) => ({ activity: names.indexOf(name), timestamp: new Date(at(day)).toISOString() })) })) as unknown as Trace[], names));
  const running = wholly(runningCaseSlices(table)), basis = { chains: wholly(chainSlices(table, calendarSeconds)), running, counts: finishedOnly(running), end: flatSpan(table)![1], schedule: null };
  return { basis, was: (remedies: Remedy[], more: { target?: { amount: string; unit: "days" }; name?: string } = {}) => wholly(wasSlices(basis, remedies, { log: more.name ?? "june.csv", part: false, days: false, target: more.target ?? null })), since: (remedies: Remedy[]) => wholly(sinceSlices(basis, remedies, UTC_CLOCK)) };
}
const wait = (amount: string): Remedy => ({ kind: "wait", step: "Check", to: "Review", amount, unit: "days" }), once: Remedy = { kind: "once", step: "Check" }, without: Remedy = { kind: "without", step: "Ask" };
/** A case a day: reviewed after `days`, checked twice where `twice`. */
const cases = (from: number, to: number, days: (n: number) => number, twice: (n: number) => boolean, end = Infinity) => Array.from({ length: to - from }, (_, n): Step[] => {
  const start = from + n, again: Step[] = twice(n) ? [["Ask", start + 1.2], ["Check", start + 3]] : [], checked = twice(n) ? start + 3 : start + 1;
  return ([["Apply", start], ["Check", start + 1], ...again, ["Review", checked + days(n)], ["Open", checked + days(n) + 1]] as Step[]).filter(([, day]) => day <= end);
}).filter((steps) => steps.length > 0);
const JUNE = 180, OCTOBER = 270, slow = (n: number) => n % 2 ? 8 : 2, often = (n: number) => n % 2 === 0;
const june = log(cases(0, 200, slow, often, JUNE));
const proposed = (remedies: Remedy[], more = {}) => { const was = june.was(remedies, more); return remedies.map((remedy, n) => was[n] ? { ...remedy, was: was[n]! } : remedy); };
const october = (days: (n: number) => number, twice: (n: number) => boolean) => log([...cases(60, 181, slow, often, OCTOBER), ...cases(181, 270, days, twice, OCTOBER)]);

describe("how things stood when a change was proposed", () => {
  it("is kept with it: how many kept to it, what half took, and how soon a repetition comes", () => {
    const [shorter, again, asked] = june.was([wait("3"), once, without]);
    expect(shorter).toMatchObject({ log: "june.csv", until: at(JUNE), amount: "3", unit: "days" });
    expect(shorter!.kept / shorter!.cases).toBeCloseTo(0.5, 1);
    expect(shorter!.typical).toBeGreaterThanOrEqual(2 * 86_400);
    expect(again!.within).toBe(2 * 86_400);
    expect(again!.kept / again!.cases).toBeCloseTo(0.5, 1);
    expect(asked!.within).toBe(Math.ceil(1.2 * 86_400));
    expect(june.was([{ ...wait("3"), to: "Signed" }])).toEqual([null]);
  });
  it("with what all of them were to bring, by the target where there is one", () => {
    const [{ all }] = june.was([wait("3"), once]) as [NonNullable<ReturnType<typeof june.was>[0]>];
    expect(all).toMatchObject({ changes: 2, unit: "days" });
    expect(all!.hoped).toBeGreaterThan(all!.kept);
    expect(june.was([wait("3")], { target: { amount: "6", unit: "days" } })[0]!.all).toMatchObject({ amount: "6", target: true });
    expect(wholeTarget([{ amount: "4", unit: "days", span: ["Apply", "Check"] }, { amount: "15", unit: "days" }])).toEqual({ amount: "15", unit: "days" });
    expect(wholeTarget([{ amount: "", unit: "days" }])).toBeNull();
  });
  it("counts who still waits as over the limit, and nobody of whom it is too soon to say", () => {
    const { basis } = log([...cases(0, 60, () => 2, () => false), [["Apply", 50], ["Check", 51]], [["Apply", 61.5], ["Check", 62.5]]]), times = wholly(timesSlices(basis.chains, basis.running, wait("3"), { limit: remedyLimit(wait("3"), null)!.seconds, within: 0 }, { from: -Infinity, end: basis.end }))!;
    expect(basis.end).toBe(at(63));
    expect(times.took.filter((own) => own === Infinity)).toHaveLength(1);
    expect(times.kept.filter((own) => !own)).toHaveLength(1);
    expect(Math.max(...times.at)).toBe(at(60));
  });
});

describe("the next export", () => {
  it("says what has come about, what is better and what is as it was", () => {
    const [told] = october((n) => n % 30 ? 2 : 8, (n) => n % 5 === 0).since(proposed([wait("3"), once, { kind: "wait", step: "Apply", to: "Check", amount: "0.5", unit: "days" }]));
    expect(told.each.map(({ state }) => state)).toEqual(["done", "better", "same"]);
    expect(told.each[0].now!.cases).toBeGreaterThan(70);
    expect(told.all!.now.kept / told.all!.now.cases).toBeGreaterThan(told.all!.was.kept / told.all!.was.cases);
    const line = sinceHeadline(told, "october.csv", null)!.map((run) => typeof run === "string" ? run : run.b).join("");
    expect(line).toContain("Of the 3 changes proposed with june.csv 1 has come about (At most 3 days from “Check” to “Review”), 1 is on its way and 1 shows no change so far.");
  });
  it("says so where it got worse", () => { expect(october(() => 9, often).since(proposed([wait("3")]))[0].each[0].state).toBe("worse"); });
  it("goes month by month, also before the change", () => {
    const [{ months }] = october(() => 2, () => false).since(proposed([wait("3")])), share = (month: string) => { const own = months.find((item) => item.month === month)!.told[0]!; return own.kept / own.cases; };
    expect(share("2026-04")).toBeCloseTo(0.5, 1);
    expect(share("2026-08")).toBe(1);
  });
  it("holds to the limit that was proposed, whatever is typed since", () => {
    const [stored] = proposed([wait("3")]), [told] = october(() => 2, () => false).since([{ ...stored, amount: "1" }]);
    expect(told.each[0]).toMatchObject({ state: "done", remedy: { amount: "3" } });
  });
  it("goes by the last month where a change took weeks to come about, and says so", () => {
    const [told] = october((n) => n < 35 ? slow(n) : 2, () => false).since(proposed([wait("3")])), { state, now } = told.each[0];
    expect(now!.kept / now!.cases).toBeLessThan(0.9);
    expect(now!.late).toMatchObject({ month: "2026-08" });
    expect(state).toBe("done");
    expect(sinceHeadline(told, "october.csv", null)!.join("")).toContain("(At most 3 days from “Check” to “Review”): 81% of 88 times since (94% in Aug 2026), 50% then.");
  });
  it("does not call a dozen times no change", () => {
    const few = log([...cases(60, 181, slow, often, 196), ...cases(181, 196, slow, () => false, 196)]), [told] = few.since(proposed([wait("3")]));
    expect(told.each[0].now!.cases).toBeGreaterThanOrEqual(10);
    expect(told.each[0].state).toBe("early");
  });
  it("waits with an answer where too little has happened", () => {
    const early = log([...cases(60, 181, slow, often, 184), ...cases(181, 184, () => 2, () => false, 184)]), [told] = early.since(proposed([wait("3")]));
    expect(told.each[0].state).toBe("early");
    expect(sinceHeadline(told, "july.csv", null)).toBeNull();
    expect(sinceNote(told.each[0], null)).toContain("long enough ago to tell: what is not over yet may still keep within 3 days.");
  });
  it("says nothing in the log it was proposed with, or in an older one", () => {
    expect(june.since(proposed([wait("3")]))).toEqual([]);
    expect(proposedBefore([wait("3")], at(OCTOBER))).toEqual([]);
  });
  it("takes a step nobody does any more as left out, and says where a step is missing", () => {
    const gone = october(() => 2, () => false), none = log(cases(181, 270, () => 2, () => false, OCTOBER));
    expect(gone.since(proposed([without]))[0].each[0]).toMatchObject({ state: "done" });
    expect(none.since(proposed([without]))[0].each[0]).toMatchObject({ state: "done" });
    expect(none.since(proposed([{ kind: "wait", step: "Ask", to: "Check", amount: "1", unit: "days" }]))[0].each[0]).toMatchObject({ state: "gone", now: null });
  });
  it("does not hold working hours against the clock", () => {
    const [stored] = proposed([wait("3")]), [told] = october(() => 2, () => false).since([{ ...stored, was: { ...stored.was!, hours: 9 } }]);
    expect(told.each[0].state).toBe("hours");
    expect(told.all).toBeNull();
    expect(sinceNote(told.each[0], null)).toContain("working hours");
  });
  it("is in the report and its workbook", () => {
    const told = october((n) => n % 30 ? 2 : 8, often).since(proposed([wait("3"), once])), [text, table, months] = sinceBlocks({ told: told[0], name: "october.csv", clock: UTC_CLOCK, schedule: null, duration: (seconds) => `${seconds / 86_400} days`, filtered: false });
    expect(text).toMatchObject({ kind: "text" });
    expect(table).toMatchObject({ kind: "table", rows: [["At most 3 days from “Check” to “Review”", expect.any(String), expect.any(String), expect.any(String), "2 days", STATE_WORDS.done], expect.any(Array)] });
    expect(months).toMatchObject({ kind: "table" });
    const sheet = sinceSheet(told, { name: "october.csv", clock: UTC_CLOCK, schedule: null });
    const rows = [...sheet.rows];
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.length === sheet.columns.length)).toBe(true);
    expect(partNote(true, false)).toContain("the log was filtered then");
    expect(partNote(false, false)).toBeNull();
  });
});

describe("what is kept", () => {
  beforeEach(() => { const held = new Map<string, string>(); vi.stubGlobal("localStorage", { getItem: (key: string) => held.get(key) ?? null, setItem: (key: string, value: string) => { held.set(key, value); }, removeItem: (key: string) => { held.delete(key); } }); resetRemedies(); });
  it("comes back from storage as it was, and follows a renamed step", () => {
    const own = proposed([wait("3"), once]);
    setRemedies("june.csv", own); resetRemedies();
    expect(remediesOf("june.csv")).toEqual(own);
    const [renamed] = followRemedies(own, (name) => [name === "Review" ? "Second review" : name]);
    expect(renamed).toMatchObject({ to: "Second review", was: own[0].was });
  });
  it("drops what cannot be read and keeps the change", () => {
    expect(readRemedies([{ ...once, was: { log: "june.csv", until: "soon", cases: 3, kept: 1 } }])).toEqual([once]);
    expect(readRemedies([{ ...once, was: { log: "june.csv", until: 5, cases: 3, kept: 1, all: { changes: 1 } } }])).toEqual([{ ...once, was: { log: "june.csv", until: 5, cases: 3, kept: 1 } }]);
  });
  it("is no other change when a file comes back", () => {
    const own = proposed([wait("3")]);
    expect(gaveWay({ remedies: own }, { targets: [], remedies: withoutWas(own), report: null })).toBeNull();
    expect(gaveWay({ remedies: own }, { targets: [], remedies: [wait("4")], report: null })).toMatchObject({ remedies: own });
  });
});
