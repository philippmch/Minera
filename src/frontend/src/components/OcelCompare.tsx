import { useEffect, useMemo, useRef, useState } from "react";
import { dayWords } from "../case-groups";
import { objectTypeColors } from "../object-type-colors";
import type { OcelComparedKind } from "../ocel-compare";
import { compareOcelLogs, type OcelCompared, type OcelOpenThen } from "../ocel-in-short-help";
import type { OcelOverview } from "../ocel-overview";
import { ocelName } from "../ocel-report";
import { longDuration } from "../timing-overview";
import { Runs } from "./OcelInShort";

const count = (n: number) => n.toLocaleString("en-US"), tenth = (n: number) => (Math.round(n * 10) / 10).toLocaleString("en-US"), day = (time: number) => dayWords(new Date(time).toISOString().slice(0, 10));
const listed = (names: readonly string[]) => { const shown = names.slice(0, 6).map((name) => `“${name}”`); return names.length > 6 ? `${shown.join(", ")} and ${names.length - 6} more` : shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}` : shown[0]; };

/** What was found of the open log and another, for whoever goes to one of its kinds and comes back. */
const kept = new WeakMap<File, { other: File; found: OcelCompared }>();
/** The files a comparison can take: every object-centric format the server reads. */
const OCEL_LOGS = ".json,.jsonocel,.xml,.xmlocel,.sqlite,.sqlite3,.db,.csv,.gz";

/**
 * Round RH: this log beside another one, a kind of object at a time, in sentences: what takes longer and where, which steps are taken
 * less often. Before, the page told how well their graphs fit each other.
 */
export function OcelCompare({ file, overview, busy, onOpen }: { file: File; overview: OcelOverview; busy: boolean; onOpen?: (type: string, then?: OcelOpenThen) => void }) {
  const [other, setOther] = useState<File | null>(() => kept.get(file)?.other ?? null), [found, setFound] = useState<OcelCompared | null>(() => kept.get(file)?.found ?? null), [error, setError] = useState<string | null>(null), [pending, setPending] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const compare = (next: File) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setOther(next); setFound(null); setError(null); setPending(true);
    const live = () => request.current === controller && !controller.signal.aborted;
    compareOcelLogs({ file, name: ocelName(file), overview }, { file: next, name: ocelName(next) }, (now) => { if (live()) setFound(now); }, controller.signal)
      .then((all) => { if (live()) kept.set(file, { other: next, found: all }); }, (cause: unknown) => { if (live()) setError(cause instanceof Error ? cause.message : String(cause)); })
      .finally(() => { if (live()) setPending(false); });
  };
  const stop = () => { request.current?.abort(); request.current = null; setPending(false); };
  const colors = useMemo(() => objectTypeColors(overview.types.map(({ type }) => type)), [overview]);
  // The log told of first stands first in every table.
  const turned = found?.all?.otherFirst ?? false, turn = <T,>(pair: readonly [T, T]): readonly [T, T] => turned ? [pair[1], pair[0]] : pair;
  const names = found ? turn(found.names) : null, rows = found?.kinds ?? [], apart = rows.filter(({ alike }) => !alike), alike = rows.filter((row) => row.alike);
  const Kind = ({ type }: { type: string }) => <span className="ocel-type-name"><i aria-hidden="true" style={{ background: colors.get(type) }} />{type}</span>;
  const beside = (row: OcelComparedKind) => onOpen && other && <button type="button" className="link-button" disabled={busy || pending} title={`Open the ${row.type} as a regular event log, beside the ${row.type} of the other log: every figure, step and path of the two`} onClick={() => onOpen(row.type, { beside: { file: other, type: row.other } })}>Compare them in full</button>;
  return <section className="panel ocel-compare" aria-label="Compare with another log">
    <p>How this log differs from another one of the same process, such as last month's: what takes longer and where, and which steps are taken more or less often.</p>
    <div className="query-actions">
      <label className={busy ? "btn-ghost compare-other disabled" : "btn-ghost compare-other"}>{other ? "Choose another log…" : "Choose the other log…"}<input type="file" className="visually-hidden" aria-label="The other object-centric log" accept={OCEL_LOGS} disabled={busy} onChange={(event) => { const [next] = Array.from(event.target.files ?? []); event.target.value = ""; if (next) compare(next); }} /></label>
      {pending && <><span role="status">{!found ? `Reading ${other?.name ?? "the other log"}…` : `Comparing, ${rows.length} of ${found.of} kinds of objects done…`}</span><button type="button" className="btn-ghost" onClick={stop}>Cancel</button></>}
    </div>
    {error && <div className="error-banner" role="alert">Could not compare with {other?.name}: {error}</div>}
    {found && names && <>
      <ul className="ocel-compare-logs">{names.map((name, side) => { const own = turn(found.overviews)[side], span = found.all && turn(found.all.spans)[side], steps = found.all ? turn(found.all.only)[side] : [], kinds = turn(found.only)[side]; return <li key={side}>
        <strong>{name}</strong>{span ? `: ${day(span[0])} to ${day(span[1])}` : ""}, {count(own.events)} events. {steps.length > 0 && <>Only here {steps.length === 1 ? "is the step" : "are the steps"} <strong>{listed(steps)}</strong>. </>}{kinds.length > 0 && <>Only here {kinds.length === 1 ? "is the kind of object" : "are the kinds of objects"} {listed(kinds)}.</>}</li>; })}</ul>
      {!found.of && <p className="empty-note" role="status">The two logs have no kind of object in common that goes through several steps, so there is nothing to compare.</p>}
      {rows.length > 0 && <div className="query-table-wrap"><table className="activity-table ocel-compare-kinds"><thead><tr><th rowSpan={2}>Kind of object</th><th colSpan={2}>Objects</th><th colSpan={2}>Typically take</th><th colSpan={2}>Steps each</th></tr>
        <tr>{[0, 1, 2].flatMap((group) => names.map((name, side) => <th key={`${group}${side}`} className="num">{name}</th>))}</tr></thead>
        <tbody>{rows.map((row) => <tr key={row.type}><td><Kind type={row.type} /></td>{row.objects.map((n, side) => <td key={`o${side}`} className="num">{count(n)}</td>)}{[0, 1].map((side) => <td key={`t${side}`} className="num">{row.took ? longDuration(row.took[side]) : "–"}</td>)}{row.steps.map((n, side) => <td key={`s${side}`} className="num">{tenth(n)}</td>)}</tr>)}</tbody></table></div>}
      {apart.map((row) => <div key={row.type} className="ocel-in-short-type">
        <h3 className="in-short-part"><Kind type={row.type} />{beside(row)}</h3>
        <ul className="compare-sentences">{row.lines.map((line, place) => <li key={place}><Runs text={line} /></li>)}{row.more > 0 && <li className="filters-hint">{row.more} more where they are compared in full.</li>}</ul>
      </div>)}
      {alike.length > 0 && <p className="ocel-compare-alike">No difference beyond chance: {alike.map((row, place) => <span key={row.type}>{place ? ", " : ""}<Kind type={row.type} /> ({beside(row)})</span>)}.</p>}
    </>}
  </section>;
}
