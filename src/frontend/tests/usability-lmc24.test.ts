import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { breakdownFilters } from "../src/attribute-breakdown";
import { describeFilters } from "../src/filter-summary";
import { caseEndings, caseEndWords, openCases, STOPPED_CASES_TEXT, stoppedCases, stoppedCasesFiltered } from "../src/open-cases";
import { caseDurationTable } from "../src/stat-tables";
import { caseDurations, calendarSeconds } from "../src/timing-overview";
import { CaseEndNotes } from "../src/components/OpenCasesNote";
import type { Trace } from "../src/types";

const ev = (activity: number, ms: number) => ({ activity, timestamp: new Date(ms).toISOString().replace("Z", "+00:00") });
const activities = ["Create", "Check", "Approve", "Ship", "Cancel"];
const HOUR = 3_600_000;
const START = Date.UTC(2024, 0, 1);

// LM-C23's orders: 300, one every 8 hours: Create, Check 2 h later, Approve a day later, Ship a day after
// that. Every 20th is cancelled after Check (a usual end). Every 50th (not cancelled) stopped at Check for
// good: o25, o75, ..., o275. The log is exported at `cut`.
function orders(cut: number): Trace[] {
  return Array.from({ length: 300 }, (_, index) => {
    const start = START + index * 8 * HOUR;
    const steps: Array<[number, number]> = [[0, start], [1, start + 2 * HOUR]];
    if (index % 20 === 0) steps.push([4, start + 5 * HOUR]);
    else if (index % 50 !== 25) steps.push([2, start + 26 * HOUR + (index % 7) * 60_000], [3, start + 50 * HOUR + (index % 11) * 60_000]);
    return { case_id: `o${index}`, events: steps.filter(([, at]) => at <= cut).map(([step, at]) => ev(step, at)) };
  }).filter((trace) => trace.events.length > 0) as unknown as Trace[];
}

const lastStart = START + 299 * 8 * HOUR;
const EARLY = ["o25", "o75", "o125", "o175", "o225", "o275"];

describe("Cases that stop early (round LM-C24)", () => {
  it("finds the cases that stopped at a step most cases go on from, long before the log ends", () => {
    const traces = orders(lastStart + 100 * HOUR);
    const stopped = stoppedCases(traces, activities)!;
    expect(stopped.ids).toEqual(EARLY);
    expect(stopped.steps.map((step) => [step.name, step.cases])).toEqual([["Check", 6]]);
    // Cancel ends every case that has it: a usual end, never "early".
    expect(stopped.usual).toEqual(["Ship", "Cancel"]);
    // Two hours from Create to Check, against two days for the orders that ship or are cancelled (5 h).
    expect(stopped.median! / 3600).toBeCloseTo(2);
    expect(stopped.finished).toBe(294);
    expect(stopped.finishedMedian! / 3600).toBeGreaterThan(45);
    expect(stopped.total).toBe(300);
    // Nothing was cut short by the end: the LM-C23 note stays away.
    expect(openCases(traces, activities)).toBeNull();
  });

  it("keeps the cases cut short by the log's end apart from those that stopped early", () => {
    const { open, stopped } = caseEndings(orders(lastStart + 3 * HOUR), activities);
    expect(open!.end!.ids).toContain("o299");
    // o275 stopped at Check about four days before the end: early, not running.
    expect(open!.ids).not.toContain("o275");
    expect(stopped!.ids).toEqual(EARLY);
    for (const id of stopped!.ids) expect(open!.ids).not.toContain(id);
  });

  it("finds none when every case ends where cases usually end", () => {
    const traces = orders(lastStart + 100 * HOUR).filter((trace) => !EARLY.includes(trace.case_id));
    expect(stoppedCases(traces, activities)).toBeNull();
    expect(caseEndings([], activities)).toEqual({ open: null, stopped: null });
  });

  it("is said with Leave out / Keep only, and not again once the filters hold them", () => {
    const traces = orders(lastStart + 100 * HOUR);
    const endings = caseEndings(traces, activities);
    const html = renderToStaticMarkup(createElement(CaseEndNotes, { endings, timeText: () => "", onFilter: () => {} }));
    expect(html).toContain("6 cases (2%) stop early");
    expect(html).toContain("“Check” (6)");
    expect(html).toContain("Cases usually end with “Ship”, “Cancel”.");
    expect(html).toContain("the cases that end as usual 2.");
    expect(html).toContain("Leave them out");
    expect(html).toContain("Keep only these");
    const request = { key: "", level: "case" as const, keep: false, row: { label: STOPPED_CASES_TEXT, value: "", picked: { ids: endings.stopped!.ids, text: STOPPED_CASES_TEXT }, cases: 6, events: 0, median: null, mean: null } };
    const { filters } = breakdownFilters(null, request);
    expect(describeFilters(filters).join(" · ")).toContain("cases that stop early left out (6)");
    expect(stoppedCasesFiltered(filters)).toBe(true);
    expect(stoppedCasesFiltered(null)).toBe(false);
    // Joined to the cases running at the end left out before, and kept only.
    const both = breakdownFilters({ removeCaseIds: ["o299"], removeCaseIdsText: "cases still running at the log's end" }, request).filters;
    expect(both.removeCaseIdsText).toBe("cases still running at the log's end and cases that stop early");
    expect(stoppedCasesFiltered(both)).toBe(true);
    expect(stoppedCasesFiltered(breakdownFilters(null, { ...request, keep: true }).filters)).toBe(true);
    const hidden = renderToStaticMarkup(createElement(CaseEndNotes, { endings, timeText: () => "", stoppedFiltered: true }));
    expect(hidden).not.toContain("stop early");
  });

  it("says in the Timing workbook each case's last step and how it ends", () => {
    const traces = orders(lastStart + 3 * HOUR);
    const endings = caseEndings(traces, activities);
    const table = caseDurationTable(traces, caseDurations(traces, calendarSeconds), null, caseEndWords(traces, activities, endings));
    expect(table.columns.slice(-2).map((column) => column.header)).toEqual(["Last step", "Ends"]);
    const rows = [...table.rows];
    const row = (id: string) => rows.find((cells) => cells[0] === id)!.slice(-2);
    expect(row("o1")).toEqual(["Ship", "as usual"]);
    expect(row("o20")).toEqual(["Cancel", "as usual"]);
    expect(row("o25")).toEqual(["Check", "stops early"]);
    expect(row("o299")).toEqual(["Check", "probably still running at the log's end"]);
    // Without the words the sheet is as before.
    expect(caseDurationTable(traces, caseDurations(traces, calendarSeconds), null).columns.map((column) => column.header)).not.toContain("Ends");
  });

  it("is quick on 100,000 cases", () => {
    const many: Trace[] = [];
    for (let index = 0; index < 100_000; index++) {
      const start = START + index * 10 * 60_000;
      const steps = index % 37 === 5 ? 2 : 4;
      many.push({ case_id: `c${index}`, events: [ev(0, start), ev(1, start + HOUR), ev(2, start + 20 * HOUR), ev(3, start + 40 * HOUR)].slice(0, steps).filter((event) => Date.parse(event.timestamp) <= START + 99_999 * 10 * 60_000) } as unknown as Trace);
    }
    const began = performance.now();
    const { open, stopped } = caseEndings(many, activities);
    expect(performance.now() - began).toBeLessThan(3000);
    expect(open!.ids.length).toBeGreaterThan(200);
    // Every 37th case stops at Check: 2,703, less those near the end that read as running.
    expect(stopped!.ids.length).toBeGreaterThan(2650);
    expect(stopped!.ids.length).toBeLessThanOrEqual(2703);
  });
});
