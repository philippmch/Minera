import { useMemo } from "react";
import { shownLogName } from "../opened-log-file";
import { loadedTraces, useTraces } from "../mine-traces";
import { lateWords, MONTHS_TITLE, keptWords, monthWords, partNote, proposedWith, proposedWords, SINCE_COUNTED, SINCE_TITLE, sinceHeadline, sinceHeads, sinceIntro, sinceNote, sinceRow, wholeSentence } from "../remedy-since-report";
import { hasLimit, remedyKey, type Remedy } from "../remedies";
import type { SinceTold } from "../remedy-since";
import type { ReportText } from "../report";
import type { MineraExport } from "../types";
import { spoken } from "../spoken";
import { withUnits } from "../unit-words";
import { CardRows } from "./CardRows";
import { useGroupings } from "./useGroupings";
import { useRemediesSince, type GroupingState } from "./useRemediesSince";
import { useRemedyEffects } from "./useRemedyEffects";

const Runs = ({ text }: { text: readonly ReportText[] }) => <>{text.map((run, place) => typeof run === "string" ? spoken(run) : <strong key={place}>{spoken(run.b)}</strong>)}</>;
const NONE: readonly Remedy[] = [];

/** Round LM-C377: what came of the changes proposed with an earlier export, above those one may propose now. */
export function RemediesSince({ told, name, state, filtered, onAnew }: { told: readonly SinceTold[]; name: string; state: Pick<GroupingState, "clock" | "schedule" | "duration">; filtered: boolean; /** Holds the next export against this log instead. */ onAnew: (remedies: readonly Remedy[]) => void }) {
  const { clock, schedule, duration } = state;
  return <>{told.map((own) => {
    const whole = wholeSentence(own, schedule), apart = partNote(own.part, filtered), heads = sinceHeads(own.until, clock), limits = own.each.some(({ remedy }) => hasLimit(remedy));
    return <section key={own.until} className="panel reveal remedies" aria-label={SINCE_TITLE}>
      <div className="panel-head"><h2>{SINCE_TITLE}</h2></div>
      <p className="query-intro">{sinceIntro({ told: own, name, clock })}{apart && ` ${apart}`}</p>
      {whole && <p className="remedies-told" role="status"><Runs text={whole} /></p>}
      <CardRows><table className="activity-table remedies-since"><thead><tr>{heads.filter((_, at) => limits || at !== 3 && at !== 4).map((head) => <th key={head}>{head}</th>)}</tr></thead>
        <tbody>{own.each.map((item) => { const row = sinceRow(item, duration), note = sinceNote(item, schedule); return <tr key={remedyKey(item.remedy)}>{row.flatMap((cell, at) => !limits && (at === 3 || at === 4) ? [] : [at === row.length - 1 ? <td key={at}><span className={`since-state since-${item.state}`}>{cell}</span>{note && <small className="remedy-note">{note}</small>}</td> : <td key={at}>{withUnits(cell || "–")}{at === 2 && item.state !== "early" && item.now?.late && <small className="remedy-note">{lateWords(item.now.late)}</small>}</td>])}</tr>; })}</tbody></table></CardRows>
      {own.months.length > 0 && <details className="remedies-months"><summary>{MONTHS_TITLE}</summary>
        <CardRows><table className="activity-table remedies-since"><thead><tr><th>Month</th>{own.each.map((item) => <th key={remedyKey(item.remedy)}>{proposedWords(item)}</th>)}</tr></thead>
          <tbody>{own.months.map(({ month, told: shares }) => <tr key={month}><td>{monthWords(month)}</td>{shares.map((share, at) => <td key={at}>{share ? keptWords(own.each[at].remedy, share) : "–"}</td>)}</tr>)}</tbody></table></CardRows></details>}
      <p className="filters-hint">{SINCE_COUNTED} <button type="button" className="link-button" title={`The next export is then held against this log, not against ${proposedWith(own.log, name)}. What came of it so far is no longer shown.`} onClick={() => onAnew(own.each.map(({ remedy }) => remedy))}>Propose {own.each.length === 1 ? "it" : "them"} anew from this log</button></p>
    </section>; })}</>;
}

/** Of the latest export they were proposed with, in a sentence or two; nothing where it was of other cases, or there is nothing to say yet. */
export function useSinceHeadline({ data, remedies, filtered, wholeId }: { data: MineraExport; remedies: readonly Remedy[]; filtered: boolean; wholeId?: string }): ReportText[] | null {
  const load = useTraces(data), traces = loadedTraces(load), proposed = useMemo(() => remedies.some(({ was }) => was) ? remedies : NONE, [remedies]), ready = load.status === "ready" && proposed.length > 0;
  const state = useGroupings({ data, traces, ready, filtered, wholeId, needed: ready, listed: false, since: null }), { basis } = useRemedyEffects(state, { together: NONE, days: false }), told = useRemediesSince(state, basis, proposed);
  return useMemo(() => told?.length && told[0].part === filtered ? sinceHeadline(told[0], shownLogName(data.dataset), state.schedule) : null, [told, filtered, data.dataset, state.schedule]);
}

/** The same within the notice that offers the earlier export's settings. */
export function CarriedRemedies(props: { data: MineraExport; remedies: readonly Remedy[]; filtered: boolean; wholeId?: string }) {
  const said = useSinceHeadline(props);
  return said && <span className="brought-remedies"> <Runs text={said} /></span>;
}
