import { useState } from "react";
import type { UnsaidDue } from "../open-ages";
import { ALL_OPEN, endMarkSteps, markAllOpen, markEnd, SOME_OVER, unmarkEnd, useShownEndMarks } from "../end-marks";
import { cutName } from "../display-label";
import { endsReached, howFarTable, likelyEnd, measuresAnswers, mostStop, STOPPED_CASES_TEXT, worstDropOff, type AskedNote, type CaseEndings, type CutSide, type DropOff, type OpenCases, type StoppedCases } from "../open-cases";
import { openWords } from "../still-open";
import { inCaseWords } from "../spoken";
import { durationCell, longDuration } from "../timing-overview";
import { numberFormat } from "../types";
import { saysItIsOver } from "../verdict-words";
import { shownKeptOpen } from "../watched-span";
import { FoldingNote } from "./FoldingNote";
import { TableExport } from "./TableExport";

const SHOWN_STEPS = 3;

/** Round LM-C358: only its people know whether a file holds the open orders alone, where its times do not say so. */
const AllOpen = ({ inLine = false }: { inLine?: boolean }) => <button type="button" className={inLine ? "link-button" : "btn-ghost"} onClick={markAllOpen} title="For a list of open orders or tickets, which does not hold those already finished: every case then counts as still open, and nothing is said of how cases end. You can take it back here">All of these cases are still open</button>;

/** The words that name the cases the log's time frame cuts short, as the filters say them. */
export function openCasesText(open: Pick<OpenCases, "end" | "start">): string {
  return open.end && open.start ? "cases running at the log's start or end" : open.end ? "cases still running at the log's end" : "cases already running at the log's start";
}

function Side({ side, end, when }: { side: CutSide; end: boolean; when: string }) {
  const one = side.ids.length === 1;
  const steps = side.steps.slice(0, SHOWN_STEPS);
  const more = side.steps.length - steps.length;
  const { unended = [], openRows = 0, seen = false } = side, there = unended.reduce((sum, { cases }) => sum + cases, 0);
  const usual = side.usual.slice(0, 3).map((name) => `“${cutName(name)}”`).join(", ") + (side.usual.length > 3 ? ` and ${side.usual.length - 3} more` : "");
  return (
    <>
      <strong>{numberFormat.format(side.ids.length)} case{one ? " was" : "s were"}{seen && !steps.length ? "" : " probably"} {end ? "still running when the log ends" : "already running when the log begins"}</strong> ({when}):{" "}
      {openRows > 0 && <>{openRows === side.ids.length ? one ? "it" : "they" : `${numberFormat.format(openRows)} of them`} {openWords(openRows === 1)}.{(there > 0 || steps.length > 0) && " "}</>}
      {there > 0 && <>
        {there === side.ids.length ? one ? "its" : "their" : `${openRows > 0 ? "Of" : "of"} ${numberFormat.format(there)} the`} {seen ? `last state is one that others go on from, and the file shows ${there === 1 ? "it" : "them"} in it up to its end` : "last step has started and not ended"}:{" "}
        {unended.slice(0, SHOWN_STEPS).map(({ activity, name, cases }, index) => <span key={activity} title={name}>{index > 0 ? ", " : ""}“{cutName(name)}” ({numberFormat.format(cases)})</span>)}
        {unended.length > SHOWN_STEPS ? ` and ${unended.length - SHOWN_STEPS} more step${unended.length === SHOWN_STEPS + 1 ? "" : "s"}` : ""}.{steps.length > 0 && " "}
      </>}
      {steps.length > 0 && <>{there > 0 || openRows > 0 ? "The others" : one ? "it" : "they"} {end ? "stopped at a step most cases go on from, less than its usual wait before the end" : `${one ? "starts" : "start"} at a step most cases come to from an earlier one${steps.some(({ within }) => !Number.isFinite(within)) ? ", and the log is shorter than many of its cases" : ", less than its usual wait after the start"}`}:{" "}
      {steps.map((step, index) => (
        <span key={step.activity} title={Number.isFinite(step.within) ? `95% of the ${numberFormat.format(step.goOn)} times a case ${end ? "went on from" : "came to"} “${step.name}”, it did within ${longDuration(step.within)}` : `Later in the log cases come to “${step.name}” from an earlier step`}>
          {index > 0 ? ", " : ""}“{cutName(step.name)}” ({numberFormat.format(step.cases)})
        </span>
      ))}
      {more > 0 ? ` and ${more} more step${more === 1 ? "" : "s"}` : ""}.</>}
      {usual && !(there + openRows > 0 && !steps.length) && <> Cases usually {end ? "end" : "start"} with {usual}.</>}
    </>
  );
}

/** "14 cases were probably", before what they were. */
const runningWords = (cases: number) => `${numberFormat.format(cases)} case${cases === 1 ? " was" : "s were"} probably`;

/** Whether cases move how long a case typically takes by enough to be said. */
const movesTheMedian = (all: number, others: number) => Math.abs(others - all) >= 0.05 * Math.max(others, all);

/** Round LM-C191: what leaving such cases out does to how long a case typically takes, where that is anything. */
function WithoutThem({ one = false, typical }: { one?: boolean; /** With them and without, in words. */ typical?: readonly [string, string] | null }) {
  return typical && typical[0] !== typical[1] ? <>: without {one ? "it" : "them"} a case typically takes <strong>{typical[1]}</strong>, not {typical[0]}.</> : <>.</>;
}

/**
 * Round LM-C23: the cases the log's time frame cuts short (still running
 * when it ends, already running when it begins), above the Event log: how
 * many, the steps they stop (start) at, how much shorter they look, and one
 * click to leave them out (or keep only them).
 */
export function OpenCasesNote({ open, timeText, duration, onFilter, busy = false, unfolded }: {
  open: OpenCases;
  unfolded?: boolean;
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
  // Round LM-C278: policies in force are not "probably still running": that is what they are for.
  if (open.end?.lasting) return (
    <FoldingNote open={unfolded} className="open-cases-note reveal" label="Cases that still go on"
      short={<><strong>{numberFormat.format(open.end.ids.length)} cases still go on when the log ends</strong>: cases here last until something ends them{open.othersMedian !== null && open.ids.length < open.total && open.othersMedian > 0 ? <>. Those that are over typically took <strong>{shown(open.othersMedian)}</strong>.</> : "."}</>}
      actions={<>
        {onFilter && open.ids.length < open.total && <button type="button" className="lifecycle-steps-action" disabled={busy} onClick={() => onFilter(open.ids, false, text)} title={`Leave out the ${count} ${text}, to see how the others went; the filter shows among the others and can be removed`}>Keep those that are over</button>}
        <button type="button" className="btn-ghost" onClick={() => setDismissed(key)}>Not now</button>
      </>}
      further={onFilter && <button type="button" className="btn-ghost" disabled={busy} onClick={() => onFilter(open.ids, true, text)} title={`Keep only the ${count} ${text}`}>Keep those that go on</button>}>
        <strong>{numberFormat.format(open.end.ids.length)} cases still go on when the log ends</strong> ({timeText(open.end.at)}). Most cases go on from {open.end.lasting.slice(0, SHOWN_STEPS).map((name, index) => <span key={name} title={name}>{index > 0 ? " and " : ""}“{cutName(name)}”</span>)} again and again,
        and those that stand there came to it so lately that they would not have gone on yet: the log ends, not they. How long they have taken says how long ago they began.
        {open.end.usual.length > 0 && <> Cases are over with {open.end.usual.slice(0, 3).map((name) => `“${cutName(name)}”`).join(", ")}{open.end.usual.length > 3 ? ` and ${open.end.usual.length - 3} more` : ""}.</>}
        {" "}If they are finished all the same, say so: <button type="button" className="link-button" onClick={() => markEnd(open.end!.lasting![0])}>“{cutName(open.end.lasting[0])}” is an end</button>.
    </FoldingNote>
  );
  // Round LM-C357: of a list of open cases nothing is to be left out, and there are no others to hold them against.
  if (open.end?.listed) {
    const all = open.end.ids.length === open.total, { unended = [], listedBy, listedSaid } = open.end, short = `The log ${listedBy === undefined && !listedSaid ? "seems to hold" : "holds"} only cases that are still open`;
    return (
      <FoldingNote open={unfolded} className="open-cases-note reveal" label="A list of open cases"
        short={<strong>{short}</strong>}
        actions={<>
          {!listedSaid && <button type="button" className="btn-ghost" onClick={() => markEnd(SOME_OVER)} title="Tells the finished cases by the step they end with, as in any other log. You can take it back here">Some of them are finished</button>}
          <button type="button" className="btn-ghost" onClick={() => setDismissed(key)}>Not now</button>
        </>}>
        <strong>{short}</strong>{listedSaid ? ", as you said." : listedBy === undefined ? ": few of them began long ago, and those that did were worked on until lately, while the cases of their time that are over are missing." : `, as their “${listedBy}” says.`}
          So {all ? `all ${count}` : count} count as still running when the log ends ({timeText(open.end.at)}), and how long they have taken so far says how long ago they began{open.end.age ? <>: half of them <strong>{shown(open.end.age)} or more</strong> before that</> : ""}.
          {unended.length > 0 && <>{" "}Most stand at {unended.slice(0, SHOWN_STEPS).map(({ activity, name, cases }, index) => <span key={activity} title={name}>{index > 0 ? ", " : ""}“{cutName(name)}” ({numberFormat.format(cases)})</span>)}{unended.length > SHOWN_STEPS ? ` and ${unended.length - SHOWN_STEPS} more step${unended.length === SHOWN_STEPS + 1 ? "" : "s"}` : ""}; Timing says since when.</>}
          {" "}How long the whole process takes can only be told from a log that holds the finished cases too.
      </FoldingNote>
    );
  }
  // Round LM-C367: whoever kept the open ones was told that they are open, and offered to leave them all out.
  if (open.ids.length >= open.total) return null;
  return (
    <FoldingNote open={unfolded} className="open-cases-note reveal" label="Cases cut short by the log's time frame"
      short={<><strong>{[...(open.end ? [open.end.seen ? `${numberFormat.format(open.end.ids.length)} case${open.end.ids.length === 1 ? " is" : "s are"} not over when the file last shows ${open.end.ids.length === 1 ? "it" : "them"}` : `${runningWords(open.end.ids.length)} still running when the log ends`] : []), ...(open.start ? [`${runningWords(open.start.ids.length)} already running when it begins`] : [])].join(", ")}</strong>
        <WithoutThem one={one} typical={open.allMedian !== null && open.othersMedian !== null && movesTheMedian(open.allMedian, open.othersMedian) ? [shown(open.allMedian), shown(open.othersMedian)] : null} /></>}
      actions={<>
        {onFilter && <button type="button" className="lifecycle-steps-action" disabled={busy} onClick={() => onFilter(open.ids, false, text)}
          title={`Leave out the ${count} ${text}; the filter shows among the others and can be removed`}>
          Leave {one ? "it" : "them"} out
        </button>}
        <button type="button" className="btn-ghost" onClick={() => setDismissed(key)}>Not now</button>
      </>}
      further={<>{onFilter && <button type="button" className="btn-ghost" disabled={busy} onClick={() => onFilter(open.ids, true, text)}
        title={`Keep only the ${count} ${text}`}>
        Keep only {one ? "it" : "these"}
      </button>}{open.end && <AllOpen />}</>}>
        {open.end && <Side side={open.end} end when={`${timeText(open.end.at)}`} />}
        {open.end && open.start && " "}
        {open.start && <Side side={open.start} end={false} when={`${timeText(open.start.at)}`} />}
        {open.median !== null && open.othersMedian !== null && open.allMedian !== null && open.median + open.othersMedian > 0 && <>
          {" "}Within the log {one ? "it runs" : `these ${count} cases (${percent}) run typically`} <strong>{shown(open.median)}</strong>, the other cases {shown(open.othersMedian)}
          {shown(open.allMedian) === shown(open.othersMedian)
            ? `; the median case duration is ${shown(open.allMedian)} with or without ${one ? "it" : "them"}.`
            : <>, so the median case duration reads {shown(open.allMedian)} with {one ? "it" : "them"} and <strong>{shown(open.othersMedian)}</strong> without.</>}
        </>}
    </FoldingNote>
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
export function StoppedCasesNote({ stopped, duration, onFilter, busy = false, fileBase = "log", unfolded }: {
  stopped: StoppedCases;
  unfolded?: boolean;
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
  const { got, there, failed, wrong } = endsReached(stopped), listed = (names: readonly string[]) => names.slice(0, 3).map((name) => `“${cutName(name)}”`).join(", ") + (names.length > 3 ? ` and ${names.length - 3} more` : ""), usual = listed(there);
  const text = STOPPED_CASES_TEXT;
  // Round LM-C90: a case's steps all at one time (a path in one cell beside when it began) say nothing about how long it ran.
  const durations = stopped.median !== null && stopped.finishedMedian !== null && stopped.finished > 0 && stopped.median + stopped.finishedMedian > 0;
  // Round LM-C118: only its people know whether a case is over at such a step, all the same.
  const end = <button type="button" className="btn-ghost end-mark" onClick={() => markEnd(steps[0].name)}
    title={`Cases that end with “${steps[0].name}” are finished, though most go on from there: count them as finished everywhere. You can take it back here`}>“{cutName(steps[0].name)}” is an end too</button>;
  // The median case duration with and without them, said when it moves by 5 % or more.
  const changes = stopped.allMedian !== null && stopped.othersMedian !== null && shown(stopped.allMedian) !== shown(stopped.othersMedian)
    && movesTheMedian(stopped.allMedian, stopped.othersMedian);
  // Round LM-C87: where most cases leave off (visits to a shop, applications), they are no exception to be left out: how many get to the end is the finding.
  // Round LM-C164: nor where they leave off all along the way: how many get how far is what the owner of a sign-up asks.
  const { along } = stopped;
  if (mostStop(stopped) || along) {
    const reachOf = (ends: string) => <strong>{got && ends ? `${numberFormat.format(got)} of ${numberFormat.format(stopped.total)} cases (${Math.round(100 * got / stopped.total) || "under 1"}%) end with ${ends}` : `Most cases (${percent}) leave off on the way`}{failed ? `, ${numberFormat.format(failed)} with ${listed(wrong)}` : ""}</strong>, reach = reachOf(usual);
    const [firstEnd, ...otherEnds] = there, briefly = reachOf(firstEnd === undefined ? "" : `“${cutName(firstEnd)}”${otherEnds.length ? ` or ${otherEnds.length === 1 ? `“${cutName(otherEnds[0])}”` : `${otherEnds.length} other steps`}` : ""}`);
    const took = durations ? <> They run typically {shown(stopped.median)}, the cases that get to the end <strong>{shown(stopped.finishedMedian)}</strong>.</> : "";
    const keep = onFilter && <>
      <button type="button" className="btn-ghost" disabled={busy} onClick={() => onFilter(stopped.ids, false, text)} title={`Leave out the ${count} cases that leave off earlier; the filter shows among the others and can be removed`}>Keep those that end</button>
      <button type="button" className="btn-ghost" disabled={busy} onClick={() => onFilter(stopped.ids, true, text)} title={`Keep only the ${count} cases that leave off earlier, to see where and why`}>Keep those that leave off</button>
    </>, notNow = <button type="button" className="btn-ghost" onClick={() => setDismissed(key)}>Not now</button>;
    // How many get how far is a finding with a table of its own, and stays open.
    return along ? (
      <div className="lifecycle-steps-notice open-cases-note stopped-cases-note reveal" role="note" aria-label="Cases that stop early">
        <p>{reach}. {count} ({percent}) leave off on the way.{took}</p>
        <HowFar along={along} total={stopped.total} onFilter={onFilter} busy={busy} />
        <span className="carried-filters-actions">
          {keep}
          {end}
          <AllOpen />
          <TableExport label="how far the cases get" file={`${fileBase} - how far the cases get`} tables={() => [howFarTable(stopped)]} />
          {notNow}
        </span>
      </div>
    ) : (
      <FoldingNote open={unfolded} className="open-cases-note stopped-cases-note reveal" label="Cases that stop early" short={<>{briefly}{stopped.finished && usual ? "; the others leave off earlier" : ""}.</>} actions={notNow} further={<>{keep}{end}<AllOpen /></>}>
        {reach}.{" "}{count} leave off earlier, at a step most cases go on from:{" "}
        {steps.map((step, index) => <span key={step.activity}>{index > 0 ? ", " : ""}“{cutName(step.name)}” ({numberFormat.format(step.cases)})</span>)}
        {more > 0 ? ` and ${more} more step${more === 1 ? "" : "s"}` : ""}.{took}
      </FoldingNote>
    );
  }
  const early = <strong>{count} case{one ? "" : "s"} ({percent}) stop{one ? "s" : ""} early</strong>;
  const over = likelyEnd(stopped);
  const leave = (className: string) => onFilter && <button type="button" className={className} disabled={busy} onClick={() => onFilter(stopped.ids, false, text)}
    title={`Leave out the ${count} ${text}; the filter shows among the others and can be removed`}>
    Leave {one ? "it" : "them"} out
  </button>;
  return (
    <FoldingNote open={unfolded} className="open-cases-note stopped-cases-note reveal" label="Cases that stop early"
      short={over ? <><strong>{numberFormat.format(over.cases)} cases ({Math.round(100 * over.cases / Math.max(1, stopped.total))}%) end with “{cutName(over.name)}”</strong>, from which most go on. Are they finished?</> : <>{early}<WithoutThem one={one} typical={changes ? [shown(stopped.allMedian), shown(stopped.othersMedian)] : null} /></>}
      actions={<>
        {over ? <>
          <button type="button" className="lifecycle-steps-action end-mark" onClick={() => markEnd(over.name)} title={`Counts cases that end with “${over.name}” as finished everywhere. You can take it back here`}>Yes, finished</button>
          {leave("btn-ghost")}
        </> : leave("lifecycle-steps-action")}
        <button type="button" className="btn-ghost" onClick={() => setDismissed(key)}>Not now</button>
      </>}
      further={<>
        {onFilter && <button type="button" className="btn-ghost" disabled={busy} onClick={() => onFilter(stopped.ids, true, text)}
          title={`Keep only the ${count} ${text}, to see where and why they stop`}>
          Keep only {one ? "it" : "these"}
        </button>}
        {!over && end}
        <AllOpen />
      </>}>
        {early}:{" "}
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
    </FoldingNote>
  );
}

/** Round LM-C152: an export of all cases that were touched in a quarter holds of those started before it only the ones still open then. */
export function CarriedCasesNote({ ids, of = 0, by, mostly, day, typical, onFilter, busy = false }: { ids: readonly string[]; /** Cases of the log. */ of?: number; /** Round LM-C311: the step the log's cases were chosen by. */ by?: string; /** Round LM-C357: more than half of the log's cases. */ mostly?: boolean; day: string; /** Round LM-C153: how long a case typically takes with them and without, in words. */ typical?: readonly [string, string]; onFilter?: (ids: string[], keep: boolean, text: string) => void; busy?: boolean }) {
  const [dismissed, setDismissed] = useState("");
  if (dismissed === day) return null;
  // Round LM-C311: a list of all arrivals of a year is whole: nothing is to be left out of it, but the bookings of the year before are no picture of that year.
  if (by !== undefined) return (
    <FoldingNote open={false} className="open-cases-note carried-cases-note" label="How the log's cases were chosen"
      short={<strong>The log seems to hold the cases that came to “{by}” from {day} on</strong>}
      actions={<button type="button" className="btn-ghost" onClick={() => setDismissed(day)}>Not now</button>}>
      <strong>The log seems to hold the cases that came to “{by}” from {day} on</strong>: of those started before, {numberFormat.format(ids.length)} are in it, the ones that took until then, and the quicker ones of their time are missing.
        So what changed over time is told from the cases started since. All other figures count every case.
    </FoldingNote>
  );
  // Round LM-C357: of a list of the cases closed in a time no longer than they take nothing is to be left out either: what began since is in it only where it was over quickly.
  if (mostly) return (
    <FoldingNote open={false} className="open-cases-note carried-cases-note" label="How the log's cases were chosen"
      short={<strong>The log seems to hold the cases that ended since {day}</strong>}
      actions={<button type="button" className="btn-ghost" onClick={() => setDismissed(day)}>Not now</button>}>
      <strong>The log seems to hold the cases that ended since {day}</strong>: {numberFormat.format(ids.length)} of its {numberFormat.format(of)} cases started before then, and of those started since it has only the ones that were over quickly.
        So cases that started early and late cannot be compared, and changes over time are hardly told. All other figures count every case.
    </FoldingNote>
  );
  // Round LM-C200: a few that change no figure are one line, as those still running are.
  const few = of >= FEW_OF && ids.length < FEW * of && typical !== undefined && typical[0] === typical[1];
  const note = (
    <FoldingNote open={few} className="open-cases-note carried-cases-note" label="Cases carried over into the log"
      short={<><strong>{numberFormat.format(ids.length)} cases are older than the log's own time</strong><WithoutThem typical={typical} /></>}
      actions={<>
        {onFilter && <button type="button" className="lifecycle-steps-action" disabled={busy} title={`Leave out the cases started before ${day}, on every view`} onClick={() => onFilter([...ids], false, `cases started before ${day}`)}>Leave them out</button>}
        <button type="button" className="btn-ghost" onClick={() => setDismissed(day)}>Not now</button>
      </>}>
      <strong>{numberFormat.format(ids.length)} cases are older than the log's own time</strong>: they started before {day} and seem to be in it because they were still open then, while those already over are missing.
        They are the slow ones of their time, so what changed over time is told without them.{typical && typical[0] !== typical[1] && <> The figures of all cases count them: a case typically takes {typical[0]}, without them <strong>{typical[1]}</strong>.</>}
    </FoldingNote>
  );
  return few ? <details className="few-case-ends"><summary>{`${numberFormat.format(ids.length)} case${ids.length === 1 ? " is" : "s are"} older than the log's own time: too few to change the figures.`}</summary>{note}</details> : note;
}

/** Round LM-C360: a list of invoices with the day each is due by and nothing of which are paid: only its people can say so, and how long they are overdue is told then. */
export function UnsaidNote({ unsaid: { label, over, cases }, both = false }: { unsaid: UnsaidDue; /** Round LM-C363: asked of two lists that are compared. */ both?: boolean }) {
  return (
    <div className="lifecycle-steps-notice open-cases-note reveal" role="note" aria-label="Open or done">
      <p><strong>The “{label}” of {numberFormat.format(over)} of the {numberFormat.format(cases)} cases has passed</strong>, and {both ? "neither file says" : "the file does not say"} which of them are done. {both ? "Are these lists of open ones, such as unpaid invoices? One that is no longer in the later list is done then." : "Is it a list of open ones, such as unpaid invoices?"}</p>
      <span className="carried-filters-actions">
        <button type="button" className="lifecycle-steps-action" onClick={markAllOpen} title="Every case then counts as still open, and how far each is past its day is told. You can take it back here">Yes, all are open</button>
        <button type="button" className="btn-ghost" onClick={() => markEnd(SOME_OVER)} title="Does not ask again. You can take it back here">No, some are done</button>
      </span>
    </div>
  );
}

/** Round LM-C118: the steps marked as an end of the process, each with the way back. */
function EndMarksNote({ marked: all }: { marked: readonly string[] }) {
  const marked = endMarkSteps(all);
  // Round LM-C358
  if (all.includes(ALL_OPEN)) return <p className="end-marks-note" role="note" aria-label="Steps marked as an end">All of these cases count as still open, as you said. <button type="button" className="link-button" title="Tell the finished cases by the step they end with again" onClick={() => unmarkEnd(ALL_OPEN)}>Take back</button></p>;
  if (!marked.length) return <p className="end-marks-note" role="note" aria-label="Steps marked as an end">Some of these cases are finished, as you said. <button type="button" className="link-button" title="Count all of them as still open again" onClick={() => unmarkEnd(SOME_OVER)}>Take back</button></p>;
  return (
    <p className="end-marks-note" role="note" aria-label="Steps marked as an end">
      Cases that end with {marked.map((step, index) => <span key={step}>{index === 0 ? "" : index === marked.length - 1 ? " or " : ", "}“{step}”{" "}
        <button type="button" className="link-button" aria-label={`“${step}” is no end`} title="Tell cases that end there as stopped or still running again" onClick={() => unmarkEnd(step)}>(take back)</button></span>)}{" "}
      count as finished, as you said.
    </p>
  );
}

/** Round LM-C211: cases are over before the customer is asked how it went; with a way to measure them up to there. */
function AskedNoteLine({ note, duration, onDropSteps, busy }: { note: AskedNote; duration: (seconds: number | null) => string; onDropSteps?: (names: readonly string[]) => void; busy?: boolean }) {
  const quoted = (names: readonly string[], join: string) => names.map((name) => `“${cutName(name)}”`).join(` ${join} `), { asked, done, median, doneMedian } = note, one = asked.length === 1;
  const words = measuresAnswers(note) ? [duration(doneMedian), duration(median)] : null;
  return (
    <p className="end-marks-note" role="note" aria-label="Steps after the end">
      Cases count as finished with {quoted(done, "or")}: whether {quoted(asked, "or")} follows is up to the customer.
      {words && words[0] !== words[1] && <> Up to there a case typically takes <strong>{words[0]}</strong>; the times here count the wait for an answer too ({words[1]}).
        {onDropSteps && <>{" "}<button type="button" className="link-button" disabled={busy} title={`Leaves ${quoted(asked, "and")} out of every case, on every view; the filter shows among the others and can be removed`} onClick={() => onDropSteps(asked)}>Leave {one ? "that step" : "those steps"} out</button></>}</>}
    </p>
  );
}

/** Round LM-C367: of a list of tickets, tasks or requests "58 cases were probably still running when the log ends: without them a case typically takes 10 days" stood above the line that says how many are open, in a box. */
function ToDoNote({ ids, ends, onFilter, busy }: { ids: string[]; /** The steps cases end with. */ ends: readonly string[]; onFilter?: (ids: string[], keep: boolean, text: string) => void; busy?: boolean }) {
  const one = ids.length === 1;
  return (
    <p className="end-marks-note" role="note" aria-label="Cases without an end yet">
      {inCaseWords(`${numberFormat.format(ids.length)} case${one ? "" : "s"}`)} {one ? "has" : "have"} no end yet and {one ? "does" : "do"} not count in how long {inCaseWords("cases")} take.
      {onFilter && <>{" "}<button type="button" className="link-button" disabled={busy} onClick={() => onFilter(ids, false, "cases without an end yet")}>Leave {one ? "it" : "them"} out</button></>}
      {/* Round LM-C368: a list of open orders, the last step of some of which is "Invoiced", reads like one of orders that are done; one whose cases end with "Closed" does not. */}
      {!ends.some(saysItIsOver) && <>{" "}<AllOpen inLine /></>}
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
export function CaseEndNotes({ endings, unsaid, timeText, duration, onFilter, onDropSteps, busy, stoppedFiltered = false, toDoTold = false, fileBase }: {
  endings: CaseEndings;
  /** Round LM-C360: the cases are one step each and have a day they are due by. */
  unsaid?: UnsaidDue | null;
  /** The filters already keep or leave out the cases that stop early (`stoppedCasesFiltered`). */
  stoppedFiltered?: boolean;
  /** Round LM-C367: that the cases of a list without an end yet are not counted stands above already. */
  toDoTold?: boolean;
  /** Names the downloads. */
  fileBase?: string;
  timeText: (ms: number) => string;
  duration?: (seconds: number | null) => string;
  onFilter?: (ids: string[], keep: boolean, text: string) => void;
  /** Round LM-C211: leaves steps out of every case. */
  onDropSteps?: (names: readonly string[]) => void;
  busy?: boolean;
}) {
  const marked = useShownEndMarks();
  // A visit still going on cannot be told from one that left off, as most do.
  // Round LM-C368: nor is it news to whoever keeps the open cases alone that they probably still run, with how long they take "without them".
  const { toDo } = endings, open = endings.open && !mostStop(endings.stopped) && !toDo && !shownKeptOpen() ? endings.open : null, stopped = stoppedFiltered || toDo ? null : endings.stopped;
  // Round LM-C126: 29 of 4,200 cases, with or without which half the cases take 5.9 days, stood in two boxes with seven
  // buttons before anything else. So few are a line, with all that was said of them behind it.
  const shown = duration ?? durationCell, few = (cases: OpenCases | StoppedCases | null) => cases !== null && cases.total >= FEW_OF && cases.ids.length < FEW * cases.total
    && (cases.allMedian === null || cases.othersMedian === null || shown(cases.allMedian) === shown(cases.othersMedian) || Math.abs(cases.allMedian - cases.othersMedian) <= SAME * cases.othersMedian);
  const fewOpen = few(open), fewStopped = few(stopped), said = fewWords(fewOpen ? open : null, fewStopped ? stopped : null);
  const openNote = open && <OpenCasesNote unfolded={fewOpen} open={open} timeText={timeText} duration={duration} onFilter={onFilter} busy={busy} />;
  const stoppedNote = stopped && <StoppedCasesNote unfolded={fewStopped} stopped={stopped} duration={duration} onFilter={onFilter} busy={busy} fileBase={fileBase} />;
  return <>
    {unsaid && !open && !stopped && !toDo && !marked.length && <UnsaidNote unsaid={unsaid} />}
    {toDo && !toDoTold && <ToDoNote ids={toDo} ends={endings.open?.end?.usual ?? endings.stopped?.usual ?? []} onFilter={onFilter} busy={busy} />}
    {!fewOpen && openNote}
    {!fewStopped && stoppedNote}
    {said && <details className="few-case-ends"><summary>{said}</summary>{fewOpen && openNote}{fewStopped && stoppedNote}</details>}
    {marked.length > 0 && <EndMarksNote marked={marked} />}
    {endings.asked && <AskedNoteLine note={endings.asked} duration={shown} onDropSteps={onDropSteps} busy={busy} />}
  </>;
}
