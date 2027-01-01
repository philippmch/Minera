// Round LM-C357: a list of the cases closed in a time no longer than they take is mostly of cases begun before it.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { calendarSeconds } from "../src/calendar-seconds";
import { carriedOverSlices } from "../src/carried-over";
import { caseSpanSlices } from "../src/case-groups";
import { CarriedCasesNote } from "../src/components/OpenCasesNote";
import { UTC_CLOCK } from "../src/log-clock";
import { casePeriodSlices } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";

const DAY = 86_400_000, T0 = Date.UTC(2025, 0, 6), NAMES = ["Applied", "Checked", "Granted"];
const dealer = (seed: number) => () => { seed += 0x6D2B79F5; let t = Math.imul(seed ^ seed >>> 15, seed | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
/** Permits applied for on day `begun`, granted `took` days later. */
const permit = (n: number, begun: number, took: number): Trace => ({ case_id: `p${n}`, attributes: {}, events: [0, took / 3, took].map((after, activity) => ({ activity, timestamp: new Date(T0 + (begun + after) * DAY).toISOString(), resource: null, attributes: {} })) } as unknown as Trace);
/** Eight a day all year, each of which takes 20 to 140 days; nothing changes. */
const year = (seed: number, days = 365) => { const next = dealer(seed); return Array.from({ length: days * 8 }, (_, n) => permit(n, days * next(), 20 + 120 * (next() + next()) / 2)); };
const closed = (traces: readonly Trace[], from: number, to: number) => traces.filter(({ events }) => { const end = Date.parse(events[2].timestamp!); return end >= T0 + from * DAY && end < T0 + to * DAY; });
const tableOf = (traces: readonly Trace[]) => wholly(logCasesSlices(traces as Trace[], NAMES)).table;
const carried = (traces: readonly Trace[]) => { const table = tableOf(traces); return wholly(carriedOverSlices(wholly(caseSpanSlices(table, calendarSeconds)), table)); };

describe("round LM-C357: the cases closed in ten weeks, which take eleven", () => {
  it("are mostly of the time before, which is known from how they begin and end", () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const list = closed(year(seed), 170, 240), found = carried(list);
      expect(found?.mostly).toBe(true);
      expect(new Date(found!.at).toISOString().slice(0, 10)).toBe(new Date(T0 + 170 * DAY).toISOString().slice(0, 10));
      expect(found!.cases.length).toBeGreaterThan(0.75 * list.length);
    }
  });
  it("are not set side by side by when they began", () => {
    const list = closed(year(1), 170, 240), periods = wholly(casePeriodSlices(tableOf(list), UTC_CLOCK, calendarSeconds));
    if (periods) for (let index = 0; index < list.length; index++) if (Date.parse(list[index].events[0].timestamp!) < T0 + 170 * DAY) expect(periods.of[index]).toBe(-1);
  });
  it("say so without offering to leave most of the log out", () => {
    const note = (mostly?: boolean) => renderToStaticMarkup(createElement(CarriedCasesNote, { ids: ["a", "b", "c"], of: 4, mostly, day: "25 Jun 2025", typical: ["80 days", "30 days"] as const, onFilter: () => undefined }));
    expect(note(true)).toContain("The log seems to hold the cases that ended since 25 Jun 2025");
    expect(note(true)).toContain("3 of its 4 cases started before then");
    expect(note(true)).not.toContain("Leave them out");
    expect(note()).toContain("Leave them out");
  });
});
describe("round LM-C357: no such list", () => {
  it("is a year of a process that began with it", () => { for (const seed of [1, 2, 3]) expect(carried(year(seed, 120))).toBeNull(); });
  it("are grants applied for up to a day and decided one after the other, with some late ones", () => {
    const next = dealer(7), list = Array.from({ length: 900 }, (_, n) => { const begun = n < 800 ? 60 * Math.sqrt(next()) : 60 + 60 * next(); return permit(n, begun, 62 - Math.min(begun, 60) + 90 * (n < 800 ? next() : 0.5 * next() + 0.5)); });
    expect(carried(list)?.mostly ? "told as a list of closed cases" : "no").toBe("no");
  });
  it("is a list of the cases closed in a time longer than they take: of those most began in it", () => {
    const found = carried(closed(year(1, 700), 200, 500));
    expect(found).not.toBeNull();
    expect(found!.mostly).toBeUndefined();
  });
});
