// Round OW: public datasets as they are published: a shop's sales, pharmacy claims, a clinical trial's audit trail, contracts.
import { describe, expect, it } from "vitest";
import { changeLogColumns } from "../src/csv-activity-join";
import { guessCsvRoles, peopleValues } from "../src/csv-column-guess";
import { splitDateTimeColumns } from "../src/csv-date-time";
import { rowsToGuessBy } from "../src/csv-guess-rows";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { blankFirstSteps, blankStepsText, fileWithBlankStepsNamed } from "../src/csv-blank-steps";
import { fileWithSalesLines, PURCHASE, RETURN, SALE_COLUMN, salesColumns, salesLinesText } from "../src/sales-lines";

const csv = (names: readonly string[], rows: readonly (readonly string[])[]) => [names, ...rows].map((row) => row.join(",")).join("\n") + "\n";
const two = (value: number) => String(value).padStart(2, "0");

describe("a shop's sales, a row for each article (round OW)", () => {
  const names = ["InvoiceNo", "StockCode", "Description", "Quantity", "InvoiceDate", "UnitPrice", "CustomerID", "Country"];
  const rows = Array.from({ length: 240 }, (_, at) => {
    const invoice = Math.floor(at / 6), back = invoice % 10 === 9;
    return [`${back ? "C" : ""}${536365 + invoice}`, `2${1000 + at * 7 % 900}`, `RED BAG ${at * 7 % 900}`, back ? "-1" : String(1 + at % 12), `12/${1 + invoice % 28}/2010 8:${two(invoice)}`, "2.55", `${17850 + invoice % 9}.0`, "France"];
  });
  it("is told by who bought and who sent back", async () => {
    expect(salesColumns(names, rows)).toEqual({ document: "InvoiceNo", customer: "CustomerID", quantity: "Quantity", date: "InvoiceDate" });
    const text = csv(names, rows), written = await fileWithSalesLines(new File([text], "retail.csv"), text, false), lines = (await written!.text()).trim().split("\n");
    expect(lines[0]).toBe(`${names.join(",")},${SALE_COLUMN}`);
    expect(lines).toHaveLength(241);
    expect(lines[1]).toBe(`${rows[0].join(",")},${PURCHASE}`);
    expect(lines.filter((line) => line.endsWith(`,${RETURN}`))).toHaveLength(24);
    expect(salesLinesText(written)).toContain("choose “InvoiceNo” as the case");
    expect(guessedCsvRoles([...names, SALE_COLUMN], rows.map((row) => [...row, PURCHASE]))).toEqual({ caseColumn: "CustomerID", activityColumn: SALE_COLUMN, timestampColumn: "InvoiceDate" });
  });
  it("leaves tables alone that say what happened, or ship what was ordered", () => {
    expect(salesColumns([...names, "Order Status"], rows.map((row) => [...row, "shipped"]))).toBeNull();
    expect(salesColumns([...names, "Ship Date"], rows.map((row) => [...row, "12/29/2010 9:00"]))).toBeNull();
    // One article an order, and invoices of several customers, are no such table.
    expect(salesColumns(names, rows.filter((_, at) => at % 6 === 0))).toBeNull();
    expect(salesColumns(names, rows.map((row, at) => [...row.slice(0, 6), `${17850 + at % 9}.0`, row[7]]))).toBeNull();
  });
});

describe("pharmacy claims (round OW)", () => {
  const names = ["CLAIM_ID", "MEMBER_ID", "RX_NUMBER", "FILL_NUMBER", "DRUG_NAME", "DATE_OF_SERVICE", "TRANSACTION_TIME", "TRANSACTION_CODE", "CLAIM_STATUS", "REJECT_CODE"];
  const claims = (count: number, again: number) => Array.from({ length: count }, (_, at) => {
    const rx = at % again, fill = Math.floor(at / again), state = at % 17 === 3 ? "REVERSED" : at % 7 === 2 ? "REJECTED" : "PAID";
    return [String(9000000000 + at), `M${two(rx % 70)}${rx % 7}`, String(7000000 + rx), String(fill), "LISINOPRIL 10 MG", `202403${two(1 + fill % 28)}`, `${two(8 + rx % 12)}${two(rx % 60)}${two(at % 60)}`, state === "REVERSED" ? "B2" : "B1", state, state === "REJECTED" ? "79" : ""];
  });
  it("go by the prescription, by what became of each claim and by its day and time", () => {
    expect(splitDateTimeColumns(names, claims(240, 60))).toMatchObject({ date: "DATE_OF_SERVICE", time: "TRANSACTION_TIME" });
    expect(guessCsvRoles(names, claims(240, 60))).toMatchObject({ caseColumn: "RX_NUMBER", activityColumn: "CLAIM_STATUS" });
  });
  it("are looked at all over the file where no prescription is filled again in its first part", async () => {
    // Another month's worth of prescriptions first: none comes back within the first two megabytes.
    const rows = claims(150_000, 75_000).map((row) => [...row, "x".repeat(20)]), file = new File([csv([...names, "NOTE"], rows)], "claims.csv");
    expect(file.size).toBeGreaterThan(8 * 2 ** 20);
    const looked = await rowsToGuessBy(file, [...names, "NOTE"], rows.slice(0, 200), ",");
    expect(looked.length).toBeGreaterThan(200);
    expect(new Set(looked.map((row) => row[2])).size).toBeLessThan(looked.length * 0.6);
  });
});

describe("a clinical trial's audit trail (round OW)", () => {
  const names = ["Subject", "Form", "Field", "Action", "Old Value", "New Value", "User Name", "Audit Time (UTC)"];
  const acts = [["Data Entered", "Weight", "71"], ["Data Entered", "Heart Rate", "64"], ["Query Opened", "Weight", ""], ["Query Answered", "Weight", ""], ["Form Verified", "", ""]];
  const rows = Array.from({ length: 200 }, (_, at) => { const [action, field, value] = acts[at % 5]; return [`101-${1000 + Math.floor(at / 5)}`, "Vital Signs", field, action, "", value, `crc_${at % 3}`, `2024-03-${two(1 + Math.floor(at / 5) % 28)} 10:${two(at % 60)}:00`]; });
  it("has what was done as its steps, not the fields", () => {
    expect(changeLogColumns(names, rows)).toBeNull();
    expect(guessedCsvRoles(names, rows)).toMatchObject({ caseColumn: "Subject", activityColumn: "Action", resourceColumn: "User Name" });
  });
  it("stays a change history where only fields change, or one of them is the state", () => {
    expect(changeLogColumns(names, rows.map((row) => [...row.slice(0, 2), "Weight", "Update", "1", "2", ...row.slice(6)]))).not.toBeNull();
    expect(changeLogColumns(names, rows.map((row, at) => at % 5 ? row : [...row.slice(0, 2), "status", "Update", "Open", "Done", ...row.slice(6)]))?.preferred).toBe("status");
  });
});

describe("texts that are no people (round OW)", () => {
  it("such as how a contract was competed for", () => {
    expect(peopleValues(["FULL AND OPEN COMPETITION", "NOT COMPETED", "FULL AND OPEN COMPETITION"])).toBe(false);
    expect(peopleValues(["Anna Schulz", "Ben Okafor", "Carla de Vries"])).toBe(true);
  });
});

describe("contracts whose award names no action (round OW)", () => {
  const names = ["award_key", "modification_number", "action_date", "action_type", "obligation"];
  const rows = Array.from({ length: 40 }, (_, award) => ["", "FUNDING ONLY ACTION", award % 2 ? "CLOSE OUT" : "EXERCISE AN OPTION"].map((type, at) => [`CONT_${100 + award}`, at ? `P0000${at}` : "0", `2024-0${1 + at}-${two(1 + award % 28)}`, type, `${award * 10}.00`])).flat();
  it("have it as their first step", async () => {
    expect(blankFirstSteps(names, rows)).toEqual({ step: "action_type", case: "award_key" });
    const text = csv(names, rows), written = await fileWithBlankStepsNamed(new File([text], "contracts.csv"), text, false), lines = (await written!.text()).trim().split("\n");
    expect(lines.filter((line) => line.includes(",(no action type),"))).toHaveLength(40);
    expect(lines.length).toBe(121);
    expect(lines[2]).toBe(rows[1].join(","));
    expect(blankStepsText(written)).toBe("Cases begin with a row that says nothing in “action_type”; those rows are read as the step “(no action type)”.");
  });
  it("and other gaps stay gaps", () => {
    expect(blankFirstSteps(names, rows.map((row, at) => at % 3 === 0 ? [...row.slice(0, 3), "NEW", row[4]] : at % 7 === 0 ? [...row.slice(0, 3), "", row[4]] : row))).toBeNull();
    expect(blankFirstSteps(names, rows.map((row, at) => at % 3 ? row : [...row.slice(0, 3), at % 2 ? "NEW" : "", row[4]]))).toBeNull();
  });
});

describe("a web shop's sessions (round OW)", () => {
  it("are gone by as they stand in the first rows, whatever its products do", async () => {
    const names = ["event_time", "event_type", "product_id", "note", "user_id", "user_session"];
    // 500 products that come back all over the file, visits of three clicks, each by a visitor of its own.
    const rows = Array.from({ length: 24000 }, (_, at) => {
      const visit = Math.floor(at / 9) * 3 + at % 3;
      return [`2024-01-${two(1 + Math.floor(at / 1000))} ${two(Math.floor(at / 60) % 24)}:${two(at % 60)}:00 UTC`, ["view", "cart", "purchase"][Math.floor(at / 3) % 3], String(1000000 + at * 7919 % 5003), "x".repeat(300), String(512000000 + visit * 7), `s-${visit}`];
    });
    const file = new File([csv(names, rows)], "shop.csv"), first = rows.slice(0, 200);
    expect(file.size).toBeGreaterThan(8 << 20);
    expect(await rowsToGuessBy(file, names, first, ",")).toBe(first);
    expect(guessedCsvRoles(names, first)).toEqual({ caseColumn: "user_session", activityColumn: "event_type", timestampColumn: "event_time" });
  });
});
