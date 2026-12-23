// Round MM: big logs are read a slice at a time (tables for Excel, the "why" of a wait, resources, groups, splits), and
// the dotted chart keeps its dots in flat arrays. Every answer is the one a plain reading gives.
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {describe, expect, it, vi} from "vitest";
import {commonPath, commonPathSlices, numericClusterTraits, numericClusterTraitSlices} from "../src/cluster-overview";
import {RawJsonDetails} from "../src/components/RawJsonDetails";
import {buildDottedChart, dotsOf, dottedKeys, type DottedColorBy, type DottedOrder} from "../src/dotted-chart";
import {groupWork, groupWorkSlices} from "../src/group-work";
import {logClock, logClockSlices, parseInstant} from "../src/log-clock";
import {pathWaitReasons, pathWaitReasonSlices} from "../src/path-reasons";
import {resourceWork, resourceWorkSlices} from "../src/resource-work";
import {zipBlob} from "../src/sheet-export";
import {inSlices, type Slices} from "../src/slices";
import {caseDurationTable, caseDurationTableSlices} from "../src/stat-tables";
import {workOverTime, workSplit, workSplitSlices, type WorkSplitBy} from "../src/work-over-time";
import type {MineraExport, Trace} from "../src/types";

const STEPS = ["Create", "Check", "Pay", "Close"], TEAMS = ["North", "South", "West"], PEOPLE = ["Ann", "Bob", "Cem", "Dee"];

/** Cases with times out of order, unreadable times, empty values and cases without any time. */
function cases(count: number): Trace[] {
  let state = 7;
  const next = (below: number) => {state = (state * 1103515245 + 12345) % 2147483648; return Math.floor(state / 2147483648 * below);};
  return Array.from({length: count}, (_, index) => {
    let time = Date.UTC(2024, 0, 1) + next(200) * 86_400_000;
    return {
      case_id: `C${index}`,
      attributes: {region: next(9) ? TEAMS[next(3)] : ""},
      events: Array.from({length: 1 + next(7)}, () => {
        time += (next(12) - 1) * 3_600_000 * (1 + next(30));
        return {
          activity: next(4), resource: next(8) ? PEOPLE[next(4)] : null,
          timestamp: index % 41 === 40 ? "" : next(25) ? new Date(time).toISOString() : "not a time",
          attributes: next(10) ? {team: TEAMS[next(3)], amount: String(next(3))} : {},
        };
      }),
    };
  }) as unknown as Trace[];
}

/** The answer of sliced work and how often it paused. */
function counted<T>(work: Slices<T>): {value: T; pauses: number} {
  for (let pauses = 0; ; pauses++) {
    const step = work.next();
    if (step.done) return {value: step.value, pauses};
  }
}

describe("the dotted chart's flat arrays", () => {
  /** The chart as one object per dot, read plainly. */
  function plainly(traces: readonly Trace[], order: DottedOrder) {
    const rows = traces.map((trace, index) => {
      const dots = trace.events.map((event, at) => ({time: parseInstant(event.timestamp), activity: event.activity, index: at})).filter(dot => dot.time !== null) as {time: number; activity: number; index: number}[];
      const times = dots.map(dot => dot.time);
      return {trace: index, dots, first: Math.min(...times), last: Math.max(...times)};
    }).filter(row => row.dots.length);
    rows.sort((a, b) => order === "duration" ? (b.last - b.first) - (a.last - a.first) || a.first - b.first : order === "end" ? a.last - b.last || a.first - b.first : a.first - b.first);
    return {
      events: rows.flatMap((row, index) => row.dots.map(dot => ({row: index, time: dot.time, activity: dot.activity, trace: row.trace, index: dot.index, offset: dot.time - row.first}))),
      minTime: Math.min(...rows.map(row => row.first)), maxTime: Math.max(...rows.map(row => row.last)),
      rowCount: rows.length, maxOffset: Math.max(...rows.map(row => row.last - row.first)), rowTraces: rows.map(row => row.trace),
    };
  }
  const traces = cases(400);
  it.each(["start", "duration", "end"] as const)("hold the same dots by %s", order => {
    const chart = buildDottedChart(traces, order), expected = plainly(traces, order);
    expect(chart.events).toEqual(expected.events);
    expect({minTime: chart.minTime, maxTime: chart.maxTime, rowCount: chart.rowCount, maxOffset: chart.maxOffset, rowTraces: chart.rowTraces})
      .toEqual({minTime: expected.minTime, maxTime: expected.maxTime, rowCount: expected.rowCount, maxOffset: expected.maxOffset, rowTraces: expected.rowTraces});
    expect(dotsOf(chart).count).toBe(expected.events.length);
  });
  it("name each dot's colour", () => {
    const chart = buildDottedChart(traces, "duration");
    const value = (by: DottedColorBy, dot: {trace?: number; index?: number; activity: number}) => {
      const trace = traces[dot.trace!], event = trace.events[dot.index!];
      return (by.kind === "step" ? STEPS[dot.activity] : by.kind === "resource" ? event.resource : by.kind === "case" ? trace.attributes?.[by.key] : event.attributes?.[by.key]) || "(none)";
    };
    for (const by of [{kind: "step"}, {kind: "resource"}, {kind: "event", key: "team"}, {kind: "case", key: "region"}] as DottedColorBy[]) {
      const {keys, labels} = dottedKeys(chart, traces, by, STEPS);
      expect(Array.from(keys, key => labels[key])).toEqual(chart.events.map(dot => value(by, dot)));
      if (by.kind !== "step") expect(labels).toEqual([...new Set(labels)].sort((a, b) => a.localeCompare(b)));
    }
  });
  it("are empty for a log without times", () => {
    const chart = buildDottedChart(traces.filter((_, index) => index % 41 === 40));
    expect(chart).toEqual({events: [], minTime: 0, maxTime: 0, rowCount: 0});
    expect(dotsOf(chart).count).toBe(0);
  });
});

describe("work done in slices", () => {
  const traces = cases(1500), work = workOverTime(traces, "week")!;
  const durations = traces.map((trace, index) => ({caseId: trace.case_id, events: trace.events.length, seconds: index * 7 % 1000}));
  it("pauses on the way and answers as at once", () => {
    // Round NA: who worked how much is counted once a log, so the slices are asked of a list of their own.
    const pairs: [Slices<unknown>, unknown][] = [
      [resourceWorkSlices([...traces], STEPS), resourceWork(traces, STEPS)],
      [groupWorkSlices(traces, "team"), groupWork(traces, "team")],
      [pathWaitReasonSlices(traces, STEPS, 0, 1), pathWaitReasons(traces, STEPS, 0, 1)],
      [caseDurationTableSlices(traces, durations, null), caseDurationTable(traces, durations, null)],
      ...([{kind: "step"}, {kind: "resource"}, {kind: "event", key: "team"}, {kind: "case", key: "region"}] as WorkSplitBy[])
        .map((by): [Slices<unknown>, unknown] => [workSplitSlices(traces, work, by, STEPS), workSplit(traces, work, by, STEPS)]),
    ];
    for (const [slices, whole] of pairs) {
      const {value, pauses} = counted(slices);
      expect(value).toEqual(whole);
      expect(pauses).toBeGreaterThan(5);
    }
  });
  it("reads a log's clock on the way", () => {
    const zoned = cases(1000).map((trace, index) => ({...trace, events: trace.events.map(event => ({...event, timestamp: event.timestamp!.replace("Z", index % 3 ? "+01:00" : "+02:00")}))}));
    const {value, pauses} = counted(logClockSlices(zoned));
    expect(pauses).toBeGreaterThan(5);
    expect(value.label).toBe("+01:00/+02:00");
    expect(logClock(zoned)).toBe(value);
    expect(logClock(zoned.map(trace => ({...trace})))).toEqual(value);
  });
  it("counts resources and splits as a plain count does", () => {
    const people = resourceWork(traces, STEPS);
    for (const name of PEOPLE) expect(people.get(name)!.cases).toBe(traces.filter(trace => trace.events.some(event => event.resource === name)).length);
    const split = workSplit(traces, work, {kind: "case", key: "region"}, STEPS);
    const timed = traces.filter(trace => trace.events.some(event => parseInstant(event.timestamp) !== null));
    split.labels.forEach((label, part) => expect(split.totals[part].cases).toBe(timed.filter(trace => (trace.attributes?.region || "(none)") === label).length));
  });
  it("lets the page answer in between", async () => {
    vi.useRealTimers();
    let turns = 0, going = true;
    const tick = () => {if (going) {turns++; setTimeout(tick, 0);}};
    setTimeout(tick, 0);
    await inSlices(resourceWorkSlices([...traces], STEPS), undefined, 0);
    going = false;
    expect(turns).toBeGreaterThan(0);
  });
});

describe("groups of similar cases", () => {
  const traces = cases(1200), data = {activities: STEPS.map(name => ({name}))} as unknown as MineraExport;
  const clusters = [0, 1, 2].map(group => traces.map((_, index) => index).filter(index => index % 3 === group));
  const ids = traces.map(trace => trace.case_id);
  it("read all their most common paths in one pass", () => {
    const groups = clusters.map(members => members.map(index => ids[index]));
    const {value, pauses} = counted(commonPathSlices(data, traces, [...groups, [], ["nobody"]]));
    expect(value).toEqual([...groups.map(group => commonPath(data, traces, group)), null, null]);
    expect(value[0]!.count).toBeGreaterThan(1);
    expect(pauses).toBeGreaterThan(5);
    expect(counted(commonPathSlices(data, [], groups)).value).toEqual([null, null, null]);
  });
  it("read their numbers in slices", () => {
    const priced = traces.map((trace, index) => ({...trace, attributes: {...trace.attributes, price: index % 11 ? String(index % 3 * 100 + index % 7) : ""}})) as unknown as Trace[];
    const {value, pauses} = counted(numericClusterTraitSlices(["trace:price", "event:amount"], clusters, ids, priced));
    expect(value).toEqual(numericClusterTraits(["trace:price", "event:amount"], clusters, ids, priced));
    expect(value[2][0]).toMatchObject({name: "price", scope: "case"});
    expect(pauses).toBeGreaterThan(5);
  });
  it("print the raw answer only when it is opened", () => {
    const text = vi.fn(() => "[1]");
    expect(renderToStaticMarkup(createElement(RawJsonDetails, {summary: "Native data", text}))).toBe("<details><summary>Native data</summary></details>");
    expect(text).not.toHaveBeenCalled();
    expect(renderToStaticMarkup(createElement(RawJsonDetails, {summary: "Native data", text: "[1]"}))).toContain("<pre>[1]</pre>");
  });
});

describe("a big part of a workbook", () => {
  it("is compressed a megabyte at a time and unpacks to the same text", async () => {
    const row = (n: number) => `<row r="${n}"><c><is><t>Größe ${n} – ✓</t></is></c></row>`;
    const pieces = Array.from({length: 60}, (_, piece) => Array.from({length: 1000}, (_, n) => row(piece * 1000 + n)).join(""));
    const bytes = new Uint8Array([1, 2, 3]), zip = new Uint8Array(await (await zipBlob([{name: "a.xml", data: [pieces[0], bytes, ...pieces.slice(1)]}, {name: "b.xml", data: ["b"]}])).arrayBuffer());
    const view = new DataView(zip.buffer), name = view.getUint16(26, true), stored = view.getUint32(18, true), start = 30 + name;
    const plain = new Uint8Array(await new Response(new Blob([zip.slice(start, start + stored)]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer());
    const encoder = new TextEncoder(), expected = new Uint8Array(await new Blob([encoder.encode(pieces[0]), bytes, encoder.encode(pieces.slice(1).join(""))]).arrayBuffer());
    expect(view.getUint32(22, true)).toBe(expected.length);
    expect(plain.every((byte, index) => byte === expected[index])).toBe(true);
    expect(view.getUint32(start + stored, true)).toBe(0x04034b50);
  });
});
