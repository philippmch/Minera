// Round OV: big logs of insurers, universities, shipping lines and others.
import { fileWithStepLinesTogether, sampledStepLines } from "../src/csv-step-lines";
import { EACH_DAY, PAUSES, pausesOffered } from "../src/csv-visits";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { attributeBreakdowns, attributeBreakdownSlices, columnsSent, halfOfColumnsSlices, joinedHalves } from "../src/attribute-breakdown";
import { WhatChanged } from "../src/components/WhatChanged";
import { guessCsvRoles } from "../src/csv-column-guess";
import { fileWithOldDates, oldDate, oldDateColumns, oldDatesText } from "../src/csv-old-dates";
import { askAhead, helpersAhead, helpersFor, useFindingHelpers, type HelpAnswered, type HelpAsked } from "../src/finding-help";
import { findingAnswers } from "../src/finding-jobs";
import { logChangeSlices } from "../src/log-changes";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { CompactCases } from "../src/mine-traces";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { inSlices, wholly } from "../src/slices";
import type { HelperThread } from "../src/table-work";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";
import { valueChangeSentence } from "../src/value-changes";
import { workingSchedule } from "../src/working-hours";

const DAY = 86_400_000;
/** Numbers from 0 to 1 in no order, the same each time. */
const dealer = (seed: number) => () => { seed += 0x6D2B79F5; let t = Math.imul(seed ^ seed >>> 15, seed | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };

describe("terms, quarters and weeks (round OV)", () => {
  it("are read as their first day", () => {
    const read = (value: string) => oldDate(value, "term");
    expect(["Fall 2024", "Spring '25", "2024 Winter", "Summer II 2024", "Autumn Term 2023", "2024FA", "FA2024"].map(read)).toEqual(["2024-09-01", "2025-03-01", "2024-01-01", "2024-07-01", "2023-09-01", "2024-09-01", "2024-09-01"]);
    expect(["WS 2024/25", "WiSe 24/25", "SS 2025", "Sommersemester 2025", "HS24"].map(read)).toEqual(["2024-10-01", "2024-10-01", "2025-04-01", "2025-04-01", "2024-09-01"]);
    expect(["Q3 2024", "2024-Q1", "2024-W35", "KW 1/2026", "2020-W53"].map(read)).toEqual(["2024-07-01", "2024-01-01", "2024-08-26", "2025-12-29", "2020-12-28"]);
    for (const other of ["Fallout 2024", "Q5 2024", "Room 12", "2024", "constructor 2024", "2024-W54", "Spring"]) expect(read(other)).toBe(other);
  });
  const names = ["Student ID", "Admit Term", "Term", "Course", "Grade"], terms = ["Fall 2022", "Spring 2023", "Fall 2023", "Spring 2024"];
  const rows = Array.from({ length: 240 }, (_, at) => { const student = Math.floor(at / 8), term = Math.floor(at % 8 / 2); return [`S${1000 + student}`, terms[student % 2], terms[term], ["MATH 101", "ENGL 110", "STAT 201", "PHYS 151", "ECON 201", "BIOL 210", "CAPS 499", "SEMR 490"][at % 8], "ABC"[at % 3]]; });
  it("say when each course was taken, not when the student came", async () => {
    expect(oldDateColumns(names, rows)).toEqual([{ at: 2, kind: "term" }]);
    const file = new File([[names, ...rows].map((row) => row.join(",")).join("\n") + "\n"], "enrolments.csv"), written = await fileWithOldDates(file, await file.text(), false);
    expect((await written!.text()).split("\n")[1]).toBe("S1000,Fall 2022,2022-09-01,MATH 101,A");
    expect(oldDatesText(written)).toBe("“Term” holds terms, quarters or weeks, each read as its first day: “Fall 2022” is read as 2022-09-01.");
    expect(guessCsvRoles(names, rows.map(([student, admit, term, ...rest]) => [student, admit, oldDate(term, "term"), ...rest]))).toMatchObject({ caseColumn: "Student ID", activityColumn: "Course", timestampColumn: "Term" });
  });
  it("stay as they are where a column has the day", () => {
    expect(oldDateColumns([...names, "Enrolled on"], rows.map((row, at) => [...row, `2024-03-${String(1 + at % 28).padStart(2, "0")}`]))).toEqual([]);
  });
});

describe("SAP's goods movements (round OV)", () => {
  it("have the movement as the step, not the transaction it was booked in", () => {
    const names = ["MBLNR", "BWART", "MATNR", "EBELN", "BUDAT", "USNAM", "TCODE"], moves = [["101", "MIGO"], ["321", "QA11"], ["261", "MB1A"], ["261", "MB1A"]];
    const rows = Array.from({ length: 200 }, (_, at) => [String(5000000000 + at), moves[at % 4][0], String(18000 + Math.floor(at / 4) % 9), String(4500000000 + Math.floor(at / 4)), `2024-02-${String(1 + at % 4 + Math.floor(at / 4) % 20).padStart(2, "0")}`, ["MEIER", "SCHULZ"][at % 2], moves[at % 4][1]]);
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "EBELN", activityColumn: "BWART" });
  });
});

describe("a wait that is longer since a day long after the cases began (round OV)", () => {
  const NAMES = ["Issued", "Invoice", "Claim reported", "Claim settled"], START = Date.UTC(2021, 6, 1), SINCE = Date.UTC(2024, 6, 1);
  /** Policies taken out over two and a half years, each with a claim now and then for years: settled in three weeks, in six since July 2024. */
  const policies = (changes: boolean, seed = 5): Trace[] => {
    const next = dealer(seed);
    return Array.from({ length: 3000 }, (_, index) => {
      let time = START + Math.floor(next() * 900) * DAY;
      const events: unknown[] = [], add = (activity: number) => events.push({ activity, timestamp: new Date(time).toISOString() });
      add(0);
      for (let year = 0; year < 3; year++) {
        time += 360 * DAY; add(1);
        if (next() < 0.4) { time += Math.floor(5 + next() * 50) * DAY; add(2); time += Math.round((16 + next() * 12) * (changes && time >= SINCE ? 2 : 1)) * DAY; add(3); }
      }
      return { case_id: `P${index}`, attributes: { Line: "ABC"[index % 3] }, events } as unknown as Trace;
    });
  };
  const read = (traces: Trace[]) => {
    const cases = wholly(logCasesSlices(traces, NAMES)), periods = wholly(periodOverviewSlices(cases, UTC_CLOCK, calendarSeconds));
    return { cases, periods: periods!, changes: wholly(logChangeSlices(traces, cases, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], null, periods)) };
  };
  const planted = read(policies(true)), change = planted.changes.times.find(({ value }) => value.kind === "time" && value.from === 2 && value.to === 3);
  it("is told since that day", () => {
    expect(plainText(valueChangeSentence(change!, NAMES, longDuration))).toMatch(/^Since (?:Jul|Q3) 2024 cases typically spend 4[2-6] days between “Claim reported” and “Claim settled”, 2[12] days before\./);
    expect(change!.periods[change!.at - 1].median).toBeLessThan(24 * 86_400);
    expect(change!.periods[change!.at].median).toBeGreaterThan(38 * 86_400);
  });
  it("offers no comparison by when cases started", () => {
    const html = renderToStaticMarkup(createElement(WhatChanged, { periods: null, changes: { ...planted.changes, parts: [], steps: [], ends: [], order: [], onward: [], kinds: [], times: [change!] }, names: NAMES, ids: planted.cases.table.ids, duration: longDuration, busy: false, onCompareSince: () => {} } as never));
    expect(html).toContain("Claim settled");
    expect(html).not.toContain("Compare with before");
  });
  it("is not told where nothing changed", () => {
    expect(read(policies(false)).changes.times).toEqual([]);
  });
});

describe("Round OV: the violations of an inspection are read as one step", () => {
  const names = ["CAMIS", "INSPECTION DATE", "ACTION", "VIOLATION CODE", "SCORE"];
  const rows = Array.from({ length: 30 }, (_, at) => [`4${at >> 2}`, `0${1 + (at >> 1) % 2}/12/2024`, "Violations were cited", ["04L", "06D"][at % 2], "12"]);
  it("knows them by the column that tells them apart, on days without a time", () => {
    expect(sampledStepLines(names, rows, ["CAMIS", "ACTION", "INSPECTION DATE"])).toMatchObject({ item: "VIOLATION CODE", sure: true });
    // Two treatments on one day are two steps.
    expect(sampledStepLines(["patient", "day", "treatment", "ward"], rows, ["patient", "treatment", "day"])?.sure).toBe(false);
  });
  it("puts them together", async () => {
    const file = new File([[names, ...rows].map((row) => row.join(",")).join("\n")], "inspections.csv");
    const text = await (await fileWithStepLinesTogether(file, ",", { caseColumn: "CAMIS", activityColumn: "ACTION", timestampColumn: "INSPECTION DATE" }, file)).text();
    expect(text.trim().split("\n")).toHaveLength(16);
    expect(text.split("\n")[1]).toBe('40,01/12/2024,Violations were cited,"04L, 06D",12,2');
  });
});

describe("Round OV: the list of pauses names each number of cases once", () => {
  it("leaves out pauses that make no other cases, and keeps the chosen one", () => {
    const cases = new Map<number, number>([...PAUSES.map((pause): [number, number] => [pause, pause < 1440 ? 95 : pause < 7 * 1440 ? 90 : pause < 90 * 1440 ? 40 : 10]), [EACH_DAY, 95]]);
    expect(pausesOffered(cases, 10)).toEqual([1440, 7 * 1440]);
    expect(pausesOffered(cases, 10, 30)).toEqual([30, 1440, 7 * 1440]);
    expect(pausesOffered(null, undefined)).toEqual([...PAUSES]);
  });
});

const STEPS = ["Reported", "Checked", "Sent", "Closed"], KEYS = ["code", "name", "lat", "lng", "due", "step no", "team", "tags", "remark", "priority", "minutes taken", "policy", "gross"];
/** Cases as the server sends them: coordinates, days, codes with their words, numbers of steps, lists, remarks and amounts. */
function placesLog(count: number, seed: number, owners: boolean): string[] {
  const next = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647, below = (size: number) => Math.floor(next() * size);
  return Array.from({ length: count }, (_, index) => {
    const start = Date.UTC(2025, 0, 6) + index * 1_200_000, code = below(6), steps = [0, 1, ...(next() < 0.4 ? [2] : []), ...(next() < 0.2 ? [1] : []), 3], hours = 2 + below(40) + 30 * Number(code === 2), who = `Person ${below(7)}`, lat = 41 + below(9_000) / 10_000;
    const own = [`${103 + code}`, `Desk ${"ABCDEF"[code]}`, `${lat}`, `${-87 - below(9_000) / 10_000}`, `2025-0${1 + below(9)}-${10 + below(18)}`];
    return JSON.stringify({ case_id: `C${index}`, attributes: { Region: `Region ${below(3)}`, Value: `${10 + below(4_000)}` }, events: steps.map((step, at) => [step, new Date(start + at * hours * 3_600_000).toISOString(), owners ? who : `Person ${below(7)}`, null, 0,
      ...own, `${at + 1}`, `Team ${step}`, next() < 0.5 ? "vip" : "vip, urgent", next() < 0.7 ? null : `Remark ${below(1e6)}`, `${1 + below(3)}`, `${(steps.length - 1) * hours * 60}`, `P-${index}`, `${100 + below(90_000) / 100}`]) });
  });
}
const readPlaces = (lines: readonly string[], lean: boolean, numbered = true): Trace[] => {
  const events = lines.reduce((sum, line) => sum + (JSON.parse(line) as Trace).events.length, 0), reader = new CompactCases(STEPS.length, numbered ? { events, cases: lines.length } : undefined, lean);
  reader.add(`{"family":"ANALYSIS_TRACES","source_id":"7","run_id":"0123456789abcdef","trace_count":${lines.length},"event_count":${events},"shape":"compact","traces":[\n${[JSON.stringify({ columns: [KEYS] }), ...lines].join(",\n")}\n]}`);
  expect(reader.end()).toBe(true);
  reader.keep();
  return reader.traces!;
};

describe("Round OV: a big log's columns are counted by two helper threads at once", () => {
  afterEach(() => useFindingHelpers(null, { cores: 1 }));
  const whole = (traces: readonly Trace[], options = {}) => wholly(attributeBreakdownSlices(traces, options));

  it.each([["cases as numbers", true, true, false], ["cases as objects", false, true, false], ["each case one person's", true, true, true], ["columns read by their names", false, false, false]])("gives what one counts: %s", (_, lean, numbered, owners) => {
    for (const [size, seed] of [[3, 7], [90, 11], [1_500, 23]]) {
      const lines = placesLog(size, seed, owners), read = () => readPlaces(lines, lean, numbered), schedule = workingSchedule({ on: true, text: "Mon-Fri 08:00-17:00" }, UTC_CLOCK)!;
      for (const options of [{}, { amounts: Float64Array.from(lines, (_line, at) => at % 7 ? at : NaN) }, { measure: schedule.measure }]) {
        const halves = ([0, 1] as const).map((half) => structuredClone(wholly(halfOfColumnsSlices(read(), options, half)))), own = read();
        const joined = columnsSent(own, wholly(joinedHalves(own, halves)));
        expect(joined.length).toBeGreaterThan(10);
        expect(joined).toEqual(whole(read(), options));
      }
    }
  });

  it("asks each of two helpers for a half, and hands both the whole", async () => {
    const lines = placesLog(900, 5, false), traces = readPlaces(lines, true), asked: string[][] = [];
    const start = (): HelperThread => {
      const own: string[] = [];
      asked.push(own);
      const thread: HelperThread = { onmessage: null, onerror: null, onmessageerror: null, terminate() { own.push("over"); }, postMessage(message) { const copy = structuredClone(message) as HelpAsked; if ("ask" in copy) own.push(copy.job); else if ("columns" in copy) own.push("given"); answers(copy); } };
      const answers = findingAnswers((answer: HelpAnswered) => { setTimeout(() => thread.onmessage?.({ data: structuredClone(answer) } as MessageEvent)); }, async () => readPlaces(lines, true));
      return thread;
    };
    useFindingHelpers(start, { cores: 4, fewestEvents: 1 });
    const log = { source_id: "1", run_id: "r", trace_count: 900, event_count: 400_000, names: STEPS }, ahead = helpersAhead(log, new AbortController().signal)!;
    ahead.give(null);
    helpersFor(traces, log, UTC_CLOCK, new AbortController().signal);
    expect(askAhead({ traces, activities: STEPS })).toBe(true);
    const counted = await inSlices(attributeBreakdownSlices(traces, { amounts: undefined }));
    expect(counted).toEqual(whole(readPlaces(lines, true)).map((entry) => expect.objectContaining({ key: entry.key, distinct: entry.distinct, cases: entry.cases })));
    await vi.waitFor(() => expect(asked.flat()).toContain("changes"), 10_000);
    expect(asked.map((own) => own[0]).sort()).toEqual(["columns1", "columns2"]);
    expect(asked.flat()).not.toContain("columns");
    expect(asked.flat().filter((job) => job === "given").length).toBeGreaterThan(0);
  });
});
