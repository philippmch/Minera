import type { CSSProperties } from "react";
import { type MineraExport, formatDuration, numberFormat } from "../types";
import { loadedTraces, useTraces } from "../mine-traces";
import { startCaseDurationStats } from "../start-durations";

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
export function Kpis({ data, baseline, filtered = baseline !== undefined }: { data: MineraExport; baseline?: KpiBaseline; filtered?: boolean }) {
  // Round LM-C40: with the cases at hand (the Event log, Timing and the dotted chart load them; this does not), a log
  // with a start column says its case durations from each case's first step start, as Timing does.
  const traces = loadedTraces(useTraces(data, false));
  const fromStarts = startCaseDurationStats(traces);
  if (fromStarts && !filtered && baseline && baseline.startMedian === undefined) baseline.startMedian = fromStarts.median;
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
  const duration = fromStarts ?? data.performance?.case_duration;
  // Round LM-C82: a log whose every case lasts no time (a table without times) has no duration to show, not one of "0s".
  if (duration && duration.count > 0 && duration.max > 0) {
    const before = !filtered ? undefined : fromStarts ? baseline?.startMedian : baseline?.medianDuration;
    const compared = before !== undefined && formatDuration(before) !== formatDuration(duration.median);
    items.push(["median case duration", formatDuration(duration.median),
      compared ? `unfiltered ${formatDuration(before)}` : undefined,
      `Mean ${formatDuration(duration.mean)} · shortest ${formatDuration(duration.min)} · longest ${formatDuration(duration.max)}, over ${numberFormat.format(duration.count)} ${fromStarts ? "cases, from each case's first step start to its last event" : "cases with two or more timestamps"}${compared ? ` · the unfiltered log's median is ${formatDuration(before)}` : ""}`]);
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
