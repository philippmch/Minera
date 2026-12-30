// Round QT: one of the newer cases, step by step. Its ID opened the Event log, which has only what the open log holds of it, and
// a case that is not there at all could not be looked at.
import { eventTimes, type SpanMeasure } from "./attribute-breakdown";
import { stepsIn } from "./lean-cases";
import { continued, WHO, type NewerCase } from "./newer-events";
import { inChunks, type Slices } from "./slices";
import { ascending } from "./sorted";
import type { MineraExport, Trace } from "./types";

export interface NewerStep { step: string; /** ms, NaN where it cannot be read. */ at: number; who: string | null; /** Seconds after the step before; NaN for the first. */ after: number; /** What is typical in the open log; NaN where the two hardly ever follow each other there. */ usual: number; }
export interface NewerSteps { steps: NewerStep[]; /** So many of them the open log has already. */ before: number; /** The step that came longest after its usual time, -1 where none took longer. */ longest: number;
  /** It is still at its last step: for how long when the newer file ends, and after how long the open log's cases typically go on; null where they stay for good. */ stays: { seconds: number; usual: number } | null; }

/** Two steps must follow each other this often in the open log for the usual time between them to be told. */
const KNOWN = 5;
/** A step came late where it took so many times as long as it usually does. */
const CLEARLY = 1.25;
/** Cases go on from a step where so many of the open log's did (as in newer-events.ts). */
const GO_ON = 0.8;

/** `columns`: what the case's `more` holds. */
export function* newerCaseSlices(one: NewerCase, columns: readonly string[], data: Pick<MineraExport, "activities">, traces: readonly Trace[], measure: SpanMeasure, /** When the newer file ends (ms). */ until: number): Slices<NewerSteps> {
  const names = data.activities.map(({ name }) => name), numbers = new Map(names.map((name, index) => [name, index])), who = columns.indexOf(WHO), wide = names.length;
  const old = traces.find(({ case_id }) => case_id === one.id), known: NewerStep[] = [];
  if (old) { const times = eventTimes(old); Array.from(stepsIn(old), (step, at) => known.push({ step: names[step], at: times[at], who: old.events[at]?.resource ?? null, after: NaN, usual: NaN })); }
  const { steps: all, from } = old ? continued(known.map(({ step }) => step), one.steps) : { steps: one.steps, from: 0 }, fresh = all.length - from, skipped = one.steps.length - fresh;
  const steps = [...known.slice(0, from), ...Array.from({ length: fresh }, (_, at): NewerStep => ({ step: one.steps[skipped + at], at: one.at[skipped + at], who: (who < 0 ? null : one.more?.[skipped + at]?.[who]) || null, after: NaN, usual: NaN }))];
  const pairs = new Map<number, number[]>(), keys = steps.map(({ step }, at) => { const own = numbers.get(step), last = at ? numbers.get(steps[at - 1].step) : undefined; return own === undefined || last === undefined ? -1 : last * wide + own; });
  for (const key of keys) if (key >= 0) pairs.set(key, []);
  const last = steps.length ? numbers.get(steps[steps.length - 1].step) ?? -1 : -1, on: number[] = [];
  let there = 0;
  yield;
  yield* inChunks(traces.length, (start, stop) => {
    for (let index = start; index < stop; index++) {
      const own = stepsIn(traces[index]);
      let times: ArrayLike<number> | null = null;
      if (last >= 0) for (let at = 0; at < own.length; at++) if (own[at] === last) { there++; if (at + 1 < own.length) { times ??= eventTimes(traces[index]); const wait = measure(times[at], times[at + 1]); if (wait >= 0) on.push(wait); } }
      for (let at = 1; at < own.length; at++) { const waits = pairs.get(own[at - 1] * wide + own[at]); if (!waits) continue; times ??= eventTimes(traces[index]); const wait = measure(times[at - 1], times[at]); if (wait >= 0) waits.push(wait); }
    }
  });
  const usual = new Map([...pairs].map(([key, waits]) => [key, waits.length < KNOWN ? NaN : ascending(waits)[waits.length >> 1]]));
  let longest = -1, most = 0;
  steps.forEach((step, at) => {
    if (!at) return;
    step.after = measure(steps[at - 1].at, step.at);
    step.usual = usual.get(keys[at]) ?? NaN;
    const beyond = step.after - (step.usual || 0);
    if (beyond > most && step.after > CLEARLY * (step.usual || 0)) { most = beyond; longest = at; }
  });
  const stays = on.length >= KNOWN && on.length >= GO_ON * there ? measure(steps[steps.length - 1].at, until) : NaN;
  return { steps, before: from, longest, stays: stays > 0 ? { seconds: stays, usual: ascending(on)[on.length >> 1] } : null };
}
