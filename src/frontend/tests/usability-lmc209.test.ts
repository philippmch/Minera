// Round LM-C209: a 0 that stands for none given, two last steps done in either order as one end, the step that led to an end, and XES' columns in words.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, durationStandOuts } from "../src/attribute-breakdown";
import { busySpellTold } from "../src/busy-spells";
import { endGrouping } from "../src/case-groups";
import { endsAfterSlices } from "../src/ends-after";
import { casesOfLogSlices } from "../src/flat-cases";
import { endBoardSentences, endBoardSlices } from "../src/how-they-end";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { sameEndSlices } from "../src/same-ends";
import { endDeedSlices } from "../src/share-changes";
import { wholly } from "../src/slices";
import { calendarSeconds } from "../src/timing-overview";
import { withUnits } from "../src/unit-words";
import { givenNumber, withoutUnset, zeroIsUnset } from "../src/zero-unset";
import type { Trace } from "../src/types";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, START = Date.UTC(2026, 0, 5, 8);
const trace = (id: string, attributes: Record<string, string>, steps: readonly number[], took: () => number, begin: number) => {
  let time = begin;
  return { case_id: id, attributes, events: steps.map((activity) => ({ activity, timestamp: new Date(time += took() * HOUR).toISOString(), attributes: {} })) };
};
const flat = (paths: readonly (readonly number[])[], names: readonly string[]) => {
  const offsets = new Int32Array(paths.length + 1);
  paths.forEach((path, index) => { offsets[index + 1] = offsets[index] + path.length; });
  return { names: [...names], offsets, steps: Int32Array.from(paths.flat()) };
};
const many = (count: number, path: number[]) => Array.from({ length: count }, () => path);
const lastOf = (paths: readonly (readonly number[])[]) => paths.map((path) => path.at(-1) ?? -1);

describe("a 0 that stands for none given", () => {
  /** 100 zeros and 200 numbers from `least` on. */
  const numbers = (least: number, step: number) => [[0, 100] as const, ...Array.from({ length: 40 }, (_, at) => [least + step * at, 5] as const)];
  it("is one where a column says how much somebody is, and no other number comes near it", () => {
    expect(["CreditScore", "credit_score", "Age", "Baujahr", "case:Weight"].filter((name) => !zeroIsUnset(name, numbers(550, 10)))).toEqual([]);
    // Numbers down to 1: a 0 is one more of them.
    expect(zeroIsUnset("Score", numbers(1, 1))).toBe(false);
    // Nothing claimed, no days waited, no years worked are something.
    expect(["Amount", "Discount", "Age (days)", "Years of experience", "Items"].filter((name) => zeroIsUnset(name, numbers(550, 10)))).toEqual([]);
    // A few of them may be mistakes, and few numbers are grades.
    expect(zeroIsUnset("CreditScore", [[0, 5], ...numbers(550, 10).slice(1)])).toBe(false);
    expect(zeroIsUnset("Score", [[0, 100], [3, 50], [4, 50], [5, 50]])).toBe(false);
  });
  it("is no number then", () => {
    expect([givenNumber("0", true), givenNumber("0", false), givenNumber("700", true), givenNumber("", true)]).toEqual([NaN, 0, 700, NaN]);
    const values = Float64Array.from([...Array(30).fill(0), ...Array.from({ length: 60 }, (_, at) => 600 + at), NaN]);
    expect([...withoutUnset("CreditScore", values)].filter((value) => value >= 0)).toHaveLength(60);
    expect(withoutUnset("Amount", values)).toBe(values);
  });

  const roll = dice(209), traces = Array.from({ length: 1500 }, (_, index) => {
    const asked = index % 5 > 1, score = asked ? 550 + Math.floor(500 * roll()) : 0;
    return trace(`O${index}`, { CreditScore: `${score}` }, [0, 1, 2], () => (asked && score < 700 ? 60 : 10) * (0.8 + 0.4 * roll()), START + index * 2 * HOUR);
  }) as unknown as Trace[];
  it("stands after the ranges, which are those of the others", () => {
    const entry = attributeBreakdowns(traces).find(({ key }) => key === "CreditScore")!;
    expect(entry.unset).toBe(true);
    expect(entry.values.at(-1)).toMatchObject({ label: "0", cases: 600 });
    expect(entry.values.at(-1)!.band).toBeUndefined();
    expect(entry.values.slice(0, -1).every(({ band, label }) => band && !/^0/.test(label))).toBe(true);
    expect(entry.values.reduce((sum, { cases }) => sum + cases, 0)).toBe(1500);
  });
  it("is not among those of a low score", () => {
    const told = durationStandOuts(traces, attributeBreakdowns(traces), ["Asked", "Checked", "Paid"]).filter(({ key }) => key === "CreditScore");
    expect(told.length).toBeGreaterThan(0);
    // 700 is the limit, and the cases below it are those with a score: about 30% of the 900.
    expect(told[0].row.cases).toBeGreaterThan(200);
    expect(told[0].row.cases).toBeLessThan(330);
  });
});

describe("two last steps done in either order", () => {
  const names = ["Order", "Deliver", "Confirm payment", "Cancel", "Paid", "Order declined"];
  const same = (paths: readonly (readonly number[])[]) => wholly(sameEndSlices(flat(paths, names), lastOf(paths)));
  it("are one end, the commonest last", () => {
    expect(same([...many(70, [0, 1, 2]), ...many(20, [0, 2, 1]), ...many(10, [0, 3])])?.get(1)).toEqual([1, 2]);
  });
  it("are two where one of them is reached without the other", () => {
    expect(same([...many(70, [0, 1, 2]), ...many(20, [0, 1]), ...many(10, [0, 3])])).toBeNull();
    expect(same([...many(60, [0, 1, 2]), ...many(10, [0, 2]), ...many(20, [0, 2, 1])])).toBeNull();
    // Declined is what became of the case, whatever else was done.
    expect(same([...many(60, [0, 5, 1]), ...many(30, [0, 1, 5])])).toBeNull();
  });

  const roll = dice(2090), traces = Array.from({ length: 900 }, (_, index) => {
    const way = roll();
    // Since the middle of it the payment is confirmed first far more often.
    return trace(`D${index}`, {}, way < 0.1 ? [0, 3] : way < (index < 450 ? 0.3 : 0.7) ? [0, 2, 1] : [0, 1, 2], () => 4 + 4 * roll(), START + index * 3 * HOUR);
  }) as unknown as Trace[];
  const table = wholly(casesOfLogSlices(traces, names.slice(0, 4))), running = new Uint8Array(table.ids.length);
  it("are one group in Compare and one end in its sentence", () => {
    const ends = endGrouping(table, running)!;
    expect(ends.groups.map(({ name }) => name.words)).toEqual([expect.stringMatching(/^cases that end with “(Deliver|Confirm payment)” and “(Deliver|Confirm payment)”$/), "cases that end with “Cancel”"]);
    expect(ends.groups.reduce((sum, { cases }) => sum + cases!, 0)).toBe(900);
    const counted = [0, 0];
    for (let index = 0; index < 900; index++) ends.placesOf!(index, (place) => { counted[place]++; });
    expect(counted).toEqual(ends.groups.map(({ cases }) => cases));
    const [first] = endBoardSentences(wholly(endBoardSlices(table, running, ends, [], UTC_CLOCK, calendarSeconds)), table.names).map(plainText);
    expect(first).toBe("88% of the cases end with “Deliver” and “Confirm payment”, 12% with “Cancel”.");
  });
  it("tell of no other end since some month", () => {
    expect(wholly(endDeedSlices({ table, running }, true))?.deeds).toEqual([{ kind: "ends", step: 3, last: true }]);
  });
});

describe("the step that brought cases to their end", () => {
  const names = ["Received", "Diagnosed", "Not worth it", "Repaired", "Handed back", "Paid"];
  const after = (paths: readonly (readonly number[])[], given: readonly number[]) => wholly(endsAfterSlices(flat(paths, names), lastOf(paths).map((step) => given.indexOf(step)), given));
  it("is named where the others come to that end's step too", () => {
    expect(after([...many(80, [0, 1, 3, 4, 5]), ...many(15, [0, 1, 2, 4])], [5, 4])).toEqual([undefined, 2]);
  });
  it("is not where the end says it by itself, or no step does", () => {
    expect(after([...many(80, [0, 1, 3, 5]), ...many(15, [0, 1, 2, 4])], [5, 4])).toEqual([undefined, undefined]);
    expect(after([...many(80, [0, 1, 3, 4, 5]), ...many(15, [0, 1, 3, 4])], [5, 4])).toEqual([undefined, undefined]);
    // Some of the paid ones were not worth it either.
    expect(after([...many(70, [0, 1, 3, 4, 5]), ...many(10, [0, 1, 2, 4, 5]), ...many(15, [0, 1, 2, 4])], [5, 4])).toEqual([undefined, undefined]);
  });
});

describe("words", () => {
  it("name XES' own columns, but not within quotation marks", () => {
    expect(withUnits("Cases with org:group “Group 1” on “Check” and case:org:role “A2” take longer")).toBe("Cases with Staff group “Group 1” on “Check” and Role “A2” take longer");
    expect(withUnits("The cost:total of cases with Kind “org:group”")).toBe("The Total cost of cases with Kind “org:group”");
    expect(withUnits("my_org:group2 and org:groups")).toContain("org:groups");
  });
  it("say from when to when more cases started", () => {
    const spell = (when: string) => plainText(busySpellTold({ when, mean: [61, 141], periods: [{ within: true }, { within: true }], unit: "month" } as never).head);
    expect(spell("Sep 2010 to Jul 2012 except Aug 2011")).toMatch(/^From Sep 2010 to Jul 2012, except Aug 2011, /);
    expect(spell("Jun 2025")).toMatch(/^In Jun 2025 /);
  });
});
