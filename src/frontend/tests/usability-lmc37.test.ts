import { describe, expect, it } from "vitest";
import { suggestCsvColumns, unresolvedCsvRoles } from "../src/app-logic";
import { guessCsvRoles } from "../src/csv-column-guess";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { COMBINED_TIMESTAMP, splitDateTimeColumns, withDateTimeColumn } from "../src/csv-date-time";
import { logDateOnly } from "../src/attribute-breakdown";
import { clockFromSamples, sentenceTime, UTC_CLOCK } from "../src/log-clock";
import { dayDuration, durationBuckets, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

describe("round LM-C37: an id-style name is the case before a bare noun", () => {
  it("takes Vorgang Nr. for the case and Vorgang for the step", () => {
    expect(suggestCsvColumns(["Vorgang Nr.", "Vorgang", "Datum", "Uhrzeit", "Bearbeiter", "Betrag"]))
      .toEqual({ caseColumn: "Vorgang Nr.", activityColumn: "Vorgang", timestampColumn: "Datum", resourceColumn: "Bearbeiter" });
  });
  it("reads the usual number and id spellings", () => {
    for (const name of ["Belegnummer", "Beleg-Nr.", "Belegnr", "Auftrags-Nr.", "Auftragsnr", "Bestellnummer", "Bestell-Nr.", "Order ID", "Order No.", "order_number",
      "Ticket Nr", "Fall-Nr.", "Antragsnummer", "Schadennummer", "Meldungsnummer", "Claim number", "Incident ID", "Rechnungsnummer", "Case Ref"])
      expect(suggestCsvColumns([name, "Tätigkeit", "Zeitstempel"]).caseColumn, name).toBe(name);
  });
  it("leaves a customer, article or staff number alone", () => {
    for (const name of ["Kundennummer", "Artikelnummer", "Personalnummer", "Customer ID", "Material No."])
      expect(suggestCsvColumns([name, "Tätigkeit", "Zeitstempel"]).caseColumn, name).toBeUndefined();
  });
  it("ranks by the thing a case follows, not by column order", () => {
    expect(suggestCsvColumns(["Rechnungsnummer", "Auftragsnummer", "Tätigkeit", "Datum"]).caseColumn).toBe("Auftragsnummer");
    expect(suggestCsvColumns(["Rechnungsnr", "Bestellnr", "Tätigkeit", "Datum"]).caseColumn).toBe("Bestellnr");
    expect(suggestCsvColumns(["Belegnummer", "Auftrags-Nr.", "Vorgang", "Datum"]).caseColumn).toBe("Auftrags-Nr.");
    // An explicit case id still wins.
    expect(suggestCsvColumns(["Order ID", "Case ID", "Activity", "Timestamp"]).caseColumn).toBe("Case ID");
  });
  it("needs no question for a header it now reads", () => {
    expect(unresolvedCsvRoles(["Belegnummer", "Vorgang", "Buchungsdatum"])).toEqual(["timestampColumn"]);
    expect(unresolvedCsvRoles(["Belegnummer", "Vorgang", "Datum"])).toEqual([]);
  });
});

describe("round LM-C37: a time of day is neither the case nor the activity", () => {
  const names = ["Nr", "Datum", "Uhrzeit", "Text", "Wer"];
  const rows = [
    ["1", "01.05.2023", "04:05", "Beleg erfasst", "LANGE"],
    ["1", "04.05.2023", "05:44", "Beleg geprüft", "MEIER"],
    ["2", "02.05.2023", "09:00", "Beleg erfasst", "LANGE"],
    ["2", "03.05.2023", "11:30", "Beleg freigegeben", "SCHULZ"],
    ["3", "03.05.2023", "11:30", "Beleg erfasst", "SCHULZ"],
  ];
  it("guesses the text column for the activity", () => {
    const guess = guessCsvRoles(names, rows);
    expect(guess.activityColumn).toBe("Text");
    expect(guess.caseColumn).toBe("Nr");
    const picked = guessedCsvRoles(names, rows);
    expect(picked.timestampColumn).toBe(COMBINED_TIMESTAMP);
    expect(picked.activityColumn).toBe("Text");
  });
});

describe("round LM-C37: the joined timestamp takes the place of its two columns", () => {
  it("writes the joined time in the date column's place and drops the time column", () => {
    const names = ["Vorgang Nr.", "Vorgang", "Datum", "Uhrzeit", "Betrag"];
    const split = splitDateTimeColumns(names, [["1", "A", "01.05.2023", "04:05", "1,00"]]);
    expect(split).toEqual({ date: "Datum", time: "Uhrzeit", name: "Datum Uhrzeit" });
    const text = "Vorgang Nr.;Vorgang;Datum;Uhrzeit;Betrag\r\n1;A;01.05.2023;04:05;1,00\r\n1;B;02.05.2023;;\"2;5\"\r\n";
    expect(withDateTimeColumn(text, ";", split!)).toBe("Vorgang Nr.;Vorgang;Datum Uhrzeit;Betrag\n1;A;01.05.2023 04:05;1,00\n1;B;02.05.2023;\"2;5\"\n");
  });
  it("handles a time column before the date column", () => {
    const text = "Zeit,Fall,Tag,Schritt\n08:00,1,2024-01-13,A\n";
    expect(withDateTimeColumn(text, ",", { date: "Tag", time: "Zeit", name: "Tag Zeit" })).toBe("Fall,Tag Zeit,Schritt\n1,2024-01-13 08:00,A\n");
  });
});

describe("round LM-C37: a log of dates says its case-end times as dates", () => {
  const trace = (id: string, ...times: string[]): Trace => ({ case_id: id, events: times.map((timestamp) => ({ activity: "A", timestamp })) } as unknown as Trace);
  it("tells a log of dates from one with times of day", () => {
    expect(logDateOnly([trace("1", "2013-12-24T00:00:00", "2013-12-25T00:00:00"), trace("2", "2013-12-20")], UTC_CLOCK)).toBe(true);
    expect(logDateOnly([trace("1", "2013-12-24T00:00:00", "2013-12-25T10:00:00")], UTC_CLOCK)).toBe(false);
    expect(logDateOnly([trace("1", "")], UTC_CLOCK)).toBe(false);
    // Midnight on the log's own clock, not in UTC.
    const traces = [trace("1", "2006-07-24T00:00:00+02:00", "2006-07-25T00:00:00+02:00")];
    const clock = clockFromSamples([[Date.parse("2006-07-24T00:00:00+02:00"), 120]]);
    expect(logDateOnly(traces, clock)).toBe(true);
    expect(logDateOnly([trace("1", "2006-07-24T00:00:00+02:00")], UTC_CLOCK)).toBe(false);
  });
  it("writes a midnight as the date on such a log, and to the minute otherwise", () => {
    const time = Date.parse("2013-12-25T00:00:00Z");
    expect(sentenceTime(UTC_CLOCK, time, true)).toBe("2013-12-25");
    expect(sentenceTime(UTC_CLOCK, time, false)).toBe("2013-12-25 00:00 UTC");
    expect(sentenceTime(UTC_CLOCK, time + 3_600_000, true)).toBe("2013-12-25 01:00 UTC");
    const clock = clockFromSamples([[Date.parse("2006-07-24T00:00:00+02:00"), 120]]);
    expect(sentenceTime(clock, Date.parse("2006-07-24T00:00:00+02:00"), true)).toBe("2006-07-24");
  });
});

describe("round LM-C37: a log of dates bands its cases by days", () => {
  const day = 86_400;
  const durations = [0, 0, day, 3 * day, 10 * day, 40 * day, 100 * day, 400 * day].map((seconds, i) => ({ caseId: String(i), seconds })) as unknown as Parameters<typeof durationBuckets>[0];
  it("starts with the same day and leaves out the minute and hour bands", () => {
    expect(durationBuckets(durations, true).map((b) => [b.label, b.count])).toEqual([
      ["same day", 2], ["1 day – 1 week", 2], ["1 week – 30 days", 1], ["30 days – 3 months", 1], ["3 months – 1 year", 1], ["over 1 year", 1],
    ]);
    expect(durationBuckets(durations).map((b) => b.label)[0]).toBe("under 1 min");
  });
  it("steps by whole days when most cases share a band", () => {
    const close = Array.from({ length: 20 }, (_, i) => ({ caseId: String(i), seconds: (i % 3) * day })) as unknown as Parameters<typeof durationBuckets>[0];
    const bands = durationBuckets(close, true);
    expect(bands.every((b) => b.from % day === 0 && b.to % day === 0)).toBe(true);
    expect(bands.map((b) => b.count).reduce((a, b) => a + b, 0)).toBe(20);
  });
});

describe("round LM-C37: a log of dates says its durations in days", () => {
  it("days below two weeks, same day for none, else as before", () => {
    expect(dayDuration(0)).toBe("under a day");
    expect(dayDuration(86_400)).toBe("1 day");
    expect(dayDuration(1.8 * 86_400)).toBe("1.8 days");
    expect(dayDuration(0.3 * 86_400)).toBe("0.3 days");
    expect(dayDuration(1000)).toBe("under a day");
    expect(dayDuration(13 * 86_400)).toBe("13 days");
    expect(dayDuration(20 * 86_400)).toBe(longDuration(20 * 86_400));
    expect(dayDuration(-1)).toBe("—");
  });
});
