// Round SE: several lines of one cause are one line; what stands out fills the first lines; a step done twice in a case is no finding "at these hours";
// what nearly all do with or without a value is none; and bags that go by courier are said to have been left behind.
import { describe, expect, it } from "vitest";
import { calendarSeconds } from "../src/calendar-seconds";
import { endGrouping, type Grouping } from "../src/case-groups";
import { causeSentence, type CombinedCause } from "../src/combined-causes";
import { endBoardSentences, endBoardSlices, type EndBoard } from "../src/how-they-end";
import { plainText } from "../src/log-parts";
import { UTC_CLOCK } from "../src/log-clock";
import { toldOnce } from "../src/one-story";
import { oneThing } from "../src/one-thing";
import { reportSections, inShort, type ReportSection, type SummaryItem } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";
import { inRangeTold, oddLines, type OddCases } from "../src/usual-lines";
import { weekTimeSlices } from "../src/week-times";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2024, 0, 8, 6);
type Row = readonly [step: string, at: number, who?: string | null, its?: Record<string, string>];
const log = (cases: readonly { rows: readonly Row[]; more?: Record<string, string>; own?: Record<string, string> }[]) => {
  const names = [...new Set(cases.flatMap(({ rows }) => rows.map(([name]) => name)))];
  const traces = cases.map(({ rows, more = {}, own = {} }, id) => ({ case_id: `C${id}`, attributes: own, events: [...rows].sort((a, b) => a[1] - b[1]).map(([name, at, who, its]) => ({ activity: names.indexOf(name), resource: who ?? null, timestamp: new Date(at).toISOString(), attributes: { ...more, ...its } })) }) as unknown as Trace);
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
const short = (own: Log) => inShort(found(own)).shown.map((item) => plainText("text" in item ? item.text : item));

describe("round SE: steps that nearly the same cases go through are one thing", () => {
  const steps = (...names: string[]) => names.map((name) => ({ name })), paths = (...all: [count: number, ...activities: number[]][]) => all.map(([count, ...activities]) => ({ count, activities }));
  it("with the one that comes first for all of them", () => {
    const thing = oneThing({ activities: steps("In", "Left behind", "Rebooked", "Courier", "Damaged", "Out"), variants: paths([900, 0, 5], [60, 0, 1, 2, 3], [3, 0, 1, 2], [40, 0, 4, 5]) });
    expect([0, 1, 2, 3, 4, 5].map(thing.first)).toEqual([0, 1, 1, 1, 4, 5]);
    expect([thing.same(2, 3), thing.same(1, 4), thing.same(0, 5)]).toEqual([true, false, false]);
  });
  it("but not where a third of them go another way, nor what most cases do", () => {
    const thing = oneThing({ activities: steps("In", "Asked", "Refused", "Out"), variants: paths([700, 0, 3], [200, 0, 1, 2, 3], [100, 0, 1, 3]) });
    expect([thing.same(1, 2), thing.same(0, 3)]).toEqual([false, false]);
  });
});

describe("round SE: what several lines say of one cause", () => {
  const NAMES = ["Received", "Rejected", "Authorization asked", "Sold", "Submitted"];
  const variants = [{ count: 800, activities: [0, 4, 3] }, { count: 100, activities: [0, 4, 1, 2, 4, 3] }], thing = oneThing({ activities: NAMES.map((name) => ({ name })), variants });
  const change: SummaryItem = { at: { view: "timing", kind: "news" }, text: ["Since July 2025 ", { b: "9% of the cases with payer “North”" }, " go through “Rejected”, 1% before."] };
  const fresh: SummaryItem = { at: { view: "timing", kind: "news" }, text: ["“Authorization asked” is new."] }, again: SummaryItem = { at: { view: "dfg", kind: "here" }, text: ["11% of the cases do a step more than once."] };
  const pair = (alone: number): CombinedCause => ({ ids: new Int32Array(0), causes: [{ kind: "value", key: "payer", words: "“North”" }, { kind: "value", key: "drug", words: "“Brand”" }], comes: { step: 1, held: 90, cases: 100, othersHeld: 10, others: 800, alone: [{ held: alone, cases: 300 }, { held: 5, cases: 400 }] } } as unknown as CombinedCause);
  const ask = (items: SummaryItem[], more: Partial<Parameters<typeof toldOnce>[1]> = {}) => toldOnce(items, { names: NAMES, thing, combined: [], newStep: null, isChange: (item) => item === change, duration: String, ...more }, variants);
  it("a step that is new with it stands in the line that says since when", () => {
    expect(ask([change, fresh], { newStep: { item: fresh, step: 2 } }).map(({ text }) => plainText(text))).toEqual(["Since July 2025 9% of the cases with payer “North” go through “Rejected”, 1% before. With it came the new step “Authorization asked”."]);
  });
  it("and one of other cases keeps its own", () => {
    expect(ask([change, fresh], { newStep: { item: fresh, step: 3 } })).toEqual([change, fresh]);
  });
  it("that those cases do a step again is for the report", () => {
    expect(ask([change, again], { repeat: { item: again, step: 4 } }).map(({ at }) => at!.kind)).toEqual(["news", "minor"]);
    expect(ask([change, again], { repeat: { item: again, step: 0 } }).map(({ at }) => at!.kind)).toEqual(["news", "here"]);
  });
  it("with what else it happens only stands there too, and not where it happens without", () => {
    const line = (item: CombinedCause): SummaryItem => ({ at: { view: "log", kind: "plain" }, text: [...causeSentence(item, NAMES, String)] }), only = pair(1), also = pair(60);
    expect(ask([change, line(only)], { combined: [only] }).map(({ text }) => plainText(text))).toEqual(["Since July 2025 9% of the cases with payer “North” go through “Rejected”, 1% before. Only those with drug “Brand” do."]);
    expect(ask([change, line(also)], { combined: [also] })).toHaveLength(2);
  });
  it("nothing is touched where no line tells of a change", () => {
    expect(ask([fresh, again], { newStep: { item: fresh, step: 2 }, repeat: { item: again, step: 4 }, combined: [pair(0)] })).toEqual([fresh, again]);
  });
});

describe("round SE: whose cases leave the usual way", () => {
  it("a number within those a line tells of is not told again", () => {
    for (const [line, value, within] of [
      ["22% of the cases with connection min under 50 go through “Left behind”", "35", true], ["22% of the cases with connection min under 50 go through “Left behind”", "80", false],
      ["Cases with amount of 1,500 or more take longer", "2000", true], ["Cases with amount of 1,500 or more take longer", "1000", false],
      ["25% of the cases with amount of 150 USD or more end with “Returned”", "200", true], ["18% of the cases with amount in $50 – $90 end with “Returned”", "90.00", true], ["Cases with amount in 150 – 199 take longer", "180", true], ["Cases with amount in 150 – 199 take longer", "210", false], ["Cases with amount in 150 – 199 take longer", "", false], ["Cases with amount in 150 – 199 take longer", "North", false],
    ] as const) expect(inRangeTold(line, line.includes("amount") ? "amount" : "connection min", value), `${line}: ${value}`).toBe(within);
  });
  const odd = { kind: "way", cases: Array.from({ length: 89 }, (_, at) => at), of: 1_000, often: { label: "Carrier", value: "K24", broken: 20, of: 100, others: { broken: 69, of: 900 } }, over: null } as unknown as OddCases;
  const cases = { count: 9 } as unknown as SummaryItem["cases"], does: SummaryItem = { at: null, text: [{ b: "9% of the " }, "cases with ", { b: "Carrier “K24”" }, " go through “Damaged”, 1% of the others."], cases }, waits: SummaryItem = { at: null, text: ["Cases with ", { b: "Carrier “K24”" }, " typically wait 3 days."], cases };
  it("nor is that those with such a number leave the way", () => {
    const short = { ...odd, often: { ...odd.often, label: "minutes", value: "35" } } as OddCases, line = (text: string): SummaryItem => ({ at: null, text: [text] });
    expect(oddLines([short], [line("22% of the cases with minutes under 50 go through “Left behind”, 1% of the others.")])).toEqual([]);
    expect(oddLines([short], [line("22% of the cases with minutes under 30 go through “Left behind”, 1% of the others.")])).toHaveLength(1);
  });
  it("what its cases do instead is told where it is known", () => {
    expect(oddLines([odd], [], { besides: [waits, does] })).toEqual([does]);
    expect(plainText(oddLines([odd], [], { besides: [waits] })[0].text)).toBe("8.9% of the cases do not go the usual way: 20% of those with Carrier “K24”, 7.7% of the others.");
    expect(oddLines([odd], [does], { besides: [does] })).toEqual([]);
  });
});

describe("round SE: an end that says little by its name", () => {
  const NAMES = ["Checked in", "Left behind", "Delivered to address", "On belt"];
  const board = (through?: number): EndBoard => ({ ends: [{ id: "a", name: "On belt", step: 3 }, { id: "b", name: "Delivered to address", step: 2, ...(through !== undefined && { through }) }], all: { name: "All cases", over: 1_000, cases: [930, 70] }, running: 0, periods: [], changes: [], together: [], told: [[0, 1]],
    values: [{ name: "35", by: "min", column: "min", id: "35", words: "cases with min “35”", over: 200, cases: [150, 50], apart: [1], others: { over: 800, cases: [780, 20] } }] } as unknown as EndBoard);
  it("is told with what went wrong before it", () => {
    expect(plainText(endBoardSentences(board(1), NAMES)[1])).toBe("25% of the cases with min “35” end with “Delivered to address” after “Left behind”, 3% of the others.");
    expect(plainText(endBoardSentences(board(), NAMES)[1])).toBe("25% of the cases with min “35” end with “Delivered to address”, 3% of the others.");
  });
});

/** Visits that end at home, or (a `part` of those of level 2, 1% of the others) in a ward after a bed was asked for: what the board of ends says of it. */
const wardLines = (part: number): string => {
  const NAMES = ["Registered", "Bed asked for", "Moved to ward", "Went home"], LEVELS = ["1", "2", "3", "4"], luck = dice(91), of = Array.from({ length: 2_000 }, () => Math.floor(luck() * 4));
  const traces = of.map((level, id) => ({ case_id: `V-${id}`, attributes: {}, events: [0, ...(luck() < (level === 1 ? part : 0.01) ? [1, 2] : [3])].map((activity, hour) => ({ activity, timestamp: new Date(START + id * HOUR + hour * HOUR).toISOString() })) })) as unknown as Trace[], { table } = wholly(logCasesSlices(traces, NAMES, null));
  const levels: Grouping = { id: "case:Level", label: "Level", column: true, placesOf: (index, into) => into(of[index]), groups: LEVELS.map((value, place) => ({ id: value, cases: 0, holds: (index) => of[index] === place, name: { short: value, words: `cases with Level “${value}”` } })) }, running = new Uint8Array(table.ids.length);
  return endBoardSentences(wholly(endBoardSlices(table, running, endGrouping(table, running)!, [levels], UTC_CLOCK, calendarSeconds)), NAMES).map(plainText).join("\n");
};
describe("round SE: what brought the cases to an end", () => {
  it("is told where few come to it", () => { expect(wardLines(0.25)).toMatch(/of the cases with Level “2” end with “Moved to ward” after “Bed asked for”, /); });
  it("and not where it is one of the usual ways", () => { expect(wardLines(0.7)).toMatch(/of the cases with Level “2” end with “Moved to ward”, /); });
});

/** Bags: loaded at the origin from the early morning on (half an hour until the departure) and again at the hub, at any time later in the day, where it takes half as long. `early`: how many times as long the first loading before 8:00 takes. */
const bags = ({ cases = 2_400, early = 1 } = {}) => {
  const luck = dice(31), about = (minutes: number) => minutes * (0.7 + 0.6 * luck());
  return log(Array.from({ length: cases }, (_, at) => {
    const rows: Row[] = [], hour = 5 + 12 * luck();
    let time = START - 6 * HOUR + Math.floor(60 * at / cases) * DAY + hour * HOUR;
    const next = (step: string, minutes: number) => { time += about(minutes) * 60_000; rows.push([step, time]); };
    next("Checked in", 0); next("Loaded", 1); next("Departed", 34 * (hour < 8 ? early : 1)); next("Unloaded", 200); next("Loaded", 30 + 500 * luck()); next("Departed", 15); next("On belt", 120);
    return { rows };
  }));
};
const waitsOf = (own: Log) => wholly(weekTimeSlices(wholly(logCasesSlices(own.traces, own.names, null)), UTC_CLOCK, calendarSeconds, false)).filter((item) => item.kind === "wait" && own.names[item.from] === "Loaded");

describe("round SE: a step done twice in a case", () => {
  it("is not slower in the hours that have only the first time", () => { expect(waitsOf(bags())).toEqual([]); });
  it("and is where the first time itself is slower then", () => { expect(waitsOf(bags({ early: 2.5 }))).not.toEqual([]); });
  it("is no line where every case does it", () => {
    const own = bags();
    expect([...short(own), ...told(own)].filter((line) => line.includes("do a step more than once"))).toEqual([]);
  });
});

/** Parcels of five carriers, of whom `K24` damages `damaged`; one depot hands on `handed` of them, the others 90%. */
const parcels = ({ cases = 3_000, handed = 0.96, damaged = 0.01 } = {}) => {
  const luck = dice(57), about = (days: number) => days * (0.7 + 0.6 * luck());
  return log(Array.from({ length: cases }, (_, at) => {
    const depot = ["Dresden", "Kassel", "Hamburg", "Ulm"][Math.floor(luck() * 4)], carrier = ["K24", "DHL", "GLS", "UPS", "DPD"][Math.floor(luck() * 5)], rows: Row[] = [];
    let day = 200 * at / cases;
    const next = (step: string, days: number) => { day += about(days); rows.push([step, START + day * DAY, null, { Depot: depot }]); };
    next("Picked up", 0); next("Arrived", 1);
    if (luck() < (depot === "Dresden" ? handed : 0.9)) next("Departed depot", 0.5);
    if (luck() < (carrier === "K24" ? damaged : 0.01)) next("Damaged", 0.2);
    next("Out for delivery", 1); next("Delivered", 0.3);
    return { rows, own: { Carrier: carrier } };
  }));
};

describe("round SE: what stands first", () => {
  it("is not what nearly all do with any value", () => {
    expect(short(parcels()).filter((line) => line.includes("Dresden"))).toEqual([]);
  });
  it("but is whose cases are damaged", () => {
    const first = short(parcels({ damaged: 0.12 }));
    expect(first.filter((line) => /K24.*“Damaged”/.test(line)), first.join("\n")).toHaveLength(1);
  });
  it("says what else was found besides the lines shown", () => {
    const { shown, besides } = inShort(found(parcels({ damaged: 0.12 })));
    expect(besides.filter((item) => shown.includes(item) || item.at!.kind === "minor")).toEqual([]);
  });
  it("is what some cases differ by, beside how it usually goes", () => {
    const luck = dice(13), KINDS = ["Payer", "Drug", "Site", "Via", "Doctor", "Plan"], own = log(Array.from({ length: 4_000 }, (_, at) => {
      const its = Object.fromEntries(KINDS.map((kind) => [kind, `${kind[0]}${Math.floor(luck() * 5)}`])), rows: Row[] = [];
      let time = START + Math.floor(200 * at / 4_000) * DAY;
      const next = (step: string, hours = 1) => { time += hours * (0.7 + 0.6 * luck()) * HOUR; rows.push([step, time]); };
      next("Received");
      KINDS.forEach((kind, which) => { if (luck() < (its[kind].endsWith("1") ? 0.14 + 0.02 * which : 0.01)) next(`${kind} asked`); });
      next("Filled"); next("Sent", its.Payer === "P2" ? 1.6 : 1); next("Delivered", its.Site === "S3" ? 30 : 20);
      return { rows, own: its };
    })), first = short(own);
    expect(KINDS.filter((kind) => first.some((line) => line.includes(`“${kind} asked”`))), first.join("\n")).toEqual(KINDS.slice(1).filter((kind) => kind !== "Site"));
    expect(first.filter((line) => /Payer “P2”|Site “S3”/.test(line)), first.join("\n")).toHaveLength(2);
  });
  it("is a wait once that two columns tell of", () => {
    const luck = dice(29), TOWNS = ["MAD", "LIS", "CDG", "AMS", "VIE"], own = log(Array.from({ length: 2_500 }, (_, at) => {
      const to = TOWNS[Math.floor(luck() * 5)], rows: Row[] = [];
      let time = START + Math.floor(200 * at / 2_500) * DAY;
      const next = (step: string, hours: number, station: string) => { time += hours * (0.7 + 0.6 * luck()) * HOUR; rows.push([step, time, null, { station }]); };
      next("Checked in", 1, "FRA"); next("Departed", 2, "FRA"); next("Arrived", 3, to); next("Handed to courier", 1, to); next("Delivered", to === "MAD" ? 96 : 24, to);
      return { rows, own: { destination: to } };
    })), first = short(own);
    expect(first.filter((line) => /MAD/.test(line) && /“Handed to courier”.*“Delivered”/.test(line)), first.join("\n")).toHaveLength(1);
  });
});
