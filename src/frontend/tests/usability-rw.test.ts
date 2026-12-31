// Round RW: a step that comes in batches, counted once: eight tests of one blood sample are one "Lab", thirty items picked one "Item picked".
import { createElement, type ContextType, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { mineFormEntries, type FilterOptions } from "../src/api";
import { hasActiveFilters, leavesOut } from "../src/app-logic";
import { carriedFiltersOffer } from "../src/carry-filters";
import { KeepCommonStepsContext } from "../src/components/CommonStepsOffer";
import { DetailStepsNote } from "../src/components/DetailStepsNote";
import { BatchOnce, OnceStepsField } from "../src/components/OnceStepsField";
import { detailStepSlices } from "../src/detail-steps";
import { filterFormSeed } from "../src/filter-form-seed";
import { filterParts } from "../src/filter-parts";
import { describeFilters } from "../src/filter-summary";
import { comesInBatches, countedEachTime, countedOnce, ONCE_WITHIN, onceOf, stepsCountedOnce } from "../src/once-steps";
import { stoppedCasesFiltered } from "../src/open-cases";
import { filtersWithRenames } from "../src/rename-carry";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

const HOUR = 3_600_000, OTHER: NonNullable<FilterOptions["stepConditions"]>[number] = [{ kind: "value", key: "org:resource", values: ["Bot"], not: true }];
const LAB = countedOnce(undefined, ["Lab"]), BOTH = countedOnce(LAB, ["Medication", "Lab"]);
const TESTS = ["Sodium", "Potassium", "Glucose", "CRP", "Urea", "Calcium", "TSH", "Iron"], ADVICE = ["Cardiology", "Neurology", "Urology", "Surgery", "Dietitian", "Psychiatry"];

describe("the steps counted once", () => {
  it("are asked of the server as steps that are others, do not follow themselves, or not so soon", () => {
    const sent = Object.fromEntries(mineFormEntries({ stepConditions: LAB }));
    // The rows test_review_lmc240.cpp reads.
    expect(JSON.parse(sent.step_conditions_json as string)).toEqual([["1", "not", "first", "Lab"], ["1", "not", "alike", "concept:name", "before"], ["1", "is", "gap", "start", "", "before", "", "14400.001", ""]]);
    expect(ONCE_WITHIN).toBe(14_400);
  });
  it("stand in one line, beside other conditions", () => {
    expect(BOTH).toHaveLength(1);
    expect(onceOf(BOTH[0])).toEqual({ steps: ["Lab", "Medication"], within: ONCE_WITHIN });
    const mixed = countedOnce([OTHER], ["Lab"]);
    expect(mixed[0]).toEqual(OTHER);
    expect(stepsCountedOnce({ stepConditions: mixed })).toEqual(["Lab"]);
    expect(countedOnce([OTHER], [])).toEqual([OTHER]);
    expect(countedEachTime(mixed, ["Lab"])).toEqual([OTHER]);
    expect(countedEachTime(BOTH, ["Lab"])).toEqual(countedOnce(undefined, ["Medication"]));
    expect(countedEachTime(LAB, ["Lab"])).toBeUndefined();
    expect(countedEachTime(LAB, ["Medication"])).toEqual(LAB);
  });
  it("are told from conditions somebody wrote", () => {
    const [own, alike, gap] = LAB[0];
    for (const line of [[own, alike], [{ ...own, not: false }, alike, gap], [own, { ...alike, after: true }, gap], [own, { ...alike, key: "Ward" }, gap], [own, alike, { ...gap, max: 9e9 }], [own, alike, { ...gap, against: { kind: "opening" as const } }], OTHER]) expect(onceOf(line)).toBeNull();
  });
  it("are said in words, with a place of their own in the panel", () => {
    expect(describeFilters({ stepConditions: BOTH })).toEqual(["“Lab” and “Medication” counted once where they come again within 4 hours"]);
    expect(describeFilters({ stepConditions: LAB })).toEqual(["“Lab” counted once where it comes again within 4 hours"]);
    // After what they were read as.
    expect(describeFilters({ stepConditions: LAB, renameActivities: [["a", "Lab"], ["b", "Lab"]] })).toEqual(["“a”, “b” merged as “Lab”", "“Lab” counted once where it comes again within 4 hours"]);
    const parts = filterParts({ stepConditions: [OTHER, ...LAB] });
    expect(parts.map(({ at }) => at)).toEqual(["steps-0", "batches"]);
    expect(parts[1].without).toEqual({ stepConditions: [OTHER] });
    expect(filterFormSeed({ stepConditions: BOTH }).seed.stepConditions).toEqual(BOTH);
  });
  it("leave no case and no kind of step out", () => {
    expect(leavesOut({ stepConditions: LAB })).toBe(false);
    expect(leavesOut({ stepConditions: [OTHER, ...LAB] })).toBe(true);
    expect(hasActiveFilters({ stepConditions: LAB })).toBe(true);
    expect(stoppedCasesFiltered({ stepConditions: LAB })).toBe(false);
    expect(stoppedCasesFiltered({ stepConditions: [...LAB, OTHER] })).toBe(true);
  });
  it("are no step the next export lacks", () => {
    const offer = (stepConditions: FilterOptions["stepConditions"]) => carriedFiltersOffer({ from: "may.csv", filters: { stepConditions } }, { dataset: "june.csv", activities: ["Round"], resources: [] });
    expect(offer(LAB)!.missing).toEqual([]);
    expect(offer([[{ kind: "first", values: ["Lab"] }]])!.missing).not.toEqual([]);
  });
  it("follow a new name, and are left alone once taken apart", () => {
    const renames: [string, string][] = [["Lab: Iron", "Lab"], ["Lab: Zinc", "Lab"], ["Pill", "Medication"]], names = { activities: ["Lab: Iron", "Lab: Zinc", "Pill", "Round"] };
    const filters: FilterOptions = { renameActivities: renames, stepConditions: [OTHER, ...BOTH] };
    expect(stepsCountedOnce(filtersWithRenames(filters, { renameActivities: renames.map(([from, to]) => [from, to === "Lab" ? "Laboratory" : to]) }, names).filters)).toEqual(["Laboratory", "Medication"]);
    const apart = filtersWithRenames(filters, { renameActivities: [renames[2]] }, names);
    expect(apart).toMatchObject({ lost: [], filters: { stepConditions: [OTHER, ...countedOnce(undefined, ["Medication"])] } });
    expect(filtersWithRenames({ ...filters, stepConditions: LAB }, { renameActivities: undefined }, names).filters.stepConditions).toBeUndefined();
  });
});

describe("a batch", () => {
  it("is a habit of a step, not two of it by chance", () => {
    expect(comesInBatches({ again: 20, events: 100 })).toBe(true);
    expect(comesInBatches({ again: 19, events: 100 })).toBe(false);
    expect(comesInBatches({ events: 0 })).toBe(false);
  });
  // Tests of one sample at one moment, again four hours and a second later; advice asked one at a time.
  const names = ["Admission", "Round", "Letter", "Discharge", ...TESTS.map((name) => `Lab: ${name}`), ...ADVICE.map((name) => `Consultation: ${name}`)], id = (name: string) => names.indexOf(name);
  const traces = Array.from({ length: 240 }, (_, index) => {
    let time = Date.UTC(2025, 0, 1) + index * HOUR, seed = index * 7919 + 13;
    const draw = (of: readonly string[], many: number) => { const left = [...of]; return Array.from({ length: many }, () => { seed = (seed * 1103515245 + 12345) % 2147483648; return left.splice(Math.floor(seed / 2147483648 * left.length), 1)[0]; }); };
    const events: { activity: number; timestamp: string }[] = [], put = (name: string, after: number) => { time += after; events.push({ activity: id(name), timestamp: new Date(time).toISOString() }); };
    put("Admission", 0);
    draw(TESTS, 4).forEach((test, at) => put(`Lab: ${test}`, at ? 0 : HOUR));
    draw(TESTS, 2).forEach((test, at) => put(`Lab: ${test}`, at ? 4 * HOUR : 4 * HOUR + 1_000));
    for (const who of draw(ADVICE, 3)) { put(`Consultation: ${who}`, 2 * HOUR); put("Round", HOUR); }
    put("Letter", HOUR); put("Discharge", HOUR);
    return { case_id: `C${index}`, events };
  }) as unknown as Trace[];
  it("is found where the steps are read as fewer", () => {
    const groups = wholly(detailStepSlices(traces, names, []))!.groups;
    expect(groups.map(({ name, events, again }) => [name, events, again])).toEqual([["Lab", 1_440, 960], ["Consultation", 720, 0]]);
  });
  const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  const shown = (what: ReactElement, offer: Partial<NonNullable<ContextType<typeof KeepCommonStepsContext>>>) => renderToStaticMarkup(createElement(KeepCommonStepsContext.Provider, { value: { keep: () => {}, busy: false, ...offer } }, what));
  it("is counted once with the offer, unless that is unticked", () => {
    const data = { dataset: "batches.csv", trace_count: 240, event_count: 3_000, activities: names.map((name) => ({ name, count: 1 })), traces, edges: [], variants: [] } as unknown as MineraExport;
    const html = shown(createElement(DetailStepsNote, { data }), { merge: () => {} });
    expect(text(html)).toContain("Count a batch once “Lab” again within 4 hours is the same step still: 480 instead of 1,440");
    expect(html.match(/type="checkbox"[^>]*checked/g)).toHaveLength(3);
  });
  it("is offered on the step's card, with the way back", () => {
    const card = (given: Partial<Parameters<typeof BatchOnce>[0]>, once: string[] = []) => text(shown(createElement(BatchOnce, { name: "Item picked", times: 180, events: 240, wait: 33, ...given }), { once, countOnce: () => {} }));
    expect(card({})).toBe("Comes in batches: 180 times right after itself. Count a batch once");
    expect(card({}, ["Item picked"])).toBe("Counted once where it comes again within 4 hours. Count every time");
    expect(card({ times: 0 }, ["Item picked"])).toContain("Count every time");
    for (const other of [{ times: 20 }, { wait: 5 * 3600 }, { wait: undefined }]) expect(card(other)).toBe("");
    expect(shown(createElement(BatchOnce, { name: "Item picked", times: 180, events: 240, wait: 33 }), {})).toBe("");
  });
  it("can be set in the filters for any step", () => {
    const form = renderToStaticMarkup(createElement(OnceStepsField, { steps: ["Lab", "Round"], lines: LAB, onChange: () => {} }));
    expect(text(form)).toContain("Lab ×");
    expect(form).toContain("<option value=\"Round\">");
    expect(form).not.toContain("<option value=\"Lab\">");
    expect(renderToStaticMarkup(createElement(OnceStepsField, { steps: [], lines: [], onChange: () => {} }))).toBe("");
  });
});
