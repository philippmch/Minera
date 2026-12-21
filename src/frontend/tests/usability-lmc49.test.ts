import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { MineraExport, Trace } from "../src/types";
import { workOverTime, workSplit, WORK_SPLIT_NONE } from "../src/work-over-time";
import { splitPartName, workOverTimeCsv, workOverTimeTable } from "../src/components/WorkOverTime";
import { buildDottedChart, dottedKeys } from "../src/dotted-chart";
import { dottedPalette } from "../src/components/DottedChart";
import { CaseLink, OpenCaseContext } from "../src/components/CaseLink";
import { EventLogView } from "../src/components/EventLogView";

// Round LM-C49: Work over time split by a column, and a case opened in the Event log from where its id is shown.

const event = (activity: number, timestamp: string, resource?: string, attributes?: Record<string, string>) => ({ activity, timestamp, ...(resource ? { resource } : {}), ...(attributes ? { attributes } : {}) });
const traces: Trace[] = [
  { case_id: "R1", attributes: { Priorität: "hoch" }, events: [event(0, "2024-09-02T08:00:00Z", "Huber", { Team: "Nord" }), event(1, "2024-10-05T08:00:00Z", "Kaya", { Team: "Nord" })] },
  { case_id: "R2", attributes: { Priorität: "normal" }, events: [event(0, "2024-09-01T08:00:00Z", "Meier", { Team: "Süd" }), event(1, "2024-09-01T20:00:00Z", "Meier", { Team: "Süd" })] },
  { case_id: "R3", attributes: { Priorität: "normal" }, events: [event(0, "2024-09-03T08:00:00Z", "Huber", { Team: "Nord" }), event(2, "not a time"), event(1, "2024-11-04T09:00:00Z", undefined, { Team: "Nord" })] },
  { case_id: "R4", events: [event(0, "2024-11-03T08:00:00Z", "Huber"), event(2, "2024-11-04T09:00:00Z", "Kaya", { Team: "West" })] },
];
const names = ["Eingang", "Prüfung", "Zahlung"];

describe("Work over time split by a column (round LM-C49)", () => {
  const work = workOverTime(traces, "month")!;
  it("counts each month's events by value, the values with the most events first", () => {
    const split = workSplit(traces, work, { kind: "event", key: "Team" }, names);
    expect(work.buckets.map((bucket) => bucket.events)).toEqual([4, 1, 3]);
    expect(split.labels).toEqual(["Nord", "Süd", WORK_SPLIT_NONE, "West"]);
    expect(split.parts).toBe(4);
    const month = (i: number) => [...split.events.slice(i * split.parts, (i + 1) * split.parts)];
    expect(month(0)).toEqual([2, 2, 0, 0]);
    expect(month(1)).toEqual([1, 0, 0, 0]);
    expect(month(2)).toEqual([1, 0, 1, 1]);
    // Every part adds up to the month's events.
    work.buckets.forEach((bucket, i) => expect(month(i).reduce((a, b) => a + b, 0)).toBe(bucket.events));
    expect(split.totals).toEqual([{ events: 4, cases: 2 }, { events: 2, cases: 1 }, { events: 1, cases: 1 }, { events: 1, cases: 1 }]);
  });
  it("splits the cases in progress only when each case has one value", () => {
    expect(workSplit(traces, work, { kind: "event", key: "Team" }, names).open).toBeNull();
    expect(workSplit(traces, work, { kind: "step" }, names).open).toBeNull();
    const prio = workSplit(traces, work, { kind: "case", key: "Priorität" }, names);
    // Ties go by the values' sorted order, as the dotted chart's colours: "(none)" before "hoch".
    expect(prio.labels).toEqual(["normal", WORK_SPLIT_NONE, "hoch"]);
    const open = (i: number) => [...prio.open!.slice(i * prio.parts, (i + 1) * prio.parts)];
    // R1 (hoch) Sep-Oct, R2 (normal) Sep, R3 (normal) Sep-Nov, R4 (none) Nov.
    expect(open(0)).toEqual([2, 0, 1]);
    expect(open(1)).toEqual([1, 0, 1]);
    expect(open(2)).toEqual([1, 1, 0]);
    work.buckets.forEach((bucket, i) => expect(open(i).reduce((a, b) => a + b, 0)).toBe(bucket.open));
  });
  it("adds up the values past the eighth, and knows each step's id", () => {
    const many: Trace[] = Array.from({ length: 10 }, (_, i) => ({ case_id: `c${i}`, events: Array.from({ length: 10 - i }, (_, n) => event(0, `2024-01-0${1 + (n % 9)}T10:00:00Z`, `P${i}`)) }));
    const split = workSplit(many, workOverTime(many, "month")!, { kind: "resource" }, ["A"]);
    expect(split.labels).toEqual(["P0", "P1", "P2", "P3", "P4", "P5", "P6", "P7"]);
    expect(split.others).toBe(2);
    expect(split.totals[8]).toEqual({ events: 3, cases: 2 });
    expect(splitPartName(split, 8, "resource")).toBe("2 other values");
    expect(workSplit(traces, work, { kind: "step" }, names).steps).toEqual([0, 1, 2]);
  });
  it("gives a value the colour the dotted chart gives it", () => {
    for (const by of [{ kind: "resource" as const }, { kind: "event" as const, key: "Team" }, { kind: "step" as const }]) {
      const chart = buildDottedChart(traces);
      const coloring = dottedKeys(chart, traces, by, names);
      const dotted = dottedPalette(chart, coloring.keys).legend.map(([key]) => by.kind === "step" ? names[key] : coloring.labels[key]);
      expect(workSplit(traces, work, by, names).labels).toEqual(dotted);
    }
  });
  it("names events without a value after the column, and writes the parts into the sheet and the CSV", () => {
    const split = workSplit(traces, work, { kind: "case", key: "Priorität" }, names);
    expect(splitPartName(split, 1, "Priorität")).toBe("no Priorität");
    const table = workOverTimeTable(work, undefined, { split, label: "Priorität" });
    expect(table.columns.slice(7).map((column) => column.header)).toEqual([
      "Events · Priorität normal", "Events · Priorität no Priorität", "Events · Priorität hoch",
      "Cases in progress · Priorität normal", "Cases in progress · Priorität no Priorität", "Cases in progress · Priorität hoch"]);
    expect([...table.rows][2].slice(7)).toEqual([1, 2, 0, 1, 1, 0]);
    const csv = workOverTimeCsv(work, undefined, { split, label: "Priorität" }).split("\n");
    expect(csv[0].endsWith(",Cases in progress · Priorität hoch")).toBe(true);
    expect(csv[3]).toBe("2024-11-01,3,2,1,2,0,1,2,0,1,1,0");
    expect(workOverTimeCsv(work).split("\n")[0]).toBe("month starting (UTC),events,cases in progress,cases started,cases finished,cases open at the end");
  });
});

describe("a case opened in the Event log (round LM-C49)", () => {
  it("is a link where the app can open it, plain text elsewhere", () => {
    expect(renderToStaticMarkup(createElement(CaseLink, { id: "R1", from: "x" }))).toBe("R1");
    const html = renderToStaticMarkup(createElement(OpenCaseContext.Provider, { value: () => {} }, createElement(CaseLink, { id: "R1", from: "x" })));
    expect(html).toContain('class="case-link"');
    expect(html).toContain("Open case R1 in the Event log");
    expect(renderToStaticMarkup(createElement(OpenCaseContext.Provider, { value: () => {} }, createElement(CaseLink, { id: "", from: "x" })))).toBe("(empty ID)");
  });
  const data = { dataset: "invoices.csv", trace_count: traces.length, event_count: 9, traces, activities: names.map((name) => ({ name, count: 1 })) } as unknown as MineraExport;
  it("shows the case alone and open, saying where it was opened from", () => {
    const html = renderToStaticMarkup(createElement(EventLogView, { data, caseRequest: { id: "R3", from: "the dotted chart", serial: 1 } }));
    expect(html).toContain("opened from the dotted chart");
    expect(html).toContain("Show all cases");
    expect(html.match(/class="case open"/g)?.length).toBe(1);
    expect(html).toContain('<span class="case-id">R3</span>');
    expect(html).not.toContain('<span class="case-id">R1</span>');
  });
  it("says when the filters leave the case out", () => {
    const html = renderToStaticMarkup(createElement(EventLogView, { data, filtered: true, caseRequest: { id: "R9", from: "a batch", serial: 2 } }));
    expect(html).toContain("is not among the 4 cases shown: the filters leave it out");
    expect(html).not.toContain("No case has");
  });
});
