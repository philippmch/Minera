// Round LM-C206: a bill follows from the steps, Resources tells who is slower at the work itself and who gets the larger jobs, and counts are named in more languages.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, durationStandOuts } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { amountKind } from "../src/case-amounts";
import { withoutPrices } from "../src/case-counts";
import { saysBilled, saysOutcome } from "../src/case-columns";
import { plainText } from "../src/log-parts";
import { numberStandOutSlices } from "../src/numbers-by-value";
import { outcomeStandOutSlices } from "../src/outcomes";
import { logCasesSlices } from "../src/over-time";
import { largerJobsSentence, resourceWaitSlices, slowHandsSentences } from "../src/resource-waits";
import { wholly } from "../src/slices";
import { paceWords } from "../src/step-pace";
import { systemNamed } from "../src/system-work";
import type { Trace } from "../src/types";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const pick = <T,>(values: readonly T[], at: number): T => values[Math.min(values.length - 1, Math.floor(at * values.length))];
const MINUTE = 60_000, HOUR = 60 * MINUTE, START = Date.UTC(2026, 0, 5, 8);
const hours = (seconds: number) => `${Math.round(seconds / 360) / 10} hours`, minutes = (seconds: number) => `${Math.round(seconds / 60)} minutes`;
const iso = (time: number) => new Date(time).toISOString();

describe("what was billed", () => {
  it("is known by its name, and no cost, price or invoice that may be there from the start", () => {
    expect(["Bill", "Vet bill", "Amount billed", "Final cost", "Actual costs (EUR)", "bill_amount"].filter((label) => !saysBilled(label) || !saysOutcome(label))).toEqual([]);
    expect(["Cost", "Invoice amount", "Rechnungsbetrag", "Estimated cost", "Claim amount", "Bill to", "Bill no", "Billing country"].filter(saysBilled)).toEqual([]);
    expect(["Bill", "Vet bill", "Presupuesto", "Way bill", "Bill to"].map(amountKind)).toEqual([2, 2, 2, 0, 0]);
  });

  /** Visits, a third of them with surgery, which costs five times as much and takes three days longer. */
  const visits = (): Trace[] => {
    const roll = dice(206);
    return Array.from({ length: 1500 }, (_, index) => {
      const surgery = roll() < 0.3, bill = Math.round((60 + 80 * roll()) * (surgery ? 5 : 1)), begin = START + index * HOUR, seen = begin + HOUR, steps = surgery ? [0, 1, 2, 3] : [0, 1, 3];
      let time = seen;
      return { case_id: `V${index}`, attributes: { Bill: String(bill) }, events: steps.map((activity) => ({ activity, timestamp: iso(time += (activity === 3 ? surgery ? 90 : 20 : 1) * (0.8 + 0.4 * roll()) * HOUR), attributes: {} })) };
    }) as unknown as Trace[];
  };
  it("explains no step and no duration, and is told to be higher with the step", () => {
    const traces = visits(), names = ["Checked in", "Seen", "Surgery", "Discharged"], columns = attributeBreakdowns(traces);
    expect(wholly(outcomeStandOutSlices(traces, wholly(logCasesSlices(traces, names, null)), columns))).toEqual([]);
    expect(durationStandOuts(traces, columns, names)).toEqual([]);
    const [higher] = wholly(numberStandOutSlices(traces, columns, names));
    expect([higher.name, higher.label, higher.figure > 4 * higher.othersFigure]).toEqual(["Bill", "going through “Surgery”", true]);
  });
});

/** Panels mounted after a wait of a week: Kees gets the large roofs, Joost takes `slower` times as long for each panel. */
const roofs = (slower: number): Trace[] => {
  const roll = dice(61);
  return Array.from({ length: 1600 }, (_, index) => {
    const panels = 4 + Math.floor(24 * roll()), who = panels >= 20 ? "Kees" : pick(["Joost", "Bram", "Sanne"], roll()), asked = START + index * 3 * HOUR, begin = asked + (80 + 160 * roll()) * HOUR;
    return { case_id: `Z${index}`, attributes: { "Aantal panelen": String(panels) }, events: [
      { activity: 0, resource: "Website", timestamp: iso(asked), attributes: {} },
      { activity: 1, resource: who, timestamp: iso(begin), lifecycle: "start", attributes: {} },
      { activity: 1, resource: who, timestamp: iso(begin + panels * (who === "Joost" ? slower : 1) * 25 * (0.8 + 0.4 * roll()) * MINUTE), lifecycle: "complete", attributes: {} }] };
  }) as unknown as Trace[];
};
describe("Resources", () => {
  const people = ["Website", "Joost", "Bram", "Sanne", "Kees"], names = ["Aanvraag", "Installatie"];
  const read = (slower: number) => { const traces = roofs(slower), waits = wholly(resourceWaitSlices(wholly(logCasesSlices(traces, names, null)), calendarSeconds))!; return { slow: slowHandsSentences(waits.slow, people, names, hours).map(plainText), larger: (waits.larger ?? []).map((item) => plainText(largerJobsSentence(item, people, names, hours))) }; };
  it("names who is slower at the work, though the wait before it is far longer", () => {
    const { slow } = read(1.6);
    expect(slow).toHaveLength(1);
    expect(slow[0]).toMatch(/^“Installatie” takes longer with Joost \(typically [\d.]+ hours\) than with the others who do it \([\d.]+ hours\)\.$/);
  });
  it("says of whoever gets the larger jobs that they do, and calls nobody slow for it", () => {
    const { slow, larger } = read(1);
    expect(slow).toEqual([]);
    expect(larger).toHaveLength(1);
    expect(larger[0]).toMatch(/^“Installatie” takes longer with Kees \(typically [\d.]+ hours, the others [\d.]+ hours\), who gets the larger ones: Aantal panelen is typically 2\d, with the others 1\d\.$/);
  });
});

describe("names", () => {
  it("of what a column counts are read in more languages", () => {
    const said = (of: string) => paceWords({ of, each: 360, besides: 0, usual: 18 } as never, minutes);
    expect(["Liczba palet", "Nº de cajas", "Número de bultos", "Antal kolli"].map(said)).toEqual(["palet", "cajas", "bultos", "kolli"].map((things) => `6 minutes for each of the ${things}`));
  });
  it("of the queue that merges by itself are a system's", () => { expect(["merge-queue", "Merge Queue", "dependabot", "Billing queue"].map(systemNamed)).toEqual([true, true, true, false]); });
});

describe("an amount that goes with the count the times are held to", () => {
  const roll = dice(42), traces = Array.from({ length: 400 }, (_, index) => { const pallets = 2 + Math.floor(30 * roll()); return { case_id: `L${index}`, attributes: { Pallets: String(pallets), "Goods value": String(Math.round(pallets * (2500 + 2500 * roll()))), "Freight cost": String(Math.round(100 + 900 * roll())) }, events: [] }; }) as unknown as Trace[];
  const found = ["Goods value", "Freight cost"].map((key) => ({ key, level: "case" as const, median: 28, othersMedian: 24 }));
  it("is told of no more, one of its own is", () => {
    expect(withoutPrices(traces, found, null, () => "", { key: "Pallets", level: "case" }).map(({ key }) => key)).toEqual(["Freight cost"]);
    expect(withoutPrices(traces, found, null, () => "")).toHaveLength(2);
  });
});
