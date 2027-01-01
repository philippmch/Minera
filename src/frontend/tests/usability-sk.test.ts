// Round SK: a purchase table opens by its order lines; cases that wait as long as they always do are not stuck; a step that helps before a
// trouble further on; and a cause, the step it leads to and what comes of that one after the other.
import { describe, expect, it } from "vitest";
import { numbersPieces } from "../src/case-pieces";
import { causeSentence } from "../src/combined-causes";
import { guessCsvRoles } from "../src/csv-column-guess";
import { lonelyCases, rowsToGuessBy } from "../src/csv-guess-rows";
import { plainText } from "../src/log-parts";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { inStories, withoutSumOfTwo, type Story } from "../src/stories";
import type { MineraExport, Trace } from "../src/types";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2024, 0, 8, 6);
const pick = <One,>(luck: () => number, all: readonly One[]) => all[Math.floor(luck() * all.length)];

describe("round SK: a purchase table opens by its order lines", () => {
  const STEPS = ["Requisition created", "Order approved", "Order sent", "Goods received", "Invoice booked", "Invoice paid"];
  const PLANTS = [["Lille", "FR40"], ["Bristol", "GB50"], ["Gdynia", "PL30"], ["Porto", "PT20"], ["Ulm", "DE10"]];
  /** Order lines in the order of time; each has one vendor of forty, a plant of a company, and a kind. */
  const table = (names: { line?: string; owner?: string; kind?: string } = {}, number = (at: number) => `${4_510_000_000 + (at * 7919) % 900_000}`) => {
    const luck = dice(11), rows: { at: number; cells: string[] }[] = [];
    for (let line = 0; line < 3000; line++) {
      const [plant, company] = pick(luck, PLANTS), own = [plant, company, `V${1000 + Math.floor(luck() * 40)}`, pick(luck, ["Catalogue", "Contract", "Free text"]), pick(luck, ["Net 30", "Net 60"])];
      let at = START + line * 9 * 60_000;
      for (const step of STEPS) { rows.push({ at, cells: [number(line), step, new Date(at).toISOString().slice(0, 19).replace("T", " "), `Buyer ${Math.floor(luck() * 30)}`, ...own] }); at += (0.2 + 3 * luck()) * DAY; }
    }
    const head = [names.line ?? "PO line", "Activity", "Timestamp", "User", "Plant", "Company code", names.owner ?? "Vendor", names.kind ?? "Order type", "Payment terms"];
    return { head, cells: rows.sort((a, b) => a.at - b.at).map(({ cells }) => cells) };
  };
  const caseOf = async ({ head, cells }: ReturnType<typeof table>) => {
    const file = new File([[head, ...cells].map((row) => row.join(",")).join("\n")], "purchases.csv");
    return guessCsvRoles(head, await rowsToGuessBy(file, head, cells.slice(0, 200), ",")).caseColumn;
  };
  it.each(["PO line", "Requisition", "Document", "Key"])("where the lines are called “%s”", async (line) => {
    expect(await caseOf(table({ line }))).toBe(line);
  });
  it.each(["Vendor no.", "Supplier ID", "Material number", "GL account", "Contract"])("and “%s” stands beside them", async (owner) => {
    expect(await caseOf(table({ owner }))).toBe("PO line");
  });
  it("and where the numbers have parts", async () => {
    expect(await caseOf(table({}, (at) => `45100${10_000 + at}/${10 * (1 + at % 9)}`))).toBe("PO line");
    expect(await caseOf(table({}, (at) => `PO-45100${10_000 + at}-${10 * (1 + at % 9)}`))).toBe("PO line");
  });
  it("but a column called for the case is not passed over for having few values", () => {
    const { head, cells } = table({ owner: "Case ID" });
    expect(lonelyCases(head, cells.slice(0, 200).map((row, at) => row.map((cell, column) => column === 6 ? `C${at % 9}` : cell)))).toEqual([]);
    expect(lonelyCases(table().head, cells.slice(0, 200))).toEqual([0]);
  });
  it("nor are amounts or steps taken for such numbers", () => {
    const { head, cells } = table();
    expect(lonelyCases(head, cells.slice(0, 200).map((row, at) => [`${1000 + at}.${10 + at % 90}`, ...row.slice(1)]))).toEqual([]);
  });
});

describe("round SK: a few cases of very many rows", () => {
  it("are not gone through for the pieces they are of", () => {
    const one = (id: number, count: number) => ({ case_id: `C${id}`, attributes: {}, events: Array.from({ length: count }, (_, at) => ({ activity: at % 4, resource: null, timestamp: null, attributes: { piece: `${at % 50}` } })) }) as unknown as Trace;
    let read = 0;
    const few = Array.from({ length: 5 }, (_, id) => { const trace = one(id, 100); return new Proxy(trace, { get: (own, key) => { if (key === "events") read++; return Reflect.get(own, key); } }); });
    expect(numbersPieces(few, "piece")).toBe(false);
    expect(read).toBe(0);
  });
});

type Row = readonly [step: string, at: number];
const logOf = (cases: readonly { rows: readonly Row[]; more?: Record<string, string> }[]) => {
  const names = [...new Set(cases.flatMap(({ rows }) => rows.map(([name]) => name)))];
  const traces = cases.map(({ rows, more = {} }, id) => ({ case_id: `C${id}`, attributes: {}, events: [...rows].sort((a, b) => a[1] - b[1]).map(([name, at]) => ({ activity: names.indexOf(name), resource: null, timestamp: new Date(at).toISOString(), attributes: { ...more } })) }) as unknown as Trace);
  return { names, traces };
};
type Log = ReturnType<typeof logOf>;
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
  return { dataset: "log", performance, activities: names.map((name, at) => ({ name, count: counts[at][0], start_count: counts[at][1], end_count: counts[at][2] })), edges: [...edges.values()], trace_count: traces.length, event_count: traces.reduce((all, { events }) => all + events.length, 0), variants: [...variants.values()].sort((a, b) => b.count - a.count), resources: { resources: [] }, traces } as unknown as MineraExport;
};
const asking = (own: Log) => ({ data: dataOf(own), traces: own.traces, whole: undefined, working: { on: false, text: "" }, map: null, mapNote: null }) as never;
const found = (own: Log) => wholly(reportFindingSlices(asking(own)));
const short = (own: Log) => inShort(found(own)).shown.map((item) => plainText("text" in item ? item.text : item));
const hours = (seconds: number) => `${Math.round(seconds / 360) / 10} h`;
const helping = (own: Log) => (found(own).combined ?? []).filter(({ comes }) => comes).map((item) => plainText(causeSentence(item, own.names, hours)));

describe("round SK: invoices that are paid when they fall due are not stuck", () => {
  /** Invoices of half a year: paid after a month, or after 56 to 58 days; `stopped`: how many days before the end those are paid no more. */
  const payments = (stopped = 0) => {
    const luck = dice(23), end = START + 180 * DAY;
    return logOf(Array.from({ length: 3000 }, (_, at) => {
      const start = START + at * 180 * DAY / 3000, terms = at % 2 ? "Net 30" : "Net 60", booked = start + luck() * DAY, paid = booked + (terms === "Net 30" ? 20 + 8 * luck() : stopped ? 20 + 8 * luck() : 56 + 2 * luck() + (booked > end - 60 * DAY ? 4 : 0)) * DAY;
      const rows: Row[] = [["Invoice received", start], ["Invoice booked", booked], ["Invoice paid", paid]];
      return { more: { terms }, rows: rows.filter(([step, when]) => when <= end && !(step === "Invoice paid" && terms === "Net 60" && stopped && booked > end - stopped * DAY)) };
    }));
  };
  it("though a few days more have gone by than it mostly takes them", () => { expect(found(payments()).heldUp ?? []).toEqual([]); });
  it("but are where it has been far longer than they ever needed", () => { expect(found(payments(70)).heldUp).toEqual([expect.objectContaining({ value: "Net 60" })]); });
});

describe("round SK: a step that helps before a trouble that is not the end", () => {
  /** Invoices, a third of them sent back; half of those are talked over on the phone. `chased`: how many get a reminder without the call and with it; `after`: how many days later. */
  const invoices = (chased: readonly [number, number], after = 6, others = 0) => {
    const luck = dice(7);
    return logOf(Array.from({ length: 4000 }, (_, at) => {
      const start = START + at * 2 * HOUR, rows: Row[] = [["Invoice received", start]];
      let paid = start + (4 + 4 * luck()) * DAY;
      if (luck() < 0.35) {
        const back = start + DAY, called = luck() < 0.5;
        rows.push(["Invoice sent back", back]);
        if (called) rows.push(["Supplier called", back + (2 + 4 * luck()) * HOUR]);
        paid = back + (8 + 4 * luck()) * DAY;
        if (luck() < chased[called ? 1 : 0]) { rows.push(["Reminder from supplier", back + (after + after / 6 * luck()) * DAY]); paid += 2 * DAY; }
      } else if (luck() < others) { rows.push(["Reminder from supplier", start + 5 * DAY]); paid += 3 * DAY; }
      return { rows: [...rows, ["Invoice booked", paid], ["Invoice paid", paid + DAY]], more: { kind: pick(luck, ["A", "B", "C"]) } };
    }));
  };
  const line = /^(?:4\d|5\d)% of the cases without “Supplier called” that come to “Invoice sent back” go on to “Reminder from supplier”, 1\d% of those with it\.$/;
  it("is told as one that keeps cases from their end", () => {
    const own = invoices([0.5, 0.13]);
    expect(helping(own)).toEqual([expect.stringMatching(line)]);
    expect(short(own)).toContainEqual(expect.stringMatching(line));
  });
  it("and not where as many come to it with the step", () => { expect(helping(invoices([0.4, 0.4]))).toEqual([]); });
  it("nor where the other is done at the same time, as another way to go on", () => { expect(helping(invoices([0.5, 0.13], 0.22))).toEqual([]); });
  it("nor are cases without it those that did it before already", () => {
    const luck = dice(3), own = logOf(Array.from({ length: 4000 }, (_, at) => {
      const start = START + at * 2 * HOUR, early = luck() < 0.15, back = luck() < (early ? 0.45 : 0.03), booked = start + (5 + 2 * luck()) * DAY;
      return { rows: [["Requisition", start], ["Order approved", start + (early ? 30 : 5) * HOUR], ["Order sent", start + 20 * HOUR], ["Invoice received", start + 4 * DAY], ...(back ? [["Invoice sent back", start + 4.2 * DAY]] as Row[] : []), ["Invoice booked", booked], ["Invoice paid", booked + DAY]] as Row[] };
    }));
    expect(helping(own)).toEqual([]);
  });
  it("nor where a great part of all cases comes to it anyway", () => { expect(helping(invoices([0.5, 0.13], 6, 0.5))).toEqual([]); });
});

describe("round SK: what belongs together is told together", () => {
  // 0 received, 1 sent early, 2 approved, 3 sent back, 4 reminder, 5 paid
  const variants = [
    { activities: [0, 2, 1, 5], count: 800 }, { activities: [0, 2, 1, 3, 5], count: 20 },
    { activities: [0, 1, 2, 5], count: 60 }, { activities: [0, 1, 2, 3, 5], count: 30 }, { activities: [0, 1, 2, 3, 4, 5], count: 30 },
  ];
  interface Told { says: string; at: { kind?: string } | null; story?: Story }
  const told = (says: string, story?: Story, kind?: string): Told => ({ says, story, at: { kind } });
  const whose = (share: number, beside: number, label = "free text") => ({ label, share, beside }), EARLY = { step: 1, before: 2 };
  const cause = told("free text is sent early", { leads: EARLY, whose: whose(0.4, 0.02) }), comes = told("sent early is sent back", { given: EARLY, leads: { step: 3 } });
  const then = told("sent back gets a reminder", { given: { step: 3 }, leads: { step: 4 } }), sum = told("free text is sent back", { leads: { step: 3 }, whose: whose(0.2, 0.03) }), other = told("weekends are slow");
  const says = (lines: readonly Told[]) => lines.map((line) => line.says);

  it("what two lines say together is not said a third time", () => {
    expect(says(withoutSumOfTwo([sum, cause, other, comes], variants))).toEqual(says([cause, other, comes]));
  });
  it("but is where one of the two is not told, or where it is more than these make", () => {
    expect(withoutSumOfTwo([sum, cause, other], variants)).toHaveLength(3);
    expect(withoutSumOfTwo([sum, comes, other], variants)).toHaveLength(3);
    expect(withoutSumOfTwo([told("free text is sent back", { leads: { step: 3 }, whose: whose(0.6, 0.03) }), cause, comes], variants)).toHaveLength(3);
    expect(withoutSumOfTwo([told("contracts are sent back", { leads: { step: 3 }, whose: whose(0.2, 0.03, "contract") }), cause, comes], variants)).toHaveLength(3);
  });
  it("a cause comes before the step it leads to and that before what comes of it, where the first of them stood", () => {
    const all = [then, other, comes, cause];
    expect(says(inStories(all, all, variants))).toEqual(says([cause, comes, then, other]));
  });
  it("one that had no place is added between the two, and no more than one", () => {
    expect(says(inStories([cause, other, then], [cause, other, then, comes], variants))).toEqual(says([cause, comes, then, other]));
    expect(says(inStories([cause, other], [cause, other, comes, then], variants))).toEqual(says([cause, comes, other]));
  });
  it("but none that is small", () => {
    expect(says(inStories([cause, other], [cause, other, told(comes.says, comes.story, "minor")], variants))).toEqual(says([cause, other]));
  });
  it("and lines that are not of one story stay where they were", () => {
    const apart = told("a reminder is paid late", { given: { step: 4 }, leads: { step: 5 } });
    expect(says(inStories([other, apart, cause], [other, apart, cause], variants))).toEqual(says([other, apart, cause]));
  });
  it("nor are steps that the same cases have one and the same", () => {
    const back = told("free text is sent back", { leads: { step: 3 }, whose: whose(0.2, 0.03) }), late = told("a reminder is paid late", { given: { step: 4 }, leads: { step: 5 } }), same = [{ activities: [0, 2, 1, 5], count: 800 }, { activities: [0, 2, 1, 3, 4, 5], count: 90 }];
    expect(says(inStories([back, other, late], [back, other, late], same))).toEqual(says([back, other, late]));
  });
  it("in a log: free text is sent before it is approved, and then disputed", () => {
    const luck = dice(3), own = logOf(Array.from({ length: 4000 }, (_, at) => {
      const kind = pick(luck, ["Catalogue", "Contract", "Free text"]), start = START + at * 2 * HOUR, early = luck() < (kind === "Free text" ? 0.4 : 0.02), back = luck() < (early ? 0.45 : 0.03), approved = start + (early ? 30 : 5) * HOUR;
      const booked = start + (5 + 2 * luck()) * DAY;
      return { more: { order_kind: kind }, rows: [["Requisition", start], ["Order approved", approved], ["Order sent", start + 20 * HOUR], ...(back ? [["Order disputed", approved + HOUR]] as Row[] : []), ["Invoice received", start + 4 * DAY], ["Invoice booked", booked], ["Invoice paid", booked + DAY]] as Row[] };
    })), lines = short(own), first = lines.findIndex((line) => /Free text.*“Order sent” before “Order approved”/.test(line)), next = lines.findIndex((line) => /“Order sent” before “Order approved”.*“Order disputed”/.test(line) && !/Free text/.test(line));
    expect(first).toBeGreaterThanOrEqual(0);
    expect(next).toBe(first + 1);
    expect(lines.filter((line) => /without “Order sent”/.test(line))).toEqual([]);
    expect(lines.filter((line) => /Free text/.test(line) && /“Order disputed”/.test(line))).toEqual([]);
  });
});
