// Round SL: every value of a column in the Filters panel with its number of cases, and a range for its numbers.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ColumnValueFilter, filterColumns, withAllValues } from "../src/components/ColumnValueFilter";
import { draftCondition, draftLines, newDraft, rangeOf, withRange, type ConditionDraft } from "../src/condition-drafts";
import type { AttributeCondition } from "../src/api";

const nothing = () => {};
const text = (html: string) => html.replace(/<[^>]*>/g, "|").replace(/\|+/g, "|");
const stat = (key: string, values: string[], distinct = values.length) => ({ key, distinct_values: distinct, values: values.map((value) => ({ value })) });
const vendors = Array.from({ length: 400 }, (_, index) => `V${1000 + index}`), frequent = vendors.slice(0, 25), amounts = Array.from({ length: 25 }, (_, index) => `${index}.5`);
const listed = filterColumns([stat("Vendor", frequent, 400), stat("Net value", amounts, 90_447), stat("Items", ["1", "2", "3", "4", "5", "6", "7"]), stat("Plant", ["Kassel", "Porto"])], [], ["ann"]);
const columns = withAllValues(listed, new Map([
  ["Vendor", { distinct: 400, values: vendors.map((name, index) => [name, 400 - index] as const) }],
  ["Net value", { distinct: 90_447, values: amounts.map((name) => [name, 2] as const), numbers: { min: 0.99, max: 98_221 } }],
  ["Items", { distinct: 7, values: [1, 2, 3, 4, 5, 6, 7].map((value) => [String(value), 10] as const), numbers: { min: 1, max: 7 } }],
]));
const numeric = new Set(["Net value", "Items"]);
const panel = (key: string, more: Partial<Parameters<typeof ColumnValueFilter>[0]> = {}, conditions: AttributeCondition[] = [{ key, keep: [] }]) =>
  renderToStaticMarkup(createElement(ColumnValueFilter, { columns, conditions, onChange: nothing, numeric, lines: [], onLines: nothing, ...more }));

describe("round SL: all values of a column", () => {
  it("takes the place of the most frequent ones once they are known", () => {
    expect(listed.find(({ key }) => key === "Vendor")!.values).toHaveLength(25);
    expect(columns.find(({ key }) => key === "Vendor")).toMatchObject({ distinct: 400, values: vendors });
    expect(columns.find(({ key }) => key === "Plant")).toBe(listed.find(({ key }) => key === "Plant"));
    expect(withAllValues(listed, new Map())).toBe(listed);
    // An answer without any value is no better than what was there.
    expect(withAllValues(listed, new Map([["Vendor", { distinct: 0, values: [] }]])).find(({ key }) => key === "Vendor")!.values).toEqual(frequent);
  });
  it("says how many cases have each, and no longer that one is to be typed in full", () => {
    const html = panel("Vendor");
    expect(text(html)).toContain("|V1000|400|V1001|399|");
    expect(html).toContain('title="399 cases have it"');
    expect(html).toContain("Find among 400 values");
    expect(text(html)).toContain("Show 200 more of 400");
    expect(html).not.toContain("type another one in full");
  });
  it("still says so as long as only the most frequent are known", () => {
    expect(text(panel("Vendor", { columns: listed }))).toContain("The 25 most frequent of 400 values are listed; type another one in full to pick it.");
  });
});

describe("round SL: a range of a column's numbers", () => {
  it("stands in the place of 90,000 amounts, and beside a few numbers", () => {
    const many = panel("Net value");
    expect(text(many)).toContain("|Net value from|");
    expect(many).toContain('placeholder="0.99"');
    expect(many).toContain('placeholder="98221"');
    expect(many).toContain("Or pick one of 90,447 values");
    expect(many).not.toContain('class="filters-chip unpicked"');
    expect(many).not.toContain("keep only these");
    const few = panel("Items");
    expect(text(few)).toContain("|Items from|");
    expect(few).toContain('class="filters-chip unpicked"');
    expect(text(panel("Vendor"))).not.toContain("Vendor from");
  });
  it("shows an amount that is picked by itself", () => {
    const html = panel("Net value", {}, [{ key: "Net value", keep: ["3.5"] }]);
    expect(text(html)).toContain("|3.5|2|");
    expect(html).toContain("keep only these");
  });
  it("is a line of the conditions, changed in its place and gone without bounds", () => {
    const other: ConditionDraft[] = [{ ...newDraft(), about: "step", step: "Pay", relation: "done" }];
    const from = withRange([other], "Net value", "100", "");
    expect(from).toHaveLength(2);
    expect(draftCondition(from[1][0], { error: "" })).toEqual({ condition: { kind: "number", key: "Net value", min: 100 } });
    const both = withRange(from, "Net value", "100", "500");
    expect(draftCondition(both[1][0], { error: "" })).toEqual({ condition: { kind: "number", key: "Net value", min: 100, max: 500 } });
    expect(rangeOf(both, "Net value")).toEqual({ at: 1, from: "100", to: "500" });
    expect(draftCondition(withRange(both, "Net value", "", "500")[1][0], { error: "" })).toEqual({ condition: { kind: "number", key: "Net value", max: 500 } });
    expect(withRange(both, "Net value", "", "")).toEqual([other]);
    expect(withRange([other], "Net value", "", "")).toEqual([other]);
    expect(draftLines(both, { error: "" }).lines).toHaveLength(2);
    expect(panel("Net value", { lines: both })).toContain('value="500"');
  });
  it("leaves a line alone that asks for something else as well", () => {
    const ranged = { ...newDraft(), about: "column:Net value", relation: "least" as const, min: "5" };
    expect(rangeOf([[ranged, { ...newDraft(), about: "step" }]], "Net value")).toBeNull();
    expect(rangeOf([[{ ...ranged, step: "Pay" }]], "Net value")).toBeNull();
    expect(rangeOf([[{ ...ranged, not: true }]], "Net value")).toBeNull();
    expect(rangeOf([[{ ...ranged, relation: "more" }]], "Net value")).toBeNull();
  });
});
