// Round LM-C161: what goes wrong where a value is missing or where two things come together, and a table's time zones after a reload.
import { describe, expect, it } from "vitest";
import { attributeBreakdownSlices, findingColumns } from "../src/attribute-breakdown";
import { readAnalysisSetup } from "../src/analysis-file";
import { calendarSeconds } from "../src/calendar-seconds";
import { causeCasesWords, causeSentence, causeTable, combinedCauseSlices, saysPartOf } from "../src/combined-causes";
import { fileWithRowZones, fileWithRowZonesTurned, keptZones, readKeptZones, rememberZones, rowZonesText } from "../src/csv-row-zones";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { roundest } from "../src/number-bands";
import { logCasesSlices } from "../src/over-time";
import { reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2026, 0, 5), NAMES = ["Registered", "Checked", "Refused", "Accepted"];
/** The same numbers in every run, dealt as by chance. */
const dealer = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
interface Order { office: string; tariff: string; amount: number; meter: string; who: string; start: number; part: number }
interface Kind { seed?: number; size?: number; refused?: (order: Order) => number; waits?: (order: Order) => number; columns?: (order: Order, refused: boolean) => Record<string, string | undefined> }
/** Orders registered, checked by one of four, then refused or accepted: one in eight has no meter number. */
function log({ seed = 1, size = 1600, refused = () => 0.08, waits = () => 8, columns = () => ({}) }: Kind) {
  const chance = dealer(seed), pick = (list: readonly string[]) => list[Math.floor(chance() * list.length)], exp = (hours: number) => -Math.log(1 - chance()) * hours * HOUR;
  const traces = Array.from({ length: size }, (_, index) => {
    const part = chance(), order: Order = { office: pick(["Ulm", "Kassel", "Jena"]), tariff: pick(["Basic", "Green"]), amount: Math.round(50 + 900 * chance() ** 2), meter: chance() < 0.125 ? "" : `M${Math.floor(chance() * 1e7)}`, who: pick(["Ann", "Ben", "Cyd", "Dan"]), start: START + part * 200 * DAY, part };
    const no = chance() < refused(order), checked = order.start + exp(waits(order)), own = columns(order, no);
    return { case_id: `O-${index}`, attributes: { Office: order.office, Tariff: order.tariff, Amount: String(order.amount), ...(order.meter ? { "Meter number": order.meter } : {}), ...own },
      events: ([[0, order.start, "Desk"], [1, checked, order.who], [no ? 2 : 3, checked + exp(5), "Head"]] as const).map(([activity, time, resource]) => ({ activity, resource, timestamp: new Date(time).toISOString(), attributes: {} })) };
  }) as unknown as Trace[];
  return traces;
}
const found = (kind: Kind) => { const traces = log(kind); return wholly(combinedCauseSlices(traces, wholly(logCasesSlices(traces, NAMES)), findingColumns(traces, wholly(attributeBreakdownSlices(traces, {}))), UTC_CLOCK, calendarSeconds)); };
const said = (kind: Kind) => found(kind).map((item) => plainText(causeSentence(item, NAMES, longDuration)));

describe("the cases a value is missing in", () => {
  const gap: Kind = { refused: ({ meter }) => meter ? 0.05 : 0.7 };
  it("are told where most of them are refused", () => {
    const traces = log(gap), [item, ...more] = found(gap);
    expect(more).toEqual([]);
    expect(said(gap)[0]).toMatch(/^(6|7)\d% of the cases with no Meter number end with “Refused”, [4-7]% of the others\.$/);
    expect(causeCasesWords(item, NAMES)).toBe("cases with no Meter number");
    expect(Array.from(item.ids, (index) => traces[index].attributes!["Meter number"])).toEqual(traces.filter(({ attributes }) => !attributes!["Meter number"]).map(() => undefined));
  });
  it("are told where they wait longer, and with the columns missing in the same cases", () => {
    expect(said({ waits: ({ meter }) => meter ? 8 : 50 })[0]).toMatch(/^Cases with no Meter number typically wait 1\.\d days from “Registered” to “Checked”; the others \d(\.\d)? hours\.$/);
    expect(said({ ...gap, columns: ({ meter }) => meter ? { "Meter type": `T${meter.length}${meter.slice(-4)}` } : {} })[0]).toMatch(/with no Meter (number \(Meter type|type \(Meter number) missing too\) end with/);
  });
  it("are told where the value says there is none", () => {
    expect(said({ refused: ({ part }) => part * 10 % 1 < 0.15 ? 0.7 : 0.05, columns: ({ part }) => ({ Contract: part * 10 % 1 < 0.15 ? "n/a" : `K${Math.floor(part * 1e6)}` }) })[0]).toMatch(/with no Contract end with “Refused”/);
  });
  it("are not told of a column that is filled in once a case is refused, or that is there only since the middle", () => {
    expect(said({ refused: () => 0.3, columns: ({ part }, refused) => refused && part * 100 % 1 < 0.7 ? { "Refusal reason": `r${Math.floor(part * 40) % 4}` } : {} })).toEqual([]);
    for (let seed = 1; seed < 5; seed++) expect(said({ seed, refused: ({ part }) => part > 0.5 ? 0.35 : 0.05, columns: ({ part }) => part > 0.5 ? { Batch: `B${Math.floor(part * 1e6)}` } : {} })).toEqual([]);
  });
});

describe("two things that only matter together", () => {
  it("are told of two columns, with each alone beside them", () => {
    const pair: Kind = { refused: ({ office, tariff }) => office === "Ulm" && tariff === "Green" ? 0.5 : 0.07 }, [item, ...more] = found(pair);
    expect(more).toEqual([]);
    expect(said(pair)[0]).toMatch(/^[45]\d% of the cases with Tariff “Green” and Office “Ulm” end with “Refused”; with only (?:one of the two it is \d+%|the first of the two it is \d+%, with only the second \d+%)\.$/);
    const { cases, others, alone } = item.comes!;
    expect(cases + others).toBe(1600);
    expect(alone![0].cases + alone![1].cases).toBeLessThan(others);
    // Then neither is named alone.
    expect(saysPartOf(item, 2, { label: "Office “Ulm”" })).toBe(true);
    expect(saysPartOf(item, 2, { label: "Office “Jena”" })).toBe(false);
    expect(saysPartOf(item, 3, { label: "Office “Ulm”" })).toBe(false);
  });
  it("are told of who does a step, of the weekday and of an amount", () => {
    expect(said({ refused: ({ office, who }) => office === "Ulm" && who === "Ben" ? 0.6 : 0.07 })[0]).toMatch(/of the cases with Office “Ulm” where Ben does “Checked” end with “Refused”; with only (?:one of the two it is \d+%|the first of the two it is \d+%, with only the second \d+%)\.$/);
    expect(said({ refused: ({ tariff, start }) => tariff === "Green" && new Date(start).getUTCDay() === 5 ? 0.6 : 0.07 })[0]).toMatch(/of the cases with Tariff “Green” that start on a Friday end with “Refused”; /);
    expect(said({ refused: ({ office, amount }) => office === "Ulm" && amount >= 400 ? 0.6 : 0.07 })[0]).toMatch(/of the cases with Office “Ulm” and Amount of [34]\d0 or more end with “Refused”; /);
    expect(said({ waits: ({ office, tariff }) => office === "Ulm" && tariff === "Green" ? 60 : 8 })[0]).toMatch(/^Cases with Tariff “Green” and Office “Ulm” typically wait 1\.\d days from “Registered” to “Checked”; with only (?:one|the first) of the two it is \d(\.\d)? hours/);
  });
  it("are not told where each matters by itself, where two weeks make it, or where nothing does", () => {
    for (let seed = 1; seed < 5; seed++) {
      expect(said({ seed })).toEqual([]);
      expect(said({ seed, refused: ({ office }) => office === "Ulm" ? 0.35 : 0.08 })).toEqual([]);
      expect(said({ seed, refused: ({ office, tariff }) => 0.05 + (office === "Ulm" ? 0.2 : 0) + (tariff === "Green" ? 0.2 : 0) })).toEqual([]);
      expect(said({ seed, size: 4000, refused: ({ office, tariff, part }) => office === "Ulm" && tariff === "Green" && part > 0.4 && part < 0.46 ? 1 : 0.07 })).toEqual([]);
    }
  });
  it("are looked for in a column that is 0 in most cases", () => {
    // Between 0 and 0 there is no round number: it was looked for without end.
    expect(roundest(0, 0, 0)).toBeNull();
    expect(said({ columns: ({ part }) => ({ Discount: part * 10 % 1 < 0.4 ? String(Math.round(part * 1000) % 90 + 1) : "0" }) })).toEqual([]);
  });
});

it("a table has each finding with its cases and those with either thing alone", () => {
  const items = [...found({ refused: ({ meter }) => meter ? 0.05 : 0.7 }), ...found({ waits: ({ office, tariff }) => office === "Ulm" && tariff === "Green" ? 60 : 8 })], table = causeTable(items, NAMES, false), { columns } = table, rows = [...table.rows];
  expect(rows.map(([words, step]) => [words, step])).toEqual([["cases with no Meter number", "Refused"], ["cases with Tariff “Green” and Office “Ulm”", "Registered to Checked"], ["others with Tariff “Green”", "Registered to Checked"], ["others with Office “Ulm”", "Registered to Checked"]]);
  expect(rows.every((row) => row.length <= columns.length)).toBe(true);
  expect(rows[0][4]).toBeCloseTo(items[0].comes!.held / items[0].comes!.cases);
});

it("the report says a pair once, not each half of it as well", () => {
  const reportOf = (traces: Trace[]) => {
    const uses = (step: number) => traces.reduce((sum, { events }) => sum + events.filter(({ activity }) => activity === step).length, 0);
    const data = { dataset: "orders.csv", trace_count: traces.length, event_count: 3 * traces.length, activities: NAMES.map((name, at) => ({ name, count: uses(at), start_count: at ? 0 : traces.length, end_count: at > 1 ? uses(at) : 0, rework_cases: 0 })), edges: [], variants: [{ activities: [0, 1, 3], count: uses(3) }, { activities: [0, 1, 2], count: uses(2) }], resources: { resources: [] }, traces } as unknown as MineraExport;
    const sections = reportSections(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null })));
    return (id: string) => JSON.stringify(sections.find((section) => section.id === id)?.blocks);
  };
  const report = reportOf(log({ refused: ({ office, tariff }) => office === "Ulm" && tariff === "Green" ? 0.6 : 0.07 })), short = report("summary");
  expect(short).toMatch(/of the cases .{0,20}Tariff “Green”.{0,30}Office “Ulm”.{0,10} end with “Refused”/);
  expect(short.match(/ends? with “Refused”/g)).toHaveLength(1);
  expect(report("differences")).toContain("Where two things come together:");
});

describe("how a table's time zones were read", () => {
  const wall = (time: number, zone: string) => new Intl.DateTimeFormat("sv-SE", { timeZone: zone, dateStyle: "short", timeStyle: "medium" }).format(time), PLACES = ["Europe/Berlin", "America/Denver", "Asia/Manila"];
  const table = () => new File([`Ticket,Action,Changed,Time zone\n${Array.from({ length: 60 }, (_, index) => [`T${index >> 2}`, `Step ${index % 4}`, wall(START + index * 5.3 * HOUR, PLACES[index % 3]), PLACES[index % 3]].join(",")).join("\n")}\n`], "log.csv", { type: "text/csv" });
  it("is still known after a reload, so that they can be read the other way", async () => {
    const file = table(), text = await file.text(), result = (await fileWithRowZones(file, text, false))!;
    // What a reload leaves: the file's bytes, and what the browser kept as plain data.
    const again = new File([await result.text()], "log.csv"), kept = readKeptZones(JSON.parse(JSON.stringify(keptZones(result).zones)));
    expect(rowZonesText(again)).toBeNull();
    rememberZones(again, kept!);
    expect(rowZonesText(again)).toBe(rowZonesText(result));
    expect(await (await fileWithRowZonesTurned(again, ",")).text()).toBe(await (await fileWithRowZonesTurned(result, ",")).text());
  });
  it("is read from a saved analysis, and left out where it is not one", async () => {
    expect(keptZones(new File(["a"], "a.csv"))).toEqual({});
    for (const value of [null, 3, {}, { times: [], labels: [] }, { times: [{ time: 1 }], labels: [] }, { times: [{ time: "a", zone: "b" }], labels: [1] }]) expect(readKeptZones(value)).toBeUndefined();
    const file = table(), result = (await fileWithRowZones(file, await file.text(), false))!, { zones } = keptZones(result);
    const setup = readAnalysisSetup(JSON.stringify({ minera: "analysis", version: 1, log: "log.csv", zones }));
    expect("zones" in setup && setup.zones).toEqual(zones);
  });
});
