import { describe, expect, it } from "vitest";
import type { MineraExport, Trace } from "../src/types";
import { caseDurationsWithStarts, caseSteps, dayFirstColumn, findStartSource, parseStartTime, stepTiming } from "../src/step-durations";
import { parseTime } from "../src/timing-overview";
import { guessCsvRoles } from "../src/csv-column-guess";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { guessLinkColumns } from "../src/related-link-guess";

const data = { activities: [{ name: "Check" }, { name: "Approve" }, { name: "Pay" }] } as unknown as MineraExport;

describe("start times read like the log's own timestamps", () => {
  it("reads US, European and ISO cells on the same clock as the timestamps", () => {
    expect(parseStartTime("10/11/2011 01:28 PM", false)).toBe(parseTime("2011-10-11 13:28:00"));
    expect(parseStartTime("12/11/2011 12:05 AM", false)).toBe(parseTime("2011-12-11 00:05:00"));
    expect(parseStartTime("05.03.2024 14:10", true)).toBe(parseTime("2024-03-05 14:10:00"));
    expect(parseStartTime("2015-01-05 09:00:07+00:00", false)).toBe(Date.parse("2015-01-05T09:00:07Z"));
    expect(parseStartTime("13/13/2024", true)).toBeNaN();
  });
  it("tells day-first columns by dots or a first number over 12", () => {
    expect(dayFirstColumn(["05.03.2024 14:10"])).toBe(true);
    expect(dayFirstColumn(["3/5/2024", "25/5/2024"])).toBe(true);
    expect(dayFirstColumn(["3/5/2024", "5/25/2024"])).toBe(false);
  });
});

const ev = (activity: number, timestamp: string, extra: Partial<Trace["events"][number]> = {}) => ({ activity, timestamp, ...extra });

describe("how long each step takes", () => {
  it("finds a start column by its name and its values before the ends", () => {
    const traces: Trace[] = [{ case_id: "1", events: [
      ev(0, "2024-01-01 10:00:00", { attributes: { "Start Time": "01/01/2024 09:30 AM", Note: "x" } }),
      ev(1, "2024-01-01 12:00:00", { attributes: { "Start Time": "01/01/2024 11:00 AM" } }),
    ] }];
    expect(findStartSource(traces)).toEqual({ kind: "column", key: "Start Time", dayFirst: false });
    // A "created" date after the event is no start.
    const later: Trace[] = [{ case_id: "1", events: [ev(0, "2024-01-01 10:00:00", { attributes: { start: "2024-02-01 10:00:00" } })] }];
    expect(findStartSource(later)).toBeNull();
    expect(findStartSource([{ case_id: "1", events: [ev(0, "2024-01-01 10:00:00")] }])).toBeNull();
  });
  it("measures work and the waits from the end of one step to the start of the next", () => {
    const traces: Trace[] = [{ case_id: "1", events: [
      ev(0, "2024-01-01 10:00:00", { attributes: { start_timestamp: "2024-01-01 09:30:00" } }),
      ev(1, "2024-01-01 14:00:00", { attributes: { start_timestamp: "2024-01-01 13:00:00" } }),
    ] }];
    const source = findStartSource(traces)!;
    const timing = stepTiming(data, traces, source);
    expect(timing.durations.map(d => [d.activity, d.median])).toEqual([["Approve", 3600], ["Check", 1800]]);
    expect(timing.waits).toEqual([expect.objectContaining({ from: "Check", to: "Approve", median: 3 * 3600 })]);
    expect(timing.busyShare).toBeCloseTo(1.5 / 4.5);
    expect(caseDurationsWithStarts(traces, source)[0].seconds).toBe(4.5 * 3600);
  });
  it("pairs start and complete events of the same activity, first in first out", () => {
    const trace: Trace = { case_id: "1", events: [
      ev(0, "2024-01-01 09:00:00", { lifecycle: "SCHEDULE" }),
      ev(0, "2024-01-01 10:00:00", { lifecycle: "START" }),
      ev(1, "2024-01-01 10:05:00", { lifecycle: "COMPLETE" }),
      ev(0, "2024-01-01 10:30:00", { lifecycle: "COMPLETE" }),
      ev(2, "2024-01-01 12:00:00", { lifecycle: "START" }),
      ev(2, "2024-01-01 12:10:00", { lifecycle: "COMPLETE" }),
    ] };
    expect(findStartSource([trace])).toEqual({ kind: "lifecycle" });
    const steps = caseSteps(trace, { kind: "lifecycle" });
    expect(steps.map(s => [s.activity, (s.end - s.start) / 60000])).toEqual([[1, 0], [0, 30], [2, 10]]);
    const timing = stepTiming(data, [trace], { kind: "lifecycle" });
    expect(timing.waits.map(w => [w.from, w.to, w.median])).toEqual([["Check", "Pay", 90 * 60]]);
  });
});

describe("guessed resource column", () => {
  it("takes a column named like a person before a department", () => {
    const names = ["ref", "what", "when", "who", "dept"];
    const rows = Array.from({ length: 40 }, (_, i) => [`c${Math.floor(i / 4)}`, ["Check claim", "Approve claim", "Pay claim", "Close claim"][i % 4], `2024-01-0${1 + (i % 9)} 10:00:00`, `Clerk ${i % 6}`, `Dept ${i % 3}`]);
    expect(guessCsvRoles(names, rows).resourceColumn).toBe("who");
    expect(guessedCsvRoles(names, rows).resourceColumn).toBe("who");
    // Round LM-C106: with no person named, the department that did each step; one that stays through each case did not.
    expect(guessCsvRoles(["ref", "what", "when", "dept"], rows.map(r => [r[0], r[1], r[2], r[4]])).resourceColumn).toBe("dept");
    expect(guessCsvRoles(["ref", "what", "when", "dept"], rows.map((r, i) => [r[0], r[1], r[2], `Dept ${Math.floor(i / 4) % 3}`])).resourceColumn).toBeUndefined();
  });
});

describe("link columns of the open log", () => {
  it("finds the column that refers to another event's document number", () => {
    const columns = ["idx", "DocNo", "Activity", "Time", "RefDoc", "Amount"];
    const rows: (string | number | null)[][] = [];
    for (let i = 0; i < 30; i++) {
      rows.push([rows.length, `PO-${i}`, "Create order", "2024-01-01 10:00:00", null, 100 + i]);
      rows.push([rows.length, `GR-${i}`, "Record goods receipt", "2024-01-02 10:00:00", `PO-${i}`, null]);
      rows.push([rows.length, `INV-${i}`, "Receive invoice", "2024-01-03 10:00:00", `PO-${i}`, null]);
    }
    expect(guessLinkColumns(columns, rows, ["idx"])).toEqual({ out: "DocNo", in: "RefDoc", references: 60 });
  });
  it("finds nothing in a log without references", () => {
    const rows = Array.from({ length: 30 }, (_, i) => [`c${i}`, "Check", `2024-01-01 10:00:${String(i).padStart(2, "0")}`, `r${i % 3}`]);
    expect(guessLinkColumns(["case", "activity", "time", "resource"], rows)).toBeNull();
  });
});
