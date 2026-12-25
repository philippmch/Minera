// Round LM-C184: the case, the step and who did it in tables of trades nobody named the columns of, small counts as ranges, two values that go one way in one line.
import { describe, expect, it } from "vitest";
import { countsUp } from "../src/attribute-breakdown";
import { causeParts, causeSentence, saysPartOf, type CombinedCause } from "../src/combined-causes";
import { guessCsvRoles } from "../src/csv-column-guess";
import { plainText } from "../src/log-parts";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

const MINUTE = 60_000, START = Date.UTC(2026, 0, 5);
const randomly = (seed: number) => () => { let t = seed += 0x6D2B79F5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const stamp = (time: number) => new Date(time).toISOString().slice(0, 16).replace("T", " ");

/** A table sorted by time of cases that overlap: each column says what a row holds of its case, its step and its place. */
type Cell = (row: { index: number; step: number; time: number; begun: number; of: (kinds: readonly string[], salt: number) => string; any: (kinds: readonly string[]) => string }) => string;
const STEPS = ["Received", "Checked", "Reworked", "Packed", "Released", "Closed"];
function table(columns: Record<string, Cell>, { cases = 120, seed = 1, apart = 40 } = {}): { names: string[]; rows: string[][] } {
  const next = randomly(seed), rows: [number, string[]][] = [];
  for (let index = 0; index < cases; index++) {
    let time = START + index * apart * MINUTE;
    const fixed = randomly(seed * 1000 + index), own = Array.from({ length: 12 }, () => fixed());
    STEPS.forEach((_, step) => {
      if (step && next() < 0.2) return;
      const begun = time;
      time += (20 + 200 * next()) * MINUTE;
      rows.push([time, Object.values(columns).map((cell) => cell({ index, step, time, begun, of: (kinds, salt) => kinds[Math.floor(own[salt]! * kinds.length)]!, any: (kinds) => kinds[Math.floor(next() * kinds.length)]! }))]);
    });
  }
  return { names: Object.keys(columns), rows: rows.sort(([a], [b]) => a - b).map(([, row]) => row).slice(0, 200) };
}
const PEOPLE = ["Anna Berg", "Tom Reid", "Li Wei", "Sara Khan", "Ivo Novak"], CITIES = ["Oslo", "Bern", "Turin", "Graz", "Lyon", "Porto"], FIRMS = ["Aeroserv", "Cleanfix", "FuelJet", "Swiftair"];
const did: Cell = ({ step }) => STEPS[step]!, ended: Cell = ({ time }) => stamp(time), began: Cell = ({ begun }) => stamp(begun), id: Cell = ({ index }) => String(7000 + index), person: Cell = ({ any }) => any(PEOPLE);
const kind = (kinds: readonly string[], salt: number): Cell => ({ of }) => of(kinds, salt);
const guess = (columns: Record<string, Cell>, options?: Parameters<typeof table>[1]) => { const { names, rows } = table(columns, options), { caseColumn, activityColumn, timestampColumn, resourceColumn, lifecycleColumn } = guessCsvRoles(names, rows); return [caseColumn, activityColumn, timestampColumn, resourceColumn, lifecycleColumn]; };

describe("round LM-C184: the columns of a table are found", () => {
  it("is a flight, not the type of its aircraft, and the company that did a step is who did it", () => {
    expect(guess({ flight: id, service: did, begin: began, end: ended, provider: ({ step }) => FIRMS[step % 4]!, aircraft: kind(["A320", "A321", "E190"], 0), stand: kind(["Gate", "Remote"], 1) })).toEqual(["flight", "service", "end", "provider", undefined]);
  });
  it("is what each of the others has one of, under words nobody knows", () => {
    expect(guess({ garment: ({ index }) => `GA${1000 + index}`, step: did, scanned: ended, worker: person, style: kind(CITIES, 0), size: kind(["S", "M", "L", "XL"], 1) }).slice(0, 4)).toEqual(["garment", "step", "scanned", "worker"]);
    expect(guess({ Tour: id, "Stop event": did, Time: ended, Driver: person, Truck: kind(["T1", "T2", "T3", "T4", "T5", "T6", "T7", "T8", "T9"], 0), Depot: kind(CITIES, 1) }).slice(0, 4)).toEqual(["Tour", "Stop event", "Time", "Driver"]);
  });
  it("is no customer where nearly every case has another one", () => {
    const customer: Cell = ({ index }) => `person${index % 110}@mail.example`;
    expect(guess({ "E-mail": customer, City: kind(CITIES, 0), Blend: id, Phase: did, Ended: ended })[0]).toBe("Blend");
  });
  it("but stays the patient where a patient comes for several visits", () => {
    expect(guess({ Patient: ({ index }) => `P${index % 15}`, Handling: did, Time: ended, Ward: ({ any }) => any(CITIES) })[0]).toBe("Patient");
  });
  it("tells who did each step, not whose railway it is", () => {
    expect(guess({ Train: id, Event: did, At: ended, Dispatcher: person, Operator: kind(["RailCo", "NordRail", "SBX"], 0) })[3]).toBe("Dispatcher");
  });
  it("reads a “Lifecycle” of named stages as the steps, one of starts and ends as before", () => {
    expect(guess({ Trade: id, Lifecycle: did, Time: ended, Desk: kind(CITIES, 0) })).toEqual(["Trade", "Lifecycle", "Time", undefined, undefined]);
    expect(guess({ Trade: id, Task: did, Lifecycle: ({ index }) => index % 2 ? "start" : "complete", Time: ended })[4]).toBe("Lifecycle");
  });
  it("does not take the program that writes a log for who did it", () => {
    expect(guess({ Id: id, Message: did, TimeCreated: ended, ProviderName: ({ any }) => any(FIRMS) })[3]).toBeUndefined();
  });
});

const found = (traces: Trace[], names: readonly string[]) => {
  const paths = new Map<string, number>(), count = (of: (events: Trace["events"]) => number) => traces.reduce((sum, { events }) => sum + of(events), 0);
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); paths.set(path, (paths.get(path) ?? 0) + 1); }
  const data = { dataset: "x.csv", trace_count: traces.length, event_count: count((events) => events.length), edges: [], traces, resources: { resources: [] },
    activities: names.map((name, step) => ({ name, count: count((events) => events.filter(({ activity }) => activity === step).length), start_count: 0, end_count: count((events) => Number(events.at(-1)!.activity === step)) })),
    variants: [...paths].sort(([, a], [, b]) => b - a).map(([path, cases]) => ({ activities: path.split(",").map(Number), count: cases })) } as unknown as MineraExport;
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
};
const caseOf = (index: number, attributes: Record<string, string>, steps: readonly number[], next: () => number) => { let time = START + index * 97 * MINUTE; return { case_id: `C-${index}`, attributes, events: steps.map((activity) => ({ activity, timestamp: new Date(time += (30 + 300 * next()) * MINUTE).toISOString(), attributes: {} })) } as unknown as Trace; };
const sentences = (items: readonly CombinedCause[], names: readonly string[]) => items.map((item) => plainText(causeSentence(item, names, String)));

describe("round LM-C184: small counts are ranges", () => {
  it("knows instalments of 3, 6, 9 and 12 as a count, plants of 10 to 40 not", () => {
    expect(countsUp("terms", [3, 6, 9, 12])).toBe(true);
    expect(countsUp("terms", [10, 20, 30, 40])).toBe(false);
    expect(countsUp("terms", [3, 6, 8, 12])).toBe(false);
  });
  it("tells shoes of four items or more, not those of six", () => {
    const next = randomly(9), names = ["Unpack", "Grade", "Restock"];
    const traces = Array.from({ length: 2100 }, (_, index) => { const category = ["Shoes", "Shirts", "Bags"][Math.floor(next() * 3)]!, items = [1, 1, 2, 2, 3, 4, 5, 6, 8][Math.floor(next() * 9)]!; return caseOf(index, { category, items: String(items) }, [0, 1, ...(next() < (category === "Shoes" && items >= 4 ? 0.35 : 0.05) ? [1] : []), 2], next); });
    expect(sentences(found(traces, names).combined!, names).filter((text) => text.includes("category"))).toEqual([expect.stringMatching(/with category “Shoes” and items of 4 or more do “Grade” more than once/)]);
  });
});

describe("round LM-C184: two values that go one way are one line", () => {
  const names = ["Applied", "Neighbours heard", "Decided"], next = randomly(4);
  const traces = Array.from({ length: 900 }, (_, index) => { const type = ["New", "Extension", "Garage", "Sign"][index % 4]!, plan = next() < 0.3 ? "No" : "Yes"; return caseOf(index, { type, plan }, [0, ...(plan === "No" && index % 4 < 2 ? [1] : []), 2], next); });
  const pairs = found(traces, names).combined!;
  it("with the figures of both", () => {
    expect(pairs.length).toBe(1);
    expect(sentences(pairs, names)[0]).toMatch(/^100% of the cases with .*type “(New” or “Extension|Extension” or “New)”.* go through “Neighbours heard”, none of the others\.$/);
    const heard = traces.filter(({ events }) => events.some(({ activity }) => activity === 1)).length;
    expect([pairs[0]!.ids.length, pairs[0]!.comes!.cases, pairs[0]!.comes!.held, pairs[0]!.comes!.othersHeld]).toEqual([heard, heard, heard, 0]);
  });
  it("is kept by its two columns, and says what either value alone would", () => {
    const parts = causeParts(pairs[0]!, traces)!;
    expect(parts.find(({ key }) => key === "type")!.row.values!.slice().sort()).toEqual(["Extension", "New"]);
    expect(saysPartOf(pairs[0]!, 1, { label: "type “New”" })).toBe(true);
    expect(saysPartOf(pairs[0]!, 1, { label: "type “Garage”" })).toBe(false);
  });
});
