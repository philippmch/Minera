// Round SJ: the step that saves cases after something went wrong; where a finding about what comes of cases does not hold; what came late
// beside what came soon at the same hour; and a column told instead of whoever it names.
import { describe, expect, it } from "vitest";
import { plainText } from "../src/log-parts";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { causeSentence, combinedHead, withoutPairs } from "../src/combined-causes";
import { lateOutcomeSentence } from "../src/late-outcomes";
import { whereWords } from "../src/outcomes";
import { wholly } from "../src/slices";
import { systemNamed } from "../src/system-work";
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

describe("round SJ: a step that saves cases", () => {
  /** Orders, a third of them with a payment that failed; `after` says what comes of these. */
  const orders = (after: (failed: number, luck: () => number, kind: string) => Row[], kinds: readonly string[] = ["Books", "Garden", "Toys"]) => many(4000, 300, 5, (start, luck) => {
    const kind = pick(luck, kinds), rows: Row[] = [["Ordered", start]];
    let paid = start + HOUR;
    if (luck() < 0.35) { const more = after(start + HOUR, luck, kind); rows.push(["Payment failed", start + HOUR], ...more); if (more.some(([step]) => step === "Given up")) return { more: { kind }, rows }; paid = Math.max(...more.map(([, at]) => at), start + HOUR) + (6 + 20 * luck()) * HOUR; }
    return { more: { kind }, rows: [...rows, ["Paid", paid], ["Packed", paid + 5 * HOUR], ["Delivered", paid + 2 * DAY]] };
  });
  const reminded = (without: number, withIt: number) => orders((failed, luck) => {
    const sent = luck() < 0.5, lost = luck() < (sent ? withIt : without);
    return [...(sent ? [["Reminder sent", failed + 4 * HOUR]] as Row[] : []), ...(lost ? [["Given up", failed + 3 * DAY]] as Row[] : [])];
  });
  it("is told by how many are lost without it and with it, among the first things of the log", () => {
    const own = reminded(0.6, 0.15), line = /^(?:5\d|6\d)% of the cases without “Reminder sent” that come to “Payment failed” go on to “Given up”, 1\d% of those with it\.$/;
    expect(pairs(own)).toEqual([expect.stringMatching(line)]);
    expect(short(own)).toContainEqual(expect.stringMatching(line));
    expect(combinedHead(found(own).combined!)).toBe("Where a step is left out");
  });
  it("keeps the cases without it that came to the step, and no others", () => {
    const own = reminded(0.6, 0.15), [{ ids, comes }] = found(own).combined!, did = (index: number, step: string) => own.traces[index].events.some(({ activity }) => own.names[activity as unknown as number] === step);
    expect(ids.length).toBe(comes!.cases);
    expect([...ids].every((index) => did(index, "Payment failed") && !did(index, "Reminder sent"))).toBe(true);
  });
  it("and not where as many are lost with it", () => {
    expect(pairs(reminded(0.4, 0.4))).toEqual([]);
  });
  it("nor where those without it had gone before it could come", () => {
    // Half give up within the hour; of those still there as many give up with a reminder as without.
    expect(pairs(orders((failed, luck) => {
      if (luck() < 0.5) return [["Given up", failed + HOUR * luck()]];
      const sent = luck() < 0.5, lost = luck() < 0.15;
      return [...(sent ? [["Reminder sent", failed + DAY]] as Row[] : []), ...(lost ? [["Given up", failed + 3 * DAY]] as Row[] : [["Called", failed + 2 * DAY]] as Row[])];
    }))).toEqual([]);
  });
  it("nor where it is the kind of case that gets it that is not lost", () => {
    const own = orders((failed, luck, kind) => {
      const sent = luck() < (kind === "Books" ? 0.95 : 0.05), lost = luck() < (kind === "Books" ? 0.1 : 0.7);
      return [...(sent ? [["Reminder sent", failed + 4 * HOUR]] as Row[] : []), ...(lost ? [["Given up", failed + 3 * DAY]] as Row[] : [])];
    }, ["Books", "Garden"]);
    expect(pairs(own).filter((line) => line.includes("without “Reminder sent” that come"))).toEqual([]);
  });
  it("nor what was decided, after which nobody is lost", () => {
    expect(pairs(reminded(0.6, 0))).toEqual([]);
  });
  it("and is told as a step left out where most cases do it, with who leaves it out, and not twice", () => {
    const own = many(3000, 300, 8, (start, luck) => {
      const who = pick(luck, ["Ann", "Ben", "Cleo"]), checked = luck() < (who === "Ben" ? 0.3 : 0.95), back = luck() < (checked ? 0.03 : 0.25);
      return { rows: [["Received", start], ...(checked ? [["Checked", start + HOUR, "Dora"]] as Row[] : []), ["Approved", start + 3 * HOUR, who], ["Paid", start + DAY], ...(back ? [["Reclaimed", start + 9 * DAY]] as Row[] : [])] };
    });
    expect(found(own).skippedSteps).toHaveLength(1);
    expect(pairs(own)).toEqual([]);
  });
  it("nor the step that is itself the way on", () => {
    expect(pairs(orders((failed, luck) => luck() < 0.4 ? [["Given up", failed + 3 * DAY]] : [["Paid by card", failed + 4 * HOUR]])).filter((line) => line.includes("Paid by card"))).toEqual([]);
  });
});

describe("round SJ: where what comes of cases does not hold", () => {
  const orders = (fails: (pay: string, country: string) => number, countries: readonly string[] = ["DE", "FR", "NL", "BE", "AT", "ES"]) => many(6000, 300, 9, (start, luck) => {
    const pay = pick(luck, ["Transfer", "Card", "Card"]), country = pick(luck, countries), failed = luck() < fails(pay, country);
    return { more: { pay, country }, rows: [["Ordered", start], ...(failed ? [["Payment failed", start + HOUR]] as Row[] : []), ["Paid", start + 5 * HOUR], ["Delivered", start + 2 * DAY]] };
  });
  const places = (own: Log) => (found(own).outcomes ?? []).map((item) => [item.label, whereWords(item)]);
  it("is told with the finding", () => {
    const own = orders((pay, country) => pay === "Transfer" && country !== "NL" ? 0.3 : 0.05);
    expect(places(own)).toEqual([["pay “Transfer”", expect.stringMatching(/^Not so with country “NL”: there \d% (?:either way|and \d%); elsewhere (?:2\d|3\d)% and \d%\.$/)]]);
    expect(short(own)).toContainEqual(expect.stringMatching(/^2\d% of the cases with pay “Transfer” go through “Payment failed”, \d% of the others\. Not so with country “NL”/));
  });
  it("and told once, by where it holds, where these are few", () => {
    const own = orders((pay, country) => pay === "Transfer" && country !== "NL" ? 0.3 : 0.05, ["DE", "DE", "FR", "NL"]), { outcomes, combined } = found(own);
    expect(outcomes!.map(({ except }) => except?.label)).toEqual(["country “NL”"]);
    expect(withoutPairs(outcomes!, combined!)).toEqual([]);
    expect(short(own).filter((line) => line.includes("“Payment failed”"))).toEqual([expect.stringMatching(/^3\d% of the cases with pay “Transfer” and country “DE” or “FR” go through “Payment failed”/)]);
  });
  it("and not where it holds everywhere", () => {
    expect(places(orders((pay) => pay === "Transfer" ? 0.3 : 0.05))).toEqual([["pay “Transfer”", ""]]);
  });
  it("nor where it is so with one value alone, and not with any of the others", () => {
    expect(places(orders((pay, country) => pay === "Transfer" && country === "DE" ? 0.5 : 0.05)).filter(([, where]) => where.startsWith("Not so"))).toEqual([]);
    expect(places(orders((pay, country) => pay === "Transfer" && (country === "DE" || country === "FR") ? 0.5 : 0.05)).filter(([, where]) => where.startsWith("Not so"))).toEqual([]);
  });
  it("nor one of two values with which it does not hold, as if the other were like the rest", () => {
    expect(places(orders((pay, country) => pay === "Transfer" && country !== "NL" && country !== "AT" ? 0.3 : 0.05)).filter(([, where]) => where.startsWith("Not so"))).toEqual([]);
  });
  it("nor where it is less there but still so", () => {
    expect(places(orders((pay, country) => pay === "Transfer" ? country === "NL" ? 0.17 : 0.3 : 0.05))).toEqual([["pay “Transfer”", ""]]);
  });
});

describe("round SJ: what came late and what came soon at the same hour", () => {
  const turns = (iced: (hour: number, slow: boolean) => number) => many(6000, 300, 3, (start, luck) => {
    const day = START - 6 * HOUR + Math.floor((start - START) / DAY) * DAY, early = luck() < 0.4, hour = early ? 5 + 3 * luck() : 12 + 6 * luck(), slow = luck() < (early ? 0.7 : 0.2), at = day + hour * HOUR, cleaned = at + (slow ? 40 + 10 * luck() : 5 + 5 * luck()) * 60_000;
    return { rows: [["Fuelled", at], ["Cleaned", cleaned], ...(luck() < iced(hour, slow) ? [["De-iced", cleaned + HOUR / 4]] as Row[] : []), ["Left", cleaned + HOUR / 2]] };
  });
  const late = (own: Log) => (found(own).lateOutcomes ?? []).map((item) => plainText(lateOutcomeSentence(item, own.names)));
  it("is no reason where the hour is", () => {
    expect(late(turns((hour) => hour < 10 ? 0.5 : 0.02))).toEqual([]);
  });
  it("and is one where it makes the difference at any hour", () => {
    expect(late(turns((_, slow) => slow ? 0.5 : 0.1))).toEqual([expect.stringMatching(/^When “Cleaned” comes more than .* “De-iced”/)]);
  });
});

describe("round SJ: names", () => {
  it("of systems are known: a mailer, a payment gateway", () => {
    expect(["Mailer", "Pay gateway", "Payment Gateway", "gateway-02"].filter((name) => !systemNamed(name))).toEqual([]);
    expect(["Gateway team", "Mailer support", "Gatewood", "J. Mailer-Support"].filter(systemNamed)).toEqual([]);
  });
  it("of a carrier are told as the column has them, and not as who worked on a case", () => {
    const own = many(3000, 300, 4, (start, luck) => {
      const carrier = pick(luck, ["Swift", "Norpost", "Blue"]), slow = carrier === "Swift" && start > START + 200 * DAY, sent = start + 5 * HOUR;
      // Whoever delivers has none of the orders called off, which the column has.
      if (luck() < 0.06) return { more: { carrier }, rows: [["Ordered", start, "Shop"], ["Called off", start + (1 + 9 * luck()) * DAY, "Shop"]] };
      return { more: { carrier }, rows: [["Ordered", start, "Shop"], ["Packed", sent, pick(luck, ["Ann", "Ben"])], ["Delivered", sent + (slow ? 6 : 2) * DAY * (0.8 + 0.4 * luck()), carrier]] };
    });
    expect(short(own)[0]).toMatch(/^Since .* cases with carrier “Swift” take /);
  });
});
