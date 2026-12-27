import { describe, expect, it } from "vitest";
import { csvHeaderNames, csvRecords } from "../src/app-logic";
import { combinedLogFile, combinedLogOf, combinedNotice, processFiles, standInFiles } from "../src/combined-log";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { changeLogColumns } from "../src/csv-activity-join";
import { fileWithJsonCells } from "../src/csv-json-cells";
import { fileWithTimeRanges, timeRangesText } from "../src/csv-time-ranges";
import { recordOf, flattenRecord } from "../src/json-table";
import { pickedProcess, processPick, programLogSlices, programText, type ProgramLog } from "../src/program-logs";
import type { ProgramTable } from "../src/program-tables";
import { readyTableAhead } from "../src/readied-table";
import { keepsVersions, validityOf } from "../src/record-versions";
import { wholly } from "../src/slices";
import { stepsReadTogether } from "../src/csv-step-marks";
import { sheetsTable } from "../src/xlsx-table";

// Round LM-C229: more programs' databases, the other processes in them, and tables that keep every version of a record.
const table = (name: string, columns: string, rows: ReadonlyArray<ReadonlyArray<string | number>>): ProgramTable =>
  ({ name, columns: columns.split(" "), count: rows.length, rows: () => rows.map((row) => row.map(String)) });
const read = (tables: ProgramTable[], kind?: string): ProgramLog | null => wholly(programLogSlices(tables, kind));
const lines = (log: ProgramLog | null) => log!.parts.join("").trim().split("\n");
const steps = (log: ProgramLog | null, id: string) => lines(log).filter((line) => line.startsWith(`${id},`)).map((line) => line.split(",")[1]);
const day = (n: number) => `2025-03-${String(n).padStart(2, "0")} 09:00:00`;

describe("round LM-C229: more programs' databases", () => {
  it("OpenProject keeps each version of a work package beside its journal", () => {
    const log = read([
      table("work_packages", "id subject status_id created_at", [[1, "Roof", 2, day(1)], [2, "Door", 1, day(2)]]), table("statuses", "id name", [[1, "New"], [2, "In progress"]]), table("users", "id firstname lastname", [[5, "Ana", "Ruiz"]]),
      table("journals", "id journable_id journable_type data_id version user_id created_at", [[1, 1, "WorkPackage", 11, 1, 5, day(1)], [2, 1, "WorkPackage", 12, 2, 5, day(3)], [3, 1, "WorkPackage", 13, 3, 5, day(4)], [4, 2, "WorkPackage", 14, 1, 5, day(2)], [5, 1, "WikiPage", 12, 4, 5, day(6)]]),
      table("work_package_journals", "id status_id assigned_to_id", [[11, 1, ""], [12, 1, 5], [13, 2, 5], [14, 1, ""]])]);
    expect(log!.program).toBe("OpenProject");
    expect(steps(log, "1")).toEqual(["Work package created", "Assigned", "In progress"]);
  });
  it("Moodle's log is each student in a course, with what each step was about", () => {
    const log = read([
      table("mdl_logstore_standard_log", "id eventname contextlevel contextinstanceid courseid userid relateduserid timecreated", [[1, "\\core\\event\\course_viewed", 50, 2, 2, 7, "", 1740787200], [2, "\\mod_quiz\\event\\attempt_started", 70, 31, 2, 7, "", 1740790800], [3, "\\core\\event\\user_loggedin", 10, 1, 0, 7, "", 1740787100], [4, "\\core\\event\\course_viewed", 50, 2, 2, 8, "", 1740787300]]),
      table("mdl_course", "id fullname shortname", [[1, "Site", "S"], [2, "Statistics", "STAT"]]), table("mdl_user", "id firstname lastname", [[7, "Ana", "Ruiz"], [8, "Bo", "Lind"]]),
      table("mdl_course_modules", "id course module instance", [[31, 2, 9, 4]]), table("mdl_modules", "id name", [[9, "quiz"]]), table("mdl_quiz", "id name", [[4, "Test 1"]])]);
    expect(log).toMatchObject({ program: "Moodle", cases: 2, rows: 3 });
    expect(lines(log)[0]).toBe("Case ID,Activity,Timestamp,Resource,Part of the course,Student,Course");
    expect(lines(log)[2]).toMatch(/^7,Quiz attempt started,.*,Test 1,Ana Ruiz,Statistics$/);
  });
  it("Shopware's states are those of the order, its payment and its delivery", () => {
    const id = (n: number) => `0x${"AB".repeat(15)}0${n}`, log = read([
      table("order", "id order_number order_date_time amount_total", [[id(1), "10001", day(1), 50], [id(2), "10002", day(2), 20]]), table("order_transaction", "id order_id", [[id(3), id(1)]]),
      table("state_machine_state", "id technical_name", [[id(4), "open"], [id(5), "paid"], [id(6), "in_progress"]]),
      table("state_machine_history", "id entity_name referenced_id from_state_id to_state_id user_id created_at", [[id(7), "order_transaction", id(3), id(4), id(5), "", day(2)], [id(8), "order", id(1), id(4), id(6), "", day(3)]])]);
    expect(steps(log, "10001")).toEqual(["Order placed", "Payment: Paid", "Order: In progress"]);
  });
});

const erp = (order: string, party: string, papers: ReadonlyArray<readonly [name: string, column: string]>, id: string) => [
  table(`tab${order}`, `name creation docstatus ${party} owner`, [[`${id}-1`, day(1), 1, "Acme", "a@x"], [`${id}-2`, day(2), 0, "Globex", "a@x"]]),
  ...papers.flatMap(([name, column], at) => [table(`tab${name} Item`, `name parent ${column}`, [[at, `${name}-1`, `${id}-1`]]), table(`tab${name}`, "name creation docstatus owner", [[`${name}-1`, day(5 + at), 1, "b@x"]])]),
];
const sales = erp("Sales Order", "customer", [["Delivery Note", "against_sales_order"], ["Sales Invoice", "sales_order"]], "SO"), purchases = erp("Purchase Order", "supplier", [["Purchase Receipt", "purchase_order"], ["Purchase Invoice", "purchase_order"]], "PO");

describe("round LM-C229: another process in the same tables", () => {
  it("says that ERPNext's purchases stand beside its sales, and reads them when asked", () => {
    const log = read([...sales, ...purchases]);
    expect(steps(log, "SO-1")).toEqual(["Sales order created", "Delivered", "Invoiced"]);
    expect(log!.also).toEqual([{ kind: "purchase order", many: "purchase orders" }]);
    expect(programText(log!, log!.used)).toContain("paid. The purchase orders in it can be opened instead. Read from the tables");
    const other = read([...sales, ...purchases], pickedProcess(processPick("purchase order")));
    expect(steps(other, "PO-1")).toEqual(["Purchase order created", "Goods received", "Invoice received"]);
    expect(other!.also).toEqual([{ kind: "sales order", many: "sales orders" }]);
  });
  it("names none where the other tables are empty or not there", () => {
    expect(read(sales)!.also).toBeUndefined();
    expect(read([...sales, ...purchases.map((one) => ({ ...one, count: 0, rows: () => [] }))])!.also).toBeUndefined();
    // Asked for what is not there, it opens what is.
    expect(steps(read(sales, "purchase order"), "SO-1")).toHaveLength(3);
  });
  it("tells the kinds of records in an application's history, one table or several", () => {
    const users = table("users", "id name", [[1, "Ana Ruiz"]]), change = (id: number, type: string, item: number, from: string, to: string, at: number) => [id, type, item, from ? "update" : "create", 1, `{"status":["${from}","${to}"]}`, day(at)];
    const rows = ["Order", "SupplyContract"].flatMap((type, t) => [1, 2, 3].slice(t).flatMap((item) => [change(1, type, item, "", "open", item), change(2, type, item, "open", "paid", item + 4)]));
    const versions = [users, table("versions", "id item_type item_id event whodunnit object_changes created_at", rows)], log = read(versions);
    expect(log).toMatchObject({ cases: 3, also: [{ kind: "supply contract", many: "supply contracts" }] });
    expect(read(versions, "supply contract")).toMatchObject({ cases: 2, also: [{ kind: "order", many: "orders" }] });
    const history = (name: string, ids: number[]) => table(name, "id status history_id history_date history_type", ids.flatMap((id) => [[id, "open", id, day(id), "+"], [id, "paid", id + 10, day(id + 4), "~"]])), django = [history("shop_historicalorder", [1, 2, 3]), history("shop_historicalcategory", [1, 2])];
    expect(read(django)).toMatchObject({ cases: 3, also: [{ kind: "category", many: "categories" }] });
    expect(read(django, "category")).toMatchObject({ cases: 2, also: [{ kind: "order", many: "orders" }] });
  });
  it("opens the other from a workbook's sheets and from files", async () => {
    const sheets = [...sales, ...purchases].map(({ name, columns, rows }) => ({ name, hidden: false, rows: [[...columns], ...[...rows()].map((row) => [...row])] }));
    expect(sheetsTable(sheets).program?.also).toHaveLength(1);
    expect(sheetsTable(sheets, processPick("purchase order")).csv).toContain("PO-1,Goods received");
    const files = [...sales, ...purchases].map(({ name, columns, rows }) => new File([[columns, ...rows()].map((row) => row.join(",")).join("\n")], `${name}.csv`));
    const info = combinedLogOf(await combinedLogFile(files))!;
    expect(combinedNotice(info)).toContain("The purchase orders in them can be opened instead.");
    expect(combinedNotice({ ...info, given: undefined })).not.toContain("instead");
    const again = await combinedLogFile(standInFiles(processFiles(info, "purchase order"))!);
    expect(await again.text()).toContain("PO-1,Goods received");
    expect(combinedNotice(combinedLogOf(again)!)).toContain("The sales orders in them");
  });
});

const sample = (text: string) => { const [header, ...rows] = csvRecords(text, false, Number.POSITIVE_INFINITY).map((record) => csvHeaderNames(record, ",")); return { names: header, rows }; };
/** Three orders, each written once more whenever anything in it changed: the amount of each before it was approved. */
const versions = (from: string, to: string, more = "") => `OrderID,Status,Amount,Owner,ModifiedBy,${from},${to}${more}\n${[1, 2, 3, 4].flatMap((id) => [["Draft", 10], ["Draft", 12], ["Approved", 12], ["Paid", 12]].map(([status, amount], at) => `${id},${status},${amount},Ana Ruiz,${at % 2 ? "Bo Lind" : "Cy Park"},${day(id + at * 2)},${at < 3 ? day(id + at * 2 + 2) : ""}${more && ",x"}`)).join("\n")}\n`;
const opened = async (text: string) => {
  const { names, rows } = sample(text), roles = guessedCsvRoles(names, rows), file = new File([text], "orders.csv");
  const table = await readyTableAhead({ file, picked: file, header: names.join(","), sample: text, truncated: false, delimiter: ",", joinSteps: true, options: { delimiter: ",", ...roles }, miningOptions: roles } as unknown as Parameters<typeof readyTableAhead>[0], () => true);
  return { roles, table: table! };
};

describe("round LM-C229: every version of a record", () => {
  it("knows the columns that say from when until when a version held", () => {
    expect(validityOf(["id", "ValidFrom", "ValidTo"])).toEqual({ from: "ValidFrom", to: "ValidTo" });
    expect(validityOf(["dbt_scd_id", "dbt_valid_to", "dbt_valid_from"])).toEqual({ from: "dbt_valid_from", to: "dbt_valid_to" });
    expect(validityOf(["VERSIONS_STARTTIME", "VERSIONS_ENDTIME"])?.from).toBe("VERSIONS_STARTTIME");
    expect(validityOf(["Gültig ab", "Gültig bis"])?.from).toBe("Gültig ab");
    expect(validityOf(["start_time", "end_time"])).toBeNull();
  });
  it("takes the time a state began, and only the versions that change it", async () => {
    const { roles, table } = await opened(versions("ValidFrom", "ValidTo"));
    expect(roles).toMatchObject({ caseColumn: "OrderID", activityColumn: "Status", timestampColumn: "ValidFrom", resourceColumn: "ModifiedBy" });
    const rows = sample(await table.file.text()).rows;
    expect(rows).toHaveLength(12);
    expect(rows.slice(0, 3).map((row) => row[1])).toEqual(["Draft", "Approved", "Paid"]);
    expect(stepsReadTogether(table.picked)?.text).toBe("Each row is a version of its record, written whenever something in it changed; only those that change its “Status” are steps (12 of 16).");
  });
  it("leaves alone what is done again and what changes in every row", async () => {
    const names = ["doc", "action", "version"], rows = [["1", "Reviewed", "1"], ["1", "Reviewed", "2"]];
    expect(keepsVersions(names, rows, { id: "doc", step: "action" })).toBe(false);
    expect(keepsVersions(["doc", "status", "version"], rows, { id: "doc", step: "status" })).toBe(true);
    expect(keepsVersions(["doc", "status", "version"], rows.map(([doc, status]) => [doc, status, "1"]), { id: "doc", step: "status" })).toBe(false);
    expect(keepsVersions(["id", "status", "op"], [["1", "a", "c"], ["1", "a", "u"]], { id: "id", step: "status" })).toBe(true);
    const all = versions("ValidFrom", "ValidTo").split("\n").filter((line) => !/,Draft,12/.test(line)).join("\n"), { table } = await opened(all);
    expect(stepsReadTogether(table.picked)).toBeNull();
  });
  it("reads the record out of a change that a database sent", () => {
    const flat = (item: unknown) => Object.fromEntries(flattenRecord(recordOf(item as Parameters<typeof recordOf>[0])!));
    const change = { before: null, after: { id: 1, status: "Draft" }, source: { ts_ms: 1744618439700, table: "orders" }, op: "c", ts_ms: 1744618440000 };
    expect(flat(change)).toEqual({ id: "1", status: "Draft", __op: "c", __ts_ms: "1744618439700", __table: "orders" });
    expect(flat({ schema: { type: "struct" }, payload: change })).toMatchObject({ id: "1", status: "Draft" });
    expect(flat({ ...change, op: "d", before: change.after, after: null })).toMatchObject({ id: "1", __op: "d" });
    expect(flat({ database: "shop", table: "orders", type: "update", ts: 1744618440, data: { id: 1, status: "Paid" }, old: { status: "Draft" } })).toEqual({ id: "1", status: "Paid", __op: "update", __ts: "1744618440", __table: "orders" });
    expect(flat({ data: { id: 1 }, metadata: { operation: "insert", timestamp: "2025-04-14T08:14:00Z", "table-name": "orders" } })).toMatchObject({ id: "1", __table: "orders" });
    // A case with what happened before and after it is none.
    expect(flat({ id: 7, before: { a: 1 }, after: { b: 2 } })).toHaveProperty("after.b");
  });
  it("does not read a row's old record beside the new one", async () => {
    const cell = (value: object) => `"${JSON.stringify(value).replace(/"/g, '""')}"`, text = `id,op,ts,record,old_record\n${[1, 2, 3].map((id) => `${id},UPDATE,${day(id)},${cell({ status: "Paid", amount: id })},${cell({ status: "Draft", amount: id })}`).join("\n")}\n`;
    const read = await fileWithJsonCells(new File([text], "record_version.csv"), text, false);
    expect((await read!.text()).split("\n")[0]).toBe("id,op,ts,status,amount,old_record");
  });
  it("reads a period that has no end yet in any of the first rows", async () => {
    const text = `id,status,sys_period\n${[1, 2, 3, 4].map((id) => `${id},Paid,"[""${day(id)}+00"",)"`).join("\n")}\n`, read = await fileWithTimeRanges(new File([text], "orders.csv"), text, false);
    expect((await read!.text()).split("\n")[1]).toBe(`1,Paid,${day(1)}+00,`);
    expect(timeRangesText(read)).toContain("and no end yet.");
  });
});

describe("round LM-C229: histories that tell only what a field became", () => {
  const history = (names: string[], fields: string[]) => changeLogColumns(names, [1, 2, 3, 4].flatMap((id) => fields.map((field, at) => [String(id), field, `v${at}`, day(id)])));
  it("reads the field with the state of HubSpot's, Zendesk's and Jira's", () => {
    expect(history(["Object ID", "Property name", "Property value", "Change date"], ["dealstage", "amount"])).toMatchObject({ field: "Property name", value: "Property value", preferred: "dealstage" });
    expect(history(["ticket_id", "field_name", "value", "updated"], ["priority", "status"])).toMatchObject({ field: "field_name", value: "value", preferred: "status" });
    expect(history(["deal_id", "name", "value", "timestamp"], ["amount", "hs_pipeline_stage"])).toMatchObject({ field: "name", preferred: "hs_pipeline_stage" });
  });
  it("leaves measurements alone", () => {
    expect(history(["machine", "name", "value", "time"], ["temperature", "pressure"])).toBeNull();
  });
  it("takes the value a deal entered as its step", () => {
    const text = `deal_id,value,date_entered,source,source_id\n${[1, 2, 3, 4, 5].flatMap((id) => [990, 991, 992].map((stage, at) => `${id},${stage},${day(id + at)},CRM_UI,userId:${1 + (id + at) % 5}`)).join("\n")}\n`, { names, rows } = sample(text);
    expect(guessedCsvRoles(names, rows)).toMatchObject({ caseColumn: "deal_id", activityColumn: "value", timestampColumn: "date_entered" });
  });
});
