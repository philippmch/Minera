import { useMemo, useState } from "react";
import { besideValue, endShare, type EndBoard } from "../how-they-end";
import { axisName, endBars, endColor } from "../period-chart";
import { shareText } from "../share-words";
import { useFirstTap } from "../first-tap";

const count = (value: number) => value.toLocaleString("en-US");
const BOX = { left: 84, right: 990, top: 12, floor: 210 }, LABELS = 13;

/** One end's share of the cases that are over, with a bar in its colour. */
export function EndShare({ board, id }: { board: EndBoard; id: string }) {
  const place = board.ends.findIndex((end) => end.id === id);
  return <td className="compare-made end-share">{place < 0 ? "–" : <><span>{endShare(board, id)}</span><div style={{ width: `${70 * board.all.cases[place] / Math.max(...board.all.cases)}%`, background: endColor(board.ends, place) }} /></>}</td>;
}

/** Round LM-C123: how the cases ended by when they started, and which of them end how. */
export function EndBoardSections({ board, onPick }: { board: EndBoard; /** Compare the cases of a period, or with a value, with the others (round LM-C124). */ onPick: (by: string, id: string) => void }) {
  const [hover, setHover] = useState<number | null>(null);
  const tap = useFirstTap(hover);
  const { ends, all, periods, values } = board, { bars, marks } = useMemo(() => endBars(board, BOX, LABELS), [board]);
  const step = (BOX.right - BOX.left) / Math.max(1, periods.length), shown = hover === null ? null : periods[hover], early = periods.filter((period) => period.unfinished).length;
  return <>
    {periods.length > 1 && <section className="panel compare-table reveal" aria-label="How they ended, by when they started">
      <div className="panel-head"><h2>How they ended, by when they started</h2><span className="panel-meta">share of the cases that are over</span></div>
      {early > 0 && <p className="filters-hint">Many cases of {early === 1 ? "the period" : "the periods"} drawn paler still run or may yet go on, and those over so soon may end otherwise than the rest will.</p>}
      <div className="compare-legend">{ends.map(({ id, name }, end) => <span key={id}><i style={{ background: endColor(ends, end) }} />{name}</span>)}</div>
      <div className="period-chart">
        <svg className="period-strip" viewBox="0 0 1000 232" role="img" aria-label="How the cases ended, by when they started" onMouseLeave={() => { if (tap.left()) setHover(null); }} onPointerDown={tap.down}>
          <text x={BOX.left - 8} y={BOX.top + 4} textAnchor="end" className="work-tick">100%</text>
          <text x={BOX.left - 8} y={BOX.floor + 4} textAnchor="end" className="work-tick">0%</text>
          {bars.map((bar, index) => <g key={periods[index].id} className={periods[index].unfinished ? "period-unfinished" : undefined} opacity={hover === null || hover === index ? undefined : 0.75}>
            {bar.parts.map(({ end, y, height }) => <rect key={end} x={bar.x} width={bar.width} y={y} height={height} style={{ fill: endColor(ends, end) }} />)}</g>)}
          <line x1={BOX.left} x2={BOX.right} y1={BOX.floor} y2={BOX.floor} className="work-axis" />
          {marks.map((index) => <text key={index} x={bars[index].x + bars[index].width / 2} y={BOX.floor + 18} textAnchor="middle" className="work-tick">{axisName(periods[index].name, index)}</text>)}
          {periods.map((period, index) => <rect key={period.id} x={BOX.left + index * step} y={0} width={step} height={BOX.floor} className="work-hit period-hit" onMouseEnter={() => setHover(index)} onClick={() => { if (tap.acts(index)) onPick("start", period.id); }}><title>{`Compare the cases started in ${period.name} with the other cases`}</title></rect>)}
        </svg>
        <p className="work-readout" role="status">{shown
          ? <>{shown.name}: {count(shown.over)} {shown.over === 1 ? "case is" : "cases are"} over{shown.running ? `, ${count(shown.running)} still running` : ""}{shown.over ? `. ${ends.flatMap(({ name }, end) => shown.cases[end] ? [`${name} ${shareText(shown.cases[end], shown.over)}`] : []).join(", ")}` : ""}.</>
          : <><span className="with-mouse">Point at a bar to read its figures; click it to compare those cases with the others.</span><span className="with-finger">Tap a bar to read its figures; tap it again to compare those cases with the others.</span></>}</p>
      </div>
    </section>}
    {values.length > 0 && <section className="panel compare-table reveal" aria-label="Which cases end how">
      <div className="panel-head"><h2>Which cases end how</h2><span className="panel-meta">share of the cases that are over</span></div>
      <p className="filters-hint">The values whose cases end otherwise than those with another value, beyond what chance would have, the clearest first. {values.some(({ way }) => way) ? "A step is held against the cases that came as far and went on without it. " : ""}Marked: what they end with more or less often. Click one to compare its cases with the others.</p>
      <div className="activity-table-scroll"><table className="activity-table compare-every">
        <thead><tr><th>Cases with</th><th className="num">Over</th>{ends.map(({ id, name }) => <th key={id} className="num compare-time">{name}</th>)}</tr></thead>
        <tbody>{values.map((value) => <tr key={`${value.by} ${value.id}`}><td className="compare-label"><button type="button" className="link-button" title={`Compare the ${value.words} with the other cases`} onClick={() => onPick(value.by, value.id)}>{value.name}</button><small>{value.column}</small></td><td className="num">{count(value.over)}</td>
          {value.cases.map((own, end) => <td key={end} className={value.apart[end] ? value.apart[end] > 0 ? "num compare-more" : "num compare-less" : "num"} title={`${count(own)} of ${count(value.over)} cases; ${shareText(value.others.cases[end], value.others.over)} of ${besideValue(value)}`}>{shareText(own, value.over)}</td>)}</tr>)}
          <tr className="compare-total"><td>All cases</td><td className="num">{count(all.over)}</td>{all.cases.map((own, end) => <td key={end} className="num">{shareText(own, all.over)}</td>)}</tr>
        </tbody></table></div>
    </section>}
  </>;
}
