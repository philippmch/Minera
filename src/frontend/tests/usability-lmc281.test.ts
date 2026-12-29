// Round LM-C281: cases that wait longer than any did before and are not given up, a longer wait told since it began and not since the cases it met
// started, a step listed only once it is finished, a step done again told once, and what open cases are worth where they stand.
import { describe, expect, it } from "vitest";
import { chosenAmount } from "../src/case-amounts";
import { tiedUpSlices } from "../src/case-worth";
import { casesOfLogSlices } from "../src/flat-cases";
import { plainText } from "../src/log-parts";
import { inShort, reportSections, type ReportSection } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6);
const iso = (time: number) => new Date(time).toISOString();

interface Step { step: number; at: number; from?: number; who?: string; more?: Record<string, string> }
const trace = (id: number, steps: readonly Step[], attributes: Record<string, string> = {}) => ({ case_id: `C${id}`, attributes: {}, events: [...steps].sort((a, b) => a.at - b.at).map(({ step, at, from, who, more }) => ({
  activity: step, resource: who ?? null, timestamp: iso(at), attributes: { ...attributes, ...more, ...(from === undefined ? {} : { start_timestamp: iso(from) }) },
})) }) as unknown as Trace;

/** What is found out about a log, `whole` the one it was filtered from. */
function foundIn(names: readonly string[], traces: readonly Trace[], whole?: readonly Trace[]) {
  const counts = names.map(() => [0, 0, 0]), edges = new Map<string, { source: number; target: number; count: number }>(), variants = new Map<string, { count: number; activities: number[] }>();
  for (const { events } of traces) {
    const steps = events.map(({ activity }) => activity as unknown as number), key = steps.join();
    steps.forEach((step, at) => {
      counts[step][0]++; if (!at) counts[step][1]++; if (at === steps.length - 1) { counts[step][2]++; return; }
      const way = `${step},${steps[at + 1]}`, edge = edges.get(way);
      if (edge) edge.count++; else edges.set(way, { source: step, target: steps[at + 1], count: 1 });
    });
    const variant = variants.get(key);
    if (variant) variant.count++; else variants.set(key, { count: 1, activities: steps });
  }
  const data = { dataset: "log", activities: names.map((name, at) => ({ name, count: counts[at][0], start_count: counts[at][1], end_count: counts[at][2] })), edges: [...edges.values()], trace_count: traces.length, event_count: traces.reduce((all, { events }) => all + events.length, 0), variants: [...variants.values()].sort((a, b) => b.count - a.count), resources: { resources: [...new Set(traces.flatMap(({ events }) => events.flatMap(({ resource }) => resource ? [resource] : [])))].map((name) => ({ name, event_count: 100 })) } } as unknown as MineraExport;
  return wholly(reportFindingSlices({ data, traces, whole: whole && wholly(casesOfLogSlices(whole, names)), working: { on: false, text: "" }, map: null, mapNote: null } as never));
}
const linesOf = (sections: readonly ReportSection[]) => [...new Set(sections.flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item)) : [])))];
/** All lines the report has of a log, each once. */
const report = (names: readonly string[], traces: readonly Trace[], whole?: readonly Trace[]) => linesOf(reportSections(foundIn(names, traces, whole)));

const until = (names: readonly string[], cases: readonly { steps: readonly (readonly [string, number, string?])[]; more: Record<string, string> }[], end: number) =>
  cases.flatMap(({ steps, more }, id) => { const own = steps.filter(([, at]) => at <= end).map(([name, at, who]) => ({ step: names.indexOf(name), at, who })); return own.length ? [trace(id, own, more)] : []; });

const shortOf = (names: readonly string[], traces: readonly Trace[]) => inShort(foundIn(names, traces)).shown.map(({ text }) => plainText(text));
const about = (hours: number, luck: number) => hours * (0.6 + 0.8 * luck) * HOUR;

describe("round LM-C281: cases that wait longer than any did before", () => {
  const NAMES = ["Referred", "Seen", "Scan", "Report", "Discharged"], end = Date.UTC(2025, 11, 12), turn = Date.UTC(2025, 9, 1);
  /** `slow`: days the scan takes from October on; `leave`: the share given up while they wait for it. */
  const patients = (slow: number, leave: number) => {
    const luck = dice(23), cases = [];
    for (let id = 0; id < 2600; id++) {
      const steps: [string, number][] = [];
      let at = START + luck() * 338 * DAY;
      steps.push(["Referred", at]); at += about(24 * 12, luck()); steps.push(["Seen", at]);
      const gone = luck() < leave;
      if (!gone) { at += about(24 * (at >= turn ? slow : 20), luck()); steps.push(["Scan", at]); at += about(24 * 5, luck()); steps.push(["Report", at]); at += about(24, luck()); steps.push(["Discharged", at]); }
      cases.push({ steps, more: {} });
    }
    return until(NAMES, cases, end);
  };
  const lines = report(NAMES, patients(45, 0));
  it("still wait, where nearly all went on before", () => expect(lines.filter((line) => /stops? (?:early|at a step)/.test(line))).toEqual([]));
  it("and tell since when it takes longer", () => expect(lines.some((line) => /^Since (?:Sep|Oct) 2025 cases typically spend 4\d(\.\d)? days between “Seen” and “Scan”, (?:19|2\d)(\.\d)? days before/.test(line))).toBe(true));
  it("but are given up where one in eight always was", () => expect(report(NAMES, patients(20, 0.12)).some((line) => /^\d+ cases \(\d+%\) stop at a step most cases go on from/.test(line))).toBe(true));
});

describe("round LM-C281: a longer wait is told since it began", () => {
  const NAMES = ["Submitted", "Scored", "Contract signed", "First payment", "Final report"], end = Date.UTC(2025, 11, 12), turn = Date.UTC(2025, 7, 1);
  const grants = () => {
    const luck = dice(29), cases = [];
    for (let id = 0; id < 2400; id++) {
      const steps: [string, number][] = [];
      let at = Date.UTC(2024, 5, 3) + luck() * 555 * DAY;
      steps.push(["Submitted", at]); at += about(24 * 40, luck()); steps.push(["Scored", at]); at += about(24 * 30, luck()); steps.push(["Contract signed", at]);
      at += about(24 * (at >= turn ? 24 : 6), luck()); steps.push(["First payment", at]); at += about(24 * 20, luck()); steps.push(["Final report", at]);
      cases.push({ steps, more: { Program: ["Arts", "Youth", "Health"][Math.floor(luck() * 3)] } });
    }
    return until(NAMES, cases, end);
  };
  const lines = shortOf(NAMES, grants()), told = lines.filter((line) => line.includes("between “Contract signed” and “First payment”") && line.startsWith("Since"));
  it("by the step it begins at, and not by when the cases had started", () => { expect(told).toHaveLength(1); expect(told[0]).toMatch(/^Since Aug 2025 cases typically spend 2\d(\.\d)? days between “Contract signed” and “First payment”, 6(\.\d)? days before/); });
  it("which is said with how much longer cases take, too", () => expect(told[0]).toMatch(/ That makes cases take 1\d(\.\d)? days longer: \d+ days on average, [\d.]+ days before\.$/));
  it("and not once more of one part of the cases", () => expect(report(NAMES, grants()).filter((line) => /Program “/.test(line) && line.includes("First payment"))).toEqual([]));
});

describe("round LM-C281: a wait that is longer in one part of the log", () => {
  const NAMES = ["Visit", "Claim sent", "Claim paid"], end = Date.UTC(2025, 11, 12), turn = Date.UTC(2025, 8, 1);
  const visits = () => {
    const luck = dice(47), cases = [];
    for (let id = 0; id < 3000; id++) {
      const insurer = ["PetSure", "Agria", "Animal Friends"][Math.floor(luck() * 3)], steps: [string, number][] = [];
      let at = Date.UTC(2025, 0, 7) + luck() * 338 * DAY;
      steps.push(["Visit", at]); at += about(20, luck()); steps.push(["Claim sent", at]); at += about(24 * (at >= turn && insurer === "PetSure" ? 34 : 9), luck()); steps.push(["Claim paid", at]);
      cases.push({ steps, more: { Insurer: insurer } });
    }
    return until(NAMES, cases, end);
  };
  it("is not told of all cases as well", () => {
    const since = report(NAMES, visits()).filter((line) => /^Since /.test(line) && line.includes("“Claim paid”"));
    expect(since.some((line) => line.includes("PetSure"))).toBe(true); expect(since.filter((line) => /^Since \w+ 2025 cases typically spend/.test(line) && !line.includes("PetSure"))).toEqual([]);
  });
});

describe("round LM-C281: a step that is only listed once it is finished", () => {
  const NAMES = ["Received", "Sent out", "Calibrated outside", "Returned"], end = Date.UTC(2025, 11, 12);
  /** `idle`: nothing comes back from the laboratory after this moment. */
  const tools = (idle = Infinity) => {
    const luck = dice(31), out: Trace[] = [];
    for (let id = 0; id < 900; id++) {
      const at = START + luck() * 338 * DAY, sent = at + about(20, luck()), back = sent + about(24 * 14, luck()), over = back + about(20, luck());
      const steps: Step[] = [{ step: 0, from: at, at: at + HOUR }, { step: 1, from: sent - HOUR, at: sent }, ...(back < idle ? [{ step: 2, from: sent + HOUR, at: back }, { step: 3, from: over - HOUR, at: over }] : [])].filter((step) => step.at <= end);
      if (steps.length) out.push(trace(id, steps));
    }
    return out;
  };
  const undone = (traces: readonly Trace[]) => report(NAMES, traces).filter((line) => line.includes("has not been done since"));
  it("is not said to have come to a halt while the last ones are away", () => expect(undone(tools())).toEqual([]));
  it("but is where none has come back for far longer than it takes", () => expect(undone(tools(end - 60 * DAY))).toEqual([expect.stringContaining("“Calibrated outside” has not been done since")]));
});

describe("round LM-C281: a step done again and the one after it", () => {
  const NAMES = ["Submitted", "Returned", "Handed in again", "Scored", "Decided"];
  const applications = () => {
    const luck = dice(37), out: Trace[] = [];
    for (let id = 0; id < 2400; id++) {
      const first = luck() < 0.4, steps: Step[] = [];
      let at = START + luck() * 300 * DAY;
      const next = (step: number, hours: number) => { at += about(hours, luck()); steps.push({ step, at }); };
      next(0, 1);
      for (let times = 0; times < 3 && luck() < (first ? 0.42 : 0.12); times++) { next(1, 30); next(2, 60); }
      next(3, 90); next(4, 40);
      out.push(trace(id, steps, { "First time": first ? "Yes" : "No" }));
    }
    return out;
  };
  it("are one line and not two", () => {
    const again = shortOf(NAMES, applications()).filter((line) => line.includes("First time “Yes”") && line.includes("more than once") && !line.includes("do a step"));
    expect(again).toHaveLength(1); expect(again[0]).toMatch(/^4\d% of the cases with First time “Yes” go through .*; 1\d% do “Returned” more than once, [12]% of the others\.$/);
  });
});

describe("round LM-C281: what open cases are worth", () => {
  it("counts at their last step until the log ends", () => {
    const names = ["Parked", "Paid"], traces = [
      trace(1, [{ step: 0, at: START }, { step: 1, at: START + 2 * DAY }], { Fee: "10" }), trace(2, [{ step: 0, at: START + 4 * DAY }], { Fee: "20" }), trace(3, [{ step: 0, at: START + 9 * DAY }, { step: 1, at: START + 10 * DAY }], { Fee: "30" }),
    ], table = wholly(casesOfLogSlices(traces, names)), amount = chosenAmount(table.amounts);
    expect(wholly(tiedUpSlices(table, amount))!.all).toBeCloseTo((10 * 2 + 30) / 10);
    const tied = wholly(tiedUpSlices(table, amount, { running: Uint8Array.of(0, 1, 0), end: START + 20 * DAY }))!;
    expect(tied.all).toBeCloseTo((10 * 2 + 20 * 16 + 30) / 20); expect(tied.steps.get("Parked")).toBeCloseTo((10 * 2 + 20 * 16 + 30) / 20);
    // Given up is not waiting.
    expect(wholly(tiedUpSlices(table, amount, { running: Uint8Array.of(0, 2, 0), end: START + 20 * DAY }))!.all).toBeCloseTo((10 * 2 + 30) / 10);
  });
});
