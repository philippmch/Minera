import { Fragment, useState } from "react";
import { roughly } from "../amount-text";
import { amountKind, amountText, type CaseAmounts, type ChosenAmount } from "../case-amounts";
import { standingTable, standingTotal, standingWords, stoodFor, type StepStanding } from "../case-worth";
import { fileSafe } from "../download";
import type { LogCases } from "../over-time";
import type { SheetTable } from "../sheet-export";
import type { Slices } from "../slices";
import { shareText } from "../share-words";
import { namedWithUnit } from "../unit-words";
import { AmountSelect } from "./AmountSelect";
import { CaseLink } from "./CaseLink";
import { TableExport } from "./TableExport";

const count = (value: number) => value.toLocaleString("en-US");
const SHOWN = 8, LISTED = 15;

/**
 * Round LM-C95: the unfinished cases by the step they are at when the log ends: how many, how long they have been
 * there and what they are worth, with the cases themselves a click away. "Which orders are stuck, and how much is in
 * them" took a filter for each step before.
 */
export function StandingCases({ rows, cases, amounts, amount, inProgress, duration, working, endText, onFilterCases, busy, fileBase, list }: {
  rows: readonly StepStanding[]; cases: LogCases;
  amounts: CaseAmounts | undefined; amount: ChosenAmount | null;
  /** What the cases in progress on an average day are worth. */
  inProgress: number | null;
  duration: (seconds: number) => string; working: boolean;
  /** When the log ends, as its times are written. */
  endText: string;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void; busy?: boolean; fileBase?: string;
  /** Round LM-C253: some of them as a list to work through, a row a case. */
  list?: (rows: readonly StepStanding[]) => Slices<SheetTable[]>;
}) {
  const [all, setAll] = useState(false), [open, setOpen] = useState<string | null>(null);
  if (!rows.length) return null;
  const { table } = cases, total = standingTotal(rows), columns = 6 + (amount ? 1 : 0);
  // Round LM-C197: what is tied up in them is money; that the parcels on their way weigh 5,323 in all says nothing.
  const money = amount && amountKind(amount.label) === 2 ? namedWithUnit(amount.label) : null;
  const idsAt = (row: StepStanding) => row.cases.map((index) => table.ids[index]);
  return <>
    <div className="timing-table-head"><h3>Where the unfinished cases are</h3>{fileBase !== undefined && <TableExport excel={false} file={`${fileBase} - unfinished`} label="the unfinished cases by the step they are at" tables={() => [standingTable(rows, amount?.label ?? null, working)]} />}
      {fileBase !== undefined && list && <WorkListButton file={`${fileBase} - unfinished cases`} label={`the ${count(total.cases)} unfinished cases`} tables={() => list(rows)} />}</div>
    <p className="query-intro">
      <strong>{count(total.cases)} {total.cases === 1 ? "case" : "cases"}</strong> ({shareText(total.cases, table.ids.length)}) {standingWords(rows)} when the log ends ({endText}).{money && total.carrying > 0 && <> They add up to <strong>{money.say(amountText(total.worth))}</strong> ({money.name}).</>}
      {total.long > 0 && <> {total.long === total.cases ? "All of them have" : `${count(total.long)} of them ${total.long === 1 ? "has" : "have"}`} been there longer than nearly all others needed to go on: stuck, given up or closed elsewhere.</>}
      {money && inProgress !== null && inProgress > 0 && <> On an average day of the log, the cases in progress add up to {money.say(amountText(roughly(inProgress)))}.</>}
    </p>
    <AmountSelect amounts={amounts} amount={amount} />
    <div className="query-table-wrap"><table className="activity-table timing-standing"><thead><tr><th>Step they are at</th><th>Cases</th><th title="There longer than 95% of the cases that went on from the step needed">Longer than usual</th><th>There for</th><th>Longest</th>{amount && <th>{amount.label}</th>}<th><span className="visually-hidden">Its cases</span></th></tr></thead>
      <tbody>{(all ? rows : rows.slice(0, SHOWN)).map((row) => <Fragment key={row.activity}>
        <tr><td>{row.activity}</td><td>{count(row.cases.length)}</td><td>{row.long ? count(row.long) : "–"}</td><td title="Half of them have been there longer">{stoodFor(row.median, duration)}</td><td>{stoodFor(row.max, duration)}</td>
          {amount && <td>{row.worth?.cases ? amountText(row.worth.total) : "–"}</td>}
          <td><button type="button" className="btn-ghost" aria-expanded={open === row.activity} aria-label={`${open === row.activity ? "Hide" : "Show"} the cases at “${row.activity}”`} onClick={() => setOpen(open === row.activity ? null : row.activity)}>{open === row.activity ? "Hide" : "Cases"}</button>
            {onFilterCases && <button type="button" className="btn-ghost" disabled={busy} title={`Keep only the ${count(row.cases.length)} unfinished cases at “${row.activity}”`} aria-label={`Keep the unfinished cases at “${row.activity}”`}
              onClick={() => onFilterCases(idsAt(row), true, `unfinished cases at “${row.activity}”`)}>Keep</button>}</td></tr>
        {open === row.activity && <tr className="timing-why-row"><td colSpan={columns}><StandingList row={row} cases={cases} amount={amount} duration={duration} />{fileBase !== undefined && list && row.cases.length > 1 && <WorkListButton file={`${fileBase} - cases at ${fileSafe(row.activity)}`} label={`the ${count(row.cases.length)} cases at “${row.activity}”`} tables={() => list([row])} />}</td></tr>}
      </Fragment>)}</tbody></table></div>
    {rows.length > SHOWN && <button type="button" className="link-button" onClick={() => setAll(!all)}>{all ? `Show the first ${SHOWN}` : `Show all ${count(rows.length)} steps`}</button>}
  </>;
}

/** Round LM-C253: unfinished cases as a list for whoever sees to them. */
export function WorkListButton({ file, label, tables }: { file: string; label: string; tables: () => Slices<SheetTable[]> }) {
  return <TableExport copy={false} file={file} names={{ excel: "Cases as Excel" }} label={`${label}, a row a case: where it stands and since when, what usually comes next and who does that, and the case's own columns`} tables={tables} />;
}

/** The cases at one step, those worth most or those there longest first. */
function StandingList({ row, cases, amount, duration }: { row: StepStanding; cases: LogCases; amount: ChosenAmount | null; duration: (seconds: number) => string }) {
  const [largest, setLargest] = useState(false);
  const worth = (place: number) => { const value = amount?.values[row.cases[place]] ?? NaN; return Number.isNaN(value) ? -Infinity : value; };
  const places = row.cases.map((_, place) => place);
  const shown = (largest && amount ? places.sort((a, b) => worth(b) - worth(a) || a - b) : places).slice(0, LISTED);
  return <div className="timing-standing-cases">
    {amount && row.worth!.cases > 0 && row.cases.length > 1 && <div className="step-span-order" role="group" aria-label="Order of the cases">
      <button type="button" className={largest ? "btn-ghost" : "btn-ghost work-period-on"} aria-pressed={!largest} onClick={() => setLargest(false)}>Longest there first</button>
      <button type="button" className={largest ? "btn-ghost work-period-on" : "btn-ghost"} aria-pressed={largest} onClick={() => setLargest(true)}>Largest {amount.label} first</button>
    </div>}
    <ul>{shown.map((place) => <li key={row.cases[place]}><CaseLink id={cases.table.ids[row.cases[place]]} from={`the unfinished cases at “${row.activity}”`} />: {duration(row.since[place])}{amount && worth(place) > -Infinity && <>, {amountText(worth(place))}</>}</li>)}</ul>
    {row.cases.length > shown.length && <p className="map-details-note">and {count(row.cases.length - shown.length)} more</p>}
  </div>;
}
