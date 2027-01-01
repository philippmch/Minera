// Round SI: a step left out is told where it belongs inside the wait it makes longer; where more cases end early that is told first and not that they
// take less time; and cases that go somewhere else first are not said to wait for a step.
import { describe, expect, it } from "vitest";
import { plainText } from "../src/log-parts";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { causeSentence } from "../src/combined-causes";
import { longTailSentence } from "../src/long-tails";
import { goneWithout } from "../src/share-changes";
import { attributeBreakdowns, sharedByAll, wholeLogCounts } from "../src/attribute-breakdown";
import { whereLongerSlices, whereLongerWords } from "../src/where-longer";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2024, 0, 8, 6);
type Row = readonly [step: string, at: number, who?: string | null];
const log = (cases: readonly { rows: readonly Row[]; more?: Record<string, string>; own?: Record<string, string> }[]) => {
  const names = [...new Set(cases.flatMap(({ rows }) => rows.map(([name]) => name)))];
  const traces = cases.map(({ rows, more = {}, own = {} }, id) => ({ case_id: `C${id}`, attributes: own, events: [...rows].sort((a, b) => a[1] - b[1]).map(([name, at, who]) => ({ activity: names.indexOf(name), resource: who ?? null, timestamp: new Date(at).toISOString(), attributes: { ...more } })) }) as unknown as Trace);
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

const short = (own: Log) => inShort(found(own)).shown.map((item) => plainText("text" in item ? item.text : item));

const hours = (seconds: number) => `${Math.round(seconds / 360) / 10} h`;

const pairs = (own: Log) => (found(own).combined ?? []).map((item) => plainText(causeSentence(item, own.names, hours)));
/** So many cases over so many days, each made of its start and luck. */
const many = (count: number, days: number, seed: number, one: (start: number, luck: () => number, at: number) => { rows: readonly Row[]; more?: Record<string, string> }) => {
  const luck = dice(seed);
  return log(Array.from({ length: count }, (_, at) => one(START + at * days * DAY / count, luck, at)));
};
const pick = <One,>(luck: () => number, all: readonly One[]) => all[Math.floor(luck() * all.length)];


describe("round SI: a step left out between the two steps of a wait", () => {
  const accounts = (slow: (size: string, reminded: boolean) => boolean) => many(5000, 300, 7, (start, luck) => {
    const size = pick(luck, ["Large", "Small", "Small", "Small"]), reminded = luck() < 0.6, wait = (2 + 2 * luck()) * DAY * (slow(size, reminded) ? 4 : 1);
    return { more: { size, colour: pick(luck, ["red", "blue"]) }, rows: [["Received", start], ["Rated", start + 3 * HOUR], ...(reminded ? [["Reminded", start + DAY]] as Row[] : []), ["Approved", start + 3 * HOUR + wait], ["Opened", start + 4 * HOUR + wait]] };
  });
  it("is told with the kind of case it makes wait", () => {
    expect(pairs(accounts((size, reminded) => size === "Large" && !reminded))).toEqual([expect.stringMatching(/^Cases with size “Large” and without “Reminded” typically wait 2\d\d(?:\.\d)? h from “Rated” to “Approved”; .*7\d(?:\.\d)? h/)]);
  });
  it("and nothing where it makes none of them wait", () => {
    expect(pairs(accounts(() => false))).toEqual([]);
    expect(pairs(accounts((size) => size === "Large"))).toEqual([]);
  });
  it("and is told by itself where all kinds of cases wait without it, as the first thing of the log", () => {
    const own = accounts((_, reminded) => !reminded), line = /^Cases without “Reminded” typically wait [\d.]+ (?:h|days) from “Rated” to “Approved”; the others [\d.]+ (?:h|days)\.$/;
    expect(pairs(own)).toEqual([expect.stringMatching(line)]);
    expect(short(own)[0]).toMatch(line);
  });
});

describe("round SI: cases that take less time as more of them end early", () => {
  const origin = (of: number, more = true) => goneWithout([{ deed: { kind: "through", step: 0 }, more, part: -of, of }], [10, 6], ["Withdrawn"], (time) => `${time.toFixed(1)} days`, "they", () => " (28%, 6% before)");
  it("are told by what more of them do, with the time that comes of it", () => {
    expect(origin(0.9)).toEqual(["more of the", "go through “Withdrawn” (28%, 6% before), so they take 4.0 days less: 6.0 days on average, 10.0 days before."]);
    expect(origin(0.5)).toEqual(["more of the", "go through “Withdrawn” (28%, 6% before); 2.0 days of the 4.0 days they take less come from that: 6.0 days on average, 10.0 days before."]);
  });
  it("but not where most of it is another thing, or fewer do a step", () => {
    expect(origin(0.3)).toBeNull();
    expect(origin(0.5, false)).toBeNull();
  });
});

describe("round SI: cases that go somewhere else first", () => {
  // Trusts mostly go from the check to the rating by way of a clarification of a week; the last fortnight of the log is still at it.
  const trusts = (clarified: number) => { const end = START + 200 * DAY; return many(4000, 200, 5, (start, luck) => {
    const trust = luck() < 0.15, asks = trust && luck() < clarified, long = asks ? (8 + 8 * luck()) * DAY : 0, rows: Row[] = [["Received", start], ["Checked", start + 3 * HOUR], ...(asks ? [["Clarified", start + 3 * HOUR + long]] as Row[] : []), ["Rated", start + long + (4 + 16 * luck()) * HOUR], ["Opened", start + long + 30 * HOUR]];
    return { more: { form: trust ? "Trust" : pick(luck, ["Company", "Partners"]) }, rows: rows.filter(([, at]) => at < end) };
  }); };
  it("do not wait for the step after it", () => {
    const own = trusts(0.9);
    expect((found(own).longTails ?? []).map((item) => plainText(longTailSentence(item, own.names))).filter((line) => line.includes("“Rated”"))).toEqual([]);
  });
});

describe("round SI: what makes cases wait, but not everywhere", () => {
  const sites = ["Leeds", "York", "Hull", "Bath"];
  const asked = (size: number, seed: number, more: (own: boolean, site: number, luck: () => number) => number) => {
    const draw = dice(seed), own = Int8Array.from({ length: size }, () => Number(draw() < 0.2)), of = Int16Array.from({ length: size }, () => Math.floor(draw() * 4));
    const times = Float64Array.from({ length: size }, (_, at) => 3600 * (2 + 4 * draw() + more(own[at] === 1, of[at], draw)));
    return wholly(whereLongerSlices([{ times, own, column: "case:drive" }], [{ id: "case:site", labels: sites.map((name) => `site “${name}”`), of }]))[0];
  };
  it("is said with the one place where it does not", () => {
    const place = asked(4000, 11, (electric, site) => electric && site !== 0 ? 6 : 0);
    expect(place?.not).toBe(true);
    expect(whereLongerWords(place!, (time) => `${Math.round(time / 3600)} h`)).toBe("Not so with site “Leeds”: there 4 h either way; elsewhere 10 h and 4 h");
  });
  it("and not where it is one place alone that waits, where it is so everywhere, or by chance", () => {
    expect(asked(4000, 11, (electric, site) => electric && site === 1 ? 12 : 0)?.not).toBeUndefined();
    // Round SJ: nor where with one of the others there is hardly any difference, either.
    expect(asked(4000, 11, (electric, site) => !electric || site === 0 ? 0 : site === 1 ? 1.7 : 5)?.not).toBeUndefined();
    for (let seed = 1; seed <= 20; seed++) expect(asked(3000, seed, (electric) => electric ? 1.5 : 0)).toBeNull();
  });
  it("nor with a place where all of them are quick", () => {
    expect(asked(4000, 11, (electric, site, luck) => site === 0 ? 0 : (electric ? 40 : 20) * (1 + luck()))).toBeNull();
  });
  it("in the first lines of the log", () => {
    const own = many(5000, 300, 7, (start, luck) => {
      const drive = pick(luck, ["Electric", "Petrol", "Petrol", "Diesel"]), site = pick(luck, sites), wait = (2 + 2 * luck()) * DAY * (drive === "Electric" && site !== "Leeds" ? 4 : 1);
      return { more: { drive, site }, rows: [["Received", start], ["Parts in", start + 3 * HOUR], ["Repaired", start + 3 * HOUR + wait], ["Collected", start + 4 * HOUR + wait]] };
    });
    expect(short(own).join(" ")).toContain("Not so with site “Leeds”: there 3");
  });
});

describe("round SI: what all cases shown have in common", () => {
  const own = log(Array.from({ length: 200 }, (_, at) => ({ rows: [["Received", START + at * HOUR], ["Opened", START + (at + 5) * HOUR]] as Row[], more: { amount: at % 5 ? "Low" : "High", branch: at % 2 ? "North" : "South", country: "UK" } })));
  const whole = wholeLogCounts(own.traces, attributeBreakdowns(own.traces));
  it("is named with its share of the log, and not what all of the log has", () => {
    const shown = own.traces.filter((_, at) => at % 5 === 0);
    expect(sharedByAll(attributeBreakdowns(shown), whole, shown.length)).toEqual([{ label: "amount “High”", wholeShare: 0.2 }]);
  });
  it("is nothing for the whole log or a mixed part of it", () => {
    expect(sharedByAll(attributeBreakdowns(own.traces), whole, 200)).toEqual([]);
    expect(sharedByAll(attributeBreakdowns(own.traces.slice(0, 100)), whole, 100)).toEqual([]);
  });
});
