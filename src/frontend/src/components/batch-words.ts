// How batches are written, shared by those a log was mined with (Batches.tsx) and those found since (FoundBatches.tsx).
import { clockText, clockZone, UTC_CLOCK, type LogClock } from "../log-clock";

export function toDate(value: number): Date | null {
  if (!Number.isFinite(value)) return null;
  const date = new Date(Math.abs(value) < 1e12 ? value * 1000 : value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** An instant on the log's clock: "2011-04-21 12:49:47" (round LM-C3: it was always UTC). */
function instant(value: number, clock: LogClock): string {
  const date = toDate(value);
  return date ? clockText(clock, date.getTime()) : Number.isFinite(value) ? String(value) : "unknown time";
}

/**
 * A span, with the date written once when both ends fall on the same day
 * (round LM-C2), in the log's own time with its offset (" UTC" for UTC logs).
 */
export function batchSpan(start: number, complete: number, clock: LogClock = UTC_CLOCK): string {
  const from = instant(start, clock), to = instant(complete, clock);
  const end = toDate(complete), zone = end ? clockZone(clock, end.getTime()) : clock.utc && !clock.unnamed ? " UTC" : "";
  const startDate = toDate(start), startZone = startDate ? clockZone(clock, startDate.getTime()) : zone;
  if (from === to) return `${from}${zone}`;
  if (startZone !== zone) return `${from}${startZone} – ${to}${zone}`;
  if (from.length === 19 && to.length === 19 && from.slice(0, 10) === to.slice(0, 10)) return `${from} – ${to.slice(11)}${zone}`;
  return `${from} – ${to}${zone}`;
}

/** Batches listed per pair before "Show all". */
export const BATCHES_SHOWN = 20;
/** Categories shown before "Show all". */
export const BATCH_GROUPS_SHOWN = 10;
/** Events listed of a batch before "Show all". */
export const BATCH_EVENTS_SHOWN = 50;
