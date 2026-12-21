import { useMemo, useState } from "react";
import type { TimeFilterMode } from "../api";
import { farDates, type FarDates } from "../far-dates";
import { clockInputValue, wallInputWithOffset, type LogClock } from "../log-clock";
import { farDaysText, spanWords } from "../report";
import { numberFormat, type Trace } from "../types";

const counted = (count: number, noun: string) => `${numberFormat.format(count)} ${noun}${count === 1 ? "" : "s"}`;

/** The time frame holding all the other events, as the Filters panel's From and To. */
export function nearTimeFrame(far: FarDates, clock: LogClock): { from: string; to: string } {
  return {
    from: wallInputWithOffset(clock, clockInputValue(clock, far.within[0], "down")),
    to: wallInputWithOffset(clock, clockInputValue(clock, far.within[1], "up")),
  };
}

/**
 * Round LM-C65: the events dated years away from all the others (1900-01-01,
 * 9999-12-31, a mistyped year), above the Event log, with one click to leave
 * them out (the events alone, or their cases).
 */
export function FarDatesNote({ far, clock, dateOnly, events, onKeep, onFilter, busy = false }: {
  far: FarDates; clock: LogClock; dateOnly: boolean;
  /** Events with a time in the log. */
  events: number;
  onKeep?: (from: string, to: string, mode: TimeFilterMode) => void;
  onFilter?: (ids: string[], keep: boolean, text: string) => void;
  busy?: boolean;
}) {
  const [dismissed, setDismissed] = useState<FarDates | null>(null);
  if (dismissed === far) return null;
  const one = far.events === 1, cases = far.cases.length, text = "cases with a date far from all the others";
  const leaveOut = () => { const { from, to } = nearTimeFrame(far, clock); onKeep?.(from, to, "events"); };
  return (
    <div className="lifecycle-steps-notice open-cases-note reveal" role="note" aria-label="Dates far from all the others">
      <p>
        <strong>{counted(far.events, "event")} {one ? "is" : "are"} dated far from all the others</strong>: {farDaysText(far)}. The other {numberFormat.format(events - far.events)} run {spanWords(clock, far.within, dateOnly)}.
        {" "}Such a date usually stands for “no date yet” or is a slip; it stretches {cases === 1 ? "its case’s duration" : `the durations of ${one ? "its case" : `these ${numberFormat.format(cases)} cases`}`} and the averages.
      </p>
      <span className="carried-filters-actions">
        {onKeep && <button type="button" className="lifecycle-steps-action" disabled={busy} onClick={leaveOut}
          title="Keep the events within the time frame of the others; the cases stay, without these events. The filter shows among the others and can be removed">Leave {one ? "this event" : "these events"} out</button>}
        {onFilter && <>
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => onFilter(far.cases, false, text)} title={`Leave out the ${text}, with all their events`}>Leave out {cases === 1 ? "its case" : `their ${numberFormat.format(cases)} cases`}</button>
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => onFilter(far.cases, true, text)} title={`Keep only the ${text}, to look at them`}>Keep only {cases === 1 ? "it" : "these"}</button>
        </>}
        <button type="button" className="btn-ghost" onClick={() => setDismissed(far)}>Not now</button>
      </span>
    </div>
  );
}

/** Round LM-C65: a chart over time leaves far dates out until the reader asks for them. */
export function useNearDates(traces: readonly Trace[]): { within: readonly [number, number] | null; far: FarDates | null; all: boolean; setAll: (all: boolean) => void } {
  const [all, setAll] = useState(false);
  const far = useMemo(() => farDates(traces), [traces]);
  return { within: far && !all ? far.within : null, far, all, setAll };
}

export function FarDatesLine({ near: { far, all, setAll } }: { near: ReturnType<typeof useNearDates> }) {
  if (!far) return null;
  return (
    <p className="work-readout far-dates-line">
      {counted(far.events, "event")} {far.events === 1 ? "is" : "are"} dated far from all the others{all ? "" : " and left out of this chart"}: {farDaysText(far)}.{" "}
      <button type="button" className="link-button" onClick={() => setAll(!all)}>{all ? "Leave them out" : "Draw them too"}</button>
    </p>
  );
}
