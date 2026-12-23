// Round LM-C116: what the events of an opened case say beside each other.
//
// A row of a case repeated its programme, its customer and its region, the same on all fourteen rows, and what did change
// was somewhere among them. What stays the same through the case is said once above its events now, and each event says how
// long it came after the one before: that is what a case is opened for.
import { eventTimes, type SpanMeasure } from "./attribute-breakdown";
import type { Trace } from "./types";

/** The columns with one value on every event of the case, in their order; none for a case of a single event. */
export function sameThroughout({ events }: Pick<Trace, "events">): [string, string][] {
  const first = events[0]?.attributes;
  return !first || events.length < 2 ? [] : Object.entries(first).filter(([key, value]) => events.every((event) => event.attributes?.[key] === value)) as [string, string][];
}

/** The part of the case's time a pause must be to stand out as where it went. */
const LONG = 0.3;

/** How long each event came after the one before (seconds, NaN where either has no time), and the longest where it is a good part of the case; -1: none. */
export function gapsBefore(trace: Trace, measure: SpanMeasure): { gaps: Float64Array; longest: number } {
  const times = eventTimes(trace), gaps = Float64Array.from(times, (time, at) => at === 0 ? NaN : measure(times[at - 1], time));
  let longest = -1, total = 0;
  gaps.forEach((gap, at) => { if (!(gap > 0)) return; total += gap; if (longest < 0 || gap > gaps[longest]) longest = at; });
  return { gaps, longest: trace.events.length > 2 && longest >= 0 && gaps[longest] >= LONG * total ? longest : -1 };
}
