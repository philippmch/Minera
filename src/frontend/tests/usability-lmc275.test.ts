// Round LM-C275: what a list of stops spends its time on, how far ahead cases were made, French deadlines, whose wait grew while cases still run, and lines that hid a better one.
import { describe, expect, it } from "vitest";
import { plannedColumnName } from "../src/csv-column-guess";
import { farAheadCases, farAheadSentence } from "../src/far-ahead";
import type { FlatCases } from "../src/flat-cases";
import { plainText, type LogPart } from "../src/log-parts";
import { goesWithCases, goesWithSentence, timeGoesSentence } from "../src/one-way";
import { inShort, reportSections, type ReportSection } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { withSameWorkSlices } from "../src/same-work";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6);
const iso = (time: number) => new Date(time).toISOString(), day = (time: number) => iso(time).slice(0, 10);

interface Step { step: number; at: number; who?: string }
const trace = (id: number, steps: readonly Step[], attributes: Record<string, string> = {}) => ({ case_id: `C${id}`, attributes: {}, events: [...steps].sort((a, b) => a.at - b.at).map(({ step, at, who }) => ({ activity: step, resource: who ?? null, timestamp: iso(at), attributes })) }) as unknown as Trace;

/** What is found out about a log. */
function foundIn(names: readonly string[], traces: readonly Trace[]) {
  const counts = names.map(() => [0, 0, 0]), edges = new Map<string, { source: number; target: number; count: number }>(), variants = new Map<string, { count: number; activities: number[] }>();
  for (const { events } of traces) {
    const steps = events.map(({ activity }) => activity as unknown as number), key = steps.join();
    steps.forEach((step, at) => {
      counts[step][0]++; if (!at) counts[step][1]++; if (at === steps.length - 1) { counts[step][2]++; return; }
      const way = `${step},${steps[at + 1]}`, edge = edges.get(way);
      if (edge) edge.count++; else edges.set(way, { source: step, target: steps[at + 1], count: 1 });
    });
    const variant = variants.get(key);
    if (variant) variant.count++; else variants.set(key, { count: 1, activities: steps });
  }
  const data = { dataset: "log", activities: names.map((name, at) => ({ name, count: counts[at][0], start_count: counts[at][1], end_count: counts[at][2] })), edges: [...edges.values()], trace_count: traces.length, event_count: traces.reduce((all, { events }) => all + events.length, 0), variants: [...variants.values()].sort((a, b) => b.count - a.count) } as unknown as MineraExport;
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
}
const linesOf = (sections: readonly ReportSection[]) => [...new Set(sections.flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item)) : [])))];
const firstLines = (found: ReturnType<typeof foundIn>) => inShort(found).shown.map(({ text }) => plainText(text as never));
const days = (seconds: number) => `${(seconds / 86_400).toFixed(0)} days`;

const STOPS = ["Stopped", "Running again"];
/** 1,200 stops of six machines; of M3's a third are broken tools where `broken`, and planned maintenance lasts ten times as long where `long`. */
function stops({ broken = true, long = true } = {}): Trace[] {
  const draw = dice(17);
  return Array.from({ length: 1200 }, (_, id) => {
    const machine = `M${id % 6}`, reason = broken && machine === "M3" && draw() < 0.35 ? "Tool breakage" : ["Material change", "Jam", "Tool breakage", "Planned maintenance"][Math.min(3, Math.floor(draw() ** 2 * 4.3))], at = START + 200 * DAY * draw();
    return trace(id, [{ step: 0, at }, { step: 1, at: at + HOUR * (0.2 + draw()) * (long && reason === "Planned maintenance" ? 10 : 1) }], { Machine: machine, Reason: reason });
  });
}

describe("round LM-C275: a list of stops", () => {
  it("says which reasons the time goes to, and which machine has one far more often", () => {
    const found = foundIn(STOPS, stops()), one = found.oneWay!;
    expect(one.goes!.label).toBe("Reason");
    expect(one.goes!.values[0].value).toBe("Planned maintenance");
    expect(plainText(timeGoesSentence(one, STOPS, days))).toMatch(/^The time from “Stopped” to “Running again” adds up to [\d,]+ hours: \d+% of it with Reason “Planned maintenance” \(\d+% of the cases\)/);
    expect(one.with).toHaveLength(1);
    expect(plainText(goesWithSentence(one.with[0]))).toMatch(/^\d+% of the cases with Machine “M3” have Reason “Tool breakage”, \d+% of the others\.$/);
    expect(goesWithCases(one.with[0])).toBe("cases with Machine “M3” and Reason “Tool breakage”");
    expect(one.with[0].ids).toHaveLength(one.with[0].held);
    const lines = firstLines(found);
    expect(lines.filter((line) => /adds up to|have Reason “Tool breakage”/.test(line))).toHaveLength(2);
    expect(lines.filter((line) => /^Cases spend most time between|^Every case takes the same path|Most of that is the wait/.test(line))).toEqual([]);
    expect(linesOf(reportSections(found)).some((line) => line.includes("adds up to"))).toBe(true);
  });
  it("says of no reason that the time goes to it where it lies as the stops do and no machine differs", () => {
    expect(foundIn(STOPS, stops({ broken: false, long: false })).oneWay).toMatchObject({ goes: null, with: [] });
    expect(foundIn(STOPS, stops({ broken: false })).oneWay!.with).toEqual([]);
  });
  it("is not asked of cases that go different ways", () => {
    const traces = stops();
    traces[5] = trace(5, [{ step: 0, at: START }, { step: 1, at: START + HOUR }, { step: 0, at: START + 2 * HOUR }], { Machine: "M1", Reason: "Jam" });
    expect(foundIn(STOPS, traces).oneWay).toBeNull();
  });
});

const BOOKING = ["Booked", "Dates changed", "Arrived", "Left"];
/** 1,500 bookings up to 200 days ahead: those of 90 days or more (`by`: those of one room, which are made long ahead) change their dates more often. */
function bookings(by: "days" | "room" | "none"): Trace[] {
  const draw = dice(29), end = START + 400 * DAY, traces: Trace[] = [];
  for (let id = 0; id < 1500; id++) {
    const room = ["Single", "Double", "Suite"][id % 3], at = START + 380 * DAY * draw(), ahead = by === "room" ? (room === "Suite" ? 90 + 100 * draw() : 80 * draw() + (draw() < 0.15 ? 60 : 0)) : 200 * draw() ** 2;
    const arrival = Math.floor((at + ahead * DAY) / DAY) * DAY, more = by === "days" ? ahead >= 91 : by === "room" && room === "Suite";
    const steps: Step[] = [{ step: 0, at }, ...(draw() < (more ? 0.45 : 0.1) ? [{ step: 1, at: at + draw() * (arrival - at) }] : []), { step: 2, at: Math.max(at + HOUR, arrival + 15 * HOUR) }, { step: 3, at: Math.max(at + HOUR, arrival + 15 * HOUR) + 2 * DAY }].filter((step) => step.at <= end);
    if (steps.length) traces.push(trace(id, steps, { "Arrival": day(arrival), "Room type": room }));
  }
  return traces;
}

describe("round LM-C275: how far ahead cases were made", () => {
  it("says from how many days on more of them go through a step, among the first lines", () => {
    const found = foundIn(BOOKING, bookings("days")), [item, ...rest] = found.farAhead!;
    expect(rest).toEqual([]);
    expect([item.label, item.first, item.days, item.below, item.step, item.late]).toEqual(["Arrival", 0, 90, false, 1, false]);
    const line = plainText(farAheadSentence(item, BOOKING));
    expect(line).toMatch(/^\d+% of the cases whose “Arrival” is 90 days or more after “Booked” go through “Dates changed”, \d+% of the others\.$/);
    expect(farAheadCases(item, BOOKING)).toBe("cases whose “Arrival” is 90 days or more after “Booked”");
    expect(item.ids).toHaveLength(item.cases);
    expect(firstLines(found)).toContain(line);
    expect(linesOf(reportSections(found))).toContain(line);
  });
  it("says nothing where the days do not matter, or only the kind of case does that is made long ahead", () => {
    expect(foundIn(BOOKING, bookings("none")).farAhead).toEqual([]);
    expect(foundIn(BOOKING, bookings("room")).farAhead).toEqual([]);
  });
});

const PERMIT = ["Complete", "Opinion", "Signed"];
/** 1,400 permits of two people; since July those of Lemoine wait twice as long for the opinion, so that many are still there as the log ends. */
function permits(): Trace[] {
  const draw = dice(53), end = START + 330 * DAY, traces: Trace[] = [];
  for (let id = 0; id < 1400; id++) {
    const who = id % 3 ? "Morel" : "Lemoine", at = START + 325 * DAY * draw(), opinion = at + DAY * 22 * (0.6 + 0.8 * draw()) * (who === "Lemoine" && at > START + 176 * DAY ? 2.3 : 1);
    const steps = [{ step: 0, at, who: "Desk" }, { step: 1, at: opinion, who }, { step: 2, at: opinion + DAY * (3 + 4 * draw()), who: "Mayor" }].filter((step) => step.at <= end);
    traces.push(trace(id, steps, { "Officer": who, "Date limite": day(at + 60 * DAY) }));
  }
  return traces;
}

describe("round LM-C275: deadlines and waits of cases that still run", () => {
  it("reads a French or Spanish deadline as one", () => {
    expect(["Date limite", "Fecha límite", "Fecha tope", "Délai", "Plazo", "Date butoir"].filter((name) => !plannedColumnName(name))).toEqual([]);
    expect(["Date", "Limited edition", "Delaying"].filter(plannedColumnName)).toEqual([]);
    const found = foundIn(PERMIT, permits());
    expect([...firstLines(found), ...linesOf(reportSections(found))].some((line) => /finish by their Date limite/.test(line))).toBe(true);
  });
  it("takes the step that cases still running have yet to come to for no other work", () => {
    // Ann signs all of her ten cases before; of the ten since then she has signed four, and the others still run or not.
    const steps = Array.from({ length: 20 }, (_, id) => id < 14 ? [0, 1] : [0]), offsets = Int32Array.from([0, ...steps.map((_, id) => steps.slice(0, id + 1).flat().length)]);
    const table = { offsets, steps: Int32Array.from(steps.flat()), names: PERMIT, people: { names: ["ann"], of: new Int32Array(steps.flat().length) } } as unknown as FlatCases;
    const part = { by: "resource", group: { id: "Ann" }, cases: Int32Array.from(steps.keys()) } as unknown as LogPart, period = steps.map((_, id) => id < 10 ? 0 : 1);
    const sameWork = (running?: number[]) => wholly(withSameWorkSlices([part], table, period, 2, running))[0].sameWork!(1);
    expect(sameWork(steps.map((_, id) => id < 14 ? 0 : 1))).toBe(true);
    expect(sameWork(steps.map(() => 0))).toBe(false);
    expect(sameWork()).toBe(false);
  });
  it("tells whose cases have come to wait at a step, though many have not come to the next one", () => {
    expect(firstLines(foundIn(PERMIT, permits()))[0]).toMatch(/^Since Jul 2025 cases “Lemoine” worked on .* between “Complete” and “Opinion”/);
  });
});

const GIFTS = ["Signed up", "Gift", "Cancelled"];
describe("round LM-C275: a line that hid a better one", () => {
  it("says that more of them cancel, not that they take less time", () => {
    const draw = dice(71), traces = Array.from({ length: 1500 }, (_, id) => {
      const street = id % 3 === 0, gone = draw() < (street ? 0.46 : 0.22), gifts = gone ? 2 + Math.floor(3 * draw()) : 9, begun = START + 60 * DAY * draw();
      return trace(id, [{ step: 0, at: begun }, ...Array.from({ length: gifts }, (_, at) => ({ step: 1, at: begun + (at + 1) * 30 * DAY })), ...(gone ? [{ step: 2, at: begun + (gifts + 0.5) * 30 * DAY }] : [])], { "Recruited through": street ? "Street" : ["Website", "Event"][id % 2] });
    }), lines = firstLines(foundIn(GIFTS, traces)), cancels = lines.findIndex((line) => /^4\d% of the cases with Recruited through “Street” .*“Cancelled”, 2\d% of the others/.test(line)), shorter = lines.findIndex((line) => line.includes("take less time"));
    expect(cancels).toBeGreaterThanOrEqual(0);
    expect(shorter === -1 || shorter > cancels).toBe(true);
  });
  it("says once that certificates wait longer for one provider", () => {
    const draw = dice(83), names = ["Calibrated", "Certificate received", "Released"], traces = Array.from({ length: 900 }, (_, id) => {
      const provider = ["Metrolab", "Testo", "Sigma", "Kalibra"][id % 4], at = START + 250 * DAY * draw(), received = at + DAY * (provider === "Metrolab" ? 14 : 4) * (0.6 + 0.8 * draw());
      return trace(id, [{ step: 0, at, who: "Lab" }, { step: 1, at: received, who: provider }, { step: 2, at: received + 5 * DAY * draw(), who: "Lab" }], { Provider: provider });
    }), lines = firstLines(foundIn(names, traces));
    expect(lines.filter((line) => line.includes("Metrolab"))).toHaveLength(1);
  });
});
