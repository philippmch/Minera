// Round SM: the filters panel begins with what is used most, steps and people are folded; groups side by side can be ticked.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Filters, stepFieldsSet } from "../src/components/Filters";
import { GroupOverviewPanel } from "../src/components/GroupOverviewPanel";
import { GroupPicker } from "../src/components/GroupPicker";
import { flatCaseSlices } from "../src/flat-cases";
import { wholly } from "../src/slices";
import { groupOverview } from "../src/group-overview";
import { calendarSeconds } from "../src/calendar-seconds";
import { longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

// SSR selects the disclosure of the filters as open; every other hook remains real.
const disclosure = vi.hoisted(() => ({ open: false, index: 0 }));
vi.mock("react", async (original) => { const actual = await original<typeof import("react")>(); return { ...actual, useState: ((initial: unknown) => actual.useState(disclosure.open && disclosure.index++ === 0 ? true : initial)) as typeof actual.useState }; });
afterEach(() => { disclosure.open = false; disclosure.index = 0; });
const panel = (more: object = {}) => {
  disclosure.open = true; disclosure.index = 0;
  const html = renderToStaticMarkup(createElement(Filters, { activities: ["Order", "Pay"], resources: ["Ann", "Ben"], lifecycles: ["start", "complete"], attributes: [{ key: "Vendor", distinct_values: 2, values: [{ value: "A" }, { value: "B" }] }], caseAttributes: [], active: false, mining: false, onApply: () => {}, ...more } as never));
  disclosure.open = false;
  return html;
};
/** The opening tag of the fold that holds a place. */
const foldOf = (html: string, place: string) => { const before = html.slice(0, html.indexOf(`data-place="${place}"`)); return before.lastIndexOf("<details") > before.lastIndexOf("</details>") ? before.slice(before.lastIndexOf("<details")).split(">")[0] + ">" : null; };

describe("round SM: the filters panel", () => {
  it("begins with the time, the values, how long cases take, the conditions and the variants", () => {
    const html = panel(), at = ['data-place="time"', 'data-place="values"', 'data-place="length"', "Conditions combined", 'data-place="variants"', "Steps and people", "More log filters"].map((text) => html.indexOf(text));
    expect(at.every((place) => place > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    for (const place of ["time", "values", "length", "variants"]) expect(foldOf(html, place), place).toBeNull();
  });
  it("folds steps and people, unless one of them is filtered", () => {
    for (const place of ["activities", "resources", "lifecycles"]) expect(foldOf(panel(), place), place).toMatch(/^<details(?!.* open)/);
    for (const initialFilters of [{ removeActivities: ["Pay"] }, { renameResources: [["Ann", "Anna"]] }, { activityWithLifecycle: true }]) expect(foldOf(panel({ initialFilters }), "activities")).toMatch(/ open/);
    expect(foldOf(panel({ initialFilters: { topVariants: 3 } }), "activities")).not.toMatch(/ open/);
    expect(foldOf(panel({ initialRemovedLifecycles: ["start"] }), "lifecycles")).toMatch(/ open/);
  });
  it("knows which filters those are", () => {
    expect([{}, { removeResources: [] }, { topVariants: 2 }, { attributeKey: "Vendor" }].map(stepFieldsSet)).toEqual([false, false, false, false]);
    expect([{ removeResources: ["Ann"] }, { attributeKey: "concept:name" }, { stepConditions: [[{ kind: "repeated" as const }]] }].map(stepFieldsSet)).toEqual([true, true, true]);
  });
});

const group = (id: string, cases: number, holds: (index: number) => boolean) => ({ id, cases, holds, name: { short: id, words: `cases with Vendor “${id}”` } });
describe("round SM: groups side by side", () => {
  const traces = Array.from({ length: 90 }, (_, index) => ({ case_id: `${index}`, attributes: {}, events: [0, 1].map((activity) => ({ activity, timestamp: new Date(Date.UTC(2025, 0, 1 + index, activity * (1 + index % 3))).toISOString() })) })) as unknown as Trace[];
  const overview = groupOverview(wholly(flatCaseSlices(traces, ["Order", "Pay"])), ["A", "B", "C"].map((id, place) => group(id, 30, (index) => index % 3 === place)), calendarSeconds, false)!;
  const shown = (ticked?: object) => renderToStaticMarkup(createElement(GroupOverviewPanel, { overview, label: "Vendor", byStart: false, duration: longDuration, working: false, ticked, onPick: () => {}, onPickOf: () => {}, onPart: () => {} } as never));
  it("have a box each to take several together, where that can be done", () => {
    expect(shown()).not.toContain("checkbox");
    const html = shown({ ids: new Set(["B"]), onTick: () => {}, bar: null });
    expect(html.match(/type="checkbox"/g)).toHaveLength(3);
    expect(html.match(/<input[^>]*>/g)!.filter((box) => box.includes("checked")).map((box) => box.match(/aria-label="([^"]*)"/)![1])).toEqual(["Take “B” together with others"]);
    expect(html).toContain("tick several");
    expect(shown({ ids: new Set(["B"]), onTick: () => {}, bar: "2 together" })).not.toContain("tick several");
  });
  it("are picked by a click each, those chosen marked", () => {
    const html = renderToStaticMarkup(createElement(GroupPicker, { label: "Vendor", side: "With", groups: Array.from({ length: 60 }, (_, at) => group(`V${at}`, 60 - at, () => false)), chosen: ["V3", "V55"], onChange: () => {}, onDone: () => {} }));
    // The chosen one further down is there too.
    expect(html.match(/aria-pressed="true"[^>]*>(V\d+)/g)).toHaveLength(2);
    expect(html).toContain("Show all 60");
    expect(html).toContain("Find among 60");
  });
});
