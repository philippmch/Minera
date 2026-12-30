import { useEffect, useRef, useState } from "react";
import type { CsvOptions } from "../api";
import { loadedTraces, useTraces } from "../mine-traces";
import { newerOdditySlices, newerTableCases, newerTables, newerTimesSlices, newerXesCases, oddityWords, type NewerCase, type NewerTable } from "../newer-events";
import { openableLogFile, shownLogName } from "../opened-log-file";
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
const PAGE = 25, WAITING = 10, LINES = 6;

/** Round QQ: what was read beside a log, for whoever opened one of its cases on the Event log and comes back. */
interface Read { file: File; newer: NewerCase[]; table: NewerTable | null }
const readBeside = new WeakMap<MineraExport, Read>();
export const hasNewerEvents = (data: MineraExport): boolean => readBeside.has(data);
export const forgetNewerEvents = (data: MineraExport): void => { readBeside.delete(data); };

/** Round QO: a later export held against the open log: which of its cases do what no case of the log does, and what that is. */
export function NewerEvents({ data, columns, busy, onAdd }: { data: MineraExport; /** The columns the open log was read by. */ columns?: CsvOptions | null; busy: boolean; onAdd?: (files: File[]) => void }) {
  const load = useTraces(data), traces = loadedTraces(load), ready = load.status === "ready";
  const { measure, words, working } = useDurations(data, traces), [newer, setNewer] = useState<NewerCase[] | null>(() => readBeside.get(data)?.newer ?? null);
  const [file, setFile] = useState<File | null>(() => readBeside.get(data)?.file ?? null), [table, setTable] = useState<NewerTable | null>(() => readBeside.get(data)?.table ?? null), [error, setError] = useState<string | null>(null), [shown, setShown] = useState(PAGE), [waiting, setWaiting] = useState(WAITING);
  const reading = useRef<AbortController | null>(null);
  useEffect(() => () => reading.current?.abort(), []);
  const read = async (next: File) => {
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    forgetNewerEvents(data);
    setFile(next); setTable(null); setNewer(null); setError(null); setShown(PAGE); setWaiting(WAITING);
    try {
      // Round QP: a workbook, JSON or packed file as the start page reads it, and XES, as whoever opened one has the next one so.
      const opened = await openableLogFile(next, controller.signal);
      if (/\.xes(\.gz)?$/i.test(opened.name)) { const cases = await newerXesCases(opened, controller.signal); if (!controller.signal.aborted) { setNewer(cases); readBeside.set(data, { file: next, newer: cases, table: null }); } return; }
      const found = await newerTableCases(opened, columns, controller.signal);
      if (controller.signal.aborted) return;
      if (typeof found === "string") setError(`${next.name} ${found}.`); else { setTable(found); setNewer(found.cases); readBeside.set(data, { file: next, newer: found.cases, table: found }); }
    } catch (cause) { if (!controller.signal.aborted) setError(`${next.name} cannot be read: ${cause instanceof Error ? cause.message : String(cause)}`); }
  };
  const roles = table?.roles, few = data.event_count < SLICED_EVENTS && (newer?.length ?? 0) < SLICED_EVENTS / 4;
  const found = useSliced(function* () { return newer && ready ? yield* newerOdditySlices(newer, data, traces) : null; }, [newer, ready, data, traces], few);
  const times = useSliced(function* () { return newer && ready ? yield* newerTimesSlices(newer, data, traces, measure) : null; }, [newer, ready, data, traces, measure], few);
  const own = shownLogName(data.dataset);
  // Round QQ: what the open log has of a case can be looked at there.
  const caseCell = (id: string, known: boolean) => known ? <CaseLink id={id} from="the newer events" /> : id;
  return <>
    <section className="panel">
      <div className="panel-head"><h2>Newer events against this log</h2><span className="panel-meta">{own}</span></div>
      <div className="another-file">
        <p>Choose a later export of the same process. Its cases are held against what the cases of {own} do: steps it does not have, steps that never follow each other there, and what takes longer than it did. Cases that had begun before go on where {own} left them.</p>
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
            {file && times && (found.odd.length > 0 || times.there.length > 0) && <TableExport copy={false} names={{ excel: "These cases as Excel" }} file={`${file.name.replace(/\.[^.]+$/, "")} - new beside ${own.replace(/\.[^.]+$/, "")}`} label="the cases with something new, and those at a step for unusually long" tables={() => newerTables(found, times.there, own)} />}
            {onAdd && file && <button type="button" className="btn-ghost" disabled={busy} onClick={() => onAdd([file])}>Open both as one log</button>}
          </div>
        </>}
      </div>
    </section>}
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
  </>;
}
