// Round PL: a process cube of a log with many cases: its table is asked for whole, the columns of a CSV that say what
// kind of case each is are offered, and only the columns a cube is made of are sent.
import { afterEach, describe, expect, it, vi } from "vitest";
import { organizationalErrorText } from "../src/components/OrganizationalWorkspace";
import { cubeTableFile, cubeTableFromOpenLog, cubeTableFromRows } from "../src/process-cube-log";
import { cubeColumnsAsked, defaultCubeForm, requestCubeOfTable } from "../src/process-cube-workspace";
import type { LogQuerySchema } from "../src/log-query";
import type { MineraExport } from "../src/types";

afterEach(() => vi.unstubAllGlobals());

const CASES = 60;
const plan = (index: number) => ["Basic", "Pro", "Team"][index % 3];
/** Subscriptions: a plan each, a note of its own for each row, and a country some cases lack. */
const data = {
  dataset: "invoices.csv", trace_count: CASES, event_count: 2 * CASES, activities: [{ name: "Create" }, { name: "Pay" }],
  traces: Array.from({ length: CASES }, (_, index) => ({
    case_id: `in_${index}`,
    events: [0, 1].map((activity) => ({
      activity, timestamp: new Date(Date.UTC(2025, 0, 1 + index, 8 + activity)).toISOString(),
      attributes: { plan: plan(index), note: `note ${index} ${activity}`, country: index % 5 ? ["FR", "DE"][index % 2] : null, attempts: `${1 + index % 4}` },
    })),
  })),
} as unknown as MineraExport;
const schema = {
  family: "LOG_QUERY_SCHEMA", source_id: "7", event_count: 2 * CASES, case_count: CASES, table_name: "dataframe", event_index_column: "__minera_event_index",
  columns: ["invoice", "type", "created", "plan", "note", "country", "attempts"], roles: { case: "invoice", activity: "type", timestamp: "created", resource: null },
} as unknown as LogQuerySchema;
/** The query's rows, in another order than the page's cases. */
const rows = Array.from({ length: CASES }, (_, index) => [`in_${CASES - 1 - index}`, 2, 0.5]);
const answers = (told: { url: string; body: unknown }[], result: unknown = null) => vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
  told.push({ url: String(url), body: init?.body });
  return new Response(JSON.stringify(result ?? {
    family: "LOG_QUERY", engine: "sqlite", source_id: "7", sql: "SELECT", event_index_column: "__minera_event_index", output_truncated: false, can_filter: false,
    columns: ["case_id", "Events", "Duration (days)"], rows, selected_event_indices: [],
  }), { headers: { "Content-Type": "application/json" } });
}));

describe("the open log's cases as a cube table", () => {
  it("asks for an answer of any size", async () => {
    const told: { url: string; body: unknown }[] = [];
    answers(told);
    await cubeTableFromOpenLog(schema);
    expect(told).toHaveLength(1);
    expect(new URL(told[0].url, "http://localhost").searchParams.get("large")).toBe("true");
  });
  it("offers the columns that say what kind of case each is, by the case's id", async () => {
    answers([]);
    const { table, dimensions, numeric } = await cubeTableFromOpenLog(schema, undefined, data);
    expect(dimensions).toEqual(["Events", "Duration (days)", "plan", "attempts", "country"]);
    expect(numeric).toEqual(["Events", "Duration (days)", "attempts"]);
    const at = table.case_ids.indexOf("in_10");
    expect(table.categorical_columns!.plan[at]).toBe(plan(10));
    expect(table.categorical_columns!.country[at]).toBe("(missing)");
    expect(table.columns.attempts[at]).toBe(3);
  });
  it("keeps to the log's own figures where the page has other cases", async () => {
    answers([]);
    const other = { ...data, traces: data.traces!.slice(1) } as MineraExport;
    expect((await cubeTableFromOpenLog(schema, undefined, other)).dimensions).toEqual(["Events", "Duration (days)"]);
    const renamed = { ...data, traces: data.traces!.map((trace, index) => index ? trace : { ...trace, case_id: "x" }) } as MineraExport;
    expect((await cubeTableFromOpenLog(schema, undefined, renamed)).dimensions).toEqual(["Events", "Duration (days)"]);
  });
});

describe("the table of a cube", () => {
  const { table } = cubeTableFromRows(["id", "days", "cost", 'a "b"', "plan"], [["k1", "1.5", 3, "x", "Pro"], ["k2", 2, 4, "y", "Basic"]], "id");
  const form = () => { const made = defaultCubeForm(); made.x.name = "plan"; made.y.name = 'a "b"'; made.value = "days"; return made; };
  it("is written a column at a time, as JSON has it", async () => {
    expect(JSON.parse(await (await cubeTableFile(table, "t.json")).text())).toEqual(table);
    expect(JSON.parse(await (await cubeTableFile({ case_ids: [], columns: {} }, "t.json")).text())).toEqual({ case_ids: [], columns: {}, categorical_columns: {} });
  });
  it("is sent with the columns a cube is made of alone", async () => {
    const told: { url: string; body: unknown }[] = [], bin = { label: "Pro", numeric: false, lower: 0, upper: 0 };
    answers(told, { family: "PROCESS_CUBE", x_dimension: "plan", y_dimension: 'a "b"', aggregation: "mean", x_bins: [bin], y_bins: [{ ...bin, label: "x" }], x_edges: [], y_edges: [], cells: [[1.5]], case_ids: [[["k1"]]] });
    const run = await requestCubeOfTable(table, "t.json", form());
    const sent = JSON.parse(new TextDecoder().decode(told[0].body as ArrayBuffer));
    expect(sent).toEqual({ case_ids: ["k1", "k2"], columns: { days: [1.5, 2] }, categorical_columns: { 'a "b"': ["x", "y"], plan: ["Pro", "Basic"] } });
    expect(run.input).toEqual(sent);
    expect(JSON.parse(run.report_json).input).toEqual(sent);
  });
  it("is sent whole where a dimension is a group of columns", () => {
    expect(cubeColumnsAsked(table, { x_col: "pl", y_col: "cost", agg_col: "days" })).toBe(table);
    expect(Object.keys(cubeColumnsAsked(table, { x_cols: ["cost", "plan"], y_col: "cost", agg_col: "days" }).columns)).toEqual(["days", "cost"]);
  });
});

describe("a field the log lacks", () => {
  it("is named in words, however the tool says it", () => {
    const words = "This log has no “resource” field. Name the field to use in the form above, if one says who did the work.";
    for (const message of ["KeyError: 'resource'", `resource profiles: KeyError: "['resource'] not in index"`, `network analysis: KeyError: "['resource', 'x'] not in index"`,
      `network analysis: KeyError: "None of [Index(['resource'], dtype='str')] are in the [columns]"`]) expect(organizationalErrorText(message)).toBe(words);
    expect(organizationalErrorText("resource profiles: KeyError: 'cost centre'")).toBe("This log has no “cost centre” field. Name the field to use in the form above.");
    expect(organizationalErrorText("something else")).toBe("something else");
  });
});
