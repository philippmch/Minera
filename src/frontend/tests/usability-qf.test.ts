// Round QF: a slow machine is told once, of all its steps together, in "In short", the report, Cases by attribute and the workbooks.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { comparisonTables, type Comparison } from "../src/compare";
import { overviewTables, type GroupOverview } from "../src/group-overview";
import { ownValueSlices } from "../src/log-findings";
import { ownStandOutSentence, ownStandOutTable } from "../src/own-standouts";
import { ownStepsSentence, type OwnSteps } from "../src/own-steps";
import { wholly } from "../src/slices";
import { longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

const dealer = (seed: number) => () => { seed += 0x6D2B79F5; let t = Math.imul(seed ^ seed >>> 15, seed | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const DAY = 86_400_000, B = Date.UTC(2024, 0, 1), NAMES = ["Received", "Checked", "Picked", "Shipped", "Closed"], WAIT = [1, 6, 2, 12, 4], SEEDS = [1, 2, 3, 4, 5, 6];
interface Made { cases?: number; machines?: number; steps?: number; /** Waits after a step with M1 are so many times as long. */ after?: number; /** Those of region R1 are, whose cases have machines of their own. */ region?: number; /** The shelf of a machine, a column of its own. */ shelf?: boolean }
const made = (seed: number, { cases = 1500, machines = 8, steps = 5, after = 1, region = 0, shelf = false }: Made = {}) => {
  const next = dealer(seed * 7919);
  return Array.from({ length: cases }, (_, index) => {
    const events: { activity: number; timestamp: string; resource: string; attributes: Record<string, string> }[] = [], where = region ? `R${Math.floor(next() * 6)}` : "";
    let time = B + next() * 365 * DAY, before = "";
    for (let step = 0; step < steps; step++) {
      const machine = where === "R1" ? `S${Math.floor(next() * 3)}` : `M${Math.floor(next() * machines)}`;
      if (step) time += -Math.log(1 - next()) * WAIT[step % 5] * DAY * (before === "M1" ? after : 1) * (where === "R1" ? region : 1);
      events.push({ activity: step % 5, timestamp: new Date(time).toISOString(), resource: `Ana ${machine}`, attributes: { Machine: machine, ...(shelf ? { Shelf: `${machine}-${Math.floor(next() * 3)}` } : {}), ...(where ? { Region: where } : {}) } });
      before = machine;
    }
    return { case_id: `c${index}`, attributes: {}, events };
  }) as unknown as Trace[];
};
const found = (traces: Trace[]) => wholly(ownValueSlices({ traces, activities: NAMES, breakdowns: attributeBreakdowns(traces) }));
const words = (line: readonly (string | { b: string })[] | null) => line?.map((run) => typeof run === "string" ? run : run.b).join("") ?? null;

describe("round QF: the value at whose steps it takes longer", () => {
  it("is found whichever steps they are, and is the only one", () => {
    for (const seed of SEEDS) {
      const items = found(made(seed, { after: 2.5 }));
      expect(items.map(({ label }) => label), String(seed)).toEqual(["Machine “M1”"]);
      expect(words(ownStandOutSentence(items[0], false, NAMES, longDuration))).toMatch(/^After a step with Machine “M1” the next one is done [\d.]+ days later on average, after the same steps with others [\d.]+ days later\./);
    }
  });
  it("is found though every case comes to it", () => {
    // Three machines and twelve steps: hardly a case without M1, so that there are no other cases to hold it against.
    for (const seed of SEEDS) expect(found(made(seed, { cases: 800, machines: 3, steps: 12, after: 2 })).map(({ value }) => value), String(seed)).toEqual(["M1"]);
  });
  it("is none where nothing differs, and not a machine that only a slow region has", () => {
    for (const seed of SEEDS) {
      expect(found(made(seed)), String(seed)).toEqual([]);
      expect(found(made(seed, { cases: 4000, region: 2.5 })), String(seed)).toEqual([]);
    }
  });
  it("is told once, not of each of its shelves too", () => {
    expect(found(made(2, { cases: 6000, after: 3, shelf: true })).map(({ label }) => label)).toEqual(["Machine “M1”"]);
  });
});

describe("round QF: its words and sheets", () => {
  const own: OwnSteps = { way: "work", times: 40, mean: 450, others: 200, at: { from: null, to: 2, mean: 460, others: 190, all: true } };
  it("names the one step nearly all of it lies at, and no more", () => {
    expect(words(ownStepsSentence(own, "cases with Aisle “G07”", null, true, NAMES, longDuration))).toBe("“Picked” with Aisle “G07” takes 7.7 minutes on average, with others 3.2 minutes.");
    expect(words(ownStepsSentence({ ...own, way: "after", at: { from: 1, to: 2, mean: 9 * 86400, others: 3 * 86400, all: true } }, "cases “Kaya” worked on", null, false, NAMES, longDuration))).toBe("From “Checked” by “Kaya” to “Picked” it takes 9 days on average, by others 3 days.");
    expect(words(ownStepsSentence({ ...own, way: "before", at: { from: 1, to: 1, mean: 9 * 86400, others: 3 * 86400, all: true } }, "cases with Aisle “G07”", null, false, NAMES, longDuration))).toBe("From “Checked” to doing it again with Aisle “G07” it takes 9 days on average, with others 3 days.");
  });
  it("has a sheet in the workbooks of the report and of Compare", () => {
    const row = { label: "M1", value: "M1", cases: 4, events: 40, median: null, mean: null }, table = ownStandOutTable([{ key: "Machine", level: "event", label: "Machine “M1”", value: "M1", row, found: own }], NAMES);
    expect(table.name).toBe("At their own steps");
    expect([...table.rows]).toEqual([["Machine", "M1", "the step itself", 40, 0.125, 200 / 3600, "(the step itself)", "Picked", 460 / 3600, 190 / 3600]]);
    expect(table.columns).toHaveLength(10);
    const figures = { cases: 1, steps: 1, median: 1, mean: 1, p90: 1, max: 1, repeating: 0, paths: 1 };
    const compared = { groups: [figures, figures], names: NAMES, ends: { running: [0, 0], steps: [] }, targets: [], times: [], kinds: [], hands: [], rules: [], steps: [], paths: [], numbers: [], next: [], ownSteps: own } as unknown as Comparison;
    const sheets = comparisonTables(compared, [{ short: "M1", words: "cases with Machine “M1”" }, { short: "The others", words: "the other cases" }], true), sheet = sheets.find(({ name }) => name === "At their own steps")!;
    expect([...sheet.rows][0].slice(0, 4)).toEqual(["M1", "the step itself", 40, 0.125]);
    expect(sheet.columns[3].header).toBe("Average (working hours)");
    const overview = { names: NAMES, times: [], rows: [], targets: [], ends: [], rules: [], all: { cases: 1, median: 1, mean: 1, p90: 1, running: 0, targets: [] }, ownSteps: [{ name: { short: "M1", words: "" }, found: own }] } as unknown as GroupOverview;
    expect([...overviewTables(overview, "Machine").find(({ name }) => name === "At their own steps")!.rows][0].slice(0, 2)).toEqual(["M1", "the step itself"]);
  });
});
