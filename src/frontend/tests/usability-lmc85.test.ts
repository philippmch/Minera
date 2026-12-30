import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { breakdownFilters, durationStandOuts, attributeBreakdowns, stepStandOuts, stepStandOutSlices } from "../src/attribute-breakdown";
import { ColumnValueFilter, filterColumns, togglePicked } from "../src/components/ColumnValueFilter";
import { filterFormSeed } from "../src/filter-form-seed";
import { caseEndings, unfinishedIds } from "../src/open-cases";
import { encodingNote, openableLogFile } from "../src/opened-log-file";
import { wholly } from "../src/slices";
import { dayDuration, durationBuckets, longDuration, stepLabel, workingDuration } from "../src/timing-overview";
import { formatDuration, type Trace } from "../src/types";

// Round LM-C85: the same amount for a duration on every view, findings that do not only say a case has not ended,
// a column's values picked in the Filters panel, and gzipped XES in other encodings.

const DAY = 86400, at = (day: number, hour = 0) => new Date(Date.UTC(2025, 0, 1 + day, hour)).toISOString();
const trace = (id: string, steps: [number, number, number?][], attributes: Record<string, string> = {}): Trace =>
  ({ case_id: id, attributes, events: steps.map(([activity, day, hour]) => ({ activity, timestamp: at(day, hour ?? 0), attributes: {} })) }) as unknown as Trace;

describe("LM-C85: durations", () => {
  it("reads the amount the short form beside it does", () => {
    for (const seconds of [90, 5400, 6600, 33 * 3600, 13.8 * DAY, 28.7 * DAY, 99 * DAY])
      expect(parseFloat(longDuration(seconds))).toBeCloseTo(parseFloat(formatDuration(seconds)), 0);
    expect([13.8 * DAY, 33 * 3600, 110 * 60, 27.1 * DAY, 100 * DAY, 800 * DAY].map((seconds) => longDuration(seconds))).toEqual(["13.8 days", "1.4 days", "1.8 hours", "27.1 days", "100 days", "2.2 years"]);
    expect([59.98 * 60, 23.99 * 3600, 45].map((seconds) => longDuration(seconds))).toEqual(["1 hour", "1 day", "45 seconds"]);
    expect([0, 3600, DAY, 13.8 * DAY].map(dayDuration)).toEqual(["under a day", "under a day", "1 day", "13.8 days"]);
    expect([1800, 3600, 20 * 3600].map((seconds) => workingDuration(seconds, 8))).toEqual(["30 minutes", "1 working hour", "2.5 working days"]);
  });
  it("counts bands of weeks in days and names the unit once", () => {
    const cases = Array.from({ length: 40 }, (_, index) => ({ caseId: `${index}`, seconds: (index < 30 ? 31 + index % 20 : 60 + index) * DAY, events: 2 }));
    expect(durationBuckets(cases).map((band) => band.label).slice(0, 2)).toEqual(["28 – 35 days", "35 – 42 days"]);
    expect([stepLabel(91 * DAY), stepLabel(182 * DAY), stepLabel(365 * DAY)]).toEqual(["3 months", "6 months", "1 year"]);
  });
});

describe("LM-C85: findings", () => {
  // 0 Ask, 1 Order, 2 Pay, 3 Look, 4 Call, 5 Visit; the last ones cases have only just been asked for and looked at, called about or visited, each way that a third of them go: where most went one way, nothing is told of who came further
  // than the ones who left off on it (round LM-C303). (Round LM-C188: with the asking
  // alone they would last 0 seconds, which is not told as a length whether the case is over or not.)
  const activities = ["Ask", "Order", "Pay", "Look", "Call", "Visit"];
  const done = Array.from({ length: 80 }, (_, index) => trace(`d${index}`, [[0, index], [3 + index % 3, index + 1], [1, index + 2 + index % 3], [2, index + 9 + index % 5]]));
  const fresh = Array.from({ length: 24 }, (_, index) => trace(`f${index}`, [[0, 92, index], [3 + index % 3, 92, index + 30]]));
  it("does not say that cases which have not come to a step yet are short", () => {
    const traces = [...done, ...fresh], ended = function* () { return unfinishedIds(caseEndings(traces, activities)); };
    expect(stepStandOuts(traces, activities).map((item) => item.label)).toContain("through “Order”");
    expect(wholly(stepStandOutSlices(traces, activities, 5, undefined, ended))).toEqual([]);
  });
  it("keeps a step that also tells the finished cases apart", () => {
    const quick = Array.from({ length: 40 }, (_, index) => trace(`q${index}`, [[0, index], [2, index + 1 + index % 2]]));
    const traces = [...done, ...quick, ...fresh], ended = function* () { return unfinishedIds(caseEndings(traces, activities)); };
    expect(wholly(stepStandOutSlices(traces, activities, 5, undefined, ended)).map((item) => item.label)).toContain("through “Order”");
  });
  it("tells two values that split nearly all cases once, by the smaller one", () => {
    const traces = Array.from({ length: 200 }, (_, index) => {
      const type = index < 4 ? "C" : index % 4 === 0 ? "B" : "A";
      return trace(`c${index}`, [[0, 0], [2, type === "B" ? 20 + index % 7 : 5 + index % 4]], { Type: type });
    });
    expect(durationStandOuts(traces, attributeBreakdowns(traces), activities).map((item) => item.label)).toEqual(["Type “B”"]);
  });
});

describe("LM-C85: a column's values in the Filters panel", () => {
  const column = (key: string, values: string[], distinct = values.length) => ({ key, distinct_values: distinct, values: values.map((value) => ({ value, count: 1 })) });
  const columns = filterColumns([column("concept:name", ["A"]), column("Plant", ["Cologne", "Munich"])], [column("Plant", ["X"]), column("Customer", ["c1", "c2"], 900)], ["Ann"]);
  it("lists people, the events' and the cases' columns", () => {
    expect(columns.map(({ key, label }) => [key, label])).toEqual([["org:resource", "Who worked on it"], ["Plant", "Plant"], ["case:Plant", "Plant (of the case)"], ["case:Customer", "Customer"]]);
  });
  it("picks and unpicks values, each column a condition of its own", () => {
    let conditions = togglePicked([], "Plant", "Cologne", true);
    conditions = togglePicked(conditions, "case:Customer", "c1", false);
    conditions = togglePicked(conditions, "Plant", "Munich", true);
    expect(conditions).toEqual([{ key: "Plant", keep: ["Cologne", "Munich"] }, { key: "case:Customer", remove: ["c1"] }]);
    conditions = togglePicked(togglePicked(conditions, "Plant", "Cologne", true), "Plant", "Munich", true);
    expect(conditions).toEqual([{ key: "case:Customer", remove: ["c1"] }]);
    const html = renderToStaticMarkup(createElement(ColumnValueFilter, { columns, conditions, onChange: () => {} }));
    expect(html).toContain('aria-pressed="true">c1</button>');
    expect(html).toContain("The 2 most frequent of 900 values are listed");
  });
  it("shows what was kept from the Event log, and joins values kept there later", () => {
    const { seed, carried } = filterFormSeed({ attributeKey: "Plant", attributeMode: "traces", keepAttributeValues: ["Cologne"], caseAttributeKey: "Customer", removeCaseAttributeValues: ["c2"] });
    expect(seed.attributeConditions).toEqual([{ key: "Plant", keep: ["Cologne"] }, { key: "case:Customer", remove: ["c2"] }]);
    expect(carried).toEqual({});
    // One that drops events, or is read on one step, has no field there and stays as it is.
    expect(filterFormSeed({ attributeKey: "Plant", removeAttributeValues: ["Cologne"] }).carried).toEqual({ attributeKey: "Plant", removeAttributeValues: ["Cologne"] });
    const row = { label: "Munich", value: "Munich" } as never;
    expect(breakdownFilters({ attributeConditions: seed.attributeConditions }, { key: "Plant", level: "event", keep: true, row })).toEqual({
      filters: { attributeConditions: [{ key: "Plant", keep: ["Cologne", "Munich"] }, { key: "case:Customer", remove: ["c2"] }] }, replaces: null });
  });
});

describe("LM-C85: gzipped XES in another encoding", () => {
  const xes = (encoding: string) => `<?xml version="1.0" encoding="${encoding}"?>\n<log><trace><string key="concept:name" value="1"/><event><string key="concept:name" value="Prüfung für Köln"/></event></trace></log>`;
  const packed = async (bytes: Uint8Array<ArrayBuffer>) => new File([await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer()], "log.xes.gz");
  it("opens as the UTF-8 the server reads", async () => {
    const opened = await openableLogFile(await packed(Uint8Array.from(xes("ISO-8859-1"), (letter) => letter.charCodeAt(0))));
    expect(opened.name).toBe("log.xes");
    expect(await opened.text()).toContain("Prüfung für Köln");
    expect(encodingNote(opened)).toBeUndefined();
  });
  it("leaves one in UTF-8, or that is no gzip, to the server", async () => {
    const file = await packed(new TextEncoder().encode(xes("UTF-8"))), broken = new File(["no gzip"], "log.xes.gz");
    expect(await openableLogFile(file)).toBe(file);
    expect(await openableLogFile(broken)).toBe(broken);
  });
});
