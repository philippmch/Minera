import { useEffect, useMemo, useRef, useState } from "react";
import type { CsvOptions } from "../api";
import { readTable, type ParsedTable } from "../lookup-join";
import { loadedTraces, useTraces } from "../mine-traces";
import { newerCases, newerColumns, newerOddities, oddityWords } from "../newer-events";
import { shownLogName } from "../opened-log-file";
import type { MineraExport } from "../types";
import { TraceLoadNote } from "./TraceLoadNote";

const number = (value: number) => value.toLocaleString("en-US");
const PAGE = 25;

/** Round QO: a later export held against the open log: which of its cases do what no case of the log does, and what that is. */
export function NewerEvents({ data, columns, busy, onAdd }: { data: MineraExport; /** The columns the open log was read by. */ columns?: CsvOptions | null; busy: boolean; onAdd?: (files: File[]) => void }) {
  const load = useTraces(data), traces = loadedTraces(load), ready = load.status === "ready";
  const [file, setFile] = useState<File | null>(null), [table, setTable] = useState<ParsedTable | null>(null), [error, setError] = useState<string | null>(null), [shown, setShown] = useState(PAGE);
  const reading = useRef<AbortController | null>(null);
  useEffect(() => () => reading.current?.abort(), []);
  const read = async (next: File) => {
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    setFile(next); setTable(null); setError(null); setShown(PAGE);
    try {
      const found = await readTable(next.name, next, controller.signal);
      if (controller.signal.aborted) return;
      if (typeof found === "string") setError(`${next.name} ${found}.`); else if (!found.rows.length) setError(`${next.name} is too large to be read here.`); else setTable(found);
    } catch (cause) { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause)); }
  };
  const roles = useMemo(() => table ? newerColumns(table, columns) : null, [table, columns]);
  const found = useMemo(() => table && roles && ready ? newerOddities(newerCases(table, roles), data, traces) : null, [table, roles, ready, data, traces]);
  const own = shownLogName(data.dataset);
  return <>
    <section className="panel">
      <div className="panel-head"><h2>Newer events against this log</h2><span className="panel-meta">{own}</span></div>
      <div className="another-file">
        <p>Choose a later export of the same process, as CSV. Its cases are held against what the cases of {own} do: steps it does not have, and steps that never follow each other there. Cases that had begun before go on where {own} left them.</p>
        <div className="query-actions"><label className={file ? "btn-ghost stream-file" : "btn-open stream-file"}><input type="file" accept=".csv,.tsv,.txt,text/csv" aria-label="A file of newer events" disabled={busy} onChange={(event) => { const next = event.target.files?.[0]; event.target.value = ""; if (next) void read(next); }} />Choose a file</label>{file && <span>{file.name}</span>}</div>
        {error && <div className="error-banner" role="alert">{error}</div>}
        {table && !ready && <TraceLoadNote load={load} cases={data.trace_count} />}
      </div>
    </section>
    {found && roles && <section className="panel">
      <div className="panel-head"><h2>What {own} never does</h2><span className="panel-meta">{number(found.cases)} cases · {number(found.events)} events</span></div>
      <div className="another-file">
        {!found.cases ? <p className="error-banner" role="note">{file?.name} has no columns that could be the case and its step. Its header names {table!.names.slice(0, 8).join(", ")}.</p> : <>
          <p role="status">{found.odd.length ? <><strong>{number(found.odd.length)}</strong> of {number(found.cases)} cases {found.odd.length === 1 ? "does" : "do"} something no case of {own} does.</> : <>All {number(found.cases)} cases keep to what the cases of {own} do.</>}{found.known > 0 && ` ${number(found.known)} of them had begun there.`}</p>
          <p>Read with case from “{roles.caseColumn}”, step from “{roles.activityColumn}”{roles.timestampColumn && ` and time from “${roles.timestampColumn}”`}.</p>
          {found.odd.length > 1 && <ul className="split-steps">{found.kinds.slice(0, 8).map(({ oddity, cases }) => <li key={oddityWords(oddity)}>{oddityWords(oddity)}: {number(cases)} {cases === 1 ? "case" : "cases"}</li>)}{found.kinds.length > 8 && <li>and {number(found.kinds.length - 8)} more</li>}</ul>}
          {found.odd.length > 0 && <div className="query-table-wrap"><table className="activity-table"><thead><tr><th>Case</th><th>What is new about it</th><th>Last step</th></tr></thead><tbody>
            {found.odd.slice(0, shown).map(({ id, oddities, last }) => <tr key={id}><td>{id}</td><td>{oddities.slice(0, 3).map(oddityWords).join("; ")}{oddities.length > 3 && ` and ${oddities.length - 3} more`}</td><td>{last}</td></tr>)}
          </tbody></table></div>}
          <div className="query-actions">
            {found.odd.length > shown && <button type="button" className="btn-ghost" onClick={() => setShown(shown + 100)}>Show more</button>}
            {onAdd && file && <button type="button" className="btn-ghost" disabled={busy} onClick={() => onAdd([file])}>Open both as one log</button>}
          </div>
        </>}
      </div>
    </section>}
  </>;
}
