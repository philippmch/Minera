// Round PC: helper threads take the case table from the page, and "In short" says each line of a big log once it is found.
import { describe, expect, it } from "vitest";
import { calendarSeconds } from "../src/calendar-seconds";
import { laterPartSlices, runningCaseSlices } from "../src/case-target";
import { casesOfLogSlices } from "../src/flat-cases";
import { caseEndingSlices } from "../src/open-cases";
import { inShort, inShortSoFar, inShortSoon, type ReportFindings, type SummaryItem } from "../src/report";
import { reportFindingSlices, soonFindingSlices, type ReportRequest } from "../src/report-findings";
import { endingsToSend, tableToSend, takeEndings, takeTable } from "../src/sent-table";
import { sharedSlices, wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

const NAMES = ["Receive", "Check", "Ship", "Return"], START = Date.UTC(2025, 2, 3, 8), HOUR = 3_600_000;
/** Orders of one carrier wait far longer to be shipped and are returned more often; the last ones are still on their way. */
const orders = (count = 900): Trace[] => Array.from({ length: count }, (_, i) => {
  const slow = i % 4 === 0, back = slow ? i % 3 === 0 : i % 19 === 0, steps = [0, 1, ...(i > count - 8 ? [] : [2]), ...(back && i <= count - 8 ? [3] : [])], hours = [0, 2 + i % 5, (slow ? 60 : 9) + i % 7, 40 + i % 11];
  let at = START + i * 7 * HOUR;
  return { case_id: `O-${i}`, attributes: { carrier: slow ? "Snail" : ["Kite", "Swift", "Arrow"][i % 3], amount: String(100 + (i * 37) % 900) }, events: steps.map((activity) => ({ activity, timestamp: new Date(at += hours[activity] * HOUR).toISOString(), resource: ["ana", "ben", "cem"][(i + activity) % 3], attributes: {} })) };
}) as unknown as Trace[];
const requestOf = (traces: Trace[]): ReportRequest => {
  const paths = new Map<string, number>(), counts = NAMES.map(() => 0);
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); paths.set(path, (paths.get(path) ?? 0) + 1); for (const { activity } of events) counts[activity]++; }
  const data = {
    dataset: "orders.csv", trace_count: traces.length, event_count: counts.reduce((sum, count) => sum + count, 0), activities: NAMES.map((name, at) => ({ name, count: counts[at], start_count: at ? 0 : traces.length, end_count: 0 })), edges: [],
    variants: [...paths].map(([path, count]) => ({ activities: path.split(",").map(Number), count })), resources: { resources: ["ana", "ben", "cem"].map((name) => ({ name, event_count: 1 })) }, traces,
  } as unknown as MineraExport;
  return { data, traces, working: { on: false, text: "" }, map: null, mapNote: null };
};
const written = ({ text }: SummaryItem) => text.map((run) => typeof run === "string" ? run : run.b).join("");

describe("the case table from another thread (round PC)", () => {
  it("is what this thread would have read", () => {
    const here = orders(), there = orders(), asked = { names: NAMES, logSpan: null, measure: calendarSeconds };
    wholly(takeTable({ traces: there, names: NAMES }, structuredClone(wholly(tableToSend({ traces: here, names: NAMES })))));
    wholly(takeEndings({ traces: there, ...asked }, structuredClone(wholly(endingsToSend({ traces: here, ...asked })))));
    const [mine, taken] = [here, there].map((traces) => wholly(casesOfLogSlices(traces, NAMES)));
    expect(taken).toEqual(mine);
    expect(taken.ids[3]).toBe("O-3");
    const end = Math.max(...mine.ends);
    expect(wholly(runningCaseSlices(taken, end))).toEqual(wholly(runningCaseSlices(mine, end)));
    expect(wholly(laterPartSlices(taken, end))).toEqual(wholly(laterPartSlices(mine, end)));
    expect(wholly(caseEndingSlices(there, NAMES, null))).toEqual(wholly(caseEndingSlices(here, NAMES, null)));
  });

  it("is not worked out again, and does not replace what is there", () => {
    const shared = sharedSlices<string>(), log = {}, never = function* (): Generator<void, string> { throw new Error("worked out again"); };
    shared.tell(log, [1], "sent");
    expect(wholly(shared(log, [1], never))).toBe("sent");
    shared.tell(log, [1], "sent later");
    expect(wholly(shared(log, [1], never))).toBe("sent");
    expect(wholly(shared(log, [2], function* () { return "own"; }))).toBe("own");
  });
});

describe("the lines of “In short” as they are found (round PC)", () => {
  /** The lines that stand there after each finding, and those at the end. */
  const filling = () => {
    const request = requestOf(orders()), stages: SummaryItem[][] = [inShortSoon(wholly(soonFindingSlices(request)))];
    const findings = wholly(reportFindingSlices(request, undefined, (now) => { stages.push(inShortSoFar(now, stages.at(-1)!)); }));
    return { stages: stages.map((items) => items.map(written)), end: inShort(findings).shown.map(written) };
  };

  it("come below those before them, which stay where they are", () => {
    const { stages, end } = filling();
    expect(stages.length).toBeGreaterThan(5);
    expect(stages[0].length).toBeGreaterThan(0);
    expect(stages.at(-1)!.length).toBeGreaterThan(stages[0].length);
    expect(stages.at(-1)!.join("\n")).toContain("Snail");
    for (const [at, lines] of stages.entries()) {
      expect(lines.length).toBeLessThanOrEqual(4);
      if (at) stages[at - 1].forEach((line, place) => expect(lines[place].startsWith(line)).toBe(true));
    }
    // Nobody read a line that is gone at the end.
    for (const line of stages.at(-1)!) expect(end).toContain(line);
  });

  it("are found the same whether somebody follows them or not", () => {
    const alone = wholly(reportFindingSlices(requestOf(orders()))), followed: ReportFindings[] = [], request = requestOf(orders());
    const all = wholly(reportFindingSlices(request, undefined, (now) => { followed.push(now); }));
    // With the cases each line keeps (round LM-C253), which are asked for by a function.
    const said = (findings: ReportFindings) => { const { shown, more } = inShort(findings); return { more, shown: shown.map(({ cases, ...line }) => ({ ...line, cases: cases && { count: cases.count, words: cases.words, kept: cases.request(request.traces) } })) }; };
    expect(said(all)).toEqual(said(alone));
    // A finding that is told only beside another one waits for it.
    for (const now of followed) if (now.byStep?.length) expect(now.longer).toEqual(all.longer);
  });

  it("are not told of a report's sections", () => {
    const complete: unknown[] = [];
    wholly(reportFindingSlices(requestOf(orders()), (now) => { complete.push(now.complete); }));
    expect(complete.length).toBeGreaterThan(0);
    expect(complete.every((sections) => Array.isArray(sections))).toBe(true);
  });
});
