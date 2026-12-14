import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { csvPickerOptions, csvPreview, initialCsvRoles } from "../src/components/CsvColumnPicker";
import { acquiredLogSummary, acquisitionFailureText } from "../src/acquired-log-summary";
import { AcquiredLogOverview } from "../src/components/AcquiredLogOverview";
import { savedPetriNet } from "../src/components/SavedStructuralWorkspace";
import { guessSavedStructuralInput } from "../src/saved-structural-workbench";
import { structuralActivityKey } from "../src/structural-workspace";
import { suggestCsvColumns } from "../src/app-logic";

describe("Source inspector column picker", () => {
  const sample = "Aktenzeichen;Schrittbezeichnung;Erfasst am;Sachbearbeiter\r\nV001;Antrag prüfen;02.03.2026 8:07;Müller\r\nV001;Rückfrage stellen;02.03.2026 9:07;Müller\r\n";
  it("reads the header, the delimiter and the first rows", () => {
    const preview = csvPreview("akten.csv", sample, false)!;
    expect(preview.delimiter).toBe(";");
    expect(preview.names).toEqual(["Aktenzeichen", "Schrittbezeichnung", "Erfasst am", "Sachbearbeiter"]);
    expect(preview.rows[1]).toEqual(["V001", "Rückfrage stellen", "02.03.2026 9:07", "Müller"]);
  });
  it("preselects recognized columns, the importer's own names included", () => {
    expect(initialCsvRoles(["Aktenzeichen", "Schrittbezeichnung", "Erfasst am", "Sachbearbeiter"])).toEqual({caseColumn: "Aktenzeichen", timestampColumn: "Erfasst am", resourceColumn: "Sachbearbeiter"});
    expect(initialCsvRoles(["case_id", "activity", "timestamp"])).toEqual({caseColumn: "case_id", activityColumn: "activity", timestampColumn: "timestamp"});
  });
  it("asks for the missing required columns and refuses one column in two roles", () => {
    expect(csvPickerOptions({caseColumn: "A"}, ";")).toEqual({missing: "Choose the activity and timestamp columns."});
    expect(csvPickerOptions({caseColumn: "A", activityColumn: "B", timestampColumn: "B"}, ";")).toEqual({missing: "Each column can play one role only."});
    expect(csvPickerOptions({caseColumn: "A", activityColumn: "B", timestampColumn: "C"}, ";")).toEqual({options: {delimiter: ";", caseColumn: "A", activityColumn: "B", timestampColumn: "C"}});
  });
  it("maps more German headers on the start page", () => {
    expect(suggestCsvColumns(["Aktenzeichen", "Schritt", "Erstellt am", "Sachbearbeiter"])).toEqual({caseColumn: "Aktenzeichen", activityColumn: "Schritt", timestampColumn: "Erstellt am", resourceColumn: "Sachbearbeiter"});
  });
});

describe("Acquire source data overview", () => {
  const log = {attributes: [], metadata: {}, traces: [
    {case_id: "c1", events: [{activity: "a", timestamp: "2024-12-30T02:44:08Z", resource: "r1"}, {activity: "b", timestamp: "2024-12-30T03:00:00Z", resource: ""}]},
    {case_id: "c2", events: [{activity: "a", timestamp: "2024-12-29T01:00:00Z", resource: "r2"}]},
  ]};
  it("counts cases, events, activities and the time range", () => {
    const summary = acquiredLogSummary(log)!;
    expect(summary).toMatchObject({cases: 2, events: 3, resources: 2, first: "2024-12-29T01:00:00Z", last: "2024-12-30T03:00:00Z"});
    expect(summary.activities).toEqual([{name: "a", count: 2}, {name: "b", count: 1}]);
    expect(acquiredLogSummary({})).toBeNull();
  });
  it("shows the numbers and the open button", () => {
    const html = renderToStaticMarkup(createElement(AcquiredLogOverview, {log, connector: "Chrome history database", source: "History", disabled: false, onOpen: () => {}}));
    expect(html).toContain("Open acquired log in Minera");
    expect(html).toContain("2024-12-29 01:00:00");
  });
  it("explains a wrong file in plain words", () => {
    expect(acquisitionFailureText("Chrome history database", "receipt.csv", "native: browser history: invalid database schema: file is not a database"))
      .toBe("Could not read receipt.csv as a Chrome history database: browser history: invalid database schema: file is not a database. Choose a copy of the database file itself (Chrome: the \"History\" file in the profile folder; Firefox: \"places.sqlite\"), made while the browser is closed.");
  });
});

describe("Saved structures", () => {
  it("draws a converted trie as a workflow net", () => {
    const result = {type: "PetriNet", value: {place_count: 2, source_storage: 0, sink_storage: 1, has_source: true, has_sink: true, activities: ["Review"],
      transitions: [{activity: null, inputs: [0], outputs: [1]}, {activity: 0, inputs: [0], outputs: [1]}], discovery_markings: null, transition_names: null}};
    expect(savedPetriNet(result)).toEqual({net: {place_count: 2, source: 0, sink: 1, transitions: [{activity: null, inputs: [0], outputs: [1]}, {activity: 0, inputs: [0], outputs: [1]}]}, activities: [{name: "Review"}]});
    expect(savedPetriNet({type: "IntervalTreeQueryResult", value: {}})).toBeNull();
  });
  it("recognizes what a chosen file was downloaded as", () => {
    expect(guessSavedStructuralInput(JSON.stringify({family: "STRUCTURAL_TRANSFORMATION", result: {family: "LOG_TO_TRIE"}}))).toEqual({operation: "trie_to_petri", input_format: "legacy_transformation"});
    expect(guessSavedStructuralInput(JSON.stringify({family: "STRUCTURAL_REPORT", response: {family: "STRUCTURAL_TRANSFORMATION", result: {family: "LOG_TO_INTERVAL_TREE"}}}))).toEqual({operation: "query_intervals", input_format: "legacy_report"});
    expect(guessSavedStructuralInput(JSON.stringify({family: "LOG_TO_TRIE"}))).toEqual({operation: "trie_to_petri", input_format: "legacy_trie"});
    expect(guessSavedStructuralInput(JSON.stringify({point: 0, range: [0, 0], intervals: [], point_matches: [], range_matches: [], interval_count: 0}))).toEqual({operation: "query_intervals", input_format: "query_result"});
    expect(guessSavedStructuralInput("not json")).toBeNull();
  });
  it("uses the open log's activity column for tries and intervals", () => {
    expect(structuralActivityKey(["case:concept:name", "concept:name", "time:timestamp"])).toBe("concept:name");
    expect(structuralActivityKey(["case_id", "activity", "timestamp"])).toBeUndefined();
  });
});
