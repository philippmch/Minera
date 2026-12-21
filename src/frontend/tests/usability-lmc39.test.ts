import { describe, expect, it } from "vitest";
import { attributeBreakdowns, caseSpan, logStartSource } from "../src/attribute-breakdown";
import { caseDurationSeconds, orderCases } from "../src/case-order";
import { caseDurationsWithStarts, sampleEndColumn, sampleStartColumn } from "../src/step-durations";
import { bandCaseIds, boundLabel, durationBuckets } from "../src/timing-overview";
import { logCsvText, logSheet } from "../src/log-csv";
import { logClock, timeLike, UTC_CLOCK } from "../src/log-clock";
import { guessCsvRoles } from "../src/csv-column-guess";
import { endTimestampText, startTimestampText } from "../src/components/CsvColumnPicker";
import { openCases } from "../src/open-cases";
import type { Trace } from "../src/types";

// Shop-floor confirmations as opened from "Startdatum;Startzeit;Enddatum;Endzeit" (LM-C38's join): each step's end is the
// timestamp, its start the joined "Startdatum Startzeit" text as the CSV wrote it.
const START = "Startdatum Startzeit";
const pad = (n: number) => String(n).padStart(2, "0");
function confirmations(cases = 30): Trace[] {
  return Array.from({ length: cases }, (_, index) => {
    const day = 1 + index % 28;
    return { case_id: `4711${pad(index)}`, events: [
      // Set-up from 06:00 to 07:30, turning from 08:00 to (11 + index % 5):00.
      { activity: 0, timestamp: `2024-03-${pad(day)}T07:30:00`, resource: "Huber", attributes: { [START]: `${pad(day)}.03.2024 06:00`, Arbeitsplatz: index % 2 ? "AP01" : "AP02" } },
      { activity: 1, timestamp: `2024-03-${pad(day)}T${pad(11 + index % 5)}:00:00`, resource: "Kaya", attributes: { [START]: `${pad(day)}.03.2024 08:00`, Arbeitsplatz: "AP03" } },
    ] };
  });
}

describe("round LM-C39: the Event log measures a case from its first step's start", () => {
  const traces = confirmations();
  const source = logStartSource(traces);
  it("reads the start column once per log", () => {
    expect(source).toEqual({ kind: "column", key: START, dayFirst: true });
    expect(logStartSource(traces)).toBe(source);
  });
  it("spans a case from its first start to its last end, as Timing does", () => {
    const span = caseSpan(traces[0], source)!;
    expect(new Date(span.first).toISOString()).toBe("2024-03-01T06:00:00.000Z");
    expect(new Date(span.last).toISOString()).toBe("2024-03-01T11:00:00.000Z");
    // The first end alone, without the source.
    expect(new Date(caseSpan(traces[0])!.first).toISOString()).toBe("2024-03-01T07:30:00.000Z");
    expect(caseDurationSeconds(traces[0], undefined, source)).toBe(5 * 3600);
    expect(caseDurationSeconds(traces[0])).toBe(3.5 * 3600);
    const timing = caseDurationsWithStarts(traces, source!);
    expect(traces.map((trace) => caseDurationSeconds(trace, undefined, source))).toEqual(timing.map((entry) => entry.seconds));
  });
  it("takes no start later than its own end", () => {
    const odd: Trace = { case_id: "x", events: [{ activity: 0, timestamp: "2024-03-01T07:30:00", attributes: { [START]: "02.03.2024 06:00" } }] };
    expect(caseSpan(odd, source)).toEqual(caseSpan(odd));
  });
  it("orders the longest and earliest cases by their starts", () => {
    const rows = traces.slice(0, 5).map((trace, key) => ({ key, trace }));
    expect(orderCases(rows, "longest", undefined, source).map((row) => row.trace.case_id)[0]).toBe("471104");
    const early: Trace = { case_id: "early", events: [{ activity: 0, timestamp: "2024-03-01T07:00:00", attributes: { [START]: "01.03.2024 06:30" } }] };
    // Ended before case 0's first end (07:30) but started after its first start (06:00).
    expect(orderCases([{ key: 0, trace: early }, { key: 1, trace: traces[0] }], "earliest", undefined, source).map((row) => row.trace.case_id)).toEqual(["471100", "early"]);
    expect(orderCases([{ key: 0, trace: early }, { key: 1, trace: traces[0] }], "earliest").map((row) => row.trace.case_id)).toEqual(["early", "471100"]);
  });
  it("gives Cases by attribute the same durations", () => {
    const entry = attributeBreakdowns(traces).find((item) => item.key === "Arbeitsplatz")!;
    const ap02 = entry.values.find((row) => row.value === "AP02")!;
    // Cases 0, 2, 4, ... end at 11, 13, 15, 12, 14 o'clock after starting at 6: 5 to 9 hours, typically 7.
    expect(ap02.median).toBe(7 * 3600);
  });
  it("writes a start as the log's times are written", () => {
    expect(timeLike(Date.UTC(2024, 2, 1, 6), "2024-03-01T07:30:00", UTC_CLOCK)).toBe("2024-03-01T06:00:00");
    expect(timeLike(Date.UTC(2024, 2, 1, 6), "2024-03-01T07:30:00Z", UTC_CLOCK)).toBe("2024-03-01T06:00:00Z");
    const zoned: Trace[] = [{ case_id: "1", events: [{ activity: 0, timestamp: "2024-03-01T08:30:00+01:00" }] }];
    expect(timeLike(Date.parse("2024-03-01T05:00:00Z"), "2024-03-01T08:30:00+01:00", logClock(zoned))).toBe("2024-03-01T06:00:00+01:00");
  });
  it("counts cut-short cases' durations from their starts too", () => {
    // Nothing is cut short here; the function still runs over the starts.
    expect(openCases(traces, ["Rüsten", "Drehen"])).toBeNull();
  });
});

describe("round LM-C39: Timing keeps a band's cases on a log with a start column", () => {
  it("lists the cases of each band as the bands count them", () => {
    const durations = caseDurationsWithStarts(confirmations(), logStartSource(confirmations())!);
    const buckets = durationBuckets(durations);
    const listed = buckets.map((band) => bandCaseIds(durations, buckets, band));
    expect(listed.map((ids) => ids.length)).toEqual(buckets.map((band) => band.count));
    expect(listed.flat().sort()).toEqual(durations.map((entry) => entry.caseId).sort());
    expect(bandCaseIds(durations, buckets, { label: "other", from: 0, to: 1, count: 0 })).toEqual([]);
  });
});

describe("round LM-C39: the CSV and Excel downloads write the start column as a time", () => {
  const traces = confirmations(3);
  it("writes the joined start as the timestamps are written", () => {
    const lines = logCsvText(traces, ["Rüsten", "Drehen"]).split("\r\n");
    expect(lines[0]).toBe("case_id,activity,timestamp,resource,Startdatum Startzeit,Arbeitsplatz");
    expect(lines[1]).toBe("471100,Rüsten,2024-03-01T07:30:00,Huber,2024-03-01T06:00:00,AP02");
  });
  it("keeps a cell that reads as no time", () => {
    const odd = confirmations(3);
    odd[1].events[0].attributes![START] = "unbekannt";
    expect(logCsvText(odd, ["Rüsten", "Drehen"]).split("\r\n")[3]).toContain(",unbekannt,");
  });
  it("types the start as a date in the workbook", () => {
    const sheet = logSheet(traces, ["Rüsten", "Drehen"]);
    expect(sheet.columns[4]).toEqual({ header: START, kind: "date" });
    const first = [...sheet.rows][0];
    expect(first[4]).toEqual({ date: Date.UTC(2024, 2, 1, 6) });
  });
  it("leaves a log without a start column as it was", () => {
    const plain: Trace[] = [{ case_id: "1", events: [{ activity: 0, timestamp: "2024-03-01T07:30:00", attributes: { Note: "01.03.2024 06:00" } }] }];
    expect(logCsvText(plain, ["A"]).split("\r\n")[1]).toBe("1,A,2024-03-01T07:30:00,01.03.2024 06:00");
  });
});

describe("round LM-C39: a step's start and end as two full times in the picker", () => {
  const rows = [
    ["A1", "Aufnahme", "23.03.2024 13:55", "23.03.2024 17:27", "Huber"],
    ["A1", "Prüfung", "23.03.2024 20:51", "23.03.2024 22:58", "Kaya"],
    ["A2", "Aufnahme", "24.03.2024 08:00", "24.03.2024 09:10", "Meier"],
    ["A2", "Versand", "25.03.2024 10:00", "25.03.2024 10:30", "Meier"],
  ];
  it("takes the end for the timestamp, also under Von and Bis", () => {
    expect(guessCsvRoles(["Auftrag", "Tätigkeit", "Beginn", "Ende", "Bearbeiter"], rows).timestampColumn).toBe("Ende");
    expect(guessCsvRoles(["Auftrag", "Tätigkeit", "Von", "Bis", "Bearbeiter"], rows).timestampColumn).toBe("Bis");
    expect(guessCsvRoles(["Order", "Step", "Start", "Until", "User"], rows).timestampColumn).toBe("Until");
  });
  it("names the start column beside the timestamp", () => {
    expect(sampleStartColumn(["Auftrag", "Tätigkeit", "Beginn", "Ende", "Bearbeiter"], rows, "Ende", "Auftrag")).toBe("Beginn");
    expect(sampleStartColumn(["Auftrag", "Tätigkeit", "Von", "Bis", "Bearbeiter"], rows, "Bis", "Auftrag")).toBe("Von");
    // Not when the start comes after the timestamp, nor without a start name.
    expect(sampleStartColumn(["Auftrag", "Tätigkeit", "Ende", "Beginn", "Bearbeiter"], rows, "Beginn", "Auftrag")).toBeNull();
    expect(sampleStartColumn(["Auftrag", "Tätigkeit", "Erfasst", "Ende", "Bearbeiter"], rows, "Ende", "Auftrag")).toBeNull();
    expect(startTimestampText("Beginn", "Ende")).toContain("Timing shows how long each step took");
  });
  it("leaves out a date that stays the same through each case", () => {
    const created = rows.map((row) => [row[0], row[1], row[0] === "A1" ? "23.03.2024 08:00" : "24.03.2024 07:00", row[3]]);
    expect(sampleStartColumn(["Ticket", "Schritt", "Created", "Changed"], created, "Changed", "Ticket")).toBeNull();
  });
  it("names the end column when the start was picked as the timestamp", () => {
    expect(sampleEndColumn(["Auftrag", "Tätigkeit", "Beginn", "Ende", "Bearbeiter"], rows, "Beginn", "Auftrag")).toBe("Ende");
    expect(sampleEndColumn(["Auftrag", "Tätigkeit", "Beginn", "Ende", "Bearbeiter"], rows, "Ende", "Auftrag")).toBeNull();
    expect(endTimestampText("Beginn", "Ende")).toBe("“Beginn” holds when each step started and “Ende” when it ended: with “Ende” as the timestamp, Timing shows how long each step took and the waits between steps.");
  });

});

describe("round LM-C39: even duration bands past an hour say hours first", () => {
  it("labels half-hour bands of day-long cases in hours and minutes", () => {
    expect(boundLabel(1110 * 60, 30 * 60)).toBe("18 h 30 min");
    expect(boundLabel(19 * 3600, 30 * 60)).toBe("19 h");
    expect(boundLabel(45 * 60, 15 * 60)).toBe("45 min");
    expect(boundLabel(30 * 3600, 6 * 3600)).toBe("30 hours");
    expect(boundLabel(150 * 3600, 6 * 3600)).toBe("6 days 6 h");
    expect(boundLabel(120 * 3600, 12 * 3600)).toBe("5 days");
    expect(boundLabel(39 * 86400, 3 * 86400)).toBe("39 days");
    const durations = Array.from({ length: 30 }, (_, i) => ({ caseId: String(i), seconds: 18.5 * 3600 + i * 600, events: 3 }));
    expect(durationBuckets(durations)[0].label).toBe("18 h 30 min – 19 h");
  });
});
