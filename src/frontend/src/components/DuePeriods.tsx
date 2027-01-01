import { useMemo, useState } from "react";
import { amountText, type ChosenAmount } from "../case-amounts";
import type { ComparisonText } from "../compare";
import { DUE_PART, dueAbout, dueByNameSheet, dueListSheet, dueMostText, dueNames, dueNamesText, duePeriodCases, duePlanSlices, dueSheet, type DueUnit } from "../due-plan";
import type { LogClock } from "../log-clock";
import { BY_STEP, type DueAges, type OpenAges } from "../open-ages";
import type { FlatCases } from "../flat-cases";
import { CaseLink } from "./CaseLink";
import { TableExport } from "./TableExport";
import { useSliced } from "./useSliced";

const Runs = ({ said }: { said: readonly ComparisonText[] }) => <>{said.map((run, at) => typeof run === "string" ? run : <strong key={at}>{run.b}</strong>)}</>;
const count = (value: number) => value.toLocaleString("en-US");
const LISTED = 12, UNIT: Readonly<Record<DueUnit, string>> = { day: "day by day", week: "week by week", month: "month by month" };

/**
 * Round LM-C362: what falls due day by day, week by week or month by month, as whoever plans payments or deliveries reads it: a row for each period, what it
 * adds up to, what that makes with all before it, and whose it is. A click on a row shows its cases, which can be kept.
 */
export function DuePeriods({ ages, due, table, end, clock, amount, by, small, busy, fileBase, onFilterCases, onTable }: {
  ages: OpenAges; due: DueAges; table: FlatCases; end: number; clock: LogClock; amount: ChosenAmount | null;
  /** What the table of ages has as its rows, for whose the cases are. */
  by: { id: string; head: string; nameOf: (at: number) => string | null } | null;
  small: boolean; busy?: boolean; fileBase?: string;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void;
  /** Shows a row for each of `by` and a column for each period on Tables. */
  onTable?: (rows: string, columns: string, show?: "cases" | "total") => void;
}) {
  const [unit, setUnit] = useState<DueUnit | null>(null), [open, setOpen] = useState<string | null>(null);
  const plan = useSliced(() => duePlanSlices(ages, due, end, clock, unit, amount), [ages, due, end, clock, unit, amount?.label, amount?.values], small);
  const worth = amount?.values ?? null, names = useMemo(() => plan && by ? plan.rows.map((row) => dueNames(row, ages.cases, by.nameOf, worth)) : null, [plan, ages, by, worth]);
  if (!plan) return null;
  // Everything of one name says nothing of a period.
  const told = names && new Set(names.flatMap((own) => own.map(({ name }) => name))).size > 1 ? names : null, most = dueMostText(plan), top = plan.rows.reduce((high, row) => Math.max(high, amount ? row.worth : row.at.length), 0);
  const place = plan.rows.findIndex(({ label }) => label === open), picked = plan.rows[place], which = picked?.at.map((at) => ages.cases[at]) ?? [], words = picked && duePeriodCases(plan, picked);
  const nameOf = by?.nameOf ?? (() => null), sheets = () => [dueSheet(plan), ...(told ? [dueByNameSheet(plan, by!.head, ages.cases, nameOf, worth)] : []), dueListSheet(plan, due, { ids: table.ids, cases: ages.cases, end, clock }, told ? by!.head : null, nameOf, worth)];
  return <section className="open-ages due-periods" aria-label={DUE_PART}>
    <div className="timing-table-head"><h3>{DUE_PART}</h3>{fileBase !== undefined && <TableExport file={`${fileBase} - due ${UNIT[plan.unit]}`} label="what falls due when, whose it is and each case by its due date" tables={sheets} />}</div>
    <p className="query-intro">{dueAbout(plan, end, clock)}{most && <>{" "}<Runs said={most} /></>}</p>
    <div className="open-ages-pick">{plan.units.length > 1 && <label>Show it{" "}<select value={plan.unit} onChange={(event) => { setUnit(event.target.value as DueUnit); setOpen(null); }}>{plan.units.map((own) => <option key={own} value={own}>{UNIT[own]}</option>)}</select></label>}
      {onTable && told && (by!.id === BY_STEP || table.columns?.has(by!.id)) && <button type="button" className="link-button" title={`A table with a row for each “${by!.head}” and a column for each period`} onClick={() => onTable(by!.id, `due:${plan.unit}`, amount ? "total" : "cases")}>{by!.head} by {plan.unit} on Tables</button>}</div>
    <div className="activity-table-scroll cross-scroll cross-table"><table className="activity-table compare-every" aria-label={DUE_PART}>
      <thead><tr><th>Due</th><th className="num">Cases</th>{plan.amount && <><th className="num compare-time">{plan.amount}</th><th className="num compare-time">By then in all</th></>}{told && <th>{by!.head}</th>}</tr></thead>
      <tbody>{plan.rows.map((row, at) => {
        const size = amount ? row.worth : row.at.length, shade = size > 0 && top > 0 ? { background: `color-mix(in srgb, var(--copper) ${Math.round(4 + size / top * 34)}%, transparent)` } : undefined;
        return <tr key={row.label} className={row.kind === "over" ? "due-over" : undefined}><td className="compare-label">{row.label}</td>
          <td className="num" style={amount ? undefined : shade}>{row.at.length ? <button type="button" className="cross-cell" aria-pressed={open === row.label} title={`Show the ${duePeriodCases(plan, row)}`} onClick={() => setOpen(open === row.label ? null : row.label)}>{count(row.at.length)}</button> : "–"}</td>
          {plan.amount && <><td className="num" style={shade}>{row.at.length ? amountText(row.worth) : "–"}</td><td className="num">{amountText(row.byThen)}</td></>}
          {told && <td className="due-names">{dueNamesText(told[at], Boolean(amount))}</td>}</tr>;
      })}</tbody></table></div>
    {picked && which.length > 0 && <div className="cross-bar" role="status">
      <p><strong>{words!.charAt(0).toUpperCase() + words!.slice(1)}</strong>: {count(which.length)}{plan.amount && `, ${amountText(picked.worth)} in “${plan.amount}”`}. <span>{which.slice(0, LISTED).map((index, at) => <span key={index}>{at > 0 && ", "}<CaseLink id={table.ids[index]} from={`the ${words}`} /></span>)}{which.length > LISTED && ` and ${count(which.length - LISTED)} more`}</span></p>
      <span className="query-actions">{onFilterCases && which.length < table.ids.length && <button type="button" className="btn-open" disabled={busy} title="Filter the log to these cases, on every view" onClick={() => onFilterCases(which.map((index) => table.ids[index]), true, words!)}>Keep only {which.length === 1 ? "this case" : `these ${count(which.length)} cases`}</button>}
        <button type="button" className="btn-ghost" onClick={() => setOpen(null)}>Close</button></span></div>}
  </section>;
}
