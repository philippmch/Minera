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
// Since round MP the long lists of flat records (Declare rules, pairs of
// steps, the heuristics net's tables) are written by columns, from 64 rows:
//   {"rows": n, "columns": {"source": [...], "support": {"runs": [1, n]}}}
// a column of repeated values as runs, value and length in turn. A log of
// 500 different steps answered with 143 MB before, 20 since.
// Since round OQ the steps that follow each other, their times and the variants
// are too; a column "stats.mean" is the field "mean" of a record "stats".
// expandCompactAnalysis puts the referenced items back in place (rules and
// paths shared, not copied) right after the answer is read, so every view
// reads the usual shape.

import { keepNativeInteger, nativeIntegers } from "./native-json";

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/** The analyses expandCompactAnalysis expanded: their raw text still holds the references. */
const expanded = new WeakSet<object>();

/** Whether this analysis was read from an answer that named its long lists by reference. */
export function wasCompactAnalysis(analysis: object): boolean {
  return expanded.has(analysis);
}

/** Marks an analysis whose parts came in more than one answer (pending-models.ts). */
export function markExpandedAnalysis(analysis: object): void {
  expanded.add(analysis);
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
  let changed = expandColumns(analysis);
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

/**
 * Where a list of an analysis may be written by columns ("*": any key).
 * Only these are looked at, so that a log's own attributes are never taken
 * for such a list. json_export.cpp writes them (JsonRecordList).
 */
const COLUMN_LISTS = [
  "edges", "variants", "path_variants", "performance.edges", "temporal_profile", "eventually_follows", "declare_deviation_rules", "transition_system.transitions",
  "declare.*", "log_skeleton.*", "footprints.discovery.*.*", "conformance.*.footprints.*",
  "heuristics_net.*", "heuristics_net.classic_public_fields.*", "heuristics_net.plusplus_public_fields.*",
  "resources.handovers",
].map((path) => path.split("."));

/** Puts the lists written by columns back in place as rows; whether there were any. */
function expandColumns(analysis: Record<string, unknown>): boolean {
  let changed = false;
  const visit = (holder: Record<string, unknown>, path: string[], depth: number): void => {
    const keys = path[depth] === "*" ? Object.keys(holder) : [path[depth]];
    for (const key of keys) {
      const value = holder[key];
      if (!record(value)) continue;
      if (depth + 1 < path.length) {
        visit(value, path, depth + 1);
        continue;
      }
      const rows = columnRows(value);
      if (!rows) continue;
      holder[key] = rows;
      changed = true;
    }
  };
  for (const path of COLUMN_LISTS) visit(analysis, path, 0);
  // A broken rule about one step has no source and target, one about two no activity.
  const rules = analysis.declare_deviation_rules;
  if (changed && Array.isArray(rules) && record(rules[0]) && "source" in rules[0] && "activity" in rules[0])
    analysis.declare_deviation_rules = rules.map(({ template, source, target, activity }: Record<string, unknown>) =>
      activity === null ? { template, source, target } : { template, activity });
  return changed;
}

/** The records of a list written by columns; undefined when `value` is not a complete one. */
function columnRows(value: Record<string, unknown>): Record<string, unknown>[] | undefined {
  const { rows, columns } = value;
  if (typeof rows !== "number" || !Number.isInteger(rows) || rows < 0 || !record(columns) || Object.keys(value).length !== 2) return undefined;
  const keys = Object.keys(columns);
  const lists: unknown[][] = [];
  // Integers past 2^53 keep their digits (native-json.ts): row, key, digits.
  const integers: Array<[number, string, string]> = [];
  for (const key of keys) {
    const column = columns[key];
    const runs = record(column) && Array.isArray(column.runs) ? column.runs : undefined;
    const list: unknown[] | undefined = Array.isArray(column) ? column : runs ? runValues(runs, rows) : undefined;
    if (list?.length !== rows) return undefined;
    lists.push(list);
    if (!runs) for (const [at, digits] of nativeIntegers(list)) integers.push([Number(at), key, digits]);
    else for (const [at, digits] of nativeIntegers(runs)) {
      let row = 0;
      for (let k = 1; k < Number(at); k += 2) row += runs[k] as number;
      for (let n = 0; n < (runs[Number(at) + 1] as number); ++n) integers.push([row + n, key, digits]);
    }
  }
  const records: Record<string, unknown>[] = new Array(rows);
  // Every record gets its keys in one order, so that they share one shape.
  const parts = keys.map((key) => { const dot = key.indexOf("."); return dot < 0 ? null : key.slice(0, dot); });
  const fields = keys.map((key, k) => parts[k] === null ? key : key.slice(parts[k]!.length + 1));
  for (let row = 0; row < rows; ++row) {
    const item: Record<string, unknown> = {};
    for (let k = 0; k < keys.length;) {
      const part = parts[k];
      if (part === null) { item[fields[k]] = lists[k][row]; ++k; continue; }
      const inner: Record<string, unknown> = item[part] = {};
      for (; k < keys.length && parts[k] === part; ++k) inner[fields[k]] = lists[k][row];
    }
    records[row] = item;
  }
  for (const [row, key, digits] of integers) {
    const k = keys.indexOf(key), part = parts[k];
    keepNativeInteger(part === null ? records[row] : records[row][part] as Record<string, unknown>, fields[k], digits);
  }
  return records;
}

/** A column written as runs: value and length in turn. Undefined when they are not `rows` values. */
function runValues(runs: unknown[], rows: number): unknown[] | undefined {
  const values: unknown[] = [];
  for (let k = 0; k < runs.length; k += 2) {
    const length = runs[k + 1];
    if (typeof length !== "number" || !Number.isInteger(length) || length < 1 || values.length + length > rows) return undefined;
    for (let n = 0; n < length; ++n) values.push(runs[k]);
  }
  return values;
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
