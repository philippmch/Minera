import { useState } from "react";
import { barPlaces, barTicks, type CrossBars as Bars } from "../cross-bars";
import { cellText, tickText } from "../cross-table";
import { cutName, oneLine } from "../display-label";
import { onPhone } from "./on-phone";
import { useFirstTap } from "../first-tap";

const STEP = 24, GAP = 26;

/** Round LM-C231: a table of one's own whose rows are no periods: a bar (or the dots of its columns) a row, a field a figure. */
export function CrossBars({ chart, title, duration, onPick }: { chart: Bars; title: string; duration: (seconds: number) => string; /** A row and a column of the table; none where there is nothing to open. */ onPick?: (row: number, column: number) => void }) {
  const [hover, setHover] = useState<number | null>(null), [phone] = useState(onPhone), tap = useFirstTap(hover);
  const { rows, fields, series, left } = chart, several = fields.length > 1, slim = phone && fields.length < 3, WIDTH = slim ? 360 : 1000, NAMES = slim ? 120 : 210, head = several ? 24 : 6, floor = head + rows.length * STEP, wide = (WIDTH - NAMES - GAP * (fields.length - 1)) / fields.length;
  const readout = hover === null ? null : `${rows[hover].name}: ${fields.flatMap(({ figure, marks, words }) => { const own = marks.filter(({ row }) => row === hover); return series.length ? own.map(({ column, color, cell }) => `${series.find((item) => item.color === color && (column >= 0 || item.name.startsWith("The other")))?.name ?? ""} ${cellText(figure, cell, duration)}`) : [`${several ? `${figure.label} ` : ""}${words[hover] ?? "–"}`]; }).join(", ")}`;
  return (
    <div className="period-chart cross-bars">
      {series.length > 0 && <div className="compare-legend">{series.map((item) => <span key={item.name}><i style={{ background: item.color }} />{item.name}</span>)}</div>}
      <svg className={`period-strip${slim ? " period-phone" : ""}`} viewBox={`0 0 ${WIDTH} ${floor + (several || !barTicks(fields[0]).length ? 6 : 22)}`} role="img" aria-label={title} onMouseLeave={() => { if (tap.left()) setHover(null); }} onPointerDown={tap.down}>
        {rows.map(({ name, line }, row) => <text key={line} x={NAMES - 10} y={head + row * STEP + STEP / 2 + 4} textAnchor="end" className="cross-name">{cutName(oneLine(name), slim ? 17 : 32)}</text>)}
        {fields.map((field, at) => {
          const from = NAMES + at * (wide + GAP), place = barPlaces(field, from, from + wide, 8), zero = place(0), ticks = barTicks(field);
          return <g key={at}>
            {several && <text x={from} y={12} className="cross-name cross-field">{cutName(oneLine(field.figure.label), Math.floor(wide / 6.4))}</text>}
            {!several && ticks.map((value) => <g key={value}><line x1={place(value)} x2={place(value)} y1={head} y2={floor} className="work-axis" /><text x={place(value)} y={floor + 16} textAnchor="middle" className="work-tick">{tickText(field.figure, value, duration)}</text></g>)}
            {field.marks.map((mark) => { const y = head + mark.row * STEP, opacity = mark.few ? 0.4 : hover === null || hover === mark.row ? 1 : 0.7;
              return field.dots ? <circle key={`${mark.row}:${mark.column}`} cx={place(mark.to)} cy={y + STEP / 2} r={hover === mark.row ? 6 : 5} className="cross-dot" style={{ fill: mark.color }} opacity={opacity} />
                : <rect key={`${mark.row}:${mark.column}`} x={Math.min(place(mark.from), place(mark.to))} y={y + 4} width={Math.max(1, Math.abs(place(mark.to) - place(mark.from)) - (series.length ? 1 : 0))} height={STEP - 8} style={{ fill: mark.color }} opacity={opacity} />; })}
            {field.words.map((words, row) => words && <text key={row} x={place(Math.max(0, ...field.marks.filter((mark) => mark.row === row).map(({ to }) => to))) + 6} y={head + row * STEP + STEP / 2 + 4} className="work-tick">{words}</text>)}
            <line x1={zero} x2={zero} y1={head} y2={floor} className="cross-floor" />
          </g>;
        })}
        {rows.map(({ name, line }, row) => <rect key={line} x={0} y={head + row * STEP} width={WIDTH} height={STEP} className="work-hit" onMouseEnter={() => setHover(row)} onClick={() => { if (tap.acts(row)) onPick?.(line, -1); }}><title>{name}</title></rect>)}
      </svg>
      <p className="work-readout" role="status">{readout ?? (left ? `The ${rows.length} rows with the most; the ${left === 1 ? "other is" : `other ${left.toLocaleString("en-US")} are`} in the table.` : <><span className="with-mouse">Point at a row to read its figures.</span><span className="with-finger">Tap a row to read its figures{onPick ? ", again to open its cases" : ""}.</span></>)}</p>
    </div>
  );
}
