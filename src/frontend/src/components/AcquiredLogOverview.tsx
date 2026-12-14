import {acquiredLogSummary} from "../acquired-log-summary";

const when = (value: string | null) => value ? value.replace("T", " ").replace(/(\.\d+)?(Z|[+-]\d\d:\d\d)$/, "") : "—";

/** What an acquisition produced, in plain numbers, with the button that opens it in Minera. */
export function AcquiredLogOverview({log, connector, source, disabled, onOpen}: {log: unknown; connector: string; source: string; disabled: boolean; onOpen?: () => void}) {
  const summary = acquiredLogSummary(log);
  if (!summary) return null;
  const top = summary.activities.slice(0, 8);
  return <section className="panel acquired-log-overview" aria-label="Acquired event log">
    <div className="panel-head"><h2>Acquired event log</h2><span className="panel-meta">{connector} · {source}</span></div>
    {summary.events === 0
      ? <p role="status">The source held no events this connector reads. Check that the file is the right kind (for example a copied Chrome "History" or Firefox "places.sqlite" database) and not empty.</p>
      : <>
        <div className="kpis">
          <div className="kpi"><div className="kpi-value">{summary.cases.toLocaleString("en-US")}</div><div className="kpi-label">{summary.cases === 1 ? "case" : "cases"}</div></div>
          <div className="kpi"><div className="kpi-value">{summary.events.toLocaleString("en-US")}</div><div className="kpi-label">events</div></div>
          <div className="kpi"><div className="kpi-value">{summary.activities.length.toLocaleString("en-US")}</div><div className="kpi-label">activities</div></div>
          {summary.resources > 0 && <div className="kpi"><div className="kpi-value">{summary.resources.toLocaleString("en-US")}</div><div className="kpi-label">resources</div></div>}
        </div>
        <p>From {when(summary.first)} to {when(summary.last)}.{summary.cases === 1 && summary.events > 1 ? " All events belong to one case." : ""}</p>
        {onOpen && <div className="query-actions"><button className="btn-open" disabled={disabled} onClick={onOpen}>Open acquired log in Minera</button></div>}
        <h3>Most frequent activities</h3>
        <table className="csv-picker-preview"><thead><tr><th>Activity</th><th>Events</th></tr></thead><tbody>{top.map(item => <tr key={item.name}><td>{item.name || "(empty)"}</td><td>{item.count.toLocaleString("en-US")}</td></tr>)}</tbody></table>
        <h3>First events</h3>
        <div className="table-scroll"><table className="csv-picker-preview"><thead><tr><th>Case</th><th>Activity</th><th>Time</th>{summary.resources > 0 && <th>Resource</th>}</tr></thead><tbody>{summary.sample.map((row, index) => <tr key={index}><td>{row.case_id}</td><td>{row.activity}</td><td>{when(row.timestamp)}</td>{summary.resources > 0 && <td>{row.resource}</td>}</tr>)}</tbody></table></div>
      </>}
  </section>;
}
