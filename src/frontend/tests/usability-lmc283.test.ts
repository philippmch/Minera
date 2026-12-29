// Round LM-C283: amounts in several currencies in one column, limits told at the number they are at, changes that spare one kind of case or are none,
// and what the people of a step are said to have more of.
import { describe, expect, it } from "vitest";
import { amountsText, fileWithPlainAmounts, readAmounts } from "../src/csv-amounts";
import { casesOfLogSlices } from "../src/flat-cases";
import { plainText } from "../src/log-parts";
import { reportSections, type ReportSection } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6);
const iso = (time: number) => new Date(time).toISOString();

interface Step { step: number; at: number; from?: number; who?: string; more?: Record<string, string> }
const trace = (id: number, steps: readonly Step[], attributes: Record<string, string> = {}) => ({ case_id: `C${id}`, attributes: {}, events: [...steps].sort((a, b) => a.at - b.at).map(({ step, at, from, who, more }) => ({
  activity: step, resource: who ?? null, timestamp: iso(at), attributes: { ...attributes, ...more, ...(from === undefined ? {} : { start_timestamp: iso(from) }) },
})) }) as unknown as Trace;

/** What is found out about a log, `whole` the one it was filtered from. */
function foundIn(names: readonly string[], traces: readonly Trace[], whole?: readonly Trace[]) {
  const counts = names.map(() => [0, 0, 0]), edges = new Map<string, { source: number; target: number; count: number }>(), variants = new Map<string, { count: number; activities: number[] }>();
  for (const { events } of traces) {
    const steps = events.map(({ activity }) => activity as unknown as number), key = steps.join();
    steps.forEach((step, at) => {
      counts[step][0]++; if (!at) counts[step][1]++; if (at === steps.length - 1) { counts[step][2]++; return; }
      const way = `${step},${steps[at + 1]}`, edge = edges.get(way);
      if (edge) edge.count++; else edges.set(way, { source: step, target: steps[at + 1], count: 1 });
    });
    const variant = variants.get(key);
    if (variant) variant.count++; else variants.set(key, { count: 1, activities: steps });
  }
  const data = { dataset: "log", activities: names.map((name, at) => ({ name, count: counts[at][0], start_count: counts[at][1], end_count: counts[at][2] })), edges: [...edges.values()], trace_count: traces.length, event_count: traces.reduce((all, { events }) => all + events.length, 0), variants: [...variants.values()].sort((a, b) => b.count - a.count), resources: { resources: [...new Set(traces.flatMap(({ events }) => events.flatMap(({ resource }) => resource ? [resource] : [])))].map((name) => ({ name, event_count: 100 })) } } as unknown as MineraExport;
  return wholly(reportFindingSlices({ data, traces, whole: whole && wholly(casesOfLogSlices(whole, names)), working: { on: false, text: "" }, map: null, mapNote: null } as never));
}
const linesOf = (sections: readonly ReportSection[]) => [...new Set(sections.flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item)) : [])))];
/** All lines the report has of a log, each once. */
const report = (names: readonly string[], traces: readonly Trace[], whole?: readonly Trace[]) => linesOf(reportSections(foundIn(names, traces, whole)));

const until = (names: readonly string[], cases: readonly { steps: readonly (readonly [string, number, string?])[]; more: Record<string, string> }[], end: number) =>
  cases.flatMap(({ steps, more }, id) => { const own = steps.filter(([, at]) => at <= end).map(([name, at, who]) => ({ step: names.indexOf(name), at, who })); return own.length ? [trace(id, own, more)] : []; });

/** Around `middle`, now and then far longer, as waits are. */
const wait = (middle: number, luck: () => number, wide = 0.4) => middle * Math.exp(wide * Math.sqrt(-2 * Math.log(luck())) * Math.cos(2 * Math.PI * luck()));
/** A bell's worth of luck around `middle`. */
const around = (middle: number, luck: () => number) => middle * (0.6 + 0.8 * (luck() + luck()) / 2);
type Made = { steps: [string, number, string?][]; more: Record<string, string> };

describe("round LM-C283: amounts in several currencies in one column", () => {
  const read = async (text: string) => { const file = await fileWithPlainAmounts(new File([text], "spesen.csv"), text, false); return { text: file && await file.text(), columns: readAmounts(file) }; };
  const table = (head: string, ...rows: string[]) => [head, ...rows].join("\n") + "\n";
  it("are numbers, with the currency of each beside them", async () => {
    const { text, columns } = await read(table("Nr;Betrag;Zweck", "a;CHF 1'234.50;Reise", "b;EUR 88.20;Bewirtung", "c;;Reise", "d;€ 12.00;Material"));
    expect(text).toBe(table("Nr;Betrag;Zweck;Currency", "a;1234.50;Reise;CHF", "b;88.20;Bewirtung;EUR", "c;;Reise;", "d;12.00;Material;EUR"));
    expect(amountsText(columns)).toContain("“Betrag” is in several currencies (CHF, EUR): the one of each amount stands in “Currency”, and none is converted.");
  });
  it("each column has its own where there are two, or the file has one already", async () => {
    expect((await read(table("Id,Net,Tax", "a,$10.50,$1.50", "b,£20.00,£4.00"))).text).toBe(table("Id,Net,Tax,Currency,Tax currency", "a,10.50,1.50,$,$", "b,20.00,4.00,GBP,GBP"));
    expect((await read(table("Id,Paid,Currency", "a,$10.50,USD", "b,£20.00,USD"))).text).toBe(table("Id,Paid,Currency,Paid currency", "a,10.50,USD,$", "b,20.00,USD,GBP"));
  });
  it("one currency written in two ways is one", async () => expect((await read(table("Id,Paid", "a,€10.50", "b,EUR 20.00"))).text).toBe(table("Id,Paid (€)", "a,10.50", "b,20.00")));
  it("but several units stay text", async () => expect((await read(table("Id,Size", "a,5 kg", "b,500 g"))).text).toBeNull());
});

describe("round LM-C283: limits are told at the number they are at", () => {
  it("a time between the round ones where it parts the cases so much better", () => {
    const NAMES = ["Placed", "Delivered", "Refunded"], made = (limit: number) => {
      const luck = dice(51), cases: Made[] = [];
      for (let id = 0; id < 5000; id++) {
        const start = START + luck() * 300 * DAY, took = 20 + 80 * luck() * luck() + 20 * luck(), steps: Made["steps"] = [["Placed", start], ["Delivered", start + took * 60_000]];
        if (luck() < (took > limit ? 0.35 : 0.02)) steps.push(["Refunded", start + (took + 60 + 300 * luck()) * 60_000]);
        cases.push({ steps, more: {} });
      }
      return report(NAMES, until(NAMES, cases, Date.UTC(2026, 5, 1))).filter((line) => /“Refunded”/.test(line) && /more than/.test(line)).join();
    };
    expect(made(70)).toMatch(/more than 70 minutes/);
    expect(made(60)).toMatch(/more than 1 hour/);
  });
  it("but not where the round one does about as well", () => {
    const NAMES = ["Placed", "Delivered", "Refunded"], luck = dice(119), cases: Made[] = [];
    for (let id = 0; id < 900; id++) {
      // The longer it takes the more are refunded, from no minute on.
      const start = START + luck() * 300 * DAY, took = wait(45, luck), steps: Made["steps"] = [["Placed", start], ["Delivered", start + took * 60_000]];
      if (luck() < 0.4 / (1 + Math.exp((60 - took) / 12))) steps.push(["Refunded", start + (took + 60 + 300 * luck()) * 60_000]);
      cases.push({ steps, more: {} });
    }
    expect(report(NAMES, until(NAMES, cases, Date.UTC(2026, 5, 1))).filter((line) => /“Refunded”/.test(line) && /more than/.test(line)).join()).toMatch(/more than 1 hour/);
  });
  it("nor by luck: a round time must tell already", () => {
    const NAMES = ["Weighed", "Moved", "Paid at the gate", "Invoiced", "Refused", "Left", "Refunded"], luck = dice(9127), cases: Made[] = [];
    for (let id = 0; id < 1500; id++) {
      const net = Math.round(luck() < 0.4 ? 100 + 700 * luck() : 900 + 6200 * luck() * luck() + 1500 * luck()), start = START + luck() * 338 * DAY, took = wait(45, luck) * 60_000, steps: Made["steps"] = [["Weighed", start]];
      if (luck() < 0.12) steps.push(["Moved", start + 5 * 60_000]);
      if (luck() < 0.1) steps.push(["Refused", start + 9 * 60_000]);
      steps.push([net < 850 ? "Paid at the gate" : "Invoiced", start + 15 * 60_000], ["Left", start + 15 * 60_000 + took]);
      if (luck() < 0.1) steps.push(["Refunded", start + took + wait(20, luck) * DAY]);
      cases.push({ steps, more: { "Net (kg)": String(net), Customer: luck() < 0.5 ? "Private" : "Town" } });
    }
    expect(report(NAMES, until(NAMES, cases, Date.UTC(2025, 11, 12))).filter((line) => /more than .*“Refunded”/.test(line))).toEqual([]);
  });
  it("a second number of a column, of another step", () => {
    const NAMES = ["Weighed", "Paid at the gate", "Invoiced", "Moved to scale 3", "Left"], luck = dice(53), cases: Made[] = [];
    for (let id = 0; id < 6000; id++) {
      const net = Math.round(luck() < 0.4 ? 100 + 700 * luck() : 900 + 6200 * luck() * luck() + 1500 * luck()), start = START + luck() * 300 * DAY, steps: Made["steps"] = [["Weighed", start]];
      if (luck() < (net >= 5000 ? 0.38 : 0.03)) steps.push(["Moved to scale 3", start + 5 * 60_000]);
      steps.push([net < 850 ? "Paid at the gate" : "Invoiced", start + 15 * 60_000], ["Left", start + 20 * 60_000]);
      cases.push({ steps, more: { "Net (kg)": String(net) } });
    }
    expect(report(NAMES, until(NAMES, cases, Date.UTC(2026, 5, 1))).filter((line) => /“Moved to scale 3”/.test(line)).join()).toMatch(/Net \(kg\) of 5,000 or more/);
  });
});

describe("round LM-C283: what changed, and what did not", () => {
  it("whoever waits for a second offer has not gone another way", () => {
    const NAMES = ["Applied", "Income checked", "Offer made", "Refused", "Accepted", "Contract", "Closed", "Turned away"], since = Date.UTC(2025, 6, 1), luck = dice(79), cases: Made[] = [];
    for (let id = 0; id < 5200; id++) {
      const far = luck() < 0.25, steps: Made["steps"] = []; let at = START + luck() * 335 * DAY;
      steps.push(["Applied", at]); at += wait(luck() < 0.3 ? 35 : 10, luck) * DAY; steps.push(["Income checked", at]);
      if (luck() < 0.1) steps.push(["Turned away", at + 2 * DAY]);
      else for (let round = 0; round < 3; round++) {
        at += wait(at >= since ? 40 : 14, luck) * DAY; steps.push(["Offer made", at]); at += wait(4, luck) * DAY;
        if (luck() < (far ? 0.47 : 0.12)) { steps.push(["Refused", at]); if (round === 2) steps.push(["Closed", at + 3 * DAY]); continue; }
        steps.push(["Accepted", at], ["Contract", at + wait(5, luck) * DAY]); break;
      }
      cases.push({ steps, more: { Floor: far ? "High" : "Low" } });
    }
    expect(report(NAMES, until(NAMES, cases, Date.UTC(2025, 11, 12))).filter((line) => /^Since .*go on to “Accepted”/.test(line))).toEqual([]);
  });
  it("cases are no quicker because more of them come to whoever corrects the address", () => {
    const NAMES = ["Placed", "Address corrected", "Accepted", "Delivered", "Refunded"], since = Date.UTC(2025, 8, 15), luck = dice(71), cases: Made[] = [];
    for (let id = 0; id < 9000; id++) {
      // Support corrects addresses, more of them since September, and refunds what comes late.
      const start = START + (114 + luck() * 227) * DAY, android = luck() < 0.42, steps: Made["steps"] = [["Placed", start, "App"]], took = wait(40, luck) * 60_000;
      if (luck() < (start >= since && android ? 0.22 : 0.04)) steps.push(["Address corrected", start + 3 * 60_000, "Support"]);
      steps.push(["Accepted", start + 6 * 60_000, `Kitchen ${Math.floor(20 * luck())}`], ["Delivered", start + 7 * 60_000 + took, `Courier ${Math.floor(60 * luck())}`]);
      if (luck() < 0.06) steps.push(["Refunded", start + took + wait(5, luck) * HOUR, "Support"]);
      cases.push({ steps, more: { App: android ? "Android" : "iOS" } });
    }
    const lines = report(NAMES, until(NAMES, cases, Date.UTC(2025, 11, 12))).filter((line) => /^Since Sep/.test(line));
    expect(lines.some((line) => /App “Android” go through “Address corrected”/.test(line))).toBe(true);
    expect(lines.filter((line) => /“Support”/.test(line))).toEqual([]);
  });
  /** Everybody but private customers pays three weeks later since August; private ones come by car. */
  const NAMES = ["Weighed in", "Weighed out", "Paid"], yard = (spares: boolean) => {
    const luck = dice(61), cases: Made[] = [], since = Date.UTC(2025, 7, 1);
    for (let id = 0; id < 6000; id++) {
      const start = START + luck() * 338 * DAY, kind = luck() < 0.4 ? "Private" : luck() < 0.6 ? "Company" : "Town", home = kind === "Private", out = start + around(25, luck) * 60_000, paid = home && spares ? 4 * 60_000 : around(start >= since ? 34 : 12, luck) * DAY;
      cases.push({ steps: [["Weighed in", start], ["Weighed out", out], ["Paid", out + paid]], more: { Customer: kind, "Tare (kg)": String(Math.round(around(home ? 1900 : 8200, luck))) } });
    }
    return report(NAMES, until(NAMES, cases, Date.UTC(2025, 11, 12)));
  };
  it("all but one kind of customer pay later, not the heavier cars", () => {
    const lines = yard(true).filter((line) => /^Since Aug/.test(line)).join("\n");
    expect(lines).toMatch(/Customer other than “Private”/);
    expect(lines).not.toMatch(/Tare/);
    expect(yard(false).join("\n")).not.toMatch(/other than “Private”/);
  });
});
