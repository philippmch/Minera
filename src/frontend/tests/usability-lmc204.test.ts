// Round LM-C204: how long a step takes by the piece, who takes longer at the same number of them, and an end that comes unless something else holds.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { causeSentence, combinedCauseSlices } from "../src/combined-causes";
import { endTogetherSentence, type EndTogether } from "../src/ends-together";
import { logClock } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { paceSentence, slowWorkSentence, stepDurationReasons, stepDurationStandOuts } from "../src/path-reasons";
import { wholly } from "../src/slices";
import { mayCount, paceOf, paceWords, sameWords } from "../src/step-pace";
import type { Trace } from "../src/types";
import { weekTimeSlices } from "../src/week-times";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const pick = <T,>(values: readonly T[], at: number): T => values[Math.min(values.length - 1, Math.floor(at * values.length))];
const MINUTE = 60_000, HOUR = 60 * MINUTE, START = Date.UTC(2026, 0, 5, 8);
const minutes = (seconds: number) => `${Math.round(seconds / 60)} minutes`;

const STEPS = ["Received", "Picked", "Packed"], SOURCE = { kind: "column", key: "start_timestamp", dayFirst: false } as const;
/** Orders of which key accounts have three times the lines: 3 minutes a line to pick and 1 to pack; Tom takes `slower` times as long for each. */
const orders = (slower = 1): Trace[] => {
  const roll = dice(204), at = (time: number) => new Date(time).toISOString();
  return Array.from({ length: 1500 }, (_, index) => {
    const customer = pick(["Key account", "Retail", "Web"], roll()), lines = (customer === "Key account" ? 3 : 1) * (1 + Math.floor(8 * roll())), who = pick(["Tom", "Ilse", "Marek", "Joan"], roll());
    let time = START + index * HOUR;
    const step = (activity: number, resource: string, long: number) => { const start = time += HOUR * roll(); time += long * (0.7 + 0.6 * roll()) * MINUTE; return { activity, resource, timestamp: at(time), attributes: { start_timestamp: at(start), "org:resource": resource } }; };
    return { case_id: `S${index}`, attributes: { Customer: customer, Lines: String(lines) }, events: [step(0, "Desk", 5), step(1, who, 3 * lines * (who === "Tom" ? slower : 1)), step(2, "Nils", lines)] };
  }) as unknown as Trace[];
};

describe("a step's time by the piece", () => {
  it("tells what one of them takes, once for all steps, and not that key accounts' orders take longer", () => {
    const found = stepDurationStandOuts(orders(), STEPS, SOURCE);
    expect(found.map(({ reason }) => reason.name)).toEqual(["Lines"]);
    const [{ reason, too }] = found;
    expect(reason.pace!.each / 60).toBeGreaterThan(2.7);
    expect(reason.pace!.each / 60).toBeLessThan(3.3);
    expect(too!.map(({ step }) => step)).toEqual([2]);
    expect(plainText(paceSentence(found[0], STEPS, minutes))).toBe("“Picked” takes about 3 minutes for each of the Lines and “Packed” 1 minutes.");
  });
  it("finds who takes longer for each, by the times at the same number of lines", () => {
    const tom = stepDurationStandOuts(orders(1.6), STEPS, SOURCE).find(({ reason }) => reason.value === "Tom")!;
    expect(tom.step).toBe(1);
    expect(tom.reason.same!.of).toBe("Lines");
    expect(tom.reason.median / tom.reason.othersMedian).toBeGreaterThan(1.45);
    expect(tom.reason.median / tom.reason.othersMedian).toBeLessThan(1.75);
    expect(plainText(slowWorkSentence(tom, STEPS, minutes))).toMatch(/^“Picked” typically takes longer with Tom \(\d+ minutes\) than with the others who do it \(\d+ minutes\), at the same number of Lines \(\d+\)\.$/);
  });
  it("says so under Why? too, with the larger orders' times beside the smaller ones'", () => {
    const [first, ...others] = stepDurationReasons(orders(1.6), STEPS, 1, SOURCE);
    expect(first.pace).toBeDefined();
    expect(first.short).toMatch(/^Lines of \d+ or more$/);
    expect(first.median).toBeGreaterThan(first.othersMedian);
    expect(first.ids.length).toBe(first.times);
    expect(others.map(({ value }) => value)).toContain("Tom");
    expect(others.map(({ value }) => value)).not.toContain("Key account");
  });
  it("does not tell of large orders and key accounts together, whose orders are the large ones", () => {
    const traces = orders(), said = wholly(combinedCauseSlices(traces, wholly(logCasesSlices(traces, STEPS, null)), attributeBreakdowns(traces), logClock(traces), calendarSeconds)).filter(({ waits }) => waits?.from === null && waits.to !== null);
    expect(said.map((item) => plainText(causeSentence(item, STEPS, minutes)))).toEqual([]);
  });
  it("leaves alone what does not grow evenly: a step that takes long from a limit on, or whatever the number", () => {
    const roll = dice(7), sizes = Float64Array.from({ length: 600 }, () => 1 + Math.floor(20 * roll())), of = (time: (size: number) => number) => paceOf(sizes.map((size) => time(size) * (0.8 + 0.4 * roll())), [{ label: "Lines", sizes }]);
    expect(of((size) => 60 * size)).not.toBeNull();
    expect(of((size) => 600 + 60 * size)!.besides).toBeGreaterThan(400);
    expect(of(() => 600)).toBeNull();
    expect(of((size) => size > 16 ? 6000 : 300)).toBeNull();
    expect(of((size) => 6000 / size)).toBeNull();
  });
  it("knows what counts what there is to do by its name", () => {
    expect(["Quantity", "Anzahl Teile", "pages", "Lines", "Weight (kg)", "Nombre de pages", "Word count"].filter((label) => !mayCount(label))).toEqual([]);
    expect(["Amount (EUR)", "Age", "Priority", "Scrap", "Discount %", "Baujahr", "Attempts", "Rating"].filter(mayCount)).toEqual([]);
  });
  it("words it as the column does", () => {
    const say = (of: string, each: number, usual: number, besides = 0) => paceWords({ of, each, besides, usual }, minutes);
    expect(say("Anzahl Teile", 2520, 3)).toBe("42 minutes for each of the Teile");
    expect(say("Word count", 16, 1644)).toBe("267 minutes for every 1,000 words");
    expect(say("Nombre de pages", 21, 177)).toBe("35 minutes for every 100 pages");
    expect(say("Quantity", 12, 285)).toBe("20 minutes for every 100 pieces of the Quantity");
    expect(say("Weight (kg)", 6, 700)).toBe("10 minutes for every 100 kg");
    expect(say("pallets", 210, 12, 1200)).toBe("4 minutes for each of the pallets and 20 minutes besides");
    expect(sameWords({ of: "Weight (kg)", usual: 1300 })).toBe(", at the same Weight (1,300 kg)");
  });
});

describe("a step done again at another hour", () => {
  /** Orders picked in the course of the day; what is missing in a third of them (`again`) early the next morning, in no time; else all of them take longer after noon. */
  const picked = (again: boolean): Trace[] => {
    const roll = dice(31), at = (time: number) => new Date(time).toISOString();
    return Array.from({ length: 1200 }, (_, index) => {
      const begin = Date.UTC(2026, 0, 5) + Math.floor(index / 8) * 24 * HOUR + (8 + 9 * roll()) * HOUR, late = begin % (24 * HOUR) >= 13 * HOUR, next = begin - begin % (24 * HOUR) + 30 * HOUR + 40 * MINUTE * roll();
      const pickAt = (start: number, long: number) => ({ activity: 0, timestamp: at(start + long * (0.8 + 0.4 * roll()) * MINUTE), attributes: { start_timestamp: at(start) } });
      return { case_id: `O${index}`, attributes: {}, events: [pickAt(begin, again || !late ? 30 : 60), ...(again && index % 3 === 0 ? [pickAt(next, 8)] : []), { activity: 1, timestamp: at(next + 5 * HOUR), attributes: { start_timestamp: at(next + 4.9 * HOUR) } }] };
    }) as unknown as Trace[];
  };
  const workOf = (traces: Trace[]) => wholly(weekTimeSlices(wholly(logCasesSlices(traces, ["Pick", "Send"], null)), logClock(traces), calendarSeconds)).filter(({ kind }) => kind === "work");
  it("is not told to take longer at the hours it is done first", () => { expect(workOf(picked(true))).toEqual([]); });
  it("is told where the first times differ by the hour, too", () => { expect(workOf(picked(false))).toHaveLength(1); });
});

describe("an end that comes unless something else holds", () => {
  const worn: EndTogether = { by: "reason", other: "grade", words: "cases with reason “Worn”", among: "with grade “A”", without: "the others", end: 0, inside: { withIt: { cases: 200, held: 10 }, others: { cases: 200, held: 50 } }, outside: { withIt: { cases: 500, held: 15 }, others: { cases: 500, held: 40 } } };
  it("says first how often it comes", () => {
    expect(plainText(endTogetherSentence(worn, "Sent back"))).toBe("25% of the cases with reason “Worn” end with “Sent back”, unless they have grade “A” (5%). Among all other cases that makes little difference: 8% without it, 3% with it.");
  });
  it("tells what leads to it as before", () => {
    expect(plainText(endTogetherSentence({ ...worn, inside: { withIt: worn.inside.others, others: worn.inside.withIt } }, "Sent back"))).toBe("Of the cases with reason “Worn”, 25% of those with grade “A” end with “Sent back”, 5% of the others. Among all other cases it makes little difference: 3% and 8%.");
  });
});
