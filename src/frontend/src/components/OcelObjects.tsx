import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { clockText, UTC_CLOCK } from "../log-clock";
import { objectTypeColors } from "../object-type-colors";
import type { FoundObjects, ObjectStory, OcelObjectId } from "../ocel-object";
import { openOcelObjects } from "../ocel-in-short-help";
import type { OcelTypeRow } from "../ocel-overview";
import { longDuration } from "../timing-overview";

const count = (n: number) => n.toLocaleString("en-US"), moment = (time: number) => clockText(UTC_CLOCK, time, "minute");
const steps = (n: number) => `${count(n)} ${n === 1 ? "step" : "steps"}`;
type Opened = Awaited<ReturnType<typeof openOcelObjects>>;

/**
 * Round RH: an order, a parcel or an invoice by its number, and what happened to it and to what belongs to it, step by step. The log is
 * read when the first is looked for.
 */
export function OcelObjects({ file, types }: { file: File; types: readonly OcelTypeRow[] }) {
  const [text, setText] = useState(""), [found, setFound] = useState<{ asked: string; objects: FoundObjects } | null>(null), [past, setPast] = useState<readonly ObjectStory[]>([]), [pending, setPending] = useState(false), [error, setError] = useState<string | null>(null), [ownOnly, setOwnOnly] = useState(false);
  const opened = useRef<{ stop: AbortController; read: Promise<Opened> } | null>(null), asked = useRef(0);
  useEffect(() => () => { opened.current?.stop.abort(); opened.current = null; asked.current++; }, [file]);
  const colors = useMemo(() => objectTypeColors(types.map(({ type }) => type)), [types]), example = useMemo(() => types[0]?.type ?? "objects", [types]);
  const read = (): Promise<Opened> => { if (!opened.current) { const stop = new AbortController(); opened.current = { stop, read: openOcelObjects(file, types, stop.signal) }; opened.current.read.catch(() => { opened.current = null; }); } return opened.current.read; };
  const run = async (work: (log: Opened, stale: () => boolean) => Promise<void>) => {
    const own = ++asked.current, stale = () => own !== asked.current;
    setPending(true); setError(null);
    try { await work(await read(), stale); } catch (cause) { if (!stale()) setError(cause instanceof Error ? cause.message : String(cause)); } finally { if (!stale()) setPending(false); }
  };
  const show = (object: OcelObjectId, from: readonly ObjectStory[]) => void run(async (log, stale) => { const story = await log.story(object); if (!stale() && story) { setFound(null); setPast([...from, story]); } });
  const find = (event: FormEvent) => {
    event.preventDefault();
    const wanted = text.trim();
    if (wanted) void run(async (log, stale) => {
      const objects = await log.find(wanted), [only] = objects.found;
      if (stale()) return;
      // The one that is meant: the only one, or the only one of just that id.
      const same = objects.found.filter(({ id }) => id.toLowerCase() === wanted.toLowerCase());
      const one = objects.found.length === 1 ? only : same.length === 1 ? same[0] : null, story = one && await log.story(one);
      if (stale()) return;
      setPast(story ? [story] : []); setFound(story ? null : { asked: wanted, objects });
    });
  };
  const Kind = ({ type, id }: OcelObjectId) => <span className="ocel-type-name"><i aria-hidden="true" style={{ background: colors.get(type) }} />{id}</span>;
  const Way = ({ type, id }: OcelObjectId) => <button type="button" className="link-button" disabled={pending} title={`${type}: ${id}. What happened to it`} onClick={() => show({ type, id }, past)}><Kind type={type} id={id} /></button>;
  const story = past.at(-1), before = past.at(-2), shown = story?.steps.filter(({ own }) => own || !ownOnly) ?? [], took = story ? (story.last - story.first) / 1000 : 0, others = story?.steps.some(({ own }) => !own), values = shown.some((step) => step.values.length);
  return <section className="panel ocel-objects" aria-label="Look up an object">
    <div className="panel-head"><h2>Look up an object</h2></div>
    <form className="ocel-objects-ask" onSubmit={find}>
      <input type="search" aria-label="Id of an object, or a part of it" placeholder={`Id, or a part of it, such as one of the ${example}`} value={text} onChange={(event) => setText(event.target.value)} />
      <button type="submit" className="btn-ghost" disabled={!text.trim() || pending}>Find</button>
      {pending && <span role="status">{opened.current && !found && !story ? "Reading the objects…" : "Looking…"}</span>}
    </form>
    {error && <div className="error-banner" role="alert">Could not look it up: {error}</div>}
    {found && (found.objects.found.length ? <><p className="filters-hint">{count(found.objects.found.length + found.objects.more)} ids hold “{found.asked}”{found.objects.more ? `; the first ${found.objects.found.length}:` : ":"}</p>
      <ul className="ocel-objects-found">{found.objects.found.map((one) => <li key={`${one.type}\u0000${one.id}`}><Way type={one.type} id={one.id} /> <span className="panel-meta">{one.type} · {steps(one.steps)} · {moment(one.first)}</span></li>)}</ul></>
      : <p className="empty-note" role="status">No object's id holds “{found.asked}”.</p>)}
    {story && <div className="ocel-object">
      <h3><Kind type={story.type} id={story.id} /> <span className="panel-meta">{story.type}</span>{before && <button type="button" className="link-button" onClick={() => setPast(past.slice(0, -1))}>Back to {before.id}</button>}</h3>
      <p>{story.first === story.last ? <>On {moment(story.first)}.</> : <>From {moment(story.first)} to {moment(story.last)}: <strong>{longDuration(took)}</strong>; one of the {story.type} typically takes {longDuration(story.typical)}.</>}</p>
      {story.values.length > 0 && <p className="ocel-object-values">{story.values.map(([name, value], place) => <span key={place}>{name}: <strong>{value}</strong></span>)}</p>}
      {others && <label className="ocel-object-own"><input type="checkbox" checked={!ownOnly} onChange={(event) => setOwnOnly(!event.target.checked)} /> With the steps of what belongs to it</label>}
      {story.crowded.length > 0 && <p className="filters-hint">It is in the same steps as {story.crowded.map(({ type, count: many }) => `${count(many)} ${type}`).join(" and ")}, too many to show what else happened to them.</p>}
      <div className="query-table-wrap"><table className="activity-table ocel-object-steps"><thead><tr><th>Time</th><th>Step</th><th className="num">After</th><th>Together with</th>{values && <th>Values</th>}</tr></thead>
        <tbody>{shown.map((step, place) => <tr key={place} className={step.own ? undefined : "beside"}>
          <td className="case-event-time">{moment(step.time)}</td><td>{step.step}</td>
          <td className="num" title={step.waited === undefined ? undefined : "Since its own step before"}>{step.waited === undefined ? "" : <>{step.usual === undefined ? longDuration(step.waited) : <><strong className="ocel-object-far">{longDuration(step.waited)}</strong><small> usually {longDuration(step.usual)}</small></>}</>}</td>
          <td>{step.with.map(({ type, ids, more }, at) => <span key={at} className="ocel-object-with">{ids.map((id) => <Way key={id} type={type} id={id} />)}{more > 0 && <small>and {count(more)} more {type}</small>}</span>)}</td>
          {values && <td>{step.values.map(([name, value]) => `${name}: ${value}`).join(", ")}</td>}</tr>)}</tbody></table></div>
      {story.more > 0 && <p className="filters-hint">The first {count(story.steps.length)} steps; {count(story.more)} more follow.</p>}
    </div>}
  </section>;
}
