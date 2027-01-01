// Round SH: a step left out makes some cases wait longer, also one that only one kind of case has; a payer that became slow is told since when; a company is
// told and not its people; a delay a case came with is a cause; and a summer without de-icing is no change for good.
import { describe, expect, it } from "vitest";
import { reasonsText } from "../src/compare";
import { longTailSentence } from "../src/long-tails";
import { plainText } from "../src/log-parts";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { cameBack } from "../src/came-back";
import { brokenSince } from "../src/broken-rules";
import { weekSentence, withoutLeftOut, type WeekFinding } from "../src/week-times";
import { causeSentence, type CombinedCause } from "../src/combined-causes";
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

describe("round SH: a step left out makes cases wait longer", () => {
  const repairs = (slow: (insurer: string, photos: boolean) => boolean) => many(5000, 300, 7, (start, luck) => {
    const insurer = pick(luck, ["Nordia", "Castle", "Mutua", "Arlo"]), photos = luck() < 0.6, sent = start + (4 + 3 * luck()) * HOUR, wait = (2 + 2 * luck()) * DAY * (slow(insurer, photos) ? 3 : 1);
    return { more: { insurer, colour: pick(luck, ["red", "blue"]) }, rows: [["Reported", start], ...(photos ? [["Photos sent", start + 2 * HOUR]] as Row[] : []), ["Estimate sent", sent], ["Approved", sent + wait], ["Paid", sent + wait + (1 + luck()) * DAY]] };
  });
  it("is told with the one it makes wait", () => {
    const lines = pairs(repairs((insurer, photos) => insurer === "Nordia" && !photos)).filter((line) => line.includes("Photos sent"));
    expect(lines).toEqual([expect.stringMatching(/^Cases with insurer “Nordia” and without “Photos sent” typically wait 2\d\d(?:\.\d)? h from “Estimate sent” to “Approved”; with only the first of the two it is 7\d(?:\.\d)? h, with only the second 7\d(?:\.\d)? h\.$/)]);
  });
  it("and nothing where it makes none of them wait; by itself where it is all of them (round SI)", () => {
    expect(pairs(repairs(() => false))).toEqual([]);
    expect(pairs(repairs((_, photos) => !photos))).toEqual([expect.stringMatching(/^Cases without “Photos sent” typically wait 2\d\d(?:\.\d)? h from “Estimate sent” to “Approved”; the others 7\d(?:\.\d)? h\.$/)]);
    expect(pairs(repairs((insurer) => insurer === "Nordia"))).toEqual([]);
  });
});

describe("round SH: a step that only one kind of case has, left out", () => {
  const turns = ({ wait = 1, lost = 0 }) => many(5000, 300, 9, (start, luck) => {
    const remote = luck() < 0.3, buses = remote && luck() < 0.55, bare = remote && !buses, off = start + (0.2 + 0.1 * luck()) * HOUR * (bare ? wait : 1) + HOUR / 2;
    return { more: { stand: remote ? "Remote" : "Gate", gateway: pick(luck, ["A", "B", "C"]) }, rows: [["On block", start - HOUR / 6], ["Doors open", start], ...(buses ? [["Buses ordered", start - HOUR / 12]] as Row[] : []), ["Passengers off", off], ...(luck() < (bare ? lost : 0.03) ? [["Bag lost", off + HOUR / 4]] as Row[] : []), ["Cleaned", off + (1 + luck()) * HOUR]] };
  });
  it("is told of the waits of that kind alone", () => {
    const lines = pairs(turns({ wait: 9 })).filter((line) => line.includes("Buses ordered"));
    expect(lines).toEqual([expect.stringMatching(/^Cases with stand “Remote” and without “Buses ordered” typically wait [\d.]+ h from “Doors open” to “Passengers off”; the others with stand “Remote” [\d.]+ h\.$/)]);
  });
  it("and of what comes of it", () => {
    const lines = pairs(turns({ lost: 0.3 })).filter((line) => line.includes("Buses ordered"));
    expect(lines).toEqual([expect.stringMatching(/^(?:2[6-9]|3[0-4])% of the cases with stand “Remote” and without “Buses ordered” go through “Bag lost”.*[234]% of the others with stand “Remote”\.$/)]);
  });
  it("and nothing where it makes no difference", () => expect(pairs(turns({ lost: 0.03 })).filter((line) => line.includes("Buses ordered"))).toEqual([]));
});

describe("round SH: a delay a case came with", () => {
  it("is what it comes of, as any other number", () => {
    const own = many(5000, 300, 3, (start, luck) => {
      const late = Math.floor(luck() < 0.7 ? 15 * luck() : 60 * luck());
      return { more: { inbound_delay: String(late) }, rows: [["On block", start], ["Boarded", start + (1 + luck() / 2) * HOUR], ...(luck() < (late >= 30 ? 0.3 : 0.03) ? [["Slot missed", start + 1.6 * HOUR]] as Row[] : []), ["Pushback", start + 2 * HOUR]] };
    });
    expect(short(own).filter((line) => line.includes("inbound_delay") && line.includes("“Slot missed”"))).toEqual([expect.stringMatching(/^(?:2[5-9]|3[0-5])% of the cases with inbound_delay of (?:29|30|31) or more go through “Slot missed”, [234]% of the others\.$/)]);
  });
});

describe("round SH: one payer that waits far longer since some month", () => {
  const paid = (since: number) => many(6000, 360, 13, (start, luck) => {
    const insurer = pick(luck, ["Nordia", "Castle", "Mutua", "Arlo", "Vela", "Ostra"]), sent = start + (1 + luck()) * DAY;
    return { more: { insurer }, rows: [["Reported", start], ["Invoice sent", sent], ["Paid", sent + (insurer === "Castle" && start >= since && luck() < 0.8 ? 40 + 10 * luck() : 8 + 8 * luck()) * DAY]] };
  });
  const tails = (own: Log) => (found(own).longTails ?? []).map((item) => plainText(longTailSentence(item, own.names))).filter((line) => line.includes("Castle"));
  it("says since when, and how it was before", () => expect(tails(paid(Date.UTC(2024, 7, 1)))).toEqual([expect.stringMatching(/^Since (?:Jul|Aug) 2024 (?:7|8)\d% of the cases with insurer “Castle” take more than .* from “Invoice sent” to “Paid”, .* before and .* of the others\.$/)]));
  it("and no date where it was always so", () => expect(tails(paid(0)).filter((line) => line.startsWith("Since"))).toEqual([]));
});

describe("round SH: a company that is slow in the early hours", () => {
  it("is told, and not each of its teams", () => {
    const own = many(8000, 300, 17, (start, luck) => {
      const handler = pick(luck, ["Skyhand", "Aerocare", "Tarmac"]), team = `${handler} ${1 + Math.floor(4 * luck())}`, day = Math.floor(start / DAY) * DAY, hour = 5 + 16 * luck(), off = day + hour * HOUR;
      return { more: { handler }, rows: [["Doors open", off - HOUR / 4, pick(luck, ["Crew A", "Crew B", "Crew C"])], ["Passengers off", off, pick(luck, ["Crew A", "Crew B", "Crew C"])], ["Cleaned", off + (handler === "Skyhand" && hour < 8 ? 0.55 : 0.2) * (0.8 + 0.4 * luck()) * HOUR, team], ["Pushback", off + 1.2 * HOUR, pick(luck, ["Crew A", "Crew B", "Crew C"])]] };
    });
    const lines = (found(own).weekTimes ?? []).map((item) => plainText(weekSentence(item, own.names, hours))).filter((line) => line.includes("Skyhand"));
    expect(lines).toEqual([expect.stringMatching(/with handler “Skyhand” where “Passengers off” is between 5:00 and 8:00/)]);
  });
});

describe("round SH: what is as before again by the end of the log", () => {
  const flights = (cold: (month: number) => boolean) => many(9000, 330, 19, (start, luck) => ({
    more: { stand: pick(luck, ["Gate", "Remote"]) }, rows: [["On block", start], ...(cold(new Date(start).getUTCMonth()) && luck() < 0.15 ? [["De-iced", start + HOUR]] as Row[] : []), ["Pushback", start + (2 + luck()) * HOUR]],
  }));
  const told = (own: Log) => short(own).filter((line) => line.includes("“De-iced”"));
  it("is told as the months it was otherwise", () => expect(told(flights((month) => month < 3 || month > 9))).toEqual([expect.stringMatching(/^None of the cases started in (?:Mar|Apr) to (?:Sep|Oct) 2024 went through “De-iced”, 1[3-7]% of those before and after\.$/)]));
  it("and what did not come back as a change", () => expect(told(flights((month) => month < 3))).toEqual([expect.stringMatching(/^Since (?:Mar|Apr) 2024 none of the cases go through “De-iced”, 1[3-7]% before\./)]));
  it("asks the last periods only where they have cases enough", () => {
    const periods = (...rows: readonly [number, number][]) => rows.map(([cases, held]) => ({ name: "", cases, held, usable: true }));
    expect(cameBack({ at: 1, periods: periods([500, 75], [900, 0], [500, 80]) })).toBe(2);
    expect(cameBack({ at: 1, periods: periods([500, 75], [900, 0], [500, 15]) })).toBe(null);
    expect(cameBack({ at: 1, periods: periods([500, 75], [900, 0], [12, 6]) })).toBe(null);
  });
  it("is no change in who breaks a rule, either", () => {
    const months = (last: number) => [200, 210, 190, 20, 25, 15, 22, 18, last].map((broken) => ({ cases: 1000, broken }));
    expect(brokenSince(months(19))).toBe(3);
    expect(brokenSince(months(205))).toBe(null);
  });
});

describe("round SH: why it takes longer", () => {
  it("leaves out a second reason that is small beside the first", () => {
    const names = ["A", "B", "C", "D"], text = (second: number) => reasonsText([{ from: 0, to: 1, gap: 20 * 3600 }, { from: 2, to: 3, gap: second * 3600 }], names, hours);
    expect(text(2)).toBe(" They spend 20 h more between “A” and “B”.");
    expect(text(8)).toBe(" They spend 20 h more between “A” and “B” and 8 h more between “C” and “D”.");
  });
});

describe("round SH: a time of the day that comes of a step left out", () => {
  const pair = { causes: [{ kind: "value", key: "insurer", words: "“Nordia”" }, { kind: "undone", step: 1 }], ids: new Int32Array(0), waits: { from: 2, to: 3, cases: 100, median: 9, others: 300, othersMedian: 3 } } as unknown as CombinedCause;
  const week = (to: number, name: string) => ({ kind: "wait", from: 2, to, window: { unit: "hour", from: 9, length: 9 }, cases: [200, 100], ids: new Int32Array(0), median: [5, 4], mean: [5, 4], by: { name, others: [3, 3] } }) as unknown as WeekFinding;
  it("is not told beside it, and any other is", () => {
    expect(withoutLeftOut([week(3, "Nordia"), week(4, "Nordia"), week(3, "Castle")], [pair])).toEqual([week(4, "Nordia"), week(3, "Castle")]);
    expect(withoutLeftOut([week(3, "Nordia")], [{ ...pair, causes: [pair.causes[0]] } as CombinedCause])).toHaveLength(1);
  });
});
