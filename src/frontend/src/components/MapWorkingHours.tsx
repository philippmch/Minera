import { useMemo } from "react";
import { dataClock } from "../log-clock";
import { loadedTraces, useTraces } from "../mine-traces";
import { caseDurationSlices } from "../timing-overview";
import { mayHaveStartColumn, startCaseDurationStatSlices, startPathWaitSlices } from "../start-durations";
import { logStartSource } from "../attribute-breakdown";
import { calendarSeconds } from "../timing-overview";
import { formatDuration } from "../types";
import type { MineraExport } from "../types";
import { durationStats, pathWaitSlices, shortWorking, useWorkingHours, workingSchedule } from "../working-hours";
import type { MapWorking } from "./ProcessMap";
import { WorkingHoursControl } from "./WorkingHoursControl";
import { known, SLICED_EVENTS } from "../slices";
import { useSliced } from "./useSliced";

/**
 * Round LM-C9: the Process map's performance view in working hours. The
 * cases are loaded only once the view shows times with the setting on; each
 * path's wait is then measured on them (through the hidden activities, as
 * the map draws the path), as is each case's first-to-last-event time.
 */
export function useMapWorking(data: MineraExport | null, hidden: ReadonlySet<number> | undefined, performance: boolean): MapWorking | undefined {
  const [working, setWorking] = useWorkingHours();
  const shown = data ?? EMPTY;
  // Round LM-C41: a log with a column named like a step start loads its cases for the performance view too, so its
  // paths wait from one step's end to the next one's start, as Timing measures them.
  const named = useMemo(() => mayHaveStartColumn((data?.event_attributes ?? []).map((attribute) => attribute.key)), [data]);
  const load = useTraces(shown, Boolean(data) && performance && (working.on || named));
  const traces = loadedTraces(load);
  const clock = useMemo(() => dataClock(data, traces), [data, traces]);
  const schedule = useMemo(() => workingSchedule(working, clock), [working, clock]);
  const counted = schedule && traces.length ? schedule : null;
  const starts = useMemo(() => {
    const source = named && traces.length ? logStartSource(traces) : null;
    return source?.kind === "column" ? source : null;
  }, [named, traces]);
  const measure = counted?.measure ?? (starts ? calendarSeconds : null);
  // Round LM-C70: on a big log in slices, the calendar's times shown until they are ready.
  const small = useMemo(() => traces.reduce((sum, trace) => sum + trace.events.length, 0) < SLICED_EVENTS, [traces]);
  const waits = useSliced(() => !measure ? known(null) : starts ? startPathWaitSlices(traces, starts, measure, hidden) : pathWaitSlices(traces, measure, hidden), [traces, measure, starts, hidden], small);
  // Round LM-C13: every path's working wait for the paths table (the map's own leave out hidden activities).
  const allWaits = useSliced(() => !measure ? known(null) : !hidden?.size ? known(waits) : starts ? startPathWaitSlices(traces, starts, measure) : pathWaitSlices(traces, measure), [traces, measure, starts, hidden, waits], small);
  // Round LM-C40: a log with a start column measures its cases from their first step's start, as Timing does.
  const startCaseDuration = useSliced(() => startCaseDurationStatSlices(traces), [traces], small) ?? undefined;
  const workingDuration = useSliced(function* () {
    if (!counted) return null;
    return (yield* startCaseDurationStatSlices(traces, counted.measure)) ?? durationStats((yield* caseDurationSlices(traces, counted.measure)).map(entry => entry.seconds));
  }, [traces, counted], small) ?? undefined;
  const caseDuration = counted ? workingDuration : startCaseDuration;
  if (!data) return undefined;
  const dayHours = schedule?.dayHours ?? 8;
  const note = !working.on || !schedule ? undefined
    : load.status === "loading" || load.status === "idle" ? "Loading the cases to count their working hours…"
    : load.status === "error" ? `${load.error} The times are on the calendar.`
    : load.status === "unavailable" || !traces.length ? "The cases of this log are not at hand, so the times are on the calendar."
    : !waits ? "Counting the working hours…"
    : `Times in working hours: "wh" is a working hour, "wd" a working day of ${Math.round(dayHours * 10) / 10} h.`;
  return {
    control: <WorkingHoursControl working={working} setWorking={setWorking} schedule={schedule} clock={clock} />,
    waits,
    allWaits,
    caseDuration,
    startCaseDuration,
    label: counted ? (seconds => shortWorking(seconds, dayHours)) : formatDuration,
    dayHours,
    ...(counted ? { measure: counted.measure } : {}),
    ...(starts ? { starts } : {}),
    note,
  };
}

const EMPTY = { activities: [], edges: [], variants: [] } as unknown as MineraExport;
