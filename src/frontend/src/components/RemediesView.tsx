import { useEffect, useMemo, useRef, useState } from "react";
import { targetAmount, targetHead, TARGET_UNITS, type TargetUnit } from "../case-target";
import type { FlatCases } from "../flat-cases";
import { loadedTraces, useTraces } from "../mine-traces";
import { shownLogName } from "../opened-log-file";
import { BARS_TITLE, HOW_COUNTED, keptShare, remedyBars, remediesSheet, togetherSentences } from "../remedies-report";
import { hasLimit, MOST_REMEDIES, remedyKey, remedyReady, remedyWords, takeAsked, withoutWas, useRemedies, type Remedy, type RemedyKind } from "../remedies";
import { sinceDay, sinceSheet } from "../remedy-since-report";
import { wasSlices, wholeTarget } from "../remedy-since";
import { roundLimit, waitsFoundSlices, type Chains } from "../remedy-effects";
import { shareText } from "../share-words";
import { known } from "../slices";
import type { MineraExport } from "../types";
import { withUnits } from "../unit-words";
import { useWorkingHours } from "../working-hours";
import { logDateOnly } from "../attribute-breakdown";
import { CardRows } from "./CardRows";
import { CrossBars } from "./CrossBars";
import { RemediesSince } from "./RemediesSince";
import { TableExport } from "./TableExport";
import { TargetControl } from "./TargetControl";
import { TraceLoadNote } from "./TraceLoadNote";
import { useGroupings } from "./useGroupings";
import { logEndOf, useRemediesSince } from "./useRemediesSince";
import { useRemedyEffects } from "./useRemedyEffects";
import { useSliced } from "./useSliced";
import { WorkingHoursControl } from "./WorkingHoursControl";

const count = (value: number) => value.toLocaleString("en-US");
const NONE: readonly Remedy[] = [];
/** The share of a step's times done by people outside from which on it is theirs. */
const THEIRS = 0.8;

/** The steps nearly always done by somebody outside ("Customer"), with whom: no staff can hold a limit for them. */
function theirSteps({ people, steps, names }: FlatCases, outsiders: readonly string[]): ReadonlyMap<string, string> {
  const found = new Map<string, string>(), apart = new Set(outsiders.map((name) => name.trim().toLowerCase()));
  if (!people || !apart.size) return found;
  const own = people.names.map((name) => apart.has(name)), all = new Int32Array(names.length), theirs = new Int32Array(names.length), who = new Int32Array(names.length).fill(-1);
  steps.forEach((step, at) => { const doer = people.of[at]; all[step]++; if (doer >= 0 && own[doer]) { theirs[step]++; who[step] = doer; } });
  names.forEach((name, step) => { if (all[step] && theirs[step] >= THEIRS * all[step]) found.set(name, people.spelled?.[who[step]] ?? people.names[who[step]]); });
  return found;
}

const KIND_WORDS: Record<RemedyKind, string> = { wait: "A wait is shorter", work: "A step takes less time", once: "A step is not done over again", without: "A step is left out" };

/** Round LM-C376: what it would bring to change something: proposals from the log, one's own, and all that are ticked at once. */
export function RemediesView({ data, filtered, wholeId, busy = false, fileBase, onFilterCases, onShowReport }: {
  data: MineraExport; filtered: boolean; wholeId?: string; busy?: boolean; fileBase: string;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void; onShowReport?: () => void;
}) {
  const load = useTraces(data), traces = loadedTraces(load), ready = load.status === "ready", name = shownLogName(data.dataset);
  const [working, setWorking] = useWorkingHours(), [kept, setKept] = useRemedies(name);
  const state = useGroupings({ data, traces, ready, filtered, wholeId, needed: ready, listed: false, since: null }), { flat, schedule, duration, clock, small } = state;
  const days = useMemo(() => ready && logDateOnly(traces, clock), [ready, traces, clock]);
  /** Those typed here, or ticked when the page opened: they stay in the table when they are unticked. */
  const [asked] = useState(() => takeAsked(name)), [own, setOwn] = useState<readonly Remedy[]>(kept), [drafts, setDrafts] = useState<ReadonlyMap<string, Pick<Remedy, "amount" | "unit">>>(new Map());
  const drafted = (remedy: Remedy): Remedy => { const draft = drafts.get(remedyKey(remedy)); return draft ? { ...remedy, ...draft } : remedy; };
  const extra = useMemo(() => own.map(drafted).filter(remedyReady), [own, drafts]); // eslint-disable-line react-hooks/exhaustive-deps
  const { basis, suggested, each, all } = useRemedyEffects(state, { together: kept, days, suggest: true }, extra);
  const found = useSliced(() => basis ? waitsFoundSlices(basis.chains) : known(null), [basis], small);
  // Round LM-C377: how things stand now goes along with what is ticked, for the next export to be held against; what an earlier one said stays.
  const end = logEndOf(state), since = useRemediesSince(state, basis, kept), fresh = useMemo(() => end === null ? NONE : kept.filter((remedy) => remedyReady(remedy) && (!remedy.was || remedy.was.until === end)), [kept, end]), freshKey = JSON.stringify(withoutWas(fresh)), target = wholeTarget(state.targetSettings), targetKey = JSON.stringify(target);
  const stood = useSliced(function* () { return basis && state.running && state.results && end !== null && fresh.length ? { key: freshKey, was: yield* wasSlices({ ...basis, running: state.running, end, schedule }, fresh, { log: name, part: filtered, days, target, result: target ? state.results.find((own) => own.target.id === String(state.targetSettings.findIndex((setting) => wholeTarget([setting])))) : null }) } : null; }, [basis, state.running, state.results, end, freshKey, schedule, name, filtered, days, targetKey], small);
  useEffect(() => {
    if (!stood || stood.key !== freshKey) return;
    const own = new Map(fresh.map((remedy, at) => [remedyKey(remedy), stood.was[at]])), next = kept.map((remedy) => { const was = own.get(remedyKey(remedy)); return was ? { ...remedy, was } : remedy; });
    if (JSON.stringify(next) !== JSON.stringify(kept)) setKept(next);
  }, [stood, freshKey, fresh, kept]); // eslint-disable-line react-hooks/exhaustive-deps
  const theirs = useMemo(() => flat ? theirSteps(flat, state.outsiders) : new Map<string, string>(), [flat, state.outsiders]);
  const [before, setBefore] = useState<readonly Remedy[] | null>(null);
  const settled = useRef(false), others = useRef<HTMLDivElement>(null);
  // Asked about on Timing ("If shorter?"): ticked at the limit half of them keep to, so that the answer is there at once.
  useEffect(() => {
    if (!asked || settled.current || !basis || !found) return;
    settled.current = true;
    const names = basis.chains.table.names, wait = found.waits.find(({ from, to }) => names[from] === asked.from && names[to] === asked.to);
    if (!wait) { others.current?.scrollIntoView({ block: "center" }); return; }
    const remedy: Remedy = { kind: "wait", step: asked.from, to: asked.to, ...roundLimit(Math.max(wait.median, days ? (schedule?.dayHours ?? 24) * 3600 : 0), schedule?.dayHours ?? 24, days) }, key = remedyKey(remedy);
    if (kept.length < MOST_REMEDIES && !kept.some((other) => remedyKey(other) === key)) { setOwn((before) => [...before, remedy]); setKept([...kept, remedy]); }
  }, [asked, basis, found]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ready) return <TraceLoadNote load={load} cases={data.trace_count} />;

  const rows: Remedy[] = [], keys = new Set<string>();
  for (const remedy of [...suggested ?? NONE, ...own, ...kept]) { const key = remedyKey(remedy); if (keys.has(key)) continue; keys.add(key); rows.push(kept.find((other) => remedyKey(other) === key) ?? own.find((other) => remedyKey(other) === key) ?? remedy); }
  const askedKey = asked && remedyKey({ kind: "wait", step: asked.from, to: asked.to });
  if (askedKey && keys.has(askedKey)) rows.unshift(...rows.splice(rows.findIndex((remedy) => remedyKey(remedy) === askedKey), 1));
  const came = new Map((since ?? []).flatMap(({ until, each: own }) => own.flatMap(({ remedy, state: what }) => what === "done" ? [[remedyKey(remedy), until] as const] : [])));
  const isKept = (key: string) => kept.some((remedy) => remedyKey(remedy) === key);
  const keep = (remedy: Remedy) => { const key = remedyKey(remedy); setKept(isKept(key) ? kept.map((other) => remedyKey(other) === key ? remedy : other) : [...kept, remedy].slice(0, MOST_REMEDIES)); };
  const tick = (remedy: Remedy) => { const key = remedyKey(remedy); if (!isKept(key)) { if (remedyReady(remedy)) keep(remedy); return; } setOwn([...own.filter((other) => remedyKey(other) !== key), remedy]); setKept(kept.filter((other) => remedyKey(other) !== key)); };
  const limitTo = (remedy: Remedy, part: Pick<Remedy, "amount" | "unit">) => { const key = remedyKey(remedy), next = { ...remedy, ...part }; setDrafts(new Map(drafts).set(key, { amount: next.amount, unit: next.unit })); if (remedyReady(next)) keep(next); };
  const add = (remedy: Remedy) => { setOwn([...own.filter((other) => remedyKey(other) !== remedyKey(remedy)), remedy]); setDrafts((before) => { const after = new Map(before); after.delete(remedyKey(remedy)); return after; }); keep(remedy); };

  const targets = state.results?.map(({ target }) => target) ?? [], told = all?.told ?? null, bars = told && told.outcome.changed ? remedyBars(told) : null, sentences = told ? togetherSentences(told, all!.remedies.length, duration) : [];
  const written = { remedies: rows.map(drafted).filter(remedyReady), each: each ?? new Map(), all: told, keyOf: remedyKey, schedule };
  const keepCases = (places: Int32Array, text: string) => onFilterCases?.(Array.from(places, (place) => flat!.ids[place]), true, text);
  const missing = (remedy: Remedy) => basis !== null && [remedy.step, ...(remedy.to === undefined ? [] : [remedy.to])].find((step) => !basis.chains.table.names.includes(step));
  const anew = (remedies: readonly Remedy[]) => { setBefore(kept); const again = new Set(remedies.map(remedyKey)); setKept(kept.map((remedy) => { if (!again.has(remedyKey(remedy))) return remedy; const { was: _was, ...rest } = remedy; return rest; })); };
  return <>
    {since && since.length > 0 && <RemediesSince told={since} name={name} state={state} filtered={filtered} onAnew={anew} />}
    {before && !since?.length && <p className="filters-hint" role="status">The next export is held against this log now. <button type="button" className="link-button" onClick={() => { const was = new Map(before.map((remedy) => [remedyKey(remedy), remedy.was])); setKept(kept.map((remedy) => { const own = was.get(remedyKey(remedy)); return own ? { ...remedy, was: own } : remedy; })); setBefore(null); }}>Undo</button></p>}
    <section className="panel reveal remedies" aria-label="What would help">
      <div className="panel-head"><h2>All that is ticked, together</h2>{told && <TableExport file={`${fileBase} - what would help`} label="what each change would bring" tables={() => [...(since?.length ? [sinceSheet(since, { name, clock, schedule })] : []), remediesSheet(written)]} />}</div>
      <div className="view-settings">
        <WorkingHoursControl working={working} setWorking={setWorking} schedule={schedule} clock={clock} />
        <TargetControl settings={state.targetSettings} onChange={state.setTargets} working={schedule !== null} steps={data.activities} columns={flat?.columns} table={flat ?? undefined} />
      </div>
      {sentences.length > 0 && told ? <>
        {sentences.map((line, at) => <p key={at} className="remedies-told" role="status">{line.map((run, place) => typeof run === "string" ? withUnits(run) : <strong key={place}>{withUnits(run.b)}</strong>)}</p>)}
        {bars && <CrossBars chart={bars} title={BARS_TITLE} duration={duration} />}
        <p className="filters-hint">It is in the <button type="button" className="link-button" onClick={onShowReport}>report</button> too. The next export of this process says whether it has come about.</p>
      </> : <p className="empty-note" role="status">{kept.length ? all ? "These cases do not have the steps of what is ticked below." : "Counting the cases again…" : "Tick below what could be done differently, and this says what it would have meant for the cases of this log."}</p>}
    </section>
    <section className="panel reveal remedies" aria-label="What could be done differently">
      <div className="panel-head"><h2>What could be done differently</h2></div>
      {!each || !suggested ? <p className="empty-note" role="status">Looking for what takes the most time…</p> : <>
        {rows.length > 0 ? <p className="query-intro">{askedKey && keys.has(askedKey) ? "The wait you asked about comes first, then what would save the most." : suggested.length > 0 ? "What would save the most comes first." : ""}{suggested.length > 0 ? " A limit is the time half of the cases keep to already; type another to see what that brings." : " Nothing takes much of the time by itself: no wait, and no step done over again."}{filtered ? ` Of the ${count(traces.length)} cases the filters keep.` : ""}</p>
          : <p className="empty-note" role="status">No wait and no repeated step takes much of the time of these cases by itself. Ask about one of your own below.</p>}
        {rows.length > 0 && <CardRows><table className={`activity-table remedies-table${schedule ? " remedies-worked" : ""}`}><thead><tr><th>If…</th><th>Cases it changes</th><th title="Half of the finished cases are over within this time">Typical case</th><th title="Of all finished cases, also those it does not change">Saved on average</th>{targets.map((target) => <th key={target.id}>{targetHead(target)}</th>)}{onFilterCases && <th><span className="visually-hidden">Its cases</span></th>}</tr></thead>
          <tbody>{rows.map((stored) => { const remedy = drafted(stored), key = remedyKey(remedy), wrong = hasLimit(remedy) && !remedyReady(remedy), own = wrong ? null : each.get(key), lacks = missing(remedy), who = remedy.kind === "wait" ? theirs.get(remedy.to ?? "") : remedy.kind === "work" ? theirs.get(remedy.step) : undefined;
            return <tr key={key}><td><div className="remedy-name"><input type="checkbox" aria-label={remedyWords(remedy, schedule)} checked={isKept(key)} disabled={!isKept(key) && (wrong || kept.length >= MOST_REMEDIES)} onChange={() => tick(remedy)} />
              <span><RemedyLine remedy={remedy} working={schedule !== null} onLimit={(part) => limitTo(remedy, part)} />{who && <small className="remedy-note">It is {who} who does “{remedy.kind === "wait" ? remedy.to : remedy.step}”, not staff.</small>}{came.has(key) && <small className="remedy-note">It has come about since {sinceDay(came.get(key)!, clock)}; the cases from before count here too.</small>}{wrong && <small className="remedy-note" role="alert">Write the time as a number, such as 5 or 1.5.</small>}</span></div></td>
              {own ? <><td>{own.outcome.changed ? <>{count(own.outcome.changed)} <small>({shareText(own.outcome.changed, own.outcome.cases)})</small></> : "none"}</td><td>{duration(own.outcome.median[1])} <small>{duration(own.outcome.median[1]) === duration(own.outcome.median[0]) ? "as now" : `now ${duration(own.outcome.median[0])}`}</small></td><td>{own.outcome.changed ? duration(own.outcome.mean[0] - own.outcome.mean[1]) : "–"}</td>
                {targets.map((target) => { const held = own.outcome.targets.find(({ target: { id } }) => id === target.id); return <td key={target.id}>{held ? <>{keptShare(held.then)} <small>{held.then.met === held.now.met ? "as now" : `now ${keptShare(held.now)}`}</small></> : "–"}</td>; })}
                {onFilterCases && <td>{own.places.length > 0 && own.places.length < traces.length && <button type="button" className="btn-ghost timing-why-toggle" disabled={busy} title={`Filter the log to the ${count(own.places.length)} cases it changes`} onClick={() => keepCases(own.places, `cases that would be over sooner: ${remedyWords(remedy, schedule)}`)}>Keep these</button>}</td>}</>
                : <td colSpan={3 + targets.length + (onFilterCases ? 1 : 0)}>{lacks ? `These cases do not have the step “${lacks}”.` : wrong ? "" : "Counting…"}</td>}</tr>; })}</tbody></table></CardRows>}
        <div ref={others}>
        <OwnRemedy key={askedKey && !keys.has(askedKey) ? askedKey : ""} asked={askedKey && keys.has(askedKey) ? null : asked} steps={data.activities.map((activity) => activity.name)} chains={basis!.chains} waits={found?.waits ?? null} works={found?.works ?? null} dayHours={schedule?.dayHours ?? 24} days={days} working={schedule !== null} duration={duration} full={kept.length >= MOST_REMEDIES} onAdd={add} /></div>
        <p className="filters-hint">{HOW_COUNTED}</p>
      </>}
    </section>
  </>;
}

function Limit({ remedy, working, onLimit, of }: { remedy: Pick<Remedy, "amount" | "unit">; working: boolean; onLimit: (part: Pick<Remedy, "amount" | "unit">) => void; of: string }) {
  const amount = remedy.amount ?? "";
  return <span className="remedy-limit"><input type="text" inputMode="decimal" className="target-amount" aria-label={`Limit ${of}`} value={amount} aria-invalid={amount.trim() !== "0" && targetAmount(amount) === null || undefined} onChange={(event) => onLimit({ amount: event.target.value, unit: remedy.unit ?? "days" })} />
    <select aria-label={`Unit of the limit ${of}`} value={remedy.unit ?? "days"} onChange={(event) => onLimit({ amount, unit: event.target.value as TargetUnit })}>{TARGET_UNITS.map((unit) => <option key={unit} value={unit}>{working ? "working " : ""}{unit}</option>)}</select></span>;
}

/** A change as a sentence, its limit to be typed. */
function RemedyLine({ remedy, working, onLimit }: { remedy: Remedy; working: boolean; onLimit: (part: Pick<Remedy, "amount" | "unit">) => void }) {
  const { kind, step, to } = remedy;
  if (kind === "once") return <>“{step}” is done once, and not over again with all that comes of it</>;
  if (kind === "without") return <>“{step}” is no longer done</>;
  if (kind === "work") return <>“{step}” takes at most <Limit remedy={remedy} working={working} onLimit={onLimit} of={`for ${step}`} /></>;
  return <>nobody waits longer than <Limit remedy={remedy} working={working} onLimit={onLimit} of={`from ${step} to ${to}`} /> from “{step}” to “{to}”</>;
}

/** One of one's own. */
function OwnRemedy({ asked, steps, chains, waits, works, dayHours, days, working, duration, full, onAdd }: {
  asked: { from: string; to: string } | null; steps: readonly string[]; chains: Chains;
  waits: readonly { from: number; to: number; times: number; median: number }[] | null; works: readonly { step: number; median: number }[] | null;
  dayHours: number; days: boolean; working: boolean; duration: (seconds: number) => string; full: boolean; onAdd: (remedy: Remedy) => void;
}) {
  const names = chains.table.names, [kind, setKind] = useState<RemedyKind>("wait"), [step, setStep] = useState(asked?.from ?? ""), [to, setTo] = useState(asked?.to ?? ""), [typed, setTyped] = useState<Pick<Remedy, "amount" | "unit"> | null>(null);
  const sorted = useMemo(() => [...new Set(steps)].sort((a, b) => a.localeCompare(b)), [steps]);
  const after = useMemo(() => (waits ?? []).filter((wait) => names[wait.from] === step && wait.from !== wait.to).map((wait) => names[wait.to]), [waits, names, step]);
  const own = kind === "wait" ? waits?.find((wait) => names[wait.from] === step && names[wait.to] === to) : kind === "work" ? works?.find((work) => names[work.step] === step) : undefined;
  const usual = own ? roundLimit(Math.max(own.median, days ? dayHours * 3600 : 0), dayHours, days) : { amount: "", unit: "days" as TargetUnit }, limit = typed ?? usual;
  const remedy: Remedy = { kind, step, ...(kind === "wait" ? { to } : {}), ...(hasLimit({ kind }) ? limit : {}) };
  const select = (label: string, value: string, options: readonly string[], pick: (name: string) => void) => <label className="filters-field"><span className="filters-label">{label}</span><select value={value} onChange={(event) => { setTyped(null); pick(event.target.value); }}><option value="">pick a step</option>{value && !options.includes(value) && <option value={value}>{value}</option>}{options.map((name) => <option key={name} value={name}>{name}</option>)}</select></label>;
  return <div className="remedy-own" role="group" aria-label="A change of your own"><h3>Or something of your own</h3>
    <div className="compare-pick">
      <label className="filters-field"><span className="filters-label">What changes</span><select value={kind} onChange={(event) => { setTyped(null); setKind(event.target.value as RemedyKind); }}>{(Object.keys(KIND_WORDS) as RemedyKind[]).filter((id) => id !== "work" || chains.work).map((id) => <option key={id} value={id}>{KIND_WORDS[id]}</option>)}</select></label>
      {select(kind === "wait" ? "From" : "Step", step, sorted, (name) => { setStep(name); if (kind === "wait" && !(waits ?? []).some((wait) => names[wait.from] === name && names[wait.to] === to)) setTo(""); })}
      {kind === "wait" && select("To", to, after, setTo)}
      {hasLimit({ kind }) && <div className="filters-field"><span className="filters-label">At most</span><Limit remedy={limit} working={working} onLimit={setTyped} of="of your own" /></div>}
      <button type="button" className="btn-ghost" disabled={!remedyReady(remedy) || full} title={full ? `${MOST_REMEDIES} changes at most` : undefined} onClick={() => { onAdd(remedy); setStep(""); setTo(""); setTyped(null); }}>Add it</button>
    </div>
    {own && <p className="filters-hint">{kind === "wait" ? "Half of these waits" : "Half the time it"} {kind === "wait" ? "are over within" : "takes at most"} {duration(own.median)} now.</p>}
    {kind === "wait" && step && to && waits && !own && <p className="filters-hint" role="status">“{to}” does not wait for “{step}” in this log: {waitsFor(waits, names, to)}</p>}
  </div>;
}
function waitsFor(waits: readonly { from: number; to: number; times: number }[], names: readonly string[], to: string): string {
  const [most] = waits.filter((wait) => names[wait.to] === to).sort((a, b) => b.times - a.times);
  return most ? `the two go on side by side. Mostly it comes after “${names[most.from]}”; pick that one to shorten its wait.` : "it is always the first step.";
}
