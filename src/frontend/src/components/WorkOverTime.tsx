import { useMemo, useState } from "react";
import { type MineraExport, numberFormat } from "../types";
import { loadedTraces, useTraces } from "../mine-traces";
import { downloadQueryBlob } from "../log-query";
import { exportBaseName } from "../log-csv";
import { periodLabel, workOverTime, type WorkOverTime } from "../work-over-time";
import { clockCaption, dataClock, UTC_CLOCK, type LogClock } from "../log-clock";

const counted = (count: number, noun: string) => `${numberFormat.format(count)} ${noun}${count === 1 ? "" : "s"}`;
const WIDTH = 1000, LEFT = 56, RIGHT = 10, TOP = 8, HEIGHT = 100, AXIS = 22;

export function workOverTimeCsv(work: WorkOverTime, clock: LogClock = UTC_CLOCK): string {
  const day = (time: number) => new Date(time).toISOString().slice(0, 10);
  return `${work.period} starting (${clockCaption(clock)}),events,cases in progress,cases started\n` +
    work.buckets.map((bucket) => `${day(bucket.start)},${bucket.events},${bucket.open},${bucket.started}`).join("\n") + "\n";
}

/** One of the two small charts: bars (events) or a filled line (cases in progress), on a shared time axis. */
function Strip({ work, value, kind, label, hover, onHover }: {
  work: WorkOverTime; value: (index: number) => number; kind: "bars" | "area"; label: string;
  hover: number | null; onHover: (index: number | null) => void;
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
        <rect key={i} x={x(i)} y={0} width={step} height={HEIGHT} className="work-hit" onMouseEnter={() => onHover(i)}>
          <title>{`${periodLabel(bucket.start, work.period)}: ${numberFormat.format(value(i))} ${label.toLowerCase()}`}</title>
        </rect>
      ))}
      <text x={LEFT} y={HEIGHT + AXIS - 4} className="work-tick">{periodLabel(work.buckets[0].start, work.period)}</text>
      <text x={WIDTH - RIGHT} y={HEIGHT + AXIS - 4} textAnchor="end" className="work-tick">{periodLabel(work.buckets[count - 1].start, work.period)}</text>
    </svg>
  );
}

/**
 * Round LM-C2: how busy the process was over time. Events per day, week or
 * month and the cases in progress in each, the first figures an analyst
 * checks for seasons, backlogs, and a log cut off at either end.
 */
export function WorkOverTimeView({ data }: { data: MineraExport }) {
  const load = useTraces(data);
  const traces = loadedTraces(load);
  const clock = useMemo(() => dataClock(data, traces), [data, traces]);
  const work = useMemo(() => workOverTime(traces, undefined, clock), [traces, clock]);
  const [hover, setHover] = useState<number | null>(null);
  if (load.status !== "ready" || !work) return null;
  const { buckets, period } = work;
  const busiest = buckets[work.busiest], mostOpen = buckets[work.mostOpen];
  const shown = hover !== null ? buckets[hover] : null;
  const per = period === "day" ? "day" : period === "week" ? "week" : "month";
  return (
    <section className="panel reveal work-over-time" aria-label="Work over time">
      <div className="panel-head">
        <h2>Work over time</h2>
        <span className="panel-meta">{numberFormat.format(buckets.length)} {per}s · {clockCaption(clock)}</span>
      </div>
      <p className="query-intro">
        Busiest {per}: <strong>{periodLabel(busiest.start, period)}</strong> with {counted(busiest.events, "event")}.
        Most cases in progress at once: <strong>{numberFormat.format(mostOpen.open)}</strong> ({periodLabel(mostOpen.start, period)}).
      </p>
      <h3 className="work-title">Events per {per}</h3>
      <Strip work={work} value={(i) => buckets[i].events} kind="bars" label="Events" hover={hover} onHover={setHover} />
      <h3 className="work-title">Cases in progress</h3>
      <Strip work={work} value={(i) => buckets[i].open} kind="area" label="Cases in progress" hover={hover} onHover={setHover} />
      <p className="work-readout" role="status">
        {shown
          ? <>{periodLabel(shown.start, period)}: {counted(shown.events, "event")}, {counted(shown.open, "case")} in progress, {numberFormat.format(shown.started)} started.</>
          : <>Point at a {per} to read its figures.</>}
      </p>
      <div className="query-actions">
        <button className="btn-ghost" onClick={() => downloadQueryBlob(new Blob([workOverTimeCsv(work, clock)], { type: "text/csv" }), `${exportBaseName(data.dataset, false)} - work per ${per}.csv`)}>Download as CSV</button>
      </div>
    </section>
  );
}
