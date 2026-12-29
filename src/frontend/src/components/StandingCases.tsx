import { Fragment, useMemo, useState } from "react";
import { roughly } from "../amount-text";
import { amountKind, amountText, type CaseAmounts, type ChosenAmount } from "../case-amounts";
import { aheadWords, standingTable, standingTotal, standingWords, stoodFor, type StepStanding } from "../case-worth";
import { fileSafe } from "../download";
import type { LogCases } from "../over-time";
import type { SheetTable } from "../sheet-export";
import type { Slices } from "../slices";
import { shareText } from "../share-words";
import { namedWithUnit } from "../unit-words";
import { CardRows } from "./CardRows";
import { AmountSelect } from "./AmountSelect";
import { CaseLink } from "./CaseLink";
import { nextInSheet, nextWords, onlyThese, turnsOf, turnsTable, type ComesNext, type TurnOf } from "../work-list";
import { TableExport } from "./TableExport";

const count = (value: number) => value.toLocaleString("en-US");
const SHOWN = 8, LISTED = 15;

/**
 * Round LM-C95: the unfinished cases by the step they are at when the log ends: how many, how long they have been
 * there and what they are worth, with the cases themselves a click away. "Which orders are stuck, and how much is in
 * them" took a filter for each step before.
 */
export function StandingCases({ rows, cases, amounts, amount, inProgress, duration, working, endText, onFilterCases, busy, fileBase, list, next, last }: {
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
  /** Round LM-C254: what usually comes next for each of them and who does it, once that is known. */
  next?: ComesNext | null;
  /** Round LM-C278: they last until something ends them (lasting.ts). */
  last?: boolean;
}) {
  const [all, setAll] = useState(false), [open, setOpen] = useState<string | null>(null), [byWho, setByWho] = useState(false);
  const turns = useMemo(() => next ? turnsOf(rows, next, amount) : [], [rows, next, amount]);
  if (!rows.length) return null;
  const { table } = cases, total = standingTotal(rows), columns = 6 + (amount ? 1 : 0) + (next?.size ? 1 : 0), people = byWho && turns.length > 0, listed: readonly StepStanding[] = people ? turns : rows;
  // Round LM-C197: what is tied up in them is money; that the parcels on their way weigh 5,323 in all says nothing.
  const money = amount && amountKind(amount.label) === 2 ? namedWithUnit(amount.label) : null;
  const wordsOf = (row: StepStanding) => !people ? `unfinished cases at “${row.activity}”` : (row as TurnOf).who.length ? `unfinished cases ${row.activity} usually goes on with` : "unfinished cases that are no one's in particular";
  const idsAt = (row: StepStanding) => row.cases.map((index) => table.ids[index]);
  return <>
    <div className="timing-table-head"><h3>Where the unfinished cases are</h3>{fileBase !== undefined && <TableExport excel={false} file={`${fileBase} - unfinished`} label="the unfinished cases by the step they are at" tables={() => [standingTable(rows, amount?.label ?? null, working, nextInSheet(next)), ...(turns.length ? [turnsTable(turns, next!, amount?.label ?? null, working)] : [])]} />}
      {fileBase !== undefined && list && <WorkListButton file={`${fileBase} - unfinished cases`} label={`the ${count(total.cases)} unfinished cases`} tables={() => list(rows)} />}</div>
    <p className="query-intro">
      <strong>{count(total.cases)} {total.cases === 1 ? "case" : "cases"}</strong> ({shareText(total.cases, table.ids.length)}) {standingWords(rows, last)} when the log ends ({endText}).{money && total.carrying > 0 && <> They add up to <strong>{money.say(amountText(total.worth))}</strong> ({money.name}).</>}
      {aheadWords(rows)}
      {total.long > 0 && <> {total.long === total.cases ? "All of them have" : `${count(total.long)} of them ${total.long === 1 ? "has" : "have"}`} been there longer than nearly all others needed to go on: stuck, given up or closed elsewhere.</>}
      {money && inProgress !== null && inProgress > 0 && <> On an average day of the log, the cases in progress add up to {money.say(amountText(roughly(inProgress)))}.</>}
    </p>
    <AmountSelect amounts={amounts} amount={amount} />
    {turns.length > 0 && <div className="step-span-order" role="group" aria-label="The unfinished cases">
      <button type="button" className={people ? "btn-ghost" : "btn-ghost work-period-on"} aria-pressed={!people} onClick={() => { setByWho(false); setOpen(null); }}>By the step they are at</button>
      <button type="button" className={people ? "btn-ghost work-period-on" : "btn-ghost"} aria-pressed={people} title="By the people who usually do what comes next for such cases, judged by who did it lately" onClick={() => { setByWho(true); setOpen(null); }}>By whose turn it usually is</button>
    </div>}
    <CardRows><table className="activity-table timing-standing"><thead><tr><th>{people ? "Usually goes on with them" : "Step they are at"}</th><th>Cases</th><th title="There longer than 95% of the cases that went on from the step needed">Longer than usual</th><th>There for</th><th>Longest</th>{amount && <th>{amount.label}</th>}{next && next.size > 0 && <th title="What came next for most cases like them that went on from the step">Usually comes next</th>}<th><span className="visually-hidden">Its cases</span></th></tr></thead>
      <tbody>{(all ? listed : listed.slice(0, SHOWN)).map((row) => <Fragment key={row.activity}>
        <tr><td>{row.activity}</td><td>{count(row.cases.length)}</td><td>{row.long ? count(row.long) : "–"}</td><td title="Half of them have been there longer">{stoodFor(row.median, duration)}</td><td>{stoodFor(row.max, duration)}</td>
          {amount && <td>{row.worth?.cases ? amountText(row.worth.total) : "–"}</td>}
          {next && next.size > 0 && <td className="timing-standing-next">{nextWords(row.cases, next) || "–"}</td>}
          <td><button type="button" className="btn-ghost" aria-expanded={open === row.activity} aria-label={`${open === row.activity ? "Hide" : "Show"} the ${wordsOf(row)}`} onClick={() => setOpen(open === row.activity ? null : row.activity)}>{open === row.activity ? "Hide" : "Cases"}</button>
            {onFilterCases && <button type="button" className="btn-ghost" disabled={busy} title={`Keep only the ${count(row.cases.length)} ${wordsOf(row)}`} aria-label={`Keep the ${wordsOf(row)}`}
              onClick={() => onFilterCases(idsAt(row), true, wordsOf(row))}>Keep</button>}</td></tr>
        {open === row.activity && <tr className="timing-why-row"><td colSpan={columns}><StandingList row={row} words={wordsOf(row)} cases={cases} amount={amount} duration={duration} />{fileBase !== undefined && list && row.cases.length > 1 && <WorkListButton file={`${fileBase} - cases ${people ? "for" : "at"} ${fileSafe(row.activity)}`} label={`the ${count(row.cases.length)} ${wordsOf(row)}`} tables={() => list(people ? onlyThese(rows, row.cases) : [row])} />}</td></tr>}
      </Fragment>)}</tbody></table></CardRows>
    {listed.length > SHOWN && <button type="button" className="link-button" onClick={() => setAll(!all)}>{all ? `Show the first ${SHOWN}` : `Show all ${count(listed.length)} ${people ? "rows" : "steps"}`}</button>}
  </>;
}

/** Round LM-C253: unfinished cases as a list for whoever sees to them. */
export function WorkListButton({ file, label, tables }: { file: string; label: string; tables: () => Slices<SheetTable[]> }) {
  return <TableExport copy={false} file={file} names={{ excel: "Cases as Excel" }} label={`${label}, a row a case: where it stands and since when, what usually comes next and who does that, and the case's own columns`} tables={tables} />;
}

/** The cases at one step, those worth most or those there longest first. */
function StandingList({ row, words, cases, amount, duration }: { row: StepStanding; words: string; cases: LogCases; amount: ChosenAmount | null; duration: (seconds: number) => string }) {
  const [largest, setLargest] = useState(false);
  const worth = (place: number) => { const value = amount?.values[row.cases[place]] ?? NaN; return Number.isNaN(value) ? -Infinity : value; };
  const places = row.cases.map((_, place) => place);
  const shown = (largest && amount ? places.sort((a, b) => worth(b) - worth(a) || a - b) : places).slice(0, LISTED);
  return <div className="timing-standing-cases">
    {amount && row.worth!.cases > 0 && row.cases.length > 1 && <div className="step-span-order" role="group" aria-label="Order of the cases">
      <button type="button" className={largest ? "btn-ghost" : "btn-ghost work-period-on"} aria-pressed={!largest} onClick={() => setLargest(false)}>Longest there first</button>
      <button type="button" className={largest ? "btn-ghost work-period-on" : "btn-ghost"} aria-pressed={largest} onClick={() => setLargest(true)}>Largest {amount.label} first</button>
    </div>}
    <ul>{shown.map((place) => <li key={row.cases[place]}><CaseLink id={cases.table.ids[row.cases[place]]} from={`the ${words}`} />: {duration(row.since[place])}{amount && worth(place) > -Infinity && <>, {amountText(worth(place))}</>}</li>)}</ul>
    {row.cases.length > shown.length && <p className="map-details-note">and {count(row.cases.length - shown.length)} more</p>}
  </div>;
}
