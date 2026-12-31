import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { saysAllowed, withAllowed } from "../allowed-order";
import { namedColumns } from "../for-whom";
import { bpmnSvg, PAGE_PALETTE, type BpmnDrawing, type StepFigure } from "../bpmn-picture";
import { processName } from "../bpmn-file";
import { readableViewBoxAt, type ViewportRect } from "../graph-viewport";
import type { ModelCheck } from "../model-check";
import { matchedSteps, stepsFor } from "../model-steps";
import { drawnProcesses, extraSteps, guessWords, inNearlyEvery, matchWords, modelDrawing, modelToShare, sameMatch, stepCases, stepFigures, withColumn, withDeadline, withProcess, withStep, withUncounted, type OwnModel } from "../own-model";
import { calendarSeconds } from "../calendar-seconds";
import { durationWords } from "../duration-words";
import { downloadText } from "../download";
import { dataClock } from "../log-clock";
import { loadedTraces, useTraces } from "../mine-traces";
import { choiceFigures, modelChoicesSlices, type ChoiceTaken } from "../model-choices";
import { modelDeadlinesSlices, tookWords, withDeadlines, type Deadline, type DeadlineClock, type DeadlineKept } from "../model-deadlines";
import { modelHandsSlices, type ModelHands } from "../model-hands";
import { modelTimesSlices, timeFigures, timeTable, timeWords, type ModelTimes } from "../model-times";
import { DRAWING_FILES } from "../drawing-file";
import { modelSaidRulesSlices, type ModelRuleKept } from "../model-said-rules";
import { begunCaseSlices } from "../open-cases";
import { keepModelCheck, useModelChanges } from "../model-rules";
import type { Held } from "../model-verdict";
import { forgetFormer, formerOf, versionsSlices, type Versions } from "../model-versions";
import { shownLogName } from "../opened-log-file";
import { logCasesSlices, type LogCases } from "../over-time";
import { known, SLICED_EVENTS } from "../slices";
import { doerOf, useSystemMarks } from "../system-work";
import { formatDuration, type Alignments, type MineraExport } from "../types";
import { shortWorking, useWorkingHours, workingSchedule } from "../working-hours";
import type { CheckedLog } from "./CheckedCases";
import { ModelChoices, ModelDeadlines, ModelLanes, ModelSaidRules, ModelVersions } from "./ModelFindings";
import { TableExport } from "./TableExport";
import { useSliced } from "./useSliced";
import { GraphPanel } from "./GraphPanel";

const count = (value: number) => value.toLocaleString("en-US");

/** Round RI: a BPMN file as it was drawn, with the log's figures on its steps where there are any. */
export function BpmnPanel({ drawing, figures, title, onLines, actions, below }: { drawing: BpmnDrawing; figures: ReadonlyMap<string, StepFigure> | null; title?: string; /** Round RJ: what is said at an arrow, by its id. */ onLines?: ReadonlyMap<string, string>; actions?: ReactNode; below?: ReactNode }) {
  const prefix = `bpmn-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}-`;
  const { fit, steps, unit } = drawing;
  const first = steps.reduce<(typeof steps)[number] | null>((left, step) => !left || step.x < left.x ? step : left, null);
  const opens = (rect: ViewportRect) => { const whole = Math.max(fit.w / rect.width, fit.h / rect.height) <= 1.75 * unit; return whole ? fit : readableViewBoxAt(fit, rect, first?.y ?? fit.y, 1.3 * unit); };
  const inside = useMemo(() => bpmnSvg(drawing, figures, PAGE_PALETTE, prefix, onLines), [drawing, figures, prefix, onLines]);
  const told = figures ? [...figures.values()] : [];
  const times = told.some(({ wait }) => wait);
  return <GraphPanel heading={drawing.laid ? "The model, laid out by Minera" : "The model as it was drawn"} title={title} actions={actions} below={below} fit={fit} opens={opens} steps={steps} whole="drawing" high={Math.round(Math.min(760, Math.max(340, fit.h / unit / 1.3 + 60)))}
    legend={<div className="tree-legend bpmn-legend">
      {times && <span><i className="bpmn-legend-wait">2d</i> typical wait before it</span>}
      {told.some(({ figure }) => figure) && <span><i className="bpmn-legend-done">{times ? "1h" : "12"}</i> {times ? "how long it takes" : "cases that do it"}</span>}
      {told.some(({ wrong }) => wrong?.startsWith("−")) && <span><i className="bpmn-legend-left">−3</i> leave it out</span>}
      {told.some(({ wrong }) => wrong && /\d stop\b/.test(wrong)) && <span><i className="bpmn-legend-left">3 stop</i> end after it, too early</span>}
      {told.some(({ wrong }) => wrong && /\bway\b/.test(wrong)) && <span><i className="bpmn-legend-left">3 other way</i> than the choice says</span>}
      {told.some(({ wrong }) => wrong && /(?:late|soon)$/.test(wrong)) && <span><i className="bpmn-legend-left">3 late</i> not in the time the model gives</span>}
      {told.some(({ absent }) => absent) && <span><i className="bpmn-legend-absent" /> not in the log</span>}
    </div>}>
    <g className="bpmn-drawing" dangerouslySetInnerHTML={{ __html: inside }} />
  </GraphPanel>;
}

const NOT_ASKED = "", ASKED = "\u0000asked";
/** Which step of the log each of the model's steps is, to be changed. */
function NamesTable({ own, names, disabled, onChange }: { own: OwnModel; names: readonly string[]; disabled: boolean; onChange: (own: OwnModel) => void }) {
  const [several, setSeveral] = useState<ReadonlySet<string>>(new Set()), has = useMemo(() => new Set(names), [names]);
  const choices = useMemo(() => new Map(own.steps.map(({ name }) => [name, stepsFor(name, names)])), [own.steps, names]);
  return <div className="query-table-wrap"><table className="activity-table own-names" aria-label="Which step of the log each step of the model is">
    <thead><tr><th>In the model</th><th>In the log</th></tr></thead>
    <tbody>{own.steps.map(({ name, event }) => {
      const to = own.match.get(name) ?? [], real = to.filter((step) => has.has(step)), asked = to.length > 0 && !real.length, more = several.has(name) && real.length > 0;
      const choose = (at: number, value: string) => onChange(withStep(own, name, value === ASKED ? [name] : value === NOT_ASKED ? real.filter((_, index) => index !== at) : [...real.slice(0, at), value, ...real.slice(at + 1)]));
      return <tr key={name}>
        <td>{name}{event && <small> event</small>}</td>
        <td><div className="own-names-to">
          {(real.length ? more ? [...real, NOT_ASKED] : real : [asked ? ASKED : NOT_ASKED]).map((value, at) => <select key={at} className={own.unsure.has(name) ? "own-names-guess" : undefined} aria-label={at ? `Another step of the log for “${name}”` : `The step of the log for “${name}”`} value={value} disabled={disabled} onChange={(change) => choose(at, change.target.value)}>
            {at ? <option value={NOT_ASKED}>no other</option> : <><option value={NOT_ASKED}>not in the log, no case is asked for it</option><option value={ASKED}>not in the log, count it as left out</option></>}
            {choices.get(name)!.map((step) => <option key={step} value={step}>{step || "“ ”"}</option>)}
          </select>)}
          {own.unsure.has(name) && <small>a guess</small>}
          {real.length > 0 && !more && <button type="button" className="link-button" disabled={disabled} title="Where the log has several steps for this one: any of them counts" onClick={() => setSeveral(new Set(several).add(name))}>or another</button>}
        </div></td>
      </tr>;
    })}</tbody>
  </table></div>;
}

function PoolChoice({ own, names, disabled, onChange }: { own: OwnModel; names: readonly string[]; disabled: boolean; onChange: (own: OwnModel) => void }) {
  const pools = useMemo(() => own.bpmn ? drawnProcesses(own.bpmn) : [], [own.bpmn]);
  if (pools.length < 2) return null;
  return <label className="filters-field own-pool"><span>The drawing holds {count(pools.length)} processes. Check the log against</span><select value={own.process} disabled={disabled} onChange={(change) => onChange(withProcess(own, change.target.value, names))}>{pools.map(({ id, name, steps }) => <option key={id} value={id}>{name} ({count(steps)} {steps === 1 ? "step" : "steps"})</option>)}</select></label>;
}

/** Before the check: a model whose steps are hardly found in the log, whose names are chosen first. */
export function OwnModelNames({ own, names, busy, onChange, onCheck, onClose }: { own: OwnModel; names: readonly string[]; busy: boolean; onChange: (own: OwnModel) => void; onCheck: () => void; onClose: () => void }) {
  const { head } = matchWords(own, names), found = matchedSteps(own.match);
  return <section className="panel conf-panel own-model" aria-label="The model's steps in the log">
    <div className="panel-head"><h2>{head}</h2><span className="panel-meta">{own.name}</span></div>
    <p>{found ? "The others have another name there, or the model is of another process." : "They have other names there, or the model is of another process."} Choose which step of the log each of them is. Your choices are kept for the next export.</p>
    <PoolChoice own={own} names={names} disabled={busy} onChange={onChange} />
    <NamesTable own={own} names={names} disabled={busy} onChange={onChange} />
    <div className="query-actions"><button type="button" className="btn-open" disabled={busy || !found} onClick={onCheck}>{busy ? "Checking…" : "Check the cases"}</button><button type="button" className="btn-ghost" disabled={busy} onClick={onClose}>Cancel</button></div>
  </section>;
}

export interface OwnModelView { own: OwnModel; /** Parts of the drawing the check leaves out. */ left: readonly string[]; busy: boolean; error?: string | null; onChange: (own: OwnModel) => void; /** Checks again, with other names. */ onCheck: (own: OwnModel) => void; /** Round RL: another drawing of the same process, checked beside this one. */ onVersion?: (file: File) => void; /** Round RN: of a model written down as a list: back to the list. */ onRewrite?: () => void; }

const SHOWN = 14;
/** Below what the cases do: the drawing with their figures, which step is which, and what only the log has. */
export function OwnModelResult({ asGiven, onHeld, own, left, busy, error, onChange, onCheck, onVersion, onRewrite, data, alignments, activities, check, log }: OwnModelView & { /** Round RT: how the cases keep to its choices, times and rules, once that is known; null until then. */ onHeld?: (held: Held | null) => void; /** Round RR: the alignments before cases were set apart. */ asGiven?: Alignments; log?: CheckedLog; data: MineraExport; alignments: Alignments; activities: MineraExport["activities"]; check: ModelCheck }) {
  const names = useMemo(() => data.activities.map(({ name }) => name), [data.activities]);
  const [draft, setDraft] = useState(own), [of, setOf] = useState(own), [open, setOpen] = useState(false), [all, setAll] = useState(false);
  if (of !== own) { setOf(own); setDraft(own); }
  const drawing = useMemo(() => modelDrawing(own), [own.bpmn, own.process]);
  useEffect(() => keepModelCheck(own, asGiven ?? alignments, activities), [own, asGiven, alignments, activities]);
  const [times, setTimes] = useState(false), load = useTraces(data, !!own.bpmn), traces = loadedTraces(load), ready = !!own.bpmn && load.status === "ready" && traces.length > 0, small = !(data.event_count >= SLICED_EVENTS);
  const [marks] = useSystemMarks(shownLogName(data.dataset ?? "")), [working] = useWorkingHours(), clock = useMemo(() => dataClock(data, traces), [data, traces]), schedule = useMemo(() => workingSchedule(working, clock), [working, clock]);
  const read = useSliced<LogCases | null>(() => ready ? logCasesSlices(traces, names, log?.logSpan?.[1] ?? null) : known(null), [ready, traces, names, log?.logSpan?.[1]], small);
  // Round RS: what it allows some cases is fine for them.
  useEffect(() => { if (read && saysAllowed(own)) onChange(withAllowed(own, names, namedColumns(read.table))); }, [read, own, names]); // eslint-disable-line react-hooks/exhaustive-deps
  const taken = useSliced<ChoiceTaken[] | null>(() => read ? modelChoicesSlices(own, read.table, read.running) : known(null), [read, own.bpmn, own.process, own.match, own.columns], small);
  const hands = useSliced<ModelHands | null>(() => read ? modelHandsSlices(own, read.table, (name) => doerOf(name, marks) === "person") : known(null), [read, own.bpmn, own.process, own.match, marks], small);
  const waited = useSliced<ModelTimes | null>(() => read ? modelTimesSlices(own, read.table, schedule?.measure ?? calendarSeconds) : known(null), [read, own.bpmn, own.process, own.match, schedule], small);
  const counted = useMemo<DeadlineClock>(() => ({ clock, hours: working.text, ...(working.daysOff ? { daysOff: working.daysOff } : {}) }), [clock, working.text, working.daysOff]);
  const kept = useSliced<DeadlineKept[] | null>(() => read ? modelDeadlinesSlices(own, read, counted) : known(null), [read, own.bpmn, own.process, own.match, counted], small);
  // Round RP: and the rules its remarks say. A case under way before the log starts lacks a step it may have had.
  const begun = useSliced<Uint8Array | null>(() => ready && own.rules?.length ? begunCaseSlices(traces, names, log?.logSpan) : known(null), [ready, !own.rules?.length, traces, names, log?.logSpan?.[0], log?.logSpan?.[1]], small);
  const ruled = useSliced<ModelRuleKept[] | null>(() => read && begun ? modelSaidRulesSlices(own, read, begun) : known(null), [read, begun, own.rules], small);
  const held = useMemo<Held | null>(() => taken && kept && (ruled || !own.rules?.length) ? { choices: taken, times: kept, rules: ruled ?? [] } : null, [taken, kept, ruled, !own.rules?.length]);
  useEffect(() => { onHeld?.(held); }, [held, onHeld]);
  const [alone, setAlone] = useState(false), checksMade = useModelChanges(), former = useMemo(() => alone ? null : formerOf(own, names), [alone, own.text, own.process, names]);
  const versions = useSliced<Versions | null>(() => read && former ? versionsSlices(own, former, read, clock, counted, begun ?? undefined) : known(null), [read, former, begun, own.bpmn, own.process, own.match, own.columns, clock, counted, checksMade], small);
  const choices = useMemo(() => taken?.length ? choiceFigures(taken) : null, [taken]), long = useMemo(() => durationWords(traces, clock, schedule), [traces, clock, schedule]), showTimes = times && !!waited?.of.size;
  const timed = useMemo(() => { const calendar = durationWords(traces, clock, null); return (deadline: Deadline) => tookWords(deadline, counted, calendar); }, [counted, traces, clock]);
  const figures = useMemo(() => withDeadlines(showTimes ? timeFigures(own, waited, schedule ? (seconds) => shortWorking(seconds, schedule.dayHours) : formatDuration, long) : new Map([...stepFigures(own, stepCases(own, alignments, activities, check), check.cases, names), ...choices?.nodes ?? []]), kept ?? [], own, timed), [own, kept, timed, alignments, activities, check, names, showTimes, waited, schedule, long, choices]);
  const most = showTimes ? timeWords(own, waited, long) : null, found = read && log ? { cases: read, traces, log, clock, small } : null;
  const { head, lines } = matchWords(own, names), guess = guessWords(own), extra = useMemo(() => extraSteps(own, data.activities), [own, data.activities]), changed = draft.process !== own.process || !sameMatch(draft.match, own.match);
  const cases = useMemo(() => new Map(data.activities.map((one) => [one.name, one.count])), [data.activities]);
  const undrawn = useMemo(() => { const every_ = inNearlyEvery(data); return extra.filter((name) => every_.has(name) && own.uncounted.has(name)); }, [data, extra, own.uncounted]);
  const some = extra.some((name) => own.uncounted.has(name)), every = extra.every((name) => own.uncounted.has(name));
  return <>
    {drawing && <BpmnPanel drawing={drawing} figures={figures} onLines={showTimes ? undefined : choices?.lines} below={<>{showTimes && <p className="bpmn-most">{most} {log && <TableExport copy={false} file={`${log.fileBase} - waits in the model`} label="how long the cases wait before each step of the model" tables={() => timeTable(own, waited)} />}</p>}
      {log && (own.bpmn || onVersion || onRewrite || log.onCompareMonths && read) && <div className="query-actions own-model-more">
        {onRewrite && <button type="button" className="btn-ghost" disabled={busy} title="The list of steps this was made from" onClick={onRewrite}>Change the steps…</button>}
        {onVersion && <label className="btn-ghost stream-file" title="A newer or older drawing of the same process: what changed, and which of the two the cases follow">
          <input type="file" accept={`.bpmn,.xml,${DRAWING_FILES}`} aria-label="Upload another version of the model (BPMN or a drawing)" disabled={busy} onChange={(change) => { const file = change.target.files?.[0]; change.target.value = ""; if (file) onVersion(file); }} />{busy ? "Checking…" : "Compare with another version…"}</label>}
        {own.bpmn && <button type="button" className="btn-ghost" title="As a BPMN file that brings along which step is which, what does not count and what is fine: opened by someone else it gives the same figures" onClick={() => { const { name, text } = modelToShare(own); downloadText(text, name, "application/xml"); }}>Download the model</button>}
        {log.onCompareMonths && read && <button type="button" className="btn-ghost" title="How the cases started in each month keep to the model, side by side on Compare" onClick={log.onCompareMonths}>Month by month</button>}
      </div>}</>}
      actions={waited?.of.size ? <div className="map-mode" role="group" aria-label="What the drawing shows">{([[false, "Cases"], [true, "Waits"]] as const).map(([value, words]) => <button type="button" key={words} className={times === value ? "mode-btn active" : "mode-btn"} aria-pressed={times === value} onClick={() => setTimes(value)}>{words}</button>)}</div> : undefined} title={own.bpmn!.processes.length > 1 ? `${processName(own.bpmn!, own.process)} · ${own.name}` : own.name} />}
    {found && versions && <ModelVersions versions={versions} of={found} busy={busy} onOther={() => onCheck(versions.former)} onLeave={() => { forgetFormer(); setAlone(true); }} />}
    {found && kept && <ModelDeadlines kept={kept} of={found} busy={busy} columns={own.columns} words={timed} onSetAside={(id, aside) => onChange(withDeadline(own, id, aside))} />}
    {found && ruled && <ModelSaidRules kept={ruled} of={found} busy={busy} columns={own.columns} onSetAside={(id, aside) => onChange(withDeadline(own, id, aside))} />}
    {found && taken && <ModelChoices taken={taken} of={found} busy={busy} onColumn={(choice, column) => onChange(withColumn(own, choice, column))} onFine={(way, fine) => onChange(withDeadline(own, way, fine))} />}
    {found && hands && <ModelLanes hands={hands} of={found} />}
    <section className="panel conf-panel own-model" aria-label="The model's steps in the log">
      <div className="panel-head"><h2>{head}</h2><span className="panel-meta">{own.name}</span></div>
      {lines.length > 0 && <p>{lines.join(" ")}</p>}
      {guess && <p>{guess}</p>}
      {left.length > 0 && <p>The check leaves out {left.map((name) => `“${name}”`).join(", ")}, which can begin at any time.</p>}
      <PoolChoice own={draft} names={names} disabled={busy} onChange={setDraft} />
      {open && <NamesTable own={draft} names={names} disabled={busy} onChange={setDraft} />}
      {error && <p className="miner-card-error" role="alert">{error}</p>}
      <div className="query-actions">
        {changed && <button type="button" className="btn-open" disabled={busy || !matchedSteps(draft.match)} onClick={() => onCheck({ ...draft, chosen: new Set([...draft.chosen, ...draft.unsure]), unsure: new Set() })}>{busy ? "Checking…" : "Check again with these names"}</button>}
        <button type="button" className="btn-ghost" aria-expanded={open} disabled={busy} onClick={() => { if (open) setDraft(own); setOpen(!open); }}>{open ? changed ? "Leave the names as they were" : "Hide the names" : "Show or change the names"}</button>
      </div>
      {extra.length > 0 && <div className="own-extra">
        <h3>{extra.length === 1 ? "One step is only in the log" : `${count(extra.length)} steps are only in the log`}</h3>
        <p>{(() => { const free = extra.filter((name) => own.any?.has(name)); return free.length > 0 && `${free.length > 3 ? `${count(free.length)} of them` : free.map((name) => `“${name}”`).join(", ")} may come at any time, as it is written, and ${free.length === 1 ? "does" : "do"} not count. `; })()}{extra.every((name) => own.any?.has(name)) ? "" : <>A case that does {extra.length === 1 ? "it" : "one of them"} differs from the model. Where a step says nothing about the process, take its tick away and it no longer counts.</>}{undrawn.length > 0 && ` ${undrawn.map((name) => `“${name}”`).join(", ")} ${undrawn.length === 1 ? "stands" : "stand"} in nearly every case: the model does not draw ${undrawn.length === 1 ? "it" : "them"}, so ${undrawn.length === 1 ? "it does" : "they do"} not count.`}</p>
        <div className="own-extra-steps">{(all ? extra : extra.slice(0, SHOWN)).map((name) => <label key={name}><input type="checkbox" checked={!own.uncounted.has(name)} onChange={() => { const next = new Set(own.uncounted); if (!next.delete(name)) next.add(name); onChange(withUncounted(own, next)); }} /> {name || "“ ”"} <small>{count(cases.get(name) ?? 0)}×</small></label>)}
          {!all && extra.length > SHOWN && <button type="button" className="link-button" onClick={() => setAll(true)}>{count(extra.length - SHOWN)} more</button>}</div>
        {extra.length > 1 && <div className="query-actions">{!every && <button type="button" className="btn-ghost" onClick={() => onChange(withUncounted(own, [...own.uncounted, ...extra]))}>Count none of them</button>}{some && <button type="button" className="btn-ghost" onClick={() => onChange(withUncounted(own, []))}>Count all of them</button>}</div>}
      </div>}
    </section>
  </>;
}
