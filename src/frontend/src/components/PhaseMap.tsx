// Round LM-C237: the Process map of the phases (phases.ts) in place of the steps. A map of forty steps shows everything
// and says little; between intake, check and payment it says how cases go, how long they are in each, and where they
// turn back.
import { useMemo, useState, type ReactNode } from "react";
import type { CaseCondition } from "../case-conditions";
import { setMapAcross, setMapWidth, useMapAcross } from "../map-direction";
import { mapInDirection } from "../model-layouts";
import { dataClock } from "../log-clock";
import { waitBound } from "../map-details";
import { loadedTraces, useTraces } from "../mine-traces";
import { shownLogName } from "../opened-log-file";
import { logCasesSlices } from "../over-time";
import { phaseCondition, phaseSteps } from "../phase-conditions";
import { casesMoving, casesOfWays, FEWEST_STEPS, phaseFigures, phaseGraph, phaseMoves, phaseStaySlices, usePhases, type Phase, type PhaseStays } from "../phases";
import { defaultPathDetail, pathsAtDetail, withPaths } from "../process-map-detail";
import { shareText } from "../share-words";
import { known, SLICED_EVENTS } from "../slices";
import { calendarSeconds, longDuration, workingDuration } from "../timing-overview";
import { END, numberFormat, START, type MineraExport } from "../types";
import { useWorkingHours, workingFilterSchedule, workingSchedule } from "../working-hours";
import { phaseColor, PhasesButton } from "./Phases";
import { type Picked, ProcessMap, variantHighlight } from "./ProcessMap";
import { useSliced } from "./useSliced";
import { WorkingHoursControl } from "./WorkingHoursControl";

export type MapOf = "steps" | "phases";

/** Whether the map is of the log's steps or of its phases. */
export function MapOfSwitch({ of, onChange }: { of: MapOf; onChange: (of: MapOf) => void }) {
  return <div className="map-mode" role="group" aria-label="What the map is made of">{([["steps", "Steps"], ["phases", "Phases"]] as const).map(([own, text]) =>
    <button key={own} type="button" className={own === of ? "mode-btn active" : "mode-btn"} aria-pressed={own === of} title={own === "phases" ? "The steps put into phases, such as intake, check and payment" : undefined} onClick={() => onChange(own)}>{text}</button>)}</div>;
}

/** Ways through the phases listed at first, and added by "Show more". */
const WAYS = 20;
const count = (value: number) => numberFormat.format(value);
const cases = (value: number) => `${count(value)} case${value === 1 ? "" : "s"}`;

export interface PhaseMapProps {
  data: MineraExport;
  /** When the log ends (ms), for the cases still in a phase. */
  logEnd: number | null;
  controls: ReactNode;
  onPhases: (phases: readonly Phase[], renamed: ReadonlyMap<string, string>) => void;
  /** Keep the cases a condition is true of; absent where the log cannot be filtered. */
  onCondition?: (condition: CaseCondition) => void;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void;
  busy?: boolean;
}

export function PhaseMap({ data, logEnd, controls, onPhases, onCondition, onFilterCases, busy }: PhaseMapProps) {
  const load = useTraces(data), traces = loadedTraces(load), phases = usePhases(shownLogName(data.dataset));
  const [working, setWorking] = useWorkingHours(), clock = useMemo(() => dataClock(data, traces), [data, traces]), schedule = useMemo(() => workingSchedule(working, clock), [working, clock]);
  const measure = schedule?.measure ?? calendarSeconds, small = data.event_count < SLICED_EVENTS;
  const duration = (seconds: number) => seconds < 1 ? "no time" : schedule ? workingDuration(seconds, schedule.dayHours) : longDuration(seconds);
  const names = useMemo(() => data.activities.map(({ name }) => name), [data]), columns = useMemo(() => (data.event_attributes ?? []).map(({ key }) => key), [data.event_attributes]);
  const logCases = useSliced(() => load.status === "ready" ? logCasesSlices(traces, names, logEnd) : known(null), [load.status, traces, names, logEnd], small);
  const stays = useSliced(() => logCases && phases.length ? phaseStaySlices(logCases.table, logCases.running, logCases.end, phases, measure) : known(null), [logCases, phases, measure], small);
  const graph = useMemo(() => stays && stays.ways.length ? phaseGraph(stays, phaseFigures(stays, duration)) : null, [stays]); // eslint-disable-line react-hooks/exhaustive-deps
  const [detail, setDetail] = useState<number | null>(null), [way, setWay] = useState<{ stays: PhaseStays; at: number } | null>(null), [listed, setListed] = useState(WAYS);
  const picked = way && way.stays === stays ? way.at : null;
  const selection = useMemo(() => stays && picked !== null ? variantHighlight([...stays.ways[picked].phases]) : null, [stays, picked]);
  const percent = detail ?? (graph ? defaultPathDetail(graph) : 100), paths = useMemo(() => graph && pathsAtDetail(graph, percent, selection?.edges), [graph, percent, selection]);
  const unused = useMemo(() => new Set(graph?.activities.flatMap(({ count: visits }, phase) => visits ? [] : [phase])), [graph]);
  const across = useMapAcross(), layout = useMemo(() => graph && paths && mapInDirection(withPaths(graph, paths.shown), unused, across), [graph, paths, unused, across]);
  const button = <PhasesButton phases={phases} cases={logCases} traces={traces} columns={columns} onChange={onPhases} />;

  if (!stays || !graph || !layout || !paths) return <section className="panel map-panel reveal"><div className="panel-head"><h2>Process map</h2><div className="map-controls">{controls}</div></div>
    {load.status === "error" ? <p className="empty-note" role="alert">{load.error}</p>
      : load.status === "unavailable" ? <p className="empty-note">The cases of this log are not at hand, so its phases cannot be shown.</p>
      : data.performance?.timed_traces === 0 ? <p className="empty-note">The steps of this log have no times, so how cases go through its phases cannot be told.</p>
      : !logCases || (phases.length > 0 && !stays) ? <p className="empty-note" role="status">Looking at how the cases go through the phases…</p>
      : phases.length ? <div className="phase-map-start"><p>No case has a step of any of the phases.</p>{button}</div>
      : names.length < FEWEST_STEPS ? <p className="empty-note">This log has too few steps to put into phases.</p>
      : <div className="phase-map-start"><p>Put the {count(names.length)} steps into phases, such as intake, check and payment. The map then shows how cases go from one phase to the next, how long they are in each, and where they turn back.</p>{button}</div>}
  </section>;

  const ids = logCases!.table.ids, total = ids.length, keepIds = (which: readonly number[], keep: boolean, text: string) => onFilterCases?.(which.map((index) => ids[index]), keep, text);
  const wayName = (own: readonly number[]) => own.map((phase) => phases[phase].name).join(" → ");
  const card = (at: Picked, close: () => void) => <PhaseCard at={at} close={close} stays={stays} phases={phases} total={total} duration={duration} dayHours={schedule?.dayHours} text={working.text} daysOff={working.daysOff} busy={busy} onCondition={onCondition} onKeep={onFilterCases && keepIds} />;
  return <>
    <ProcessMap layout={layout} onTurn={setMapAcross} onWidth={setMapWidth} threshold={1} maxEdgeCount={1} onThresholdChange={() => {}} paths={{ percent, shown: paths.shown.size, total: paths.total, onChange: setDetail }} selection={selection}
      controls={controls} thing="a phase" figures={new Map(graph.activities.map(({ figure }, phase) => [phase, { text: figure!, color: phaseColor(phase) }]))} card={card}
      aside={<div className="map-working phase-map-line"><WorkingHoursControl working={working} setWorking={setWorking} schedule={schedule} clock={clock} />
        <span className="map-stat">Cases, and how long they typically are in the phase, all their times there together.{stays.none > 0 && ` ${cases(stays.none)} without a step of any phase ${stays.none === 1 ? "is" : "are"} left out.`}</span>{button}</div>} />
    <div className="variants-side"><aside className="panel variants-panel reveal">
      <div className="panel-head"><h2>Ways through the phases</h2><span className="panel-meta">{count(stays.ways.length)}</span></div>
      <ol className="variant-list">{stays.ways.slice(0, Math.max(listed, (picked ?? 0) + 1)).map((own, at) => <li key={at} className={picked === at ? "variant active" : "variant"}>
        <button type="button" className="variant-select" aria-pressed={picked === at} onClick={() => setWay(picked === at ? null : { stays, at })}>
          <span className="variant-top"><span className="variant-rank">{String(at + 1).padStart(2, "0")}</span><span className="variant-count">{count(own.cases)} <small>{shareText(own.cases, graph.trace_count)}</small></span>
            <span className="variant-share" aria-hidden="true"><i style={{ width: `${(100 * own.cases / stays.ways[0].cases).toFixed(1)}%` }} /></span></span>
          <span className="variant-steps">{wayName(own.phases)}</span></button>
        {picked === at && onFilterCases && own.cases < total && <span className="variant-actions">{[true, false].map((keep) => <button key={String(keep)} type="button" className="btn-ghost" disabled={busy}
          onClick={() => keepIds(casesOfWays(stays, (_, place) => place === at), keep, `cases going ${wayName(own.phases)}`)}>{keep ? `Keep only ${own.cases === 1 ? "this case" : `these ${count(own.cases)} cases`}` : `Remove ${own.cases === 1 ? "this case" : "these cases"}`}</button>)}</span>}
      </li>)}</ol>
      {stays.ways.length > listed && <button type="button" className="btn-ghost case-more" onClick={() => setListed(listed + 5 * WAYS)}>Show more · {count(stays.ways.length - listed)} remaining</button>}
    </aside></div>
  </>;
}

/** What is known of a phase, or of the way from one to another, and the filters it offers. */
function PhaseCard({ at, close, stays, phases, total, duration, dayHours, text, daysOff, busy, onCondition, onKeep }: {
  at: Picked; close: () => void; stays: PhaseStays; phases: readonly Phase[]; total: number; duration: (seconds: number) => string; busy?: boolean;
  /** Set while working hours are counted: a working day's hours, the schedule as typed and the days off. */
  dayHours?: number; text: string; daysOff?: readonly string[];
  onCondition?: (condition: CaseCondition) => void; onKeep?: (which: readonly number[], keep: boolean, text: string) => void;
}) {
  const head = (title: string) => <><button type="button" className="map-details-close" aria-label="Close details" onClick={close}>×</button><h3>{title}</h3></>;
  const action = (label: ReactNode, act: () => void, title?: string) => <button type="button" className="btn-ghost" disabled={busy} title={title} onClick={act}>{label}</button>;
  if (at.kind === "node") {
    const row = stays.rows[at.id], own = phaseSteps(phases, row.name);
    if (!own) return null;
    const typical = row.over ? waitBound(row.median, dayHours) : 0, hours = dayHours !== undefined ? workingFilterSchedule({ text, daysOff }) : null;
    const slots = hours && !("error" in hours) ? { workingSlots: hours.wire, workingDayHours: hours.dayHours, workingText: text } : {};
    const { steps } = phases[at.id];
    return <div className="map-details" role="dialog" aria-label={`Details of the phase ${row.name}`}>{head(row.name)}
      <dl>
        <dt>Steps</dt><dd>{steps.slice(0, 8).join(", ")}{steps.length > 8 && ` and ${count(steps.length - 8)} more`}</dd>
        <dt>In cases</dt><dd>{count(row.cases)} of {count(total)} ({shareText(row.cases, total)})</dd>
        {row.over > 0 && <><dt>Takes</dt><dd>{duration(row.median)} typically, {duration(row.mean)} on average, at most {duration(row.max)}</dd></>}
        <dt>Of the time</dt><dd>{shareText(row.share, 1)} of all cases' time</dd>
        {row.again.length > 0 && <><dt>Came back</dt><dd>{cases(row.again.length)} ({shareText(row.again.length, row.cases)}){row.from && `, mostly from ${row.from}`}</dd></>}
        {row.standing.length > 0 && <><dt>In it now</dt><dd>{cases(row.standing.length)}, {row.since < 1 ? "just arrived" : `typically for ${duration(row.since)}`}</dd></>}
      </dl>
      {onCondition && <div className="map-details-actions">
        {row.cases < total && <>{action("Keep cases with it", () => onCondition(phaseCondition(own, "visits")))}{action("Remove cases with it", () => onCondition(phaseCondition(own, "visits", { not: true })))}</>}
        {typical > 0 && <>{action(`Keep cases in it for ${duration(typical)} or more`, () => onCondition(phaseCondition(own, "time", { min: typical, ...slots })), "All their times in it together; of an unfinished case the time so far")}
          {action(`Keep up to ${duration(typical)}`, () => onCondition(phaseCondition(own, "time", { max: typical, ...slots })), "Keep the cases that were in it no longer than this")}</>}
        {row.again.length > 0 && row.again.length < total && action("Keep cases that came back", () => onCondition(phaseCondition(own, "visits", { min: 2 })))}
        {onKeep && row.standing.length > 0 && row.standing.length < total && action("Keep cases in it now", () => onKeep(row.standing, true, `unfinished cases in the phase “${row.name}”`))}
      </div>}
    </div>;
  }
  const from = at.source === START ? null : at.source, to = at.target === END ? null : at.target, moves = phaseMoves(stays, from, to);
  const name = (phase: number | null, none: string) => phase === null ? none : phases[phase].name;
  const words = from === null ? `beginning with the phase “${phases[to!].name}”` : to === null ? `whose last phase is “${phases[from].name}”` : `going from the phase “${phases[from].name}” to “${phases[to].name}”`;
  return <div className="map-details" role="dialog" aria-label={`Details of the way from ${name(from, "START")} to ${name(to, "END")}`}>{head(`${name(from, "START")} → ${name(to, "END")}`)}
    <dl>
      {from !== null && to !== null && <><dt>Taken</dt><dd>{count(moves.times)} time{moves.times === 1 ? "" : "s"}</dd></>}
      <dt>In cases</dt><dd>{count(moves.cases)} of {count(total)} ({shareText(moves.cases, total)})</dd>
      {to === null && stays.rows[from!].standing.length > 0 && <><dt>Unfinished</dt><dd>{count(stays.rows[from!].standing.length)} of them are still there</dd></>}
    </dl>
    {onKeep && moves.cases < total && <div className="map-details-actions">{action("Keep these cases", () => onKeep(casesMoving(stays, from, to), true, `cases ${words}`))}{action("Remove these cases", () => onKeep(casesMoving(stays, from, to), false, `cases ${words}`))}</div>}
  </div>;
}
