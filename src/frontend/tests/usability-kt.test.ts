import { describe, expect, it } from "vitest";
import { caseSearchIndex, searchCases, unresolvedCsvRoles } from "../src/app-logic";
import { csvNeedsColumnChoice, guessCsvRoles, looksLikeDate } from "../src/csv-column-guess";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { alignRelatedCsvLogs } from "../src/related-align";
import { defaultRelated, relatedQuery } from "../src/related-logs";

const rows = (lines: string[]) => lines.map((line) => line.split(","));

describe("CSV columns a first-time user does not have to name (round KT)", () => {
  it("asks only when the header leaves a role unnamed", () => {
    expect(csvNeedsColumnChoice(["case_id", "activity", "timestamp"])).toBe(false);
    expect(csvNeedsColumnChoice(["Case ID", "Activity", "Complete Timestamp", "Resource"])).toBe(false);
    expect(csvNeedsColumnChoice(["ref", "what", "when", "who"])).toBe(true);
    // Round LM-C37: "Vorgang Nr." is read as the case (a number of a thing a case follows).
    expect(unresolvedCsvRoles(["Vorgang Nr.", "Tätigkeit", "Datum / Uhrzeit"])).toEqual([]);
    expect(unresolvedCsvRoles(["Kundennummer", "Tätigkeit", "Datum / Uhrzeit"])).toEqual(["caseColumn"]);
  });

  it("reads dates in the usual spellings", () => {
    for (const value of ["2024-03-01", "2024-03-01 13:45", "2024-03-01T13:45:10.123+01:00", "11.10.2011 13:45", "10/11/2011 01:45 PM", "2011/10/11 13:45:40.000"])
      expect(looksLikeDate(value), value).toBe(true);
    for (const value of ["case-10011", "Confirmation of receipt", "12", "3.5"]) expect(looksLikeDate(value), value).toBe(false);
  });

  it("guesses case, activity and timestamp from the values", () => {
    const names = ["ref", "what", "when", "who"];
    const data = rows([
      "c1,Register request,2024-03-01 08:00,Ann",
      "c1,Check ticket,2024-03-01 09:00,Bob",
      "c1,Decide,2024-03-02 10:00,Ann",
      "c2,Register request,2024-03-01 08:30,Cid",
      "c2,Decide,2024-03-03 10:00,Bob",
      "c3,Register request,2024-03-04 08:30,Ann",
      "c3,Check ticket,2024-03-04 09:30,Cid",
    ]);
    expect(guessCsvRoles(names, data)).toMatchObject({ caseColumn: "ref", activityColumn: "what", timestampColumn: "when" });
    // Recognized names win; values fill the rest; no column gets two roles.
    expect(guessedCsvRoles(["Vorgang Nr.", "Tätigkeit", "Datum / Uhrzeit", "Bearbeiter"], data)).toEqual({ caseColumn: "Vorgang Nr.", activityColumn: "Tätigkeit", timestampColumn: "Datum / Uhrzeit", resourceColumn: "Bearbeiter" });
  });

  it("prefers an end time over a start time", () => {
    const names = ["Case", "Event Name", "Start Time", "End Time"];
    const data = rows(["a,Open,3/1/2024 8:00 AM,3/1/2024 8:10 AM", "a,Close,3/1/2024 9:00 AM,3/1/2024 9:30 AM", "b,Open,3/2/2024 8:00 AM,3/2/2024 8:05 AM"]);
    expect(guessCsvRoles(["x", "y", "Start Time", "End Time"], data).timestampColumn).toBe("End Time");
    expect(guessCsvRoles(names, data).timestampColumn).toBe("End Time");
  });
});

describe("Event log search on many cases (round KT)", () => {
  const activities = ["Create offer", "Send offer", "Cancel offer"];
  const traces = [
    { case_id: "Offer_10", events: [{ activity: 0 }, { activity: 1 }], attributes: { channel: "Internet" } },
    { case_id: "Offer_2", events: [{ activity: 0 }, { activity: 2 }] },
    { case_id: "Offer_1", events: [{ activity: 0 }], attributes: { channel: "Paper" } },
  ];
  const index = caseSearchIndex(traces, activities);
  it("sorts once and finds by id, then by activity or case attribute", () => {
    expect(searchCases(index, "").map((row) => row.trace.case_id)).toEqual(["Offer_1", "Offer_2", "Offer_10"]);
    expect(searchCases(index, "offer_1").map((row) => row.trace.case_id)).toEqual(["Offer_1", "Offer_10"]);
    expect(searchCases(index, "cancel").map((row) => row.trace.case_id)).toEqual(["Offer_2"]);
    expect(searchCases(index, "internet").map((row) => row.key)).toEqual([0]);
    expect(searchCases(index, "nothing")).toEqual([]);
  });
});

describe("Relate logs with everyday CSV logs (round KT)", () => {
  const file = (name: string, text: string) => new File([text], name, { type: "text/csv" });
  const orders = file("orders.csv", "Order ID,Activity,Timestamp,Resource\nO-1,Create order,2024-03-01 08:00:00,Ann\nO-1,Ship goods,2024-03-02 08:00:00,Bob\nO-2,Create order,2024-03-01 09:00:00,Ann\n");
  const invoices = file("invoices.csv", "Invoice ID,Activity,Timestamp,Resource\nI-1,Create invoice,2024-03-02 09:00:00,Fin\nI-1,Receive payment,2024-03-05 09:00:00,Fin\nI-2,Create invoice,2024-03-02 10:00:00,Fin\n");
  const relations = file("order_invoice.csv", "Order ID,Invoice ID\nO-1,I-1\nO-2,I-2\n");

  it("renames each log's own case, activity and time columns for the merge", async () => {
    const form = { ...defaultRelated(), method: "merge" as const, fields: { merge_timestamp_key: "Timestamp" } };
    const aligned = await alignRelatedCsvLogs(form, orders, invoices, relations);
    expect(aligned).not.toBeNull();
    expect(aligned!.form.fields).toMatchObject({ merge_case_id_key: "case_id", merge_timestamp_key: "timestamp", merge_left_column: "Order ID", merge_right_column: "Invoice ID" });
    expect((await aligned!.left.text()).split("\n")[0]).toBe("case_id,activity,timestamp,Resource");
    expect((await aligned!.right.text()).split("\n")[0]).toBe("case_id,activity,timestamp,Resource");
    expect((await aligned!.right.text()).split("\n")[1]).toBe("I-1,Create invoice,2024-03-02 09:00:00,Fin");
    expect(aligned!.summary).toContain("case “Invoice ID”");
  });

  it("leaves pm4py-style files as they are and asks the server to skip unmeasurable rows", async () => {
    const left = file("l.csv", "case:concept:name,concept:name,time:timestamp\na,x,2024-01-01 00:00:00\n");
    const right = file("r.csv", "case:concept:name,concept:name,time:timestamp\nb,y,2024-01-02 00:00:00\n");
    const rel = file("rel.csv", "case:concept:name_LEFT,case:concept:name_RIGHT\na,b\n");
    const form = { ...defaultRelated(), method: "interleavings" as const, fields: { csv_case_column: "case:concept:name", csv_activity_column: "concept:name", csv_timestamp_column: "time:timestamp", interleavings_timestamp_key: "", interleavings_left_column: "case:concept:name_LEFT", interleavings_right_column: "case:concept:name_RIGHT" } };
    expect(await alignRelatedCsvLogs(form, left, right, rel)).toBeNull();
    expect(new URLSearchParams(relatedQuery(form)).get("interleavings_skip_unmeasurable")).toBe("true");
  });
});
