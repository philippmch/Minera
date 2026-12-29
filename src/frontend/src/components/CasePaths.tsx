import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CaseLink } from "./CaseLink";
import { WAITING_PAGE, type WaitingWorkAnswer } from "../waiting-work";
import { clockZone, UTC_CLOCK, withCaption, type LogClock } from "../log-clock";
import { downloadQueryBlob } from "../log-query";
import { casePathTree, initiallyOpen, casePathSummary, casePathCsv, sharePercent, waitText, momentText, momentInput, momentFromInput, type PathNode } from "../case-paths";

const SHOWN_CHILDREN = 6;

/** Round KS: how cases unfold from their first step, as an expandable tree with case counts. */
export function CasePathsView({ data }: { data: { dataset: string; trace_count: number; activities: readonly { name: string }[]; variants: readonly { activities: readonly number[]; count: number }[] } }) {
  const tree = useMemo(() => casePathTree(data), [data]);
  const [open, setOpen] = useState(() => initiallyOpen(tree));
  const [more, setMore] = useState<Set<string>>(new Set());
  useEffect(() => { setOpen(initiallyOpen(tree)); setMore(new Set()); }, [tree]);
  const toggle = (id: string) => setOpen((old) => { const next = new Set(old); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const rows: ReactNode[] = [];
  const walk = (node: PathNode) => {
    const children = more.has(node.id) ? node.children : node.children.slice(0, SHOWN_CHILDREN);
    for (const child of children) {
      const expandable = child.children.length > 0, expanded = open.has(child.id);
      rows.push(<li key={child.id} className="case-path-row" style={{ paddingLeft: `calc(var(--path-indent) * ${child.depth - 1})` }}>
        <button className="case-path-toggle" aria-expanded={expandable ? expanded : undefined} disabled={!expandable} aria-label={expandable ? `${expanded ? "Hide" : "Show"} what follows ${child.activity}` : `${child.activity} has no next step`} onClick={() => toggle(child.id)}>{expandable ? (expanded ? "▾" : "▸") : "·"}</button>
        <span className="case-path-name" title={child.activity}>{child.activity}</span>
        <span className="case-path-bar" aria-hidden="true"><span style={{ width: `${Math.max(1, (child.cases / tree.cases) * 100)}%` }} /></span>
        <span className="case-path-count">{child.cases.toLocaleString("en-US")} {child.cases === 1 ? "case" : "cases"} · {sharePercent(child.cases, tree.cases)}</span>
        {child.ends > 0 && <span className="case-path-ends">{child.ends === child.cases ? "all end here" : `${child.ends.toLocaleString("en-US")} end here`}</span>}
      </li>);
      if (expandable && expanded) walk(child);
    }
    if (node.children.length > SHOWN_CHILDREN && !more.has(node.id)) {
      const rest = node.children.slice(SHOWN_CHILDREN), cases = rest.reduce((sum, child) => sum + child.cases, 0);
      rows.push(<li key={node.id + "+"} className="case-path-row case-path-more" style={{ paddingLeft: `calc(var(--path-indent) * ${node.depth})` }}><button className="btn-ghost" onClick={() => setMore((old) => new Set(old).add(node.id))}>{rest.length} other next {rest.length === 1 ? "step" : "steps"} · {cases.toLocaleString("en-US")} {cases === 1 ? "case" : "cases"}</button></li>);
    }
  };
  walk(tree.root);
  const all = () => { const ids = new Set<string>(["root"]); const visit = (node: PathNode) => { for (const child of node.children) if (child.children.length) { ids.add(child.id); visit(child); } }; visit(tree.root); setOpen(ids); };
  return <section className="panel case-paths" aria-label="How cases unfold">
    <div className="panel-head"><h2>How cases unfold from the start</h2><span className="panel-meta">{tree.cases.toLocaleString("en-US")} cases · {tree.variants.toLocaleString("en-US")} paths</span></div>
    <div className="case-path-summary" role="status">{casePathSummary(tree).map((line, i) => <p key={i}>{line}</p>)}</div>
    {tree.cases < data.trace_count && <p className="model-empty">The paths cover {tree.cases.toLocaleString("en-US")} of {data.trace_count.toLocaleString("en-US")} cases (the log's variant list is cut short).</p>}
    <div className="query-actions"><button className="btn-ghost" onClick={all} disabled={tree.nodes > 5000}>Show every step</button><button className="btn-ghost" onClick={() => setOpen(initiallyOpen(tree))}>Show the main paths</button><button className="btn-ghost" onClick={() => setOpen(new Set(["root"]))}>Show first steps only</button><button className="btn-ghost" onClick={() => downloadQueryBlob(casePathCsv(tree), `${data.dataset.replace(/\.[^.]+(\.gz)?$/i, "")} - paths.csv`)}>Download as CSV</button></div>
    <p className="query-intro">Each line is a step; cases that took the same steps so far share a line. Steps with at least 5% of the cases open at first.</p>
    <ul className="case-path-tree">{rows}</ul>
  </section>;
}

/** Round KS: which cases were waiting between two steps at a moment, and how that changed over time.
 *  `first` is the answer for the busiest moment, `ask` gets another moment's (round PN). */
export function WaitingWork({ first, ask, clock = UTC_CLOCK }: { first: WaitingWorkAnswer; ask: (moment: number, skip: number, signal: AbortSignal) => Promise<WaitingWorkAnswer>; clock?: LogClock }) {
  const [shown, setShown] = useState(first);
  const [moment, setMoment] = useState(first.moment);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const asked = useRef<AbortController | null>(null);
  useEffect(() => { asked.current?.abort(); setShown(first); setMoment(first.moment); setBusy(false); setError(null); }, [first]);
  useEffect(() => () => asked.current?.abort(), []);
  const go = async (next: number, skip = 0) => {
    asked.current?.abort();
    const own = new AbortController();
    asked.current = own;
    setMoment(next); setBusy(true); setError(null);
    try {
      const answer = await ask(next, skip, own.signal);
      if (!own.signal.aborted) setShown(answer);
    } catch (cause) {
      if (!own.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (asked.current === own && !own.signal.aborted) setBusy(false);
    }
  };
  const leftOut = first.leftOut > 0 && <p className="query-intro">{first.leftOut.toLocaleString("en-US")} {first.leftOut === 1 ? "event has" : "events have"} no step or no readable time and {first.leftOut === 1 ? "is" : "are"} left out.</p>;
  if (!first.waits) return <section className="panel"><p className="model-empty">No case waited between two steps: every next step started at the moment the one before finished, or the log has no timestamps.</p>{leftOut}</section>;
  const width = 1000, height = 170, left = 40, right = 10, top = 10, bottom = 30;
  const span = Math.max(first.to - first.from, 1e-6), step = span / first.open.length;
  const most = first.open.reduce((high, open) => Math.max(high, open), 1);
  const x = (time: number) => left + ((time - first.from) / span) * (width - left - right);
  const y = (open: number) => top + (1 - open / most) * (height - top - bottom);
  const at = (i: number) => first.from + (i + 0.5) * step;
  const line = first.open.map((open, i) => `${i ? "L" : "M"}${x(at(i)).toFixed(1)},${y(open).toFixed(1)}`).join(" ");
  const area = `${line} L${x(at(first.open.length - 1)).toFixed(1)},${y(0)} L${x(at(0)).toFixed(1)},${y(0)} Z`;
  const pick = (clientX: number, svg: SVGSVGElement) => { const box = svg.getBoundingClientRect(); const place = (clientX - box.left) / box.width * width; void go(Math.min(first.to, Math.max(first.from, first.from + ((place - left) / (width - left - right)) * span))); };
  const { handOffs } = shown;
  const others = shown.handOffCount - Math.min(6, handOffs.length);
  return <section className="panel waiting-work" aria-label="Waiting work" aria-busy={busy}>
    <div className="panel-head"><h2>Cases waiting between two steps</h2><span className="panel-meta">{momentText(first.from, clock)} — {withCaption(momentText(first.to, clock), clock, true)}</span></div>
    <p className="query-intro">Most cases waited at once: <strong>{first.peak.cases.toLocaleString("en-US")}</strong> on {momentText(first.peak.moment, clock)}{clockZone(clock, first.peak.moment * 1000)}. Click the chart or pick a moment to see which cases were waiting then.</p>
    {leftOut}
    <svg className="waiting-chart" role="img" aria-label="Cases waiting over time" viewBox={`0 0 ${width} ${height}`} onClick={(event) => pick(event.clientX, event.currentTarget)}>
      <path d={area} className="waiting-area" /><path d={line} className="waiting-line" />
      <line x1={left} x2={width - right} y1={y(0)} y2={y(0)} className="waiting-axis" />
      <text x={left - 6} y={y(most) + 4} textAnchor="end" className="waiting-tick">{most >= 100_000 ? `${Math.round(most / 1000)}k` : most.toLocaleString("en-US")}</text><text x={left - 6} y={y(0) + 4} textAnchor="end" className="waiting-tick">0</text>
      <text x={left} y={height - 8} className="waiting-tick">{momentText(first.from, clock).slice(0, 10)}</text><text x={width - right} y={height - 8} textAnchor="end" className="waiting-tick">{momentText(first.to, clock).slice(0, 10)}</text>
      <line x1={x(moment)} x2={x(moment)} y1={top} y2={y(0)} className="waiting-moment" />
    </svg>
    <div className="query-options"><label className="filters-field"><span>{withCaption("Moment", clock)}</span><input type="datetime-local" value={momentInput(moment, clock)} min={momentInput(first.from, clock)} max={momentInput(first.to, clock)} onChange={(event) => { const next = momentFromInput(event.target.value, clock); if (next !== null) void go(next); }} /></label>{moment !== first.peak.moment && <button className="btn-ghost" onClick={() => void go(first.peak.moment)}>Back to the busiest moment</button>}</div>
    {error && <div className="error-banner" role="alert">{error}</div>}
    <p role="status"><strong>{shown.caseCount.toLocaleString("en-US")}</strong> {shown.caseCount === 1 ? "case was" : "cases were"} waiting on {momentText(shown.moment, clock)}{clockZone(clock, shown.moment * 1000)}{handOffs.length ? `, most of them for ${handOffs[0].to} after ${handOffs[0].from} (${handOffs[0].cases.toLocaleString("en-US")})` : ""}.</p>
    {handOffs.length > 1 && <ul className="waiting-handoffs">{handOffs.slice(0, 6).map((group) => <li key={group.from + "\u0000" + group.to}>{group.from} → {group.to}: {group.cases.toLocaleString("en-US")}</li>)}{others > 0 && <li>{others.toLocaleString("en-US")} other {others === 1 ? "hand-off" : "hand-offs"}</li>}</ul>}
    {shown.cases.length > 0 && <div className="query-table-wrap"><table className="activity-table"><thead><tr><th>Case</th><th>Finished</th><th>Waiting for</th><th>Waiting since</th><th>Waited so far</th><th>Whole wait</th></tr></thead><tbody>{shown.cases.map((item, i) => <tr key={shown.skip + i}><td><CaseLink id={item.caseId} from="the waiting work" /></td><td>{item.from}</td><td>{item.to}</td><td>{momentText(item.since, clock)}</td><td>{waitText(shown.moment - item.since)}</td><td>{waitText(item.until - item.since)}</td></tr>)}</tbody></table></div>}
    {shown.caseCount > WAITING_PAGE && <div className="query-actions"><button className="btn-ghost" disabled={busy || !shown.skip} onClick={() => void go(shown.moment, Math.max(0, shown.skip - WAITING_PAGE))}>Previous cases</button><span>{(shown.skip + 1).toLocaleString("en-US")}–{(shown.skip + shown.cases.length).toLocaleString("en-US")} of {shown.caseCount.toLocaleString("en-US")}</span><button className="btn-ghost" disabled={busy || shown.skip + shown.cases.length >= shown.caseCount} onClick={() => void go(shown.moment, shown.skip + WAITING_PAGE)}>Next cases</button></div>}
  </section>;
}
