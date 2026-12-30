// Round LM-C178: cases told by how they end where that is what a step says of them, Compare's waits each by itself where more of one group are cancelled, limits told by their own number, and one cause told once.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, breakdownFilters, stepStandOuts, stepStandOutTable, type AttributeValueRow } from "../src/attribute-breakdown";
import { endGrouping } from "../src/case-groups";
import { combinedCauseSlices } from "../src/combined-causes";
import { compareCases, eachTime, eachTimeWhy, type GroupName, type Pair } from "../src/compare";
import { casesOfLogSlices } from "../src/flat-cases";
import { endBoardSentences, endBoardSlices } from "../src/how-they-end";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { outcomeStandOutSlices } from "../src/outcomes";
import { logCasesSlices } from "../src/over-time";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { stepLimitSlices } from "../src/step-limits";
import { calendarSeconds } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2026, 2, 2, 8);
const randomly = (seed: number) => () => { let t = seed += 0x6D2B79F5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
/** A case of steps, each so many days after the one before. */
const trace = (index: number, attributes: Record<string, string>, steps: readonly (readonly [step: number, days: number])[]) => {
  let time = START + index * HOUR;
  return { case_id: `C-${index}`, attributes, events: steps.map(([activity, days]) => ({ activity, timestamp: new Date(time += days * DAY).toISOString(), attributes: {} })) } as unknown as Trace;
};
const logOf = (traces: Trace[], names: readonly string[]) => {
  const paths = new Map<string, number>(), count = (of: (events: Trace["events"]) => number) => traces.reduce((sum, { events }) => sum + of(events), 0);
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); paths.set(path, (paths.get(path) ?? 0) + 1); }
  return { dataset: "x.csv", trace_count: traces.length, event_count: count((events) => events.length), edges: [], traces,
    activities: names.map((name, step) => ({ name, count: count((events) => events.filter(({ activity }) => activity === step).length), start_count: 0, end_count: count((events) => Number(events.at(-1)!.activity === step)) })),
    variants: [...paths].sort(([, a], [, b]) => b - a).map(([path, cases]) => ({ activities: path.split(",").map(Number), count: cases })) } as unknown as MineraExport;
};
const short = (traces: Trace[], names: readonly string[]) => inShort(wholly(reportFindingSlices({ data: logOf(traces, names), traces, working: { on: false, text: "" }, map: null, mapNote: null } as never))).shown.map(({ text }) => plainText(text));

const STAY = ["Booked", "Check-in", "Check-out", "Paid", "Cancelled"];
/** Bookings of a hotel: those of the portal are cancelled more often, or, with `quicker`, come sooner as well. */
const bookings = (quicker = false) => {
  const next = randomly(3);
  return Array.from({ length: 2000 }, (_, index) => {
    const Source = ["Portal", "Phone", "Website"][Math.floor(next() * 3)], ahead = (10 + 20 * next()) * (quicker && Source === "Portal" ? 0.4 : 1);
    return trace(index, { Source }, next() < (Source === "Portal" ? 0.42 : 0.08) ? [[0, 0], [4, ahead * 0.4]] : [[0, 0], [1, ahead], [2, 1 + 4 * next()], [3, 0.2]]);
  });
};

describe("round LM-C178: a step nearly all of whose cases end with it", () => {
  // Round LM-C320: that what was cancelled takes less time is told no more; how many turned the room down still is.
  const NAMES = STAY.map((name) => name === "Cancelled" ? "Turned down" : name);
  it("is told as how they end, with the cases that do", () => {
    const traces = bookings(), items = stepStandOuts(traces, NAMES), cancelled = items.find(({ step }) => step === 4)!;
    expect(cancelled).toMatchObject({ kind: "ends", label: "ending with “Turned down”", cases: traces.filter(({ events }) => events.at(-1)!.activity === 4).length });
    expect(cancelled.median).toBeLessThan(cancelled.othersMedian);
    expect(JSON.stringify(stepStandOutTable(items))).toContain("ending with “Turned down”");
  });
  it("is not told of what was cancelled sooner (round LM-C320)", () => {
    expect(stepStandOuts(bookings(), STAY).find(({ step }) => step === 4)).toBeUndefined();
  });
  it("counts only those that end with it, and stays a step they go through where many go on", () => {
    const next = randomly(5), back = (share: number) => bookings().map((one) => one.events.at(-1)!.activity === 4 && next() < share ? { ...one, events: [...one.events, { ...one.events.at(-1)!, activity: 0 }] } as Trace : one);
    const few = back(0.05), some = stepStandOuts(few, NAMES).find(({ step }) => step === 4)!;
    expect(some).toMatchObject({ kind: "ends", cases: few.filter(({ events }) => events.at(-1)!.activity === 4).length });
    expect(some.ids).toHaveLength(some.cases);
    expect(stepStandOuts(back(0.4), NAMES).find(({ step }) => step === 4)).toMatchObject({ kind: "through", label: "through “Turned down”" });
  });
  it("is kept by the end the filters know, or by its cases where they name another", () => {
    const row = { label: "Cancelled", value: "Cancelled", cases: 2, events: 0, median: null, mean: null, picked: { ids: ["C-1", "C-2"], text: "cases ending with “Cancelled”" } } as AttributeValueRow;
    const request = { key: "concept:name", level: "event" as const, keep: false, row, endsThere: true as const };
    expect(breakdownFilters({ minLength: 2 }, request).filters).toEqual({ minLength: 2, endActivities: ["Cancelled"], endActivitiesPositive: false });
    const beside = breakdownFilters({ endActivities: ["Paid"] }, request).filters;
    expect(beside.endActivities).toEqual(["Paid"]);
    expect(JSON.stringify(beside)).toContain("C-2");
  });
});

describe("round LM-C178: Compare where more of one group are cancelled", () => {
  const names: Pair<GroupName> = [{ short: "Portal", words: "cases with Source “Portal”" }, { short: "Others", words: "the other cases" }];
  const compared = (traces: Trace[], first = "Portal") => compareCases(wholly(casesOfLogSlices(traces, STAY)), Uint8Array.from(traces, ({ attributes }) => (attributes!.Source === "Portal") === (first === "Portal") ? 1 : 2), calendarSeconds)!;
  it("shows how long each wait takes, and says why", () => {
    const found = compared(bookings());
    expect(eachTime(found)).toBe(true);
    expect(eachTimeWhy(found, names)).toBe("More of the cases with Source “Portal” end with “Cancelled” and never come to the waits after it, which an average case would count as time saved. ");
    expect(eachTimeWhy(compared(bookings(), "Others"), [names[1], names[0]])).toMatch(/^More of the cases with Source “Portal” end/);
  });
  it("shows where the time of an average case goes otherwise", () => {
    expect(eachTime(compared(bookings(true)))).toBe(false);
    expect(eachTimeWhy(compared(bookings(true)), names)).toBe("");
    // Picked by that end, it is no reason.
    expect(eachTime(compared(bookings()), 4)).toBe(false);
  });
});

const GRANTS = ["Received", "Checked", "Refused at once", "Committee", "Board", "Granted"];
/** Applications of which a fifth are refused at once, more of the first ones, and of the others the board decides on those from 5,000 on. */
const grants = () => {
  const next = randomly(12);
  return Array.from({ length: 1500 }, (_, index) => {
    const amount = Math.round(100 * Math.exp(8 + 0.9 * Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next()))) / 100, First = next() < 0.5 ? "yes" : "no";
    return trace(index, { Amount: String(amount), First }, next() < (First === "yes" ? 0.35 : 0.04) ? [[0, 0], [1, 2], [2, 1]] : [[0, 0], [1, 2], [3, 5], ...(amount >= 5000 ? [[4, 6 * next()]] as const : []), [5, 1]]);
  });
};

describe("round LM-C178: a limit behind an early refusal", () => {
  it("is told by its own number", () => {
    const traces = grants();
    expect(wholly(stepLimitSlices(traces, { key: "Amount", level: "case" })).jump).toBe(5000);
    expect(wholly(outcomeStandOutSlices(traces, wholly(logCasesSlices(traces, GRANTS)), attributeBreakdowns(traces))).find(({ step }) => step === 4)!.label).toBe("Amount of 5,000 or more");
  });
  it("is not told as two things together with a lower one", () => {
    const traces = grants(), found = wholly(combinedCauseSlices(traces, wholly(logCasesSlices(traces, GRANTS)), attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds));
    expect(found.filter(({ comes }) => comes?.step === 4)).toEqual([]);
  });
});

describe("round LM-C178: a step on the way to where every case comes", () => {
  const JOBS = ["Ordered", "Visited", "Digging", "Activated", "Fault repaired"];
  /** Installations of which some need digging, which takes days, and one in eight a repair days after the activation, `more` of those with digging. */
  const jobs = (more = 0) => { const next = randomly(31), about = (days: number) => -days * Math.log(1 - next()); return Array.from({ length: 1800 }, (_, index) => { const dug = next() < 0.3; return trace(index, {}, [[0, 0], [1, about(3)], ...(dug ? [[2, about(8)]] as const : []), [3, about(0.8)], ...(next() < 0.12 + (dug ? more : 0) ? [[4, about(4)]] as const : [])]); }); };
  const told = (traces: Trace[]) => { const { table, running } = wholly(logCasesSlices(traces, JOBS)); return endBoardSentences(wholly(endBoardSlices(table, running, endGrouping(table, running)!, [{ id: "step", label: "The steps they take", column: false, groups: [] }], UTC_CLOCK, calendarSeconds)), JOBS).map(plainText).filter((line) => line.includes("Digging")); };
  it("does not seem to spare them a repair that comes later", () => {
    expect(told(jobs())).toEqual([]);
  });
  it("is told where they do need it more often", () => {
    expect(told(jobs(0.4)).join()).toMatch(/going through “Digging”/);
  });
});

describe("round LM-C178: the first lines", () => {
  const VISAS = ["Submitted", "Checked", "Interview", "Withdrawn", "Decided"];
  it("say which cases are withdrawn beside which need an interview", () => {
    const next = randomly(9), traces = Array.from({ length: 1500 }, (_, index) => {
      const Type = ["Tourist", "Student", "Business", "Family"][Math.floor(next() * 4)];
      return trace(index, { Type }, next() < (Type === "Business" ? 0.33 : 0.07) ? [[0, 0], [1, 1 + next()], [3, 1 + next()]] : [[0, 0], [1, 1 + next()], ...(Type === "Student" || next() < 0.1 ? [[2, 2 + next()]] as const : []), [4, 3 + next()]]);
    });
    const lines = short(traces, VISAS);
    expect(lines.join("\n")).toMatch(/Type “Student” go through “Interview”/);
    expect(lines[0]).toMatch(/Type “Business” end with “Withdrawn”/);
  });
  it("say once that one carrier denies more", () => {
    const names = ["Complaint", "Answer", "Paid", "Denied", "Voucher"], next = randomly(14), traces = Array.from({ length: 1200 }, (_, index) => {
      const Carrier = ["GLS", "DHL", "UPS"][Math.floor(next() * 3)], one = trace(index, { Carrier }, next() < 0.35 ? [[0, 0], [4, next()]] : [[0, 0], [1, 1 + 2 * next()], [next() < (Carrier === "GLS" ? 0.45 : 0.1) ? 3 : 2, 1 + next()]]);
      return { ...one, events: one.events.map((event, at) => ({ ...event, resource: event.activity === 1 ? Carrier : at === 0 ? "Web" : "Mia" })) } as Trace;
    });
    const lines = short(traces, names).filter((line) => line.includes("GLS"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/Carrier “GLS” .*“Denied”/);
  });
});
