import { useMemo, useState } from "react";
import { amountKind, amountText, type ChosenAmount } from "../case-amounts";
import type { ComparisonText } from "../compare";
import { AGE_PART, ageChoiceSlices, ageNames, ageSheet, ageTableSlices, ageWords, bandsFrom, begunBeforeText, BY_LAST, BY_STEP, creditsText, daysPassed, dueSoonCases, dueSoonText, FEWEST_OPEN, firstFrom, olderCases, olderKindSlices, olderText, openAgeSlices, outsideDue, pastDue, pastDueCases, pastDueText, type AgeFrom, type AgeRow } from "../open-ages";
import type { LogClock } from "../log-clock";
import type { LogCases } from "../over-time";
import { known } from "../slices";
import type { Trace } from "../types";
import { namedWithUnit } from "../unit-words";
import { CaseLink } from "./CaseLink";
import { DuePeriods } from "./DuePeriods";
import { TableExport } from "./TableExport";
import { useSliced } from "./useSliced";

const Runs = ({ said }: { said: readonly ComparisonText[] }) => <>{said.map((run, at) => typeof run === "string" ? run : <strong key={at}>{run.b}</strong>)}</>;
const count = (value: number) => value.toLocaleString("en-US");
/** Rows before "Show all", and cases named of a cell. */
const SHOWN = 12, LISTED = 12;

/**
 * Round LM-C359: the open cases by how old they are, as whoever follows a list of open orders or tickets reads it: a row for each step (or supplier,
 * or team), a column for each range of days. Round LM-C360: where they are due by a day, by how far they are past it. A click on a number shows which cases they are.
 */
export function OpenAges({ open, cases, traces, clock, amount, begunBefore, small, busy, fileBase, onFilterCases, onTable }: {
  /** The open cases by their places. */
  open: readonly number[]; cases: LogCases; traces: readonly Trace[]; /** The log's, for the days they are due by. */ clock?: LogClock; amount: ChosenAmount | null;
  /** The cases that were already running when the log begins. */
  begunBefore?: readonly string[];
  small: boolean; busy?: boolean; fileBase?: string;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void;
  /** Shows the same on Tables, to set it up further. */
  onTable?: (rows: string, columns: string, show?: "cases" | "total") => void;
}) {
  const { table, end } = cases, [by, setBy] = useState<string | null>(null), [picking, setFrom] = useState<AgeFrom | null>(null), [worth, setWorth] = useState(false), [all, setAll] = useState(false), [cell, setCell] = useState<readonly [row: string | null, band: number] | null>(null);
  const ages = useSliced(() => openAgeSlices(table, open, end, clock), [table, open, end, clock], small);
  // What was picked of another log, or before a filter left none of these cases past that day, is not there any more.
  const from: AgeFrom = !ages ? "began" : picking && (picking === "began" || picking === "touched" || daysPassed(ages).some((due) => due.from === picking)) ? picking : firstFrom(ages);
  const bands = useMemo(() => ages && bandsFrom(ages, from), [ages, from]);
  const choices = useSliced(() => ages ? ageChoiceSlices(table, traces, ages) : known(null), [ages, table, traces], small);
  const older = useSliced(() => ages && bands ? from === "touched" ? olderKindSlices(table, ages, bandsFrom(ages, "began")) : olderKindSlices(table, ages, bands, from) : known(null), [ages, bands, from, table], small);
  const adds = amount && !amount.difference ? amount : null, own = choices?.find(({ id }) => id === by) ?? choices?.[0];
  const counted = useSliced(() => ages && bands && own ? ageTableSlices(ages, from, bands, ageNames(own.id, table, traces, ages), adds?.values ?? null) : known(null), [ages, bands, own?.id, from, table, traces, adds?.values], small);
  const before = useMemo(() => { const ids = new Set(begunBefore); return ids.size ? open.filter((index) => ids.has(table.ids[index])).length : 0; }, [begunBefore, open, table]);
  // Round LM-C362: whose the cases are that fall due: the customers, unless other rows were picked.
  const told = (by === null ? choices?.find(({ party }) => party) : undefined) ?? own, whose = useMemo(() => ages && told ? { id: told.id, head: told.head, nameOf: ageNames(told.id, table, traces, ages) } : null, [ages, told?.id, told?.head, table, traces]);
  if (!ages || !bands || !choices || !counted || !own || ages.cases.length < FEWEST_OPEN || !(["began", "touched"] as const).some((way) => bandsFrom(ages, way).length > 1) && !daysPassed(ages).length) return null;
  // A case of one step began with its last one.
  const steps = ages.began.some((began, at) => began !== ages.touched[at]), past = pastDue(ages, from, counted, adds?.label ?? null), dues = daysPassed(ages), outside = past ? [creditsText(past), outsideDue(past.due)].filter(Boolean).join(" ") : "";
  const { rows, all: every } = counted, shown = all || rows.length <= SHOWN + 2 ? rows : rows.slice(0, SHOWN), money = worth && adds ? adds : null, most = rows.reduce((top, row) => Math.max(top, ...(money ? row.worth! : row.bands.map((held) => held.length))), 0);
  const sum = (row: AgeRow) => money ? row.worth!.reduce((total, one) => total + one, 0) : row.cases, text = (value: number) => value ? money ? amountText(value) : count(value) : "–";
  const picked = cell && (cell[0] === null ? every : rows.find(({ name }) => name === cell[0])), which = picked && cell ? cell[1] < 0 ? picked.bands.flat() : picked.bands[cell[1]] ?? [] : [];
  const words = picked && cell ? `open cases ${[cell[0] === null ? "" : picked.none ? `without a value in “${own.label}”` : own.id === BY_STEP ? `at “${picked.name}”` : own.id === BY_LAST ? own.label === "person" ? `of ${picked.name}` : `whose last step “${picked.name}” did` : `with ${own.label} “${picked.name}”`, cell[1] < 0 ? "" : ageWords(from, counted.bands[cell[1]].label)].filter(Boolean).join(" ")}` : "";
  const button = (name: string | null, band: number, value: number, label: string) => value ? <button type="button" className="cross-cell" aria-pressed={cell?.[0] === name && cell[1] === band} title={label} onClick={() => setCell(cell?.[0] === name && cell[1] === band ? null : [name, band])}>{text(value)}</button> : "–";
  const line = (row: AgeRow, name: string | null) => <tr key={name ?? "\u0000all"} className={name === null ? "compare-total" : undefined}><td className="compare-label">{row.name}</td>
    {row.bands.map((held, band) => { const value = money ? row.worth![band] : held.length; return <td key={band} className="num" style={name !== null && value > 0 && most > 0 ? { background: `color-mix(in srgb, var(--copper) ${Math.round(4 + value / most * 34)}%, transparent)` } : undefined}>{button(name, band, value, `${count(held.length)} case${held.length === 1 ? "" : "s"}`)}</td>; })}
    <td className="num cross-all">{button(name, -1, sum(row), `${count(row.cases)} case${row.cases === 1 ? "" : "s"}`)}</td></tr>;
  const soon = past && dueSoonText(past);
  const keep = (which: readonly number[], said: string) => onFilterCases && which.length < table.ids.length && <>{" "}<button type="button" className="link-button" disabled={busy} title={`Filter the log to the ${said}, on every view`} onClick={() => onFilterCases(which.map((index) => table.ids[index]), true, said)}>Keep {which.length === 1 ? "it" : `these ${count(which.length)}`}</button></>;
  const planned = dues.find((due) => due.from === from) ?? dues.find(({ main }) => main);
  return <><section className="open-ages" aria-label={AGE_PART}>
    <div className="timing-table-head"><h3>{AGE_PART}</h3>{fileBase !== undefined && <TableExport file={`${fileBase} - age of the open cases`} label="the open cases by how old they are" tables={() => [ageSheet(counted, own.head, from, adds?.label ?? null)]} />}</div>
    {past && <p><Runs said={pastDueText(past)} />{past.due.over > 0 && past.due.ahead > 0 && keep(past.late.which, pastDueCases(past))}</p>}
    {soon && <p><Runs said={soon} />{keep(past.soon!.which, dueSoonCases(past))}</p>}
    {older && older.length > 0 && <ul className="split-steps">{older.map((kind) => <li key={`${kind.column}\u0000${kind.value}`}><Runs said={olderText(kind)} />{onFilterCases && <>{" "}<button type="button" className="link-button" disabled={busy} title={`Filter the log to these ${olderCases(kind)}, on every view`} onClick={() => onFilterCases(kind.which.map((index) => table.ids[index]), true, olderCases(kind))}>Keep {kind.which.length === 1 ? "it" : `these ${count(kind.which.length)}`}</button></>}</li>)}</ul>}
    <div className="open-ages-pick">
      <label>A row for each{" "}<select value={own.id} onChange={(event) => { setBy(event.target.value); setCell(null); setAll(false); }}>{choices.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}</select></label>
      {(steps || dues.length > 0) && <label>Days counted from{" "}<select value={from} onChange={(event) => { setFrom(event.target.value as AgeFrom); setCell(null); }}><option value="began">their first step</option>{steps && <option value="touched">their last step</option>}{dues.map((due) => <option key={due.from} value={due.from}>their “{due.label}”</option>)}</select></label>}
      {adds && <label>In each cell{" "}<select value={worth ? "worth" : "cases"} onChange={(event) => setWorth(event.target.value === "worth")}><option value="cases">the cases</option><option value="worth">{amountKind(adds.label) === 2 ? `${namedWithUnit(adds.label).name}, added up` : `${adds.label}, added up`}</option></select></label>}
      {onTable && (own.id === BY_STEP || table.columns?.has(own.id)) && <button type="button" className="link-button" title="The same as a table of your own: with other rows, shares or times in its cells, and in the report" onClick={() => onTable(own.id, `age:${from}`)}>Change it on Tables</button>}
    </div>
    <div className="activity-table-scroll cross-scroll cross-table"><table className="activity-table compare-every" aria-label={AGE_PART}>
      <thead><tr><th>{own.head}</th>{counted.bands.map(({ label }) => <th key={label} className="num compare-time">{label}</th>)}<th className="num">All</th></tr></thead>
      <tbody>{shown.map((row) => line(row, row.name))}{rows.length > 1 && line(every, null)}</tbody></table></div>
    {shown.length < rows.length && <button type="button" className="link-button" onClick={() => setAll(true)}>Show all {count(rows.length)} rows</button>}
    {picked && which.length > 0 && <div className="cross-bar" role="status">
      <p><strong>{words.charAt(0).toUpperCase() + words.slice(1)}</strong>: {count(which.length)}. <span>{which.slice(0, LISTED).map((index, at) => <span key={index}>{at > 0 && ", "}<CaseLink id={table.ids[index]} from={`the ${words}`} /></span>)}{which.length > LISTED && ` and ${count(which.length - LISTED)} more`}</span></p>
      <span className="query-actions">{onFilterCases && which.length < table.ids.length && <button type="button" className="btn-open" disabled={busy} title="Filter the log to these cases, on every view" onClick={() => onFilterCases(which.map((index) => table.ids[index]), true, words)}>Keep only {which.length === 1 ? "this case" : `these ${count(which.length)} cases`}</button>}
        <button type="button" className="btn-ghost" onClick={() => setCell(null)}>Close</button></span></div>}
    {outside && <p className="filters-hint">{outside}</p>}
    {before > 0 && from === "began" && <p className="filters-hint">{begunBeforeText(before, ages.cases.length)}</p>}
  </section>
    {planned && clock && <DuePeriods ages={ages} due={planned} table={table} end={end} clock={clock} amount={adds && amountKind(adds.label) === 2 ? adds : null} by={whose} small={small} busy={busy} fileBase={fileBase} onFilterCases={onFilterCases} onTable={onTable} />}
  </>;
}
