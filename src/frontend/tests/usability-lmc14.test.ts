import { describe, expect, it } from "vitest";
import { periodCount, periodLabel, periodRange, periodRangeLabel, workOverTime } from "../src/work-over-time";
import { workOverTimeCsv, workOverTimeTable } from "../src/components/WorkOverTime";
import { tableTsv, xlsxBlob, type XlsxProgress } from "../src/sheet-export";
import { xlsxTable } from "../src/xlsx-table";
import { logSheet } from "../src/log-csv";
import type { Trace } from "../src/types";
import { carriedFiltersOffer } from "../src/carry-filters";
import { networkTable, networkWeightText } from "../src/components/SocialNetwork";

const trace = (id: string, times: string[]) => ({ case_id: id, events: times.map((timestamp) => ({ activity: 0, timestamp })) }) as unknown as Trace;
const bytes = async (blob: Blob) => await blob.arrayBuffer();

describe("Work over time per day, week, month or quarter (round LM-C14)", () => {
  const traces = [
    trace("a", ["2024-01-05T10:00:00Z", "2024-02-10T10:00:00Z"]),
    trace("b", ["2024-02-02T09:00:00Z", "2024-02-03T12:00:00Z"]),
    trace("c", ["2024-04-01T08:00:00Z", "2024-07-01T08:00:00Z"]),
  ];
  it("counts the cases finished in each period beside those started", () => {
    const months = workOverTime(traces, "month")!;
    expect(months.buckets.map((b) => [periodLabel(b.start, "month"), b.events, b.open, b.started, b.finished])).toEqual([
      ["Jan 2024", 1, 1, 1, 0], ["Feb 2024", 3, 2, 1, 2], ["Mar 2024", 0, 0, 0, 0],
      ["Apr 2024", 1, 1, 1, 0], ["May 2024", 0, 1, 0, 0], ["Jun 2024", 0, 1, 0, 0], ["Jul 2024", 1, 1, 0, 1],
    ]);
    expect(months.first).toBe(Date.UTC(2024, 0, 5, 10));
    expect(months.last).toBe(Date.UTC(2024, 6, 1, 8));
  });
  it("groups by quarter with quarter names and time frames", () => {
    const quarters = workOverTime(traces, "quarter")!;
    expect(quarters.buckets.map((b) => [periodLabel(b.start, "quarter"), b.events, b.started, b.finished])).toEqual([
      ["Q1 2024", 4, 2, 2], ["Q2 2024", 1, 1, 0], ["Q3 2024", 1, 0, 1],
    ]);
    expect(periodRange(quarters, 0, 1)).toEqual({ from: "2024-01-01T00:00", to: "2024-06-30T23:59:59" });
    expect(periodRangeLabel(quarters, 0, 1)).toBe("Q1 2024 to Q2 2024");
    expect(periodCount(Date.UTC(2023, 10, 1), Date.UTC(2024, 1, 1), "quarter")).toBe(2);
    expect(periodCount(Date.UTC(2020, 0, 1), Date.UTC(2029, 11, 31), "day")).toBe(3653);
  });
  it("copies and downloads the figures per period with the period's name and first day", async () => {
    const months = workOverTime(traces, "month")!;
    const table = workOverTimeTable(months);
    expect(table.columns.map((c) => c.header)).toEqual(["Month", "First day (UTC)", "Events", "Cases in progress", "Cases started", "Cases finished", "Cases open at the end"]);
    expect(tableTsv(table, "de-DE").split("\r\n").slice(1, 3)).toEqual(["Jan 2024\t2024-01-01 00:00:00\t1\t1\t1\t0\t1", "Feb 2024\t2024-02-01 00:00:00\t3\t2\t1\t2\t0"]);
    const back = await xlsxTable(await bytes(await xlsxBlob([table])));
    expect(back.csv.split("\n")[2]).toBe("Feb 2024,2024-02-01 00:00:00,3,2,1,2,0");
    expect(workOverTimeCsv(months).split("\n")[0]).toBe("month starting (UTC),events,cases in progress,cases started,cases finished,cases open at the end");
  });
});

describe("big workbooks say how far they are (round LM-C14)", () => {
  const traces: Trace[] = [];
  for (let c = 0; c < 4000; c++)
    traces.push({ case_id: `C${c}`, events: [0, 1, 2].map((e) => ({ activity: e, timestamp: `2024-03-0${e + 1}T09:0${e}:00+01:00`, resource: `R${c % 7}`, attributes: { note: `a & b <${c}>` } })) } as unknown as Trace);
  it("reports rows written of the log's events and still reads back", async () => {
    const seen: XlsxProgress[] = [];
    const sheet = logSheet(traces, ["Create", "Check", "Ship"]);
    expect(sheet.size).toBe(12_000);
    const blob = await xlsxBlob([sheet], { onProgress: (p) => seen.push(p) });
    expect(seen.at(-1)).toEqual({ rows: 12_000, total: 12_000 });
    const back = await xlsxTable(await bytes(blob));
    const lines = back.csv.trim().split("\n");
    expect(lines.length).toBe(12_001);
    expect(lines[1]).toBe("C0,Create,2024-03-01 09:00:00,R0,a & b <0>");
  });
  it("stops when asked", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(xlsxBlob([logSheet(traces, ["Create", "Check", "Ship"])], { signal: controller.signal })).rejects.toThrow();
  });
});

describe("the filters of the log before, offered on the next one (round LM-C14)", () => {
  const log = { activities: ["Create order", "Approve", "Ship"], resources: ["R1", "R2"], span: [Date.UTC(2025, 0, 2), Date.UTC(2026, 11, 31)] as const };
  it("says what the filters are and applies them as they were", () => {
    const offer = carriedFiltersOffer({ from: "orders_nov.csv", filters: { removeActivities: ["Approve"], caseDurationMin: 86400 } }, log);
    expect(offer.phrases).toEqual(["duration at least 1 day", "“Approve” dropped"]);
    expect(offer).toMatchObject({ missing: [], keepsNothing: false, withoutTimeFrame: null });
  });
  it("names activities and resources this log does not have, and a keep-only filter that would keep nothing", () => {
    const offer = carriedFiltersOffer({ from: "a.csv", filters: { removeActivities: ["Cancel"], keepResources: ["R9"], endActivities: ["Ship"] } }, log);
    expect(offer.missing).toEqual(["has no activity “Cancel”", "has no resource “R9”"]);
    expect(offer.keepsNothing).toBe(true);
  });
  it("offers the other filters alone when only the time frame misses the new log", () => {
    const filters = { timeFrom: "2023-07-01T00:00+02:00", timeTo: "2023-09-30T23:59:59+02:00", timeMode: "traces_intersecting" as const, removeActivities: ["Approve"] };
    const offer = carriedFiltersOffer({ from: "orders.csv", filters }, log);
    expect(offer.missing).toEqual(["has no events in that time frame (its events run from 2025-01-02 to 2026-12-31)"]);
    expect(offer.keepsNothing).toBe(true);
    expect(offer.withoutTimeFrame).toEqual({ removeActivities: ["Approve"] });
    const only = carriedFiltersOffer({ from: "orders.csv", filters: { timeFrom: filters.timeFrom, timeTo: filters.timeTo } }, log);
    expect(only.withoutTimeFrame).toBeNull();
    const inside = carriedFiltersOffer({ from: "orders.csv", filters: { timeFrom: "2025-03-01T00:00" } }, log);
    expect(inside).toMatchObject({ missing: [], keepsNothing: false });
  });
  it("does not check status-named steps against the activity names", () => {
    const offer = carriedFiltersOffer({ from: "a.csv", filters: { activityWithLifecycle: true, removeActivities: ["Approve+complete"] } }, log);
    expect(offer.missing).toEqual([]);
  });
});

describe("the resource network table reads as figures (round LM-C14)", () => {
  it("shows weights to four significant digits and exports them in full, strongest first", () => {
    expect(networkWeightText(0.1364972700545989)).toBe("0.1365");
    expect(networkWeightText(0.00125)).toBe("0.00125");
    expect(networkWeightText(180)).toBe("180");
    expect(networkWeightText(null)).toBe("NaN");
    const table = networkTable({ edges: [{ source: 0, target: 1, weight: 0.02 }, { source: 1, target: 0, weight: 0.1364972700545989 }] } as never, ["Resource01", "admin1"], "Handover of work");
    expect(table.name).toBe("Handover of work");
    expect([...table.rows]).toEqual([["admin1", "Resource01", 0.1364972700545989], ["Resource01", "admin1", 0.02]]);
  });
});
