import { describe, expect, it } from "vitest";
import { periodRange, periodRangeCounts, periodRangeLabel, workOverTime } from "../src/work-over-time";
import { clockFromRuns, wallInputWithOffset } from "../src/log-clock";
import type { Trace } from "../src/types";
import { fileWithReadableTimes, timeColumnRewrite, unixTimeText, unixTimeUnit, withReadableTimes, withZonedTimes, zoneNamedColumn } from "../src/csv-date-time";
import { guessCsvRoles, looksLikeDate } from "../src/csv-column-guess";
import { csvPreambleRecords, withoutPreamble } from "../src/csv-preamble";
import { csvRecords } from "../src/app-logic";
import { untimedRowsText } from "../src/untimed-rows";
import { dropsUnreadableTimes } from "../src/api";

const trace = (id: string, times: string[]) => ({ case_id: id, events: times.map((timestamp) => ({ activity: 0, timestamp })) }) as unknown as Trace;

describe("time frame picked on Work over time (round LM-C5)", () => {
  const work = workOverTime([
    trace("a", ["2024-01-01T10:00:00Z", "2024-01-03T10:00:00Z"]),
    trace("b", ["2024-01-02T09:00:00Z", "2024-01-02T12:00:00Z"]),
    trace("c", ["2024-01-05T23:59:59Z"]),
  ])!;
  it("reads a run of days as the Filters panel's From and To", () => {
    expect(periodRange(work, 1, 2)).toEqual({ from: "2024-01-02T00:00", to: "2024-01-03T23:59:59" });
    expect(periodRange(work, 2, 1)).toEqual({ from: "2024-01-02T00:00", to: "2024-01-03T23:59:59" });
    expect(periodRangeLabel(work, 1, 1)).toBe("2 Jan 2024");
    expect(periodRangeLabel(work, 1, 2)).toBe("2 Jan 2024 to 3 Jan 2024");
  });
  it("counts the events, the cases touching the run and the cases wholly inside it", () => {
    expect(periodRangeCounts(work, 1, 2)).toEqual({ events: 3, touching: 2, inside: 1, started: 1 });
    expect(periodRangeCounts(work, 3, 3)).toEqual({ events: 0, touching: 0, inside: 0, started: 0 });
    expect(periodRangeCounts(work, 0, 4)).toEqual({ events: 5, touching: 3, inside: 3, started: 3 });
  });
  it("names weeks by their first and last day and months by name", () => {
    const weeks = workOverTime([trace("a", ["2024-01-01T00:00:00Z", "2024-06-30T00:00:00Z"])])!;
    expect(weeks.period).toBe("week");
    expect(periodRangeLabel(weeks, 0, 1)).toBe("1 Jan 2024 to 14 Jan 2024");
    expect(periodRange(weeks, 0, 1)).toEqual({ from: "2024-01-01T00:00", to: "2024-01-14T23:59:59" });
    const months = workOverTime([trace("a", ["2020-01-31T00:00:00Z", "2022-03-01T00:00:00Z"])])!;
    expect(periodRangeLabel(months, 1, 3)).toBe("Feb 2020 to Apr 2020");
    expect(periodRange(months, 1, 1)).toEqual({ from: "2020-02-01T00:00", to: "2020-02-29T23:59:59" });
  });
  it("sends the picked days on the log's own clock with its offset", () => {
    const berlin = clockFromRuns([[null, 60], [Date.parse("2024-03-31T01:00:00Z") / 1000, 120]]);
    const local = workOverTime([
      trace("a", ["2024-03-29T23:30:00+00:00", "2024-04-02T08:00:00+02:00"]),
    ], "day", berlin)!;
    // 23:30 UTC on 29 March is 00:30 on 30 March in Berlin: the first day is the 30th.
    expect(new Date(local.buckets[0].start).toISOString().slice(0, 10)).toBe("2024-03-30");
    const range = periodRange(local, 0, 3);
    expect(wallInputWithOffset(berlin, range.from)).toBe("2024-03-30T00:00:00+01:00");
    expect(wallInputWithOffset(berlin, range.to)).toBe("2024-04-02T23:59:59+02:00");
  });
});

describe("zone-named times read at the first open (round LM-C5)", () => {
  const csv = [
    "case_id,activity,timestamp,resource",
    "c1,Register,2024-03-30 10:00:00 CET,Ann",
    "c1,Check,2024-03-31 10:00:00 CEST,\"Bo, Jr.\"",
    "c1,Close,,Ann",
    "c2,Register,Mon Jan 15 08:00:00 CET 2024,Ann",
  ].join("\n");
  it("finds a timestamp column written with zone names", () => {
    const rows = csv.split("\n").slice(1).map((line) => line.split(","));
    expect(zoneNamedColumn(rows, 2)).toBe(true);
    expect(zoneNamedColumn(rows, 3)).toBe(false);
    expect(zoneNamedColumn([["2024-01-15 10:00:00"]], 0)).toBe(false);
    expect(looksLikeDate("2024-01-15 10:00:00 CET")).toBe(true);
    expect(looksLikeDate("Mon Jan 15 10:00:00 CET 2024")).toBe(true);
  });
  it("writes each such time with its offset and keeps the other rows as read", () => {
    expect(withZonedTimes(csv, ",", "timestamp")).toBe([
      "case_id,activity,timestamp,resource",
      "c1,Register,2024-03-30T10:00:00+01:00,Ann",
      "c1,Check,2024-03-31T10:00:00+02:00,\"Bo, Jr.\"",
      "c1,Close,,Ann",
      "c2,Register,2024-01-15T08:00:00+01:00,Ann",
    ].join("\n") + "\n");
    expect(() => withZonedTimes(csv, ",", "when")).toThrow(/no "when" column/);
  });
  it("guesses a zone-named column as the timestamp", () => {
    const names = ["Vorgang", "Schritt", "Erfasst"];
    const rows = [["A1", "Anlage", "2024-01-15 10:00:00 MEZ"], ["A1", "Prüfung", "2024-01-16 11:00:00 MEZ"], ["A2", "Anlage", "2024-01-17 09:00:00 MEZ"]];
    expect(guessCsvRoles(names, rows).timestampColumn).toBe("Erfasst");
  });
});

describe("Unix times read as dates at the first open (round LM-C5)", () => {
  const column = (values: string[]) => values.map((value) => [value]);
  it("tells seconds, milliseconds, microseconds and nanoseconds since 1970 apart", () => {
    expect(unixTimeUnit(column(["1293715920", "1293717960", ""]), 0)?.name).toBe("seconds");
    expect(unixTimeUnit(column(["1293715920.25", "1293717960"]), 0)?.name).toBe("seconds");
    expect(unixTimeUnit(column(["1293715920000", "1293717960123"]), 0)?.name).toBe("milliseconds");
    expect(unixTimeUnit(column(["1293715920000000"]), 0)?.name).toBe("microseconds");
    expect(unixTimeUnit(column(["1293715920000000000"]), 0)?.name).toBe("nanoseconds");
    // Small counters, amounts, ids before 1990 and mixed columns are not times.
    expect(unixTimeUnit(column(["1", "2", "3"]), 0)).toBeNull();
    expect(unixTimeUnit(column(["12.50", "400"]), 0)).toBeNull();
    expect(unixTimeUnit(column(["123456789", "123456790"]), 0)).toBeNull();
    expect(unixTimeUnit(column(["1293715920", "abc", "def"]), 0)).toBeNull();
    expect(unixTimeUnit(column([]), 0)).toBeNull();
  });
  it("writes each as an ISO UTC time", () => {
    expect(unixTimeText("1293715920", { ms: 1000 })).toBe("2010-12-30T13:32:00Z");
    expect(unixTimeText("1293715920.25", { ms: 1000 })).toBe("2010-12-30T13:32:00.250Z");
    expect(unixTimeText("1293715920123", { ms: 1 })).toBe("2010-12-30T13:32:00.123Z");
    expect(unixTimeText("1293715920000000000", { ms: 1e-6 })).toBe("2010-12-30T13:32:00Z");
    expect(unixTimeText("", { ms: 1000 })).toBeNull();
    expect(unixTimeText("12", { ms: 1000 })).toBeNull();
  });
  it("rewrites the timestamp column of a CSV and nothing else", () => {
    const csv = "case_id;activity;timestamp;amount\n3;register;1293715920;1293715920\n3;check;;5\n";
    const rows = csv.trim().split("\n").slice(1).map((line) => line.split(";"));
    const rewrite = timeColumnRewrite(rows, 2)!;
    expect(rewrite.kind).toBe("unix");
    expect(withReadableTimes(csv, ";", "timestamp", rewrite.convert)).toBe(
      "case_id;activity;timestamp;amount\n3;register;2010-12-30T13:32:00Z;1293715920\n3;check;;5\n");
    expect(timeColumnRewrite([["2024-01-15 10:00:00 CET"]], 0)?.kind).toBe("zone names");
    expect(timeColumnRewrite([["2024-01-15 10:00:00"]], 0)).toBeNull();
  });
  it("rewrites a file of millions of characters piece by piece, quoted line breaks included", async () => {
    const lines = ["case;activity;ts;note"];
    for (let i = 0; i < 250_000; i += 1)
      lines.push(`c${i % 997};step ${i % 13};${1293715920 + i * 60};${i % 7 === 0 ? `"two\r\nlines; and ""quotes"""` : "plain"}`);
    const text = lines.join("\r\n") + "\r\n";
    expect(text.length).toBeGreaterThan(1 << 22);
    const rewrite = timeColumnRewrite(lines.slice(1, 200).map((line) => line.split(";")), 2)!;
    const file = await fileWithReadableTimes(new File([text], "big.csv"), ";", "ts", rewrite.convert);
    expect(await file.text()).toBe(withReadableTimes(text, ";", "ts", rewrite.convert));
    expect((await file.text()).split("\n")[1]).toBe("c0;step 0;2010-12-30T13:32:00Z;\"two\r");
  });
  it("guesses a Unix time column by its name and values", () => {
    const rows = [["o-1", "created", "1704103200"], ["o-1", "paid", "1704189600"], ["o-2", "created", "1704276000"]];
    expect(guessCsvRoles(["order", "event", "created_at"], rows).timestampColumn).toBe("created_at");
    // A ten-digit number under another name stays a number.
    expect(guessCsvRoles(["order", "event", "reference"], rows).timestampColumn).toBeUndefined();
  });
});

describe("title lines above a CSV header (round LM-C5)", () => {
  const records = (text: string) => csvRecords(text, false, 42);
  const report = "\uFEFFÜbersicht Tickets;;;\nErstellt am 01.02.2024 08:00;;;\n;;;\nTicket;Status;Geändert;Agent\n3;register;30.12.2010 13:32;Pete\n3;check;30.12.2010 14:06;Mike\n4;register;31.12.2010 09:00;Ann\n";
  it("finds the header below a title, a date line and a row of empty cells", () => {
    expect(csvPreambleRecords(records(report))).toEqual({ count: 3, delimiter: ";" });
    // A comma title in a semicolon file, a tab file.
    expect(csvPreambleRecords(records("Report: tickets, January\ncase;activity;time\n1;a;2024-01-01\n1;b;2024-01-02\n")).count).toBe(1);
    expect(csvPreambleRecords(records("Export\ncase\tactivity\ttime\n1\ta\t2024-01-01\n1\tb\t2024-01-02\n")).count).toBe(1);
  });
  it("keeps a first line that is the header", () => {
    expect(csvPreambleRecords(records("case_id,activity,timestamp\nc1,a,2024-01-01\nc1,b,2024-01-02\n")).count).toBe(0);
    // pandas' unnamed index column, and a quoted ";" in a comma file.
    expect(csvPreambleRecords(records(",case,act\n0,c1,a\n1,c1,b\n")).count).toBe(0);
    expect(csvPreambleRecords(records('case_id,activity,payload\nc0,B,"x,;y"\nc0,A,"x,;z"\nc1,B,"p;q"\n')).count).toBe(0);
    expect(csvPreambleRecords(records("a,b\n1,2\n")).count).toBe(0);
  });
  it("opens the file from its header, byte for byte, and names the lines it left out", async () => {
    const file = new File([new TextEncoder().encode(report)], "tickets.csv", { type: "text/csv" });
    const cut = withoutPreamble(file, report, false)!;
    expect(cut.skipped).toEqual(["Übersicht Tickets;;;", "Erstellt am 01.02.2024 08:00;;;"]);
    expect(await cut.file.text()).toBe(report.slice(report.indexOf("Ticket;Status")));
    expect(cut.file.name).toBe("tickets.csv");
    expect(withoutPreamble(file, "case,act,time\n1,a,2024\n1,b,2024\n", false)).toBeNull();
  });
});

describe("rows left out for their time (round LM-C5)", () => {
  it("says how many rows were left out and why", () => {
    expect(untimedRowsText(undefined)).toBeNull();
    expect(untimedRowsText({ missing: 0, unreadable: 0 })).toBeNull();
    expect(untimedRowsText({ missing: 21, unreadable: 0 })).toBe("21 rows of the file were left out because their time is empty.");
    expect(untimedRowsText({ missing: 1, unreadable: 0 })).toBe("1 row of the file was left out because its time is empty.");
    expect(untimedRowsText({ missing: 0, unreadable: 40, example: "unknown", example_row: 9 }))
      .toBe("40 rows of the file were left out because their time is not a date (like “unknown” in row 9).");
    expect(untimedRowsText({ missing: 21, unreadable: 1040, example: "TBD", example_row: 1200 }))
      .toBe("1,061 rows of the file were left out for their time: 21 had none and 1,040 had text that is not a date (like “TBD” in row 1,200).");
  });
  it("is asked for on CSV-like opens only", () => {
    expect(dropsUnreadableTimes("tickets.csv", {})).toBe(true);
    expect(dropsUnreadableTimes("sheet.xlsx.csv", {})).toBe(true);
    // Round LM-C6: XES logs too (their events without a readable time are left out and named).
    expect(dropsUnreadableTimes("receipt.xes", {})).toBe(true);
    expect(dropsUnreadableTimes("log.xes.gz", {})).toBe(true);
    expect(dropsUnreadableTimes("table.json", {})).toBe(false);
    expect(dropsUnreadableTimes("tickets.csv", { miningInputFormat: "table" })).toBe(false);
  });
});
