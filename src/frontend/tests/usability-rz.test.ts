// Round RZ: whose cases they are: what is only the luck of a few customers is not told of their region, their team or a month; amounts are no cases; steps on
// set days of the week are no wait; and a case for each round begins with the first.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, durationStandOuts } from "../src/attribute-breakdown";
import { BurstsNotice } from "../src/components/PauseNotice";
import { guessCsvRoles, caseNamed } from "../src/csv-column-guess";
import { casesOfLogSlices } from "../src/flat-cases";
import { calendarSeconds } from "../src/calendar-seconds";
import { groupingSlices } from "../src/case-groups";
import { endBoardSentences, endBoardSlices } from "../src/how-they-end";
import { endGrouping } from "../src/case-groups";
import { UTC_CLOCK } from "../src/log-clock";
import { longerCaseSlices, longerWaitSlices } from "../src/log-findings";
import { fileWithRounds, xesWithRounds } from "../src/log-rounds";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { reportSections, type ReportSection } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { combinedBeyondOwners, longerBeyondOwners, outcomesBeyondOwners, waitsBeyondOwners } from "../src/owners-luck";
import { everyWords, rhythmRoundSlices, rhythmSlices } from "../src/rhythm";
import { apartByOwner, beyondOwners, ownersSlices } from "../src/same-owners";
import { skippedStepSlices } from "../src/skipped-steps";
import { wholly } from "../src/slices";
import { longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2024, 0, 8, 6);
type Row = readonly [step: string, at: number, who?: string];
const log = (cases: readonly { rows: readonly Row[]; more?: Record<string, string>; own?: Record<string, string> }[]) => {
  const names = [...new Set(cases.flatMap(({ rows }) => rows.map(([name]) => name)))];
  const traces = cases.map(({ rows, more = {}, own = {} }, id) => ({ case_id: `C${id}`, attributes: own, events: [...rows].sort((a, b) => a[1] - b[1]).map(([name, at, who]) => ({ activity: names.indexOf(name), resource: who ?? null, timestamp: new Date(at).toISOString(), attributes: more })) }) as unknown as Trace);
  return { names, traces };
};
type Log = ReturnType<typeof log>;
const flat = ({ names, traces }: Log) => wholly(casesOfLogSlices(traces, names));
const rhythms = (own: Log) => wholly(rhythmSlices(flat(own))).map((rhythm) => `${own.names[rhythm.step]} ${everyWords(rhythm)} ${rhythm.times}`);
const rounds = (own: Log) => { const found = wholly(rhythmRoundSlices(flat(own))); return found && [own.names[found.step], found.whole, found.rounds]; };

const dataOf = ({ names, traces }: Log) => {
  const counts = names.map(() => [0, 0, 0]), edges = new Map<string, { source: number; target: number; count: number; waits: number[] }>(), variants = new Map<string, { count: number; activities: number[] }>();
  for (const { events } of traces) {
    const steps = events.map(({ activity }) => activity as unknown as number), key = steps.join();
    steps.forEach((step, at) => {
      counts[step][0]++; if (!at) counts[step][1]++; if (at === steps.length - 1) { counts[step][2]++; return; }
      const way = `${step},${steps[at + 1]}`, edge = edges.get(way), wait = (Date.parse(events[at + 1].timestamp as string) - Date.parse(events[at].timestamp as string)) / 1000;
      if (edge) { edge.count++; edge.waits.push(wait); } else edges.set(way, { source: step, target: steps[at + 1], count: 1, waits: [wait] });
    });
    const variant = variants.get(key);
    if (variant) variant.count++; else variants.set(key, { count: 1, activities: steps });
  }
  const performance = { edges: [...edges.values()].map(({ source, target, count, waits }) => { const total = waits.reduce((sum, wait) => sum + wait, 0); return { source, target, stats: { count, total, mean: total / count, median: waits.sort((a, b) => a - b)[count >> 1] } }; }) };
  return { dataset: "log", performance, activities: names.map((name, at) => ({ name, count: counts[at][0], start_count: counts[at][1], end_count: counts[at][2] })), edges: [...edges.values()], trace_count: traces.length, event_count: traces.reduce((all, { events }) => all + events.length, 0), variants: [...variants.values()].sort((a, b) => b.count - a.count), resources: { resources: [...new Set(traces.flatMap(({ events }) => events.flatMap(({ resource }) => resource ? [resource] : [])))].map((name) => ({ name, event_count: 100 })) }, traces } as unknown as MineraExport;
};
const found = (own: Log) => wholly(reportFindingSlices({ data: dataOf(own), traces: own.traces, whole: undefined, working: { on: false, text: "" }, map: null, mapNote: null } as never));
const linesOf = (sections: readonly ReportSection[]) => [...new Set(sections.flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item)) : block.kind === "text" ? [plainText(block.text)] : [])))];


/**
 * Orders of 160 customers, some 50 each. Each returns more or less, and pays sooner or later, by nature; region, segment, size and team are the customer's and
 * make no difference but for `returns` (so many times as many come back) and `slower` (they pay so many times as late).
 */
interface Customer { id: string; Region: string; Segment: string; Size: string; Team: string }
const orders = (seed: number, { returns = () => 1, slower = () => 1 }: { returns?: (customer: Customer) => number; slower?: (customer: Customer, day: number) => number } = {}) => {
  const luck = dice(seed), normal = () => Math.sqrt(-2 * Math.log(luck())) * Math.cos(2 * Math.PI * luck()), of = (...values: string[]) => values[Math.floor(luck() * values.length)];
  return log(Array.from({ length: 160 }, (_, at) => {
    const customer: Customer = { id: `C${1000 + at}`, Region: of("North", "South", "East", "West"), Segment: of("Retail", "Retail", "Public"), Size: of("Small", "Medium", "Large"), Team: `Team ${1 + Math.floor(luck() * 6)}` };
    const often = Math.min(0.6, 0.06 * Math.exp(normal())) * returns(customer), pays = 9 * Math.exp(0.6 * normal()), late = luck() < 0.35 ? luck() * 200 : 0, { id, ...own } = customer;
    return Array.from({ length: Math.ceil(50 * Math.exp(0.5 * normal())) }, () => {
      const day = late + luck() * (360 - late), at = START + day * DAY, rows: Row[] = [["Order placed", at], ["Delivered", at + (1 + luck()) * DAY]];
      if (luck() < often) rows.push(["Returned", at + (4 + luck()) * DAY], ["Refunded", at + (6 + luck()) * DAY]);
      else rows.push(["Paid", at + (2 + pays * slower(customer, day) * Math.exp(0.3 * normal())) * DAY]);
      return { rows, own: { Customer: id, ...own } };
    });
  }).flat());
};
const told = (own: Log) => linesOf(reportSections(found(own)));
const KINDS = /Region|Segment|Size|Team/;
const board = ({ names, traces }: Log) => {
  const { table, running } = wholly(logCasesSlices(traces, names)), breakdowns = attributeBreakdowns(traces), groupings = wholly(groupingSlices(traces, table, breakdowns, { measure: calendarSeconds, clock: UTC_CLOCK, duration: longDuration, since: null, running }));
  return endBoardSentences(wholly(endBoardSlices(table, running, endGrouping(table, running)!, groupings, UTC_CLOCK, calendarSeconds, null, null, wholly(ownersSlices(traces, breakdowns)))), names).map(plainText);
};

describe("round RZ: whose cases they are", () => {
  const LUCK = [1, 2, 4, 6].map((seed) => orders(7_919 * seed));
  it("is read from the column the others go by", () => {
    const [{ traces }] = LUCK, owners = wholly(ownersSlices(traces, attributeBreakdowns(traces)))!;
    expect([owners.label, owners.count, [...owners.names]]).toEqual(["Customer", 160, ["Customer"]]);
    // Without a customer, or where nothing goes by it.
    const bare = traces.map((trace) => { const { Customer: _, ...attributes } = trace.attributes as Record<string, string>; return { ...trace, attributes }; }) as unknown as Trace[];
    expect(wholly(ownersSlices(bare, attributeBreakdowns(bare)))).toBeNull();
    const luck = dice(3), mixed = traces.map((trace) => ({ ...trace, attributes: { Customer: trace.attributes!.Customer, Region: luck() < 0.5 ? "North" : "South", Segment: luck() < 0.5 ? "Retail" : "Public" } })) as unknown as Trace[];
    expect(wholly(ownersSlices(mixed, attributeBreakdowns(mixed)))).toBeNull();
  });
  it("nothing is told of a region, a team or two of them that is only a few customers' luck", () => {
    for (const [at, own] of LUCK.entries()) {
      const lines = told(own);
      expect(lines.filter((line) => KINDS.test(line)), `log ${at}`).toEqual([]);
      // What stands behind it is.
      expect(lines.some((line) => /Customer “C1\d+”/.test(line)), `log ${at}`).toBe(true);
      expect(board(own).filter((line) => KINDS.test(line)), `log ${at}`).toEqual([]);
    }
  }, 30_000);
  it("nor on the board of ends that it changed for a region, as other customers came", () => {
    expect(board(orders(1_152_019)).filter((line) => KINDS.test(line))).toEqual([]);
  });
  it("but that a region returns three times as much is, and since when a segment pays later", () => {
    const own = orders(15_838, { returns: ({ Region }) => Region === "West" ? 3 : 1, slower: ({ Segment }, day) => Segment === "Retail" && day >= 180 ? 1.8 : 1 }), lines = told(own);
    expect(lines.some((line) => /^\d+% of the cases with Region “West” end with “Refunded”|Region “West”: \d+% of the/.test(line)), lines.join("\n")).toBe(true);
    expect(lines.some((line) => /^Since (Jul|Aug) 2024 cases with Segment “Retail” take/.test(line)), lines.join("\n")).toBe(true);
    expect(board(own).some((line) => /with Region “West”/.test(line))).toBe(true);
  });
  it("each finding by itself: one of a region goes, one that names the customer stays", () => {
    const own = LUCK[0], breakdowns = attributeBreakdowns(own.traces), asked = { traces: own.traces, breakdowns }, cases = wholly(logCasesSlices(own.traces, own.names)), rowOf = (key: string, value: string) => breakdowns.find((entry) => entry.key === key)!.values.find((row) => row.value === value)!;
    const customer = breakdowns.find(({ key }) => key === "Customer")!.values[0].value, places = (key: string, value: string) => Int32Array.from(own.traces.flatMap(({ attributes }, at) => attributes![key] === value ? [at] : []));
    const items = [["Region", "West"], ["Customer", customer]].map(([key, value]) => ({ key, level: "case", row: rowOf(key, value), step: null, cases: 9, held: 9 })) as never[], keys = (left: readonly { key: string }[]) => left.map(({ key }) => key);
    expect(keys(wholly(longerBeyondOwners(items, asked, calendarSeconds)))).toEqual(["Customer"]);
    expect(keys(wholly(outcomesBeyondOwners(items.map((item: object) => ({ ...item, step: own.names.indexOf("Refunded") })) as never[], asked, cases)))).toEqual(["Customer"]);
    expect(keys(wholly(waitsBeyondOwners(items.map((item: object) => ({ ...item, step: own.names.indexOf("Paid"), direction: "before", neighbour: null, onStep: false })) as never[], asked, cases.table, calendarSeconds)))).toEqual(["Customer"]);
    const pair = (key: string, value: string) => ({ causes: [{ kind: "value", key, words: value }, { kind: "value", key: "Size", words: "Large" }], ids: places(key, value), waits: { from: null, to: null } });
    expect(wholly(combinedBeyondOwners([pair("Region", "West"), pair("Customer", customer)] as never[], asked, cases, calendarSeconds)).map(({ causes: [cause] }) => "key" in cause && cause.key)).toEqual(["Customer"]);
  });
  it("three slow customers of a region's four are told by name, not as the region", () => {
    const luck = dice(41), own = log(Array.from({ length: 1_200 }, (_, id) => {
      const customer = id % 30, west = customer < 4, slow = customer < 3, at = START + id * 6 * HOUR;
      return { rows: [["Order placed", at], ["Paid", at + (slow ? 40 : 9) * (0.8 + 0.4 * luck()) * DAY]] as Row[], own: { Customer: `C${1000 + customer}`, Region: west ? "West" : customer < 17 ? "North" : "South", Segment: customer % 2 ? "Retail" : "Public" } };
    })), breakdowns = attributeBreakdowns(own.traces), labels = (items: readonly { label: string }[]) => items.map(({ label }) => label).join();
    expect(labels(durationStandOuts(own.traces, breakdowns, own.names, 5))).toContain("Region “West”");
    const kept = labels(wholly(longerCaseSlices({ traces: own.traces, breakdowns, activities: own.names })));
    const waits = labels(wholly(longerWaitSlices({ traces: own.traces, breakdowns, activities: own.names })));
    for (const told of [kept, waits]) {
      expect(told).toContain("Customer");
      expect(told).not.toContain("Region");
    }
  });
  it("few owners need more", () => {
    // Two sides of 40 owners, then of 4, each owner's ten cases alike: the same gap and the same spread.
    const sides = (each: number) => { const of = Int32Array.from({ length: 20 * each }, (_, at) => Math.floor(at / 10)); return { owners: { label: "Customer", names: new Set<string>(), of, count: 2 * each }, side: of.map((owner) => Number(owner >= each)), value: Float64Array.from(of, (owner) => Number(owner >= each) + (owner % 2 ? 0.4 : -0.4)) }; };
    const many = sides(40), few = sides(4), one = sides(1);
    expect(apartByOwner(many.owners, many.side, many.value)).toMatchObject({ gap: expect.closeTo(1), owners: 80, free: expect.closeTo(39) });
    expect(apartByOwner(many.owners, many.side, many.value)!.errors).toBeGreaterThan(10);
    expect(apartByOwner(few.owners, few.side, few.value)!.errors).toBeCloseTo(3.06, 1);
    expect([many, few, one].map(({ owners, side, value }) => beyondOwners(owners, side, value, 1))).toEqual([true, false, false]);
  });
});

/** Patients who come on set days of each week for `weeks` weeks, five hours each time. */
const patients = ({ days = (_: number): readonly number[] => [0, 2, 4], size = 60, weeks = 10, off = 0 } = {}) => {
  const luck = dice(23);
  return log(Array.from({ length: size }, (_, id) => ({ rows: [["Referred", START - 9 * DAY] as Row, ...Array.from({ length: weeks }, (_, week) => days(id).map((day): Row[] => {
    const at = START + (7 * week + day + (luck() < off ? 1 : 0)) * DAY + luck() * HOUR;
    return [["Arrived", at], ["Connected", at + (10 + 20 * luck()) * 60_000], ["Left", at + 5 * HOUR]];
  })).flat(2)] })));
};
describe("round RZ: steps on set days of the week", () => {
  it("are a rhythm", () => {
    expect(rhythms(patients())).toEqual(["Arrived three times a week 30"]);
    expect(rhythms(patients({ days: () => [1, 3] }))).toEqual(["Arrived twice a week 20"]);
    expect(rhythms(patients({ days: (id) => id % 2 ? [0, 2, 4] : [1, 4] }))[0]).toMatch(/^Arrived on set days of the week /);
    expect(rhythms(patients({ off: 0.4 }))).toEqual([]);
  });
  it("are told as no wait", () => {
    const lines = told(patients());
    expect(lines.some((line) => /^“Arrived” comes three times a week in each case: the time up to it, .* is no wait\./.test(line)), lines.join("\n")).toBe(true);
    expect(lines.filter((line) => /^Cases spend most time between “Left” and “Arrived”/.test(line))).toEqual([]);
  });
  it("make rounds of their own, as each is over long before the next", () => {
    const own = patients(), found = wholly(rhythmRoundSlices(flat(own)))!;
    expect([own.names[found.step], found.rounds, found.before, found.whole]).toEqual(["Arrived", 1_800, 60, 60]);
    // Not where they go on until the next one.
    const stays = log(patients().traces.map(({ events }) => ({ rows: events.map(({ activity, timestamp }, at): Row => [["Referred", "Arrived", "Connected", "Left"][activity as unknown as number], Date.parse(timestamp as string) + (at % 3 === 0 && at ? 36 * HOUR : 0)]) })));
    expect(rhythms(stays)[0]).toMatch(/three times a week/);
    expect(rounds(stays)).toBeNull();
    const html = renderToStaticMarkup(createElement(BurstsNotice, { data: dataOf(own), of: "Patient", log: "rz.csv", onApply: () => {}, onRounds: () => {} } as never)).replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
    expect(html).toContain("“Arrived” comes three times a week in each case");
    expect(html).toContain("are read as 1,800");
    expect(html).toContain("What comes before the first one is left out then.");
  });
});

describe("round RZ: a case for each round", () => {
  const rows = ["case,State,Since", "A,Signed,2025-03-01 08:00:00", "A,Billed,2025-03-03 08:00:00", "A,Paid,2025-03-05 08:00:00", "A,Billed,2025-04-03 08:00:00", "B,Signed,2025-03-02 08:00:00", "B,Billed,2025-03-04 08:00:00"], file = () => new File([rows.join("\n")], "rz.csv");
  const columns = { id: "case", step: "State", time: "Since" };
  it("begins with the first, where only rounds are asked for", async () => {
    const lines = async (whole: boolean) => (await (await fileWithRounds(file(), ",", { ...columns, whole }, "Billed", file())).file.text()).trim().split("\n");
    expect((await lines(true)).slice(1).map((row) => row.split(",")[1])).toEqual(["Billed", "Paid", "Billed", "Billed"]);
    expect(await lines(false)).toHaveLength(7);
  });
  it("also in XES, without the cases that have none", async () => {
    const event = (name: string, day: number) => `<event><string key="concept:name" value="${name}"/><date key="time:timestamp" value="2025-03-${String(day).padStart(2, "0")}T08:00:00Z"/></event>`, trace = (id: string, ...events: string[]) => `<trace><string key="concept:name" value="${id}"/>${events.join("")}</trace>`;
    const xes = new File([`<?xml version="1.0"?><log>${trace("A", event("Signed", 1), event("Billed", 3), event("Paid", 5), event("Billed", 13))}${trace("B", event("Signed", 2))}${trace("C")}</log>`], "rz.xes");
    const count = async (only?: boolean) => { const text = await (await xesWithRounds(xes, "Billed", xes, only)).text(); return [text.split("<trace>").length - 1, text.includes("Signed")]; };
    expect(await count(true)).toEqual([2, false]);
    expect(await count()).toEqual([5, true]);
  });
});

describe("round RZ: a step left out", () => {
  /** Bills paid and then the contract cancelled, as most are; `late`: so many cancelled before they were paid, or had nothing cancelled at all; and some reminded once more. */
  const bills = (late: number, cancelled: boolean) => {
    const ways: [number, string[]][] = [[900, ["Paid", "Cancelled", "Ended"]], [late, [...cancelled ? ["Cancelled"] : [], "Paid", "Ended"]], [40, ["First reminder", "Cancelled", "Second reminder", "Paid", "Ended"]], [24, ["Paid", "First reminder", "Second reminder"]], [2_000, ["Paid"]]];
    return log(ways.flatMap(([count, steps]) => Array.from({ length: count }, (_, id) => ({ rows: ["Billed", ...steps].map((name, at): Row => [name, START + (id / 10 + 2 * at) * DAY]) }))));
  };
  const leftOut = (own: Log) => wholly(skippedStepSlices(wholly(logCasesSlices(own.traces, own.names)), null)).filter(({ extra }) => !extra).map(({ step, then }) => `${own.names[step]}: ${own.names[then]}`);
  it("is none that was done before", () => {
    expect(leftOut(bills(60, false))).toEqual(["Cancelled: Second reminder"]);
    expect(leftOut(bills(60, true))).toEqual([]);
  });
});

describe("round RZ: what a case is worth", () => {
  it("is no name of the case", () => {
    for (const name of ["Order value EUR", "OrderValue", "order_total", "Order amount (USD)", "Auftragswert", "Auftragssumme", "Ticket price", "Fallkosten", "Order weight kg", "Order value net"]) expect(caseNamed(name), name).toBe(false);
    for (const name of ["Order", "Order no", "Order ID", "Case ID", "Order total number", "Ticket Key", "Auftragsnummer", "Case ref", "Work order"]) expect(caseNamed(name), name).toBe(true);
  });
  it("leaves the case to the column beside it", () => {
    const names = ["PO item", "Activity", "Timestamp", "User", "Order value EUR"], rows = Array.from({ length: 60 }, (_, at) => [`45000${100 + Math.floor(at / 4)}-10`, ["Create PO", "Approve", "Goods receipt", "Pay"][at % 4], `2025-01-${String(1 + at % 28).padStart(2, "0")} 08:00:00`, `u${at % 5}`, (137.5 + 91.3 * Math.floor(at / 4)).toFixed(2)]);
    expect(guessCsvRoles(names, rows).caseColumn).toBe("PO item");
  });
});
