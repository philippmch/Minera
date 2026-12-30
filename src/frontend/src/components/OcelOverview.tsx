import { useEffect, useMemo, useState } from "react";
import type { OcelDiscoveryResult } from "../types";
import { requestOcelDiscovery } from "../api";
import { changingValueRows, ocelOverview, underWayNote, usualStart } from "../ocel-overview";
import { objectTypeColors } from "../object-type-colors";
import { longDuration } from "../timing-overview";
import { OcelValueHistory } from "./OcelValueHistory";

const count = (n: number) => n.toLocaleString("en-US");
const average = (n: number) => n >= 10 ? Math.round(n).toLocaleString("en-US") : (Math.round(n * 10) / 10).toLocaleString("en-US");
const plural = (n: number, one: string, many = one + "s") => `${count(n)} ${n === 1 ? one : many}`;

function TypeName({ type, colors }: { type: string; colors: Map<string, string> }) {
  return <span className="ocel-type-name"><i aria-hidden="true" style={{ background: colors.get(type) }} />{type}</span>;
}

/** The overview, whatever model is shown: from the object-centric DFG, which is fetched when another one is. */
export function useOcelOverview(result: OcelDiscoveryResult, file: File | null) {
  const [own, setOwn] = useState<{ file: File; result: OcelDiscoveryResult } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const needsOwn = result.variant !== "ocdfg";
  useEffect(() => {
    setError(null);
    if (!needsOwn || !file || own?.file === file) return;
    const controller = new AbortController();
    requestOcelDiscovery(file, { variant: "ocdfg", summary: true, changing_values: true, under_way: true }, controller.signal)
      .then(next => { if (!controller.signal.aborted) setOwn({ file, result: next }); })
      .catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause)); });
    return () => controller.abort();
  }, [needsOwn, file, own]);
  const source = needsOwn ? (own?.file === file ? own.result : null) : result;
  const overview = useMemo(() => ocelOverview(source), [source]);
  return { overview, source, error };
}

/**
 * What an object-centric log holds, in plain words: its object types and
 * what each goes through, the activities and the objects they involve, and
 * where objects wait. Read from the object-centric DFG the app discovers on
 * open; when another model is shown, the DFG is fetched for the overview.
 */
export function OcelOverview({ result, file, onOpen }: { result: OcelDiscoveryResult; file: File | null; onOpen?: (log: File) => void }) {
  const { overview, source, error } = useOcelOverview(result, file);
  const colors = useMemo(() => objectTypeColors(overview?.types.map(t => t.type) ?? []), [overview]);
  const [allActivities, setAllActivities] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  if (!overview) return <section className="panel ocel-overview"><div className="panel-head"><h2>What this log holds</h2></div>
    {error ? <div className="error-banner" role="alert">Could not read the overview: {error}</div> : <p className="query-intro" role="status">{file ? "Reading the objects and events…" : "Open an object-centric log to see its overview."}</p>}</section>;
  const activities = allActivities ? overview.activities : overview.activities.slice(0, 12);
  const waits = overview.waits.slice(0, 10);
  const changing = changingValueRows(source?.changing_values);
  const cut = underWayNote(source?.under_way);
  const idOf = (row: { type: string; attribute: string }) => JSON.stringify([row.type, row.attribute]);
  const charted = changing.find(row => idOf(row) === picked) ?? changing.find(row => !row.own) ?? changing[0];
  return <section className="panel ocel-overview" aria-label="What this log holds">
    <div className="panel-head"><h2>What this log holds</h2><span className="panel-meta">{plural(overview.events, "event")} · {plural(overview.objects, "object")} · {plural(overview.types.length, "object type")} · {plural(overview.activities.length, "activity", "activities")}</span></div>
    <p className="query-intro">Each event involves one or more objects, such as an order and its items. Here is what each kind of object goes through.</p>
    <div className="query-table-wrap"><table className="activity-table ocel-types"><thead><tr><th>Object type</th><th>Objects</th><th>Events per object</th><th>Usually starts with</th><th>Usually ends with</th><th>Most common activities</th></tr></thead>
      <tbody>{overview.types.map(t => <tr key={t.type}>
        <td><TypeName type={t.type} colors={colors} /></td>
        <td>{count(t.objects)}</td>
        <td>{average(t.eventsPerObject)}</td>
        <td>{usualStart(t, source?.under_way?.find(row => row.object_type === t.type))}</td>
        <td>{t.ends[0] ? `${t.ends[0].name} (${Math.round(t.ends[0].count / Math.max(1, t.objects) * 100)}%)` : "—"}</td>
        <td>{t.activities.slice(0, 3).map(a => a.name).join(", ")}{t.activities.length > 3 ? ` and ${t.activities.length - 3} more` : ""}</td>
      </tr>)}</tbody></table></div>
    {cut && <p className="filters-hint">{cut}</p>}
    {changing.length > 0 && <>
      <h3>Values that change</h3>
      <p className="query-intro">What is recorded anew while an object lives. Pick one to see it over time. Open its type as a regular event log, above, and each step shows the value the object has by then.</p>
      <div className="query-table-wrap"><table className="activity-table ocel-changing"><thead><tr><th>Object type</th><th>Attribute</th><th>Objects it changes for</th><th>Changes</th><th>Changes per object</th><th>At the end</th></tr></thead>
        <tbody>{changing.map(c => <tr key={`${c.type}\u0000${c.attribute}`}><td><TypeName type={c.type} colors={colors} /></td><td><button type="button" className={c === charted ? "ocel-value-pick on" : "ocel-value-pick"} aria-pressed={c === charted} title={`Show ${c.attribute} over time`} onClick={() => setPicked(idOf(c))}>{c.attribute}</button></td><td>{count(c.changed)} of {count(c.objects)}</td><td>{count(c.changes)}</td><td>{average(c.perObject)}</td><td>{c.end}</td></tr>)}</tbody></table></div>
      {file && charted && <OcelValueHistory file={file} type={charted.type} attribute={charted.attribute} onOpen={onOpen} />}
    </>}
    <h3>Activities and the objects they involve</h3>
    <div className="query-table-wrap"><table className="activity-table ocel-activities"><thead><tr><th>Activity</th><th>Events</th><th>Objects per event</th></tr></thead>
      <tbody>{activities.map(a => <tr key={a.name}><td>{a.name}</td><td>{count(a.events)}</td>
        <td>{a.types.length ? a.types.map((t, i) => <span key={t.type}>{i ? " · " : ""}{average(t.perEvent)} <TypeName type={t.type} colors={colors} /></span>) : "none"}</td></tr>)}</tbody></table></div>
    {overview.activities.length > 12 && <button className="btn-ghost" onClick={() => setAllActivities(v => !v)}>{allActivities ? "Show the 12 most common" : `Show all ${overview.activities.length} activities`}</button>}
    {waits.length > 0 && overview.totalWait > 0 && <>
      <h3>Where objects wait longest</h3>
      <p className="query-intro">Steps an object goes through directly one after the other, ranked by the time all objects together spend between them.</p>
      <div className="query-table-wrap"><table className="activity-table ocel-waits"><thead><tr><th>Object type</th><th>From</th><th>To</th><th>Times</th><th>Typical wait</th><th>Share of all waiting</th></tr></thead>
        <tbody>{waits.map(w => <tr key={`${w.type}\u0000${w.source}\u0000${w.target}`}><td><TypeName type={w.type} colors={colors} /></td><td>{w.source}</td><td>{w.target}</td><td>{count(w.count)}</td><td title={`${Math.round(w.median)} s`}>{longDuration(w.median)}</td><td>{Math.round(w.total / overview.totalWait * 100)}%</td></tr>)}</tbody></table></div>
    </>}
  </section>;
}
