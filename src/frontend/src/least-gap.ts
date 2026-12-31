// Round PB: how far apart two durations of a log must lie to be worth telling.
//
// Less than a minute was never told, whatever the log: beside cases of days a step that takes 40 seconds instead of 20 is no
// news. But a card payment is over in a second and a self-checkout in one minute. That one bank answers five times as slowly as
// the others, or that a data pipeline's jobs wait five times as long in one queue, was nowhere, and "In short" of such a log
// only said which path most cases take. What counts now is a part of how long a case typically takes, a minute at most.
import { caseSpan, logStartSource } from "./attribute-breakdown";
import type { FlatCases } from "./flat-cases";
import { middleOf } from "./timing-overview";
import type { Trace } from "./types";

/** Seconds from which on a difference is told in any log, and the part of a typical case that is enough where cases are over sooner than half an hour. */
const ALWAYS = 60, PART = 0.03;
/**
 * Round LM-C265: the least where a log's times are whole minutes. What takes 80 seconds is one minute in some rows and two in others:
 * "“Closed” typically takes 2 minutes on a Saturday, 1 minute on other days" is what the rounding made of it.
 */
const WHOLE_MINUTES = 90;
/** And the part of a typical case that is no time at all. */
const HARDLY = 0.001;
/** Cases read for how long one typically takes, spread over the log. */
const SAMPLED = 2_000;

/** The least difference (seconds) worth telling where a case typically takes so long. */
export const leastGapBeside = (typical: number): number => typical > 0 ? Math.min(ALWAYS, PART * typical) : ALWAYS;

/** Whether a time is as good as none beside a typical case: under a second where cases take a quarter of an hour, a millisecond where they take one. */
export const hardlyAny = (seconds: number, typical: number): boolean => Math.abs(seconds) < (typical > 0 ? Math.min(1, HARDLY * typical) : 1);

/** How many times as long as the others' a wait is that is told though it is short, and the part of the least difference it must come to. */
const MANY_TIMES = 6, SHORT_PART = 1 / 3;
/**
 * Round LM-C330: the least difference between two waits. At one site drivers wait 48 seconds for their card to be accepted, 4 seconds elsewhere:
 * little beside an hour of charging, and twelve times as long for whoever stands there. Not where times are whole minutes.
 */
export const leastOfWaits = (least: number) => (one: number, other: number): number => least <= ALWAYS && Math.max(one, other) >= MANY_TIMES * Math.min(one, other) ? SHORT_PART * least : least;

const known = new WeakMap<object, number>();
/** The least difference between two durations (seconds) worth telling in this log. */
export function leastGap(log: readonly Trace[] | FlatCases): number {
  let least = known.get(log);
  if (least === undefined) { const { typical, minutes } = typicalCase(log); known.set(log, least = minutes ? Math.max(WHOLE_MINUTES, leastGapBeside(typical)) : leastGapBeside(typical)); }
  return least;
}

/** How long a case of more than one moment typically takes, on the calendar; 0 where there is none. And whether the times are whole minutes. */
function typicalCase(log: readonly Trace[] | FlatCases): { typical: number; minutes: boolean } {
  const flat = "offsets" in log ? log : null, traces = flat ? null : log as readonly Trace[], size = flat ? flat.ids.length : traces!.length;
  const source = traces && logStartSource(traces), took: number[] = [], stride = Math.max(1, size / SAMPLED);
  let minutes = true;
  for (let place = 0; place < size; place += stride) {
    const index = Math.floor(place), span = flat ? flatSpan(flat, index) : caseSpan(traces![index], source);
    if (!span) continue;
    if (span.first % 60_000 || span.last % 60_000) minutes = false;
    if (span.last > span.first) took.push((span.last - span.first) / 1000);
  }
  return { typical: took.length ? middleOf(Float64Array.from(took).sort()) : 0, minutes: minutes && took.length > 0 };
}

function flatSpan({ offsets, ends, starts }: FlatCases, index: number): { first: number; last: number } | null {
  let first = Infinity, last = -Infinity;
  for (let at = offsets[index]; at < offsets[index + 1]; at++) {
    const end = ends[at];
    if (Number.isNaN(end)) continue;
    first = Math.min(first, starts && starts[at] <= end ? starts[at] : end); last = Math.max(last, end);
  }
  return last >= first ? { first, last } : null;
}
