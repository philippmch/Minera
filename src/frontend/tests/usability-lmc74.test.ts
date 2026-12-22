import { describe, expect, it } from "vitest";
import { attributeBreakdowns, durationStandOuts, saysNothing } from "../src/attribute-breakdown";
import { caseTargets, withDueTarget } from "../src/case-target";
import { combinedLogFile, combinedLogOf, combinedNotice } from "../src/combined-log";
import { jsonRecordsTable, jsonTableNote, jsonTableNoteText } from "../src/json-table";
import { logCasesSlices, targetsOfLogSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { tableNoun, tableStepName } from "../src/step-tables";
import { lateWhySlices } from "../src/target-late";
import { calendarSeconds } from "../src/timing-overview";
import { formatDuration, type Trace } from "../src/types";
import { sheetsTable } from "../src/xlsx-table";

// Round LM-C74: tables (files, sheets, JSON lists) that each hold a step of the cases opened as one log, durations of
// years, and values and columns that say nothing kept out of the findings.

const DAY = 86_400, two = (value: number) => String(value).padStart(2, "0"), upTo = (count: number) => Array.from({ length: count }, (_, index) => index + 1);
const day = (days: number, hour?: number) => { const date = new Date(Date.UTC(2025, 0, 1 + days)); return `${date.getUTCFullYear()}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())}${hour === undefined ? "" : ` ${two(hour)}:15:00`}`; };
const sap = (days: number) => day(days).replace(/-/g, "");
type Tables = Record<string, string[][]>;
const files = (tables: Tables) => Object.entries(tables).map(([name, rows]) => new File([rows.map((row) => row.join(",")).join("\n")], name));
const opened = async (tables: Tables) => {
  const file = await combinedLogFile(files(tables)), rows = (await file.text()).trim().split("\n").map((line) => line.split(","));
  return { name: file.name, header: rows[0], rows: rows.slice(1), log: combinedLogOf(file)!, stepsOf: (id: string) => rows.filter((row) => row[0] === id).map((row) => row[1]) };
};

const SHOP: Tables = {
  "orders.csv": [["id", "customer_id", "ordered_at", "clerk", "currency"], ...upTo(60).map((n) => [`${n}`, `${n % 9 + 1}`, day(n, 9), n % 2 ? "ana" : "bob", "EUR"])],
  "deliveries.csv": [["id", "order_id", "delivery_date", "carrier"], ...upTo(70).map((n) => [`${500 + n}`, `${(n - 1) % 60 + 1}`, day((n - 1) % 60 + (n > 60 ? 6 : 4)), n % 3 ? "DHL" : "UPS"])],
  "invoices.csv": [["id", "order_id", "created_at", "total"], ...upTo(55).map((n) => [`${900 + n}`, `${n}`, day(n + 6, 7), `${n * 10}`])],
  "payments.csv": [["id", "invoice_id", "paid_at"], ...upTo(50).map((n) => [`${n}`, `${900 + n}`, day(n + 20, 12)])],
  "customers.csv": [["id", "name", "customer_since"], ...upTo(10).map((n) => [`${n}`, `Shop ${n}`, day(-900 - n)])],
};

describe("round LM-C74: a table for each step", () => {
  it("opens orders, deliveries, invoices and payments as one log of the orders", async () => {
    const { header, rows, stepsOf, log, name } = await opened(SHOP);
    expect(name).toBe("orders and 4 more.csv");
    expect(header.slice(0, 4)).toEqual(["order_id", "Activity", "Timestamp", "Resource"]);
    expect(rows).toHaveLength(60 + 70 + 55 + 50);
    expect(stepsOf("1")).toEqual(["Order", "Delivery", "Delivery", "Invoice created", "Payment"]);
    expect(stepsOf("58")).toEqual(["Order", "Delivery"]);
    // The order's columns on each of its steps, a delivery's on its own; its customer by name; who took it as the resource.
    const at = (row: string[], column: string) => row[header.indexOf(column)], first = rows.filter((row) => row[0] === "1");
    expect(first.map((row) => at(row, "currency"))).toEqual(["EUR", "EUR", "EUR", "EUR", "EUR"]);
    expect(first.map((row) => at(row, "carrier"))).toEqual(["", "DHL", "DHL", "", ""]);
    expect(first.map((row) => at(row, "Resource"))).toEqual(["ana", "", "", "", ""]);
    expect(at(first[0], "Customer name")).toBe("Shop 2");
    const text = combinedNotice(log);
    expect(text).toContain("put together from 4 tables, every date in them a step of its “order_id”: “Order” from orders.csv (60 rows); “Delivery” from deliveries.csv (70 rows)");
    expect(text).toContain("“Payment” from payments.csv (50 rows, by “invoice_id” through invoices.csv)");
    expect(text).toContain("the columns of customers.csv");
  });

  it("puts a day without a time after the steps before it that day", async () => {
    const { rows, log } = await opened({
      "orders.csv": [["order_id", "ordered_at"], ...upTo(40).map((n) => [`A${n}`, day(n, 9)])],
      "shipments.csv": [["shipment_id", "order_id", "shipped_on"], ...upTo(40).map((n) => [`${n}`, `A${n}`, day(n === 5 ? n : n + 2)])],
    });
    expect(rows.filter((row) => row[0] === "A5").map((row) => row.slice(1, 3))).toEqual([["Order", "2025-01-06 09:15:00"], ["Shipment", "2025-01-06 09:15:00"]]);
    expect(combinedNotice(log)).toContain("1 date without a time of day stands right after the steps before it that day.");
  });

  it("finds the cases where the order names its invoice, and in German", async () => {
    const reverse = await opened({
      "invoices.csv": [["invoice_no", "invoice_date", "paid_on"], ...upTo(40).map((n) => [`RE-${900 + n}`, day(n + 4), day(n + 20)])],
      "orders.csv": [["order_no", "invoice_no", "ordered_on"], ...upTo(40).map((n) => [`SO-${n}`, `RE-${900 + n}`, day(n)])],
    });
    expect(reverse.header[0]).toBe("order_no");
    expect(reverse.stepsOf("SO-1")).toEqual(["Order", "Invoice", "Invoice paid"]);
    const german = await opened({
      "Auftraege.csv": [["Auftragsnr", "Kunde", "Auftragsdatum"], ...upTo(40).map((n) => [`${7000 + n}`, `K${n % 7}`, `${two(n % 28 + 1)}.03.2025`])],
      "Lieferungen.csv": [["Liefernr", "Auftragsnr", "Lieferdatum"], ...upTo(60).map((n) => [`${100 + n}`, `${7000 + (n - 1) % 40 + 1}`, `${two(n % 28 + 1)}.04.2025`])],
      "Rechnungen.csv": [["Rechnungsnr", "Auftragsnr", "Rechnungsdatum"], ...upTo(40).map((n) => [`${n}`, `${7000 + n}`, `${two(n % 28 + 1)}.05.2025`])],
    });
    expect(german.stepsOf("7030")).toEqual(["Auftrag", "Lieferung", "Rechnung"]);
  });

  it("keeps a hospital's stay as the case, and its patients' birth dates as no step", async () => {
    const { header, log } = await opened({
      "patients.csv": [["patient_id", "birth_date", "sex"], ...upTo(30).map((n) => [`P${n}`, `19${50 + n % 40}-03-04`, n % 2 ? "f" : "m"])],
      "admissions.csv": [["admission_id", "patient_id", "admitted_at", "discharged_at"], ...upTo(50).map((n) => [`A${100 + n}`, `P${n % 30 + 1}`, day(n, 8), day(n + 6, 16)])],
      "surgeries.csv": [["surgery_id", "admission_id", "performed_at", "surgeon"], ...upTo(40).map((n) => [`${n}`, `A${100 + n}`, day(n + 2, 11), `Dr ${n % 4}`])],
    });
    expect(header[0]).toBe("admission_id");
    expect(header).toContain("birth_date");
    expect(log.steps!.tables.map((table) => table.steps)).toEqual([["Admission", "Admission discharged"], ["Surgery performed"]]);
  });

  it("reads SAP's documents by their tables, also where every number is a VBELN", async () => {
    const { stepsOf } = await opened({
      "VBAK.csv": [["VBELN", "ERDAT", "ERZET", "ERNAM", "KUNNR"], ...upTo(40).map((n) => [`${4900 + n}`, sap(n), "081500", "KIM", `C${n % 6}`])],
      "LIPS.csv": [["VBELN", "POSNR", "VGBEL", "MATNR"], ...upTo(80).map((n) => [`${80000 + Math.ceil(n / 2)}`, `${n % 2 + 1}`, `${4900 + Math.ceil(n / 2)}`, `M${n % 4}`])],
      "LIKP.csv": [["VBELN", "ERDAT", "WADAT_IST"], ...upTo(40).map((n) => [`${80000 + n}`, sap(n + 2), n % 5 ? sap(n + 4) : "00000000"])],
      "VBRK.csv": [["VBELN", "FKDAT", "NETWR"], ...upTo(38).map((n) => [`${90000 + n}`, sap(n + 6), "9"])],
      "VBRP.csv": [["VBELN", "POSNR", "AUBEL"], ...upTo(76).map((n) => [`${90000 + Math.ceil(n / 2)}`, `${n % 2 + 1}`, `${4900 + Math.ceil(n / 2)}`])],
    });
    expect(stepsOf("4901")).toEqual(["Sales order created", "Delivery created", "Delivery goods issue", "Invoice"]);
    // No goods issue yet: SAP's empty date.
    expect(stepsOf("4905")).toEqual(["Sales order created", "Delivery created", "Invoice"]);
  });

  it("adds payments to an event log, and leaves tables that share nothing alone", async () => {
    const { stepsOf } = await opened({
      "events.csv": [["case_id", "activity", "timestamp"], ...upTo(200).map((n) => [`${(n - 1) % 50 + 1}`, ["Register", "Check", "Decide", "Close"][Math.floor((n - 1) / 50)], day((n - 1) % 50 + Math.floor((n - 1) / 50) * 3, 9)])],
      "payments.csv": [["payment_id", "case_id", "paid_at"], ...upTo(70).map((n) => [`${n}`, `${(n - 1) % 50 + 1}`, day(n % 50 + 14, 9)])],
    });
    expect(stepsOf("30")).toEqual(["Register", "Check", "Decide", "Close", "Payment"]);
    await expect(opened({
      "products.csv": [["id", "name", "created_at"], ...upTo(20).map((n) => [`${n}`, `p${n}`, day(n)])],
      "machines.csv": [["id", "label", "installed_on"], ...upTo(20).map((n) => [`${n}`, `m${n}`, day(n)])],
    })).rejects.toThrow(/could not be added/);
  });

  it("takes the states of a status history as its steps", async () => {
    for (const [state, when] of [["status", "changed_at"], ["to_status", "created_at"], ["new_value", "date"]]) {
      const { stepsOf, header } = await opened({
        "orders.csv": [["id", "customer", "created_at"], ...upTo(50).map((n) => [`${n}`, `C${n % 7}`, day(n, 8)])],
        "payments.csv": [["id", "order_id", "paid_at"], ...upTo(50).map((n) => [`${n}`, `${n}`, day(n + 4, 8)])],
        "status_history.csv": [["id", "order_id", state, when, "changed_by"], ...upTo(150).map((n) => [`${n}`, `${(n - 1) % 50 + 1}`, ["new", "packed", "shipped"][Math.floor((n - 1) / 50)], day((n - 1) % 50 + 1 + Math.floor((n - 1) / 50) * 2, 10), n % 2 ? "ana" : "bob"])],
      });
      expect(stepsOf("3")).toEqual(["Order created", "new", "packed", "Payment", "shipped"]);
      expect(header).toContain("Resource");
    }
  });

  it("opens the sheets of a workbook the same way", () => {
    const table = sheetsTable(Object.entries(SHOP).map(([name, rows]) => ({ name: name.replace(".csv", ""), hidden: false, rows })));
    expect(table.rows).toBe(235);
    expect(table.others).toEqual([]);
    expect(table.steps!.tables.map((entry) => entry.name)).toEqual(["the sheet “orders”", "the sheet “deliveries”", "the sheet “invoices”", "the sheet “payments”"]);
  });

  it("names a table's rows and the steps of its dates", () => {
    expect(["sales_orders_2024.csv", "Deliveries.xlsx", "tblInvoices.csv", "EKKO.csv", "Bestellungen.csv"].map(tableNoun)).toEqual(["Sales order", "Delivery", "Invoice", "Purchase order", "Bestellung"]);
    expect([["invoice_date", "Invoice"], ["created_at", "Invoice"], ["approved_at", "Order"], ["shipped_on", "Shipment"]].map(([column, noun]) => tableStepName(column, noun))).toEqual(["Invoice", "Invoice created", "Order approved", "Shipment"]);
  });
});

describe("round LM-C74: JSON with a list for each step", () => {
  const at = (days: number, hour = 8) => new Date(Date.UTC(2025, 0, 1 + days, hour)).toISOString();
  const orders = upTo(40).map((n) => ({ orderNumber: 5000 + n, customer: { country: n % 2 ? "DE" : "AT" }, createdAt: at(n), payments: [{ paidAt: at(n + 1), method: "card" }], shipments: upTo(n % 4 ? 1 : 2).map((k) => ({ shippedAt: at(n + 1 + k), carrier: "DHL" })), returns: n % 10 ? [] : [{ returnedAt: at(n + 9) }] }));
  const read = async (text: string, name: string) => { const file = (await jsonRecordsTable(new File([text], name)))!, rows = (await file.text()).trim().split("\n").map((line) => line.split(",")); return { rows, header: rows[0], note: jsonTableNote(file), stepsOf: (id: string) => rows.filter((row) => row[0] === id).map((row) => row[1]) }; };

  it("makes steps of the dated lists each record holds", async () => {
    const { header, stepsOf, note } = await read(JSON.stringify(orders), "orders_api.json");
    expect(header).toEqual(["orderNumber", "Activity", "Timestamp", "customer.country", "method", "carrier"]);
    expect(stepsOf("5001")).toEqual(["Order created", "Payment", "Shipment"]);
    expect(stepsOf("5020")).toEqual(["Order created", "Payment", "Shipment", "Shipment", "Return"]);
    expect(jsonTableNoteText(note!)).toBe("This log was put together from 4 tables, every date in them a step of its “orderNumber”: “Order created” from orders_api.json (40 rows); “Payment” from “payments” (40 rows); “Shipment” from “shipments” (50 rows); “Return” from “returns” (4 rows).");
  });

  it("also a line each, as MongoDB writes them", async () => {
    const mongo = orders.map(({ createdAt, payments, ...order }) => JSON.stringify({ _id: { $oid: String(order.orderNumber).padStart(24, "0") }, ...order, createdAt: { $date: createdAt }, payments: payments.map((payment) => ({ ...payment, paidAt: { $date: payment.paidAt } })) }));
    const { header, stepsOf } = await read(mongo.join("\n"), "orders.jsonl");
    expect(header).toContain("Order id");
    expect(stepsOf("5001")).toEqual(["Order created", "Payment", "Shipment"]);
  });

  it("joins the lists of one document by their ids, and reads a parcel's tracking inside its shipment", async () => {
    const dump = await read(JSON.stringify({ orders: upTo(40).map((id) => ({ id, created_at: at(id), region: "North" })), shipments: upTo(40).map((n) => ({ id: 900 + n, order_id: n, shipped_at: at(n + 3) })) }), "dump.json");
    expect(dump.stepsOf("7")).toEqual(["Order created", "Shipment"]);
    const tracked = orders.map((order) => ({ ...order, shipments: order.shipments.map((shipment, k) => ({ id: `S${order.orderNumber}-${k}`, ...shipment, tracking: ["Picked up", "Delivered"].map((event, step) => ({ event, at: new Date(Date.parse(shipment.shippedAt) + (step + 1) * 3_600_000).toISOString() })) })) }));
    expect((await read(JSON.stringify({ orders: tracked }), "o.json")).stepsOf("5001")).toEqual(["Order created", "Payment", "Shipment", "Picked up", "Delivered"]);
  });

  it("reads an order's status history among its payments", async () => {
    const { stepsOf } = await read(JSON.stringify(orders.map(({ orderNumber, createdAt, payments }, n) => ({ orderNumber, createdAt, payments, statusHistory: ["new", "packed", "sent"].map((status, k) => ({ status, changedAt: at(n + 1 + 2 * k, 10) })) }))), "o.json");
    expect(stepsOf("5001")).toEqual(["Order created", "new", "Payment", "packed", "sent"]);
  });

  it("leaves a ticket's history the log it is", async () => {
    const tickets = upTo(30).map((n) => ({ id: `T-${n}`, created_at: at(n), history: ["Open", "Resolved", "Closed"].map((status, k) => ({ status, changed_at: at(n + k) })), comments: [{ text: "hi", created_at: at(n + 1) }] }));
    const { note } = await read(JSON.stringify({ tickets }), "tickets.json");
    expect(note).toMatchObject({ records: 90, nested: { key: "history", cases: 30 } });
    expect(note!.steps).toBeUndefined();
  });
});

describe("round LM-C74: what is no finding", () => {
  const NAMES = ["Open", "Work", "Closed"], START = Date.UTC(2025, 0, 6, 8);
  /** 120 cases of 4 to 13 days; those with a reason of "Parking" as long as the others that have one, those without ("EMPTY") quick. */
  const log = (extra: (index: number, days: number) => Record<string, string>) => upTo(120).map((n) => {
    const empty = n % 2 === 0, days = empty ? 2 + n % 3 : 20 + n % 9, iso = (at: number) => new Date(START + n * 3_600_000 + at * DAY * 1000).toISOString();
    return { case_id: `C${n}`, attributes: {}, events: NAMES.map((_, activity) => ({ activity, timestamp: iso(days * activity / 2), resource: "ana", attributes: extra(n, days) })) };
  }) as unknown as Trace[];

  it("writes years as years", () => {
    expect([400 * DAY, 2 * 365.25 * DAY, 2254.8 * DAY].map(formatDuration)).toEqual(["400.0d", "2.0y", "6.2y"]);
  });

  it("knows a value that stands for none", () => {
    expect(["EMPTY", "n/a", "NULL", "-", "(blank)", "None", " "].every(saysNothing)).toBe(true);
    expect(["none", "unknown", "Unassigned", "0", "No"].some(saysNothing)).toBe(false);
  });

  it("does not tell “EMPTY”, nor every other value beside it, as what goes with longer cases", () => {
    const traces = log((n) => ({ Reason: n % 2 === 0 ? "EMPTY" : n % 4 === 1 ? "Parking" : "Speed" }));
    expect(durationStandOuts(traces, attributeBreakdowns(traces), NAMES).filter((item) => item.key === "Reason")).toEqual([]);
  });

  it("does not tell a column that holds how long the case took", () => {
    const traces = log((_, days) => ({ "Throughput days": String(days) })), column = attributeBreakdowns(traces).find((entry) => entry.key === "Throughput days")!;
    expect(column.restates).toBe("duration");
    expect(durationStandOuts(traces, attributeBreakdowns(traces), NAMES).filter((item) => item.key === "Throughput days")).toEqual([]);
  });

  it("gives no outcome as why cases are late", () => {
    const why = (key: string) => {
      const traces = log((n, days) => ({ Due: new Date(START + n * 3_600_000 + 10 * DAY * 1000).toISOString(), [key]: days > 10 ? "yes" : "no" })), cases = wholly(logCasesSlices(traces, NAMES, null));
      const [result] = wholly(targetsOfLogSlices(cases, caseTargets(withDueTarget([], "event:Due", null), null), calendarSeconds));
      return wholly(lateWhySlices(cases.table, result, calendarSeconds))?.often?.label;
    };
    expect(why("SLA breached")).toBeUndefined();
    expect(why("Is late")).toBeUndefined();
    // Named for something else, it may be the cause.
    expect(why("From template")).toBe("From template");
  });
});
