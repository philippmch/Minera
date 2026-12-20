import { describe, expect, it } from "vitest";
import type { Trace } from "../src/types";
import { addedColumnBytes, addedColumnsFit, addedTablesOf } from "../src/added-columns";
import { dateColumnKind, dueDateTable, startDateRows } from "../src/attribute-breakdown";
import { combinedLogFile, combinedLogOf, combinedNotice, eventsOnlyFile, standInFiles, withAddedColumns } from "../src/combined-log";
import { LOOKUP_LIMIT, fieldsAt, readTable, rowCount } from "../src/lookup-join";
import { csvHeaderNames } from "../src/app-logic";

const csv = (name: string, lines: string[]) => new File([lines.join("\n") + "\n"], name, { type: "text/csv" });
const lines = async (file: File) => (await file.text()).trimEnd().split("\n");

const EVENTS = csv("events.csv", [
  "order_id,activity,timestamp,user",
  "1001,Create order,2024-01-02 08:00:00,ann",
  "1001,Ship,2024-01-03 09:00:00,bob",
  "1002,Create order,2024-01-04 08:00:00,ann",
  "1003,Create order,2024-01-05 08:00:00,cid",
]);
const ORDERS = csv("orders.csv", [
  "order_id,customer_id,amount,currency,channel",
  "1001,C1,120.50,EUR,Web",
  "1002,C2,80,EUR,\"Shop, Berlin\"",
  "1003,C1,15,EUR,Web",
]);
const CUSTOMERS = csv("customers.csv", [
  "id,name,segment",
  "C1,Acme,Enterprise",
  "C2,Bolt,SMB",
]);

describe("round LM-C30: the columns a joined log adds, chosen", () => {
  it("opens the event table without the added columns, its parts as one log", async () => {
    const joined = await combinedLogFile([CUSTOMERS, EVENTS, ORDERS]);
    const log = combinedLogOf(joined)!;
    expect(eventsOnlyFile(log)).toBe(EVENTS);
    const parts = [csv("events_1.csv", ["order_id,activity,timestamp", "1001,Create order,2024-01-02 08:00:00"]), csv("events_2.csv", ["order_id,activity,timestamp", "1002,Create order,2024-01-04 08:00:00"])];
    const fromParts = combinedLogOf(await combinedLogFile([...parts, ORDERS]))!;
    const alone = eventsOnlyFile(fromParts)!;
    expect(standInFiles(alone)).toEqual(parts);
    expect(await lines(await combinedLogFile(standInFiles(alone)!))).toEqual(["order_id,activity,timestamp", "1001,Create order,2024-01-02 08:00:00", "1002,Create order,2024-01-04 08:00:00"]);
  });

  it("joins again with only the chosen columns; a column left out still adds the table joined through it", async () => {
    const log = combinedLogOf(await combinedLogFile([CUSTOMERS, EVENTS, ORDERS]))!;
    const tables = addedTablesOf(log.lookups);
    expect(tables.map((table) => [table.name, table.choices.map((choice) => choice.name)])).toEqual([
      ["orders.csv", ["customer_id", "amount", "currency", "channel"]],
      ["customers.csv", ["name", "segment"]],
    ]);
    // "currency" is EUR on every event.
    expect(tables[0].choices.find((choice) => choice.name === "currency")!.single).toBe("EUR");
    const again = withAddedColumns(log, ["amount", "segment"])!;
    const file = await combinedLogFile(standInFiles(again)!);
    expect(await lines(file)).toEqual([
      "order_id,activity,timestamp,user,amount,segment",
      "1001,Create order,2024-01-02 08:00:00,ann,120.50,Enterprise",
      "1001,Ship,2024-01-03 09:00:00,bob,120.50,Enterprise",
      "1002,Create order,2024-01-04 08:00:00,ann,80,SMB",
      "1003,Create order,2024-01-05 08:00:00,cid,15,Enterprise",
    ]);
    const note = combinedNotice(combinedLogOf(file)!);
    expect(note).toContain("orders.csv (“amount”; 3 of its columns left out) by “order_id”");
    expect(note).toContain("customers.csv (“segment”; one of its columns left out) by “customer_id” from orders.csv");
    // The choice is offered again with every column.
    expect(addedTablesOf(combinedLogOf(file)!.lookups)[0].choices).toHaveLength(4);
  });

  it("starts the choice after a refusal with the columns that fit, leaving out one-value columns", () => {
    const tables = [{ name: "orders.csv", column: "order_id", columns: ["a", "b", "c", "d"], choices: [{ name: "a", chars: 6 }, { name: "b", chars: 3, single: "EUR" }, { name: "c", chars: 148 }, { name: "d", chars: 8 }] }];
    const events = 1_000_000;
    const all = tables[0].choices.reduce((sum, choice) => sum + addedColumnBytes(choice.chars, events), 0);
    expect(addedColumnBytes(148, events)).toBe(events * (640 + 600));
    const base = 4_500 * events;
    const fit = addedColumnsFit(tables, { events, bytes: base + all, budgetBytes: Math.ceil((base + 2 * 640 * events) / 0.95) + 100, limit: "mine_memory_budget" })!;
    expect(fit.base).toBe(base);
    // a and d fit (640 B an event each); b is one value, c too long for what is left.
    expect([...fit.initial]).toEqual(["a", "d"]);
    expect(addedColumnsFit(tables, { events, maxEvents: 10, limit: "max_mine_events" })).toBeNull();
  });
});

describe("round LM-C30: a table that describes the events over 64 MB", () => {
  it("reads a record's fields as the header reader does", () => {
    const record = 'a,"b, ""c""",,d "e",last';
    expect(fieldsAt(record, ",", [0, 1, 2, 3, 4])).toEqual(csvHeaderNames(record, ","));
    expect(fieldsAt(record, ",", [1, 4])).toEqual(['b, "c"', "last"]);
    expect(fieldsAt("x;y", ";", [5])).toEqual([""]);
  });

  it("joins a large order table record by record, its customers column not taken for the events' case column", async () => {
    const pad = "x".repeat(200);
    const rows = 330_000;
    const body: string[] = ["order_id,customer_id,amount,note"];
    for (let index = 0; index < rows; index += 1) body.push(`${4_500_000 + index},CU${index % 997},${index % 500}.5,${pad}`);
    const orders = new File([body.join("\n"), "\n"], "orders.csv", { type: "text/csv" });
    expect(orders.size).toBeGreaterThan(LOOKUP_LIMIT);
    const events = csv("events.csv", [
      "order_id,activity,timestamp",
      "4500007,Create order,2024-01-02 08:00:00",
      "4500007,Ship,2024-01-03 08:00:00",
      "4329999,Create order,2024-01-04 08:00:00",
      "4500011,Create order,2024-01-05 08:00:00",
    ]);
    const table = await readTable("orders.csv", orders);
    expect(typeof table).toBe("object");
    if (typeof table === "string") return;
    expect(table.rows).toHaveLength(0);
    expect(rowCount(table)).toBe(rows);
    expect(table.records!.keys.map((key) => table.names[key.index])).toEqual(["order_id"]);
    const file = await combinedLogFile([orders, events]);
    expect(file.name).toBe("events.csv");
    expect((await lines(file)).map((line) => line.slice(0, 62))).toEqual([
      "order_id,activity,timestamp,customer_id,amount,note",
      `4500007,Create order,2024-01-02 08:00:00,CU7,7.5,${pad}`.slice(0, 62),
      `4500007,Ship,2024-01-03 08:00:00,CU7,7.5,${pad}`.slice(0, 62),
      "4329999,Create order,2024-01-04 08:00:00,,,",
      `4500011,Create order,2024-01-05 08:00:00,CU11,11.5,${pad}`.slice(0, 62),
    ]);
    expect(combinedNotice(combinedLogOf(file)!)).toContain("1 of 4 events has no row in orders.csv");
  }, 60_000);

  it("says why a table over 1 GB or larger than the events tried second is not added", async () => {
    const huge = { size: (1 << 30) + 1, name: "orders.csv" } as unknown as File;
    expect(await readTable("orders.csv", huge)).toBe("is larger than 1,024 MB (1,024 MB)");
    const big = { size: 100 << 20, name: "orders.csv" } as unknown as File;
    expect(await readTable("orders.csv", big, undefined, 80 << 20)).toBe("is larger than the events (100 MB against 80 MB)");
  });
});

const ev = (activity: number, at: string) => ({ activity, timestamp: at });
const dated = (key: string, rows: Array<[string, string, string, string]>): Trace[] => rows.map(([id, start, end, date]) => ({
  case_id: id, attributes: { [key]: date }, events: [ev(0, start), ev(1, end)],
})) as unknown as Trace[];

describe("round LM-C30: a date that says when each case began", () => {
  const rows: Array<[string, string, string, string]> = [
    ["same", "2024-03-01T09:00:00Z", "2024-03-04T09:00:00Z", "2024-03-01"],
    ["later", "2024-03-03T12:00:00Z", "2024-03-05T12:00:00Z", "2024-03-01"],
    ["before", "2024-02-28T08:00:00Z", "2024-03-02T08:00:00Z", "2024-03-01"],
  ];
  it("reads an order or creation date as the start, a due or requested date as a deadline", () => {
    const kind = (key: string, traces = dated(key, rows)) => dateColumnKind(traces, { key, level: "case", perCase: true, dates: true });
    expect(kind("order_date")).toBe("start");
    expect(kind("OrderDate")).toBe("start");
    expect(kind("Created on")).toBe("start");
    expect(kind("Erstellt am")).toBe("start");
    expect(kind("requested_date")).toBe("deadline");
    expect(kind("Due date")).toBe("deadline");
    expect(kind("Planned order date")).toBe("deadline");
    // A start word beside an end word is not a start by name: "Order delivery date" goes by its dates.
    const later: Array<[string, string, string, string]> = [["a", "2024-03-01T09:00:00Z", "2024-03-04T09:00:00Z", "2024-03-05"], ["b", "2024-03-01T09:00:00Z", "2024-03-04T09:00:00Z", "2024-03-06"]];
    expect(kind("Order delivery date", dated("Order delivery date", later))).toBe("deadline");
    // Unnamed: on or before the first event's day (within a month): a start.
    const onDay: Array<[string, string, string, string]> = [["a", "2024-03-01T09:00:00Z", "2024-03-04T09:00:00Z", "2024-03-01"], ["b", "2024-03-02T09:00:00Z", "2024-03-04T09:00:00Z", "2024-03-01"]];
    expect(kind("Datum", dated("Datum", onDay))).toBe("start");
    expect(dateColumnKind(dated("x", rows), { key: "x", level: "event", perCase: false, dates: true })).toBeNull();
  });

  it("counts the cases whose first event fell on the date, after it and before it", () => {
    const traces = dated("order_date", rows);
    const read = startDateRows(traces, { key: "order_date", level: "case", perCase: true, dates: true })!;
    expect(read.rows.map((row) => [row.label, row.cases, row.picked!.ids, row.lateBy])).toEqual([
      ["First event on its order_date", 1, ["same"], null],
      // 2 days 12 hours after midnight of the date.
      ["First event after its order_date", 1, ["later"], 2 * 86400 + 12 * 3600],
      // 1 day 16 hours before midnight of the date (2024 has a 29 February).
      ["Events before its order_date", 1, ["before"], 40 * 3600],
    ]);
    // From the date to the last event: 3d 9h, 4d 12h, 1d 8h: typically 3d 9h.
    expect(read.toEnd).toBe(3 * 86400 + 9 * 3600);
    const sheet = dueDateTable("order_date", read.rows, 3);
    expect(sheet.name).toBe("order_date as each case's start");
    expect(sheet.columns.map((column) => column.header)).toContain("Median time between order_date and the first event (hours)");
  });
});

describe("round LM-C30: the Timing workbook says what its first waits depend on", () => {
  it("adds the words to the first rows only", async () => {
    const { waitTable, stepDurationTable } = await import("../src/stat-tables");
    const waits = [
      { from: "Check", to: "Approve", count: 10, median: 3600, mean: 4000, share: 0.6 },
      { from: "Approve", to: "Ship", count: 10, median: 60, mean: 60, share: 0.4 },
    ];
    const sheet = waitTable(waits as never, false, { rows: 1, text: () => "segment “Public”: typically 20.7h (1,074 times), otherwise 5.3h" });
    expect(sheet.columns.at(-1)!.header).toBe("What it depends on (the first 1 waits)");
    expect(waitTable(waits.slice(0, 1) as never, false, { rows: 1, text: () => "" }).columns.at(-1)!.header).toBe("What it depends on");
    expect([...sheet.rows].map((row) => row.at(-1))).toEqual(["segment “Public”: typically 20.7h (1,074 times), otherwise 5.3h", null]);
    expect(waitTable(waits as never, false).columns).toHaveLength(6);
    const steps = stepDurationTable([{ activity: "Repair", count: 3, median: 60, mean: 60, share: 1 }] as never, true, { rows: 1, text: () => "Resource “SolverC3”: typically 44m" });
    expect([...steps.rows][0].at(-1)).toBe("Resource “SolverC3”: typically 44m");
  });
});
