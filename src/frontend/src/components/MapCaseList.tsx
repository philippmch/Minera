import { longDuration } from "../timing-overview";
import { useMemo, useState } from "react";
import type { SpanMeasure } from "../attribute-breakdown";
import { amountShare, amountsOfLogSlices, amountText } from "../case-amounts";
import { casesOfVariantSlices, casesOnMapSlices, mapCasesTable, orderedCases, TIME_WORDS, worthOfCases } from "../map-cases";
import { loadedTraces, useTraces } from "../mine-traces";
import { shareText } from "../share-words";
import { known, SLICED_EVENTS } from "../slices";
import { findStartSource, type StartSource } from "../step-durations";
import { END, numberFormat } from "../types";
import { useChosenAmount } from "./AmountSelect";
import { CaseLink } from "./CaseLink";
import type { MapCases } from "./PathWhy";
import { TableExport } from "./TableExport";
import { useSliced } from "./useSliced";

const SHOWN = 10, MORE = 40;

interface CaseListProps {
  cases: MapCases;
  /** The path's two ends as the map numbers them; `source` null for a step. */
  source?: number | null; target?: number;
  /** Round LM-C98: a variant's steps instead: the cases that went exactly this way. */
  variant?: readonly number[];
  /** Where the list stands ("on the process map"), for the note on a case opened from it. */
  place?: string;
  /** "“Approve”" or "Approve → Pay", for the links and the sheet. */
  name: string;
  /** How many cases the card says there are; null when it does not. */
  count: number | null;
  /** The step's own duration is recorded: beside each case stands how long the step took. */
  ownTime?: boolean;
  format?: (seconds: number) => string;
  measure?: SpanMeasure;
  starts?: StartSource | null;
  /** The map shows amounts: the largest first. */
  byAmount?: boolean;
}

/** Round LM-C97: on the card of a path or a step of the Process map, which cases these are, how long each waited and what it is worth. */
export function MapCaseList(props: CaseListProps) {
  const [open, setOpen] = useState(false);
  if (props.count === 0) return null;
  return <div className="map-cases">
    <button type="button" className="btn-ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide the cases" : props.count === 1 ? "Show the case" : "Show the cases"}</button>
    {open && <CasesBehind {...props} />}
  </div>;
}

/** Round LM-C98: the list itself, also under a row of Timing's tables, whose own button shows it. */
export function CasesBehind({ cases: { data, hidden }, source = null, target = END, variant, place: where = "on the process map", name, ownTime, format = longDuration, measure, starts, byAmount = false }: CaseListProps) {
  const load = useTraces(data), traces = loadedTraces(load), ready = load.status === "ready", small = !(data.event_count >= SLICED_EVENTS);
  const names = useMemo(() => data.activities.map((activity) => activity.name), [data.activities]);
  const steps = useMemo(() => starts ?? (ownTime && ready ? findStartSource(traces) : null), [starts, ownTime, ready, traces]);
  const list = useSliced(() => !ready ? known(null) : variant ? casesOfVariantSlices(traces, variant, { measure, starts: steps }) : casesOnMapSlices(traces, source, target, { hidden, measure, starts: steps }), [ready, traces, source, target, variant, hidden, measure, steps], small);
  const amounts = useSliced(() => ready ? amountsOfLogSlices(traces, names) : known(null), [ready, traces, names], small), amount = useChosenAmount(amounts);
  const [picked, setPicked] = useState<"time" | "amount" | null>(null), [shown, setShown] = useState(SHOWN);
  const worth = useMemo(() => list && worthOfCases(list, amount), [list, amount?.id, amount?.how, amount?.step]); // eslint-disable-line react-hooks/exhaustive-deps
  const timed = useMemo(() => list !== null && list.times.some((time) => !Number.isNaN(time)), [list]);
  const largest = worth !== null && (picked === "amount" || !timed || picked === null && byAmount);
  const order = useMemo(() => list && orderedCases(list, largest ? amount : null), [list, largest, amount?.id, amount?.how, amount?.step]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = useMemo(() => amount ? amount.values.reduce((sum, value) => sum + (Number.isNaN(value) ? 0 : value), 0) : 0, [amount?.id, amount?.how, amount?.step, amounts]); // eslint-disable-line react-hooks/exhaustive-deps
  if (load.status === "error") return <p className="map-details-note" role="alert">{load.error}</p>;
  if (load.status === "unavailable") return <p className="map-details-note">The cases of this log are not at hand.</p>;
  if (!list || !order || !amounts) return <p className="map-details-note map-details-loading">Looking up the cases…</p>;
  if (!list.cases.length) return <p className="map-details-note">None of the cases at hand goes this way.</p>;
  const working = measure !== undefined, carried = worth !== null && amount;
  return <>
    {/* By amounts the card has said it already. */}
    {carried && !byAmount && <p className="map-details-note">{amount.label}: <strong>{amountText(worth.total)}</strong>{amountShare(worth.total, total) !== null ? ` (${shareText(worth.total, total)} of all)` : ""}{worth.cases > 1 && `, typically ${amountText(worth.median)} a case`}</p>}
    {timed && carried && list.cases.length > 1 && <div className="step-span-order" role="group" aria-label="Order of the cases">
      <button type="button" className={largest ? "btn-ghost" : "btn-ghost work-period-on"} aria-pressed={!largest} onClick={() => setPicked("time")}>{TIME_WORDS[list.kind].order}</button>
      <button type="button" className={largest ? "btn-ghost work-period-on" : "btn-ghost"} aria-pressed={largest} onClick={() => setPicked("amount")}>{amount.difference ? "Most over first" : "Largest amount first"}</button>
    </div>}
    <ol aria-label={`The cases of ${name}${timed && !(carried && list.cases.length > 1) ? `, ${TIME_WORDS[list.kind].order.toLowerCase()}` : ""}`}>{order.slice(0, shown).map((at) => {
      const place = list.cases[at], time = list.times[at], value = amount?.values[place] ?? NaN;
      return <li key={place}><CaseLink id={traces[place].case_id} from={`the cases of ${name}${where && ` ${where}`}`} />
        <span title={TIME_WORDS[list.kind].header}>{Number.isNaN(time) ? "" : format(time)}</span>{carried && <span title={amount.label}>{Number.isNaN(value) ? "–" : amountText(value)}</span>}</li>;
    })}</ol>
    <p className="map-details-note">
      {order.length > shown && <>and {numberFormat.format(order.length - shown)} more <button type="button" className="link-button" onClick={() => setShown(shown + MORE)}>Show more</button>{" "}</>}
      <TableExport label={`all the cases of ${name}`} shows={`The cases of ${name}${where && ` ${where}`}.`} file={`${data.dataset.replace(/\.[^.]+(\.gz)?$/iu, "")} - cases ${name.replace(/[“”]/gu, "").replace(/→/gu, "to").replace(/[\\/:*?"<>|]/gu, "_")}`} tables={() => [mapCasesTable(list, traces, order, carried || null, "Cases", working)]} />
    </p>
  </>;
}
