// Round LM-C134: names for steps written as codes, SAP's times of day, whose cases a list tells of, and the week's shades.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AttributeBreakdownPanel } from "../src/components/AttributeBreakdownPanel";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { CodedStepsNote } from "../src/components/StepRenameFields";
import { csvNeedsColumnChoice } from "../src/csv-column-guess";
import { clocksNamedByDates, fileWithRepeatedColumnsJoined } from "../src/csv-repeated";
import { namesFromList, stepsAreCodes, withListedNames } from "../src/step-name-list";
import type { Trace } from "../src/types";
import { weekShades } from "../src/week-times";

describe("names for the steps from a pasted list (round LM-C134)", () => {
  const steps = ["010", "020", "035", "050"];
  it.each([
    ["copied from a sheet, with more columns and codes", "Code\tBezeichnung\tgültig ab\n10\tAngenommen\t01.01.2020\n20\tVorbereitet\t01.01.2020\n35\tMessung wiederholt\t01.01.2020\n50\tVersandt\t01.01.2020\n60\tStorniert\t01.01.2020"],
    ["with the names first", "Angenommen;010\nVorbereitet;020\n\"Messung wiederholt\";035\nVersandt;050"],
    ["a line each", "010 = Angenommen\n020: Vorbereitet\n035 - Messung wiederholt\n050 → Versandt"],
    ["with a blank between", "010 Angenommen\n020 Vorbereitet\n035 Messung wiederholt\n050 Versandt"],
    ["as a Markdown table", "| Code | Name |\n|---|---|\n| 010 | Angenommen |\n| 020 | Vorbereitet |\n| 035 | Messung wiederholt |\n| 050 | Versandt |"],
  ])("%s", (_, text) => expect(namesFromList(text, steps)).toEqual({ named: [["010", "Angenommen"], ["020", "Vorbereitet"], ["035", "Messung wiederholt"], ["050", "Versandt"]], missing: [] }));

  it("says which steps it leaves, and nothing of a text that names none", () => {
    expect(namesFromList("10 = Received, by post\n20 = Checked", ["10", "20", "45"])).toEqual({ named: [["10", "Received, by post"], ["20", "Checked"]], missing: ["45"] });
    expect(namesFromList("Dear colleague,\nplease find the list attached", steps)).toBeNull();
  });
  it("tells codes apart that differ by a zero", () => expect(namesFromList("1 = One\n01 = Other", ["1", "01"])!.named).toEqual([["1", "One"], ["01", "Other"]]));
  it("replaces the names given before, and only those", () => expect(withListedNames([["10", "Old"], ["99", "Kept"]], [["10", "New"]])).toEqual([["99", "Kept"], ["10", "New"]]));

  it("is offered where the steps are codes", () => {
    expect([stepsAreCodes(steps), stepsAreCodes(["MP", "OR", "D"]), stepsAreCodes(["Open", "Close", "Pay"])]).toEqual([true, true, false]);
    const note = (names: readonly string[]) => renderToStaticMarkup(createElement(CodedStepsNote, { activities: names.map((name) => ({ name })), onName: () => undefined }));
    expect(note(steps)).toContain("The steps are codes");
    expect(note(steps)).toContain("Paste the list…");
    expect(note(["Open", "Close", "Pay"])).toBe("");
  });
});

describe("SAP's times of day, all headed “Um” (round LM-C134)", () => {
  const names = ["Beleg", "Angelegt am", "Um", "Quittiert am", "Um"], rows = Array.from({ length: 12 }, (_, at) => [`${8000 + at}`, "03.03.2025", `08:${10 + at}:00`, "03.03.2025", `09:${10 + at}:00`]);
  it("go by the date before them", async () => {
    expect(clocksNamedByDates(names, rows)).toEqual(["Beleg", "Angelegt am", "Angelegt Um", "Quittiert am", "Quittiert Um"]);
    const text = [names, ...rows].map((row) => row.join(";")).join("\r\n"), made = await fileWithRepeatedColumnsJoined(new File([text], "lager.csv"), text, false);
    expect((await made!.file.text()).split(/\r?\n/).slice(0, 2)).toEqual(["Beleg;Angelegt am;Angelegt Um;Quittiert am;Quittiert Um", "8000;03.03.2025;08:10:00;03.03.2025;09:10:00"]);
    expect(made!.joined).toEqual([]);
  });
  it("but labels of one name are still read as one", () => expect(clocksNamedByDates(["Key", "Labels", "Labels"], [["1", "a", "b"]])).toBeNull());
});

describe("columns by what they are called (round LM-C134)", () => {
  const steps = ["010", "020", "030", "040"], rows = (of: (id: number, step: number, at: number) => string[]) => Array.from({ length: 160 }, (_, at) => of(Math.floor(at / 4), at % 4, at));
  const time = (at: number) => `${String(at % 28 + 1).padStart(2, "0")}.03.2025 ${String(8 + at % 9).padStart(2, "0")}:15`;
  it("a laboratory's codes are the steps, its samples the cases", () =>
    expect(guessedCsvRoles(["Probe", "Vorgangscode", "Zeit", "Durch", "Einsender"], rows((id, step, at) => [`P${1000 + id}`, steps[step], time(at), `MTA${at % 3}`, ["Nord", "Süd"][id % 2]]))).toMatchObject({ caseColumn: "Probe", activityColumn: "Vorgangscode" }));
  it("steps with a start and a stop are timed by both", () =>
    expect(guessedCsvRoles(["SerialNumber", "Operation", "StartTime", "StopTime"], rows((id, step, at) => [`SN${id}`, ["Solder", "Test", "Fit", "Pack"][step], time(at), time(at).replace(":15", ":25")]))).toMatchObject({ timestampColumn: "StopTime" }));
  it("and are asked about, though each name is a usual one", () => {
    const table = rows((id, step, at) => [`${id}`, ["Solder", "Test", "Fit", "Pack"][step], time(at), time(at).replace(":15", ":25")]);
    expect(csvNeedsColumnChoice(["Case", "Activity", "StartTime", "StopTime"], table)).toBe(true);
    expect(csvNeedsColumnChoice(["Case", "Activity", "StartTime", "EndTime"], table)).toBe(false);
  });
  it("a login goes before half a name", () =>
    expect(guessedCsvRoles(["Username", "Last Name", "Event", "Date/Time"], rows((id, step, at) => [`s${id}`, `N${id}`, ["Started", "Saved", "Submitted", "Graded"][step], time(at)]))).toMatchObject({ caseColumn: "Username", activityColumn: "Event" }));
});

describe("staff numbers (round LM-C134)", () => {
  it("are the case of a table of careers, and who did it in one of orders", () => {
    const careers = Array.from({ length: 40 }, (_, at) => [`${4000 + (at >> 2)}`, ["Trainee", "Analyst", "Manager", "Director"][at % 4], `${2001 + at % 4 * 2 + (at >> 4)}-03-01`]);
    expect(guessedCsvRoles(["employee_id", "position", "date"], careers)).toMatchObject({ caseColumn: "employee_id", activityColumn: "position", timestampColumn: "date" });
    const orders = careers.map((row, at) => [`${7000 + (at >> 2)}`, row[1], `2026-01-${10 + (at >> 2)} 0${8 + at % 2}:${10 + at % 4}`, `${4000 + at % 3}`]);
    expect(guessedCsvRoles(["Kommission", "Arbeitsplatz", "Buchung", "Personal-Nr"], orders)).toMatchObject({ caseColumn: "Kommission", resourceColumn: "Personal-Nr" });
  });
});

describe("the shades of the week (round LM-C134)", () => {
  it("run from the shortest to the longest times", () => expect(weekShades([10, ...Array.from({ length: 18 }, (_, at) => 11 + at), 200])).toEqual([10, 28]));
  it("and stay pale where all are much alike", () => expect(weekShades([100, 101, 102, 103])).toEqual([102 * 0.8, 102]));
});

describe("columns that say the same of every case (round LM-C134)", () => {
  const cell = (value: string) => value;
  const traces = Array.from({ length: 6 }, (_, index) => ({
    case_id: `C${index}`, attributes: {},
    events: ["2026-01-05T08:00:00", "2026-01-06T09:00:00"].map((timestamp, step) => ({
      activity: step, timestamp, attributes: { Billable: cell("Yes"), Currency: cell("EUR"), Region: cell(index % 2 ? "North" : "South") },
    })),
  })) as unknown as Trace[];
  const panel = (rows: Trace[]) => renderToStaticMarkup(createElement(AttributeBreakdownPanel, { traces: rows, activities: ["Open", "Close"], fileBase: "x" }));

  it("are told in one line under the others", () => {
    const html = panel(traces);
    const tabs = html.match(/role="tab" [^>]*title="([^":]*)/g)?.map((tab) => tab.split('title="')[1]);
    expect(tabs).toEqual(["Region"]);
    expect(html.replace(/<[^>]*>/g, "")).toMatch(/The same in every case: Billable \(Yes\), Currency \(EUR\)\./);
  });

  it("the first shown keeps its place where there is nothing else", () => {
    const html = panel(traces.map((trace) => ({ ...trace, events: trace.events.map((event) => ({ ...event, attributes: { Billable: cell("Yes"), Currency: cell("EUR") } })) })) as unknown as Trace[]);
    expect(html).toMatch(/role="tab" aria-selected="true"[^>]*title="Billable/);
    expect(html.replace(/<[^>]*>/g, "")).toMatch(/The same in every case: Currency \(EUR\)\./);
  });
});
