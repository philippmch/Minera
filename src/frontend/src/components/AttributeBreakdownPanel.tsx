import { useMemo, useState } from "react";
import { attributeBreakdowns, breakdownTable, type AttributeBreakdown, type BreakdownFilterRequest } from "../attribute-breakdown";
import { formatDuration, type Trace } from "../types";
import { TableExport } from "./TableExport";

const count = (value: number) => value.toLocaleString("en-US");
const share = (part: number, whole: number) => {
  if (whole <= 0) return "—";
  const value = (part / whole) * 100;
  return `${value >= 10 || value === 0 ? Math.round(value) : Math.round(value * 10) / 10}%`;
};

/** Values shown before "Show all". */
const SHOWN = 8;

const scopeText = (entry: AttributeBreakdown) => entry.level === "case" ? "case attribute" : entry.perCase ? "one value per case" : "changes within cases";

/**
 * Round LM-C15: the Event log's other columns by value (cases, share, events,
 * typical duration), each value keeping or leaving out its cases in a click.
 */
export function AttributeBreakdownPanel({ traces, onFilter, busy = false, fileBase }: {
  traces: readonly Trace[];
  onFilter?: (request: BreakdownFilterRequest) => void;
  busy?: boolean;
  fileBase?: string;
}) {
  const breakdowns = useMemo(() => attributeBreakdowns(traces), [traces]);
  const [picked, setPicked] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  if (breakdowns.length === 0) return null;
  const entry = breakdowns.find((item) => `${item.level}:${item.key}` === picked) ?? breakdowns[0];
  const total = traces.length;
  return (
    <section className="panel attribute-breakdown reveal" aria-label="Cases by attribute">
      <div className="panel-head">
        <h2>Cases by attribute</h2>
        <span className="panel-meta">{count(breakdowns.length)} column{breakdowns.length === 1 ? "" : "s"} besides case, activity, time and resource</span>
        {entry.values.length > 0 && (
          <TableExport label={`the cases by ${entry.key}`} file={`${fileBase ?? "log"} - by ${entry.key}`}
            tables={() => [breakdownTable(entry, total), ...breakdowns.filter((other) => other !== entry && other.values.length > 0).map((other) => breakdownTable(other, total))]} />
        )}
      </div>
      <div className="filter-chips attribute-breakdown-keys" role="tablist" aria-label="Column">
        {breakdowns.map((item) => {
          const id = `${item.level}:${item.key}`;
          const current = item === entry;
          return (
            <button key={id} type="button" role="tab" aria-selected={current} className={current ? "filter-chip active" : "filter-chip"} onClick={() => { setPicked(id); setAll(false); }}
              title={`${item.key}: ${count(item.distinct)} different value${item.distinct === 1 ? "" : "s"} in ${count(item.cases)} cases (${scopeText(item)})`}>
              {item.key}<span className="attribute-breakdown-distinct">{count(item.distinct)}</span>
            </button>
          );
        })}
      </div>
      <p className="filters-hint">
        {entry.key}: {count(entry.distinct)} different value{entry.distinct === 1 ? "" : "s"} in {count(entry.cases)} of {count(total)} cases ({scopeText(entry)})
        {entry.values.length > 0 && entry.values[0].band ? ", grouped into ranges of about as many cases each." : "."}
        {entry.values.length === 0 && (entry.dates ? " These are dates, different in most cases, so the cases are not broken down by them." : " Too many different values to break the cases down by it (an id or free text).")}
      </p>
      {entry.values.length > 0 && (
        <div className="activity-table-scroll">
          <table className="activity-table attribute-breakdown-table">
            <thead>
              <tr><th>{entry.key}</th><th className="num">Cases</th><th className="num">Share</th><th className="num">Events</th><th className="num">Median duration</th><th className="num">Mean duration</th>{onFilter && <th aria-label="Filter" />}</tr>
            </thead>
            <tbody>
              {(all ? entry.values : entry.values.slice(0, SHOWN)).map((row) => (
                <tr key={row.value}>
                  <td className="attribute-breakdown-value">{row.label}</td>
                  <td className="num">{count(row.cases)}</td>
                  <td className="num">{share(row.cases, total)}</td>
                  <td className="num">{count(row.events)}</td>
                  <td className="num">{formatDuration(row.median)}</td>
                  <td className="num">{formatDuration(row.mean)}</td>
                  {onFilter && (
                    <td className="attribute-breakdown-actions">
                      <button type="button" className="btn-ghost" disabled={busy || row.cases === total}
                        title={row.cases === total ? "Every case has it" : `Keep only the ${count(row.cases)} cases with ${entry.key} ${row.band ? `from ${row.label}` : `“${row.label}”`}`}
                        onClick={() => onFilter({ key: entry.key, level: entry.level, keep: true, row })}>Keep</button>
                      <button type="button" className="btn-ghost" disabled={busy || row.cases === total}
                        title={row.cases === total ? "Every case has it" : `Leave out the ${count(row.cases)} cases with ${entry.key} ${row.band ? `from ${row.label}` : `“${row.label}”`}`}
                        onClick={() => onFilter({ key: entry.key, level: entry.level, keep: false, row })}>Leave out</button>
                    </td>
                  )}
                </tr>
              ))}
              {!all && entry.values.length > SHOWN && (
                <tr className="attribute-breakdown-more"><td colSpan={onFilter ? 7 : 6}>
                  <button type="button" className="btn-ghost" onClick={() => setAll(true)}>Show all {count(entry.values.length)} values</button>
                </td></tr>
              )}
              {(all || entry.values.length <= SHOWN) && entry.more && (
                <tr className="attribute-breakdown-more"><td colSpan={onFilter ? 7 : 6}>{count(entry.more.values)} more value{entry.more.values === 1 ? "" : "s"} with fewer cases ({count(entry.more.cases)} cases in all)</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
