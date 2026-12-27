import { describe, expect, it } from "vitest";
import { caseConditionRows, conditionSteps, type CaseCondition } from "../src/case-conditions";
import { carriedFiltersOffer } from "../src/carry-filters";
import { compareCases, comparisonSentences } from "../src/compare";
import { conditionDraft, draftAbout, draftCondition, newDraft, relationsFor } from "../src/condition-drafts";
import { caseConditionWords } from "../src/filter-summary";
import { casesOfLogSlices } from "../src/flat-cases";
import { computeLayout } from "../src/layout";
import { phasesBesideSlices } from "../src/phase-beside";
import { filtersWithPhases, phaseCondition, phaseSteps, withCondition } from "../src/phase-conditions";
import { casesMoving, casesOfWays, phaseGraph, phaseMoves, phaseStaySlices, type Phase } from "../src/phases";
import { filtersWithRenames } from "../src/rename-carry";
import { wholly } from "../src/slices";
import { needsStartColumn, withDurationStart } from "../src/start-durations";
import { timeColumnsOf } from "../src/time-columns";
import type { Trace } from "../src/types";

const names = ["Receive", "Register", "Check", "Ask", "Pay", "Remind"], DAY = 86400;
const phases: readonly Phase[] = [{ name: "Intake", steps: ["Receive", "Register"] }, { name: "Check", steps: ["Check", "Ask"] }, { name: "Payment", steps: ["Pay"] }];
const check = phaseSteps(phases, "Check")!;
const calendar = { wire: "32400-61200", dayHours: 8, text: "Mon 09:00-17:00" };

describe("conditions on a phase of the process", () => {
  it("hold its steps and those of the others, as the server reads them", () => {
    expect(caseConditionRows([[phaseCondition(check, "time", { min: 5 * DAY })], [phaseCondition(check, "visits", { min: 2 }), phaseCondition(check, "last", { not: true })]])).toEqual([
      ["1", "is", "phase", "time", "432000", "", "", "", "", "2", "Check", "Ask", "Receive", "Register", "Pay"],
      ["2", "is", "phase", "visits", "2", "", "", "", "", "2", "Check", "Ask", "Receive", "Register", "Pay"],
      ["2", "not", "phase", "last", "", "", "", "", "", "2", "Check", "Ask", "Receive", "Register", "Pay"],
    ]);
    expect(conditionSteps(phaseCondition(check, "visits"))).toEqual([]);
  });

  it("are put together in the panel and shown there again", () => {
    const blank = draftAbout(newDraft(), "phase");
    expect(blank.relation).toBe("least");
    expect(draftCondition(blank, calendar)).toEqual({ lacks: "type a number" });
    expect(draftCondition({ ...blank, min: "5" }, calendar)).toEqual({ lacks: "pick a phase" });
    for (const [relation] of relationsFor("phase")) {
      const draft = { ...blank, phase: check, relation, ...(relation === "least" || relation === "between" ? { min: "3" } : {}), ...(relation === "most" || relation === "between" ? { max: "9" } : {}) }, read = draftCondition(draft, calendar);
      if (!("condition" in read)) throw new Error(read.lacks);
      expect(conditionDraft(read.condition), relation).toEqual(draft);
    }
    expect(draftCondition({ ...blank, phase: check, min: "2", unit: "working days" }, calendar)).toEqual({ condition: phaseCondition(check, "time", { min: 2 * 8 * 3600, workingSlots: calendar.wire, workingDayHours: 8, workingText: calendar.text }) });
  });

  it("say what they ask", () => {
    const words = (measure: CaseCondition["measure"], rest: Partial<CaseCondition> = {}) => caseConditionWords(phaseCondition(check, measure!, rest));
    expect([words("time", { min: 5 * DAY }), words("time", { min: 5 * DAY, max: 9 * DAY }), words("visits"), words("visits", { not: true }), words("visits", { min: 2 }), words("visits", { min: 2, not: true }), words("visits", { min: 1, max: 1 }), words("last"), words("last", { not: true })]).toEqual([
      "the phase “Check” takes at least 5 days", "the phase “Check” takes 5 days to 9 days", "the phase “Check” is reached", "the phase “Check” is never reached", "the case comes back to the phase “Check”",
      "the case never comes back to the phase “Check”", "the case comes to the phase “Check” exactly 1 time", "the phase “Check” is the last one", "the phase “Check” is not the last one"]);
  });

  it("follow the phases and the steps where these are changed", () => {
    const filters = { caseConditions: [[phaseCondition(check, "time", { min: DAY })]], addedColumns: [{ name: "Slow", kind: "rules" as const, rules: [{ value: "Yes", when: [[phaseCondition(check, "visits", { min: 2 })]] }] }] };
    const next: readonly Phase[] = [{ name: "Intake", steps: ["Receive"] }, { name: "Review", steps: ["Register", "Check", "Ask"] }];
    const followed = filtersWithPhases(filters, next, new Map([["Check", "Review"]])), now = { phase: "Review", values: ["Register", "Check", "Ask"], elsewhere: ["Receive"] };
    expect(followed.caseConditions[0][0]).toMatchObject({ ...now, min: DAY });
    expect(followed.addedColumns[0].rules[0].when[0][0]).toMatchObject({ ...now, min: 2 });
    expect(filtersWithPhases(filters, phases)).toBe(filters);
    // Taken away: what was asked for stays.
    expect(filtersWithPhases(filters, [next[0]])).toBe(filters);
    const renamed = filtersWithRenames(filters, { renameActivities: [["Check", "Assess"], ["Pay", "Transfer"]] }, { activities: names });
    expect(renamed.lost).toEqual([]);
    expect(renamed.filters.caseConditions![0][0]).toMatchObject({ values: ["Assess", "Ask"], elsewhere: ["Receive", "Register", "Transfer"] });
    expect(withCondition(filters, filters.caseConditions[0][0])).toBe(filters);
    expect(withCondition(filters, phaseCondition(check, "last")).caseConditions).toHaveLength(2);
  });

  it("go to the next export though it lacks one of the steps, and say so where it lacks them all", () => {
    const offer = (activities: string[]) => carriedFiltersOffer({ from: "jan.csv", filters: { caseConditions: [[phaseCondition(check, "visits")]] } } as never, { activities, resources: [] });
    expect(offer(["Receive", "Check", "Pay"])).toMatchObject({ keepsNothing: false });
    expect(JSON.stringify(offer(["Receive", "Check", "Pay"]))).not.toContain("“Ask”");
    expect(offer(["Receive", "Pay"])).toMatchObject({ keepsNothing: true });
  });

  it("count from the steps' starts where a column has them, as a case's duration does", () => {
    const timed = { caseConditions: [[phaseCondition(check, "time", { min: 1 }), phaseCondition(check, "visits")]] };
    expect(needsStartColumn(timed)).toBe(true);
    expect(needsStartColumn({ caseConditions: [[phaseCondition(check, "visits")]] })).toBe(false);
    const [[time, visits]] = withDurationStart(timed, { key: "Begin", dayFirst: true }).caseConditions;
    expect([time.startColumn, time.startDayFirst, visits.startColumn]).toEqual(["Begin", true, undefined]);
    expect(withDurationStart({ caseConditions: [[time]] }, null).caseConditions[0][0].startColumn).toBeUndefined();
    // A column that says how long the check takes is a time: no reason why cases take long.
    const column = (condition: CaseCondition) => timeColumnsOf([{ name: "Slow", kind: "rules", rules: [{ value: "Yes", when: [[condition]] }] }]).judged;
    expect([column(time), column(visits)]).toEqual([["Slow"], []]);
  });
});

/** Cases as "step at day", all beginning at one midnight. */
const log = (...cases: [string, number][][]): Trace[] => cases.map((events, at) => ({ case_id: `C${at}`, attributes: {}, events: events.map(([step, day]) => ({ activity: names.indexOf(step), timestamp: new Date(Date.UTC(2026, 0, 5) + day * DAY * 1000).toISOString() })) })) as unknown as Trace[];
const measure = (from: number, to: number) => (to - from) / 1000, tableOf = (traces: Trace[]) => wholly(casesOfLogSlices(traces, names));

describe("the map of the phases", () => {
  const traces = log([["Receive", 0], ["Check", 1], ["Pay", 3]], [["Receive", 0], ["Register", 1], ["Check", 2], ["Pay", 5]], [["Receive", 0], ["Check", 1], ["Register", 2], ["Ask", 3], ["Pay", 4]], [["Receive", 0]], [["Remind", 0]]);
  const stays = wholly(phaseStaySlices(tableOf(traces), new Uint8Array(5), Date.UTC(2026, 1, 1), phases, measure));

  it("knows the ways through them, the most common first, and who took each", () => {
    expect(stays.ways).toEqual([{ phases: [0, 1, 2], cases: 2 }, { phases: [0, 1, 0, 1, 2], cases: 1 }, { phases: [0], cases: 1 }]);
    expect([...stays.wayOf]).toEqual([0, 0, 1, 2, -1]);
    expect([phaseMoves(stays, 0, 1), phaseMoves(stays, 1, 0), phaseMoves(stays, null, 0), phaseMoves(stays, 0, null), phaseMoves(stays, 2, 0)]).toEqual([{ times: 4, cases: 3 }, { times: 1, cases: 1 }, { times: 4, cases: 4 }, { times: 1, cases: 1 }, { times: 0, cases: 0 }]);
    expect([casesMoving(stays, 1, 0), casesMoving(stays, 0, null), casesOfWays(stays, (_, at) => at === 0)]).toEqual([[2], [3], [0, 1]]);
  });

  it("is drawn as the map of steps is, with what each box says", () => {
    const graph = phaseGraph(stays, ["4 cases · 1.5 days", "3 cases · 2 days", "3 cases"]), layout = computeLayout(graph);
    expect(graph.activities.map(({ name, count, start_count, end_count }) => [name, count, start_count, end_count])).toEqual([["Intake", 5, 4, 1], ["Check", 4, 0, 0], ["Payment", 3, 0, 3]]);
    expect(graph.edges).toEqual([{ source: 0, target: 1, count: 4 }, { source: 1, target: 2, count: 3 }, { source: 1, target: 0, count: 1 }]);
    expect(layout.nodes.map(({ name }) => name).sort()).toEqual(["Check", "Intake", "Payment"]);
    const wide = (figure: string) => computeLayout(phaseGraph(stays, [figure, "", ""])).nodes.find(({ name }) => name === "Intake")!.w;
    expect(wide("4 cases · 11.5 working days")).toBeGreaterThan(wide("4"));
  });
});

describe("two groups by their phases", () => {
  // Those of the first are checked for six days more, and one in two goes back to the intake.
  const traces = log(...Array.from({ length: 80 }, (_, at): [string, number][] => {
    const slow = at < 40, off = (at % 5) / 10;
    return slow && at % 2 ? [["Receive", 0], ["Check", 1], ["Register", 4], ["Check", 5], ["Pay", 10 + off]] : slow ? [["Receive", 0], ["Check", 1], ["Pay", 9 + off]] : [["Receive", 0], ["Check", 1], ["Pay", 3 + off]];
  }));
  const table = tableOf(traces), sides = Uint8Array.from(traces, (_, at) => at < 40 ? 1 : 2), compared = compareCases(table, sides, measure)!;
  const beside = wholly(phasesBesideSlices(table, sides, null, phases, measure))!, days = (seconds: number) => `${Math.round(seconds / DAY * 10) / 10} days`;
  const words = (keptBy?: string[]) => comparisonSentences({ ...compared, phases: beside }, [{ short: "Slow", words: "the slow ones" }, { short: "Others", words: "the others" }], { duration: days, share: (part, whole) => `${Math.round(100 * part / whole)}%`, keptBy }).map((line) => line.map((run) => typeof run === "string" ? run : run.b).join(""));

  it("say in which phase the difference lies, and who comes back", () => {
    expect(beside.map(({ name, cases, again, perCase, notable, notableAgain }) => [name, ...cases, ...again, ...perCase.map((own) => Math.round(own / DAY * 10) / 10), notable, notableAgain])).toEqual([
      ["Intake", 40, 40, 20, 0, 1.5, 1, true, true], ["Check", 40, 40, 20, 0, 8.2, 2.2, true, true], ["Payment", 40, 40, 0, 0, 0, 0, false, false]]);
    // The phases of a case add up to its time.
    expect(beside.reduce((sum, { perCase }) => sum + perCase[0] - perCase[1], 0)).toBeCloseTo(compared.groups[0].mean - compared.groups[1].mean);
    expect(words()).toContain("By phase, “Check” takes 6 days longer in an average case.");
    expect(words().filter((line) => line.includes("come back to the phase"))).toEqual(["50% of them come back to the phase “Intake”, none of the others."]);
    // Kept for the time in it: no news.
    expect(words(["cases where the phase “Check” takes at least 5 days"]).some((line) => line.startsWith("By phase"))).toBe(false);
  });

  it("is told of nobody without phases, or where one group comes to none", () => {
    expect(wholly(phasesBesideSlices(table, sides, null, [], measure))).toBeNull();
    expect(wholly(phasesBesideSlices(tableOf(log([["Check", 0]], [["Remind", 0]])), Uint8Array.of(1, 2), null, phases, measure))).toBeNull();
  });
});
