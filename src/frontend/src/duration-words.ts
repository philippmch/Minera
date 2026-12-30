import { logDateOnly } from "./attribute-breakdown";
import type { LogClock } from "./log-clock";
import { dayDuration, longDuration, workingWords } from "./timing-overview";
import type { Trace } from "./types";

/** Round QP: how a log's durations are said: in working hours where these are counted, in days where it holds dates alone. */
export const durationWords = (traces: readonly Trace[], clock: LogClock, schedule: { dayHours: number } | null): (seconds: number) => string =>
  schedule ? workingWords(schedule.dayHours) : logDateOnly(traces, clock) ? dayDuration : longDuration;
