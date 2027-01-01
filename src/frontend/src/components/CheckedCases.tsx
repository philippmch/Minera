import { useEffect, useMemo, useState, type ReactNode } from "react";
import { dataClock } from "../log-clock";
import { loadedTraces, useTraces } from "../mine-traces";
import { asRule, checkedCaseSlices, checkTables, checkWords, KIND_WORDS, pathWords, pickedCases, pickedWords, settledCheck, stepsAloneWords, stepsWords, type CheckedCases as Found, type ModelCheck, type PickedDifference } from "../model-check";
import { fineByKind, fineIn, fineKey, fineOf, fineOffers, fineWords, KIND_TAKEN, moreWith, offerKeys, offerWords, type Fine, type FineOffer } from "../model-fine";
import { byCases, fitShare, forWords, moreForSome, offeredForSlices, offeredForWords, offerTaken, someWords, type FineFor, type OfferedFor } from "../fine-for-some";
import { fineForIn, withFine, withFineFor, type OwnModel } from "../own-model";
import { HELD_WORDS, heldPartWords, modelVerdict, verdictTables, verdictWords, type Held, type HeldKind, type ModelVerdict } from "../model-verdict";
import { logCasesSlices, type LogCases } from "../over-time";
import { shareText } from "../share-words";
import { known, SLICED_EVENTS, type Slices } from "../slices";
import type { MineraExport, Trace } from "../types";
import { CaseLink } from "./CaseLink";
import { goToPart } from "./PageSections";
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
export function CheckedCases({ check, log, loose = false, onSettled, own, held }: { /** Round RT: what a drawing says besides its steps; null while it is looked for. */ held?: Held | null; /** Round RQ: of a model of the user's own it is asked what is fine. */ own?: FineModel; check: ModelCheck; log?: CheckedLog; /** Round RI: the check once cases that still run are set aside. */ onSettled?: (check: ModelCheck, verdict: ModelVerdict | null) => void; /** The model allows much that no case does. */ loose?: boolean }) {
  return (check.cases > check.through || held !== undefined && check.cases > 0) && log ? <OfLog check={check} log={log} loose={loose} onSettled={onSettled} own={own} held={held} /> : <Told check={check} loose={loose}>{check.cases > check.through && <Kinds check={check} />}{own && <FineSteps check={check} model={own} />}</Told>;
}

function Told({ check, loose, verdict, pending = false, alone = pending, children }: { /** Only its steps were looked at. */ alone?: boolean; check: ModelCheck; loose: boolean; verdict?: ModelVerdict | null; /** What the model says besides its steps is still looked at. */ pending?: boolean; children?: ReactNode }) {
  const { head, line } = verdict ? verdictWords(verdict) : alone ? stepsAloneWords(check) : checkWords(check);
  // What follows a colon is the list of differences; this line comes between.
  const says = loose && (verdict ?? check).through + (verdict ?? check).waiting >= 0.95 * check.cases;
  return <section className="panel conf-panel checked-cases" aria-label="What the cases do against the model">
    <div className="panel-head"><h2>{head}</h2></div>
    <p>{says ? line.replace(/:$/, ".") : line}{says && " That says little by itself: the model also allows much that no case does, as its precision shows."}</p>
    {pending && <p className="filters-hint" role="status">Looking at its choices, times and rules…</p>}
    {children}
  </section>;
}

/** With the log's cases at hand: whose differ and since when, and each of them. */
function OfLog({ check, log: { data, logSpan, ...log }, loose, onSettled, own, held }: { held?: Held | null; own?: FineModel; check: ModelCheck; log: CheckedLog; loose: boolean; onSettled?: (check: ModelCheck, verdict: ModelVerdict | null) => void }) {
  const load = useTraces(data), traces = loadedTraces(load), ready = load.status === "ready" && traces.length > 0, small = !(data.event_count >= SLICED_EVENTS);
  const names = useMemo(() => data.activities.map(({ name }) => name), [data.activities]), clock = useMemo(() => dataClock(data, traces), [data, traces]);
  const all = useSliced<Found | null>(() => ready ? checkedCaseSlices(check, traces, names) : known(null), [ready, check, traces, names], small);
  const cases = useSliced(() => all?.whole ? logCasesSlices(traces, names, logSpan?.[1] ?? null) : known(null), [all, traces, names, logSpan?.[1]], small);
  const settled = useMemo(() => all?.whole && cases ? settledCheck(check, all, cases.running) : null, [check, all, cases]);
  const verdict = useMemo(() => settled && held && own && cases && cases.running.length === settled.found.of.length ? modelVerdict(own.own, held, settled, cases) : null, [settled, held, own?.own.columns, cases]), pending = held === null;
  const rule = useMemo(() => verdict ? verdict.result : settled ? asRule(settled.found) : null, [settled, verdict]);
  useEffect(() => { if (settled) onSettled?.(settled.check, verdict); }, [settled, verdict, onSettled]);
  // Where the paths cannot be found among the cases (another field was checked), the check is told without them.
  const looking = load.status === "loading" || ready && (!all || all.whole);
  if (!settled) return <Told check={check} loose={loose} alone={looking && held !== undefined}><Kinds check={check} />{own && <FineSteps check={check} model={own} />}{looking && <p className="filters-hint" role="status">Looking these cases up in the log…</p>}</Told>;
  return <Told check={settled.check} loose={loose} verdict={verdict} pending={pending}>
    {rule && cases && <WhoseLines rule={rule} traces={traces} table={cases.table} clock={clock} small={small} does={["differ", "differs"]} />}
    <Kinds check={settled.check} found={settled.found} traces={traces} log={log} fine={own && fineIn(own.own)} some={own && fineForIn(own.own)} verdict={verdict} />
    {own && <FineSteps check={settled.check} model={own} of={cases ? { found: settled.found, cases, small, verdict } : null} />}
  </Told>;
}

/** The parts of the page that have the rest, and what they are called here. */
const HELD_PARTS: Record<HeldKind, string> = { choice: "The model's choices", time: "The times the model gives", rule: "The rules the model gives" }, PART_WORDS: Record<HeldKind, string> = { choice: "the choices", time: "the times", rule: "the rules" };
type Actions = Omit<CheckedLog, "data" | "logSpan">;

/** What the cases do otherwise, a line for each kind; with the cases, each line opens on them. */
function Kinds({ check, found, traces, log, fine, some, verdict }: { verdict?: ModelVerdict | null; fine?: ReadonlySet<string>; some?: readonly FineFor[]; check: ModelCheck; found?: Found; traces?: readonly Trace[]; log?: Actions }) {
  const [open, setOpen] = useState<string | null>(null), differ = verdict ? verdict.result.broken.length : check.cases - check.through - check.waiting;
  const all: PickedDifference = { kind: null, step: null };
  return <>
    {check.kinds.length + (verdict?.parts.length ?? 0) > 0 && <ul className="rule-list">{check.kinds.map((own) => <li key={own.kind} className="rule-broken">
      <div className="rule-row">
        <p><strong>{KIND_WORDS[own.kind]}</strong><span><em>{count(own.cases)} {own.cases === 1 ? "case" : "cases"}</em>, {shareText(own.cases, check.cases)} of all: {stepsWords(own)}</span></p>
        <span className="rule-actions"><button type="button" className="btn-ghost" aria-expanded={open === own.kind} aria-label={`${open === own.kind ? "Hide" : "Show"} the ${pickedWords({ kind: own.kind, step: null })}`} onClick={() => setOpen(open === own.kind ? null : own.kind)}>{open === own.kind ? "Hide" : found ? "Show the cases" : "Show the steps"}</button></span>
      </div>
      {open === own.kind && <OfKind check={check} own={own} found={found} traces={traces} log={log} />}
    </li>)}
      {verdict?.parts.map((own) => <li key={own.kind} className="rule-broken"><div className="rule-row">
        <p><strong>{HELD_WORDS[own.kind]}</strong><span><em>{count(own.cases.length)} {own.cases.length === 1 ? "case" : "cases"}</em>, {shareText(own.cases.length, check.cases)} of all: {heldPartWords(own)}</span></p>
        <span className="rule-actions"><button type="button" className="btn-ghost" onClick={() => goToPart(HELD_PARTS[own.kind])}>See {PART_WORDS[own.kind]}</button></span>
      </div></li>)}</ul>}
    {found && traces && log && differ > 0 && <div className="query-actions checked-actions">
      <PickActions words={pickedWords(all)} cases={verdict ? verdict.result.broken : pickedCases(check, found, all)} of={traces.length} traces={traces} log={log} from="Conformance" what={differ === 1 ? "the one that differs" : `the ${count(differ)} that differ`} />
      <TableExport copy={false} file={`${log.fileBase} - against the model`} label="what the cases do otherwise and every case that does" tables={() => checkTables(check, found, traces, fine, some, verdict && verdictTables(verdict))} />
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
/** Round RR: the cases, where they were found, to tell of whom something is. */
interface OfCases { found: Found; cases: LogCases; small: boolean; /** Round RT: where the model says more than its steps. */ verdict?: ModelVerdict | null; }
function* whoseOffers(offers: readonly FineOffer[], check: ModelCheck, { found, cases }: OfCases): Slices<ReadonlyMap<FineOffer, OfferedFor>> {
  const whose = new Map<FineOffer, OfferedFor>();
  for (const offer of offers) { const own = yield* offeredForSlices(offer, check, found, cases.table, cases.running); if (own) whose.set(offer, own); }
  return whose;
}
const NOBODY: ReadonlyMap<FineOffer, OfferedFor> = new Map();
/** Round RQ: what the cases do otherwise and may be allowed to: a model often says less than everybody knows. */
function FineSteps({ check, model: { own, busy, onChange }, of = null }: { check: ModelCheck; model: FineModel; of?: OfCases | null }) {
  const [all, setAll] = useState(false), offers = useMemo(() => fineOffers(check), [check]), listed = useMemo(() => all ? offers : offers.slice(0, OFFERS), [all, offers]);
  const taken = useMemo(() => fineByKind([...[...fineIn(own) ?? []].flatMap((key) => fineOf(key) ?? []), ...[...own.uncounted].filter((step) => !own.any?.has(step)).map((step): Fine => ({ kind: "new", step }))]), [own]), some = useMemo(() => byCases(fineForIn(own)), [own]);
  // Round RR: which cases it is that do it, where a column of the log says so.
  const whose = useSliced(() => of ? whoseOffers(listed, check, of) : known(NOBODY), [listed, check, of?.found, of?.cases], !of || of.small) ?? NOBODY;
  // Round RT: a case that also goes another way at a choice would not do all the model says with this either.
  const verdict = of?.verdict ?? null, told = verdict ?? check, besides = verdict?.parts.length ? verdict.besides : undefined;
  const more = (one: FineOffer, for_ = whose.get(one)) => of && (for_ || besides) ? moreForSome(check, of.found, [offerTaken(one, for_)], besides) : one.more;
  const together = useMemo(() => { const all_ = listed.length < 2 ? 0 : of && (whose.size || besides) ? moreForSome(check, of.found, listed.map((one) => offerTaken(one, whose.get(one))), besides) : moreWith(check, new Set(listed.flatMap(offerKeys))); return all_ > Math.max(0, ...listed.map((one) => more(one))) && all_ >= 0.01 * check.cases ? all_ : 0; }, [check, listed, whose, of?.found, besides]);
  if (!offers.length && !taken.length && !some.length) return null;
  const take = (keys: readonly string[], on: boolean) => onChange(withFine(own, keys, on)), forSome = ({ kind, steps }: FineOffer, { of: cases }: OfferedFor): FineFor[] => steps.map((step) => ({ kind, step, of: cases }));
  const takeAll = () => onChange(withFineFor(withFine(own, listed.filter((one) => !whose.has(one)).flatMap(offerKeys), true), listed.flatMap((one) => { const for_ = whose.get(one); return for_ ? forSome(one, for_) : []; }), true));
  return <div className="own-extra fine-steps">
    {offers.length > 0 && <>
      <h3>Is some of this fine?</h3>
      <p>A model often says less than everybody knows. What you take as fine is no difference any more, here, in the report and on Compare.</p>
      <ul className="rule-list">{listed.map((one) => { const for_ = whose.get(one), gain = more(one, for_); return <li key={offerKeys(one).join()}><div className="rule-row">
        <p><strong title={fineWords(one, true)}>{fineWords(one)}</strong><span>{offerWords(for_ || besides && gain < 0.01 * check.cases ? { ...one, more: 0 } : { ...one, more: gain }, told)}</span>{for_ && <span>{offeredForWords(for_)}{gain >= 0.01 * check.cases && ` Fine for these, ${fitShare(told, gain)} of the cases would do what the model says.`}</span>}</p>
        <span className="rule-actions">{for_ && <button type="button" className="btn-ghost" disabled={busy} title={`Fine for cases with ${forWords(for_.of, true)}`} aria-label={`Fine for cases with ${forWords(for_.of)}: ${fineWords(one)}`} onClick={() => onChange(withFineFor(own, forSome(one, for_), true))}>Fine for these</button>}
          <button type="button" className={for_ ? "link-button" : "btn-ghost"} disabled={busy} aria-label={`${for_ ? "Fine for all" : "That is fine"}: ${fineWords(one)}`} onClick={() => take(offerKeys(one), true)}>{for_ ? "Fine for all" : "That is fine"}</button></span>
      </div></li>; })}</ul>
      {(offers.length > OFFERS || together > 0) && <p className="filters-hint">{together > 0 && <>With {listed.length === 2 ? "both" : `all ${count(listed.length)} of these`}, {shareText(told.through + together, check.cases)} of the cases would do what the model says. <button type="button" className="link-button" disabled={busy} onClick={takeAll}>{listed.length === 2 ? "Both are fine" : `All ${count(listed.length)} are fine`}</button>{offers.length > OFFERS && " · "}</>}{offers.length > OFFERS && <button type="button" className="link-button" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${count(offers.length - OFFERS)} more`}</button>}</p>}
    </>}
    {taken.length + some.length > 0 && <div className="fine-taken"><h3>Taken as fine</h3>
      {taken.map(({ kind, steps }) => <div className="written-steps-left" key={kind}><span>{KIND_TAKEN[kind]}</span>{steps.map((step) => <button type="button" className="written-step" key={step} disabled={busy} title="Count it as a difference again" aria-label={`Count it again: ${fineWords({ kind, steps: [step] })}`} onClick={() => take([fineKey({ kind, step })], false)}>{step || "“ ”"} ×</button>)}{steps.length > 1 && <button type="button" className="link-button" disabled={busy} onClick={() => take(offerKeys({ kind, steps }), false)}>Count them again</button>}</div>)}
      {some.map(({ kind, steps, of: cases }) => { const every = steps.map((step): FineFor => ({ kind, step, of: cases })); return <div className="written-steps-left" key={`${kind} ${steps.join()} ${forWords(cases, true)}`}><span>{KIND_TAKEN[kind]}</span>{every.map((one) => <button type="button" className="written-step" key={one.step} disabled={busy} title="Count it as a difference again" aria-label={`Count it again: ${someWords([one])[0]}`} onClick={() => onChange(withFineFor(own, [one], false))}>{one.step || "“ ”"} ×</button>)}<span title={forWords(cases, true)}>for cases with {forWords(cases)}</span>{every.length > 1 && <button type="button" className="link-button" disabled={busy} onClick={() => onChange(withFineFor(own, every, false))}>Count them again</button>}</div>; })}
    </div>}
  </div>;
}
