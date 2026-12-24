import { useEffect, useMemo, useRef, useState, type DependencyList } from "react";
import { useShownEndMarks } from "../end-marks";
import { inSlices, SlicesStopped, wholly, type Quietly, type Slices } from "../slices";

export const sameList = (a: DependencyList, b: DependencyList) => a.length === b.length && a.every((item, index) => Object.is(item, b[index]));

/**
 * Round LM-C33: sliced work's answer for a component: at once while
 * rendering when `now` (a small log, where it takes a few milliseconds and
 * a "Counting…" line would only flicker), else null until `inSlices` has run
 * it after the page painted. The work starts again when `deps` change, and
 * stops when they change again first or the component goes away.
 * Round LM-C118: also when a step is marked as an end: what is finished, still running or stopped is part of most answers.
 * Round NG: `quietly` after all else the page works out (round NI: "first": before it; round NP: "next": after that, before the rest).
 */
export function useSliced<T>(make: () => Slices<T>, given: DependencyList, now: boolean, quietly: Quietly = false): T | null {
  const ends = useShownEndMarks(), deps = [ends, ...given];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const immediate = useMemo(() => now ? wholly(make()) : null, [now, ...deps]);
  const [later, setLater] = useState<{ deps: DependencyList; value: T } | null>(null);
  useEffect(() => {
    if (now) return;
    const stop = new AbortController();
    inSlices(make(), stop.signal, undefined, quietly).then((value) => setLater({ deps, value }), (error: unknown) => { if (!(error instanceof SlicesStopped)) throw error; });
    return () => stop.abort();
  }, [now, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  if (now) return immediate;
  return later && sameList(later.deps, deps) ? later.value : null;
}

/**
 * Round MM: `useSliced`, showing the last answer while the next one is worked
 * out, as long as `same` has not changed (another order of the same cases):
 * null only before the first answer for `same`.
 */
export function useSlicedKept<T extends object>(make: () => Slices<T>, deps: DependencyList, same: DependencyList, now: boolean): T | null {
  const value = useSliced(make, deps, now);
  const last = useRef<{ same: DependencyList; value: T } | null>(null);
  if (value) last.current = { same, value };
  return value ?? (last.current && sameList(last.current.same, same) ? last.current.value : null);
}
