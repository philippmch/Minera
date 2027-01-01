import { Fragment, useMemo, useState } from "react";
import { targetHead, targetInLine } from "../case-target";
import { timeWords } from "../compare";
import type { GroupOverview } from "../group-overview";
import { leastGapBeside } from "../least-gap";
import { axisName, brokenLine, CHART_TIMES, otherTimes, periodChart, timeColor } from "../period-chart";
import { shareText } from "../share-words";
import { useFirstTap } from "../first-tap";

const count = (value: number) => value.toLocaleString("en-US");
const BOX = { left: 84, right: 990, top: 12, floor: 210 }, SHARE = { top: 12, floor: 82 }, LABELS = 13;

/** Round LM-C68: the periods cases started in, over time: how long they take, what that is made up of, and how many keep their target. */
export function PeriodChart({ overview, duration, onPick }: {
  overview: GroupOverview; duration: (seconds: number) => string;
  /** Compare one period with the others. */
  onPick: (id: string) => void;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const tap = useFirstTap(hover);
  const { rows, times, names, targets, change } = overview;
  const { bars, top, marks } = useMemo(() => periodChart(overview, BOX, LABELS), [overview]);
  const middle = (index: number) => bars[index].x + bars[index].width / 2, step = (BOX.right - BOX.left) / rows.length;
  const share = (kept: number) => SHARE.floor - kept * (SHARE.floor - SHARE.top);
  const shown = hover === null ? null : rows[hover];
  const largest = shown ? [...shown.perCase.slice(0, CHART_TIMES)].map((seconds, time) => ({ seconds, words: timeWords(times[time], names) })).concat({ seconds: otherTimes(shown), words: "everything else" })
    .filter((part) => part.seconds >= leastGapBeside(overview.all.mean)).sort((a, b) => b.seconds - a.seconds).slice(0, 3) : [];
  const hits = (height: number) => rows.map((row, index) => <rect key={row.id} x={BOX.left + index * step} y={0} width={step} height={height} className="work-hit period-hit"
    onMouseEnter={() => setHover(index)} onClick={() => { if (tap.acts(index)) onPick(row.id); }}><title>{`Compare ${row.name.words} with the other cases`}</title></rect>);
  const labels = (y: number) => marks.map((index) => <text key={index} x={middle(index)} y={y} textAnchor="middle" className="work-tick">{axisName(rows[index].name.short, index)}</text>);
  return (
    <div className="period-chart">
      <h3 className="work-title">Average duration by when cases started, and the typical one as a line</h3>
      <svg className="period-strip" viewBox="0 0 1000 232" role="img" aria-label="Average duration of the cases by when they started" onMouseLeave={() => { if (tap.left()) setHover(null); }} onPointerDown={tap.down}>
        <text x={BOX.left - 8} y={BOX.top + 4} textAnchor="end" className="work-tick">{duration(top)}</text>
        <text x={BOX.left - 8} y={BOX.floor + 4} textAnchor="end" className="work-tick">0</text>
        <line x1={BOX.left} x2={BOX.right} y1={BOX.top} y2={BOX.top} className="work-axis" />
        {bars.map((bar, index) => <g key={rows[index].id} className={rows[index].unfinished ? "period-unfinished" : undefined} opacity={hover === null || hover === index ? undefined : 0.75}>
          {bar.parts.map((part) => <rect key={part.time} x={bar.x} width={bar.width} y={part.y} height={part.height} style={{ fill: timeColor(part.time) }} />)}</g>)}
        {change && <line className="period-change" x1={BOX.left + change.row * step} x2={BOX.left + change.row * step} y1={0} y2={BOX.floor} />}
        <path className="period-typical" d={brokenLine(bars.map((bar, index) => bar.median === null ? null : [middle(index), bar.median]))} />
        {bars.map((bar, index) => bar.median !== null && <circle key={index} className="period-dot" cx={middle(index)} cy={bar.median} r={3.5} />)}
        <line x1={BOX.left} x2={BOX.right} y1={BOX.floor} y2={BOX.floor} className="work-axis" />
        {labels(BOX.floor + 18)}
        {hits(BOX.floor)}
      </svg>
      {targets.map((target, place) => <Fragment key={target.id}>
        <h3 className="work-title">{targetHead(target)}</h3>
        <svg className="period-strip" viewBox="0 0 1000 104" role="img" aria-label={`Share of the cases ${targetInLine(target)}, by when they started`} onMouseLeave={() => { if (tap.left()) setHover(null); }} onPointerDown={tap.down}>
          <text x={BOX.left - 8} y={SHARE.top + 4} textAnchor="end" className="work-tick">100%</text>
          <text x={BOX.left - 8} y={SHARE.floor + 4} textAnchor="end" className="work-tick">0%</text>
          <line x1={BOX.left} x2={BOX.right} y1={SHARE.top} y2={SHARE.top} className="work-axis" />
          <line x1={BOX.left} x2={BOX.right} y1={SHARE.floor} y2={SHARE.floor} className="work-axis" />
          <path className="period-kept" d={brokenLine(bars.map((bar, index) => bar.kept[place] === null ? null : [middle(index), share(bar.kept[place]!)]))} />
          {bars.map((bar, index) => bar.kept[place] !== null && <circle key={index} className={rows[index].unfinished ? "period-kept-dot period-unfinished" : "period-kept-dot"} cx={middle(index)} cy={share(bar.kept[place]!)} r={hover === index ? 6 : 4} />)}
          {labels(SHARE.floor + 18)}
          {hits(SHARE.floor)}
        </svg>
      </Fragment>)}
      <p className="work-readout" role="status">{shown
        ? <>{shown.name.short}: {count(shown.cases)} {shown.cases === 1 ? "case" : "cases"}, {Number.isNaN(shown.mean) ? "no times" : `${duration(shown.mean)} on average, typically ${duration(shown.median)}`}
          {targets.map((target, place) => { const { met, missed } = shown.targets[place]; return met + missed ? `, ${shareText(met, met + missed)} ${targetInLine(target)}` : ""; }).join("")}
          {shown.running > 0 ? `, ${count(shown.running)} still running` : ""}{largest.length ? `. Most time: ${largest.map((part) => `${part.words} ${duration(part.seconds)}`).join(", ")}` : ""}.</>
        : <><span className="with-mouse">Point at a bar to read its figures; click it to compare those cases with the others.</span><span className="with-finger">Tap a bar to read its figures; tap it again to compare those cases with the others.</span></>}</p>
    </div>
  );
}
