import { useState } from "react";
import type { CutSide, OpenCases } from "../open-cases";
import { formatDuration, numberFormat } from "../types";

const SHOWN_STEPS = 3;

/** The words that name the cases the log's time frame cuts short, as the filters say them. */
export function openCasesText(open: Pick<OpenCases, "end" | "start">): string {
  return open.end && open.start ? "cases running at the log's start or end" : open.end ? "cases still running at the log's end" : "cases already running at the log's start";
}

function Side({ side, end, when }: { side: CutSide; end: boolean; when: string }) {
  const one = side.ids.length === 1;
  const steps = side.steps.slice(0, SHOWN_STEPS);
  const more = side.steps.length - steps.length;
  const usual = side.usual.slice(0, 3).map((name) => `“${name}”`).join(", ") + (side.usual.length > 3 ? ` and ${side.usual.length - 3} more` : "");
  return (
    <>
      <strong>{numberFormat.format(side.ids.length)} case{one ? " was" : "s were"} probably {end ? "still running when the log ends" : "already running when the log begins"}</strong> ({when}):{" "}
      {one ? "it" : "they"} {end ? "stopped at a step most cases go on from, less than its usual wait before the end" : "start at a step most cases come to from an earlier one, less than its usual wait after the start"}:{" "}
      {steps.map((step, index) => (
        <span key={step.activity} title={`95% of the ${numberFormat.format(step.goOn)} times a case ${end ? "went on from" : "came to"} “${step.name}”, it did within ${formatDuration(step.within)}`}>
          {index > 0 ? ", " : ""}“{step.name}” ({numberFormat.format(step.cases)})
        </span>
      ))}
      {more > 0 ? ` and ${more} more step${more === 1 ? "" : "s"}` : ""}.
      {usual && <> Cases usually {end ? "end" : "start"} with {usual}.</>}
    </>
  );
}

/**
 * Round LM-C23: the cases the log's time frame cuts short (still running
 * when it ends, already running when it begins), above the Event log: how
 * many, the steps they stop (start) at, how much shorter they look, and one
 * click to leave them out (or keep only them).
 */
export function OpenCasesNote({ open, timeText, duration, onFilter, busy = false }: {
  open: OpenCases;
  /** A time as the log writes it ("2025-01-07 10:12 +01:00"). */
  timeText: (ms: number) => string;
  /** How a duration is shown (working hours when they are counted). */
  duration?: (seconds: number | null) => string;
  /** Leave the cases out (false) or keep only them (true); absent when the log cannot be filtered. */
  onFilter?: (ids: string[], keep: boolean, text: string) => void;
  busy?: boolean;
}) {
  const [dismissed, setDismissed] = useState<string | null>(null);
  const key = `${open.ids.length}:${open.ids[0]}:${open.ids[open.ids.length - 1]}`;
  if (dismissed === key) return null;
  const shown = duration ?? formatDuration;
  const count = numberFormat.format(open.ids.length);
  const share = (100 * open.ids.length) / Math.max(1, open.total);
  const percent = share < 1 ? "under 1%" : `${Math.round(share)}%`;
  const one = open.ids.length === 1;
  const text = openCasesText(open);
  return (
    <div className="lifecycle-steps-notice open-cases-note reveal" role="note" aria-label="Cases cut short by the log's time frame">
      <p>
        {open.end && <Side side={open.end} end when={`${timeText(open.end.at)}`} />}
        {open.end && open.start && " "}
        {open.start && <Side side={open.start} end={false} when={`${timeText(open.start.at)}`} />}
        {open.median !== null && open.othersMedian !== null && open.allMedian !== null && <>
          {" "}Within the log {one ? "it runs" : `these ${count} cases (${percent}) run typically`} <strong>{shown(open.median)}</strong>, the other cases {shown(open.othersMedian)}
          {shown(open.allMedian) === shown(open.othersMedian)
            ? `; the median case duration is ${shown(open.allMedian)} with or without ${one ? "it" : "them"}.`
            : <>, so the median case duration reads {shown(open.allMedian)} with {one ? "it" : "them"} and <strong>{shown(open.othersMedian)}</strong> without.</>}
        </>}
      </p>
      <span className="carried-filters-actions">
        {onFilter && <>
          <button type="button" className="lifecycle-steps-action" disabled={busy} onClick={() => onFilter(open.ids, false, text)}
            title={`Leave out the ${count} ${text}; the filter shows among the others and can be removed`}>
            Leave {one ? "it" : "them"} out
          </button>
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => onFilter(open.ids, true, text)}
            title={`Keep only the ${count} ${text}`}>
            Keep only {one ? "it" : "these"}
          </button>
        </>}
        <button type="button" className="btn-ghost" onClick={() => setDismissed(key)}>Not now</button>
      </span>
    </div>
  );
}
