// Round LM-C167: opening a log while another tab opens one, how long the cases take that get to the end, how cases end beside a target.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { attributeBreakdowns, durationStandOutTable, durationStandOutSlices, logStartSource, waitStandOuts, waitStandOutTable } from "../src/attribute-breakdown";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { machineBeside, resourceBeside } from "../src/csv-column-guess";
import { endBoardSentences, toldOfEnds, type EndBoard } from "../src/how-they-end";
import { numbersInOrder, otherNumbersWords, type OtherNumber } from "../src/numbers-in-order";
import { plainText } from "../src/log-parts";
import { stepDurationStandOuts, stepDurationStandOutTable } from "../src/path-reasons";
import { mineActiveDataset, MINE_BUSY_MESSAGE } from "../src/api";
import { startingChoice, type Grouping } from "../src/case-groups";
import { Kpis, kpiBaseline } from "../src/components/Kpis";
import { fetchMineProgress, mineWaitText, parseMineProgress, waitForOtherMine } from "../src/mine-progress";
import { alwaysThere, type OutcomeStandOut } from "../src/outcomes";
import { reachedStatSlices } from "../src/open-cases";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const busy = () => json(503, { family: "MINE_BUSY", canceling: false, retry_after_seconds: 5 }), other = { family: "MINE_PROGRESS", running: true, request_matches: false, stage: "Reading", stage_index: 1, elapsed_seconds: 65, canceling: false }, idle = { family: "MINE_PROGRESS", running: false };

describe("round LM-C167: a log opened while another tab opens one", () => {
  it("waits for it, without sending the file again meanwhile, and then opens", async () => {
    vi.useFakeTimers();
    const mines = [busy(), json(400, { error: "CSV column not found: case_id" })], progress = [other, other, other, idle], asked: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (path: string) => { asked.push(path); return path === "/api/mine" ? mines.shift()! : json(200, progress.shift()); }));
    const outcome = expect(mineActiveDataset(new File(["x"], "log.csv"))).rejects.toThrow("CSV column not found");
    await vi.advanceTimersByTimeAsync(5000);
    await outcome;
    expect(asked).toEqual(["/api/mine", ...Array(4).fill("/api/mine-progress"), "/api/mine"]);
  });
  it("waits again where a third tab was quicker", async () => {
    vi.useFakeTimers();
    const mines = [busy(), busy(), busy(), json(400, { error: "no" })];
    vi.stubGlobal("fetch", vi.fn(async (path: string) => path === "/api/mine" ? mines.shift()! : json(200, idle)));
    const outcome = expect(mineActiveDataset(new File(["x"], "log.csv"))).rejects.toThrow("no");
    await vi.advanceTimersByTimeAsync(5000);
    await outcome;
    expect(mines).toEqual([]);
  });
  it("gives up after half an hour, and stops at once when canceled", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(async (path: string) => path === "/api/mine" ? busy() : json(200, other)));
    const late = expect(mineActiveDataset(new File(["x"], "log.csv"))).rejects.toThrow(MINE_BUSY_MESSAGE);
    await vi.advanceTimersByTimeAsync(1_801_000);
    await late;
    const stop = new AbortController(), canceled = expect(mineActiveDataset(new File(["x"], "log.csv"), {}, stop.signal)).rejects.toThrow("stop");
    await vi.advanceTimersByTimeAsync(2000);
    stop.abort(new Error("stop"));
    await canceled;
  });
  it("says so while it waits, and only then", async () => {
    const progress = parseMineProgress(other);
    expect(mineWaitText(progress)).toBeNull();
    let said: string | null = null;
    vi.stubGlobal("fetch", vi.fn(async () => { said = mineWaitText(progress); return json(200, idle); }));
    expect(await waitForOtherMine()).toBe(true);
    expect(said).toBe("Waiting for a log that is being opened in another tab or window (1:05 so far). This one opens right after it.");
    expect(mineWaitText(progress)).toBeNull();
    expect(await fetchMineProgress(null)).toEqual({ running: false });
  });
});

const NAMES = ["Account created", "Email confirmed", "Details filled in", "Identity checked", "Plan active"], HOUR = 3_600_000, DAY = 24 * HOUR;
/** 1,000 sign-ups over 100 days, 15 of each hundred leave at each step; an hour to each of the first ones, then two days and an hour. */
function signUps(): Trace[] {
  let seed = 7; const next = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  return Array.from({ length: 1000 }, (_, index) => {
    const events: object[] = []; let at = Date.UTC(2026, 0, 1) + (index / 10) * DAY;
    for (let step = 0; step < NAMES.length; step++) { events.push({ activity: step, timestamp: new Date(at).toISOString() }); if (step === 4 || next() < 0.15) break; at += step === 2 ? 2 * DAY : HOUR; }
    return { case_id: `U${index}`, events };
  }) as unknown as Trace[];
}
function asExport(traces: readonly Trace[]): MineraExport {
  const of = (which: (trace: Trace) => number | undefined) => NAMES.map((_, step) => traces.filter((trace) => which(trace) === step).length), ends = of((trace) => trace.events.at(-1)?.activity), spans = traces.map(({ events }) => (Date.parse(events.at(-1)!.timestamp) - Date.parse(events[0].timestamp)) / 1000).sort((a, b) => a - b);
  return { trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0), activities: NAMES.map((name, step) => ({ id: step, name, count: 1, start_count: 0, end_count: ends[step] })), variants: [], edges: [], traces,
    performance: { case_duration: { count: traces.length, total: 0, mean: 1, median: spans[spans.length >> 1], min: 0, max: spans.at(-1) } } } as unknown as MineraExport;
}

describe("round LM-C167: the figure above a log people drop out of", () => {
  const traces = signUps(), whole = asExport(traces), figures = (data: MineraExport, baseline: ReturnType<typeof kpiBaseline>, filtered: boolean) => renderToStaticMarkup(createElement(Kpis, { data, baseline, filtered, logSpan: [Date.UTC(2026, 0, 1), Date.UTC(2026, 3, 13)] }));
  it("is how long those take that get to its end", () => {
    const found = wholly(reachedStatSlices(traces, NAMES))!;
    expect(found.name).toBe("Plan active");
    expect(found.stats.median).toBe(51 * 3600);
    const html = figures(whole, kpiBaseline(whole), false);
    expect(html).toContain("median time to the end");
    expect(html).toContain("cases that get to “Plan active”; the ");
    expect(html).not.toContain("median case duration");
  });
  it("is held against the same figure once filtered to those that get there, and is the plain one of those that leave", () => {
    const baseline = kpiBaseline(whole);
    figures(whole, baseline, false);
    expect(baseline.reached).toEqual({ name: "Plan active", median: 51 * 3600 });
    const ended = figures(asExport(traces.filter(({ events }) => events.length === 5)), baseline, true);
    expect(ended).toContain("median time to the end");
    expect(ended).not.toContain("unfiltered 2");
    expect(figures(asExport(traces.filter(({ events }) => events.length === 2)), baseline, true)).toContain("median case duration");
  });
  it("is the plain one where cases get to the end as a rule", () => {
    const most = traces.filter(({ events }, index) => events.length === 5 || index % 20 === 0);
    expect(figures(asExport(most), kpiBaseline(asExport(most)), false)).toContain("median case duration");
  });
});

describe("round LM-C167: what is told first", () => {
  it("is in the report how the cases end, also beside a target; Compare begins with the target", () => {
    const groups = [{ id: "a", given: 1, cases: 60 }, { id: "b", given: 2, cases: 40 }], groupings = [{ id: "duration", groups: [{ id: "over 5" }, { id: "within 5" }] }, { id: "end", groups }] as unknown as Grouping[], none = { by: null, a: null, b: null, since: null } as unknown as Parameters<typeof startingChoice>[1];
    expect(startingChoice(groupings, none).by).toBeNull();
    expect(startingChoice(groupings, none, true).by).toBe("end");
  });
  it("is no step that all cases with a value take", () => {
    const item = (held: number, othersHeld: number) => ({ key: "category", label: "category “VPN”", step: 3, held, cases: 300, othersHeld, others: 1000 }) as unknown as OutcomeStandOut;
    expect(alwaysThere(item(300, 120))).toBe(true);
    expect(alwaysThere(item(200, 120))).toBe(false);
    // All the others take it and these do not: that is news.
    expect(alwaysThere(item(200, 1000))).toBe(false);
  });
});

describe("round LM-C167: the machine a step is done on", () => {
  const names = ["Auftrag", "Arbeitsgang", "Maschine", "Ende", "Werkstoff"];
  const rows = Array.from({ length: 40 }, (_, index) => { const order = Math.floor(index / 4), step = index % 4; return [`FA${7300 + order}`, ["Sägen", "Fräsen", "Prüfen", "Verpacken"][step], ["SG-1", `CNC-${1 + order % 3}`, "QS-1", "VP-1"][step], `${10 + order}.06.2026 1${step}:00`, order % 2 ? "Alu" : "Stahl"]; });
  it("is the resource of a table that names nobody", () => {
    expect(guessedCsvRoles(names, rows)).toMatchObject({ caseColumn: "Auftrag", activityColumn: "Arbeitsgang", resourceColumn: "Maschine" });
    expect(resourceBeside(names, rows, { caseColumn: "Auftrag", activityColumn: "Arbeitsgang", timestampColumn: "Ende" })).toBe("Maschine");
  });
  it("is not where someone is named, where each step has its one machine, or where it is the case's", () => {
    const roles = { caseColumn: "Auftrag", activityColumn: "Arbeitsgang", timestampColumn: "Ende" };
    expect(guessedCsvRoles([...names, "Bearbeiter"], rows.map((row, index) => [...row, ["Kim", "Lou", "Max"][index % 3]])).resourceColumn).toBe("Bearbeiter");
    expect(machineBeside(names, rows.map((row) => row.map((cell, at) => at === 2 ? `M-${row[1]}` : cell)), roles)).toBeNull();
    expect(machineBeside(names, rows.map((row) => row.map((cell, at) => at === 2 ? `M-${row[0]}` : cell)), roles)).toBeNull();
    expect(machineBeside(["Auftrag", "Arbeitsgang", "Machine type", "Ende", "Werkstoff"], rows, roles)).toBeNull();
  });
});

describe("round LM-C167: the larger the batch, the longer the step", () => {
  interface Item { value: string; median: number; column?: string; numbers?: readonly OtherNumber<Item>[]; }
  const placed = ({ value, median, column = "Quantity" }: Item) => ({ place: column, value, label: value, median }), hours = (seconds: number) => `${seconds / 3600}h`;
  const of = (...pairs: [string, number][]): Item[] => pairs.map(([value, took]) => ({ value, median: took * 3600 }));
  it("is one finding, with the times of the others by their number", () => {
    const told = numbersInOrder([...of(["250", 13], ["100", 5], ["10", 1]), { value: "7", median: 9, column: "Shift" }, ...of(["25", 2])], placed);
    expect(told.map(({ value }) => value)).toEqual(["250", "7"]);
    expect(otherNumbersWords(told[0].numbers!, hours)).toBe("1h with 10, 2h with 25 and 5h with 100");
    expect(told[1].numbers).toBeUndefined();
  });
  it("is not told of numbers in no order, of two, or of words", () => {
    for (const items of [of(["250", 13], ["100", 1], ["10", 5]), of(["250", 13], ["10", 1]), of(["Large", 13], ["Medium", 5], ["Small", 1])]) expect(numbersInOrder(items, placed)).toEqual(items);
  });
  const MINUTE = 60_000, sizes = [10, 25, 50, 100, 250], minutes = [40, 60, 100, 150, 330];
  const orders = (work: boolean): Trace[] => Array.from({ length: 300 }, (_, index) => {
    const size = sizes[index % 5], jitter = 0.7 + (index * 7919 % 101) / 150, begin = Date.UTC(2026, 2, 2, 6) + index * 3 * HOUR, took = minutes[index % 5] * MINUTE * jitter;
    const at = (time: number) => new Date(time).toISOString(), event = (activity: number, start: number, end: number) => ({ activity, timestamp: at(end), attributes: { Quantity: String(size), ...(work ? { start_timestamp: at(start) } : {}) } });
    return { case_id: `O${index}`, attributes: {}, events: [event(0, begin, begin + 10 * MINUTE), event(1, begin + 20 * MINUTE, begin + 20 * MINUTE + took), event(2, begin + 30 * MINUTE + took, begin + 40 * MINUTE + took)] } as unknown as Trace;
  });
  it("takes one line among the steps and the waits, and a row for each number in Excel", () => {
    const steps = ["Saw", "Mill", "Pack"], timed = orders(true), plain = orders(false);
    const work = stepDurationStandOuts(timed, steps, logStartSource(timed)!).filter(({ reason }) => reason.name === "Quantity");
    expect(work.length).toBe(1);
    // Round LM-C204: a step's own time as what one piece takes.
    expect(work[0].reason.pace!.each / 60).toBeGreaterThan(1);
    expect([...stepDurationStandOutTable(work, steps).rows].length).toBe(1);
    const waits = waitStandOuts(plain, attributeBreakdowns(plain), steps).filter(({ key }) => key === "Quantity");
    expect(waits.filter(({ step }) => step === 1).length).toBe(1);
    expect(waits.find(({ step }) => step === 1)!.numbers!.length).toBeGreaterThanOrEqual(2);
    expect([...waitStandOutTable(waits, steps).rows].length).toBeGreaterThan(waits.length);
  });
});

describe("round LM-C167: a log people drop out of", () => {
  it("tells how long the cases with a value take of those that get to the end", () => {
    const signups = Array.from({ length: 400 }, (_, index) => {
      const family = index % 2 === 0, steps = index % 20 < 10 ? 2 : 4, slow = family ? 3 : 1, begin = Date.UTC(2026, 0, 1) + index * HOUR, jitter = (index * 37 % 60) * 60_000;
      return { case_id: `S${index}`, attributes: { plan: family ? "Family" : "Single" }, events: Array.from({ length: steps }, (_, at) => ({ activity: at, timestamp: new Date(begin + jitter + at * slow * DAY + (at && jitter)).toISOString(), attributes: {} })) } as unknown as Trace;
    }), left = new Set(signups.filter(({ events }) => events.length === 2).map(({ case_id }) => case_id));
    const told = (leftOff: ReadonlySet<string> | null) => wholly(durationStandOutSlices(signups, attributeBreakdowns(signups), NAMES, 5, undefined, undefined, function* () { return leftOff; })).find(({ key }) => key === "plan")!;
    const all = told(null), reached = told(left);
    expect(all.reached).toBeUndefined();
    expect(reached.reached).toBe(true);
    expect(reached.cases + reached.others).toBe(200);
    expect(Math.round(Math.max(reached.median, reached.othersMedian) / 86_400)).toBe(9);
    expect([...durationStandOutTable([reached]).rows][0]).toContain("the other cases, of those that get to the end");
  });
  const board = { ends: [{ id: "4", name: "Plan active", step: 4 }, { id: "2", name: "Details filled in", step: 2 }], all: { name: "", over: 200, cases: [150, 50] }, running: 0, periods: [], changes: [], together: [], tooLong: null, told: [[0, 1]],
    values: [{ by: "case:amount", column: "amount", id: "a", name: "35,000 or more", words: "cases with amount of 35,000 or more", over: 100, cases: [60, 40], apart: [-1, 1], others: { over: 100, cases: [90, 10] } }] } as unknown as EndBoard;
  it("says where cases leave off as such, and elsewhere that they end there", () => {
    expect(plainText(endBoardSentences(board, NAMES)[1])).toBe("40% of the cases with amount of 35,000 or more end with “Details filled in”, 10% of the others.");
    expect(plainText(endBoardSentences(board, NAMES, 4)[1])).toBe("40% of the cases with amount of 35,000 or more leave off after “Details filled in”, 10% of the others.");
  });
  it("does not say the same of another range of the number", () => {
    const item = { label: "amount of 50,000 or more", key: "amount", step: 2, row: { band: { min: 50_000, max: 90_000 } } };
    expect(toldOfEnds(board, item)).toBe(true);
    expect(toldOfEnds(board, { ...item, step: 3 })).toBe(false);
    expect(toldOfEnds(board, { ...item, row: {} })).toBe(false);
    expect(toldOfEnds(board, { ...item, label: "amount of 35,000 or more", row: {} })).toBe(true);
  });
});
