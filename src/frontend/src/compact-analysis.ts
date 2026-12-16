// The opening answer's long lists, named by reference.
//
// The app mines with include_traces=false, and the backend then writes two
// long lists by reference (round LK): each model's token replay path as
// {"variant": i, "count", "fitness"}, i its position in the answer's own
// "variants" list, and each Declare case's broken rules as positions into
// "declare_deviation_rules". On BPIC 2017's application log they were 59 MB
// of a 78 MB answer. expandCompactAnalysis puts the referenced items back in
// place (shared, not copied) right after the answer is read, so every view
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
  if (Array.isArray(rules) && Array.isArray(analysis.declare_conformance)) {
    for (const trace of analysis.declare_conformance) {
      if (!record(trace) || !Array.isArray(trace.deviations)) continue;
      trace.deviations = trace.deviations.map((item) =>
        typeof item === "number" && Number.isInteger(item) && item >= 0 && item < rules.length ? rules[item] : item);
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
