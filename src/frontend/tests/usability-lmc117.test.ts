// Round LM-C117: who did a step beside whom the case is about, the actual date beside the planned one, a change told once,
// whose work is followed by something else, and which values go with what comes of the cases.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { EventLogView } from "../src/components/EventLogView";
import { RulesView } from "../src/components/RulesView";
import { guessCsvRoles, resourceBeside } from "../src/csv-column-guess";
import { suggestCsvColumns } from "../src/app-logic";
import { handsNextSentence, handsNextSlices } from "../src/hands-next";
import { UTC_CLOCK } from "../src/log-clock";
import { logChangeSlices } from "../src/log-changes";
import { logCasesSlices } from "../src/over-time";
import { outcomeShares, outcomeStandOutSlices, outcomeStandOutTable } from "../src/outcomes";
import { reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { shareChangeSentence } from "../src/share-changes";
import { plainText } from "../src/log-parts";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

const DAY = 86_400_000;
const rows = <T,>(count: number, of: (index: number) => T) => Array.from({ length: count }, (_, index) => of(index));
const day = (index: number) => new Date(Date.UTC(2025, 8, 1) + index * 3_600_000).toISOString().slice(0, 19).replace("T", " ");

describe("who did a step", () => {
  const names = ["Employee #", "Request ID", "Action", "Action By", "Action Date"];
  const people = ["Anna Berg", "Luis Ortega", "Mei Chen"], steps = ["Submitted", "Manager approved", "HR approved"];
  const table = rows(90, (index) => { const request = Math.floor(index / 3); return [String(100 + request % 20), String(9000 + request), steps[index % 3], people[(request + index) % 3], day(index)]; });
  it("is not the employee a request is about", () => {
    expect(guessCsvRoles(names, table).resourceColumn).toBe("Action By");
    expect(guessedCsvRoles(names, table).resourceColumn).toBe("Action By");
    expect(resourceBeside(names, table, suggestCsvColumns(names))).toBe("Action By");
  });
  it("stays the employee where another changes within the requests, or nobody else is named", () => {
    const changing = table.map((row, index) => [String(100 + index % 7), ...row.slice(1)]);
    expect(guessedCsvRoles(names, changing).resourceColumn).toBe("Employee #");
    const [who, id, step, , at] = names;
    expect(guessedCsvRoles([who, id, step, at], table.map((row) => [row[0], row[1], row[2], row[4]])).resourceColumn).toBe("Employee #");
  });
  it("is known in more languages", () => {
    const called: [string, string, string, string][] = [["Nr zlecenia", "Czynność", "Data", "Wykonał"], ["Číslo prípadu", "Úkon", "Dátum", "Spracoval"], ["Broj predmeta", "Radnja", "Datum", "Izvršio"],
      ["Número de pedido", "Actividad", "Fecha", "Realizado por"], ["Número do pedido", "Atividade", "Data", "Executado por"], ["Numero pratica", "Attività", "Data", "Eseguito da"],
      ["Nr. dosar", "Activitate", "Data", "Efectuat de"], ["Talep No", "İşlem", "Tarih", "Yapan"], ["Ügyszám", "Tevékenység", "Dátum", "Végezte"], ["Tapausnumero", "Vaihe", "Aika", "Tekijä"]];
    for (const of of called) {
      const got = guessedCsvRoles(of, table.map((row) => [row[1], row[2], row[4], row[3]]));
      expect([got.caseColumn, got.activityColumn, got.timestampColumn, got.resourceColumn]).toEqual(of);
    }
  });
  it("is the provider of a visit, but no program that writes a log", () => {
    const visits = table.map((row) => [row[1], row[2], row[4], row[3]]);
    expect(guessCsvRoles(["visit_id", "encounter_type", "encounter_datetime", "provider"], visits).resourceColumn).toBe("provider");
    expect(guessCsvRoles(["Id", "Message", "TimeCreated", "ProviderName"], visits).resourceColumn).toBeUndefined();
  });
});

it("a job's time is when it was delivered, not when it was due", () => {
  const table = rows(60, (index) => [`O-${Math.floor(index / 3)}`, ["Übersetzung", "Revision", "Lieferung"][index % 3], day(index), day(index + 5), day(index + 4)]);
  expect(guessCsvRoles(["Auftragsnr.", "Jobtyp", "Beginn", "Lieferdatum", "Ist-Lieferung"], table).timestampColumn).toBe("Ist-Lieferung");
});

describe("a step that only one part of the cases had", () => {
  const names = ["Applied", "Assignment", "Hired"];
  // Engineers did an assignment until July; those recommended by a colleague came to it three times as often.
  const traces: Trace[] = rows(2400, (index) => {
    const engineer = index % 5 < 2, referred = index % 7 === 0, start = Date.UTC(2025, 0, 1) + index * 0.15 * DAY, early = index < 1200, does = engineer && early && (referred ? index % 4 < 3 : index % 4 === 0);
    return { case_id: `C${index}`, attributes: { Department: engineer ? "Engineering" : index % 5 === 2 ? "Sales" : "Support", Source: referred ? "Referral" : "Web" },
      events: [0, ...does ? [1] : [], 2].map((activity, at) => ({ activity, timestamp: new Date(start + at * DAY * (1 + index % 3 / 10)).toISOString(), attributes: {} })) } as Trace;
  });
  it("is told once, of that part", () => {
    const cases = wholly(logCasesSlices(traces, names)), changes = wholly(logChangeSlices(traces, cases, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds));
    const said = changes.steps.map((change) => plainText(shareChangeSentence(change, names, longDuration))).filter((line) => line.includes("Assignment"));
    expect(said).toHaveLength(1);
    expect(said[0]).toContain("Engineering");
  });
});

/** 0 to 1, the same every run. */
const chance = () => { let seed = 7; return () => (seed = (seed * 16807) % 2147483647) / 2147483647; };
const caseOf = (index: number, attributes: Record<string, string>, steps: readonly (readonly [number, string])[]): Trace => ({ case_id: `C${index}`, attributes,
  events: steps.map(([activity, resource], at) => ({ activity, resource, timestamp: new Date(Date.UTC(2025, 0, 1) + index * 3 * 3_600_000 + at * DAY).toISOString(), attributes: {} })) }) as unknown as Trace;

describe("what comes next by who did a step", () => {
  const names = ["Reported", "Repaired", "Failed again", "Closed"], people = ["Marek", "Ewa", "Piotr", "Adam"];
  /** Repairs, a share of which fail again and are done once more; `fails` by who does the first and what is repaired. */
  const repairs = (fails: (who: string, kind: string) => number, kindOf: (who: string, any: number) => string) => {
    const any = chance();
    return rows(2400, (index) => {
      const who = people[index % 4], kind = kindOf(who, any()), again = any() < fails(who, kind);
      return caseOf(index, { Kind: kind }, [[0, "Desk"], [1, who], ...again ? [[2, "Desk"], [1, who]] as const : [], [3, "Desk"]]);
    });
  };
  const said = (traces: Trace[]) => { const { table, running } = wholly(logCasesSlices(traces, names)); return wholly(handsNextSlices(table, running, new Set(["desk"]))).map((found) => plainText(handsNextSentence(found, people, names))); };
  it("says whose repairs fail again", () => {
    const lines = said(repairs((who) => who === "Marek" ? 0.3 : 0.06, (_, any) => any < 0.5 ? "Lift" : "Crane"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^After “Repaired” “Failed again” comes next more often where it is done by Marek \((2[6-9]|3[0-4])% of the times\) than by the others \([4-8]%\)\.$/);
  });
  it("says nothing of who gets the harder ones, nor of chance", () => {
    expect(said(repairs((_, kind) => kind === "Crane" ? 0.35 : 0.05, (who, any) => any < (who === "Marek" ? 0.8 : 0.1) ? "Crane" : "Lift"))).toEqual([]);
    expect(said(repairs(() => 0.12, (_, any) => any < 0.5 ? "Lift" : "Crane"))).toEqual([]);
  });
});

describe("what comes of the cases by their columns", () => {
  const names = ["Applied", "Interview", "Hired", "Rejected"];
  const applications = (hired: (source: string) => number, more: (index: number, source: string, got: boolean) => Record<string, string> = () => ({})) => {
    const any = chance();
    return rows(3000, (index) => {
      const source = index % 10 === 0 ? "Referral" : index % 3 ? "Web" : "Agency", got = any() < hired(source);
      return caseOf(index, { Source: source, Office: ["Oslo", "Bergen", "Tromsø"][index % 7 % 3], ...more(index, source, got) }, [[0, "Desk"], [1, "Desk"], [got ? 2 : 3, "Desk"]]);
    });
  };
  const found = (traces: Trace[]) => wholly(outcomeStandOutSlices(traces, wholly(logCasesSlices(traces, names)), attributeBreakdowns(traces)));
  const referred = (source: string) => source === "Referral" ? 0.4 : 0.08;
  it("names the value once, by what it does more often", () => {
    const [first, ...rest] = found(applications(referred));
    expect(rest).toEqual([]);
    expect(first).toMatchObject({ label: "Source “Referral”", step: 2, cases: 300, others: 2700 });
    expect(Number.parseInt(outcomeShares(first)[0])).toBeGreaterThan(30);
    expect(Number.parseInt(outcomeShares(first)[1])).toBeLessThan(12);
    expect([...outcomeStandOutTable([first], names).rows][0].slice(0, 3)).toEqual(["Source “Referral”", "Hired", 300]);
  });
  it("leaves out what says the outcome itself, what stands in for a value told, and chance", () => {
    const labels = (traces: Trace[]) => found(traces).map((item) => item.label);
    expect(labels(applications(referred, (_, __, got) => ({ Outcome: got ? "Yes" : "No", Contract: got ? "Signed" : "Not needed" })))).toEqual(["Source “Referral”"]);
    // Kim has most of those referred, and as many of the others hired as anyone.
    expect(labels(applications(referred, (index, source) => ({ Recruiter: source === "Referral" && index % 100 || index % 11 === 0 ? "Kim" : index % 2 ? "Lee" : "Sam" })))).toEqual(["Source “Referral”"]);
    expect(labels(applications(() => 0.12))).toEqual([]);
  });
  it("names the other column whose value the same cases have", () => {
    expect(found(applications(referred, (_, source) => ({ Bonus: source === "Referral" ? "Due" : source === "Web" ? "None due" : "Agency fee" })))).toMatchObject([{ also: [expect.stringMatching(/“(Referral|Due)”$/)] }]);
  });
  it("is told in the report", () => {
    const traces = applications(referred), data = { dataset: "applications.csv", trace_count: traces.length, event_count: 9000, activities: names.map((name, at) => ({ name, count: at < 2 ? 3000 : 500, start_count: at ? 0 : 3000, end_count: at < 2 ? 0 : 500, rework_cases: 0 })), edges: [],
      variants: [{ activities: [0, 1, 3], count: 2600 }, { activities: [0, 1, 2], count: 400 }], resources: { resources: [] }, traces } as unknown as MineraExport;
    const sections = reportSections(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null }))), text = (id: string) => JSON.stringify(sections.find((section) => section.id === id)?.blocks);
    expect(text("differences")).toContain("Cases go notably more or less often through some steps with (those still running are not counted):");
    expect(text("differences")).toMatch(/of the 300 cases go through “Hired”/);
    expect(text("summary")).toMatch(/of the cases with .*Source “Referral”.* go through “Hired”/);
  });
});

describe("the pages", () => {
  const traces = rows(4, (index) => caseOf(index, { Kind: "Lift" }, [[0, "Desk"], [1, "Ewa"]]));
  const data = { dataset: "orders.csv", trace_count: 4, event_count: 8, traces, activities: [{ name: "Reported", count: 4 }, { name: "Repaired", count: 4 }] } as unknown as MineraExport;
  it("fold the log's downloads, open on a wide screen", () => {
    expect(renderToStaticMarkup(createElement(EventLogView, { data }))).toMatch(/<details class="log-downloads" open=""><summary>Download the log/);
  });
  it("say among the rules where a time is promised", () => {
    expect(renderToStaticMarkup(createElement(RulesView, { data, fileBase: "orders" }))).toContain('<a href="#/view/timing">set one on Timing</a>');
  });
});
