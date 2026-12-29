// Round LM-C190: what changed among the cases that come to a step in some months, numbers told by the two ends of their row, names of downloads.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { roughly } from "../src/amount-text";
import { attributeBreakdowns, durationStandOutSlices } from "../src/attribute-breakdown";
import { WhatChanged } from "../src/components/WhatChanged";
import { logChangeSlices } from "../src/log-changes";
import { UTC_CLOCK } from "../src/log-clock";
import { exportBaseName } from "../src/log-csv";
import { plainText } from "../src/log-parts";
import { numbersInOrder, withNumbers, type InColumn, type OtherNumber } from "../src/numbers-in-order";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { periodsBy, shareChangeSentence } from "../src/share-changes";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

const DAY = 86_400_000, START = Date.UTC(2025, 0, 1), NAMES = ["Fine", "Sent", "Paid", "Reminder", "Order", "Bailiff"];
const dealer = (seed: number) => () => { seed += 0x6D2B79F5; let t = Math.imul(seed ^ seed >>> 15, seed | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
/** Fines over 340 days; a reminder goes out weeks after them, and is paid by seven of ten, or by a third of those reminded from day 240 on. */
function fines(seed: number, changes: boolean): Trace[] {
  const next = dealer(seed), wait = (mean: number) => -Math.log(1 - next()) * mean * DAY, end = START + 350 * DAY;
  return Array.from({ length: 2500 }, (_, index) => {
    let time = START + next() * 340 * DAY;
    const events: { activity: string; timestamp: string }[] = [], add = (activity: number, mean: number) => { time += wait(mean); if (time < end) events.push({ activity, timestamp: new Date(time).toISOString() } as never); };
    add(0, 0.1); add(1, 4);
    if (next() < 0.55) add(2, 16);
    else { add(3, 35); if (next() < (changes && time > START + 240 * DAY ? 0.35 : 0.7)) add(2, 12); else { add(4, 30); add(next() < 0.7 ? 2 : 5, 25); } }
    return { case_id: `c${index}`, attributes: { Area: "NESW"[Math.floor(next() * 4)] }, events } as unknown as Trace;
  }).filter(({ events }) => events.length > 0);
}
function read(traces: Trace[]) {
  const cases = wholly(logCasesSlices(traces, NAMES)), periods = wholly(periodOverviewSlices(cases, UTC_CLOCK, calendarSeconds));
  return { cases, periods: periods!, changes: wholly(logChangeSlices(traces, cases, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], null, periods)) };
}

describe("round LM-C190: what the cases that come to a step go on to, by when they came to it", () => {
  const planted = read(fines(3, true));
  it("tells it since the month they came there in", () => {
    const [change] = planted.changes.onward ?? [];
    expect(change?.reached).toBe(3);
    const told = plainText(shareChangeSentence(change, NAMES, longDuration));
    expect(told).toMatch(/^Since (Aug|Sep) 2025 \d\d% of the cases that come to “Reminder” go (?:straight )?on to “(Paid|Order)”, \d\d% before\.?$/);
    expect(periodsBy(change, NAMES)).toBe("when they came to “Reminder”");
    expect(periodsBy({}, NAMES)).toBe("when they started");
  });
  it("offers its cases, but no comparison by when cases started", () => {
    const html = renderToStaticMarkup(createElement(WhatChanged, { periods: planted.periods, changes: { ...planted.changes, steps: [], ends: [], order: [], times: [] }, names: NAMES, ids: planted.cases.table.ids, duration: longDuration, busy: false, onFilterCases: () => {}, onCompareSince: () => {} } as never));
    expect(html).toContain("Keep only those");
    const [onward] = html.split("</li>").filter((item) => item.includes("that come to"));
    expect(onward).not.toContain("Compare with before");
  });
  it("tells nothing where nothing changed", () => {
    for (const seed of [3, 4, 5]) expect(read(fines(seed, false)).changes.onward ?? []).toEqual([]);
  });
});

interface Told { value: string; median: number; numbers?: readonly OtherNumber<Told>[]; }
const inOrder = (items: Told[], column: InColumn[] | null) => numbersInOrder(items, ({ value, median }) => ({ place: "Quantity", value, label: `“${value}”`, median }), () => column);
const row = (...medians: number[]): InColumn[] => medians.map((median, at) => ({ number: [10, 20, 40, 80, 120][at], label: `“${[10, 20, 40, 80, 120][at]}”`, median }));

describe("round LM-C190: the two ends of a row of numbers", () => {
  const ends: Told[] = [{ value: "120", median: 98 }, { value: "10", median: 50 }];
  it("are said on one line with those between", () => {
    const told = inOrder(ends, row(50, 58, 70, 84, 98));
    expect(told.map(({ value, numbers }) => [value, numbers?.map(({ median }) => median)])).toEqual([["120", [50, 58, 70, 84]]]);
    expect(inOrder([ends[1], ends[0]], row(50, 58, 70, 84, 98)).map(({ value }) => value)).toEqual(["120"]);
    expect(withNumbers(told).map(({ value }) => value)).toEqual(["120", "10"]);
  });
  it("stay two lines where the numbers between go up and down, the row is short, or one of them is no end", () => {
    expect(inOrder(ends, row(50, 90, 60, 84, 98))).toEqual(ends);
    expect(inOrder(ends, null)).toEqual(ends);
    expect(inOrder([ends[0], { value: "20", median: 58 }], row(50, 58, 70, 84, 98))).toHaveLength(2);
    expect(inOrder(ends, row(50, 58, 98).map((entry, at) => ({ ...entry, number: [10, 20, 120][at] })))).toEqual(ends);
  });
  it("is found in a log of orders", () => {
    const next = dealer(8), sizes = [10, 20, 40, 80, 120];
    const traces = Array.from({ length: 1000 }, (_, index) => {
      const size = sizes[index % 5], start = START + index * 3_600_000, hours = (5 + size * 0.04) * (0.7 + 0.6 * next());
      return { case_id: `o${index}`, attributes: { Quantity: String(size) }, events: [{ activity: 0, timestamp: new Date(start).toISOString() }, { activity: 1, timestamp: new Date(start + hours * 3_600_000).toISOString() }] } as unknown as Trace;
    });
    const told = wholly(durationStandOutSlices(traces, attributeBreakdowns(traces), ["Cut", "Pack"])).filter(({ key }) => key === "Quantity");
    expect(told).toHaveLength(1);
    expect(told[0].numbers).toHaveLength(4);
  });
});

describe("round LM-C190: small things", () => {
  it("names a download after the file, not after its kind", () => {
    for (const name of ["visits.jsonl.csv", "visits.zip.csv", "visits.ndjson", "visits.sql.csv", "visits.db.csv"]) expect(exportBaseName(name, false)).toBe("visits");
    expect(exportBaseName("v1.2 visits.csv", false)).toBe("v1.2 visits");
  });
  it("rounds averages from a hundred on", () => expect([187.49, -452.6, 72.9].map(roughly)).toEqual([187, -453, 72.9]));
});
