// Round LM-C213: values that go with about the same time are one finding, a share of the cases with both steps says so, and a step that stops coming before the log ends is told with when it was last done.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PathSteps } from "../src/components/PathSteps";
import { VariantList } from "../src/components/VariantList";
import { describeFilters } from "../src/filter-summary";
import { repeatedPaths } from "../src/step-runs";
import type { MineraExport } from "../src/types";
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, breakdownFilters, durationStandOuts, requestCaseIds, requestText, waitStandOuts } from "../src/attribute-breakdown";
import { combinedCauseSlices } from "../src/combined-causes";
import { lastDoneSlices } from "../src/last-done";
import { UTC_CLOCK } from "../src/log-clock";
import { calendarSeconds } from "../src/calendar-seconds";
import { logCasesSlices } from "../src/over-time";
import { outcomeAmong, outcomeDeed, type OutcomeStandOut } from "../src/outcomes";
import { shareChangeSentence, type ShareChange } from "../src/share-changes";
import { plainText } from "../src/log-parts";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, START = Date.UTC(2026, 0, 5, 8);
/** A case of [step, hours after the one before]. */
const caseOf = (index: number, steps: readonly (readonly [number, number])[], attributes: Record<string, string> = {}) => {
  let time = START + index * HOUR;
  return { case_id: `C${index}`, attributes, events: steps.map(([activity, hours]) => ({ activity, timestamp: new Date(time += hours * HOUR).toISOString(), attributes: {} })) } as unknown as Trace;
};

describe("values that go with about the same time", () => {
  const NAMES = ["Listed", "Heard", "Closed"], COURTS = ["Ayr", "Dundee", "Leith", "Perth", "Stirling"];
  /** Hearings that begin after 40 to 60 hours, at the `slow` courts after as many times as long. */
  const hearings = (slow: Record<string, number>, seed = 213) => { const roll = dice(seed); return Array.from({ length: 600 }, (_, index) => { const Court = COURTS[index % 5]; return caseOf(index, [[0, 0], [1, (40 + 20 * roll()) * (slow[Court] ?? 1)], [2, 5 + roll()]], { Court }); }); };
  const same = hearings({ Ayr: 2, Leith: 2 });
  const waits = (traces: Trace[]) => waitStandOuts(traces, attributeBreakdowns(traces), NAMES);

  it("are one wait, held against the cases with neither", () => {
    const [first, ...others] = waits(same);
    expect(others).toEqual([]);
    expect(first).toMatchObject({ label: "Court “Ayr” or “Leith”", cases: 240, others: 360 });
    expect(first.median / 3600).toBeGreaterThan(90);
    expect(first.othersMedian / 3600).toBeLessThan(55);
  });
  it("are one line of what takes longer, under the same name", () => {
    expect(durationStandOuts(same, attributeBreakdowns(same), NAMES).map(({ label, cases }) => [label, cases])).toEqual([["Court “Ayr” or “Leith”", 240]]);
  });
  it("are kept together", () => {
    const [{ key, level, row }] = waits(same), request = { key, level, row, keep: true };
    expect(breakdownFilters(null, request).filters).toMatchObject({ caseAttributeKey: "Court", keepCaseAttributeValues: ["Ayr", "Leith"] });
    expect(requestCaseIds(same, request)).toHaveLength(240);
    expect(requestText(request)).toBe("cases with Court “Ayr” or “Leith”");
  });
  it("are told by the fewer that take longer", () => {
    const restaurant = hearings({ Leith: 3, Ayr: 3 }).filter(({ attributes }) => attributes!.Court !== "Stirling" && attributes!.Court !== "Leith");
    // Dundee and Perth are quick, Ayr is what is left: not that the two take less time.
    expect(waits(restaurant).map(({ label, median, othersMedian }) => [label, median > othersMedian])).toEqual([["Court “Ayr”", true]]);
  });
  it("stay apart where one takes far longer than the other", () => {
    expect(waits(hearings({ Ayr: 4, Leith: 2 })).map(({ label }) => label)).toEqual(expect.arrayContaining(["Court “Ayr”"]));
    expect(waits(hearings({ Ayr: 4, Leith: 2 })).every(({ label }) => !label.includes(" or "))).toBe(true);
  });
});

describe("two things together", () => {
  it("are not told for a rare step that is only common with one other value", () => {
    const roll = dice(77), HAULIERS = ["Vega", "Orion", "Lyra", "Castor"];
    // One haulier in four is sent to the office far more often; Lyra's light loads are, by luck, but none of its heavy ones more than anyone's.
    const trucks = Array.from({ length: 6000 }, (_, index) => {
      const Haulier = HAULIERS[index % 4], Load = roll() < 0.15 ? "light" : "heavy", share = Haulier === "Vega" ? 0.24 : Haulier === "Lyra" && Load === "light" ? 0.17 : 0.05;
      return caseOf(index, [[0, 0], ...(roll() < share ? [[1, 1]] as const : []), [2, 1 + roll()]], { Haulier, Load });
    });
    const cases = wholly(logCasesSlices(trucks, ["Gate in", "Sent to office", "Gate out"])), found = wholly(combinedCauseSlices(trucks, cases, attributeBreakdowns(trucks), UTC_CLOCK, calendarSeconds));
    expect(found.filter(({ comes }) => comes && comes.held / comes.cases < comes.othersHeld / comes.others)).toEqual([]);
  });
});

describe("one step before another", () => {
  const item = (cases: number, all: number) => ({ key: "Pay", label: "Pay “Debit”", step: 0, before: 1, cases, held: cases, others: 700, othersHeld: 0, row: { label: "Debit", value: "Debit", cases: all } }) as unknown as OutcomeStandOut;
  const names = ["Paid", "Reminded"], said = (own: OutcomeStandOut) => `cases${outcomeAmong(own, names)} ${outcomeDeed(own, names)}`;
  it("says of which cases it is told where few have both", () => {
    expect(said(item(120, 1000))).toBe("cases that go through both “Paid” and “Reminded” do “Paid” first");
    expect(said(item(950, 1000))).toBe("cases do “Paid” before “Reminded”");
  });
});

describe("a step that stops coming before the log ends", () => {
  const NAMES = ["Repaired", "Archived"];
  /** A repair an hour, archived two hours later while `archived` says so. */
  const table = (archived: (index: number) => boolean) => wholly(logCasesSlices(Array.from({ length: 500 }, (_, index) => caseOf(index, [[0, 0], ...(archived(index) ? [[1, 2]] as const : [])])), NAMES)).table;
  const change = { deed: { kind: "through", step: 1 }, group: null, since: { short: "Jan", words: "Jan" }, from: "2026-01-23", cases: [400, 100], held: [396, 20], others: null, instead: null, periods: [] } as unknown as ShareChange;
  const told = (own: ReturnType<typeof table>, of = change) => wholly(lastDoneSlices(of, own, UTC_CLOCK));

  it("is told with when that was", () => {
    const own = told(table((index) => index < 440));
    expect(own.lastDone).toEqual({ when: expect.stringMatching(/^2\d Jan 2026, \d\d:00$/), before: 58 * 3600 });
    expect(plainText(shareChangeSentence(own, NAMES, (seconds) => `${seconds / 3600} hours`))).toContain(`“Archived” was last done on ${own.lastDone!.when}, 58 hours before the log ends.`);
  });
  it("is not where the change is far older than that", () => { expect(told(table((index) => index < 440), { ...change, from: "2026-01-12" }).lastDone).toBeUndefined(); });
  it("is not where it goes on, only less often, or where another took its place", () => {
    expect(told(table((index) => index < 400 || index % 5 === 0)).lastDone).toBeUndefined();
    expect(told(table((index) => index < 440), { ...change, instead: { step: 0, held: [0, 0] } }).lastDone).toBeUndefined();
    expect(told(table((index) => index < 440), { ...change, held: [40, 60] }).lastDone).toBeUndefined();
  });
});

describe("a step that comes several times in a row", () => {
  const drawn = (names: string[]) => renderToStaticMarkup(createElement(PathSteps, { count: names.length, nameOf: (index) => names[index] })).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

  it("stands in a path once, with how often", () => {
    expect(drawn(["Created", "Saved", "Saved", "Saved", "Published"])).toBe("Created → Saved ×3 → Published");
    expect(drawn(["Created", "Saved", "Created", "Saved"])).toBe("Created → Saved ×2"); // Round LM-C214: a round of two steps
    expect(drawn(["Created", ...Array<string>(500).fill("Saved"), "Published"])).toBe("Created → Saved ×500 → Published");
  });

  it("is counted right where a long path leaves its middle out", () => {
    const names = Array.from({ length: 100 }, (_, index) => [`step ${index}`, `step ${index}`]).flat();
    const html = renderToStaticMarkup(createElement(PathSteps, { count: names.length, nameOf: (index) => names[index] }));
    expect(html).toContain("… 88 more steps …");
    expect(html.match(/class="variant-step"/g)).toHaveLength(56);
  });

  const saves = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((times) => ({ activities: [0, ...Array<number>(times).fill(1), 2], count: 10 }));
  const data = { activities: ["Created", "Saved", "Published"].map((name, id) => ({ id, name, frequency: 1 })), edges: [], trace_count: 120, event_count: 0, variants: saves } as unknown as MineraExport;
  const list = (onCountOnce?: () => void) => renderToStaticMarkup(createElement(VariantList, { data, selected: null, onSelect: () => {}, onCountOnce })).replace(/<[^>]*>/g, "");

  it("can be counted once where that leaves far fewer paths", () => {
    expect(repeatedPaths(saves)).toMatchObject({ step: 1, cases: 110, paths: 1 });
    expect(list(() => {})).toContain("110 cases have a step several times in a row, most often “Saved”. If that counts once, one path is left. Count it once");
    expect(list()).not.toContain("Count it once");
  });

  it("is no matter where the paths differ otherwise", () => {
    const other = saves.map(({ count }, index) => ({ activities: [0, index + 3, index + 3, 2], count }));
    expect(repeatedPaths(other)).toBeNull();
    expect(repeatedPaths(saves.slice(0, 5))).toBeNull();
    expect(repeatedPaths(saves.map((variant, index) => ({ ...variant, count: index ? 1 : 1000 })))).toBeNull();
  });

  it("is said in words once the log is filtered so", () => {
    expect(describeFilters({ consecutiveGrouping: "first" })).toEqual(["steps repeated in a row counted once"]);
  });
});
