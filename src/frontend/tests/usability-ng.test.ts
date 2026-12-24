// Round NG: a big log's cases come in a third of the text, what is only asked for later waits until they are shown, and
// "In short" is worked out by itself behind everything else.
import { afterEach, describe, expect, it, vi } from "vitest";
import { caseSearchIndex, caseSearchIndexSlices, searchCases } from "../src/app-logic";
import { attributeBreakdownSlices, listSeparator } from "../src/attribute-breakdown";
import { dottedColorColumns, dottedColorColumnSlices } from "../src/dotted-chart";
import { comingTraces, CompactCases, loadTraces, loadedTraces, markLiveTraces, retainTraces, traceLoad } from "../src/mine-traces";
import { inSlices, SlicesStopped, wholly, type Slices } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";
import { warmLaterSlices, warmTraceSlices } from "../src/warm-traces";

const RUN = "0123456789abcdef";
const read = (...lines: string[]) => {
  const cases = new CompactCases(3);
  cases.add(`{"family":"ANALYSIS_TRACES","run_id":"${RUN}","shape":"compact","traces":[\n${lines.join(",\n")}\n]}`);
  expect(cases.end()).toBe(true);
  return cases.traces;
};
const COLUMNS = '{"columns":[["Team","Cost","Note"],["Tool"]]}';

describe("cases whose events say a value once", () => {
  it("reads a number as so many values of the event before", () => {
    const traces = read(COLUMNS, '{"case_id":"1","events":[[0,"t1","Ann",null,0,"North","5",null],[1,"t2",null,null,0,1,"7",1],[1,"t3",null,"complete",0,3],[2,"t4"],[2,"t5",null,null,1,"Saw"],[0,"t6",null,null,0,"South","","x"]]}',
      '{"columns":[["Tool"]]}', '{"case_id":"2","attributes":{"Region":"East"},"events":[[0,"t7",null,null,0,"Axe"]]}');
    expect(traces).toEqual([
      { case_id: "1", events: [
        { activity: 0, timestamp: "t1", resource: "Ann", attributes: { Team: "North", Cost: "5", Note: null } },
        { activity: 1, timestamp: "t2", attributes: { Team: "North", Cost: "7", Note: null } },
        { activity: 1, timestamp: "t3", lifecycle: "complete", attributes: { Team: "North", Cost: "7", Note: null } },
        { activity: 2, timestamp: "t4" },
        { activity: 2, timestamp: "t5", attributes: { Tool: "Saw" } },
        { activity: 0, timestamp: "t6", attributes: { Team: "South", Cost: "", Note: "x" } },
      ] },
      { case_id: "2", attributes: { Region: "East" }, events: [{ activity: 0, timestamp: "t7", attributes: { Tool: "Axe" } }] },
    ]);
    expect(Object.keys(traces![0].events[1].attributes!)).toEqual(["Team", "Cost", "Note"]);
    // Events that say the same share it.
    expect(traces![0].events[2].attributes).toBe(traces![0].events[1].attributes);
    expect(traces![0].events[1].attributes).not.toBe(traces![0].events[0].attributes);
  });
  it("refuses what does not fit its columns", () => {
    for (const events of [
      '[0,"t1",null,null,0,3]', '[0,"t1",null,null,0,"North","5"]', '[0,"t1",null,null,0,"North","5",null,"more"]', '[0,"t1",null,null,2,"North"]', '[0,"t1",null,null,0]',
      '[0,"t1",null,null,{"Team":"North"}]', '[0,"t1",null,null,1,"Saw"],[0,"t2",null,null,0,3]', '[0,"t1",null,null,1,"Saw"],[0,"t2",null,null,1,2]', '[0,"t1",null,null,1,"Saw"],[0,"t2",null,null,1,0,"Axe"]', '[0,"t1",null,null,1,true]',
    ]) expect(read(COLUMNS, `{"case_id":"1","events":[${events}]}`), events).toBeNull();
    expect(read('{"columns":[["Team",3]]}', '{"case_id":"1","events":[[0,"t1"]]}')).toBeNull();
  });
});

const NAMES = ["Open", "Check", "Close"];
const cases = (count: number): Trace[] => Array.from({ length: count }, (_, index) => ({
  case_id: `C${(index * 7919) % count}`,
  events: NAMES.map((_, step) => ({ activity: step, timestamp: `2024-01-0${1 + step} 08:00:00`, resource: `Ann ${index % 3}`, attributes: { Team: `Team ${index % 4}`, Policy: `PL-${index}` } })),
}));

describe("what is asked for later", () => {
  it("lists the cases without their search texts, and finds the same", () => {
    const early = cases(500), late = cases(500);
    wholly(warmTraceSlices(early, NAMES));
    const index = caseSearchIndex(early, NAMES);
    expect(index.map(({ trace }) => trace.case_id).slice(0, 3)).toEqual(["C0", "C1", "C2"]);
    expect(wholly(caseSearchIndexSlices(early, NAMES))).toBe(index);
    wholly(warmLaterSlices(late, NAMES));
    expect(caseSearchIndex(late, NAMES).map(({ key, text }) => [key, text])).toEqual(index.map(({ key, text }) => [key, text]));
    expect(searchCases(index, "pl-17").length).toBe(11);
    expect(index[0].text).toContain("ann ");
  });
  it("goes on with the columns to colour by where the work on them stopped", () => {
    const traces = cases(1000), begun = dottedColorColumnSlices(traces);
    begun.next();
    expect(dottedColorColumns(traces).map(({ label, values }) => [label, values])).toEqual([["Step", 0], ["Resource", 3], ["Team", 4]]);
    expect(wholly(begun)).toBe(dottedColorColumns(traces));
  });
  it("tells dates and lists as before", () => {
    const column = (values: string[]) => wholly(attributeBreakdownSlices(values.map((value, index): Trace => ({ case_id: `${index}`, events: [{ activity: 0, timestamp: "2024-01-01 08:00:00" }], attributes: { Due: value } })))).find(({ key }) => key === "Due")!;
    const days = Array.from({ length: 100 }, (_, index) => `2024-0${1 + index % 9}-${10 + index % 19}`), some = (others: number) => [...new Set(days)].map((day, index) => index < others ? `later ${index}` : day);
    const all = some(0).length;
    expect(column(some(Math.floor(all / 10))).dates).toBe(true);
    expect(column(some(Math.floor(all / 10) + 1)).dates).toBe(false);
    expect(listSeparator([["a", 5], ["b", 4], ["a, b", 3], ["b, a", 1]])).toBe(", ");
    expect(listSeparator([["a", 5], ["b", 4], ["c", 3]])).toBeNull();
  });
});

describe("work nobody waits for", () => {
  const steps = function* (name: string, count: number, said: string[]): Slices<string> { for (let at = 0; at < count; at++) { said.push(name); yield; } return name; };
  it("rests while other work is under way, and then ends", async () => {
    const said: string[] = [], quiet = inSlices(steps("quiet", 20, said), undefined, 0, true);
    const asked = inSlices(steps("asked", 20, said), undefined, 0);
    expect(await Promise.all([quiet, asked])).toEqual(["quiet", "asked"]);
    const last = said.lastIndexOf("asked");
    expect(said.slice(0, last).filter((name) => name === "quiet").length).toBeLessThanOrEqual(1);
    expect(said.filter((name) => name === "quiet")).toHaveLength(20);
  });
  it("stops while it rests, and goes on after work that failed or was stopped", async () => {
    const stop = new AbortController(), stopQuiet = new AbortController();
    const endless = inSlices((function* (): Slices<void> { for (;;) yield; })(), stop.signal, 0);
    const quiet = inSlices(steps("quiet", 5, []), stopQuiet.signal, 0, true), later = inSlices(steps("later", 5, []), undefined, 0, true);
    stopQuiet.abort();
    await expect(quiet).rejects.toBeInstanceOf(SlicesStopped);
    stop.abort();
    await expect(endless).rejects.toBeInstanceOf(SlicesStopped);
    await expect(inSlices((function* (): Slices<void> { yield; throw new Error("broken"); })(), undefined, 0)).rejects.toThrow("broken");
    await expect(later).resolves.toBe("later");
  });
});

describe("the models wait for the cases on their way", () => {
  afterEach(() => { retainTraces(null); vi.unstubAllGlobals(); });
  it("knows whether the cases of a log are coming", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(`{"family":"ANALYSIS_TRACES","source_id":"7","run_id":"${RUN}","trace_count":1,"event_count":1,"shape":"compact","traces":[\n{"case_id":"1","events":[[0,"2024-01-01 08:00:00"]]}\n]}`, { status: 200 })));
    const data = { dataset: "a.csv", trace_count: 1, event_count: 1, source_id: "7", activities: [{ name: "Open" }], edges: [], variants: [], trace_summary: { traces: "on_demand", trace_count: 1, event_count: 1, run_id: RUN } } as unknown as MineraExport;
    markLiveTraces(data);
    expect(comingTraces(data)).toBeNull();
    const load = loadTraces(data), coming = comingTraces(data);
    expect(coming).toBeInstanceOf(Promise);
    expect(comingTraces({ ...data, trace_summary: { ...data.trace_summary! } })).toBeNull();
    await coming; await load;
    expect(comingTraces(data)).toBeNull();
    expect(loadedTraces(traceLoad(data))).toHaveLength(1);
  });
});
