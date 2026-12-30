import { useEffect, useRef, useState } from "react";
import { requestLogQuery, type LogQuerySchema, type QueryEngine } from "../log-query";
import { casesInTimeFrameSql, logDaysSql, queryDay, timeFrameCountSql, type CaseTimeFrame, type QueryRoles } from "../query-starters";

/**
 * Round LM-C48: "Keep cases that start between [day] and [day]" on the Query page. Comparing times in SQL means
 * knowing how the column is written and which end of a case to look at; the row writes that query, the days on the
 * log's own clock, and starts with the log's first and last day.
 */
export function QueryTimeStarter({ schema, engine, roles, table, disabled, onAsk }: {
  schema: LogQuerySchema; engine: QueryEngine; roles: QueryRoles; table: string; disabled: boolean;
  /** Puts the SQL in the editor and runs it; `words`: what it finds. */
  onAsk: (sql: string | null, words: string) => void;
}) {
  const [frame, setFrame] = useState<CaseTimeFrame>("start");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [span, setSpan] = useState<[string, string] | null>(null);
  // How many cases the days hold, read again a moment after they change.
  const [count, setCount] = useState<{ sql: string; value: number } | null>(null);
  const load = useRef<AbortController | null>(null);
  useEffect(() => {
    load.current?.abort(); setSpan(null); setFrom(""); setTo(""); setCount(null);
    const sql = logDaysSql(roles, table);
    if (!sql) return;
    const controller = new AbortController(); load.current = controller;
    requestLogQuery(schema, engine, sql, 1, controller.signal).then((result) => {
      if (load.current !== controller) return;
      const [first, last] = (result.rows[0] ?? []).map((cell) => typeof cell === "string" ? queryDay(cell) : null);
      if (first && last) { setSpan([first, last]); setFrom(first); setTo(last); }
    }, () => { /* No days to start from: the fields stay empty. */ });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schema.source_id, engine, roles.timestamp, table]);
  const countSql = timeFrameCountSql(roles, table, from, to, frame);
  const counted = count && count.sql === countSql ? count.value : null;
  const known = counted !== null;
  useEffect(() => {
    // Round NX: a count that is known stays while a question of the page is answered (it was asked again after each
    // one, a second and more on 3 million events, and the next question waited for it).
    if (!countSql || disabled || known) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      requestLogQuery(schema, engine, countSql, 1, controller.signal).then((result) => {
        const value = Number(result.rows[0]?.[0]);
        if (!controller.signal.aborted && Number.isFinite(value)) setCount({ sql: countSql, value });
      }, () => { /* The count is a hint; the query itself says what went wrong. */ });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [countSql, disabled, known, schema, engine]);
  if (!roles.timestamp) return null;
  const sql = casesInTimeFrameSql(roles, table, from, to, frame);
  const unit = roles.case ? "cases" : "events";
  return <div className="query-starter-row query-time-starter"><span>{unit === "cases" ? "Cases" : "Events"} that</span>
    {roles.case ? <select aria-label="Start, end or are open" value={frame} onChange={(event) => setFrame(event.target.value as CaseTimeFrame)}>
      <option value="start">start</option><option value="end">end</option><option value="open">are open</option>
    </select> : <span>happen</span>}
    <span>between</span>
    <input aria-label="From day" type="date" value={from} min={span?.[0]} max={span?.[1]} onChange={(event) => setFrom(event.target.value)} />
    <span>and</span>
    <input aria-label="To day" type="date" value={to} min={span?.[0]} max={span?.[1]} onChange={(event) => setTo(event.target.value)} />
    <button type="button" className="btn-ghost" disabled={disabled || !sql} title={span ? `The log runs from ${span[0]} to ${span[1]}; both days are included, as the log writes its times` : "Both days are included, as the log writes its times"}
      onClick={() => onAsk(sql, `${unit} that ${!roles.case ? "happen" : frame === "open" ? "are open" : frame} between ${from || span?.[0] || "the start"} and ${to || span?.[1] || "the end"}`)}>Show {counted === null ? "these" : `these ${counted.toLocaleString("en-US")}`} {counted === 1 ? unit.slice(0, -1) : unit}</button>
  </div>;
}
