import { useMemo, useState, type ReactNode } from "react";
import { HELD_BESIDE, timeWords, type ComparisonText } from "../compare";
import { smallShare } from "../broken-rules";
import { ruleKey, ruleWords } from "../case-rules";
import { amountShare, amountText } from "../case-amounts";
import { targetHead } from "../case-target";
import { doingHead } from "../group-doings";
import { heldCells, overviewSentences, reasonWords, rowReasons, type GroupOverview, type OverviewRow } from "../group-overview";
import { hardlyAny, leastGapBeside } from "../least-gap";
import { CHART_TIMES as TIMES, otherTimes, OTHER_TIMES_COLOR as OTHER_COLOR, timeColor } from "../period-chart";
import { dayWords } from "../case-groups";
import type { FarCounts } from "../how-far";
import { shareCell } from "../report";
import { shareChangeSentence, type ShareChange } from "../share-changes";
import { EndBoardSections, EndShare } from "./EndBoardSections";
import { PeriodChart } from "./PeriodChart";
import { withUnits } from "../unit-words";

const count = (value: number) => value.toLocaleString("en-US");
/** Rows before "Show all". */
const ROWS = 15;

const Runs = ({ text }: { text: readonly ComparisonText[] }) => <>{text.map((run, index) => typeof run === "string" ? withUnits(run) : <strong key={index}>{withUnits(run.b)}</strong>)}</>;

/** The share of a group's cases that come to each step, and of those the ones that go no further. */
const FarCells = ({ far }: { far: FarCounts & Partial<Pick<NonNullable<OverviewRow["far"]>, "apart" | "others">> }) => <>{far.came.map((came, at) => {
  const { others } = far, more = others && far.left[at] / far.past[at] > others.left[at] / others.past[at];
  return <td key={at} className={far.apart?.left[at] ? more ? "num compare-more" : "num compare-less" : "num"} title={`${count(came)} of ${count(far.of[at])} cases come to it; ${count(far.left[at])} go no further`}>{far.of[at] ? shareCell(came, far.of[at]) : "–"}{far.left[at] > 0 && <small>{far.apart?.left[at] ? <b>{shareCell(far.left[at], far.past[at])} leave off</b> : <>{shareCell(far.left[at], far.past[at])} leave off</>}</small>}</td>; })}</>;

/** Round LM-C67: every group of a grouping side by side: how long its cases take and what that time is made up of. */
export function GroupOverviewPanel({ overview, label, byStart, byEnd = false, changes, duration, working, actions, ticked, onPick, onPickOf, onPart }: {
  overview: GroupOverview;
  /** What the groups tell apart ("Region"). */
  label: string;
  /** The groups are the periods in which cases started, in order. */
  byStart: boolean;
  /** Round LM-C122: they are the steps the cases end with. */
  byEnd?: boolean;
  /** Round LM-C103: of periods, the steps cases go through more or less often since one of them. */
  changes?: readonly ShareChange[] | null;
  duration: (seconds: number) => string;
  working: boolean;
  /** Round QY: what can be done about the sentences. */
  actions?: ReactNode;
  /** Round SM: the groups ticked, and what can be done with them together. */
  ticked?: { ids: ReadonlySet<string>; onTick: (id: string) => void; bar: ReactNode };
  /** Compare one group with the other cases. */
  onPick: (id: string) => void;
  /** Round LM-C124: compare a group of another grouping (by its id) with the other cases. */
  onPickOf: (by: string, id: string) => void;
  /** Round LM-C68: compare the cases started from a day on with those before it. */
  onPart: (day: string) => void;
}) {
  const [all, setAll] = useState(false);
  const { rows, times, names, board } = overview, last = overview.smaller ? 1 : 0, listedRows = rows.length - last, shown = all ? rows : [...rows.slice(0, Math.min(ROWS, listedRows)), ...(last ? rows.slice(-1) : [])], told = times.slice(0, TIMES);
  const sentences = useMemo(() => [...overviewSentences(overview, duration), ...(changes ?? []).map((item) => shareChangeSentence(item, names))], [overview, duration, changes, names]);
  const time = (seconds: number) => Number.isNaN(seconds) ? "–" : hardlyAny(seconds, overview.all.mean) ? "0" : duration(seconds);
  const longest = Math.max(0, ...rows.map((row) => row.mean || 0)) || 1;
  const signed = (seconds: number) => `${seconds > 0 ? "+" : "−"}${duration(Math.abs(seconds))}`;
  const { targets, change } = overview, kept = (row: Pick<OverviewRow, "targets">) => row.targets.map(({ met, missed }, place) => <td key={targets[place].id} className="num">{met + missed ? shareCell(met, met + missed) : "–"}</td>);
  const worth = ({ amount: own }: Pick<OverviewRow, "amount">) => overview.amount && <td className="num" title={own?.cases ? `${amountShare(own.total, overview.all.amount!.total) === null ? "" : `${shareCell(own.total, overview.all.amount!.total)} of all; `}typically ${amountText(own.median)} a case` : undefined}>{own?.cases ? amountText(own.total) : "–"}</td>;
  const halfway = rows.filter((row) => row.halfway).length, early = rows.filter((row) => row.early).length - halfway, unfinished = rows.filter((row) => row.unfinished).length - early - halfway, recent = rows.some((row) => row.recent);
  const words = told.map((item) => { const text = timeWords(item, names); return text.charAt(0).toUpperCase() + text.slice(1); }), others = times.length > TIMES;
  const more = listedRows > ROWS && <button type="button" className="link-button" onClick={() => setAll(!all)}>{all ? `Show the first ${ROWS}` : `Show all ${count(listedRows)}`}</button>;
  return (
    <>
      <section className="panel compare-short reveal" aria-label="Side by side">
        <div className="panel-head"><h2>Side by side</h2><span className="panel-meta">{count(listedRows + (overview.smaller ?? 0))} groups by {byStart ? "when they started" : byEnd ? "how they end" : label}</span></div>
        <ul className="compare-sentences">{sentences.map((text, index) => <li key={index}><Runs text={text} /></li>)}</ul>
        {actions}
        {overview.smaller && <p className="filters-hint">The {count(listedRows)} with the most cases, and the other {count(overview.smaller)} together in the last row.</p>}
        {overview.more > 0 && <p className="filters-hint">The {count(rows.length)} with the most cases; {count(overview.more)} more are left out.</p>}
        {overview.far?.ended && <p className="filters-hint">How long they take is of the cases that get to the end: one that leaves off early was not quick.</p>}
        {overview.beside && <p className="filters-hint">{overview.beside}</p>}
        {overview.overlap && <p className="filters-hint">A case can be in several of the groups.</p>}
        {change && <button type="button" className="btn-ghost compare-part" onClick={() => onPart(change.from)}>Compare the cases from {dayWords(change.from)} on with those before</button>}
        {unfinished > 0 && <p className="filters-hint">{unfinished === 1 ? `One ${byStart ? "period" : "log"} holds` : `${count(unfinished)} ${byStart ? "periods" : "logs"} hold`} many cases {recent ? "that still run, or may yet go on from where cases can end," : "still running"} when {byStart ? "the log ends" : "it ends"}. {unfinished === 1 ? "It is" : "They are"} drawn paler, as {unfinished === 1 ? "its" : "their"} cases read shorter than they will be, and left out of what is said above.</p>}
        {early > 0 && <p className="filters-hint">{early === 1 ? "One period lies" : `${count(early)} periods lie`} before the log’s own time: of the cases started then it holds only those that were still open, so mostly the slow ones. {early === 1 ? "It is" : "They are"} drawn paler too, and left out of what is said above.</p>}
        {halfway > 0 && <p className="filters-hint">Many cases of {halfway === 1 ? "one period" : `${count(halfway)} periods`} had begun before the log does: it lacks their first steps, so they read shorter than they were. {halfway === 1 ? "It is" : "They are"} drawn paler too, and left out of what is said above.</p>}
        {targets.length > 0 && overview.all.running > 0 && <p className="filters-hint">Cases still running within the target are not counted for or against it.</p>}
        {board ? null : <div className="compare-legend">{told.map((_, index) => <span key={index}><i style={{ background: timeColor(index) }} />{words[index]}</span>)}{others && <span><i style={{ background: OTHER_COLOR }} />Everything else</span>}</div>}
        {byStart && rows.length > 1 && <PeriodChart overview={overview} duration={duration} onPick={onPick} />}
        {ticked && (ticked.bar || <p className="filters-hint compare-tick-hint">Click one to compare it with the other cases, or tick several to take them together.</p>)}
        <div className="activity-table-scroll"><table className="activity-table compare-every">
          <thead><tr><th>{byStart ? "Started" : byEnd ? "Ends with" : label}</th><th className="num">Cases</th>{overview.beside && <th className="num compare-time">{HELD_BESIDE}</th>}<th className="num">Half finish within</th><th className="num">Average</th>{targets.map((target) => <th key={target.id} className={target.span || target.by ? "num compare-time" : "num"}>{targetHead(target)}</th>)}{overview.amount && <th className="num">{overview.amount}, total</th>}<th>{board ? "Share of the cases that are over" : "What an average case's time is made up of"}</th></tr></thead>
          <tbody>{shown.map((row) => <tr key={row.id} className={overview.smaller && row === rows.at(-1) ? "compare-rest" : undefined}>
            <td className="compare-label">{ticked && <input type="checkbox" className="compare-tick" checked={ticked.ids.has(row.id)} aria-label={`Take “${row.name.short}” together with others`} onChange={() => ticked.onTick(row.id)} />}<button type="button" className="link-button" title={`Compare ${row.name.words} with the other cases`} onClick={() => onPick(row.id)}>{row.name.short}</button>{row.unfinished && <small>{row.halfway ? "under way before" : row.early ? "only those still open" : row.recent ? "too recent to tell" : `${shareCell(row.running, row.cases)} still running`}</small>}</td>
            {heldCells(row).map((cases, place) => <td key={place} className="num">{count(cases)}</td>)}<td className="num">{time(row.median)}</td><td className="num">{time(row.mean)}</td>{kept(row)}{worth(row)}
            {board ? <EndShare board={board} id={row.id} /> : <td className="compare-made"><div className={row.unfinished ? "period-unfinished" : undefined} style={{ width: `${100 * (row.mean || 0) / longest}%` }}>
              {told.map((_, index) => row.perCase[index] > 0 && <i key={index} title={`${words[index]}: ${time(row.perCase[index])}`} style={{ flexGrow: row.perCase[index], background: timeColor(index) }} />)}
              {others && otherTimes(row) > 0 && <i title={`Everything else: ${time(otherTimes(row))}`} style={{ flexGrow: otherTimes(row), background: OTHER_COLOR }} />}
            </div></td>}</tr>)}
            <tr className="compare-total"><td>All cases</td>{heldCells(overview.all).map((cases, place) => <td key={place} className="num">{count(cases)}</td>)}<td className="num">{time(overview.all.median)}</td><td className="num">{time(overview.all.mean)}</td>{kept(overview.all)}{worth(overview.all)}<td /></tr>
          </tbody></table></div>
        {more}
      </section>
      {board && <EndBoardSections board={board} onPick={onPickOf} />}
      {overview.rules.length > 0 && <section className="panel compare-table reveal" aria-label="How they keep the rules">
        <div className="panel-head"><h2>How they keep the rules</h2><span className="panel-meta">share of the cases that break each</span></div>
        <p className="filters-hint">Of the cases each rule is for. Marked: more or less often than the other cases, beyond what chance would have.</p>
        <div className="activity-table-scroll"><table className="activity-table compare-every">
          <thead><tr><th>{byStart ? "Started" : byEnd ? "Ends with" : label}</th>{overview.rules.map((rule) => <th key={ruleKey(rule)} className="num compare-time">{ruleWords(rule)}</th>)}</tr></thead>
          <tbody>{shown.map((row) => <tr key={row.id}><td className="compare-label">{row.name.short}</td>{row.rules.map(({ met, missed, apart }, place) => {
            const others = overview.all.rules[place], more = missed / (met + missed) > (others.missed - missed) / (others.met + others.missed - met - missed);
            return <td key={place} className={apart ? more ? "num compare-more" : "num compare-less" : "num"} title={`${count(missed)} of ${count(met + missed)} cases`}>{met + missed ? smallShare(missed, met + missed) : "–"}</td>; })}</tr>)}
            <tr className="compare-total"><td>All cases</td>{overview.all.rules.map(({ met, missed }, place) => <td key={place} className="num" title={`${count(missed)} of ${count(met + missed)} cases`}>{smallShare(missed, met + missed)}</td>)}</tr>
          </tbody></table></div>
        {more}
      </section>}
      {/* Round LM-C165: how far the cases of each group get. */}
      {overview.far && <section className="panel compare-table compare-far-every reveal" aria-label="How far they get">
        <div className="panel-head"><h2>How far they get</h2><span className="panel-meta">share of the cases that come to each step</span></div>
        <p className="filters-hint">In small, the share of those that come to a step and leave off there. Marked: more or less often than the other cases, beyond what chance would have.</p>
        <div className="activity-table-scroll"><table className="activity-table compare-every">
          <thead><tr><th>{byStart ? "Started" : label}</th>{overview.far.steps.map((step) => <th key={step} className="num compare-time">{names[step]}</th>)}</tr></thead>
          <tbody>{shown.map((row) => row.far && <tr key={row.id} className={row.unfinished ? "period-unfinished" : undefined}><td className="compare-label">{row.name.short}</td><FarCells far={row.far} /></tr>)}
            <tr className="compare-total"><td>All cases</td><FarCells far={overview.far.all} /></tr>
          </tbody></table></div>
        {more}
      </section>}
      {/* Round SL: that one group's invoices are blocked five times as often was only seen by comparing it alone. */}
      {overview.doings && (({ doings, all: every, rows: counts }) => <section className="panel compare-table reveal" aria-label="What they do differently">
        <div className="panel-head"><h2>What they do differently</h2><span className="panel-meta">share of the cases{overview.all.running > 0 ? " that are over" : ""}</span></div>
        <p className="filters-hint">The steps the groups go through most differently. Marked: more or less often than the other cases, beyond what chance would have.</p>
        <div className="activity-table-scroll"><table className="activity-table compare-every">
          <thead><tr><th>{byStart ? "Started" : label}</th>{doings.map((doing) => <th key={`${doing.step}:${doing.again}`} className="num compare-time">{doingHead(doing, names)}</th>)}</tr></thead>
          <tbody>{shown.map((row) => { const own = counts.get(row.id); return own && <tr key={row.id} className={row.unfinished ? "period-unfinished" : undefined}><td className="compare-label">{row.name.short}</td>{own.cases.map((cases, place) => {
            const more = cases / own.over > (every.cases[place] - cases) / (every.over - own.over);
            return <td key={place} className={own.apart[place] ? more ? "num compare-more" : "num compare-less" : "num"} title={`${count(cases)} of ${count(own.over)} cases`}>{own.over ? shareCell(cases, own.over) : "–"}</td>; })}</tr>; })}
            <tr className="compare-total"><td>All cases</td>{every.cases.map((cases, place) => <td key={place} className="num" title={`${count(cases)} of ${count(every.over)} cases`}>{shareCell(cases, every.over)}</td>)}</tr>
          </tbody></table></div>
        {more}
      </section>)(overview.doings)}
      {/* Round LM-C122: what comes of the cases of each group, or of each month's. */}
      {overview.ends.length > 0 && <section className="panel compare-table reveal" aria-label="How they end">
        <div className="panel-head"><h2>How they end</h2><span className="panel-meta">share of the cases that are over</span></div>
        <p className="filters-hint">By the step the cases end with{overview.all.running > 0 ? `; the ${count(overview.all.running)} that probably still run are not counted` : ""}. Marked: more or less often than the other cases, beyond what chance would have.</p>
        <div className="activity-table-scroll"><table className="activity-table compare-every">
          <thead><tr><th>{byStart ? "Started" : byEnd ? "Ends with" : label}</th>{overview.ends.map((step) => <th key={step} className="num compare-time">{names[step]}</th>)}<th className="num compare-time">Still running</th></tr></thead>
          <tbody>{shown.map((row) => <tr key={row.id} className={row.unfinished ? "period-unfinished" : undefined}><td className="compare-label">{row.name.short}</td>{row.ends.cases.map((own, place) => {
            const { cases, over } = overview.all.ends, more = own / row.ends.over > (cases[place] - own) / (over - row.ends.over);
            return <td key={place} className={row.ends.apart[place] ? more ? "num compare-more" : "num compare-less" : "num"} title={`${count(own)} of ${count(row.ends.over)} cases`}>{row.ends.over ? shareCell(own, row.ends.over) : "–"}</td>; })}<td className="num">{row.running ? shareCell(row.running, row.cases) : "–"}</td></tr>)}
            <tr className="compare-total"><td>All cases</td>{overview.all.ends.cases.map((own, place) => <td key={place} className="num" title={`${count(own)} of ${count(overview.all.ends.over)} cases`}>{shareCell(own, overview.all.ends.over)}</td>)}<td className="num">{overview.all.running ? shareCell(overview.all.running, overview.all.cases) : "–"}</td></tr>
          </tbody></table></div>
        {more}
      </section>}
      {!board && told.length > 0 && <section className="panel compare-table reveal" aria-label="Where the time goes">
        <div className="panel-head"><h2>Where the time goes</h2><span className="panel-meta">time of an average case{overview.far?.ended ? " that gets to the end" : ""}</span></div>
        <p className="filters-hint">The {told.length === 1 ? "time" : `${told.length} times`} the groups differ most at{working ? ", in working hours" : ""}. Marked: more or less than the other cases by more than chance would have it, and by how much.</p>
        <div className="activity-table-scroll"><table className="activity-table compare-every">
          <thead><tr><th>{byStart ? "Started" : byEnd ? "Ends with" : label}</th>{words.map((text, index) => <th key={index} className="num compare-time">{text}</th>)}{others && <th className="num">Everything else</th>}</tr></thead>
          <tbody>{shown.map((row) => <tr key={row.id} title={rowReasons(overview, row).map((index) => reasonWords(overview, row, index, duration)).join(", ") || undefined}>
            <td className="compare-label">{row.name.short}</td>
            {told.map((_, index) => { const marked = row.notable[index] && Math.abs(row.gaps[index]) >= Math.max(leastGapBeside(overview.all.mean), 0.02 * overview.all.mean); return <td key={index} className={marked ? row.gaps[index] > 0 ? "num compare-more" : "num compare-less" : "num"}>{time(row.perCase[index])}{marked && <small>{signed(row.gaps[index])}</small>}</td>; })}
            {others && <td className="num">{time(otherTimes(row))}</td>}</tr>)}
          </tbody></table></div>
        {more}
      </section>}
    </>
  );
}
