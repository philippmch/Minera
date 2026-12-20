import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parquetCsv } from "../src/parquet-table";
import { Kpis, kpiBaseline } from "../src/components/Kpis";
import type { MineraExport, Trace } from "../src/types";
import { periodLabel, periodStart, workOverTime, workPeriod } from "../src/work-over-time";
import { workOverTimeCsv } from "../src/components/WorkOverTime";
import { Batches, batchSpan } from "../src/components/Batches";
import { filterFormSeed } from "../src/filter-form-seed";
import { mineFormEntries } from "../src/api";

// Node modules typed locally: the frontend build carries no Node declarations.
const nodeModule = (name: string): Promise<unknown> => import(/* @vite-ignore */ name);
const { readFileSync } = await nodeModule("node:fs") as { readFileSync(path: string): Uint8Array };
const { join } = await nodeModule("node:path") as { join(...parts: string[]): string };
const { fileURLToPath } = await nodeModule("node:url") as { fileURLToPath(url: URL | string): string };
const fixtures = join(fileURLToPath(new URL(".", import.meta.url)), "fixtures/parquet");
const fixture = (name: string): ArrayBuffer => {
  const bytes = readFileSync(join(fixtures, name));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
};

describe("Parquet nested columns (round LM-C2)", () => {
  // pyarrow (data pages v1 and v2) and Polars: a list of strings with an
  // empty list, a null list and a null element, a list of ints, a struct with
  // a null struct and a null field, and (pyarrow only) a map.
  const expected = [
    "case,act,ts,items,nums,addr.city,addr.zip",
    "c1,a,2024-01-01 00:00:00,\"[x, y]\",\"[1, 2]\",Berlin,10115",
    "c1,b,2024-01-02 00:00:00,[],[3],,",
    "c2,a,2024-01-03 00:00:00,,[],,1",
    "c3,c,2024-01-04 00:00:00,\"[z, null]\",,Köln,50667",
  ].join("\n") + "\n";

  it("writes lists as bracketed text and a record's fields as their own columns", async () => {
    for (const name of ["nested-snappy-v1.parquet", "nested-zstd-v2.parquet", "nested-polars.parquet"]) {
      const result = await parquetCsv(fixture(name));
      // Round LM-C4 reads the map the pyarrow files have as a last column ("m").
      const text = name !== "nested-polars.parquet" ? result.parts.join("").replace(/,[^,\n]*\n/g, "\n") : result.parts.join("");
      expect(text, name).toBe(expected);
      expect(result.rows).toBe(4);
    }
  });

  it("leaves nothing out (maps open since round LM-C4)", async () => {
    expect((await parquetCsv(fixture("nested-snappy-v1.parquet"))).skipped).toEqual([]);
    expect((await parquetCsv(fixture("nested-polars.parquet"))).skipped).toEqual([]);
  });
});

describe("overview of a filtered log (round LM-C2)", () => {
  const log = (cases: number, events: number, median: number) => ({
    dataset: "x.csv", trace_count: cases, event_count: events,
    activities: [{name: "a"}, {name: "b"}, {name: "c"}].slice(0, cases > 10 ? 3 : 2),
    edges: [{}, {}], variants: Array.from({length: cases > 10 ? 7 : 3}, () => ({})),
    performance: { timed_traces: cases, case_duration: { count: cases, total: cases * median, mean: median, median, min: 60, max: 9 * 86400 }, edges: [] },
  }) as unknown as MineraExport;
  const full = log(1434, 8577, 9.5 * 86400);
  const filtered = log(10, 40, 2 * 86400);

  it("reads each figure against the unfiltered log", () => {
    const html = renderToStaticMarkup(createElement(Kpis, { data: filtered, baseline: kpiBaseline(full) }));
    expect(html).toContain("of 1,434");
    expect(html).toContain("of 8,577");
    expect(html).toContain("of 7");
    expect(html).toContain("unfiltered 9.5d");
    expect(html).toContain("10 of the unfiltered log&#x27;s 1,434 cases (&lt;1%)");
    expect(html).toContain("2 of the unfiltered log&#x27;s 3 activities (67%)");
    // An unchanged figure (transitions) says nothing extra.
    expect(html.match(/kpi-compare/g)).toHaveLength(5);
  });

  it("shows plain figures for the unfiltered log", () => {
    const html = renderToStaticMarkup(createElement(Kpis, { data: full }));
    expect(html).not.toContain("kpi-compare");
    expect(renderToStaticMarkup(createElement(Kpis, { data: full, baseline: kpiBaseline(full) }))).not.toContain("kpi-compare");
  });

  it("never rounds a part to the whole", () => {
    const html = renderToStaticMarkup(createElement(Kpis, { data: log(1433, 8570, 60), baseline: kpiBaseline(full) }));
    expect(html).toContain("1,433 of the unfiltered log&#x27;s 1,434 cases (&gt;99%)");
  });
});

describe("work over time (round LM-C2)", () => {
  const trace = (id: string, times: string[]) => ({ case_id: id, events: times.map((timestamp) => ({ activity: 0, timestamp })) }) as unknown as Trace;
  it("counts events per period and the cases in progress in each", () => {
    const work = workOverTime([
      trace("a", ["2024-01-01T10:00:00Z", "2024-01-03T10:00:00Z"]),
      trace("b", ["2024-01-02T09:00:00Z", "2024-01-02T12:00:00Z", "not a date"]),
      trace("c", ["2024-01-05T23:59:59Z"]),
      trace("d", []),
    ])!;
    expect(work.period).toBe("day");
    expect(work.cases).toBe(3);
    expect(work.buckets.map((b) => [new Date(b.start).toISOString().slice(0, 10), b.events, b.open, b.started])).toEqual([
      ["2024-01-01", 1, 1, 1], ["2024-01-02", 2, 2, 1], ["2024-01-03", 1, 1, 0], ["2024-01-04", 0, 0, 0], ["2024-01-05", 1, 1, 1],
    ]);
    expect(work.busiest).toBe(1);
    expect(work.mostOpen).toBe(1);
    expect(workOverTimeCsv(work).split("\n")[0]).toBe("day starting (UTC),events,cases in progress,cases started,cases finished,cases open at the end");
  });
  it("picks weeks (from Monday) and months for longer logs", () => {
    expect(workPeriod(30 * 86_400_000)).toBe("day");
    expect(workPeriod(300 * 86_400_000)).toBe("week");
    expect(workPeriod(1000 * 86_400_000)).toBe("month");
    // Sunday 2024-01-07 belongs to the week of Monday 1 January.
    expect(new Date(periodStart(Date.parse("2024-01-07T23:00:00Z"), "week")).toISOString()).toBe("2024-01-01T00:00:00.000Z");
    expect(periodLabel(Date.parse("2024-09-01T00:00:00Z"), "month")).toBe("Sep 2024");
    expect(periodLabel(Date.parse("2024-09-02T00:00:00Z"), "week")).toBe("week of 2 Sep 2024");
    const work = workOverTime([trace("a", ["2020-01-31T00:00:00Z", "2022-03-01T00:00:00Z"])])!;
    expect(work.period).toBe("month");
    expect(work.buckets).toHaveLength(27);
    expect(work.buckets.every((b) => b.open === 1)).toBe(true);
  });
  it("has nothing to show without dates", () => {
    expect(workOverTime([trace("a", ["x"])])).toBeNull();
  });
});

describe("batches on the Timeline (round LM-C2)", () => {
  const data = { dataset: "x", trace_count: 3, event_count: 9, activities: [{ name: "Send" }, { name: "Check" }], edges: [], variants: [] } as unknown as MineraExport;
  const batch = (start: number, complete: number, cases: string[]) => ({ type: "concurrent" as const, start, complete,
    events: cases.map((case_id, i) => ({ start: start + i, complete: start + i, case_id, trace_index: i, event_index: 0 })) });
  it("offers to look for batches instead of pointing at a setting", () => {
    const html = renderToStaticMarkup(createElement(Batches, { data, onFind: () => undefined }));
    expect(html).toContain("Find batches");
    expect(html).not.toContain("Enable batch discovery");
  });
  it("says how much work runs in batches, biggest pair first, in UTC", () => {
    const found = { ...data, batch_discovery: { groups: [
      { activity: 1, resource: "Ann", batch_count: 1, event_count: 2, batches: [batch(1_700_000_000, 1_700_000_300, ["a", "b"])] },
      { activity: 0, resource: "Bob", batch_count: 2, event_count: 5, batches: [batch(1_700_000_000, 1_700_000_600, ["a", "b", "c"]), batch(1_700_100_000, 1_700_200_000, ["d", "d"])] },
    ] } } as unknown as MineraExport;
    const html = renderToStaticMarkup(createElement(Batches, { data: found }));
    expect(html).toContain("3 batches of 7 events in 2 step-and-person pairs");
    expect(html).toContain("Most batched: <strong>Send</strong> by Bob (5 events)");
    expect(html.indexOf("Send")).toBeLessThan(html.indexOf("Check"));
    expect(html).toContain("2023-11-14 22:13:20 – 22:23:20 UTC");
    expect(html).toContain("2 events of 1 case");
  });
  it("writes a span once per day", () => {
    expect(batchSpan(1_700_000_000, 1_700_000_000)).toBe("2023-11-14 22:13:20 UTC");
    expect(batchSpan(1_700_000_000, 1_700_100_000)).toBe("2023-11-14 22:13:20 – 2023-11-16 02:00:00 UTC");
  });
  it("keeps the time-ordered setting in the Filters form", () => {
    const { seed, carried } = filterFormSeed({ batches: true, batchTimeOrder: true });
    expect(seed.batches).toBe(true);
    expect(seed.batchTimeOrder).toBe(true);
    expect(carried).toEqual({});
    expect(new Map(mineFormEntries({ batches: true, batchTimeOrder: true })).get("batch_time_order")).toBe("true");
  });
});
