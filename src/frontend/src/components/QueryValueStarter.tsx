import { useEffect, useMemo, useRef, useState } from "react";
import { requestLogQuery, type LogQuerySchema, type QueryEngine } from "../log-query";
import { casesWithValuesSql, columnValuesSql, queryValues, valueColumns, valueLookalikes, type QueryRoles, type QueryValue } from "../query-starters";

/**
 * Round LM-C47: "Keep cases where [column] is [value]" on the Query page. Writing a WHERE clause needs a column's
 * values exactly as stored, and "Nord" misses the cases written "nord" or "NORD": picking a column lists its values
 * with their cases, and a value written in more than one way offers to match the other spellings too.
 */
export function QueryValueStarter({ schema, engine, roles, table, disabled, onAsk }: {
  schema: LogQuerySchema; engine: QueryEngine; roles: QueryRoles; table: string; disabled: boolean;
  /** Puts the SQL in the editor and runs it; `words`: what it finds. */
  onAsk: (sql: string | null, words: string) => void;
}) {
  const columns = useMemo(() => valueColumns(schema.columns, roles, schema.event_index_column), [schema, roles]);
  const [column, setColumn] = useState("");
  const [values, setValues] = useState<QueryValue[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState(0);
  const [never, setNever] = useState(false);
  const [alike, setAlike] = useState(true);
  const load = useRef<AbortController | null>(null);
  useEffect(() => () => load.current?.abort(), []);
  // A new source or engine reads the values again.
  useEffect(() => { load.current?.abort(); setColumn(""); setValues(null); setError(null); }, [schema.source_id, engine]);
  const pick = (name: string) => {
    load.current?.abort(); setColumn(name); setValues(null); setError(null); setPicked(0); setMore(false);
    if (!name) return;
    const controller = new AbortController(); load.current = controller;
    requestLogQuery(schema, engine, columnValuesSql(roles, table, name), 500, controller.signal).then((result) => {
      if (load.current !== controller) return;
      setValues(queryValues(result.rows)); setMore(result.output_truncated);
    }, (cause: unknown) => {
      if (load.current !== controller || controller.signal.aborted) return;
      setError(`Could not list the values of “${name}”: ${cause instanceof Error ? cause.message : String(cause)}`);
    });
  };
  const chosen = values?.[picked];
  const lookalikes = useMemo(() => values ? valueLookalikes(values, chosen) : [], [values, chosen]);
  const unit = roles.case ? "cases" : "events";
  const count = (value: QueryValue) => `${value.count.toLocaleString("en-US")} ${value.count === 1 ? unit.slice(0, -1) : unit}`;
  const matched = chosen ? [chosen, ...(alike ? lookalikes : [])] : [];
  return <>
    <div className="query-starter-row query-value-starter"><span>{roles.case ? "Cases" : "Events"} where</span>
      <select aria-label="Column" value={column} disabled={disabled} onChange={(event) => pick(event.target.value)}>
        <option value="">a column…</option>
        {columns.map((name) => <option key={name} value={name}>{name}</option>)}
      </select>
      {column && <select aria-label="Is or is never" value={never ? "never" : "is"} onChange={(event) => setNever(event.target.value === "never")}><option value="is">is</option><option value="never">{roles.case ? "is never" : "is not"}</option></select>}
      {column && !values && !error && <span className="panel-meta" role="status">Reading its values…</span>}
      {values && (values.length ? <select aria-label="Value" value={String(picked)} onChange={(event) => setPicked(Number(event.target.value))}>
        {values.map((value, index) => <option key={index} value={String(index)}>{value.text} ({count(value)})</option>)}
      </select> : <span className="panel-meta">No values to compare in this column.</span>)}
      {chosen && <button type="button" className="btn-ghost" disabled={disabled} onClick={() => onAsk(casesWithValuesSql(roles, table, engine, column, matched.map((value) => value.value), never), `${unit} ${never ? "without" : "with"} ${column} “${chosen.text}”`)}>Show these {roles.case ? "cases" : "events"}</button>}
    </div>
    {more && <p className="model-graph-note">The list shows the 500 values with the most {unit}; write any other in SQL below.</p>}
    {error && <p className="error-banner" role="alert">{error}</p>}
    {lookalikes.length > 0 && <p className="model-graph-note lookalike-values-note">“{chosen!.text}” seems to be written in other ways too: {lookalikes.map((value) => `“${value.text}” (${count(value)})`).join(", ")}.{" "}
      <label className="query-check"><input type="checkbox" checked={alike} onChange={(event) => setAlike(event.target.checked)} /> Match those too</label></p>}
  </>;
}
