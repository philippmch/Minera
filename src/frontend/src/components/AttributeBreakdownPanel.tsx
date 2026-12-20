import { useMemo, useState } from "react";
import {
  attributeBreakdowns, breakdownTable, columnSteps, PERIOD_KEEP_VALUES, type AttributeBreakdown, type AttributeValueRow, type BreakdownFilterRequest,
} from "../attribute-breakdown";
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
export function AttributeBreakdownPanel({ traces, activities = [], onFilter, busy = false, fileBase }: {
  traces: readonly Trace[];
  /** The log's activity names (events refer to them by index). */
  activities?: readonly string[];
  onFilter?: (request: BreakdownFilterRequest) => void;
  busy?: boolean;
  fileBase?: string;
}) {
  const breakdowns = useMemo(() => attributeBreakdowns(traces), [traces]);
  const [picked, setPicked] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  // Round LM-C16: a column that changes within cases (a team, a channel per step) read for one step.
  const [step, setStep] = useState<number | null>(null);
  const whole = breakdowns.find((item) => `${item.level}:${item.key}` === picked) ?? breakdowns[0];
  const steps = useMemo(() => whole && whole.level === "event" && !whole.perCase ? columnSteps(traces, whole.key) : [], [traces, whole]);
  const stepShown = step !== null && steps.some((item) => item.activity === step) ? step : null;
  const stepped = useMemo(() => whole && stepShown !== null ? attributeBreakdowns(traces, { key: whole.key, activity: stepShown })[0] ?? null : null, [traces, whole, stepShown]);
  if (breakdowns.length === 0 || !whole) return null;
  const entry = stepped ?? whole;
  const stepName = stepShown !== null ? activities[stepShown] ?? `step ${stepShown + 1}` : null;
  const total = traces.length;
  // Keep and Leave out pick whole cases by a value on any step; on one step's view they would keep more than the row counts.
  const filterable = stepShown === null ? onFilter : undefined;
  const keepBlocked = (row: AttributeValueRow) => row.cases === total ? "Every case has it"
    : row.period && row.period.members.length > PERIOD_KEEP_VALUES ? `${count(row.period.members.length)} different dates in ${row.label}: too many to filter by (at most ${count(PERIOD_KEEP_VALUES)})` : null;
  // A year of months reads whole.
  const shownRows = entry.datePeriod ? 12 : SHOWN;
  const valueText = (row: AttributeValueRow) => row.band || row.period ? `in ${row.label}` : `“${row.label}”`;
  return (
    <section className="panel attribute-breakdown reveal" aria-label="Cases by attribute">
      <div className="panel-head">
        <h2>Cases by attribute</h2>
        <span className="panel-meta">{count(breakdowns.length)} column{breakdowns.length === 1 ? "" : "s"} besides case, activity, time and resource</span>
        {entry.values.length > 0 && (
          <TableExport label={`the cases by ${entry.key}`} file={`${fileBase ?? "log"} - by ${entry.key}`}
            tables={() => [breakdownTable(entry, total, stepName), ...breakdowns.filter((other) => other !== whole && other.values.length > 0).map((other) => breakdownTable(other, total))]} />
        )}
      </div>
      <div className="filter-chips attribute-breakdown-keys" role="tablist" aria-label="Column">
        {breakdowns.map((item) => {
          const id = `${item.level}:${item.key}`;
          const current = item === whole;
          return (
            <button key={id} type="button" role="tab" aria-selected={current} className={current ? "filter-chip active" : "filter-chip"} onClick={() => { setPicked(id); setAll(false); setStep(null); }}
              title={`${item.key}: ${count(item.distinct)} different value${item.distinct === 1 ? "" : "s"} in ${count(item.cases)} cases (${scopeText(item)})`}>
              {item.key}<span className="attribute-breakdown-distinct">{count(item.distinct)}</span>
            </button>
          );
        })}
      </div>
      {steps.length > 1 && (
        <label className="attribute-breakdown-step">
          <span>On</span>
          <select value={stepShown ?? ""} onChange={(event) => { setStep(event.target.value === "" ? null : Number(event.target.value)); setAll(false); }}
            aria-label={`Step to read ${whole.key} on`}>
            <option value="">every step</option>
            {steps.map((item) => <option key={item.activity} value={item.activity}>{activities[item.activity] ?? `step ${item.activity + 1}`} ({count(item.events)} events)</option>)}
          </select>
        </label>
      )}
      <p className="filters-hint">
        {stepName !== null
          ? <>{entry.key} on “{stepName}”: {count(entry.distinct)} different value{entry.distinct === 1 ? "" : "s"} in the {count(entry.cases)} cases with that step. Each row counts the cases where “{stepName}” had the value; durations are of the whole case.</>
          : <>{entry.key}: {count(entry.distinct)} different value{entry.distinct === 1 ? "" : "s"} in {count(entry.cases)} of {count(total)} cases ({scopeText(entry)})
            {entry.values.length > 0 && entry.values[0].band ? ", grouped into ranges of about as many cases each."
              : entry.datePeriod ? `, dates counted per ${entry.datePeriod} they fall in (as written, on their own clock).` : "."}
            {entry.values.length === 0 && (entry.dates ? " These are dates, different in most cases, so the cases are not broken down by them." : " Too many different values to break the cases down by it (an id or free text).")}
            {steps.length > 1 && " Pick a step to see which values it had."}</>}
        {stepName !== null && onFilter && " Keep and Leave out work on every step: pick “every step” to use them."}
      </p>
      {entry.values.length > 0 && (
        <div className="activity-table-scroll">
          <table className="activity-table attribute-breakdown-table">
            <thead>
              <tr><th>{entry.key}</th><th className="num">Cases</th><th className="num">Share</th><th className="num">Events</th><th className="num">Median duration</th><th className="num">Mean duration</th>{filterable && <th aria-label="Filter" />}</tr>
            </thead>
            <tbody>
              {(all ? entry.values : entry.values.slice(0, shownRows)).map((row) => (
                <tr key={row.value} className={row.period ? "attribute-breakdown-period" : undefined}>
                  <td className="attribute-breakdown-value">{row.label}</td>
                  <td className="num">{count(row.cases)}</td>
                  <td className="num">{share(row.cases, total)}</td>
                  <td className="num">{count(row.events)}</td>
                  <td className="num">{formatDuration(row.median)}</td>
                  <td className="num">{formatDuration(row.mean)}</td>
                  {filterable && (
                    <td className="attribute-breakdown-actions">
                      <button type="button" className="btn-ghost" disabled={busy || keepBlocked(row) !== null}
                        title={keepBlocked(row) ?? `Keep only the ${count(row.cases)} cases with ${entry.key} ${valueText(row)}`}
                        onClick={() => filterable({ key: entry.key, level: entry.level, keep: true, row })}>Keep</button>
                      <button type="button" className="btn-ghost" disabled={busy || keepBlocked(row) !== null}
                        title={keepBlocked(row) ?? `Leave out the ${count(row.cases)} cases with ${entry.key} ${valueText(row)}`}
                        onClick={() => filterable({ key: entry.key, level: entry.level, keep: false, row })}>Leave out</button>
                    </td>
                  )}
                </tr>
              ))}
              {!all && entry.values.length > shownRows && (
                <tr className="attribute-breakdown-more"><td colSpan={filterable ? 7 : 6}>
                  <button type="button" className="btn-ghost" onClick={() => setAll(true)}>Show all {count(entry.values.length)} values</button>
                </td></tr>
              )}
              {(all || entry.values.length <= shownRows) && entry.more && (
                <tr className="attribute-breakdown-more"><td colSpan={filterable ? 7 : 6}>{entry.datePeriod
                  ? <>{count(entry.more.values)} value{entry.more.values === 1 ? "" : "s"} that {entry.more.values === 1 ? "is" : "are"} not a date ({count(entry.more.cases)} cases)</>
                  : <>{count(entry.more.values)} more value{entry.more.values === 1 ? "" : "s"} with fewer cases ({count(entry.more.cases)} cases in all)</>}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
