import { useMemo } from "react";
import { logDateOnly } from "../attribute-breakdown";
import { itsDaySlices, type ItsDay } from "../before-date";
import { noProcess } from "../booked-hours";
import { dataClock } from "../log-clock";
import { shownLogName } from "../opened-log-file";
import { logCasesSlices } from "../over-time";
import { resourceWaitSlices, type ResourceWaits } from "../resource-waits";
import { SLICED_EVENTS } from "../slices";
import { outsideAmong, plainName, systemsAmong, useSystemMarks } from "../system-work";
import { calendarSeconds, dayDuration, longDuration, workingDuration, type Measure } from "../timing-overview";
import type { MineraExport, Trace } from "../types";
import { weekTimeSlices, type WeekFinding } from "../week-times";
import { useWorkingHours, workingSchedule } from "../working-hours";
import { useSliced } from "./useSliced";

/** Round LM-C114: whom the cases of a log wait for (resource-waits.ts), and how a wait is written (on the calendar or in working hours); null until counted, or where no case is finished. */
export function useResourceWaits(data: MineraExport, traces: readonly Trace[], names: readonly string[], logEnd: number | null): { waits: ResourceWaits | null; /** Round LM-C156: at which hours and on which days, where somebody keeps a step waiting. */ week: readonly WeekFinding[]; /** Round LM-C282: the steps that wait for the day a case names. */ itsDays: readonly ItsDay[]; duration: (seconds: number) => string; measure: Measure } {
  const [marks] = useSystemMarks(shownLogName(data.dataset ?? "")), [working] = useWorkingHours();
  const clock = useMemo(() => dataClock(data, traces), [data, traces]), schedule = useMemo(() => workingSchedule(working, clock), [working, clock]), measure = schedule?.measure ?? calendarSeconds;
  const dateOnly = useMemo(() => traces.length > 0 && logDateOnly(traces, clock), [traces, clock]);
  const { apart, systems } = useMemo(() => { const all = (data.resources?.resources ?? []).map((resource) => resource.name), systems = systemsAmong(all, marks).map(plainName); return { systems, apart: [...systems, ...outsideAmong(all, marks).map(plainName)] }; }, [data.resources, marks]);
  const waits = useSliced(function* () { return traces.length && data.resources?.resources.length && !noProcess(traces) ? { value: yield* resourceWaitSlices(yield* logCasesSlices(traces, names, logEnd), measure, apart, systems) } : null; }, [traces, names, measure, apart, systems, logEnd], !(data.event_count >= SLICED_EVENTS));
  const slow = Boolean(waits?.value?.slow.length);
  const week = useSliced(function* () { return slow ? yield* weekTimeSlices(yield* logCasesSlices(traces, names, logEnd), clock, measure, schedule !== null) : []; }, [slow, traces, names, logEnd, clock, measure, schedule], !(data.event_count >= SLICED_EVENTS));
  const itsDays = useSliced(function* () { return waits?.value ? yield* itsDaySlices((yield* logCasesSlices(traces, names, logEnd)).table, clock, measure) : []; }, [waits, traces, names, logEnd, clock, measure], !(data.event_count >= SLICED_EVENTS));
  return { waits: waits?.value ?? null, itsDays: itsDays ?? [], week: week ?? [], measure, duration: (seconds) => schedule ? workingDuration(seconds, schedule.dayHours) : dateOnly ? dayDuration(seconds) : longDuration(seconds) };
}
