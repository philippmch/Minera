// Round LM-C253: from a sentence of "In short" to its cases, the unfinished cases as a list to work through, and no month beside a
// finding that did not hold from that month on.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { standingSlices } from "../src/case-worth";
import { casesAt, casesOfStep, casesWithIds, casesWithValue } from "../src/finding-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { outcomeStandOutSlices } from "../src/outcomes";
import { logCasesSlices } from "../src/over-time";
import { inShort } from "../src/report";
import { reportFindingSlices, reportTableSlices } from "../src/report-findings";
import type { SheetTable } from "../src/sheet-export";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";
import { nextStepSlices, onlyThese, workListSlices } from "../src/work-list";

/** The same numbers on every run. */
function drawn(seed: number): () => number {
  return () => { seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff; return seed / 0x80000000; };
}
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6, 8);

interface Step { step: number; at: number; who?: string | null }
const trace = (id: string, steps: readonly Step[], attributes: Record<string, string> = {}) => ({ case_id: id, attributes: {}, events: steps.map(({ step, at, who = null }) => ({ activity: step, timestamp: new Date(at).toISOString(), resource: who, attributes })) }) as unknown as Trace;
const casesOf = (traces: readonly Trace[], names: readonly string[], end: number | null = null) => wholly(logCasesSlices(traces, names, end));
const exported = (traces: readonly Trace[], names: readonly string[]): MineraExport => {
  const variants = new Map<string, number>();
  for (const { events } of traces) { const key = events.map(({ activity }) => activity).join(); variants.set(key, (variants.get(key) ?? 0) + 1); }
  return { dataset: "log", activities: names.map((name) => ({ name, count: 1, start_count: 0, end_count: 0 })), edges: [], trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0),
    variants: [...variants].sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ count, activities: key.split(",").map(Number) })) } as unknown as MineraExport;
};

const NAMES = ["Registered", "Goods receipt posted", "Lead approved", "Approved", "Paid"], END = START + 200 * DAY;
/**
 * 1,600 invoices, eight a day: those for materials go on to the goods receipt, which each plant's store posts, the others from 5,000 on
 * to a team lead, else straight to the approval, all until the log ends.
 */
const invoices = (() => {
  const draw = drawn(253);
  return Array.from({ length: 1600 }, (_, index) => {
    const plant = ["Lyon", "Leeds"][index % 2], group = ["Materials", "Services"][Math.floor(draw() * 2)], amount = Math.round(500 + 9500 * draw()), steps: Step[] = [];
    let at = START + index / 8 * DAY;
    for (const step of group === "Materials" ? [0, 1, 3, 4] : amount >= 5000 ? [0, 2, 3, 4] : [0, 3, 4]) {
      if (step) at += (20 + 40 * draw()) * HOUR;
      if (at > END) break;
      steps.push({ step, at, who: step === 1 ? `Store ${plant}` : step === 2 ? "Lea" : ["Ada", "Ben"][index % 2] });
    }
    return trace(`I${index}`, steps, { Plant: plant, Group: group, "Amount (EUR)": String(amount) });
  });
})();
const attribute = (item: Trace, name: string) => item.events[0].attributes![name];
const byHeader = (table: SheetTable) => Array.from(table.rows, (row) => Object.fromEntries(table.columns.map(({ header }, at) => [header, Array.from(row)[at]])));

describe("round LM-C253: the unfinished cases as a list", () => {
  const cases = casesOf(invoices, NAMES, END), standing = wholly(standingSlices(cases.table, cases.running, cases.end, calendarSeconds, null));
  const list = (traces: readonly Trace[], own: typeof cases, rows: typeof standing, whole: typeof cases.table | null = null) => wholly(workListSlices(rows, traces, own.table, whole, { activities: NAMES, clock: UTC_CLOCK, startSource: null } as never));
  it("has one row a case, the longest there first, with the case's own columns", () => {
    const table = list(invoices, cases, standing), rows = byHeader(table), waits = rows.map((row) => Number((row["There for (hours)"] as { hours?: number })?.hours ?? row["There for (hours)"]));
    expect(rows).toHaveLength(standing.reduce((sum, row) => sum + row.cases.length, 0)); expect(rows.length).toBeGreaterThan(10); expect(table.size).toBe(rows.length);
    expect(new Set(rows.map((row) => row["Case ID"])).size).toBe(rows.length);
    expect(waits).toEqual([...waits].sort((a, b) => b - a));
    const headers = table.columns.map(({ header }) => header); expect(headers.slice(0, 5)).toEqual(["Case ID", "Stands at", "Since", "There for (hours)", "Longer than usual"]);
    for (const header of ["Usually comes next", "Usually done by", "Last done by", "Started", "Plant", "Group", "Amount (EUR)"]) expect(headers).toContain(header);
    for (const header of ["Path", "Ended", "Last step"]) expect(headers).not.toContain(header);
  });
  it("says what usually comes next for a case like it, and who does that", () => {
    const byId = new Map(invoices.map((item) => [item.case_id, item])), rows = byHeader(list(invoices, cases, standing)).filter((row) => row["Stands at"] === "Registered"); expect(rows.length).toBeGreaterThan(5);
    for (const row of rows) {
      const item = byId.get(row["Case ID"] as string)!, amount = Number(attribute(item, "Amount (EUR)"));
      if (attribute(item, "Group") !== "Materials") continue;
      expect(row["Usually comes next"]).toBe("Goods receipt posted"); expect(row["Usually done by"]).toBe(`Store ${attribute(item, "Plant")}`); expect(amount).toBeGreaterThan(0);
    }
  });
  it("tells it by the amount where that decides", () => {
    const services = invoices.filter((item) => attribute(item, "Group") === "Services"), own = casesOf(services, NAMES, END), places = services.map((_, index) => index).slice(0, 200);
    const next = wholly(nextStepSlices(own.table, new Map([["Registered", places]]))); expect(next.size).toBe(200);
    let right = 0;
    for (const [index, { steps, who }] of next) { const large = Number(attribute(services[index], "Amount (EUR)")) >= 5000; if (steps.join() === (large ? "Lead approved" : "Approved")) right++; if (large) expect(who).toEqual(["Lea"]); }
    expect(right).toBeGreaterThanOrEqual(199);
  });
  it("learns that from the log as opened where only the waiting cases are kept", () => {
    const row = standing.find(({ activity }) => activity === "Registered")!, kept = row.cases.map((index) => invoices[index]), own = casesOf(kept, NAMES, END);
    const at = [{ ...row, cases: kept.map((_, index) => index) }], next = (whole: typeof cases.table | null) => byHeader(list(kept, own, at, whole)).map((item) => item["Usually comes next"]);
    expect(next(null).every((step) => step === undefined)).toBe(true); expect(next(cases.table).filter((step) => step === "Goods receipt posted").length).toBeGreaterThan(0);
  });
  it("is cut to some of the cases, each with its own wait", () => {
    const row = standing[0], [part, ...others] = onlyThese(standing, [row.cases[1]]); expect(others).toEqual([]); expect(part.cases).toEqual([row.cases[1]]); expect(part.since).toEqual([row.since[1]]); expect(onlyThese(standing, [])).toEqual([]);
  });
  it("comes with the report's figures", () => {
    const request = { data: exported(invoices, NAMES), traces: invoices, working: { on: false, text: "" }, map: null, mapNote: null, logSpan: [START, END] } as never, findings = wholly(reportFindingSlices(request));
    const tables = wholly(reportTableSlices(request, findings, new Set(["durations", "waits", "tables"]))); expect(tables.map(({ name }) => name)).toContain("Unfinished one by one");
  });
});

describe("round LM-C253: the cases of a finding", () => {
  const row = { label: "Lyon", value: "Lyon", cases: 800, events: 3000, median: null, mean: null };
  it("are asked for by their value, else by their ids", () => {
    const found = casesWithValue({ key: "Plant", level: "event", row, label: "Plant “Lyon”" }, 1600)!; expect(found.count).toBe(800); expect(found.words).toBe("cases with Plant “Lyon”"); expect(found.request(invoices)).toMatchObject({ key: "Plant", level: "event", keep: true, row });
    const some = casesAt([3, 5], "cases that wait", 1600)!; expect(some.request(invoices).row.picked).toEqual({ ids: ["I3", "I5"], text: "cases that wait" });
    expect(casesWithIds(["I7"], "cases that wait", 1600)!.count).toBe(1);
    expect(casesOfStep("through", { index: 1, name: "Goods receipt posted" }, { count: 9, of: () => [] }, 1600)!.request(invoices)).toMatchObject({ key: "concept:name", valueStep: 1 });
  });
  it("are none where that is every case or no case", () => {
    expect(casesWithValue({ key: "Plant", level: "event", row, label: "Plant “Lyon”" }, 800)).toBeUndefined(); expect(casesAt([], "none", 5)).toBeUndefined(); expect(casesAt([0, 1], "all", 2)).toBeUndefined(); expect(casesWithIds([], "none", 5)).toBeUndefined();
  });
  it("stand with the sentences of In short, as many as those say", () => {
    // Half as many again of those with one plant are paid twice.
    const draw = drawn(9), traces = invoices.map((item) => attribute(item, "Plant") === "Lyon" && item.events.length > 3 && draw() < 0.4 ? { ...item, events: [...item.events.slice(0, -1), { ...item.events.at(-1)!, activity: 2 }, item.events.at(-1)!] } as Trace : item);
    const lines = inShort(wholly(reportFindingSlices({ data: exported(traces, NAMES), traces, working: { on: false, text: "" }, map: null, mapNote: null } as never))).shown;
    const withCases = lines.filter(({ cases }) => cases); expect(withCases.length).toBeGreaterThan(0);
    for (const { cases, text } of withCases) { expect(plainText(text)).not.toBe(""); expect(cases!.count).toBeLessThan(traces.length); const { row } = cases!.request(traces); expect(row.cases).toBe(cases!.count); if (row.picked) expect(new Set(row.picked.ids).size).toBe(cases!.count); }
    expect(lines.find(({ text }) => plainText(text).includes("most common path"))?.cases).toBeUndefined();
  });
});

describe("round LM-C253: since when a part of the cases takes a step", () => {
  const names = ["Received", "Checked", "Paid"];
  /** 2,400 cases, of one entity `rate(day)` go through the check. */
  const log = (rate: (day: number) => number) => { const draw = drawn(4); return Array.from({ length: 2400 }, (_, index) => { const day = index / 8, nordic = index % 4 === 0, steps = [0, ...(draw() < (nordic ? rate(day) : 0) ? [1] : []), 2]; return trace(`C${index}`, steps.map((step, at) => ({ step, at: START + (day + at) * DAY })), { Entity: nordic ? "Nordic" : ["UK", "France", "Benelux"][index % 3] }); }); };
  const since = (rate: (day: number) => number) => { const traces = log(rate), found = wholly(outcomeStandOutSlices(traces, casesOf(traces, names), attributeBreakdowns(traces))); const item = found.find(({ label }) => label.includes("Nordic")); expect(item).toBeDefined(); return item!.moved?.since; };
  it("is said where they did from that month on", () => { expect(since((day) => day >= 100 ? 0.4 : 0)).toBeDefined(); });
  it("is not said where only a few did at first", () => { expect(since((day) => day >= 200 ? 0.4 : day >= 60 ? 0.02 : 0)).toBeUndefined(); });
});
