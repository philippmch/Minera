import { useMemo, useState } from "react";
import type { MineraExport } from "../types";
import { loadedTraces, useTraces } from "../mine-traces";
import { longDuration, caseDurations, calendarSeconds, durationBuckets, slowestCases, summarizeDurations, traceWaits, waitingSteps, workingBuckets, workingDuration, type Measure } from "../timing-overview";
import { businessHoursField, parseBusinessHours, workingSeconds } from "../business-hours";
import { clockOffset, dataClock } from "../log-clock";
import { readStored, writeStored } from "../storage";
import { TraceLoadNote } from "./TraceLoadNote";
import { caseDurationsWithStarts, findStartSource, stepTiming, type StartSource } from "../step-durations";

const count = (n: number) => n.toLocaleString("en-US");

/** Case durations and the steps where cases wait longest, shown on open. */
// Round LM-C8: durations in working hours, kept for the next log.
const WORKING_KEY = "minera.timing.workingHours";
const DEFAULT_WORKING_HOURS = "Mon-Fri 09:00-17:00";

function storedWorkingHours(): { on: boolean; text: string } {
  try {
    const value = JSON.parse(readStored(WORKING_KEY) ?? "null") as { on?: unknown; text?: unknown } | null;
    return { on: value?.on === true, text: typeof value?.text === "string" && value.text.trim() ? value.text : DEFAULT_WORKING_HOURS };
  } catch {
    return { on: false, text: DEFAULT_WORKING_HOURS };
  }
}

export function TimingOverview({ data }: { data: MineraExport }) {
  const load = useTraces(data);
  const traces = loadedTraces(load);
  const [working, setWorkingState] = useState(storedWorkingHours);
  const setWorking = (next: { on: boolean; text: string }) => { setWorkingState(next); writeStored(WORKING_KEY, JSON.stringify(next)); };
  const clock = useMemo(() => dataClock(data, traces), [data, traces]);
  // The schedule in effect (null: calendar time), read on the log's own clock.
  const schedule = useMemo(() => {
    if (!working.on) return null;
    const parsed = parseBusinessHours(working.text);
    if ("error" in parsed || !parsed.slots.length) return null;
    const days = new Set(parsed.slots.flatMap(([from, to]) => { const out: number[] = []; for (let at = from; at < to; at += 3600) out.push(Math.floor(at / 86400)); return out; })).size;
    const weekly = parsed.slots.reduce((sum, [from, to]) => sum + to - from, 0) / 3600;
    return { measure: workingSeconds(parsed.slots, time => clockOffset(clock, time)), dayHours: days ? weekly / days : 8 };
  }, [working, clock]);
  const measure: Measure = schedule?.measure ?? calendarSeconds;
  const shown = (seconds: number) => schedule ? workingDuration(seconds, schedule.dayHours) : longDuration(seconds);
  const startSource = useMemo(() => findStartSource(traces), [traces]);
  const durations = useMemo(() => startSource?.kind === "column" ? caseDurationsWithStarts(traces, startSource, measure) : caseDurations(traces, measure), [traces, startSource, measure]);
  const steps = useMemo(() => startSource ? stepTiming(data, traces, startSource, 8, measure) : null, [data, traces, startSource, measure]);
  const summary = useMemo(() => summarizeDurations(durations), [durations]);
  const buckets = useMemo(() => schedule ? workingBuckets(durations) : durationBuckets(durations), [durations, schedule]);
  const slowest = useMemo(() => slowestCases(durations), [durations]);
  const serverWaits = useMemo(() => schedule ? traceWaits(data, traces, measure) : waitingSteps(data), [data, traces, schedule, measure]);
  const waits = steps ? steps.waits : serverWaits;
  const peak = Math.max(1, ...buckets.map(b => b.count));
  const field = working.on ? businessHoursField(working.text) : null;
  const workingControl = <div className="timing-working-hours">
    <label className="checkbox-field"><input type="checkbox" checked={working.on} onChange={event => setWorking({ ...working, on: event.target.checked })} /> Count working hours only</label>
    {working.on && <>
      <input type="text" aria-label="Working hours" value={working.text} placeholder={DEFAULT_WORKING_HOURS} onChange={event => setWorking({ ...working, text: event.target.value })} />
      <small className={field?.error ? "business-hours-note timing-working-error" : "business-hours-note"} role={field?.error ? "alert" : undefined}>
        {field?.error ?? `${field?.words ?? ""}${clock.utc ? "" : `, on the log's clock (${clock.label})`}. Nights, weekends and other hours off count as 0${schedule ? `; a working day is ${Math.round(schedule.dayHours * 10) / 10} h` : ""}.`}
      </small>
    </>}
  </div>;
  if (data.performance && data.performance.timed_traces === 0)
    return <section className="panel timing-overview"><div className="panel-head"><h2>How long cases take</h2></div><p className="model-empty">This log has no readable timestamps, so there are no durations to show.</p></section>;
  return <section className="panel timing-overview" aria-label="How long cases take">
    <div className="panel-head"><h2>How long cases take</h2><span className="panel-meta">{startSource?.kind === "column" ? "first start to last end of each case" : "first to last event of each case"}{schedule ? ", in working hours" : ""}</span></div>
    {workingControl}
    {!summary && <TraceLoadNote load={load} />}
    {summary && <>
      <div className="timing-figures">
        <div><strong title={`${Math.round(summary.median)} s`}>{shown(summary.median)}</strong><span className="timing-caption">half the cases finish within</span></div>
        <div><strong title={`${Math.round(summary.p90)} s`}>{shown(summary.p90)}</strong><span className="timing-caption">nine in ten finish within</span></div>
        <div><strong title={`${Math.round(summary.mean)} s`}>{shown(summary.mean)}</strong><span className="timing-caption">average</span></div>
        <div><strong title={`${Math.round(summary.max)} s`}>{shown(summary.max)}</strong><span className="timing-caption">longest case</span></div>
      </div>
      {summary.instant > 0 && <p className="query-intro">{count(summary.instant)} of {count(summary.count)} cases have all their events at the same moment (duration 0), often cases with a single event.</p>}
      <div className="timing-buckets" role="list" aria-label="Cases by duration">{buckets.map(b => <div role="listitem" key={b.label} className="timing-bucket"><span className="timing-bucket-label">{b.label}</span><span className="timing-bucket-bar"><i style={{ width: `${Math.max(b.count ? 1.5 : 0, (b.count / peak) * 100)}%` }} /></span><span className="timing-bucket-count">{count(b.count)}</span></div>)}</div>
    </>}
    {steps && steps.durations.length > 0 && <>
      <h3>How long each step takes</h3>
      <p className="query-intro">From the start of a step to its end ({startText(steps.source)}), ranked by the time all cases together spend on it. {busyText(steps.busyShare)}</p>
      <div className="query-table-wrap"><table className="activity-table timing-step-durations"><thead><tr><th>Step</th><th>Times</th><th>Typical</th><th>Average</th><th>Share of all work</th></tr></thead>
        <tbody>{steps.durations.map(d => <tr key={d.activity}><td>{d.activity}</td><td>{count(d.count)}</td><td title={`${Math.round(d.median)} s`}>{shown(d.median)}</td><td title={`${Math.round(d.mean)} s`}>{shown(d.mean)}</td><td>{Math.round(d.share * 100)}%</td></tr>)}</tbody></table></div>
    </>}
    {waits.length > 0 && <>
      <h3>Where cases wait longest</h3>
      <p className="query-intro">{steps ? "Steps that follow each other, ranked by the time all cases together spend from the end of one to the start of the next." : "Steps that follow each other directly, ranked by the time all cases together spend between them."}</p>
      <div className="query-table-wrap"><table className="activity-table timing-waits"><thead><tr><th>From</th><th>To</th><th>Times</th><th>Typical wait</th><th>Average wait</th><th>Share of all waiting</th></tr></thead>
        <tbody>{waits.map(w => <tr key={`${w.from}\u0000${w.to}`}><td>{w.from}</td><td>{w.to}</td><td>{count(w.count)}</td><td title={`${Math.round(w.median)} s`}>{shown(w.median)}</td><td title={`${Math.round(w.mean)} s`}>{shown(w.mean)}</td><td>{Math.round(w.share * 100)}%</td></tr>)}</tbody></table></div>
    </>}
    {slowest.length > 0 && <details className="timing-slowest"><summary>Slowest {slowest.length} cases</summary>
      <div className="query-table-wrap"><table className="activity-table"><thead><tr><th>Case</th><th>Duration</th><th>Events</th></tr></thead><tbody>{slowest.map(c => <tr key={c.caseId}><td>{c.caseId}</td><td title={`${Math.round(c.seconds)} s`}>{shown(c.seconds)}</td><td>{count(c.events)}</td></tr>)}</tbody></table></div>
    </details>}
  </section>;
}

function startText(source: StartSource): string {
  return source.kind === "lifecycle" ? "its start and complete events" : `the ${source.key} column`;
}

function busyText(share: number): string {
  if (!(share > 0)) return "";
  const percent = Math.round(share * 100);
  if (percent >= 100) return "Some step is being worked on for nearly all of the time cases are open.";
  return `Some step is being worked on for ${percent === 0 ? "under 1" : percent}% of the time cases are open; the rest is waiting.`;
}
