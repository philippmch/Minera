// Round KJ: the standalone alignment tools (process tree, DFG and decomposed
// Petri alignment) return one alignment per trace in their own shapes. This
// turns them into the Conformance view's alignment result (fitness, fitting
// traces, deviating variants, per-activity deviations), so each tool opens on
// a readable result instead of a table of every move.
import {type ActivityDeviation, type AlignmentMoveType, type Alignments, type VariantAlignment} from "./types";

/** One move: `name` is the activity; null for a silent model step. */
export interface OverviewMove {type: AlignmentMoveType; name: string | null;}
/** One aligned trace (or a group of `count` equal traces). */
export interface OverviewTrace {activities: string[]; count: number; moves: OverviewMove[]; cost: number; fitness: number;}

export interface AlignmentOverview {activities: string[]; alignments: Alignments;}

/** `fitness` is the log-level fitness when the tool reports one; otherwise
 * the mean of the per-trace fitness values, weighted by count. */
export function alignmentOverview(traces: readonly OverviewTrace[], options: {fitness?: number | null; exhausted?: boolean} = {}): AlignmentOverview {
  const activities: string[] = [], index = new Map<string, number>();
  const id = (name: string) => {let found = index.get(name); if (found === undefined) {found = activities.length; activities.push(name); index.set(name, found);} return found;};
  const variants = new Map<string, VariantAlignment>(), deviations = new Map<number, ActivityDeviation>();
  let fitting = 0, count = 0, totalCost = 0, fitnessSum = 0;
  for (const trace of traces) {
    count += trace.count; totalCost += trace.cost * trace.count;
    if (trace.cost === 0) fitting += trace.count;
    if (Number.isFinite(trace.fitness)) fitnessSum += trace.fitness * trace.count;
    for (const move of trace.moves) {
      if (move.name === null) continue;
      const activity = id(move.name), row = deviations.get(activity) ?? {activity, synchronous: 0, log_moves: 0, model_moves: 0};
      if (move.type === "sync") row.synchronous += trace.count; else if (move.type === "log") row.log_moves += trace.count; else row.model_moves += trace.count;
      deviations.set(activity, row);
    }
    const key = JSON.stringify(trace.activities), known = variants.get(key);
    if (known) {known.count += trace.count; continue;}
    variants.set(key, {
      activities: trace.activities.map(id), activity_names: [...trace.activities], count: trace.count, cost: trace.cost, fitness: trace.fitness,
      moves: trace.moves.map(move => ({type: move.type, activity: move.name === null ? null : id(move.name), ...(move.name === null ? {silent: true} : {})})),
    });
  }
  const fitness = options.fitness !== undefined && options.fitness !== null && Number.isFinite(options.fitness) ? options.fitness : count ? fitnessSum / count : null;
  return {activities, alignments: {
    computed: true, exhausted: options.exhausted ?? false, fitness, fitting_traces: fitting, trace_count: count, total_cost: totalCost,
    variants: [...variants.values()].sort((left, right) => right.count - left.count), activity_deviations: [...deviations.values()],
  } as Alignments};
}

/** A native double that may arrive as "NaN", "INF" or "-INF". */
export function overviewNumber(value: number | string): number {
  return typeof value === "number" ? value : value === "INF" ? Infinity : value === "-INF" ? -Infinity : NaN;
}
