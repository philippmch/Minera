import { useEffect, useMemo, useState } from "react";
import { type MineraExport, numberFormat } from "../types";
import { loadedTraces, useTraces } from "../mine-traces";
import { downloadQueryBlob } from "../log-query";
import { exportBaseName } from "../log-csv";
import { periodCount, periodLabel, periodRange, periodRangeCounts, periodRangeLabel, WORK_PERIODS, workOverTime, type WorkOverTime, type WorkPeriod } from "../work-over-time";
import { TableExport } from "./TableExport";
import type { SheetTable } from "../sheet-export";
import { clockCaption, dataClock, UTC_CLOCK, wallInputWithOffset, type LogClock } from "../log-clock";
import type { TimeFilterMode } from "../api";

const counted = (count: number, noun: string) => `${numberFormat.format(count)} ${noun}${count === 1 ? "" : "s"}`;
const WIDTH = 1000, LEFT = 56, RIGHT = 10, TOP = 8, HEIGHT = 100, AXIS = 22;

export function workOverTimeCsv(work: WorkOverTime, clock: LogClock = UTC_CLOCK): string {
  const day = (time: number) => new Date(time).toISOString().slice(0, 10);
  return `${work.period} starting (${clockCaption(clock)}),events,cases in progress,cases started,cases finished,cases open at the end\n` +
    work.buckets.map((bucket) => `${day(bucket.start)},${bucket.events},${bucket.open},${bucket.started},${bucket.finished},${bucket.open - bucket.finished}`).join("\n") + "\n";
}

/**
 * Round LM-C14: the figures per period as a sheet (Copy / Excel): the period
 * by name and by its first day, then events, cases in progress, started and
 * finished, so a monthly report needs no retyping.
 */
export function workOverTimeTable(work: WorkOverTime, clock: LogClock = UTC_CLOCK): SheetTable {
  const per = work.period[0].toUpperCase() + work.period.slice(1);
  return {
    name: `Work per ${work.period}`,
    columns: [
      { header: per }, { header: `First day (${clockCaption(clock)})`, kind: "date" },
      { header: "Events", kind: "count" }, { header: "Cases in progress", kind: "count" },
      { header: "Cases started", kind: "count" }, { header: "Cases finished", kind: "count" },
      // Round LM-C16: the backlog a monthly report quotes: cases still open when the period ends.
      { header: "Cases open at the end", kind: "count" },
    ],
    rows: work.buckets.map((bucket) => [periodLabel(bucket.start, work.period), { date: bucket.start }, bucket.events, bucket.open, bucket.started, bucket.finished, bucket.open - bucket.finished]),
  };
}

/** Round LM-C14: more periods than this would draw bars thinner than a pixel. */
const MOST_PERIODS = 2_000;

/** One of the two small charts: bars (events) or a filled line (cases in progress), on a shared time axis. */
function Strip({ work, value, kind, label, hover, onHover, selected, onPick }: {
  work: WorkOverTime; value: (index: number) => number; kind: "bars" | "area"; label: string;
  hover: number | null; onHover: (index: number | null) => void;
  /** Round LM-C5: the periods picked for a time frame (first and last index), and how a press or a drag picks them. */
  selected?: readonly [number, number] | null; onPick?: (index: number, phase: "down" | "over") => void;
}) {
  const count = work.buckets.length;
  const step = (WIDTH - LEFT - RIGHT) / count;
  const most = Math.max(1, ...work.buckets.map((_, i) => value(i)));
  const y = (v: number) => TOP + (1 - v / most) * (HEIGHT - TOP);
  const x = (i: number) => LEFT + i * step;
  const gap = step >= 6 ? 2 : step >= 3 ? 1 : 0;
  const line = work.buckets.map((_, i) => `${i ? "L" : "M"}${(x(i) + step / 2).toFixed(1)},${y(value(i)).toFixed(1)}`).join(" ");
  return (
    <svg className="work-strip" viewBox={`0 0 ${WIDTH} ${HEIGHT + AXIS}`} role="img" aria-label={label} onMouseLeave={() => onHover(null)}>
      {selected && <rect className="work-selection" x={x(Math.min(...selected))} y={TOP / 2}
        width={(Math.abs(selected[1] - selected[0]) + 1) * step} height={y(0) - TOP / 2} />}
      <line x1={LEFT} x2={WIDTH - RIGHT} y1={y(0)} y2={y(0)} className="work-axis" />
      <text x={LEFT - 8} y={y(most) + 4} textAnchor="end" className="work-tick">{numberFormat.format(most)}</text>
      <text x={LEFT - 8} y={y(0) + 4} textAnchor="end" className="work-tick">0</text>
      {kind === "bars"
        ? work.buckets.map((_, i) => value(i) > 0 && (
            <rect key={i} x={x(i) + gap / 2} y={y(value(i))} width={Math.max(0.5, step - gap)} height={y(0) - y(value(i))}
              className={hover === i ? "work-bar work-bar-on" : "work-bar"} />))
        : <>
            <path className="work-area" d={`${line} L${(x(count - 1) + step / 2).toFixed(1)},${y(0)} L${(x(0) + step / 2).toFixed(1)},${y(0)} Z`} />
            <path className="work-line" d={line} />
            {hover !== null && <circle className="work-dot" cx={x(hover) + step / 2} cy={y(value(hover))} r={4} />}
          </>}
      {hover !== null && <line className="work-cursor" x1={x(hover) + step / 2} x2={x(hover) + step / 2} y1={TOP} y2={y(0)} />}
      {/* Hit targets: the whole column of each period, wider than its bar. */}
      {work.buckets.map((bucket, i) => (
        <rect key={i} x={x(i)} y={0} width={step} height={HEIGHT} className={onPick ? "work-hit work-hit-pick" : "work-hit"}
          onMouseEnter={() => { onHover(i); onPick?.(i, "over"); }}
          onPointerDown={onPick ? (event) => { event.preventDefault(); onPick(i, "down"); } : undefined}>
          <title>{`${periodLabel(bucket.start, work.period)}: ${numberFormat.format(value(i))} ${label.toLowerCase()}${onPick ? " (press and drag to pick a time frame)" : ""}`}</title>
        </rect>
      ))}
      <text x={LEFT} y={HEIGHT + AXIS - 4} className="work-tick">{periodLabel(work.buckets[0].start, work.period)}</text>
      <text x={WIDTH - RIGHT} y={HEIGHT + AXIS - 4} textAnchor="end" className="work-tick">{periodLabel(work.buckets[count - 1].start, work.period)}</text>
    </svg>
  );
}

/**
 * Round LM-C5: the picked periods in words, what they hold, and the two
 * ways to keep them (the Filters panel's "cases touching it" and "events in
 * the window").
 */
function PeriodPick({ work, selected, clock, per, busy, onKeep, onClear }: {
  work: WorkOverTime; selected: readonly [number, number]; clock: LogClock; per: string; busy: boolean;
  onKeep: (from: string, to: string, mode: TimeFilterMode) => void; onClear: () => void;
}) {
  const [low, high] = [Math.min(...selected), Math.max(...selected)];
  const counts = periodRangeCounts(work, low, high);
  const range = periodRange(work, low, high);
  const from = wallInputWithOffset(clock, range.from), to = wallInputWithOffset(clock, range.to);
  const periods = high - low + 1;
  const these = periods === 1 ? `this ${per}` : `these ${periods} ${per}s`;
  return (
    <div className="work-pick" role="region" aria-label="Picked time frame">
      <p>
        <strong>{periodRangeLabel(work, low, high)}</strong>: {counted(counts.events, "event")}, {counted(counts.touching, "case")} active
        {counts.inside !== counts.touching ? <> ({numberFormat.format(counts.inside)} of them started and finished in {these})</> : null}.
      </p>
      <div className="query-actions">
        <button className="btn-open" disabled={busy || counts.touching === 0} onClick={() => onKeep(from, to, "traces_intersecting")}
          title="Keep every case with an event in this time frame, with all its events">Keep the {numberFormat.format(counts.touching)} cases active in {these}</button>
        <button className="btn-ghost" disabled={busy || counts.events === 0} onClick={() => onKeep(from, to, "events")}
          title="Keep only the events in this time frame (cases are cut at its edges)">Keep only the events in {these}</button>
        <button className="btn-ghost" onClick={onClear}>Clear</button>
      </div>
    </div>
  );
}

/**
 * Round LM-C2: how busy the process was over time. Events per day, week or
 * month and the cases in progress in each, the first figures an analyst
 * checks for seasons, backlogs, and a log cut off at either end.
 */
export function WorkOverTimeView({ data, onKeep, busy = false }: {
  data: MineraExport;
  /**
   * Round LM-C5: filter the log to the picked periods, as the Filters panel's
   * time frame (From/To on the log's clock, with its offset) and what it keeps.
   */
  onKeep?: (from: string, to: string, mode: TimeFilterMode) => void;
  busy?: boolean;
}) {
  const load = useTraces(data);
  const traces = loadedTraces(load);
  const clock = useMemo(() => dataClock(data, traces), [data, traces]);
  // Round LM-C14: the reader picks days, weeks, months or quarters (null: the one that reads best).
  const [chosen, setChosen] = useState<WorkPeriod | null>(null);
  const auto = useMemo(() => workOverTime(traces, undefined, clock), [traces, clock]);
  const fits = (period: WorkPeriod) => !auto || periodCount(auto.first, auto.last, period) <= MOST_PERIODS;
  const pickedPeriod = chosen && chosen !== auto?.period && fits(chosen) ? chosen : null;
  const other = useMemo(() => pickedPeriod ? workOverTime(traces, pickedPeriod, clock) : null, [traces, clock, pickedPeriod]);
  const work = other ?? auto;
  const [hover, setHover] = useState<number | null>(null);
  const [selected, setSelected] = useState<readonly [number, number] | null>(null);
  const [dragging, setDragging] = useState(false);
  useEffect(() => { setSelected(null); }, [work]);
  useEffect(() => {
    if (!dragging) return;
    const stop = () => setDragging(false);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    return () => { window.removeEventListener("pointerup", stop); window.removeEventListener("pointercancel", stop); };
  }, [dragging]);
  const pick = onKeep ? (index: number, phase: "down" | "over") => {
    if (phase === "down") {
      // A press on the only picked period lets it go; any other press starts a new pick there.
      setSelected(current => current && current[0] === index && current[1] === index ? null : [index, index]);
      setDragging(true);
    } else if (dragging) setSelected(current => current ? [current[0], index] : [index, index]);
  } : undefined;
  if (load.status !== "ready" || !work) return null;
  const { buckets, period } = work;
  const busiest = buckets[work.busiest], mostOpen = buckets[work.mostOpen];
  const shown = hover !== null ? buckets[hover] : null;
  const per: string = period;
  const fileBase = `${exportBaseName(data.dataset, false)} - work per ${per}`;
  return (
    <section className="panel reveal work-over-time" aria-label="Work over time">
      <div className="panel-head">
        <h2>Work over time</h2>
        <span className="panel-meta">{numberFormat.format(buckets.length)} {per}s · {clockCaption(clock)}</span>
      </div>
      <div className="work-periods" role="group" aria-label="Period of the bars">
        {WORK_PERIODS.map((option) => {
          const ok = fits(option);
          return (
            <button key={option} type="button" className={option === period ? "btn-ghost work-period-on" : "btn-ghost"} aria-pressed={option === period}
              disabled={!ok} onClick={() => setChosen(option)}
              title={ok ? `Count events and cases per ${option}` : `This log spans too many ${option}s to draw (more than ${numberFormat.format(MOST_PERIODS)})`}>
              Per {option}
            </button>
          );
        })}
      </div>
      <p className="query-intro">
        Busiest {per}: <strong>{periodLabel(busiest.start, period)}</strong> with {counted(busiest.events, "event")}.
        Most cases in progress at once: <strong>{numberFormat.format(mostOpen.open)}</strong> ({periodLabel(mostOpen.start, period)}).
      </p>
      <h3 className="work-title">Events per {per}</h3>
      <Strip work={work} value={(i) => buckets[i].events} kind="bars" label="Events" hover={hover} onHover={setHover} selected={selected} onPick={pick} />
      <h3 className="work-title">Cases in progress</h3>
      <Strip work={work} value={(i) => buckets[i].open} kind="area" label="Cases in progress" hover={hover} onHover={setHover} selected={selected} onPick={pick} />
      <p className="work-readout" role="status">
        {shown
          ? <>{periodLabel(shown.start, period)}: {counted(shown.events, "event")}, {counted(shown.open, "case")} in progress, {numberFormat.format(shown.started)} started, {numberFormat.format(shown.finished)} finished, {numberFormat.format(shown.open - shown.finished)} still open at its end.</>
          : <>Point at a {per} to read its figures{onKeep ? <>; press and drag across {per}s to keep only that time</> : null}.</>}
      </p>
      {selected && onKeep && <PeriodPick work={work} selected={selected} clock={clock} per={per} busy={busy} onKeep={onKeep} onClear={() => setSelected(null)} />}
      <div className="query-actions">
        <TableExport tables={() => [workOverTimeTable(work, clock)]} file={fileBase} label={`the events and cases per ${per}`} />
        <button className="btn-ghost" onClick={() => downloadQueryBlob(new Blob([workOverTimeCsv(work, clock)], { type: "text/csv" }), `${fileBase}.csv`)}>Download as CSV</button>
      </div>
    </section>
  );
}
