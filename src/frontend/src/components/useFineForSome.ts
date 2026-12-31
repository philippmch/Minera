import { useMemo } from "react";
import { alignedForSome } from "../fine-for-some";
import { loadedTraces, useTraces } from "../mine-traces";
import { logCasesSlices } from "../over-time";
import { fineForIn, type OwnModel } from "../own-model";
import { SLICED_EVENTS, type Slices } from "../slices";
import type { Alignments, MineraExport } from "../types";
import { useSlicedKept } from "./useSliced";

/** Round RR: the alignments with the cases apart something is fine for; as the server gave them until the cases are there, and where nothing is. */
export function useFineForSome(found: Alignments, own: OwnModel | undefined, data: MineraExport, logEnd: number | null): Alignments {
  const some = useMemo(() => own ? fineForIn(own) : [], [own?.fineFor, own?.match]), asked = some.length > 0;
  const load = useTraces(data, asked), traces = loadedTraces(load), ready = asked && load.status === "ready" && traces.length > 0, names = useMemo(() => data.activities.map(({ name }) => name), [data.activities]);
  function* split(): Slices<Alignments> { return ready ? yield* alignedForSome(found, data.activities, some, traces, (yield* logCasesSlices(traces, names, logEnd)).table) : found; }
  return useSlicedKept(split, [found, some, ready, traces, names, logEnd], [found], !(data.event_count >= SLICED_EVENTS)) ?? found;
}
