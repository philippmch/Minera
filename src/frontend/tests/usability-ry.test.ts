// Round RY: what a step was done with, and by whom, is looked for at every step and not only at the four busiest or the last five; and paths that look alike say how each differs.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { causeSentence, combinedCauseSlices } from "../src/combined-causes";
import { VariantList } from "../src/components/VariantList";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { pathDifference, pathPieces } from "../src/path-difference";
import { reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { variantTable } from "../src/stat-tables";
import { longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

const MINUTE = 60_000;
const randomly = (seed: number) => () => { let t = seed += 0x6D2B79F5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };

interface Unit { product: string; machine: string; who: string; at: number; }
/** A line of `STATIONS`, each with machines and people of its own; `repairs` says how often a unit goes to "Repair" right after a station, `slower` how many times as long a station takes. */
const STATIONS = 10, STEPS = [...Array.from({ length: STATIONS }, (_, at) => `Station ${at + 1}`), "Repair"];
function line(units: number, repairs: (unit: Unit) => number, { machines = 4, slower = () => 1, seed = 3 }: { machines?: number; slower?: (unit: Unit) => number; seed?: number } = {}): Trace[] {
  const next = randomly(seed), pick = (count: number) => Math.floor(next() * count) + 1;
  return Array.from({ length: units }, (_, index) => {
    let time = Date.UTC(2026, 0, 5) + index * 11 * MINUTE;
    const product = ["Basic", "Basic", "Plus", "Pro"][pick(4) - 1], events: object[] = [];
    const add = (activity: number, minutes: number, resource: string, Machine: string) => { const began = time; time += minutes * MINUTE; events.push({ activity, timestamp: new Date(time).toISOString(), resource, attributes: { Machine, start_timestamp: new Date(began).toISOString() } }); time += -Math.log(1 - next()) * 20 * MINUTE; };
    for (let at = 0; at < STATIONS; at++) {
      const unit = { product, machine: `M${at + 1}-${pick(machines)}`, who: `P${at + 1}-${pick(4)}`, at: at + 1 };
      add(at, (4 + 2 * next()) * slower(unit), unit.who, unit.machine);
      if (next() < repairs(unit)) add(STATIONS, 10 + 5 * next(), "R1", "R");
    }
    return { case_id: `U${index}`, attributes: { Product: product }, events };
  }) as unknown as Trace[];
}
const said = (traces: Trace[]) => wholly(combinedCauseSlices(traces, wholly(logCasesSlices(traces, STEPS)), attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds)).map((item) => plainText(causeSentence(item, STEPS, longDuration)));

describe("round RY: every step is looked at", () => {
  it("names the one machine behind the repairs at any station", () => {
    for (const at of [2, 6, 9]) {
      const lines = said(line(2_000, (unit) => unit.machine === `M${at}-3` ? 0.16 : unit.at === at ? 0.02 : 0));
      expect(lines.filter((text) => text.startsWith(`1`) && text.includes(`with Machine “M${at}-3” on “Station ${at}” go through “Repair”`)), `station ${at}: ${lines.join(" ")}`).toHaveLength(1);
    }
  });
  it("names the machine and the product that only together lead to a repair", () => {
    const lines = said(line(4_000, ({ product, machine, at }) => product === "Pro" && machine === "M8-2" ? 0.25 : at === 8 ? 0.02 : 0));
    expect(lines.filter((text) => text.includes("Product “Pro” and Machine “M8-2” on “Station 8” go through “Repair”"))).toHaveLength(1);
  });
  it("names who does an early step of a product, where ten steps are done by people of their own", () => {
    const lines = said(line(4_000, ({ product, who, at }) => product === "Pro" && who === "P2-1" ? 0.25 : at === 2 ? 0.02 : 0));
    expect(lines.filter((text) => text.includes("Product “Pro” where P2-1 does “Station 2” go through “Repair”"))).toHaveLength(1);
  });
  it("looks at a plant of more than sixty machines too", () => {
    const lines = said(line(4_000, ({ machine, at }) => machine === "M7-5" ? 0.2 : at === 7 ? 0.02 : 0, { machines: 8 }));
    expect(lines.filter((text) => text.includes("with Machine “M7-5” on “Station 7” go through “Repair”"))).toHaveLength(1);
  });
  it("names the machine on which one product takes longer, at a late station", () => {
    const lines = said(line(3_000, () => 0, { slower: ({ product, machine }) => product === "Pro" && machine === "M9-1" ? 2.5 : 1 }));
    expect(lines.filter((text) => text.includes("“Station 9” typically takes") && text.includes("Pro") && text.includes("M9-1"))).toHaveLength(1);
  });
  it("looks for what comes of it where every machine has its own pace, too", () => {
    const lines = said(line(4_000, ({ product, machine, at }) => product === "Pro" && machine === "M9-3" ? 0.2 : at === 9 ? 0.02 : 0, { slower: ({ machine }) => machine.startsWith("M9") ? 1 : 1 + Number(machine.split("-")[1]) }));
    expect(lines.filter((text) => text.includes("Machine “M9-3” on “Station 9” go through “Repair”"))).toHaveLength(1);
  });
  it("is not kept from it by steps that only tell what came before them", () => {
    // Whatever was repaired goes on over the machines numbered 1.
    const units = line(4_000, ({ product, machine, at }) => product === "Pro" && machine === "M3-2" ? 0.2 : at === 3 ? 0.03 : 0);
    for (const { events } of units as unknown as { events: { activity: number; attributes: { Machine: string } }[] }[]) { const repaired = events.findIndex(({ activity }) => activity === STATIONS); if (repaired > 0) for (const event of events.slice(repaired + 1)) event.attributes.Machine = `M${event.activity + 1}-1`; }
    expect(said(units).filter((text) => text.includes("Machine “M3-2” on “Station 3” go through “Repair”"))).toHaveLength(1);
  });
  it("is not kept from it by steps that are all done on the same machine", () => {
    // Stations 1 to 7 are one cell, whose third one has more repairs, whatever the product.
    const units = line(6_000, ({ product, machine, at }) => product === "Pro" && machine === "M9-2" ? 0.2 : at === 9 ? 0.02 : 0), next = randomly(9);
    for (const { events } of units as unknown as { events: { activity: number; attributes: { Machine: string } }[] }[]) { const cell = Math.floor(next() * 4) + 1; for (const event of events) if (event.activity < 7) event.attributes.Machine = `Cell ${cell}`; if (cell === 3 && next() < 0.1) events.splice(7, 0, { ...events[6], activity: STATIONS, attributes: { Machine: "R" } }); }
    expect(said(units).filter((text) => text.includes("Product “Pro” and Machine “M9-2” on “Station 9” go through “Repair”"))).toHaveLength(1);
  });
  it("looks at the steps that tell the most of several columns", () => {
    const units = line(4_000, ({ product, who, at }) => product === "Pro" && who === "P9-2" ? 0.25 : at === 9 ? 0.02 : 0), next = randomly(5);
    // Who does a station is told by the tool they use here, and nobody is named.
    for (const { events } of units as unknown as { events: { activity: number; resource?: string; attributes: Record<string, string> }[] }[]) for (const event of events) { for (const other of ["Fixture", "Jig", "Tray"]) event.attributes[other] = `${other[0]}${event.activity}-${Math.floor(next() * 3)}`; event.attributes.Tool = event.resource!.replace("P", "T"); delete event.resource; }
    expect(said(units).filter((text) => text.includes("Product “Pro” and Tool “T9-2” on “Station 9” go through “Repair”"))).toHaveLength(1);
  });
  it("tells of the slow machine beside many that cause repairs", () => {
    const lines = said(line(4_000, ({ machine, at }) => at <= 5 && machine.endsWith("-1") ? 0.12 : 0, { slower: ({ product, machine }) => product === "Pro" && machine === "M9-3" ? 8 : 1 }));
    expect(lines.filter((text) => text.includes("Product “Pro” and Machine “M9-3” on “Station 9”"))).toHaveLength(1);
  });
  it("names the later one of two steps the same people do", () => {
    const units = line(5_000, ({ product, who, at }) => product === "Pro" && who === "P3-1" ? 0.25 : at === 3 ? 0.02 : 0);
    // Now and then somebody else steps in for the later one, so that the earlier one says a little more.
    for (const [index, { events }] of (units as unknown as { events: { resource: string }[] }[]).entries()) { events[1].resource = events[2].resource; if (index % 40 === 0) events[2].resource = "P3-4"; }
    const lines = said(units).filter((text) => text.includes("P3-1"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("Product “Pro” where P3-1 does “Station 3” go through “Repair”");
  });
  it("says nothing of a line on which nothing has to do with anything", () => {
    for (const seed of [1, 2, 3, 4]) expect(said(line(2_500, () => 0.02, { seed, machines: 2 + 2 * seed }))).toEqual([]);
  });
});

/** Paths written as letters, each a step, the most common first; how each differs. */
const told = (paths: readonly string[], counts?: readonly number[]) => {
  const names = [...new Set(paths.join(""))], list = paths.map((path, at) => ({ activities: [...path].map((step) => names.indexOf(step)), count: counts?.[at] ?? 50 - at }));
  return list.map((_, at) => pathDifference(list, at, (step) => names[step], (place) => String(place + 1)));
};
const differs = (...paths: string[]) => told(paths).at(-1)?.words ?? null;

describe("round RY: how a path differs from the most common one", () => {
  it("says what is done in addition, left out, and done elsewhere", () => {
    expect(told(["ABCDEFGH"])).toEqual([null]);
    expect(differs("ABCDEFGH", "ABCDXEFGH")).toBe("As 1, but with “X” after “D”");
    expect(differs("ABCDEFGH", "XABCDEFGH")).toBe("As 1, but with “X” at the start");
    expect(differs("ABCDEFGH", "ABCDEFGHX")).toBe("As 1, but with “X” at the end");
    expect(differs("ABCDEFGH", "ABCEFGH")).toBe("As 1, but without “D”");
    expect(differs("ABCDEFGHIJ", "ABCHIJ")).toBe("As 1, but without the 4 steps from “D” to “G”");
    expect(differs("ABCDEFGH", "ABCXFGH")).toBe("As 1, but with “X” in place of “D” and “E”");
    expect(differs("ABCDEFGH", "ABDECFGH")).toBe("As 1, but with “C” only after “E”");
    expect(differs("ABCDEFGH", "ABFCDEGH")).toBe("As 1, but with “F” already after “B”");
    expect(differs("ABCDEFGH", "HABCDEFG")).toBe("As 1, but with “H” first");
    expect(differs("ABCDEFGH", "ABXCDFGH")).toBe("As 1, but with “X” after “B” and without “E”");
  });
  it("says where a path stops or ends otherwise", () => {
    expect(differs("ABCDEFGHIJ", "ABCDEF")).toBe("As 1, but only up to “F”");
    expect(differs("ABCDEFGHIJ", "ABCDEFX")).toBe("As 1 up to “F”, then “X”");
    expect(differs("ABCDEFGHIJ", "ABDEFGX")).toBe("As 1, but without “C” and with only “X” after “G”");
  });
  it("says a step done again as the second one, and rounds once", () => {
    // Out for delivery, not delivered, out again: also where the path before it differs.
    expect(differs("ABCDEFG", "ABCDEXEFG")).toBe("As 1, but with “X” → “E” after “E”");
    expect(differs("ABCDEFG", "ABDEXEFG")).toBe("As 1, but without “C” and with “X” → “E” after “E”");
    expect(differs("ABCDEFG", "ABCDEXEXEFG")).toBe("As 1, but with “X” → “E” 2 times after “E”");
    expect(differs("ABCDEFG", "ABCDCDEFG")).toBe("As 1, but with “C” → “D” again after “D”");
    expect(differs("ABCDEFG", "ABCDCDCDEFG")).toBe("As 1, but with “C” → “D” 2 more times after “D”");
    expect(differs("ABCDEFG", "ABCDDDEFG")).toBe("As 1, but with “D” 3 times in a row");
    expect(differs("ABCCDEFG", "ABCCCCDEFG")).toBe("As 1, but with “C” 4 times in a row");
    expect(differs("ABCDEFG", "ABCDEFGA")).toBe("As 1, but with “A” again at the end");
    expect(differs("ABCDEFGHIJ", "ABCDEPQRSTUFGHIJ")).toBe("As 1, but with “P” → “Q” → 3 more steps → “U” after “E”");
    expect(differs("ABCDEFG", "ABCCDEFG", "ABCCDCEFG")).toBe("As 1, but with “C” 2 times in a row and with “C” again after “D”");
  });
  it("marks the steps that are others", () => {
    expect([...told(["ABCDEFG", "ABXCDEFYG"])[1]!.marks]).toEqual([0, 0, 1, 0, 0, 0, 0, 1, 0]);
  });
  it("holds a path against another common one where the first says too much, and says nothing where none is near", () => {
    expect(told(["ABCDEFGH", "AQRSTUVH", "AQRSTUVWH"]).map((one) => one?.words ?? null)).toEqual([null, null, "As 2, but with “W” after “V”"]);
    // Of two as near the more common one, and only where little sets it apart from that.
    expect(told(["ABCDEFGH", "AQRSTUVH", "AQRSTUWH", "AQRSTUH"]).at(-1)?.words).toBe("As 2, but without “V”");
    expect(told(["ABCDEFGHIJKL", "MNOPQRSTUVWX", "MNOaPQRSTbUVWcX"]).at(-1)).toBeNull();
    expect(differs("ABCDEFGHIJKL", "XBYDZFGHIJKW")).toBeNull();
    expect(pathPieces(Array.from({ length: 600 }, (_, at) => at), Array.from({ length: 600 }, (_, at) => 600 - at))).toBeNull();
    expect(differs("ABCDEFGH", "ABC")).toBeNull();
    // Five of six steps would be named: the path itself is read sooner.
    expect(differs("ABCDEF", "AEBFCD")).toBeNull();
    // Paths of one case each have no common one among them.
    expect(told(["ABCDEFGH", "ABCDXEFGH"], [1, 1])[1]).toBeNull();
  });

  const NAMES = Array.from({ length: 15 }, (_, at) => `Step ${at + 1}`).concat("Rework"), usual = NAMES.slice(0, 15).map((_, at) => at);
  const paths = [usual, [...usual.slice(0, 9), 15, 8, ...usual.slice(9)], usual.slice(0, 7)];
  const traces = Array.from({ length: 60 }, (_, index) => ({ case_id: `C${index}`, attributes: {}, events: paths[index < 40 ? 0 : index < 55 ? 1 : 2].map((activity, at) => ({ activity, timestamp: new Date(Date.UTC(2026, 0, 5 + index) + at * 60 * MINUTE).toISOString(), attributes: {} })) })) as unknown as Trace[];
  const data = { dataset: "log", performance: { edges: [] }, activities: NAMES.map((name) => ({ name, count: 1, start_count: 0, end_count: 0 })), edges: [], trace_count: 60, event_count: 60, variants: paths.map((activities, at) => ({ activities, count: [40, 15, 5][at] })) } as unknown as MineraExport;
  const again = "but with “Rework” → “Step 9” after “Step 9”";
  it("stands beside the map, with its steps marked", () => {
    const html = renderToStaticMarkup(createElement(VariantList, { data, selected: null, onSelect: () => {} }));
    expect([...html.matchAll(/class="variant-difference">([^<]*)</g)].map(([, words]) => words)).toEqual([`As 01, ${again}`, "As 01, but only up to “Step 7”"]);
    expect([...html.matchAll(/class="variant-step apart"[^>]*>([^<]*)</g)].map(([, name]) => name)).toEqual(["Rework", "Step 9"]);
  });
  it("stands in the workbook, and in the report where the middle of a path is left out", () => {
    const table = variantTable(data), at = table.columns.findIndex(({ header }) => header === "How it differs");
    expect([...table.rows].map((row) => row[at])).toEqual([null, `As 1, ${again}`, "As 1, but only up to “Step 7”"]);
    const section = JSON.stringify(reportSections(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null }))).find(({ id }) => id === "variants"));
    expect(section).toContain(`"2","As 1, ${again}"`);
    expect(section).toContain(`"3","Step 1 → Step 2 → Step 3 → Step 4 → Step 5 → Step 6 → Step 7"`);
  });
  it("adds no empty column to the workbook of a log of short paths", () => {
    expect(variantTable({ ...data, variants: [{ activities: [0, 1], count: 40 }, { activities: [0, 2, 1], count: 20 }] } as MineraExport).columns.map(({ header }) => header)).not.toContain("How it differs");
  });
});
