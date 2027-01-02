import { useMemo } from "react";
import type { TargetResult } from "../case-target";
import { leaverSlices } from "../how-far";
import { hasLimit, remedyKey, remedyLimit, remedyReady, withoutWas, type Remedy } from "../remedies";
import { chainSlices, effectSlices, finishedOnly, outcomeOf, suggestedSlices, type Chains, type Outcome } from "../remedy-effects";
import { known, type Slices } from "../slices";
import type { useGroupings } from "./useGroupings";
import { useSliced } from "./useSliced";
import { durationBuckets, workingBuckets, type DurationBucket } from "../timing-overview";

/** What a change, or several together, comes to; `places`: the cases it changes; `bands`: how many take how long, now and then. */
export interface RemedyTold { outcome: Outcome; places: Int32Array; bands: { label: string; now: number; then: number }[]; }
export interface Basis { chains: Chains; counts: (index: number) => boolean; }

/** Answers by the targets they are held to: another limit for one change leaves the others as they were. */
const answers = new WeakMap<Basis, { results: readonly TargetResult[]; told: Map<string, RemedyTold | null> }>();
const MOST_KEPT = 80;
type Schedule = ReturnType<typeof useGroupings>["schedule"];

function bandsOf(now: Float64Array, then: Float64Array, counts: (index: number) => boolean, schedule: Schedule, days: boolean): RemedyTold["bands"] {
  const listed = (values: Float64Array) => Array.from(values, (seconds, index) => ({ caseId: "", events: 1, seconds, index })).filter(({ seconds, index }) => !Number.isNaN(seconds) && counts(index));
  const before = listed(now), after = listed(then), all = schedule ? workingBuckets([...before, ...after], schedule.dayHours) : durationBuckets([...before, ...after], days);
  const inBand = (own: typeof before, { from, to }: DurationBucket, place: number) => own.reduce((sum, { seconds }) => sum + (seconds >= from && (seconds < to || place === all.length - 1) ? 1 : 0), 0);
  return all.map((band, place) => ({ label: band.label, now: inBand(before, band, place), then: inBand(after, band, place) }));
}

function* toldSlices(basis: Basis, remedies: readonly Remedy[], results: readonly TargetResult[], schedule: Schedule, days: boolean): Slices<RemedyTold | null> {
  let kept = answers.get(basis);
  if (kept?.results !== results) answers.set(basis, kept = { results, told: new Map() });
  const limits = remedies.map((remedy) => hasLimit(remedy) ? remedyLimit(remedy, schedule)!.seconds : 0), key = JSON.stringify(remedies.map((remedy, at) => [remedyKey(remedy), limits[at]]));
  const own = kept!.told.get(key);
  if (own !== undefined) return own;
  const effect = yield* effectSlices(basis.chains, remedies, limits, results);
  const told = effect && { outcome: outcomeOf(basis.chains, effect, basis.counts, results), places: effect.places.filter(basis.counts), bands: remedies.length ? bandsOf(basis.chains.seconds, effect.seconds, basis.counts, schedule, days) : [] };
  if (kept!.told.size >= MOST_KEPT) kept!.told.clear();
  kept!.told.set(key, told);
  return told;
}

/** Round LM-C376: what each of `remedies` would bring by itself, and those of `together` at once; null while it is worked out, and for one of steps these cases do not have. */
export function useRemedyEffects({ flat, measure, running, results, small, schedule }: Pick<ReturnType<typeof useGroupings>, "flat" | "measure" | "running" | "results" | "small" | "schedule">, { together, days, suggest = false }: { together: readonly Remedy[]; days: boolean; suggest?: boolean }, alsoShown: readonly Remedy[] = []) {
  const basis = useSliced(function* (): Slices<Basis | null> {
    if (!flat || !running) return null;
    const chains = yield* chainSlices(flat, measure), left = (yield* leaverSlices(flat, running))?.left, over = finishedOnly(running);
    return { chains, counts: left ? (index) => over(index) && !left[index] : over };
  }, [flat, measure, running], small);
  const suggested = useSliced(() => basis && suggest ? suggestedSlices(basis.chains, basis.counts, { dayHours: schedule?.dayHours ?? 24, days }) : known(null), [basis, suggest, schedule, days], small);
  const ready = together.filter(remedyReady), shown = useMemo(() => { const seen = new Set<string>(); return [...together, ...suggested ?? [], ...alsoShown].filter((remedy) => { const key = remedyKey(remedy); return !seen.has(key) && seen.add(key); }); }, [together, suggested, alsoShown]);
  const worded = (own: readonly Remedy[]) => JSON.stringify(withoutWas(own));
  const each = useSliced(function* () {
    if (!basis || !results) return null;
    const told = new Map<string, RemedyTold | null>();
    for (const remedy of shown) if (remedyReady(remedy)) told.set(remedyKey(remedy), yield* toldSlices(basis, [remedy], results, schedule, days));
    return told;
  }, [basis, results, schedule, days, worded(shown)], small);
  /** Those of steps the log has; the others are left out of what all bring together. */
  const all = useSliced(function* () {
    if (!basis || !results) return null;
    const own = ready.filter(({ step, to }) => basis.chains.table.names.includes(step) && (to === undefined || basis.chains.table.names.includes(to)));
    return { remedies: own, told: own.length ? yield* toldSlices(basis, own, results, schedule, days) : null };
  }, [basis, results, schedule, days, worded(ready)], small);
  return { basis, suggested, each, all };
}
