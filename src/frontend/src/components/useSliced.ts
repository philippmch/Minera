import { useEffect, useMemo, useState, type DependencyList } from "react";
import { inSlices, SlicesStopped, wholly, type Slices } from "../slices";

const sameList = (a: DependencyList, b: DependencyList) => a.length === b.length && a.every((item, index) => Object.is(item, b[index]));

/**
 * Round LM-C33: sliced work's answer for a component: at once while
 * rendering when `now` (a small log, where it takes a few milliseconds and
 * a "Counting…" line would only flicker), else null until `inSlices` has run
 * it after the page painted. The work starts again when `deps` change, and
 * stops when they change again first or the component goes away.
 */
export function useSliced<T>(make: () => Slices<T>, deps: DependencyList, now: boolean): T | null {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const immediate = useMemo(() => now ? wholly(make()) : null, [now, ...deps]);
  const [later, setLater] = useState<{ deps: DependencyList; value: T } | null>(null);
  useEffect(() => {
    if (now) return;
    const stop = new AbortController();
    inSlices(make(), stop.signal).then((value) => setLater({ deps, value }), (error: unknown) => { if (!(error instanceof SlicesStopped)) throw error; });
    return () => stop.abort();
  }, [now, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  if (now) return immediate;
  return later && sameList(later.deps, deps) ? later.value : null;
}
