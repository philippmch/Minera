import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { lookalikeSteps, lookalikeValueChoices, mergeLookalikeValues, valuesAfterRenames } from "../src/step-names";
import { handoverCaseFilters } from "../src/attribute-breakdown";
import { mineFormEntries } from "../src/api";
import { describeFilters, handoversPhrase } from "../src/filter-summary";
import { filterFormSeed } from "../src/filter-form-seed";
import { hasActiveFilters } from "../src/app-logic";
import { carriedFiltersOffer } from "../src/carry-filters";
import { HandoverFilterList, LookalikeStepsNote } from "../src/components/StepRenameFields";
import { Resources } from "../src/components/Resources";
import type { MineraExport } from "../src/types";

// Round LM-C46: the cases behind a handover of work ("Huber → Kaya") kept or left out from its row on the Resources
// view, and values written in more than one way said and merged on the Filters form's attribute pickers.

describe("the cases behind a handover kept or left out (round LM-C46)", () => {
  const data = {
    dataset: "log.csv", resources: {
      resources: [{ name: "Huber", event_count: 40 }, { name: "Kaya", event_count: 40 }, { name: "Schulz, Anna", event_count: 10 }],
      handovers: [{ source: 0, target: 1, count: 12 }, { source: 1, target: 0, count: 4 }, { source: 0, target: 0, count: 6 }, { source: 2, target: 1, count: 3 }],
      total_handovers: 25,
    },
  } as unknown as MineraExport;

  it("offers Keep and Leave out on each handover row", () => {
    const html = renderToStaticMarkup(createElement(Resources, { data, onKeepHandover: () => {} }));
    expect(html).toContain("Keep the cases where work went from “Huber” to “Kaya”");
    expect(html).toContain("Leave out the cases where work went from “Schulz, Anna” to “Kaya”");
    // Work a resource passes to itself is hidden until asked for.
    expect(html).not.toContain("from “Huber” to “Huber”");
    expect(renderToStaticMarkup(createElement(Resources, { data }))).not.toContain("where work went");
    // A kept handover is tagged on its row.
    const kept = renderToStaticMarkup(createElement(Resources, { data, onKeepHandover: () => {}, keptHandovers: [["Huber", "Kaya"]] }));
    expect(kept.match(/>kept<\/span>/g)?.length).toBe(1);
    expect(kept).toContain("Kaya<span class=\"tag\" title=\"Only the cases with this handover are shown (Filters)\">kept</span>");
  });

  it("keeps and leaves out handovers side by side", () => {
    const kept = handoverCaseFilters(null, "Huber", "Kaya", true);
    expect(kept).toEqual({ keepHandovers: [["Huber", "Kaya"]], removeHandovers: undefined });
    const both = handoverCaseFilters({ ...kept, timeFrom: "2024-03-01" }, "Kaya", "Huber", false);
    expect(both.keepHandovers).toEqual([["Huber", "Kaya"]]);
    expect(both.removeHandovers).toEqual([["Kaya", "Huber"]]);
    expect(both.timeFrom).toBe("2024-03-01");
    // Kept twice: listed once. Kept after being left out: no longer left out.
    expect(handoverCaseFilters(both, "Huber", "Kaya", true).keepHandovers).toEqual([["Huber", "Kaya"]]);
    const again = handoverCaseFilters(both, "Kaya", "Huber", true);
    expect(again.keepHandovers).toEqual([["Huber", "Kaya"], ["Kaya", "Huber"]]);
    expect(again.removeHandovers).toBeUndefined();
    // Left out after being kept: no longer kept.
    expect(handoverCaseFilters(kept, "Huber", "Kaya", false)).toEqual({ keepHandovers: undefined, removeHandovers: [["Huber", "Kaya"]] });
  });

  it("sends them as JSON pairs (names with commas), counts them as a filter and says them", () => {
    const pairs: [string, string][] = [["Schulz, Anna", "Kaya"]];
    expect(mineFormEntries({ keepHandovers: pairs })).toContainEqual(["keep_handovers_json", JSON.stringify(pairs)]);
    expect(mineFormEntries({ removeHandovers: pairs })).toContainEqual(["remove_handovers_json", JSON.stringify(pairs)]);
    expect(mineFormEntries({ keepHandovers: [] }).some(([key]) => key.includes("handovers"))).toBe(false);
    expect(hasActiveFilters({ keepHandovers: pairs })).toBeTruthy();
    expect(hasActiveFilters({ removeHandovers: pairs })).toBeTruthy();
    expect(describeFilters({ keepHandovers: [["Huber", "Kaya"]] })).toEqual(["only cases where work went from “Huber” to “Kaya”"]);
    expect(describeFilters({ removeHandovers: [["Huber", "Kaya"]] })).toEqual(["cases where work went from “Huber” to “Kaya” left out"]);
    expect(handoversPhrase([["Huber", "Kaya"], ["Huber", "Schulz, Anna"]])).toBe("work went from “Huber” to “Kaya” or from “Huber” to “Schulz, Anna”");
    expect(handoversPhrase([["Huber", "Huber"], ["Huber", "Kaya"]])).toBe("“Huber” did two steps in a row or work went from “Huber” to “Kaya”");
    expect(handoversPhrase([["a", "b"], ["b", "c"], ["c", "d"], ["d", "e"], ["e", "f"]])).toBe("work went from “a” to “b” or from “b” to “c” or from “c” to “d” or 2 more handovers");
    expect(handoversPhrase([])).toBeNull();
  });

  it("brings them back into the Filters form, each to drop", () => {
    const { seed, carried } = filterFormSeed({ keepHandovers: [["Huber", "Kaya"]], removeHandovers: [["Kaya", "Kaya"]] });
    expect(seed.keepHandovers).toEqual([["Huber", "Kaya"]]);
    expect(seed.removeHandovers).toEqual([["Kaya", "Kaya"]]);
    expect(carried).toEqual({});
    const html = renderToStaticMarkup(createElement(HandoverFilterList, { kept: [["Huber", "Kaya"]], left: [["Kaya", "Kaya"]], onChange: () => {} }));
    expect(html).toContain("Handovers of work");
    expect(html).toContain("only cases where</span> <span>“Huber”</span>");
    expect(html).toContain("leave out cases where</span> <span>“Kaya”</span>");
    expect(html).toContain("Drop the handover filter Huber to Kaya");
    expect(renderToStaticMarkup(createElement(HandoverFilterList, { kept: [], left: [], onChange: () => {} }))).toBe("");
  });

  it("checks a carried handover's resources on the next log", () => {
    const log = { activities: ["Anlegen", "Prüfen"], resources: ["Huber", "Meier"] };
    const offer = carriedFiltersOffer({ from: "orders_nov.csv", filters: { keepHandovers: [["Huber", "Kaya"]] } }, log);
    expect(offer.missing).toEqual(["has no resource “Kaya”"]);
    expect(offer.keepsNothing).toBe(true);
    // After a resource rename the handover names the new name.
    const renamed = carriedFiltersOffer({ from: "orders_nov.csv", filters: { renameResources: [["Meier", "Kaya"]], keepHandovers: [["Huber", "Kaya"]] } }, log);
    expect(renamed.missing).toEqual([]);
    expect(renamed.keepsNothing).toBe(false);
    // Left out: nothing is kept the less.
    expect(carriedFiltersOffer({ from: "a.csv", filters: { removeHandovers: [["Huber", "Kaya"]] } }, log).keepsNothing).toBe(false);
  });
});

describe("values written in more than one way on the Filters form's attribute pickers (round LM-C46)", () => {
  const region = [{ value: "Nord", count: 634 }, { value: "Süd", count: 456 }, { value: "nord", count: 40 }, { value: "Sued", count: 33 }, { value: "NORD", count: 11 }];

  it("finds them among the picked column's values, not among numbers, dates or the step and resource columns", () => {
    const choices = lookalikeValueChoices("Region", region);
    expect(lookalikeSteps(choices).map((group) => group.names)).toEqual([["Nord", "nord", "NORD"], ["Süd", "Sued"]]);
    expect(lookalikeValueChoices("Betrag", [{ value: "1.0", count: 3 }, { value: "10", count: 4 }, { value: "2024-03-01", count: 1 }])).toEqual([]);
    expect(lookalikeValueChoices("org:resource", [{ value: "Huber", count: 3 }, { value: "huber", count: 1 }])).toEqual([]);
    expect(lookalikeValueChoices("concept:name", [{ value: "Prüfung", count: 3 }, { value: "Pruefung", count: 1 }])).toEqual([]);
  });

  it("shows the chips merged once the merge is set, counts added", () => {
    const renames = mergeLookalikeValues([], "Region", lookalikeSteps(lookalikeValueChoices("Region", region)));
    expect(renames).toEqual([["Region", "nord", "Nord"], ["Region", "NORD", "Nord"], ["Region", "Sued", "Süd"]]);
    expect(valuesAfterRenames(region, renames, "Region")).toEqual([{ value: "Nord", count: 685 }, { value: "Süd", count: 489 }]);
    // Another column's renames leave these chips alone.
    expect(valuesAfterRenames(region, [["Kanal", "web", "Web"]], "Region")).toEqual(region);
    // The merged chips have nothing left to merge.
    expect(lookalikeSteps(lookalikeValueChoices("Region", valuesAfterRenames(region, renames, "Region")))).toEqual([]);
  });

  it("says them above the chips with events as the unit and Merge setting them in the form", () => {
    const note = renderToStaticMarkup(createElement(LookalikeStepsNote, {
      kind: "value", column: "Region", unit: " events", where: "These chips and the attribute filter",
      mergeTitle: "Merge them here (Values renamed or merged below); Apply re-mines the log with them",
      activities: lookalikeValueChoices("Region", region), onMerge: () => {},
    }));
    expect(note).toContain("2 values of Region seem to be written in more than one way</strong>");
    expect(note).toContain("“Nord” (634 events), “nord” (40), “NORD” (11)");
    expect(note).toContain("These chips and the attribute filter count each as separate values");
    expect(note).toContain("Apply re-mines the log with them");
    // Cases by attribute keeps its own words.
    const table = renderToStaticMarkup(createElement(LookalikeStepsNote, { kind: "value", column: "Region", activities: [{ name: "Nord", count: 24 }, { name: "nord", count: 6 }], onMerge: () => {} }));
    expect(table).toContain("“Nord” (24 cases)");
    expect(table).toContain("Merge them in the filters (Values renamed or merged)");
  });
});
