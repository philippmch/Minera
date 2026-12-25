// Round LM-C151: logs of two to four days, and changes that few cases show.
import { describe, expect, it } from "vitest";

import { attributeBreakdowns } from "../src/attribute-breakdown";
import { everyGroup, startGroupingSlices } from "../src/case-groups";
import { changesInBrief, logChangeSlices } from "../src/log-changes";
import { UTC_CLOCK } from "../src/log-clock";
import { enoughFor, errorsOfFew, plainText } from "../src/log-parts";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { inShort, longestHeld } from "../src/report";
import { reportFindingSlices, type ReportRequest } from "../src/report-findings";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

const MINUTE = 60_000, DAY = 1440 * MINUTE;
/** A case whose steps come so many minutes after each other. */
const trace = (case_id: string, start: number, steps: readonly [activity: number, minutes: number][], attributes: Record<string, string> = {}): Trace => {
  let at = start;
  return { case_id, attributes: {}, events: steps.map(([activity, minutes]) => ({ activity, timestamp: new Date(at += minutes * MINUTE).toISOString(), attributes })) } as unknown as Trace;
};
const chances = (seed: number) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const told = (traces: readonly Trace[], names: readonly string[]) => {
  const read = wholly(logCasesSlices(traces, names)), overview = wholly(periodOverviewSlices(read, UTC_CLOCK, calendarSeconds));
  const changes = wholly(logChangeSlices(traces, read, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], null, overview));
  return changesInBrief(overview, changes, names, longDuration).map(({ text }) => plainText(text));
};

describe("round LM-C151: logs of two to four days", () => {
  const periods = (starts: readonly string[]) => {
    const first = Float64Array.from(starts, (start) => Date.parse(start)), found = wholly(startGroupingSlices({ first, last: first, seconds: new Float64Array(first.length) } as never, UTC_CLOCK, null))!;
    return { each: everyGroup(found), whole: found.groups.filter((group) => group.whole).map(({ name }) => name.short) };
  };
  it("are looked through by parts of their days, and the days can still be picked", () => {
    const { each, whole } = periods(["2025-07-04T12:10:00Z", "2025-07-04T19:00:00Z", "2025-07-05T13:00:00Z", "2025-07-05T23:30:00Z", "2025-07-06T14:00:00Z"]);
    expect(each.map(({ name }) => name.short)).toEqual(["Fri 4 Jul, 12:00", "Fri 4 Jul, 18:00", "Sat 5 Jul, 12:00", "Sat 5 Jul, 18:00", "Sun 6 Jul, 12:00"]);
    expect(each[3].name.words).toBe("cases started on 5 Jul 2025 from 18:00 to 24:00");
    expect(whole).toEqual(["Fri 4 Jul", "Sat 5 Jul", "Sun 6 Jul"]);
  });
  it("stay by days where they have no times, and from five days on", () => {
    expect(periods(["2025-07-04T00:00:00Z", "2025-07-05T00:00:00Z", "2025-07-06T00:00:00Z"]).each.map(({ name }) => name.short)).toEqual(["Fri 4 Jul", "Sat 5 Jul", "Sun 6 Jul"]);
    expect(periods([4, 5, 6, 7, 8].map((day) => `2025-07-0${day}T09:30:00Z`)).each).toHaveLength(5);
  });
  it("say since when a festival's tent keeps people waiting", () => {
    const next = chances(5), traces = Array.from({ length: 600 }, (_, i) => {
      const start = Date.UTC(2025, 6, 4 + i % 3, 12) + Math.floor(next() * 600) * MINUTE, tent = ["North", "South", "Main"][Math.floor(next() * 3)], slow = tent === "North" && start >= Date.UTC(2025, 6, 5, 18);
      return trace(`FA${i}`, start, [[0, 0], [1, 2 + 2 * next()], [2, (slow ? 30 : 8) * (0.6 + 0.8 * next())], [3, 8 + 8 * next()]], { Tent: tent });
    });
    expect(told(traces, ["Arrived", "Triage", "Seen by medic", "Discharged"])[0]).toMatch(/^Since Sat 5 Jul, 18:00 cases with Tent “North” .*“Triage” and “Seen by medic”/);
  });
});

describe("round LM-C151: a change that few cases show", () => {
  const NAMES = ["Specification written", "Legal review", "Contract awarded"];
  const tenders = (days: number, seed = 3) => { const next = chances(seed); return Array.from({ length: 400 }, (_, i) => {
    const start = Date.UTC(2023, 0, 2) + Math.floor(i * 700 / 400) * DAY, part = ["IT", "Schools", "Health", "Roads"][i % 4], late = part === "IT" && i >= 320;
    return trace(`T${i}`, start, [[0, 0], [1, 1440 * (late ? days : 6) * (0.6 + 0.8 * next())], [2, 1440 * 60 * (0.3 + 1.4 * next())]], { Department: part });
  }); };
  it("is told where the figure is far off", () => {
    expect(told(tenders(26), NAMES).join(" ")).toMatch(/Since Jul 2024 cases with Department “IT” .*“Specification written” and “Legal review”/);
  });
  it("is not where nothing changed, nor of a few days more", () => {
    for (const seed of [3, 4, 5, 6]) expect(told(tenders(6, seed), NAMES)).toEqual([]);
    expect(told(tenders(7), NAMES)).toEqual([]);
  });
  it("needs thirty cases on each side, or twelve and a figure half as much again", () => {
    expect(enoughFor([30, 200], [10, 11])).toBe(true);
    expect(enoughFor([14, 200], [10, 15])).toBe(true);
    expect(enoughFor([14, 200], [10, 14])).toBe(false);
    expect(enoughFor([11, 200], [10, 90])).toBe(false);
  });
  it("must lie the further out the fewer the cases are", () => {
    expect(errorsOfFew(4.5, 30)).toBe(4.5);
    expect(errorsOfFew(4.5, 20)).toBeCloseTo(6, 1);
    expect(errorsOfFew(4.5, 12)).toBeCloseTo(7.6, 0);
  });
});

describe("round LM-C151: whose cases wait longest, in the log's first lines", () => {
  const NAMES = ["Order signed", "Grid approval", "Installed"];
  const log = (days: number): MineraExport => {
    const next = chances(9), traces = Array.from({ length: 400 }, (_, i) => trace(`S${i}`, Date.UTC(2024, 0, 1) + i * DAY, [[0, 0], [1, 1440 * (i % 4 ? 22 : days) * (0.8 + 0.4 * next())], [2, 1440 * 110 * (0.6 + 0.8 * next())]], { District: ["Nord", "Mitte", "Ost", "West"][i % 4] }));
    return {
      dataset: "solar.csv", trace_count: 400, event_count: 1200, activities: NAMES.map((name, at) => ({ name, count: 400, start_count: at ? 0 : 400, end_count: at === 2 ? 400 : 0, rework_cases: 0 })),
      edges: [], performance: { edges: [] }, variants: [{ activities: [0, 1, 2], count: 400 }], resources: { resources: [] }, traces,
    } as unknown as MineraExport;
  };
  const request = (data: MineraExport): ReportRequest => ({ data, traces: data.traces!, working: { on: false, text: "" }, map: null, mapNote: null });
  const lines = (days: number) => inShort(wholly(reportFindingSlices(request(log(days))))).shown.map(({ text }) => plainText(text));
  it("say where a district's cases wait far longer", () => {
    expect(lines(67).filter((line) => /^Cases with District “Nord” take longer: .* Most of that is the wait from “Order signed” to “Grid approval”: \d\d(\.\d)? days, the others 2\d(\.\d)? days\.$/.test(line))).toHaveLength(1);
  });
  it("are silent about a few days more", () => {
    expect(lines(24).filter((line) => /typically wait|is the wait/.test(line))).toEqual([]);
  });
  it("take the wait that holds most of the time, if it is a twentieth of it and half as long again", () => {
    const wait = (label: string, cases: number, median: number, othersMedian: number) => ({ label, cases, median, othersMedian }) as never, summary = { mean: 100, count: 100 } as never;
    expect(longestHeld({ summary, waitingLonger: [wait("a", 20, 60, 20), wait("b", 40, 70, 20)] })).toMatchObject({ label: "b" });
    expect(longestHeld({ summary, waitingLonger: [wait("a", 20, 40, 20)] })).toBeUndefined();
    // Round LM-C155: three times as long, from three hundredths on.
    expect(longestHeld({ summary, waitingLonger: [wait("a", 7, 60, 20)] })).toBeUndefined();
    expect(longestHeld({ summary, waitingLonger: [wait("a", 50, 60, 45)] })).toBeUndefined();
  });
});
