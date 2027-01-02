import { beforeEach, describe, expect, it, vi } from "vitest";
import { calendarSeconds } from "../src/calendar-seconds";
import { caseTargets, MET, MISSED, NO_TARGET, runningCaseSlices, targetResultSlices, type TargetSetting } from "../src/case-target";
import { flatCaseSlices } from "../src/flat-cases";
import { askRemedy, followRemedies, readRemedies, remediesOf, remedyKey, remedyLimit, remedyReady, remedyWords, resetRemedies, setRemedies, takeAsked, type Remedy } from "../src/remedies";
import { chainSlices, effectSlices, outcomeOf, roundLimit, suggestedSlices } from "../src/remedy-effects";
import { remediesSection, remediesSheet, togetherSentences } from "../src/remedies-report";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";

// Round LM-C376: what it would have brought had a wait been shorter, or a step not been done over again.

const HOUR = 3_600_000, DAY = 24 * HOUR, ORIGIN = Date.UTC(2026, 1, 2, 8);
type Step = readonly [name: string, day: number, begun?: number];
interface Case { id: string; steps: readonly Step[]; }
const caseOf = (id: string, steps: readonly Step[]): Case => ({ id, steps }), at = (day: number) => new Date(ORIGIN + day * DAY).toISOString();
function log(cases: readonly Case[]) {
  const names = [...new Set(cases.flatMap(({ steps }) => steps.map(([name]) => name)))], table = wholly(flatCaseSlices(cases.map(({ id, steps }) => ({ case_id: id, attributes: {}, events: steps.map(([name, day, begun]) => ({ activity: names.indexOf(name), timestamp: at(day), ...(begun === undefined ? {} : { attributes: { start_timestamp: at(begun) } }) })) })) as unknown as Trace[], names)), chains = wholly(chainSlices(table, calendarSeconds)), running = wholly(runningCaseSlices(table));
  const held = (targets: TargetSetting[]) => wholly(targetResultSlices(table, caseTargets(targets, null), calendarSeconds, running));
  return { table, chains, running, held, days: (remedies: Remedy[], targets: TargetSetting[] = []) => {
    const results = held(targets), effect = wholly(effectSlices(chains, remedies, remedies.map((own) => remedyLimit(own, null)?.seconds ?? 0), results));
    return effect && { now: Array.from(chains.seconds, (own) => own / 86_400), then: Array.from(effect.seconds, (own) => Math.round(own / 864) / 100), places: [...effect.places], met: effect.met.map((own) => [...own]), now_met: results.map(({ met }) => [...met]) };
  } };
}
const wait = (step: string, to: string, amount: string): Remedy => ({ kind: "wait", step, to, amount, unit: "days" });
const once = (step: string): Remedy => ({ kind: "once", step }), without = (step: string): Remedy => ({ kind: "without", step });

describe("a case had something been different", () => {
  const accounts = log([
    caseOf("a", [["Apply", 0], ["Check", 2], ["Review", 9], ["Open", 10]]),
    caseOf("b", [["Apply", 0], ["Check", 1], ["Review", 3], ["Open", 5]]),
    caseOf("c", [["Apply", 0], ["Check", 1], ["Ask", 2], ["Papers", 8], ["Check", 9], ["Review", 11], ["Open", 12]]),
    caseOf("d", [["Apply", 0], ["Check", 4]]),
  ]);
  it("is the log's own, to the second, when nothing is", () => {
    const own = accounts.days([])!;
    expect(own.now).toEqual([10, 5, 12, 4]);
    expect(own.then).toEqual(own.now);
    expect(own.places).toEqual([]);
  });
  it("cuts a wait to its limit and moves up what follows", () => {
    const own = accounts.days([wait("Check", "Review", "3")])!;
    expect(own.then).toEqual([6, 5, 12, 4]);
    expect(own.places).toEqual([0]);
    expect(accounts.days([wait("Check", "Review", "0")])!.then).toEqual([3, 3, 10, 4]);
  });
  it("leaves out a repetition with all that comes of it, and not what every case needs", () => {
    expect(accounts.days([once("Check")])!.then).toEqual([10, 5, 4, 4]);
    expect(accounts.days([without("Ask")])!.then).toEqual([10, 5, 11, 4]);
    expect(accounts.days([once("Review")])!.places).toEqual([]);
  });
  it("counts several at once, each second only once", () => {
    expect(accounts.days([once("Check"), wait("Check", "Review", "1"), wait("Ask", "Papers", "1")])!.then).toEqual([4, 4, 3, 4]);
  });
  it("has no answer for a step the log does not have", () => { expect(accounts.days([wait("Check", "Signed", "1")])).toBeNull(); });
});

describe("steps beside each other", () => {
  // The legal and the credit review begin together and end in either order; the decision waits for both.
  const both = log(Array.from({ length: 20 }, (_, n) => caseOf(`c${n}`, n % 2 ? [["Apply", 0], ["Legal", 3], ["Credit", 8], ["Decide", 9]] : [["Apply", 0], ["Credit", 4], ["Legal", 6], ["Decide", 7]])));
  it("gain only as far as the other lets them", () => {
    expect(both.days([wait("Apply", "Credit", "2")])!.then.slice(0, 2)).toEqual([7, 4]);
    expect(both.days([wait("Apply", "Credit", "2"), wait("Apply", "Legal", "2")])!.then.slice(0, 2)).toEqual([3, 3]);
  });
});

describe("work with a beginning and an end", () => {
  const repairs = log([caseOf("a", [["Book", 1, 0], ["Repair", 7, 3], ["Bill", 9, 8]]), caseOf("b", [["Book", 1, 0], ["Repair", 3, 2], ["Bill", 4, 3.5]])]);
  it("is shortened by itself, its wait by itself", () => {
    expect(repairs.days([])!.then).toEqual([9, 4]);
    expect(repairs.days([{ kind: "work", step: "Repair", amount: "2", unit: "days" }])!.then).toEqual([7, 4]);
    expect(repairs.days([wait("Book", "Repair", "1")])!.then).toEqual([8, 4]);
  });
});

describe("the targets", () => {
  const traces = [
    caseOf("late", [["Apply", 0], ["Review", 12], ["Open", 13]]),
    caseOf("later", [["Apply", 0], ["Review", 4], ["Open", 30]]),
    caseOf("good", [["Apply", 0], ["Review", 2], ["Open", 3]]),
    ...Array.from({ length: 30 }, (_, n) => caseOf(`old${n}`, [["Apply", n], ["Review", n + 2], ["Open", n + 3]])),
    // Under way since long before the export, and late already: nobody knows when it would have ended.
    caseOf("open", [["Apply", 20], ["Review", 33]]),
  ], own = log(traces), change = [wait("Apply", "Review", "3")];
  it("of a whole case, and from one step to another", () => {
    const { met, now_met } = own.days(change, [{ ...NO_TARGET, amount: "8" }, { ...NO_TARGET, amount: "5", span: ["Apply", "Review"] } as TargetSetting])!;
    expect(now_met[0].slice(0, 3)).toEqual([MISSED, MISSED, MET]);
    expect(met[0].slice(0, 3)).toEqual([MET, MISSED, MET]);
    expect(met[1].slice(0, 3)).toEqual([MET, MET, MET]);
  });
  it("leave a case that is late and still on its way as it is", () => {
    const { met, now_met } = own.days(change, [{ ...NO_TARGET, amount: "8" }])!;
    expect(now_met[0].at(-1)).toBe(MISSED);
    expect(met[0].at(-1)).toBe(MISSED);
  });
});

describe("a target by each case's date", () => {
  it("is kept where the last step, or the one it is for, comes in time", () => {
    const { table, running } = log([caseOf("a", [["Apply", 0], ["Review", 12], ["Open", 13]]), caseOf("b", [["Apply", 0], ["Review", 4], ["Open", 30]]), caseOf("c", [["Apply", 1], ["Review", 2], ["Open", 3]])]);
    const due = { label: "Due date", at: Float64Array.from([8, 8, 8], (day) => ORIGIN + day * DAY), named: true, begins: false }, dated = { ...table, steps: table.steps.slice(), dates: new Map([["Due date", due]]) } as unknown as typeof table, chains = wholly(chainSlices(dated, calendarSeconds));
    const results = wholly(targetResultSlices(dated, caseTargets([{ ...NO_TARGET, due: "Due date" }, { ...NO_TARGET, due: "Due date", step: "Review" }], null), calendarSeconds, running)), { met } = wholly(effectSlices(chains, [wait("Apply", "Review", "3")], [3 * 86_400], results))!;
    expect(results.map(({ met: now }) => [...now])).toEqual([[MISSED, MISSED, MET], [MISSED, MET, MET]]);
    expect(met.map((own) => [...own])).toEqual([[MET, MISSED, MET], [MET, MET, MET]]);
  });
});

describe("what is proposed", () => {
  const traces = Array.from({ length: 60 }, (_, n) => { const slow = n % 2 ? 9 + n % 5 : 2, back = n % 3 === 0; return caseOf(`c${n}`, [["Apply", n], ["Check", n + 1], ...(back ? [["Ask", n + 1.5], ["Papers", n + 6], ["Check", n + 7]] as Step[] : []), ["Review", n + (back ? 7 : 1) + slow], ["Open", n + (back ? 7.1 : 1.1) + slow]]); });
  const { chains } = log(traces), found = wholly(suggestedSlices(chains, () => true, { dayHours: 24, days: false }));
  it("is the long wait and the repetition, one line for it", () => {
    expect(found.map(remedyKey)).toContain(remedyKey(wait("Check", "Review", "")));
    expect(found.filter(({ kind }) => kind === "once")).toEqual([once("Check")]);
    expect(found.map(({ step }) => step)).not.toContain("Open");
  });
  it("takes limits as one would set them", () => {
    expect(roundLimit(3.4 * 86_400, 24)).toEqual({ amount: "4", unit: "days" });
    expect(roundLimit(23 * 3600, 24)).toEqual({ amount: "24", unit: "hours" });
    expect(roundLimit(23 * 3600, 24, true)).toEqual({ amount: "1", unit: "days" });
    expect(roundLimit(40, 24)).toEqual({ amount: "40", unit: "seconds" });
  });
});

describe("what is written of it", () => {
  const traces = Array.from({ length: 10 }, (_, n) => caseOf(`c${n}`, [["Apply", n], ["Review", n + (n < 4 ? 2 : 10)], ["Open", n + (n < 4 ? 3 : 11)]])), { chains, held } = log(traces), results = held([{ ...NO_TARGET, amount: "5" }]);
  const remedies = [wait("Apply", "Review", "3")], effect = wholly(effectSlices(chains, remedies, [3 * 86_400], results))!, outcome = outcomeOf(chains, effect, () => true, results);
  const told = { outcome, places: effect.places, bands: [{ label: "0 – 7 days", now: 4, then: 10 }, { label: "7 – 14 days", now: 6, then: 0 }] }, days = (seconds: number) => `${Math.round(seconds / 8640) / 10} days`;
  const each = new Map([[remedyKey(remedies[0]), told]]);
  const plain = (line: readonly (string | { b: string })[]) => line.map((run) => typeof run === "string" ? run : run.b).join("");
  it("says the typical case, the time saved and how many more are in time", () => {
    expect(togetherSentences(told, 1, days).map(plain)).toEqual([
      "With this change half of the 10 finished cases would be over within 4 days instead of 11 days, and on average they would end 4.2 days sooner.",
      "100% instead of 40% would finish within the target of 5 days: 6 more cases."]);
  });
  it("is a section of the report with its picture, and a sheet", () => {
    const section = remediesSection({ remedies, each, all: told, keyOf: remedyKey, schedule: null, duration: days })!;
    expect(section.blocks.map(({ kind }) => kind)).toEqual(["text", "table", "text", "picture"]);
    const sheet = remediesSheet({ remedies, each, all: told, keyOf: remedyKey, schedule: null });
    expect(sheet.rows).toEqual([["At most 3 days from “Apply” to “Review”", 6, 10, 264, 96, expect.closeTo(100.8), expect.closeTo(1008), 0.4, 1]]);
    expect(remediesSection({ remedies, each, all: null, keyOf: remedyKey, schedule: null, duration: days })).toBeNull();
  });
});

describe("the changes one has in mind", () => {
  const kept = new Map<string, string>();
  beforeEach(() => { kept.clear(); vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); }, removeItem: (key: string) => { kept.delete(key); } }); resetRemedies(); });
  it("are kept for their log, and read again", () => {
    setRemedies("june.csv", [wait("Check", "Review", "3"), once("Check")]);
    resetRemedies();
    expect(remediesOf("june.csv")).toEqual([wait("Check", "Review", "3"), once("Check")]);
    expect(remediesOf("july.csv")).toEqual([]);
  });
  it("leave out what cannot be worked out", () => {
    expect(readRemedies([wait("A", "B", "x"), wait("A", "A", "1"), once("A"), once("A"), { kind: "faster", step: "A" }, null, "A"])).toEqual([once("A")]);
    expect(readRemedies("nonsense")).toEqual([]);
    expect(remedyReady(wait("A", "B", "0"))).toBe(true);
  });
  it("follow steps that are renamed, and lose a wait whose two steps became one", () => {
    const named = (names: Record<string, string>) => (name: string) => [names[name] ?? name];
    expect(followRemedies([wait("Chk", "Review", "3")], named({ Chk: "Check" }))).toEqual([wait("Check", "Review", "3")]);
    expect(followRemedies([wait("Chk", "Check", "3"), once("Chk")], named({ Chk: "Check" }))).toEqual([once("Check")]);
  });
  it("are said as something that has come about", () => {
    expect(remedyWords(wait("A", "B", "1"), null)).toBe("At most 1 day from “A” to “B”");
    expect(remedyWords(wait("A", "B", "0"), null)).toBe("No wait from “A” to “B”");
    expect(remedyWords(without("A"), null)).toBe("“A” is no longer done");
  });
  it("begin with a wait asked about on Timing, once and for its log only", () => {
    askRemedy("june.csv", "Check", "Review");
    expect(takeAsked("july.csv")).toBeNull();
    expect(takeAsked("june.csv")).toEqual({ from: "Check", to: "Review" });
    expect(takeAsked("june.csv")).toBeNull();
  });
});
