import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { CsvOptions } from "../api";
import { ruleReady, useCaseRules } from "../case-rules";
import { caseTargets, useCaseTargets } from "../case-target";
import { loadedTraces, useTraces } from "../mine-traces";
import { newerOdditySlices, newerTableCases, newerTables, newerTimesSlices, newerXesCases, oddityWords, type NewerCase, type NewerTable } from "../newer-events";
import { columnsToKeep, keptTables, newerKeptSlices, type KeptNow } from "../newer-kept";
import { openableLogFile, shownLogName } from "../opened-log-file";
import { shareText } from "../share-words";
import { SLICED_EVENTS } from "../slices";
import type { MineraExport } from "../types";
import { CaseLink } from "./CaseLink";
import { useDurations } from "./CasesLike";
import { TableExport } from "./TableExport";
import { TraceLoadNote } from "./TraceLoadNote";
import { LOG_FILE_ACCEPT } from "./ui";
import { useSliced } from "./useSliced";

const number = (value: number) => value.toLocaleString("en-US");
const shortened = (text: string) => text.length > 60 ? `${text.slice(0, 57)}…` : text;
const NONE: readonly string[] = [], PAGE = 25, WAITING = 10, LINES = 6;

/** Round QQ: what was read beside a log, for whoever opened one of its cases on the Event log and comes back. */
interface Read { file: File; newer: NewerCase[]; table: NewerTable | null; /** Round QR: the columns read beside the case, the step and its time. */ more: readonly string[] }
const readBeside = new WeakMap<MineraExport, Read>();
export const hasNewerEvents = (data: MineraExport): boolean => readBeside.has(data);
export const forgetNewerEvents = (data: MineraExport): void => { readBeside.delete(data); };

let asked = false;
/** Round QS: whether somebody came by NewerLink; `false` once the page has opened on it. */
export const newerEventsAsked = (): boolean => asked;
export const newerEventsOpened = (): void => { asked = false; };
/** Round QS: from the rules and targets that are set to a later export held against them. */
export function NewerLink({ children }: { children: ReactNode }) {
  return <a href="#/view/transformation" title="Choose a later export: which of its cases go against what is set here, and which did already" onClick={(event) => { if (!event.ctrlKey && !event.metaKey && !event.shiftKey) asked = true; }}>{children}</a>;
}

/** Round QR: how the newer cases do by one rule or target, and how the open log's did. */
function KeptLine({ kept: { words, rule, toStep, waiting, now, before, missing }, own }: { kept: KeptNow; own: string }) {
  const told = now.met + now.missed, there = before.met + before.missed, which = rule ? "it is about" : toStep ? "that got there" : "that are done", one = now.missed === 1;
  const beside = there > 0 && (before.missed ? `in ${own} ${shareText(before.missed, there)}` : `none in ${own}`);
  if (missing !== null) return <li>{words}: neither {own} nor the newer file has {missing}.</li>;
  return <li>{words}: {!told ? waiting ? "" : `no newer case ${rule ? "it is about" : toStep ? "got there" : "is done"} yet.`
    : now.missed ? <>{now.met ? <><strong>{number(now.missed)}</strong> of the {number(told)} cases</> : one ? "the one case" : <>all <strong>{number(told)}</strong> cases</>} {now.met || !one ? which : which.replace("that are", "that is")} {rule ? one ? "breaks it" : "break it" : one ? "was late" : "were late"} ({shareText(now.missed, told)}{beside && `, ${beside}`}){waiting ? ", and " : "."}</>
      : <>{told === 1 ? `the one case ${which.replace("that are", "that is")} ${rule ? "keeps it" : "was in time"}` : `all ${number(told)} cases ${which} ${rule ? "keep it" : "were in time"}`}{before.missed > 0 && ` (${beside} ${rule ? "broke it" : "were late"})`}{waiting ? ", but " : "."}</>}
    {waiting > 0 && <><strong>{number(waiting)}</strong> {told > 0 && now.missed ? "more " : waiting === 1 ? "case " : "cases "}{waiting === 1 ? "is" : "are"} not there yet and over the time.</>}</li>;
}
/** "break a rule or miss a target". */
const against = (each: readonly KeptNow[], one: boolean) => [...each.some(({ rule }) => rule) ? [one ? "breaks a rule" : "break a rule"] : [], ...each.some(({ rule }) => !rule) ? [one ? "misses a target" : "miss a target"] : []].join(" or ");

/** Round QO: a later export held against the open log: which of its cases do what no case of the log does, and what that is. */
export function NewerEvents({ data, columns, busy, onAdd }: { data: MineraExport; /** The columns the open log was read by. */ columns?: CsvOptions | null; busy: boolean; onAdd?: (files: File[]) => void }) {
  const load = useTraces(data), traces = loadedTraces(load), ready = load.status === "ready";
  const { measure, words, working, clock, schedule } = useDurations(data, traces), own = shownLogName(data.dataset), [newer, setNewer] = useState<NewerCase[] | null>(() => readBeside.get(data)?.newer ?? null);
  const [file, setFile] = useState<File | null>(() => readBeside.get(data)?.file ?? null), [table, setTable] = useState<NewerTable | null>(() => readBeside.get(data)?.table ?? null), [error, setError] = useState<string | null>(null), [shown, setShown] = useState(PAGE), [waiting, setWaiting] = useState(WAITING);
  const reading = useRef<AbortController | null>(null), [breaking, setBreaking] = useState(WAITING);
  // Round QR: what was set on the open log is asked of the newer cases too, by the columns it takes.
  const [allRules] = useCaseRules(own), [settings] = useCaseTargets(own), rules = useMemo(() => allRules.filter(ruleReady), [allRules]), targets = useMemo(() => caseTargets(settings, schedule), [settings, schedule]);
  const more = useMemo(() => ready ? columnsToKeep(rules, targets, traces) : [], [ready, rules, targets, traces]), set = rules.length + targets.length > 0;
  useEffect(() => () => reading.current?.abort(), []);
  const read = async (next: File) => {
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    forgetNewerEvents(data);
    setFile(next); setTable(null); setNewer(null); setError(null); setShown(PAGE); setWaiting(WAITING); setBreaking(WAITING);
    try {
      // Round QP: a workbook, JSON or packed file as the start page reads it, and XES, as whoever opened one has the next one so.
      const opened = await openableLogFile(next, controller.signal);
      if (/\.xes(\.gz)?$/i.test(opened.name)) { const cases = await newerXesCases(opened, controller.signal, more); if (!controller.signal.aborted) { readBeside.set(data, { file: next, newer: cases, table: null, more }); setNewer(cases); } return; }
      const found = await newerTableCases(opened, columns, controller.signal, more);
      if (controller.signal.aborted) return;
      if (typeof found === "string") setError(`${next.name} ${found}.`); else { readBeside.set(data, { file: next, newer: found.cases, table: found, more }); setTable(found); setNewer(found.cases); }
    } catch (cause) { if (!controller.signal.aborted) setError(`${next.name} cannot be read: ${cause instanceof Error ? cause.message : String(cause)}`); }
  };
  // A rule set since the file was read may ask for a column that was passed over.
  const has = newer ? readBeside.get(data)?.more ?? NONE : NONE, enough = more.every((id) => has.includes(id));
  useEffect(() => { if (newer && file && !enough) void read(file); }, [newer, file, enough]);
  const roles = table?.roles, few = data.event_count < SLICED_EVENTS && (newer?.length ?? 0) < SLICED_EVENTS / 4;
  const found = useSliced(function* () { return newer && ready ? yield* newerOdditySlices(newer, data, traces) : null; }, [newer, ready, data, traces], few);
  const times = useSliced(function* () { return newer && ready ? yield* newerTimesSlices(newer, data, traces, measure) : null; }, [newer, ready, data, traces, measure], few);
  const kept = useSliced(function* () { return newer && ready && set && enough ? yield* newerKeptSlices(newer, has, data, traces, { rules, targets, measure, clock, words }) : null; }, [newer, ready, set, enough, has, data, traces, rules, targets, measure, clock, words], few);
  // Round QQ: what the open log has of a case can be looked at there.
  const caseCell = (id: string, known: boolean) => known ? <CaseLink id={id} from="the newer events" /> : id;
  const held = found && found.cases > 0 && !found.strange && <section key="kept" className="panel">
    <div className="panel-head"><h2>The rules and targets of {own}</h2>{set && working && <span className="panel-meta">In working hours</span>}</div>
    <div className="another-file">
      {!set ? <p>None are set. Say <a href="#/view/rules">on Rules</a> what every case should keep, or <a href="#/view/timing">on Timing</a> how long it may take, and the newer cases are held to it here.</p> : !kept ? <p role="status">Holding the cases against them…</p> : <>
        <p role="status">{kept.broken.length ? <><strong>{number(kept.broken.length)}</strong> of {number(found.cases)} cases {against(kept.each, kept.broken.length === 1)} now and did not in {own}.</> : `None of ${number(found.cases)} cases ${against(kept.each, true)} that did not in ${own} already.`}{kept.already > 0 && ` ${number(kept.already)} did so there already.`}</p>
        <ul className="split-steps">{kept.each.map((each) => <KeptLine key={each.words} kept={each} own={own} />)}</ul>
        {kept.broken.length > 0 && <div className="query-table-wrap"><table className="activity-table"><thead><tr><th>Case</th><th>What it does not keep</th><th>Last step</th></tr></thead><tbody>
          {kept.broken.slice(0, breaking).map(({ id, known, what, last }) => <tr key={id}><td>{caseCell(id, known)}</td><td>{what.map(({ words: rule, how }) => <span key={rule} className="newer-kept">{rule}: {how}</span>)}</td><td>{last}</td></tr>)}
        </tbody></table></div>}
        {kept.broken.length > breaking && <div className="query-actions"><button type="button" className="btn-ghost" onClick={() => setBreaking(breaking + 100)}>Show more</button></div>}
      </>}
    </div>
  </section>;
  return <>
    <section className="panel">
      <div className="panel-head"><h2>Newer events against this log</h2><span className="panel-meta">{own}</span></div>
      <div className="another-file">
        <p>Choose a later export of the same process. Its cases are held against what the cases of {own} do: steps it does not have, steps that never follow each other there, what takes longer than it did, and the rules and targets set on it. Cases that had begun before go on where {own} left them.</p>
        <div className="query-actions"><label className={file ? "btn-ghost stream-file" : "btn-open stream-file"}><input type="file" accept={LOG_FILE_ACCEPT} aria-label="A file of newer events" disabled={busy} onChange={(event) => { const next = event.target.files?.[0]; event.target.value = ""; if (next) void read(next); }} />Choose a file</label>{file && <span>{file.name}</span>}</div>
        {error && <div className="error-banner" role="alert">{error}</div>}
        {file && !newer && !error && <p role="status">Reading {file.name}…</p>}
        {newer && !ready && <TraceLoadNote load={load} cases={data.trace_count} />}
      </div>
    </section>
    {found && <section className="panel">
      <div className="panel-head"><h2>What {own} never does</h2><span className="panel-meta">{number(found.cases)} cases · {number(found.events)} events</span></div>
      <div className="another-file">
        {found.strange ? <><p className="error-banner" role="note">None of the steps in {file?.name} is a step of {own}{found.kinds.length > 0 && `: it has ${found.kinds.slice(0, 3).map(({ oddity }) => `“${shortened(oddity.step)}”`).join(", ")}`}. It may be of another process, or its steps are in another column.</p>{roles && <p>Read with case from “{shortened(roles.caseColumn ?? "")}” and step from “{shortened(roles.activityColumn ?? "")}”.</p>}</> : !found.cases ? <p className="error-banner" role="note">{table ? <>{file?.name} has no columns that could be the case and its step. Its header names {table.names.slice(0, 8).join(", ")}.</> : <>{file?.name} has no case with a step in it.</>}</p> : <>
          <p role="status">{found.odd.length ? <><strong>{number(found.odd.length)}</strong> of {number(found.cases)} cases {found.odd.length === 1 ? "does" : "do"} something no case of {own} does.</> : <>All {number(found.cases)} cases keep to what the cases of {own} do.</>}{found.known > 0 && ` ${number(found.known)} of them had begun there.`}</p>
          {roles && <p>Read with case from “{roles.caseColumn}”, step from “{roles.activityColumn}”{roles.timestampColumn && ` and time from “${roles.timestampColumn}”`}.</p>}
          {found.odd.length > 1 && <ul className="split-steps">{found.kinds.slice(0, 8).map(({ oddity, cases }) => <li key={oddityWords(oddity)}>{oddityWords(oddity)}: {number(cases)} {cases === 1 ? "case" : "cases"}</li>)}{found.kinds.length > 8 && <li>and {number(found.kinds.length - 8)} more</li>}</ul>}
          {found.odd.length > 0 && <div className="query-table-wrap"><table className="activity-table"><thead><tr><th>Case</th><th>What is new about it</th><th>Last step</th></tr></thead><tbody>
            {found.odd.slice(0, shown).map(({ id, known, oddities, last }) => <tr key={id}><td>{caseCell(id, known)}</td><td>{oddities.slice(0, 3).map(oddityWords).join("; ")}{oddities.length > 3 && ` and ${oddities.length - 3} more`}</td><td>{last}</td></tr>)}
          </tbody></table></div>}
          <div className="query-actions">
            {found.odd.length > shown && <button type="button" className="btn-ghost" onClick={() => setShown(shown + 100)}>Show more</button>}
            {file && times && (!set || kept) && (found.odd.length > 0 || times.there.length > 0 || (kept?.broken.length ?? 0) > 0) && <TableExport copy={false} names={{ excel: "These cases as Excel" }} file={`${file.name.replace(/\.[^.]+$/, "")} - new beside ${own.replace(/\.[^.]+$/, "")}`} label="the cases with something new, those that break a rule or miss a target, and those at a step for unusually long" tables={() => newerTables(found, times.there, own, kept ? keptTables(kept, own) : [])} />}
            {onAdd && file && <button type="button" className="btn-ghost" disabled={busy} onClick={() => onAdd([file])}>Open both as one log</button>}
          </div>
        </>}
      </div>
    </section>}
    {set && held}
    {found && found.cases > 0 && !found.strange && <section className="panel">
      <div className="panel-head"><h2>What takes longer than in {own}</h2>{working && <span className="panel-meta">In working hours</span>}</div>
      <div className="another-file">
        {!times ? <p role="status">Holding the times against those of {own}…</p> : <>
          {times.longer.length ? <ul className="split-steps">{times.longer.slice(0, LINES).map(({ from, step, times: often, now, before }) => <li key={`${from}\u0000${step}`}>{from === step ? `“${step}” is done again` : `“${step}” comes`} typically <strong>{words(now)}</strong> after {from === step ? "the time before" : `“${from}”`}, in {own} {words(before)} ({number(often)} times).</li>)}{times.longer.length > LINES && <li>and {number(times.longer.length - LINES)} more steps</li>}</ul>
            : <p role="status">{times.waits ? `No step typically comes later after the one before it than in ${own}.` : newer?.some(({ at }) => at.some((time) => !Number.isNaN(time))) && times.until === -Infinity ? `Every event of ${file?.name} is in ${own} already.` : `${file?.name} has no times to hold against those of ${own}.`}</p>}
          {times.there.length > 0 && <>
            <p><strong>{number(times.there.length)}</strong> {times.there.length === 1 ? "case has" : "cases have"} been at a step for longer than 95% of the cases of {own} ever were before they went on, when the file ends:</p>
            <div className="query-table-wrap"><table className="activity-table"><thead><tr><th>Case</th><th>Last step</th><th>There for</th><th>95% went on within</th></tr></thead><tbody>
              {times.there.slice(0, waiting).map(({ id, known, step, seconds, usual }) => <tr key={id}><td>{caseCell(id, known)}</td><td>{step}</td><td>{words(seconds)}</td><td>{words(usual)}</td></tr>)}
            </tbody></table></div>
            {times.there.length > waiting && <div className="query-actions"><button type="button" className="btn-ghost" onClick={() => setWaiting(waiting + 100)}>Show more</button></div>}
          </>}
        </>}
      </div>
    </section>}
    {!set && held}
  </>;
}
