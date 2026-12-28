// Round PK: what many cases share comes once in an answer and is put back, and where somebody works on the Process map is
// read from the columns of a big log.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { alignDecomposed, alignDfg, alignProcessTree, evaluateModel } from "../src/api";
import { alignmentJson, alignmentReport, alignmentReportBlob, alignmentTables } from "../src/alignment-inspection";
import { NativeResultDetails, RAW_JSON_INLINE_LIMIT } from "../src/components/RawJsonDetails";
import { logOf } from "../src/lean-cases";
import { CompactCases } from "../src/mine-traces";
import { diagnosticRowCount } from "../src/model-diagnostics";
import { nativeJson, parseNativeJson } from "../src/native-json";
import { nativeResponseBlob } from "../src/native-response";
import { expandRepeatedResults } from "../src/repeated-results";
import type { Trace } from "../src/types";
import { workOnMap, type MapWho } from "../src/work-on-map";

const NAMES = ["Order", "Check", "Ship", "Bill"], HOUR = 3_600_000;
type Values = Record<string, string | null>;
interface Told { case_id: string; attributes?: Values; events: { step: number; time: string; who: string | null; layout: number | null; values: Values }[]; }
const LAYOUTS = [["site", "Region", "amount", "zip", "policy", "remark", "begun"], ["team", "site", "zip"], ["late"]];

const random = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
/** Orders: some columns stay the same through a case, one is a case attribute on some, one has an id that begins with a zero. */
const log = (count: number, seed: number): Told[] => {
  const next = random(seed), below = (size: number) => Math.floor(next() * size);
  return Array.from({ length: count }, (_, index) => {
    const site = below(4), amount = 100 + below(4_000), steps = [0, 1, ...(below(3) ? [] : [1]), ...(below(4) ? [2] : []), 3];
    let time = Date.UTC(2025, 0, 6) + index * 4 * HOUR;
    return {
      case_id: `C${index}`, ...(index % 5 ? { attributes: { Region: `Region ${index % 3}`, rank: index % 7 ? `${index % 9}` : `0${index % 9}` } } : {}),
      events: steps.map((step, at) => {
        const from = time += (1 + below(20)) * HOUR, to = time += (1 + below(3)) * HOUR, who = below(6), odd = below(40);
        return {
          step, time: odd === 1 ? "no time" : new Date(to).toISOString(), who: who ? `Person ${who}` : null, layout: odd === 2 ? null : index === count - 1 ? 2 : step === 3 ? 1 : 0,
          values: { site: `Site ${site}`, Region: odd % 9 ? `Region ${index % 3}` : null, amount: `${amount}`, zip: site ? `1${site}067` : "01067", policy: `Policy ${index}`, remark: odd % 3 ? `Remark ${index} ${at}` : odd % 2 ? "" : null, begun: new Date(from).toISOString(), team: `Team ${below(3)}`, late: "yes" },
        };
      }),
    };
  });
};
/** As GET /api/traces writes them: a number for so many values that are those of the event before. */
const body = (cases: readonly Told[]) => `{"family":"ANALYSIS_TRACES","source_id":"7","run_id":"0123456789abcdef","trace_count":${cases.length},"event_count":${cases.reduce((sum, { events }) => sum + events.length, 0)},"shape":"compact","traces":[\n${[{ columns: LAYOUTS }, ...cases.map(({ case_id, attributes, events }) => ({
  case_id, ...(attributes ? { attributes } : {}), events: events.map(({ step, time, who, layout, values }, at) => {
    const head = [step, time, who, null], before = at && events[at - 1].layout === layout ? events[at - 1].values : null, told: unknown[] = [];
    if (layout === null) return head;
    let alike = 0;
    for (const key of LAYOUTS[layout]) if (before && before[key] === values[key]) alike++; else { if (alike) told.push(alike); alike = 0; told.push(values[key]); }
    return [...head, layout, ...told, ...(alike ? [alike] : [])];
  }),
}))].map((line) => JSON.stringify(line)).join(",\n")}\n]}`;
const read = (cases: readonly Told[], lean: boolean): Trace[] => {
  const reader = new CompactCases(NAMES.length, { events: cases.reduce((sum, { events }) => sum + events.length, 0), cases: cases.length }, lean);
  reader.add(body(cases));
  expect(reader.end()).toBe(true);
  reader.keep();
  return reader.traces!;
};

afterEach(() => { vi.unstubAllGlobals(); });

/** Answers each request with `text`; the headers it was asked with. */
const answering = (text: string) => {
  const asked: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    asked.push(new Headers(init?.headers).get("X-Minera-Repeated-Results") ?? "");
    return new Response(text, { status: 200, headers: { "Content-Type": "application/json" } });
  }));
  return asked;
};
const move = '{"type": "sync", "log": "A", "model": "A", "activity": "A"}';

describe("what many cases share is written once", () => {
  it("puts the cases of a process tree's alignment back", async () => {
    const one = `{"trace": ["A"], "cost": 0, "fitness": 1, "completed": true, "timed_out": false, "moves": [${move}]}`, other = one.replace('"cost": 0', '"cost": 2').replace('"fitness": 1', '"fitness": 0.5');
    const answer = (traces: string) => `{"family": "PROCESS_TREE", "variant": "SEARCH_GRAPH_PT", "computed": true, "completed": true, "timed_out": false, "exhausted": false, "total_cost": 2, "fitness": 0.8, "diagnostics": {"visited_states": 1, "queued_states": 1, "traversed_arcs": 1, "lp_solved": 0, "traces_aligned": 3, "message": ""}, "traces": ${traces}}`;
    const asked = answering(answer(`{"results": [${one}, ${other}], "of_case": [0, 1, 0]}`));
    const brief = await alignProcessTree();
    expect(asked).toEqual(["by-reference"]);
    answering(answer(`[${one}, ${other}, ${one}]`));
    expect(brief).toEqual(await alignProcessTree());
    expect(brief.traces.map(({ cost }) => cost)).toEqual([0, 2, 0]);
    // Downloaded with every case's entry, however it was sent; its tables hold every case and move.
    expect(JSON.parse(alignmentJson(brief))).toEqual(brief);
    expect(await nativeResponseBlob(brief).text()).toBe(alignmentJson(brief));
    const entry = { kind: "process-tree" as const, label: "Tree", result: brief };
    expect(await alignmentReportBlob(entry, "orders.csv").text()).toBe(alignmentReport(entry, "orders.csv"));
    const tables = alignmentTables(entry), traces = tables.find(({ id }) => id === "traces")!, moves = tables.find(({ id }) => id === "moves")!;
    expect([diagnosticRowCount(traces), diagnosticRowCount(moves)]).toEqual([3, 3]);
    expect(traces.rows.map((row) => row[traces.columns.indexOf("cost")])).toEqual([0, 2, 0]);
    expect(moves.columns).toEqual(["entry_index", "move_index", "type", "log", "model", "activity"]);
    expect(moves.rows).toEqual([[0, 0, "sync", "A", "A", "A"], [1, 0, "sync", "A", "A", "A"], [2, 0, "sync", "A", "A", "A"]]);
  });
  it("and those of a DFG's and of a decomposed one", async () => {
    const dfg = '{"computed": true, "cost": 0, "internal_cost": 0, "fitness": 1, "best_worst_cost": 2, "visited_states": 2, "closed": 1, "closed_states": 1, "moves": [{"log": "A", "model": "A"}]}';
    answering(`{"family": "DFG", "variant": "CLASSIC", "unique_variants": 1, "alignments": {"results": [${dfg}], "of_case": [0, 0]}}`);
    expect((await alignDfg()).alignments).toHaveLength(2);
    const part = '{"activities":["A"],"count":1,"complete":true,"timed_out":false,"exhausted":false,"cost":0,"fitness":1,"best_worst_cost":2,"moves":[{"log":"A","model":"A","transition":0}]}';
    answering(`{"algorithm":"decomposed_alignment","variant":"recompos_maximal","complete":true,"timed_out":false,"exhausted":false,"fitness":1,"best_worst_cost":2,"trace_count":3,"total_cost":0,"diagnostics":{"decompositions":1,"components":1,"merges":0,"cache_hits":0,"cache_misses":0,"border_disagreements":0,"agreement_iterations":0,"visited_states":0,"queued_states":0,"traversed_arcs":0,"whole_net_fallback":false,"note":""},"traces":{"results":[${part}],"of_case":[0,0,0]}}`);
    expect((await alignDecomposed("inductive")).traces.map(({ count }) => count)).toEqual([1, 1, 1]);
  });
  it("gives each replayed case its own number and id, its numbers as they were written", () => {
    const rest = '"trace_is_fit": true, "trace_fitness": 1.0, "produced": 9007199254740993, "places": []';
    const value = parseNativeJson(`{"miner": "inductive", "composite": {"fitness": {"token_replay": {"variants": {"results": [{"activities": [0], "count": 1, "fitness": 1.0}], "of_case": [0, 0]}, "trace_diagnostics": {"case_ids": ["b", "a"], "trace_indices": [1, 0], "entries": {"results": [{${rest}}], "of_case": [0, 0]}}}}}}`);
    const full = parseNativeJson(`{"miner": "inductive", "composite": {"fitness": {"token_replay": {"variants": [{"activities": [0], "count": 1, "fitness": 1.0}, {"activities": [0], "count": 1, "fitness": 1.0}], "trace_diagnostics": [{"trace_index": 1, "case_id": "b", ${rest}}, {"trace_index": 0, "case_id": "a", ${rest}}]}}}}`);
    expandRepeatedResults(value);
    expect(value).toEqual(full);
    expect(nativeJson(value)).toBe(nativeJson(full));
    expandRepeatedResults(full);
    expect(nativeJson(value)).toBe(nativeJson(full));
  });
  it("writes a result into the page only as far as it can be read", () => {
    const shown = (value: object) => renderToStaticMarkup(createElement(NativeResultDetails, { summary: "All of it", value }));
    expect(shown({ cost: 2 })).toContain("&quot;cost&quot;: 2");
    const large = shown({ moves: Array.from({ length: 50_000 }, (_, at) => `Move ${at} of a case`) });
    expect(large).toContain("All of it");
    expect(large.length).toBeLessThan(RAW_JSON_INLINE_LIMIT / 1_000);
  });
  it("refuses an answer that names an entry there is not", async () => {
    answering('{"family": "DFG", "variant": "CLASSIC", "unique_variants": 0, "alignments": {"results": [], "of_case": [0]}}');
    await expect(alignDfg()).rejects.toThrow("invalid DFG alignment");
    const asked = answering('{"error": "no such model"}');
    await expect(evaluateModel("inductive")).rejects.toThrow("no such model");
    expect(asked).toEqual(["by-reference"]);
  });
});

describe("where somebody works on the map", () => {
  it("is the same read from the columns and from the events", () => {
    const cases = log(900, 71), lean = read(cases, true), whole = read(cases, false);
    expect(logOf(lean)).not.toBeNull();
    expect(logOf(whole)).toBeNull();
    const asked: [MapWho, string][] = [[{ kind: "resource" }, "Person 3"], [{ kind: "resource" }, "Nobody"], [{ kind: "event", key: "team" }, "Team 1"], [{ kind: "event", key: "site" }, "Site 2"], [{ kind: "event", key: "none" }, "x"]];
    for (const [who, value] of asked)
      for (const hidden of [undefined, new Set([1])]) expect(workOnMap(lean, who, value, hidden)).toEqual(workOnMap(whole, who, value, hidden));
    // By hand: their events, the cases with one, and how often a step before was somebody else's.
    const theirs = cases.flatMap(({ events }) => events.filter(({ who }) => who === "Person 3")), work = workOnMap(lean, { kind: "resource" }, "Person 3");
    expect(work.events).toBe(theirs.length);
    expect(work.cases).toBe(cases.filter(({ events }) => events.some(({ who }) => who === "Person 3")).length);
    expect(work.steps.find(({ activity }) => activity === 1)?.all).toBe(cases.reduce((sum, { events }) => sum + events.filter(({ step }) => step === 1).length, 0));
  });
});
