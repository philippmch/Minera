import { useMemo, useState } from "react";
import { OTHERS, type CaseGroup, type CompareChoice, type Grouping } from "../case-groups";
import { comparisonSentences, comparisonTables, timeWords, type Comparison, type ComparisonText, type GroupName, type Pair } from "../compare";
import { setCompareChoice, useCompareChoice } from "../compare-choice";
import { exportBaseName } from "../log-csv";
import { loadedTraces, useTraces } from "../mine-traces";
import { pathWords, shareCell, shareText } from "../report";
import type { MineraExport } from "../types";
import { useWorkingHours } from "../working-hours";
import { TableExport } from "./TableExport";
import { TraceLoadNote } from "./TraceLoadNote";
import { useComparison } from "./useComparison";
import { WorkingHoursControl } from "./WorkingHoursControl";

const count = (value: number) => value.toLocaleString("en-US");
const counted = (value: number) => `${count(value)} case${value === 1 ? "" : "s"}`;
/** Rows of a table before "Show all". */
const SHOWN = 8;

const Sentence = ({ text }: { text: readonly ComparisonText[] }) => <li>{text.map((run, index) => typeof run === "string" ? run : <strong key={index}>{run.b}</strong>)}</li>;

function Options({ groups, leaveOut }: { groups: readonly CaseGroup[]; leaveOut?: string }) {
  return <>{groups.filter((group) => group.id !== leaveOut).map((group) => <option key={group.id} value={group.id}>{group.name.short}{group.cases !== undefined ? ` (${counted(group.cases)})` : ""}</option>)}</>;
}

/** Round LM-C66: two groups of cases side by side: how long they take, where the difference comes from, what each does. */
export function CompareView({ data, filtered, wholeId, busy = false, onFilterCases, onShowReport }: {
  data: MineraExport;
  /** The cases shown are a filtered part of the log. */
  filtered: boolean;
  wholeId?: string;
  busy?: boolean;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void;
  onShowReport?: () => void;
}) {
  const load = useTraces(data), traces = loadedTraces(load), ready = load.status === "ready";
  const choice = useCompareChoice(), [working, setWorking] = useWorkingHours();
  const state = useComparison({ data, traces, ready, filtered, wholeId, choice });
  const { groupings, picked, result, byFilter, canFilter, duration } = state;
  if (!ready) return <TraceLoadNote load={load} cases={data.trace_count} />;
  const choose = (next: Partial<CompareChoice>) => setCompareChoice({ ...choice, ...next });
  const pickBy = (by: string) => setCompareChoice({ by, a: null, b: OTHERS, since: choice.since });
  const now: CompareChoice = { by: byFilter ? "filter" : picked?.grouping.id ?? null, a: picked?.a.id ?? null, b: picked?.b?.id ?? OTHERS, since: choice.since };
  const own = groupings?.filter((item) => !item.column) ?? [], columns = groupings?.filter((item) => item.column) ?? [];
  const since = picked?.grouping.id === "start" && (picked.a.id === "since" || picked.a.id === "before") ? picked.a.name.words : null;
  const optionOf = (item: Grouping) => <option key={item.id} value={item.id}>{item.label}</option>;
  return (
    <>
      <section className="panel compare-controls reveal" aria-label="What to compare">
        <div className="compare-pick">
          <label className="filters-field"><span className="filters-label">Tell the cases apart by</span>
            <select value={now.by ?? ""} disabled={!groupings && !canFilter} onChange={(event) => pickBy(event.target.value)}>
              {now.by === null && <option value="">…</option>}
              {canFilter && <option value="filter">The filters (cases shown and left out)</option>}
              {own.map(optionOf)}
              {columns.length > 0 && <optgroup label="Columns of the log">{columns.map(optionOf)}</optgroup>}
            </select></label>
          {picked && <>
            <label className="filters-field"><span className="filters-label">Compare</span>
              <select value={picked.a.id} onChange={(event) => choose({ ...now, a: event.target.value, b: event.target.value === now.b ? OTHERS : now.b })}><Options groups={picked.grouping.groups} /></select></label>
            <label className="filters-field"><span className="filters-label">With</span>
              <select value={picked.b?.id ?? OTHERS} onChange={(event) => choose({ ...now, b: event.target.value })}>
                <option value={OTHERS}>All other cases ({count(traces.length - (picked.a.cases ?? 0))})</option><Options groups={picked.grouping.groups} leaveOut={picked.a.id} /></select></label>
            {since !== null && <label className="filters-field"><span className="filters-label">Day that parts them</span>
              <input type="date" value={choice.since ?? sinceDay(picked)} onChange={(event) => { if (event.target.value) choose({ ...now, since: event.target.value }); }} /></label>}
          </>}
        </div>
        {filtered && !canFilter && <p className="filters-hint">The filters leave out no whole case, or the log was opened with them already set. To compare the cases shown with those left out, clear the filters and set them again.</p>}
        {filtered && !byFilter && picked && <p className="filters-hint">Among the {counted(traces.length)} the filters keep.</p>}
        <WorkingHoursControl working={working} setWorking={setWorking} schedule={state.schedule} clock={state.clock} />
        {result && <div className="query-actions">
          {!byFilter && onFilterCases && <button type="button" className="btn-ghost" disabled={busy} title={`Filter the log to ${result.names[0].words}, on every view`}
            onClick={() => onFilterCases(result.ids(), true, result.names[0].words.replace(/^the (?=(?:slowest|fastest))/, ""))}>Keep only {result.names[0].words.startsWith("the ") ? result.names[0].short.toLowerCase() : `“${result.names[0].short}”`}</button>}
          {onShowReport && <button type="button" className="btn-ghost" title="The report holds this comparison as a section, to print or open in Word" onClick={() => { setCompareChoice(now); onShowReport(); }}>Show in the report</button>}
          <TableExport copy={false} label="the comparison" file={`${exportBaseName(data.dataset, false)} - comparison`} tables={() => comparisonTables(result.compared, result.names, state.schedule !== null)} />
        </div>}
      </section>
      {result ? <Findings compared={result.compared} names={result.names} both={result.both} given={result.given} byDuration={result.byDuration} byStart={picked?.grouping.id === "start"} duration={duration} working={state.schedule !== null} />
        : state.pending ? <p className="empty-note" role="status">Comparing the cases…</p>
        : <p className="empty-note" role="status">{picked ? "One of the two groups has no case of its own. Pick another." : "There is nothing in this log to tell its cases apart by."}</p>}
    </>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** The day in "cases started from 1 Mar 2025 on", as a date field's value. */
function sinceDay(picked: { a: CaseGroup }): string {
  const match = /(\d+) (\w{3}) (\d{4})/.exec(picked.a.name.words);
  return match ? `${match[3]}-${String(MONTHS.indexOf(match[2]) + 1).padStart(2, "0")}-${match[1].padStart(2, "0")}` : "";
}

function Findings({ compared, names, both, given, byDuration, byStart, duration, working }: {
  compared: Comparison; names: Pair<GroupName>; both: number; given: number | null; byDuration: boolean; byStart: boolean; duration: (seconds: number) => string; working: boolean;
}) {
  const [a, b] = compared.groups, steps = compared.names;
  const sentences = useMemo(() => comparisonSentences(compared, names, { duration, share: shareText, given, byDuration }), [compared, names, duration, given, byDuration]);
  const time = (seconds: number) => Number.isNaN(seconds) ? "–" : duration(seconds), spent = (seconds: number) => seconds < 1 ? "0" : duration(seconds);
  const timed = a.timed > 0 && b.timed > 0 && (a.max > 0 || b.max > 0);
  const figures: [string, string, string][] = [
    ["Cases", count(a.cases), count(b.cases)],
    ...(timed ? [["Half finish within", time(a.median), time(b.median)], ["Nine in ten finish within", time(a.p90), time(b.p90)], ["Average duration", time(a.mean), time(b.mean)]] as [string, string, string][] : []),
    ["Steps per case", oneDecimal(a.steps), oneDecimal(b.steps)],
    ["Do a step more than once", shareCell(a.repeating, a.cases), shareCell(b.repeating, b.cases)],
    ["Different paths", count(a.paths), count(b.paths)],
  ];
  const widest = Math.max(1, ...compared.times.map((item) => Math.abs(item.perCase[0] - item.perCase[1])));
  const heads = <><th className="num compare-a">{names[0].short}</th><th className="num">{names[1].short}</th></>;
  return (
    <>
      <section className="panel compare-short reveal" aria-label="In short">
        <div className="panel-head"><h2>In short</h2><span className="panel-meta">{count(a.cases)} against {count(b.cases)} cases</span></div>
        <ul className="compare-sentences">{sentences.map((text, index) => <Sentence key={index} text={text} />)}</ul>
        {both > 0 && <p className="filters-hint">{counted(both)} belong to both; they count as {names[0].words}.</p>}
        {byStart && <p className="filters-hint">Cases started late in the log may not have finished yet, so they read shorter than they will be.</p>}
        <p className="filters-hint">Differences go together with what the cases are told apart by; they need not be caused by it.</p>
        <div className="activity-table-scroll"><table className="activity-table compare-figures"><thead><tr><th aria-label="Figure" />{heads}</tr></thead>
          <tbody>{figures.map(([label, one, two]) => <tr key={label}><td>{label}</td><td className="num compare-a">{one}</td><td className="num">{two}</td></tr>)}</tbody></table></div>
      </section>
      {timed && compared.times.length > 0 && <More title="Where the difference comes from" meta="time of an average case" rows={compared.times}
        intro={`What an average case spends ${compared.started ? "waiting between steps and working on them" : "between each two steps"}${working ? ", in working hours" : ""}, the largest difference first; the differences add up to that of the average durations.`}
        head={<tr><th>Time</th>{heads}<th className="num">Difference</th><th aria-label="Difference as a bar" /><th className="num" title={`Each time, typically: ${names[0].short}`}>Typical, {names[0].short}</th><th className="num" title={`Each time, typically: ${names[1].short}`}>Typical, {names[1].short}</th></tr>}
        row={(item) => {
          const gap = item.perCase[0] - item.perCase[1];
          return <tr key={`${item.from}:${item.to}`} className={item.notable ? undefined : "compare-chance"} title={item.notable ? undefined : "No more than chance would have it"}>
            <td className="compare-label">{upper(timeWords(item, steps))}</td><td className="num compare-a">{spent(item.perCase[0])}</td><td className="num">{spent(item.perCase[1])}</td>
            <td className="num">{Math.abs(gap) < 1 ? "0" : `${gap > 0 ? "+" : "−"}${duration(Math.abs(gap))}`}</td>
            <td className="compare-gap"><i className={gap > 0 ? "more" : "less"} style={{ width: `${50 * Math.abs(gap) / widest}%` }} /></td>
            <td className="num">{time(item.median[0])}</td><td className="num">{time(item.median[1])}</td></tr>;
        }} />}
      <More title="What each does" meta="share of the cases with the step" rows={compared.steps.filter((item) => item.step !== given)}
        intro="The steps the two take most differently first."
        head={<tr><th>Step</th>{heads}<th aria-label="Shares as bars" /><th className="num">More than once, {names[0].short}</th><th className="num">More than once, {names[1].short}</th></tr>}
        row={(item) => <tr key={item.step} className={item.notable || item.notableAgain ? undefined : "compare-chance"} title={item.notable || item.notableAgain ? undefined : "No more apart than chance would have them"}>
          <td className="compare-label">{steps[item.step]}</td><td className="num compare-a">{shareCell(item.cases[0], a.cases)}</td><td className="num">{shareCell(item.cases[1], b.cases)}</td>
          <td className="compare-shares"><i style={{ width: `${100 * item.cases[0] / a.cases}%` }} /><i style={{ width: `${100 * item.cases[1] / b.cases}%` }} /></td>
          <td className="num">{shareCell(item.again[0], a.cases)}</td><td className="num">{shareCell(item.again[1], b.cases)}</td></tr>} />
      {compared.paths.length > 0 && <More title="Common paths" meta="share of the cases taking the whole path" rows={compared.paths}
        head={<tr><th>Path</th>{heads}<th aria-label="Shares as bars" /></tr>}
        row={(item) => <tr key={item.steps.join(",")}><td className="compare-label">{pathWords(item.steps.map((step) => steps[step]))}</td><td className="num compare-a">{shareCell(item.cases[0], a.cases)}</td><td className="num">{shareCell(item.cases[1], b.cases)}</td>
          <td className="compare-shares"><i style={{ width: `${100 * item.cases[0] / a.cases}%` }} /><i style={{ width: `${100 * item.cases[1] / b.cases}%` }} /></td></tr>} />}
    </>
  );
}

const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const oneDecimal = (value: number) => (Math.round(value * 10) / 10).toLocaleString("en-US");

/** A table of the first rows, with the rest on demand. */
function More<T>({ title, meta, intro, head, rows, row }: { title: string; meta: string; intro?: string; head: React.ReactNode; rows: readonly T[]; row: (item: T) => React.ReactNode }) {
  const [all, setAll] = useState(false);
  if (!rows.length) return null;
  return (
    <section className="panel compare-table reveal" aria-label={title}>
      <div className="panel-head"><h2>{title}</h2><span className="panel-meta">{meta}</span></div>
      {intro && <p className="filters-hint">{intro}</p>}
      <div className="activity-table-scroll"><table className="activity-table"><thead>{head}</thead><tbody>{(all ? rows : rows.slice(0, SHOWN)).map(row)}</tbody></table></div>
      {rows.length > SHOWN && <button type="button" className="link-button" onClick={() => setAll(!all)}>{all ? `Show the first ${SHOWN}` : `Show all ${count(rows.length)}`}</button>}
    </section>
  );
}
