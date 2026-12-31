import { useEffect, useMemo, useState, type ReactNode } from "react";
import { dataClock } from "../log-clock";
import { loadedTraces, useTraces } from "../mine-traces";
import { asRule, checkedCaseSlices, checkTables, checkWords, KIND_WORDS, pathWords, pickedCases, pickedWords, settledCheck, stepsWords, type CheckedCases as Found, type ModelCheck, type PickedDifference } from "../model-check";
import { fineByKind, fineIn, fineKey, fineOf, fineOffers, fineWords, KIND_TAKEN, moreWith, offerKeys, offerWords, type Fine } from "../model-fine";
import { withFine, type OwnModel } from "../own-model";
import { logCasesSlices } from "../over-time";
import { shareText } from "../share-words";
import { known, SLICED_EVENTS } from "../slices";
import type { MineraExport, Trace } from "../types";
import { CaseLink } from "./CaseLink";
import { PickActions, WhoseLines, type PickedLog } from "./PickedCases";
import { TableExport } from "./TableExport";
import { useSliced } from "./useSliced";

const count = (value: number) => value.toLocaleString("en-US");
const SHOWN = 10, MORE = 40, STEPS = 12;

/** The open log behind a check, whose cases can be looked at. */
export interface CheckedLog extends PickedLog {
  data: MineraExport;
  /** The first and last time (ms) of the log as opened. */
  logSpan?: readonly [number, number] | null;
  fileBase: string;
  /** Round RL: every month beside the others, on Compare. */
  onCompareMonths?: () => void;
}

/** A model of the user's own, and how it is changed. */
export interface FineModel { own: OwnModel; busy: boolean; onChange: (own: OwnModel) => void; }

/** Round QJ: how many cases do what a model says, what the others do instead, and which cases those are. */
export function CheckedCases({ check, log, loose = false, onSettled, own }: { /** Round RQ: of a model of the user's own it is asked what is fine. */ own?: FineModel; check: ModelCheck; log?: CheckedLog; /** Round RI: the check once cases that still run are set aside. */ onSettled?: (check: ModelCheck) => void; /** The model allows much that no case does. */ loose?: boolean }) {
  return check.cases > check.through && log ? <OfLog check={check} log={log} loose={loose} onSettled={onSettled} own={own} /> : <Told check={check} loose={loose}>{check.cases > check.through && <Kinds check={check} />}{own && <FineSteps check={check} model={own} />}</Told>;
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
function OfLog({ check, log: { data, logSpan, ...log }, loose, onSettled, own }: { own?: FineModel; check: ModelCheck; log: CheckedLog; loose: boolean; onSettled?: (check: ModelCheck) => void }) {
  const load = useTraces(data), traces = loadedTraces(load), ready = load.status === "ready" && traces.length > 0, small = !(data.event_count >= SLICED_EVENTS);
  const names = useMemo(() => data.activities.map(({ name }) => name), [data.activities]), clock = useMemo(() => dataClock(data, traces), [data, traces]);
  const all = useSliced<Found | null>(() => ready ? checkedCaseSlices(check, traces, names) : known(null), [ready, check, traces, names], small);
  const cases = useSliced(() => all?.whole ? logCasesSlices(traces, names, logSpan?.[1] ?? null) : known(null), [all, traces, names, logSpan?.[1]], small);
  const settled = useMemo(() => all?.whole && cases ? settledCheck(check, all, cases.running) : null, [check, all, cases]);
  const rule = useMemo(() => settled ? asRule(settled.found) : null, [settled]);
  useEffect(() => { if (settled) onSettled?.(settled.check); }, [settled, onSettled]);
  // Where the paths cannot be found among the cases (another field was checked), the check is told without them.
  if (!settled) return <Told check={check} loose={loose}><Kinds check={check} />{own && <FineSteps check={check} model={own} />}{(load.status === "loading" || ready && (!all || all.whole)) && <p className="filters-hint" role="status">Looking these cases up in the log…</p>}</Told>;
  return <Told check={settled.check} loose={loose}>
    {rule && cases && <WhoseLines rule={rule} traces={traces} table={cases.table} clock={clock} small={small} does={["differ", "differs"]} />}
    <Kinds check={settled.check} found={settled.found} traces={traces} log={log} fine={own && fineIn(own.own)} />
    {own && <FineSteps check={settled.check} model={own} />}
  </Told>;
}

type Actions = Omit<CheckedLog, "data" | "logSpan">;

/** What the cases do otherwise, a line for each kind; with the cases, each line opens on them. */
function Kinds({ check, found, traces, log, fine }: { fine?: ReadonlySet<string>; check: ModelCheck; found?: Found; traces?: readonly Trace[]; log?: Actions }) {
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
      <PickActions words={pickedWords(all)} cases={pickedCases(check, found, all)} of={traces.length} traces={traces} log={log} from="Conformance" what={differ === 1 ? "the one that differs" : `the ${count(differ)} that differ`} />
      <TableExport copy={false} file={`${log.fileBase} - against the model`} label="what the cases do otherwise and every case that does" tables={() => checkTables(check, found, traces, fine)} />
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
      {(all ? steps : steps.slice(0, STEPS)).map((one) => found ? <button type="button" key={one.step} className="btn-ghost" aria-pressed={step === one.step} onClick={() => choose(one.step)}>{kind === "stop" ? "after " : kind === "begin" && "with "}{one.step || "“ ”"} <small>{count(one.cases)}</small></button>
        : <span key={one.step}>{kind === "stop" ? "after " : kind === "begin" && "with "}{one.step || "“ ”"} <small>{count(one.cases)}</small></span>)}
      {!all && steps.length > STEPS && <button type="button" className="link-button" onClick={() => setAll(true)}>{count(steps.length - STEPS)} more</button>}
    </div>}
    {found && traces && log && <>
      <div className="query-actions"><PickActions words={words} cases={cases} of={traces.length} traces={traces} log={log} from="Conformance" what={cases.length === 1 ? "this case" : `these ${count(cases.length)}`} /></div>
      <div className="query-table-wrap"><table className="activity-table" aria-label={`The ${words}`}>
        <thead><tr><th>Case</th><th>What it does otherwise</th></tr></thead>
        <tbody>{cases.slice(0, shown).map((index) => <tr key={index}><td><CaseLink id={traces[index].case_id} from={`the ${words}, on Conformance`} /></td><td>{pathWords(check.paths[found.of[index]])}</td></tr>)}</tbody>
      </table></div>
      {cases.length > shown && <p className="filters-hint">and {count(cases.length - shown)} more <button type="button" className="link-button" onClick={() => setShown(shown + MORE)}>Show more</button></p>}
    </>}
  </div>;
}

const OFFERS = 4;
/** Round RQ: what the cases do otherwise and may be allowed to: a model often says less than everybody knows. */
function FineSteps({ check, model: { own, busy, onChange } }: { check: ModelCheck; model: FineModel }) {
  const [all, setAll] = useState(false), offers = useMemo(() => fineOffers(check), [check]), listed = all ? offers : offers.slice(0, OFFERS);
  const taken = useMemo(() => fineByKind([...[...fineIn(own) ?? []].flatMap((key) => fineOf(key) ?? []), ...[...own.uncounted].filter((step) => !own.any?.has(step)).map((step): Fine => ({ kind: "new", step }))]), [own]);
  const together = useMemo(() => { const more = listed.length > 1 ? moreWith(check, new Set(listed.flatMap(offerKeys))) : 0; return more > Math.max(...listed.map((one) => one.more)) && more >= 0.01 * check.cases ? more : 0; }, [check, listed]);
  if (!offers.length && !taken.length) return null;
  const take = (keys: readonly string[], on: boolean) => onChange(withFine(own, keys, on));
  return <div className="own-extra fine-steps">
    {offers.length > 0 && <>
      <h3>Is some of this fine?</h3>
      <p>A model often says less than everybody knows. What you take as fine is no difference any more, here, in the report and on Compare.</p>
      <ul className="rule-list">{listed.map((one) => <li key={offerKeys(one).join()}><div className="rule-row">
        <p><strong title={fineWords(one, true)}>{fineWords(one)}</strong><span>{offerWords(one, check)}</span></p>
        <span className="rule-actions"><button type="button" className="btn-ghost" disabled={busy} aria-label={`That is fine: ${fineWords(one)}`} onClick={() => take(offerKeys(one), true)}>That is fine</button></span>
      </div></li>)}</ul>
      {(offers.length > OFFERS || together > 0) && <p className="filters-hint">{together > 0 && <>With {listed.length === 2 ? "both" : `all ${count(listed.length)} of these`}, {shareText(check.through + together, check.cases)} of the cases would do what the model says. <button type="button" className="link-button" disabled={busy} onClick={() => take(listed.flatMap(offerKeys), true)}>{listed.length === 2 ? "Both are fine" : `All ${count(listed.length)} are fine`}</button> </>}{offers.length > OFFERS && <button type="button" className="link-button" onClick={() => setAll(!all)}>{all ? "Show fewer" : `${count(offers.length - OFFERS)} more`}</button>}</p>}
    </>}
    {taken.length > 0 && <div className="fine-taken"><h3>Taken as fine</h3>{taken.map(({ kind, steps }) => <div className="written-steps-left" key={kind}><span>{KIND_TAKEN[kind]}</span>{steps.map((step) => <button type="button" className="written-step" key={step} disabled={busy} title="Count it as a difference again" aria-label={`Count it again: ${fineWords({ kind, steps: [step] })}`} onClick={() => take([fineKey({ kind, step })], false)}>{step || "“ ”"} ×</button>)}{steps.length > 1 && <button type="button" className="link-button" disabled={busy} onClick={() => take(offerKeys({ kind, steps }), false)}>Count them again</button>}</div>)}</div>}
  </div>;
}
