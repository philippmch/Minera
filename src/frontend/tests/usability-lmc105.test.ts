// Round LM-C105: which cases there are more of than there were, which change the others come from, and a workbook that says which of its columns are which.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { attributeBreakdowns } from "../src/attribute-breakdown";
import { OTHERS, partGroupingSlices, pickGroups } from "../src/case-groups";
import { caseTargets } from "../src/case-target";
import { compareSlices, comparisonSentences, comparisonTables } from "../src/compare";
import { WhatChanged } from "../src/components/WhatChanged";
import { guessCsvRoles } from "../src/csv-column-guess";
import { splitDateTimeColumns, timeColumnRewrite, withDateTimeColumn } from "../src/csv-date-time";
import { casesOfLogSlices } from "../src/flat-cases";
import { changeTables, logChangeSlices, wholeChangeSentence } from "../src/log-changes";
import { UTC_CLOCK } from "../src/log-clock";
import { downloadColumns, logSheet } from "../src/log-csv";
import { plainText } from "../src/log-parts";
import { columnsChosenBefore, forgetChosenColumns, isDownload, keepLogSetup, keepOpenedDownload, resetLogSetups } from "../src/log-setups";
import { openableLogFile } from "../src/opened-log-file";
import { logCasesSlices, periodOverviewSlices, targetsOfLogSlices } from "../src/over-time";
import { shareChangeCases, shareChangeSentence } from "../src/share-changes";
import { xlsxBlob, zipBlob } from "../src/sheet-export";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";
import { workbookAbout } from "../src/xlsx-table";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 1, 8);
const NAMES = ["Received", "Papers", "Decided", "Second review", "Paid"];
interface Loan { day: number; i: number; late: boolean; }
/** A number between 0 and 1 for each loan, spread evenly. */
const spread = (i: number, by = 37) => (i * by + Math.floor(i / 4) * 11) % 100 / 100;

/** Four loans a day for 300 days, of a channel each; what a loan goes through, with the days until then. */
const loans = (channel: (at: Loan) => string, path: (at: Loan & { channel: string }) => [number, number][], more: (at: Loan) => Record<string, string> = () => ({})) => Array.from({ length: 1200 }, (_, i) => {
  const day = Math.floor(i / 4), own = { day, i, late: day >= 181 }, from = channel(own);
  let at = START + day * DAY + (i % 4) * HOUR;
  return { case_id: `L-${i}`, attributes: { Channel: from, ...more(own) }, events: path({ ...own, channel: from }).map(([activity, days]) => { at += days * DAY; return { activity, timestamp: new Date(at).toISOString(), attributes: {} }; }) };
}) as unknown as Trace[];
/** Nine in ten brokers have papers to hand in later, six days more, of the others few; brokers are 20%, and 50% from July on. */
const brokers = ({ i, late }: Loan) => spread(i, 53) < (late ? 0.5 : 0.2) ? "Broker" : spread(i, 71) < 0.5 ? "Branch" : "Online";
const usual = ({ i, channel }: Loan & { channel: string }): [number, number][] => [[0, 0], ...(spread(i, 29) < (channel === "Broker" ? 0.9 : 0.15) ? [[1, 6]] as [number, number][] : []), [2, 3 + spread(i)], [4, 2 + spread(i, 71)]];
const read = (traces: Trace[], days = "8") => {
  const cases = wholly(logCasesSlices(traces, NAMES)), periods = wholly(periodOverviewSlices(cases, UTC_CLOCK, calendarSeconds)), results = wholly(targetsOfLogSlices(cases, caseTargets([{ amount: days, unit: "days" }], null), calendarSeconds));
  const changes = wholly(logChangeSlices(traces, cases, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, results, [], null, periods));
  return { periods, changes, whole: plainText(wholeChangeSentence(periods, changes, NAMES, longDuration) ?? []) };
};
const said = (change: Parameters<typeof shareChangeSentence>[0]) => plainText(shareChangeSentence(change, NAMES, longDuration));

describe("round LM-C105: which cases come", () => {
  const traces = loans(brokers, usual), { periods, changes, whole } = read(traces);
  it("says of which cases there are more, and how long those take", () => {
    expect(changes.kinds).toHaveLength(1);
    expect(said(changes.kinds[0])).toMatch(/^Since Jul 2025 cases with Channel “Broker” make up (49|5\d)% of all, (19|2\d)% before\. They take [45]\.\d days longer than the others: 1\d(\.\d)? days on average since then, the others [67](\.\d)? days\.$/);
    expect(shareChangeCases(changes.kinds[0], NAMES)).toBe("cases with Channel “Broker” since Jul 2025");
    expect(Array.from(changes.kinds[0].behind).every((index) => index >= 724 && traces[index].attributes!.Channel === "Broker")).toBe(true);
  });

  it("names it as what the longer cases, the missed target and the step done more often come from", () => {
    expect(whole).toMatch(/^Since Jul 2025 cases take .* longer: .* That comes from more cases with Channel “Broker”\.$/);
    expect(changes.targets.map(said)).toEqual([expect.stringMatching(/ finish within the target of 8 days, .* before\. That comes from more cases with Channel “Broker”\.$/)]);
    expect(changes.steps.map(said)).toEqual([expect.stringMatching(/ go through “Papers”, .* That comes from more cases with Channel “Broker”\.$/)]);
    expect(changes.parts).toEqual([]);
  });

  it("shows it on Timing and lists it for Excel", () => {
    const html = renderToStaticMarkup(createElement(WhatChanged, { periods, changes, names: NAMES, ids: traces.map((trace) => trace.case_id), duration: longDuration, onFilterCases: () => {} }));
    expect(html).toContain("<strong>cases with Channel “Broker” make up");
    expect(html).toContain(`Keep only those ${changes.kinds[0].behind.length}`);
    const [list] = changeTables(periods, changes, NAMES, longDuration), rows = [...list.rows];
    expect(rows.map((row) => String(row[1]))).toEqual([whole, said(changes.kinds[0]), said(changes.targets[0]), said(changes.steps[0])]);
  });

  it("parts a change that comes from two others", () => {
    // Besides, every third loan is reviewed a second time from July on, whoever brought it.
    const both = read(loans(brokers, (at) => [...usual(at).slice(0, -1), ...(at.late && at.i % 3 === 0 ? [[3, 8]] as [number, number][] : []), usual(at).at(-1)!]));
    expect(both.whole).toMatch(/ [\d.]+ days of that come from more cases (with Channel “Broker”|going through “Second review”), [\d.]+ (days|hours) from more cases (with Channel “Broker”|going through “Second review”)\.$/);
    expect(both.changes.steps.find((step) => step.deed.kind === "through" && step.deed.step === 3)?.origins).toBeUndefined();
  });

  it("does not blame the cases there are more of where they take no longer", () => {
    const even = read(loans(brokers, ({ i, late }) => [[0, 0], [2, 3 + spread(i) + (late ? 4 : 0)], [4, 2 + spread(i, 71)]]));
    expect(even.changes.kinds).toHaveLength(1);
    expect(even.whole).toMatch(/longer/);
    expect(even.whole).not.toMatch(/come/);
  });

  it("passes over columns that follow the calendar, and says nothing where nothing changed", () => {
    const steady = ({ i }: Loan) => spread(i, 53) < 0.3 ? "Broker" : "Branch";
    expect(read(loans(steady, usual, ({ day }) => ({ Campaign: `C${1 + Math.floor(day / 60)}` }))).changes).toEqual({ parts: [], steps: [], targets: [], times: [], amounts: [], kinds: [], whole: [] });
  });

  it("tells a column that says which step a case took as that step", () => {
    const auto = ({ i, late }: Loan) => late && i % 2 === 0, found = read(loans(({ i }) => i % 5 ? "Branch" : "Online", (at) => [[0, 0], [2, 3 + spread(at.i)], ...(auto(at) ? [[3, 0.1]] as [number, number][] : []), [4, 2]], (at) => ({ Review: auto(at) ? "yes" : "no" }))).changes;
    expect(found.steps).toHaveLength(1);
    expect(found.kinds).toEqual([]);
  });
});

describe("round LM-C105: a workbook opened in another browser", () => {
  const traces = [{ case_id: "17", attributes: {}, events: [["2025-03-01T08:00:00Z", 0], ["2025-03-01T09:00:00Z", 1]].map(([timestamp, activity]) => ({ activity, timestamp, resource: "Ann", attributes: { Event: "Access Granted" } })) }] as unknown as Trace[];
  const names = { case_id: "Card", activity: "Door", timestamp: "When", resource: "Who" }, { header, roles } = downloadColumns(traces, names), about = JSON.stringify({ log: "badges.csv", columns: header, roles });
  const workbook = () => xlsxBlob([logSheet(traces, ["Main door", "Lab <2>"], names)], { about });

  it("opens by the columns it says", async () => {
    resetLogSetups();
    const blob = await workbook(), data = await blob.arrayBuffer();
    expect(await workbookAbout(data)).toBe(about);
    expect(isDownload(header)).toBe(false);
    const text = await (await openableLogFile(new File([blob], "badges.xlsx"))).text();
    expect(text.split(/\r?\n/)[0]).toBe(header.join(","));
    expect(columnsChosenBefore(header)).toMatchObject({ log: "badges.csv", chosen: { roles }, certain: true });
    forgetChosenColumns("badges.csv");
  });

  it("leaves columns chosen here as they are, and other files' properties alone", async () => {
    resetLogSetups();
    keepLogSetup({ log: "badges.xlsx", columns: header, steps: ["Main door"], chosen: { roles: { ...roles, activityColumn: "Event" } }, filters: null, compare: null });
    keepOpenedDownload(about);
    expect(columnsChosenBefore(header)?.chosen.roles.activityColumn).toBe("Event");
    resetLogSetups();
    for (const text of ["", "{", "[]", "{\"log\":\"x\"}", JSON.stringify({ log: "x", columns: ["a"], roles: {} })]) keepOpenedDownload(text);
    expect(isDownload(["a"])).toBe(false);
    const custom = `<Properties><property fmtid="{D5}" pid="2" name="Client"><vt:lpwstr>ACME</vt:lpwstr></property></Properties>`;
    expect(await workbookAbout(await (await zipBlob([{ name: "docProps/custom.xml", data: [custom] }])).arrayBuffer())).toBe("");
  });
});

describe("round LM-C105: what kind of cases the two sides of a comparison are", () => {
  const traces = loans(brokers, usual, ({ i }) => ({ Office: ["North", "South", "West"][i % 3] })), table = wholly(casesOfLogSlices(traces, NAMES));
  // The loans that hand in papers, and the others.
  const papers = Uint8Array.from(traces, ({ events }) => events.some(({ activity }) => activity === 1) ? 1 : 2);
  const sideNames = [{ short: "Papers", words: "cases with papers" }, { short: "The others", words: "the other cases" }] as const;
  const lines = (by: string | null) => comparisonSentences(wholly(compareSlices(table, papers, calendarSeconds, [], null, by))!, sideNames, { duration: longDuration, share: (part, whole) => `${Math.round(part / whole * 100)}%` }).map(plainText);

  it("says which kind the one side has more of", () => {
    const told = lines(null).filter((line) => line.includes("are cases with"));
    expect(told).toHaveLength(1);
    expect(told[0]).toMatch(/^\d\d% of them are cases with Channel “Broker”, [2-9]% of the other cases\.$/i);
  });

  it("not where the sides are picked by that very column", () => {
    const column = [...table.columns!].find(([, { label }]) => /channel/i.test(label))![0];
    expect(lines(column).some((line) => line.includes("Broker"))).toBe(false);
  });

  it("begins with the step that parts the cases most evenly, not one nearly all go through", () => {
    const few = traces.map((trace, index) => index % 100 ? trace : { ...trace, events: trace.events.slice(0, 1) }), steps = wholly(partGroupingSlices(few, wholly(casesOfLogSlices(few, NAMES)), [])).find(({ id }) => id === "step")!;
    expect(steps.groups[0].id).not.toBe("through:Papers");
    expect(pickGroups([steps], { by: "step", a: "", b: OTHERS, since: null })!.a.id).toBe("through:Papers");
    expect(pickGroups([steps], { by: "step", a: steps.groups[0].id, b: OTHERS, since: null })!.a.id).toBe(steps.groups[0].id);
  });

  it("has every value in the workbook, with whether it is beyond chance", () => {
    const rows = [...comparisonTables(wholly(compareSlices(table, papers, calendarSeconds))!, sideNames).find(({ name }) => name === "Kinds of cases")!.rows];
    expect(rows[0].slice(1, 2)).toEqual(["Broker"]);
    expect(rows[0].at(-1)).toBe("yes");
    expect(rows.filter((row) => ["North", "South", "West"].includes(String(row[1]))).map((row) => row.at(-1))).toEqual(["no", "no", "no"]);
  });
});

describe("round LM-C105: columns of more offices and systems", () => {
  const rows = (lines: string) => lines.split("|").map((line) => line.split(";"));

  it("reads a Spanish town hall's steps and clerks", () => {
    expect(guessCsvRoles(["Expediente", "Trámite", "Fecha", "Unidad", "Tramitador", "Estado"], rows("E/1;Solicitud;27/03/2025 09:09;Urbanismo;Cy Dahl;Abierto|E/1;Informe;28/03/2025 14:25;Urbanismo;Ana Ruiz;Cerrado|E/2;Solicitud;28/03/2025 10:09;Obras;Cy Dahl;Abierto|E/2;Notificación;30/03/2025 17:34;Obras;Ana Ruiz;Cerrado")))
      .toMatchObject({ caseColumn: "Expediente", activityColumn: "Trámite", timestampColumn: "Fecha", resourceColumn: "Tramitador" });
  });

  it("takes compact days under _DT and Unix times under ts_ms", () => {
    const claims = rows("20250;1;A1;Acknowledged;20250406|20250;1;A2;Accepted;20250409|20250;1;F1;Paid;20250421|20251;1;A1;Acknowledged;20250407|20251;1;F1;Paid;20250422");
    expect(guessCsvRoles(["ICN", "CLM_LINE", "STC_CODE", "STC_DESC", "STC_EFF_DT"], claims).timestampColumn).toBe("STC_EFF_DT");
    expect(timeColumnRewrite(claims, 4)?.convert("20250406")).toMatch(/^2025-04-06/);
    expect(guessCsvRoles(["session_id", "charger_id", "status", "ts_ms"], rows("s0;CH0;plugged_in;1742895044840|s0;CH0;charging;1742897704757|s1;CH1;plugged_in;1742899044840|s1;CH1;charging;1742899704757")).timestampColumn).toBe("ts_ms");
  });

  it("joins days with times in words, but not with hours worked", () => {
    const days = rows("1;01/03/2025;05h35|1;01/03/2025;14h|2;03/03/2025;9h05");
    expect(splitDateTimeColumns(["Dossier", "Date", "Heure"], days)).toMatchObject({ date: "Date", time: "Heure" });
    expect(splitDateTimeColumns(["Dossier", "Date", "Heures"], days)).toBeNull();
    expect(splitDateTimeColumns(["Task", "Date", "Time"], days)).toBeNull();
    const text = "Akte;Datum;Uhrzeit\n1;01.03.2025;9:05 Uhr\n1;02.03.2025;14:00 Uhr\n";
    expect(withDateTimeColumn(text, ";", splitDateTimeColumns(["Akte", "Datum", "Uhrzeit"], rows("1;01.03.2025;9:05 Uhr|1;02.03.2025;14:00 Uhr"))!)).toContain("01.03.2025 09:05\n");
  });

  it("pairs an Italian start and end with their own times", () => {
    expect(splitDateTimeColumns(["Pratica", "Data inizio", "Ora inizio", "Data fine", "Ora fine"], rows("1;01/03/2025;09:05;01/03/2025;09:35|1;03/03/2025;10:00;04/03/2025;12:15")))
      .toMatchObject({ date: "Data fine", time: "Ora fine", start: { date: "Data inizio", time: "Ora inizio" } });
  });
});
