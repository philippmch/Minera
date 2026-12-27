// Round LM-C238: the phases (phases.ts) an opened case went through. The table of phases says that cases are in checking
// for nine days; which of a case's twenty steps are that, and for how long this one was there each time, was not to be seen.
import { eventTimes, type SpanMeasure } from "./attribute-breakdown";
import type { Phase } from "./phases";
import { eventStarts, type StartSource } from "./step-durations";
import type { Trace } from "./types";

/** One stay in a phase: from the event `from` on, for so many seconds. */
export interface CaseStay { phase: number; from: number; seconds: number }

/** The stays of a case one after the other, and by event the phase it is in (-1 before the first), as findStays of phases.ts counts them. */
export function caseStays(trace: Trace, names: readonly string[], phases: readonly Phase[], measure: SpanMeasure, source?: StartSource | null): { stays: CaseStay[]; of: Int8Array } {
  const place = new Map(phases.flatMap(({ steps }, phase) => steps.map((step) => [step, phase] as const)));
  const ends = eventTimes(trace), starts = source?.kind === "column" ? eventStarts(trace, source) : null, of = new Int8Array(trace.events.length).fill(-1), stays: CaseStay[] = [];
  let since = NaN, until = NaN;
  trace.events.forEach(({ activity }, at) => {
    const now = stays.at(-1), done = ends[at];
    of[at] = now?.phase ?? -1;
    if (Number.isNaN(done)) return;
    const begun = starts && starts[at] <= done ? starts[at] : done, phase = place.get(names[activity]);
    if (phase !== undefined && phase !== now?.phase) {
      const turn = Number.isNaN(since) ? begun : Math.max(begun, since);
      if (now && turn > since) now.seconds = measure(since, turn);
      stays.push({ phase, from: at, seconds: 0 });
      since = turn;
      of[at] = phase;
    }
    if (!(until >= done)) until = done;
  });
  const last = stays.at(-1);
  if (last && until > since) last.seconds = measure(since, until);
  return { stays, of };
}
