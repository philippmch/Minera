import { useEffect, useMemo, useState } from "react";
import { OBJECT_TYPE_COLORS } from "../object-type-colors";
import { OTHER_TIMES_COLOR } from "../period-chart";
import { durationCell } from "../timing-overview";
import { amount, countedFrom, linePath, lineRange, namedPeriods, ocelLogOfValue, periodLength, periodName, periodPlaces, requestOcelValueHistory, stackedSteps, valueName, type ChartBox, type OcelValueHistory as History, type OcelValueSeries } from "../ocel-values";

const BOX: ChartBox = { left: 84, right: 990, top: 12, floor: 210 }, LABELS = 10;
const count = (value: number) => value.toLocaleString("en-US");
const colorOf = (series: OcelValueSeries, place: number) => series.value === null ? series.others === undefined ? "var(--line)" : OTHER_TIMES_COLOR : OBJECT_TYPE_COLORS[place % OBJECT_TYPE_COLORS.length];
const Swatch = ({ color }: { color: string }) => <i aria-hidden="true" className="ocel-value-swatch" style={{ background: color }} />;

/** The axis, the names under it and what the pointer is on; the drawing itself is the children. */
function Strip({ history, places, high, low = "0", label, hover, onHover, children }: {
  history: History; places: readonly number[]; high: string; low?: string; label: string; hover: number | null; onHover: (period: number | null) => void; children: React.ReactNode;
}) {
  const named = useMemo(() => namedPeriods(history, places, LABELS), [history, places]);
  return <svg className="period-strip" viewBox="0 0 1000 232" role="img" aria-label={label} onMouseLeave={() => onHover(null)}
    onMouseMove={(event) => {
      const box = event.currentTarget.getBoundingClientRect(), x = (event.clientX - box.left) / box.width * 1000;
      const next = places.findIndex((place, index) => index + 1 < places.length && x >= place && x < places[index + 1]);
      onHover(next < 0 ? null : next);
    }}>
    <text x={BOX.left - 8} y={BOX.top + 4} textAnchor="end" className="work-tick">{high}</text>
    <text x={BOX.left - 8} y={BOX.floor + 4} textAnchor="end" className="work-tick">{low}</text>
    <line x1={BOX.left} x2={BOX.right} y1={BOX.top} y2={BOX.top} className="work-axis" />
    {children}
    <line x1={BOX.left} x2={BOX.right} y1={BOX.floor} y2={BOX.floor} className="work-axis" />
    {hover !== null && <rect className="ocel-value-hover" x={places[hover]} width={Math.max(1, places[hover + 1] - places[hover])} y={BOX.top} height={BOX.floor - BOX.top} />}
    {named.at.map((index) => <text key={index} x={places[index]} y={BOX.floor + 18} textAnchor={index ? "middle" : "start"} className="work-tick">{periodName(history.starts_ms[index], named.step)}</text>)}
  </svg>;
}

function Values({ history, busy, onOpen }: { history: History; busy: string | null; onOpen?: (value: string) => void }) {
  const [hover, setHover] = useState<number | null>(null);
  const series = history.values ?? [];
  const places = useMemo(() => periodPlaces(history, BOX), [history]);
  const { top, paths } = useMemo(() => stackedSteps((history.values ?? []).map((value) => value.average), places, BOX), [history, places]);
  const rows = hover === null ? [] : series.map((value) => ({ name: valueName(value), at: value.average[hover] })).filter(({ at }) => at >= 0.05).sort((a, b) => b.at - a.at);
  const some = series.some((value) => value.now > 0), over = series.some((value) => value.ended > 0);
  return <>
    <div className="period-chart">
      <h4 className="work-title">How many {history.object_type} objects have each {history.attribute}, on average per {periodLength(history.step_ms)}</h4>
      <Strip history={history} places={places} high={amount(top)} label={`Number of ${history.object_type} objects by ${history.attribute} over time`} hover={hover} onHover={setHover}>
        {paths.map((path, index) => <path key={index} d={path} style={{ fill: colorOf(series[index], index) }} />)}
      </Strip>
      <p className="work-readout" role="status">{hover === null ? <>{countedFrom(history)} Point at the chart to read its figures.</>
        : <>{periodName(history.starts_ms[hover], history.step_ms, true)}: {rows.length ? rows.slice(0, 6).map(({ name, at }) => `${amount(at)} ${name}`).join(", ") : "none"}{rows.length > 6 ? ` and ${amount(rows.slice(6).reduce((sum, { at }) => sum + at, 0))} more` : ""}.</>}</p>
    </div>
    <div className="query-table-wrap"><table className="activity-table ocel-value-table"><thead><tr><th>{history.attribute}</th><th>Usually lasts</th><th>9 of 10 at most</th>{some && <th>At the end of the log</th>}{some && <th>For how long by then</th>}{over && <th>Finished with it</th>}{onOpen && <th><span className="visually-hidden">Open</span></th>}</tr></thead>
      <tbody>{series.map((value, index) => <tr key={index}>
        <td><Swatch color={colorOf(value, index)} />{valueName(value)}</td>
        <td>{durationCell(value.typical_s)}</td><td>{durationCell(value.long_s)}</td>
        {some && <td>{count(value.now)}</td>}{some && <td>{durationCell(value.waiting_s)}</td>}{over && <td>{count(value.ended)}</td>}
        {onOpen && <td>{value.value !== null && value.now + value.ended > 0 && <button className="btn-ghost" disabled={busy !== null} title={`Open the ${count(value.now + value.ended)} ${history.object_type} objects whose last ${history.attribute} is “${value.value}”, their events and the other objects in them, as a log of their own`} onClick={() => onOpen(value.value!)}>{busy === value.value ? "Opening…" : "Open these"}</button>}</td>}
      </tr>)}</tbody></table></div>
  </>;
}

function Numbers({ history }: { history: History }) {
  const [hover, setHover] = useState<number | null>(null);
  const { lines = [], total = [], having_it: having = [] } = history;
  const places = useMemo(() => periodPlaces(history, BOX), [history]);
  const mean = useMemo(() => total.map((sum, index) => having[index] > 0.001 ? sum / having[index] : null), [total, having]);
  const each = lines.length > 0, shown = each ? lines.map((line) => line.average) : [mean], range = lineRange(shown);
  const all = useMemo(() => having.map((there, index) => there > 0.001 ? total[index] : null), [total, having]), allRange = lineRange([all]);
  const per = periodLength(history.step_ms), at = hover === null ? "" : periodName(history.starts_ms[hover], history.step_ms, true);
  return <>
    <div className="period-chart">
      <h4 className="work-title">{each ? `The ${history.attribute} of each ${history.object_type}, on average per ${per}` : `The average ${history.attribute} of a ${history.object_type}, by ${per}`}</h4>
      <Strip history={history} places={places} high={amount(range[1])} low={amount(range[0])} label={`${history.attribute} over time`} hover={hover} onHover={setHover}>
        {shown.map((values, index) => <path key={index} className="ocel-value-line" strokeDasharray={index >= OBJECT_TYPE_COLORS.length ? "6 4" : undefined} d={linePath(values, places, BOX, range)} style={{ stroke: OBJECT_TYPE_COLORS[index % OBJECT_TYPE_COLORS.length] }} />)}
      </Strip>
      {(!each || lines.length > 1) && <>
        <h4 className="work-title">All {history.object_type} objects together</h4>
        <Strip history={history} places={places} high={amount(allRange[1])} low={amount(allRange[0])} label={`Sum of ${history.attribute} over time`} hover={hover} onHover={setHover}>
          <path className="ocel-value-line" d={linePath(all, places, BOX, allRange)} style={{ stroke: "var(--ink)" }} />
        </Strip>
      </>}
      <p className="work-readout" role="status">{hover === null ? <>{countedFrom(history)} Point at the chart to read its figures.</>
        : all[hover] === null ? `${at}: none.`
        : each ? <>{at}: {lines.map((line) => `${line.object} ${amount(line.average[hover])}`).join(", ")}{lines.length > 1 ? `; together ${amount(all[hover])}` : ""}.</>
        : <>{at}: {amount(mean[hover])} on average, {amount(all[hover])} together, {amount(having[hover])} {history.object_type} objects.</>}</p>
    </div>
    {each && <ul className="ocel-value-legend">{lines.map((line, index) => <li key={line.object}><Swatch color={OBJECT_TYPE_COLORS[index % OBJECT_TYPE_COLORS.length]} />{line.object}: {amount(line.last)} at the end</li>)}</ul>}
  </>;
}

/** Round PY: one attribute of an object type over the time of the log. */
export function OcelValueHistory({ file, type, attribute, onOpen }: { file: File; type: string; attribute: string; onOpen?: (log: File) => void }) {
  const [loaded, setLoaded] = useState<{ file: File; key: string; history?: History; error?: string } | null>(null);
  const [opening, setOpening] = useState<string | null>(null), [failed, setFailed] = useState<string | null>(null);
  const key = JSON.stringify([type, attribute]);
  useEffect(() => {
    const controller = new AbortController();
    setFailed(null);
    requestOcelValueHistory(file, type, attribute, controller.signal)
      .then((history) => { if (!controller.signal.aborted) setLoaded({ file, key, history }); })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setLoaded({ file, key, error: cause instanceof Error ? cause.message : String(cause) }); });
    return () => controller.abort();
  }, [file, key, type, attribute]);
  // What was shown stays until the next one is there: the page below it does not jump.
  const history = loaded?.file === file ? loaded.history : undefined, current = loaded?.file === file && loaded.key === key;
  const open = async (value: string) => {
    if (!history || !onOpen) return;
    setOpening(value); setFailed(null);
    try { onOpen(await ocelLogOfValue(file, history.object_type, history.attribute, value)); }
    catch (cause) { setFailed(cause instanceof Error ? cause.message : String(cause)); }
    finally { setOpening(null); }
  };
  return <div className="ocel-value-history" aria-busy={!current}>
    {current && loaded.error !== undefined && <div className="error-banner" role="alert">Could not read the {attribute} over time: {loaded.error}</div>}
    {!history && !current && <p role="status">Reading the {attribute} over time…</p>}
    {failed && <div className="error-banner" role="alert">Could not open these objects: {failed}</div>}
    {history && (history.kind === "values" ? <Values history={history} busy={opening} onOpen={onOpen && ((value) => void open(value))} />
      : history.kind === "numbers" ? <Numbers history={history} />
      : <p>Nearly every {history.object_type} has a {history.attribute} of its own ({count(history.different)} different ones), so there is nothing to count over time.</p>)}
  </div>;
}
