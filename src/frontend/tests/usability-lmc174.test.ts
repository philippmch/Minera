// Round LM-C174: work on a case is not waiting for whoever does it, durations in words in every table, no reason that only says who came that far.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DurationValue } from "../src/components/DurationValue";
import { endGrouping, type Grouping } from "../src/case-groups";
import { endBoardSentences, endBoardSlices } from "../src/how-they-end";
import { UTC_CLOCK } from "../src/log-clock";
import { waitBound } from "../src/map-details";
import { logCasesSlices, targetsOfLogSlices } from "../src/over-time";
import { longestHeld } from "../src/report";
import { longestWaitedSentence, resourceWaitSlices, workedSentence } from "../src/resource-waits";
import { resourceWork } from "../src/resource-work";
import { wholly } from "../src/slices";
import { resourceTable } from "../src/stat-tables";
import { systemWorkSlices, waitSentence } from "../src/system-work";
import { caseTargets } from "../src/case-target";
import { lateSentences, lateWhySlices } from "../src/target-late";
import { calendarSeconds, durationCell, longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, START = Date.UTC(2026, 4, 4, 6);
const words = (line: readonly (string | { b: string })[]) => line.map((run) => typeof run === "string" ? run : run.b).join("");
const iso = (time: number) => new Date(time).toISOString();
const chance = (at: number, seed: number) => { const value = Math.sin(at * 12.9898 + seed * 78.233) * 43758.5453; return value - Math.floor(value); };

describe("round LM-C174: work is not waiting", () => {
  const NAMES = ["Called", "Surgery", "Recovery", "Cleaned"], PEOPLE = ["Ward", "Dr Hale", "PACU", "Cleaning"];
  /** Each step: how long it waits after the one before, and how long it takes. The room next door is ready the moment the surgeon is done. */
  const operations = (starts = true): Trace[] => Array.from({ length: 80 }, (_, index) => {
    let at = START + index * 3 * HOUR;
    return { case_id: `OP-${index}`, attributes: {}, events: [[0, 5], [10, 60], [0, 90], [30, 15]].map(([wait, takes], activity) => {
      const start = at + wait * MINUTE; at = start + takes * MINUTE;
      return { activity, resource: PEOPLE[activity], timestamp: iso(at), attributes: starts ? { start_timestamp: iso(start) } : {} };
    }) } as unknown as Trace;
  });
  const cases = (traces: Trace[]) => wholly(logCasesSlices(traces, NAMES));
  const waitsOf = (traces: Trace[]) => wholly(resourceWaitSlices(cases(traces), calendarSeconds))!;

  it("tells the two apart where the log says when steps start", () => {
    const waits = waitsOf(operations()), of = (name: string) => waits.of.get(name.toLowerCase())!;
    expect(waits.total).toBe(80 * 210 * 60);
    expect(waits.worked).toBe(80 * 170 * 60);
    expect([...waits.of.values()].reduce((sum, { sum: own, work }) => sum + own + (work?.sum ?? 0), 0) + waits.nobody).toBeCloseTo(waits.total, 3);
    expect(of("PACU")).toMatchObject({ sum: 0, work: { times: 80, typical: 5400 } });
    expect(of("Cleaning")).toMatchObject({ typical: 1800, work: { typical: 900 } });
    // Nothing waits for the step a case starts with.
    expect(of("Ward")).toMatchObject({ times: 0, work: { typical: 300 } });
    expect(words(workedSentence(waits, PEOPLE, longDuration)!)).toBe("Of the time cases take, 81% is work on them and 19% waiting. The largest part of the work is that of PACU (43% of the time, typically 1.5 hours each time).");
    expect(words(longestWaitedSentence(waits, PEOPLE, NAMES, longDuration) ?? [])).not.toMatch(/PACU|Ward/);
  });
  it("and leaves all of it waiting where the log knows no starts", () => {
    const waits = waitsOf(operations(false));
    expect(waits.worked).toBe(0);
    expect(waits.of.get("pacu")).toMatchObject({ typical: 5400 });
    expect(waits.of.get("pacu")!.work).toBeUndefined();
    expect(workedSentence(waits, PEOPLE, longDuration)).toBeNull();
  });
  it("has two columns of its own in the workbook, and no wait of nothing", () => {
    const traces = operations(), data = { traces, activities: NAMES.map((name) => ({ name, count: 80 })), resources: { resources: PEOPLE.map((name) => ({ name, event_count: 80 })) } } as unknown as MineraExport;
    const table = (log: Trace[]) => resourceTable({ ...data, traces: log } as MineraExport, resourceWork(log, NAMES), waitsOf(log)), sheet = table(traces);
    const at = sheet.columns.findIndex(({ header }) => header === "Share of the cases' time waiting for them");
    expect(sheet.columns.slice(at, at + 4).map(({ header }) => header)).toEqual(["Share of the cases' time waiting for them", "Typical wait for them (hours)", "Share of the cases' time they work on them", "Typical work each time (hours)"]);
    const pacu = [...sheet.rows].map((row) => [...row]).find(([name]) => name === "PACU")!;
    expect(pacu.slice(at, at + 2)).toEqual([null, null]);
    expect(pacu[at + 2]).toBeCloseTo(90 / 210);
    expect(pacu[at + 3]).toBeCloseTo(1.5);
    expect(table(operations(false)).columns.some(({ header }) => header.includes("work on them"))).toBe(false);
  });
  it("is said beside what cases wait for of people and systems", () => {
    const traces = operations(), work = wholly(systemWorkSlices(cases(traces), ["Cleaning"], false, UTC_CLOCK, calendarSeconds))!;
    expect(words(waitSentence(work, [])!)).toBe("Of the time cases take, 14% goes by waiting for systems, 5% for people; 81% is work on them.");
  });
});

describe("round LM-C174: what is no reason", () => {
  const NAMES = ["Applied", "Refused", "Documents requested", "Paid out", "Withdrawn"], [APPLIED, REFUSED, DOCUMENTS, PAID, WITHDRAWN] = NAMES.map((_, at) => at);
  const grade = (at: number) => chance(at, 5) < 0.5 ? 0 : 1;
  const grades: Grouping = { id: "case:Grade", label: "Grade", column: true, placesOf: (index, into) => into(grade(index)),
    groups: ["A", "B"].map((value, place) => ({ id: value, cases: 0, holds: (index) => grade(index) === place, name: { short: value, words: `cases with Grade “${value}”` } })) };
  /** Half the loans of grade B are refused at once; of all others some are asked for documents, which changes nothing. */
  const told = (refusedAfterDocuments: number) => {
    const table = wholly(logCasesSlices(Array.from({ length: 3000 }, (_, at) => {
      const refused = chance(at, 6) < (grade(at) ? 0.5 : 0.02), asked = refused ? chance(at, 7) < refusedAfterDocuments : chance(at, 7) < 0.4, end = refused ? REFUSED : chance(at, 8) < 0.9 ? PAID : WITHDRAWN;
      return { case_id: `L-${at}`, attributes: {}, events: [APPLIED, ...asked ? [DOCUMENTS] : [], end].map((activity, day) => ({ activity, timestamp: iso(START + at * HOUR + day * DAY) })) } as unknown as Trace;
    }), NAMES)).table, running = new Uint8Array(table.ids.length);
    return endBoardSentences(wholly(endBoardSlices(table, running, endGrouping(table, running)!, [grades, { id: "step", label: "The steps they take", column: false, groups: [] }], UTC_CLOCK, calendarSeconds)), NAMES).map(words).slice(1);
  };
  it("a step the refused never come to does not lead to being paid out, by itself or together with a value", () => {
    const lines = told(0);
    expect(lines.some((line) => line.includes("Grade “B”"))).toBe(true);
    expect(lines.filter((line) => line.includes("Documents requested"))).toEqual([]);
  });

  it("steps that go together are told once of the late cases", () => {
    const names = ["Asked", "Viewing", "Contract drawn up", "Contract signed", "Moved in", "Refused"];
    const traces = Array.from({ length: 300 }, (_, at) => ({ case_id: `F-${at}`, attributes: {}, events: (at % 3 ? [[0, 0], [1, 2 + chance(at, 1)], [5, 4]] : [[0, 0], [1, 3], [2, 5], [3, 8], [4, 16 + 4 * chance(at, 2)]]).map(([activity, day]) => ({ activity, timestamp: iso(START + at * HOUR + day * DAY) })) })) as unknown as Trace[];
    const cases = wholly(logCasesSlices(traces, names)), [result] = wholly(targetsOfLogSlices(cases, caseTargets([{ amount: "10", unit: "days" }], null), calendarSeconds));
    const lines = lateSentences(wholly(lateWhySlices(cases.table, result, calendarSeconds))!, result.target, longDuration).map(words);
    expect(lines.filter((line) => /late ones go through “Contract/.test(line))).toEqual(["All of the late ones go through “Contract drawn up”, none of those in time."]);
  });

  it("a wait that is far longer is told where there is room for it", () => {
    const summary = { mean: 100, count: 100 } as never, wait = (cases: number, median: number, othersMedian: number) => ({ label: "North", cases, median, othersMedian }) as never;
    expect(longestHeld({ summary, waitingLonger: [wait(5, 40, 10)] })).toBeUndefined();
    expect(longestHeld({ summary, waitingLonger: [wait(5, 40, 10)] }, 0.01)).toMatchObject({ label: "North" });
    // Twice as long is not far longer, and a hundredth of the time is the least.
    expect(longestHeld({ summary, waitingLonger: [wait(10, 40, 20)] }, 0.01)).toBeUndefined();
    expect(longestHeld({ summary, waitingLonger: [wait(2, 40, 10)] }, 0.01)).toBeUndefined();
  });
});

describe("round LM-C174: durations in words", () => {
  it("in a table's cells, with a dash for none", () => {
    expect([15_120, 0, null, undefined].map(durationCell)).toEqual(["4.2 hours", "0 seconds", "—", "—"]);
    expect(renderToStaticMarkup(createElement(DurationValue, { seconds: 80_000 }))).toBe('<span title="80,000 s">22 hours</span>');
  });
  it("and a wait to filter by is the one that is shown", () => {
    for (const seconds of [42.4, 95, 1_234, 5_000, 45_678, 196_234, 2_000_000]) expect(longDuration(waitBound(seconds))).toBe(longDuration(seconds));
  });
});
