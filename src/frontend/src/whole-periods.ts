// Round LM-C76: a time frame of a whole month, quarter or year, picked by its name. Two date fields with a time of day
// each took a dozen keys, and a frame "to 30 November" typed as such ended as that day began.
import { nextPeriod, periodLabel, periodStart } from "./work-over-time";

export interface WholePeriod { label: string; from: string; to: string; }
export interface WholePeriods { years: WholePeriod[]; quarters: WholePeriod[]; months: WholePeriod[]; }

/** Months listed; a log of centuries (a date typed wrong) has its last ones. */
const MOST_MONTHS = 60, MOST_QUARTERS = 24, MOST_YEARS = 20;

/** The time frame's fields for the days from `first` up to `next` (both a day's start, epoch ms of the log's clock read as UTC). */
const frame = (label: string, first: number, next: number): WholePeriod => ({ label, from: new Date(first).toISOString().slice(0, 16), to: new Date(next - 1000).toISOString().slice(0, 19) });

/** The whole periods a log from `start` to `end` (datetime-local values on its clock) reaches into, the latest first; a kind with one period only is left out. */
export function wholePeriods(start: string | undefined, end: string | undefined): WholePeriods | null {
  const low = Date.parse(`${start}Z`), high = Date.parse(`${end}Z`);
  if (!(low <= high)) return null;
  const run = (period: "month" | "quarter", most: number) => {
    const found: WholePeriod[] = [];
    for (let at = periodStart(high, period); found.length < most && nextPeriod(at, period) > low; at = periodStart(at - 1, period)) found.push(frame(periodLabel(at, period), at, nextPeriod(at, period)));
    return found.length > 1 ? found : [];
  };
  const last = new Date(high).getUTCFullYear(), first = Math.max(new Date(low).getUTCFullYear(), last - MOST_YEARS + 1);
  const years = last === first ? [] : Array.from({ length: last - first + 1 }, (_, index) => frame(String(last - index), Date.UTC(last - index, 0, 1), Date.UTC(last - index + 1, 0, 1)));
  const months = run("month", MOST_MONTHS);
  return months.length ? { years, quarters: run("quarter", MOST_QUARTERS), months } : null;
}
