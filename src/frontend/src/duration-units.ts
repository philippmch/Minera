// The units a length of time is typed in (Filters panel), and what is typed in seconds.
/**
 * The units the case-duration bounds are typed in. Round LM-C10: working
 * hours and working days count only the working-hours schedule (the one the
 * Timing view and the Process map use), each time on the log's own clock.
 */
export const DURATION_UNITS = ["seconds", "minutes", "hours", "days", "weeks", "working hours", "working days"] as const;
export type DurationUnit = (typeof DURATION_UNITS)[number];
const DURATION_UNIT_SECONDS: Record<DurationUnit, number> = {
  seconds: 1, minutes: 60, hours: 3600, days: 86400, weeks: 604800, "working hours": 3600, "working days": 8 * 3600,
};

export const isWorkingUnit = (unit: DurationUnit): boolean => unit === "working hours" || unit === "working days";

/** A bound typed in `unit` as the seconds the backend filters by (a working day of `dayHours`). */
export function durationSeconds(value: string, unit: DurationUnit, dayHours = 8): number {
  const seconds = Number(value) * (unit === "working days" ? dayHours * 3600 : DURATION_UNIT_SECONDS[unit]);
  // 0.1 hours is 360 s, not 360.00000000000006.
  return Number.isFinite(seconds) ? Math.round(seconds * 1e6) / 1e6 : seconds;
}
