// Round PS: where nearly every case takes its own path, the lists of an alignment or an evaluation come with the entries that
// deviate most alone. The page says so, counts them all and fetches the whole when it is asked to.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { alignDecomposed, alignDfg, alignPetriAnti, alignPetriMulti, alignProcessTree } from "../src/api";
import { alignmentReport, alignmentShown, alignmentTables } from "../src/alignment-inspection";
import { AlignmentInspection } from "../src/components/AlignmentInspection";
import { ModelDiagnosticsInspection } from "../src/components/ModelDiagnosticsInspection";
import { diagnosticReport } from "../src/model-diagnostics";
import { parseNativeJson } from "../src/native-json";
import { forgetPageLog, showPageLog } from "../src/page-log";
import { entryCount, expandRepeatedResults, SHOWN_RESULTS, shownEntries, shownResult, wholeResult } from "../src/repeated-results";
import type { ModelEvaluation } from "../src/types";

afterEach(() => { vi.unstubAllGlobals(); forgetPageLog(); });

/** Answers each request with `text`; what was asked, with the two headers. */
const answering = (text: string, status = 200) => {
  const asked: { url: string; once: string | null; shown: string | null }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    asked.push({ url, once: headers.get("X-Minera-Repeated-Results"), shown: headers.get("X-Minera-Shown-Results") });
    return new Response(text, { status, headers: { "Content-Type": "application/json" } });
  }));
  return asked;
};
const trace = (cost: number) => `{"trace": ["A"], "cost": ${cost}, "fitness": 0.5, "completed": true, "timed_out": false, "moves": [{"type": "sync", "log": "A", "model": "A", "activity": "A"}]}`;
const tree = (traces: string) => `{"family": "PROCESS_TREE", "variant": "SEARCH_GRAPH_PT", "computed": true, "completed": true, "timed_out": false, "exhausted": false, "total_cost": 20, "fitness": 0.8, "diagnostics": {"visited_states": 1, "queued_states": 1, "traversed_arcs": 1, "lp_solved": 0, "traces_aligned": 3, "message": ""}, "traces": ${traces}}`;
const cut = tree(`{"results": [${trace(9)}, ${trace(4)}], "of_case": [0, 1, 1], "entries": 60000, "shown": [41, 7, 500]}`);
const page = (result: Awaited<ReturnType<typeof alignProcessTree>>) => renderToStaticMarkup(createElement(AlignmentInspection, { entries: [{ kind: "process-tree", label: "Tree", result }], selected: "process-tree", onSelect: () => undefined, dataset: "orders.csv" }));

describe("the entries that deviate most of a long list", () => {
  it("are asked for, and known by their place among all of them", async () => {
    const asked = answering(cut), result = await alignProcessTree();
    expect(asked).toEqual([{ url: "/api/align-process-tree", once: "by-reference", shown: String(SHOWN_RESULTS) }]);
    expect(result.traces.map(({ cost }) => cost)).toEqual([9, 4, 4]);
    expect(entryCount(result.traces)).toBe(60_000);
    expect(shownEntries(result.traces)).toEqual({ total: 60_000, at: [41, 7, 500], deviates: true });
    const entry = { kind: "process-tree" as const, label: "Tree", result }, tables = alignmentTables(entry);
    expect(alignmentShown(result)?.total).toBe(60_000);
    expect(tables.find(({ id }) => id === "traces")!.rows.map(([at]) => at)).toEqual([41, 7, 500]);
    expect(tables.find(({ id }) => id === "moves")!.rows.map(([at]) => at)).toEqual([41, 7, 500]);
    expect(JSON.parse(alignmentReport(entry, "orders.csv")).listed).toEqual({ entries: 60_000, shown: 3, order: "greatest deviation first" });
  });
  it("are said to be some of them, with all of them as a file", async () => {
    answering(cut);
    const some = page(await alignProcessTree());
    expect(some).toContain("The 3 of 60,000 entries that deviate most are listed");
    expect(some).toContain("Download all 60,000 entries (JSON)");
    expect(some).toContain("Entry #41 ·");
    expect(some).not.toContain("Download complete");
    answering(tree(`{"results": [${trace(0)}], "of_case": [0, 0], "entries": 60000, "shown": [0, 1]}`));
    expect(page(await alignProcessTree())).toContain("None of the 60,000 entries deviates. The first 2 are listed.");
    answering(tree(`{"results": [${trace(9)}], "of_case": [0, 0]}`));
    const whole = await alignProcessTree(), all = page(whole);
    expect([shownEntries(whole.traces), entryCount(whole.traces)]).toEqual([undefined, 2]);
    expect(all).toContain("Download complete native JSON");
    expect(all).not.toContain("deviate most");
  });
  it("pass the check of a DFG's alignments though there are more different paths", async () => {
    const one = '{"computed": true, "cost": 1, "internal_cost": 0, "fitness": 1, "best_worst_cost": 2, "visited_states": 2, "closed": 1, "closed_states": 1, "moves": [{"log": "A", "model": "A"}]}';
    const answer = (more: string) => `{"family": "DFG", "variant": "CLASSIC", "unique_variants": 54186, "alignments": {"results": [${one}], "of_case": [0]${more}}}`;
    answering(answer(', "entries": 60000, "shown": [3]'));
    expect(entryCount((await alignDfg()).alignments)).toBe(60_000);
    answering(answer(""));
    await expect(alignDfg()).rejects.toThrow("invalid DFG alignment");
  });
  it("keep a replayed case's own number and id", () => {
    const rest = '"trace_is_fit": false, "trace_fitness": 0.5, "places": []';
    const value = parseNativeJson(`{"miner": "inductive", "composite": {"fitness": {"token_replay": {"variants": {"results": [{"activities": [0], "count": 1, "fitness": 0.5}], "of_case": [0], "entries": 54186, "shown": [9]}, "trace_diagnostics": {"case_ids": ["z", "c"], "trace_indices": [77, 12], "entries": {"results": [{${rest}}], "of_case": [0, 0], "entries": 60000, "shown": [77, 12]}}}}}}`) as { composite: { fitness: { token_replay: { trace_diagnostics: { trace_index: number; case_id: string }[]; variants: unknown[] } } } };
    expandRepeatedResults(value);
    const replay = value.composite.fitness.token_replay;
    expect(replay.trace_diagnostics.map(({ trace_index, case_id }) => [trace_index, case_id])).toEqual([[77, "z"], [12, "c"]]);
    expect([entryCount(replay.trace_diagnostics), entryCount(replay.variants)]).toEqual([60_000, 54_186]);
    expect(shownResult(value)?.total).toBe(60_000);
    const entry = { id: 1, kind: "evaluation" as const, label: "Evaluation", dataset: "orders.csv", model: "inductive", model_generation: 0, result: value as unknown as ModelEvaluation };
    expect(renderToStaticMarkup(createElement(ModelDiagnosticsInspection, { entries: [entry] }))).toContain("Download all 60,000 entries (JSON)");
    expect(JSON.parse(diagnosticReport(entry)).listed.entries).toBe(60_000);
  });
  it("are refused where the list does not say which they are", async () => {
    answering(tree(`{"results": [${trace(9)}], "of_case": [0], "entries": 60000, "shown": [1, 2]}`));
    await expect(alignProcessTree()).rejects.toThrow("invalid process-tree alignment");
  });
});

describe("the whole answer", () => {
  it("is asked for with the same settings and written out", async () => {
    showPageLog("7");
    answering(cut);
    const result = await alignProcessTree({ variant: "SEARCH_GRAPH_PT" } as Parameters<typeof alignProcessTree>[0]);
    const asked = answering("all of it"), file = await wholeResult(result);
    expect(await file.text()).toBe("all of it");
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ once: null, shown: null });
    expect(asked[0].url).toMatch(/^\/api\/align-process-tree/);
    answering('{"error": "too large"}', 503);
    await expect(wholeResult(result)).rejects.toThrow("too large");
  });
  it("is not taken from another log", async () => {
    showPageLog("7");
    answering(cut);
    const result = await alignProcessTree();
    showPageLog("8");
    const asked = answering("of another log");
    await expect(wholeResult(result)).rejects.toThrow("another log or model is open now");
    expect(asked).toEqual([]);
  });
});

describe("a search over every run of a model", () => {
  it("ends after a minute, in the server's words", async () => {
    const asked = answering('{"error": "the search did not finish within 60 seconds"}', 400);
    await expect(alignPetriAnti("inductive")).rejects.toThrow("did not finish within 60 seconds");
    await expect(alignPetriMulti("inductive")).rejects.toThrow("did not finish within 60 seconds");
    await expect(alignDecomposed("inductive")).rejects.toThrow("did not finish within 60 seconds");
    expect(asked.map(({ url }) => new URLSearchParams(url.split("?")[1]).get("max_time_ms"))).toEqual(["60000", "60000", "300000"]);
  });
});
