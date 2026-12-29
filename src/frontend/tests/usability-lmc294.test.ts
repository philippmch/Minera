// Round LM-C294: a filter's words lead to its field in the panel, filters that leave no case say which one to give up, and
// wide tables read as cards on a phone.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { nameCells, CardRows } from "../src/components/CardRows";
import { Filters } from "../src/components/Filters";
import { backWithout, NoCasesLeft } from "../src/components/NoCasesLeft";
import { filterParts, type AppliedOptions } from "../src/filter-parts";

// SSR selects the disclosure of the filters as open; every other hook remains real.
const disclosure = vi.hoisted(() => ({ open: false, index: 0 }));
vi.mock("react", async (original) => { const actual = await original<typeof import("react")>(); return { ...actual, useState: ((initial: unknown) => actual.useState(disclosure.open && disclosure.index++ === 0 ? true : initial)) as typeof actual.useState }; });
afterEach(() => { disclosure.open = false; disclosure.index = 0; });

const places = (applied: AppliedOptions) => filterParts(applied).map(({ at, key }) => key === undefined ? at : `${at}:${key}`);
const nothing = () => {};

describe("where a filter was set", () => {
  it("names the place of the everyday filters", () => {
    expect(places({ topVariants: 12, timeFrom: "2025-01-01T00:00:00Z", timeTo: "2025-02-01T00:00:00Z", timeMode: "events", caseDurationMin: 864000 } as AppliedOptions)).toEqual(["variants", "time", "length"]);
    expect(places({ startActivities: ["Logged"], removeActivities: ["Closed"], removeResources: ["System"] } as AppliedOptions)).toEqual(["ends", "activities", "resources"]);
    // The panel has fields for one pair of steps; several picked on the map are only carried along.
    expect(places({ keepDirectlyFollows: ["A -> B"] } as AppliedOptions)).toEqual(["succession"]);
    expect(places({ keepDirectlyFollows: ["A -> B", "B -> C"] } as AppliedOptions)).toEqual([undefined, undefined]);
  });
  it("opens the column whose values a filter is about", () => {
    expect(places({ attributeConditions: [{ key: "Trade", keep: ["Heating"] }] } as unknown as AppliedOptions)).toEqual(["values:Trade"]);
    // What one step says stands in the list of values already picked, not under the column.
    expect(places({ attributeConditions: [{ key: "Trade", keep: ["Heating"], activity: "Logged" }] } as unknown as AppliedOptions)).toEqual(["values-picked"]);
  });
  it("gives each line of conditions a place of its own", () => {
    const line = (value: string) => [{ kind: "value", key: "Trade", values: [value] }];
    expect(places({ caseConditions: [line("Heating"), line("Plumbing")] } as unknown as AppliedOptions)).toEqual(["conditions-0", "conditions-1"]);
  });
  it("has each of these places in the open panel", () => {
    disclosure.open = true;
    const html = renderToStaticMarkup(createElement(Filters, { activities: ["Order", "Pay"], resources: ["Ann", "Ben"], lifecycles: ["start", "complete"], attributes: [], caseAttributes: [], active: false, mining: false, onApply: nothing } as never));
    for (const place of ["time", "variants", "length", "ends", "span", "activities", "resources", "lifecycles", "frequency", "sample", "pattern", "rework", "path", "succession"]) expect(html, place).toContain(`data-place="${place}"`);
  });
  it("makes a chip's words a button only where the panel has a field", () => {
    const parts = [...filterParts({ topVariants: 3 } as AppliedOptions), { text: "2 more filters", without: {} }];
    const html = renderToStaticMarkup(createElement(Filters, { activities: ["Order"], resources: [], lifecycles: [], attributes: [], caseAttributes: [], active: true, mining: false, onApply: nothing, onPut: nothing,
      summary: { shown: 5, total: 9, phrases: ["x"], parts }, initialFilters: { topVariants: 3 } } as never));
    expect(html).toMatch(/<button[^>]*filters-part-text[^>]*>the 3 most common variants<\/button>/);
    expect(html).toContain("<span>2 more filters</span>");
  });
});

describe("filters that leave no case", () => {
  const page = (applied: AppliedOptions, more = {}) => renderToStaticMarkup(createElement(NoCasesLeft, { parts: filterParts(applied), total: 4200, busy: false, onCount: async () => null, onPut: nothing, onChange: nothing, onClear: nothing, ...more }));
  it("says what comes back without each", () => {
    expect([null, undefined, 0, 1, 1963].map(backWithout)).toEqual([null, null, "without it there is still no case", "without it: 1 case", "without it: 1,963 cases"]);
  });
  it("lists the filters with ways to change and to take off each", () => {
    const html = page({ topVariants: 12, caseDurationMin: 25920000 }, { onUndo: nothing });
    expect(html).toContain("None of the 4,200 cases of the log meets all 2 filters.");
    expect(html.match(/>Change</g)).toHaveLength(2);
    expect(html.match(/>Take off</g)).toHaveLength(2);
    expect(html).toContain("Undo the last change");
    expect(html).toContain("Show all 4,200 cases");
  });
  it("offers no second way to take off the only filter", () => {
    const html = page({ caseDurationMin: 25920000 });
    expect(html).toContain("None of the 4,200 cases of the log meets the filter.");
    expect(html).not.toContain("Take off");
    expect(html).not.toContain("Undo");
  });
});

describe("wide tables on a phone", () => {
  const cell = (colSpan = 1) => ({ colSpan, dataset: {} as Record<string, string> });
  const head = (text: string, hidden = false) => ({ textContent: text, querySelector: () => hidden ? {} : null, getAttribute: () => null });
  const table = (heads: object[], rows: ReturnType<typeof cell>[][]) => ({ querySelectorAll: (selector: string) => selector.includes("thead") ? heads : rows.map((children) => ({ children })) }) as unknown as HTMLTableElement;
  it("writes the column's name on each figure, not on what names the row or on buttons", () => {
    const row = [cell(), cell(), cell(), cell()], wide = [cell(), cell(), cell(2)];
    nameCells(table([head("From"), head("To"), head("Times ↓"), head("Cases", true)], [row, wide]), 2);
    expect(row.map(({ dataset }) => dataset.label)).toEqual([undefined, undefined, "Times", undefined]);
    expect(wide[2].dataset.label).toBeUndefined();
  });
  it("takes a name back when the column goes", () => {
    const row = [cell(), cell()];
    nameCells(table([head("Step"), head("Times")], [row]), 1);
    nameCells(table([head("Step"), head("")], [row]), 1);
    expect(row[1].dataset).toEqual({});
  });
  it("keeps the box the table scrolled in", () => {
    expect(renderToStaticMarkup(createElement(CardRows, { lead: 2, children: null }))).toBe('<div class="query-table-wrap card-rows card-pairs"></div>');
  });
});
