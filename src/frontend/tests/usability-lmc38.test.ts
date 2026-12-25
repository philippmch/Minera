import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { csvPickerOptions, guessedCsvRoles, joinedColumns, joinedTimestampText } from "../src/components/CsvColumnPicker";
import { csvNeedsColumnChoice } from "../src/csv-column-guess";
import { COMBINED_TIMESTAMP, dayFirstDates, nextDayText, splitDateTimeColumns, withDateTimeColumn } from "../src/csv-date-time";
import { findStartSource } from "../src/step-durations";
import { formatTimestamp, onTheMinute } from "../src/components/EventLogView";
import { AttributeBreakdownPanel } from "../src/components/AttributeBreakdownPanel";
import { attributeBreakdowns, stepStartKey } from "../src/attribute-breakdown";
import type { Trace } from "../src/types";

describe("round LM-C38: each time of day goes with its own date", () => {
  it("passes over a due date before the event's date", () => {
    expect(splitDateTimeColumns(["Belegnummer", "Vorgang", "Fällig am", "Datum", "Uhrzeit"], [["1", "A", "05.03.2024", "01.03.2024", "08:00"]]))
      .toEqual({ date: "Datum", time: "Uhrzeit", name: "Datum Uhrzeit" });
    expect(splitDateTimeColumns(["Order", "Step", "Due Date", "Due Time", "Date", "Time"], [["1", "A", "2024-03-05", "08:00", "2024-03-01", "09:00"]]))
      .toEqual({ date: "Date", time: "Time", name: "Date Time" });
  });
  it("joins a start pair and an end pair, the end as the timestamp", () => {
    const names = ["Auftrag", "Vorgang", "Startdatum", "Startzeit", "Enddatum", "Endzeit", "Mitarbeiter"];
    expect(splitDateTimeColumns(names, [["1", "A", "01.03.2024", "08:00", "01.03.2024", "09:00", "x"]])).toEqual({
      date: "Enddatum", time: "Endzeit", name: "Enddatum Endzeit", start: { date: "Startdatum", time: "Startzeit", name: "Startdatum Startzeit" } });
    // Names matched by their words, not by their order.
    expect(splitDateTimeColumns(["Case", "Activity", "Start Date", "End Date", "Start Time", "End Time"], [["1", "A", "2024-03-01", "2024-03-01", "08:00", "09:00"]])).toEqual({
      date: "End Date", time: "End Time", name: "End Date End Time", start: { date: "Start Date", time: "Start Time", name: "Start Date Start Time" } });
  });
  it("joins a from and a to time with one date", () => {
    expect(splitDateTimeColumns(["Ticket", "Tätigkeit", "Datum", "Von", "Bis"], [["1", "A", "01.03.2024", "08:00", "09:00"]])).toEqual({
      date: "Datum", time: "Bis", name: "Datum Bis", start: { date: "Datum", time: "Von", name: "Datum Von" } });
    expect(splitDateTimeColumns(["Case", "Activity", "Date", "Start Time", "End Time"], [["1", "A", "2024-03-01", "08:00", "09:00"]])?.start?.time).toBe("Start Time");
  });
  it("keeps one pair as before", () => {
    expect(splitDateTimeColumns(["Abschlussdatum", "Abschlusszeit", "Fall", "Schritt"], [["2024-03-01", "08:00", "1", "a"]]))
      .toEqual({ date: "Abschlussdatum", time: "Abschlusszeit", name: "Abschlussdatum Abschlusszeit" });
    expect(splitDateTimeColumns(["Startdatum", "Startzeit", "Fall", "Schritt"], [["2024-03-01", "08:00", "1", "a"]]))
      .toEqual({ date: "Startdatum", time: "Startzeit", name: "Startdatum Startzeit" });
    expect(splitDateTimeColumns(["Datum", "Uhrzeit", "Dauer", "Fall"], [["01.03.2024", "08:00", "01:30", "1"]]))
      .toEqual({ date: "Datum", time: "Uhrzeit", name: "Datum Uhrzeit" });
  });
});

describe("round LM-C38: the start pair is joined beside the timestamp", () => {
  it("writes both joins in the dates' places", () => {
    const text = "C;A;Startdatum;Startzeit;Enddatum;Endzeit;X\n1;A;01.03.2024;08:00;01.03.2024;09:00;y\n1;B;02.03.2024;;;;z\n";
    const split = splitDateTimeColumns(["C", "A", "Startdatum", "Startzeit", "Enddatum", "Endzeit", "X"], [["1", "A", "01.03.2024", "08:00", "01.03.2024", "09:00", "y"]])!;
    expect(withDateTimeColumn(text, ";", split)).toBe("C;A;Startdatum Startzeit;Enddatum Endzeit;X\n1;A;01.03.2024 08:00;01.03.2024 09:00;y\n1;B;02.03.2024;;z\n");
  });
  it("puts start then end under one date, an end before its start on the next day", () => {
    const text = "Auftrag;Schritt;Datum;Von;Bis\n1;A;31.12.2024;22:00;06:00\n1;B;13.01.2025;08:00;09:30\n";
    const split = splitDateTimeColumns(["Auftrag", "Schritt", "Datum", "Von", "Bis"], [["1", "A", "31.12.2024", "22:00", "06:00"]])!;
    expect(withDateTimeColumn(text, ";", split)).toBe("Auftrag;Schritt;Datum Von;Datum Bis\n1;A;31.12.2024 22:00;01.01.2025 06:00\n1;B;13.01.2025 08:00;13.01.2025 09:30\n");
  });
  it("writes the next day as the CSV reader reads the column", () => {
    expect(nextDayText("31.12.2024", true)).toBe("01.01.2025");
    expect(nextDayText("05.03.2024", true)).toBe("06.03.2024");
    expect(nextDayText("05.03.2024")).toBe("05.04.2024");
    expect(nextDayText("02/28/2024")).toBe("02/29/2024");
    expect(nextDayText("31/12/24")).toBe("01/01/25");
    expect(nextDayText("2024-12-31")).toBe("2025-01-01");
    expect(nextDayText("tomorrow")).toBeNull();
    expect(dayFirstDates(["05.03.2024", "13.03.2024"])).toBe(true);
    expect(dayFirstDates(["05.03.2024", "03.13.2024", "13.03.2024"])).toBe(false);
    // Round LM-C107: dots stand only in dates that have the day first; with slashes the reader's month first stays.
    expect(dayFirstDates(["05.03.2024"])).toBe(true);
    expect(dayFirstDates(["05/03/2024"])).toBe(false);
  });
  it("picks the joins as the timestamp and keeps their columns out of the other roles", () => {
    const names = ["Auftrag", "Vorgang", "Arbeitsplatz", "Startdatum", "Startzeit", "Enddatum", "Endzeit", "Mitarbeiter"];
    const rows = [["4711", "Drehen", "AP01", "01.03.2024", "08:00", "01.03.2024", "09:00", "Huber"], ["4711", "Prüfen", "AP02", "01.03.2024", "09:10", "01.03.2024", "09:30", "Kaya"]];
    const split = splitDateTimeColumns(names, rows)!;
    const picked = guessedCsvRoles(names, rows);
    expect(picked).toMatchObject({ caseColumn: "Auftrag", activityColumn: "Vorgang", timestampColumn: COMBINED_TIMESTAMP, resourceColumn: "Mitarbeiter" });
    expect(csvNeedsColumnChoice(names, rows)).toBe(true);
    expect(joinedColumns(split)).toEqual(["Enddatum", "Endzeit", "Startdatum", "Startzeit"]);
    expect(csvPickerOptions({ ...picked, resourceColumn: "Startzeit" }, ";", split)).toEqual({ missing: "Each column can play one role only." });
    expect(joinedTimestampText(split)).toMatch(/“Enddatum Endzeit” \(when each step ended\).*“Startdatum Startzeit” \(when it started\)/);
    const shared = splitDateTimeColumns(["Ticket", "Tätigkeit", "Datum", "Von", "Bis"], [["1", "A", "01.03.2024", "08:00", "09:00"]])!;
    expect(joinedColumns(shared)).toEqual(["Datum", "Bis", "Von"]);
    expect(joinedTimestampText(shared)).toMatch(/Von and Bis are each joined with the date in Datum/);
  });
  it("reads the joined start as each step's start", () => {
    const traces: Trace[] = Array.from({ length: 30 }, (_, index) => ({ case_id: `C${index}`, events: [
      { activity: 0, timestamp: "2024-03-01T09:00:00", attributes: { "Datum Von": `01.03.2024 0${index % 9}:00` } },
      { activity: 1, timestamp: "2024-03-01T12:00:00", attributes: { "Datum Von": "01.03.2024 10:00" } }] }));
    expect(findStartSource(traces)).toEqual({ kind: "column", key: "Datum Von", dayFirst: true });
  });
});

describe("round LM-C38: times written to the minute and durations of a log of dates", () => {
  it("leaves out the seconds when every time is on the minute", () => {
    expect(formatTimestamp("2024-03-01T13:45:00", false, true)).toBe("2024-03-01 13:45");
    expect(formatTimestamp("2024-03-01T13:45:00.000+01:00", false, true)).toBe("2024-03-01 13:45 +01:00");
    expect(formatTimestamp("2024-03-01T13:45:00Z", false)).toBe("2024-03-01 13:45:00 UTC");
    expect(formatTimestamp("2024-03-01T13:45:30", false, true)).toBe("2024-03-01 13:45:30");
    expect(onTheMinute("2024-03-01T13:45:00")).toBe(true);
    expect(onTheMinute("2024-03-01 13:45")).toBe(true);
    expect(onTheMinute("2024-03-01")).toBe(true);
    expect(onTheMinute("2024-03-01T13:45:01")).toBe(false);
    expect(onTheMinute("2024-03-01T13:45:00.250Z")).toBe(false);
  });
  it("says Cases by attribute's durations in days on a log of dates", () => {
    const traces: Trace[] = Array.from({ length: 40 }, (_, index) => ({
      case_id: `C${index}`, attributes: { region: index % 2 ? "Nord" : "Süd" },
      events: [{ activity: 0, timestamp: "2024-01-01T00:00:00" }, { activity: 1, timestamp: `2024-01-${String(2 + (index % 2) * 7).padStart(2, "0")}T00:00:00` }],
    }));
    const days = renderToStaticMarkup(createElement(AttributeBreakdownPanel, { traces, activities: ["Create", "Pay"], dateOnly: true }));
    expect(days).toContain("8 days");
    expect(days).not.toContain("8.0d");
    // Since LM-C174 in words on a log with times too.
    expect(renderToStaticMarkup(createElement(AttributeBreakdownPanel, { traces, activities: ["Create", "Pay"] }))).toContain("8 days");
  });
});

describe("round LM-C38: Cases by attribute leaves out the step-start column", () => {
  it("skips the column Timing reads each step's start from", () => {
    const traces: Trace[] = Array.from({ length: 30 }, (_, index) => ({ case_id: `C${index}`, events: [
      { activity: 0, timestamp: `2024-03-${String(1 + index % 28).padStart(2, "0")}T09:00:00`, attributes: { "Startdatum Startzeit": `${String(1 + index % 28).padStart(2, "0")}.03.2024 08:${String(index).padStart(2, "0")}`, Arbeitsplatz: "AP01" } },
      { activity: 1, timestamp: `2024-03-${String(1 + index % 28).padStart(2, "0")}T12:00:00`, attributes: { "Startdatum Startzeit": `${String(1 + index % 28).padStart(2, "0")}.03.2024 10:${String(index).padStart(2, "0")}`, Arbeitsplatz: index % 2 ? "AP02" : "AP03" } }] }));
    expect(stepStartKey(traces)).toBe("Startdatum Startzeit");
    expect(attributeBreakdowns(traces).map(entry => entry.key)).toEqual(["Arbeitsplatz"]);
    const html = renderToStaticMarkup(createElement(AttributeBreakdownPanel, { traces, activities: ["Drehen", "Prüfen"] }));
    expect(html).toContain("besides case, activity, time, step start and resource");
  });
});
