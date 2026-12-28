// Round LM-C199: cases that are all closed end with what they did before that; an end that comes at once is held against all cases without the step;
// a wait that is longer only for a step left out is not told, and one that goes up with a number is one line.
import { describe, expect, it } from "vitest";
import { endGrouping, startingChoice, NO_CHOICE, type Grouping } from "../src/case-groups";
import { closesCases, withoutClosingSlices } from "../src/closing-step";
import { endBoardSentences, endBoardSlices } from "../src/how-they-end";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { inShort, reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { calendarSeconds } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";
import { withUnits } from "../src/unit-words";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
type Steps = readonly (readonly [string, number])[];
interface Made { attributes?: Record<string, string>; /** Steps and the hours since the one before. */ steps: Steps }
const START = Date.UTC(2026, 0, 5, 8), HOUR = 3_600_000;
const pick = <T,>(values: readonly T[], at: number): T => values[Math.min(values.length - 1, Math.floor(at * values.length))];

function logOf(cases: readonly Made[]) {
  const names = [...new Set(cases.flatMap(({ steps }) => steps.map(([name]) => name)))];
  const traces = cases.map(({ attributes = {}, steps }, index) => {
    let at = START + index * HOUR;
    return { case_id: `C${index}`, attributes, events: steps.map(([name, hours]) => ({ activity: names.indexOf(name), resource: null, timestamp: new Date(at += Math.round(hours * HOUR)).toISOString(), attributes: {} })) } as unknown as Trace;
  });
  return { names, traces };
}
/** The ways cases end, and what the board says of them. */
function boardOf(cases: readonly Made[]) {
  const { names, traces } = logOf(cases), log = wholly(logCasesSlices(traces, names)), running = new Uint8Array(traces.length), ends = endGrouping(log.table, running)!;
  const steps: Grouping[] = [{ id: "step", label: "The steps they take", column: false, groups: [] }];
  return { names, log, ends, lines: endBoardSentences(wholly(endBoardSlices(log.table, running, ends, steps, UTC_CLOCK, calendarSeconds)), names).map(plainText) };
}
/** The lists of the report. */
const reportOf = (cases: readonly Made[]) => reportSections(findingsOf(cases)).flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => withUnits(plainText(item))) : []));
function findingsOf(cases: readonly Made[]) {
  const { names, traces } = logOf(cases), variants = new Map<string, number>();
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(","); variants.set(path, (variants.get(path) ?? 0) + 1); }
  const count = (test: (steps: Steps, name: string) => number) => names.map((name) => cases.reduce((sum, { steps }) => sum + test(steps, name), 0));
  const all = count((steps, name) => steps.filter(([own]) => own === name).length), starts = count((steps, name) => Number(steps[0][0] === name)), ends = count((steps, name) => Number(steps[steps.length - 1][0] === name));
  const data = {
    dataset: "made.csv", trace_count: cases.length, event_count: all.reduce((sum, own) => sum + own, 0), edges: [], traces, resources: { resources: [] },
    activities: names.map((name, step) => ({ name, count: all[step], start_count: starts[step], end_count: ends[step], rework_cases: 0 })),
    variants: [...variants].sort((a, b) => b[1] - a[1]).map(([path, cases]) => ({ activities: path.split(",").map(Number), count: cases })),
  } as unknown as MineraExport;
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
}

/** Complaints, refused within a day or paid after three; a technical report takes three days and leads to a refusal `after` as often. */
const complaints = (after: number, closed: string | null = "Case closed") => {
  const roll = dice(199);
  return Array.from({ length: 2000 }, (): Made => {
    const report = roll() < 0.25, refused = roll() < (report ? after : 0.08);
    return { steps: [["Received", 0], ["Assigned", 1 + 4 * roll()], ...report ? [["Technical report", 60 + 40 * roll()] as const] : [], ...refused ? [["Refused", 2 + 8 * roll()] as const] : [["Credit proposed", 50 + 40 * roll()] as const, ["Credit paid", 40 * roll()] as const],
      ...closed && roll() < 0.9 ? [[closed, 10 * roll()] as const] : []] };
  });
};

describe("round LM-C199: cases that are all closed", () => {
  it("end with what they did before that", () => {
    const { names, ends, lines, log } = boardOf(complaints(0.08));
    expect(names[ends.closing!]).toBe("Case closed");
    expect(ends.groups.map(({ name }) => name.short).slice(0, 2)).toEqual(["Credit paid", "Refused"]);
    expect(ends.groups[0].name.words).toBe("cases that end with “Credit paid” before “Case closed”");
    expect(lines[0]).toMatch(/^9\d% of the cases end with “Credit paid” and \d% with “Refused”, before “Case closed”\.$/);
    // Compare begins with them, as it does where nothing closes the cases.
    expect(startingChoice([ends], NO_CHOICE).by).toBe("end");
    // Each case keeps its other steps, those who stopped before the closing too.
    const left = wholly(withoutClosingSlices(log.table, ends.closing!));
    expect(left.ids).toBe(log.table.ids);
    expect(Array.from(left.steps)).toEqual(Array.from(log.table.steps).filter((step) => step !== ends.closing));
    expect(left.ends.length).toBe(left.steps.length);
    expect(left.offsets[left.offsets.length - 1]).toBe(left.steps.length);
  });
  it("end with the closing where nothing before it tells them apart", () => {
    // One way there only.
    const roll = dice(7), one = boardOf(Array.from({ length: 300 }, (): Made => ({ steps: [["Opened", 0], ["Solved", 5 * roll()], ...roll() < 0.9 ? [["Closed", 5 * roll()]] as const : []] })));
    expect(one.ends.closing).toBeUndefined();
    // Two steps done in either order.
    const either = boardOf(Array.from({ length: 300 }, (): Made => ({ steps: [["Ordered", 0], ...roll() < 0.5 ? [["Delivered", 3], ["Billed", 2]] as const : [["Billed", 3], ["Delivered", 2]] as const, ...roll() < 0.9 ? [["Closed", 5]] as const : []] })));
    expect(either.ends.closing).toBeUndefined();
    // Done and closed, or rejected and left at that.
    const rejected = boardOf(Array.from({ length: 300 }, (): Made => ({ steps: [["Asked", 0], ...roll() < 0.2 ? [["Rejected", 3]] as const : [["Done", 3], ["Closed", 2]] as const] })));
    expect(rejected.ends.groups.map(({ name }) => name.short)).toEqual(["Closed", "Rejected"]);
    // What becomes of a case is no closing.
    const delivered = boardOf(Array.from({ length: 300 }, (): Made => ({ steps: [["Packed", 0], [roll() < 0.4 ? "Sent by air" : "Sent by road", 3], ...roll() < 0.9 ? [["Delivered", 5]] as const : []] })));
    expect(delivered.ends.closing).toBeUndefined();
  });
  it("are known by the name of the step", () => {
    for (const name of ["Closed", "Close case", "Case closed", "CLOSE_TICKET", "Auto-closed", "Archived", "Caso cerrado", "Vorgang geschlossen", "Vorgang abgeschlossen", "Dossier clôturé", "Zaak gesloten", "Chiusura pratica", "Processo encerrado", "Sprawa zamknięta"]) expect(closesCases(name), name).toBe(true);
    for (const name of ["Completed", "Delivered", "Paid", "Not closed", "Reopened", "Re-closed", "Close valve on the second line", "Disclosure sent", "Enclosed", "Closed Won", "Closed lost"]) expect(closesCases(name), name).toBe(false);
  });
});

describe("round LM-C199: a step that leads to an end that otherwise comes at once", () => {
  const saysSo = (lines: readonly string[]) => lines.filter((line) => line.includes("going through “Technical report”"));
  it("is told beside all cases without it", () => {
    expect(saysSo(boardOf(complaints(0.4)).lines)[0]).toMatch(/^(?:3|4)\d% of the cases going through “Technical report” end with “Refused”, [789]% of those that go on without it\.$/);
    expect(saysSo(boardOf(complaints(0.4, null)).lines)).toHaveLength(1);
  });
  it("is not where it makes no difference, or a small one", () => {
    expect(saysSo(boardOf(complaints(0.08)).lines)).toEqual([]);
    expect(saysSo(boardOf(complaints(0.1)).lines)).toEqual([]);
  });
});

describe("round LM-C199: waits", () => {
  const appointments = (slower: number) => {
    const roll = dice(1990);
    return reportOf(Array.from({ length: 1500 }, (): Made => {
      const reminder = pick(["text", "phone", "none"], roll()), ahead = 24 * (3 + 30 * roll()) * (reminder === "none" ? slower : 1);
      return { attributes: { Reminder: reminder }, steps: [["Scheduled", 0], ...reminder === "none" ? [["Checked in", ahead] as const] : [["Reminder sent", ahead - 24] as const, ["Checked in", 24] as const], ["Seen", 0.2 + roll()], ["Checked out", 0.3 + roll()]] };
    })).filter((line) => /to “Checked in”/.test(line));
  };
  it("are not told as longer where only a step between is left out", () => {
    expect(appointments(1)).toEqual([]);
  });
  it("are where they are longer from the same step on, too", () => {
    expect(appointments(3).some((line) => /Reminder “none”/.test(line))).toBe(true);
  });
  it("that go up with a number are one line with all of the numbers", () => {
    const roll = dice(61), lines = reportOf(Array.from({ length: 1400 }, (): Made => {
      const systems = 1 + Math.floor(6 * roll());
      return { attributes: { Systems: String(systems) }, steps: [["Submitted", 0], ["Reviewed", 200 * roll()], ["Scheduled", 200 * roll()], ["Implemented", 30 + 8 * systems + 60 * roll()], ["Checked", 200 * roll()]] };
    })).filter((line) => /^Systems.*from “Scheduled” to “Implemented”/.test(line));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^Systems “(?:1|6)”.*; .* with .* with 3, .* with 4, .* with 5 and .* with 6\.?$|^Systems “6”.* with 1, .* with 2, .* with 3, .* with 4 and .* with 5/);
  });
});

describe("round LM-C199: a reason that came with the end", () => {
  const deals = (reasonOfAll: boolean) => {
    const roll = dice(19901);
    return reportOf(Array.from({ length: 1600 }, (): Made => {
      const source = pick(["Paid search", "Referral", "Direct"], roll()), far = roll() < 0.55, won = far && roll() < (source === "Paid search" ? 0.15 : 0.45), reason = far ? pick(["Price", "Competitor"], roll()) : pick(["No answer", "No answer", "Price"], roll());
      return { attributes: { Source: source, ...!won || reasonOfAll ? { "Lost Reason": reason } : {} }, steps: [["Created", 0], ["Qualified", 40 * roll()], ...far ? [["Offer sent", 100 + 60 * roll()] as const] : [], [won ? "Won" : "Lost", 60 + 40 * roll()]] };
    }));
  };
  it("is none for what the cases did before, nor for how long they took", () => {
    const lines = deals(false);
    expect(lines.filter((line) => /Lost Reason/.test(line))).toEqual([]);
    // Round LM-C262: told as 89% of the offers sent that go on to “Lost”, 53% of the others; before as the 11% and 47% that go on to “Won”.
    expect(lines.some((line) => /Source “Paid search”.*“(?:Won|Lost)”/.test(line))).toBe(true);
  });
  it("is asked as any other column where all cases have one", () => {
    expect(deals(true).some((line) => /Lost Reason “No answer”/.test(line))).toBe(true);
  });
});

describe("round LM-C199: of two ways to end", () => {
  it("the one that parts the cases more is told", () => {
    const { traces, names } = logOf(Array.from({ length: 1200 }, (_, index): Made => ({ steps: [["Opened", 0], [index % 3 === 0 ? index % 33 === 0 ? "Won" : "Lost" : index % 10 < 3 ? "Won" : "Lost", 5]] })));
    const log = wholly(logCasesSlices(traces, names)), running = new Uint8Array(traces.length), groups = ["Search", "Direct", "Referral"].map((name, place) => ({ id: name, name: { short: name, words: `cases with Source “${name}”` }, holds: (index: number) => index % 3 === place }));
    const source: Grouping = { id: "case:Source", label: "Source", column: true, groups };
    const lines = endBoardSentences(wholly(endBoardSlices(log.table, running, endGrouping(log.table, running)!, [source], UTC_CLOCK, calendarSeconds)), names).map(plainText);
    expect(lines).toContain("9% of the cases with Source “Search” end with “Won”, 30% of the others.");
    expect(lines.some((line) => /with Source.*end with “Lost”/.test(line))).toBe(false);
  });
});

describe("round LM-C199: a slow machine", () => {
  it("is among the first lines though somebody else does the steps", () => {
    const found = findingsOf(Array.from({ length: 300 }, (_, index): Made => ({ steps: [["Sawing", 0], ["Milling", 5 + index % 7], ["Packing", 3]] })));
    const slow = (median: number) => inShort({ ...found, stepDurations: [{ activity: "Milling", total: 5_000_000, count: 300, median: 15_000, mean: 16_000 }], stepsLonger: [{ step: 1, reason: { kind: "value", level: "event", name: "Machine", value: "M4", short: "Machine “M4”", label: "Machine “M4”", ids: Array.from({ length: 80 }, (_, index) => `C${index}`), cases: 80, times: 80, others: 220, median, othersMedian: 14_400 } }] } as never).shown.map(({ text }) => plainText(text)).filter((line) => /M4/.test(line));
    expect(slow(27_360)).toEqual(["“Milling” typically takes longer with Machine “M4” (7.6 hours) than otherwise (4 hours)."]);
    // A quarter longer is for the report.
    expect(slow(18_000)).toEqual([]);
  });
});
