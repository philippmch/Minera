import { useEffect, useMemo } from "react";
import { farDateSlices } from "../far-dates";
import { flatCaseSlices, keepWholeCases, wholeFlatCases } from "../flat-cases";
import { dataClock } from "../log-clock";
import { loadedTraces, useTraces } from "../mine-traces";
import { shownLogName } from "../opened-log-file";
import { inSlices, SlicesStopped } from "../slices";
import type { MineraExport } from "../types";

/**
 * Round LM-C66: keeps the cases of the log as opened (unfiltered) once a view has loaded them, so the cases a filter
 * leaves out can be compared with those it keeps, and the log with one opened after it (LM-C67). In slices, after the page shows.
 */
export function KeepWholeCases({ data, wholeId }: { data: MineraExport; wholeId: string }) {
  const load = useTraces(data, false), ready = load.status === "ready", traces = loadedTraces(load);
  const names = useMemo(() => data.activities.map((activity) => activity.name), [data.activities]);
  useEffect(() => {
    if (!ready || wholeFlatCases(wholeId)) return;
    const stop = new AbortController();
    const work = function* () { const far = yield* farDateSlices(traces); return yield* flatCaseSlices(traces, names, far?.within); };
    const handle = window.setTimeout(() => inSlices(work(), stop.signal).then((table) => keepWholeCases(wholeId, table, shownLogName(data.dataset), dataClock(data, traces)),
      (error: unknown) => { if (!(error instanceof SlicesStopped)) throw error; }), 100);
    return () => { stop.abort(); window.clearTimeout(handle); };
  }, [ready, traces, names, wholeId, data]);
  return null;
}
