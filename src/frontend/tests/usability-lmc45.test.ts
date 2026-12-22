import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { columnRenames, mergeLookalikeValues, renameShownValue, valueRenamesPhrase, withColumnRenames, lookalikeSteps } from "../src/step-names";
import { attributeBreakdowns, resourceCaseFilters } from "../src/attribute-breakdown";
import { mineFormEntries } from "../src/api";
import { describeFilters } from "../src/filter-summary";
import { filterFormSeed } from "../src/filter-form-seed";
import { hasActiveFilters } from "../src/app-logic";
import { LookalikeStepsNote, ValueRenameList } from "../src/components/StepRenameFields";
import { AttributeBreakdownPanel } from "../src/components/AttributeBreakdownPanel";
import { Resources } from "../src/components/Resources";
import type { MineraExport, Trace } from "../src/types";

// Round LM-C45: values of other columns written in more than one way ("Nord", "nord", "Nord ") found in Cases by
// attribute and merged in one click (or renamed from their row), and a resource's cases kept or left out from its
// row on the Resources view.

/** 40 orders: Region "Nord" (24), "nord" (6), "NORD" (2), "Süd" (6), "Sued" (2); Kanal "Web"/"web"; an amount. */
function orders(): Trace[] {
  const regions = [...Array(24).fill("Nord"), ...Array(6).fill("nord"), "NORD", "NORD", ...Array(6).fill("Süd"), "Sued", "Sued"];
  return regions.map((region, c) => ({
    case_id: `A${c}`,
    events: [0, 1].map((activity) => ({ activity, timestamp: `2024-03-${String(1 + (c % 20)).padStart(2, "0")}T${10 + activity}:00:00`, resource: c % 2 ? "Huber" : "Kaya",
      attributes: { Region: region, Kanal: c % 7 ? "Web" : "web", Betrag: String(100 + c) } })),
  }));
}

describe("values written in more than one way (round LM-C45)", () => {
  it("finds them among a column's values, with their cases", () => {
    const breakdowns = attributeBreakdowns(orders());
    const region = breakdowns.find((entry) => entry.key === "Region")!;
    expect(region.lookalikes).toEqual([{ name: "Nord", count: 24 }, { name: "nord", count: 6 }, { name: "NORD", count: 2 }, { name: "Süd", count: 6 }, { name: "Sued", count: 2 }]);
    expect(lookalikeSteps(region.lookalikes!).map((group) => group.target)).toEqual(["Nord", "Süd"]);
    expect(breakdowns.find((entry) => entry.key === "Kanal")!.lookalikes).toEqual([{ name: "Web", count: 34 }, { name: "web", count: 6 }]);
    // Numbers are not compared.
    expect(breakdowns.find((entry) => entry.key === "Betrag")!.lookalikes).toBeUndefined();
  });

  it("merges them per column, keeping the other columns' renames", () => {
    const groups = lookalikeSteps([{ name: "Nord", count: 24 }, { name: "nord", count: 6 }, { name: "NORD", count: 2 }]);
    const merged = mergeLookalikeValues([["Kanal", "web", "Web"]], "Region", groups);
    expect(merged).toEqual([["Kanal", "web", "Web"], ["Region", "nord", "Nord"], ["Region", "NORD", "Nord"]]);
    expect(columnRenames(merged, "Region")).toEqual([["nord", "Nord"], ["NORD", "Nord"]]);
    // A merged value renames as one, and naming it back drops the pairs.
    const north = renameShownValue(merged, "Region", "Nord", "North");
    expect(columnRenames(north, "Region")).toEqual([["nord", "North"], ["NORD", "North"], ["Nord", "North"]]);
    // Naming it back: "Nord" keeps its own value again ("North" may have been a value of its own, so it joins too).
    expect(columnRenames(renameShownValue(north, "Region", "North", "Nord"), "Region")).toEqual([["nord", "Nord"], ["NORD", "Nord"], ["North", "Nord"]]);
    // "N" merged into "Nord" from its row.
    expect(renameShownValue([], "Region", "N", "Nord")).toEqual([["Region", "N", "Nord"]]);
    expect(withColumnRenames(merged, "Region", [])).toEqual([["Kanal", "web", "Web"]]);
  });

  it("sends them, counts them as a filter, says them and brings them back into the form", () => {
    const renames: [string, string, string][] = [["Region", "nord", "Nord"], ["Region", "NORD", "Nord"]];
    expect(mineFormEntries({ renameValues: renames })).toContainEqual(["rename_values_json", JSON.stringify(renames)]);
    expect(mineFormEntries({ renameValues: [] }).some(([key]) => key === "rename_values_json")).toBe(false);
    expect(hasActiveFilters({ renameValues: renames })).toBeTruthy();
    expect(describeFilters({ renameValues: renames })).toEqual(["“nord”, “NORD” merged as “Nord” in Region"]);
    expect(valueRenamesPhrase([...renames, ["Kanal", "web", "Web"]])).toBe("“nord”, “NORD” merged as “Nord” in Region; “web” named “Web” in Kanal");
    expect(valueRenamesPhrase([["A", "a", "1"], ["B", "b", "2"], ["C", "c", "3"]])).toBe("3 values renamed in 3 columns");
    expect(filterFormSeed({ renameValues: renames }).seed.renameValues).toEqual(renames);
    expect(filterFormSeed({ renameValues: renames }).carried).toEqual({});
  });

  it("lists them in the Filters form, each to undo", () => {
    const html = renderToStaticMarkup(createElement(ValueRenameList, { renames: [["Region", "nord", "Nord"]], onChange: () => {} }));
    expect(html).toContain("Values renamed or merged");
    expect(html).toContain("Region:</span> <span>“nord”</span>");
    expect(html).toContain("Keep the value nord of Region");
    expect(renderToStaticMarkup(createElement(ValueRenameList, { renames: [], onChange: () => {} }))).toBe("");
  });

  it("says them above the column's table, with Merge and a row's Rename…", () => {
    const note = renderToStaticMarkup(createElement(LookalikeStepsNote, { kind: "value", column: "Region", activities: [{ name: "Nord", count: 24 }, { name: "nord", count: 6 }], onMerge: () => {} }));
    expect(note).toContain("A value of Region seems to be written in more than one way</strong>");
    expect(note).toContain("“Nord” (24 cases), “nord” (6)");
    expect(note).toContain("This table, Keep and Leave out count them as separate values");
    expect(note).toContain("Merge them");
    const panel = renderToStaticMarkup(createElement(AttributeBreakdownPanel, { traces: orders(), activities: ["Auftrag", "Versand"], onFilter: () => {}, onMergeValues: () => {}, onRenameValue: () => {} }));
    // The first column shown is Kanal.
    expect(panel).toContain("A value of Kanal seems to be written in more than one way");
    expect(panel).toContain("Merge them");
    expect(panel).toContain("Rename or merge “web”");
    // Without the callbacks: the note without Merge, no Rename….
    const bare = renderToStaticMarkup(createElement(AttributeBreakdownPanel, { traces: orders(), activities: ["Auftrag", "Versand"] }));
    expect(bare).toContain("to be written in more than one way");
    expect(bare).not.toContain("Merge them");
    expect(bare).not.toContain("Rename or merge “web”");
  });
});

describe("a resource's cases kept or left out from the Resources view (round LM-C45)", () => {
  const data = { dataset: "log.csv", resources: { resources: [{ name: "Huber", event_count: 40 }, { name: "Kaya", event_count: 40 }], handovers: [{ source: 0, target: 1, count: 3 }], total_handovers: 3 } } as unknown as MineraExport;

  it("offers Keep and Leave out on each row", () => {
    const html = renderToStaticMarkup(createElement(Resources, { data, onKeepResource: () => {} }));
    expect(html).toContain("Keep the cases “Huber” worked on");
    expect(html).toContain("Leave out the cases “Kaya” worked on");
    expect(renderToStaticMarkup(createElement(Resources, { data }))).not.toContain("worked on");
  });

  it("keeps and leaves out resources side by side", () => {
    const huber = resourceCaseFilters(null, "Huber", true)!;
    expect(huber).toEqual({ attributeKey: "org:resource", attributeMode: "traces", keepAttributeValues: ["Huber"], removeAttributeValues: undefined });
    const both = resourceCaseFilters({ ...huber, timeFrom: "2024-03-01" }, "Kaya", false)!;
    expect(both.keepAttributeValues).toEqual(["Huber"]);
    expect(both.removeAttributeValues).toEqual(["Kaya"]);
    expect(both.timeFrom).toBe("2024-03-01");
    expect(describeFilters(both)).toContain("only cases “Huber” worked on");
    expect(describeFilters(both)).toContain("cases “Kaya” worked on left out");
    // Kept again: no longer left out.
    const again = resourceCaseFilters(both, "Kaya", true)!;
    expect(again.keepAttributeValues).toEqual(["Huber", "Kaya"]);
    expect(again.removeAttributeValues).toBeUndefined();
    // The attribute filter on another column (or on one step): the app goes by id.
    // Round LM-C55: beside another column, a further condition on the resource (was: null, the cases by id).
    expect(resourceCaseFilters({ attributeKey: "Region", attributeMode: "traces", keepAttributeValues: ["Nord"] }, "Huber", true))
      .toEqual({ attributeKey: "Region", attributeMode: "traces", keepAttributeValues: ["Nord"], attributeConditions: [{ key: "org:resource", keep: ["Huber"] }] });
    expect(resourceCaseFilters({ attributeKey: "org:resource", attributeMode: "traces", attributeActivity: "Prüfung", keepAttributeValues: ["Huber"] }, "Kaya", true)?.attributeConditions)
      .toEqual([{ key: "org:resource", keep: ["Kaya"] }]);
    expect(resourceCaseFilters({ attributeKey: "org:resource", attributeMode: "events", removeAttributeValues: ["Huber"] }, "Kaya", false)?.attributeConditions)
      .toEqual([{ key: "org:resource", remove: ["Kaya"] }]);
  });

  it("says the filter as the cases a resource worked on", () => {
    expect(describeFilters({ attributeKey: "org:resource", attributeMode: "traces", keepAttributeValues: ["Huber"] })).toEqual(["only cases “Huber” worked on"]);
    expect(describeFilters({ attributeKey: "org:resource", attributeMode: "traces", keepAttributeValues: ["Huber", "Kaya"] })).toEqual(["only cases “Huber” or “Kaya” worked on"]);
    expect(describeFilters({ attributeKey: "org:resource", attributeMode: "traces", removeAttributeValues: ["Huber"] })).toEqual(["cases “Huber” worked on left out"]);
    // Events of a resource (the form's own attribute filter) read as before.
    expect(describeFilters({ attributeKey: "org:resource", attributeMode: "events", removeAttributeValues: ["Huber"] })[0]).toContain("events removed");
  });
});
