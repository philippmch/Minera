// Round QA: no causes found by chance, groups instead of what lies in them, and the objects a sentence speaks of.
import { afterEach, describe, expect, it, vi } from "vitest";
import { attributeBreakdowns, durationStandOutSlices, waitStandOutSlices } from "../src/attribute-breakdown";
import { causeCasesWords, combinedCauseSlices } from "../src/combined-causes";
import { UTC_CLOCK } from "../src/log-clock";
import { findingFilter, findingText, ocelLogOfFinding, type OcelValueDimension, type OcelValueFinding } from "../src/ocel-values";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { calendarSeconds, durationCell } from "../src/timing-overview";
import type { Trace } from "../src/types";

const dealer = (seed: number) => () => { seed += 0x6D2B79F5; let t = Math.imul(seed ^ seed >>> 15, seed | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const MINUTE = 60_000, NAMES = ["Order", "Check", "Pick", "Pack", "Ship", "Deliver"], WAITS = [180, 720, 240, 480, 1800];

describe("round QA: two things together that wait longer", () => {
  /** 8,000 orders whose waits have nothing to do with anything; with `slower`, those of one shop placed on a Tuesday wait that many times as long to be packed. */
  const said = (seed: number, slower = 1) => {
    const next = dealer(seed * 7919), slow = Math.floor(next() * 36);
    const traces = Array.from({ length: 8000 }, (_, index) => {
      let time = Math.floor(next() * 540_000);
      const start = Date.UTC(2024, 0, 2) + time * MINUTE, shop = Math.floor(next() * 36), category = Math.floor(next() * 10);
      const attributes = { shop: `S-${100 + shop}`, region: `R${shop % 16}`, category: `C${category}`, channel: `H${Math.floor(next() * 3)}`, value: Math.exp(4 + Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(6.2832 * next())).toFixed(2) };
      const held = slower > 1 && shop === slow && new Date(start).getUTCDay() === 2;
      return { case_id: `c${index}`, attributes, events: NAMES.map((_, step) => ({ activity: step, resource: `U${shop % 60}`, timestamp: new Date(Date.UTC(2024, 0, 2) + (time += step ? -Math.log(1 - next()) * WAITS[step - 1] * (held && step === 3 ? slower : 1) : 0) * MINUTE).toISOString() })) } as unknown as Trace;
    });
    return { slow: `S-${100 + slow}`, told: wholly(combinedCauseSlices(traces, wholly(logCasesSlices(traces, NAMES)), attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds)).map((item) => causeCasesWords(item, NAMES)) };
  };
  it("are not told where 30 to 50 cases lie close together by chance", () => {
    // Before: shop “S-104” on a Thursday, category “C4” in region “R6”, category “C8” in region “R10”.
    for (const seed of [8, 74, 75]) expect(said(seed).told).toEqual([]);
  }, 30_000);
  it("are told where they do", () => {
    const { slow, told } = said(8, 5);
    expect(told).toEqual([expect.stringMatching(new RegExp(`${slow}.*Tuesday`))]);
  }, 30_000);
});

describe("round QA: values that lie within each other", () => {
  /** Orders of 40 suppliers in 4 groups, ten each, whose check takes `days` for each supplier. */
  const orders = (days: (supplier: number) => number) => {
    const next = dealer(5);
    return Array.from({ length: 8000 }, (_, index) => {
      const supplier = Math.floor(next() * 40), start = Date.UTC(2024, 0, 1) + next() * 500 * 1440 * MINUTE;
      return { case_id: `c${index}`, attributes: { Supplier: `Supplier ${100 + supplier}`, Group: `Group ${"ABCD"[Math.floor(supplier / 10)]}` }, events: [0, days(supplier) * (0.3 + 1.4 * next())].map((after, activity) => ({ activity, timestamp: new Date(start + after * 1440 * MINUTE).toISOString() })) } as unknown as Trace;
    });
  };
  const told = (traces: Trace[]) => {
    const columns = attributeBreakdowns(traces), of = (items: readonly { value: string; median: number; othersMedian: number }[]) => items.filter(({ median, othersMedian }) => median > othersMedian).map(({ value }) => value);
    return [of(wholly(durationStandOutSlices(traces, columns, ["Ordered", "Checked"]))), of(wholly(waitStandOutSlices(traces, columns, ["Ordered", "Checked"])))];
  };
  it("are told by the group where all in it take longer", () => {
    // Each supplier of the group is a little luckier or unluckier than the others.
    expect(told(orders((supplier) => supplier < 10 ? 28 + supplier % 3 : 18))).toEqual([["Group A"], ["Group A"]]);
  });
  it("are told by the one that takes longer where the others in the group do not", () => {
    expect(told(orders((supplier) => supplier === 4 ? 90 : 18))).toEqual([["Supplier 104"], ["Supplier 104"]]);
  });
  it("are both told where the group takes longer and one in it longer still", () => {
    for (const values of told(orders((supplier) => supplier === 4 ? 120 : supplier < 10 ? 32 : 18))) expect([...values].sort()).toEqual(["Group A", "Supplier 104"]);
  });
});

describe("round QA: the objects a sentence speaks of", () => {
  const dimensions: OcelValueDimension[] = [
    { type: "workshop", attribute: null, different: 6, groups: [] },
    { type: null, attribute: "weight", different: 0, groups: [] },
    { type: "customer", attribute: "contract", different: 2, groups: [] },
  ];
  const finding = (more: Partial<OcelValueFinding>): OcelValueFinding => ({ value: "waiting", dimension: 0, count: 100, others: 900, typical: 0.084, others_typical: 0.002, ...more });
  it("says who never goes on", () => {
    expect(findingText(finding({ name: "ws:Kiel", still_s: 633_180 }), dimensions, durationCell)).toBe("8% of those that come to “waiting” with workshop ws:Kiel are still there after more than 7.3 days, otherwise under 1%.");
  });
  it("asks for them by what they were parted by", () => {
    const base = { variant: "object_value_group", object_type: "repair", attribute_key: "status", value: "waiting" };
    expect(findingFilter("repair", "status", finding({ name: "ws:Kiel", still_s: 633_180 }), dimensions)).toEqual({ ...base, still: "true", by_type: "workshop", by_name: "ws:Kiel" });
    expect(findingFilter("repair", "status", finding({ dimension: 1, from: 420 }), dimensions)).toEqual({ ...base, by_attribute: "weight", by_from: "420" });
    expect(findingFilter("repair", "status", finding({ dimension: 2, name: "", next: "sent back" }), dimensions)).toEqual({ ...base, next: "sent back", by_type: "customer", by_attribute: "contract", by_name: "" });
  });
  afterEach(() => vi.unstubAllGlobals());
  it("opens them as a log named after them", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => { asked.push(String(url)); return new Response(JSON.stringify({ objectTypes: [], eventTypes: [], objects: [], events: [] }), { headers: { "Content-Type": "application/json" } }); }));
    const log = await ocelLogOfFinding(new File(["{}"], "repairs.json"), "repair", "status", finding({ name: "ws:Kiel", next: "sent back" }), dimensions);
    expect(log.name).toBe("repairs (repair, waiting to sent back, ws_Kiel).json");
    expect(asked[0]).toContain("variant=object_value_group");
  });
});
