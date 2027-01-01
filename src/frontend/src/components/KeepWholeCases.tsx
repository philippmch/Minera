import { useEffect, useMemo, useRef } from "react";
import { casesOfLogSlices, keepWholeCases, wholeFlatCases } from "../flat-cases";
import { begunCaseSlices } from "../open-cases";
import { dataClock } from "../log-clock";
import { loadedTraces, useTraces } from "../mine-traces";
import { shownLogName } from "../opened-log-file";
import { inSlices, SlicesStopped } from "../slices";
import type { MineraExport, Trace } from "../types";
import { workCalendarSlices } from "../work-calendar";
import { showWorkCalendar } from "../working-hours";

const NONE: Trace[] = [];
/**
 * Round LM-C66: keeps the cases of the log as opened (unfiltered) once a view has loaded them, so the cases a filter
 * leaves out can be compared with those it keeps, and the log with one opened after it (LM-C67). In slices, after the page shows.
 * Round LM-C128: and reads off them the hours the log is worked in and its days off, for the working hours of every view.
 */
export function KeepWholeCases({ data, wholeId, onKept }: { data: MineraExport; wholeId: string; onKept?: () => void }) {
  const load = useTraces(data, false), held = useRef<{ data: MineraExport; traces: Trace[] } | null>(null);
  // Round SN: cases once loaded are read to the end, also when a filter set meanwhile has other cases loaded.
  if (held.current?.data !== data) held.current = null;
  if (load.status === "ready") held.current = { data, traces: loadedTraces(load) };
  const ready = held.current !== null, traces = held.current?.traces ?? NONE;
  const names = useMemo(() => data.activities.map((activity) => activity.name), [data.activities]);
  useEffect(() => {
    if (!ready || wholeFlatCases(wholeId)) return;
    const stop = new AbortController();
    const handle = window.setTimeout(() => inSlices((function* () {
      const table = { ...yield* casesOfLogSlices(traces, names), begun: yield* begunCaseSlices(traces, names) }, clock = dataClock(data, traces);
      return { table, clock, calendar: yield* workCalendarSlices(table, clock) };
    })(), stop.signal).then(({ table, clock, calendar }) => { keepWholeCases(wholeId, table, shownLogName(data.dataset), clock); showWorkCalendar(wholeId, calendar); onKept?.(); },
      (error: unknown) => { if (!(error instanceof SlicesStopped)) throw error; }), 100);
    return () => { stop.abort(); window.clearTimeout(handle); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `onKept` is told of what is kept, it does not change it
  }, [ready, traces, names, wholeId, data]);
  return null;
}
