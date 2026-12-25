// Round LM-C165: how far the cases of each group get, and who did it in tables of patients and of SAP's transactions.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { calendarSeconds } from "../src/calendar-seconds";
import type { CaseGroup } from "../src/case-groups";
import { runningCaseSlices } from "../src/case-target";
import { compareSlices, comparisonSentences, comparisonTables, durationFigures, eachTime, type GroupName, type Pair } from "../src/compare";
import { GroupOverviewPanel } from "../src/components/GroupOverviewPanel";
import { guessCsvRoles } from "../src/csv-column-guess";
import { casesOfLogSlices } from "../src/flat-cases";
import { groupOverview, overviewSentences, overviewTables } from "../src/group-overview";
import { plainText } from "../src/log-parts";
import { caseEndings, howFarTable } from "../src/open-cases";
import { shareText } from "../src/share-words";
import { wholly } from "../src/slices";
import { longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

const DAY = 86_400_000, MINUTE = 60_000, START = Date.UTC(2026, 0, 5), words = { duration: longDuration, share: shareText };
const NAMES = ["Opened", "Data entered", "Mail confirmed", "Identified", "Account opened"], DEVICES = ["Phone", "Desktop", "Tablet"];

/** Sign-ups by device: how many of each hundred go no further than each step. Whoever gets to the end takes as long on any. */
function signUps(stops: Record<string, readonly number[]>, each = 600) {
  const devices = Object.keys(stops), traces = devices.flatMap((device) => Array.from({ length: each }, (_, index) => {
    let turn = index % 100, last = 0;
    while (turn >= stops[device][last]) turn -= stops[device][last++];
    const wait = 1440 * (0.8 + 0.4 * (index * 31 % 97) / 97), times = [0, 5, 12, 12 + wait, 312 + wait];
    return { case_id: `${device}${index}`, attributes: { Device: device }, events: times.slice(0, last + 1).map((time, activity) => ({ activity, timestamp: new Date(START + (index * 7 % 90) * DAY + time * MINUTE).toISOString(), attributes: {} })) };
  })) as unknown as Trace[];
  const table = wholly(casesOfLogSlices(traces, NAMES)), running = wholly(runningCaseSlices(table)), of = (index: number) => devices[Math.floor(index / each)];
  const groups: CaseGroup[] = devices.map((device) => ({ id: device, cases: each, name: { short: device, words: `cases with Device “${device}”` }, holds: (index) => of(index) === device }));
  return { traces, overview: groupOverview(table, groups, calendarSeconds, false, { running })!,
    compared: (by: string | null = "case:Device") => wholly(compareSlices(table, Uint8Array.from(traces, (_, index) => of(index) === devices[0] ? 1 : 2), calendarSeconds, [], null, by, [], running))! };
}
const PAIR: Pair<GroupName> = [{ short: "Phone", words: "cases with Device “Phone”" }, { short: "The others", words: "the other cases" }];
const FUNNEL = { Phone: [18, 10, 26, 3, 43], Desktop: [18, 10, 7, 6, 59], Tablet: [18, 10, 7, 6, 59] };

describe("two groups whose cases leave off along the way", () => {
  const { compared } = signUps(FUNNEL);

  it("are told apart by how far they get, not by how soon they stop", () => {
    expect(comparisonSentences(compared(), PAIR, words).map(plainText)).toEqual([
      "Cases with Device “Phone”: 43% get to “Account opened”, 59% of the other cases.",
      "36% of those that come to “Mail confirmed” leave off there, 10% of the other cases.",
      "Those that get to the end take about as long: typically 1.2 days.",
    ]);
  });
  it("show the time only of those that get to the end", () => {
    const figures = durationFigures(compared(), longDuration);
    expect(figures).toEqual([["Get to “Account opened”", "43%", "59%"], ["Typical duration of those that get to the end", "1.2 days", "1.2 days"]]);
    expect(eachTime(compared())).toBe(true);
  });
  it("have a sheet of their own in Excel", () => {
    const sheet = comparisonTables(compared(), PAIR).find(({ name }) => name === "How far they get")!;
    const rows = [...sheet.rows];
    expect(rows.map((row) => row[0])).toEqual(NAMES);
    expect(rows[2]).toEqual(["Mail confirmed", 432, 0.72, 156, 156 / 432, 864, 0.72, 84, 84 / 864, "yes"]);
    expect(rows[0].at(-1)).toBe("no");
  });
  it("are as any others where they were picked by their steps, their end or their time", () => {
    for (const by of ["end", "step", "duration"]) expect(compared(by).far).toBeNull();
  });
  it("are said to get as far where they do", () => {
    const lines = comparisonSentences(signUps({ Phone: FUNNEL.Desktop, Desktop: FUNNEL.Desktop }).compared(), PAIR, words).map(plainText);
    expect(lines[0]).toBe("Cases with Device “Phone” get to “Account opened” about as often as the other cases: 59%.");
    expect(lines.join(" ")).not.toContain("leave off there");
  });
  it("are any others in a log whose cases nearly all get to the end", () => {
    const { compared: usual, overview } = signUps({ Phone: [2, 2, 2, 2, 92], Desktop: [1, 1, 1, 1, 96] });
    expect(usual().far).toBeNull();
    expect(overview.far).toBeUndefined();
  });
});

describe("every group side by side", () => {
  const { overview } = signUps(FUNNEL);

  it("names the one whose cases leave off, and no other for being further than it", () => {
    expect(overviewSentences(overview, longDuration).map(plainText)).toEqual(["Phone: 43% of its cases get to “Account opened”, 59% of the others. 36% of those that come to “Mail confirmed” leave off there, 10% of the others."]);
  });
  it("has the durations of those that get to the end, for all its cases", () => {
    const phone = overview.rows.find(({ id }) => id === "Phone")!;
    expect(phone).toMatchObject({ cases: 600, timed: 258, apart: false });
    for (const row of overview.rows) expect(row.median / 86_400).toBeCloseTo(1.2, 1);
    expect(overview.all.cases).toBe(1800);
    expect(phone.perCase.length).toBe(overview.times.length);
    expect([...phone.notable]).not.toContain(true);
  });
  it("still has a group none of whose cases get there", () => {
    const { overview: none } = signUps({ Phone: [30, 30, 40, 0, 0], Desktop: FUNNEL.Desktop, Tablet: FUNNEL.Tablet }), row = none.rows.find(({ id }) => id === "Phone")!;
    expect(row).toMatchObject({ cases: 600, timed: 0, median: NaN, apart: false });
    expect(plainText(overviewSentences(none, longDuration)[0])).toMatch(/^Phone: 0% of its cases get to “Account opened”, 59% of the others\./);
    expect(none.rows.at(-1)!.id).toBe("Phone");
  });
  it("shows and exports it", () => {
    const html = renderToStaticMarkup(createElement(GroupOverviewPanel, { overview, label: "Device", byStart: false, duration: longDuration, working: false, onPick: () => undefined, onPickOf: () => undefined, onPart: () => undefined }));
    expect(html).toContain("<h2>How far they get</h2>");
    expect(html).toMatch(/compare-more"[^>]*>72%<small><b>36% leave off<\/b>/);
    expect(html).toContain("one that leaves off early was not quick");
    const tables = overviewTables(overview, "Device"), far = tables.find(({ name }) => name === "How far they get")!;
    expect([...far.rows]).toHaveLength(NAMES.length * (DEVICES.length + 1));
    expect([...far.rows]).toContainEqual(["Phone", "Mail confirmed", 432, 0.72, 156, 156 / 432, "yes"]);
    expect(tables[0].columns[2].header).toBe("Typical duration of those that get to the end (hours)");
  });
});

it("the figures for Excel have how far all the cases get", () => {
  const { traces } = signUps(FUNNEL), { rows } = howFarTable(caseEndings(traces, NAMES).stopped!);
  expect([...rows][2]).toEqual(["Mail confirmed", 1296, 0.72, 240, 240 / 1296]);
  expect([...rows]).toHaveLength(NAMES.length);
});

describe("columns of a table", () => {
  it("name SAP's object whatever it is called, not the terminal", () => {
    const calls = ["ME21N", "ME29N", "MIGO", "MIRO"], users = ["MUELLER", "KAYA", "LORENZ", "ROSSI", "BATCHUSR"];
    const rows = Array.from({ length: 60 }, (_, item) => calls.map((call, at) => [users[(item * 3 + at) % 5], `PC${(item + at * 7) % 9}`, call, `2026-04-${String(1 + item % 20 + at).padStart(2, "0")}`, `1${at}:${10 + item % 50}:00`, `70${1000 + item}`])).flat();
    for (const names of [["Benutzer", "Terminal", "Transaktion", "Datum", "Uhrzeit", "Objektschlüssel"], ["UNAME", "TERMINAL", "TCODE", "UDATE", "UTIME", "KEYVAL"], ["User", "Terminal", "TCode", "Date", "Time", "Reference"]])
      expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: names[5], activityColumn: names[2], resourceColumn: names[0] });
  });
  it("take no shift of the day and no queue for who saw a patient", () => {
    const steps = ["Anmeldung", "Aufruf", "Untersuchung", "Entlassung"], table = (shifts: readonly string[]) => Array.from({ length: 80 }, (_, patient) => steps.map((step, at) => [`P${8000 + patient}`, step, `2026-06-${String(1 + patient % 28).padStart(2, "0")} ${11 + at}:${10 + patient % 50}:00`, `Q${1 + (patient + at) % 3}`, shifts[(patient + at) % shifts.length]])).flat();
    const names = ["Patient-Nr", "Station", "Uhrzeit", "Warteschlange", "Schicht"];
    expect(guessCsvRoles(names, table(["Früh", "Spät"]))).toMatchObject({ caseColumn: "Patient-Nr", activityColumn: "Station" });
    expect(guessCsvRoles(names, table(["Früh", "Spät"])).resourceColumn).toBeUndefined();
    expect(guessCsvRoles(names, table(["Schicht A", "Schicht B"])).resourceColumn).toBe("Schicht");
    expect(guessCsvRoles(["Ticket", "Status", "Zeit", "Queue", "Prio"], table(["1", "2"]).map(([id, ...rest]) => [id.replace("P", "INC"), ...rest])).resourceColumn).toBe("Queue");
  });
});
