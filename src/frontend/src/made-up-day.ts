// Times without a day (csv-clock-times.ts) are put on a made-up one, whose date is not to be told as if the log said it.

/** A Monday, so that a week's working hours count its times. */
export const MADE_UP_DAY = "2000-01-03";

/** Whether a log from `first` to `last` (epoch ms on its clock) is on made-up days: it begins on the first of them and is over in about a year (round LM-C101: a course counted in days), as one of the year 2000 seldom is. */
export const isMadeUp = (first: number, last: number): boolean => first >= Date.parse(MADE_UP_DAY) && first < Date.parse(MADE_UP_DAY) + 86_400_000 && last - first < 400 * 86_400_000;
