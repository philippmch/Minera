// Round SR: a factory's production orders in three shifts. What is told of them is what happened, and not who was on shift when a furnace was filled.
import { beforeAll, describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { clockColumnSlices } from "../src/clock-columns";
import { casesOfLogSlices } from "../src/flat-cases";
import { changePoint } from "../src/group-overview";
import { logClock } from "../src/log-clock";
import { countedLog } from "../src/ocel-in-short";
import { inShort, reportSections } from "../src/report";
import { reportFindingSlices, type ReportRequest } from "../src/report-findings";
import { NO_CASE_EVENT, type Deeds } from "../src/share-changes";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";
import { hadBegunBefore, onlyOtherKinds } from "../src/value-after";
import type { CasePeriods, LogPart } from "../src/log-parts";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2026, 0, 5, 6), DAYS = 181;
const ROUTES = {
  Shaft: ["Cutting", "Turning", "Hardening", "Grinding", "Measuring", "Washing", "Final inspection", "Packing"],
  Gear: ["Cutting", "Turning", "Gear hobbing", "Deburring", "Hardening", "Measuring", "Washing", "Final inspection", "Packing"],
  Housing: ["Cutting", "Milling", "Welding", "Painting", "Assembly", "Final inspection", "Packing"],
} as const;
const MACHINES: Record<string, string[]> = { Cutting: ["SAW-1", "SAW-2"], Turning: ["CNC-01", "CNC-02", "CNC-03", "CNC-04"], Milling: ["MILL-1", "MILL-2"], Hardening: ["FURN-1"] };
const shiftOf = (time: number) => { const hour = Math.floor(time / HOUR) % 24; return hour >= 6 && hour < 14 ? "Early" : hour >= 14 && hour < 22 ? "Late" : "Night"; };
const iso = (time: number) => new Date(Math.round(time / 1000) * 1000).toISOString();

/**
 * Orders of half a year. Planted: the lathe CNC-02 stands still from 6 to 11 April; the furnace is filled at 6:00, 14:00 and 22:00, since May at 6:00 alone;
 * housings painted in June come back six times as often.
 */
function orders(size: number): { names: string[]; traces: Trace[] } {
  let seed = 11;
  const roll = () => { seed = seed + 0x6d2b79f5 | 0; let x = Math.imul(seed ^ seed >>> 15, 1 | seed); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4_294_967_296; };
  const pick = <T,>(from: readonly T[]): T => from[Math.floor(roll() * from.length)], between = (low: number, high: number) => low + (high - low) * roll();
  const names: string[] = [], end = START + DAYS * DAY, broken = [Date.UTC(2026, 3, 6), Date.UTC(2026, 3, 11, 6)], once = Date.UTC(2026, 4, 4), june = Date.UTC(2026, 5, 1);
  const step = (name: string) => { const at = names.indexOf(name); return at < 0 ? names.push(name) - 1 : at; };
  const traces = Array.from({ length: size }, (_, id) => {
    const draw = roll(), family = draw < 0.45 ? "Shaft" : draw < 0.7 ? "Gear" : "Housing", quantity = pick([10, 20, 25, 50, 50, 100, 100, 200, 250, 500]), rush = roll() < 0.12, route: readonly string[] = ROUTES[family];
    const events: unknown[] = [], own = { "Product family": family, Quantity: String(quantity), Supplier: pick(["Alba", "Alba", "Boltec", "Cardo"]), Priority: rush ? "Rush" : "Normal" };
    const row = (name: string, from: number, to: number, who: string, machine: string | null = null, scrap: string | null = null) => { if (to < end) events.push({ activity: step(name), timestamp: iso(to), resource: who, attributes: { ...own, start_timestamp: iso(from), Machine: machine, Shift: machine ? shiftOf(from) : null, Scrap: scrap } }); };
    let time = START + roll() * DAYS * DAY, tries = 0, painted = false;
    row("Order released", time, time, "Planning"); time += between(1, 20) * HOUR;
    row("Material staged", time, time + 0.3 * HOUR, "Warehouse"); time += 0.3 * HOUR;
    for (let at = 0; at < route.length; at++) {
      const name = route[at], machine = pick(MACHINES[name] ?? [`${name} 1`, `${name} 2`]);
      let wait = -3 * Math.log(1 - roll()) * (rush ? 0.35 : 1) * HOUR;
      if (machine === "CNC-02" && time >= broken[0] && time < broken[1]) wait += broken[1] - time + roll() * 20 * HOUR;
      time += wait;
      if (name === "Hardening") { const every = time < once ? 8 * HOUR : DAY; time = Math.ceil((time - 6 * HOUR) / every) * every + 6 * HOUR + roll() * 4 * 60_000; }
      const long = (name === "Hardening" ? 5.5 : between(0.3, 0.8) + quantity * (["Turning", "Milling", "Assembly"].includes(name) ? 0.02 : 0.004) * between(0.8, 1.25)) * HOUR, over = time + long;
      const who = `Op ${({ Early: 1, Late: 5, Night: 9 })[shiftOf(time)] + Math.floor(roll() * 4)}`;
      if (name === "Painting") painted = time >= june;
      if (name === "Final inspection") {
        const bad = roll() < (family === "Housing" && painted ? 0.2 : 0.03) && tries < 2;
        row(name, time, over, who, machine, bad ? String(Math.max(1, Math.floor(quantity * between(0.05, 0.3)))) : "0");
        if (bad) { tries++; time = over + between(1, 10) * HOUR; row("Rework decided", time, time, "Quality"); at = route.indexOf(family === "Shaft" ? "Grinding" : family === "Gear" ? "Gear hobbing" : "Painting") - 1; continue; }
      } else row(name, time, over, who, machine);
      time = over;
    }
    time += between(1, 30) * HOUR; row("Goods receipt", time, time, "Warehouse");
    return { case_id: `PO-${id}`, attributes: {}, events } as unknown as Trace;
  }).filter(({ events }) => events.length);
  return { names, traces };
}

describe("round SR: a factory's orders", () => {
  let log: ReturnType<typeof orders>, first = "", report = "";
  beforeAll(() => {
    log = orders(9000);
    const request = { data: countedLog({ type: "orders", names: log.names, traces: log.traces }), traces: log.traces, working: { on: false, text: "" }, map: null, mapNote: null } as unknown as ReportRequest;
    const found = wholly(reportFindingSlices(request)), words = (text: readonly (string | { b: string })[]) => text.map((run) => typeof run === "string" ? run : run.b).join("");
    first = inShort(found).shown.map(({ text }) => words(text as never)).join("\n");
    report = reportSections(found as never).flatMap(({ blocks }) => (blocks as { items?: unknown[]; text?: unknown }[]).flatMap(({ items, text }) => items ?? (text ? [text] : []))).map((item) => typeof item === "string" ? item : words((Array.isArray(item) ? item : (item as { text?: unknown[] }).text ?? []) as never)).join("\n");
  }, 120_000);

  it("tells what began in the last month of the log", () => {
    expect(first).toMatch(/Since Jun 2026 \d+% of the cases with Product family “Housing” (do “Painting” more than once|go through “Rework decided”)/);
  });
  it("blames no lathe for the furnace, nor a standstill of five days for the months since", () => {
    expect(first).toMatch(/Since May 2026 .*“Hardening”/);
    expect(report).not.toMatch(/Since \w+ 2026 [^\n]*“CNC-02”/);
  });
  it("calls no shift slow for what the one before it left over", () => {
    expect(report).not.toMatch(/Shift “\w+” on “([^”]+)”, from [^\n]* to “\1”/);
    expect(report).not.toMatch(/Since [^\n]*Shift “/);
  });
  it("calls nobody slow for the hour their shift begins at", () => {
    expect(report).not.toMatch(/“Hardening” waits longer for Op/);
    expect(report).not.toMatch(/typically takes [^\n]* with Op \d+ where/);
  });
  it("knows the columns that only say the hour", () => {
    const read = (traces: Trace[]) => [...wholly(clockColumnSlices(traces, wholly(casesOfLogSlices(traces, log.names)), attributeBreakdowns(traces), logClock(traces)))];
    expect(read(log.traces.slice(0, 1500))).toEqual(["Shift"]);
  });
});

describe("round SR: the last period by itself", () => {
  const of = (shares: number[], cases = 400) => { const held = shares.map((share) => Math.round(share * cases)); return [shares.map(() => cases), held, held] as const; };
  const wide = (before: number, after: number) => Math.abs(after - before) >= 0.05;
  it("is a change where it is far beyond all before it", () => {
    expect(changePoint(...of([0.02, 0.03, 0.02, 0.025, 0.02, 0.15]), 4, wide)).toBeNull();
    expect(changePoint(...of([0.02, 0.03, 0.02, 0.025, 0.02, 0.15]), 4, wide, "either")).toMatchObject({ at: 5 });
    expect(changePoint(...of([0.3, 0.31, 0.3, 0.29, 0.3, 0.1]), 4, wide, "either")).toMatchObject({ at: 5 });
  });
  it("is none of fewer, where the slow ones may not be over yet", () => expect(changePoint(...of([0.3, 0.31, 0.3, 0.29, 0.3, 0.1]), 4, wide, "more")).toBeNull());
  it("is none where a period before it was as far off, or few are before it", () => {
    expect(changePoint(...of([0.02, 0.03, 0.1, 0.025, 0.02, 0.15]), 4, wide, "either")).toBeNull();
    expect(changePoint(...of([0.02, 0.03, 0.02, 0.15]), 4, wide, "either")).toBeNull();
  });
  it("is none of a few cases", () => {
    const [cases, held] = of([0.02, 0.03, 0.02, 0.025, 0.02, 0.15]).map((values) => [...values]);
    cases[5] = 100; held[5] = 30;
    expect(changePoint(cases, held, held, 4, wide, "either")).toBeNull();
  });
});

describe("round SR: a value that cases get on their way", () => {
  const part = (from: number): LogPart => ({ by: "Scrap", cases: Int32Array.from({ length: 200 }, (_, index) => index), group: { inEvent: (_: number, event: number) => event >= from } }) as unknown as LogPart;
  it("does not say why something was done before it", () => {
    expect(hadBegunBefore(part(5), () => 2, 0)).toBe(true);
    expect(hadBegunBefore(part(2), () => 5, 0)).toBe(false);
    expect(hadBegunBefore(part(5), () => NO_CASE_EVENT, 0)).toBe(false);
  });
  it("is no reason where only the kinds of cases are others", () => {
    // Shafts are measured, housings are not; since the second month most cases with scrap are housings.
    const fewer = Int32Array.from({ length: 200 }, (_, index) => index % 10 < (index < 100 ? 8 : 2) ? 0 : 1), asMany = Int32Array.from({ length: 200 }, (_, index) => index % 10 < 8 ? 0 : 1);
    const asked = (kinds: Int32Array, measured: (index: number) => boolean) => onlyOtherKinds(part(3), { deed: 0, before: [0], after: [1], gap: -0.6 }, { counts: () => true, visit: (index: number, tell: (deed: number) => void) => { if (measured(index)) tell(0); }, soon: { table: { columns: new Map([["case:Product family", { label: "Product family", of: kinds, values: ["Shaft", "Housing"], tells: true }]]) } } } as unknown as Deeds, { of: Int32Array.from({ length: 200 }, (_, index) => index < 100 ? 0 : 1) } as unknown as CasePeriods);
    expect(asked(fewer, (index) => fewer[index] === 0)).toBe(true);
    expect(asked(asMany, (index) => index % 10 < (index < 100 ? 8 : 2))).toBe(false);
  });
});
