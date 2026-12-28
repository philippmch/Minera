// Answers with one entry per case, written once per distinct entry.
//
// The alignments of a process tree, of a DFG and the decomposed ones hold an
// entry for every case, and so does token replay under "variants" and
// "trace_diagnostics", though cases that walk the same path have the same
// entry: 190,000 cases on 3,700 paths were 434 MB for "Evaluate model" and
// 109 to 234 MB for the alignments. Asked with REPEATED_RESULTS_HEADER the
// backend writes such a list as
//   {"results": [{...}, ...], "of_case": [k, ...]}
// (entry n is results[of_case[n]]), and trace_diagnostics as
//   {"case_ids": [...], "trace_indices"?: [...], "entries": {"results", "of_case"}}.
// expandRepeatedResults puts the lists back (entries shared, not copied)
// right after the answer is read, so every view reads the usual shape.

import { importedModelFetch } from "./imported-model-binding";
import { copyNativeNumbers } from "./native-json";
import { completedNativeResponse } from "./native-response";

export const REPEATED_RESULTS_HEADER = "X-Minera-Repeated-Results";

/** importedModelFetch of a POST whose answer may name its entries by reference. */
export function repeatedResultsFetch(path: string): Promise<Response> {
  return importedModelFetch(path, { method: "POST", headers: { [REPEATED_RESULTS_HEADER]: "by-reference" } });
}

type Item = Record<string, unknown>;
const record = (value: unknown): value is Item => !!value && typeof value === "object" && !Array.isArray(value);

/** The list `value` names; undefined when it is not such a list or names nothing. */
function entries(value: unknown): unknown[] | undefined {
  if (!record(value) || !Array.isArray(value.results) || !Array.isArray(value.of_case)) return undefined;
  const { results, of_case: ofCase } = value;
  const list: unknown[] = new Array(ofCase.length);
  for (let n = 0; n < ofCase.length; ++n) {
    const at: unknown = ofCase[n];
    if (typeof at !== "number" || !(at in results)) return undefined;
    list[n] = results[at];
  }
  return list;
}

/** Each case's replay: what it shares with others behind its own number and id. */
function traceDiagnostics(value: unknown): unknown[] | undefined {
  if (!record(value) || !Array.isArray(value.case_ids)) return undefined;
  const list = entries(value.entries);
  const { case_ids: ids, trace_indices: indices } = value;
  if (list?.length !== ids.length || indices !== undefined && (!Array.isArray(indices) || indices.length !== ids.length)) return undefined;
  return list.map((shared, n) => {
    const entry = { trace_index: Array.isArray(indices) ? indices[n] : n, case_id: ids[n], ...shared as Item };
    copyNativeNumbers(shared as Item, entry);
    return entry;
  });
}

/**
 * Expands the lists of `value`, an alignment or a model evaluation, in place.
 * A list written out stays as it is; one that cannot be read too, so that the
 * answer's own check refuses it.
 */
export function expandRepeatedResults(value: unknown): void {
  if (!record(value)) return;
  let changed = false;
  const put = (holder: Item, key: string, list: unknown[] | undefined) => { if (list) { holder[key] = list; changed = true; } };
  put(value, "traces", entries(value.traces));
  put(value, "alignments", entries(value.alignments));
  const fitness = record(value.composite) ? value.composite.fitness : undefined;
  for (const family of [value.replay_fitness, value.precision, fitness]) {
    const replay = record(family) ? family.token_replay : undefined;
    if (!record(replay)) continue;
    put(replay, "variants", entries(replay.variants));
    put(replay, "trace_diagnostics", traceDiagnostics(replay.trace_diagnostics));
  }
  if (changed) completedNativeResponse(value);
}
