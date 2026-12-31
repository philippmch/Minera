// Round LM-C343: what the time goes on beside each value in "Cases by attribute", kinds of faults as a cause, and filtered files that say what they are a part of.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { durationStandOutTable, type DurationStandOut, type WaitStandOut } from "../src/attribute-breakdown";
import { saysOutcome } from "../src/case-columns";
import { FilteredFileNotice } from "../src/components/FilteredFileNotice";
import { withoutOwnFilters } from "../src/carry-filters";
import { guessCsvRoles } from "../src/csv-column-guess";
import { extraTimeBeside, extraTimeKey, stepBehind, waitBehind, type ExtraTimes } from "../src/extra-time";
import { filteredFile, filteredFileOf, keepFilteredFile, sameDownload } from "../src/filtered-files";
import { holdsKinds, type KindEvidence } from "../src/kind-names";
import { plainText } from "../src/log-parts";
import { keepOpenedDownload } from "../src/log-setups";
import type { StepDurationStandOut } from "../src/path-reasons";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { LogShown } from "../src/workbook-cover";
import type { MineraExport, Trace } from "../src/types";

const HOUR = 3_600_000, START = Date.UTC(2025, 0, 6, 8), iso = (time: number) => new Date(time).toISOString();
/** Numbers from 0 to 1 that look drawn, the same each time. */
const draws = (seed: number) => () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };

describe("round LM-C343: what the time of the cases with a value goes on", () => {
  const names = ["Filed", "Heard", "Judged", "Put off"], hours = (seconds: number) => `${Math.round(seconds / 3600)} h`;
  const shaw = { key: "Judge", level: "case", value: "Shaw", label: "Judge “Shaw”", step: null, cases: 100, others: 200, median: 90 * 3600, othersMedian: 60 * 3600, row: { value: "Shaw", label: "Shaw" } } as unknown as DurationStandOut;
  const wait = { label: "Judge “Shaw”", step: 2, neighbour: 1, direction: "before", cases: 90, median: 40 * 3600, othersMedian: 15 * 3600 } as unknown as WaitStandOut;
  const work = { step: 1, reason: { kind: "value", short: "Judge “Shaw”", times: 90, median: 40 * 3600, othersMedian: 15 * 3600 } } as unknown as StepDurationStandOut;
  const times: ExtraTimes = new Map([[extraTimeKey(shaw), { kind: "through", steps: [{ step: 3, held: 50, othersHeld: 20 }], cases: 100, others: 200 }]]);
  it("is a wait of theirs where that is most of it", () => {
    expect(waitBehind(shaw, [wait])).toBe(wait);
    expect(extraTimeBeside(shaw, { times, waits: [wait] }, names, hours)).toBe("Most of that is the wait from “Heard” to “Judged”");
    for (const other of [{ ...wait, median: 30 * 3600 }, { ...wait, cases: 70 }, { ...wait, label: "Judge “Berg”" }, { ...wait, median: 0 }, { ...wait, within: {} }]) expect(waitBehind(shaw, [other as WaitStandOut])).toBeUndefined();
  });
  it("is a step's own work", () => {
    expect(stepBehind(shaw, [work])).toBe(work);
    expect(extraTimeBeside(shaw, { times, steps: [work] }, names, hours)).toBe("Most of that is “Heard” itself");
    expect(stepBehind(shaw, [{ ...work, when: {} } as StepDurationStandOut])).toBeUndefined();
  });
  it("is otherwise what was found of the steps, without a full stop", () => {
    expect(extraTimeBeside(shaw, { times }, names, hours)).toBe("Most of that is “Put off”: 50% of them go through it, 10% of the others");
    expect(extraTimeBeside({ ...shaw, value: "Berg" }, { times }, names, hours)).toBe("");
  });
  it("is not said where the line says where it is, or reads one step", () => {
    for (const item of [{ ...shaw, within: {} }, { ...shaw, step: 1 }]) expect(extraTimeBeside(item as DurationStandOut, { times, waits: [wait] }, names, hours)).toBe("");
  });
  it("stands in the workbook under Where", () => {
    const table = durationStandOutTable([shaw], () => "Most of that is “Put off”"), at = table.columns.findIndex(({ header }) => header === "Where");
    expect([...table.rows][0][at]).toBe("Most of that is “Put off”");
  });
});

describe("round LM-C343: what is wrong with a thing is what kind of case it is", () => {
  const steps = ["Reported", "Blocked", "Answered", "Decided", "Rework"];
  /** 600 complaints; four in ten about a wrong size are reworked, one in ten of the others. `known`: whether the kind stands on the first row. */
  const complaints = (key: string, values: readonly string[], known = true) => {
    const draw = draws(11);
    return Array.from({ length: 600 }, (_, id) => {
      const value = values[Math.floor(draw() * values.length)], again = draw() < (value === values[0] ? 0.42 : 0.1); let time = START + id * 5 * HOUR;
      return { case_id: `Q${id}`, attributes: {}, events: [0, 1, 2, ...(again ? [4] : []), 3].map((activity, at) => ({ activity, timestamp: iso(time += (10 + 10 * draw()) * HOUR), resource: null, attributes: known || at > 1 ? { [key]: value } : {} })) };
    }) as unknown as Trace[];
  };
  const lines = (traces: Trace[]) => {
    const ways = new Map<string, number>(); for (const trace of traces) { const way = trace.events.map(({ activity }) => activity).join(); ways.set(way, (ways.get(way) ?? 0) + 1); }
    const data = { dataset: "log.csv", trace_count: 600, event_count: 2500, edges: [], performance: { edges: [] }, resources: { resources: [] }, traces, activities: steps.map((name, step) => ({ name, count: 600, start_count: step ? 0 : 600, end_count: step === 3 ? 600 : 0, rework_cases: 0 })), variants: [...ways].map(([way, count]) => ({ count, activities: way.split(",").map(Number) })) } as unknown as MineraExport;
    return inShort(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null }))).shown.map(({ text }) => plainText(text));
  };
  it("told as whose cases need rework", () => {
    expect(lines(complaints("Fehlerart", ["Maßabweichung", "Kratzer", "Fehlmenge"])).find((line) => line.includes("Fehlerart"))).toMatch(/^4\d% of the cases with Fehlerart “Maßabweichung” go through “Rework”, \d+% of the others\.$/);
    expect(lines(complaints("Error Type", ["Timeout", "Parsing", "Login"])).some((line) => line.includes("Error Type “Timeout”"))).toBe(true);
  });
  it("not where it is only written down on the way, or nothing may be wrong", () => {
    expect(lines(complaints("Defect Code", ["D1", "D2", "D3"], false)).some((line) => line.includes("Defect Code"))).toBe(false);
    expect(lines(complaints("Scrap Reason", ["Burr", "None", "Void"])).some((line) => line.includes("Scrap Reason"))).toBe(false);
  });
  const told: KindEvidence = { howFar: false, newest: () => ({ count: 40, furthest: 0.17 }), widestStep: () => 0.3, fromStart: () => true };
  const column = (key: string, ...values: string[]) => ({ key, values: values.map((value) => ({ value, cases: 300 })) });
  it("by its name and by what the log shows of it", () => {
    expect(["Fehlerart", "defect_type", "ErrorCode", "Failure Cause", "Reject Reason", "Stop Type"].map((key) => holdsKinds(column(key, "A1", "B2"), told))).toEqual([true, true, true, true, true, true]);
    expect(["Cancellation Reason", "Outcome", "Closure Code"].map((key) => holdsKinds(column(key, "A1", "B2"), told))).toEqual([false, false, false]);
    expect(["none", "OK", "kein Fehler", "-", "0", "n/a", "no defect"].filter((value) => holdsKinds(column("Defect Type", "A1", value), told))).toEqual([]);
    expect(holdsKinds(column("Defect Type", "A1", "B2"), { ...told, fromStart: () => false })).toBe(false);
    expect(holdsKinds(column("Defect Type", "A1", "B2"), { ...told, widestStep: () => 0.9 })).toBe(false);
  });
  it("with as much luck as so few of the newest cases have", () => {
    expect(holdsKinds(column("Status", "Gold", "Silver"), told)).toBe(true);
    expect(holdsKinds(column("Status", "Gold", "Silver"), { ...told, newest: () => ({ count: 40, furthest: 0.25 }) })).toBe(false);
    expect(holdsKinds(column("Status", "Gold", "Silver"), { ...told, newest: () => ({ count: 400, furthest: 0.17 }) })).toBe(false);
  });
  it("a final destination and a decision body are no outcome", () => {
    expect(["Final Destination", "finalCustomer", "Decision Body"].map(saysOutcome)).toEqual([false, false, false]);
    expect(["Final Decision", "Decision", "Final Status", "Final Result"].map(saysOutcome)).toEqual([true, true, true, true]);
  });
});

describe("round LM-C343: a filtered file opened again", () => {
  beforeEach(() => { const kept = new Map<string, string>(); vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); }, removeItem: (key: string) => { kept.delete(key); } }); });
  const shown = (filters: string[], allCases: number | null = 480, cases = 165) => ({ data: { dataset: "docket.csv", trace_count: cases }, filters, allCases }) as unknown as LogShown;
  it("is known by its name and its cases, whatever it was saved as", () => {
    keepFilteredFile(filteredFile(shown(["only cases with Judge “Shaw”"]), "docket.csv"));
    keepFilteredFile(filteredFile(shown(["only cases with Judge “Berg”"], 480, 90), "docket.csv"));
    for (const name of ["docket - filtered.csv", "docket - filtered.xlsx", "docket - filtered (1).xes.gz"]) expect(filteredFileOf(name, 165)?.filters).toEqual(["only cases with Judge “Shaw”"]);
    expect(filteredFileOf("docket - filtered (1).csv", 90)?.filters).toEqual(["only cases with Judge “Berg”"]);
    expect([filteredFileOf("docket - filtered.csv", 164), filteredFileOf("docket.csv", 165)]).toEqual([null, null]);
  });
  it("is told on the page", () => {
    keepFilteredFile(filteredFile(shown(["only cases with Judge “Shaw”", "cases of 5 days or more"]), "docket.csv"));
    expect(renderToStaticMarkup(createElement(FilteredFileNotice, { name: "docket - filtered.csv", cases: 165 })).replace(/<[^>]+>/g, "")).toMatch(/^This file holds 165 of the 480 cases of docket\.csv: only cases with Judge “Shaw” · cases of 5.days or more\. Shares and times on every view are of these cases alone\.OK$/);
    expect(renderToStaticMarkup(createElement(FilteredFileNotice, { name: "docket.csv", cases: 480 }))).toBe("");
  });
  it("says so in another browser too where it is a workbook", () => {
    keepOpenedDownload(JSON.stringify({ part: { file: "docket - filtered", of: "docket.csv", filters: ["only cases with Judge “Shaw”"], cases: 165, allCases: 480 } }));
    expect(filteredFileOf("docket - filtered.xlsx", 165)?.of).toBe("docket.csv");
    keepOpenedDownload(JSON.stringify({ part: { file: "x - filtered", of: 3, filters: ["a"], cases: 1, allCases: 2 } }));
    expect(filteredFileOf("x - filtered.xlsx", 1)).toBeNull();
  });
  it("is nothing for a whole log, and names six filters at most", () => {
    expect([filteredFile(shown(["a step renamed"], null), "docket.csv"), filteredFile(null, "docket.csv"), filteredFile(shown([]), "docket.csv")]).toEqual([null, null, null]);
    expect(filteredFile(shown(["a", "b", "c", "d", "e", "f", "g", "h"]), "docket.csv")?.filters).toEqual(["a", "b", "c", "d", "e", "3 more filters"]);
  });
  it("is no other export of the process when it is there in two formats", () => {
    expect(sameDownload("docket - filtered.xlsx", "docket - filtered.csv")).toBe(true);
    expect([sameDownload("docket.xlsx", "docket.csv"), sameDownload("docket - filtered (1).csv", "docket - filtered.csv")]).toEqual([false, false]);
    expect(withoutOwnFilters("docket - filtered.xlsx", { from: "docket - filtered.csv", filters: {}, setup: { targets: [], compare: null } })).toBeNull();
    expect(withoutOwnFilters("docket_dec.csv", { from: "docket_nov.csv", filters: {}, setup: { targets: [], compare: null } })).not.toBeNull();
  });
});

describe("round LM-C343: who answers a message", () => {
  const people = ["Ana Ruiz", "Ana Berg", "Cem Berg", "Cem Ruiz"], states = ["Created", "Sent", "Delivered", "Answered"], names = ["Event ID", "Delivery Status", "Timestamp", "Recipient", "Device"];
  const rows = (who: readonly string[]) => Array.from({ length: 160 }, (_, at) => { const id = at >> 2, step = at % 4; return [String(4000 + id * 7), states[step], iso(START + id * 5 * HOUR + step * 60_000).slice(0, 19).replace("T", " "), step ? who[id % who.length] : "", step ? ["SMS", "Voice Call", "Mobile App"][id % 3] : ""]; });
  it("is the recipient and not the device", () => { expect(guessCsvRoles(names, rows(people))).toMatchObject({ caseColumn: "Event ID", activityColumn: "Delivery Status", resourceColumn: "Recipient" }); });
  it("is nobody where the recipients are no people, or no device is named", () => {
    expect(guessCsvRoles(names, rows(["ORDER-ALERTS-1", "ORDER-ALERTS-2"])).resourceColumn).toBeUndefined();
    expect(guessCsvRoles(names.map((name) => name === "Device" ? "Text" : name), rows(people)).resourceColumn).not.toBe("Recipient");
  });
});
