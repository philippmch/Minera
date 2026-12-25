import { useState } from "react";
import { markEnd, unmarkEnd, useShownEndMarks } from "../end-marks";
import { cutName } from "../display-label";
import { howFarTable, mostStop, STOPPED_CASES_TEXT, worstDropOff, type CutSide, type DropOff, type OpenCases, type StoppedCases } from "../open-cases";
import { durationCell, longDuration } from "../timing-overview";
import { numberFormat } from "../types";
import { TableExport } from "./TableExport";

const SHOWN_STEPS = 3;

/** The words that name the cases the log's time frame cuts short, as the filters say them. */
export function openCasesText(open: Pick<OpenCases, "end" | "start">): string {
  return open.end && open.start ? "cases running at the log's start or end" : open.end ? "cases still running at the log's end" : "cases already running at the log's start";
}

function Side({ side, end, when }: { side: CutSide; end: boolean; when: string }) {
  const one = side.ids.length === 1;
  const steps = side.steps.slice(0, SHOWN_STEPS);
  const more = side.steps.length - steps.length;
  const { unended = [] } = side, there = unended.reduce((sum, { cases }) => sum + cases, 0);
  const usual = side.usual.slice(0, 3).map((name) => `“${cutName(name)}”`).join(", ") + (side.usual.length > 3 ? ` and ${side.usual.length - 3} more` : "");
  return (
    <>
      <strong>{numberFormat.format(side.ids.length)} case{one ? " was" : "s were"} probably {end ? "still running when the log ends" : "already running when the log begins"}</strong> ({when}):{" "}
      {there > 0 && <>
        {there === side.ids.length ? one ? "its" : "their" : `of ${numberFormat.format(there)} the`} last step has started and not ended:{" "}
        {unended.slice(0, SHOWN_STEPS).map(({ activity, name, cases }, index) => <span key={activity} title={name}>{index > 0 ? ", " : ""}“{cutName(name)}” ({numberFormat.format(cases)})</span>)}
        {unended.length > SHOWN_STEPS ? ` and ${unended.length - SHOWN_STEPS} more step${unended.length === SHOWN_STEPS + 1 ? "" : "s"}` : ""}.{steps.length > 0 && " "}
      </>}
      {steps.length > 0 && <>{there > 0 ? "The others" : one ? "it" : "they"} {end ? "stopped at a step most cases go on from, less than its usual wait before the end" : `${one ? "starts" : "start"} at a step most cases come to from an earlier one, less than its usual wait after the start`}:{" "}
      {steps.map((step, index) => (
        <span key={step.activity} title={`95% of the ${numberFormat.format(step.goOn)} times a case ${end ? "went on from" : "came to"} “${step.name}”, it did within ${longDuration(step.within)}`}>
          {index > 0 ? ", " : ""}“{cutName(step.name)}” ({numberFormat.format(step.cases)})
        </span>
      ))}
      {more > 0 ? ` and ${more} more step${more === 1 ? "" : "s"}` : ""}.</>}
      {usual && !(there > 0 && !steps.length) && <> Cases usually {end ? "end" : "start"} with {usual}.</>}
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
  const shown = duration ?? durationCell;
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
        {open.median !== null && open.othersMedian !== null && open.allMedian !== null && open.median + open.othersMedian > 0 && <>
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


/** Round LM-C164: how many cases come to each step of the usual way, and how many leave off there. */
function HowFar({ along, total, onFilter, busy }: { along: readonly DropOff[]; total: number; onFilter?: (ids: string[], keep: boolean, text: string) => void; busy: boolean }) {
  const percent = (part: number, whole: number) => { const share = 100 * part / Math.max(1, whole); return part && share < 1 ? "under 1%" : `${Math.round(share)}%`; };
  const worst = worstDropOff(along);
  return (
    <table className="activity-table how-far" aria-label="How far the cases get">
      <thead><tr><th>Step</th><th>Get there</th><th className="bar-col" aria-hidden="true" /><th>Leave off there</th>{onFilter && <th aria-label="Filter" />}</tr></thead>
      <tbody>{along.map((step) => (
        <tr key={step.activity}>
          <td title={step.name}>{cutName(step.name)}</td>
          <td className="num">{numberFormat.format(step.came)} ({percent(step.came, total)})</td>
          <td className="bar-col" aria-hidden="true"><span className="how-far-bar" style={{ width: `${100 * step.came / Math.max(total, along[0].came)}%` }}><i style={{ width: `${100 * step.ids.length / step.came}%` }} /></span></td>
          <td className="num" title={step.ids.length ? `${numberFormat.format(step.ids.length)} of the ${numberFormat.format(step.came)} cases that come to “${step.name}” go no further` : undefined}>{step.ids.length ? step === worst ? <strong>{numberFormat.format(step.ids.length)} ({percent(step.ids.length, step.came)})</strong> : `${numberFormat.format(step.ids.length)} (${percent(step.ids.length, step.came)})` : "–"}</td>
          {onFilter && <td>{step.ids.length > 0 && <button type="button" className="btn-ghost" disabled={busy} title={`Keep only the ${numberFormat.format(step.ids.length)} cases that leave off at “${step.name}”`} onClick={() => onFilter(step.ids, true, `cases that leave off at “${step.name}”`)}>Keep</button>}</td>}
        </tr>
      ))}</tbody>
    </table>
  );
}

/**
 * Round LM-C24: the cases that stop early, at a step most cases go on from,
 * long before the log ends (closed outside the log, cancelled or left
 * unfinished): how many, where they stop, how short they look beside the
 * cases that end as usual, and one click to leave them out (or keep only them).
 */
export function StoppedCasesNote({ stopped, duration, onFilter, busy = false, fileBase = "log" }: {
  stopped: StoppedCases;
  fileBase?: string;
  duration?: (seconds: number | null) => string;
  onFilter?: (ids: string[], keep: boolean, text: string) => void;
  busy?: boolean;
}) {
  const [dismissed, setDismissed] = useState<string | null>(null);
  const key = `${stopped.ids.length}:${stopped.ids[0]}:${stopped.ids[stopped.ids.length - 1]}`;
  if (dismissed === key) return null;
  const shown = duration ?? durationCell;
  const count = numberFormat.format(stopped.ids.length);
  const one = stopped.ids.length === 1;
  const share = (100 * stopped.ids.length) / Math.max(1, stopped.total);
  const percent = share < 1 ? "under 1%" : `${Math.round(share)}%`;
  const steps = stopped.steps.slice(0, SHOWN_STEPS);
  const more = stopped.steps.length - steps.length;
  const usual = stopped.usual.slice(0, 3).map((name) => `“${cutName(name)}”`).join(", ") + (stopped.usual.length > 3 ? ` and ${stopped.usual.length - 3} more` : "");
  const text = STOPPED_CASES_TEXT;
  // Round LM-C90: a case's steps all at one time (a path in one cell beside when it began) say nothing about how long it ran.
  const durations = stopped.median !== null && stopped.finishedMedian !== null && stopped.finished > 0 && stopped.median + stopped.finishedMedian > 0;
  // Round LM-C118: only its people know whether a case is over at such a step, all the same.
  const end = <button type="button" className="btn-ghost end-mark" onClick={() => markEnd(steps[0].name)}
    title={`Cases that end with “${steps[0].name}” are finished, though most go on from there: count them as finished everywhere. You can take it back here`}>“{cutName(steps[0].name)}” is an end too</button>;
  // The median case duration with and without them, said when it moves by 5 % or more.
  const changes = stopped.allMedian !== null && stopped.othersMedian !== null && shown(stopped.allMedian) !== shown(stopped.othersMedian)
    && Math.abs(stopped.othersMedian - stopped.allMedian) >= 0.05 * Math.max(stopped.othersMedian, stopped.allMedian);
  // Round LM-C87: where most cases leave off (visits to a shop, applications), they are no exception to be left out: how many get to the end is the finding.
  // Round LM-C164: nor where they leave off all along the way: how many get how far is what the owner of a sign-up asks.
  const { along } = stopped;
  if (mostStop(stopped) || along) return (
    <div className="lifecycle-steps-notice open-cases-note stopped-cases-note reveal" role="note" aria-label="Cases that stop early">
      <p>
        <strong>{stopped.finished && usual ? `${numberFormat.format(stopped.finished)} of ${numberFormat.format(stopped.total)} cases (${Math.round(100 * stopped.finished / stopped.total) || "under 1"}%) end with ${usual}` : `Most cases (${percent}) leave off on the way`}</strong>.{" "}
        {along ? <>{count} ({percent}) leave off on the way.</> : <>{count} leave off earlier, at a step most cases go on from:{" "}
        {steps.map((step, index) => <span key={step.activity}>{index > 0 ? ", " : ""}“{cutName(step.name)}” ({numberFormat.format(step.cases)})</span>)}
        {more > 0 ? ` and ${more} more step${more === 1 ? "" : "s"}` : ""}.</>}
        {durations ? <> They run typically {shown(stopped.median)}, the cases that get to the end <strong>{shown(stopped.finishedMedian)}</strong>.</> : ""}
      </p>
      {along && <HowFar along={along} total={stopped.total} onFilter={onFilter} busy={busy} />}
      <span className="carried-filters-actions">
        {onFilter && <>
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => onFilter(stopped.ids, false, text)} title={`Leave out the ${count} cases that leave off earlier; the filter shows among the others and can be removed`}>Keep those that end</button>
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => onFilter(stopped.ids, true, text)} title={`Keep only the ${count} cases that leave off earlier, to see where and why`}>Keep those that leave off</button>
        </>}
        {end}
        {along && <TableExport label="how far the cases get" file={`${fileBase} - how far the cases get`} tables={() => [howFarTable(stopped)]} />}
        <button type="button" className="btn-ghost" onClick={() => setDismissed(key)}>Not now</button>
      </span>
    </div>
  );
  return (
    <div className="lifecycle-steps-notice open-cases-note stopped-cases-note reveal" role="note" aria-label="Cases that stop early">
      <p>
        <strong>{count} case{one ? "" : "s"} ({percent}) stop{one ? "s" : ""} early</strong>:{" "}
        {one ? "it ends" : "they end"} at a step most cases go on from, long before the log ends:{" "}
        {steps.map((step, index) => (
          <span key={step.activity} title={`95% of the ${numberFormat.format(step.goOn)} times a case went on from “${step.name}”, it did within ${longDuration(step.within)}; ${one ? "this case" : "these cases"} stopped there longer before the log's end`}>
            {index > 0 ? ", " : ""}“{cutName(step.name)}” ({numberFormat.format(step.cases)})
          </span>
        ))}
        {more > 0 ? ` and ${more} more step${more === 1 ? "" : "s"}` : ""}.
        {usual && <> Cases usually end with {usual}.</>}
        {" "}{one ? "It may have been" : "They may have been"} closed outside the log, cancelled or left unfinished
        {durations ? <>; within the log {one ? "it runs" : "they run typically"} <strong>{shown(stopped.median)}</strong>, the cases that end as usual {shown(stopped.finishedMedian)}</> : ""}
        {changes ? <>, so the median case duration reads {shown(stopped.allMedian)} with {one ? "it" : "them"} and <strong>{shown(stopped.othersMedian)}</strong> without.</> : "."}
      </p>
      <span className="carried-filters-actions">
        {onFilter && <>
          <button type="button" className="lifecycle-steps-action" disabled={busy} onClick={() => onFilter(stopped.ids, false, text)}
            title={`Leave out the ${count} ${text}; the filter shows among the others and can be removed`}>
            Leave {one ? "it" : "them"} out
          </button>
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => onFilter(stopped.ids, true, text)}
            title={`Keep only the ${count} ${text}, to see where and why they stop`}>
            Keep only {one ? "it" : "these"}
          </button>
        </>}
        {end}
        <button type="button" className="btn-ghost" onClick={() => setDismissed(key)}>Not now</button>
      </span>
    </div>
  );
}

/** Round LM-C152: an export of all cases that were touched in a quarter holds of those started before it only the ones still open then. */
export function CarriedCasesNote({ ids, day, typical, onFilter, busy = false }: { ids: readonly string[]; day: string; /** Round LM-C153: how long a case typically takes with them and without, in words. */ typical?: readonly [string, string]; onFilter?: (ids: string[], keep: boolean, text: string) => void; busy?: boolean }) {
  const [dismissed, setDismissed] = useState("");
  if (dismissed === day) return null;
  return (
    <div className="lifecycle-steps-notice open-cases-note carried-cases-note" role="note" aria-label="Cases carried over into the log">
      <p><strong>{numberFormat.format(ids.length)} cases are older than the log's own time</strong>: they started before {day} and seem to be in it because they were still open then, while those already over are missing.
        They are the slow ones of their time, so what changed over time is told without them.{typical && typical[0] !== typical[1] && <> The figures of all cases count them: a case typically takes {typical[0]}, without them <strong>{typical[1]}</strong>.</>}</p>
      <span className="carried-filters-actions">
        {onFilter && <button type="button" className="lifecycle-steps-action" disabled={busy} title={`Leave out the cases started before ${day}, on every view`} onClick={() => onFilter([...ids], false, `cases started before ${day}`)}>Leave them out</button>}
        <button type="button" className="btn-ghost" onClick={() => setDismissed(day)}>Not now</button>
      </span>
    </div>
  );
}

/** Round LM-C118: the steps marked as an end of the process, each with the way back. */
function EndMarksNote({ marked }: { marked: readonly string[] }) {
  return (
    <p className="end-marks-note" role="note" aria-label="Steps marked as an end">
      Cases that end with {marked.map((step, index) => <span key={step}>{index === 0 ? "" : index === marked.length - 1 ? " or " : ", "}“{step}”{" "}
        <button type="button" className="link-button" aria-label={`“${step}” is no end`} title="Tell cases that end there as stopped or still running again" onClick={() => unmarkEnd(step)}>(take back)</button></span>)}{" "}
      count as finished, as you said.
    </p>
  );
}

/** Cases that say little: under this share of a log of so many. */
const FEW = 0.05, FEW_OF = 100;
/** Round LM-C135: and that leave the median within this share of itself (15 and 15.1 days). */
const SAME = 0.015;

/** "27 cases were probably still running when the log ends and 2 stop early: too few to change the figures." */
function fewWords(open: OpenCases | null, stopped: StoppedCases | null): string | null {
  const count = (cases: number) => `${numberFormat.format(cases)} case${cases === 1 ? "" : "s"}`, were = (cases: number) => `${count(cases)} ${cases === 1 ? "was" : "were"} probably`;
  const parts = [
    ...(open?.end ? [`${were(open.end.ids.length)} still running when the log ends`] : []), ...(open?.start ? [`${were(open.start.ids.length)} already running when it begins`] : []),
    ...(stopped ? [`${count(stopped.ids.length)} stop${stopped.ids.length === 1 ? "s" : ""} early`] : []),
  ];
  return parts.length ? `${parts.length < 2 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`}: too few to change the figures.` : null;
}

/** Round LM-C24: both notes on how cases end, for the Event log and Timing. */
export function CaseEndNotes({ endings, timeText, duration, onFilter, busy, stoppedFiltered = false, fileBase }: {
  endings: { open: OpenCases | null; stopped: StoppedCases | null };
  /** The filters already keep or leave out the cases that stop early (`stoppedCasesFiltered`). */
  stoppedFiltered?: boolean;
  /** Names the downloads. */
  fileBase?: string;
  timeText: (ms: number) => string;
  duration?: (seconds: number | null) => string;
  onFilter?: (ids: string[], keep: boolean, text: string) => void;
  busy?: boolean;
}) {
  const marked = useShownEndMarks();
  // A visit still going on cannot be told from one that left off, as most do.
  const open = endings.open && !mostStop(endings.stopped) ? endings.open : null, stopped = stoppedFiltered ? null : endings.stopped;
  const openNote = open && <OpenCasesNote open={open} timeText={timeText} duration={duration} onFilter={onFilter} busy={busy} />;
  const stoppedNote = stopped && <StoppedCasesNote stopped={stopped} duration={duration} onFilter={onFilter} busy={busy} fileBase={fileBase} />;
  // Round LM-C126: 29 of 4,200 cases, with or without which half the cases take 5.9 days, stood in two boxes with seven
  // buttons before anything else. So few are a line, with all that was said of them behind it.
  const shown = duration ?? durationCell, few = (cases: OpenCases | StoppedCases | null) => cases !== null && cases.total >= FEW_OF && cases.ids.length < FEW * cases.total
    && (cases.allMedian === null || cases.othersMedian === null || shown(cases.allMedian) === shown(cases.othersMedian) || Math.abs(cases.allMedian - cases.othersMedian) <= SAME * cases.othersMedian);
  const fewOpen = few(open), fewStopped = few(stopped), said = fewWords(fewOpen ? open : null, fewStopped ? stopped : null);
  return <>
    {!fewOpen && openNote}
    {!fewStopped && stoppedNote}
    {said && <details className="few-case-ends"><summary>{said}</summary>{fewOpen && openNote}{fewStopped && stoppedNote}</details>}
    {marked.length > 0 && <EndMarksNote marked={marked} />}
  </>;
}
