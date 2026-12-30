// Round LM-C304: two days beside each other told as one, short waits that take many times as long, timetables with what really happened, dishes of one check.
import { describe, expect, it } from "vitest";
import { suggestCsvColumns } from "../src/app-logic";
import { attributeBreakdowns, stepStandOuts } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { amountKind } from "../src/case-amounts";
import { casePartSlices, mayHoldParts } from "../src/case-parts";
import { causeSentence, combinedCauseSlices } from "../src/combined-causes";
import { amountColumns, fileWithPlainAmounts, plainAmount } from "../src/csv-amounts";
import { plannedColumnName } from "../src/csv-column-guess";
import { milestoneColumns } from "../src/csv-milestones";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { reportSections, type ReportSection } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";
import { withoutSaidOfDay } from "../src/week-times";
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, MONDAY = Date.UTC(2025, 0, 6);
const iso = (time: number) => new Date(time).toISOString();

interface Step { step: number; at: number; own?: Record<string, string> }
const trace = (id: number, steps: readonly Step[], attributes: Record<string, string> = {}) => ({ case_id: `C${id}`, attributes: {}, events: steps.map(({ step, at, own }) => ({ activity: step, resource: null, timestamp: iso(at), attributes: { ...attributes, ...own } })) }) as unknown as Trace;

/** What is found out about a log. */
function foundIn(names: readonly string[], traces: readonly Trace[]) {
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
  const data = { dataset: "log", activities: names.map((name, at) => ({ name, count: counts[at][0], start_count: counts[at][1], end_count: counts[at][2] })), edges: [...edges.values()], trace_count: traces.length, event_count: traces.reduce((all, { events }) => all + events.length, 0), variants: [...variants.values()].sort((a, b) => b.count - a.count) };
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
}
const linesOf = (sections: readonly ReportSection[]) => [...new Set(sections.flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item)) : block.kind === "text" ? [plainText(block.text)] : [])))];
/** All lines the report has of a log, each once. */
const report = (names: readonly string[], traces: readonly Trace[]) => linesOf(reportSections(foundIn(names, traces)));

describe("round LM-C304: two days beside each other", () => {
  const NAMES = ["Ordered", "Fired", "Ready", "Served"];
  /** Dishes of a kitchen whose grill is slow on `slow` days (0: Monday), each so many times as long. */
  const kitchen = (slow: Readonly<Record<number, number>>) => {
    const next = dice(41);
    return Array.from({ length: 2800 }, (_, id) => {
      const day = id % 140, station = ["Grill", "Cold", "Hot Line", "Pastry"][Math.floor(next() * 4)], start = MONDAY + day * DAY + (11 + 9 * next()) * HOUR, fired = start + (2 + 2 * next()) * MINUTE;
      const ready = fired + (7 + 3 * next()) * (station === "Grill" ? slow[day % 7] ?? 1 : 1) * MINUTE;
      return trace(id, [{ step: 0, at: start }, { step: 1, at: fired }, { step: 2, at: ready }, { step: 3, at: ready + (1 + 2 * next()) * MINUTE }], { Station: station });
    });
  };
  const told = (slow: Readonly<Record<number, number>>) => {
    const traces = kitchen(slow);
    return wholly(combinedCauseSlices(traces, wholly(logCasesSlices(traces, NAMES, null)), attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds)).map((item) => plainText(causeSentence(item, NAMES, String))).filter((line) => /start on/.test(line));
  };
  it("are one line, though one of them is somewhat slower", () => {
    const lines = told({ 4: 2.2, 5: 2.8 });
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((line) => line.includes("start on a Friday or Saturday"))).toBe(true);
  });
  it.each([[2.6, 2.1], [2.1, 2.6]])("are one line from Sunday to Monday too, whichever is slower", (sunday, monday) => {
    const lines = told({ 6: sunday, 0: monday });
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((line) => line.includes("start on a Sunday or Monday"))).toBe(true);
  });
  it("are told once where the wait goes by the day the step before was done on", () => {
    const pair = (cause: object) => ({ causes: [cause, { kind: "value", key: "Station", words: "“Grill”" }], waits: { from: 1, to: 2 } }) as unknown as Parameters<typeof withoutSaidOfDay>[0][number];
    const week = [{ kind: "wait", window: { unit: "day", from: 4, length: 2 }, from: 1, to: 2, where: { label: "Station", value: "Grill" } }] as unknown as Parameters<typeof withoutSaidOfDay>[1];
    const days = { kind: "when", step: null, window: { unit: "day", from: 4, length: 2 } };
    expect(withoutSaidOfDay([pair(days)], week)).toEqual([]);
    // Not of the day a step was done on, nor of the hours.
    expect(withoutSaidOfDay([pair({ ...days, step: 0 }), pair({ ...days, window: { unit: "hour", from: 18, length: 4 } })], week)).toHaveLength(2);
  });
  it("stay two where they lie apart, or one is far slower", () => {
    expect(told({ 1: 2.4, 4: 2.4 }).some((line) => /Tuesday or Friday/.test(line))).toBe(false);
    expect(told({ 4: 2.2, 5: 5 }).some((line) => /a Friday or Saturday/.test(line))).toBe(false);
  });
});

describe("round LM-C304: a short wait that takes many times as long", () => {
  const NAMES = ["Call received", "Alerted", "Mobile", "On scene", "At hospital", "Clear"];
  const calls = (share: number, times: number) => {
    const next = dice(77);
    return Array.from({ length: 2400 }, (_, id) => {
      const south = next() < share, hospital = ["General", "Royal"][Math.floor(next() * 2)];
      let at = MONDAY + id * 1.7 * HOUR;
      const steps: Step[] = [{ step: 0, at }];
      const go = (step: number, minutes: number) => { at += minutes * (0.7 + 0.6 * next()) * MINUTE; steps.push({ step, at }); };
      go(1, 2); go(2, south ? times : 1); go(3, 12); go(4, 45); go(5, hospital === "Royal" ? 60 : 22);
      return trace(id, steps, { Station: south ? "South" : ["North", "East", "West"][id % 3], Hospital: hospital });
    });
  };
  const said = (share: number, times: number) => report(NAMES, calls(share, times)).filter((line) => /^Cases with Station “South” typically wait .* from “Alerted” to “Mobile”, the others/.test(line));
  it("is told, however little of all the time it is", () => expect(said(0.25, 5)).toHaveLength(1));
  it("is not where it is twice as long, or of few cases", () => {
    expect(said(0.25, 2.2)).toEqual([]);
    expect(said(0.03, 5)).toEqual([]);
  });
});

describe("round LM-C304: a step nearly every case does", () => {
  const NAMES = ["Applied", "Checked", "Appraised", "Approved", "Signed", "Paid", "Denied", "Withdrawn"];
  /** Loans, most of them appraised; the others go one of the ways `without`. */
  const loans = (without: readonly (readonly number[])[], share = 0.1) => {
    const next = dice(9);
    return Array.from({ length: 1200 }, (_, id) => {
      let at = MONDAY + id * 4 * HOUR;
      return trace(id, (next() < share ? without[id % without.length] : [0, 1, 2, 3, 4, 5]).map((step, place) => ({ step, at: place ? at += (step === 2 ? 9 : 3) * (0.6 + 0.8 * next()) * DAY : at })));
    });
  };
  const longer = (traces: readonly Trace[]) => stepStandOuts(traces, NAMES).filter(({ median, othersMedian, label }) => median > othersMedian && /through/.test(label)).map(({ label }) => label);
  it("is no reason to take longer where the others do several steps less", () => expect(longer(loans([[0, 1, 6], [0, 1, 7]]))).toEqual([]));
  it("is one where only it is left out, and where many go another way", () => {
    expect(longer(loans([[0, 1, 3, 4, 5]]))).toEqual(["through “Appraised”"]);
    expect(longer(loans([[0, 1, 5]], 0.4))).not.toEqual([]);
  });
});

describe("round LM-C304: a timetable and what came of it", () => {
  const pad = (value: number) => String(value).padStart(2, "0"), clock = (minutes: number) => `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`;
  const flights = (names: readonly string[]) => {
    const next = dice(5);
    return [names, Array.from({ length: 60 }, (_, id) => { const plan = 360 + 12 * id, late = Math.floor(next() * 40), air = 90 + Math.floor(next() * 200); return [`2013-01-${pad(1 + id % 28)}`, clock(plan + late), clock(plan), clock(plan + late + air), clock(plan + air + 10), ["UA", "EV", "DL"][id % 3], String(1500 + id * 7), `N${100 + id % 9}`, ["EWR", "JFK", "LGA"][id % 3], ["IAH", "MIA", "ORD", "ATL"][id % 4]]; })] as const;
  };
  const NEW_YORK = ["date", "dep_time", "sched_dep_time", "arr_time", "sched_arr_time", "carrier", "flight", "tailnum", "origin", "dest"];
  it("is read a flight a case, with what was planned beside what happened", () => {
    const [names, rows] = flights(NEW_YORK), found = milestoneColumns(names, rows)!;
    expect(found).not.toBeNull();
    expect(found.dates.filter(({ step }) => step).map(({ name }) => name)).toEqual(["dep_time", "arr_time"]);
  });
  it("needs the plan of both, and a table without steps of its own", () => {
    const [names, rows] = flights(NEW_YORK.map((name) => name === "sched_arr_time" ? "sched_crew_time" : name));
    expect(milestoneColumns(names, rows)?.dates.filter(({ step }) => step).map(({ name }) => name) ?? []).not.toEqual(["dep_time", "arr_time"]);
  });
  it("knows a schedule by its short name, and not by words that begin alike", () => {
    expect(["sched_dep_time", "SCHED ARR", "Dep (sched)"].map(plannedColumnName)).toEqual([true, true, true]);
    expect(plannedColumnName("schedar_time")).toBe(false);
  });
});

describe("round LM-C304: the dishes of a check, a row each with its times beside it", () => {
  it("are asked about, unless they are read apart already", () => {
    expect(mayHoldParts(undefined)).toBe(true);
    expect(mayHoldParts({ steps: ["Ordered At", "Fired At"] })).toBe(true);
    expect(mayHoldParts({ steps: ["Ordered At", "Fired At"], caseWith: ["Menu Item"] })).toBe(false);
    expect(mayHoldParts({ caseWith: ["Connector"] })).toBe(true);
    expect(mayHoldParts({ visits: { pause: 60 } })).toBe(false);
  });
  it("keep their case in a file saved as CSV and opened again", () => {
    const header = ["Check # + Menu Item", "Activity", "Timestamp", "Check #", "Order Type", "Menu Item"];
    expect(suggestCsvColumns(header)).toMatchObject({ caseColumn: "Check # + Menu Item", activityColumn: "Activity", timestampColumn: "Timestamp" });
    // Not where a heading only holds a plus.
    expect(suggestCsvColumns(["Order ID", "Activity", "Timestamp", "Tax + Fees", "Tax"]).caseColumn).toBe("Order ID");
  });
  it("are found where all of them were ordered in one step", () => {
    const next = dice(3), dishes = ["Burger", "Ribeye", "Tartare", "Risotto"];
    const checks = Array.from({ length: 300 }, (_, id) => {
      const start = MONDAY + id * HOUR, steps: Step[] = [{ step: 0, at: start, own: { "Menu Item": dishes[id % 4] } }];
      for (let place = 0; place < 1 + id % 3; place++) { let at = start; for (const step of [1, 2, 3]) steps.push({ step, at: at += (3 + 9 * next()) * MINUTE, own: { "Menu Item": dishes[(id + place) % 4] } }); }
      return trace(id, steps.sort((a, b) => a.at - b.at));
    });
    expect(wholly(casePartSlices(checks))).toMatchObject({ column: "Menu Item" });
  });
});

describe("round LM-C304: amounts with the currency's own word", () => {
  it.each([["수리비", "35,000원", "원", "35000"], ["金額", "1,200円", "円", "1200"], ["价格", "38.50元", "元", "38.50"], ["Сумма", "3 500 руб.", "руб.", "3500"], ["Сума", "1 250 грн", "грн", "1250"]])("%s of %s is a number", async (name, cell, unit, plain) => {
    const rows = Array.from({ length: 12 }, (_, id) => [`A${id}`, id % 4 ? cell : cell.replace(/\d+/, "7")]), [found] = amountColumns(["id", name], rows, "\t");
    expect(found).toMatchObject({ unit, newName: `${name} (${unit})` });
    expect(plainAmount(cell, found.decimal)).toBe(plain);
    expect(amountKind(found.newName)).toBe(2);
    const text = [["id", name], ...rows].map((row) => row.join("\t")).join("\n") + "\n";
    expect((await (await fileWithPlainAmounts(new File([text], "a.tsv"), text, false))!.text()).split("\n")[2]).toBe(`A1\t${plain}`);
  });
  it("is money by its unit in brackets only", () => expect([amountKind("수리비"), amountKind("원 (서울)"), amountKind("Unit price (원)")]).toEqual([0, 0, null]));
});
