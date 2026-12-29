// Round PR: a process cube of the open log is read off the page's cases, not asked for with a query on a database made of the log.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cubeTableFromOpenLog, cubeTableFromRows, cubeTableOfCases } from "../src/process-cube-log";
import type { LogQuerySchema } from "../src/log-query";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

afterEach(() => vi.unstubAllGlobals());

const event = (activity: number, timestamp: string, resource?: string, attributes: Record<string, string | null> = {}) => ({ activity, timestamp, ...(resource === undefined ? {} : { resource }), attributes });
const names = ["Order", "Ship", "Pay"];
const traces = [
  { case_id: "b", attributes: { region: "North", vip: "true" }, events: [event(0, "2025-03-31T23:30:00+02:00", "Ann", { price: "10.50" }), event(1, "2025-04-02T23:30:00+02:00", "Bob", { price: "10.50" }), event(1, "2025-04-01T10:00:00+02:00", "Ann", { price: "10.50" })] },
  { case_id: "a", attributes: { region: "South", vip: "false" }, events: [event(0, "2025-04-06T08:15:00+02:00", "", { price: "21.25" })] },
  { case_id: "c", attributes: { region: "North", vip: "true" }, events: [event(0, "2025-04-07T09:00:00+02:00", "Cy", { price: "3.75" }), event(2, "2025-04-07T21:00:00+02:00", "Cy", { price: "3.75" })] },
] as unknown as Trace[];
const table = (own: readonly Trace[], columns: readonly string[] = ["region", "vip"]) => wholly(cubeTableOfCases(own, names, columns));

describe("the cube's table read off the page's cases", () => {
  it("has the figures of every case, in the order of their ids, on the log's own clock", () => {
    const build = table(traces)!;
    expect(build.table.case_ids).toEqual(["a", "b", "c"]);
    expect(build.table.columns).toMatchObject({ Events: [1, 3, 2], "Distinct activities": [1, 2, 2], "Duration (days)": [0, 2, 0.5], "Start hour": [8, 23, 9], "Resources involved": [0, 2, 1] });
    expect(build.table.categorical_columns).toMatchObject({ "Start month": ["2025-04", "2025-03", "2025-04"], "Start weekday": ["0 Sun", "1 Mon", "1 Mon"], region: ["South", "North", "North"] });
  });
  it("offers what a case costs as a value", () => {
    const build = table(traces)!;
    expect(build.numeric).toContain("price");
    expect(build.table.columns.price).toEqual([21.25, 10.5, 3.75]);
  });
  it("offers yes and no as a kind of case and as a share", () => {
    const build = table(traces)!;
    expect(build.table.categorical_columns!.vip).toEqual(["false", "true", "true"]);
    expect(build.table.columns["vip (share)"]).toEqual([0, 1, 1]);
    expect(build.numeric).toContain("vip (share)");
    expect(build.dimensions).not.toContain("vip (share)");
    expect(cubeTableFromRows(["id", "ok"], [["1", "true"], ["2", "maybe"]], "id").numeric).toEqual([]);
  });
  it("has no duration of cases without a time, and is none where two cases share an id", () => {
    const untimed = [...traces, { case_id: "d", events: [event(0, "")] }] as unknown as Trace[];
    const build = table(untimed)!;
    expect(build.numeric).not.toContain("Duration (days)");
    expect(build.table.categorical_columns!["Start month"]).toEqual(["2025-04", "2025-03", "2025-04", "(missing)"]);
    expect(table([...traces, traces[0]])).toBeNull();
  });
});

describe("the cube of the open log", () => {
  const data = { source_id: "7", trace_count: 3, event_count: 6, activities: names.map((name) => ({ name })), traces } as unknown as MineraExport;
  const schema = { family: "LOG_QUERY_SCHEMA", source_id: "7", event_count: 6, case_count: 3, table_name: "dataframe", event_index_column: "i", columns: ["concept:name", "time:timestamp", "case:concept:name", "case:region", "case:vip"], roles: null } as unknown as LogQuerySchema;
  const asked = () => { const fetch = vi.fn(async () => new Response(JSON.stringify({ family: "LOG_QUERY", engine: "sqlite", source_id: "7", sql: "SELECT", event_index_column: "i", output_truncated: false, can_filter: false, columns: ["case_id", "Events"], rows: [["x", 6]], selected_event_indices: [] }), { headers: { "Content-Type": "application/json" } })); vi.stubGlobal("fetch", fetch); return fetch; };
  it("asks the server for nothing where the page has all cases", async () => {
    const fetch = asked(), build = await cubeTableFromOpenLog(schema, undefined, data);
    expect(fetch).not.toHaveBeenCalled();
    expect(build.dimensions).toEqual(expect.arrayContaining(["region", "vip", "Start month"]));
  });
  it("asks where the page has another log, or not all of this one", async () => {
    for (const other of [{ ...schema, source_id: "7", event_count: 7 }, { ...schema, case_count: 4 }]) {
      const fetch = asked();
      expect((await cubeTableFromOpenLog(other as LogQuerySchema, undefined, data)).table.case_ids).toEqual(["x"]);
      expect(fetch).toHaveBeenCalledTimes(1);
    }
    const fetch = asked();
    await cubeTableFromOpenLog(schema, undefined, { ...data, source_id: "8" } as MineraExport);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
