import { useMemo } from "react";
import type { MineraExport } from "../types";
import { loadedTraces, useTraces } from "../mine-traces";
import { longDuration, caseDurations, durationBuckets, slowestCases, summarizeDurations, waitingSteps } from "../timing-overview";
import { TraceLoadNote } from "./TraceLoadNote";
import { caseDurationsWithStarts, findStartSource, stepTiming, type StartSource } from "../step-durations";

const count = (n: number) => n.toLocaleString("en-US");

/** Case durations and the steps where cases wait longest, shown on open. */
export function TimingOverview({ data }: { data: MineraExport }) {
  const load = useTraces(data);
  const traces = loadedTraces(load);
  const startSource = useMemo(() => findStartSource(traces), [traces]);
  const durations = useMemo(() => startSource?.kind === "column" ? caseDurationsWithStarts(traces, startSource) : caseDurations(traces), [traces, startSource]);
  const steps = useMemo(() => startSource ? stepTiming(data, traces, startSource) : null, [data, traces, startSource]);
  const summary = useMemo(() => summarizeDurations(durations), [durations]);
  const buckets = useMemo(() => durationBuckets(durations), [durations]);
  const slowest = useMemo(() => slowestCases(durations), [durations]);
  const serverWaits = useMemo(() => waitingSteps(data), [data]);
  const waits = steps ? steps.waits : serverWaits;
  const peak = Math.max(1, ...buckets.map(b => b.count));
  if (data.performance && data.performance.timed_traces === 0)
    return <section className="panel timing-overview"><div className="panel-head"><h2>How long cases take</h2></div><p className="model-empty">This log has no readable timestamps, so there are no durations to show.</p></section>;
  return <section className="panel timing-overview" aria-label="How long cases take">
    <div className="panel-head"><h2>How long cases take</h2><span className="panel-meta">{startSource?.kind === "column" ? "first start to last end of each case" : "first to last event of each case"}</span></div>
    {!summary && <TraceLoadNote load={load} />}
    {summary && <>
      <div className="timing-figures">
        <div><strong title={`${Math.round(summary.median)} s`}>{longDuration(summary.median)}</strong><span className="timing-caption">half the cases finish within</span></div>
        <div><strong title={`${Math.round(summary.p90)} s`}>{longDuration(summary.p90)}</strong><span className="timing-caption">nine in ten finish within</span></div>
        <div><strong title={`${Math.round(summary.mean)} s`}>{longDuration(summary.mean)}</strong><span className="timing-caption">average</span></div>
        <div><strong title={`${Math.round(summary.max)} s`}>{longDuration(summary.max)}</strong><span className="timing-caption">longest case</span></div>
      </div>
      {summary.instant > 0 && <p className="query-intro">{count(summary.instant)} of {count(summary.count)} cases have all their events at the same moment (duration 0), often cases with a single event.</p>}
      <div className="timing-buckets" role="list" aria-label="Cases by duration">{buckets.map(b => <div role="listitem" key={b.label} className="timing-bucket"><span className="timing-bucket-label">{b.label}</span><span className="timing-bucket-bar"><i style={{ width: `${Math.max(b.count ? 1.5 : 0, (b.count / peak) * 100)}%` }} /></span><span className="timing-bucket-count">{count(b.count)}</span></div>)}</div>
    </>}
    {steps && steps.durations.length > 0 && <>
      <h3>How long each step takes</h3>
      <p className="query-intro">From the start of a step to its end ({startText(steps.source)}), ranked by the time all cases together spend on it. {busyText(steps.busyShare)}</p>
      <div className="query-table-wrap"><table className="activity-table timing-step-durations"><thead><tr><th>Step</th><th>Times</th><th>Typical</th><th>Average</th><th>Share of all work</th></tr></thead>
        <tbody>{steps.durations.map(d => <tr key={d.activity}><td>{d.activity}</td><td>{count(d.count)}</td><td title={`${Math.round(d.median)} s`}>{longDuration(d.median)}</td><td title={`${Math.round(d.mean)} s`}>{longDuration(d.mean)}</td><td>{Math.round(d.share * 100)}%</td></tr>)}</tbody></table></div>
    </>}
    {waits.length > 0 && <>
      <h3>Where cases wait longest</h3>
      <p className="query-intro">{steps ? "Steps that follow each other, ranked by the time all cases together spend from the end of one to the start of the next." : "Steps that follow each other directly, ranked by the time all cases together spend between them."}</p>
      <div className="query-table-wrap"><table className="activity-table timing-waits"><thead><tr><th>From</th><th>To</th><th>Times</th><th>Typical wait</th><th>Average wait</th><th>Share of all waiting</th></tr></thead>
        <tbody>{waits.map(w => <tr key={`${w.from}\u0000${w.to}`}><td>{w.from}</td><td>{w.to}</td><td>{count(w.count)}</td><td title={`${Math.round(w.median)} s`}>{longDuration(w.median)}</td><td title={`${Math.round(w.mean)} s`}>{longDuration(w.mean)}</td><td>{Math.round(w.share * 100)}%</td></tr>)}</tbody></table></div>
    </>}
    {slowest.length > 0 && <details className="timing-slowest"><summary>Slowest {slowest.length} cases</summary>
      <div className="query-table-wrap"><table className="activity-table"><thead><tr><th>Case</th><th>Duration</th><th>Events</th></tr></thead><tbody>{slowest.map(c => <tr key={c.caseId}><td>{c.caseId}</td><td title={`${Math.round(c.seconds)} s`}>{longDuration(c.seconds)}</td><td>{count(c.events)}</td></tr>)}</tbody></table></div>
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
