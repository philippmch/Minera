// Round LM-C320: promised times held to the delivery, times that were measured, readings beside their result, a deadline an extension moved, and what was given up.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, deadlineName, stepsNamedLike } from "../src/attribute-breakdown";
import { givenUpSooner, saysOutcome } from "../src/case-columns";
import { guessLifecycleColumn } from "../src/csv-column-guess";
import { milestoneColumns, milestonePlan, withMilestoneSteps } from "../src/csv-milestones";
import { caseEndings } from "../src/open-cases";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";
import { isGivenUp, stepGivenUp } from "../src/verdict-words";

const BEGIN = Date.parse("2025-03-03T08:00:00Z"), MINUTE = 60_000, at = (minutes: number) => new Date(BEGIN + minutes * MINUTE).toISOString();
/** A log of cases: each its steps (name, minute) with the attributes of the case and of each step. */
type Row = { steps: readonly (readonly [string, number, Record<string, string>?])[]; attributes?: Record<string, string> };
function logOf(rows: readonly Row[]): { names: string[]; traces: Trace[] } {
  const names = [...new Set(rows.flatMap(({ steps }) => steps.map(([name]) => name)))];
  return { names, traces: rows.map(({ steps, attributes = {} }, id) => ({ case_id: `c${id}`, attributes, events: steps.map(([name, minute, own]) => ({ activity: names.indexOf(name), timestamp: at(minute), attributes: own ?? {} })) }) as unknown as Trace) };
}
const columnsOf = (rows: readonly Row[]) => { const { traces } = logOf(rows); return new Map(attributeBreakdowns(traces).map((entry) => [entry.key, entry.restates])); };
/** Numbers without an order, the same each time. */
const noise = (id: number, salt = 1) => ((id * 7919 + salt * 104_729) % 1009) / 1009;

describe("round LM-C320: a promised time", () => {
  const STEPS = ["Created", "Accepted", "Ready", "Picked up", "Delivered"];
  it("is kept by the delivery where somebody brings it", () => {
    for (const name of ["promised_at", "PromisedAt", "Promised time", "Zugesagt am"]) expect(stepsNamedLike(name, STEPS), name).toEqual([false, false, false, false, true]);
    expect(stepsNamedLike("promised", ["Bestellt", "Fertig", "Ausgeliefert"])).toEqual([false, false, true]);
  });
  it("is kept by what is ready where nobody does, or where the name says so", () => {
    expect(stepsNamedLike("Promised for", ["Received", "Ready", "Collected"])).toEqual([false, true, false]);
    expect(stepsNamedLike("Promised ready", STEPS)).toEqual([false, false, true, false, false]);
    expect(stepsNamedLike("promised_at", ["Created", "Ready", "Delivered to reception"])).toEqual([false, true, false]);
  });
  it("of a decision is kept by the decision", () => {
    expect(deadlineName("Uiterste beslisdatum")).toBe(true);
    expect(stepsNamedLike("Uiterste beslisdatum", ["Aanvraag ontvangen", "Besluit genomen", "Verzonden"])).toEqual([false, true, false]);
    expect(stepsNamedLike("Decide by", ["Received", "Decision made", "Sent"])).toEqual([false, true, false]);
  });
});

describe("round LM-C320: how long something took", () => {
  /** Calls: every fourth is hung up while it waits, and has a hold of 0 as many others have. */
  const calls = (names: { queue: string; hold: string }) => Array.from({ length: 200 }, (_, id): Row => {
    const gone = id % 4 === 0, waits = (4 + Math.floor(36 * noise(id))) / 4, held = gone || id % 3 === 0 ? 0 : 20 + Math.round(60 * noise(id, 3));
    return { steps: [["Call", id * 30], ["Queued", id * 30 + 1], ...(gone ? [] : [["Answered", id * 30 + 1 + waits] as const]), ["Over", id * 30 + 1 + waits + 5 * noise(id, 5)]], attributes: { [names.queue]: String(Math.round(60 * waits)), [names.hold]: String(held), agents: String(Math.round(60 * noise(id, 9))) } };
  });
  it("is no reason for how long it took, whatever its unit", () => {
    const columns = columnsOf(calls({ queue: "QueueDuration", hold: "HoldDuration" }));
    expect([columns.get("QueueDuration"), columns.get("HoldDuration"), columns.get("agents")]).toEqual(["duration", "duration", undefined]);
    expect(columnsOf(calls({ queue: "wait_time", hold: "Hold time" })).get("Hold time")).toBe("duration");
  });
  it("is one where it was agreed on, or a number of something else", () => {
    const columns = columnsOf(calls({ queue: "Planned duration", hold: "Discount" }));
    expect([columns.get("Planned duration"), columns.get("Discount")]).toEqual([undefined, undefined]);
  });
  it("why a call was over is what came of it", () => {
    expect(["DisconnectReason", "cancel_reason", "Hangup cause", "Closure code"].map(saysOutcome)).toEqual([true, true, true, true]);
    expect(["Return reason", "Reason for contact", "Disconnected line"].map(saysOutcome)).toEqual([false, false, false]);
  });
});

describe("round LM-C320: a reading beside its result", () => {
  const samples = (value: (id: number, bad: boolean) => number, words: readonly [string, string] = ["Pass", "OOS"], column = "Outcome") => Array.from({ length: 160 }, (_, id): Row => {
    const bad = id % 8 === 0;
    return { steps: [["Receive", id * 60], ["Run", id * 60 + 10, { Value: value(id, bad).toFixed(1), [column]: words[Number(bad)] }], ...(bad ? [["Investigate", id * 60 + 40] as const] : []), ["Approve", id * 60 + 60 + 9 * noise(id)]] };
  });
  it("says no more than the result where its limits give it, below, above or on both sides", () => {
    expect(columnsOf(samples((id, bad) => bad ? 88 + 6 * noise(id) : 96 + 8 * noise(id))).get("Value")).toBe("result");
    expect(columnsOf(samples((id, bad) => bad ? 106 + 6 * noise(id) : 96 + 8 * noise(id))).get("Value")).toBe("result");
    expect(columnsOf(samples((id, bad) => bad ? (id % 16 ? 88 : 107) + 4 * noise(id) : 96 + 8 * noise(id))).get("Value")).toBe("result");
    expect(columnsOf(samples((id, bad) => bad ? 88 + 6 * noise(id) : 96 + 8 * noise(id), ["Passed", "Failed"], "Check")).get("Value")).toBe("result");
  });
  it("is a reason where good and bad ones have the same numbers, or the column beside it is no result", () => {
    expect(columnsOf(samples((id, bad) => (bad ? 92 : 96) + 8 * noise(id))).get("Value")).toBeUndefined();
    expect(columnsOf(samples((id, bad) => bad ? 88 + 6 * noise(id) : 96 + 8 * noise(id), ["Assay", "Dissolution"], "Test")).get("Value")).toBeUndefined();
  });
});

describe("round LM-C320: what was given up on the way", () => {
  it("is known by its words", () => {
    expect(["Cancelled", "Withdrawn", "storniert", "Aborted by user"].map(isGivenUp)).toEqual([true, true, true, true]);
    expect(["Order cancelled", "OrderCancelled", "order.cancelled", "Cancel order", "Refused", "Cancellation fee paid"].map(stepGivenUp)).toEqual([true, true, true, true, false, false]);
    expect([givenUpSooner("status", "cancelled", 7, 33), givenUpSooner("status", "cancelled", 40, 33), givenUpSooner("Reason", "cancelled", 7, 33), givenUpSooner("status", "refused", 7, 33)]).toEqual([true, false, false, false]);
  });
});

/** What the report finds in a log. */
function findingsOf(rows: readonly Row[]) {
  const { names, traces } = logOf(rows), count = (which: (steps: readonly number[]) => boolean) => traces.filter(({ events }) => which(events.map(({ activity }) => Number(activity)))).length, ways = new Map<string, number>(), edges = new Map<string, number>();
  for (const { events } of traces) { const way = events.map(({ activity }) => Number(activity)); ways.set(way.join(), (ways.get(way.join()) ?? 0) + 1); way.slice(1).forEach((step, place) => edges.set(`${way[place]},${step}`, (edges.get(`${way[place]},${step}`) ?? 0) + 1)); }
  const data = { dataset: "log", activities: names.map((name, step) => ({ name, count: count((way) => way.includes(step)), start_count: count((way) => way[0] === step), end_count: count((way) => way.at(-1) === step) })), edges: [...edges].map(([pair, own]) => ({ source: Number(pair.split(",")[0]), target: Number(pair.split(",")[1]), count: own })),
    trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0), variants: [...ways].map(([way, own]) => ({ count: own, activities: way.split(",").map(Number) })) } as unknown as MineraExport;
  return { names, found: wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never)) };
}
describe("round LM-C320: the findings", () => {
  const orders = (last: string) => Array.from({ length: 300 }, (_, id): Row => {
    const off = id % 5 === 0;
    return { steps: [["Created", id * 60], ["Accepted", id * 60 + 2 + 2 * noise(id)], ...(off ? [[last, id * 60 + 7 + 4 * noise(id, 2)] as const] : [["Ready", id * 60 + 20 + 6 * noise(id, 3)] as const, ["Delivered", id * 60 + 35 + 15 * noise(id, 4)] as const])], attributes: { status: off ? last.toLowerCase() : "delivered" } };
  });
  it("do not say so by a status that no step repeats either", () => {
    const longer = (status: string) => findingsOf(orders("Closed").map((row) => ({ ...row, attributes: { ...row.attributes, status: row.attributes!.status === "closed" ? status : "done" } }))).found.longer.map(({ value }) => value);
    expect(longer("cancelled")).not.toContain("cancelled");
    expect(longer("refused")).toContain("refused");
  });
  it("do not say that what was cancelled took less time, but that what was refused did", () => {
    const ends = (last: string) => { const { names, found } = findingsOf(orders(last)); return found.byStep.filter(({ kind }) => kind === "ends").map(({ step }) => names[step]); };
    expect(ends("Cancelled")).not.toContain("Cancelled");
    expect(ends("Refused")).toContain("Refused");
  });
  it("do not take a deadline a step moved for what led to it", () => {
    const DAY = 1440, permits = (label: string) => findingsOf(Array.from({ length: 300 }, (_, id): Row => {
      const longer = id % 4 === 0, from = 2 * id * DAY;
      return { steps: [["Received", from], ["Checked", from + 5 * DAY], ...(longer ? [["Term extended", from + 9 * DAY] as const] : []), ["Decided", from + 20 * DAY]], attributes: { [label]: at(from + (longer ? 98 : 40) * DAY + 15 * noise(id) * DAY).slice(0, 10) } };
    })).found.farAhead;
    expect(permits("Latest day")).toEqual([]);
    // What is no deadline may be what leads to a step.
    expect(permits("Opening day")).toMatchObject([{ step: 2, below: false }]);
  });
});

describe("round LM-C320: a visit that went well", () => {
  /** Places visited for a complaint, then again: those that failed always, of those that passed every other one, months later. */
  const DAY = 1440, visits = (passed: string, failed: string, again = 1) => { const { names, traces } = logOf(Array.from({ length: 200 }, (_, id): Row => {
    const fails = id % 3 === 0, from = id * DAY;
    return { steps: [["License", from, { Results: passed }], ["Complaint", from + 30 * DAY, { Results: fails ? failed : passed }], ...(fails && id % 12 < 12 * again || !fails && id % 2 ? [["Re-inspection", from + 45 * DAY, { Results: passed }] as const] : [])] };
  })); return caseEndings(traces, names).stopped?.ids.length ?? 0; };
  it("is no early stop, where a place that failed is visited again", () => {
    expect(visits("Pass", "Fail")).toBe(0);
  });
  it("is one where the results say nothing of it, or many that failed are not visited again", () => {
    expect(visits("Pass", "Pass")).toBeGreaterThan(40);
    expect(visits("Pass", "Fail", 0.75)).toBeGreaterThan(40);
    expect(visits("Visited", "Seen")).toBeGreaterThan(40);
    expect(visits("Fail", "Pass")).toBeGreaterThan(40);
  });
});

describe("round LM-C320: a list of building permits", () => {
  const NAMES = ["Permit Number", "Permit Type", "Current Status", "Current Status Date", "Filed Date", "Issued Date", "Completed Date"], day = (days: number) => at(days * 1440).slice(0, 10);
  /** Every seventh is withdrawn, those issued last are not completed; the last rows (beyond a sample) are filed only. */
  const permits = Array.from({ length: 80 }, (_, id) => {
    const filed = id, issued = id + 20 + Math.floor(9 * noise(id)), done = issued + 50 + Math.floor(40 * noise(id, 2)), row = (status: string, now: number, ...own: string[]) => [`20230${1000 + id}`, id % 2 ? "alteration" : "new", status, day(now), day(filed), ...own];
    return id >= 77 ? row("filed", filed, "", "") : id % 7 === 3 ? row("withdrawn", id + 30, "", "") : id % 9 === 4 ? row("issued", issued, day(issued), "") : row("complete", done, day(issued), day(done));
  });
  const columns = milestoneColumns(NAMES, permits.slice(0, 70))!, steps = columns.dates.filter((date) => date.step).map((date) => date.name);
  const lines = withMilestoneSteps([NAMES, ...permits].map((row) => row.join(",")).join("\n"), ",", milestonePlan(NAMES, columns, steps)).trim().split("\n").map((line) => line.split(","));
  const stepAt = lines[0].indexOf("Activity"), of = (id: number) => lines.filter(([permit]) => permit === permits[id][0]).map((line) => line[stepAt]);
  it("is withdrawn once, on its day, and filed once", () => {
    expect(steps).toContain("Current Status Date");
    expect(of(3)).toEqual(["Filed", "withdrawn"]);
    expect(of(79)).toEqual(["Filed"]);
    expect(of(0)).toEqual(["Filed", "Issued", "Completed"]);
  });
  it("has a status that says how the permit stands, not whether a step begins", () => {
    const names = lines[0], rows = lines.slice(1).filter((row) => /^(?:complete|withdrawn)$/.test(row[2])), taken = new Set(["Permit Number", "Activity", "Timestamp"]);
    expect(guessLifecycleColumn(names, rows, taken, "Permit Number")).toBeUndefined();
    expect(guessLifecycleColumn(["Permit Number", "Activity", "Phase"], [["1", "A", "start"], ["1", "A", "complete"], ["2", "A", "start"], ["2", "A", "complete"]], taken, "Permit Number")).toBe("Phase");
    expect(guessLifecycleColumn(["Permit Number", "Activity", "Transition"], [["1", "A", "start"], ["1", "B", "start"], ["2", "A", "complete"], ["2", "B", "complete"]], taken, "Permit Number")).toBe("Transition");
  });
});
