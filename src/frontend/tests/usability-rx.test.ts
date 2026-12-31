// Round RX: steps that come on a rhythm (a contract's monthly invoice) are no wait, each round can be a case, and what is said of 60 cases in 360,000 comes last.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { itsDaySentence, onRhythm, rhythmNote } from "../src/before-date";
import { BurstsNotice } from "../src/components/PauseNotice";
import { ItsDaySteps } from "../src/components/QueueWaits";
import { attributeBreakdowns, durationStandOuts, waitStandOuts } from "../src/attribute-breakdown";
import { casesOfLogSlices } from "../src/flat-cases";
import { plainText } from "../src/log-parts";
import { inShort, reportSections, type ReportSection } from "../src/report";
import { reportFindingSlices, soonFindingSlices } from "../src/report-findings";
import { everyWords, rhythmRoundSlices, rhythmSlices } from "../src/rhythm";
import { wholly } from "../src/slices";
import { stepStaySlices } from "../src/step-stays";
import type { MineraExport, Trace } from "../src/types";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2024, 0, 8, 6);
type Row = readonly [step: string, at: number, who?: string];
const log = (cases: readonly { rows: readonly Row[]; more?: Record<string, string> }[]) => {
  const names = [...new Set(cases.flatMap(({ rows }) => rows.map(([name]) => name)))];
  const traces = cases.map(({ rows, more = {} }, id) => ({ case_id: `C${id}`, attributes: {}, events: [...rows].sort((a, b) => a[1] - b[1]).map(([name, at, who]) => ({ activity: names.indexOf(name), resource: who ?? null, timestamp: new Date(at).toISOString(), attributes: more })) }) as unknown as Trace);
  return { names, traces };
};
type Log = ReturnType<typeof log>;
const flat = ({ names, traces }: Log) => wholly(casesOfLogSlices(traces, names));
const rhythms = (own: Log) => wholly(rhythmSlices(flat(own))).map((rhythm) => `${own.names[rhythm.step]} ${everyWords(rhythm)} ${rhythm.times}`);
const rounds = (own: Log) => { const found = wholly(rhythmRoundSlices(flat(own))); return found && [own.names[found.step], found.whole, found.rounds]; };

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
const found = (own: Log) => wholly(reportFindingSlices({ data: dataOf(own), traces: own.traces, whole: undefined, working: { on: false, text: "" }, map: null, mapNote: null } as never));
const linesOf = (sections: readonly ReportSection[]) => [...new Set(sections.flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item)) : block.kind === "text" ? [plainText(block.text)] : [])))];

/** Contracts billed every `apart` days; `late`: how many of the times are so many days off; `paid`: days until the payment, by contract. */
const contracts = ({ size = 120, apart = 30, off = 0, late = 0, times = 12, paid = (id: number): number => id % 10 ? 3 : 9 } = {}) => {
  const luck = dice(17);
  return log(Array.from({ length: size }, (_, id) => {
    const begun = START + luck() * 60 * DAY, rows: Row[] = [["Contract signed", begun, "Ann"]];
    for (let n = 1; n <= times; n++) {
      const bill = begun + n * apart * DAY + (luck() < off ? late * DAY : 0);
      rows.push(["Invoice sent", bill, "SYSTEM"], ["Payment received", bill + (paid(id) + 3 * luck() * luck()) * DAY, "Bank"]);
    }
    return { rows, more: { Channel: id % 10 ? "Direct" : "Partner" } };
  }));
};

describe("round RX: steps on a rhythm", () => {
  const BILLED = contracts();
  it("are found by the times between them, the one the others follow", () => {
    expect(rhythms(BILLED)).toEqual(["Invoice sent every 30 days 12"]);
    expect(rhythms(contracts({ apart: 7, paid: () => 1 }))).toEqual(["Invoice sent every week 12"]);
  });
  it("of two as even the one that is waited for longer", () => {
    // What is paid is paid on the third day; the first contract's log begins with a payment.
    const debit = log(Array.from({ length: 40 }, (_, id) => ({ rows: Array.from({ length: 8 }, (_, n): Row[] => [["Payment received", START + (id + 3 + 30 * n) * DAY], ["Invoice sent", START + (id + 30 * (n + 1)) * DAY]]).flat() })));
    expect(debit.names[0]).toBe("Payment received");
    expect(rhythms(debit)).toEqual(["Invoice sent every 30 days 8"]);
  });
  it("also where some are moved, but not where many are", () => {
    expect(rhythms(contracts({ off: 0.08, late: 10 }))).toEqual(["Invoice sent every 30 days 12"]);
    expect(rhythms(contracts({ off: 0.4, late: 10 }))).toEqual([]);
  });
  it("need to come often, in many cases, and days apart", () => {
    expect(rhythms(contracts({ times: 3 }))).toEqual([]);
    expect(rhythms(contracts({ size: 4 }))).toEqual([]);
    expect(rhythms(contracts({ apart: 0.5, paid: () => 0 }))).toEqual([]);
    const few = log(Array.from({ length: 200 }, (_, id) => ({ rows: [["Claim made", START + id * HOUR], ["Claim decided", START + (id + 50) * HOUR], ...Array.from({ length: id % 10 ? 0 : 40 }, (_, n): Row => ["Pension paid", START + (n + 3) * 30 * DAY])] as Row[] })));
    expect(rhythms(few)).toEqual([]);
  });
  it("are two where two lengths go side by side", () => {
    const both = log(Array.from({ length: 40 }, (_, id) => ({ rows: [...Array.from({ length: 30 }, (_, n): Row => ["Dialysis", START + (id + 7 * n) * DAY]), ...Array.from({ length: 7 }, (_, n): Row => ["Blood panel", START + (id + 2 + 30.44 * n) * DAY])] })));
    expect(rhythms(both)).toEqual(["Dialysis every week 30", "Blood panel every month 7"]);
  });
  it("are not found in what goes back and forth", () => {
    const luck = dice(5);
    expect(rhythms(log(Array.from({ length: 200 }, () => { let at = START; const rows: Row[] = [["Opened", at]]; for (let n = 0; n < 6; n++) rows.push(["Asked", at += luck() * 4 * DAY], ["Answered", at += luck() * 6 * DAY]); return { rows }; })))).toEqual([]);
  });
  it("have words for how often", () => {
    const days = (count: number) => everyWords({ apart: count * 86_400 });
    expect([1, 7, 14, 28, 30, 30.4, 91, 182, 365, 10, 1.5].map(days)).toEqual(["every day", "every week", "every two weeks", "every four weeks", "every 30 days", "every month", "every three months", "every six months", "every year", "every 10 days", "every 36 hours"]);
  });

  const findings = found(BILLED), short = inShort(findings).shown.map(({ text }) => plainText(text)), lines = linesOf(reportSections(findings));
  it("are said to be no wait, with where the rest of the time goes", () => {
    const told = short.find((line) => line.startsWith("“Invoice sent” comes"))!;
    expect(told).toMatch(/^“Invoice sent” comes every 30 days in each case: the time up to it, typically 2\d(\.\d)? days and [89]\d% of all the time between steps, is no wait\. Apart from that, cases spend most time between “Invoice sent” and “Payment received”: typically 3\.\d days, 100% of the rest\./);
    expect(short.some((line) => /Cases spend most time/.test(line))).toBe(false);
  });
  it("and that nowhere in the report they count for one", () => {
    expect(lines.filter((line) => /and “Invoice sent”: typically/.test(line))).toEqual([]);
    expect(lines.some((line) => line.endsWith("the longest in all first. The time up to “Invoice sent”, which comes every 30 days, is no wait and left out here."))).toBe(true);
    expect(lines).toContain("The time up to “Invoice sent”, which comes every 30 days, is no wait and left out here.");
    expect(lines.filter((line) => /goes by waiting for/.test(line)).map((line) => line.replace(/\d+%/g, "x"))).toEqual([expect.stringContaining("waiting for the next “Invoice sent” (it comes every 30 days) and x for Bank"), expect.stringContaining("waiting for the next “Invoice sent” (it comes every 30 days), x for people")]);
    expect(lines.some((line) => /(waiting|\d%) for SYSTEM/.test(line))).toBe(false);
    expect(findings.waits.map(({ to }) => to)).toEqual(["Payment received"]);
    expect(findings.stays!.map(({ activity }) => activity)).toEqual(["Invoice sent"]);
  });
  it("and that nothing is told of such a wait before it is known", () => {
    const soon = (own: Log) => wholly(soonFindingSlices({ data: dataOf(own), traces: own.traces, whole: undefined, working: { on: false, text: "" }, map: null, mapNote: null } as never)).waits.length;
    expect(soon(BILLED)).toBe(0);
    expect(soon(contracts({ times: 2 }))).toBeGreaterThan(0);
  });
  it("leave a step's own stays alone where it has none", () => {
    const stays = (rhythm?: string[]) => wholly(stepStaySlices(BILLED.names, BILLED.traces, undefined, undefined, undefined, rhythm)).map(({ activity }) => activity);
    expect(stays()).toContain("Payment received");
    expect(stays(["Invoice sent"])).not.toContain("Payment received");
  });
  it("say nothing of a step others wait for", () => {
    const irregular = found(contracts({ off: 0.4, late: 10 }));
    expect(linesOf(reportSections(irregular)).filter((line) => /rhythm|no wait|comes every/.test(line))).toEqual([]);
    expect(onRhythm(irregular.itsDays, ["a", "b", "c"])).toEqual([]);
  });
  it("where the step follows soon on what is done all day, nothing is told of it", () => {
    // Bandages changed at noon every day, while something is done every hour.
    const ward = log(Array.from({ length: 60 }, (_, id) => ({ rows: Array.from({ length: 8 * 24 }, (_, n): Row => [n % 24 === 12 ? "Bandage changed" : ["Checked", "Turned", "Fed"][(n + id) % 3], START + n * HOUR]) })));
    expect(rhythms(ward)).toEqual(["Bandage changed every day 8"]);
    expect(found(ward).itsDays ?? []).toEqual([]);
    // A week after the last of what goes on all quarter is one part in 12 of the time, and nothing cases wait for.
    const luck = dice(3);
    const quarterly = log(Array.from({ length: 60 }, (_, id) => ({ rows: Array.from({ length: 6 }, (_, n): Row[] => [...Array.from({ length: 9 }, (_, k): Row => [`Visit ${k}`, START + (id + 91 * n + 10 * k + 6 * luck()) * DAY]), ["Service", START + (id + 91 * (n + 1)) * DAY]]).flat() })));
    expect(rhythms(quarterly)).toEqual(["Service every three months 6"]);
    expect(found(quarterly).itsDays ?? []).toEqual([]);
  });
  it("stand in Timing under a heading of their own", () => {
    const names = ["Sent", "Scanned"], html = renderToStaticMarkup(createElement(ItsDaySteps, { names, duration: (seconds) => `${seconds / 86_400} d`, items: [{ step: 0, label: "every month", typical: 27 * 86_400, share: 0.7, every: { apart: 2_630_000, times: 9 } }, { step: 1, label: "Performance date", typical: 86_400, share: 0.1 }] }));
    expect(html.replace(/<[^>]+>/g, "")).toMatch(/“Scanned” waits for the “Performance date” of each case.*“Sent” comes every month in each case: the time up to it, typically 27 d and 70%/);
    expect(rhythmNote([], names)).toBeNull();
    expect(onRhythm([{ step: 0, label: "every month", typical: 9, share: 0.7, every: { apart: 9, times: 9 } }, { step: 1, label: "Due", typical: 9, share: 0.1 }], names)).toEqual(["Sent"]);
    expect(plainText(itsDaySentence({ step: 1, label: "Due", typical: 1, share: 0.5 }, names, () => "1 s"))).toBe("“Scanned” waits for the “Due” of each case: typically 1 s, 50% of all the time between steps.");
  });
});

describe("round RX: a case for each round", () => {
  it("is offered where the log is made of them", () => {
    expect(rounds(contracts())).toEqual(["Invoice sent", 120, 120 * 12]);
    // A step for itself is no round, nor is a day of a stay.
    expect(rounds(log(contracts().traces.map((_, id) => ({ rows: Array.from({ length: 12 }, (_, n): Row => ["Hours booked", START + (id + 7 * n) * DAY]) }))))).toBeNull();
    expect(rounds(contracts({ apart: 1, paid: () => 0 }))).toBeNull();
  });
  it("and not where most happens before the first", () => {
    const long = log(Array.from({ length: 60 }, (_, id) => ({ rows: [...Array.from({ length: 40 }, (_, n): Row => [`Step ${n % 20}`, START + (id + n) * HOUR]), ...Array.from({ length: 5 }, (_, n): Row[] => [["Fee due", START + (10 + 30 * n) * DAY], ["Fee paid", START + (12 + 30 * n) * DAY]]).flat()] })));
    expect(rhythms(long)).toEqual(["Fee due every 30 days 5"]);
    expect(rounds(long)).toBeNull();
  });
  it("in words that say what it does", () => {
    const own = contracts(), html = renderToStaticMarkup(createElement(BurstsNotice, { data: dataOf(own), of: "Contract", log: "rx.csv", onApply: () => {}, onRounds: () => {} } as never)).replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
    expect(html).toContain("“Invoice sent” comes every 30 days in each case, typically 12 times. With a new case for each round, the 120 cases (one for each “Contract”) are read as 1,440: the map");
    expect(html).toContain("A new case with each “Invoice sent”Keep them whole");
  });
});

describe("round RX: what is said of hardly any case", () => {
  /** 40,000 rounds; a tenth, of partners, are paid after 6 days, and the 36 of each of six contracts after 20. */
  const own = log(Array.from({ length: 40_000 }, (_, id) => { const at = START + id * HOUR / 12, contract = id % 1_111 < 6 ? id % 1_111 : 10 + id % 4_000, luck = ((id * 7_919) % 1_000) / 1_000; return { rows: [["Invoice sent", at], ["Payment received", at + ((contract < 6 ? 20 : id % 10 ? 3 : 6) + luck) * DAY]] as Row[], more: { Contract: `K${contract}`, Channel: id % 10 ? "Direct" : "Partner" } }; }));
  const columns = attributeBreakdowns(own.traces);
  it("comes after what is said of many", () => {
    const longer = durationStandOuts(own.traces, columns, own.names).map(({ label }) => label), waits = waitStandOuts(own.traces, columns, own.names).map(({ label }) => label);
    expect(longer[0]).toBe("Channel “Partner”");
    expect(longer).toContainEqual(expect.stringMatching(/^Contract “K[0-5]”$/));
    expect(waits[0]).toBe("Channel “Partner”");
    expect(waits).toContainEqual(expect.stringMatching(/^Contract “K[0-5]”$/));
  });
});

describe("round RX: a wait few cases have", () => {
  const paid = (recalled: number) => inShort(found(log(Array.from({ length: 3_000 }, (_, id) => ({ rows: [["Sent", START + id * HOUR], ["Settled", START + id * HOUR + 2_000], ...(id % 100 < recalled ? [["Recalled", START + id * HOUR + 6 * DAY] as Row] : [])] as Row[] }))))).shown.map(({ text }) => plainText(text)).find((line) => /spend most time/.test(line));
  it("is told with how few they are", () => {
    expect(paid(1)).toMatch(/between “Settled” and “Recalled”: typically 6 days, over 99% of all the time between steps\. That is 30 times in 3,000 cases\.$/);
    expect(paid(30)).not.toMatch(/times in 3,000/);
  });
});
