import { describe, expect, it } from "vitest";
import { csvHeaderNames, csvRecords } from "../src/app-logic";
import { attributeBreakdowns, breakdownFilters, durationStandOuts, listParts, listSeparator, requestCaseIds, requestText, standOuts, waitStandOuts, wholeCases, wholeLogCounts } from "../src/attribute-breakdown";
import { describeFilters } from "../src/filter-summary";
import { milestoneColumns, milestonePlan, milestoneText, stepByColumns, withMilestoneSteps } from "../src/csv-milestones";
import { areDatedNotes, datedNotes } from "../src/csv-notes";
import { fileWithRepeatedColumnsJoined } from "../src/csv-repeated";
import { logColumnsText } from "../src/components/LogColumnsLine";
import type { Trace } from "../src/types";

// Round LM-C61: lists in a cell read item by item, and Jira's comments read as steps.

const table = (text: string) => {
  const records = csvRecords(text, false, Number.POSITIVE_INFINITY).map((record) => csvHeaderNames(record, ","));
  return { names: records[0], rows: records.slice(1) };
};

/** One case of two events, `hours` apart, with `labels` on both. */
const trace = (id: number, labels: string | null, hours: number): Trace => {
  const start = Date.UTC(2025, 0, 6) + id * 3_600_000;
  const at = (ms: number) => new Date(ms).toISOString();
  const attributes: Record<string, string> = labels === null ? {} : { Labels: labels };
  return { case_id: `C${id}`, events: [
    { activity: 0, timestamp: at(start), attributes }, { activity: 1, timestamp: at(start + hours * 3_600_000), attributes },
  ] } as unknown as Trace;
};
const KINDS: Array<[string | null, number]> = [["backend", 10], ["urgent", 2], ["backend, urgent", 2], ["ux", 10], ["urgent, ux", 2], ["backend, ux", 10], [null, 10]];
const traces = Array.from({ length: 140 }, (_, index) => { const [labels, hours] = KINDS[index % KINDS.length]; return trace(index, labels, hours + (index % 5) / 10); });
const labels = (of: readonly Trace[] = traces) => attributeBreakdowns(of).find((entry) => entry.key === "Labels")!;

describe("round LM-C61: a column of lists by item", () => {
  it("sees a list by items that stand alone too, not a place, a name or a sentence", () => {
    expect(listSeparator([["backend", 5], ["urgent", 3], ["backend, urgent", 2], ["urgent, backend", 1]])).toBe(", ");
    expect(listSeparator([["vip", 5], ["phone", 3], ["vip; phone", 2], ["phone; vip", 1]])).toBe("; ");
    expect(listSeparator([["Berlin, Germany", 5], ["Munich, Germany", 3], ["Paris, France", 2]])).toBeNull();
    expect(listSeparator([["Smith, John", 5], ["Smith, Anna", 3], ["Huber", 2]])).toBeNull();
    expect(listSeparator([["Invoice", 5], ["Order", 3], ["Order / Return", 2]])).toBeNull();
    expect(listParts("a, b, a", ", ")).toEqual(["a", "b"]);
  });

  it("counts a case under each item it holds, durations of the item's cases", () => {
    const entry = labels();
    expect(entry.list).toEqual({ separator: ", ", items: 3 });
    expect(entry.values.map((row) => [row.label, row.cases, row.events])).toEqual([["backend", 60, 120], ["urgent", 60, 120], ["ux", 60, 120]]);
    expect(entry.values[1].item!.members).toEqual(["backend, urgent", "urgent", "urgent, ux"]);
    expect(entry.values[1].median! / 3600).toBeCloseTo(2.2, 5);
    expect(entry.more).toBeNull();
    expect(entry.lookalikes).toBeUndefined();
  });

  it("lists 25 items and counts the cases with any other once", () => {
    const many = Array.from({ length: 300 }, (_, index) => trace(index, index % 7 ? `t${index % 30}` : `t${index % 30}, t${(index + 1) % 30}`, 5));
    const entry = labels(many);
    expect(entry.values).toHaveLength(25);
    const listed = new Set(entry.values.map((row) => row.value));
    const others = many.filter((item) => listParts(item.events[0].attributes!.Labels!, ", ").some((part) => !listed.has(part))).length;
    expect(entry.more).toEqual({ values: 5, cases: others });
  });

  it("keeps and leaves out an item's cases by the values holding it, named as the item", () => {
    const row = labels().values.find((item) => item.value === "urgent")!;
    const request = { key: "Labels", level: "event" as const, keep: true, row };
    expect(requestText(request)).toBe("cases with Labels holding “urgent”");
    expect(requestCaseIds(traces, request)).toHaveLength(60);
    const kept = breakdownFilters(null, request).filters;
    expect(kept).toMatchObject({ attributeKey: "Labels", attributeMode: "traces", keepAttributeValues: ["backend, urgent", "urgent", "urgent, ux"], attributeValuesText: "holding “urgent”" });
    expect(describeFilters(kept)).toEqual(["only cases with Labels holding “urgent”"]);
    expect(describeFilters(breakdownFilters(null, { ...request, keep: false }).filters)).toEqual(["cases with Labels holding “urgent” left out"]);
    const both = breakdownFilters(kept, { ...request, row: labels().values.find((item) => item.value === "ux")! }).filters;
    expect(both.attributeValuesText).toBe("holding “urgent” or “ux”");
    expect(new Set(both.keepAttributeValues)).toEqual(new Set(["backend, urgent", "urgent", "urgent, ux", "ux", "backend, ux"]));
    // Beside a filter on another column: one more condition, by the same values.
    const beside = breakdownFilters({ attributeKey: "Team", attributeMode: "traces", keepAttributeValues: ["A"] }, { ...request, shown: traces }).filters;
    expect(beside.attributeConditions).toEqual([{ key: "Labels", keep: ["backend, urgent", "urgent", "urgent, ux"] }]);
  });

  it("names an item in the stand-outs, and counts it in the whole log", () => {
    const entries = attributeBreakdowns(traces);
    const found = durationStandOuts(traces, entries, ["A", "B"]);
    expect(found.map((item) => item.label)).toContain("Labels holding “urgent”");
    // Round LM-C193: and the step they wait longer for, item by item.
    expect(waitStandOuts(traces, entries, ["A", "B"]).filter((item) => item.key === "Labels").every((item) => item.row.item !== undefined)).toBe(true);
    const whole = wholeLogCounts(traces, entries);
    const row = entries[0].values.find((item) => item.value === "urgent")!;
    expect(wholeCases(whole, entries[0], row)).toBe(60);
    const shown = traces.filter((item) => (item.events[0].attributes?.Labels ?? "").includes("ux"));
    // Among them no label but "ux" stands alone; read as the whole log reads the column, still item by item.
    expect(whole.lists).toEqual(new Map([["event:Labels", ", "]]));
    expect(labels(shown).list).toBeUndefined();
    const read = attributeBreakdowns(shown, { lists: whole.lists });
    expect(read[0].values.map((item) => [item.label, item.cases])).toEqual([["ux", 60], ["backend", 20], ["urgent", 20]]);
    const mixed = [...shown, ...traces.filter((item) => !item.events[0].attributes?.Labels).slice(0, 10)];
    expect(standOuts(mixed, attributeBreakdowns(mixed, { lists: whole.lists }), whole, ["A", "B"]).find((item) => item.value === "ux")).toMatchObject({ label: "Labels holding “ux”", cases: 60, wholeCases: 60 });
    // The cases kept to "ux" (or with it left out) say nothing of the other labels: the filter was on them.
    expect(standOuts(shown, read, whole, ["A", "B"])).toEqual([]);
    const without = traces.filter((item) => !shown.includes(item));
    expect(standOuts(without, attributeBreakdowns(without, { lists: whole.lists }), whole, ["A", "B"])).toEqual([]);
  });
});

const JIRA = [
  "Issue key,Status,Assignee,Reporter,Created,Updated,Resolved,Labels,Labels,Comment,Comment",
  'PAY-1,Done,ana,ben,09/Feb/25 12:04 AM,17/Feb/25 12:02 PM,16/Feb/25 01:45 AM,backend,urgent,"10/Feb/25 08:00 AM;carl;Logs, please; all of them","11/Feb/25 09:30 AM;ben;Line one\nline two"',
  "PAY-2,Open,carl,ana,07/May/25 08:36 AM,08/May/25 03:08 AM,,urgent,,08/May/25 03:08 AM;carl;On it,",
  "PAY-3,Done,ana,dev,01/Mar/25 09:00 AM,05/Mar/25 10:00 AM,04/Mar/25 05:30 PM,,,,",
].join("\n") + "\n";

describe("round LM-C61: dated entries (Jira's comments) as steps", () => {
  it("reads the entries of a cell", () => {
    expect(datedNotes("10/Feb/25 08:00 AM;carl;Logs, please; all\n11/Feb/25 09:30 AM;ben;Line one\nline two")).toEqual([
      { date: "10/Feb/25 08:00 AM", who: "carl", text: "Logs, please; all" }, { date: "11/Feb/25 09:30 AM", who: "ben", text: "Line one\nline two" }]);
    expect(datedNotes("2025-01-02 10:00:00")).toEqual([]);
    expect(datedNotes("vip; phone; email")).toEqual([]);
    expect(areDatedNotes([])).toBe(false);
  });

  it("joins the comment columns an entry a line and reads each entry as a step by its author", async () => {
    const joined = (await fileWithRepeatedColumnsJoined(new File([JIRA], "jira.csv"), JIRA, false))!;
    const text = await joined.file.text();
    const { names, rows } = table(text);
    expect(names).toEqual(["Issue key", "Status", "Assignee", "Reporter", "Created", "Updated", "Resolved", "Labels", "Comment"]);
    expect(datedNotes(rows[0][8])).toHaveLength(2);
    const found = milestoneColumns(names, rows)!;
    // Offered, not ticked, beside two dates that make a process.
    expect(found.dates.map((date) => `${date.name}:${date.step}`)).toEqual(["Created:true", "Updated:false", "Resolved:true", "Comment:false"]);
    expect(milestoneText(found, ["Created", "Resolved"])).toContain("“Comment” (dated entries: tick to read each as a step by its author)");
    const steps = ["Created", "Resolved", "Comment"];
    const by = stepByColumns(names, rows, steps, ["Issue key"]);
    expect(by).toEqual(["Reporter", null, "Comment"]);
    const plan = milestonePlan(names, found, steps, "Issue key", { Created: "Reporter", Comment: "Comment" }, "Assignee");
    const out = table(withMilestoneSteps(text, ",", plan));
    const at = (name: string) => out.names.indexOf(name);
    expect(out.names).not.toContain("Comment");
    expect(out.rows.map((row) => [row[0], row[at("Activity")], row[at("Timestamp")], row[at("Resource")]])).toEqual([
      ["PAY-1", "Created", "09/Feb/25 12:04 AM", "ben"], ["PAY-1", "Comment", "10/Feb/25 08:00 AM", "carl"], ["PAY-1", "Comment", "11/Feb/25 09:30 AM", "ben"], ["PAY-1", "Resolved", "16/Feb/25 01:45 AM", "ana"],
      ["PAY-2", "Created", "07/May/25 08:36 AM", "ana"], ["PAY-2", "Comment", "08/May/25 03:08 AM", "carl"],
      ["PAY-3", "Created", "01/Mar/25 09:00 AM", "dev"], ["PAY-3", "Resolved", "04/Mar/25 05:30 PM", "ana"]]);
    expect(logColumnsText({ caseColumn: "Issue key", resourceColumn: "Resource" }, null, steps, { Created: "Reporter", Comment: "Comment" }, "Assignee"))
      .toContain("“Reporter” for “Created”, the author of each “Comment” and “Assignee” for the other steps");
  });

  it("ticks the entries where a case has one other date (issues still open)", () => {
    const { names, rows } = table("Issue key,Reporter,Created,Updated,Comment\nA-1,ana,2025-01-02 10:00,2025-01-03 10:00,2025-01-03 10:00;ben;Hi\nA-2,ana,2025-01-02 11:00,2025-01-02 11:00,\nA-3,ben,2025-01-04 10:00,2025-01-05 10:00,2025-01-05 10:00;ana;Yes\n");
    expect(milestoneColumns(names, rows)!.dates.filter((date) => date.step).map((date) => date.name)).toEqual(["Created", "Comment"]);
  });
});
