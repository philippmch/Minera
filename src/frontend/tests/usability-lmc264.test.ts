// Round LM-C264: bookings still to come and guests who never came, a map that opens with all its steps, what follows on a deposit not paid
// or a room changed, appointments missed at some hours, and an average that a few long cases make.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { milestoneColumns, milestonePlan, milestoneText, withMilestoneSteps } from "../src/csv-milestones";
import { fewMake, halfWords } from "../src/group-overview";
import { plainText } from "../src/log-parts";
import { FOLDED_WHOLE, mapInDirection, mapInRoom, modelLayouts } from "../src/model-layouts";
import { DID_NOT_COME } from "../src/not-come";
import { logCasesSlices } from "../src/over-time";
import { inShort, reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { extraStepTable, skippedStepSlices } from "../src/skipped-steps";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

/** What the report finds in cases made of these steps. */
function findingsOf(names: readonly string[], traces: readonly Trace[]) {
  const paths = new Map<string, number>(), people = new Map<string, number>(), last = new Map<number, number>();
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); paths.set(path, (paths.get(path) ?? 0) + 1); last.set(events.at(-1)!.activity, (last.get(events.at(-1)!.activity) ?? 0) + 1); for (const { resource } of events) if (resource) people.set(resource, (people.get(resource) ?? 0) + 1); }
  const count = (step: number) => traces.reduce((sum, { events }) => sum + events.filter(({ activity }) => activity === step).length, 0), edges = new Map<string, number>();
  for (const { events } of traces) events.forEach(({ activity }, at) => { if (at) { const key = `${events[at - 1].activity},${activity}`; edges.set(key, (edges.get(key) ?? 0) + 1); } });
  const data = { dataset: "made.csv", trace_count: traces.length, event_count: names.reduce((sum, _, step) => sum + count(step), 0), traces, resources: { resources: [...people].map(([name, event_count]) => ({ name, event_count })) },
    edges: [...edges].map(([key, count]) => { const [source, target] = key.split(",").map(Number); return { source, target, count }; }),
    activities: names.map((name, step) => ({ name, count: count(step), start_count: step ? 0 : traces.length, end_count: last.get(step) ?? 0, rework_cases: 0 })),
    variants: [...paths].sort((a, b) => b[1] - a[1]).map(([path, count]) => ({ activities: path.split(",").map(Number), count })) } as unknown as MineraExport;
  const findings = wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
  return { data, told: reportSections(findings).flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map(plainText) : [])), lines: inShort(findings).shown.map(({ text }) => plainText(text)) };
}
const casesOfLog = (traces: readonly Trace[], names: readonly string[]) => wholly(logCasesSlices(traces, names, null));
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6, 8);
type Step = readonly [activity: number, time: number, who?: string];
/** A case of those of its steps that were done before the log ends. */
const made = (id: number, steps: readonly Step[], ends = Infinity, attributes: Record<string, string> = {}) => ({ case_id: `C${id}`, attributes, events: steps.filter(([, time]) => time < ends).map(([activity, time, resource]) => ({ activity, resource: resource ?? null, timestamp: new Date(time).toISOString(), attributes: {} })) }) as unknown as Trace;
const has = (lines: readonly string[], like: RegExp) => lines.filter((line) => like.test(line));

const MINUTE = 60_000;

describe("round LM-C264: a row per booking", () => {
  const HEAD = ["Reservation", "Channel", "Booked on", "Arrival", "Departure", "Cancelled on", "Status"], STEPS = ["Booked on", "Arrival", "Departure", "Cancelled on"];
  const two = (value: number) => String(value).padStart(2, "0"), day = (at: number) => { const date = new Date(at); return `${date.getUTCFullYear()}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())} ${two(date.getUTCHours())}:${two(date.getUTCMinutes())}`; };
  const EXPORTED = START + 100 * DAY;
  /** Booked over 100 days, each to arrive 30 days later for three nights. */
  const rows = Array.from({ length: 200 }, (_, at) => {
    const booked = START + at * 12 * HOUR, arrival = booked + 30 * DAY, departure = arrival + 3 * DAY, off = at % 10 === 3, missed = at % 10 === 7;
    const status = off ? "Cancelled" : arrival > EXPORTED ? "Reserved" : departure > EXPORTED ? "In house" : missed ? "No-show" : "Checked out";
    return [`R-${1000 + at}`, ["Web", "Phone"][at % 2], day(booked), day(arrival), day(departure), off ? day(booked + 2 * DAY) : "", status];
  });
  const written = (table: readonly string[][], steps = STEPS) => { const columns = milestoneColumns(HEAD, table)!; return withMilestoneSteps([HEAD, ...table].map((row) => row.join(",")).join("\n"), ",", milestonePlan(HEAD, columns, steps)).trim().split("\n"); };
  const stepsOf = (lines: readonly string[], id: string) => { const at = lines[0].split(",").indexOf("Activity"); return lines.filter((line) => line.startsWith(`${id},`)).map((line) => line.split(",").slice(at, at + 2)); };
  const first = (status: string) => rows.find((row) => row[6] === status)!;

  it("makes no steps of a stay that is still to come", () => {
    const lines = written(rows), latest = Math.max(...lines.slice(1).map((line) => Date.parse(`${line.split(",").at(-1)!.replace(" ", "T")}Z`)));
    expect(stepsOf(lines, first("Reserved")[0]).map(([step]) => step)).toEqual(["Booked"]);
    expect(stepsOf(lines, first("In house")[0]).map(([step]) => step)).toEqual(["Booked", "Arrival"]);
    expect(stepsOf(lines, first("Checked out")[0]).map(([step]) => step)).toEqual(["Booked", "Arrival", "Departure"]);
    expect(latest).toBeLessThanOrEqual(EXPORTED);
  });
  it("has who never came as a step at the time they were expected", () => {
    const missed = first("No-show");
    expect(stepsOf(written(rows), missed[0])).toEqual([["Booked", missed[2]], ["No-show", missed[3]]]);
  });
  it("says so under the columns, only of dates that are steps", () => {
    const columns = milestoneColumns(HEAD, rows)!, text = milestoneText(columns, STEPS);
    expect(text).toContain("“Arrival”, “Departure” of rows with Status “Reserved” are still to come, and are no step.");
    expect(text).toContain("“Departure” of rows with Status “In house” is still to come, and is no step.");
    expect(text).toContain("Rows with Status “No-show” have the step “No-show” at the time they were expected");
    expect(milestoneText(columns, ["Booked on", "Cancelled on"])).not.toMatch(/still to come|expected/);
  });
  it("reads quoted rows as the others", () => {
    const quoted = rows.map((row) => row.map((value, at) => at === 1 ? `"${value}, direct"` : value));
    expect(stepsOf(written(quoted).map((line) => line.replace(/"[^"]*"/, "x")), first("Reserved")[0]).map(([step]) => step)).toEqual(["Booked"]);
  });
  it("keeps every date where the bookings of one spring are listed after their stays", () => {
    const over = rows.map((row) => row[6] === "Reserved" || row[6] === "In house" ? [...row.slice(0, 6), "Checked out"] : row);
    expect(milestoneColumns(HEAD, over)?.planned?.ahead).toEqual([]);
    expect(stepsOf(written(over), first("Reserved")[0]).map(([step]) => step)).toEqual(["Booked", "Arrival", "Departure"]);
    const open = over.map((row) => row[6] === "No-show" ? [...row.slice(0, 6), "Checked out"] : row);
    expect(milestoneColumns(HEAD, open)?.planned).toBeUndefined();
  });
  it("knows who did not come in other words, and nobody else", () => {
    for (const text of ["No-show", "no show", "Did not attend", "didn't show up", "DNA", "Nicht erschienen", "Niet verschenen"]) expect(DID_NOT_COME.test(text), text).toBe(true);
    for (const text of ["Attended", "Showed up", "Cancelled", "Shown", "Not paid", "Reserved", "Show"]) expect(DID_NOT_COME.test(text), text).toBe(false);
  });
});

describe("round LM-C264: a map that opens with all its steps", () => {
  const NAMES = ["Application received", "File checked", "Documents asked for", "Documents received", "Assessed", "Interview planned", "Interview missed", "Interview held", "Admitted", "Fee invoiced", "Reminder sent", "Fee paid", "Enrolled", "Rejected"];
  const log = (names: readonly string[], variants: readonly (readonly [number, readonly number[]])[]) => {
    const activities = names.map((name) => ({ name, count: 0, start_count: 0, end_count: 0 })), edges = new Map<string, { source: number; target: number; count: number }>();
    for (const [count, steps] of variants) {
      steps.forEach((id, i) => { activities[id].count += count; if (i) { const key = `${steps[i - 1]}>${id}`, held = edges.get(key) ?? { source: steps[i - 1], target: id, count: 0 }; held.count += count; edges.set(key, held); } });
      activities[steps[0]].start_count += count; activities[steps[steps.length - 1]].end_count += count;
    }
    return { dataset: "t", trace_count: variants.reduce((sum, [count]) => sum + count, 0), event_count: 1, activities, edges: [...edges.values()], variants: variants.map(([count, own]) => ({ count, activities: own })) } as unknown as MineraExport;
  };
  const long = log(NAMES, [[600, [0, 1, 4, 5, 7, 8, 9, 11, 12]], [300, [0, 1, 2, 3, 4, 5, 7, 8, 9, 11, 12]], [120, [0, 1, 4, 5, 6, 7, 8, 9, 10, 11, 12]], [200, [0, 1, 4, 13]]]), short = log(NAMES.slice(0, 3), [[90, [0, 1, 2]], [10, [0, 1]]]);
  const WIDTH = 640, HEIGHT = 768, stage = (height: number) => { const context = { font: "", measureText: (text: string) => ({ width: text.length * 6 }) }; vi.stubGlobal("document", { createElement: () => ({ getContext: () => context }) }); vi.stubGlobal("window", { innerHeight: height }); };
  beforeEach(() => stage(HEIGHT));
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

  it("goes on in lines from left to right where nobody chose, and all of it can be read then", () => {
    const map = mapInDirection(long, undefined, { free: WIDTH });
    expect(map.across && map.folded).toBe(true); expect(map.nodes).toHaveLength(NAMES.length);
    expect(map.fit.w).toBeLessThanOrEqual(WIDTH * FOLDED_WHOLE);
    expect(mapInRoom(long).fit.h).toBeGreaterThan(map.fit.h);
  });
  it("runs from top to bottom where that was chosen, or where it can be read whole", () => {
    expect(mapInDirection(long, undefined, null).across).toBeFalsy();
    expect(mapInDirection(short, undefined, { free: WIDTH }).across).toBeFalsy();
    stage(5000);
    expect(mapInDirection(short, undefined, { free: WIDTH }).across).toBeFalsy();
  });
  it("stays as it is while steps are left out", () => {
    const layouts = modelLayouts(long);
    expect(layouts.processMap(undefined, 100, { free: WIDTH }).across).toBe(true);
    expect(layouts.processMap(undefined, 30, { free: WIDTH }).across).toBe(true);
    expect(modelLayouts(long).processMap(undefined, 30, { free: WIDTH }).across).toBeFalsy();
    expect(layouts.processMap().across).toBeFalsy();
  });
  it("remembers a direction only once it was chosen", async () => {
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); }, removeItem: (key: string) => { stored.delete(key); } });
    vi.stubGlobal("window", { innerHeight: HEIGHT, localStorage: globalThis.localStorage });
    const { DIRECTION_KEY, setMapAcross, setMapWidth } = await import("../src/map-direction");
    setMapWidth(900); expect(stored.get(DIRECTION_KEY)).toBeUndefined();
    setMapAcross(false); expect(stored.get(DIRECTION_KEY)).toBe("down");
    setMapAcross(true, 900); expect(stored.get(DIRECTION_KEY)).toBe("across");
  });
});

describe("round LM-C264: what follows on what", () => {
  const found = (traces: readonly Trace[], names: readonly string[]) => wholly(skippedStepSlices(casesOfLog(traces, names), null));
  const STAY = ["Booked", "Deposit paid", "Checked in", "Room changed", "Complaint", "Checked out", "No-show"];
  const stays = (() => { const luck = dice(89); return Array.from({ length: 3000 }, (_, index) => {
    const start = START + 300 * luck() * DAY, arrival = start + (15 + 10 * luck()) * DAY, paid = luck() < 0.7, moved = luck() < 0.08, steps: Step[] = [[0, start], ...(paid ? [[1, start + DAY]] : []) as Step[]];
    if (luck() < (paid ? 0.015 : 0.11)) return made(index, [...steps, [6, arrival]]);
    return made(index, [...steps, [2, arrival], ...(moved ? [[3, arrival + 5 * HOUR]] : []) as Step[], ...(luck() < (moved ? 0.4 : 0.04) ? [[4, arrival + 20 * HOUR]] : []) as Step[], [5, arrival + 3 * DAY]]);
  }); })();

  it("tells who never comes without a deposit, though that is only one in ten", () => {
    expect(has(findingsOf(STAY, stays).lines, /^Where “Deposit paid” is left out, 1\d% of the cases go on to “No-show”, otherwise [12]%/)).toHaveLength(1);
  });
  it("tells what a step after another one leads to", () => {
    expect(has(findingsOf(STAY, stays).lines, /% of the cases with “Room changed” after “Checked in” go on to “Complaint”, [345]% of those without it/)).toHaveLength(1);
    const extra = found(stays, STAY).filter((item) => item.extra);
    expect(extra.some(({ after, step, then }) => after && step === 3 && then === 4)).toBe(true);
    expect(JSON.stringify(extraStepTable(extra, STAY))).toContain("after “Checked in”");
  });
  it("does not tell the way a process is laid out", () => {
    const names = ["Received", "Diagnosed", "Part ordered", "Part arrived", "Repaired"], luck = dice(97);
    const traces = Array.from({ length: 1500 }, (_, index) => { const start = START + 300 * luck() * DAY, part = luck() < 0.3; return made(index, [[0, start], [1, start + DAY], ...(part ? [[2, start + 1.2 * DAY], ...(luck() < 0.96 ? [[3, start + 6 * DAY]] : []) as Step[]] : []) as Step[], [4, start + 8 * DAY]]); });
    expect(found(traces, names).filter(({ extra }) => extra)).toEqual([]);
  });

  const orders = (last: string) => { const luck = dice(101), names = ["Ordered", "Paid", "On back-order", "Shipped", last]; return { names, traces: Array.from({ length: 2500 }, (_, index) => {
    const start = START + 300 * luck() * DAY, waits = luck() < 0.12, steps: Step[] = [[0, start], [1, start + HOUR], ...(waits ? [[2, start + DAY]] : []) as Step[]];
    return made(index, [...steps, waits && luck() < 0.25 ? [4, start + 9 * DAY] : [3, start + (waits ? 12 : 2) * DAY]]); }) }; };
  it("tells after which step alone orders are cancelled, but not that only what was looked at is declined", () => {
    const cancelled = orders("Cancelled by customer"), declined = orders("Declined");
    expect(has(findingsOf(cancelled.names, cancelled.traces).lines, /^2\d% of the cases with “On back-order” after “Paid” go on to “Cancelled by customer”, none of those without it/)).toHaveLength(1);
    expect(found(declined.traces, declined.names).filter(({ extra }) => extra)).toEqual([]);
  });
});

describe("round LM-C264: missed at some hours", () => {
  const NAMES = ["Invited", "Interview held", "Interview missed", "Decided"];
  const interviews = (friday: number) => { const luck = dice(103); return Array.from({ length: 4000 }, (_, index) => {
    const week = Math.floor(48 * luck()), weekday = Math.floor(5 * luck()), hour = 9 + Math.floor(8 * luck()), at = Date.UTC(2025, 0, 6 + 7 * week + weekday, hour, Math.floor(60 * luck())), missed = luck() < (weekday === 4 && hour >= 13 ? friday : 0.05);
    return made(index, [[0, at - (8 + 4 * luck()) * DAY], [missed ? 2 : 1, at], [3, at + (3 + 2 * luck()) * DAY]]); }); };
  it("tells the afternoon on which more of them are missed", () => {
    expect(has(findingsOf(NAMES, interviews(0.28)).told, /“Interview missed” comes instead of “Interview held” \d\d% of the times on a Friday after 1[23]:00, \d% at other times\./).length).toBeGreaterThan(0);
  });
  it("tells none where they are missed alike", () => {
    expect(has(findingsOf(NAMES, interviews(0.05)).told, /comes instead of/)).toEqual([]);
  });
});

describe("round LM-C264: an average that a few long cases make", () => {
  const NAMES = ["Call", "Wrap-up", "Rings again"];
  const calls = (again: number) => { const luck = dice(107); return Array.from({ length: 4000 }, (_, index) => {
    const start = START + 300 * luck() * DAY, topic = ["Contract", "Refund", "Outage"][Math.floor(3 * luck())], late = topic === "Contract" && start > START + 200 * DAY;
    return made(index, [[0, start], [1, start + (8 + 4 * luck()) * MINUTE], ...(luck() < (late ? again : 0.08) ? [[2, start + (1 + luck()) * DAY]] : []) as Step[]], Infinity, { topic }); }); };
  it("says that half of the calls take as long as ever", () => {
    const { told } = findingsOf(NAMES, calls(0.4));
    expect(has(told, /topic “Contract” take .* hours longer: .* before\. Half of them still take 1\d minutes or less; the average comes from those that take far longer\./).length).toBeGreaterThan(0);
  });
  it("only where the average is far from them, and they did not change with it", () => {
    expect(fewMake([100, 200], [90, 95])).toBe(false); expect(fewMake([1000, 9000], [100, 2000])).toBe(false); expect(fewMake([1000, 9000], [100, 110])).toBe(true); expect(fewMake([1000, 9000], [0, 0])).toBe(false);
    expect(halfWords(60, (seconds) => `${seconds} s`)).toBe(" Half of them still take 60 s or less; the average comes from those that take far longer.");
  });
});
