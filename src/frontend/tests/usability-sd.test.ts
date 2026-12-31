// Round SD: what only some countries' parcels go through is one line; a big log's column that is filled in on the way is no result; a machine beyond the twelve
// most used is looked at too; more cases with a night shift are none where the cases only last longer; and what never comes is not said to come "in 0%".
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { caseColumnSlices } from "../src/case-columns";
import { leanLog } from "../src/lean-cases";
import { partGroupingSlices } from "../src/case-groups";
import { logPartSlices, plainText } from "../src/log-parts";
import { CompactCases } from "../src/mine-traces";
import { isTheirs, longerBesideTheirs, onlyTheirsSentence, onlyTheirsSlices } from "../src/only-theirs";
import { countedCasesSlices } from "../src/over-time";
import { caseSecondsSlices } from "../src/owners-luck";
import { onlyAsTheyLastSlices } from "../src/passing-values";
import { reportSections, inShort, type ReportSection } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { saidOutcomeSentence } from "../src/said-outcomes";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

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

/** Parcels; those of `abroad` are declared at customs, which only the depot of Frankfurt does. `kassel`: how many days longer the depot of Kassel takes for all; `frankfurt`: how many of the others go over Frankfurt; `china`: how many days longer customs take for CN. */
const ABROAD = ["CN", "GB", "CH", "US"], HOME = ["DE", "PL", "FR"];
const parcels = ({ cases = 2_400, declared = (from: string, _luck: number) => ABROAD.includes(from), longer = 1.5, kassel = 0, countries = [...ABROAD, ...HOME], frankfurt = 0.1, china = 0 }: { cases?: number; declared?: (from: string, luck: number) => boolean; longer?: number; kassel?: number; countries?: string[]; frankfurt?: number; china?: number } = {}) => {
  const luck = dice(77), about = (days: number) => days * (0.7 + 0.6 * luck());
  return log(Array.from({ length: cases }, (_, at) => {
    const from = countries[Math.floor(luck() * countries.length)], out = declared(from, luck()), depot = out || luck() < frankfurt ? "Frankfurt" : ["Kassel", "Hamburg"][Math.floor(luck() * 2)], rows: Row[] = [], by = { Depot: depot };
    let day = 200 * at / cases;
    const next = (step: string, days: number) => { day += about(days); rows.push([step, START + day * DAY, null, by]); };
    next("Picked up", 0); next("Arrived", 1);
    if (out) { next("Customs declared", longer / 2); next("Customs cleared", longer / 2 + (from === "CN" ? china : 0)); }
    next("Sorted", 0.5 + (depot === "Kassel" ? kassel : 0)); next("Out for delivery", 1); next("Delivered", 0.3);
    return { rows, own: { Country: from } };
  }));
};
const theirsOf = (own: Log) => { const cases = wholly(countedCasesSlices(own.traces, own.names)); return wholly(onlyTheirsSlices(cases, wholly(caseSecondsSlices(own.traces, calendarSeconds)))); };
const days = (seconds: number) => `${(seconds / 86_400).toFixed(1)} days`;

describe("round SD: a step that only the cases with some values go through", () => {
  const own = parcels(), first = short(own), lines = told(own);
  const LINE = /^All cases with Country “(CN|GB|CH|US)”, “(CN|GB|CH|US)”, “(CN|GB|CH|US)” and “(CN|GB|CH|US)” go through “Customs declared” and “Customs cleared”, none of the others\. They typically take [34][.\d]* days, the others 2[.\d]* days\.$/;
  it("is one line, with what it takes", () => {
    expect(first.filter((line) => LINE.test(line)), first.join("\n")).toHaveLength(1);
    expect(lines.filter((line) => LINE.test(line))).not.toEqual([]);
  });
  it("and not one for each value, for the step, or for the depot where it is done", () => {
    expect([...first, ...lines].filter((line) => /Country “..”(?!, “)|Frankfurt.*(take longer|typically)|^Through “Customs/.test(line))).toEqual([]);
  });
  it("nor for the depot where a third of the others go as well", () => {
    const parts = parcels({ countries: ["CN", "GB", "DE", "PL", "FR"], frankfurt: 0.3 });
    expect([...short(parts), ...told(parts)].filter((line) => /Depot “(Frankfurt|Kassel|Hamburg)”.*(take|typically)/.test(line))).toEqual([]);
  });
  it("a depot that is slow by itself is still told", () => {
    const slow = parcels({ kassel: 3 });
    expect([...short(slow), ...told(slow)].filter((line) => /Depot “Kassel”/.test(line))).not.toEqual([]);
  });
  it("so is a country whose parcels wait longer at customs than those of the others", () => {
    const own = parcels({ cases: 5_000, china: 3 });
    expect([...short(own), ...told(own)].filter((line) => /^Cases with Country “CN” take longer|^Country “CN”: typically/.test(line))).not.toEqual([]);
    expect([...short(own), ...told(own)].filter((line) => /^Cases with Country “(GB|CH|US)”|^Country “(GB|CH|US)/.test(line))).toEqual([]);
  });
  it("no time is told where it takes none", () => {
    const quick = theirsOf(parcels({ longer: 0.05 }))!;
    expect([quick.steps.length, quick.median, quick.othersMedian]).toEqual([2, undefined, undefined]);
    expect(plainText(onlyTheirsSentence(quick, parcels().names, days))).toMatch(/ none of the others\.$/);
  });
  it("nothing is said where a value goes there half of the time, or where only one does", () => {
    expect(theirsOf(parcels({ declared: (from, luck) => ABROAD.includes(from) || from === "PL" && luck < 0.5 }))).toBeNull();
    expect(theirsOf(parcels({ declared: (from) => from === "CN" }))).toBeNull();
    expect(theirsOf(parcels())!.values).toHaveLength(4);
  });
  it("a share that is not quite all or none is told as it is", () => {
    const some = theirsOf(parcels({ cases: 6_000, declared: (from, luck) => ABROAD.includes(from) ? luck > 0.01 : luck < 0.004 }))!;
    expect(plainText(onlyTheirsSentence(some, parcels().names, days))).toMatch(/^99% of the cases with Country .*, under 1% of the others\./);
  });
  it("names two steps and how many more, and four values", () => {
    const line = plainText(onlyTheirsSentence({ label: "Site", key: "Site", level: "case", values: ["A", "B", "C", "D", "E", "F"], rest: ["G", "H"], steps: [0, 1, 2, 3], cases: 9, held: 9, others: 9, othersHeld: 0, all: 9 }, ["w", "x", "y", "z"], days));
    expect(line).toBe("All cases with Site “A”, “B”, “C”, “D” and 2 more go through “w”, “x” and 2 more, none of the others.");
  });
  it("is of these values alone", () => {
    const its = theirsOf(own)!;
    expect([isTheirs(its, "Country", ["CN"]), isTheirs(its, "Country", ["CN", "DE"]), isTheirs(its, "Depot", ["CN"]), isTheirs(its, "Country", HOME), isTheirs(its, "Country", ["DE"])]).toEqual([true, false, false, true, false]);
  });
  it("where only one value does not go there, that is what is said", () => {
    const own = parcels({ countries: ["CN", "GB", "DE"] });
    expect(short(own).filter((line) => /^All cases but those with Country “DE” go through “Customs declared” and “Customs cleared”\. They typically take [34][.\d]* days, those with “DE” 2[.\d]* days\.$/.test(line)), short(own).join("\n")).toHaveLength(1);
    expect(short(own).filter((line) => /^Cases with Country/.test(line))).toEqual([]);
  });
  it("numbers from one of which on it is done are a limit, not values", () => {
    const fees = (nothing: string) => { const { names, traces } = parcels(); return theirsOf({ names, traces: traces.map((trace) => ({ ...trace, attributes: { Fee: { CN: "160", GB: "160", CH: "90", US: "90" }[trace.attributes!.Country as string] ?? nothing } })) as never }); };
    expect([fees("0"), fees("200"), fees("120")?.values]).toEqual([null, null, ["160", "90"]]);
  });
  it("what only stands where the step is done is told from what is slow by itself", () => {
    const left = (parts: Log, value: string) => {
      const cases = wholly(countedCasesSlices(parts.traces, parts.names)), item = { key: "Depot", level: "event", step: null, value, label: value, cases: 1, others: 1, median: 4 * 86_400, othersMedian: 2.8 * 86_400, row: { label: value, value, cases: 1, events: 1, median: null, mean: null } } as never;
      return wholly(longerBesideTheirs([item], theirsOf(parts), cases.table, parts.traces, wholly(caseSecondsSlices(parts.traces, calendarSeconds)))).length;
    };
    expect([left(own, "Frankfurt"), left(parcels({ kassel: 3 }), "Kassel")]).toEqual([0, 1]);
  });
});

describe("round SD: more cases with a value of single steps", () => {
  /** Boards with six steps, made around the clock; from the 1,500th on they wait `wait` hours for their test, and `night` of them are begun at night. */
  const boards = (wait: number, night: number) => {
    const luck = dice(13), shift = (at: number) => ["Night", "Early", "Late"][Math.floor(at % DAY / (8 * HOUR))];
    return log(Array.from({ length: 3_000 }, (_, at) => {
      const since = at >= 1_500, day = Math.floor(at / 15);
      let time = START - 6 * HOUR + day * DAY + (since && luck() < night ? 1 : 24 * luck()) * HOUR;
      const rows: Row[] = [];
      for (const [place, step] of ["Print", "Place", "Reflow", "Cure", "Test", "Pack"].entries()) { time += (place === 4 && since ? wait : 0.3) * (0.7 + 0.6 * luck()) * HOUR; rows.push([step, time, null, { shift: shift(time) }]); }
      return { rows };
    }));
  };
  const NIGHTS = /^Since .*shift “(Night|Early|Late)” make up/;
  it("is not told where the cases only last longer", () => {
    const lines = told(boards(9, 0));
    expect(lines.some((line) => /^Since .*cases take .* longer/.test(line)), lines.join("\n")).toBe(true);
    expect(lines.filter((line) => NIGHTS.test(line))).toEqual([]);
  });
  const change = (own: Log, value: string) => {
    const has = own.traces.map(({ events }) => events.some(({ attributes }) => attributes?.shift === value)), side = (from: number, to: number) => has.slice(from, to).filter(Boolean).length;
    return wholly(onlyAsTheyLastSlices(own.traces, { deed: { kind: "of", group: { id: value } }, group: null, at: 1, cases: [1_500, 1_500], held: [side(0, 1_500), side(1_500, 3_000)], periods: [{ usable: true }, { usable: true }] } as never, "shift", { of: Int16Array.from(has, (_, index) => Number(index >= 1_500)) } as never));
  };
  it("by the steps themselves: as many at night as before, or more", () => expect([change(boards(9, 0), "Night"), change(boards(0.3, 0.6), "Night")]).toEqual([true, false]));
  /** 400 cases of `size` steps before and `later` steps since, the first `night` of which are at night in every `one`-th case; these have `brief` steps since. */
  const passing = (size: number, later: number, night: readonly [number, number], one: readonly [number, number], brief = later) => {
    const { traces } = log(Array.from({ length: 800 }, (_, at) => ({ rows: Array.from({ length: at < 400 ? size : at % one[1] ? later : brief }, (_, place): Row => [`s${place}`, START + (at + place) * HOUR, null, { shift: at % one[+(at >= 400)] === 0 && place < night[+(at >= 400)] ? "Night" : "Late" }]) })));
    return wholly(onlyAsTheyLastSlices(traces, { deed: { kind: "of", group: { id: "Night" } }, group: null, at: 1, cases: [400, 400], held: one.map((every) => 400 / every), periods: [{ usable: true }, { usable: true }] } as never, "shift", { of: Int16Array.from(traces, (_, index) => Number(index >= 400)) } as never));
  };
  it("nor where fewer of the steps have it than before", () => expect(passing(6, 24, [3, 1], [2, 1])).toBe(true));
  it("where a case has but one value, its cases are what counts", () => expect([passing(6, 6, [6, 6], [4, 2]), passing(6, 20, [20, 20], [4, 2], 1)]).toEqual([false, false]));
  it("a column with one value a case is not looked at", () => {
    const own = parcels();
    const { traces } = log(own.traces.map(({ events }, at) => ({ rows: events.map((_, place) => [`s${place}`, START + (at + place) * HOUR, null, { shift: at >= 1_500 || at % 3 ? "Night" : "Late" }] as const) })));
    expect(wholly(onlyAsTheyLastSlices(traces, { deed: { kind: "of", group: { id: "Night" } }, group: null, at: 1, cases: [1_500, 900], held: [1_000, 900], periods: [{ usable: true }, { usable: true }] } as never, "shift", { of: Int16Array.from(traces, (_, index) => Number(index >= 1_500)) } as never))).toBe(false);
  });
});

describe("round SD: one of six placers", () => {
  /** Boards that go over a machine of each of six kinds, one of three or six; and over the one oven. */
  const luck = dice(41), KINDS = [["PR", 4], ["P", 6], ["AOI", 4], ["CT", 4], ["CU", 4], ["FT", 4]] as const;
  const line = log(Array.from({ length: 6_000 }, (_, at) => {
    const rows: Row[] = [], own = KINDS.map(([kind, many]) => `${kind}${1 + Math.floor(luck() * many)}`), bad = own[1] === "P3" && at > 4_200;
    let time = START + at / 25 * DAY;
    const next = (step: string, machine: string) => { time += (0.3 + luck()) * HOUR; rows.push([step, time, null, { machine }]); };
    next("Print", own[0]); next("Oven", at % 60 ? "OV1" : "OV2"); next("Place", own[1]); next("Inspect", own[2]); if (luck() < (bad ? 0.24 : 0.06)) next("Rework", "Bench"); next("Coat", own[3]); next("Cure", own[4]); next("Test", own[5]); next("Pack", "PK1");
    return { rows };
  }));
  it("is looked at though more of the boards go over other machines", () => {
    const cases = wholly(countedCasesSlices(line.traces, line.names)), parts = wholly(logPartSlices(wholly(partGroupingSlices(line.traces, cases.table, attributeBreakdowns(line.traces))), line.traces.length)), machines = parts.filter(({ by }) => by === "event:machine").map(({ group }) => group.id);
    expect(machines).toEqual(expect.arrayContaining(["P1", "P3", "P6", "PR1", "FT4"]));
    expect(machines.filter((id) => id === "OV1" || id === "PK1")).toEqual([]);
  });
  it("and what goes wrong since then is told of it", () => {
    const lines = told(line);
    expect(lines.some((text) => /^Since .*2\d% of the cases with machine “P3” go through “Rework”, \d% before/.test(text)), lines.join("\n")).toBe(true);
  });
});

describe("round SD: a big log's column that is filled in on the way", () => {
  const LAYOUT = ["Depot"], CASES = 600;
  /** The depot of a parcel, from its row `from` on. */
  const cases = (from: number, lean: boolean): Trace[] => {
    const reader = new CompactCases(6, { events: CASES * 6, cases: CASES }, lean);
    const lines = Array.from({ length: CASES }, (_, index) => JSON.stringify({ case_id: `C${index}`, events: Array.from({ length: 6 }, (_, at) => [at, new Date(START + index * DAY + at * HOUR).toISOString(), null, null, 0, at >= from ? ["Berlin", "Hamburg", "Leipzig"][index % 3] : null]) }));
    reader.add(`{"family":"ANALYSIS_TRACES","source_id":"7","run_id":"0123456789abcdef","trace_count":${CASES},"event_count":${CASES * 6},"shape":"compact","traces":[\n${[JSON.stringify({ columns: [LAYOUT] }), ...lines].join(",\n")}\n]}`);
    expect(reader.end()).toBe(true);
    reader.keep();
    return reader.traces!;
  };
  const late = (from: number, lean: boolean) => { const traces = cases(from, lean); expect(leanLog(traces) !== null).toBe(lean); return wholly(caseColumnSlices(traces)).get("event:Depot")!.late; };
  it("is no result there either, and one of its last rows is", () => expect([late(2, true), late(2, false), late(5, true), late(5, false)]).toEqual([undefined, undefined, true, true]));
});

describe("round SD: what comes next", () => {
  const next = (othersHeld: number) => plainText(saidOutcomeSentence({ key: "Depot", label: "Depot “Frankfurt”", on: "Arrived", next: true, value: "Customs declared", column: "", cases: 100, held: 44, others: 1_000, othersHeld } as never));
  it("after the others never, not in 0%", () => {
    expect(next(0)).toBe("After “Arrived” with Depot “Frankfurt”, “Customs declared” comes next in 44% of the times, after the others never.");
    expect(next(100)).toContain("after the others in 10%.");
  });
});
