// Round QC: hours at which slow cases' steps are done, comparisons of cases before and since a day in the export of a period, and object-centric ones.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ocelDiscoveryQuery } from "../src/api";
import { begunBeforeSlices } from "../src/begun-before";
import { carriedOverSlices } from "../src/carried-over";
import { caseSpanSlices } from "../src/case-groups";
import { OcelOverview } from "../src/components/OcelOverview";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { usualStart, underWayNote } from "../src/ocel-overview";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { OcelDiscoveryResult, OcelUnderWay, Trace } from "../src/types";
import { weekLines, weekTimeSlices } from "../src/week-times";

const dealer = (seed: number) => () => { seed += 0x6D2B79F5; let t = Math.imul(seed ^ seed >>> 15, seed | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const HOUR = 3_600_000, DAY = 24 * HOUR, B = Date.UTC(2024, 0, 1), NAMES = ["Received", "Checked", "Picked", "Shipped", "Closed"];
const flatOf = (traces: Trace[]) => wholly(logCasesSlices(traces, NAMES));

/** Steps done on workdays from 8:00 to 17:00, each case at a pace of its own; `held`: what is begun from 13:00 to 16:00 by the third step waits so many times as long. */
const office = (seed: number, held = 1, typical = [0, 60, 24, 60, 24]) => {
  const next = dealer(seed * 104_729), normal = () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(6.2832 * next());
  const atWork = (time: number) => {
    let day = Math.floor(time / DAY), hour = time % DAY / HOUR;
    if (hour < 8 || hour >= 17) { day += hour >= 17 ? 1 : 0; hour = 8 + next(); }
    while ((day + 3) % 7 > 4) day++;
    return day * DAY + hour * HOUR;
  };
  return Array.from({ length: 6000 }, (_, index) => {
    const own = Math.exp(0.9 * normal());
    let time = atWork(B + next() * 365 * DAY);
    return { case_id: `c${index}`, attributes: {}, events: NAMES.map((_, activity) => {
      const hour = time % DAY / HOUR;
      if (activity) time = atWork(time - Math.log(1 - next()) * typical[activity] * own * HOUR * (activity === 3 && hour >= 13 && hour < 16 ? held : 1));
      return { activity, timestamp: new Date(time).toISOString() };
    }) };
  }) as unknown as Trace[];
};
const weekOf = (traces: Trace[]) => weekLines(wholly(weekTimeSlices(flatOf(traces), UTC_CLOCK, calendarSeconds)).filter(({ window }) => window.unit === "hour"), NAMES, longDuration).map((line) => plainText(line));

describe("round QC: hours of an office", () => {
  it("are not told where it is the slow cases whose steps are put off to the next morning", () => {
    // Before: “From “Picked” to “Shipped” it typically takes 18 working hours where “Picked” is between 8:00 and 10:00, 11 working hours at other times.”
    for (const seed of [3, 4, 5]) expect(weekOf(office(seed))).toEqual([]);
  }, 30_000);
  it("are told where the hour does it", () => {
    for (const seed of [1, 2]) expect(weekOf(office(seed, 3, [0, 60, 60, 60, 60]))).toEqual([expect.stringMatching(/^From “Picked” to “Shipped” it typically takes .* where “Picked” is between 13:00 and 16:00/)]);
  }, 30_000);
  it("are told where the rest of the case is the shorter for it", () => {
    // A visit is over after 90 minutes: who is seen late in the afternoon has the shorter rest, and is not a quick case by nature.
    const next = dealer(99), visits = Array.from({ length: 1600 }, (_, index) => {
      const start = Date.UTC(2025, 0, 6 + Math.floor(280 * next()), 8 + Math.floor(9 * next()), Math.floor(60 * next())), late = new Date(start).getUTCHours() >= 13;
      return { case_id: `v${index}`, attributes: {}, events: [0, late ? 50 + 20 * next() : 10 + 8 * next(), 90 + 5 * next()].map((minutes, activity) => ({ activity, timestamp: new Date(start + minutes * 60_000).toISOString() })) };
    }) as unknown as Trace[];
    expect(weekOf(visits).join(" ")).toMatch(/From “Received” to “Checked” it typically takes 1 hour .*13:00/);
  });
});

type Kept = "window" | "closed";
/** Orders of a year whose steps are about `wait` days apart; of the events from day 120 on, or of the cases closed from then to day `until`. */
const orders = (seed: number, keep: Kept, { until = 365, wait = 9 } = {}) => {
  const next = dealer(seed * 7919), from = B + 120 * DAY, to = B + until * DAY;
  return Array.from({ length: 4000 }, (_, index) => {
    let time = B + next() * 365 * DAY;
    return { case_id: `c${index}`, attributes: {}, events: NAMES.map((_, activity) => ({ activity, timestamp: new Date(time += activity ? -Math.log(1 - next()) * wait * DAY : 0).toISOString() })) };
  }).map((item) => ({ ...item, events: keep === "closed" ? item.events : item.events.filter(({ timestamp }) => Date.parse(timestamp) >= from && Date.parse(timestamp) < to) }))
    .filter(({ events }) => events.length && (keep !== "closed" || Date.parse(events[4].timestamp) >= from && Date.parse(events[4].timestamp) < to)) as unknown as Trace[];
};
const sidesAt = (traces: Trace[], day: number) => Uint8Array.from(traces, ({ events }) => Date.parse(events[0].timestamp!) < B + day * DAY ? 1 : 2);
const names = ["cases that started before 1 Jul", "cases that started since"] as const;
const begun = (traces: Trace[], day: number) => { const { table } = flatOf(traces), sides = sidesAt(traces, day); return { ...wholly(begunBeforeSlices(table, sides as never, names as never)) } as unknown as { sides: Uint8Array; note: string | null; why?: string }; };

describe("round QC: cases started before a day and since, of the export of a period", () => {
  it("leaves out those whose first steps are missing and says so", () => {
    const traces = orders(1, "window"), { sides, note } = begun(traces, 200);
    expect(note).toMatch(/^[\d,]+ cases that were already under way when the log begins are left out here: the log lacks their first steps\.$/);
    traces.forEach(({ events }, index) => { if (events[0].activity !== 0) expect(sides[index]).toBe(0); else expect(sides[index]).toBeGreaterThan(0); });
  });
  it("leaves out those of which it has only the slow ones", () => {
    const traces = orders(2, "closed"), { sides, note } = begun(traces, 200);
    expect(note).toMatch(/cases that began before the log's own time are left out here: of the cases from then it has only those that were still open, the slow ones\.$/);
    traces.forEach(({ events }, index) => expect(sides[index] === 0).toBe(Date.parse(events[0].timestamp!) < B + 120 * DAY));
    expect(sides.filter((side) => side === 0).length).toBeGreaterThan(200);
  });
  it("keeps them where few others are left, and says how they read", () => {
    const traces = orders(3, "window"), { sides, note, why } = begun(traces, 122);
    // Round QD: in place of figures that do not compare, not below them.
    expect(note).toBeNull();
    expect(why).toBe("many cases that started before 1 Jul were already under way when the log begins, and it lacks their first steps");
    expect([...sides]).toEqual([...sidesAt(traces, 122)]);
  });
  it("leaves a log alone that begins with its process", () => {
    const whole = orders(4, "window").filter(({ events }) => events[0].activity === 0);
    expect(begun(whole, 200).note).toBeNull();
  });
});

describe("round QC: a few months' closed cases that take a month", () => {
  it("lack the slow ones at the end as those from before at the beginning", () => {
    for (const seed of [1, 2, 3]) {
      const { table, running, end } = flatOf(orders(seed, "closed", { until: 200, wait: 7 }));
      expect(running.some((state) => state === 1)).toBe(false);
      expect(end).toBeGreaterThan(B);
      const carried = wholly(carriedOverSlices(wholly(caseSpanSlices(table, calendarSeconds))))!;
      expect(carried).not.toBeNull();
      expect(Math.abs(carried.at - (B + 120 * DAY))).toBeLessThan(2 * DAY);
      expect(wholly(periodOverviewSlices(flatOf(orders(seed, "closed", { until: 200, wait: 7 })), UTC_CLOCK, calendarSeconds))?.change ?? null).toBeNull();
    }
  });
});

describe("round QC: an object-centric export of a period", () => {
  const underWay: OcelUnderWay[] = [{ object_type: "item", objects: 900, under_way: 12, start: "Pick", start_objects: 880 }, { object_type: "order", objects: 4000, under_way: 612, start: "Create", start_objects: 3388 }];
  const row = { type: "order", objects: 4000, events: 9, eventsPerObject: 3, activities: [], starts: [{ name: "Create", count: 3388 }], ends: [] };
  it("says which objects lack their first steps, those of the type with most of them first", () => {
    expect(underWayNote(underWay)).toBe("612 of the 4,000 objects of type “order” and 12 of the 900 objects of type “item” were already under way when the log begins. It lacks their first steps, so they look shorter than they were, and “Usually starts with” leaves them out.");
    expect(underWayNote([])).toBeNull();
    expect(underWayNote(undefined)).toBeNull();
    expect(underWayNote(["a", "b", "c", "d"].map((object_type) => ({ ...underWay[0], object_type })))).toContain("type “c”, and some of 1 more type, were already");
  });
  it("gives what the others start with", () => {
    expect(usualStart(row, undefined)).toBe("Create (85%)");
    expect(usualStart(row, underWay[1])).toBe("Create (100%)");
    expect(usualStart({ ...row, starts: [] }, undefined)).toBe("—");
  });
  it("is asked for with the graph the overview is read from, and shown under the types", () => {
    expect(ocelDiscoveryQuery({ under_way: true })).toContain("include_under_way=true");
    expect(ocelDiscoveryQuery({ variant: "ocpn", under_way: true })).not.toContain("under_way");
    const result = { family: "OCEL_DISCOVERY", variant: "ocdfg", under_way: [underWay[1]], result: {
      activities: ["Create"], object_types: ["order"], edges: {}, activities_indep: { Create: { events: 3388, unique_objects: 3388, total_objects: 3388 } },
      activities_ot: { order: { Create: { events: 3388, unique_objects: 3388, total_objects: 3388 } } }, start_activities: { events: { order: { Create: 3388 } } }, end_activities: { events: { order: { Create: 3388 } } },
    } } as unknown as OcelDiscoveryResult;
    const html = renderToStaticMarkup(createElement(OcelOverview, { result, file: null }));
    expect(html).toContain("612 of the 4,000 objects of type “order” were already under way");
  });
});
