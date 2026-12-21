import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ActiveMiningSource } from "../src/components/ActiveMiningSource";
import { COMBINED_TIMESTAMP, splitDateTimeColumns, withDateTimeColumn } from "../src/csv-date-time";
import { csvNeedsColumnChoice } from "../src/csv-column-guess";
import { csvPickerOptions, guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { ACTIVE_SOURCE_PREVIEW_ROWS, activeSourcePreviewText, requestActiveMiningSource, type ActiveMiningSourceDescriptor, type ActiveMiningSourceSnapshot } from "../src/active-mining-source";

const preview = (complete: boolean) => ({rows: 1000, table_rows: 262200, shown_table_rows: 1000, log_cases: 13087, log_events: 262200, shown_cases: 37, shown_events: 1005, stream_events: 262200, complete_available: complete});
function snapshot(extra: Record<string, unknown>): ActiveMiningSourceSnapshot {
  const table = {columns: ["case_id", "activity"], dtypes: ["object", "object"], rows: [[{key: "case_id", kind: "string", value: "c1"}, {key: "activity", kind: "string", value: "A"}]]};
  return {format: "auto", detected_format: "csv", shape: "log", source_id: "7", original_dataset: "log.csv", original_input_bytes: 300000, source_unchanged: true,
    source_selectors: {case_id_key: "", activity_key: "", timestamp_key: "", resource_key: "", lifecycle_key: ""},
    input_before: table, input_after: null, checked_table: null, original_log: null, checked_log: null, prepared_stream: null, prepared_lazy_table: null,
    source_row_ordinals: [0], representative_row_ordinals: [[0]], projection_changes: [], original_table_origin: "", checked_table_origin: "", checked_log_preparation_error: null, checked_flat_projection_error: null, ...extra} as unknown as ActiveMiningSourceSnapshot;
}

describe("the Source inspector on a large log", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("says how much of each view a preview shows", () => {
    expect(activeSourcePreviewText(snapshot({detail: "preview", preview: preview(false)}))).toBe("Showing the first 1,000 of 262,200 rows and the first 37 of 13,087 cases.");
    expect(activeSourcePreviewText(snapshot({detail: "preview", preview: {...preview(true), table_rows: 12, shown_table_rows: 12, log_cases: 1, shown_cases: 1}}))).toBe("Showing all 12 rows and all 1 case.");
    expect(activeSourcePreviewText(snapshot({}))).toBeNull();
    expect(activeSourcePreviewText(snapshot({detail: "summary"}))).toBeNull();
  });
  it("asks the server for the first rows only", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({family: "ACTIVE_EVENT_SOURCE", source_id: "7", active_source: snapshot({detail: "preview", preview: preview(false)})})));
    vi.stubGlobal("fetch", fetch);
    const run = await requestActiveMiningSource("7", undefined, ACTIVE_SOURCE_PREVIEW_ROWS);
    expect(String((fetch.mock.calls[0] as unknown[])[0])).toContain("/api/active-source?source_id=7&rows=1000");
    expect(run.value.detail).toBe("preview");
  });
  it("names the server's refusal of the complete views", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({error: "This source has 262200 rows; its complete native views are shown only up to 20000 rows."}), {status: 413})));
    await expect(requestActiveMiningSource("7")).rejects.toThrow(/262200 rows/);
  });
  it("labels a preview's downloads as the shown rows and offers all rows only when the server can send them", () => {
    const render = (complete: boolean) => {
      const value = snapshot({detail: "preview", preview: preview(complete)});
      const source: ActiveMiningSourceDescriptor = {file: new File(["x"], "log.csv"), sha256: "00", options: {}, format: "auto", shape: "log", selectors: {}, source_id: "7", snapshot: value};
      return renderToStaticMarkup(createElement(ActiveMiningSource, {source, mining: false, available: true, onOpen: () => {}, onCancel: () => {}}));
    };
    const large = render(false), small = render(true);
    expect(large).toContain("Native source views (first rows)");
    expect(large).toContain("Download shown source table CSV");
    expect(large).not.toContain("Download complete source table CSV");
    expect(large).not.toContain("Load all rows");
    expect(large).toContain("too large to show whole here");
    expect(small).toContain("Load all rows");
  });
});

describe("CSVs that keep the date and the time of day in two columns", () => {
  const names = ["Order", "Activity", "Date", "Time", "User"];
  const rows = [["O1", "Receive", "2024-01-13", "08:00", "Ann"], ["O1", "Ship", "2024-01-13", "09:07", "Bob"], ["O2", "Receive", "2024-02-14", "8:00 AM", "Ann"]];
  it("finds the pair and names the joined column", () => {
    expect(splitDateTimeColumns(names, rows)).toEqual({date: "Date", time: "Time", name: "Date Time"});
    expect(splitDateTimeColumns(["Datum", "Uhrzeit", "Fall"], [["13.01.2024", "08:00:15", "1"]])).toEqual({date: "Datum", time: "Uhrzeit", name: "Datum Uhrzeit"});
    expect(splitDateTimeColumns(["Date", "Time", "Date Time"], [["2024-01-13", "08:00", "x"]])?.name).toBe("Date Time 2");
    expect(splitDateTimeColumns(["case", "Time"], [["1", "2024-01-13 08:00"]])).toBeNull();
    expect(splitDateTimeColumns(["case", "Date"], [["1", "2024-01-13"]])).toBeNull();
  });
  it("picks both together as the timestamp, and asks for the columns even when the names are the usual ones", () => {
    const picked = guessedCsvRoles(names, rows);
    expect(picked).toEqual({caseColumn: "Order", activityColumn: "Activity", timestampColumn: COMBINED_TIMESTAMP, resourceColumn: "User"});
    expect(csvPickerOptions(picked, ",", splitDateTimeColumns(names, rows))).toEqual({options: {delimiter: ",", caseColumn: "Order", activityColumn: "Activity", timestampColumn: COMBINED_TIMESTAMP, resourceColumn: "User"}});
    expect(csvPickerOptions({...picked, resourceColumn: "Time"}, ",", splitDateTimeColumns(names, rows))).toEqual({missing: "Each column can play one role only."});
    expect(csvNeedsColumnChoice(["case_id", "activity", "date", "time"], [["1", "A", "2024-01-13", "08:00"]])).toBe(true);
    expect(csvNeedsColumnChoice(["case_id", "activity", "timestamp"], [["1", "A", "2024-01-13 08:00"]])).toBe(false);
  });
  it("joins the two columns in the date column's place and writes every other field back as read", () => {
    const columns = {date: "Datum", time: "Zeit", name: "Datum Zeit"};
    const text = "\ufeffFall;Datum;Zeit;Notiz\r\n1;13.01.2024;08:00;\"a; \"\"b\"\"\"\r\n\r\n2;14.01.2024;;x\r\n3;;09:00;y";
    // Round LM-C37: the joined column takes the date column's place and the time column goes.
    expect(withDateTimeColumn(text, ";", columns)).toBe("Fall;Datum Zeit;Notiz\n1;13.01.2024 08:00;\"a; \"\"b\"\"\"\n2;14.01.2024;x\n3;;y\n");
    expect(() => withDateTimeColumn("a;b\n1;2", ";", columns)).toThrow(/no "Datum" column/);
  });
});
