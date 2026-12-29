// Round LM-C295: what is set in the Filters panel and not applied yet stays when the filters change from elsewhere, and a
// file's columns are checked by the rows that hold them.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Landing } from "../src/components/Landing";
import { filterParts, type AppliedOptions } from "../src/filter-parts";
import { draftBefore, withDraft } from "../src/form-draft";
import { columnsToCheck } from "../src/picker-columns";

const options = (value: unknown) => value as AppliedOptions;
const trade = { key: "Trade", keep: ["Heating"] }, city = { key: "City", keep: ["Ulm"] };

describe("a change in the panel that is not applied yet", () => {
  it("stays when another filter is taken off in the bar", () => {
    const applied = options({ caseDurationMin: 864000, topVariants: 12 });
    const draft = { before: applied, now: options({ caseDurationMin: 1209600, topVariants: 12 }) };
    const without = filterParts(applied).find(({ text }) => /variant/.test(text))!.without;
    expect(withDraft(draft, without)).toEqual({ form: { caseDurationMin: 1209600 }, applied: { caseDurationMin: 864000 } });
  });
  it("does not bring back the filter that was taken off", () => {
    const before = options({ attributeConditions: [trade], minLength: 3 }), now = options({ attributeConditions: [trade, city], minLength: 3 });
    expect(withDraft({ before, now }, options({ minLength: 3 })).form).toEqual({ minLength: 3, attributeConditions: [city] });
    // Nor where Keep in a table had written it in fields of its own.
    const kept = options({ caseAttributeKey: "City", keepCaseAttributeValues: ["Ulm"], minLength: 3 });
    const asked = options({ attributeConditions: [{ key: "case:City", keep: ["Ulm"] }], minLength: 3 });
    expect(withDraft({ before: asked, now: options({ ...asked, minLength: 5 }) }, options({ minLength: 3 })).form).toEqual({ minLength: 5 });
    expect(withDraft({ before: asked, now: options({ ...asked, minLength: 5 }) }, kept).form).toEqual({ attributeConditions: [{ key: "case:City", keep: ["Ulm"] }], minLength: 5 });
  });
  it("takes out what the draft took out, and leaves out nothing else", () => {
    const before = options({ removeActivities: ["Closed", "Logged"] }), now = options({ removeActivities: ["Logged"] });
    expect(withDraft({ before, now }, options({ removeActivities: ["Closed", "Logged", "Paid"] })).form).toEqual({ removeActivities: ["Logged", "Paid"] });
    expect(withDraft({ before, now: options({}) }, options({ removeActivities: ["Closed", "Logged"], minLength: 2 })).form).toEqual({ minLength: 2 });
  });
  it("keeps the options of one filter together", () => {
    const before = options({}), now = options({ startActivities: ["Logged"], startActivitiesPositive: false });
    expect(withDraft({ before, now }, options({ topVariants: 3 })).form).toEqual({ topVariants: 3, startActivities: ["Logged"], startActivitiesPositive: false });
    const dates = options({ timeFrom: "2025-01-01", timeTo: "2025-02-01", timeMode: "events" });
    expect(withDraft({ before: dates, now: options({ ...dates, timeTo: "2025-03-01" }) }, options({})).form).toEqual({ ...dates, timeTo: "2025-03-01" });
  });
  it("is over once the filters say the same", () => {
    const now = options({ minLength: 3 });
    expect(withDraft({ before: options({}), now }, now)).toEqual({ form: now });
    expect(withDraft({ before: now, now }, options({ topVariants: 3 }))).toEqual({ form: { topVariants: 3 } });
    expect(withDraft(null, now)).toEqual({ form: now });
  });
  it("can be carried on a second time, over an Undo", () => {
    // Trade was applied, City added in the panel; Trade is taken off in the bar, then that is undone.
    const applied = options({ attributeConditions: [trade] });
    const first = withDraft({ before: applied, now: options({ attributeConditions: [trade, city] }) }, options({}));
    expect(first).toEqual({ form: { attributeConditions: [city] }, applied: {} });
    const now = options({ attributeConditions: [city], minLength: undefined });
    const before = draftBefore(first.form, first.applied!, now);
    expect(withDraft({ before, now }, applied).form).toEqual({ attributeConditions: [trade, city] });
  });
});

describe("opening a file", () => {
  it("shows the chosen columns first, the others as the file has them", () => {
    const names = ["Ticket", "Priority", "Trade", "Status", "Changed At", "Changed By"], chosen: Record<string, number> = { Ticket: 0, Status: 2, "Changed By": 6, "Changed At": 4 };
    expect(columnsToCheck(names, (name) => chosen[name] ?? null).map((at) => names[at])).toEqual(["Ticket", "Status", "Changed At", "Changed By", "Priority", "Trade"]);
    expect(columnsToCheck(names, () => null)).toEqual([0, 1, 2, 3, 4, 5]);
    // Steps from dates stand side by side in the order of the file.
    expect(columnsToCheck(["Sent", "Id", "Note", "Back"], (name) => name === "Id" ? 0 : name === "Note" ? null : 3)).toEqual([1, 0, 3, 2]);
  });
  it("says nothing of dropping where there is only a finger", () => {
    const html = renderToStaticMarkup(createElement(Landing, { onOpenFile: () => {} } as never));
    expect(html).toContain('<span class="with-finger">Choose an event log</span>');
    expect(html).toContain('<span class="with-mouse">Drop an event log here</span>');
  });
});
