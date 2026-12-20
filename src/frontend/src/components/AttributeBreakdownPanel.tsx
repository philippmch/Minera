import { useMemo, useState } from "react";
import {
  attributeBreakdowns, breakdownTable, columnSteps, dueDateRows, dueDateTable, PERIOD_KEEP_VALUES, type AttributeBreakdown, type AttributeValueRow, type BreakdownFilterRequest,
} from "../attribute-breakdown";
import { formatDuration, type Trace } from "../types";
import { TableExport } from "./TableExport";

const count = (value: number) => value.toLocaleString("en-US");
const share = (part: number, whole: number) => {
  if (whole <= 0) return "—";
  const value = (part / whole) * 100;
  return `${value >= 10 || value === 0 ? Math.round(value) : Math.round(value * 10) / 10}%`;
};

/** The column and step picked last (kept while the panel is shown again for the filtered log). */
const remembered: { picked: string | null; step: number | null } = { picked: null, step: null };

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
  // Round LM-C17: the column (and step) read stay picked when a Keep re-filters the log.
  const [picked, setPickedState] = useState<string | null>(() => remembered.picked);
  const setPicked = (id: string | null) => { remembered.picked = id; setPickedState(id); };
  const [all, setAll] = useState(false);
  // Round LM-C16: a column that changes within cases (a team, a channel per step) read for one step.
  const [step, setStepState] = useState<number | null>(() => remembered.step);
  const setStep = (value: number | null) => { remembered.step = value; setStepState(value); };
  const whole = breakdowns.find((item) => `${item.level}:${item.key}` === picked) ?? breakdowns[0];
  const steps = useMemo(() => whole && whole.level === "event" && !whole.perCase ? columnSteps(traces, whole.key) : [], [traces, whole]);
  const stepShown = step !== null && steps.some((item) => item.activity === step) ? step : null;
  const stepped = useMemo(() => whole && stepShown !== null ? attributeBreakdowns(traces, { key: whole.key, activity: stepShown })[0] ?? null : null, [traces, whole, stepShown]);
  // Round LM-C17: a date per case read as a deadline (met or missed by the case's last event).
  const due = useMemo(() => whole && whole.dates ? dueDateRows(traces, whole) : null, [traces, whole]);
  if (breakdowns.length === 0 || !whole) return null;
  const entry = stepped ?? whole;
  const stepName = stepShown !== null ? activities[stepShown] ?? `step ${stepShown + 1}` : null;
  const total = traces.length;
  // Round LM-C17: on one step's view Keep and Leave out decide by that step's events only.
  const filterable = onFilter;
  const send = (row: AttributeValueRow, keep: boolean) => onFilter?.({ key: entry.key, level: entry.level, keep, row, shown: traces, ...(stepName !== null && stepShown !== null ? { activity: stepName, activityIndex: stepShown } : {}) });
  const keepBlocked = (row: AttributeValueRow) => row.cases === total ? "Every case has it"
    : row.band && stepName !== null ? `Ranges keep cases by a value on any step: pick “every step” to keep or leave out ${row.label}`
    : row.period && row.period.members.length > PERIOD_KEEP_VALUES ? `${count(row.period.members.length)} different dates in ${row.label}: too many to filter by (at most ${count(PERIOD_KEEP_VALUES)})` : null;
  const casesWith = (row: AttributeValueRow) => stepName !== null ? `cases where “${stepName}” had ${entry.key} ${valueText(row)}` : `cases with ${entry.key} ${valueText(row)}`;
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
            tables={() => [breakdownTable(entry, total, stepName), ...(due && stepName === null ? [dueDateTable(entry.key, due, total)] : []), ...breakdowns.filter((other) => other !== whole && other.values.length > 0).map((other) => breakdownTable(other, total))]} />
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
        {stepName !== null && onFilter && ` Keep and Leave out pick the cases by what “${stepName}” had.`}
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
                        title={keepBlocked(row) ?? `Keep only the ${count(row.cases)} ${casesWith(row)}`}
                        onClick={() => send(row, true)}>Keep</button>
                      <button type="button" className="btn-ghost" disabled={busy || keepBlocked(row) !== null}
                        title={keepBlocked(row) ?? `Leave out the ${count(row.cases)} ${casesWith(row)}`}
                        onClick={() => send(row, false)}>Leave out</button>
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
      {due && stepName === null && (
        <div className="attribute-breakdown-due">
          <p className="filters-hint">
            {entry.key} as each case's deadline: {count(due[0].cases)} case{due[0].cases === 1 ? "" : "s"} ended by it, {count(due[1].cases)} after it
            {due[1].cases > 0 && due[1].lateBy !== null && due[1].lateBy !== undefined ? ` (typically ${formatDuration(due[1].lateBy)} late)` : ""}.
            {" "}Each case's last event, on the log's clock, against the date as written (a date alone counts until the end of its day).
          </p>
          <div className="activity-table-scroll">
            <table className="activity-table attribute-breakdown-table">
              <thead>
                <tr><th>Against {entry.key}</th><th className="num">Cases</th><th className="num">Share</th><th className="num">Median duration</th><th className="num">Mean duration</th><th className="num">Typically late by</th>{filterable && <th aria-label="Filter" />}</tr>
              </thead>
              <tbody>
                {due.map((row) => (
                  <tr key={row.value}>
                    <td className="attribute-breakdown-value">{row.label}</td>
                    <td className="num">{count(row.cases)}</td>
                    <td className="num">{share(row.cases, total)}</td>
                    <td className="num">{formatDuration(row.median)}</td>
                    <td className="num">{formatDuration(row.mean)}</td>
                    <td className="num">{row.value === "after" ? formatDuration(row.lateBy ?? null) : "—"}</td>
                    {filterable && (
                      <td className="attribute-breakdown-actions">
                        <button type="button" className="btn-ghost" disabled={busy || row.cases === 0 || row.cases === total}
                          title={row.cases === total ? "Every case is in it" : `Keep only the ${count(row.cases)} ${row.picked!.text}`}
                          onClick={() => onFilter?.({ key: entry.key, level: entry.level, keep: true, row })}>Keep</button>
                        <button type="button" className="btn-ghost" disabled={busy || row.cases === 0 || row.cases === total}
                          title={row.cases === total ? "Every case is in it" : `Leave out the ${count(row.cases)} ${row.picked!.text}`}
                          onClick={() => onFilter?.({ key: entry.key, level: entry.level, keep: false, row })}>Leave out</button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
