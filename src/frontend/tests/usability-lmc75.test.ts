import { describe, expect, it } from "vitest";
import { analysisBlob, analysisLog, readAnalysisFile, type Analysis } from "../src/analysis-file";
import { combinedLogFile, combinedLogOf, combinedNotice } from "../src/combined-log";
import { readLastLog, saveLastLog, type LastLogStore } from "../src/last-log";
import { filePick, fileWithPick, openableLogFile, shownLogName, workbookNote, workbookNoteText, workbookSheetFile } from "../src/opened-log-file";
import { inSlices, SlicesStopped } from "../src/slices";
import { numberedTimes, sqliteSheets, tableColumns } from "../src/sqlite-tables";
import { stepTablesCsv, stepTablesCsvSlices, tableStepName, wholeNumbers } from "../src/step-tables";
import databases from "./fixtures/sqlite-databases.json";

// Round LM-C75: plain SQLite databases opened as logs, tables put together in short steps, a chosen sheet and the
// notes on how a log was made kept over a reload, and SAP documents named by a number and its year.
// The fixtures were written by SQLite itself, with small pages so that trees and overflow chains are in them.

const unpacked = new Map(await Promise.all(Object.entries(databases).map(async ([name, packed]) =>
  [name, new Uint8Array(await new Response(new Blob([Uint8Array.from(atob(packed), (char) => char.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer())] as const)));
const bytes = (name: keyof typeof databases) => unpacked.get(name)!;
const database = (name: keyof typeof databases, as: string) => new File([bytes(name) as Uint8Array<ArrayBuffer>], as);
const sheets = (name: keyof typeof databases, ...rest: [string?, number?]) => sqliteSheets(bytes(name).buffer as ArrayBuffer, ...rest)!;
const table = async (file: File) => (await file.text()).trim().split("\n").map((line) => line.split(","));

describe("round LM-C75: a plain SQLite database", () => {
  it("puts orders, deliveries and payments together, with the customers' names for their ids", async () => {
    const log = await openableLogFile(database("shop", "shop.db")), [header, ...rows] = await table(log), note = workbookNoteText(workbookNote(log)!);
    expect(shownLogName(log.name)).toBe("shop.db");
    expect(header).toEqual(["order_id", "Activity", "Timestamp", "customer", "total", "Delivery id", "Payment id", "city"]);
    expect(rows).toHaveLength(40 + 40 + 32);
    expect(rows.filter((row) => row[0] === "7").map((row) => row.slice(1, 4))).toEqual([["Order", "2025-03-04 05:00:00", "Customer 4"], ["Delivery shipped", "2025-03-05 11:00:00", "Customer 4"], ["Payment", "2025-03-07 03:00:00", "Customer 4"]]);
    expect(note).toContain("“Order” from the table “orders” (40 rows)");
    expect(note).toContain("Ids are shown as the names in “customers”.");
    expect(note).not.toContain("schema_migrations");
  });

  it("opens an event table with its activities and people by name, and Unix times as dates", async () => {
    const log = await openableLogFile(database("tracker", "tracker.sqlite")), [header, ...rows] = await table(log);
    expect(header).toEqual(["id", "case_id", "activity", "performed_by", "happened_at", "note", "team", "reference", "priority"]);
    expect(rows).toHaveLength(90);
    expect(rows[0].slice(0, 5)).toEqual(["1", "1", "Received", "Ana Rossi", "2025-03-03 14:06:40+00:00"]);
    // A long text runs over many pages; columns never written to are left out.
    expect(rows[4][5]).toBe("long note ".repeat(200).replace(/^|$/g, '"'));
    expect(workbookNote(log)).toMatchObject({ opened: ["events"], naming: ["activities", "users"], others: [] });
  });

  it("reads UTF-16 text, wide and negative numbers, columns added later and tables without row numbers", () => {
    const { sheets: [log, settings] } = sheets("odd");
    expect(log.name).toBe("event log");
    expect(log.rows).toHaveLength(62);
    // The computed column is not in the file; rows from before a column was added have its default.
    expect(log.rows.slice(0, 3)).toEqual([["case_id", "activity", "when done", "minutes", "big", "site"], ["C0", "Anlegen", "2025-03-03 08:00:00", "0", "-9007199254740993", "Köln"], ["C0", "Prüfen", "2025-03-03 09:00:00", "-1.5", "-9007199254740993", "Köln"]]);
    expect(log.rows[61]).toEqual(["C20", "Anlegen", "2025-03-11 16:00:00", "", "", "Bonn"]);
    expect(settings.rows.slice(0, 3)).toEqual([["value", "key"], ["v0", "k00"], ["v1", "k01"]]);
    expect(settings.rows).toHaveLength(61);
  });

  it("writes a log too large to be read beside the others in pieces, and opens the table asked for", async () => {
    const { sheets: none, large, others, naming } = sheets("tracker", undefined, 50), rows = large!.parts.join("").trim().split("\n");
    expect(none).toEqual([]);
    expect(large).toMatchObject({ name: "events", rows: 90 });
    expect(rows).toHaveLength(91);
    expect(rows[1]).toMatch(/^1,1,Received,Ana Rossi,2025-03-03 14:06:40\+00:00,/);
    expect(others.map(({ name }) => name)).toEqual(["activities", "users", "cases"]);
    expect(naming).toEqual(["activities", "users"]);
    const picked = await openableLogFile(workbookSheetFile(database("shop", "shop.db"), "payments"));
    expect((await table(picked))[0]).toEqual(["id", "order_id", "paid_at"]);
    expect(workbookNoteText(workbookNote(picked)!)).toContain("Opened the table “payments” of shop.db (32 rows).");
  });

  it("says in words what cannot be opened, and leaves OCEL databases to their own reader", async () => {
    await expect(openableLogFile(database("empty", "app.db"))).rejects.toThrow("the tables of this database are empty");
    await expect(openableLogFile(database("history", "History"))).rejects.toThrow("a browser's history");
    await expect(openableLogFile(new File([new Uint8Array(4096).fill(7)], "vault.sqlite"))).rejects.toThrow("not a SQLite database, or it is encrypted");
    const cut = bytes("tracker").slice(0, 9000);
    await expect(openableLogFile(new File([cut], "cut.db"))).rejects.toThrow("damaged");
    expect(sqliteSheets(bytes("ocel").buffer as ArrayBuffer)).toBeNull();
  });

  it("reads the columns of a table's definition", () => {
    const { columns, rowid, withoutRowid } = tableColumns(`CREATE TABLE t ("a ""b""" INTEGER, -- the first, of many
      [c d] varchar(10, 2) DEFAULT 'x, y' NOT NULL, e DATETIME DEFAULT (strftime('%s', 'now')), f REFERENCES other(id) ON DELETE CASCADE, g INT DEFAULT -1,
      CONSTRAINT pk PRIMARY KEY ("a ""b"""), FOREIGN KEY (g) REFERENCES "third" (k), CHECK (g > 0))`);
    expect(columns.map(({ name, type, fallback }) => [name, type, fallback])).toEqual([['a "b"', "INTEGER", ""], ["c d", "varchar ( 10 , 2 )", "x, y"], ["e", "DATETIME", ""], ["f", "", ""], ["g", "INT", "-1"]]);
    expect(columns.map((column) => column.references?.table)).toEqual([undefined, undefined, undefined, "other", "third"]);
    expect([rowid, withoutRowid]).toEqual([0, false]);
    expect(tableColumns("CREATE TABLE k(a TEXT, b INT, PRIMARY KEY(b, a)) WITHOUT ROWID")).toMatchObject({ withoutRowid: true, rowid: -1, columns: [{ primaryKey: 2 }, { primaryKey: 1 }] });
  });

  it("reads numbers as times only where the column's name or type says so", () => {
    expect(numberedTimes("created_at", "INTEGER", ["1741000000", ""])!("1741000000")).toBe("2025-03-03 11:06:40+00:00");
    expect(numberedTimes("ts", "TIMESTAMP", ["1741000000500"])!("1741000000500")).toBe("2025-03-03 11:06:40.500+00:00");
    expect(numberedTimes("day", "DATE", ["2460737.5"])!("2460737.5")).toBe("2025-03-03 00:00:00+00:00");
    expect(numberedTimes("customer_no", "INTEGER", ["1741000000"])).toBeNull();
    expect(numberedTimes("processing_time", "INTEGER", ["42", "77"])).toBeNull();
  });
});

describe("round LM-C75: tables put together in short steps", () => {
  const row = (n: number, days: number) => new Date(Date.UTC(2025, 0, 1 + n % 300 + days, n % 24)).toISOString();
  const tables = () => [
    { name: "orders.csv", names: ["id", "created_at"], rows: Array.from({ length: 900 }, (_, n) => [`${n + 1}`, row(n, 0)]) },
    { name: "deliveries.csv", names: ["id", "order_id", "delivered_at"], rows: Array.from({ length: 900 }, (_, n) => [`${n + 5000}`, `${n + 1}`, row(n, 3)]) },
  ];
  it("gives the same log, and stops when asked to", async () => {
    expect((await inSlices(stepTablesCsvSlices(tables()), undefined, 0))!.parts.join("")).toBe(stepTablesCsv(tables())!.parts.join(""));
    const stop = new AbortController(), work = inSlices(stepTablesCsvSlices(tables()), stop.signal, 0);
    stop.abort();
    await expect(work).rejects.toThrow(SlicesStopped);
  });
});

describe("round LM-C75: SAP documents named by a number and its year", () => {
  const upTo = Array.from({ length: 40 }, (_, n) => n), day = (n: number) => new Date(Date.UTC(2023, 11, 1 + n)).toISOString().slice(0, 10).replace(/-/g, "");
  // Invoice numbers start again at 1 in January.
  const invoice = (n: number) => { const on = day(n + 10), year = on.slice(0, 4); return [`${5100000001 + (year === "2023" ? n : n - 21)}`, year, on]; };
  const files = () => [
    new File([["EBELN,AEDAT,ERNAM", ...upTo.map((n) => `${4500000000 + n},${day(n)},ANNA`)].join("\n")], "EKKO.csv"),
    new File([["EBELN,VGABE,BELNR,GJAHR,BUDAT", ...upTo.flatMap((n) => [`${4500000000 + n},1,${5000000000 + n},${day(n + 5).slice(0, 4)},${day(n + 5)}`, `${4500000000 + n},2,${invoice(n).join(",")}`])].join("\n")], "EKBE.csv"),
    new File([["BELNR,GJAHR,BLDAT,BUDAT,USNAM", ...upTo.map((n) => `${invoice(n).slice(0, 2).join(",")},${day(n + 8)},${day(n + 10)},LENA`)].join("\n")], "RBKP.csv"),
  ];
  it("keeps the invoices of two years apart, with the purchase order as the case", async () => {
    const file = await combinedLogFile(files()), [header, ...rows] = await table(file);
    expect(header[0]).toBe("EBELN");
    expect(new Set(rows.map((cells) => rows.filter((other) => other[0] === cells[0]).length))).toEqual(new Set([5]));
    expect(rows.filter((cells) => cells[0] === "4500000030").map((cells) => cells[1])).toEqual(["Purchase order created", "Goods receipt", "Invoice receipt (document date)", "Invoice receipt", "Invoice receipt (posting date)"]);
    expect(combinedNotice(combinedLogOf(file)!)).toContain("RBKP.csv (40 rows, by “BELNR” through EKBE.csv)");
  });
  it("leaves numbers alone that stand for one document each, or where a table lacks the year", () => {
    const once = [{ name: "a", names: ["BELNR", "GJAHR"], rows: [["1", "2024"], ["2", "2025"]] }];
    expect(wholeNumbers(once)).toBe(once);
    const twice = [{ name: "a", names: ["BELNR", "GJAHR"], rows: [["1", "2024"], ["1", "2025"]] }];
    expect(wholeNumbers(twice)[0].rows).toEqual([["1 2024", "2024"], ["1 2025", "2025"]]);
    expect(wholeNumbers([...twice, { name: "b", names: ["BELNR"], rows: [["1"]] }])[0]).toBe(twice[0]);
    expect(tableStepName("AEDAT", "Purchase order")).toBe("Purchase order created");
    expect(tableStepName("AEDAT", "Sales order")).toBe("Sales order changed");
  });
});

describe("round LM-C75: a log opened again as it was", () => {
  const setup = (file: File): Analysis => ({ file, filters: null, route: null, dataset: "shop", targets: [], workingHours: null, compare: null, report: null });
  it("keeps the table chosen in a file, in the browser and in a saved analysis", async () => {
    const kept = new Map<string, unknown>(), store: LastLogStore = { get: async (key) => kept.get(key), put: async (key, value) => { kept.set(key, value); }, delete: async (key) => { kept.delete(key); } };
    const picked = workbookSheetFile(database("shop", "shop.db"), "payments");
    expect(filePick(picked)).toEqual({ sheet: "payments" });
    await saveLastLog(store, { file: picked, pick: filePick(picked), made: ["This log was put together."] });
    const last = (await readLastLog(store))!, again = fileWithPick(new File([last.file], last.file.name), last.pick);
    expect(last.made).toEqual(["This log was put together."]);
    expect((await table(await openableLogFile(again)))[0]).toEqual(["id", "order_id", "paid_at"]);
    const blob = await analysisBlob({ ...setup(picked), pick: filePick(picked), made: ["This log was put together."] });
    const read = (await readAnalysisFile(new File([blob], "shop - analysis.zip")))!;
    expect(analysisLog(read, "x")).toMatchObject({ pick: { sheet: "payments" }, made: ["This log was put together."] });
    const plain = (await readAnalysisFile(new File([await analysisBlob(setup(picked))], "a.zip")))!;
    expect(plain).not.toHaveProperty("pick");
    expect(plain).not.toHaveProperty("made");
  });
});
