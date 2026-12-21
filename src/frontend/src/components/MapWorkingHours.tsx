import { useMemo } from "react";
import { dataClock } from "../log-clock";
import { loadedTraces, useTraces } from "../mine-traces";
import { caseDurations } from "../timing-overview";
import { startCaseDurationStats } from "../start-durations";
import type { MineraExport } from "../types";
import { durationStats, pathWaits, shortWorking, useWorkingHours, workingSchedule } from "../working-hours";
import type { MapWorking } from "./ProcessMap";
import { WorkingHoursControl } from "./WorkingHoursControl";

/**
 * Round LM-C9: the Process map's performance view in working hours. The
 * cases are loaded only once the view shows times with the setting on; each
 * path's wait is then measured on them (through the hidden activities, as
 * the map draws the path), as is each case's first-to-last-event time.
 */
export function useMapWorking(data: MineraExport | null, hidden: ReadonlySet<number> | undefined, performance: boolean): MapWorking | undefined {
  const [working, setWorking] = useWorkingHours();
  const known = data ?? EMPTY;
  const load = useTraces(known, Boolean(data) && performance && working.on);
  const traces = loadedTraces(load);
  const clock = useMemo(() => dataClock(data, traces), [data, traces]);
  const schedule = useMemo(() => workingSchedule(working, clock), [working, clock]);
  const counted = schedule && traces.length ? schedule : null;
  const waits = useMemo(() => counted ? pathWaits(traces, counted.measure, hidden) : null, [traces, counted, hidden]);
  // Round LM-C13: every path's working wait for the paths table (the map's own leave out hidden activities).
  const allWaits = useMemo(() => counted ? (hidden?.size ? pathWaits(traces, counted.measure) : waits) : null, [traces, counted, hidden, waits]);
  // Round LM-C40: a log with a start column measures its cases from their first step's start, as Timing does.
  const caseDuration = useMemo(() => counted ? (startCaseDurationStats(traces, counted.measure) ?? durationStats(caseDurations(traces, counted.measure).map(entry => entry.seconds))) ?? undefined : undefined, [traces, counted]);
  const startCaseDuration = useMemo(() => startCaseDurationStats(traces) ?? undefined, [traces]);
  if (!data) return undefined;
  const dayHours = schedule?.dayHours ?? 8;
  const note = !working.on || !schedule ? undefined
    : load.status === "loading" || load.status === "idle" ? "Loading the cases to count their working hours…"
    : load.status === "error" ? `${load.error} The times are on the calendar.`
    : load.status === "unavailable" || !traces.length ? "The cases of this log are not at hand, so the times are on the calendar."
    : `Times in working hours: "wh" is a working hour, "wd" a working day of ${Math.round(dayHours * 10) / 10} h.`;
  return {
    control: <WorkingHoursControl working={working} setWorking={setWorking} schedule={schedule} clock={clock} />,
    waits,
    allWaits,
    caseDuration,
    startCaseDuration,
    label: seconds => shortWorking(seconds, dayHours),
    dayHours,
    ...(counted ? { measure: counted.measure } : {}),
    note,
  };
}

const EMPTY = { activities: [], edges: [], variants: [] } as unknown as MineraExport;
