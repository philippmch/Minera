// The opening answer's long lists, named by reference.
//
// The app mines with include_traces=false, and the backend then writes two
// long lists by reference (round LK): each model's token replay path as
// {"variant": i, "count", "fitness"}, i its position in the answer's own
// "variants" list, and each Declare case's broken rules as positions into
// "declare_deviation_rules". On BPIC 2017's application log they were 59 MB
// of a 78 MB answer. Since round LZ the per-case log skeleton and Declare
// lists name each case's result among the distinct ones too:
//   {"order"?: [trace...], "results": [{...}], "of_case": [k...]}
// beside "conformance_case_ids" (each trace's case id): Road Traffic Fines'
// 150,370 cases hold 99 distinct results, 40 MB of its 41 MB answer.
// expandCompactAnalysis puts the referenced items back in place (rules and
// paths shared, not copied) right after the answer is read, so every view
// reads the usual shape.

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/** The analyses expandCompactAnalysis expanded: their raw text still holds the references. */
const expanded = new WeakSet<object>();

/** Whether this analysis was read from an answer that named its long lists by reference. */
export function wasCompactAnalysis(analysis: object): boolean {
  return expanded.has(analysis);
}

/**
 * Puts the referenced replay paths and Declare rules back into `value` (an
 * analysis, or an ACTIVE_SOURCE_MINING envelope's), in place. Answers without
 * references are left as they are; a reference that names nothing is left as
 * it is too, so the analysis check refuses it.
 */
export function expandCompactAnalysis(value: unknown): void {
  const analysis = record(value) && value.family === "ACTIVE_SOURCE_MINING" ? value.analysis : value;
  if (!record(analysis)) return;
  let changed = false;
  const rules = analysis.declare_deviation_rules;
  const named = (deviations: unknown[]) => !Array.isArray(rules) ? deviations : deviations.map((item) =>
    typeof item === "number" && Number.isInteger(item) && item >= 0 && item < rules.length ? rules[item] : item);
  const ids = analysis.conformance_case_ids;
  let declareNamed = false;
  if (Array.isArray(ids)) {
    const skeleton = caseResults(analysis.log_skeleton_conformance, ids, SKELETON_KEYS, (deviations) => deviations);
    if (skeleton) analysis.log_skeleton_conformance = skeleton;
    const declare = caseResults(analysis.declare_conformance, ids, DECLARE_KEYS, named);
    if (declare) {
      analysis.declare_conformance = declare;
      declareNamed = true;
    }
    // Kept while a list could not be read, so the analysis check refuses it.
    if (!(record(analysis.log_skeleton_conformance) || record(analysis.declare_conformance))) delete analysis.conformance_case_ids;
    changed = true;
  }
  if (Array.isArray(rules) && Array.isArray(analysis.declare_conformance)) {
    if (!declareNamed)
      for (const trace of analysis.declare_conformance) {
        if (!record(trace) || !Array.isArray(trace.deviations)) continue;
        trace.deviations = named(trace.deviations);
      }
    delete analysis.declare_deviation_rules;
    changed = true;
  }
  const variants = analysis.variants;
  if (Array.isArray(variants) && record(analysis.conformance)) {
    for (const model of Object.values(analysis.conformance)) {
      const replay = record(model) ? model.token_replay : undefined;
      if (!record(replay) || !Array.isArray(replay.variants)) continue;
      for (const path of replay.variants) {
        if (!record(path) || typeof path.variant !== "number" || "activities" in path) continue;
        const named = variants[path.variant];
        if (!record(named) || !Array.isArray(named.activities)) continue;
        path.activities = named.activities;
        delete path.variant;
        changed = true;
      }
    }
  }
  if (changed) expanded.add(analysis);
}

/** The keys of a case's result, in the order the full answer writes them after the case id. */
const SKELETON_KEYS = ["deviations", "no_dev_total", "no_constr_total", "dev_fitness", "is_fit"];
const DECLARE_KEYS = ["deviations", "no_constr_total", "no_dev_total", "dev_fitness", "is_fit"];

/**
 * A per-case list written by reference (round LZ) as the list of entries
 * the full answer writes: entry n is trace order[n] (n without "order")
 * with results[of_case[n]], its case id from `ids`, Declare's entries
 * (`keys` DECLARE_KEYS) led by "trace_index". Each entry has its own
 * deviations list, `named` of the result's. Undefined when `value` is not
 * such a list, a reference names nothing or a result has other keys.
 */
function caseResults(value: unknown, ids: unknown[], keys: string[],
                     named: (deviations: unknown[]) => unknown[]): Record<string, unknown>[] | undefined {
  if (!record(value) || !Array.isArray(value.results) || !Array.isArray(value.of_case)) return undefined;
  const { of_case: ofCase } = value;
  const order = value.order;
  if (order !== undefined && (!Array.isArray(order) || order.length !== ofCase.length)) return undefined;
  const results: Record<string, unknown>[] = [];
  for (const result of value.results) {
    if (!record(result) || !Array.isArray(result.deviations)) return undefined;
    const own = Object.keys(result);
    if (own.length !== keys.length || own.some((key, index) => key !== keys[index])) return undefined;
    results.push({ ...result, deviations: named(result.deviations) });
  }
  const declare = keys === DECLARE_KEYS;
  const entries: Record<string, unknown>[] = new Array(ofCase.length);
  for (let n = 0; n < ofCase.length; ++n) {
    const trace = order === undefined ? n : order[n];
    const result = results[ofCase[n]];
    if (typeof trace !== "number" || !Number.isInteger(trace) || trace < 0 || trace >= ids.length || result === undefined) return undefined;
    const deviations = (result.deviations as unknown[]).slice();
    // Literals in the full answer's key order (one object shape per list).
    entries[n] = declare
      ? { trace_index: trace, case_id: ids[trace], deviations, no_constr_total: result.no_constr_total,
          no_dev_total: result.no_dev_total, dev_fitness: result.dev_fitness, is_fit: result.is_fit }
      : { case_id: ids[trace], deviations, no_dev_total: result.no_dev_total,
          no_constr_total: result.no_constr_total, dev_fitness: result.dev_fitness, is_fit: result.is_fit };
  }
  return entries;
}
