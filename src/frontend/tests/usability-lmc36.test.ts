import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { suggestCsvColumns } from "../src/app-logic";
import { guessCsvRoles } from "../src/csv-column-guess";
import { atMidnight, formatTimestamp } from "../src/components/EventLogView";
import { AttributeBreakdownPanel } from "../src/components/AttributeBreakdownPanel";
import { attributeBreakdowns, echoesTime } from "../src/attribute-breakdown";
import type { Trace } from "../src/types";

describe("round LM-C36: a log of dates shows its dates", () => {
  it("tells a time at midnight on its own clock", () => {
    for (const value of ["2005-11-21", "2005-11-21 00:00:00", "2005-11-21T00:00", "2005-11-21T00:00:00.000", "2006-07-24T00:00:00+02:00", "2006-07-24T00:00:00.000Z", "2006-07-24 00:00:00 +0100"])
      expect(atMidnight(value.replace(" +", "+")), value).toBe(true);
    for (const value of ["2005-11-21 00:00:01", "2005-11-21T12:00:00", "2005-11-21 00:00:00.5", "21.11.2005", "", "2005-11-21T00:01:00Z"])
      expect(atMidnight(value), value).toBe(false);
  });

  it("drops the midnight only when told the log has dates alone", () => {
    expect(formatTimestamp("2005-11-21T00:00:00.000")).toBe("2005-11-21 00:00:00");
    expect(formatTimestamp("2005-11-21T00:00:00.000", true)).toBe("2005-11-21");
    expect(formatTimestamp("2006-07-24T00:00:00+02:00", true)).toBe("2006-07-24");
    // A time of day is kept whatever the flag says.
    expect(formatTimestamp("2005-11-21T10:30:00", true)).toBe("2005-11-21 10:30:00");
    expect(formatTimestamp("", true)).toBe("—");
  });
});

describe("round LM-C36: an ERP export's order number is the case, its Vorgang the step", () => {
  const names = ["Auftragsnummer", "Vorgang", "Datum", "Uhrzeit", "Sachbearbeiter", "Betrag", "Werk"];
  it("suggests the number for the case and Vorgang for the activity", () => {
    expect(suggestCsvColumns(names)).toEqual({ caseColumn: "Auftragsnummer", activityColumn: "Vorgang", timestampColumn: "Datum", resourceColumn: "Sachbearbeiter" });
    const rows = [
      ["4500000000", "Auftrag angelegt", "30.03.2023", "16:29", "SCHULZ", "946,31", "München"],
      ["4500000000", "Auftrag freigegeben", "31.03.2023", "05:17", "MEIER", "946,31", "München"],
      ["4500000001", "Auftrag angelegt", "01.04.2023", "09:00", "LANGE", "12,00", "Köln"],
    ];
    const guess = guessCsvRoles(names, rows);
    expect(guess.caseColumn).toBe("Auftragsnummer");
    expect(guess.activityColumn).toBe("Vorgang");
  });

  it("still reads a bare Vorgang as the case beside a step column", () => {
    expect(suggestCsvColumns(["Vorgang", "Tätigkeit", "Zeitstempel"])).toEqual({ caseColumn: "Vorgang", activityColumn: "Tätigkeit", timestampColumn: "Zeitstempel" });
    expect(suggestCsvColumns(["Auftrag", "Vorgang", "Zeitstempel"])).toEqual({ caseColumn: "Auftrag", activityColumn: "Vorgang", timestampColumn: "Zeitstempel" });
    expect(suggestCsvColumns(["Fall", "Fallnummer", "Schritt"])).toEqual({ caseColumn: "Fallnummer", activityColumn: "Schritt" });
  });
});

describe("round LM-C36: Cases by attribute opens on a column that splits the cases", () => {
  it("passes over a column with one value in every case", () => {
    const traces: Trace[] = Array.from({ length: 40 }, (_, index) => ({
      case_id: `C${index}`,
      attributes: { dismissal: "NIL", region: index % 2 ? "North" : "South" },
      events: [{ activity: 0, timestamp: `2024-01-${String(1 + (index % 20)).padStart(2, "0")}T00:00:00` },
        { activity: 1, timestamp: `2024-02-${String(1 + (index % 20)).padStart(2, "0")}T00:00:00` }],
    }));
    const html = renderToStaticMarkup(createElement(AttributeBreakdownPanel, { traces, activities: ["Create", "Pay"] }));
    expect(html).toMatch(/aria-selected="true"[^>]*><bdi>region/);
    // Since round LM-C134 the others with one value are told in one line.
    expect(html).toMatch(/The same in every case: <span><button [^>]*>dismissal</);
  });
});

describe("round LM-C36: the date and time columns a timestamp was joined from are not broken down", () => {
  it("tells a value that is its event's own date or time of day", () => {
    expect(echoesTime("30.03.2023", "2023-03-30T16:29:00")).toBe(true);
    expect(echoesTime("2023-03-30", "2023-03-30T16:29:00")).toBe(true);
    expect(echoesTime("3/30/2023", "2023-03-30T16:29:00")).toBe(true);
    expect(echoesTime("30/3/2023", "2023-03-30T16:29:00")).toBe(true);
    expect(echoesTime("16:29", "2023-03-30T16:29:00")).toBe(true);
    expect(echoesTime("6:05", "2023-03-30T06:05:00+02:00")).toBe(true);
    expect(echoesTime("16:29:00", "2023-03-30T16:29:00")).toBe(true);
    expect(echoesTime("16:29:30", "2023-03-30T16:29:00")).toBe(false);
    expect(echoesTime("31.03.2023", "2023-03-30T16:29:00")).toBe(false);
    expect(echoesTime("03.30.2023", "2023-03-30T16:29:00")).toBe(false);
    expect(echoesTime("München", "2023-03-30T16:29:00")).toBe(false);
    expect(echoesTime("16:29", "")).toBe(false);
  });

  it("leaves Datum and Uhrzeit out and keeps a due date", () => {
    const traces: Trace[] = Array.from({ length: 30 }, (_, index) => {
      const day = String(1 + (index % 28)).padStart(2, "0");
      return {
        case_id: `A${index}`,
        events: [
          { activity: 0, timestamp: `2023-03-${day}T08:15:00`, attributes: { Datum: `${day}.03.2023`, Uhrzeit: "08:15", Werk: index % 2 ? "Köln" : "Hamburg", Liefertermin: `${day}.04.2023` } },
          { activity: 1, timestamp: `2023-03-${day}T17:40:00`, attributes: { Datum: `${day}.03.2023`, Uhrzeit: "17:40", Werk: index % 2 ? "Köln" : "Hamburg", Liefertermin: `${day}.04.2023` } },
        ],
      };
    });
    const keys = attributeBreakdowns(traces).map((entry) => entry.key).sort();
    expect(keys).toEqual(["Liefertermin", "Werk"]);
  });
});
