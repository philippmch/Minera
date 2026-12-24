// Round LM-C104: what a typical case is worth and how long it waits at one place, when that is not as it was.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { attributeBreakdowns } from "../src/attribute-breakdown";
import { chosenAmount } from "../src/case-amounts";
import { withoutOwnFilters, type CarriedFilters } from "../src/carry-filters";
import { WhatChanged } from "../src/components/WhatChanged";
import { UTC_CLOCK } from "../src/log-clock";
import { downloadColumns, isFilteredDownload } from "../src/log-csv";
import { columnsChosenBefore, forgetChosenColumns, isDownload, keepDownload, keepLogSetup, resetLogSetups, type ChosenColumns } from "../src/log-setups";
import { changeTables, furtherTimes, logChangeSlices } from "../src/log-changes";
import { plainText } from "../src/log-parts";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { partChangeSentence } from "../src/part-changes";
import { shareChangeSentence } from "../src/share-changes";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";
import { valueChangeSentence } from "../src/value-changes";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 1, 8);
const NAMES = ["Order", "Check", "Ship", "Pay"];
interface Order { day: number; plant: string; i: number; }
/** A number between 0 and 1 for each order, spread evenly. */
const spread = (i: number, by = 37) => (i * by + Math.floor(i / 4) * 11) % 100 / 100;

/** Four orders a day for 300 days, a quarter of them of Lyon; `gaps` are the days between the steps, `value` what an order is worth. */
const orders = ({ gaps = () => [1, 2, 10], value = ({ i }) => 100 + 900 * spread(i), until = Infinity, steps = [0, 1, 2, 3] }: { gaps?: (at: Order) => number[]; value?: (at: Order) => number; until?: number; steps?: number[] }) => Array.from({ length: 1200 }, (_, i) => {
  const day = Math.floor(i / 4), plant = ["Lyon", "Porto", "Gdansk", "Hamburg"][i % 4], order = { day, plant, i };
  let at = START + day * DAY + (i % 4) * HOUR;
  const own = gaps(order);
  return { case_id: `PO-${i}`, attributes: {}, events: steps.map((activity, step) => { if (step) at += own[step - 1] * DAY; return { activity, timestamp: new Date(at).toISOString(), attributes: { Plant: plant, "Order value": value(order).toFixed(2) } }; }).filter((event) => Date.parse(event.timestamp) <= START + until * DAY) };
}) as unknown as Trace[];
const cases = (traces: Trace[]) => wholly(logCasesSlices(traces, NAMES));
const changes = (traces: Trace[]) => { const own = cases(traces); return wholly(logChangeSlices(traces, own, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], chosenAmount(own.table.amounts, []))); };
const periods = (traces: Trace[]) => wholly(periodOverviewSlices(cases(traces), UTC_CLOCK, calendarSeconds));
const said = (change: Parameters<typeof valueChangeSentence>[0]) => plainText(valueChangeSentence(change, NAMES, longDuration));

describe("round LM-C104: what a case is worth", () => {
  it("says since when it is typically more, and for which part", () => {
    const found = changes(orders({ value: ({ i, day, plant }) => (100 + 900 * spread(i)) * (plant === "Lyon" && day >= 181 ? 2 : 1) }));
    expect(found.amounts).toHaveLength(1);
    expect(said(found.amounts[0])).toMatch(/^Since Jul 2025 the Order value of cases with Plant “Lyon” is typically \d+% higher: [\d,.]+, up from [\d,.]+\. Of the other cases it is [\d,.]+, (as before|(up|down) from [\d,.]+)\.$/);
    expect(found.amounts[0]).toMatchObject({ from: "2025-07-01", at: 6 });
    expect([found.times, found.parts, found.steps]).toEqual([[], [], []]);
  });

  it("speaks of all cases where all changed", () => {
    const found = changes(orders({ value: ({ i, day }) => (100 + 900 * spread(i)) * (day >= 181 ? 0.5 : 1) }));
    expect(found.amounts).toHaveLength(1);
    expect(said(found.amounts[0])).toMatch(/^Since Jul 2025 the Order value of a case is typically \d+% lower: [\d,.]+, down from [\d,.]+\.$/);
  });

  it("is not moved by a few very large orders", () => {
    const found = changes(orders({ value: ({ i, day }) => day >= 181 && i % 50 === 0 ? 5_000_000 : 100 + 900 * spread(i) }));
    expect(found.amounts).toEqual([]);
  });
});

describe("round LM-C104: how long cases wait at one place", () => {
  // Lyon's goods take a day longer to ship and are paid the sooner: its orders take as long as before.
  const moved = orders({ gaps: ({ i, day, plant }) => { const later = plant === "Lyon" && day >= 181 ? 2 : 0; return [1 + spread(i), 2 + later + spread(i, 53), 10 - later + 3 * spread(i, 71)]; } });
  it("is told where the cases take no longer in all", () => {
    const found = changes(moved);
    expect(found.parts).toEqual([]);
    expect(found.times.map(said)).toContainEqual(expect.stringMatching(/^Since Jul 2025 cases with Plant “Lyon” typically spend 4\.\d days between “Check” and “Ship”, 2\.\d days before\. The other cases spend 2\.\d days, (as|2\.\d days) before\.$/));
    expect(found.times.every((item) => item.group?.name.words === "cases with Plant “Lyon”")).toBe(true);
  });

  it("is named with the longer duration of a part, and not a second time", () => {
    const traces = orders({ gaps: ({ i, day, plant }) => [1 + spread(i), 2 + (plant === "Lyon" && day >= 181 ? 6 : 0) + spread(i, 53), 5 + 3 * spread(i, 71)] }), found = changes(traces);
    expect(plainText(partChangeSentence(found.parts[0], longDuration, NAMES))).toMatch(/^Since Jul 2025 cases with Plant “Lyon” take .* longer: .* on average, .* before\. They spend \S+ days more between “Check” and “Ship”\. The other cases take /);
    expect(furtherTimes(periods(traces), found).filter((item) => item.value.kind === "time" && item.value.from === 1)).toEqual([]);
  });

  it("does not take waits still going on for shorter ones", () => {
    // The log ends on day 300: of its last weeks only the quick payments are in it.
    const found = changes(orders({ gaps: ({ i }) => [1, 2, 5 + 60 * spread(i)], until: 300 }));
    expect(found.times).toEqual([]);
  });

  it("says nothing where the waits are as they were", () => {
    expect(changes(orders({ gaps: ({ i }) => [spread(i), 2 + spread(i, 53), 10 * spread(i, 71)] }))).toEqual({ parts: [], steps: [], targets: [], times: [], amounts: [], kinds: [], whole: [] });
  });

  it("shows them on Timing and lists them for Excel", () => {
    const found = changes(moved), html = renderToStaticMarkup(createElement(WhatChanged, { periods: null, changes: found, names: NAMES, ids: moved.map((trace) => trace.case_id), duration: longDuration, onFilterCases: () => {} }));
    expect(html).toContain("Keep only these");
    expect(html).toMatch(/<title>Jan 2025: typically 2\.\d days \(\d+ cases\)<\/title>/);
    const [list, behind] = changeTables(null, found, NAMES, longDuration), head = list.columns.map((column) => column.header);
    expect(head).toContain("Typical before (hours)");
    expect(head).not.toContain("Order value before");
    const row = [...list.rows].find((own) => String(own[1]).includes("“Check” and “Ship”"))!;
    expect(row[head.indexOf("Typical since (hours)")]).toBeGreaterThan(row[head.indexOf("Typical before (hours)")] as number);
    expect([...behind.rows][0]).toHaveLength(behind.columns.length);
  });
});

describe("round LM-C104: what a changed step comes to", () => {
  it("says how much longer the cases take that do it", () => {
    const traces = orders({ gaps: ({ i }) => [1 + spread(i), 2, 5] });
    // From July on every third order is checked twice, four days more.
    traces.forEach((trace, i) => { if (i >= 724 && i % 3 === 0) { const events = trace.events as { activity: number; timestamp: string }[]; const late = events.slice(2).map((event) => ({ ...event, timestamp: new Date(Date.parse(event.timestamp) + 4 * DAY).toISOString() })); trace.events = [...events.slice(0, 2), { ...events[1], timestamp: new Date(Date.parse(events[1].timestamp) + 4 * DAY).toISOString() }, ...late] as typeof trace.events; } });
    const [found] = changes(traces).steps;
    expect(plainText(shareChangeSentence(found, NAMES, longDuration))).toMatch(/^Since Jul 2025 3\d% of the cases do “Check” more than once, none before\. Those that do take 4(\.\d)? days longer: 12\.\d days on average since then, 8\.\d days without it\.$/);
    expect(found.takes![0]).toBeGreaterThan(found.takes![1]);
  });
});

describe("round LM-C104: a log's own download opened again", () => {
  it("does not offer it the filters it has been through", () => {
    expect(isFilteredDownload("orders - filtered.csv", "orders.xlsx")).toBe(true);
    expect(isFilteredDownload("orders - filtered (2).xes.gz", "orders.csv")).toBe(true);
    expect(isFilteredDownload("orders_nov.csv", "orders.csv")).toBe(false);
    const carried = { from: "orders.csv", filters: { minDuration: 60 } } as unknown as CarriedFilters, target = { amount: "5", unit: "days" as const };
    expect(withoutOwnFilters("orders - filtered.csv", carried)).toBeNull();
    expect(withoutOwnFilters("orders_nov.csv", carried)).toBe(carried);
    expect(withoutOwnFilters("orders - filtered.csv", { ...carried, setup: { targets: [target], compare: null } })).toMatchObject({ filters: {}, setup: { targets: [target] } });
  });

  it("reads its one column of steps, not the date columns its steps were made of", () => {
    resetLogSetups();
    const columns = ["ride_id", "started_at", "ended_at", "type", "from", "to", "lat", "lng", "end_lat", "end_lng", "member"];
    const chosen = { roles: { caseColumn: "ride_id", activityColumn: "each", timestampColumn: "its" }, made: { steps: ["started_at", "ended_at"] } } as unknown as ChosenColumns;
    keepLogSetup({ log: "rides.csv", columns, steps: ["Started", "Ended"], chosen, filters: null, compare: null });
    expect(columnsChosenBefore(columns)?.certain).toBe(true);
    expect(columnsChosenBefore(["ride_id", "Activity", "Timestamp", ...columns.slice(3)])).toBeNull();
    resetLogSetups();
  });

  it("is read by the columns it was written with, whatever they look like", () => {
    resetLogSetups();
    const traces = [{ case_id: "17", attributes: {}, events: [{ activity: 0, timestamp: "2025-03-01T08:00:00Z", resource: "Ann", attributes: { Event: "Access Granted" } }] }] as unknown as Trace[];
    const { header, roles } = downloadColumns(traces, { case_id: "Card", activity: "Door", timestamp: "When", resource: "Who" });
    expect(header).toEqual(["Card", "Door", "When", "Who", "Event"]);
    keepDownload("badges.csv", header, roles);
    expect(columnsChosenBefore(header)).toEqual({ log: "badges.csv", chosen: { roles: { caseColumn: "Card", activityColumn: "Door", timestampColumn: "When", resourceColumn: "Who" } }, certain: true });
    expect(columnsChosenBefore(["Card", "Event", "When", "Who", "Door"])).toBeNull();
    expect([isDownload(header), isDownload(header.slice(1))]).toEqual([true, false]);
    forgetChosenColumns("badges.csv");
    expect(columnsChosenBefore(header)).toBeNull();
  });
});
