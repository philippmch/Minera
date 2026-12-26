import { longDuration } from "../timing-overview";
import { useMemo } from "react";
import type { SpanMeasure } from "../attribute-breakdown";
import { loadedTraces, useTraces } from "../mine-traces";
import { markEnd, unmarkEnd, useShownEndMarks } from "../end-marks";
import { caseEndings } from "../open-cases";
import { paceWords, sameWords } from "../step-pace";
import { pathWaitReasonSlices, startWaitReasonSlices, stepDurationReasonSlices, stepEnding, type PathWaitReason } from "../path-reasons";
import { caseSteps, findStartSource, type StartSource } from "../step-durations";
import { numberFormat, type MineraExport } from "../types";
import type { MapFilterRequest } from "./ProcessMap";
import { StepSpanToAnother } from "./StepSpanTiming";
import { logDateOnly } from "../attribute-breakdown";
import { dataClock } from "../log-clock";
import { stepStay } from "../step-stays";
import { known, SLICED_EVENTS } from "../slices";
import { useSliced } from "./useSliced";
import { withUnits } from "../unit-words";

/** Round LM-C25: the log behind the Process map, whose cases a click on it loads. */
export interface MapCases {
  /** The analysis as mined (its activities number the cases' steps). */
  data: MineraExport;
  /** The first and last time (ms) of the log as opened, so a filtered view reads its ends against the whole log. */
  logSpan?: readonly [number, number] | null;
  /** Round LM-C97: the activities the map leaves off, its paths running through them. */
  hidden?: ReadonlySet<number>;
}

const percent = (part: number, whole: number) => {
  const share = (100 * part) / Math.max(1, whole);
  return share < 1 ? "under 1%" : `${Math.round(share)}%`;
};

/**
 * Round LM-C25: in the details of a path, the earlier steps and the values
 * (who did its first step, a team, a channel) with which its wait is notably
 * longer or shorter ("After “T10 …”: typically 6.0h (302 times), otherwise
 * 23s"), each with Keep and Leave out. Round LM-C27: with `starts` the wait
 * runs from the end of `from` to the start of `to`, as Timing measures it on
 * a log with step starts.
 */
export function PathWhy({ cases, from, to, format = longDuration, measure, onFilter, busy, emptyText, starts }: {
  cases: MapCases; from: string; to: string;
  format?: (seconds: number) => string;
  measure?: SpanMeasure;
  onFilter?: (request: MapFilterRequest) => void;
  busy?: boolean;
  /** Said when nothing stands out (round LM-C26: asked for on Timing, so an answer is due). */
  emptyText?: string;
  starts?: StartSource | null;
}) {
  const load = useTraces(cases.data);
  const traces = loadedTraces(load);
  const names = useMemo(() => cases.data.activities.map((activity) => activity.name), [cases.data.activities]);
  // Round MM: in slices on a big log, so the click opens the row at once (0.5 s on 150,000 cases).
  const reasons = useSliced<PathWaitReason[]>(() => {
    const source = names.indexOf(from), target = names.indexOf(to);
    if (load.status !== "ready" || source < 0 || target < 0) return known([]);
    return starts ? startWaitReasonSlices(traces, names, source, target, starts, measure) : pathWaitReasonSlices(traces, names, source, target, measure);
  }, [load.status, traces, names, from, to, measure, starts], !(cases.data.event_count >= SLICED_EVENTS));
  if (load.status === "loading" || load.status === "idle" || !reasons) return <p className="map-details-note map-details-loading">Looking at what the wait depends on…</p>;
  return <ReasonList reasons={load.status === "ready" ? reasons : null} lead="The wait depends on:" what={(reason) => `this path was taken ${reason.kind === "step" ? `after “${reason.name}”` : `with ${withUnits(reason.label)}`}`}
    format={format} onFilter={onFilter} busy={busy} emptyText={emptyText} />;
}

/**
 * Round LM-C27: under a step's own duration (a node of the Process map, a row
 * of Timing's step table), on a log with step starts, what the step's time
 * depends on: the steps the case finished before it, who did it and its
 * columns, and the case's columns, each with Keep and Leave out.
 */
export function StepWhy({ cases, step, format = longDuration, measure, onFilter, busy, emptyText }: {
  cases: MapCases; step: string;
  format?: (seconds: number) => string;
  measure?: SpanMeasure;
  onFilter?: (request: MapFilterRequest) => void;
  busy?: boolean;
  emptyText?: string;
}) {
  const load = useTraces(cases.data);
  const traces = loadedTraces(load);
  const names = useMemo(() => cases.data.activities.map((activity) => activity.name), [cases.data.activities]);
  const source = useMemo(() => load.status === "ready" ? findStartSource(traces) : null, [load.status, traces]);
  const reasons = useSliced<PathWaitReason[]>(() => {
    const index = names.indexOf(step);
    return load.status !== "ready" || index < 0 || !source ? known([]) : stepDurationReasonSlices(traces, names, index, source, measure);
  }, [load.status, traces, names, step, source, measure], !(cases.data.event_count >= SLICED_EVENTS));
  if (load.status === "loading" || load.status === "idle" || !reasons) return <p className="map-details-note map-details-loading">Looking at what its time depends on…</p>;
  return <ReasonList reasons={load.status === "ready" ? reasons : null} lead="How long it takes depends on:" what={(reason) => `“${step}” took ${reason.kind === "step" ? `after “${reason.name}”` : `with ${reason.short}`}`}
    format={format} onFilter={onFilter} busy={busy} emptyText={emptyText} />;
}

/**
 * Round LM-C28: how often a step happens and in how many cases it repeats, counted in steps. On a log that records
 * each step as a start and a complete event the map's counts are events, so a step done once read "Repeats" (its
 * start and its complete) in nearly every case with it. The rows show once the cases are loaded; before that the
 * repeats are left out rather than shown wrong.
 */
export function StepCounts({ cases, step, events, reworkCases, part }: { cases: MapCases; step: string; events: number; /** The map's own count, right when starts are a column. */ reworkCases?: number;
  /** "happens": how often it is done; "repeats": in how many cases more than once. */ part: "happens" | "repeats" }) {
  const load = useTraces(cases.data);
  const traces = loadedTraces(load);
  const counts = useMemo(() => {
    if (load.status !== "ready") return null;
    const source = findStartSource(traces);
    const index = cases.data.activities.findIndex((activity) => activity.name === step);
    if (!source || index < 0) return null;
    if (source.kind !== "lifecycle") return { done: null, repeated: reworkCases ?? 0 };
    let done = 0, repeated = 0;
    for (const trace of traces) {
      let times = 0;
      for (const instance of caseSteps(trace, source)) if (instance.activity === index) times += 1;
      done += times;
      if (times > 1) repeated += 1;
    }
    return { done, repeated };
  }, [load.status, traces, cases.data.activities, step, reworkCases]);
  if (part === "happens") {
    if (!counts || counts.done === null) return <><dt>Happens</dt><dd>{numberFormat.format(events)} times</dd></>;
    return <><dt>Happens</dt><dd title="Each time is recorded as a start and an end event">{numberFormat.format(counts.done)} times ({numberFormat.format(events)} events with their starts)</dd></>;
  }
  if (!counts || counts.repeated === 0) return null;
  return <><dt>Repeats</dt><dd>in {numberFormat.format(counts.repeated)} cases</dd></>;
}

function ReasonList({ reasons, lead, what, format, onFilter, busy, emptyText }: {
  reasons: PathWaitReason[] | null; lead: string;
  /** "this path was taken after “Escalate”": the times a line counts, for its tooltip. */
  what: (reason: PathWaitReason) => string;
  format: (seconds: number) => string;
  onFilter?: (request: MapFilterRequest) => void;
  busy?: boolean;
  emptyText?: string;
}) {
  if (!reasons || reasons.length === 0) return reasons && emptyText ? <p className="map-details-note">{emptyText}</p> : null;
  return (
    <div className="map-details-why" aria-label={lead.replace(/:$/u, "")}>
      <p className="map-details-note">{lead}</p>
      <ul>
        {reasons.map((reason) => {
          const text = `cases with ${reason.kind === "step" ? `“${reason.name}”` : reason.label}`;
          const filter = (keep: boolean) => onFilter?.(reason.kind === "step" ? { kind: "activity", name: reason.name, keep } : { kind: "cases", ids: reason.ids, keep, text });
          // The card names the path (the step): a value of its step is said without the step's name.
          const label = reason.kind === "step" ? reason.label.replace(/^after/u, "After") : withUnits(reason.short);
          return (
            <li key={reason.label}>
              <span title={`The ${numberFormat.format(reason.times)} times ${what(reason)} against the ${numberFormat.format(reason.others)} other times`}>
                {label}{reason.also?.length ? <> (also {reason.also.join(", ")})</> : null}: typically <strong>{format(reason.median)}</strong> ({numberFormat.format(reason.times)} times), otherwise {format(reason.othersMedian)}{reason.same && withUnits(sameWords(reason.same))}{reason.pace && withUnits(`; about ${paceWords(reason.pace, format, true)}`)}
              </span>
              {onFilter && <span className="map-details-why-actions">
                <button type="button" className="btn-ghost" disabled={busy} title={`Keep only the ${text}`} onClick={() => filter(true)}>Keep</button>
                <button type="button" className="btn-ghost" disabled={busy} title={`Leave out the ${text}`} onClick={() => filter(false)}>Leave out</button>
              </span>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Round LM-C25: in the details of a path to END (from START), whether the
 * step is one most cases go on from (come to from another), and then how
 * many of the cases ending (starting) there stop early or were cut short by
 * the log's time frame.
 */
export function EndingWhy({ cases, name, end, here, withStep }: {
  cases: MapCases; name: string; end: boolean;
  /** Cases ending (starting) here, as the map counts them. */
  here: number;
  /** Cases with the step, or null when unknown. */
  withStep: number | null;
}) {
  const unusual = withStep !== null && here > 0 && 2 * here < withStep;
  const load = useTraces(cases.data, unusual);
  const traces = loadedTraces(load);
  const names = useMemo(() => cases.data.activities.map((activity) => activity.name), [cases.data.activities]);
  const marked = useShownEndMarks();
  const split = useMemo(() => {
    if (!unusual || load.status !== "ready") return null;
    const step = names.indexOf(name);
    return step < 0 ? null : stepEnding(traces, step, end, caseEndings(traces, names, cases.logSpan));
  }, [unusual, load.status, traces, names, name, end, cases.logSpan, marked]);
  if (!unusual || withStep === null) return null;
  const count = numberFormat.format;
  const parts: string[] = [];
  const lead = (part: number) => part === here && here > 1 && split?.open === 0 ? (here === 2 ? "Both" : "All of them") : `${count(part)} of them`;
  if (split && end && split.stopped) parts.push(`${lead(split.stopped)} stop long before the log ends: they may have been closed outside the log, cancelled or left unfinished`);
  if (split && split.open) parts.push(`${count(split.open)} ${split.open === 1 ? "was" : "were"} probably ${end ? "still running when the log ends" : "already running when the log begins"}`);
  return (
    <><p className="map-details-note map-details-ending">
      {end ? <>Most cases go on from “{name}”: only {count(here)} of the {count(withStep)} cases with it ({percent(here, withStep)}) end here.</>
        : <>Most cases come to “{name}” from another step: only {count(here)} of the {count(withStep)} cases with it ({percent(here, withStep)}) start here.</>}
      {parts.length > 0 && <> {parts.join("; ")}.</>}
      {(load.status === "loading" || load.status === "idle") && <> <span className="map-details-loading">Looking at when they {end ? "end" : "start"}…</span></>}
    </p>
    {end && <EndMark name={name} here={here} withStep={withStep} />}</>
  );
}

/**
 * Round LM-C121: a step some cases end with though most go on from it ("Loan funded", and 40% are sold on) can be said to be
 * an end where one looks for it, on the map; the Event log offers that for the commonest of them only, below its notes.
 */
export function EndMark({ name, here, withStep }: { name: string; here: number; withStep: number | null }) {
  const marked = useShownEndMarks().includes(name);
  if (marked) return <p className="map-details-note">Cases that end here count as finished, as you said. <button type="button" className="link-button" aria-label={`“${name}” is no end`} title="Tell cases that end here as stopped or still running again" onClick={() => unmarkEnd(name)}>Take back</button></p>;
  if (withStep === null || here <= 0 || 2 * here >= withStep) return null;
  return <p className="map-details-note">Is a case finished here? <button type="button" className="link-button" title="Though most cases go on from here, count those that end here as finished, on every view. You can take it back here" onClick={() => markEnd(name)}>Count {here === 1 ? "the one" : `the ${numberFormat.format(here)}`} that end{here === 1 ? "s" : ""} here as finished</button></p>;
}

/**
 * Round LM-C57: the time from a step clicked on the Process map to another step picked in its details (Timing's
 * "From one step to another", the bands with Keep), on the cases loaded for the card.
 */
export function StepSpanFromStep({ cases, step, format = longDuration, measure, dayHours, onFilter, busy }: {
  cases: MapCases; step: string;
  format?: (seconds: number) => string;
  measure?: SpanMeasure;
  /** Hours of a working day, with working hours counted. */
  dayHours?: number;
  onFilter?: (request: MapFilterRequest) => void;
  busy?: boolean;
}) {
  const load = useTraces(cases.data);
  const traces = loadedTraces(load);
  const names = useMemo(() => cases.data.activities.map((activity) => activity.name), [cases.data.activities]);
  const dateOnly = useMemo(() => load.status === "ready" && logDateOnly(traces, dataClock(cases.data, traces)), [load.status, traces, cases.data]);
  if (load.status !== "ready") return null;
  return <StepSpanToAnother traces={traces} activities={names} from={step} measure={measure} dayHours={dayHours} dateOnly={dateOnly} shown={format} onFilter={onFilter} busy={busy} />;
}

/**
 * Round LM-C58: on a log whose steps are moments (no step starts), how long cases stay at the step until their next
 * one (the time in status), for the Process map's details of a step: "Stays: 1.2 days typically until the next step".
 */
export function StepStayLine({ cases, step, format = longDuration, measure }: { cases: MapCases; step: string; format?: (seconds: number) => string; measure?: SpanMeasure }) {
  const load = useTraces(cases.data);
  const traces = loadedTraces(load);
  const stay = useMemo(() => {
    if (load.status !== "ready" || findStartSource(traces)) return null;
    return stepStay(cases.data.activities.map((activity) => activity.name), traces, step, measure);
  }, [load.status, traces, cases.data.activities, step, measure]);
  if (!stay) return null;
  return <><dt>Stays</dt><dd title={`From reaching “${step}” to the case's next step, ${numberFormat.format(stay.count)} times`}>{format(stay.median)} typically until the next step, {format(stay.mean)} on average, at most {format(stay.max)}</dd></>;
}
