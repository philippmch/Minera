import { useMemo, useState, type ReactNode } from "react";
import { brokenMostOften, brokenOverTimeSlices, brokenSentences, smallShare } from "../broken-rules";
import type { PickedCell } from "../compared-cell";
import { dataClock } from "../log-clock";
import { loadedTraces, useTraces } from "../mine-traces";
import { asRule, checkedCaseSlices, checkTables, checkWords, KIND_WORDS, pathWords, pickedCases, pickedWords, settledCheck, stepsWords, type CheckedCases as Found, type ModelCheck, type PickedDifference } from "../model-check";
import { logCasesSlices } from "../over-time";
import { shareText } from "../share-words";
import { known, SLICED_EVENTS } from "../slices";
import type { MineraExport, Trace } from "../types";
import { withUnits } from "../unit-words";
import { CaseLink } from "./CaseLink";
import { TableExport } from "./TableExport";
import { useSliced } from "./useSliced";
import { ChangeBars } from "./WhatChanged";

const count = (value: number) => value.toLocaleString("en-US");
const SHOWN = 10, MORE = 40, STEPS = 12;

/** The open log behind a check, whose cases can be looked at. */
export interface CheckedLog {
  data: MineraExport;
  /** The first and last time (ms) of the log as opened. */
  logSpan?: readonly [number, number] | null;
  busy?: boolean;
  fileBase: string;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void;
  /** The cases meant beside all others, on Compare. */
  onCompareCases?: (cases: PickedCell) => void;
}

/** Round QJ: how many cases do what a model says, what the others do instead, and which cases those are. */
export function CheckedCases({ check, log, loose = false }: { check: ModelCheck; log?: CheckedLog; /** The model allows much that no case does. */ loose?: boolean }) {
  return check.cases > check.through && log ? <OfLog check={check} log={log} loose={loose} /> : <Told check={check} loose={loose}>{check.cases > check.through && <Kinds check={check} />}</Told>;
}

function Told({ check, loose, children }: { check: ModelCheck; loose: boolean; children?: ReactNode }) {
  const { head, line } = checkWords(check);
  return <section className="panel conf-panel checked-cases" aria-label="What the cases do against the model">
    <div className="panel-head"><h2>{head}</h2></div>
    <p>{line}{loose && check.through + check.waiting >= 0.95 * check.cases && " That says little by itself: the model also allows much that no case does, as its precision shows."}</p>
    {children}
  </section>;
}

/** With the log's cases at hand: whose differ and since when, and each of them. */
function OfLog({ check, log: { data, logSpan, ...log }, loose }: { check: ModelCheck; log: CheckedLog; loose: boolean }) {
  const load = useTraces(data), traces = loadedTraces(load), ready = load.status === "ready" && traces.length > 0, small = !(data.event_count >= SLICED_EVENTS);
  const names = useMemo(() => data.activities.map(({ name }) => name), [data.activities]), clock = useMemo(() => dataClock(data, traces), [data, traces]);
  const all = useSliced<Found | null>(() => ready ? checkedCaseSlices(check, traces, names) : known(null), [ready, check, traces, names], small);
  const cases = useSliced(() => all?.whole ? logCasesSlices(traces, names, logSpan?.[1] ?? null) : known(null), [all, traces, names, logSpan?.[1]], small);
  const settled = useMemo(() => all?.whole && cases ? settledCheck(check, all, cases.running) : null, [check, all, cases]);
  const rule = useMemo(() => settled ? asRule(settled.found) : null, [settled]);
  const often = useMemo(() => rule && cases ? brokenMostOften(rule, traces, cases.table) : null, [rule, traces, cases]);
  const over = useSliced(() => rule && cases ? brokenOverTimeSlices(rule, cases.table, clock) : known(null), [rule, cases, clock], small);
  // Where the paths cannot be found among the cases (another field was checked), the check is told without them.
  if (!settled) return <Told check={check} loose={loose}><Kinds check={check} />{(load.status === "loading" || ready && (!all || all.whole)) && <p className="filters-hint" role="status">Looking these cases up in the log…</p>}</Told>;
  const lines = rule?.broken.length ? brokenSentences(rule, often, over) : [];
  return <Told check={settled.check} loose={loose}>
    {(lines.length > 0 || over?.since != null) && <div className="rule-why">
      {over && <ChangeBars since={over.since ?? over.periods.length} values={over.periods.map(({ name, cases: own, broken }) => ({ label: `${name}: ${broken ? `${count(broken)} of ${count(own)} cases differ (${smallShare(broken, own)})` : `none of ${count(own)} cases differs`}`, value: broken / own, counted: true }))} />}
      <ul className="compare-sentences">{lines.map((own, index) => <li key={index}>{own.map((run, at) => typeof run === "string" ? withUnits(run) : <strong key={at}>{withUnits(run.b)}</strong>)}</li>)}</ul>
    </div>}
    <Kinds check={settled.check} found={settled.found} traces={traces} log={log} />
  </Told>;
}

type Actions = Omit<CheckedLog, "data" | "logSpan">;

/** What the cases do otherwise, a line for each kind; with the cases, each line opens on them. */
function Kinds({ check, found, traces, log }: { check: ModelCheck; found?: Found; traces?: readonly Trace[]; log?: Actions }) {
  const [open, setOpen] = useState<string | null>(null), differ = check.cases - check.through - check.waiting;
  const all: PickedDifference = { kind: null, step: null };
  return <>
    <ul className="rule-list">{check.kinds.map((own) => <li key={own.kind} className="rule-broken">
      <div className="rule-row">
        <p><strong>{KIND_WORDS[own.kind]}</strong><span><em>{count(own.cases)} {own.cases === 1 ? "case" : "cases"}</em>, {shareText(own.cases, check.cases)} of all: {stepsWords(own)}</span></p>
        <span className="rule-actions"><button type="button" className="btn-ghost" aria-expanded={open === own.kind} aria-label={`${open === own.kind ? "Hide" : "Show"} the ${pickedWords({ kind: own.kind, step: null })}`} onClick={() => setOpen(open === own.kind ? null : own.kind)}>{open === own.kind ? "Hide" : found ? "Show the cases" : "Show the steps"}</button></span>
      </div>
      {open === own.kind && <OfKind check={check} own={own} found={found} traces={traces} log={log} />}
    </li>)}</ul>
    {found && traces && log && differ > 0 && <div className="query-actions checked-actions">
      <PickActions words={pickedWords(all)} cases={pickedCases(check, found, all)} of={traces.length} traces={traces} log={log} what={differ === 1 ? "the one that differs" : `the ${count(differ)} that differ`} />
      <TableExport copy={false} file={`${log.fileBase} - against the model`} label="what the cases do otherwise and every case that does" tables={() => checkTables(check, found, traces)} />
    </div>}
  </>;
}

/** Of one kind: its steps to choose from, and the cases with the step chosen. */
function OfKind({ check, own: { kind, steps, cases: every }, found, traces, log }: { check: ModelCheck; own: ModelCheck["kinds"][number]; found?: Found; traces?: readonly Trace[]; log?: Actions }) {
  const [step, setStep] = useState<string | null>(steps.length === 1 ? steps[0].step : null), [shown, setShown] = useState(SHOWN), [all, setAll] = useState(false);
  const picked = useMemo(() => ({ kind, step }), [kind, step]), words = pickedWords(picked);
  const cases = useMemo(() => found ? pickedCases(check, found, picked) : [], [check, found, picked]);
  const choose = (next: string | null) => { setStep(next); setShown(SHOWN); };
  return <div className="rule-cases">
    {steps.length > 1 && <div className="checked-steps" role="group" aria-label="The step it is">
      {found && <button type="button" className="btn-ghost" aria-pressed={step === null} onClick={() => choose(null)}>Any step <small>{count(every)}</small></button>}
      {(all ? steps : steps.slice(0, STEPS)).map((one) => found ? <button type="button" key={one.step} className="btn-ghost" aria-pressed={step === one.step} onClick={() => choose(one.step)}>{kind === "stop" && "after "}{one.step || "“ ”"} <small>{count(one.cases)}</small></button>
        : <span key={one.step}>{kind === "stop" && "after "}{one.step || "“ ”"} <small>{count(one.cases)}</small></span>)}
      {!all && steps.length > STEPS && <button type="button" className="link-button" onClick={() => setAll(true)}>{count(steps.length - STEPS)} more</button>}
    </div>}
    {found && traces && log && <>
      <div className="query-actions"><PickActions words={words} cases={cases} of={traces.length} traces={traces} log={log} what={cases.length === 1 ? "this case" : `these ${count(cases.length)}`} /></div>
      <div className="query-table-wrap"><table className="activity-table" aria-label={`The ${words}`}>
        <thead><tr><th>Case</th><th>What it does otherwise</th></tr></thead>
        <tbody>{cases.slice(0, shown).map((index) => <tr key={index}><td><CaseLink id={traces[index].case_id} from={`the ${words}, on Conformance`} /></td><td>{pathWords(check.paths[found.of[index]])}</td></tr>)}</tbody>
      </table></div>
      {cases.length > shown && <p className="filters-hint">and {count(cases.length - shown)} more <button type="button" className="link-button" onClick={() => setShown(shown + MORE)}>Show more</button></p>}
    </>}
  </div>;
}

function PickActions({ words, cases, of, traces, log: { busy, onFilterCases, onCompareCases }, what }: { words: string; cases: readonly number[]; of: number; traces: readonly Trace[]; log: Actions; what: string }) {
  const ids = () => cases.map((index) => traces[index].case_id);
  if (!cases.length || cases.length >= of) return null;
  return <>
    {onCompareCases && <button type="button" className="btn-ghost" title={`The ${words} beside all others: what kind of cases they are, how long they take, how they end`} onClick={() => onCompareCases({ ids: ids(), words, by: [], from: "Conformance" })}>Compare {what} with the others</button>}
    {onFilterCases && <button type="button" className="btn-ghost" disabled={busy} title={`Filter the log to the ${words} and show it`} onClick={() => onFilterCases(ids(), true, words)}>Keep only {what}</button>}
  </>;
}
