import { describe, expect, it } from "vitest";
import { suggestCsvColumns } from "../src/app-logic";
import { guessLifecycleColumn } from "../src/csv-column-guess";
import { csvPickerOptions, guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { numericAttributes } from "../src/numeric-attributes";
import { leftOutIdentifiers } from "../src/cluster-overview";
import { groupTraits } from "../src/group-traits";
import { DEFAULT_PROFILE, profileOptions } from "../src/clustering-workspace";
import { profileClusteringQuery } from "../src/api";

describe("a CSV export whose events start and complete their steps", () => {
  // BPIC 2012 as a German export: schedule, start and complete rows under "Lebenszyklus".
  const names = ["Fall-ID", "Aktivität", "Lebenszyklus", "Zeitstempel", "Sachbearbeiter"];
  const rows = [
    ["173688", "A_SUBMITTED", "complete", "01.10.2011 00:38:44", "112"],
    ["173688", "Antrag vervollständigen", "schedule", "01.10.2011 11:45:13", "112"],
    ["173688", "Antrag vervollständigen", "start", "01.10.2011 12:17:08", "10862"],
    ["173688", "Antrag vervollständigen", "complete", "01.10.2011 12:20:30", "10862"],
  ];
  it("reads a lifecycle column by its name in other languages", () => {
    expect(suggestCsvColumns(names).lifecycleColumn).toBe("Lebenszyklus");
    expect(suggestCsvColumns(["Case ID", "Activity", "Lifecycle State", "Timestamp"]).lifecycleColumn).toBe("Lifecycle State");
  });
  it("finds it by its values under any name", () => {
    const typed = [["1", "Check", "START", "2024-01-02 08:00"], ["1", "Check", "COMPLETE", "2024-01-02 08:30"], ["2", "Check", "Start", "2024-01-03 09:00"]];
    expect(guessLifecycleColumn(["Case", "Activity", "Event type", "Time"], typed, new Set(["Case", "Activity", "Time"]))).toBe("Event type");
    // One word alone only under a lifecycle-like name; a status column of other words never.
    expect(guessLifecycleColumn(["Case", "Status"], [["1", "complete"], ["2", "complete"]])).toBeUndefined();
    expect(guessLifecycleColumn(["Case", "Transition"], [["1", "complete"], ["2", "complete"]])).toBe("Transition");
    expect(guessLifecycleColumn(["Case", "Status"], [["1", "open"], ["2", "closed"], ["3", "start"]])).toBeUndefined();
    // The importer reads its own name without being told.
    expect(guessLifecycleColumn(["case_id", "lifecycle", "Phase"], [["1", "start", "start"], ["1", "complete", "complete"]])).toBeUndefined();
  });
  it("offers it in the column picker and opens the log with it", () => {
    const picked = guessedCsvRoles(["Vorgang", "Schritt", "Art", "Wann"], rows.map(([a, b, c, d]) => [a, b, c, d]));
    expect(picked.lifecycleColumn).toBe("Art");
    expect(csvPickerOptions(picked, ";")).toEqual({options: {delimiter: ";", caseColumn: picked.caseColumn, activityColumn: picked.activityColumn, timestampColumn: picked.timestampColumn, lifecycleColumn: "Art"}});
  });
});

describe("the numeric attribute filter", () => {
  it("lists only attributes whose values are numbers, with their range", () => {
    const stat = (key: string, values: string[], distinct = values.length) => ({key, events: 10, distinct_values: distinct, values: values.map(value => ({value, count: 1}))});
    const listed = numericAttributes([stat("Accepted", ["true", "false"]), stat("Action", ["Created", "statechange"]), stat("MonthlyCost", ["201.76", "-3", "1e3"], 900), stat("Betrag", ["20.000,00"])]);
    expect(listed.map(a => [a.key, a.min, a.max])).toEqual([["MonthlyCost", -3, 1000]]);
  });
});

describe("case groups on a CSV upload", () => {
  it("asks to leave out row and case numbers and names those it left out", () => {
    const query = new URLSearchParams(profileClusteringQuery(profileOptions(DEFAULT_PROFILE)));
    expect(query.get("profile_skip_identifiers")).toBe("true");
    expect(profileClusteringQuery(profileOptions({...DEFAULT_PROFILE, scaleNumeric: false}))).not.toContain("profile_skip_identifiers");
    expect(leftOutIdentifiers("reference SKLEARN_PROFILES: KMeans(n_clusters=3, random_state=0) on TRACE_BASED features; numeric attributes rescaled to 0..1; identifier columns left out: @@case_index, @@index, Ticket #")).toEqual(["Ticket #"]);
    expect(leftOutIdentifiers("…; identifier columns left out: @@index; a decision sat on a distance tie")).toEqual([]);
    expect(leftOutIdentifiers("reference SKLEARN_PROFILES on TRACE_BASED features")).toEqual([]);
  });
});

describe("what sets a group apart", () => {
  it("does not repeat an activity through the CSV's copy of its activity column", () => {
    const result = {family: "PROFILE_CLUSTERING" as const, labels: [0, 0, 1, 1], clusters: [[0, 1], [2, 3]], inertia: 0,
      feature_names: ["event:activity@Cancel", "event:concept:name@Cancel", "event:channel@web"],
      centroids: [[1, 1, 1], [0, 0, 0]], diagnostics: {computed: true, converged: true, trace_count: 4, feature_count: 3, cluster_count: 2, iterations: 1, message: ""}};
    const [first] = groupTraits(result as never);
    expect(first.traits.map(t => t.label).sort()).toEqual(["channel “web”", "“Cancel”"]);
  });
});
