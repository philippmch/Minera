// Round SB: offices put together or split are read as one, refused applications are over, that all cases take longer is held against whose cases came, a repair is
// no lift, one of many lifts is told for nothing its kind does, and the report shows its lines while it is written.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, type DurationStandOut, type WaitStandOut } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { guessCsvRoles } from "../src/csv-column-guess";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { beyondKind, eachOfOneSlices } from "../src/own-kind";
import { longerBeyondKind, waitsBeyondKind } from "../src/owners-luck";
import { firstSections, inShort, inShortSoFar, inShortSoon, reportSections, type ReportFindings, type ReportSection, type SummaryItem } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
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
const asking = (own: Log) => ({ data: dataOf(own), traces: own.traces, whole: undefined, working: { on: false, text: "" }, map: null, mapNote: null }) as never;
const found = (own: Log) => wholly(reportFindingSlices(asking(own)));
const linesOf = (sections: readonly ReportSection[]) => [...new Set(sections.flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item)) : block.kind === "text" ? [plainText(block.text)] : [])))];

const told = (own: Log) => linesOf(reportSections(found(own)));


/** Applications at offices over a year: an office's cases stand under another from `day` 180 on (`renamed`), are decided after `wait` days there since then, and `lost` of them are. */
const offices = ({ renamed, wait = () => 4, lost = () => 0.03, names = ["Nord", "Hafen", "Mitte", "Ost", "West", "Altona"], seed = 77, column = "Office", cases = 4_000 }: { renamed: (name: string, luck: () => number) => string; wait?: (name: string, late: boolean) => number; lost?: (name: string, late: boolean) => number; names?: string[]; seed?: number; column?: string; cases?: number }) => {
  const luck = dice(seed);
  return log(Array.from({ length: cases }, (_, at) => {
    const day = 360 * at / cases + luck(), late = day >= 180, was = names[Math.floor(luck() * names.length)], name = late ? renamed(was, luck) : was, start = START + day * DAY;
    const drafted = start + (1 + luck() + wait(was, late) * (0.6 + 0.8 * luck())) * DAY, rows: Row[] = [["Received", start], ["Checked", start + (0.5 + luck() / 2) * DAY], ["Drafted", drafted]];
    rows.push(luck() < lost(was, late) ? ["Lost", drafted + DAY] : ["Sent", drafted + DAY]);
    return { rows, own: { [column]: name, Kind: luck() < 0.5 ? "New" : "Renewal" } };
  }));
};

const SINCE = /^Since |place of/;
const since = (own: Log) => told(own).filter((line) => SINCE.test(line));

describe("round SB: values that stand in place of others", () => {
  it("offices put together are one part of the log, before that day and since", () => {
    const lines = since(offices({ renamed: (name) => ["Nord", "Hafen"].includes(name) ? "Nord-Hafen" : name, wait: (name, late) => late && ["Nord", "Hafen"].includes(name) ? 12 : 4 }));
    expect(lines.some((line) => /Office “Nord-Hafen” \(before Jul 2024 “(Nord|Hafen)” and “(Nord|Hafen)”\) take \d.* longer/.test(line)), lines.join("\n")).toBe(true);
    expect(lines.filter((line) => /make up (none|under 1%)/.test(line))).toEqual([]);
  });
  it("and told as that where nothing else is different", () => {
    const lines = since(offices({ renamed: (name) => ["Nord", "Hafen"].includes(name) ? "Nord-Hafen" : name }));
    // In short, and with its figures.
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(/^Since Jul 2024 Office “Nord-Hafen” stands in place of “Hafen” and “Nord”\. \d\d% of the cases have it, \d\d% before\./);
    const split = since(offices({ renamed: (name, luck) => name === "Mitte" ? luck() < 0.5 ? "Mitte A" : "Mitte B" : name }));
    expect(split).toHaveLength(2);
    expect(split[1]).toMatch(/Office “Mitte [AB]” and “Mitte [AB]” stand in place of “Mitte”/);
  });
  it("but no new version, nor an office whose cases the others take", () => {
    expect(since(offices({ column: "App version", names: ["2.1", "2.2"], renamed: () => "3.0" })).filter((line) => /place of/.test(line))).toEqual([]);
    expect(since(offices({ renamed: (name, luck) => name === "Nord" ? ["Mitte", "Ost", "West", "Altona", "Hafen"][Math.floor(luck() * 5)] : name })).filter((line) => /place of/.test(line))).toEqual([]);
    // One closes and a small one opens that day.
    expect(since(offices({ renamed: (name, luck) => name === "Nord" ? luck() < 0.25 ? "Kiosk" : ["Mitte", "Ost", "West", "Altona", "Hafen"][Math.floor(luck() * 5)] : name })).filter((line) => /place of/.test(line))).toEqual([]);
    // One closes in April, another opens in July.
    const later = offices({ renamed: (name) => name === "Nord" ? "Harburg" : name }), gone = later.traces.filter(({ attributes }, at) => !(attributes as Record<string, string>).Office.startsWith("Nord") || at < 1_000);
    expect(since({ ...later, traces: gone }).filter((line) => /place of/.test(line))).toEqual([]);
  });
});

describe("round SB: refused applications", () => {
  /** Applications decided and written to: `back` of the refused come back with an appeal, all granted go on to the payment. */
  const benefits = (back: number, onToPaid = 0) => {
    const luck = dice(91);
    return log(Array.from({ length: 3_000 }, (_, at) => {
      const start = START + at * 3 * HOUR, refused = luck() < 0.2, days = (own: number) => start + (own + luck()) * DAY, rows: Row[] = [["Applied", start], ["Checked", days(2)], [refused ? "Refused" : "Granted", days(6)], ["Letter sent", days(8)]];
      if (!refused) rows.push(["Paid", days(12)]); else if (luck() < back) rows.push([luck() < onToPaid ? "Paid" : "Appeal", days(12)]);
      return { rows };
    }));
  };
  const early = (own: Log) => told(own).filter((line) => /stops? early|stops? at a step/.test(line));
  it("are over with their letter, though one in four comes back", () => expect(early(benefits(0.25))).toEqual([]));
  it("but not where most come back", () => expect(early(benefits(0.7))).toHaveLength(1));
  it("nor where they go on to what all the others do", () => expect(early(benefits(0.4, 1))).toHaveLength(1));
});

/** Orders of 160 customers who each order within 60 days, and pay sooner or later by nature; `slow`: how much later those of a day do. */
const bursts = (seed: number, slow: (day: number, team: string) => number = () => 1) => {
  const luck = dice(seed), normal = () => Math.sqrt(-2 * Math.log(luck())) * Math.cos(2 * Math.PI * luck()), of = (...values: string[]) => values[Math.floor(luck() * values.length)];
  return log(Array.from({ length: 160 }, (_, at) => {
    const own = { Customer: `C${1000 + at}`, Region: of("North", "South", "East", "West"), Segment: of("Retail", "Retail", "Public"), Team: `Team ${1 + Math.floor(luck() * 3)}` }, pays = 9 * Math.exp(0.5 * normal()), late = luck() * 300;
    return Array.from({ length: Math.ceil(40 * Math.exp(0.4 * normal())) }, () => {
      const day = late + luck() * 60, start = START + day * DAY;
      return { rows: [["Order placed", start], ["Delivered", start + (1 + luck()) * DAY], ["Paid", start + (2 + pays * slow(day, own.Team) * Math.exp(0.3 * normal())) * DAY]] as Row[], own };
    });
  }).flat());
};
describe("round SB: a change of the whole log", () => {
  const whole = (own: Log) => told(own).filter((line) => /^Since .*cases take .*They spend/.test(line)), CHANCE = "That may only be whose cases came then: counted by Customer, it is within chance.", short = (own: Log) => inShort(found(own)).shown.map(({ text }) => plainText(text)).filter((line) => /^Since .*cases take/.test(line));
  it("that is within what whose cases came makes says so, and is not among the first lines", () => {
    for (const seed of [39_595, 55_433]) {
      const own = bursts(seed), lines = whole(own);
      expect(lines, String(seed)).toHaveLength(1);
      expect(lines[0].endsWith(CHANCE)).toBe(true);
      expect(short(own)).toEqual([]);
    }
  });
  it("where all of them pay later it does not", () => {
    const own = bursts(7_919, (day) => day >= 180 ? 1.8 : 1), lines = whole(own);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.filter((line) => line.includes("within chance"))).toEqual([]);
    expect(short(own)).toHaveLength(1);
  });
});

describe("round SB: what is asked for, and what it is about", () => {
  /** 300 requests of 40 things, four steps each. */
  const guess = (request: string, thing: string, each = 1) => { const luck = dice(7), rows = Array.from({ length: 300 }, (_, at) => { const of = `L${100 + Math.floor(luck() * 40)}`; return Array.from({ length: 4 }, (_, step) => [`SR${10_000 + Math.floor(at / each)}`, ["Received", "Assigned", "Repaired", "Closed"][step], new Date(START + at * HOUR + step * DAY).toISOString(), each > 1 ? `${of}` : of]); }).flat(); return guessCsvRoles([request, "event", "created_at", thing], rows).caseColumn; };
  it("a repair is the case, not the lift", () => {
    expect(guess("service_request", "lift_id")).toBe("service_request");
    expect(guess("Claim", "Policy No")).toBe("Claim");
    expect(guess("Störung", "Anlagen-Nr")).toBe("Störung");
  });
  it("but an order, whose invoice that is", () => expect(guess("Invoice", "PO number")).toBe("PO number"));
});

describe("round SB: one of many of a kind", () => {
  /** Repairs of 400 lifts, 12 each: those on demand are billed, those under a contract closed. In the South approvals take nine days. */
  const lifts = (own = -1) => {
    const luck = dice(17);
    return log(Array.from({ length: 400 }, (_, lift) => {
      const demand = lift % 5 < 2, south = lift % 4 === 0, bad = lift === own;
      return Array.from({ length: bad ? 40 : 12 }, () => {
        const start = START + luck() * 300 * DAY, rows: Row[] = [["Called", start], ["Repaired", start + (1 + luck()) * DAY], ["Approved", start + (3 + (south ? 9 * luck() : 0.5 * luck())) * DAY]];
        if (bad ? luck() < 0.9 : luck() < 0.03) rows.push(["Called again", start + 13 * DAY]);
        rows.push([demand ? "Paid" : "Closed", start + (14 + luck()) * DAY]);
        return { rows, own: { "Lift ID": `L${1000 + lift}`, Agreement: demand ? "On demand" : "Contract", Region: ["South", "North", "East", "West"][lift % 4] } };
      });
    }).flat());
  };
  it("is not told for what all of its kind do", () => {
    const lines = told(lifts());
    expect(lines.filter((line) => /L1\d\d\d/.test(line))).toEqual([]);
    expect(lines.some((line) => /Region “South”/i.test(line))).toBe(true);
  });
  it("but for what it does itself", () => expect(told(lifts(7)).some((line) => /“L1007”/.test(line) && /Called again/.test(line))).toBe(true));
  it("nor for how long it takes and waits as they do, but its numbers are no names", () => {
    const own = lifts(), breakdowns = attributeBreakdowns(own.traces), log = { traces: own.traces, breakdowns }, table = wholly(logCasesSlices(own.traces, own.names)).table, entry = (key: string) => breakdowns.find((one) => one.key === key)!;
    const [from, to] = ["Repaired", "Approved"].map((name) => own.names.indexOf(name)), south = entry("Lift ID").values.find(({ value }) => Number(value.slice(1)) % 4 === 0)!, about = (key: string, row: unknown) => ({ key, level: "case", row, step: to, direction: "before", neighbour: from, label: key }) as unknown as WaitStandOut;
    expect(wholly(waitsBeyondKind([about("Lift ID", south), about("Region", entry("Region").values[0])], log, table, calendarSeconds)).map(({ key }) => key)).toEqual(["Region"]);
    // In the South cases last until December.
    const long = own.traces.map((trace) => (trace.attributes as Record<string, string>).Region === "South" ? { ...trace, events: trace.events.map((event, at) => at < 2 ? event : { ...event, timestamp: new Date(START + (330 + at) * DAY).toISOString() }) } : trace) as unknown as Trace[], columns = attributeBreakdowns(long);
    const slow = columns.find(({ key }) => key === "Lift ID")!.values.find(({ value }) => Number(value.slice(1)) % 4 === 0)!, lasts = { key: "Lift ID", level: "case", row: slow, label: "Lift", step: null } as unknown as DurationStandOut;
    expect(wholly(longerBeyondKind([lasts], { traces: long, breakdowns: columns }, calendarSeconds))).toEqual([]);
    // All that costs 500 or more is in the South, as much else is: a range of numbers is no one of many.
    const priced = own.traces.map((trace, at) => ({ ...trace, attributes: { ...trace.attributes, Price: String((Math.floor(at / 12) % 8 ? 1 : 500) + Math.floor(at / 12) / 1_000) } })) as unknown as Trace[], prices = attributeBreakdowns(priced), price = prices.find(({ key }) => key === "Price")!, dear = price.values.at(-1)!;
    expect([price.distinct > 24, Boolean(dear.band)]).toEqual([true, true]);
    expect(wholly(waitsBeyondKind([about("Price", dear)], { traces: priced, breakdowns: prices }, table, calendarSeconds))).toHaveLength(1);
  });
  it("a kind is what each of them has one of", () => {
    const own = Int32Array.from({ length: 400 }, (_, at) => at % 100), kind = own.map((lift) => lift % 3), any = own.map((_, at) => at * 7 % 11 % 3);
    expect(wholly(eachOfOneSlices(own, 100, kind, 3))).toBe(true);
    expect(wholly(eachOfOneSlices(own, 100, any, 3))).toBe(false);
    // An order's number is there once.
    expect(wholly(eachOfOneSlices(own.map((_, at) => at), 400, kind, 3))).toBe(false);
    // Hardly any returned: that most of each customer's were not says nothing of the customer.
    expect(wholly(eachOfOneSlices(own, 100, own.map((_, at) => Number(at % 37 === 0)), 2))).toBe(false);
  });
  it("and luck among so many counts", () => {
    // 7 of its 12 do, 9% of all, 20% of its kind.
    const side = new Int8Array(1_212).map((_, at) => Number(at < 12)), kind = side.map((_, at) => Number(at < 312)), value = side.map((_, at) => Number(at < 7 || at >= 12 && at < 312 && at % 5 === 0 || at >= 312 && at % 20 === 0));
    expect(beyondKind(kind, side, value, true, 1)).toBe(true);
    expect(beyondKind(kind, side, value, true, 400)).toBe(false);
  });
});

describe("round SB: the report while it is written", () => {
  it("shows the lines of In short that are found already", () => {
    const own = offices({ renamed: (name) => name, wait: (name) => name === "Nord" ? 12 : 4 }), firsts: ReportFindings[] = [], stages: SummaryItem[][] = [];
    const all = wholly(reportFindingSlices(asking(own), (now) => firsts.push(now), (now) => { stages.push(inShortSoFar(now, stages.at(-1) ?? inShortSoon(firsts.at(-1)!))); }));
    const summary = (lines?: readonly SummaryItem[]) => firstSections(firsts[0], lines).find(({ id }) => id === "summary")!.blocks.map(({ kind }) => kind);
    expect(summary()).toEqual(["figures"]);
    expect(summary(stages.at(-1))).toEqual(["figures", "list"]);
    const last = stages.at(-1)!.map(({ text }) => plainText(text)), whole = [...inShort(all).shown, ...inShort(all).shown].map(({ text }) => plainText(text));
    expect(last.length).toBeGreaterThan(1);
    for (const line of last) expect(whole.some((other) => other.startsWith(line.slice(0, 40))), line).toBe(true);
  });
});
