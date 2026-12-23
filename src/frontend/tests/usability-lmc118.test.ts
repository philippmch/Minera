// Round LM-C118: what long waits lead to, steps that are an end as well, what comes of cases that stopped, and
// person and case columns in French, Spanish, Italian and Dutch exports.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readAnalysisSetup } from "../src/analysis-file";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { STOPPED, withSpanTarget } from "../src/case-target";
import { CaseEndNotes } from "../src/components/OpenCasesNote";
import { LateOutcomes } from "../src/components/LateOutcomes";
import { guessCsvRoles } from "../src/csv-column-guess";
import { carryEndMarks, endMarksOf, followEndMarks, markEnd, resetEndMarks, setEndMarks, showEndMarksOf, unmarkEnd } from "../src/end-marks";
import { lateOutcomeSentence, lateOutcomeSlices, lateOutcomeTable, roundTimes } from "../src/late-outcomes";
import { UTC_CLOCK } from "../src/log-clock";
import { casePeriodSlices, plainText } from "../src/log-parts";
import { caseEndings } from "../src/open-cases";
import { furtherValues, outcomeShares, outcomeStandOutSlices, outcomeSteps } from "../src/outcomes";
import { logCasesSlices } from "../src/over-time";
import { reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { firstTwin } from "../src/step-twins";
import { calendarSeconds } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

const DAY = 86_400_000;
const rows = <T,>(count: number, row: (index: number) => T): T[] => Array.from({ length: count }, (_, index) => row(index));
/** 0 to 1, the same every run. */
const chance = (seed = 7) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
  return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
};
/** A case with its steps at so many days after its start; one starts every two hours. */
const caseOf = (index: number, attributes: Record<string, string>, steps: readonly (readonly [number, number])[]): Trace => ({
  case_id: `R${index}`, attributes,
  events: steps.map(([activity, after]) => ({ activity, resource: "Desk", timestamp: new Date(Date.UTC(2025, 0, 1) + index * 2 * 3_600_000 + after * DAY).toISOString(), attributes: {} })),
}) as unknown as Trace;
const cases = (traces: Trace[], names: readonly string[]) => wholly(logCasesSlices(traces, names));
const reportOf = (traces: Trace[], names: readonly string[]) => {
  const uses = (step: number) => traces.reduce((sum, trace) => sum + trace.events.filter(({ activity }) => activity === step).length, 0);
  const data = { dataset: "returns.csv", trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0),
    activities: names.map((name, at) => ({ name, count: uses(at), start_count: at ? 0 : traces.length, end_count: 0, rework_cases: 0 })), edges: [], variants: [{ activities: [0, 1], count: traces.length }], resources: { resources: [] }, traces } as unknown as MineraExport;
  const sections = reportSections(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null })));
  return (id: string) => JSON.stringify(sections.find((section) => section.id === id)?.blocks);
};

describe("what long waits lead to", () => {
  const names = ["Requested", "Received", "Refunded", "Complaint", "Answered"];
  /** Parcels that take 1 to 15 days; `complains` by how long, and by the size of the parcel. */
  const parcels = (complains: (days: number, large: boolean) => number, days: (any: number, large: boolean) => number = (any) => 1 + 14 * any) => {
    const any = chance();
    return rows(3000, (index) => {
      const large = any() < 0.3, took = days(any(), large), complaint = any() < complains(took, large);
      return caseOf(index, { Size: large ? "Large" : "Small", Depot: ["Lyon", "Lille"][index % 2] }, [[0, 0], [1, took], ...complaint ? [[3, took + 1], [4, took + 2]] as const : [], [2, took + 3]]);
    });
  };
  const found = (traces: Trace[]) => {
    const log = cases(traces, names);
    return wholly(lateOutcomeSlices(log, wholly(casePeriodSlices(log.table, UTC_CLOCK, calendarSeconds)), calendarSeconds));
  };
  const late = (days: number) => days > 10 ? 0.3 : 0.06;
  it("says after how long the cases go on otherwise, in round time and once", () => {
    const [first, ...rest] = found(parcels(late));
    expect(rest).toEqual([]);
    expect(first).toMatchObject({ to: 1, cut: { words: "10 days", amount: "10", unit: "days" } });
    // “Complaint” and “Answered” come with each other: said together.
    expect(plainText(lateOutcomeSentence(first, names))).toMatch(/^When “Received” comes more than 10 days after .*, (2[6-9]|3[0-4])% of the cases go on to “Complaint”.*, otherwise [4-8]%\.$/);
    expect(lateOutcomeTable([first], names).rows).toHaveLength(1);
  });
  it("says nothing of large parcels that take longer and are complained about more, nor of chance", () => {
    expect(found(parcels((_, large) => large ? 0.4 : 0.05, (any, large) => large ? 8 + 8 * any : 1 + 10 * any))).toEqual([]);
    expect(found(parcels(() => 0.12))).toEqual([]);
  });
  it("counts days as long as the working day where working hours are counted", () => {
    expect(roundTimes(8).find(({ words }) => /day/.test(words))!.seconds % (8 * 3600)).toBe(0);
  });
  it("offers the cases and the time as a target, and is in the report", () => {
    const traces = parcels(late), items = found(traces);
    const markup = renderToStaticMarkup(createElement(LateOutcomes, { items, names, ids: traces.map((trace) => trace.case_id), first: names[0], onFilterCases: () => {}, onTarget: () => () => {} }));
    expect(markup).toContain("What long waits lead to");
    expect(markup).toContain(`Keep only those ${items[0].ids.length.toLocaleString("en-US")}`);
    expect(markup).toContain("Make 10 days a target");
    expect(withSpanTarget([], "Requested", "Received", { amount: "10", unit: "days" })).toEqual([{ amount: "10", unit: "days", span: ["Requested", "Received"] }]);
    const text = reportOf(traces, names);
    expect(text("summary")).toContain("more than 10 days after the start");
    expect(text("differences")).toContain("more than 10 days after the start");
  });
});

describe("what comes of the cases", () => {
  const names = ["Requested", "Refused", "Told", "Refunded", "Restocked"];
  const returns = (refused: (channel: string) => number) => {
    const any = chance(3);
    return rows(3000, (index) => {
      const channel = ["Marketplace", "Partner", "Shop", "Web", "Phone"][index % 5], no = any() < refused(channel), after = 2 + 3 * any();
      return caseOf(index, { Channel: channel }, [[0, 0], ...no ? [[1, after], [2, after + 1]] as const : [[3, after]] as const, ...any() < 0.6 ? [[4, after + 2]] as const : []]);
    });
  };
  const found = (traces: Trace[]) => wholly(outcomeStandOutSlices(traces, cases(traces, names), attributeBreakdowns(traces)));
  it("counts those that stopped, names the steps that go together, and the further values on one line", () => {
    const traces = returns((channel) => channel === "Marketplace" ? 0.45 : channel === "Partner" ? 0.35 : 0.05), { running } = cases(traces, names);
    expect(running.filter((state) => state === STOPPED).length).toBeGreaterThan(500);
    const [first, ...rest] = found(traces);
    expect(rest.filter(({ label }) => /Marketplace|Partner/.test(label))).toEqual([]);
    expect(first.label).toBe("Channel “Marketplace”");
    expect(first.cases).toBeGreaterThan(590);
    expect(outcomeSteps(first, names)).toBe("“Refused” and “Told”");
    expect(Number.parseInt(outcomeShares(first)[0])).toBeGreaterThan(38);
    expect(furtherValues(first)).toMatch(/^; also with “Partner” \(3\d%\)$/);
  });
  it("finds the first step the same cases go through", () => {
    const { table } = cases(returns(() => 0.3), names);
    expect(firstTwin(table, 2)).toBe(1);
    expect(firstTwin(table, 4)).toBeUndefined();
  });
});

describe("a step that is an end as well", () => {
  const names = ["Requested", "Received", "Refunded", "Restocked"];
  /** Of ten returns six are restocked after the refund, three end with it, and one is never received. */
  const traces = rows(1000, (index) => caseOf(index, {}, [[0, 0], ...index % 10 === 0 ? [] : [[1, 3], [2, 5], ...index % 10 < 7 ? [[3, 6]] as const : []] as const]));
  const stopped = () => caseEndings(traces, names).stopped;
  beforeEach(() => {
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); }, removeItem: (key: string) => { stored.delete(key); } });
    resetEndMarks(); showEndMarksOf("returns.csv");
  });
  afterEach(() => { vi.unstubAllGlobals(); resetEndMarks(); });
  it("counts the cases that end there as finished, until it is taken back", () => {
    const before = stopped()!, states = cases(traces, names).running.filter((state) => state === STOPPED).length;
    expect(before.steps[0]).toMatchObject({ name: "Refunded" });
    markEnd("Refunded");
    const after = stopped()!;
    expect(after.steps.map(({ name }) => name)).toEqual(["Requested"]);
    expect(after.usual).toEqual(["Restocked", "Refunded"]);
    expect(after.finished).toBeGreaterThan(before.finished + 250);
    expect(cases(traces, names).running.filter((state) => state === STOPPED).length).toBeLessThan(states - 250);
    unmarkEnd("Refunded");
    expect(stopped()).toEqual(before);
  });
  it("is kept for its log only, and goes along with a new name, the next export and a saved analysis", () => {
    markEnd("Refunded");
    resetEndMarks();
    expect(endMarksOf("returns.csv")).toEqual(["Refunded"]);
    showEndMarksOf("other.csv");
    expect(stopped()!.steps[0].name).toBe("Refunded");
    carryEndMarks("returns.csv", "returns-2.csv");
    expect(endMarksOf("returns-2.csv")).toEqual(["Refunded"]);
    expect(followEndMarks(["Refunded", "Closed"], (name) => name === "Refunded" ? ["Paid back"] : [name])).toEqual(["Paid back", "Closed"]);
    setEndMarks("returns-2.csv", []);
    expect(endMarksOf("returns-2.csv")).toEqual([]);
    expect(readAnalysisSetup(JSON.stringify({ minera: "analysis", version: 1, log: "returns.csv", ends: ["Refunded", 3] }))).toMatchObject({ ends: ["Refunded"] });
  });
  it("is offered where cases stop, and said with the way back", () => {
    const notes = () => renderToStaticMarkup(createElement(CaseEndNotes, { endings: caseEndings(traces, names), timeText: String, onFilter: () => {} }));
    expect(notes()).toContain("“Refunded” is an end too</button>");
    expect(notes()).not.toContain("count as finished, as you said");
    markEnd("Refunded");
    expect(notes()).not.toContain("“Refunded” is an end too</button>");
    expect(notes()).toContain("count as finished, as you said");
    expect(notes()).toContain("(take back)");
  });
  it("is said in the report", () => {
    expect(reportOf(traces, names)("summary")).not.toContain("counted as finished");
    markEnd("Refunded");
    expect(reportOf(traces, names)("summary")).toContain("Cases that end with “Refunded” are counted as finished");
  });
});

describe("whose column is whose", () => {
  const times = (index: number) => `2025-09-${String(1 + index % 28).padStart(2, "0")} 08:${String(index % 60).padStart(2, "0")}:00`;
  const guess = (id: string, step: string, person: string, steps = ["Demande", "Colis reçu", "Remboursement"], people = ["Nathalie Robin", "Karim Haddad", "Client", "Système"]) => {
    const table = rows(60, (index) => [people[index % people.length], `5500${Math.floor(index / 3)}`, steps[index % 3], times(index)]);
    return guessCsvRoles([person, id, step, "Date"], table);
  };
  it.each([
    ["N° retour", "Étape", "Opérateur"], ["Numéro de dossier", "Action", "Chargé de dossier"], ["Commande", "Statut", "Préparateur"], ["Expediente", "Estado", "Tramitador"], ["Pratica", "Fase", "Addetto"],
  ])("%s, %s, %s", (id, step, person) => {
    expect(guess(id, step, person)).toMatchObject({ caseColumn: id, activityColumn: step, resourceColumn: person });
  });
  it("a nurse's number is who did it, a monitored service is not", () => {
    const care = rows(60, (index) => [`7700${Math.floor(index / 3)}`, ["Triage", "Vital Signs", "Discharge"][index % 3], times(index), String(880 + index % 7)]);
    expect(guessCsvRoles(["ENCNTR_ID", "EVENT_CD_DISP", "EVENT_END_DT_TM", "ACTION_PERSONNEL_ID"], care)).toMatchObject({ caseColumn: "ENCNTR_ID", resourceColumn: "ACTION_PERSONNEL_ID" });
    const checks = rows(60, (index) => [`host${Math.floor(index / 3)}`, ["CPU load", "Memory", "Disk /var"][index % 3], times(index), ["OK", "WARN", "CRIT"][index % 3]]);
    expect(guessCsvRoles(["host_name", "service_description", "time", "state"], checks).resourceColumn).not.toBe("service_description");
  });
});
