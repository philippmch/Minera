import { useMemo, useState } from "react";
import { chartMarks, type CrossChart as Chart } from "../cross-chart";
import { cellText, fewIn, tickText, type Figure } from "../cross-table";
import { axisName } from "../period-chart";

const BOX = { left: 84, right: 990, top: 12, floor: 210 }, LABELS = 13;

/** Round LM-C230: a table of one's own over time: figures that add up on top of each other, others as a line a group. */
export function CrossChart({ chart, figure, title, duration, onPick }: { chart: Chart; figure: Figure; title: string; duration: (seconds: number) => string; /** A period of a group, by their lines in the table. */ onPick: (period: number, line: number) => void }) {
  const [hover, setHover] = useState<number | null>(null);
  const { periods, series, stacked } = chart, { bars, lines, ticks, zero, middle, named } = useMemo(() => chartMarks(chart, BOX, LABELS, (cell) => fewIn(figure, cell)), [chart, figure]);
  const step = (BOX.right - BOX.left) / periods.length, pale = (period: number) => periods[period].short ? 0.45 : hover === null || hover === period ? 1 : 0.7;
  return (
    <div className="period-chart">
      {series.length > 1 && <div className="compare-legend">{series.map((item) => <span key={item.name}><i style={{ background: item.color }} />{item.name}</span>)}</div>}
      <svg className="period-strip" viewBox="0 0 1000 232" role="img" aria-label={`${title}, over time`} onMouseLeave={() => setHover(null)}>
        {ticks.map(({ value, y }) => <g key={value}><line x1={BOX.left} x2={BOX.right} y1={y} y2={y} className="work-axis" /><text x={BOX.left - 8} y={y + 4} textAnchor="end" className="work-tick">{tickText(figure, value, duration)}</text></g>)}
        {hover !== null && !stacked && <line x1={middle(hover)} x2={middle(hover)} y1={BOX.top} y2={BOX.floor} className="work-axis cross-hair" />}
        {bars.map((bar) => <rect key={`${bar.series}:${bar.period}`} x={bar.x} width={bar.width} y={bar.y} height={Math.max(0.5, bar.height - (bar.height > 3 ? 1 : 0))} style={{ fill: series[bar.series].color }} opacity={pale(bar.period)} />)}
        {lines.map(({ series: own, path, dots }) => <g key={own}><path d={path} className="cross-line" style={{ stroke: series[own].color }} />
          {dots.map((dot) => <circle key={dot.period} cx={dot.x} cy={dot.y} r={hover === dot.period ? 5 : 3.5} className="cross-dot" style={{ fill: series[own].color }} opacity={dot.few || periods[dot.period].short ? 0.45 : 1} />)}</g>)}
        <line x1={BOX.left} x2={BOX.right} y1={zero} y2={zero} className="cross-floor" />
        {named.map((period, index) => <text key={period} x={middle(period)} y={BOX.floor + 18} textAnchor="middle" className="work-tick">{axisName(periods[period].name, index)}</text>)}
        {periods.map(({ name, line }, period) => <rect key={line} x={BOX.left + period * step} y={0} width={step} height={BOX.floor} className="work-hit" onMouseEnter={() => setHover(period)} onClick={() => onPick(line, -1)}><title>{name}</title></rect>)}
      </svg>
      <p className="work-readout" role="status">{hover === null ? "Point at a period to read its figures."
        : `${periods[hover].name}: ${series.map(({ name, points }) => `${series.length > 1 ? `${name} ` : ""}${points[hover] ? cellText(figure, points[hover]!, duration) : "–"}`).join(", ")}`}</p>
    </div>
  );
}
