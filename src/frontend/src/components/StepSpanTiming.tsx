import { useMemo, useState } from "react";
import type { Trace } from "../types";
import { eventTimes } from "../attribute-breakdown";
import { stepsBetween } from "../case-table";
import { durationBuckets, summarizeDurations, workingBuckets, type CaseDuration, type Measure } from "../timing-overview";
import { inChunks, SLICED_EVENTS, wholly, type Slices } from "../slices";
import { useSliced } from "./useSliced";
import { readStored, writeStored } from "../storage";
import { readCaseTableChoice } from "./EventLogView";
import { stepSpansTable, type StepSpan } from "../step-spans";
import { TableExport } from "./TableExport";
import type { MapFilterRequest } from "./ProcessMap";
import { eventsOf, stepsIn } from "../lean-cases";

const count = (n: number) => n.toLocaleString("en-US");
const SPANS_SHOWN = 8;
const STORE_KEY = "minera.timingStepSpan";
const NOT_COUNTED: StepSpans = { durations: [], reachedFrom: 0 };

/** Round LM-C56: each case's time from the first time it reached `from` to the first time it reached `to` after it. */
export const stepSpanDurations = (traces: readonly Trace[], activities: readonly string[], from: string, to: string, measure?: Measure): StepSpans => wholly(stepSpanSlices(traces, activities, from, to, measure));
interface StepSpans { durations: CaseDuration[]; reachedFrom: number; }

function* stepSpanSlices(traces: readonly Trace[], activities: readonly string[], from: string, to: string, measure?: Measure): Slices<StepSpans> {
  const a = activities.indexOf(from), b = activities.indexOf(to);
  const durations: CaseDuration[] = [];
  let reachedFrom = 0;
  if (a < 0 || b < 0) return { durations, reachedFrom };
  yield* inChunks(traces.length, (lower, upper) => {
    for (let place = lower; place < upper; place++) {
      const trace = traces[place], at = eventTimes(trace), steps = stepsIn(trace);
      // A case reached the first step when it did so at a readable time.
      if (!Array.prototype.some.call(steps, (step, index) => step === a && !Number.isNaN(at[index]))) continue;
      reachedFrom++;
      const span = stepsBetween(steps, at, a, b);
      if (!span) continue;
      const seconds = span[1] > span[0] ? (measure ? measure(span[0], span[1]) : (span[1] - span[0]) / 1000) : 0;
      durations.push({ caseId: trace.case_id, seconds, events: steps.length });
    }
  });
  return { durations, reachedFrom };
}

/** Remembers the pair picked (Timing and the Process map show it next). */
export function rememberStepSpan(pair: readonly [string, string]): void {
  if (pair[0] && pair[1]) writeStored(STORE_KEY, JSON.stringify(pair));
}

/** The pair shown first: the one picked here last, else the first "Hours from A to B" of the Event log's case table. */
export function firstStepSpan(activities: readonly string[]): [string, string] | null {
  const present = new Set(activities);
  try {
    const stored = JSON.parse(readStored(STORE_KEY) ?? "null") as unknown;
    if (Array.isArray(stored) && stored.length === 2 && stored.every((name) => typeof name === "string" && present.has(name))) return [stored[0], stored[1]];
  } catch { /* a stored pair that is not JSON: none */ }
  const table = readCaseTableChoice().spans?.find(([from, to]) => present.has(from) && present.has(to));
  return table ? [table[0], table[1]] : null;
}

/**
 * Round LM-C56: the Timing view's "From one step to another": pick two steps, see how long cases take from the first
 * to the second (half within, nine in ten within, average, longest) and in bands, and keep a band's cases. Kept as the
 * Filters panel's "Time from one step to another", which a saved filter set keeps and the next log takes.
 */
export function StepSpanTiming({ traces, activities, measure, working, dayHours, dateOnly, shown, onFilter, busy, onTarget, spans, fileBase }: {
  traces: readonly Trace[]; activities: readonly string[];
  /** Working time (the shared schedule's measure), or undefined for the calendar. */
  measure?: Measure; working: boolean; /** Hours of a working day. */ dayHours?: number; dateOnly: boolean;
  shown: (seconds: number) => string;
  onFilter?: (request: MapFilterRequest) => void; busy?: boolean;
  /** Round LM-C69: holds the cases to a time between the two steps; undefined once they are. */
  onTarget?: (from: string, to: string) => (() => void) | undefined;
  /** Round LM-C107: the steps that wait for one another while others go on. */
  spans?: readonly StepSpan[] | null; fileBase?: string;
}) {
  const [all, setAll] = useState(false);
  const names = useMemo(() => [...new Set(activities)].sort((x, y) => x.localeCompare(y)), [activities]);
  const [pair, setPair] = useState<[string, string] | null>(() => firstStepSpan(activities));
  const [from, to] = pair ?? ["", ""];
  const pick = (next: [string, string]) => {
    setPair(next);
    rememberStepSpan(next);
  };
  return (
    <div className="step-span-timing">
      <h3>From one step to another</h3>
      <p className="query-intro">How long cases take from the first time they reach one step to the first time they reach another after it (“Triage” to “Resolved”){working ? ", in working hours" : ""}.</p>
      <div className="filters-row step-span-pick">
        <label className="filters-field">
          <span>From</span>
          <select aria-label="From step" value={from} onChange={(event) => pick([event.target.value, to])}>
            <option value="">pick a step</option>
            {names.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
        <label className="filters-field">
          <span>To</span>
          <select aria-label="To step" value={to} onChange={(event) => pick([from, event.target.value])}>
            <option value="">pick a step</option>
            {names.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
      </div>
      {from && to && <StepSpanFigures traces={traces} activities={activities} from={from} to={to} measure={measure} working={working} dayHours={dayHours} dateOnly={dateOnly}
        shown={shown} onFilter={onFilter} busy={busy} />}
      {from && to && from !== to && onTarget?.(from, to) && <button type="button" className="link-button" title="How many cases get there in time, on Timing, Compare and in the report" onClick={onTarget(from, to)}>Set a target for this time</button>}
      {spans && spans.length > 0 && <>
        <div className="timing-table-head"><h3>Steps that wait for each other while others go on</h3>{fileBase !== undefined && <TableExport excel={false} file={`${fileBase} - steps side by side`} label="the times between these steps" tables={() => [stepSpansTable(spans, activities, working)]} />}</div>
        <p className="query-intro">Other steps often come between these, so the waits between neighbouring steps show only parts of this time. Each step is shown with the nearest one that always comes before it, ranked by the time all cases together spend between them.</p>
        <div className="query-table-wrap"><table className="activity-table timing-waits"><thead><tr><th>From</th><th>To</th><th>Cases</th><th>Half within</th><th>Nine in ten within</th><th><span className="visually-hidden">Show</span></th></tr></thead>
          <tbody>{(all ? spans : spans.slice(0, SPANS_SHOWN)).map((span) => { const [first, second] = [activities[span.from], activities[span.to]]; return (
            <tr key={`${span.from}-${span.to}`}><td>{first}</td><td>{second}</td><td>{count(span.cases)}</td><td>{shown(span.median)}</td><td>{shown(span.p90)}</td>
              <td><button type="button" className="btn-ghost timing-why-toggle" disabled={from === first && to === second} aria-label={`Show how long cases take from ${first} to ${second}`} onClick={() => pick([first, second])}>Show</button></td></tr>); })}</tbody></table></div>
        {spans.length > SPANS_SHOWN && <button type="button" className="link-button" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${spans.length}`}</button>}
      </>}
    </div>
  );
}

/**
 * The figures of the time from `from` to `to`: how many cases reached it, half / nine in ten / average / longest, and
 * the bands with Keep. Round LM-C57: shared by Timing and the Process map's details of a step ("To another step").
 */
export function StepSpanFigures({ traces, activities, from, to, measure, working, dayHours, dateOnly, shown, onFilter, busy, compact = false }: {
  traces: readonly Trace[]; activities: readonly string[]; from: string; to: string;
  measure?: Measure; working: boolean; /** Hours of a working day. */ dayHours?: number; dateOnly: boolean;
  shown: (seconds: number) => string;
  onFilter?: (request: MapFilterRequest) => void; busy?: boolean;
  /** The map's card: the bands with cases only. */
  compact?: boolean;
}) {
  const small = useMemo(() => eventsOf(traces) < SLICED_EVENTS, [traces]);
  const counted = useSliced(() => stepSpanSlices(traces, activities, from, to, measure), [traces, activities, from, to, measure], small), result = counted ?? NOT_COUNTED;
  const summary = useMemo(() => summarizeDurations(result.durations), [result]);
  const buckets = useMemo(() => {
    const all = !result.durations.length ? [] : working ? workingBuckets(result.durations, dayHours) : durationBuckets(result.durations, dateOnly);
    return compact ? all.filter((bucket) => bucket.count > 0) : all;
  }, [result, working, dayHours, dateOnly, compact]);
  const peak = Math.max(1, ...buckets.map((bucket) => bucket.count));
  const total = traces.length;
  if (!counted) return <p className="step-span-reach" role="status">Counting the {count(total)} cases…</p>;
  return <>
      <p className="step-span-reach" role="status">
        {count(result.durations.length)} of {count(total)} cases reached “{to}” after “{from}”
        {result.reachedFrom > result.durations.length ? <> ({count(result.reachedFrom - result.durations.length)} reached “{from}” but not “{to}” after it)</> : null}.
      </p>
      {summary && <>
        <div className="timing-figures">
          <div><strong title={`${Math.round(summary.median)} s`}>{shown(summary.median)}</strong><span className="timing-caption">half take at most</span></div>
          <div><strong title={`${Math.round(summary.p90)} s`}>{shown(summary.p90)}</strong><span className="timing-caption">nine in ten take at most</span></div>
          <div><strong title={`${Math.round(summary.mean)} s`}>{shown(summary.mean)}</strong><span className="timing-caption">average</span></div>
          <div><strong title={`${Math.round(summary.max)} s`}>{shown(summary.max)}</strong><span className="timing-caption">longest</span></div>
        </div>
        <div className="timing-buckets" role="list" aria-label={`Cases by the time from ${from} to ${to}`}>{buckets.map((bucket) => (
          <div role="listitem" key={bucket.label} className="timing-bucket">
            <span className="timing-bucket-label">{bucket.label}</span>
            <span className="timing-bucket-bar"><i style={{ width: `${Math.max(bucket.count ? 1.5 : 0, (bucket.count / peak) * 100)}%` }} /></span>
            <span className="timing-bucket-count">{count(bucket.count)}</span>
            {onFilter && bucket.count > 0 && <button type="button" className="btn-ghost timing-bucket-keep" disabled={busy}
              title={`Filter the log to the cases taking ${bucket.label} from “${from}” to “${to}”${working ? " (working time)" : ""}, the bounds included; the Filters panel shows it as “Time from one step to another”`}
              aria-label={`Keep the cases taking ${bucket.label} from ${from} to ${to}`}
              onClick={() => onFilter({ kind: "stepSpan", from, to, min: bucket.from > 0 ? bucket.from : undefined, max: Number.isFinite(bucket.to) ? bucket.to : undefined, working })}>Keep</button>}
          </div>
        ))}</div>
      </>}
      {!result.durations.length && <p className="query-intro">No case reached “{to}” after “{from}”.</p>}
  </>;
}

/**
 * Round LM-C57: the steps cases reach after `from` (the first time they reach it), most cases first, with how many
 * cases reach each: what the Process map's details of a step offer as "To".
 */
export function stepsAfter(traces: readonly Trace[], activities: readonly string[], from: string): Array<{ name: string; cases: number }> {
  const a = activities.indexOf(from);
  if (a < 0) return [];
  const counts = new Map<number, number>();
  for (const trace of traces) {
    const at = eventTimes(trace);
    let first = -1;
    for (let index = 0; index < trace.events.length; index++) {
      if (trace.events[index].activity === a && !Number.isNaN(at[index]) && (first < 0 || at[index] < at[first])) first = index;
    }
    if (first < 0) continue;
    const seen = new Set<number>();
    for (let index = 0; index < trace.events.length; index++) {
      const activity = trace.events[index].activity;
      if (activity === a || seen.has(activity) || Number.isNaN(at[index]) || at[index] < at[first]) continue;
      seen.add(activity);
    }
    for (const activity of seen) counts.set(activity, (counts.get(activity) ?? 0) + 1);
  }
  return [...counts].map(([activity, cases]) => ({ name: activities[activity], cases }))
    .sort((x, y) => y.cases - x.cases || x.name.localeCompare(y.name));
}

/** The "To" stored with `from` (Timing's pair, or one picked on the map before), when it is one of the steps `after` it. */
function storedTo(from: string, activities: readonly string[], after: ReadonlySet<string>): string {
  const pair = firstStepSpan(activities);
  return pair && pair[0] === from && after.has(pair[1]) ? pair[1] : "";
}

/**
 * Round LM-C57: in the Process map's details of a step, the time from it to another step picked there (half, nine in
 * ten, average, longest, the bands with Keep), as Timing's "From one step to another" shows it, without leaving the map.
 */
export function StepSpanToAnother({ traces, activities, from, measure, dayHours, dateOnly, shown, onFilter, busy }: {
  traces: readonly Trace[]; activities: readonly string[]; from: string;
  measure?: Measure; dayHours?: number; dateOnly: boolean; shown: (seconds: number) => string;
  onFilter?: (request: MapFilterRequest) => void; busy?: boolean;
}) {
  const after = useMemo(() => stepsAfter(traces, activities, from), [traces, activities, from]);
  const [to, setTo] = useState(() => storedTo(from, activities, new Set(after.map((step) => step.name))));
  if (!after.length) return null;
  return (
    <div className="step-span-map">
      <label className="filters-field step-span-map-pick">
        <span>Time from here to</span>
        <select aria-label={`Time from ${from} to another step`} value={to} onChange={(event) => { setTo(event.target.value); rememberStepSpan([from, event.target.value]); }}>
          <option value="">pick a later step</option>
          {after.map((step) => <option key={step.name} value={step.name}>{step.name} ({count(step.cases)} {step.cases === 1 ? "case" : "cases"})</option>)}
        </select>
      </label>
      {to && <StepSpanFigures traces={traces} activities={activities} from={from} to={to} measure={measure} working={measure !== undefined} dayHours={dayHours} dateOnly={dateOnly}
        shown={shown} onFilter={onFilter} busy={busy} compact />}
    </div>
  );
}
