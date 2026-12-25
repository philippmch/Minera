import { useEffect, useMemo, useState, type ReactNode } from "react";
import { CaseLink } from "./CaseLink";
import { type IntervalTreeResult } from "../types";
import { clockZone, UTC_CLOCK, withCaption, type LogClock } from "../log-clock";
import { downloadQueryBlob } from "../log-query";
import { casePathTree, initiallyOpen, casePathSummary, casePathCsv, sharePercent, waitingAt, waitingHandOffs, waitingOverTime, waitText, momentText, momentInput, momentFromInput, type PathNode } from "../case-paths";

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

/** Round KS: which cases were waiting between two steps at a moment, and how that changed over time. */
export function WaitingWork({ result, clock = UTC_CLOCK }: { result: IntervalTreeResult; clock?: LogClock }) {
  const curve = useMemo(() => waitingOverTime(result), [result]);
  const [moment, setMoment] = useState(curve.peak.time);
  const [page, setPage] = useState(0);
  useEffect(() => { setMoment(curve.peak.time); setPage(0); }, [curve]);
  const waiting = useMemo(() => waitingAt(result, moment), [result, moment]);
  const handOffs = useMemo(() => waitingHandOffs(waiting), [waiting]);
  if (!curve.points.length) return <section className="panel"><p className="model-empty">No case waited between two steps: every next step started at the moment the one before finished, or the log has no timestamps.</p></section>;
  const width = 1000, height = 170, left = 40, right = 10, top = 10, bottom = 30;
  const most = Math.max(1, ...curve.points.map((point) => point.open));
  const x = (time: number) => left + ((time - curve.min) / Math.max(1, curve.max - curve.min)) * (width - left - right);
  const y = (open: number) => top + (1 - open / most) * (height - top - bottom);
  const line = curve.points.map((point, i) => `${i ? "L" : "M"}${x(point.time).toFixed(1)},${y(point.open).toFixed(1)}`).join(" ");
  const area = `${line} L${x(curve.points[curve.points.length - 1].time).toFixed(1)},${y(0)} L${x(curve.points[0].time).toFixed(1)},${y(0)} Z`;
  const pick = (clientX: number, svg: SVGSVGElement) => { const box = svg.getBoundingClientRect(); const ratio = (clientX - box.left) / box.width * width; const time = curve.min + ((ratio - left) / (width - left - right)) * (curve.max - curve.min); setMoment(Math.min(curve.max, Math.max(curve.min, time))); setPage(0); };
  const shown = waiting.slice(page * 25, page * 25 + 25);
  return <section className="panel waiting-work" aria-label="Waiting work">
    <div className="panel-head"><h2>Cases waiting between two steps</h2><span className="panel-meta">{momentText(curve.min, clock)} — {withCaption(momentText(curve.max, clock), clock, true)}</span></div>
    <p className="query-intro">Most cases waited at once: <strong>{curve.peak.open.toLocaleString("en-US")}</strong> on {momentText(curve.peak.time, clock)}{clockZone(clock, curve.peak.time * 1000)}. Click the chart or pick a moment to see which cases were waiting then.</p>
    <svg className="waiting-chart" role="img" aria-label="Cases waiting over time" viewBox={`0 0 ${width} ${height}`} onClick={(event) => pick(event.clientX, event.currentTarget)}>
      <path d={area} className="waiting-area" /><path d={line} className="waiting-line" />
      <line x1={left} x2={width - right} y1={y(0)} y2={y(0)} className="waiting-axis" />
      <text x={left - 6} y={y(most) + 4} textAnchor="end" className="waiting-tick">{most.toLocaleString("en-US")}</text><text x={left - 6} y={y(0) + 4} textAnchor="end" className="waiting-tick">0</text>
      <text x={left} y={height - 8} className="waiting-tick">{momentText(curve.min, clock).slice(0, 10)}</text><text x={width - right} y={height - 8} textAnchor="end" className="waiting-tick">{momentText(curve.max, clock).slice(0, 10)}</text>
      <line x1={x(moment)} x2={x(moment)} y1={top} y2={y(0)} className="waiting-moment" />
    </svg>
    <div className="query-options"><label className="filters-field"><span>{withCaption("Moment", clock)}</span><input type="datetime-local" value={momentInput(moment, clock)} min={momentInput(curve.min, clock)} max={momentInput(curve.max, clock)} onChange={(event) => { const next = momentFromInput(event.target.value, clock); if (next !== null) { setMoment(next); setPage(0); } }} /></label></div>
    <p role="status"><strong>{waiting.length.toLocaleString("en-US")}</strong> {waiting.length === 1 ? "case was" : "cases were"} waiting on {momentText(moment, clock)}{clockZone(clock, moment * 1000)}{handOffs.length ? `, most of them for ${handOffs[0].to} after ${handOffs[0].from} (${handOffs[0].cases.toLocaleString("en-US")})` : ""}.</p>
    {handOffs.length > 1 && <ul className="waiting-handoffs">{handOffs.slice(0, 6).map((group) => <li key={group.from + "\u0000" + group.to}>{group.from} → {group.to}: {group.cases.toLocaleString("en-US")}</li>)}{handOffs.length > 6 && <li>{handOffs.length - 6} other hand-offs</li>}</ul>}
    {waiting.length > 0 && <div className="query-table-wrap"><table className="activity-table"><thead><tr><th>Case</th><th>Finished</th><th>Waiting for</th><th>Waiting since</th><th>Waited so far</th><th>Whole wait</th></tr></thead><tbody>{shown.map((item) => <tr key={item.index}><td><CaseLink id={item.interval.case_id} from="the waiting work" /></td><td>{item.interval.source_activity}</td><td>{item.interval.target_activity}</td><td>{momentText(item.interval.start, clock)}</td><td>{waitText(item.waitedSoFar)}</td><td>{waitText(item.totalWait)}</td></tr>)}</tbody></table></div>}
    {waiting.length > 25 && <div className="query-actions"><button className="btn-ghost" disabled={!page} onClick={() => setPage((p) => p - 1)}>Previous cases</button><span>{page * 25 + 1}–{Math.min(waiting.length, page * 25 + 25)} of {waiting.length.toLocaleString("en-US")}</span><button className="btn-ghost" disabled={(page + 1) * 25 >= waiting.length} onClick={() => setPage((p) => p + 1)}>Next cases</button></div>}
  </section>;
}
