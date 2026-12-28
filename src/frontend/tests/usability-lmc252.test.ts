// Round LM-C252: a step nobody does any more that only some kinds of cases need, the same said of the cases a filter keeps, where kept cases
// stand that are all unfinished, whose cases do a step more than once, and what parts filtered cases from the others most told first.
import { describe, expect, it } from "vitest";
import { calendarSeconds } from "../src/calendar-seconds";
import { keptStateSlices, keptUnfinishedSlices, standingKeptSlices, standingSlices } from "../src/case-worth";
import { RUNNING } from "../src/case-target";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { caseEndings, caseEndWordSlices } from "../src/open-cases";
import { logCasesSlices } from "../src/over-time";
import { repeatsBySlices } from "../src/repeats-by-kind";
import { inShort, reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { standstillCases, standstillSentence, standstillsKeptSlices, standstillSlices, standstillTable } from "../src/standstills";
import { longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";
import { whoDidSlices } from "../src/who-did";

/** The same numbers on every run. */
function drawn(seed: number): () => number {
  return () => { seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff; return seed / 0x80000000; };
}
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6, 8);
const workday = (at: number) => { while ([0, 6].includes(new Date(at).getUTCDay())) at = Math.floor(at / DAY) * DAY + DAY + 8 * HOUR; return at; };

interface Step { step: number; at: number; who?: string | null }
const trace = (id: string, steps: readonly Step[], attributes: Record<string, string> = {}) => ({ case_id: id, attributes: {}, events: steps.map(({ step, at, who = null }) => ({ activity: step, timestamp: new Date(at).toISOString(), resource: who, attributes })) }) as unknown as Trace;
const casesOf = (traces: readonly Trace[], names: readonly string[], end: number | null = null) => wholly(logCasesSlices(traces, names, end));
const exported = (traces: readonly Trace[], names: readonly string[]): MineraExport => {
  const variants = new Map<string, number>();
  for (const { events } of traces) { const key = events.map(({ activity }) => activity).join(); variants.set(key, (variants.get(key) ?? 0) + 1); }
  return { dataset: "log", activities: names.map((name) => ({ name, count: 1, start_count: 0, end_count: 0 })), edges: [], trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0),
    variants: [...variants].sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ count, activities: key.split(",").map(Number) })) } as unknown as MineraExport;
};

const NAMES = ["Registered", "Goods receipt posted", "Approved", "Paid"], PLANTS = ["Lyon", "Leeds", "Ghent"], GROUPS = ["Materials", "Services", "Facilities"], END = START + 300 * DAY, SINCE = END - 28 * DAY;
/** 2,400 invoices, some eight a working day; `needs` says which of them wait for a goods receipt, which nobody posts for those that `rests` once it is due after SINCE. */
const invoices = (needs: (group: string, amount: number) => boolean, rests: (plant: string) => boolean) => {
  const draw = drawn(252);
  return Array.from({ length: 2400 }, (_, index) => {
    const plant = PLANTS[index % 3], group = GROUPS[Math.floor(draw() * 3)], amount = Math.round(500 + 9500 * draw()), steps: Step[] = [];
    let at = workday(START + index / 8 * DAY + draw() * 6 * HOUR);
    for (const step of needs(group, amount) ? [0, 1, 2, 3] : [0, 2, 3]) {
      if (step) at = workday(at + (3 + 25 * draw()) * HOUR);
      if (step === 1 && at >= SINCE && rests(plant)) break;
      steps.push({ step, at, who: step === 1 ? `Store ${plant}` : ["Ada", "Ben"][index % 2] });
    }
    return trace(`I${index}`, steps.filter((step) => step.at <= END), { Plant: plant, "Supplier group": group, "Amount (EUR)": String(amount) });
  }).filter(({ events }) => events.length);
};
const materials = (group: string) => group === "Materials", large = (_: string, amount: number) => amount >= 6000, lyon = (plant: string) => plant === "Lyon";
const attribute = (item: Trace, name: string) => item.events[0].attributes![name];
const found = (traces: readonly Trace[]) => wholly(standstillSlices(casesOf(traces, NAMES), UTC_CLOCK, calendarSeconds));

describe("round LM-C252: a step that only some kinds of cases need", () => {
  it.each([["by the column that says which", materials], ["by the amount from which on", large]])("is told where nobody does it any more, %s", (_, needs) => {
    const traces = invoices(needs, lyon), told = found(traces); expect(told).toHaveLength(1);
    expect(plainText(standstillSentence(told[0], NAMES, UTC_CLOCK, longDuration))).toMatch(/^With Plant “Lyon”, “Goods receipt posted” has not been done since \d+ Oct 2025: \d+ cases wait where it usually comes next, .+\. Only Store Lyon does it, and has done nothing else in the log since\.$/);
    const waiting = Array.from(told[0].ids, (index) => traces[index]); expect(waiting.length).toBeGreaterThanOrEqual(20); expect(told[0].waits).toHaveLength(waiting.length);
    for (const item of waiting) { expect(item.events).toHaveLength(1); expect(attribute(item, "Plant")).toBe("Lyon"); expect(needs(attribute(item, "Supplier group") as string, Number(attribute(item, "Amount (EUR)")))).toBe(true); }
    // They are waited for by somebody, and have not stopped.
    const ids = new Set(waiting.map(({ case_id }) => case_id)), { stopped } = caseEndings(traces, NAMES); expect((stopped?.ids ?? []).filter((id) => ids.has(id))).toEqual([]);
  });
  it("is not where it goes on, nor where no column says who needs it", () => {
    for (const needs of [materials, large]) expect(found(invoices(needs, () => false))).toEqual([]);
    const draw = drawn(7); expect(found(invoices(() => draw() < 0.4, () => false))).toEqual([]);
  });
});

describe("round LM-C252: the cases a filter keeps", () => {
  const traces = invoices(materials, lyon), whole = casesOf(traces, NAMES).table, [all] = found(traces);
  /** What the server sends of some of the cases: only the steps they have. */
  const kept = (holds: (item: Trace) => boolean) => { const own = traces.filter(holds), used = [...new Set(own.flatMap(({ events }) => events.map(({ activity }) => activity)))].sort(), names = used.map((step) => NAMES[step]); return { names, traces: own.map((item) => ({ ...item, events: item.events.map((event) => ({ ...event, activity: used.indexOf(event.activity) })) }) as Trace) }; };
  const told = (holds: (item: Trace) => boolean) => { const own = kept(holds), { table } = casesOf(own.traces, own.names, END); return wholly(standstillsKeptSlices(whole, table, UTC_CLOCK, calendarSeconds)).map((item) => ({ item, table, names: own.names, text: plainText(standstillSentence(item, own.names, UTC_CLOCK, longDuration)) })); };
  it("are told what they wait for, without the value they were kept by", () => {
    const [one, ...others] = told((item) => attribute(item, "Plant") === "Lyon"); expect(others).toEqual([]);
    expect(one.text).toMatch(/^“Goods receipt posted” has not been done since/); expect(one.item.ids).toHaveLength(all.ids.length);
    expect(Array.from(one.item.ids, (index) => one.table.ids[index])).toEqual(Array.from(all.ids, (index) => whole.ids[index]));
  });
  it("are told so with the value where it sets some of them apart, and by a step none of them has come to", () => {
    const [group] = told((item) => attribute(item, "Supplier group") === "Materials"); expect(group.text).toMatch(/^With Plant “Lyon”, /);
    const waiting = new Set(Array.from(all.ids, (index) => whole.ids[index])), others = traces.filter(({ case_id, events }) => !waiting.has(case_id) && events.length === 1).map(({ case_id }) => case_id);
    const [open] = told(({ case_id }) => waiting.has(case_id) || others.includes(case_id)); expect(open.names).not.toContain("Goods receipt posted"); expect(open.text).toContain("“Goods receipt posted” has not been done since");
    expect(standstillCases(open.item, open.names, UTC_CLOCK)).toContain("that wait for “Goods receipt posted”"); expect(Array.from(standstillTable([open.item], open.names, false).rows)[0][0]).toBe("Goods receipt posted");
  });
  it("are told nothing where none of them waits, or all were kept for it", () => {
    expect(told((item) => attribute(item, "Plant") === "Leeds")).toEqual([]);
    const waiting = new Set(Array.from(all.ids, (index) => whole.ids[index])); expect(told(({ case_id }) => waiting.has(case_id))).toEqual([]);
  });
  it("are said to stand where they wait where none of them goes on", () => {
    const waiting = new Set(Array.from(all.ids, (index) => whole.ids[index])), own = kept(({ case_id }) => waiting.has(case_id)), cases = casesOf(own.traces, own.names, END);
    expect(wholly(standingSlices(cases.table, cases.running, cases.end, calendarSeconds, null))).toEqual([]);
    const [row, ...others] = wholly(standingKeptSlices(whole, cases, calendarSeconds, null)); expect(others).toEqual([]); expect(row.activity).toBe("Registered"); expect(row.cases).toHaveLength(waiting.size); expect(row.long).toBeGreaterThanOrEqual(0.9 * waiting.size);
    const states = wholly(keptStateSlices(whole, cases)); const words = wholly(caseEndWordSlices(own.traces, own.names, caseEndings(own.traces, own.names), states && { ids: cases.table.ids, states }));
    expect(words.size).toBe(waiting.size); for (const word of words.values()) expect(word).toEqual({ last: "Registered", ends: "probably still running at the log's end" });
    expect(wholly(keptUnfinishedSlices(whole, own.traces.map(({ case_id }) => case_id)))).toBe(true);
    expect(wholly(keptUnfinishedSlices(whole, kept((item) => attribute(item, "Plant") === "Lyon").traces.map(({ case_id }) => case_id)))).toBe(false);
    const findingsOf = (traces: readonly Trace[]) => wholly(reportFindingSlices({ data: exported(traces, own.names), traces, working: { on: false, text: "" }, map: null, mapNote: null, allCases: 2400, logSpan: [START, END], whole } as never)), findings = findingsOf(own.traces), lines = inShort(findings).shown.map(({ text }) => plainText(text as never));
    expect(lines).toContainEqual(expect.stringMatching(new RegExp(`^They stand at “Registered” \\(all, typically for [\\d.]+ days so far\\)\\.$`)));
    expect(lines.join("\n")).not.toMatch(/most common path|spend most time|Every case takes/);
    const sections = JSON.stringify(reportSections(findings)); expect(sections).not.toContain("half the cases finish within"); 
    const twice = own.traces.map((item) => ({ ...item, events: [{ ...item.events[0], timestamp: new Date(Date.parse(item.events[0].timestamp as string) - HOUR).toISOString() }, ...item.events] }) as Trace), figures = JSON.stringify(reportSections(findingsOf(twice)));
    expect(figures).toContain("typical duration so far"); expect(figures).not.toContain("typical case duration");
  });
  it("are read as they stand now where a filter has cut them short", () => {
    const cut = traces.filter((item) => attribute(item, "Plant") === "Leeds" && item.events.length > 2).map((item) => ({ ...item, events: item.events.slice(0, 1) }) as Trace), cases = casesOf(cut, NAMES, END);
    expect(wholly(standingKeptSlices(whole, cases, calendarSeconds, null)).reduce((sum, row) => sum + row.cases.length, 0)).toBe(cases.running.reduce((sum, state) => sum + Number(state > 0), 0));
  });
  it("still run in the whole log, and are there longer than usual", () => {
    const { table, running, end } = casesOf(traces, NAMES); for (const index of all.ids) expect(running[index]).toBe(RUNNING);
    const at = wholly(standingSlices(table, running, end, calendarSeconds, null)).find(({ activity }) => activity === "Registered")!; expect(at.long).toBeGreaterThanOrEqual(0.9 * all.ids.length); expect(at.long).toBeLessThanOrEqual(at.cases.length);
  });
});

describe("round LM-C252: a step done more than once", () => {
  const names = ["Opened", "Reassigned", "Resolved"], who = ["ann", "bob", "cem", "dee"];
  /** 1,200 tickets; those of one category are handed on two or three times, one in four of the others once, by whoever has time. */
  const tickets = (often: number) => { const draw = drawn(5); return Array.from({ length: 1200 }, (_, index) => { const network = index % 6 === 0, steps: Step[] = [{ step: 0, at: START + index * HOUR, who: "desk" }];
    for (let left = network ? 2 + Math.floor(2 * draw()) : draw() < often ? 2 : draw() < 0.25 ? 1 : 0; left; left--) steps.push({ step: 1, at: steps.at(-1)!.at + 2 * HOUR, who: who[Math.floor(4 * draw())] });
    return trace(`T${index}`, [...steps, { step: 2, at: steps.at(-1)!.at + 5 * HOUR, who: who[index % 4] }], { category: network ? "Network" : ["Laptop", "ERP"][index % 2] }); }); };
  const by = (often: number) => wholly(repeatsBySlices(casesOf(tickets(often), names).table, "Reassigned"));
  it("is told with whose cases those are", () => {
    expect(by(0)).toEqual({ label: "category “Network”", cases: 200 });
    const some = by(0.03); expect(some?.label).toBe("category “Network”"); expect(some?.cases).toBe(200);
    expect(by(0.3)).toBeNull();
    // A reason that only those have who were turned away says nothing of whose cases they are.
    const reasons = tickets(0).map((item, index) => ({ ...item, events: item.events.map((event) => ({ ...event, attributes: event.activity === 1 ? { reason: index % 12 ? "Wrong team" : "Absent" } : {} })) }) as Trace); expect(wholly(repeatsBySlices(casesOf(reasons, names).table, "Reassigned"))).toBeNull();
    const traces = tickets(0), lines = inShort(wholly(reportFindingSlices({ data: exported(traces, names), traces, working: { on: false, text: "" }, map: null, mapNote: null } as never))).shown.map(({ text }) => plainText(text as never));
    expect(lines).toContainEqual("17% of the cases do a step more than once, most often “Reassigned” (200 cases, all of them with category “Network”).");
  });
  it("is in more hands without anybody doing more of it", () => {
    const { table } = casesOf(tickets(0), names), sides = Uint8Array.from(table.ids, (_, index) => index % 6 === 0 ? 1 : 2);
    const hands = wholly(whoDidSlices(table, sides)).filter(({ step }) => step === 1); expect(hands.length).toBe(4); expect(hands.every(({ cases, of }) => cases[0] / of[0] > cases[1] / of[1] + 0.1)).toBe(true); expect(hands.filter(({ notable }) => notable)).toEqual([]);
    // One who has most of the network's is still named.
    const mostly = tickets(0).map((item, index) => index % 6 ? item : { ...item, events: item.events.map((event) => event.activity === 1 ? { ...event, resource: "ann" } : event) } as Trace);
    expect(wholly(whoDidSlices(casesOf(mostly, names).table, sides)).filter(({ step, notable, who: name }) => step === 1 && notable && name === "ann")).toHaveLength(1);
  });
});
