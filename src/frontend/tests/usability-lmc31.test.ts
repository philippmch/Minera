import { describe, expect, it } from "vitest";
import { columnBytesPerEvent, columnsFit, narrowedCsvText, narrowedLogFile, narrowedLogOf, narrowedNotice, rawFields, roleColumns, tableColumns } from "../src/own-columns";
import { csvHeaderNames } from "../src/app-logic";

const csv = (name: string, lines: string[]) => new File([lines.join("\n") + "\n"], name, { type: "text/csv" });

// The server's plan (src/backend/tools/mine_limits.hpp, scan_csv_mine_size + bytes_for), for comparison: 32 bytes a cell,
// 384 (and 3 a byte past 32) for a text that is new in its column, outside the four selected ones (round ML).
function serverPlan(text: string, delimiter = ","): { events: number; bytes: number } {
  const seen: Array<Set<string>> = [];
  let stored = 0, storedText = 0, begin = 0;
  let columns = 0, events = 0, filledCells = 0, headerEnd = text.length, headerDone = false;
  let field = 0, rowFilled = 0, rowHasText = false, fieldFilled = false;
  let state: "start" | "plain" | "quoted" | "quoteInQuoted" = "start";
  const endField = () => {
    const cell = bytes.slice(begin, i), key = new TextDecoder().decode(cell);
    if (fieldFilled) rowFilled += 1;
    if (headerDone && fieldFilled && field >= 4 && !(seen[field] ??= new Set()).has(key)) {
      seen[field].add(key); stored += 1; storedText += Math.max(0, cell.length - 32);
    }
    begin = i + 1; fieldFilled = false;
  };
  const bytes = new TextEncoder().encode(text);
  let i = 0;
  const endRow = () => {
    endField(); field += 1;
    if (rowHasText) {
      if (!headerDone) { columns = field; headerDone = true; headerEnd = i; }
      else { events += 1; filledCells += Math.min(rowFilled, columns); }
    }
    field = 0; rowFilled = 0; rowHasText = false; state = "start";
  };
  for (; i < bytes.length; i += 1) {
    const c = String.fromCharCode(bytes[i]);
    if (state === "quoted") { if (c === '"') state = "quoteInQuoted"; else fieldFilled = true; continue; }
    if (state === "quoteInQuoted" && c === '"') { state = "quoted"; continue; }
    if (c === "\n") { endRow(); continue; }
    if (c === delimiter) { endField(); field += 1; rowHasText = true; state = "start"; continue; }
    if (state === "start" && c === '"') { state = "quoted"; rowHasText = true; continue; }
    state = "plain";
    if (c !== " " && c !== "\t") rowHasText = fieldFilled = true;
  }
  const textBytes = bytes.length - headerEnd;
  const filled = Math.ceil(filledCells / events);
  const extra = Math.max(0, filled - 4);
  let perEvent = 32 * Math.max(0, columns - 4) + Math.ceil((384 * stored + 3 * storedText) / events);
  const row = Math.floor(textBytes / events), covered = 96 + 48 * extra;
  if (row > covered) perEvent += 4 * (row - covered);
  return { events, bytes: events * (4608 + perEvent) };
}

/** A wide export: four columns the log is read by and further ones of every kind. */
function wideTable(rows: number): string[] {
  const lines = ["case_id,activity,timestamp,user,region,amount,posting_date,document_number,comment,currency,reserved,changed_field"];
  for (let r = 0; r < rows; r += 1) {
    const c = Math.floor(r / 4);
    lines.push([`C${c}`, ["Create", "Approve", "Ship", "Invoice"][r % 4], `2024-01-${String(1 + (c % 28)).padStart(2, "0")} 0${r % 4}:00:00`, `U${r % 7}`,
      ["North", "South", "East"][c % 3], `${(c * 7.31 % 900).toFixed(2)}`, `2024-02-${String(1 + (c % 28)).padStart(2, "0")}`, `${5100000000 + r}`,
      r % 3 === 0 ? `"Please check with the vendor about the delivery of order ${c}, reference ${r}, before the end of the month"` : "",
      "EUR", "", r % 10 === 0 ? "NETPR" : ""].join(","));
  }
  return lines;
}

describe("round LM-C31: a wide table opened alone keeps the columns that fit", () => {
  it("splits fields as written, quotes and empty fields included", () => {
    expect(rawFields('a,"b,c",,"d ""e""",f', ",")).toEqual(["a", '"b,c"', "", '"d ""e"""', "f"]);
    expect(rawFields("a;b;", ";")).toEqual(["a", "b", ""]);
    expect(rawFields("", ",")).toEqual([""]);
    // A quote inside an unquoted field is text.
    expect(rawFields('5" pipe,x', ",")).toEqual(['5" pipe', "x"]);
  });

  it("writes only the kept columns, a quoted field with a line break in it whole", () => {
    const text = 'id,act,note,time\n1,A,"two\nlines, here",2024-01-01\n2,B,,2024-01-02\n';
    expect(narrowedCsvText(text, ",", [0, 1, 3])).toBe("id,act,time\n1,A,2024-01-01\n2,B,2024-01-02\n");
    expect(narrowedCsvText(text, ",", [2, 3])).toBe('note,time\n"two\nlines, here",2024-01-01\n,2024-01-02\n');
  });

  it("reads what each column holds and the columns the log is read by", () => {
    const lines = wideTable(400);
    const names = csvHeaderNames(lines[0], ",");
    const roles = roleColumns({ caseColumn: "case_id", activityColumn: "activity", timestampColumn: "timestamp", resourceColumn: "user", delimiter: "," }, names);
    expect([...roles]).toEqual([["case_id", "case"], ["activity", "activity"], ["timestamp", "time"], ["user", "resource"]]);
    const table = tableColumns(lines.join("\n") + "\n", ",", roles, false)!;
    const kind = (name: string) => table.columns.find(column => column.name === name)!;
    expect(kind("region").kind).toBe("category");
    expect(kind("amount").kind).toBe("number");
    expect(kind("posting_date").kind).toBe("date");
    expect(kind("document_number").kind).toBe("id");
    expect(kind("comment").kind).toBe("text");
    expect(kind("comment").fill).toBeCloseTo(1 / 3, 2);
    expect(kind("currency").single).toBe("EUR");
    expect(kind("reserved").kind).toBe("empty");
    expect(kind("changed_field").fill).toBeCloseTo(0.1, 2);
    expect(kind("case_id").role).toBe("case");
  });

  it("plans a choice of columns as the server plans the table written with them", () => {
    const lines = wideTable(2000), text = lines.join("\n") + "\n";
    const names = csvHeaderNames(lines[0], ",");
    const table = tableColumns(text, ",", roleColumns({ caseColumn: "case_id", activityColumn: "activity", timestampColumn: "timestamp", resourceColumn: "user" }, names), false)!;
    const whole = serverPlan(text);
    const fit = columnsFit(table, { events: whole.events, bytes: whole.bytes, budgetBytes: whole.bytes, limit: "mine_memory_budget" })!;
    expect(fit.planned(new Set(names.map((_, index) => index)))).toBe(whole.bytes);
    for (const keep of [[0, 1, 2, 3], [0, 1, 2, 3, 4, 6], [0, 1, 2, 3, 8], [0, 1, 2, 3, 4, 5, 6, 7], [0, 1, 2, 3, 4, 8, 11]]) {
      const narrowed = serverPlan(narrowedCsvText(text, ",", keep));
      // Within a few bytes an event of the server's plan (the means are rounded there).
      expect(Math.abs(fit.planned(new Set(keep)) - narrowed.bytes) / whole.events).toBeLessThan(8);
    }
    // Long text costs more than a short column; leaving a short one out does not make the long text dearer than it was.
    const withComment = columnBytesPerEvent(table, new Set([0, 1, 2, 3, 8])) - columnBytesPerEvent(table, new Set([0, 1, 2, 3]));
    const withRegion = columnBytesPerEvent(table, new Set([0, 1, 2, 3, 4])) - columnBytesPerEvent(table, new Set([0, 1, 2, 3]));
    expect(withComment).toBeGreaterThan(withRegion);
  });

  it("ticks first the columns that tell cases apart while they fit, never one-value or empty ones", () => {
    const lines = wideTable(2000), text = lines.join("\n") + "\n";
    const names = csvHeaderNames(lines[0], ",");
    const table = tableColumns(text, ",", roleColumns({ caseColumn: "case_id", activityColumn: "activity", timestampColumn: "timestamp", resourceColumn: "user" }, names), false)!;
    const whole = serverPlan(text);
    const base = whole.bytes - whole.events * (columnBytesPerEvent(table, new Set(names.map((_, index) => index))) - columnBytesPerEvent(table, new Set([0, 1, 2, 3])));
    // Room for three short columns whose values repeat, not for a number of its own on every row.
    const budget = Math.round((base + whole.events * 400) / 0.95);
    const fit = columnsFit(table, { events: whole.events, bytes: whole.bytes, budgetBytes: budget, limit: "mine_memory_budget" })!;
    expect(fit.base).toBe(base);
    expect([...fit.initial].map(index => names[index]).sort()).toEqual(["amount", "posting_date", "region"]);
    for (const name of ["currency", "reserved", "comment", "document_number"]) expect(fit.initial.has(names.indexOf(name))).toBe(false);
    expect(fit.planned(fit.initial)).toBeLessThanOrEqual(budget * 0.95);
    // An event cap is not helped by fewer columns.
    expect(columnsFit(table, { events: 10, maxEvents: 5, limit: "max_mine_events" })).toBeNull();
  });

  it("writes the table with the chosen columns under its name, and again from the whole table", async () => {
    const whole = csv("p2p.csv", wideTable(40));
    const estimate = { events: 40, bytes: 9e9, budgetBytes: 4e9, limit: "mine_memory_budget" };
    const narrowed = await narrowedLogFile(whole, ",", [0, 1, 2, 3, 6], estimate);
    expect(narrowed.name).toBe("p2p.csv");
    const text = await narrowed.text();
    expect(text.split("\n")[0]).toBe("case_id,activity,timestamp,user,posting_date");
    expect(text.trimEnd().split("\n")).toHaveLength(41);
    const note = narrowedLogOf(narrowed)!;
    expect(note.whole).toBe(whole);
    expect(note.kept).toEqual(["case_id", "activity", "timestamp", "user", "posting_date"]);
    expect(note.left).toHaveLength(7);
    expect(narrowedNotice(note, "p2p.csv")).toBe("p2p.csv opened with 5 of its 12 columns because mining all of them would need about 8.4 GB and this server mines up to 3.7 GB. Left out: “region”, “amount”, “document_number”, “comment”, “currency” and 2 more. Every case and event is in the log; only these columns are not.");
    // Chosen again: from the whole table, with the first refusal.
    const again = await narrowedLogFile(narrowed, ",", [0, 1, 2, 3, 4]);
    expect((await again.text()).split("\n")[0]).toBe("case_id,activity,timestamp,user,region");
    expect(narrowedLogOf(again)!.whole).toBe(whole);
    expect(narrowedLogOf(again)!.estimate).toEqual(estimate);
  });

  it("keeps the columns any open option names, and pm4py's names", () => {
    const names = ["case:concept:name", "concept:name", "time:timestamp", "start_timestamp", "due", "x"];
    const roles = roleColumns({ heuristicStartTimestampAttribute: "due" }, names);
    expect([...roles.keys()]).toEqual(["case:concept:name", "concept:name", "time:timestamp", "start_timestamp", "due"]);
  });
});

describe("round LM-C31: a JSON export read once", () => {
  it("writes each record as it is read and gives earlier rows the cells of columns that came later", async () => {
    const { GrowingCsvWriter } = await import("../src/json-table");
    const writer = new GrowingCsvWriter();
    writer.record(new Map([["id", "1"], ["note", "a, \"b\"\nc"]]));
    writer.record(new Map([["id", "2"]]));
    writer.record(new Map([["id", "3"], ["late", "x"], ["note", "n"]]));
    expect(writer.rows).toBe(3);
    expect(await (await writer.file("t.csv")).text()).toBe('id,note,late\n1,"a, ""b""\nc",\n2,,\n3,n,x\n');
  });

  it("opens a large JSON array and JSON Lines with a field that first appears late, as before", async () => {
    const { jsonArrayTable, jsonRecordsTable } = await import("../src/json-table");
    const records = Array.from({ length: 3000 }, (_, index) => ({ case: `c${Math.floor(index / 3)}`, activity: ["A", "B", "C"][index % 3], time: `2024-01-01T0${index % 3}:00:00`, ...(index === 2500 ? { extra: { deep: "yes, it is" } } : {}) }));
    const array = await jsonArrayTable(new File([JSON.stringify(records)], "log.json"));
    const lines = (await array!.text()).split("\n");
    expect(lines[0]).toBe("case,activity,time,extra.deep");
    expect(lines[1]).toBe("c0,A,2024-01-01T00:00:00,");
    expect(lines[2501]).toBe('c833,B,2024-01-01T01:00:00,"yes, it is"');
    expect(lines).toHaveLength(3002);
    const jsonl = await jsonRecordsTable(new File([records.map(record => JSON.stringify(record)).join("\n")], "log.jsonl"));
    expect(await jsonl!.text()).toBe(await array!.text());
  });
});

// The server's plan of an XES log (mine_limits.hpp XesMineScanner): its events, the keys an event carries on average
// (its own and its trace's, rounded up; round LM-C32), 32 bytes each, 384 for a value that is new, and the value text of its events.
function serverXesPlan(text: string): { events: number; bytes: number } {
  const seen = new Set<string>(), selected = ["concept:name", "time:timestamp", "org:resource", "lifecycle:transition"];
  let stored = 0, storedText = 0;
  let events = 0, keys = 0, textBytes = 0, inEvent = false, inTrace = false, traceKeys = 0, traceEvents = 0;
  for (const match of text.matchAll(/<[^>]*>/g)) {
    const tag = match[0];
    if (/^<event[\s>/]/.test(tag)) { events += 1; if (inTrace) traceEvents += 1; inEvent = !tag.endsWith("/>"); }
    else if (tag.startsWith("</event")) inEvent = false;
    else if (/^<trace[\s>/]/.test(tag)) { inTrace = true; traceKeys = traceEvents = 0; }
    else if (tag.startsWith("</trace")) { if (inTrace) keys += traceKeys * traceEvents; inTrace = false; }
    else if ((inTrace || inEvent) && !/^<[/!?]/.test(tag)) {
      if (/key=/.test(tag)) { if (inEvent) keys += 1; else traceKeys += 1; }
      const value = /value=(["'])([\s\S]*?)\1/.exec(tag);
      if (inEvent && value) textBytes += new TextEncoder().encode(value[2]).length;
      const key = /key="([^"]*)"/.exec(tag)?.[1] ?? "", cell = `${key}\n${value?.[2]}`;
      if (inEvent ? selected.includes(key) || seen.has(cell) : false) continue;
      if (inEvent) seen.add(cell);
      stored += 1; storedText += Math.max(0, new TextEncoder().encode(value?.[2] ?? "").length - 32);
    }
  }
  const extra = Math.max(0, Math.ceil(keys / events) - 4);
  let perEvent = 32 * extra + Math.ceil((384 * stored + 3 * storedText) / events);
  const row = Math.floor(textBytes / events), covered = 96 + 48 * extra;
  if (row > covered) perEvent += 4 * (row - covered);
  return { events, bytes: events * (4608 + perEvent) };
}

function wideXes(cases: number): string {
  const traces: string[] = [];
  for (let c = 0; c < cases; c += 1) {
    const events: string[] = [];
    for (let e = 0; e < 4; e += 1)
      events.push(`<event>\n<string key="concept:name" value="${["Create", "Approve", "Ship", "Invoice"][e]}"/>\n<date key="time:timestamp" value="2024-01-0${1 + e}T10:00:00.000+01:00"/>\n<string key="org:resource" value="U${(c + e) % 7}"/>\n<string key="document_number" value="${5100000000 + c * 4 + e}"/>\n` +
        (e === 0 ? `<string key="comment" value="Please check with the vendor about the delivery of order ${c} before the end of the month, thank you"/>\n` : "") +
        `<float key="amount" value="${(c * 7.31 % 900).toFixed(2)}"/>\n</event>`);
    traces.push(`<trace>\n<string key="concept:name" value="C${c}"/>\n<string key="region" value="${["North", "South", "East"][c % 3]}"/>\n<string key="currency" value="EUR"/>\n<date key="order_date" value="2023-12-${String(1 + (c % 28)).padStart(2, "0")}T00:00:00.000+01:00"/>\n${events.join("\n")}\n</trace>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<log xes.version="1.0">\n${traces.join("\n")}\n</log>\n`;
}

describe("round LM-C31: an XES log with many attributes keeps those that fit", () => {
  it("reads its trace and event attributes and plans a choice of them as the server plans the log written with them", async () => {
    const { xesColumns, columnsFit, narrowedLogFile, narrowedLogOf } = await import("../src/own-columns");
    const text = wideXes(600);
    const table = xesColumns(text, {})!;
    const by = (name: string) => table.columns.find(column => column.name === name)!;
    expect(table.columns.map(column => `${column.name}${column.role ? `=${column.role}` : ""}`)).toEqual(
      ["case:concept:name=case", "case:region", "case:currency", "case:order_date", "concept:name=activity", "time:timestamp=time", "org:resource=resource", "document_number", "comment", "amount"]);
    expect(by("case:region").kind).toBe("category");
    expect(by("case:currency").single).toBe("EUR");
    expect(by("case:order_date").kind).toBe("date");
    expect(by("document_number").kind).toBe("id");
    expect(by("comment").kind).toBe("text");
    expect(by("comment").fill).toBeCloseTo(0.25, 5);
    const whole = serverXesPlan(text);
    const fit = columnsFit(table, { events: whole.events, bytes: whole.bytes, budgetBytes: whole.bytes, limit: "mine_memory_budget" })!;
    expect(fit.planned(new Set(table.columns.map(column => column.index)))).toBe(whole.bytes);
    const file = new File([text], "p2p.xes", { type: "application/xml" });
    for (const keep of [[0, 4, 5, 6], [0, 1, 4, 5, 6, 9], [0, 3, 4, 5, 6, 8], [0, 1, 2, 3, 4, 5, 6, 7]]) {
      const written = await narrowedLogFile(file, "", keep);
      const server = serverXesPlan(await written.text());
      expect(server.events).toBe(whole.events);
      expect(Math.abs(fit.planned(new Set(keep)) - server.bytes) / whole.events).toBeLessThan(8);
    }
    const written = await narrowedLogFile(file, "", [0, 1, 4, 5, 6, 9]);
    const out = await written.text();
    expect(out).toContain('<string key="region" value="North"/>');
    expect(out).not.toContain('key="comment"');
    expect(out).not.toContain('key="order_date"');
    expect(out).toContain('<float key="amount"');
    expect(narrowedLogOf(written)!.left).toEqual(["case:currency", "case:order_date", "document_number", "comment"]);
  });
});
