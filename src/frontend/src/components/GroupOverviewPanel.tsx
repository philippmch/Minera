import { useMemo, useState } from "react";
import { timeWords, type ComparisonText } from "../compare";
import { overviewSentences, reasonWords, rowReasons, type GroupOverview, type OverviewRow } from "../group-overview";
import { OBJECT_TYPE_COLORS } from "../object-type-colors";

const count = (value: number) => value.toLocaleString("en-US");
/** Times with a colour in the bars and a column of their own; rows before "Show all". */
const TIMES = 6, ROWS = 15;
const OTHER_COLOR = "#a8a297";

const Runs = ({ text }: { text: readonly ComparisonText[] }) => <>{text.map((run, index) => typeof run === "string" ? run : <strong key={index}>{run.b}</strong>)}</>;

/** Round LM-C67: every group of a grouping side by side: how long its cases take and what that time is made up of. */
export function GroupOverviewPanel({ overview, label, byStart, duration, working, onPick }: {
  overview: GroupOverview;
  /** What the groups tell apart ("Region"). */
  label: string;
  /** The groups are the periods in which cases started, in order. */
  byStart: boolean;
  duration: (seconds: number) => string;
  working: boolean;
  /** Compare one group with the other cases. */
  onPick: (id: string) => void;
}) {
  const [all, setAll] = useState(false);
  const { rows, times, names } = overview, shown = all ? rows : rows.slice(0, ROWS), told = times.slice(0, TIMES);
  const sentences = useMemo(() => overviewSentences(overview, duration), [overview, duration]);
  const time = (seconds: number) => Number.isNaN(seconds) ? "–" : seconds < 1 ? "0" : duration(seconds);
  const longest = Math.max(1, ...rows.map((row) => row.mean || 0));
  const signed = (seconds: number) => `${seconds > 0 ? "+" : "−"}${duration(Math.abs(seconds))}`;
  const rest = (row: OverviewRow) => { let sum = 0; for (let index = TIMES; index < row.perCase.length; index++) sum += row.perCase[index]; return sum; };
  const words = told.map((item) => { const text = timeWords(item, names); return text.charAt(0).toUpperCase() + text.slice(1); }), others = times.length > TIMES;
  const more = rows.length > ROWS && <button type="button" className="link-button" onClick={() => setAll(!all)}>{all ? `Show the first ${ROWS}` : `Show all ${count(rows.length)}`}</button>;
  return (
    <>
      <section className="panel compare-short reveal" aria-label="Side by side">
        <div className="panel-head"><h2>Side by side</h2><span className="panel-meta">{count(rows.length)} groups by {byStart ? "when they started" : label}</span></div>
        <ul className="compare-sentences">{sentences.map((text, index) => <li key={index}><Runs text={text} /></li>)}</ul>
        {overview.more > 0 && <p className="filters-hint">The {count(rows.length)} with the most cases; {count(overview.more)} more are left out.</p>}
        {overview.overlap && <p className="filters-hint">A case can be in several of the groups.</p>}
        {byStart && <p className="filters-hint">Cases started late in the log may not have finished yet, so they read shorter than they will be.</p>}
        <div className="compare-legend">{told.map((_, index) => <span key={index}><i style={{ background: OBJECT_TYPE_COLORS[index] }} />{words[index]}</span>)}{others && <span><i style={{ background: OTHER_COLOR }} />Everything else</span>}</div>
        <div className="activity-table-scroll"><table className="activity-table compare-every">
          <thead><tr><th>{byStart ? "Started in" : label}</th><th className="num">Cases</th><th className="num">Half finish within</th><th className="num">Average</th><th>What an average case's time is made up of</th></tr></thead>
          <tbody>{shown.map((row) => <tr key={row.id}>
            <td className="compare-label"><button type="button" className="link-button" title={`Compare ${row.name.words} with the other cases`} onClick={() => onPick(row.id)}>{row.name.short}</button></td>
            <td className="num">{count(row.cases)}</td><td className="num">{time(row.median)}</td><td className="num">{time(row.mean)}</td>
            <td className="compare-made"><div style={{ width: `${100 * (row.mean || 0) / longest}%` }}>
              {told.map((_, index) => row.perCase[index] > 0 && <i key={index} title={`${words[index]}: ${time(row.perCase[index])}`} style={{ flexGrow: row.perCase[index], background: OBJECT_TYPE_COLORS[index] }} />)}
              {others && rest(row) > 0 && <i title={`Everything else: ${time(rest(row))}`} style={{ flexGrow: rest(row), background: OTHER_COLOR }} />}
            </div></td></tr>)}
            <tr className="compare-total"><td>All cases</td><td className="num">{count(overview.all.cases)}</td><td className="num">{time(overview.all.median)}</td><td className="num">{time(overview.all.mean)}</td><td /></tr>
          </tbody></table></div>
        {more}
      </section>
      {told.length > 0 && <section className="panel compare-table reveal" aria-label="Where the time goes">
        <div className="panel-head"><h2>Where the time goes</h2><span className="panel-meta">time of an average case</span></div>
        <p className="filters-hint">The {told.length === 1 ? "time" : `${told.length} times`} the groups differ most at{working ? ", in working hours" : ""}. Marked: more or less than the other cases by more than chance would have it, and by how much.</p>
        <div className="activity-table-scroll"><table className="activity-table compare-every">
          <thead><tr><th>{byStart ? "Started in" : label}</th>{words.map((text, index) => <th key={index} className="num compare-time">{text}</th>)}{others && <th className="num">Everything else</th>}</tr></thead>
          <tbody>{shown.map((row) => <tr key={row.id} title={rowReasons(row).map((index) => reasonWords(overview, row, index, duration)).join(", ") || undefined}>
            <td className="compare-label">{row.name.short}</td>
            {told.map((_, index) => { const marked = row.notable[index] && Math.abs(row.gaps[index]) >= Math.max(60, 0.02 * overview.all.mean); return <td key={index} className={marked ? row.gaps[index] > 0 ? "num compare-more" : "num compare-less" : "num"}>{time(row.perCase[index])}{marked && <small>{signed(row.gaps[index])}</small>}</td>; })}
            {others && <td className="num">{time(rest(row))}</td>}</tr>)}
          </tbody></table></div>
        {more}
      </section>}
    </>
  );
}
