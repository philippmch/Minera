// The Behavior view's typical time between the steps of the open log's cases,
// and the cases whose timing is unusual. Round KO: the view used to show only
// the native form. Round OM: the server measures both in one answer
// (GET /api/step-times). The view had counted them out of the temporal profile
// and its conformance, which name every single deviation: 215 MB for 2,600
// cases of hundreds of steps, with the page still for 9 s.

import { backendFetch } from "./backend-fetch";
import { readNativeResponse } from "./native-response";

/**
 * Which times between two steps count: "next", from a step to the next time the other one comes, or "every", to every
 * later time it comes, as the temporal profile has it. The two are the same where no case has a step twice; where a case
 * goes round and round, "every" says how long cases take, not how long one step waits for the other.
 */
export type StepMeasure = "next" | "every";

export interface UnusualTimes {
  /** Cases with an unusual time between the two steps, each counted once, by the time furthest off. */
  longer: number;
  shorter: number;
  /** The case furthest off of all. */
  example: { caseId: string; elapsed: number; distance: number };
}

export interface TemporalPair {
  source: string;
  target: string;
  /** How many times between the two were measured. */
  times: number;
  mean: number;
  deviation: number;
  unusual: UnusualTimes | null;
}

export interface StepTimes {
  measure: StepMeasure;
  zeta: number;
  cases: number;
  /** Cases with an unusual time between any two steps. */
  flagged: number;
  /** Events without a step or a time that can be read. */
  leftOut: number;
  /** Whether some case has a step more than once. */
  repeats: boolean;
  pairs: TemporalPair[];
}

export type PairOrder = "common" | "longest" | "variable";

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

const stepTimesPath = (sourceId: string, measure: StepMeasure, zeta: number, list = false) =>
  "/api/step-times?" + new URLSearchParams({ source_id: sourceId, measure, zeta: String(zeta), ...(list ? { list: "csv" } : {}) });

/** The typical time between every two steps; `zeta` is how many standard deviations from it count as unusual. */
export async function requestStepTimes(sourceId: string, measure: StepMeasure, zeta: number, signal?: AbortSignal): Promise<StepTimes> {
  const path = stepTimesPath(sourceId, measure, zeta), response = await backendFetch(path, { signal });
  const value = await readNativeResponse(response, { path });
  if (!response.ok || !record(value) || "error" in value)
    throw new Error(record(value) && typeof value.error === "string" ? value.error : `The time between steps could not be measured (${response.status}).`);
  return readStepTimes(value);
}

/** The server's answer: activities by name, each pair as [from, to, times, mean, deviation], and where a case is unusual [.., cases longer, cases shorter, case, its time]. */
export function readStepTimes(value: Record<string, unknown>): StepTimes {
  const { activities, pairs } = value;
  if (!Array.isArray(activities) || !Array.isArray(pairs)) throw new Error("The time between steps came back incomplete.");
  return {
    measure: value.measure === "every" ? "every" : "next", zeta: Number(value.zeta), cases: Number(value.case_count), flagged: Number(value.unusual_case_count),
    leftOut: Number(value.events_left_out ?? 0), repeats: value.steps_repeat === true,
    pairs: pairs.map((pair: unknown) => {
      const [from, to, times, mean, deviation, longer, shorter, caseId, elapsed] = pair as [number, number, number, number, number, number?, number?, string?, number?];
      const source = activities[from] as unknown, target = activities[to] as unknown;
      if (typeof source !== "string" || typeof target !== "string") throw new Error("The time between steps came back incomplete.");
      return { source, target, times, mean, deviation, unusual: caseId === undefined ? null : { longer: longer!, shorter: shorter!, example: { caseId, elapsed: elapsed!, distance: Math.abs(elapsed! - mean) / deviation } } };
    }),
  };
}

/** The unusual times themselves as CSV: a row for each case and pair of steps, with the time furthest off. */
export async function unusualTimesCsv(sourceId: string, measure: StepMeasure, zeta: number, signal?: AbortSignal): Promise<string> {
  const response = await backendFetch(stepTimesPath(sourceId, measure, zeta, true), { signal }), text = await response.text();
  if (response.ok) return text;
  let said: unknown = null;
  try { said = JSON.parse(text); } catch { /* not the server's own words */ }
  throw new Error(record(said) && typeof said.error === "string" ? said.error : `The unusual times could not be listed (${response.status}).`);
}

export function sortPairs(pairs: readonly TemporalPair[], order: PairOrder, query = ""): TemporalPair[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = words.length ? pairs.filter((pair) => { const text = (pair.source + " " + pair.target).toLowerCase(); return words.every((word) => text.includes(word)); }) : [...pairs];
  const key = order === "common" ? (p: TemporalPair) => p.times : order === "longest" ? (p: TemporalPair) => p.mean : (p: TemporalPair) => p.deviation;
  return shown.sort((a, b) => key(b) - key(a) || b.times - a.times || a.source.localeCompare(b.source) || a.target.localeCompare(b.target));
}

/** The pairs of steps with unusual times, those off in most cases first. */
export function unusualPairs(pairs: readonly TemporalPair[]): (TemporalPair & { unusual: UnusualTimes })[] {
  const cases = ({ unusual }: TemporalPair) => unusual!.longer + unusual!.shorter;
  return pairs.filter((pair): pair is TemporalPair & { unusual: UnusualTimes } => pair.unusual !== null)
    .sort((a, b) => cases(b) - cases(a) || a.source.localeCompare(b.source) || a.target.localeCompare(b.target));
}
