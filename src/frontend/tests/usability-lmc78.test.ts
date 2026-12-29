import { describe, expect, it } from "vitest";
import { attributeBreakdowns, durationStandOuts, waitStandOuts } from "../src/attribute-breakdown";
import { errorsAmong } from "../src/chance";
import { sharesApart } from "../src/compare";
import { groupWork } from "../src/group-work";
import { stepDurationStandOuts } from "../src/path-reasons";
import { resourceWork } from "../src/resource-work";
import type { Trace } from "../src/types";

const HOUR = 3_600_000, STEPS = ["Receive", "Check", "Approve", "Order", "Ship", "Bill", "Pay", "Close"];

/** Cases of eight steps, two of them only sometimes, and rework; every column is drawn at random but for what `slow` says. */
function drawn(cases: number, seed: number, { rework = 0.2, slow = () => 1 }: { rework?: number; slow?: (who: string, channel: string) => number } = {}): Trace[] {
  const random = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const one = (name: string, count: number) => `${name}${Math.floor(random() * count)}`, wait = (hours: number) => -Math.log(1 - random()) * hours * HOUR;
  return Array.from({ length: cases }, (_, index) => {
    const attributes = { Region: one("R", 9), Channel: one("C", 3), Type: one("T", 12), Site: one("S", 15), Priority: one("P", 5), Sex: one("X", 2) };
    let time = Date.UTC(2025, 0, 1) + index * HOUR;
    const events = [];
    for (let step = 0; step < STEPS.length; step++) {
      if ((step === 2 || step === 4) && random() < 0.4) continue;
      const who = one("u", 12), team = one("G", 5);
      time += wait(8) * slow(who, attributes.Channel);
      const start = time;
      time += HOUR * (0.2 + random());
      events.push({ activity: step, resource: who, timestamp: new Date(time).toISOString(), attributes: { Machine: one("M", 5), Shift: one("H", 2), Team: team, start_timestamp: new Date(start).toISOString() } });
      if (step === 5 && random() < rework) step -= 2;
    }
    return { case_id: `c${index}`, attributes, events };
  }) as unknown as Trace[];
}

describe("the more values are looked at, the further apart one must be (round LM-C78)", () => {
  it("raises the bar from three standard errors", () => {
    expect(errorsAmong(0)).toBe(3);
    expect(errorsAmong(1)).toBe(3);
    expect(errorsAmong(3)).toBe(3);
    expect(errorsAmong(18)).toBeCloseTo(3.45, 2);
    expect(errorsAmong(100)).toBeCloseTo(3.89, 2);
    expect(errorsAmong(1000)).toBeCloseTo(4.42, 2);
    expect(sharesApart(60, 100, 40, 100)).toBe(false);
    expect(sharesApart(62, 100, 40, 100)).toBe(true);
    expect(sharesApart(62, 100, 40, 100, errorsAmong(100))).toBe(false);
  });

  it("finds hardly anything in values drawn at random", () => {
    let told = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const traces = drawn(500, seed * 7), columns = attributeBreakdowns(traces);
      told += durationStandOuts(traces, columns, STEPS).length + waitStandOuts(traces, columns, STEPS).length
        + stepDurationStandOuts(traces, STEPS, { kind: "column", key: "start_timestamp", dayFirst: false }).length;
    }
    // At three standard errors these twelve logs had some thirty findings.
    expect(told).toBeLessThanOrEqual(3);
  });

  it("still names what does make cases longer", () => {
    const traces = drawn(500, 5, { slow: (_, channel) => channel === "C1" ? 2 : 1 }), columns = attributeBreakdowns(traces);
    const found = durationStandOuts(traces, columns, STEPS);
    expect(found.map((item) => `${item.key} ${item.value}`)).toContain("Channel C1");
    expect(waitStandOuts(traces, columns, STEPS).every((item) => item.key === "Channel")).toBe(true);
  });
});

describe("people and handovers are not slow because long cases meet them (round LM-C78)", () => {
  it("tells nobody's cases apart where everyone works alike, however much rework there is", () => {
    const traces = drawn(1500, 11, { rework: 0.6 });
    expect([...resourceWork(traces, STEPS).values()].filter((person) => person.versus)).toEqual([]);
    expect(groupWork(traces, "Team").handovers.filter((handover) => handover.othersTime !== null)).toEqual([]);
  });

  it("names the one whose steps wait", () => {
    const people = resourceWork(drawn(1500, 11, { rework: 0.6, slow: (who) => who === "u3" ? 6 : 1 }), STEPS);
    expect([...people.values()].filter((person) => person.versus).map((person) => person.name)).toEqual(["u3"]);
    expect(people.get("u3")!.versus!.median).toBeGreaterThan(people.get("u3")!.versus!.othersMedian);
  });
});

describe("what brings the difference about is told, not what goes along with it (round LM-C78)", () => {
  const random = (() => { let seed = 21; return () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648; })();
  // Large orders take longer at the mill and have more scrap; team Applications waits long, and has two people of its own.
  const traces = Array.from({ length: 900 }, (_, index) => {
    const quantity = [50, 100, 500][index % 3], team = random() < 0.4 ? "Applications" : "Network", who = `${team[0]}${Math.floor(random() * 2)}`;
    let time = Date.UTC(2025, 0, 1) + index * HOUR;
    const events = [{ activity: 0, timestamp: new Date(time).toISOString(), attributes: { start_timestamp: new Date(time).toISOString(), Team: team, Agent: who } as Record<string, string> }];
    time += HOUR * (team === "Applications" ? 9 : 4) * (0.5 + random());
    const start = time;
    time += HOUR * quantity / 100 * (0.5 + random());
    events.push({ activity: 1, timestamp: new Date(time).toISOString(), attributes: { start_timestamp: new Date(start).toISOString(), Scrap: String(Math.round(quantity / 100 * random())) } });
    return { case_id: `c${index}`, attributes: { Quantity: String(quantity) }, events };
  }) as unknown as Trace[];

  it("names the team, not its people", () => {
    const found = waitStandOuts(traces, attributeBreakdowns(traces), ["Escalate", "Mill"]);
    expect(found.some((item) => item.key === "Team")).toBe(true);
    expect(found.filter((item) => item.key === "Agent")).toEqual([]);
  });

  it("names the quantity, not the scrap that comes with it", () => {
    const found = stepDurationStandOuts(traces, ["Escalate", "Mill"], { kind: "column", key: "start_timestamp", dayFirst: false });
    expect(new Set(found.map((item) => item.reason.name))).toEqual(new Set(["Quantity"]));
  });
});
