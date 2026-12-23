import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  attributeBreakdownSlices, attributeBreakdowns, durationStandOutSlices, durationStandOuts, standOutSlices, standOuts, stepStandOutSlices, stepStandOuts,
  waitStandOutSlices, waitStandOuts, wholeLogCountSlices, wholeLogCounts,
} from "../src/attribute-breakdown";
import { caseEndingSlices, caseEndings } from "../src/open-cases";
import { stepDurationStandOutSlices, stepDurationStandOuts } from "../src/path-reasons";
import { findStartSource } from "../src/step-durations";
import { inChunks, inSlices, SLICE_CASES, SLICED_EVENTS, wholly } from "../src/slices";
import { columnBytesPerEvent, columnsPlan, roleColumns, tableColumns, wideLogText } from "../src/own-columns";
import { csvHeaderNames } from "../src/app-logic";
import { AttributeBreakdownPanel } from "../src/components/AttributeBreakdownPanel";
import { xesFurtherAttributes } from "../src/components/LogColumnsLine";
import type { MineraExport, Trace } from "../src/types";

const ACTIVITIES = ["Create order", "Check credit", "Approve", "Change order", "Pick", "Ship", "Invoice", "Payment received"];

/** An order-to-cash log: `cases` cases of 5-8 steps, region and priority per case, a team that changes within cases. */
function orders(cases: number): Trace[] {
  let seed = 33;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const traces: Trace[] = [];
  for (let c = 0; c < cases; c += 1) {
    const region = ["North", "South", "East", "West"][c % 4], priority = random() < 0.5 ? "normal" : "high";
    let time = Date.UTC(2024, 0, 1) + c * 3_600_000;
    const steps = [0, 1, 2, ...(random() < 0.2 ? [3] : []), 4, 5, ...(random() < 0.9 ? [6, 7] : [])];
    traces.push({
      case_id: `SO${c}`,
      events: steps.map(activity => {
        time += (priority === "normal" ? 30 : 8) * 3_600_000 * (0.2 + random());
        return { activity, timestamp: new Date(time).toISOString().slice(0, 19), resource: `u${c % 5}`, attributes: { region, priority, team: `T${Math.floor(random() * 3)}`, amount: String(100 + (c * 37) % 900) } };
      }),
    });
  }
  return traces;
}

describe("round LM-C33: a big log's Event log figures worked out in slices", () => {
  const traces = orders(3000);

  it("answers exactly as the work done at once", async () => {
    const breakdowns = attributeBreakdowns(traces);
    expect(JSON.stringify(await inSlices(attributeBreakdownSlices(traces), undefined, 1))).toBe(JSON.stringify(breakdowns));
    expect(JSON.stringify(wholly(attributeBreakdownSlices(traces, { activity: 2 })))).toBe(JSON.stringify(attributeBreakdowns(traces, { activity: 2 })));
    const whole = wholeLogCounts(traces, breakdowns);
    const sliced = await inSlices(wholeLogCountSlices(traces, breakdowns), undefined, 1);
    expect([...sliced.columns].map(([key, column]) => [key, column.perCase, [...column.values]])).toEqual([...whole.columns].map(([key, column]) => [key, column.perCase, [...column.values]]));
    const part = traces.filter((_, index) => index % 3 === 0), partBreakdowns = attributeBreakdowns(part);
    expect(JSON.stringify(await inSlices(standOutSlices(part, partBreakdowns, whole, ACTIVITIES), undefined, 1))).toBe(JSON.stringify(standOuts(part, partBreakdowns, whole, ACTIVITIES)));
    expect(JSON.stringify(await inSlices(durationStandOutSlices(traces, breakdowns, ACTIVITIES), undefined, 1))).toBe(JSON.stringify(durationStandOuts(traces, breakdowns, ACTIVITIES)));
    expect(JSON.stringify(await inSlices(stepStandOutSlices(traces, ACTIVITIES), undefined, 1))).toBe(JSON.stringify(stepStandOuts(traces, ACTIVITIES)));
    expect(JSON.stringify(await inSlices(waitStandOutSlices(traces, breakdowns, ACTIVITIES), undefined, 1))).toBe(JSON.stringify(waitStandOuts(traces, breakdowns, ACTIVITIES)));
    expect(JSON.stringify(await inSlices(caseEndingSlices(traces, ACTIVITIES), undefined, 1))).toBe(JSON.stringify(caseEndings(traces, ACTIVITIES)));
    // A log with each step's start: the step times' stand-outs too.
    const started = traces.map(trace => ({ ...trace, events: trace.events.map((event, index) => ({ ...event, attributes: { ...event.attributes,
      start_timestamp: new Date(Date.parse(`${event.timestamp}Z`) - (event.attributes!.team === "T1" ? 7_200_000 : 1_800_000) * (1 + index % 2)).toISOString().slice(0, 19) } })) }));
    const source = findStartSource(started)!;
    expect(source).not.toBeNull();
    const own = stepDurationStandOuts(started, ACTIVITIES, source);
    expect(own.length).toBeGreaterThan(0);
    expect(JSON.stringify(await inSlices(stepDurationStandOutSlices(started, ACTIVITIES, source), undefined, 1))).toBe(JSON.stringify(own));
    // The log says something: the figures compared are not empty.
    expect(durationStandOuts(traces, breakdowns, ACTIVITIES).some(item => item.key === "priority")).toBe(true);
  });

  it("offers to pause every so many cases, and stops when asked to", async () => {
    let pauses = 0;
    const work = inChunks(1000, () => undefined);
    while (!work.next().done) pauses += 1;
    expect(pauses).toBe(Math.ceil(1000 / SLICE_CASES) - 1);
    // The counting of 3,000 cases pauses many times (a few milliseconds a slice). Round MV: a log not counted yet, as the answer is kept.
    let steps = 0;
    const counting = attributeBreakdownSlices([...traces]);
    while (!counting.next().done) steps += 1;
    expect(steps).toBeGreaterThan(3000 / SLICE_CASES);
    const stop = new AbortController();
    stop.abort();
    await expect(inSlices(attributeBreakdownSlices([...traces]), stop.signal)).rejects.toThrow("Stopped");
  });

  it("shows a small log's columns at once and a big one's as being counted", () => {
    const small = renderToStaticMarkup(createElement(AttributeBreakdownPanel, { traces: orders(100), activities: ACTIVITIES }));
    expect(small).toContain("Cases by attribute");
    expect(small).toContain("region");
    const big = orders(4000);
    expect(big.reduce((sum, trace) => sum + trace.events.length, 0)).toBeGreaterThanOrEqual(SLICED_EVENTS);
    const counting = renderToStaticMarkup(createElement(AttributeBreakdownPanel, { traces: big, activities: ACTIVITIES }));
    expect(counting).toContain("Counting the 4,000 cases by each of the log&#x27;s other columns…");
    expect(counting).not.toContain("region");
  });
});

describe("round LM-C33: what a further column costs, and wide XES logs", () => {
  it("plans a column by its cells and the texts that are new in it, as the server does since round ML", () => {
    const lines = ["case_id,activity,timestamp,user,a,b"];
    for (let r = 0; r < 100; r += 1) lines.push([`C${r >> 2}`, "X", "2024-01-01 00:00:00", "u", "1", "2"].join(","));
    const names = csvHeaderNames(lines[0], ",");
    const table = tableColumns(lines.join("\n") + "\n", ",", roleColumns({ resourceColumn: "user" }, names), false)!;
    const all = new Set(table.columns.map(column => column.index));
    expect(columnBytesPerEvent(table, all)).toBe(2 * (32 + 384 / 100));
    expect(columnsPlan(table, 1000)(all)).toBe(1000 * (4608 + 2 * (32 + 384 / 100)));
  });

  it("counts an XES log's own and trace attributes for the Event log's offer of fewer", () => {
    const data = {
      event_attributes: ["concept:name", "time:timestamp", "org:resource", "lifecycle:transition", ...Array.from({ length: 10 }, (_, index) => `field_${index}`)].map(key => ({ key, events: 1, distinct_values: 1, values: [] })),
      case_attributes: ["concept:name", "region", "type", "amount"].map(key => ({ key, cases: 1, distinct_values: 1, values: [] })),
    } as unknown as MineraExport;
    expect(xesFurtherAttributes(data)).toBe(13);
    expect(wideLogText(13, 140_000, "attributes")).toBe("It has 13 further attributes, each held for every one of its 140,000 events: leaving out those you do not need makes it open and filter faster.");
    expect(wideLogText(11, 140_000, "attributes")).toBe("");
  });
});
