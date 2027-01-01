import { useEffect, useMemo, useState } from "react";
import { OBJECT_TYPE_COLORS } from "../object-type-colors";
import { OTHER_TIMES_COLOR } from "../period-chart";
import { durationCell } from "../timing-overview";
import { amount, countedFrom, linePath, lineRange, namedPeriods, ocelLogOfFinding, ocelLogOfValue, periodLength, periodName, periodPlaces, requestOcelValueHistory, stackedSteps, valueName, dimensionName, findingText, groupName, mostly, percent, requestOcelValueReasons, type OcelValueFinding as Finding, type OcelValueReasons as Reasons, type ChartBox, type OcelValueHistory as History, type OcelValueSeries } from "../ocel-values";

const BOX: ChartBox = { left: 84, right: 990, top: 12, floor: 210 }, LABELS = 10;
const count = (value: number) => value.toLocaleString("en-US");
// A ninth value takes the colour of the others, which there are none of then.
const colorOf = (series: OcelValueSeries, place: number) => series.value === null ? series.others === undefined ? "var(--line)" : OTHER_TIMES_COLOR : place === OBJECT_TYPE_COLORS.length ? OTHER_TIMES_COLOR : OBJECT_TYPE_COLORS[place % OBJECT_TYPE_COLORS.length];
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

/** What is being opened as a log of its own: the objects that end with a value, or those a finding speaks of. */
type Opening = string | Finding;

/** Round PZ: whose objects stay longer at a value or go another way, and a table of how long each part of them stays. */
function Differences({ reasons, history, busy, onOpen }: { reasons: Reasons; history: History; busy: Opening | null; onOpen?: (which: Opening) => void }) {
  const { dimensions, findings, turns } = reasons;
  const [picked, setPicked] = useState<number | null>(null);
  // The reasons of another attribute have other ways to compare.
  const [of, setOf] = useState(reasons);
  if (of !== reasons) { setOf(reasons); setPicked(null); }
  const at = (of === reasons ? picked : null) ?? findings[0]?.dimension ?? -1, by = dimensions[at];
  const columns = reasons.values.map((value, index) => ({ value: value.value, index, left: value.left })).filter(({ left }) => left > 0);
  const told = (group: Reasons["dimensions"][number]["groups"][number], value: string, next?: string) => findings.some((finding) => finding.dimension === at && finding.next === next && finding.still_s === undefined && finding.value === value
    && (finding.name !== undefined ? finding.name === group.name : typeof group.from === "number" && group.from >= finding.from!));
  if (!dimensions.length || !columns.length) return null;
  return <div className="ocel-value-differences">
    {findings.length > 0 && <>
      <h4 className="work-title">What makes a difference</h4>
      <ul>{findings.map((finding, index) => <li key={index}>{findingText(finding, dimensions, (seconds) => String(durationCell(seconds)))} <button type="button" className="ocel-value-pick" onClick={() => setPicked(finding.dimension)}>Compare by {dimensionName(dimensions[finding.dimension])}</button>
        {onOpen && <>{" · "}<button type="button" className="ocel-value-pick" disabled={busy !== null} title={`Open the ${history.object_type} objects this speaks of, their events and the other objects in them, as a log of their own`} onClick={() => onOpen(finding)}>{busy === finding ? "Opening…" : "Open these"}</button></>}</li>)}</ul>
    </>}
    <label className="ocel-value-by">How long each {history.attribute} usually lasts, by <select value={by ? at : ""} onChange={(event) => setPicked(event.target.value === "" ? -1 : Number(event.target.value))}>
      <option value="">…</option>{dimensions.map((dimension, index) => <option key={index} value={index}>{dimensionName(dimension)}</option>)}</select></label>
    {by && <div className="query-table-wrap"><table className="activity-table ocel-value-table"><thead><tr><th>{dimensionName(by)}</th><th>{history.object_type} objects</th>{columns.map(({ value }) => <th key={value}>{value}</th>)}{turns.map(([value, next], index) => <th key={`turn ${index}`}>{value} → {next}</th>)}</tr></thead>
      <tbody>{by.groups.map((group, row) => <tr key={row}><td>{groupName(group)}</td><td>{count(group.objects)}</td>
        {columns.map(({ value, index }) => { const stay = group.stays[index]; return <td key={value} className={stay && told(group, value) ? "ocel-value-told" : undefined} title={stay ? `${count(stay[0])} times` : undefined}>{stay ? durationCell(stay[1]) : "—"}</td>; })}
        {turns.map(([value, next], index) => { const share = group.shares[index]; return <td key={`turn ${index}`} className={share !== null && told(group, value, next) ? "ocel-value-told" : undefined}>{share === null ? "—" : percent(share)}</td>; })}</tr>)}</tbody></table>
      {by.different > by.groups.length && <p className="hint">{findings.some((finding) => finding.dimension === at) ? "The ones named above, then those" : `The ${by.groups.length}`} with the most {history.object_type} objects, {by.groups.length} of {count(by.different)}.</p>}</div>}
  </div>;
}

function Values({ history, reasons, busy, onOpen }: { history: History; reasons?: Reasons; busy: Opening | null; onOpen?: (which: Opening) => void }) {
  const [hover, setHover] = useState<number | null>(null);
  const series = history.values ?? [];
  const places = useMemo(() => periodPlaces(history, BOX), [history]);
  const { top, paths } = useMemo(() => stackedSteps((history.values ?? []).map((value) => value.average), places, BOX), [history, places]);
  const rows = hover === null ? [] : series.map((value) => ({ name: valueName(value), at: value.average[hover] })).filter(({ at }) => at >= 0.05).sort((a, b) => b.at - a.at);
  const about = useMemo(() => new Map(reasons?.values.map((value) => [value.value, value])), [reasons]);
  // Where changes are written at other times than the steps', no step says anything about them.
  const stepsTold = !!reasons?.values.some((value) => value.begins.length && value.begins.reduce((sum, [, times]) => sum + times, 0) >= value.times / 2);
  const ends = series.some((value) => value.now + value.ended > 0);
  return <>
    <div className="period-chart">
      <h4 className="work-title">How many {history.object_type} objects have each {history.attribute}, on average per {periodLength(history.step_ms)}</h4>
      <Strip history={history} places={places} high={amount(top)} label={`Number of ${history.object_type} objects by ${history.attribute} over time`} hover={hover} onHover={setHover}>
        {paths.map((path, index) => <path key={index} d={path} style={{ fill: colorOf(series[index], index) }} />)}
      </Strip>
      <p className="work-readout" role="status">{hover === null ? <>{countedFrom(history)} <span className="with-mouse">Point at</span><span className="with-finger">Tap</span> the chart to read its figures.</>
        : <>{periodName(history.starts_ms[hover], history.step_ms, true)}: {rows.length ? rows.slice(0, 6).map(({ name, at }) => `${amount(at)} ${name}`).join(", ") : "none"}{rows.length > 6 ? ` and ${amount(rows.slice(6).reduce((sum, { at }) => sum + at, 0))} more` : ""}.</>}</p>
    </div>
    <div className="query-table-wrap"><table className="activity-table ocel-value-table"><thead><tr><th>{history.attribute}</th><th>Usually lasts</th><th>9 of 10 at most</th>{stepsTold && <th>Begins with</th>}{reasons && <th>Then</th>}{ends && <th>When the log ends</th>}{onOpen && <th><span className="visually-hidden">Open</span></th>}</tr></thead>
      <tbody>{series.map((value, index) => <tr key={index}>
        <td><Swatch color={colorOf(value, index)} />{valueName(value)}</td>
        <td>{durationCell(value.typical_s)}</td><td>{durationCell(value.long_s)}</td>
        {stepsTold && <td>{beginsWith(about.get(value.value ?? "\u0000"))}</td>}{reasons && <td>{goesOnTo(about.get(value.value ?? "\u0000"))}</td>}
        {ends && <td>{[value.now && `${count(value.now)}, for ${durationCell(value.waiting_s)}`, value.ended && `${count(value.ended)} finished`].filter(Boolean).join("; ") || "—"}</td>}
        {onOpen && <td>{value.value !== null && value.now + value.ended > 0 && <button className="btn-ghost" disabled={busy !== null} title={`Open the ${count(value.now + value.ended)} ${history.object_type} objects whose last ${history.attribute} is “${value.value}”, their events and the other objects in them, as a log of their own`} onClick={() => onOpen(value.value!)}>{busy === value.value ? "Opening…" : "Open these"}</button>}</td>}
      </tr>)}</tbody></table></div>
    {reasons && <Differences reasons={reasons} history={history} busy={busy} onOpen={onOpen} />}
  </>;
}
type About = Reasons["values"][number] | undefined;
const beginsWith = (about: About) => !about || about.begins.reduce((sum, [, times]) => sum + times, 0) < about.times / 2 ? "—" : mostly(about.begins, about.times);
const goesOnTo = (about: About) => about?.next.length ? mostly(about.next, about.left) : "—";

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
      <p className="work-readout" role="status">{hover === null ? <>{countedFrom(history)} <span className="with-mouse">Point at</span><span className="with-finger">Tap</span> the chart to read its figures.</>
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
  const [reasons, setReasons] = useState<{ file: File; key: string; reasons: Reasons } | null>(null);
  const [opening, setOpening] = useState<Opening | null>(null), [failed, setFailed] = useState<string | null>(null);
  const key = JSON.stringify([type, attribute]);
  useEffect(() => {
    const controller = new AbortController();
    setFailed(null);
    requestOcelValueHistory(file, type, attribute, controller.signal)
      .then((history) => {
        if (controller.signal.aborted) return;
        setLoaded({ file, key, history });
        // The chart is there first. What makes a difference comes after it, or not at all.
        if (history.kind === "values") return requestOcelValueReasons(file, type, attribute, controller.signal)
          .then((reasons) => { if (!controller.signal.aborted) setReasons({ file, key, reasons }); }, () => undefined);
      })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setLoaded({ file, key, error: cause instanceof Error ? cause.message : String(cause) }); });
    return () => controller.abort();
  }, [file, key, type, attribute]);
  // What was shown stays until the next one is there: the page below it does not jump.
  const history = loaded?.file === file ? loaded.history : undefined, current = loaded?.file === file && loaded.key === key;
  const open = async (which: Opening) => {
    if (!history || !onOpen) return;
    setOpening(which); setFailed(null);
    try { onOpen(await (typeof which === "string" ? ocelLogOfValue(file, history.object_type, history.attribute, which) : ocelLogOfFinding(file, history.object_type, history.attribute, which, reasons!.reasons.dimensions))); }
    catch (cause) { setFailed(cause instanceof Error ? cause.message : String(cause)); }
    finally { setOpening(null); }
  };
  return <div className="ocel-value-history" aria-busy={!current}>
    {current && loaded.error !== undefined && <div className="error-banner" role="alert">Could not read the {attribute} over time: {loaded.error}</div>}
    {!history && !current && <p role="status">Reading the {attribute} over time…</p>}
    {failed && <div className="error-banner" role="alert">Could not open these objects: {failed}</div>}
    {history && (history.kind === "values" ? <Values history={history} reasons={current && reasons?.file === file && reasons.key === key ? reasons.reasons : undefined} busy={opening} onOpen={onOpen && ((which) => void open(which))} />
      : history.kind === "numbers" ? <Numbers history={history} />
      : <p>Nearly every {history.object_type} has a {history.attribute} of its own ({count(history.different)} different ones), so there is nothing to count over time.</p>)}
  </div>;
}
