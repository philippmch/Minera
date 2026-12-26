// Round LM-C202: scrap, defects, returns and energy by how much was made, ordered or sent.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { FILTER_NAMES } from "../src/case-groups";
import { RUNNING } from "../src/case-target";
import { casesOfLogSlices } from "../src/flat-cases";
import { compareSlices, comparisonSentences } from "../src/compare";
import { chosenAmount } from "../src/case-amounts";
import { caseColumnSlices, NO_VALUE } from "../src/case-columns";
import { amountPerQuantity, numberLine, numberRow, numberSentence, numberStandOutSlices, numberStandOutTable } from "../src/numbers-by-value";
import { byQuantity, partOf, perName, saysQuantity } from "../src/per-quantity";
import { plainText } from "../src/log-parts";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";
import { unitOf } from "../src/unit-words";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const pick = <T,>(values: readonly T[], at: number): T => values[Math.min(values.length - 1, Math.floor(at * values.length))];

interface Made { attributes: Record<string, string>; steps: readonly string[] }
function logOf(cases: readonly Made[]) {
  const names = [...new Set(cases.flatMap(({ steps }) => steps))];
  const traces = cases.map(({ attributes, steps }, index) => ({ case_id: `C${index}`, attributes, events: steps.map((name, at) => ({ activity: names.indexOf(name), resource: null, timestamp: new Date(Date.UTC(2026, 0, 5, 8) + (index + at) * 3_600_000).toISOString(), attributes: {} })) }) as unknown as Trace);
  return { names, traces };
}
const found = (cases: readonly Made[]) => { const { names, traces } = logOf(cases); return wholly(numberStandOutSlices(traces, attributeBreakdowns(traces), names)); };
const lines = (cases: readonly Made[]) => found(cases).map((item) => plainText(numberSentence(item)));

/** Lots of two lines and three pastes: line L2 makes the large lots, paste “K” leaves three times the defects a board. */
const lots = (kester = 3): Made[] => {
  const roll = dice(202);
  return Array.from({ length: 900 }, () => {
    const line = pick(["L1", "L2"], roll()), paste = pick(["A", "I", "K"], roll()), boards = pick([200, 400, 600], roll()) * (line === "L2" ? 5 : 1), share = 0.02 * (0.7 + 0.6 * roll()) * (paste === "K" ? kester : 1), defects = Math.round(boards * share);
    return { attributes: { Line: line, Paste: paste, "Quantity": String(boards), "Defects": String(defects), "Energy (kWh)": (boards * 0.03 * (0.9 + 0.2 * roll()) * (line === "L1" ? 1.6 : 1)).toFixed(1) }, steps: ["Print", "Place", "Test"] };
  });
};

describe("what goes wrong by the quantity", () => {
  it("tells of the defects a board, not of the line with the large lots", () => {
    const said = lines(lots());
    expect(said).toContainEqual(expect.stringMatching(/^Cases with Paste “K” have higher Defects: typically (?:5\.\d|6|6\.[0-3])% of the Quantity, the others (?:1\.\d|2)%\.$/u));
    expect(said.filter((line) => line.includes("Defects") && line.includes("Line"))).toEqual([]);
  });
  it("tells what has a unit of its own for so many of them", () => {
    expect(lines(lots())).toContainEqual(expect.stringMatching(/^Cases with Line “L1” have a higher Energy: typically 4\.\d kWh per 100 of Quantity, the others (?:2\.\d|3) kWh\.$/u));
  });
  it("says it alike in the list, the sheet and beside the rest", () => {
    const all = found(lots()), item = all.find(({ name }) => name === "Defects")!;
    expect(plainText(numberLine(item))).toMatch(/^Paste “K”: higher Defects, typically \d\.?\d?% of the Quantity \(\d+ cases\), the others/u);
    expect([...numberStandOutTable(all).rows].map(([name]) => name)).toEqual(expect.arrayContaining(["Defects, % of Quantity", "Energy (kWh) per 100 of Quantity"]));
    const cases = lots(), { names, traces } = logOf(cases);
    const compared = wholly(compareSlices(wholly(casesOfLogSlices(traces, names)), Uint8Array.from(cases, ({ attributes }) => attributes.Paste === "K" ? 1 : 2), calendarSeconds))!;
    const said = comparisonSentences(compared, FILTER_NAMES, { duration: String, share: String, keptBy: ["Paste “K”"] }).map(plainText);
    expect(said).toContainEqual(expect.stringMatching(/^They have higher Defects: typically \d\.?\d?% of the Quantity, the cases the filters leave out \d\.?\d?%\.$/u));
    expect(numberRow(compared.numbers!.find(({ name }) => name === "Defects")!)[0]).toBe("Defects as a share of the Quantity");
  });
  it("leaves a number that does not grow with the quantity as it is", () => {
    const roll = dice(7), cases = Array.from({ length: 600 }, (): Made => { const line = pick(["L1", "L2"], roll()); return { attributes: { Line: line, Quantity: String(100 + Math.round(900 * roll())), "Scrap (kg)": ((10 + 20 * roll()) * (line === "L2" ? 2 : 1)).toFixed(1) }, steps: ["Cut", "Pack"] }; });
    expect(lines(cases)).toContainEqual(expect.stringMatching(/^Cases with Line “L2” have higher Scrap: typically \d+(?:\.\d+)? kg, the others \d+(?:\.\d+)? kg\.$/u));
  });
  it("reads an empty cell of a count that is never 0 as none", () => {
    const roll = dice(31), cases = Array.from({ length: 1500 }, (): Made => {
      const category = pick(["Shoes", "Shirts", "Coats"], roll()), items = 1 + Math.floor(5 * roll());
      let returned = 0;
      for (let at = 0; at < items; at++) if (roll() < (category === "Shoes" ? 0.5 : 0.2)) returned++;
      return { attributes: { category, items: String(items), ...(returned ? { items_returned: String(returned) } : {}) }, steps: returned ? ["Shipped", "Returned"] : ["Shipped"] };
    });
    expect(lines(cases)).toContainEqual(expect.stringMatching(/^Cases with category “Shoes” have higher items returned: on average (?:4[5-9]|5[0-5])% of the items, the others (?:1[7-9]|2[0-3])%\.$/u));
    // Every order with a step "Returned" has something returned: that is what the step is.
    expect(lines(cases).join("\n")).not.toContain("going through");
  });
});

describe("which column is the quantity", () => {
  it("knows a part by the name of the whole", () => {
    expect(partOf("Damaged pallets", "Pallets")).toBe(true);
    expect(partOf("items_returned", "items")).toBe(true);
    expect(partOf("Pallets", "Damaged pallets")).toBe(false);
    expect(partOf("Order value", "Weight")).toBe(false);
  });
  it("takes no hours and no percentage for one", () => {
    for (const label of ["Quantity", "Menge (kg)", "Batch size kg", "Losgröße", "pieces"]) expect(saysQuantity(label), label).toBe(true);
    for (const label of ["Hours", "Effort", "Discount %", "Machine"]) expect(saysQuantity(label), label).toBe(false);
  });
  it("needs both numbers in the cases, and no yes or no", () => {
    const roll = dice(5), sizes = Float64Array.from({ length: 200 }, () => 100 + Math.round(900 * roll())), scrap = sizes.map((size) => Math.round(size * 0.03 * (0.8 + 0.4 * roll())));
    expect(byQuantity("Scrap", scrap, [{ label: "Quantity", values: sizes }])?.per).toEqual({ of: "Quantity", scale: 100, share: true });
    expect(byQuantity("Scrap", scrap, [{ label: "Quantity", values: sizes.map((size, at) => at % 2 ? NaN : size) }])).toBeNull();
    expect(byQuantity("Rejected", sizes.map((size) => Number(size > 500)), [{ label: "Quantity", values: sizes }])).toBeNull();
    expect(byQuantity("Scrap", scrap.map(() => 0), [{ label: "Quantity", values: sizes }])).toBeNull();
    // Kilograms of so many pieces are no share of them.
    expect(byQuantity("Scrap (kg)", scrap, [{ label: "Quantity (pcs)", values: sizes }])?.per).toMatchObject({ share: false });
  });
  it("names the unit", () => {
    expect(unitOf("Batch size (kg)")).toBe("kg");
    expect(unitOf("Quantity")).toBeUndefined();
    expect(perName("Energy", { of: "Menge (kg)", scale: 100, share: false })).toBe("Energy per 100 kg");
  });
});

describe("what else reads right", () => {
  it("says the scrap of the whole log as a share where it is added up", () => {
    const { names, traces } = logOf(lots(1)), { amounts } = wholly(casesOfLogSlices(traces, names));
    const by = (id: string) => amountPerQuantity(amounts, chosenAmount(amounts, [{ ids: [id], how: "last" }])!);
    expect(by("case:Defects")).toMatch(/^(?:1\.9|2|2\.1)% of the Quantity$/u);
    expect(by("case:Energy (kWh)")).toMatch(/^3\.\d kWh per 100 of Quantity$/u);
    expect(by("case:Quantity")).toBeNull();
  });
  it("reads a value given on the way of every case that has it, not of the unfinished ones alone", () => {
    const step = (activity: number, attributes: Record<string, string> = {}) => ({ activity, resource: null, timestamp: new Date(Date.UTC(2026, 0, 5, activity)).toISOString(), attributes });
    // Delivered with a grade; invoiced without, but for the ones still on their way.
    const traces = Array.from({ length: 40 }, (_, index) => ({ case_id: `C${index}`, attributes: {}, events: [step(0), step(1, { Grade: index % 4 ? "A" : "B" }), ...(index < 36 ? [step(2)] : [])] })) as unknown as Trace[];
    const { of, values, tells, late } = wholly(caseColumnSlices(traces)).get("event:Grade")!;
    expect([...of].filter((place) => values[place] === "B")).toHaveLength(10);
    expect([...of]).not.toContain(NO_VALUE);
    // Round LM-C215: it did not come with the end of the cases, though the few under way have it in their last row.
    expect({ tells, late }).toEqual({ tells: true, late: undefined });
    // One that changes from step to step describes the steps.
    const moving = traces.map(({ events, ...trace }, index) => ({ ...trace, events: index < 36 ? [step(0), step(1, { Grade: "A" }), step(2, { Grade: "B" }), step(3)] : events })) as unknown as Trace[];
    expect(wholly(caseColumnSlices(moving)).get("event:Grade")?.tells ?? false).toBe(false);
  });
  it("does not hold a step that all finished cases take against those still under way", () => {
    const roll = dice(11), cases = Array.from({ length: 1000 }, (_, index): Made => ({ attributes: { Quantity: "100", "Scrap (kg)": ((index < 900 ? 10 : 16) * (0.3 + 1.4 * roll())).toFixed(1) }, steps: index < 900 ? ["Made", "Invoiced"] : ["Made"] }));
    const { names, traces } = logOf(cases), entries = attributeBreakdowns(traces);
    const said = (running?: Int8Array) => wholly(numberStandOutSlices(traces, entries, names, running && function* () { return running; })).map(({ label }) => label);
    expect(said()).toEqual(["going through “Invoiced”"]);
    expect(said(Int8Array.from(cases, (_, index) => index < 900 ? 0 : RUNNING))).toEqual([]);
  });
});
