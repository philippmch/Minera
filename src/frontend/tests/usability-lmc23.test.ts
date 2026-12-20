import { describe, expect, it } from "vitest";
import { breakdownFilters } from "../src/attribute-breakdown";
import { describeFilters } from "../src/filter-summary";
import { openCases } from "../src/open-cases";
import type { Trace } from "../src/types";

const ev = (activity: number, ms: number) => ({ activity, timestamp: new Date(ms).toISOString().replace("Z", "+00:00") });
const activities = ["Create", "Check", "Approve", "Ship", "Cancel"];
const HOUR = 3_600_000;
const START = Date.UTC(2024, 0, 1);

// 300 orders, one every 8 hours: Create, Check 2 h later, Approve a day later, Ship a day after that
// (a few minutes apart so medians are not ties). Every 20th is cancelled after Check, which ends it.
// Every 50th (not cancelled) stopped at Check for good. The log is exported at `cut`.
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

describe("Cases still running at the log's end (round LM-C23)", () => {
  it("finds the cases the export cut short, not those that stopped long before or ended for good", () => {
    const cut = lastStart + 3 * HOUR;
    const traces = orders(cut);
    const open = openCases(traces, activities)!;
    expect(open).not.toBeNull();
    // Cases started in the last ~2 days have not shipped yet; o275 (stopped at Check for good) is long before the end.
    const ids = new Set(open.ids);
    expect(ids.has("o299")).toBe(true);
    expect(ids.has("o298")).toBe(true);
    expect(ids.has("o25")).toBe(false);
    expect(ids.has("o275")).toBe(false);
    // Cancelled cases end at Cancel: a usual end, never open.
    expect(ids.has("o280")).toBe(false);
    expect(open.ids.length).toBeGreaterThanOrEqual(5);
    expect(open.ids.length).toBeLessThanOrEqual(8);
    expect(open.end!.steps.map((step) => step.name)).toEqual(expect.arrayContaining(["Approve", "Check"]));
    expect(open.end!.usual).toEqual(["Ship", "Cancel"]);
    // The log's last time (the export came a little after it).
    expect(open.end!.at).toBeGreaterThanOrEqual(lastStart + 2 * HOUR);
    expect(open.end!.at).toBeLessThanOrEqual(cut);
    // Every case starts with Create: none was running before the log begins.
    expect(open.start).toBeNull();
    expect(open.ids).toEqual(open.end!.ids);
    // They look short: under two days so far against two days for the finished orders.
    expect(open.median!).toBeLessThan(open.othersMedian!);
    expect(open.othersMedian! / 3600).toBeGreaterThan(45);
    // Approve goes on to Ship within ~a day: the wait 95 % go on within.
    const approve = open.end!.steps.find((step) => step.name === "Approve")!;
    expect(approve.within / 3600).toBeGreaterThan(23);
    expect(approve.within / 3600).toBeLessThan(25);
  });

  it("finds the cases already running when the log begins (a log exported for a time frame)", () => {
    // The log holds the events from day 10 on: the orders begun before stand at whatever step they had come to.
    const from = START + 240 * HOUR, cut = lastStart + 100 * HOUR;
    const traces = orders(cut).map((trace) => ({ ...trace, events: trace.events.filter((event) => Date.parse(event.timestamp) >= from) })).filter((trace) => trace.events.length > 0) as Trace[];
    const open = openCases(traces, activities)!;
    expect(open.end).toBeNull();
    const ids = new Set(open.start!.ids);
    // o28 began at 224 h: Check (226 h) is before the frame, Approve (250 h) and Ship (274 h) in it.
    expect(ids.has("o28")).toBe(true);
    expect(ids.has("o29")).toBe(true);
    expect(ids.has("o30")).toBe(false);
    expect(open.start!.steps.map((step) => step.name)).toEqual(expect.arrayContaining(["Approve", "Ship"]));
    expect(open.start!.usual).toEqual(["Create"]);
    expect(open.ids).toEqual(open.start!.ids);
    expect(open.median!).toBeLessThan(open.othersMedian!);
  });

  it("finds nothing in a log whose cases all reached their end", () => {
    expect(openCases(orders(lastStart + 100 * HOUR), activities)).toBeNull();
    expect(openCases([], activities)).toBeNull();
  });

  it("measures from the whole log's end in a filtered view", () => {
    const cut = lastStart + 3 * HOUR;
    // The running cases left out: measured from the whole log's end, none of the others is.
    const traces = orders(cut);
    const first = openCases(traces, activities)!;
    const shown = traces.filter((trace) => !first.ids.includes(trace.case_id));
    expect(openCases(shown, activities, [START, first.end!.at])).toBeNull();
  });

  it("leaves them out (or keeps only them) by id, named in the filters", () => {
    const traces = orders(lastStart + 3 * HOUR);
    const open = openCases(traces, activities)!;
    const text = "cases probably still running at the log's end";
    const request = { key: "", level: "case" as const, keep: false, shown: traces, row: { label: text, value: "", picked: { ids: open.ids, text }, cases: open.ids.length, events: 0, median: null, mean: null } };
    const { filters } = breakdownFilters({ startActivities: ["Create"] }, request);
    expect(filters.removeCaseIds).toEqual(open.ids);
    expect(filters.startActivities).toEqual(["Create"]);
    expect(describeFilters(filters).join(" · ")).toContain(`${text} left out (${open.ids.length})`);
    const kept = breakdownFilters(null, { ...request, keep: true }).filters;
    expect(kept.keepCaseIds).toEqual(open.ids);
  });

  it("counts durations by the measure given (working hours)", () => {
    const traces = orders(lastStart + 3 * HOUR);
    const half = openCases(traces, activities, null, (start, end) => (end - start) / 2000)!;
    const calendar = openCases(traces, activities)!;
    expect(half.ids).toEqual(calendar.ids);
    expect(half.othersMedian).toBeCloseTo(calendar.othersMedian! / 2);
  });

  it("is quick on 100,000 cases", () => {
    const many: Trace[] = [];
    for (let index = 0; index < 100_000; index++) {
      const start = START + index * 10 * 60_000;
      many.push({ case_id: `c${index}`, events: [ev(0, start), ev(1, start + HOUR), ev(2, start + 20 * HOUR), ev(3, start + 40 * HOUR)].filter((event) => Date.parse(event.timestamp) <= START + 99_999 * 10 * 60_000) } as unknown as Trace);
    }
    const began = performance.now();
    const open = openCases(many, activities)!;
    expect(performance.now() - began).toBeLessThan(3000);
    // Cases started in the last 40 hours (240) have not shipped.
    expect(open.ids.length).toBeGreaterThan(200);
    expect(open.ids.length).toBeLessThan(260);
  });
});

describe("A due date read against one step (round LM-C23)", () => {
  // 100 orders: Create, Ship a day later (every 4th three days later), Close five days after Create.
  // The promised delivery date is two days after Create: Ship meets it unless late; Close never does.
  const DAY = 24 * HOUR;
  const steps = ["Create", "Ship", "Close", "Remind"];
  const day = (ms: number) => { const date = new Date(ms); return `${String(date.getUTCDate()).padStart(2, "0")}.${String(date.getUTCMonth() + 1).padStart(2, "0")}.${date.getUTCFullYear()}`; };
  const traces = Array.from({ length: 100 }, (_, index) => {
    const start = START + index * DAY + 9 * HOUR;
    const events = [ev(0, start), ...(index % 10 === 9 ? [] : [ev(1, start + (index % 4 === 0 ? 3 : 1) * DAY)]), ev(2, start + 5 * DAY)];
    return { case_id: `d${index}`, attributes: { Delivery: day(start + 2 * DAY) }, events };
  }) as unknown as Trace[];
  const entry = { key: "Delivery", level: "case" as const, perCase: true, dates: true };

  it("reads the date against the case's end by default, and against a step when asked", async () => {
    const { dueDateRows, dueDateStep, dueDateTable } = await import("../src/attribute-breakdown");
    const ends = dueDateRows(traces, entry)!;
    expect(ends.map((row) => row.cases)).toEqual([0, 100]);
    const shipped = dueDateRows(traces, entry, undefined, 1, "Ship")!;
    // 90 cases ship; those shipped three days later (every 4th, not the 10th ones) miss the date.
    const late = traces.filter((_, index) => index % 10 !== 9 && index % 4 === 0).length;
    expect(shipped.map((row) => [row.value, row.cases])).toEqual([["step-by", 90 - late], ["step-after", late], ["step-without", 10]]);
    expect(shipped[0].label).toBe("“Ship” by their Delivery");
    expect(shipped[1].picked!.text).toBe("cases with “Ship” after their Delivery");
    expect(shipped[2].picked!.ids).toContain("d9");
    // Shipped at 09:00 on the day after: 9 hours past a date alone (until the end of its day).
    expect(shipped[1].lateBy).toBe(9 * 3600);
    // "Delivery" is when the order ships.
    expect(dueDateStep(traces, entry, steps)).toBe(1);
    const sheet = dueDateTable("Delivery", shipped, 100);
    const rows = [...sheet.rows];
    expect(rows.map((row) => row[0])).toEqual(["“Ship” by their Delivery", "“Ship” after their Delivery", "Without “Ship”"]);
    expect(rows[1][rows[1].length - 1]).toBe(9);
  });

  it("suggests the step a column's name points to, if most cases reach it", async () => {
    const { dueDateStep } = await import("../src/attribute-breakdown");
    const named = (key: string, names = steps) => dueDateStep(traces.map((trace) => ({ ...trace, attributes: { [key]: trace.attributes!.Delivery } })) as Trace[], { ...entry, key }, names);
    expect(named("Due date")).toBeNull();
    expect(named("Planned ship date")).toBe(1);
    expect(named("Requested delivery date", ["Create", "Dispatch goods", "Close", "Remind"])).toBe(1);
    expect(named("Payment due", ["Create", "Ship", "Close", "Pay invoice"])).toBeNull(); // no case pays
    expect(named("Lieferdatum geplant", ["Auftrag", "Lieferung", "Abschluss", "Mahnung"])).toBe(1);
  });
});
