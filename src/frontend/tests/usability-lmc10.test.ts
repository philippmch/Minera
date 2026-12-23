import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { durationSeconds, isWorkingUnit } from "../src/components/Filters";
import { workingFilterSchedule } from "../src/working-hours";
import { describeFilters, workingDuration } from "../src/filter-summary";
import { filterFormSeed } from "../src/filter-form-seed";
import { mineFormEntries } from "../src/api";
import { framedCases, logCaseStarts, logSampleOf, recentFrame, sampleName, sampleNotice, sampledLogFile, startSpan, type CaseStart } from "../src/log-sample";
import { SampleFrameChooser } from "../src/components/SampleFrameChooser";

describe("case duration bounds in working time (round LM-C10)", () => {
  it("reads the schedule the filter counts", () => {
    expect(workingFilterSchedule({ text: "Mon-Fri 09:00-17:00" })).toEqual({wire: "32400-61200,118800-147600,205200-234000,291600-320400,378000-406800", dayHours: 8, words: "Mon–Fri 09:00–17:00 (40 h a week)"});
    expect(workingFilterSchedule({ text: "Mo-Fr 8-12, 13-17; Sa 10-14" })).toMatchObject({dayHours: 44 / 6});
    expect(workingFilterSchedule({ text: "Mon-Fri 8:00-15:00" })).toMatchObject({dayHours: 7});
    expect(workingFilterSchedule({ text: "" })).toMatchObject({dayHours: 8});
    expect(workingFilterSchedule({ text: "Funday 9-17" })).toHaveProperty("error");
    expect(workingFilterSchedule({ text: "none" })).toEqual({error: "The working hours are empty, so every case would last 0 working hours."});
  });

  it("turns working days into the schedule's seconds", () => {
    expect(isWorkingUnit("working days")).toBe(true);
    expect(isWorkingUnit("days")).toBe(false);
    expect(durationSeconds("3", "working days")).toBe(3 * 8 * 3600);
    expect(durationSeconds("3", "working days", 7)).toBe(3 * 7 * 3600);
    expect(durationSeconds("2.5", "working hours")).toBe(9000);
    expect(durationSeconds("1", "days")).toBe(86400);
  });

  it("sends the schedule with the bounds, and only with them", () => {
    const slots = "32400-61200,118800-147600";
    const entries = mineFormEntries({caseDurationMin: 86400, caseDurationWorkingSlots: slots, caseDurationWorkingDayHours: 8, caseDurationWorkingText: "Mon-Tue 9-17"});
    expect(entries).toContainEqual(["case_duration_min", "86400"]);
    expect(entries).toContainEqual(["case_duration_business_hour_slots", slots]);
    expect(entries.some(([name]) => /working/i.test(name))).toBe(false);
    expect(mineFormEntries({caseDurationWorkingSlots: slots}).some(([name]) => name === "case_duration_business_hour_slots")).toBe(false);
  });

  it("says the bounds in working days or hours", () => {
    expect(workingDuration(3 * 8 * 3600, 8)).toBe("3 working days");
    expect(workingDuration(8 * 3600, 8)).toBe("1 working day");
    expect(workingDuration(9000, 8)).toBe("2.5 working hours");
    expect(workingDuration(3600, 8)).toBe("1 working hour");
    expect(describeFilters({caseDurationMin: 86400, caseDurationWorkingSlots: "x", caseDurationWorkingDayHours: 8})).toEqual(["duration at least 3 working days"]);
    expect(describeFilters({caseDurationMin: 86400})).toEqual(["duration at least 1 day"]);
  });

  it("fills the form back in working days, with the schedule it counted", () => {
    const {seed, carried} = filterFormSeed({caseDurationMin: 3 * 7 * 3600, caseDurationMax: 10 * 7 * 3600, caseDurationWorkingSlots: "x", caseDurationWorkingDayHours: 7, caseDurationWorkingText: "Mo-Fr 8-12, 13-17"});
    expect(seed).toMatchObject({caseDurationMin: "3", caseDurationMax: "10", caseDurationUnit: "working days", caseDurationWorkingText: "Mo-Fr 8-12, 13-17"});
    expect(carried).toEqual({});
    expect(filterFormSeed({caseDurationMin: 9000, caseDurationWorkingSlots: "x", caseDurationWorkingDayHours: 8}).seed).toMatchObject({caseDurationMin: "2.5", caseDurationUnit: "working hours"});
    expect(filterFormSeed({caseDurationMin: 172800}).seed).toMatchObject({caseDurationMin: "2", caseDurationUnit: "days"});
  });
});

describe("the cases of a time frame of a log too large (round LM-C10)", () => {
  const start = (text: string, events: number): CaseStart => ({start: text ? Date.parse(text) : Number.NaN, text, events});
  const starts = new Map<string, CaseStart>([
    ["a", start("2024-01-03T10:00:00+01:00", 4)],
    ["b", start("2024-01-03T23:30:00+01:00", 2)],
    ["c", start("2024-02-10 09:00:00", 5)],
    ["d", start("2024-03-01T08:00:00Z", 3)],
    ["e", start("", 6)],
  ]);

  it("spans the days the cases started, as the log writes them", () => {
    // b started 2024-01-03 at 23:30 in Berlin (22:30 UTC): its day is the 3rd as written.
    expect(startSpan(starts)).toEqual({first: "2024-01-03", last: "2024-03-01", cases: 5, timedCases: 4, events: 20});
    expect(startSpan(new Map([["x", start("", 1)]]))).toBeNull();
  });

  it("keeps the cases started in the frame, both days included", () => {
    const frame = framedCases(starts, "2024-01-03", "2024-02-10");
    expect([...frame.ids]).toEqual(["a", "b", "c"]);
    expect(frame.events).toBe(11);
    expect(framedCases(starts, "2024-02-11", "2024-02-28").ids.size).toBe(0);
  });

  it("starts from the latest days that fit", () => {
    expect(recentFrame(starts, 8)).toEqual({from: "2024-02-10", to: "2024-03-01"});
    expect(recentFrame(starts, 100)).toEqual({from: "2024-01-03", to: "2024-03-01"});
    // Not even the last day fits: the last day alone.
    expect(recentFrame(starts, 1)).toEqual({from: "2024-03-01", to: "2024-03-01"});
  });

  it("opens a CSV's cases of the frame, named and noted", async () => {
    const rows = ["Case ID;Activity;Time"];
    for (const i of [5, 1, 9, 3, 7, 0, 2, 8, 4, 6]) rows.push(`C${i};a;2024-01-${String(i + 10).padStart(2, "0")} 09:00:00`, `C${i};b;2024-02-01 10:00:00`);
    const whole = new File([rows.join("\n") + "\n"], "orders.csv", {type: "text/csv"});
    const options = {delimiter: ";", caseColumn: "Case ID", timestampColumn: "Time"};
    // The chooser's read is reused by the open.
    expect(await logCaseStarts(whole, options)).toBe(await logCaseStarts(whole, options));
    const sample = await sampledLogFile(whole, options, 0.3, {events: 20, bytes: 2, budgetBytes: 1}, "frame", {from: "2024-01-12", to: "2024-01-14"});
    expect(sample.name).toBe("orders (cases from 2024-01-12 to 2024-01-14).csv");
    expect([...new Set((await sample.text()).trim().split("\n").slice(1).map(line => line.split(";")[0]))].sort()).toEqual(["C2", "C3", "C4"]);
    const info = logSampleOf(sample)!;
    expect(info).toMatchObject({cases: 10, keptCases: 3, events: 20, keptEvents: 6, frame: {from: "2024-01-12", to: "2024-01-14"}});
    expect(sampleNotice(info)).toContain("the 3 of its 10 cases that started from 2024-01-12 to 2024-01-14 (6 of 20 events)");
    expect(sampleName(sample.name, 0.3, undefined, {from: "2024-02-01", to: "2024-02-29"})).toBe("orders (cases from 2024-02-01 to 2024-02-29).csv");
    await expect(sampledLogFile(whole, options, 0.3, {events: 20}, "frame", {from: "2025-01-01", to: "2025-12-31"})).rejects.toThrow(/No case of orders.csv started/);
  });

  it("opens an XES log's cases of the frame", async () => {
    const trace = (id: string, day: string) => `<trace><string key="concept:name" value="${id}"/><event><string key="concept:name" value="a"/><date key="time:timestamp" value="2024-01-${day}T10:00:00+01:00"/></event></trace>`;
    const whole = new File([`<?xml version="1.0"?><log>${trace("A", "05")}${trace("B", "15")}${trace("C", "25")}</log>`], "log.xes", {type: "application/xml"});
    const sample = await sampledLogFile(whole, {}, 0.5, {events: 3}, "frame", {from: "2024-01-10", to: "2024-01-31"});
    const text = await sample.text();
    expect(text).toContain('value="B"');
    expect(text).toContain('value="C"');
    expect(text).not.toContain('value="A"');
    expect(logSampleOf(sample)).toMatchObject({keptCases: 2, cases: 3});
  });

  it("says it is reading first", () => {
    const html = renderToStaticMarkup(createElement(SampleFrameChooser, {file: new File(["a"], "big.csv"), options: {}, budgetEvents: 10, onOpen: () => {}, onCancel: () => {}}));
    expect(html).toContain("Reading when each case of big.csv started");
  });
});
