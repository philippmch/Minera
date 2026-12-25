import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StepCounts } from "../src/components/PathWhy";
import { LOG_FILE_ACCEPT } from "../src/components/ui";
import { guessCsvRoles } from "../src/csv-column-guess";
import { flattenRecord, jsonArrayTable, jsonPickFile, jsonRecordsTable, jsonTableNote, jsonTableNoteText, keepJsonTableNote, nestedEventsKey } from "../src/json-table";
import { openableLogFile, shownLogName } from "../src/opened-log-file";
import { logEntries } from "../src/zip-archive";
import type { MineraExport, Trace } from "../src/types";

const json = (name: string, value: unknown) => new File([JSON.stringify(value)], name, { type: "application/json" });
const csvOf = async (file: File | null) => (await file!.text()).trimEnd().split("\n");

const EVENTS = [
  { case: "O1", activity: "Create", time: "2024-01-02T08:00:00Z", amount: 10 },
  { case: "O1", activity: "Ship", time: "2024-01-03T09:00:00Z", amount: 10, note: "fast, \"express\"" },
  { case: "O2", activity: "Create", time: "2024-01-04T08:00:00Z", amount: null },
];

describe("round LM-C28: event logs saved as JSON open as tables", () => {
  it("writes a list of records as the CSV it would be saved as, columns in the order they first appear", async () => {
    const table = await jsonRecordsTable(json("orders.json", EVENTS));
    expect(table!.name).toBe("orders.json.csv");
    expect(await csvOf(table)).toEqual([
      "case,activity,time,amount,note",
      "O1,Create,2024-01-02T08:00:00Z,10,",
      'O1,Ship,2024-01-03T09:00:00Z,10,"fast, ""express"""',
      "O2,Create,2024-01-04T08:00:00Z,,",
    ]);
    // A plain list needs no note.
    expect(jsonTableNote(table)).toBeUndefined();
    // openableLogFile takes the same route, so the CSV path (column guess, Unix times) reads it.
    expect((await openableLogFile(json("orders.json", EVENTS))).name).toBe("orders.json.csv");
  });

  it("reads JSON Lines piece by piece and names lines that are not records", async () => {
    const text = EVENTS.map((event) => JSON.stringify(event)).join("\n") + "\nnot json\n\n[1,2]\n";
    const table = await jsonRecordsTable(new File([text], "orders.jsonl"));
    expect(await csvOf(table)).toHaveLength(4);
    const note = jsonTableNote(table)!;
    expect(note.badLines).toEqual({ count: 2, first: 4 });
    expect(jsonTableNoteText(note)).toBe("2 lines that are not a JSON record were left out (the first is line 4).");
    // One record a line saved as .json opens the same way.
    expect(await csvOf(await jsonRecordsTable(new File([text.split("\n").slice(0, 3).join("\n")], "orders.json")))).toHaveLength(4);
    await expect(openableLogFile(new File(["1\n2\n"], "empty.ndjson"))).rejects.toThrow(/holds no JSON records/);
    // Gzipped, as BigQuery and log shippers write them.
    const gz = new File([await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer()], "orders.jsonl.gz");
    expect(await csvOf(await openableLogFile(gz))).toHaveLength(4);
  });

  it("finds the records under a key, says where, and opens another list on request", async () => {
    const source = json("export.json", { meta: { count: 3 }, data: EVENTS, users: [{ id: "u1" }, { id: "u2" }] });
    const table = await jsonRecordsTable(source);
    expect((await csvOf(table))[0]).toBe("case,activity,time,amount,note");
    const note = jsonTableNote(table)!;
    expect(note.path).toBe("data");
    expect(note.others).toEqual([{ path: "users", records: 2 }]);
    expect(jsonTableNoteText(note)).toBe("Opened the 3 records under “data” of export.json as the log's events. It also holds another list of records: “users” (2 records).");
    const users = await jsonRecordsTable(jsonPickFile(note.source, "users"));
    expect(await csvOf(users)).toEqual(["id", "u1", "u2"]);
    expect(jsonTableNote(users)!.others).toEqual([{ path: "data", records: 3 }]);
    // A rewritten copy of the table (times made readable) keeps the note.
    const copy = new File(["x"], "export.json.csv");
    keepJsonTableNote(table!, copy);
    expect(jsonTableNote(copy)).toBe(note);
  });

  it("opens pandas' other layouts and rows of values", async () => {
    const columns = { case_id: { 0: 3, 1: 3 }, activity: { 0: "register", 1: "decide" }, timestamp: { 0: 1293715920000, 1: 1293717960000 } };
    expect(await csvOf(await jsonRecordsTable(json("c.json", columns)))).toEqual(["case_id,activity,timestamp", "3,register,1293715920000", "3,decide,1293717960000"]);
    const split = { columns: ["case_id", "activity"], index: [0, 1], data: [[3, "register"], [3, "decide"]] };
    const table = await jsonRecordsTable(json("s.json", split));
    expect(await csvOf(table)).toEqual(["case_id,activity", "3,register", "3,decide"]);
    expect(jsonTableNoteText(jsonTableNote(table)!)).toBe("Opened s.json (pandas' “split” layout) as a table of 2 rows.");
    const index = { 0: { case_id: 3, activity: "register" }, 1: { case_id: 3, activity: "decide" } };
    expect(await csvOf(await jsonRecordsTable(json("i.json", index)))).toEqual(["case_id,activity", "3,register", "3,decide"]);
    // A header row of names, or numbered columns when the first row holds values.
    expect(await csvOf(await jsonRecordsTable(json("h.json", [["case", "activity"], ["O1", "Create"]])))).toEqual(["case,activity", "O1,Create"]);
    const values = await jsonRecordsTable(json("v.json", [[3, "register", 1293715920000], [3, "decide", 1293717960000]]));
    expect(await csvOf(values)).toEqual(["Column 1,Column 2,Column 3", "3,register,1293715920000", "3,decide,1293717960000"]);
    expect(jsonTableNoteText(jsonTableNote(values)!)).toContain("rows of values without column names");
    // Numbered columns take Unix times without a time-like name.
    const rows = [["3", "register", "1293715920000"], ["3", "decide", "1293717960000"], ["4", "register", "1293718000000"]];
    expect(guessCsvRoles(["Column 1", "Column 2", "Column 3"], rows).timestampColumn).toBe("Column 3");
    expect(guessCsvRoles(["order", "step", "number"], rows).timestampColumn).toBeUndefined();
  });

  it("unwraps MongoDB's extended JSON and Elasticsearch hits, and flattens nested records", async () => {
    expect(Object.fromEntries(flattenRecord({ _id: { $oid: "5f01" }, at: { $date: { $numberLong: "1704182400000" } }, n: { $numberLong: "12" }, user: { name: "Ann", team: { id: 4, tags: ["a", "b"] } }, list: [{ x: 1 }], empty: {} })))
      .toEqual({ "_id": "5f01", at: "2024-01-02T08:00:00.000Z", n: "12", "user.name": "Ann", "user.team.id": "4", "user.team.tags": "[a, b]", list: "[{\"x\":1}]", empty: "{}" });
    const hits = { took: 2, hits: { total: { value: 2 }, hits: EVENTS.slice(0, 2).map((event, id) => ({ _index: "log", _id: String(id), _source: event })) } };
    const table = await jsonRecordsTable(json("es.json", hits));
    expect((await csvOf(table))[0]).toBe("case,activity,time,amount,note");
    expect(jsonTableNote(table)!.path).toBe("hits.hits");
  });

  it("opens a case's nested events as one row an event with the case's fields", async () => {
    const cases = [
      { id: "C1", customer: "Ann", events: [{ id: "e1", name: "Create", time: "2024-01-02T08:00:00Z" }, { id: "e2", name: "Ship", time: "2024-01-03T08:00:00Z" }] },
      { id: "C2", customer: "Bo", events: [{ id: "e3", name: "Create", time: "2024-01-04T08:00:00Z" }] },
    ];
    const table = await jsonRecordsTable(json("cases.json", { cases }));
    expect(await csvOf(table)).toEqual(["case:id,customer,id,name,time", "C1,Ann,e1,Create,2024-01-02T08:00:00Z", "C1,Ann,e2,Ship,2024-01-03T08:00:00Z", "C2,Bo,e3,Create,2024-01-04T08:00:00Z"]);
    expect(jsonTableNoteText(jsonTableNote(table)!)).toBe("Opened the 3 events nested under “events” in the 2 records under “cases” of cases.json, each event with its record's fields.");
    // An event's links to objects (no times) stay a column: events are not split into their links.
    expect(nestedEventsKey([{ activity: "A", time: "2024-01-01", relationships: [{ objectId: "o1" }, { objectId: "o2" }] }])).toBeNull();
  });

  it("reads a large array of records element by element", async () => {
    const text = `[\n${EVENTS.map((event) => JSON.stringify(event)).join(",\n")}\n]`;
    // Small pieces, so elements and strings ("fast, \"express\"") are cut across reads.
    const pieces = text.match(/[\s\S]{1,7}/g)!;
    const table = await jsonArrayTable(new File(pieces, "big.json"));
    expect(await csvOf(table)).toEqual(await csvOf(await jsonRecordsTable(json("orders.json", EVENTS))));
  });

  it("leaves Minera analyses, OCEL documents and native tables to their own paths, and says when a file is not JSON", async () => {
    expect(await jsonRecordsTable(json("ocel.json", { "ocel:global-event": {}, "ocel:events": {}, "ocel:objects": {} }))).toBeNull();
    expect(await jsonRecordsTable(json("ocel2.json", { objectTypes: [], eventTypes: [], objects: [], events: [{ id: "e1", time: "2024-01-01" }] }))).toBeNull();
    expect(await jsonRecordsTable(json("table.json", { columns: ["a"], rows: [["1"]] }))).toBeNull();
    expect(await jsonRecordsTable(json("analysis.json", { activities: [{ name: "A" }], edges: [], variants: [], trace_count: 1, event_count: 1 }))).toBeNull();
    const ocel = json("ocel2.json", { objectTypes: [], eventTypes: [], objects: [], events: [] });
    expect(await openableLogFile(ocel)).toBe(ocel);
    await expect(jsonRecordsTable(new File(["[{\"a\": 1,}]"], "broken.json"))).rejects.toThrow(/broken\.json is not valid JSON/);
    // Round LM-C170: one that stops before its end says so.
    await expect(jsonRecordsTable(new File(["[{\"a\": 1},"], "broken.json"))).rejects.toThrow(/this file ends in the middle/);
  });

  it("accepts .jsonl and .ndjson in the picker and in archives, and shows the name as picked", () => {
    expect(LOG_FILE_ACCEPT).toContain(".jsonl");
    expect(LOG_FILE_ACCEPT).toContain(".ndjson");
    expect(logEntries([{ path: "x/events.jsonl", name: "events.jsonl", size: 10 }, { path: "readme.txt", name: "readme.txt", size: 50 }]).map((entry) => entry.name)).toEqual(["events.jsonl"]);
    expect(shownLogName("orders.json.csv")).toBe("orders.json");
    expect(shownLogName("receipt.parquet.csv")).toBe("receipt.parquet");
    expect(shownLogName("orders.csv")).toBe("orders.csv");
  });
});

describe("round LM-C28: a step's repeats on a log with start and complete events", () => {
  const HOUR = 3_600_000;
  const iso = (ms: number) => new Date(ms).toISOString().replace("Z", "+00:00");
  // 10 repairs: each step recorded as start + complete; every third case repairs twice.
  const traces = Array.from({ length: 10 }, (_, index) => {
    const events: Array<Record<string, unknown>> = [];
    let at = Date.UTC(2024, 0, 1) + index * 10 * HOUR;
    const step = (activity: number) => {
      events.push({ activity, timestamp: iso(at), lifecycle: "start" });
      events.push({ activity, timestamp: iso(at + HOUR / 2), lifecycle: "complete" });
      at += HOUR;
    };
    step(0); step(1); if (index % 3 === 0) step(1); step(2);
    return { case_id: `c${index}`, events } as unknown as Trace;
  });
  const data = { dataset: "repair.xes", activities: ["Register", "Repair", "Close"].map((name) => ({ name, count: 1, start_count: 0, end_count: 0 })), traces } as unknown as MineraExport;

  it("counts steps, not their start and complete events", () => {
    const happens = renderToStaticMarkup(createElement("dl", null, createElement(StepCounts, { cases: { data }, step: "Repair", events: 28, part: "happens" })));
    expect(happens).toContain("<dd title=\"Each time is recorded as a start and an end event\">14 times (28 events with their starts)</dd>");
    const repeats = renderToStaticMarkup(createElement("dl", null, createElement(StepCounts, { cases: { data }, step: "Repair", events: 28, reworkCases: 10, part: "repeats" })));
    expect(repeats).toBe("<dl><dt>Repeats</dt><dd>in 4 cases</dd></dl>");
    // A step done once in every case does not repeat.
    expect(renderToStaticMarkup(createElement(StepCounts, { cases: { data }, step: "Close", events: 20, reworkCases: 10, part: "repeats" }))).toBe("");
  });
});
