// Round NW: what stands out in a big log is counted in tables instead of Maps and texts, and comes to the same.
import { describe, expect, it } from "vitest";
import { changesWithinCases } from "../src/group-work";
import { firstCell, leanLog } from "../src/lean-cases";
import { requestTraces } from "../src/mine-traces";
import { wholly } from "../src/slices";
import { orderOf, ranks } from "../src/sorted";
import { Counts, Paths } from "../src/step-counts";
import { momentTallySlices } from "../src/step-moments";
import type { MineraExport, Trace } from "../src/types";
import told from "./fixtures/case-columns.json";

/** The same numbers each time, below `below`. */
function drawing(seed: number): (below: number) => number {
  let state = seed;
  return (below) => { state = Math.imul(state, 1103515245) + 12345 >>> 0; return (state >>> 8) % below; };
}

describe("counts of small numbers", () => {
  it.each([["in a table", 400], ["above the limit, in a Map", 2 ** 22 + 1]])("are a Map's, in its order (%s)", (_, limit) => {
    const draw = drawing(7), counts = new Counts(limit), map = new Map<number, number>();
    for (let one = 0; one < 5000; one++) { const key = draw(300); counts.add(key); map.set(key, (map.get(key) ?? 0) + 1); }
    expect([...counts]).toEqual([...map]);
    expect([...counts.keys()]).toEqual([...map.keys()]);
    expect(counts.size).toBe(map.size);
    expect(counts.get(limit - 1)).toBe(0);
  });
});

describe("ways through a list of steps", () => {
  it("are told apart as their texts are", () => {
    const draw = drawing(11), steps = Int32Array.from({ length: 60000 }, () => draw(6)), paths = new Paths(steps), texts = new Map<string, number>();
    // More different ones than the first table has room for.
    for (let from = 0; from < steps.length;) {
      const to = Math.min(steps.length, from + draw(9)), text = steps.slice(from, to).join(",");
      if (!texts.has(text)) texts.set(text, texts.size);
      const path = paths.of(from, to);
      expect(path).toBe(texts.get(text));
      expect(paths.stepsOf(path).join(",")).toBe(text);
      from = to + 1;
    }
    expect(paths.size).toBe(texts.size);
    expect(paths.size).toBeGreaterThan(4096);
  });
});

describe("amounts with cents", () => {
  const draw = drawing(3), amounts = Array.from({ length: 6000 }, () => draw(90000) / 100);
  const order = (values: readonly number[]) => values.map((_, at) => at).sort((a, b) => values[a] - values[b] || a - b);
  it.each([["cents", amounts], ["one of a tenth of a cent", [...amounts, 1.005]], ["one below nothing", [...amounts, -0.5]]])("are put in order as before (%s)", (_, values) => {
    expect(Array.from(orderOf(Float64Array.from(values)))).toEqual(order(values));
    const sorted = [...values].sort((a, b) => a - b);
    const own = ranks(Float64Array.from(values));
    for (let at = 0; at < values.length; at += 97) expect(own[at]).toBe((sorted.indexOf(values[at]) + sorted.lastIndexOf(values[at])) / 2);
  });
});

describe("the tallies of the hours and the days", () => {
  it("are the same worked out together and one by one", () => {
    const draw = drawing(5), offsets = [0], steps: number[] = [];
    for (let index = 0; index < 500; index++) { const many = 1 + draw(8); for (let at = 0; at < many; at++) steps.push(draw(5)); offsets.push(steps.length); }
    const table = { names: ["a", "b", "c", "d", "e"], offsets: Int32Array.from(offsets), steps: Int32Array.from(steps) } as unknown as Parameters<typeof momentTallySlices>[0];
    const over = Int32Array.from({ length: 400 }, (_, index) => index), units = [{ placeOf: (at: number) => at % 24, places: 24 }, { placeOf: (at: number) => at % 7, places: 7 }];
    const both = wholly(momentTallySlices(table, over, [0, 1, 2], [2, 3, 4], units));
    expect(both).toHaveLength(2);
    units.forEach((unit, at) => expect(both[at]).toEqual(wholly(momentTallySlices(table, over, [0, 1, 2], [2, 3, 4], [unit]))[0]));
    // Each case with the step is counted once, whatever it is looked at by.
    const all = (values: Float64Array) => values.reduce((sum, own) => sum + own, 0);
    expect(all(both[0].cases)).toBe(all(both[1].cases));
    expect(all(both[0].held)).toBe(all(both[1].held));
    expect(all(both[0].held)).toBeGreaterThan(0);
  });
});

describe("the values of a case in a column", () => {
  it("are the same from cases kept as numbers: the first one, and whether they change", async () => {
    for (const { activities, json, ...own } of told as unknown as { activities: string[]; json: string }[]) {
      const lean = await requestTraces({ ...own, activities: activities.map((name) => ({ name })) } as unknown as MineraExport, undefined, "compact", { given: new Response(json).body!, lean: true });
      expect(leanLog(lean)).not.toBeNull();
      const plain = lean.map(({ case_id, attributes, events }) => ({ case_id, attributes, events: events.map(({ activity, timestamp, attributes }) => ({ activity, timestamp, attributes: { ...attributes } })) })) as Trace[];
      const keys = [...new Set(plain.flatMap(({ events }) => events.flatMap((event) => Object.keys(event.attributes!))))];
      let found = 0;
      for (const key of [...keys, "no such column"]) {
        expect(changesWithinCases(lean, key)).toBe(changesWithinCases(plain, key));
        lean.forEach((trace, index) => {
          const value = plain[index].events.map((event) => event.attributes![key]).find(Boolean) ?? null;
          expect(firstCell(plain[index], key)).toBe(value);
          expect(firstCell(trace, key)).toBe(value);
          if (value) found++;
        });
      }
      expect(keys.map((key) => changesWithinCases(lean, key))).toContain(true);
      expect(found).toBeGreaterThan(0);
    }
  });
});
