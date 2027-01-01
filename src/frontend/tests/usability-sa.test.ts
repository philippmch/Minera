// Round SA: what a few of many customers or products make most of is told as that, and nothing is told in its place; and months that stood out only because
// of who ordered then are not told.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { noProcess } from "../src/booked-hours";
import { calendarSeconds } from "../src/calendar-seconds";
import { besideFewSlices, fewCases, fewNamed, fewOfManySlices, fewSentence, fewTable, fewWho, leftWithout, longerBesideFew, outcomesBesideFew, saidOfFew, thingsWords, waitsBesideFew, type FewOfMany } from "../src/few-of-many";
import { combinedSlices, fewSlices, longerCaseSlices, longerWaitSlices, outcomeSlices } from "../src/log-findings";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { inShort, reportSections, type ReportSection } from "../src/report";
import { outcomeStandOutSlices } from "../src/outcomes";
import { reportFindingSlices, reportTables } from "../src/report-findings";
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

/**
 * Orders of 200 customers, 30 each, of whom the first `few` have half of their orders returned and wait six days for their credit check; the others one in
 * twenty, and one day. All of the few order small amounts, as many others do, and most of what comes by fax is theirs. `region`: where the few are, "" for anywhere.
 */
const shop = ({ seed = 11, few = 8, often = 0.5, slow = 6, usual = 0.05, region = "", there = 0.05 } = {}) => {
  const luck = dice(seed), of = (...values: string[]) => values[Math.floor(luck() * values.length)];
  return log(Array.from({ length: 200 }, (_, customer) => {
    const theirs = customer < few, own = { Customer: `C${1000 + customer}`, Region: theirs && region ? region : of("North", "South", "East", "West"), Segment: of("Retail", "Public"), Size: theirs ? "Small" : of("Small", "Small", "Large", "Large", "Large") };
    return Array.from({ length: 30 }, () => {
      const at = START + luck() * 360 * DAY, checked = at + (theirs ? slow : 1) * (0.7 + 0.6 * luck()) * DAY, rows: Row[] = [["Order placed", at], ["Credit check", checked], ["Delivered", checked + (1 + luck()) * DAY]];
      if (luck() < (theirs ? often : own.Region === region ? there : usual)) rows.push(["Returned", checked + 4 * DAY], ["Refunded", checked + 6 * DAY]); else rows.push(["Paid", checked + (3 + 2 * luck()) * DAY]);
      return { rows, own: { ...own, Channel: luck() < (theirs ? 0.8 : 0.04) ? "Fax" : "Web" } };
    });
  }).flat());
};
const fewOf = (own: Log) => { const breakdowns = attributeBreakdowns(own.traces), cases = wholly(logCasesSlices(own.traces, own.names)); return { breakdowns, cases, few: wholly(fewOfManySlices(own.traces, cases, breakdowns, calendarSeconds)) }; };
const ids = (from: number, to: number) => Array.from({ length: to - from }, (_, at) => `C${1000 + from + at}`);

describe("round SA: a few of many", () => {
  const planted = shop(), { few, breakdowns, cases } = fewOf(planted), names = planted.names;
  it("are found, with what else they make most of", () => {
    expect(few).toHaveLength(1);
    const [one] = few;
    expect([one.key, one.level, one.distinct, one.ids.length]).toEqual(["Customer", "case", 200, 240]);
    expect(one.values.map(({ value }) => value).sort()).toEqual(ids(0, 8));
    expect(one.target).toEqual({ kind: "step", step: names.indexOf("Returned"), twin: names.indexOf("Refunded") });
    expect(one.held).toBe(planted.traces.slice(0, 240).filter(({ events }) => events.length === 5).length);
    expect(one.also!.target).toMatchObject({ kind: "wait", from: names.indexOf("Order placed"), to: names.indexOf("Credit check") });
    expect(one.also!.typical!.map((seconds) => Math.round(seconds / 86_400))).toEqual([6, 1]);
  });
  it("are told in a line, in short, in the report and as a sheet", () => {
    const line = plainText(fewSentence(few[0], names, longDuration));
    expect(line).toMatch(/^8 of the 200 customers make \d\d% of the cases that go through “Returned” and “Refunded”, though only 4% of/);
    expect(line).toMatch(/They also have \d+% of the longest waits from “Order placed” to “Credit check”/);
    const all = found(planted), short = inShort(all).shown.map(({ text }) => plainText(text));
    expect(short.filter((text) => text.startsWith("8 of the 200 customers"))).toHaveLength(1);
    const lines = told(planted);
    expect(lines).toContain("A few make much of it:");
    // Not one of them by name beside it, nor what comes mostly from them.
    expect(lines.filter((text) => /Customer “C100\d”|Size “Small”|Channel “(Fax|Web)”/.test(text) && !/took far longer than the others/.test(text))).toEqual([]);
    const table = JSON.stringify(reportTables(asking(planted), all, new Set(reportSections(all).map(({ id }) => id))).find(({ name }) => name === fewTable([], names, longDuration).name));
    for (const id of ids(0, 8)) expect(table).toContain(id);
  });
  it("hold what is told of other columns against the log without them", () => {
    const asked = { traces: planted.traces, breakdowns, activities: names }, keys = (found: readonly { key: string }[]) => found.map(({ key }) => key);
    // By itself the fax says as much as they do.
    expect(keys(wholly(outcomeStandOutSlices(planted.traces, cases, breakdowns)))).toContain("Channel");
    for (const find of [outcomeSlices, longerCaseSlices, longerWaitSlices]) expect(keys(wholly(find(asked) as never)), find.name).not.toContain("Channel");
    expect(wholly(combinedSlices(asked)).flatMap(({ causes }) => causes.map((cause) => "key" in cause ? cause.key : ""))).not.toContain("Channel");
    expect(wholly(fewSlices(asked))).toHaveLength(1);
    // Nor of hours booked, which are no process.
    const draw = dice(5), booked = planted.traces.slice(0, 2_000).map(({ events, ...trace }, at) => ({ ...trace, events: [0, 1, 2, 3].map((place) => ({ activity: place === 3 && at < 240 && at % 2 || draw() < 0.01 ? 3 : Math.floor(3 * draw()), resource: `P${at % 5}`, timestamp: new Date(START + (Math.floor(at / 10) + place) * DAY).toISOString(), attributes: { Hours: (1 + 3 * draw()).toFixed(2) } })) })) as unknown as Trace[];
    expect(noProcess(booked)).toBe(true);
    expect(wholly(fewOfManySlices(booked, wholly(logCasesSlices(booked, names)), attributeBreakdowns(booked), calendarSeconds))).toHaveLength(1);
    expect(wholly(fewSlices({ ...asked, traces: booked, breakdowns: attributeBreakdowns(booked) }))).toEqual([]);
  });
  it("can be kept by a click", () => {
    const kept = fewCases(few[0], planted.traces.length)!;
    expect(kept.count).toBe(240);
    expect((kept.request(planted.traces) as unknown as { row: { values: string[] } }).row.values.slice().sort()).toEqual(ids(0, 8));
    expect(fewNamed(few[0], 3)).toMatch(/^“C100\d”, “C100\d”, “C100\d” and 5 more$/);
  });
  it("are nobody where luck alone has it that some return more", () => {
    for (const seed of [11, 23, 37, 41, 59]) expect(fewOf(shop({ seed, few: 0 })).few, String(seed)).toEqual([]);
  });
  it("make most of the longest waits alone", () => {
    const { few: [one, ...more] } = fewOf(shop({ often: 0.05 }));
    expect(more).toEqual([]);
    expect(one.target.kind).toBe("wait");
    expect(plainText(fewSentence(one, names, longDuration))).toMatch(/^8 of the 200 customers (make|have) \d+% of the longest waits/);
  });
  it("are not told where it is their region", () => {
    const island = shop({ region: "Island", slow: 1 });
    expect(fewOf(island).few).toEqual([]);
    expect(told(island).some((line) => /Region “Island”/.test(line))).toBe(true);
    // All of them in the West, where the others do no such thing.
    expect(fewOf(shop({ region: "West", slow: 1 })).few).toHaveLength(1);
    const own = shop({ region: "West", few: 20, often: 0.5, there: 0.4, slow: 1 });
    expect(fewOf(own).few.filter(({ target }) => target.kind === "step")).toEqual([]);
    expect(told(own).some((line) => /Region “West”/.test(line))).toBe(true);
  });
  it("are read from numbers that name somebody, and once where two columns do", () => {
    const named = (keys: Record<string, (value: string) => string>) => fewOf({ ...planted, traces: planted.traces.map((trace) => { const { Customer, ...rest } = trace.attributes as Record<string, string>; return { ...trace, attributes: { ...rest, ...Object.fromEntries(Object.entries(keys).map(([key, of]) => [key, of(Customer)])) } }; }) as unknown as Trace[] }).few.map(({ key }) => key);
    const number = (value: string) => value.slice(1);
    expect(named({ "Customer no": number })).toEqual(["Customer no"]);
    expect(named({ "Order value": number })).toEqual([]);
    // Two customers each have a site.
    expect(named({ Customer: (value) => value, Site: (value) => `S${Math.floor(Number(number(value)) / 2)}` })).toHaveLength(1);
  });
  it("what is told of something else must be there without them", () => {
    const beside = wholly(besideFewSlices(planted.traces, cases, breakdowns, calendarSeconds)), step = names.indexOf("Refunded");
    const row = (key: string, value: string) => ({ key, level: "case", row: breakdowns.find((entry) => entry.key === key)!.values.find((one) => one.value === value)!, step }), keys = (left: readonly { key: string }[]) => left.map(({ key }) => key);
    expect(keys(wholly(beside.outcomes([row("Size", "Small"), row("Customer", "C1001")] as never[])))).toEqual(["Customer"]);
    expect(keys(wholly(beside.longer([{ ...row("Size", "Small"), step: null }] as never[])))).toEqual([]);
    expect(keys(wholly(beside.waits([{ ...row("Size", "Small"), step: names.indexOf("Credit check"), direction: "before", neighbour: null, onStep: false }] as never[])))).toEqual([]);
    const small = Int32Array.from(planted.traces.flatMap(({ attributes }, at) => attributes!.Size === "Small" ? [at] : []));
    expect(wholly(beside.late([{ ids: small, to: names.indexOf("Credit check"), then: step }] as never[]))).toEqual([]);
    expect(wholly(beside.week([{ kind: "step", ids: small, at: names.indexOf("Credit check"), step }] as never[]))).toEqual([]);
    expect(wholly(beside.combined([{ causes: [{ kind: "value", key: "Size", words: "" }], ids: small, comes: { step } }] as never[]))).toEqual([]);
  });
});

describe("round SA: the rules", () => {
  /** `own` values of ten cases that do it so often each, among `size` of which each does it `usual` times. */
  const who = (own: readonly number[], usual: (at: number) => number, size = 200, cases = 10) => fewWho(Array.from({ length: size }, () => cases), Array.from({ length: size }, (_, at) => own[at] ?? usual(at)));
  it("who they are", () => {
    const one = (at: number) => Number(at % 4 === 0);
    expect(who([8, 9, 7, 8, 6], one)).toEqual([1, 0, 3, 2, 4]);
    // Two are named by themselves, and a third of all is not a few.
    expect(who([10, 10], one)).toBeNull();
    expect(who(Array.from({ length: 70 }, () => 8), one)).toBeNull();
    // They make too little of it.
    expect(who([7, 7, 7], () => 1)).toBeNull();
    // Of too few values, or cases that do it.
    expect([19, 20].map((size) => who([25, 24, 23], one, size, 30)?.length)).toEqual([undefined, 3]);
    expect(who([9, 9, 9], () => 0)).toBeNull();
    // A step that all of theirs and none of the others come to is how it is laid out for them.
    expect(who([10, 10, 10, 10, 10], () => 0)).toBeNull();
    expect(who([10, 9, 9, 9, 9], () => 0)).toHaveLength(5);
  });
  it("who they are where values have more or fewer cases", () => {
    /** Values of `cases` cases of which `held` do it, `many` of each kind. */
    const mixed = (...kinds: readonly (readonly [many: number, cases: number, held: number])[]) => { const all = kinds.flatMap(([many, cases, held]) => Array.from({ length: many }, () => [cases, held])); return fewWho(all.map(([cases]) => cases), all.map(([, held]) => held))?.length; };
    expect(mixed([22, 3, 3], [30, 3, 1], [348, 3, 0])).toBe(22);
    // One in five is more than the others' one in sixteen, and no such habit as the first three's.
    expect(mixed([3, 1_000, 500], [1, 1_000, 200], [196, 1_000, 60])).toBeUndefined();
    expect(mixed([3, 1_000, 500], [1, 1_000, 40], [60, 1_000, 10])).toBe(3);
    // Too many of the values, or of the cases, or not often enough as much.
    expect(mixed([60, 5, 4], [140, 30, 1])).toBeUndefined();
    expect(mixed([5, 340, 300], [50, 20, 1], [145, 20, 0])).toBeUndefined();
    expect([1, 2].map((held) => mixed([5, 100, 95], [7, 100, 45], [188, 20, held]))).toEqual([12, undefined]);
    expect(mixed([12, 30, 12], [188, 20, 1])).toBe(12);
  });
  it("what is left without them", () => {
    const theirs = new Uint8Array(100).fill(1, 0, 10), side = Array.from({ length: 100 }, (_, at) => Number(at < 50)), value = (own: number, beside: number) => side.map((one, at) => at < 10 ? own : one ? Number(at % 10 < beside) : 0);
    expect(leftWithout(theirs, side, value(1, 0))).toBe(false);
    expect(leftWithout(theirs, side, value(1, 5))).toBe(true);
    // Hardly any of that side is another's.
    expect(leftWithout(theirs, side.map((one, at) => at < 12 ? 1 : one ? -1 : 0), side.map((_, at) => Number(at < 12)))).toBe(false);
    // And one of them that is told of nobody.
    expect(leftWithout(theirs, side.map(() => 1), value(1, 0))).toBe(true);
  });
  it("what is said of them already", () => {
    const item = { key: "Customer", values: [{ value: "A" }, { value: "B" }, { value: "C" }], target: { kind: "step", step: 3, twin: 4 } } as unknown as FewOfMany;
    expect([saidOfFew([item], "Customer", "A", [], [3]), saidOfFew([item], "Customer", "A", ["B"], [4]), saidOfFew([item], "Customer", "A", ["D"], [3]), saidOfFew([item], "Customer", "D", [], [3]), saidOfFew([item], "Region", "A", [], [3]), saidOfFew([item], "Customer", "A", [], [7]), saidOfFew(undefined, "Customer", "A", [], [3])]).toEqual([true, true, false, false, false, false, false]);
  });
  it("what is told of one of them beside that", () => {
    const row = { value: "A" }, wait = { kind: "wait", from: 1, to: 2, over: 60 }, few = [{ key: "Customer", values: [{ value: "A" }], target: { kind: "step", step: 3 }, also: { target: wait } }] as unknown as FewOfMany[];
    const outcome = (step: number, held: number, othersHeld: number) => ({ key: "Customer", row, step, held, cases: 10, othersHeld, others: 100 }), waits = (step: number, direction: string, neighbour: number | null) => ({ key: "Customer", row, step, direction, neighbour });
    // That more of theirs do it, and that fewer do something else; not that more do something else.
    expect(outcomesBesideFew(few, [outcome(3, 8, 5), outcome(5, 1, 90), outcome(6, 8, 5)] as never[]).map(({ step }) => step)).toEqual([6]);
    expect(waitsBesideFew(few, [waits(2, "before", 1), waits(2, "before", null), waits(1, "after", 2), waits(2, "before", 4), waits(2, "after", 3), waits(1, "before", 0)] as never[]).map(({ step, direction, neighbour }) => [step, direction, neighbour])).toEqual([[2, "before", 4], [2, "after", 3], [1, "before", 0]]);
    expect(longerBesideFew(few, [{ key: "Customer", row }, { key: "Region", row }] as never[])).toHaveLength(1);
  });
  it("what they are called", () => {
    expect(["Customer", "customer_id", "CustomerID", "Supplier no", "Branch", "Company", "case:Product"].map((key) => thingsWords(key, 1_497))).toEqual(["1,497 customers", "1,497 customers", "1,497 customers", "1,497 suppliers", "1,497 branches", "1,497 companies", "1,497 products"]);
    expect(thingsWords("Sachgebiet", 88)).toBe("88 values of “Sachgebiet”");
  });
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
describe("round SA: months that stood out and passed", () => {
  const MONTHS = /before and after/;
  it("are not told where it is who ordered then", () => {
    for (const seed of [7_919, 31_676, 55_433, 63_352]) expect(told(bursts(seed)).filter((line) => MONTHS.test(line)), String(seed)).toEqual([]);
  }, 30_000);
  it("but where all of them paid later then", () => {
    const lines = told(bursts(7_919, (day) => day >= 146 && day < 207 ? 3 : 1));
    expect(lines.some((line) => /^Cases started in Jun( to Jul)? 2024 took .* longer than those before and after/.test(line)), lines.join("\n")).toBe(true);
  });
  it("and where one customer did", () => {
    const own = bursts(7_919), luck = dice(5), [first] = own.traces, many = Array.from({ length: 1_200 }, (_, at) => { const day = 3 * at / 10, start = START + day * DAY; return { ...first, case_id: `M${at}`, attributes: { ...first.attributes, Customer: "C2000" }, events: first.events.map((event, place) => ({ ...event, timestamp: new Date(start + [0, 1, day >= 146 && day < 177 ? 30 : 8][place] * (0.8 + 0.4 * luck()) * DAY).toISOString() })) }; });
    const lines = told({ ...own, traces: [...own.traces, ...many] as unknown as Trace[] });
    expect(lines.some((line) => /^Cases with Customer “C2000” started in Jun 2024 took .* longer/.test(line)), lines.join("\n")).toBe(true);
  });
});
