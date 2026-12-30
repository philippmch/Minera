import { useMemo, useState, type ReactNode } from "react";
import { smallShare } from "../broken-rules";
import type { RuleResult } from "../case-rules";
import { dataClock } from "../log-clock";
import { loadedTraces, useTraces } from "../mine-traces";
import { logCasesSlices } from "../over-time";
import { known, SLICED_EVENTS } from "../slices";
import type { StepTimes } from "../temporal-overview";
import type { MineraExport, Trace } from "../types";
import { unusualAsRule, unusualCases, unusualTables, unusualWords, type UnusualStep } from "../unusual-times";
import { CaseLink } from "./CaseLink";
import { DurationValue } from "./DurationValue";
import { PickActions, WhoseLines, type PickedLog } from "./PickedCases";
import { TableExport } from "./TableExport";
import { useRowsShown } from "./useRowsShown";
import { useSliced } from "./useSliced";

const count = (value: number) => value.toLocaleString("en-US");
const ZETAS = [1, 2, 3, 6] as const;
const SHOWN = 10, STEPS = 8;

/** The open log behind the times, whose cases can be kept and compared. */
export interface UnusualLog extends PickedLog { data: MineraExport; logSpan?: readonly [number, number] | null; fileBase: string; }

/** "24 times as long", "a tenth": how far a time is off its average, without standard deviations. */
export function timesAverage(seconds: number, average: number): string {
  const times = seconds / average;
  if (!(average > 0) || !Number.isFinite(times)) return "";
  return times >= 1.05 ? `${times >= 10 ? count(Math.round(times)) : times.toFixed(1)} times the average` : times < 0.01 ? "under 1% of the average" : `${Math.round(100 * times)}% of the average`;
}

/** Round QK: the cases that take far longer or shorter between two steps than the others. `steps`: null while they are listed. `whole`: every such case is among them, not only the one furthest off. */
export function UnusualTimes({ found, steps, whole, pending, zeta, onZeta, listing, onDownload, log }: {
  found: Pick<StepTimes, "cases" | "flagged">; steps: readonly UnusualStep[] | null; whole: boolean; pending: boolean;
  zeta: number; onZeta: (zeta: number) => void; listing: boolean; onDownload: () => void; log?: UnusualLog;
}) {
  const { flagged, cases } = found, shorter = steps?.some((step) => step.shorter > 0), longer = steps?.some((step) => step.longer > 0);
  const off = !longer && shorter ? "far shorter" : shorter ? "far longer or shorter" : "far longer";
  return <section className="panel unusual-times" aria-label="Cases with unusual times">
    <div className="panel-head"><h2>{flagged === 0 ? "No case has an unusual time between two steps" : `${smallShare(flagged, cases)} of the cases take ${off} between two steps than usual`}</h2></div>
    <div className="unusual-means">
      <p>{flagged === 0 ? `Each of the ${count(cases)} cases is near the average.` : <><strong>{count(flagged)}</strong> of {count(cases)} cases.</>}</p>
      <label>Far is more than <select aria-label="Unusual timing threshold" value={zeta} disabled={pending} onChange={(event) => onZeta(Number(event.target.value))}>
        {ZETAS.map((value) => <option key={value} value={value}>{value} standard deviation{value === 1 ? "" : "s"}</option>)}
      </select> from the average</label>
      {pending && <p role="status">Checking every case…</p>}
    </div>
    {flagged > 0 && !steps && !pending && <p className="filters-hint" role="status">Looking these cases up…</p>}
    {steps && steps.length > 0 && (log && whole ? <OfLog steps={steps} log={log} listing={listing} onDownload={onDownload} pending={pending} />
      : <><StepList steps={steps} /><div className="query-actions"><ListButton listing={listing} pending={pending} onDownload={onDownload} /></div></>)}
  </section>;
}

function ListButton({ listing, pending, onDownload }: { listing: boolean; pending: boolean; onDownload: () => void }) {
  return <button type="button" className="btn-ghost" title="Every pair of steps of every case that is off, also those that are off because of another pair between them" disabled={pending || listing} onClick={onDownload}>{listing ? "Listing the unusual timings…" : "Download unusual timings (CSV)"}</button>;
}

function OfLog({ steps, log, listing, pending, onDownload }: { steps: readonly UnusualStep[]; log: UnusualLog; listing: boolean; pending: boolean; onDownload: () => void }) {
  const { data, logSpan, fileBase } = log, load = useTraces(data), traces = loadedTraces(load), ready = load.status === "ready" && traces.length > 0, small = !(data.event_count >= SLICED_EVENTS);
  const names = useMemo(() => data.activities.map(({ name }) => name), [data.activities]), clock = useMemo(() => dataClock(data, traces), [data, traces]);
  const cases = useSliced(() => ready ? logCasesSlices(traces, names, logSpan?.[1] ?? null) : known(null), [ready, traces, names, logSpan?.[1]], small);
  const places = useMemo(() => new Map(traces.map(({ case_id }, index) => [case_id, index])), [traces]);
  const rule = useMemo(() => ready ? unusualAsRule(unusualCases(steps), traces) : null, [ready, steps, traces]);
  const whose = cases ? (own: RuleResult) => <WhoseLines rule={own} running={cases.running} traces={traces} table={cases.table} clock={clock} small={small} does={["are off", "is off"]} /> : undefined;
  return <>
    {rule && whose?.(rule)}
    <StepList steps={steps} log={ready ? log : undefined} traces={traces} places={places} whose={whose} />
    <div className="query-actions">
      {rule && <PickActions words={unusualWords(null)} cases={rule.broken} of={traces.length} traces={traces} from="Behavior" log={log} what={rule.broken.length === 1 ? "the one case" : `these ${count(rule.broken.length)}`} />}
      <TableExport copy={false} file={`${fileBase} - unusual times`} label="where cases are off the average, and every such case" tables={() => unusualTables(steps)} />
      <ListButton listing={listing} pending={pending} onDownload={onDownload} />
    </div>
  </>;
}

interface Places { log?: UnusualLog; traces?: readonly Trace[]; places?: ReadonlyMap<string, number>; /** With which value and since when most of some cases are. */ whose?: (rule: RuleResult) => ReactNode; }

/** A line for each two steps between which cases are off, those with the most cases first. */
function StepList({ steps, ...of }: { steps: readonly UnusualStep[] } & Places) {
  const [open, setOpen] = useState<string | null>(null), { shown, more } = useRowsShown(steps, STEPS, { noun: "pairs of steps" });
  return <>
    <ul className="rule-list">{shown.map((step) => {
      const { from, to, average, longer, shorter, times: [first] } = step, key = from + "\u0000" + to, on = open === key, all = longer + shorter;
      return <li key={key} className="rule-broken">
        <div className="rule-row">
          <p><strong>{from} → {to}</strong><span>{longer > 0 && <><em>{count(longer)} {longer === 1 ? "case takes" : "cases take"} far longer</em></>}{longer > 0 && shorter > 0 && ", "}{shorter > 0 && <em>{count(shorter)}{longer ? "" : shorter === 1 ? " case takes" : " cases take"} far shorter</em>} than the average of <DurationValue seconds={average} />; furthest off is {/^case/i.test(first.caseId) ? "" : "case "}<CaseLink id={first.caseId} from="the time between steps" /> with <DurationValue seconds={first.seconds} /></span></p>
          {of.log && all > 1 && <span className="rule-actions"><button type="button" className="btn-ghost" aria-expanded={on} aria-label={`${on ? "Hide" : "Show"} the ${unusualWords(step)}`} onClick={() => setOpen(on ? null : key)}>{on ? "Hide" : "Show the cases"}</button></span>}
        </div>
        {on && <OfStep step={step} {...of} />}
      </li>;
    })}</ul>
    {steps.length > STEPS && <div className="query-actions">{more}</div>}
  </>;
}

function OfStep({ step, log, traces = [], places, whose }: { step: UnusualStep } & Places) {
  const { shown, more } = useRowsShown(step.times, SHOWN, { noun: "cases" }), words = unusualWords(step);
  const cases = useMemo(() => step.times.flatMap(({ caseId }) => places?.get(caseId) ?? []), [step, places]);
  const rule = useMemo(() => whose && unusualAsRule(new Set(step.times.map(({ caseId }) => caseId)), traces), [step, traces, whose !== undefined]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="rule-cases">
    {rule && whose!(rule)}
    {log && <div className="query-actions"><PickActions words={words} cases={cases} of={traces.length} traces={traces} from="Behavior" log={log} what={`these ${count(cases.length)}`} /></div>}
    <div className="query-table-wrap"><table className="activity-table" aria-label={`The ${words}`}>
      <thead><tr><th>Case</th><th>Time between them</th><th>Beside the others</th></tr></thead>
      <tbody>{shown.map(({ caseId, seconds, average }) => <tr key={caseId}><td><CaseLink id={caseId} from={`the ${words}, on Behavior`} /></td><td><DurationValue seconds={seconds} /></td><td>{timesAverage(seconds, average)}</td></tr>)}</tbody>
    </table></div>
    {step.times.length > SHOWN && <div className="query-actions">{more}</div>}
  </div>;
}
