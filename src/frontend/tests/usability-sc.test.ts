// Round SC: a change at the start of long cases is told though the newest ones still run, one that stretches a wait though most still wait; a shorter time is not
// put down to a step that other cases no longer take; that nobody was visited in a storm is told of the visit; and of cases that end otherwise only as they wait longer it is said.
import { describe, expect, it } from "vitest";
import { originsOf } from "../src/change-origins";
import { runningCaseSlices, RUNNING } from "../src/case-target";
import type { FlatCases } from "../src/flat-cases";
import { endBoardSentences, type EndBoard } from "../src/how-they-end";
import { plainText } from "../src/log-parts";
import { reportSections, inShort, type ReportSection } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { standstillSlices } from "../src/standstills";
import { UTC_CLOCK } from "../src/log-clock";
import type { MineraExport, Trace } from "../src/types";
import { timeChangeSlices } from "../src/value-changes";
import { BY_WAITS, waitsBehindSlices } from "../src/waits-behind";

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
const short = (own: Log) => inShort(found(own)).shown.map((item) => plainText("text" in item ? item.text : item));

/** Steps one after another, each some days after the one before; what comes after the log's last day is not in it. */
const cutAt = (days: number, cases: readonly { rows: readonly Row[]; own: Record<string, string> }[]) => log(cases.map(({ rows, own }) => ({ own, rows: rows.filter(([, at]) => at < START + days * DAY) })).filter(({ rows }) => rows.length));

/** A court's claims over three years: served after `served` days, heard some `heard` days after the defence. */
const court = ({ served = () => 12, heard = () => 60, seed = 5, cases = 5_000, late = () => 0 }: { served?: (day: number) => number; heard?: (chamber: string, day: number) => number; seed?: number; cases?: number; late?: (day: number) => number }) => {
  const luck = dice(seed), about = (days: number) => days * (0.6 + 0.8 * luck());
  return cutAt(1_080, Array.from({ length: cases }, (_, at) => {
    const chamber = String(1 + Math.floor(luck() * 5)), first = 1_080 * at / cases;
    let day = first;
    const rows: Row[] = [], next = (step: string, days: number) => { day += about(days); rows.push([step, START + day * DAY]); };
    next("Filed", 0); next("Paid", 5); next("Served", served(day)); next("Defence", 22 + late(day)); next("Hearing fixed", heard(chamber, day)); next("Hearing held", 25); next("Judgment", 20);
    return { rows, own: { Chamber: chamber, Matter: luck() < 0.5 ? "Tenancy" : "Credit" } };
  }));
};

describe("round SC: since when, though the newest cases still run", () => {
  const CHANGED = /^Since .*“Paid” and “Served”/;
  it("a time at the start of cases that go on for months is told", () => {
    const lines = told(court({ served: (day) => day > 800 ? 2 : 12 }));
    expect(lines.some((line) => /^Since (Q1|Q2|Mar|Apr) 2026 cases typically spend 2 days between “Paid” and “Served”, 12 days before/.test(line)), lines.join("\n")).toBe(true);
    expect(told(court({})).filter((line) => CHANGED.test(line))).toEqual([]);
  });
  it("and a wait that became so long that most of the newest cases are still in it", () => {
    const lines = told(court({ heard: (chamber, day) => chamber === "4" && day > 850 ? 200 : 60 }));
    expect(lines.some((line) => /^Since .* cases with Chamber “4” typically spend 1\d\d days between “Defence” and “Hearing fixed”, (59|60|61)[.\d]* days before/.test(line)), lines.join("\n")).toBe(true);
    expect(told(court({ seed: 9 })).filter((line) => /^Since .*Chamber/.test(line))).toEqual([]);
  });
});

describe("round SC: a chamber whose cases wait longer than anyone did before", () => {
  const lines = told(court({ heard: (chamber, day) => chamber === "4" && day > 600 ? 420 : 60 }));
  it("is not said to be quicker, as those that need no hearing are", () => expect(lines.filter((line) => /^Since .*days less/.test(line))).toEqual([]));
  it("its cases still run, and what the finished ones say is told", () => {
    expect(lines.some((line) => /^\d+ cases with Chamber “4” are still at “Defence”/.test(line)), lines.join("\n")).toBe(true);
    expect(lines.some((line) => /^Since .* cases with Chamber “4” typically spend 3\d\d days between “Defence” and “Hearing fixed”, (59|60|61)[.\d]* days before/.test(line)), lines.join("\n")).toBe(true);
    expect(lines.filter((line) => /^\d{3,} cases .*stop at a step/.test(line))).toEqual([]);
  });
});

/** Connections of houses over 18 months: of some `towns` the slow ones get their permit after `permit` days, the others after 9; who waits more than 45 days for the visit cancels in a quarter of the cases. */
const houses = ({ consent = () => 14, surveyed = () => true, permit = () => 9, visit = (day) => day, cancels = (waited) => waited > 45 ? 0.25 : 0.04, towns = 40, seed = 11, cases = 6_000 }: { consent?: (day: number) => number; surveyed?: (flat: boolean, day: number) => boolean; permit?: (town: number) => number; visit?: (day: number) => number; cancels?: (waited: number, town: number) => number; towns?: number; seed?: number; cases?: number }) => {
  const luck = dice(seed), about = (days: number) => days * (0.6 + 0.8 * luck());
  return cutAt(540, Array.from({ length: cases }, (_, at) => {
    const town = Math.floor(luck() * towns), flat = luck() < 0.45, first = 540 * at / cases;
    let day = first;
    const rows: Row[] = [], next = (step: string, days: number) => { day += about(days); rows.push([step, START + day * DAY]); };
    next("Ordered", 0);
    if (flat) { next("Consent asked", 1); next("Consent received", consent(day)); }
    if (surveyed(flat, day)) next("Survey", 4);
    next("Permit asked", 1); next("Permit granted", permit(town)); next("Appointment", 5);
    if (luck() < cancels(day - first, town)) next("Cancelled", 3);
    else { day = visit(day + about(7)); rows.push([luck() < 0.1 ? "No access" : "Installed", START + day * DAY]); next("Closed", 2); }
    return { rows, own: { Town: `Town ${String.fromCharCode(65 + town % 26)}${town}`, Building: flat ? "Flats" : "House", Router: luck() < 0.5 ? "R5" : "R6" } };
  }));
};

describe("round SC: what a shorter time comes from", () => {
  it("is not a step that other cases stopped taking some months before", () => {
    const lines = told(houses({ consent: (day) => day > 300 ? 3 : 16, surveyed: (flat, day) => flat || day < 210 }));
    expect(lines.filter((line) => /fewer of the cases go through “Survey”, so cases take/.test(line))).toEqual([]);
    expect(lines.some((line) => /^Since .* cases take \d.* less: .*They spend .* less between “Consent asked” and “Consent received”/.test(line)), lines.join("\n")).toBe(true);
  });
  it("and is where it is what those cases save", () => {
    const lines = told(houses({ surveyed: (flat, day) => flat || day < 270, permit: () => 2 }));
    expect(lines.filter((line) => /^Since .*Survey/.test(line)).length, lines.join("\n")).toBeGreaterThan(0);
  });
});

describe("round SC: a storm", () => {
  it("nobody was visited, which is told of the visit most of them waited for", () => {
    const lines = told(houses({ visit: (day) => day >= 250 && day < 268 ? day + 18 : day }));
    expect(lines.some((line) => /^“Installed” was not done between .*: \d+ cases waited for it/.test(line)), lines.join("\n")).toBe(true);
  });
  it("and nobody waited for “No access”, where too few waited for the visit to tell", () => {
    expect(told(houses({ visit: (day) => day >= 250 && day < 262 ? day + 12 : day })).filter((line) => /was not done/.test(line))).toEqual([]);
  });
  it("those who came before and waited through it do not hide it", () => {
    const luck = dice(6), spread = () => Math.exp(0.5 * (luck() + luck() + luck() + luck() + luck() + luck() - 3) * Math.SQRT2);
    const cases = Array.from({ length: 6_120 }, (_, at) => { const came = at < 6_000 ? at / 20 : 146 + (at - 6_000) * 3.9 / 120, visit = came + 7 * spread(); return [[0, came], [1, visit >= 150 && visit < 164 ? visit + 9 + 6 * luck() : visit]] as const; });
    const found = wholly(standstillSlices({ table: flat(cases) }, UTC_CLOCK, calendar));
    expect(found.map(({ step }) => step)).toEqual([1]);
  });
});

describe("round SC: cases that end otherwise as they wait longer", () => {
  const slow = (town: number) => town === 3 ? 45 : 9, WAITS = /That goes by how long they wait: (\d+)% of them come to “[^”]+” more than \d+ days after their start, (?:under )?\d+% of the others/;
  it("it is said of the towns whose permits take so long", () => {
    const lines = told(houses({ towns: 12, permit: slow })).filter((line) => /with Town .*“Cancelled”/.test(line));
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((line) => WAITS.test(line)), lines.join("\n")).toBe(true);
  });
  it("and not of a town whose customers cancel however long they wait", () => {
    const lines = told(houses({ towns: 12, permit: slow, cancels: (waited, town) => town === 5 ? 0.45 : waited > 45 ? 0.25 : 0.04 })).filter((line) => /with Town “Town F5”.*“Cancelled”/.test(line));
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.filter((line) => WAITS.test(line))).toEqual([]);
  });
  it("what comes of so long a wait is not told again by itself", () => {
    const lines = short(houses({ towns: 12, permit: slow }));
    expect(lines.filter((line) => /“Cancelled”/.test(line) && /more than \d+ days after/.test(line)), lines.join("\n")).toHaveLength(1);
  });
});

/** Cases of steps 0, 1, 2 at the days given, as numbers. */
const flat = (cases: readonly (readonly (readonly [step: number, day: number])[])[]): FlatCases => {
  const offsets = new Int32Array(cases.length + 1); cases.forEach((rows, at) => { offsets[at + 1] = offsets[at] + rows.length; });
  return { names: ["In", "Dug", "Cancelled"], ids: cases.map((_, at) => `C${at}`), offsets, steps: Int32Array.from(cases.flatMap((rows) => rows.map(([step]) => step))), ends: Float64Array.from(cases.flatMap((rows) => rows.map(([, day]) => START + day * DAY))), starts: null };
};
const calendar = (start: number, end: number) => (end - start) / 1000;

describe("round SC: whether it is only the wait", () => {
  type Town = { late: number; /** Of the late ones this part waits `long`, the rest 60 days. */ part?: number; long?: number; soon?: number; goes: (waited: number) => number };
  const WAIT = { from: null, to: 1, then: 2, cut: { seconds: 45 * 86_400, words: "45 days" }, late: { cases: 10, held: 3 }, soon: { cases: 100, held: 4 }, ids: [] };
  /** 400 cases of the town and 4,000 others: `late` of them wait `long` days, the others `soon`. */
  const behind = (town: Town, others: Town = { late: 0.1, goes: town.goes }) => {
    const luck = dice(3), towns: string[] = [], cases: (readonly [number, number])[][] = [];
    for (const [name, { late, part = 1, long = 60, soon = 20, goes }, size] of [["Slow", town, 400], ["Other", others, 4_000]] as const) for (let at = 0; at < size; at++) {
      const waited = (luck() < late ? part === 1 || luck() < part ? long : 60 : soon) * (0.85 + 0.3 * luck());
      towns.push(name); cases.push([[0, 0], [1, waited], ...(luck() < goes(waited) ? [[2, waited + 3] as const] : [])]);
    }
    const traces = towns.map((Town, at) => ({ case_id: `C${at}`, attributes: { Town }, events: [] })) as unknown as Trace[];
    return [...wholly(waitsBehindSlices({ table: flat(cases), running: new Uint8Array(cases.length) }, [WAIT as never], calendar, traces, [{ key: "Town", level: "case", label: "Town “Slow”" }])).keys()];
  };
  const LATE = (waited: number) => waited > 45 ? 0.3 : 0.04, TOWN = ["Town “Slow”\u00002"];
  it("it is where those that waited as long go on as often, though the town's column has too many values for the table", () => expect(behind({ late: 0.8, goes: LATE })).toEqual(TOWN));
  it("and where the town's late ones wait longer still", () => expect(behind({ late: 0.8, long: 100, goes: (waited) => waited < 45 ? 0.04 : waited < 75 ? 0.15 : 0.6 }, { late: 0.2, long: 75, goes: (waited) => waited < 45 ? 0.04 : waited < 75 ? 0.15 : 0.6 })).toEqual(TOWN));
  it("not where the town's go on more often however long they waited", () => expect(behind({ late: 0.4, goes: (waited) => LATE(waited) + 0.3 }, { late: 0.1, goes: LATE })).toEqual([]));
  it("nor where hardly more of them waited so long", () => expect(behind({ late: 0.5, long: 100, goes: (waited) => waited > 80 ? 0.6 : 0.04 }, { late: 0.45, part: 0.25, long: 100, goes: (waited) => waited > 80 ? 0.6 : 0.04 })).toEqual([]));
  it("nor where they hardly go on more often", () => expect(behind({ late: 0.8, goes: (waited) => waited > 45 ? 0.08 : 0.04 })).toEqual([]));
  it("how the cases end says so of each value, and what comes of such a wait once", () => {
    const value = (name: string) => ({ name, words: `cases with Town “${name}”`, over: 100, cases: [75, 25], others: { over: 1_000, cases: [950, 50] }, column: "Town", by: "", id: name, apart: [-1, 1] });
    const { ids: _, ...wait } = WAIT, own = { wait, cases: 100, late: 80, others: 1_000, othersLate: 100 };
    const board = { ends: [{ id: "a", name: "Closed", step: 0 }, { id: "b", name: "Cancelled", step: 2 }], all: { name: "", over: 1_100, cases: [1_025, 75] }, running: 0, periods: [], changes: [], values: [value("A"), value("B")], told: [[0, 1], [1, 1]], together: [], waits: new Map([["Town “A”\u00002", own], ["Town “B”\u00002", own]]) } as unknown as EndBoard;
    const lines = endBoardSentences(board, ["Closed", "Dug", "Cancelled"]).map((line) => plainText(line)).filter((line) => line.includes(BY_WAITS));
    expect(lines).toHaveLength(2);
    expect(lines.map((line) => line.includes("Of all cases as late"))).toEqual([true, false]);
  });
});

describe("round SC: whose cases still wait though longer than any did before", () => {
  /** 5,000 cases in 600 days, one in five with A, go on after some 10 days; not `since` day 300 for these parts of those with A and the others, nor for `before` of those with A until then. */
  const waiting = (since: number, before = 0, others = 0) => {
    const luck = dice(12), of = Uint8Array.from({ length: 5_000 }, (_, at) => at % 5 ? 1 : 0), came = (at: number) => 600 * at / 5_000;
    const table = { ...flat(Array.from(of, (own, at) => [[0, came(at)], ...(luck() < (own ? came(at) < 300 ? 0 : others : came(at) < 300 ? before : since) ? [] : [[1, came(at) + 10 * (0.6 + 0.8 * luck())] as const])])), columns: new Map([["Kind", { label: "Kind", values: ["A", "B"], of, tells: true }]]) };
    const running = wholly(runningCaseSlices(table, START + 600 * DAY));
    return of.reduce((sum, own, at) => sum + Number(!own && running[at] === RUNNING && came(at) < 500), 0);
  };
  it("where most of a kind's cases are there, and hardly any before and of the others", () => expect(waiting(0.8)).toBeGreaterThan(200));
  it("not where only some of them are, some always were, or the others are there as well", () => expect([waiting(0.3), waiting(0.8, 0.3), waiting(0.8, 0, 0.4)]).toEqual([0, 0, 0]));
});

describe("round SC: what a part of the log does less often", () => {
  /** 400 cases before and 400 since, every other one a house: how long each takes, and whether it is surveyed. */
  const saved = (days: (house: boolean, since: boolean, surveyed: boolean) => number, does: (house: boolean, since: boolean) => boolean) => {
    const luck = dice(8), of = Array.from({ length: 800 }, (_, at) => [at % 2 === 0, at >= 400] as const);
    const house = { id: "h", name: { short: "House", words: "houses" }, holds: (index: number) => of[index][0] };
    return wholly(originsOf(Float64Array.from(of, ([own, since]) => days(own, since, does(own, since)) + 4 * luck()), Int8Array.from(of, ([, since]) => since ? 1 : 0), [{ deed: { kind: "through", step: 1 }, does: Uint8Array.from(of, ([own, since]) => does(own, since) ? 1 : 0), of: house }], 2));
  };
  it("is held against its own cases, not against those of the others that still do it", () => {
    expect(saved((house, since) => house ? 40 : since ? 48 : 60, (house, since) => !house || !since)).toEqual([]);
  });
  it("and against those from before where none does it any more", () => {
    const [origin] = saved((house, _, surveyed) => (house ? 40 : 60) - (surveyed ? 0 : 10), (house, since) => !house || !since);
    expect(origin.more).toBe(false);
    expect(origin.part).toBeCloseTo(-5, 0);
  });
});

describe("round SC: a time that some of the newest cases may yet have", () => {
  /** 300 cases a month for ten months, dug after 60 days, in the last two after 10; one in five of these is not and seems to be over, but goes on with a `chance`. */
  const changes = (chance: number) => {
    const of = Int16Array.from({ length: 3_000 }, (_, at) => Math.floor(at / 300)), luck = dice(4), open = (at: number) => of[at] >= 8 && at % 5 === 0;
    const table = flat(Array.from(of, (_, at) => [[0, at / 10], ...(open(at) ? [] : [[1, at / 10 + (of[at] >= 8 ? 10 : 60) * (0.8 + 0.4 * luck())] as const])]));
    const periods = Array.from({ length: 10 }, (_, at) => ({ id: `${at}`, name: { short: `M${at}`, words: `month ${at}` }, holds: (index: number) => of[index] === at }));
    return wholly(timeChangeSlices({ table, running: new Uint8Array(3_000), later: Float32Array.from(of, (_, at) => open(at) ? chance : 0) }, [], { periods, of, seconds: new Float64Array(3_000).fill(1) }, calendar));
  };
  it("is told as shorter only where hardly any of them may", () => {
    expect(changes(0)).toHaveLength(1);
    expect(changes(0.5)).toEqual([]);
  });
  it("is told as longer though most of the newest cases still wait", () => {
    const of = Int16Array.from({ length: 3_000 }, (_, at) => Math.floor(at / 300)), luck = dice(9), open = (at: number) => of[at] >= 8 && at % 20 < 13;
    const table = flat(Array.from(of, (_, at) => [[0, at / 10], ...(open(at) ? [] : [[1, at / 10 + (of[at] >= 8 ? 40 : 10) * (0.8 + 0.4 * luck())] as const])]));
    const periods = Array.from({ length: 10 }, (_, at) => ({ id: `${at}`, name: { short: `M${at}`, words: `month ${at}` }, holds: (index: number) => of[index] === at }));
    expect(wholly(timeChangeSlices({ table, running: Uint8Array.from(of, (_, at) => open(at) ? 1 : 0), later: new Float32Array(3_000) }, [], { periods, of, seconds: new Float64Array(3_000).fill(1) }, calendar))).toHaveLength(1);
  });
});
