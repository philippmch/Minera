import { useMemo, type CSSProperties } from "react";
import { longDuration } from "../timing-overview";
import { type MineraExport, numberFormat } from "../types";
import { loadedTraces, useTraces } from "../mine-traces";
import { keptUnfinishedSlices } from "../case-worth";
import { smallBeside, wholeFlatCases } from "../flat-cases";
import { caseEndingSlices, casesLast, reachedStatSlices } from "../open-cases";
import { known, SLICED_EVENTS } from "../slices";
import { startCaseDurationStats } from "../start-durations";
import { useSliced } from "./useSliced";

/** The overview figures of the unfiltered log, kept so a filtered view can be read against them. */
export type KpiBaseline = {
  cases: number;
  events: number;
  activities: number;
  variants: number;
  transitions: number;
  /** Median case duration in seconds, when the log has one. */
  medianDuration?: number;
  /**
   * Round LM-C40: on a log with a start column, the unfiltered median from
   * each case's first step start, set once the unfiltered log's cases were at
   * hand (the server's median goes from the first end).
   */
  startMedian?: number;
  /** Round LM-C167: in a log that people drop out of on the way, the step at its end and the median of the cases that get there. */
  reached?: { name: string; median: number };
};

export function kpiBaseline(data: MineraExport): KpiBaseline {
  const duration = data.performance?.case_duration;
  return {
    cases: data.trace_count,
    events: data.event_count,
    activities: data.activities.length,
    variants: data.variants.length,
    transitions: data.edges.length,
    medianDuration: duration && duration.count > 0 ? duration.median : undefined,
  };
}

function share(part: number, whole: number) {
  if (whole <= 0) return "";
  const percent = (100 * part) / whole;
  const shown = percent > 0 && percent < 1 ? "<1" : percent > 99 && percent < 100 ? ">99" : String(Math.round(percent));
  return ` (${shown}%)`;
}

/**
 * The overview figures. With `baseline` (the log is filtered) each count
 * also says what the whole log had, and the median case duration what it was
 * before filtering, so a filter's effect reads at a glance (round LM-C2).
 */
export function Kpis({ data, baseline, filtered = baseline !== undefined, logSpan, wholeId }: { data: MineraExport; baseline?: KpiBaseline; filtered?: boolean; logSpan?: readonly [number, number] | null; /** Names the log as opened, whose cases are kept beside the filtered ones. */ wholeId?: string }) {
  // Round LM-C40: with the cases at hand (the Event log, Timing and the dotted chart load them; this does not), a log
  // with a start column says its case durations from each case's first step start, as Timing does.
  const traces = loadedTraces(useTraces(data, false));
  const fromStarts = startCaseDurationStats(traces);
  if (fromStarts && !filtered && baseline && baseline.startMedian === undefined) baseline.startMedian = fromStarts.median;
  // Round LM-C167: a sign-up that half the people leave on the way says how long those take that get to its end, as Timing and the report do.
  const names = useMemo(() => data.activities.map((activity) => activity.name), [data.activities]);
  // Filtered to those that get there, nobody leaves off any more: they are held against the same figure of the whole log.
  const end = filtered ? baseline?.reached?.name : undefined, onlyThose = end !== undefined && data.activities.some(({ name, end_count }) => name === end && 2 * end_count > data.trace_count);
  const reached = useSliced(() => traces.length ? reachedStatSlices(traces, names, logSpan, onlyThose) : known(null), [traces, names, logSpan?.[0], logSpan?.[1], onlyThose], data.event_count < SLICED_EVENTS, true);
  if (reached?.name && !filtered && baseline && !baseline.reached) baseline.reached = { name: reached.name, median: reached.stats.median };
  // Round LM-C252: cases kept as they wait have no duration yet but what they took so far.
  const whole = filtered ? wholeFlatCases(wholeId) : null, unfinished = useSliced(() => whole && traces.length ? keptUnfinishedSlices(whole, traces.map(({ case_id }) => case_id)) : known(false), [whole, traces], data.event_count < SLICED_EVENTS && smallBeside(whole), true);
  // Round LM-C278: nor have those that last until something ends them.
  const last = useSliced(function* () { return traces.length ? casesLast(yield* caseEndingSlices(traces, names, logSpan)) : false; }, [traces, names, logSpan?.[0], logSpan?.[1]], data.event_count < SLICED_EVENTS, true);
  const items: [string, string, string?, string?][] = [];
  const shownBaseline = filtered ? baseline : undefined;
  const count = (label: string, value: number, whole?: number) => {
    const compared = whole !== undefined && whole !== value;
    items.push([value === 1 && !compared ? label.replace(/ies$/, "y").replace(/s$/, "") : label, numberFormat.format(value),
      compared ? `of ${numberFormat.format(whole)}` : undefined,
      compared ? `${numberFormat.format(value)} of the unfiltered log's ${numberFormat.format(whole)} ${label}${share(value, whole)}` : undefined]);
  };
  count("cases", data.trace_count, shownBaseline?.cases);
  count("events", data.event_count, shownBaseline?.events);
  count("activities", data.activities.length, shownBaseline?.activities);
  count("variants", data.variants.length, shownBaseline?.variants);
  count("transitions", data.edges.length, shownBaseline?.transitions);
  // How long a case takes, the figure most questions about a process start
  // from (round LM-C: it was computed with every log but shown nowhere).
  const duration = reached?.stats ?? fromStarts ?? data.performance?.case_duration;
  // Round LM-C82: a log whose every case lasts no time (a table without times) has no duration to show, not one of "0s".
  if (duration && duration.count > 0 && duration.max > 0) {
    const before = !filtered ? undefined : reached ? baseline?.reached?.median : fromStarts ? baseline?.startMedian : baseline?.medianDuration;
    const compared = before !== undefined && longDuration(before) !== longDuration(duration.median);
    // Round LM-C173: in the words of "In short" below it: "7 days", not "7.0d".
    items.push([reached ? "median time to the end" : unfinished || last ? "median duration so far" : "median case duration", longDuration(duration.median),
      compared && !unfinished ? `unfiltered ${longDuration(before)}` : undefined,
      `Mean ${longDuration(duration.mean)} · shortest ${longDuration(duration.min)} · longest ${longDuration(duration.max)}, over ${numberFormat.format(duration.count)} ${reached ? `cases that get to “${reached.name ?? end}”${reached.left ? `; the ${numberFormat.format(reached.left)} that leave off on the way are not counted` : ""}` : fromStarts ? "cases, from each case's first step start to its last event" : "cases with two or more timestamps"}${compared ? ` · the unfiltered log's median is ${longDuration(before)}` : ""}`]);
  }
  return (
    <section className="kpis reveal" aria-label={shownBaseline ? "Log statistics, filtered" : "Log statistics"}>
      {items.map(([label, value, compare, title]) => (
        <div className="kpi" key={label} title={title}>
          <div className="kpi-value" style={{ "--kpi-chars": value.length } as CSSProperties}>{value}</div>
          <div className="kpi-label">{label}</div>
          {compare && <div className="kpi-compare">{compare}</div>}
        </div>
      ))}
    </section>
  );
}
