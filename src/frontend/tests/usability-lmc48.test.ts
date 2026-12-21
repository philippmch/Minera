import { describe, expect, it } from "vitest";
import type { Trace } from "../src/types";
import { buildDottedChart, dottedColorColumns, dottedKeys, DOTTED_MAX_VALUES } from "../src/dotted-chart";
import { dottedEntryText, dottedKeyCounts, dottedPalette, dotColor } from "../src/components/DottedChart";
import { casesInTimeFrameSql, logDaysSql, queryDay, timeFrameCountSql } from "../src/query-starters";

// Round LM-C48: the dotted chart colours by a resource or an attribute's value, orders its rows by start, length or
// end, plots the time since each case started, and keeps or leaves out the cases of a picked colour.

const event = (activity: number, timestamp: string, resource?: string, attributes?: Record<string, string>) => ({ activity, timestamp, ...(resource ? { resource } : {}), ...(attributes ? { attributes } : {}) });
const traces: Trace[] = [
  { case_id: "R1", attributes: { Priorität: "hoch" }, events: [event(0, "2024-09-02T08:00:00Z", "Huber", { Team: "Nord" }), event(1, "2024-09-05T08:00:00Z", "Kaya", { Team: "Nord" })] },
  { case_id: "R2", attributes: { Priorität: "normal" }, events: [event(0, "2024-09-01T08:00:00Z", "Meier", { Team: "Süd" }), event(1, "2024-09-01T20:00:00Z", "Meier", { Team: "Süd" })] },
  { case_id: "R3", attributes: { Priorität: "normal" }, events: [event(0, "2024-09-03T08:00:00Z", "Huber", { Team: "Nord" }), event(2, "not a time"), event(1, "2024-09-04T09:00:00Z", undefined, { Team: "Nord" })] },
];
const day = 86_400_000;

describe("dotted chart rows and time (round LM-C48)", () => {
  it("orders the cases by start, by length (longest on top) or by end", () => {
    const ids = (order: "start" | "duration" | "end") => buildDottedChart(traces, order).rowTraces!.map((index) => traces[index].case_id);
    expect(ids("start")).toEqual(["R2", "R1", "R3"]);
    expect(ids("duration")).toEqual(["R1", "R3", "R2"]);
    expect(ids("end")).toEqual(["R2", "R3", "R1"]);
  });
  it("knows each dot's case, event and time since the case started", () => {
    const chart = buildDottedChart(traces);
    expect(chart.maxOffset).toBe(3 * day);
    const r3 = chart.events.filter((dot) => dot.trace === 2);
    expect(r3.map((dot) => dot.index)).toEqual([0, 2]);
    expect(r3.map((dot) => dot.offset)).toEqual([0, day + 3_600_000]);
    expect(chart.events.every((dot) => dot.time - (dot.offset ?? 0) === Math.min(...chart.events.filter((other) => other.row === dot.row).map((other) => other.time)))).toBe(true);
  });
});

describe("dotted chart colourings (round LM-C48)", () => {
  it("offers the step, the resource, case and event attributes with a few values", () => {
    expect(dottedColorColumns(traces).map((column) => [column.label, column.by.kind, column.values])).toEqual([
      ["Step", "step", 0], ["Resource", "resource", 3], ["Priorität", "case", 2], ["Team", "event", 2]]);
  });
  it("leaves out dates, columns with one value or too many, and an event column the case holds too", () => {
    const many = Array.from({ length: DOTTED_MAX_VALUES + 1 }, (_, i): Trace => ({ case_id: `c${i}`, attributes: { Kanal: "Web", Team: i % 2 ? "A" : "B" },
      events: [event(0, "2024-01-01T00:00:00Z", "Huber", { Betrag: String(i), Due: `2024-02-${String(i % 28 + 1).padStart(2, "0")}`, Team: i % 2 ? "A" : "B", Uhrzeit: `${10 + i % 9}:00` })] }));
    expect(dottedColorColumns(many).map((column) => column.label)).toEqual(["Step", "Team"]);
    expect(dottedColorColumns(many).find((column) => column.label === "Team")!.by).toEqual({ kind: "case", key: "Team" });
  });
  it("gives each value one key whatever order the rows are in, and events without one “(none)”", () => {
    const names = ["Eingang", "Prüfung", "Zahlung"];
    for (const order of ["start", "duration", "end"] as const) {
      const chart = buildDottedChart(traces, order);
      const { keys, labels } = dottedKeys(chart, traces, { kind: "resource" }, names);
      expect(labels).toEqual(["(none)", "Huber", "Kaya", "Meier"]);
      chart.events.forEach((dot, i) => expect(labels[keys[i]]).toBe(traces[dot.trace!].events[dot.index!].resource ?? "(none)"));
      const team = dottedKeys(chart, traces, { kind: "event", key: "Team" }, names);
      expect(team.labels).toEqual(["Nord", "Süd"]);
      const prio = dottedKeys(chart, traces, { kind: "case", key: "Priorität" }, names);
      expect(chart.events.map((dot, i) => [traces[dot.trace!].case_id, prio.labels[prio.keys[i]]]).filter(([id]) => id === "R1").map(([, value]) => value)).toEqual(["hoch", "hoch"]);
      expect([...dottedKeys(chart, traces, { kind: "step" }, names).keys]).toEqual(chart.events.map((dot) => dot.activity));
    }
  });
  it("colours the most frequent values and counts a picked value's events and cases", () => {
    const chart = buildDottedChart(traces);
    const { keys, labels } = dottedKeys(chart, traces, { kind: "resource" }, []);
    const palette = dottedPalette(chart, keys);
    expect(palette.legend.map(([key, events]) => [labels[key], events])).toEqual([["Huber", 2], ["Meier", 2], ["(none)", 1], ["Kaya", 1]]);
    const huber = labels.indexOf("Huber");
    expect(dottedKeyCounts(chart, keys, huber)).toEqual({ events: 2, cases: 2 });
    expect(dotColor(palette, huber, huber)).toBe(palette.colors.get(huber));
    expect(dotColor(palette, labels.indexOf("Kaya"), huber)).not.toBe(palette.colors.get(labels.indexOf("Kaya")));
    // Without keys the palette is the step palette, as before.
    expect(dottedPalette(chart).legend.map(([id]) => id)).toEqual([0, 1]);
  });
  it("says a picked colour's cases in words", () => {
    expect(dottedEntryText({ kind: "step" }, "Rückfrage")).toBe("cases through “Rückfrage”");
    expect(dottedEntryText({ kind: "resource" }, "Huber")).toBe("cases “Huber” worked on");
    expect(dottedEntryText({ kind: "event", key: "Team" }, "Nord")).toBe("cases with Team “Nord”");
  });
});

describe("Query page: cases that start, end or are open between two days (round LM-C48)", () => {
  const roles = { case: "Rechnung", activity: "Schritt", timestamp: "Zeitpunkt" };
  const inner = (test: string) => `SELECT "Rechnung" FROM "dataframe" WHERE "Zeitpunkt" IS NOT NULL AND "Zeitpunkt" <> '' GROUP BY "Rechnung" HAVING ${test}`;
  const day = (fn: string) => `substr(CAST(${fn}("Zeitpunkt") AS TEXT), 1, 10)`;
  it("compares the day of the case's first event, its last, or both ends for an open case", () => {
    expect(casesInTimeFrameSql(roles, "dataframe", "2024-10-01", "2024-10-31")).toBe(`SELECT *\nFROM "dataframe"\nWHERE "Rechnung" IN (${inner(`${day("MIN")} >= '2024-10-01' AND ${day("MIN")} <= '2024-10-31'`)})`);
    expect(casesInTimeFrameSql(roles, "dataframe", "2024-10-01", "2024-10-31", "end")).toContain(`${day("MAX")} >= '2024-10-01' AND ${day("MAX")} <= '2024-10-31'`);
    expect(casesInTimeFrameSql(roles, "dataframe", "2024-10-01", "2024-10-31", "open")).toContain(`${day("MAX")} >= '2024-10-01' AND ${day("MIN")} <= '2024-10-31'`);
  });
  it("takes one open end, and refuses days it cannot read", () => {
    expect(casesInTimeFrameSql(roles, "dataframe", "2024-10-01", "")).toContain(`HAVING ${day("MIN")} >= '2024-10-01')`);
    expect(casesInTimeFrameSql(roles, "dataframe", "", "2024-10-31", "open")).toContain(`HAVING ${day("MIN")} <= '2024-10-31')`);
    expect(casesInTimeFrameSql(roles, "dataframe", "", "")).toBeNull();
    expect(casesInTimeFrameSql(roles, "dataframe", "01.10.2024", "")).toBeNull();
    expect(casesInTimeFrameSql({ case: "Rechnung" }, "dataframe", "2024-10-01", "")).toBeNull();
    expect(queryDay(" 2024-10-01 ")).toBe("2024-10-01");
  });
  it("keeps events by their day without a case column, and counts what it keeps", () => {
    expect(casesInTimeFrameSql({ timestamp: "time" }, "t", "2024-10-01", "2024-10-02")).toBe(`SELECT *\nFROM "t"\nWHERE substr(CAST("time" AS TEXT), 1, 10) >= '2024-10-01' AND substr(CAST("time" AS TEXT), 1, 10) <= '2024-10-02'`);
    expect(timeFrameCountSql({ timestamp: "time" }, "t", "2024-10-01", "")).toBe(`SELECT COUNT(*) AS events\nFROM "t"\nWHERE substr(CAST("time" AS TEXT), 1, 10) >= '2024-10-01'`);
    expect(timeFrameCountSql(roles, "dataframe", "2024-10-01", "2024-10-31")).toBe(`SELECT COUNT(*) AS cases\nFROM (${inner(`${day("MIN")} >= '2024-10-01' AND ${day("MIN")} <= '2024-10-31'`)})`);
    expect(logDaysSql(roles, "dataframe")).toBe(`SELECT ${day("MIN")} AS first_day, ${day("MAX")} AS last_day\nFROM "dataframe"\nWHERE "Zeitpunkt" IS NOT NULL AND "Zeitpunkt" <> ''`);
  });
});
