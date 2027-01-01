// Round SG: a step left out is one of two things that come together; a kind of case that came is told with what it does; one part of the log under two names
// is told once; a place that does not work at weekends is told so; and two findings that were none.
import { describe, expect, it } from "vitest";
import { calendarSeconds } from "../src/calendar-seconds";
import { heldUpSlices } from "../src/held-up";
import { plainText } from "../src/log-parts";
import { inShort } from "../src/report";
import { logCasesSlices } from "../src/over-time";
import { reportFindingSlices } from "../src/report-findings";
import { causeCasesWords, causeSentence, withoutPairedSkips } from "../src/combined-causes";
import { longTailSlices } from "../src/long-tails";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";
import { weekSentence } from "../src/week-times";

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

/** Orders packed with a check or without; of `both` one in three lacks something, of the others one in twenty-five. */
const orders = (both: (size: number, checked: boolean) => boolean, { sizes = [50, 100, 250, 1000], late = 0, seed = 11 } = {}) => {
  const luck = dice(seed);
  return log(Array.from({ length: 6000 }, (_, at) => {
    const start = START + at * 300 * DAY / 6000, size = sizes[Math.floor(luck() * sizes.length)], checked = luck() < 0.55, after = !checked && luck() < late, packed = start + (2 + 3 * luck()) * HOUR, sent = packed + (3 + 4 * luck()) * HOUR, missing = luck() < (both(size, checked) ? 0.33 : 0.04);
    return { more: { size: String(size), colour: luck() < 0.5 ? "red" : "blue" }, rows: [["Ordered", start], ["Packed", packed], ...(checked ? [["Checked", packed + HOUR]] as Row[] : []), ["Sent", sent], ...(after ? [["Checked", sent + HOUR]] as Row[] : []), ["Delivered", sent + 20 * HOUR], ...(missing ? [["Item missing", sent + 30 * HOUR]] as Row[] : []), ["Closed", sent + 60 * HOUR]] as Row[] };
  }));
};
const undoneOf = (own: Log) => (found(own).combined ?? []).filter(({ causes }) => causes.some(({ kind }) => kind === "undone"));

describe("round SG: a step left out, where it only matters with something else", () => {
  const own = orders((size, checked) => size >= 1000 && !checked), [pair, ...more] = undoneOf(own), line = plainText(causeSentence(pair, own.names, hours));
  it("is told with what it matters for, also of a column of four numbers", () => {
    expect(more).toEqual([]);
    expect(line).toMatch(/^3\d% of the cases with size of 1,000 or more and without “Checked” go through “Item missing”; with only /);
    expect(short(own).filter((text) => text.includes("“Item missing”"))).toEqual([line]);
    expect(causeCasesWords(pair, own.names)).toBe("cases with size of 1,000 or more and without “Checked”");
  });
  it("a number is told from where on it counts, as beside any other thing", () => {
    const among = orders((size, checked) => size >= 83 && !checked, { sizes: Array.from({ length: 120 }, (_, at) => at + 1) }), [item] = undoneOf(among), from = Number(/^cases with size of (\d+) or more and without “Checked”$/.exec(causeCasesWords(item, among.names))![1]);
    expect(Math.abs(from - 83)).toBeLessThanOrEqual(2);
  });
  it("its cases are those that came to the next step without it", () => {
    const rows = Array.from(pair.ids, (index) => own.traces[index]);
    expect(rows.every(({ events }) => (events[0].attributes as Record<string, string>).size === "1000" && events.every(({ activity }) => own.names[activity as unknown as number] !== "Checked"))).toBe(true);
    expect(rows.length).toBe(own.traces.filter(({ events }) => (events[0].attributes as Record<string, string>).size === "1000" && !events.some(({ activity }) => own.names[activity as unknown as number] === "Checked")).length);
  });
  it("and nothing of two things where it matters for all alike, or for none", () => {
    expect(undoneOf(orders((_, checked) => !checked))).toEqual([]);
    expect(undoneOf(orders((size) => size >= 1000))).toEqual([]);
    expect(undoneOf(orders(() => false))).toEqual([]);
  });
  it("nor where the step is done after the next one in many cases", () => expect(undoneOf(orders((size, checked) => size >= 1000 && !checked, { late: 0.6 }))).toEqual([]));
  it("what comes of leaving it out is not told a second time", () => {
    const [step, then] = ["Checked", "Item missing"].map((name) => own.names.indexOf(name));
    expect(withoutPairedSkips([{ step, then }, { step, then, extra: true as const }, { step, then: then + 1 }], [pair])).toEqual([{ step, then, extra: true }, { step, then: then + 1 }]);
  });
});

describe("round SG: a kind of case that came is told with what it does", () => {
  const SEP = Date.UTC(2024, 7, 1), releases = (fails: number) => {
    const luck = dice(5);
    return log(Array.from({ length: 6000 }, (_, at) => {
      const start = START + at * 300 * DAY / 6000, now = start >= SEP && luck() < 0.55, failed = luck() < (now ? fails : 0.03), shift = failed ? HOUR : 0;
      return { more: { version: now ? "7.2" : "7.1", city: luck() < 0.5 ? "Lyon" : "Lille" }, rows: [["Placed", start], ...(failed ? [["Payment failed", start + HOUR / 2]] as Row[] : []), ["Paid", start + HOUR + shift], ["Sent", start + (5 + 10 * luck()) * HOUR], ["Delivered", start + (25 + 20 * luck()) * HOUR]] as Row[] };
    }));
  };
  it("in one line, and neither the share nor the kind's by itself", () => {
    const lines = short(releases(0.2)).filter((line) => line.includes("7.2") || line.includes("“Payment failed”"));
    expect(lines.length).toBe(1);
    expect(lines[0]).toMatch(/^Since Aug 2024 cases with version “7.2” make up 5\d% of all, none before\. (?:19|2\d)% of them go through “Payment failed”, [234]% of the others: 1\d% of all since then, [234]% before\./);
  });
  it("where it does nothing else, only that it came", () => {
    const lines = short(releases(0.03)).filter((line) => line.includes("7.2"));
    expect(lines).toEqual([expect.stringMatching(/^Since Aug 2024 cases with version “7.2” make up 5\d% of all, none before\.$/)]);
  });
});

describe("round SG: one part of the log under two names", () => {
  const MAY = Date.UTC(2024, 4, 1), visits = (mixed: number) => {
    const luck = dice(3);
    return log(Array.from({ length: 6000 }, (_, at) => {
      const start = START + at * 300 * DAY / 6000, region = ["North", "East", "South"][Math.floor(3 * luck())], east = region === "East", team = luck() < mixed ? "Crew C" : east ? "Crew B" : "Crew A", wait = (east && start >= MAY ? 14 : 5) * (0.7 + 0.6 * luck()) * DAY;
      // Some are given up before a crew is known.
      if (luck() < 0.06) return { more: { region } as Record<string, string>, rows: [["Ordered", start], ["Cancelled", start + 2 * DAY * luck()]] as Row[] };
      return { more: { region, team }, rows: [["Ordered", start], ["Planned", start + DAY * luck()], ...(luck() < 0.15 ? [["Nobody in", start + DAY + wait], ["Visited", start + 3 * DAY + wait]] as Row[] : [["Visited", start + DAY + wait]] as Row[]), ["Invoiced", start + 3 * DAY + wait + (4 + 3 * luck()) * DAY]] as Row[] };
    }));
  };
  it("is told once, with the other name", () => {
    const lines = short(visits(0)).filter((line) => /East|Crew B/.test(line));
    expect(lines.length).toBe(1);
    expect(lines[0]).toMatch(/^Since May 2024 cases with .* They are nearly the same as the cases with (?:region|team) “/);
  });
  it("two that are not the same are not said to be", () => expect(short(visits(0.5)).some((line) => line.includes("nearly the same"))).toBe(false));
});

describe("round SG: a place that does not work at weekends", () => {
  const dates = (closed: readonly string[], out = 0.05) => {
    const luck = dice(17);
    return log(Array.from({ length: 6000 }, (_, at) => {
      const start = START + at * 300 * DAY / 6000, region = ["North", "East", "South"][Math.floor(3 * luck())], checked = start + 5 * HOUR * luck();
      let given = checked + (3 + 6 * luck()) * HOUR;
      while (closed.includes(region) && [0, 6].includes(new Date(given).getUTCDay())) given += DAY;
      const visit = given + (4 + 2 * luck()) * DAY, missed = luck() < (new Date(visit).getUTCDay() === 1 ? out : 0.05);
      return { more: { region }, rows: [["Ordered", start], ["Checked", checked], ["Date given", given], ...(missed ? [["Nobody in", visit]] as Row[] : []), ["Visited", visit + (missed ? 3 * DAY : 0)]] as Row[] };
    }));
  };
  const offOf = (own: Log) => (found(own).weekTimes ?? []).filter((item) => item.kind === "wait" && item.off);
  it("is told so, with the wait it makes", () => {
    const own = dates(["East"]), [item, ...more] = offOf(own);
    expect(more).toEqual([]);
    expect(item.kind === "wait" && item.off).toEqual({ days: [5, 6], never: true });
    expect(plainText(weekSentence(item, own.names, hours))).toMatch(/^With region “East”, “Date given” is not done at weekends, with the others it is: cases with “Checked” (?:on a|at the) .+ typically wait \d+(?:\.\d)? h for it, \d(?:\.\d)? h on other days\.$/);
    expect(short(own).some((line) => line.startsWith("With region “East”, “Date given” is not done at weekends"))).toBe(true);
  });
  it("also beside something else that is so on a day of the week", () => {
    const lines = short(dates(["East"], 0.5));
    expect([lines.some((line) => line.startsWith("“Nobody in” ")), lines.some((line) => line.startsWith("With region “East”, “Date given” is not done at weekends"))]).toEqual([true, true]);
  });
  it("and not where nobody does it then", () => expect(offOf(dates(["North", "East", "South"]))).toEqual([]));
});

describe("round SG: what was told and is not so", () => {
  const SPAN = 200, N = 3000, end = START + SPAN * DAY, until = (rows: readonly Row[]) => rows.filter(([, at]) => at < end);
  /** One in four of the ledger's wait a month, as ever; `stop`: from then on none of them goes on. */
  const held = (seed: number, stop = Infinity) => {
    const luck = dice(seed), own = log(Array.from({ length: N }, (_, at) => {
      const start = START + at * SPAN * DAY / N, kind = at % 10 ? "Other" : "Ledger", wait = (kind === "Ledger" && luck() < 0.24 ? 30 : 5) * (0.8 + 0.4 * luck()) * DAY, next = kind === "Ledger" && start > START + stop * DAY ? Infinity : start + HOUR + wait;
      return { more: { kind }, rows: until([["Opened", start], ["Assigned", start + HOUR], ["Worked on", next], ["Closed", next + HOUR]]) };
    }));
    return wholly(heldUpSlices(wholly(logCasesSlices(own.traces, own.names)), calendarSeconds)).map(({ value }) => value);
  };
  it("no more than usual of them are still there", () => expect([8793, 16_609, 22_471, 33_218].map((seed) => held(seed))).toEqual([[], [], [], []]));
  it("but where none goes on any more they are held up", () => expect(held(16_609, 140)).toEqual(["Ledger"]));

  /** A number is brought along from another company, which takes two days; `never`: those without one have nothing to ask for. */
  const late = (never: boolean) => {
    const luck = dice(9), { names, traces } = log(Array.from({ length: N }, (_, at) => {
      const start = START + at * SPAN * DAY / N, from = luck() < 0.12 ? "none" : luck() < 0.5 ? "Alpha" : "Beta", given = start + DAY * luck(), asked = given + (from === "none" && luck() < 0.3 ? 20 : 0.2) * DAY, went = from === "none" && never ? given : asked + 2 * DAY;
      return { more: { from }, rows: until([["Ordered", start], ["Date given", given], ...(from === "none" && never ? [] : [["Number asked for", asked]] as Row[]), ["Connected", went + (never ? 15 : 1) * DAY * (1 + luck())]]) };
    })), { table, running } = wholly(logCasesSlices(traces, names));
    return wholly(longTailSlices(traces, { table, running, end }, attributeBreakdowns(traces), calendarSeconds)).map(({ label, from, to }) => [label, names[from], names[to]]);
  };
  it("whoever never goes to a step does not wait long for it", () => expect(late(true).filter(([label, , to]) => label === "from “none”" && to === "Number asked for")).toEqual([]));
  it("whoever goes there and waits a month for it does", () => expect(late(false)).toContainEqual(["from “none”", "Date given", "Number asked for"]));
});
