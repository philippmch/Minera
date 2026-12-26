import { describe, expect, it } from "vitest";
import { attributeBreakdowns, durationStandOuts, waitStandOuts, waitWords } from "../src/attribute-breakdown";
import { NO_CHOICE } from "../src/case-groups";
import { readLastLog, saveLastLog, saveLastLogState, type LastLogStore } from "../src/last-log";
import { modelGraphLayout, strongTieMinimum, type ModelGraph } from "../src/model-graph";
import { stepDurationStandOuts, stepDurationStandOutTable, stepsTooWords } from "../src/path-reasons";
import { middleOf, summarizeDurations } from "../src/timing-overview";
import type { Trace } from "../src/types";

const MINUTE = 60_000, HOUR = 60 * MINUTE, START = Date.UTC(2025, 0, 6);
const generator = (seed: number) => () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const at = (time: number) => new Date(time).toISOString();

describe("what is compared stays over a reload (round LM-C77)", () => {
  const memory = (): LastLogStore => {
    const items = new Map<string, unknown>();
    return { get: async (key: string) => items.get(key), put: async (key: string, value: unknown) => { items.set(key, value); }, delete: async (key: string) => { items.delete(key); } } as unknown as LastLogStore;
  };
  it("is kept with the log's filters and view", async () => {
    const store = memory(), file = new File(["a,b\n1,2\n"], "claims.csv");
    const id = (await saveLastLog(store, { file, dataset: "claims.csv" } as unknown as Parameters<typeof saveLastLog>[1]))!;
    const compare = { ...NO_CHOICE, by: "Region" };
    expect(await saveLastLogState(store, { id, filters: null, route: "#/view/compare", compare })).toBe(true);
    expect((await readLastLog(store))?.compare).toEqual(compare);
    await saveLastLogState(store, { id, filters: null, route: null, compare: null });
    expect((await readLastLog(store))?.compare).toBeNull();
  });
});

describe("one typical time for one set of cases (round LM-C77)", () => {
  it("is halfway between the two middle ones of an even number", () => {
    expect(middleOf([1, 3])).toBe(2);
    expect(middleOf([1, 3, 9])).toBe(3);
    expect(middleOf([])).toBeNaN();
    expect(summarizeDurations([10, 20, 40, 80].map((seconds, index) => ({ caseId: `c${index}`, seconds })) as unknown as Parameters<typeof summarizeDurations>[0])?.median).toBe(30);
  });
});

describe("cases longer only by chance or path are not told (round LM-C77)", () => {
  it("leaves out a value drawn anew at every step, which long cases meet sooner or later", () => {
    const random = generator(7);
    const traces = Array.from({ length: 900 }, (_, index) => {
      let time = START + index * HOUR;
      const slow = index % 3 === 0, length = 3 + Math.floor(random() * 9);
      return { case_id: `c${index}`, attributes: { Product: slow ? "Pump" : "Valve" }, events: Array.from({ length }, (_, step) => {
        time += HOUR * (0.5 + random()) * (slow ? 3 : 1);
        return { activity: step === 0 ? 0 : step === length - 1 ? 2 : 1, timestamp: at(time), attributes: { Ward: `W${Math.floor(random() * 4)}` } };
      }) };
    }) as unknown as Trace[];
    const found = durationStandOuts(traces, attributeBreakdowns(traces), ["Open", "Work", "Close"]);
    expect(found.map((item) => item.key)).toContain("Product");
    expect(found.filter((item) => item.key === "Ward")).toEqual([]);
  });

  it("compares a wait with the cases that came the same way", () => {
    // Urgent cases all go through a first aid step, after which everyone waits 10 minutes; half the others do too, the rest wait an hour.
    const random = generator(3);
    const log = (urgentWait: number) => Array.from({ length: 600 }, (_, index) => {
      const urgent = index % 3 === 0, aid = urgent || index % 3 === 1;
      let time = START + index * HOUR;
      const events = [{ activity: 0, timestamp: at(time) }];
      if (aid) events.push({ activity: 1, timestamp: at(time += 5 * MINUTE) });
      time += (aid ? urgent ? urgentWait : 30 : 60) * MINUTE * (0.8 + 0.4 * random());
      events.push({ activity: 2, timestamp: at(time) });
      return { case_id: `c${index}`, attributes: { Level: urgent ? "1" : `${2 + Math.floor(random() * 3)}` }, events };
    }) as unknown as Trace[];
    const names = ["Triage", "First aid", "Doctor"];
    const same = log(30), quicker = log(10);
    expect(waitStandOuts(same, attributeBreakdowns(same), names).filter((item) => item.value === "1" && item.step === 2)).toEqual([]);
    const line = waitStandOuts(quicker, attributeBreakdowns(quicker), names).find((item) => item.value === "1" && item.step === 2)!;
    expect(waitWords(line, names)).toBe("from “First aid” to “Doctor”");
    expect(line).toMatchObject({ cases: 200, others: 200 });
    expect(Math.round(line.othersMedian / 60)).toBeGreaterThan(25);
  });
});

describe("steps that take longer with a value (round LM-C77)", () => {
  const names = ["Saw", "Mill", "Pack"], random = generator(11);
  // The order's quantity makes every step longer; one of three mills takes twice as long at any quantity.
  const traces = Array.from({ length: 700 }, (_, index) => {
    const quantity = [50, 100, 250, 500][Math.floor(random() * 4)], scrap = Math.floor(random() * random() * quantity / 20);
    let time = START + index * HOUR;
    return { case_id: `c${index}`, attributes: { Quantity: String(quantity), Scrap: String(scrap) }, events: names.map((name, activity) => {
      const machine = `${name}-${1 + Math.floor(random() * 3)}`, start = time += HOUR * random();
      time += quantity * MINUTE * (0.25 + 0.2 * random()) * (machine === "Mill-3" ? 2 : 1);
      return { activity, timestamp: at(time), attributes: { start_timestamp: at(start), Machine: machine } };
    }) };
  }) as unknown as Trace[];
  const found = stepDurationStandOuts(traces, names, { kind: "column", key: "start_timestamp", dayFirst: false });
  it("names the slow machine beside the quantity, though half the cases explain part of it", () => {
    const mill = found.find((item) => item.reason.value === "Mill-3")!;
    expect(names[mill.step]).toBe("Mill");
    expect(mill.too).toBeUndefined();
    expect(mill.reason.median / mill.reason.othersMedian).toBeGreaterThan(1.5);
    expect(found.some((item) => /^(Saw|Pack)-/.test(item.reason.value))).toBe(false);
  });
  it("tells a value once for all the steps it makes longer", () => {
    // Round LM-C204: as what one piece takes, not by the largest orders.
    const large = found.filter((item) => item.reason.name === "Quantity");
    expect(large).toHaveLength(1);
    expect([large[0].step, ...large[0].too!.map((item) => item.step)].sort()).toEqual([0, 1, 2]);
    const sheet = stepDurationStandOutTable(large, names);
    expect([...sheet.rows].every((row) => /^about .+ pieces of the Quantity/.test(String(row.at(-1))))).toBe(true);
    expect([...sheet.rows].map((row) => row[1]).sort()).toEqual(["Mill", "Pack", "Saw"]);
    expect(stepsTooWords([1, 2], names)).toBe("“Mill” and “Pack”");
    expect(stepsTooWords([0, 1, 2, 3, 4, 5, 6], [..."abcdefg"])).toBe("“a”, “b”, “c”, “d”, “e” and 2 more");
  });
});

describe("a network of people opens whole (round LM-C77)", () => {
  const people = (size: number): ModelGraph => ({
    nodes: Array.from({ length: size }, (_, index) => ({ id: `p${index}`, label: `Person ${index}` })),
    edges: Array.from({ length: size }, (_, index) => ({ id: `e${index}`, source: `p${index}`, target: `p${(index + 1) % size}`, value: 0.0123456789 * (index + 1), label: "1%" })),
  }) as unknown as ModelGraph;
  it("stands them on a wide oval, none over another", () => {
    for (const size of [2, 5, 12, 26, 60]) {
      const { nodes, fit } = modelGraphLayout(people(size), "network");
      expect(nodes).toHaveLength(size);
      nodes.forEach((a, index) => nodes.slice(index + 1).forEach((b) => expect(Math.abs(a.x - b.x) >= a.w || Math.abs(a.y - b.y) >= a.h).toBe(true)));
      for (const node of nodes) expect(node.x - node.w / 2 >= fit.x && node.x + node.w / 2 <= fit.x + fit.w && node.y - node.h / 2 >= fit.y && node.y + node.h / 2 <= fit.y + fit.h).toBe(true);
      // The panel is about 1,000 by 510: 26 people fit at a readable size.
      if (size <= 26) expect(Math.max(fit.w / 958, fit.h / 510)).toBeLessThan(2.3);
    }
  });
  it("offers a least weight of three figures", () => {
    const least = strongTieMinimum(people(120));
    expect(String(least).replace(/^0\.0*/, "").length).toBeLessThanOrEqual(3);
  });
});
