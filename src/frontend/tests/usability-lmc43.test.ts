import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanRenames, lookalikeSteps, mergeLookalikes, renamedSteps, renameMap, renameShownStep, renamesPhrase, stepSpelling, stepsBehind } from "../src/step-names";
import { mineFormEntries } from "../src/api";
import { describeFilters } from "../src/filter-summary";
import { filterFormSeed } from "../src/filter-form-seed";
import { hasActiveFilters } from "../src/app-logic";
import { carriedFiltersOffer } from "../src/carry-filters";
import { likelyStartColumn } from "../src/start-durations";
import { caseDurationTable } from "../src/stat-tables";
import { LookalikeStepsNote, StepRenameAction, StepRenameFields } from "../src/components/StepRenameFields";
import type { ActivityStat, Trace } from "../src/types";

// Round LM-C43: steps renamed or merged before every other filter ("Reminder 1" and "Reminder 2" as "Reminder", a
// misspelt "Pruefung" as "Prüfung"), steps written two ways found and merged in one click, the Filters form saying
// that durations and waits count from the steps' starts, and Timing's Cases sheet starting a case at its first start.
describe("renaming and merging steps (round LM-C43)", () => {
  const base = ["Aufnahme", "Reminder 1", "Reminder 2", "Prüfung", "Pruefung", "Versand"];

  it("reads the pairs once each, the empty and unchanged ones left out", () => {
    expect([...renameMap([["Reminder 1", "Reminder"], ["Reminder 1", "Other"], ["Versand", " Versand "], ["Aufnahme", "  "], ["", "x"]])])
      .toEqual([["Reminder 1", "Reminder"]]);
    expect(cleanRenames([["Pruefung", " Prüfung "]])).toEqual([["Pruefung", "Prüfung"]]);
  });

  it("lists the steps as they read after the renames, merged ones once", () => {
    expect(renamedSteps(base, [["Reminder 1", "Reminder"], ["Reminder 2", "Reminder"], ["Pruefung", "Prüfung"]]))
      .toEqual(["Aufnahme", "Reminder", "Prüfung", "Versand"]);
    // No chains: a -> b and b -> c rename a to b, as the server does.
    expect(renamedSteps(["a", "b"], [["a", "b"], ["b", "c"]])).toEqual(["b", "c"]);
    expect(stepsBehind("Reminder", base, [["Reminder 1", "Reminder"], ["Reminder 2", "Reminder"]])).toEqual(["Reminder 1", "Reminder 2"]);
    expect(stepsBehind("Prüfung", base, [["Pruefung", "Prüfung"]])).toEqual(["Prüfung", "Pruefung"]);
  });

  it("renames a step shown on the map, a merged one as a whole", () => {
    // A plain step.
    expect(renameShownStep([], base, "Versand", "Shipping")).toEqual([["Versand", "Shipping"]]);
    // Into another step's name: a merge.
    expect(renameShownStep([], base, "Pruefung", "Prüfung")).toEqual([["Pruefung", "Prüfung"]]);
    // A merged step takes its new name with every old name behind it.
    const merged: [string, string][] = [["Reminder 1", "Reminder"], ["Reminder 2", "Reminder"]];
    expect(renameShownStep(merged, base, "Reminder", "Mahnung")).toEqual([["Reminder 1", "Mahnung"], ["Reminder 2", "Mahnung"]]);
    // Back to an old name: that step keeps its own, the other follows it.
    expect(renameShownStep(merged, base, "Reminder", "Reminder 1")).toEqual([["Reminder 2", "Reminder 1"]]);
    // A merge into a step of its own renames that step too.
    expect(renameShownStep([["Pruefung", "Prüfung"]], base, "Prüfung", "Check")).toEqual([["Pruefung", "Check"], ["Prüfung", "Check"]]);
    // Empty or the same name: nothing changes.
    expect(renameShownStep(merged, base, "Reminder", " ")).toEqual(merged);
    // A name the base does not have (the log under status names) renames as it is.
    expect(renameShownStep([], ["A+complete"], "A+start", "A")).toEqual([["A+start", "A"]]);
  });

  it("says the renames in the summary", () => {
    expect(renamesPhrase([["Reminder 1", "Reminder"], ["Reminder 2", "Reminder"], ["Pruefung", "Prüfung"]]))
      .toBe("“Reminder 1”, “Reminder 2” merged as “Reminder”; “Pruefung” named “Prüfung”");
    expect(renamesPhrase([["a", "1"], ["b", "2"], ["c", "3"], ["d", "4"], ["e", "4"]])).toBe("5 steps renamed (1 merged)");
    expect(renamesPhrase([])).toBeNull();
    expect(describeFilters({ renameActivities: [["Pruefung", "Prüfung"]] })).toEqual(["“Pruefung” named “Prüfung”"]);
  });

  it("sends the pairs as JSON and counts them as a filter", () => {
    const entries = mineFormEntries({ renameActivities: [["Reminder 1", "Reminder"], ["A, B", "C"]] });
    expect(entries).toContainEqual(["rename_activities_json", JSON.stringify([["Reminder 1", "Reminder"], ["A, B", "C"]])]);
    expect(mineFormEntries({ renameActivities: [] }).some(([key]) => key === "rename_activities_json")).toBe(false);
    expect(hasActiveFilters({ renameActivities: [["a", "b"]] })).toBeTruthy();
    expect(hasActiveFilters({ renameActivities: [] })).toBeFalsy();
  });

  it("brings applied renames back into the form", () => {
    const seed = filterFormSeed({ renameActivities: [["Pruefung", "Prüfung"]], removeActivities: ["Prüfung"] });
    expect(seed.seed.renameActivities).toEqual([["Pruefung", "Prüfung"]]);
    expect(seed.seed.activities).toEqual(["Prüfung"]);
  });

  it("checks carried filters against the renamed steps", () => {
    const offer = carriedFiltersOffer({ from: "a.csv", filters: { renameActivities: [["Reminder 1", "Reminder"]], keepActivities: ["Reminder"] } },
      { activities: ["Reminder 1", "Versand"], resources: [] });
    expect(offer.keepsNothing).toBe(false);
    expect(offer.missing).toEqual([]);
    const elsewhere = carriedFiltersOffer({ from: "a.csv", filters: { renameActivities: [["Reminder 1", "Reminder"]] } }, { activities: ["Versand"], resources: [] });
    expect(elsewhere.missing.join(" ")).toContain("Reminder 1");
  });

  it("shows the form's rows and the map's action", () => {
    const html = renderToStaticMarkup(createElement(StepRenameFields, { base, renames: [["Reminder 1", "Reminder"], ["Reminder 2", "Reminder"], ["Pruefung", "Prüfung"]], onChange: () => {} }));
    expect(html).toContain("Rename or merge steps");
    expect(html).toContain("merges with “Reminder 2”");
    expect(html).toContain("merges with “Prüfung”");
    expect(html).toContain("+ Rename a step");
    // A step renamed in one row is not offered in another.
    expect((html.match(/<option value="Reminder 1"/g) ?? []).length).toBe(1);
    expect(renderToStaticMarkup(createElement(StepRenameAction, { name: "Pruefung", names: base, onRename: () => {} }))).toContain("Rename or merge…");
  });
});

describe("steps written in more than one way (round LM-C43)", () => {
  it("compares names without case, umlauts written out, spaces and dashes", () => {
    expect(stepSpelling("Prüfung")).toBe(stepSpelling("Pruefung"));
    expect(stepSpelling("PRÜFUNG ")).toBe(stepSpelling("prüfung"));
    expect(stepSpelling("Send-Invoice")).toBe(stepSpelling("send invoice"));
    expect(stepSpelling("Café")).toBe(stepSpelling("cafe"));
    expect(stepSpelling("Reminder 1")).not.toBe(stepSpelling("Reminder 2"));
  });

  it("groups them under the name used most", () => {
    const activities = [
      { name: "Prüfung", count: 1200 }, { name: "Pruefung", count: 40 }, { name: "prüfung", count: 3 },
      { name: "Send invoice", count: 500 }, { name: "Send Invoice", count: 500 }, { name: "Reminder 1", count: 9 }, { name: "Reminder 2", count: 4 },
    ];
    expect(lookalikeSteps(activities)).toEqual([
      { names: ["Send invoice", "Send Invoice"], target: "Send invoice", others: 500 },
      { names: ["Prüfung", "Pruefung", "prüfung"], target: "Prüfung", others: 43 },
    ]);
    expect(lookalikeSteps([{ name: "A", count: 1 }, { name: "B", count: 1 }])).toEqual([]);
  });

  it("merges them in the filters, beside renames made before", () => {
    const groups = lookalikeSteps([{ name: "Prüfung", count: 9 }, { name: "Pruefung", count: 1 }]);
    expect(mergeLookalikes([["Reminder 1", "Reminder"]], ["Reminder 1", "Prüfung", "Pruefung"], groups))
      .toEqual([["Reminder 1", "Reminder"], ["Pruefung", "Prüfung"]]);
  });

  it("says so on the Event log with a Merge button", () => {
    const activities = [{ name: "Prüfung", count: 1200, start_count: 0, end_count: 0 }, { name: "Pruefung", count: 40, start_count: 0, end_count: 0 }] as ActivityStat[];
    const html = renderToStaticMarkup(createElement(LookalikeStepsNote, { activities, onMerge: () => {} }));
    expect(html).toContain("A step seems to be written in more than one way</strong>");
    expect(html).toContain("“Prüfung” (1,200), “Pruefung” (40)");
    expect(html).toContain("(“Prüfung”)");
    expect(html).toContain("Merge them");
    expect(renderToStaticMarkup(createElement(LookalikeStepsNote, { activities: activities.slice(0, 1) }))).toBe("");
  });
});

describe("the Filters form names the start column (round LM-C43)", () => {
  it("finds a column named like a start whose values are times", () => {
    const values = (list: string[]) => list.map((value) => ({ value, count: 1 }));
    expect(likelyStartColumn([{ key: "Team", values: values(["Nord"]) }, { key: "Beginn", values: values(["23.03.2024 13:55", "24.03.2024 08:00"]) }])).toBe("Beginn");
    expect(likelyStartColumn([{ key: "Start Time", values: values(["2024-03-23T13:55:00", "2024-03-23 08:00"]) }])).toBe("Start Time");
    // A start date without a time, or a column not named like a start, is no step start.
    expect(likelyStartColumn([{ key: "Startdatum", values: values(["23.03.2024"]) }])).toBeNull();
    expect(likelyStartColumn([{ key: "Created", values: values(["Nord", "Süd"]) }])).toBeNull();
    expect(likelyStartColumn([{ key: "Planned", values: values(["2024-03-23T13:55:00"]) }])).toBeNull();
  });
});

describe("Timing's Cases sheet starts a case at its first step start (round LM-C43)", () => {
  const trace = {
    case_id: "A1", events: [
      { activity: 0, timestamp: "2024-03-23T17:27:00", attributes: { Beginn: "23.03.2024 13:55" } },
      { activity: 1, timestamp: "2024-03-25T10:14:00", attributes: { Beginn: "25.03.2024 08:00" } },
    ],
  } as unknown as Trace;
  it("writes the first start and names the columns so", () => {
    const durations = [{ caseId: "A1", seconds: 159_540, events: 2 }];
    const table = caseDurationTable([trace], durations, null, undefined, { kind: "column", key: "Beginn", dayFirst: true });
    expect(table.columns.map((column) => column.header)).toContain("First step start");
    expect(table.columns.map((column) => column.header)).toContain("Last step end");
    const row = [...table.rows][0];
    expect(row[3]).toBe(Date.UTC(2024, 2, 23, 13, 55));
    expect(row[4]).toBe(Date.UTC(2024, 2, 25, 10, 14));
    // Without a start column, as before.
    const plain = caseDurationTable([trace], durations, null);
    expect(plain.columns.map((column) => column.header)).toContain("First event");
    expect([...plain.rows][0][3]).toBe(Date.UTC(2024, 2, 23, 17, 27));
  });
});
