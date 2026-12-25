import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describeFilters } from "../src/filter-summary";
import { boundsInUnit, filterFormSeed } from "../src/filter-form-seed";
import { mineFormEntries } from "../src/api";
import { waitBound, type PathDetails } from "../src/map-details";
import { DetailsCard, type MapFilterRequest } from "../src/components/ProcessMap";
import { caseDurationSeconds, orderCases } from "../src/case-order";
import { formatDuration } from "../src/types";
import { shortWorking } from "../src/working-hours";

describe("cases by the wait on one path (round LM-C11)", () => {
  it("sends the wait bounds in working time only with bounds", () => {
    const slots = "32400-61200,118800-147600";
    const entries = mineFormEntries({pathPredecessor: "Approve", pathSuccessor: "Pay", pathMinPerformance: 28800, pathPositive: true, pathWorkingSlots: slots, pathWorkingDayHours: 8, pathWorkingText: "Mon-Tue 9-17"});
    expect(entries).toContainEqual(["path_min_performance", "28800"]);
    expect(entries).toContainEqual(["path_business_hour_slots", slots]);
    expect(entries.some(([name]) => /working/i.test(name))).toBe(false);
    expect(mineFormEntries({pathPredecessor: "Approve", pathSuccessor: "Pay", pathWorkingSlots: slots}).some(([name]) => name === "path_business_hour_slots")).toBe(false);
  });

  it("says the wait in words, not as one more filter", () => {
    expect(describeFilters({pathPredecessor: "Approve", pathSuccessor: "Pay", pathMinPerformance: 172800, pathPositive: true}))
      .toEqual(["cases with a wait of at least 2 days from “Approve” to “Pay”"]);
    expect(describeFilters({pathPredecessor: "Approve", pathSuccessor: "Pay", pathMaxPerformance: 8 * 3600, pathWorkingSlots: "x", pathWorkingDayHours: 8}))
      .toEqual(["cases with a wait of at most 1 working day from “Approve” to “Pay”"]);
    expect(describeFilters({pathPredecessor: "Approve", pathSuccessor: "Pay", pathPositive: false}))
      .toEqual(["cases without “Approve” then directly “Pay”"]);
  });

  it("fills the form back in the unit it was asked in", () => {
    const {seed, carried} = filterFormSeed({pathPredecessor: "Approve", pathSuccessor: "Pay", pathMinPerformance: 2.3 * 7 * 3600, pathPositive: true, pathWorkingSlots: "x", pathWorkingDayHours: 7, pathWorkingText: "Mo-Fr 8-15"});
    expect(seed.path).toEqual({from: "Approve", to: "Pay", positive: true, min: "2.3", max: "", unit: "working days", workingText: "Mo-Fr 8-15"});
    expect(carried).toEqual({});
    expect(filterFormSeed({pathPredecessor: "A", pathSuccessor: "B", pathMaxPerformance: 5400}).seed.path).toMatchObject({max: "1.5", unit: "hours"});
    // Other columns than the log's activity and time stay carried as they were.
    expect(filterFormSeed({pathPredecessor: "A", pathSuccessor: "B", pathActivityAttribute: "org:role"}).carried).toMatchObject({pathPredecessor: "A"});
    expect(boundsInUnit([9000], 8)).toMatchObject({unit: "working hours"});
  });

  it("splits at the typical wait, rounded as the map shows it", () => {
    expect(waitBound(196_234)).toBe(198_720);
    expect(formatDuration(waitBound(196_234))).toBe(formatDuration(196_234));
    expect(waitBound(5_000)).toBe(5_040);
    expect(waitBound(1_234)).toBe(1_260);
    expect(waitBound(42.4)).toBe(42);
    // Working time: hours under two working days, else working days of the schedule.
    expect(waitBound(4.62 * 3600, 8)).toBeCloseTo(4.6 * 3600);
    expect(shortWorking(waitBound(4.62 * 3600, 8), 8)).toBe("4.6 wh");
    expect(waitBound(3.04 * 8 * 3600, 8)).toBeCloseTo(3 * 8 * 3600);
    expect(shortWorking(waitBound(3.04 * 8 * 3600, 8), 8)).toBe("3.0 wd");
    expect(waitBound(0)).toBe(0);
  });

  it("offers the slow and the quick cases on a path's details", () => {
    const path: PathDetails = {source: 0, target: 1, from: "Approve", to: "Pay", times: 10, cases: 10, totalCases: 12, direct: true,
      wait: {count: 10, median: 196_234, mean: 200_000, min: 10, max: 900_000, total: 2_000_000} as PathDetails["wait"]};
    const requests: MapFilterRequest[] = [];
    const source = {activity: () => { throw new Error("no"); }, path: () => path, onFilter: (request: MapFilterRequest) => requests.push(request)};
    const html = renderToStaticMarkup(createElement(DetailsCard, {picked: {kind: "edge", source: 0, target: 1}, source, onClose: () => {}}));
    expect(html).toContain("Keep cases waiting 2.3 days or more");
    expect(html).toContain("Keep cases waiting up to 2.3 days");
    const working = renderToStaticMarkup(createElement(DetailsCard, {picked: {kind: "edge", source: 0, target: 1}, source, onClose: () => {}, format: (s: number) => shortWorking(s, 8), workingDayHours: 8}));
    expect(working).toContain("Keep cases waiting 6.8 wd or more");
    // No wait (an untimed log), or a path through hidden activities: no wait buttons.
    const untimed = renderToStaticMarkup(createElement(DetailsCard, {picked: {kind: "edge", source: 0, target: 1}, source: {...source, path: () => ({...path, wait: undefined})}, onClose: () => {}}));
    expect(untimed).not.toContain("waiting");
  });
});

describe("case durations in working hours in the case list (round LM-C11)", () => {
  const trace = (id: string, from: string, to: string) => ({trace: {case_id: id, events: [{timestamp: from}, {timestamp: to}]}});
  // Counts only Mon-Fri 09:00-17:00 UTC, as a stand-in for the shared schedule.
  const workingUtc = (start: number, end: number) => {
    let seconds = 0;
    for (let t = start; t < end; t += 60_000) {
      const d = new Date(t), day = d.getUTCDay(), h = d.getUTCHours();
      if (day >= 1 && day <= 5 && h >= 9 && h < 17) seconds += 60;
    }
    return seconds;
  };

  it("orders the longest first by working time when asked", () => {
    const weekend = trace("weekend", "2024-01-05T16:00:00Z", "2024-01-08T10:00:00Z"); // 66 h, 2 working hours
    const weekday = trace("weekday", "2024-01-09T09:00:00Z", "2024-01-09T15:00:00Z"); // 6 h, 6 working hours
    expect(orderCases([weekend, weekday], "longest").map(r => r.trace.case_id)).toEqual(["weekend", "weekday"]);
    expect(orderCases([weekend, weekday], "longest", workingUtc).map(r => r.trace.case_id)).toEqual(["weekday", "weekend"]);
    expect(caseDurationSeconds(weekend.trace, workingUtc)).toBe(7200);
    expect(caseDurationSeconds(weekend.trace)).toBe(66 * 3600);
    expect(caseDurationSeconds({events: [{timestamp: ""}]}, workingUtc)).toBeUndefined();
  });
});

describe("times written by Excel, Oracle and in compact digits (round LM-C11)", async () => {
  const { excelSerialText, timeColumnRewrite, withReadableTimes, writtenTimeText } = await import("../src/csv-date-time");
  const { guessCsvRoles } = await import("../src/csv-column-guess");
  const { unreadableTimeExample } = await import("../src/text-times");

  it("reads Excel date serials as the wall time they show", () => {
    expect(excelSerialText("45400.344444")).toBe("2024-04-18T08:16:00");
    expect(excelSerialText("45401")).toBe("2024-04-19T00:00:00");
    expect(excelSerialText("12345.5")).toBeNull(); // 1933: not a log's time
    expect(excelSerialText("45400,34")).toBeNull();
  });

  it("reads Oracle's timestamps and compact digits", () => {
    expect(writtenTimeText("18-APR-24 08.16.00.000000 AM")).toBe("2024-04-18T08:16:00");
    expect(writtenTimeText("18-APR-24 12.16.00.000000 AM")).toBe("2024-04-18T00:16:00");
    expect(writtenTimeText("19-APR-24 03.27.30.123000 PM")).toBe("2024-04-19T15:27:30.123");
    expect(writtenTimeText("18-Apr-2024 08:16:00")).toBe("2024-04-18T08:16:00");
    expect(writtenTimeText("01-JAN-99")).toBe("1999-01-01T00:00:00");
    expect(writtenTimeText("31-FEB-24")).toBeNull();
    expect(writtenTimeText("20240418081600")).toBe("2024-04-18T08:16:00");
    expect(writtenTimeText("202404180816")).toBe("2024-04-18T08:16:00");
    expect(writtenTimeText("20240418")).toBe("2024-04-18T00:00:00");
    expect(writtenTimeText("20241318")).toBeNull();
    // Unix milliseconds of 2000 are no compact date.
    expect(writtenTimeText("946684800000")).toBeNull();
  });

  it("rewrites the time column before the open, compact digits before Unix times", () => {
    expect(timeColumnRewrite([["45400.344444"], ["45401.5"]], 0)?.kind).toBe("excel");
    expect(timeColumnRewrite([["202404180816"], ["202404181017"]], 0)?.kind).toBe("written");
    expect(timeColumnRewrite([["1713428160000"], ["1713435420000"]], 0)?.kind).toBe("unix");
    expect(timeColumnRewrite([["18-APR-24 08.16.00.000000 AM"]], 0)?.kind).toBe("written");
    expect(timeColumnRewrite([["2024-04-18 08:16:00"]], 0)).toBeNull();
    const text = "Case,Activity,Time\nC1,a,18-APR-24 08.16.00.000000 AM\nC1,b,18-APR-24 01.17.20.000000 PM\n";
    expect(withReadableTimes(text, ",", "Time", writtenTimeText)).toBe("Case,Activity,Time\nC1,a,2024-04-18T08:16:00\nC1,b,2024-04-18T13:17:20\n");
  });

  it("guesses such a column for the times under a time-like name", () => {
    const names = ["Order", "Step", "Created"];
    const rows = [["O1", "Create", "45400.344444"], ["O1", "Ship", "45401.5"], ["O2", "Create", "45402.1"], ["O2", "Ship", "45403.2"]];
    expect(guessCsvRoles(names, rows).timestampColumn).toBe("Created");
    const oracle = rows.map(([a, b], i) => [a, b, `1${i}-APR-24 08.16.00.000000 AM`]);
    expect(guessCsvRoles(names, oracle).timestampColumn).toBe("Created");
  });

  it("names a time text nobody reads", () => {
    const data = {event_count: 2, performance: {timed_traces: 0}} as never;
    const traces = [{case_id: "C1", events: [{activity: 0, timestamp: ""}, {activity: 1, timestamp: "08h16 le 18/04"}]}] as never;
    expect(unreadableTimeExample(data, traces)).toBe("08h16 le 18/04");
    // Text the browser reads goes to the "Read the times as dates" offer instead.
    expect(unreadableTimeExample(data, [{case_id: "C1", events: [{activity: 0, timestamp: "2019/11/03 01:11:19.000"}]}] as never)).toBeNull();
    expect(unreadableTimeExample({event_count: 2, performance: {timed_traces: 1}} as never, traces)).toBeNull();
  });
});
