import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { lookalikeSteps, mergeLookalikes, renamedSteps, renamesPhrase, resourceSpelling, stepSpelling } from "../src/step-names";
import { mineFormEntries } from "../src/api";
import { describeFilters } from "../src/filter-summary";
import { filterFormSeed } from "../src/filter-form-seed";
import { hasActiveFilters } from "../src/app-logic";
import { carriedFiltersOffer } from "../src/carry-filters";
import { LookalikeStepsNote, StepRenameAction, StepRenameFields } from "../src/components/StepRenameFields";

// Round LM-C44: resources renamed or merged as steps are ("huber" and "Huber " as "Huber"), resources written in more
// than one way found and merged in one click, and a step renamed from Timing's step table.
describe("renaming and merging resources (round LM-C44)", () => {
  const base = ["Huber", "huber", "Huber ", "Meier", "Anna Huber", "Huber, Anna"];

  it("compares resources as steps are, their words in any order", () => {
    expect(resourceSpelling("Huber")).toBe(resourceSpelling("huber "));
    expect(resourceSpelling("Huber, Anna")).toBe(resourceSpelling("Anna Huber"));
    expect(resourceSpelling("Müller")).toBe(resourceSpelling("Mueller"));
    expect(resourceSpelling("User_1")).toBe(resourceSpelling("user 1"));
    expect(resourceSpelling("User 1")).not.toBe(resourceSpelling("User 2"));
    // Steps keep their word order.
    expect(stepSpelling("Check invoice")).not.toBe(stepSpelling("Invoice check"));
    expect(stepSpelling("Huber, Anna")).toBe(stepSpelling("Huber Anna"));
  });

  it("groups lookalike resources under the name used most", () => {
    const counts = [{ name: "Huber", count: 1180 }, { name: "huber", count: 40 }, { name: "Huber ", count: 2 }, { name: "Meier", count: 900 },
      { name: "Anna Huber", count: 30 }, { name: "Huber, Anna", count: 7 }];
    expect(lookalikeSteps(counts, resourceSpelling)).toEqual([
      { names: ["Huber", "huber", "Huber "], target: "Huber", others: 42 },
      { names: ["Anna Huber", "Huber, Anna"], target: "Anna Huber", others: 7 },
    ]);
    // As steps, "Huber, Anna" and "Anna Huber" stay apart.
    expect(lookalikeSteps(counts).map((group) => group.target)).toEqual(["Huber"]);
    const merged = mergeLookalikes([], base, lookalikeSteps(counts, resourceSpelling));
    expect(merged).toEqual([["huber", "Huber"], ["Huber ", "Huber"], ["Huber, Anna", "Anna Huber"]]);
    expect(renamedSteps(base, merged)).toEqual(["Huber", "Meier", "Anna Huber"]);
  });

  it("sends them, counts them as a filter and says them in the summary", () => {
    expect(mineFormEntries({ renameResources: [["huber", "Huber"]] })).toContainEqual(["rename_resources_json", JSON.stringify([["huber", "Huber"]])]);
    expect(mineFormEntries({ renameResources: [] }).some(([key]) => key === "rename_resources_json")).toBe(false);
    expect(mineFormEntries({ renameActivities: [["a", "b"]] }).some(([key]) => key === "rename_resources_json")).toBe(false);
    expect(hasActiveFilters({ renameResources: [["huber", "Huber"]] })).toBeTruthy();
    expect(describeFilters({ renameResources: [["huber", "Huber"], ["Huber ", "Huber"]] })).toEqual(["“huber”, “Huber ” merged as “Huber”"]);
    expect(renamesPhrase([["a", "1"], ["b", "2"], ["c", "3"], ["d", "4"]], "resources")).toBe("4 resources renamed");
    expect(describeFilters({ renameActivities: [["Pruefung", "Prüfung"]], renameResources: [["huber", "Huber"]] }))
      .toEqual(["“Pruefung” named “Prüfung”", "“huber” named “Huber”"]);
  });

  it("brings applied resource renames back into the form", () => {
    const seed = filterFormSeed({ renameResources: [["huber", "Huber"]], removeResources: ["Huber"] });
    expect(seed.seed.renameResources).toEqual([["huber", "Huber"]]);
    expect(seed.seed.removedResources).toEqual(["Huber"]);
  });

  it("checks carried filters against the renamed resources", () => {
    const offer = carriedFiltersOffer({ from: "a.csv", filters: { renameResources: [["huber", "Huber"]], keepResources: ["Huber"] } },
      { activities: ["A"], resources: ["huber", "Meier"] });
    expect(offer.keepsNothing).toBe(false);
    expect(offer.missing).toEqual([]);
    const elsewhere = carriedFiltersOffer({ from: "a.csv", filters: { renameResources: [["huber", "Huber"]] } }, { activities: ["A"], resources: ["Meier"] });
    expect(elsewhere.missing.join(" ")).toContain("resource “huber”");
  });

  it("shows the form's resource rows", () => {
    const html = renderToStaticMarkup(createElement(StepRenameFields, { kind: "resource", base, renames: [["huber", "Huber"], ["Huber ", "Huber"]], onChange: () => {} }));
    expect(html).toContain("Rename or merge resources");
    expect(html).toContain("merges with “Huber”");
    expect(html).toContain("+ Rename a resource");
    expect(html).toContain("Resource to rename (1)");
    // The steps' rows read as before.
    expect(renderToStaticMarkup(createElement(StepRenameFields, { base: ["A", "B"], renames: [], onChange: () => {} }))).toContain("Rename or merge steps");
  });

  it("says lookalike resources with a Merge button", () => {
    const activities = [{ name: "Huber", count: 1180 }, { name: "huber", count: 40 }, { name: "Meier", count: 900 }];
    const html = renderToStaticMarkup(createElement(LookalikeStepsNote, { kind: "resource", activities, onMerge: () => {} }));
    expect(html).toContain("A resource seems to be written in more than one way</strong>");
    expect(html).toContain("“Huber” (1,180), “huber” (40)");
    expect(html).toContain("The Resources view and the handover network count them as separate resources");
    expect(html).toContain("Merge them");
    const here = renderToStaticMarkup(createElement(LookalikeStepsNote, { kind: "resource", activities, where: "This table and the handovers below" }));
    expect(here).toContain("This table and the handovers below count them as separate resources");
    expect(renderToStaticMarkup(createElement(LookalikeStepsNote, { kind: "resource", activities: activities.slice(2) }))).toBe("");
  });
});

describe("a step renamed from Timing (round LM-C44)", () => {
  it("opens the rename at once from the step table", () => {
    const html = renderToStaticMarkup(createElement(StepRenameAction, { name: "Pruefung", names: ["Prüfung", "Pruefung"], onRename: () => {}, startOpen: true }));
    expect(html).toContain("New name of Pruefung");
    expect(html).toContain(">Rename</button>");
    expect(html).not.toContain("Rename or merge…");
    // On the map it starts closed, as before.
    expect(renderToStaticMarkup(createElement(StepRenameAction, { name: "Pruefung", names: [], onRename: () => {} }))).toContain("Rename or merge…");
  });

  it("names the tables that split a lookalike step", () => {
    const html = renderToStaticMarkup(createElement(LookalikeStepsNote, { activities: [{ name: "Prüfung", count: 9 }, { name: "Pruefung", count: 1 }], where: "The tables below" }));
    expect(html).toContain("The tables below count them as separate steps");
  });
});
