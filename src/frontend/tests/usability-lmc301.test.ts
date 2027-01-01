// Round LM-C301: what was read on the way, columns that only say again what the steps say, dates that are none to go by.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { stepBeforeDate, type CaseDate } from "../src/case-dates";
import { saysDone } from "../src/done-flags";
import { casesOfLogSlices } from "../src/flat-cases";
import { plainText } from "../src/log-parts";
import { inShort, reportSections, type ReportSection } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6);
const iso = (time: number) => new Date(time).toISOString();

interface Step { step: number; at: number; own?: Record<string, string> }
const trace = (id: number, steps: readonly Step[], attributes: Record<string, string> = {}) => ({ case_id: `C${id}`, attributes: {}, events: [...steps].sort((a, b) => a.at - b.at).map(({ step, at, own }) => ({ activity: step, resource: null, timestamp: iso(at), attributes: { ...attributes, ...own } })) }) as unknown as Trace;
/** A case of steps, each so many days after the one before. */
const steps = (at: number, ...list: readonly (readonly [number, number])[]): Step[] => list.map(([step, days]) => ({ step, at: at += days * DAY }));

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
  const data = { dataset: "log", activities: names.map((name, at) => ({ name, count: counts[at][0], start_count: counts[at][1], end_count: counts[at][2] })), edges: [...edges.values()], trace_count: traces.length, event_count: traces.reduce((all, { events }) => all + events.length, 0), variants: [...variants.values()].sort((a, b) => b.count - a.count), resources: { resources: [] } };
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
}
const linesOf = (sections: readonly ReportSection[]) => [...new Set(sections.flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item)) : block.kind === "text" ? [plainText(block.text)] : [])))];
/** All lines the report has of a log, each once. */
const report = (names: readonly string[], traces: readonly Trace[]) => linesOf(reportSections(foundIn(names, traces)));

const PALLETS = ["Loaded", "Measured", "Unloaded", "Accepted", "Destroyed", "Rejected"];
/** 1,500 pallets, the temperature written down at each step but the last; `warm` of them get above 8 degrees at a measurement, and are rejected as a rule. `column`: its name. */
const pallets = ({ warm = 0.08, rejected = 0.7, column = "Max. temp (°C)", more = false } = {}) => {
  const next = dice(301);
  return Array.from({ length: 1500 }, (_, id) => {
    const at = START + id * 5 * HOUR, hot = next() < warm, bad = next() < (hot ? rejected : 0.01), often = more ? 1 + Math.floor(next() * 12) : 2, cool = () => ({ [column]: (3 + 4 * next()).toFixed(1) });
    const list: Step[] = [{ step: 0, at, own: cool() }];
    for (let turn = 0; turn < often; turn++) list.push({ step: 1, at: at + (turn + 1) * 3 * HOUR, own: hot && !turn ? { [column]: (8.1 + 4 * next()).toFixed(1) } : cool() });
    list.push({ step: 2, at: at + 50 * HOUR, own: cool() }, { step: bad ? 5 : 3, at: at + 55 * HOUR });
    if (bad) list.push({ step: 4, at: at + 90 * HOUR });
    return trace(id, list, { Carrier: ["North", "South", "West"][Math.floor(next() * 3)] });
  });
};

describe("round LM-C301: what was read on the way", () => {
  const read = (traces: readonly Trace[]) => report(PALLETS, traces).filter((line) => / of the cases with .* go on to /u.test(line));
  it("is told by its limit, the step it is read at, and what comes of it first", () => {
    const [line, ...others] = read(pallets());
    expect(line).toBe("73% of the cases with Max. temp (°C) of 8 or more at “Measured” go on to “Rejected”, under 1% of the others.");
    expect(others).toEqual([]);
    expect(inShort(foundIn(PALLETS, pallets())).shown.map(({ text }) => plainText(text))).toContain(line);
  });
  it("is nothing where it makes no difference, or where the number is no reading", () => {
    expect(read(pallets({ rejected: 0.01 }))).toEqual([]);
    expect(read(pallets({ column: "Line no" }))).toEqual([]);
    expect(read(pallets({ column: "elapsed_minutes" }))).toEqual([]);
  });
  it("is not that a case had many readings", () => {
    // The more rounds, the higher the highest; and it is the rounds that decide.
    const next = dice(7), traces = Array.from({ length: 1500 }, (_, id) => {
      const at = START + id * 5 * HOUR, rounds = 1 + Math.floor(next() ** 3 * 60), list: Step[] = [{ step: 0, at }];
      for (let turn = 0; turn < rounds; turn++) list.push({ step: 1, at: at + (turn + 1) * HOUR, own: { Pressure: (100 * next()).toFixed(1) } });
      list.push({ step: rounds > 20 && next() < 0.9 ? 5 : 3, at: at + 100 * HOUR });
      return trace(id, list);
    });
    expect(read(traces).filter((line) => line.includes("Pressure"))).toEqual([]);
    // Round LM-C346: which is told now.
    expect(read(traces)).toEqual([expect.stringMatching(/^\d\d% of the cases with “[^”]+” 2\d times or more go on to /u)]);
  });
});

const DEALS = ["Booked", "Qualified", "Contract sent", "Closed won", "Closed lost"];
/** 1,200 deals, all but the last few closed, with what a CRM writes beside the steps. */
const deals = (beside: (won: boolean, end: number, last: string) => Record<string, string>) => {
  const next = dice(12), last = START + 1200 * 6 * HOUR;
  return Array.from({ length: 1200 }, (_, id) => {
    const lost = next(), list = steps(START + id * 6 * HOUR, [0, 0], ...(lost < 0.2 ? [[4, 2 + 4 * next()]] : lost < 0.4 ? [[1, 2 + 4 * next()], [4, 3 + 9 * next()]] : [[1, 2 + 4 * next()], [2, 2 + 9 * next()], [lost < 0.5 ? 4 : 3, 4 + 9 * next()]]) as [number, number][]).filter(({ at }) => at < last);
    const { step, at } = list[list.length - 1];
    return trace(id, list, beside(step === 3, step >= 3 ? at : NaN, DEALS[step]));
  });
};

describe("round LM-C301: columns that say again what the steps say", () => {
  const restates = (key: string, traces: readonly Trace[]) => attributeBreakdowns(traces).find((entry) => entry.key === key)?.restates;
  it("are a yes to what was done, and the stage a case has come to", () => {
    expect(restates("Is Closed Won", deals((won) => ({ "Is Closed Won": String(won) })))).toBe("path");
    expect(restates("Deal Stage", deals((_, _end, last) => ({ "Deal Stage": last })))).toBe("path");
    expect([...wholly(casesOfLogSlices(deals((won) => ({ "Is Closed Won": String(won), Region: won ? "East" : "West" })), DEALS)).columns!.values()].map(({ label, tells }) => [label, tells])).toEqual([["Is Closed Won", false], ["Region", true]]);
    expect(report(DEALS, deals((won) => ({ "Is Closed Won": String(won) }))).filter((line) => line.includes("Is Closed Won"))).toEqual([]);
  });
  it("are not what was asked for before, nor a stage that says something else", () => {
    expect(restates("Discount requested", deals((won) => ({ "Discount requested": String(won) })))).toBeUndefined();
    let id = 0;
    expect(restates("Is Closed Won", deals(() => ({ "Is Closed Won": String(++id % 3 === 0) })))).toBeUndefined();
    expect(restates("Stage", deals(() => ({ Stage: ["Main", "Side", "Tent"][++id % 3] })))).toBeUndefined();
    // How a case ended is told of a status, though it goes with its last step.
    expect(restates("Status", deals((_, _end, last) => ({ Status: last })))).toBeUndefined();
  });
  it("are known by their name", () => {
    expect(["Returned", "is_paid", "IsClosedWon", "case:Photo sent", "Bezahlt", "Refunded flag"].filter(saysDone)).toHaveLength(6);
    expect(["Guarantor needed", "Photo required", "Reply requested", "Region", "Weekend", "Furnished"].filter(saysDone)).toEqual([]);
  });
});

describe("round LM-C301: dates that are nothing to go by", () => {
  const dates = (traces: readonly Trace[]) => [...wholly(casesOfLogSlices(traces, DEALS)).dates!.values()].map(({ label }) => label);
  const day = (time: number) => Number.isNaN(time) ? {} : { "Close Date": iso(time).slice(0, 10) }, moment = (time: number) => Number.isNaN(time) ? {} : { "Close Date": iso(time) };
  it("are when a case was closed, by the day or to the minute", () => {
    expect(dates(deals((_, end) => ({ ...moment(end) }) as Record<string, string>))).toEqual([]);
    expect(dates(deals((_, end) => ({ ...day(end) }) as Record<string, string>))).toEqual([]);
    expect(report(DEALS, deals((_, end) => ({ ...moment(end) }) as Record<string, string>)).filter((line) => line.includes("Close Date"))).toEqual([]);
  });
  it("are when a record was last touched", () => {
    expect(dates(deals(() => ({ "Last Modified Date": "2025-12-12", geändert_am: "2025-12-12", "Wanted for": "2025-12-12" })))).toEqual(["Wanted for"]);
  });
  it("but not a deadline, however exactly it was kept, nor a day somebody wished for", () => {
    expect(dates(deals((_, end) => (Number.isNaN(end) ? {} : { "Due date": iso(end).slice(0, 10) }) as Record<string, string>))).toEqual(["Due date"]);
    let id = 0;
    expect(dates(deals((_, end) => (Number.isNaN(end) ? {} : { "Wanted for": iso(end + (++id % 5 ? 0 : 4 * DAY)).slice(0, 10) }) as Record<string, string>))).toEqual(["Wanted for"]);
  });
  it("and a deadline five weeks on is not that of a step done in the first days", () => {
    const next = dice(5), names = ["Received", "Report ordered", "Decided"], at: number[] = [];
    const ordered = (days: number) => { at.length = 0; return wholly(casesOfLogSlices(Array.from({ length: 300 }, (_, id) => { const start = START + id * 6 * HOUR; at.push(start + 35 * DAY); return trace(id, steps(start, [0, 0], [1, days + next()], [2, 45 - days])); }), names)); };
    const due = (table: ReturnType<typeof ordered>) => stepBeforeDate({ label: "Frist", at: Float64Array.from(at), named: true, begins: false, days: true } satisfies CaseDate, table);
    expect(due(ordered(2))).toBeNull();
    expect(due(ordered(28))).toBe("Report ordered");
  });
});

describe("round LM-C301: contracts", () => {
  const CONTRACTS = ["Drafted", "Legal approved", "Finance approved", "Signed by both parties", "Sent to counterparty"];
  /** 1,000 contracts, legal's and finance's approval in any order; `early` of a hundred are signed before legal approved them. */
  const contracts = (early: number) => {
    const next = dice(9);
    return Array.from({ length: 1000 }, (_, id) => {
      const start = START + id * 6 * HOUR, legal = 2 + 3 * next(), finance = 2 + 3 * next(), ahead = id % 100 < early;
      return trace(id, [{ step: 0, at: start }, { step: 1, at: start + (ahead ? 9 : legal) * DAY }, { step: 2, at: start + finance * DAY }, { step: 3, at: start + 7 * DAY }], { Kind: ["NDA", "MSA"][id % 2] });
    });
  };
  it("signed before the lawyers approved them are told, though finance had", () => {
    expect(report(CONTRACTS, contracts(2)).filter((line) => line.includes(" came before "))).toEqual([expect.stringMatching(/^In 20 of 1,000 cases \(2%\) “Signed by both parties” came before “Legal approved”/u)]);
    expect(report(CONTRACTS, contracts(0)).filter((line) => line.includes(" came before "))).toEqual([]);
  });
  it("of one customer that go round again as all of their kind do are told by the kind", () => {
    const next = dice(21), traces = Array.from({ length: 1800 }, (_, id) => {
      const start = START + id * 6 * HOUR, kind = id % 6 ? ["NDA", "SOW", "Order form"][Math.floor(next() * 3)] : "MSA", whose = ["Halcyon", "Brook", "Ferro", "Lund", "Ames"][Math.floor(next() * 5)], again = kind === "MSA";
      return trace(id, steps(start, [0, 0], [4, 1 + next()], ...(again ? [[4, 2 + next()] as const] : []), [1, 1 + next()], [3, 1]), { "Contract type": kind, "Contract name": `${kind} - ${whose}` });
    }), lines = report(CONTRACTS, traces).filter((line) => line.includes("more than once"));
    expect(lines.some((line) => line.includes("Contract type “MSA”"))).toBe(true);
    expect(lines.filter((line) => line.includes("Contract name"))).toEqual([]);
  });
});
