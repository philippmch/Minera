import { describe, expect, it } from "vitest";
import { combinedLogFile, combinedLogOf, combinedNotice } from "../src/combined-log";
import { fileWithStepTexts } from "../src/csv-step-texts";
import { programLogSlices, programTablesOf, programText, type ProgramLog } from "../src/program-logs";
import type { ProgramTable } from "../src/program-tables";
import { wholly } from "../src/slices";

// Round LM-C228: a program's database is read by what its tables mean, an application's by the history it keeps.
const table = (name: string, columns: string, rows: ReadonlyArray<ReadonlyArray<string | number>>): ProgramTable =>
  ({ name, columns: columns.split(" "), count: rows.length, rows: () => rows.map((row) => row.map(String)) });
const read = (...tables: ProgramTable[]): ProgramLog | null => wholly(programLogSlices(tables));
const lines = (log: ProgramLog | null) => log!.parts.join("").trim().split("\n");
const steps = (log: ProgramLog | null, id: string) => lines(log).filter((line) => line.startsWith(`${id},`)).map((line) => line.split(",")[1]);
const day = (n: number) => `2025-03-${String(n).padStart(2, "0")} 09:00:00`;

const redmine = [
  table("issues", "id tracker_id project_id subject due_date status_id assigned_to_id priority_id author_id created_on updated_on", [[1, 1, 1, "Login, broken", "", 5, 2, 4, 1, day(1), day(9)], [2, 1, 1, "Slow list", "2025-04-01", 2, 2, 4, 1, day(2), day(5)]]),
  table("journals", "id journalized_id journalized_type user_id notes created_on", [[1, 1, "Issue", 2, "", day(3)], [2, 1, "Issue", 2, "only a note", day(4)], [3, 1, "Issue", 1, "", day(9)], [4, 2, "Issue", 1, "", day(4)], [5, 2, "Issue", 2, "", day(5)]]),
  table("journal_details", "id journal_id property prop_key old_value value", [[1, 1, "attr", "status_id", 1, 2], [2, 1, "attr", "assigned_to_id", "", 2], [3, 3, "attr", "status_id", 2, 5], [4, 4, "attr", "assigned_to_id", "", 2], [5, 5, "attr", "status_id", 1, 2]]),
];
const names = [
  table("issue_statuses", "id name is_closed", [[1, "New", 0], [2, "In Progress", 0], [5, "Closed", 1]]),
  table("users", "id login firstname lastname", [[1, "ana", "Ana", "Ruiz"], [2, "bo", "Bo", "Lind"]]),
  table("projects", "id name", [[1, "Webshop"]]),
];

describe("round LM-C228: programs' databases", () => {
  it("reads Redmine's issues with their statuses, persons and projects by name", () => {
    const log = read(...redmine, ...names, table("wiki_pages", "id title", [[1, "Start"]]));
    expect(log).toMatchObject({ program: "Redmine", cases: 2, rows: 6, main: ["issues", "journals", "journal_details"] });
    expect(log!.used).not.toContain("wiki_pages");
    expect(lines(log)[0]).toBe("Case ID,Activity,Timestamp,Resource,Project,Assigned to,Due date,Subject");
    expect(steps(log, "1")).toEqual(["Issue created", "In Progress", "Closed"]);
    expect(steps(log, "2")).toEqual(["Issue created", "Assigned", "In Progress"]);
    expect(lines(log)[1]).toContain('Ana Ruiz,Webshop');
    expect(lines(log)[1]).toContain('"Login, broken"');
  });
  it("numbers the steps where the list of statuses is missing, and says which table has their names", () => {
    const log = read(...redmine)!;
    expect(steps(log, "1")).toEqual(["Issue created", "Status 2", "Status 5"]);
    expect(programText(log, log.used)).toContain("The names of its numbered steps are in the table “issue_statuses”");
  });
  it("finds a shop's tables behind any prefix and names its states in one language", () => {
    const log = read(
      table("shop_orders", "id_order reference id_customer current_state date_add", [[1, "ABC", 7, 4, day(1)], [2, "ABD", 8, 2, day(1)]]),
      table("shop_order_history", "id_order_history id_employee id_order id_order_state date_add", [[1, 0, 1, 2, day(1)], [2, 0, 1, 4, day(3)], [3, 0, 2, 2, day(2)]]),
      table("shop_order_state_lang", "id_order_state id_lang name", [[2, 1, "Payment accepted"], [2, 2, "Paiement accepté"], [4, 1, "Shipped"], [4, 2, "Expédié"]]));
    expect(log!.program).toBe("PrestaShop");
    expect([...new Set(lines(log).slice(1).map((line) => line.split(",")[1]))]).toEqual(["Order placed", "Payment accepted", "Shipped"]);
  });
  it("leaves tables alone that only share a name with a program's", () => {
    expect(read(table("orders", "id customer ordered_at", [[1, "x", day(1)]]), table("order_history", "id order_id status changed_at", [[1, 1, "open", day(1)]]))).toBeNull();
    expect(read(redmine[0], ...names)).toBeNull();
  });
});

describe("round LM-C228: the history an application keeps of its records", () => {
  const users = table("users", "id email name", [[1, "a@x", "Ana Ruiz"], [2, "b@x", "Bo Lind"]]);
  const requests = table("purchase_requests", "id title status vendor_id amount created_at", [[1, "Laptop", "paid", 1, 900, day(1)], [2, "Chair", "approved", 1, 80, day(2)]]), vendors = table("vendors", "id name", [[1, "Acme"]]);
  const wanted = ["Purchase request created", "In review", "Paid"], told = "Each purchase request is a case; its steps are when it was created and each change of its “status”.";
  const check = (log: ProgramLog | null) => {
    expect(steps(log, "1")).toEqual(wanted);
    expect(steps(log, "2")).toEqual(["Purchase request created", "Approved"]);
    expect(log!.told).toBe(told);
    expect(lines(log)[0]).toBe("Case ID,Activity,Timestamp,Resource,Title,Vendor,Amount");
    expect(lines(log)[2]).toBe(`1,In review,${day(3)},Bo Lind,Laptop,Acme,900`);
  };
  it("PaperTrail with its changes as JSON or YAML; other records' changes are left out", () => {
    const columns = "id item_type item_id event whodunnit object_changes created_at", other = [9, "User", 1, "update", 1, '{"email":["a","b"]}', day(5)];
    check(read(users, requests, vendors, table("versions", columns, [[1, "PurchaseRequest", 1, "create", 1, '{"status":[null,"draft"]}', day(1)], [2, "PurchaseRequest", 2, "create", 1, '{"status":[null,"draft"]}', day(2)], [3, "PurchaseRequest", 1, "update", 2, '{"status":["draft","in_review"],"amount":[1,2]}', day(3)], [4, "PurchaseRequest", 1, "update", 2, '{"amount":[1,2]}', day(4)], [5, "PurchaseRequest", 2, "update", 2, '{"status":["draft","approved"]}', day(5)], [6, "PurchaseRequest", 1, "update", 2, '{"status":["in_review","paid"]}', day(6)], other])));
    check(read(users, requests, vendors, table("versions", columns, [[1, "PurchaseRequest", 1, "create", 1, "---\nstatus:\n- \n- draft\n", day(1)], [2, "PurchaseRequest", 2, "create", 1, "---\nstatus:\n-\n- draft\n", day(2)], [3, "PurchaseRequest", 1, "update", 2, "---\nstatus:\n- draft\n- in_review\nupdated_at:\n- 2025-03-01 09:00:00.000000000 Z\n- 2025-03-03 09:00:00.000000000 Z\n", day(3)], [5, "PurchaseRequest", 2, "update", 2, "---\nstatus:\n- draft\n- approved\n", day(5)], [6, "PurchaseRequest", 1, "update", 2, "---\nstatus:\n- in_review\n- paid\n", day(6)]])));
  });
  it("PaperTrail that keeps the record as it was before each change", () => {
    check(read(users, requests, vendors, table("versions", "id item_type item_id event whodunnit object created_at", [[1, "PurchaseRequest", 1, "create", 1, "", day(1)], [2, "PurchaseRequest", 2, "create", 1, "", day(2)], [3, "PurchaseRequest", 1, "update", 2, "---\nid: 1\nstatus: draft\ntitle: Laptop\n", day(3)], [5, "PurchaseRequest", 2, "update", 2, "---\nid: 2\nstatus: draft\n", day(5)], [6, "PurchaseRequest", 1, "update", 2, "---\nid: 1\nstatus: in_review\n", day(6)]])));
  });
  it("Audited, Laravel's two and Django's auditlog", () => {
    const rows = <T,>(row: (id: number, to: string, from: string, who: number, at: string) => T) => [row(1, "draft", "", 1, day(1)), row(2, "draft", "", 1, day(2)), row(1, "in_review", "draft", 2, day(3)), row(2, "approved", "draft", 2, day(5)), row(1, "paid", "in_review", 2, day(6))];
    check(read(users, requests, vendors, table("audits", "id auditable_id auditable_type user_id action audited_changes created_at", rows((id, to, from, who, at) => [1, id, "PurchaseRequest", who, from ? "update" : "create", from ? `{"status":["${from}","${to}"]}` : `{"status":"${to}"}`, at]))));
    check(read(users, requests, vendors, table("audits", "id user_type user_id event auditable_type auditable_id old_values new_values created_at", rows((id, to, from, who, at) => [1, "App\\User", who, from ? "updated" : "created", "App\\Models\\PurchaseRequest", id, from ? `{"status":"${from}"}` : "[]", `{"status":"${to}"}`, at]))));
    check(read(users, requests, vendors, table("activity_log", "id log_name description subject_type subject_id causer_type causer_id properties created_at", rows((id, to, from, who, at) => [1, "default", from ? "updated" : "created", "App\\Models\\PurchaseRequest", id, "App\\User", who, from ? `{"attributes":{"status":"${to}"},"old":{"status":"${from}"}}` : `{"attributes":{"status":"${to}"}}`, at]))));
    const django = read(table("auth_user", "id username first_name last_name", [[1, "ana", "Ana", "Ruiz"], [2, "bo", "Bo", "Lind"]]), { ...requests, name: "buying_purchaserequest" }, { ...vendors, name: "buying_vendor" }, table("django_content_type", "id app_label model", [[7, "buying", "purchaserequest"]]),
      table("auditlog_logentry", "id content_type_id object_pk object_repr action changes timestamp actor_id", rows((id, to, from, who, at) => [1, 7, id, "x", from ? 1 : 0, `{"status":["${from || "None"}","${to}"]}`, at, who])));
    expect(steps(django, "1").slice(1)).toEqual(wanted.slice(1));
    expect(lines(django)[2]).toContain("Bo Lind,Laptop,Acme");
  });
  it("records kept whole for each change: simple-history and Envers", () => {
    const states = [[1, "Laptop", "draft"], [2, "Chair", "draft"], [1, "Laptop", "in_review"], [1, "Laptop 2", "in_review"], [2, "Chair", "approved"], [1, "Laptop 2", "paid"]] as const, days = [1, 2, 3, 4, 5, 6];
    const history = read(users, { ...requests, name: "buying_request" }, vendors, table("buying_historicalrequest", "id title status history_id history_date history_type history_user_id", states.map((row, at) => [...row, at + 1, day(days[at]), at < 2 ? "+" : "~", at < 2 ? 1 : 2])));
    expect(steps(history, "1")).toEqual(["Request created", "In review", "Paid"]);
    const envers = read(users, { ...requests, name: "purchase_request" }, vendors, table("purchase_request_AUD", "id REV REVTYPE title status", states.map(([id, title, status], at) => [id, at + 1, at < 2 ? 0 : 1, title, status])), table("REVINFO", "REV REVTSTMP", days.map((n, at) => [at + 1, Date.parse(`${day(n).replace(" ", "T")}Z`)])));
    expect(steps(envers, "1")).toEqual(wanted);
    expect(lines(envers)[1]).toContain("2025-03-01 09:00:00");
  });
  it("is no log where no status changes", () => {
    expect(read(users, table("versions", "id item_type item_id event whodunnit object_changes created_at", [[1, "User", 1, "update", 1, '{"email":["a","b"]}', day(1)], [2, "User", 1, "update", 1, '{"email":["b","c"]}', day(2)], [3, "User", 2, "update", 1, '{"email":["b","c"]}', day(2)]]))).toBeNull();
  });
});

describe("round LM-C228: files and what is said of them", () => {
  const csv = ({ name, columns, rows }: ProgramTable) => new File([[columns, ...rows()].map((row) => row.map((value) => /[",]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value).join(",")).join("\n")], `${name}_202506301422.csv`);
  it("reads the tables of a program saved as files, and names those not needed", async () => {
    const files = [...redmine, ...names, table("wiki_pages", "id title", [[1, "Start"]])].map(csv), log = await combinedLogFile(files), info = combinedLogOf(log)!;
    expect(programTablesOf([...redmine, ...names])).toContain("projects");
    expect(info.program?.program).toBe("Redmine");
    expect(info.left).toEqual(["wiki_pages_202506301422.csv"]);
    expect(combinedNotice(info)).toContain("These are the tables of Redmine. Each issue is a case;");
    expect(log.name).toMatch(/^issues_\d+ and 5 more\.csv$/);
    expect(await log.text()).toContain("1,In Progress,2025-03-03 09:00:00,Bo Lind,Webshop");
  });
  it("asks for no steps in the subjects of a log that names its activities", async () => {
    const text = `Case ID,Activity,Timestamp,Subject\n${Array.from({ length: 90 }, (_, at) => `${1 + Math.floor(at / 3)},${["Opened", "Solved", "Closed"][at % 3]},${day(1 + at % 28)},${["Add a filter", "Printer broken", "New account"][Math.floor(at / 3) % 3]} ${1 + Math.floor(at / 3)}`).join("\n")}\n`;
    expect(await fileWithStepTexts(new File([text], "log.csv"), text, false)).toBeNull();
    const without = text.replace("Case ID,Activity,", "Case ID,Kind,");
    expect(await fileWithStepTexts(new File([without], "log.csv"), without, false)).not.toBeNull();
  });
});
