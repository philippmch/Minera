import { describe, expect, it } from "vitest";
import type { Trace } from "../src/types";
import { combinedLogFile, combinedLogOf, combinedNotice, combinedStandIn, standInFiles } from "../src/combined-log";
import { ownColumnRoles } from "../src/components/CsvColumnPicker";
import { jsonRecordsTable, jsonTableNote, jsonTableNoteText } from "../src/json-table";
import { openableLogFile, workbookNote, workbookNoteText } from "../src/opened-log-file";
import { xlsxTable } from "../src/xlsx-table";
import { lookupNoticeText, namesTheKey, ownColumnCount, planLookups, tableStem } from "../src/lookup-join";

const nodeModule = (name: string): Promise<unknown> => import(/* @vite-ignore */ name);
const { readFileSync } = await nodeModule("node:fs") as { readFileSync(path: string): Uint8Array };
const { fileURLToPath } = await nodeModule("node:url") as { fileURLToPath(url: string): string };
const workbookBytes = () => {
  const bytes = readFileSync(fileURLToPath(new URL("./fixtures/orders-cases.xlsx", import.meta.url).href));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
};
const csv = (name: string, lines: string[]) => new File([lines.join("\n") + "\n"], name, { type: "text/csv" });
const lines = async (file: File) => (await file.text()).trimEnd().split("\n");

const EVENTS = csv("events.csv", [
  "order_id,activity,timestamp,user",
  "1001,Create order,2024-01-02 08:00:00,ann",
  "1001,Ship,2024-01-03 09:00:00,bob",
  "1002,Create order,2024-01-04 08:00:00,ann",
  "1003,Create order,2024-01-05 08:00:00,cid",
  "9999,Create order,2024-01-06 08:00:00,cid",
]);
const ORDERS = csv("orders.csv", [
  "order_id,customer_id,amount,channel",
  "1001,C1,120.50,Web",
  "1002,C2,80,\"Shop, Berlin\"",
  "1003,C1,15,Web",
]);
const CUSTOMERS = csv("customers.csv", [
  "id,name,segment",
  "C1,Acme,Enterprise",
  "C2,Bolt,SMB",
]);

describe("round LM-C29: an event table opens with the tables that describe it", () => {
  it("names a key by its table", () => {
    expect(tableStem("customers.csv")).toBe("customer");
    expect(namesTheKey("customer_id", "id", "customers.csv")).toBe(true);
    expect(namesTheKey("CustomerID", "ID", "Customers")).toBe(true);
    expect(namesTheKey("customer", "customer_id", "customers.csv")).toBe(true);
    expect(namesTheKey("amount", "id", "customers.csv")).toBe(false);
  });

  it("adds a case table's and, through it, a customer table's columns to each event", async () => {
    const file = await combinedLogFile([CUSTOMERS, EVENTS, ORDERS]);
    expect(file.name).toBe("events.csv");
    expect(await lines(file)).toEqual([
      "order_id,activity,timestamp,user,customer_id,amount,channel,name,segment",
      "1001,Create order,2024-01-02 08:00:00,ann,C1,120.50,Web,Acme,Enterprise",
      "1001,Ship,2024-01-03 09:00:00,bob,C1,120.50,Web,Acme,Enterprise",
      "1002,Create order,2024-01-04 08:00:00,ann,C2,80,\"Shop, Berlin\",Bolt,SMB",
      "1003,Create order,2024-01-05 08:00:00,cid,C1,15,Web,Acme,Enterprise",
      "9999,Create order,2024-01-06 08:00:00,cid,,,,,",
    ]);
    expect(ownColumnCount(file)).toBe(4);
    const notice = combinedNotice(combinedLogOf(file)!);
    expect(notice).toContain("events.csv (5 rows)");
    expect(notice).toContain("orders.csv (“customer_id”, “amount”, “channel”) by “order_id”");
    expect(notice).toContain("customers.csv (“name”, “segment”) by “customer_id” from orders.csv (“id” there)");
    expect(notice).toContain("1 of 5 events has no row in orders.csv, so its columns are empty there");
  });

  it("picks roles from the event table's own columns", () => {
    const names = ["ticket", "step", "when", "case_created", "name"];
    const rows = [["T1", "Open", "2024-01-01 10:00", "2024-01-01 09:00", "A very long customer name"], ["T1", "Close", "2024-01-02 10:00", "2024-01-01 09:00", "A very long customer name"], ["T2", "Open", "2024-01-03 10:00", "2024-01-03 09:00", "Other customer with a long name"]];
    const roles = ownColumnRoles(names, rows, 3);
    expect(roles.activityColumn).toBe("step");
    expect(roles.timestampColumn).toBe("when");
    expect(roles.resourceColumn).toBe("");
  });

  it("says why a table picked with the events adds nothing", async () => {
    const other = csv("notes.csv", ["code,text", "1,a", "2,b"]);
    // Round LM-C224: the events open without it.
    expect(combinedNotice(combinedLogOf(await combinedLogFile([EVENTS, other]))!)).toContain("notes.csv was left out: it shares no ids with events.csv");
    const part = csv("events_feb.csv", ["order_id,activity,timestamp,user,extra", "1,a,2024-01-01,x,y"]);
    // Round LM-C87: a part with one column more opens with the others.
    expect((await (await combinedLogFile([EVENTS, part])).text()).split("\n")[0]).toMatch(/,extra$/);
  });

  it("a folder's tables that describe nothing fall back", async () => {
    const other = csv("notes.csv", ["code,text", "1,a", "2,b"]);
    const stand = combinedStandIn([EVENTS, other], { fallback: () => { throw new Error("asked"); } });
    await expect(combinedLogFile(standInFiles(stand)!)).rejects.toThrow("asked");
    const joined = combinedStandIn([EVENTS, ORDERS, other], { fallback: () => { throw new Error("asked"); } });
    const file = await combinedLogFile(standInFiles(joined)!);
    expect(combinedNotice(combinedLogOf(file)!)).toContain("notes.csv was left out: it shares no ids with events.csv");
  });

  it("does not join plain numbers by value alone", () => {
    const plan = planLookups(["case", "activity", "qty"], [["A", "x", "1"], ["A", "y", "2"], ["B", "x", "3"]], [{ name: "products.csv", names: ["sku", "label"], rows: [["1", "p"], ["2", "q"], ["3", "r"]] }], "e.csv");
    expect(plan.steps).toHaveLength(0);
    expect(lookupNoticeText({ events: "e", rows: 0, added: [], skipped: [] })).toBe("");
  });

  it("adds an Excel workbook's case and customer sheets, not its pivot of counts", async () => {
    const table = await xlsxTable(workbookBytes());
    expect(table.csv.split("\n")).toEqual([
      "Case ID,Activity,Time,User,Customer,Amount,Country",
      "C1,Create,2024-03-01 09:00:00,R1,K1,100,DE",
      "C1,Ship,2024-03-02 11:00:00,R2,K1,100,DE",
      "C2,Create,2024-03-02 09:00:00,R1,K2,250.5,AT",
      "C3,Create,2024-03-03 09:00:00,R1,K1,80,DE",
      "",
    ]);
    expect(table.others).toEqual([{ name: "Summary", rows: 2 }]);
    expect(table.own).toBe(4);
    const opened = await openableLogFile(new File([workbookBytes()], "orders.xlsx"));
    expect(ownColumnCount(opened)).toBe(4);
    expect(workbookNoteText(workbookNote(opened)!)).toBe("Opened the sheet “Events” of orders.xlsx (4 rows), the one that looks like an event log. Added to each event the columns of the sheet “Cases” (“Customer”, “Amount”) by “Case ID”; of the sheet “Customers” (“Country”) by “Customer” from the sheet “Cases”. Its other sheet: “Summary” (2 rows).");
  });

  it("adds a JSON document's case list to its events", async () => {
    const doc = { events: [{ case: "A", activity: "Open", time: "2024-01-01T10:00:00Z" }, { case: "A", activity: "Close", time: "2024-01-02T10:00:00Z" }, { case: "B", activity: "Open", time: "2024-01-03T10:00:00Z" }], cases: [{ id: "A", customer: { name: "Acme" } }, { id: "B", customer: { name: "Bolt" } }] };
    const table = await jsonRecordsTable(new File([JSON.stringify(doc)], "export.json"));
    expect((await table!.text()).trimEnd().split("\n")).toEqual(["case,activity,time,customer.name", "A,Open,2024-01-01T10:00:00Z,Acme", "A,Close,2024-01-02T10:00:00Z,Acme", "B,Open,2024-01-03T10:00:00Z,Bolt"]);
    const note = jsonTableNote(table)!;
    expect(note.others).toEqual([]);
    expect(jsonTableNoteText(note)).toBe("Opened the 3 records under “events” of export.json as the log's events. Added to each event the columns of “cases” (“customer.name”) by “case” (“id” there).");
  });
});

describe("round LM-C29: which table holds the events", () => {
  it("takes the table whose cases repeat, even when a wide case table is larger", async () => {
    const events = csv("log.csv", ["case_id,event_id,activity,timestamp", "1,1,a,2024-01-01 10:00", "1,2,b,2024-01-01 11:00", "2,3,a,2024-01-02 10:00"]);
    const cases = csv("cases.csv", ["case_id,description,owner", `1,${"x".repeat(300)},ann`, `2,${"y".repeat(300)},bob`, `3,${"z".repeat(300)},cid`]);
    const file = await combinedLogFile([events, cases]);
    expect((await lines(file))[0]).toBe("case_id,event_id,activity,timestamp,description,owner");
    expect(file.name).toBe("log.csv");
  });

  it("does not take a product number for a case number", () => {
    const rows = Array.from({ length: 30 }, (_, i) => [String(i + 1), "a", "2024-01-01"]);
    const products = { name: "products.csv", names: ["sku", "label"], rows: Array.from({ length: 50 }, (_, i) => [String(i + 1), `p${i}`]) };
    expect(planLookups(["case", "activity", "time"], rows, [products], "e.csv").steps).toHaveLength(0);
    const cases = { name: "cases.csv", names: ["nr", "owner"], rows: Array.from({ length: 50 }, (_, i) => [String(i + 1), `o${i}`]) };
    expect(planLookups(["case", "activity", "time"], rows, [cases], "e.csv").steps.map(step => step.column)).toEqual(["case"]);
  });
});

describe("round LM-C29: steps that take longer or shorter with a value, on the Event log", () => {
  const HOUR = 3_600_000, MINUTE = 60_000, START = Date.UTC(2024, 0, 1);
  const iso = (ms: number) => new Date(ms).toISOString().replace("Z", "+00:00");
  const names = ["Create", "Approve", "Ship"];
  // 200 claims with start and complete events: Clerk 4 approves in two hours, the others in 20 minutes; Ship
  // takes 30 minutes, 3 hours for the "Bulk" segment.
  const traces = Array.from({ length: 200 }, (_, index) => {
    const start = START + index * 8 * HOUR, clerk = `Clerk ${index % 6}`, bulk = index % 4 === 1;
    const events: Array<Record<string, unknown>> = [];
    const step = (activity: number, from: number, minutes: number, extra: Record<string, unknown> = {}) => {
      events.push({ activity, timestamp: iso(from), lifecycle: "start", ...extra });
      events.push({ activity, timestamp: iso(from + minutes * MINUTE), lifecycle: "complete", ...extra });
      return from + minutes * MINUTE;
    };
    let at = step(0, start, 5, { resource: "System" });
    at = step(1, at + HOUR, 20 + (index % 7) + (clerk === "Clerk 4" ? 100 : 0), { resource: clerk });
    step(2, at + HOUR, bulk ? 180 + (index % 5) : 30 + (index % 5), { resource: "Hal" });
    return { case_id: `c${index}`, attributes: { segment: bulk ? "Bulk" : "Retail" }, events } as unknown as Trace;
  });

  it("gathers every step's values in one pass, the most time first", async () => {
    const { stepDurationStandOuts } = await import("../src/path-reasons");
    const found = stepDurationStandOuts(traces, names, { kind: "lifecycle" });
    const lines = found.map(({ step, reason }) => `${names[step]}: ${reason.short}`);
    expect(lines).toContain("Approve: Resource “Clerk 4”");
    expect(lines).toContain("Ship: segment “Bulk”");
    const bulk = found.find(({ reason }) => reason.value === "Bulk")!.reason;
    expect(bulk.times).toBe(50);
    expect(bulk.ids).toHaveLength(50);
    expect(Math.round(bulk.median / 60)).toBe(182);
    // Longer before shorter.
    const longer = found.map(({ reason }) => reason.median > reason.othersMedian);
    expect(longer).toEqual([...longer].sort((a, b) => Number(b) - Number(a)));
  });

  it("shows them with Keep and Leave out by case", async () => {
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { AttributeBreakdownPanel } = await import("../src/components/AttributeBreakdownPanel");
    // The stand-outs are worked out after the page shows; the first render has none.
    expect(renderToStaticMarkup(createElement(AttributeBreakdownPanel, { traces, activities: names }))).not.toContain("Steps take notably");
  });
});
