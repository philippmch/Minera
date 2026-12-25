// Round LM-C182: how the cases that come to a step end, small logs, limits as people write them, a wait that is only shorter because one other value is slow, two things kept by their columns.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, breakdownFilters, countsUp, waitStandOuts, type BreakdownFilterRequest } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { causeParts, combinedCauseSlices } from "../src/combined-causes";
import { describeFilters } from "../src/filter-summary";
import { casesOfLogSlices } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { comesTo, lastThere } from "../src/step-twins";
import type { MineraExport, Trace } from "../src/types";

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, START = Date.UTC(2026, 2, 2);
const randomly = (seed: number) => () => { let t = seed += 0x6D2B79F5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
type Step = readonly [step: number, minutes: number, who?: string];
/** A case of steps from `since` (ms) on, each so many minutes after the one before. */
const trace = (index: number, since: number, attributes: Record<string, string>, steps: readonly Step[], cells: Record<string, string> = {}) => {
  let time = since;
  return { case_id: `C-${index}`, attributes, events: steps.map(([activity, minutes, resource]) => ({ activity, timestamp: new Date(time += minutes * MINUTE).toISOString(), attributes: { ...cells }, ...(resource ? { resource } : {}) })) } as unknown as Trace;
};
const logOf = (traces: Trace[], names: readonly string[]) => {
  const paths = new Map<string, number>(), count = (of: (events: Trace["events"]) => number) => traces.reduce((sum, { events }) => sum + of(events), 0);
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); paths.set(path, (paths.get(path) ?? 0) + 1); }
  return { dataset: "x.csv", trace_count: traces.length, event_count: count((events) => events.length), edges: [], traces,
    resources: { resources: [...new Set(traces.flatMap(({ events }) => events.flatMap(({ resource }) => resource ?? [])))].map((name) => ({ name, event_count: count((events) => events.filter(({ resource }) => resource === name).length) })) },
    activities: names.map((name, step) => ({ name, count: count((events) => events.filter(({ activity }) => activity === step).length), start_count: 0, end_count: count((events) => Number(events.at(-1)!.activity === step)) })),
    variants: [...paths].sort(([, a], [, b]) => b - a).map(([path, cases]) => ({ activities: path.split(",").map(Number), count: cases })) } as unknown as MineraExport;
};
const found = (traces: Trace[], names: readonly string[]) => wholly(reportFindingSlices({ data: logOf(traces, names), traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
const short = (traces: Trace[], names: readonly string[]) => inShort(found(traces, names)).shown.map(({ text }) => plainText(text));

describe("round LM-C182: how the cases end", () => {
  const CHANGES = ["Created", "Implemented", "Closed", "Rolled back"];
  /** So many systems affected, 1 to 12; those of eight or more are rolled back far more often. */
  const changes = (last: boolean) => { const next = randomly(31); return Array.from({ length: 1500 }, (_, index) => {
    const systems = 1 + Math.floor(next() * 12), back = next() < (systems >= 8 ? 0.3 : 0.05);
    return trace(index, START + index * HOUR, { systems_affected: String(systems), ticket: `T${index}` }, [[0, 0], [1, 300 + 300 * next()], ...(back ? [[3, 60 + 60 * next()]] as Step[] : []), ...(back && last ? [] : [[2, 100 + 60 * next()]] as Step[])]);
  }); };
  it("is told as ending with the step where every case that comes to it ends with it", () => {
    const lines = short(changes(true), CHANGES).filter((line) => line.includes("Rolled back") && line.includes("systems_affected"));
    expect(lines).toEqual([expect.stringMatching(/^\d+% of the cases with systems_affected of 8 or more end with “Rolled back”, \d+% of the others\.$/)]);
  });
  it("and as going through it where cases go on from it", () => {
    expect(short(changes(false), CHANGES).join("\n")).toMatch(/\d+% of the cases with systems_affected of 8 or more go through “Rolled back”, \d+% of the others/);
  });
  it("asks every case that comes to the step", () => {
    const of = (last: boolean) => wholly(casesOfLogSlices(changes(last), CHANGES));
    expect([lastThere(of(true), 3), lastThere(of(false), 3), lastThere(of(true), 0)]).toEqual([{ last: true }, {}, {}]);
    expect(comesTo(CHANGES, { step: 3, last: true })).toBe("end with “Rolled back”");
    expect(comesTo(CHANGES, { step: 3 })).toBe("go through “Rolled back”");
  });
  it("numbers that count something are cut like amounts, those that only number things are not", () => {
    expect(countsUp("systems_affected", [1, 2, 3, 4, 5, 6, 7, 8])).toBe(true);
    expect(countsUp("Line number", [1, 2, 3, 4, 5, 6, 7, 8])).toBe(false);
    expect(countsUp("systems_affected", [1, 2])).toBe(false);
  });
});

describe("round LM-C182: a limit", () => {
  const CUSTOMS = ["Lodged", "Inspected", "Released"];
  it("is the round number people set, where hardly a case lies between", () => {
    const next = randomly(33), traces = Array.from({ length: 1500 }, (_, index) => {
      const value = Math.round(Math.exp(6 + 4.6 * next())), inspected = next() < (value >= 10_000 ? 0.75 : 0.06);
      return trace(index, START + index * HOUR, { value_eur: String(value) }, [[0, 0], ...(inspected ? [[1, 300 + 200 * next()]] as Step[] : []), [2, 600 + 300 * next()]]);
    });
    expect(short(traces, CUSTOMS).join("\n")).toMatch(/7\d% of the cases with value_eur of 10,000 or more go through “Inspected”/);
  });
});

describe("round LM-C182: a small log", () => {
  const EPISODES = ["Idea", "Guest booked", "Recorded", "Edited", "Published"];
  /** 42 episodes, one every eight days, half of them with a guest to be found first; from the 26th on the editing takes `later` days. */
  const episodes = (later: number) => { const next = randomly(34), days = (typical: number): number => 60 * 24 * Math.round(typical * (0.6 + 0.8 * next())); return Array.from({ length: 42 }, (_, index) =>
    trace(index, START + index * 8 * DAY, {}, [[0, 0], ...(next() < 0.5 ? [[1, days(14)]] as Step[] : []), [2, days(6)], [3, days(index < 25 ? 5 : later)], [4, days(4)]])); };
  it("says since when a wait is longer", () => {
    expect(short(episodes(12), EPISODES).join("\n")).toMatch(/Since \w+ 2026 cases .* 1\d(\.\d)? days between “Recorded” and “Edited”, [45](\.\d)? days before\./);
  });
  it("and nothing where it is not", () => {
    expect(short(episodes(5), EPISODES).join("\n")).not.toContain("Since ");
  });
});

describe("round LM-C182: a wait shorter only beside one that is long", () => {
  const ROOMS = ["Admitted", "Brought in", "Incision"];
  /** Minutes from the theatre to the incision by room; `late`: the share of Theatre 2's that begin an hour late. */
  const rooms = (minutes: Record<string, number>, late: number) => { const next = randomly(35); return Array.from({ length: 1500 }, (_, index) => {
    const names = Object.keys(minutes), room = names[Math.floor(next() * names.length)];
    return trace(index, START + index * HOUR, { Room: room }, [[0, 0], [1, 30], [2, minutes[room] * (0.6 + 0.8 * next()) + (next() < late && room === "Theatre 2" ? 60 : 0)]]);
  }); };
  const said = (minutes: Record<string, number>, late = 0) => { const traces = rooms(minutes, late); return waitStandOuts(traces, attributeBreakdowns(traces), ROOMS).map(({ value, median, othersMedian }) => `${value} ${median > othersMedian ? "longer" : "shorter"}`); };
  it("is told of the slow one alone", () => {
    expect(said({ "Theatre 1": 17, "Theatre 2": 22, "Theatre 3": 17 })).toEqual(["Theatre 2 longer"]);
    expect(said({ "Theatre 1": 17, "Theatre 2": 18, "Theatre 3": 17 }, 0.4).filter((line) => line.endsWith("shorter"))).toEqual([]);
  });
  it("one that is quicker than each of the others is told", () => {
    expect(said({ "Theatre 1": 15, "Theatre 2": 60, "Theatre 3": 58 })).toEqual(["Theatre 1 shorter"]);
  });
});

describe("round LM-C182: two things together", () => {
  const STEPS = ["Lodged", "Documents asked", "Released"];
  const next = randomly(36), traces = Array.from({ length: 1500 }, (_, index) => {
    const broker = ["Nordia", "Kern", "Atlas"][Math.floor(next() * 3)], weight = 10 + Math.floor(next() * 90), asked = next() < (broker === "Nordia" && weight >= 50 ? 0.6 : 0.05);
    return trace(index, START + index * HOUR, { broker, weight: String(weight) }, [[0, 0], ...(asked ? [[1, 300 + 200 * next()]] as Step[] : []), [2, 600 + 300 * next()]]);
  });
  const cases = wholly(logCasesSlices(traces, STEPS)), pair = wholly(combinedCauseSlices(traces, cases, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds)).find(({ causes }) => causes.length === 2)!;
  const request = (keep: boolean, parts = causeParts(pair, traces) ?? undefined): BreakdownFilterRequest => { const ids = Array.from(pair.ids, (index) => traces[index].case_id);
    return { key: "both", level: "case", keep, shown: traces, row: { label: "both", value: "both", cases: ids.length, events: 0, median: null, mean: null, picked: { ids, text: "cases with both" } }, parts }; };
  it("are kept by their columns, which the next log has as well", () => {
    const { filters } = breakdownFilters(null, request(true));
    expect(filters).toMatchObject({ caseAttributeKey: "broker", keepCaseAttributeValues: ["Nordia"], numericAttributeKey: "weight", numericAttributeMin: 50, numericAttributePositive: true });
    expect(filters.numericAttributeMax).toBeUndefined();
    expect(filters.keepCaseIds).toBeUndefined();
    expect(describeFilters(filters)).toHaveLength(2);
  });
  it("by their numbers where the filters cannot say it", () => {
    const ids = pair.ids.length;
    expect(breakdownFilters(null, request(false)).filters.removeCaseIds).toHaveLength(ids);
    expect(breakdownFilters({ caseAttributeKey: "broker", keepCaseAttributeValues: ["Nordia", "Kern"] }, request(true)).filters.keepCaseIds).toHaveLength(ids);
    const [first] = causeParts(pair, traces)!;
    expect(breakdownFilters(null, request(true, [first])).filters.keepCaseIds).toHaveLength(ids);
  });
});
