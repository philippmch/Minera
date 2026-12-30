import { useEffect, useMemo, useRef, useState } from "react";
import { CUBE_AGGREGATIONS, defaultCubeForm, cubeDefaultColumns, requestCubeFile, requestCubeOfTable, cubeCellMembers, cubeValueText, cubeColourScale, type CubeAxisForm, type CubeForm, type CubeRun } from "../process-cube-workspace";
import { parseNativeJson, nativeJson } from "../native-json";
import { isProcessCubeTable, type MineraExport, type ProcessCubeTable } from "../types";
import { ocelPreparedCsv } from "../ocel-preparation";
import { cellText } from "../transformation-workspace";
import { downloadQueryBlob, requestLogQuerySchema } from "../log-query";
import { cubeCellText, cubeLogDefaults, cubeTableFile, cubeTableFromCsv, cubeTableFromOpenLog, type CubeTableBuild } from "../process-cube-log";
import { isDelimitedTextName } from "../app-logic";

const AGGREGATION_WORDS: Record<CubeForm["aggregation"], string> = { mean: "Average", sum: "Total", min: "Lowest", max: "Highest", count: "Number of cases", median: "Median", first: "First in the table", last: "Last in the table" };
/** "Average of Duration (days)", as the settings say it. */
export function cubeTitle(run: { query: string; result: { aggregation: string } }): string {
  const words = AGGREGATION_WORDS[run.result.aggregation as CubeForm["aggregation"]] ?? run.result.aggregation, value = new URLSearchParams(run.query).get("agg_col");
  return run.result.aggregation === "count" || !value ? words : `${words} of ${value}`;
}
function AxisFields({ label, value, onChange, options }: { label: string; value: CubeAxisForm; onChange: (value: CubeAxisForm) => void; options?: string[] }) {
  const change = <K extends keyof CubeAxisForm>(key: K, next: CubeAxisForm[K]) => onChange({ ...value, [key]: next });
  return <div className="cube-axis query-options">
    {value.mode === "single" ? options?.length ? <label className="filters-field"><span>{label}</span><select value={value.name} onChange={event => change("name", event.target.value)}>{!options.includes(value.name) && <option value={value.name}>{value.name || "Choose a column"}</option>}{options.map(option => <option key={option} value={option}>{option}</option>)}</select></label>
      : <label className="filters-field"><span>{label}</span><input value={value.name} onChange={event => change("name", event.target.value)} /></label>
      : <label className="filters-field"><span>{label}, column names as a JSON list</span><textarea rows={2} value={value.names} onChange={event => change("names", event.target.value)} /></label>}
    <details className="cube-axis-more"><summary>Ranges and groups</summary>
    <label className="filters-field"><span>Made of</span><select value={value.mode} onChange={event => change("mode", event.target.value as CubeAxisForm["mode"])}><option value="single">One column</option><option value="composite">Several columns together</option></select></label>
    <label className="filters-field"><span>Numbers in at most this many ranges</span><input type="number" min="1" max="10000" value={value.divisions} onChange={event => change("divisions", event.target.value)} /></label>
    <label className="filters-field"><span>Or ranges that begin at (JSON list)</span><input placeholder="[0, 10, 20]" value={value.bins} onChange={event => change("bins", event.target.value)} /></label>
    </details>
  </div>;
}
/** Round PL: written only once it is opened: with every case of a big log it is megabytes of text on the page. */
function WholeResponse({ result }: { result: CubeRun["result"] }) {
  const [open, setOpen] = useState(false);
  return <details onToggle={event => setOpen(event.currentTarget.open)}><summary>Complete native cube response</summary>{open && <pre>{nativeJson(result, 2)}</pre>}</details>;
}

export function ProcessCubeWorkspace({ initialFile = null, busy = false, available = false, dataset, data }: { initialFile?: File | null; busy?: boolean; available?: boolean; dataset?: string; /** The open log as the page has it: its columns that tell cases apart. */ data?: MineraExport | null }) {
  const [file, setFile] = useState<File | null>(initialFile), [form, setForm] = useState(defaultCubeForm);
  // Round PL: a table put together here (the open log's cases, a CSV) and its name; else the table is the file as it was given.
  const [own, setOwn] = useState<{ table: ProcessCubeTable; name: string } | null>(null);
  const [source, setSource] = useState<"log" | "file">(available && !initialFile ? "log" : "file");
  const [build, setBuild] = useState<CubeTableBuild | null>(null), [skipped, setSkipped] = useState<string[]>([]);
  const [run, setRun] = useState<CubeRun | null>(null), [pending, setPending] = useState(false), [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ rows: number; columns: string[] } | null>(null);
  const [xPage, setXPage] = useState(0), [yPage, setYPage] = useState(0), [cell, setCell] = useState<[number, number] | null>(null), [memberPage, setMemberPage] = useState(0);
  const [selection, setSelection] = useState("cells"), [rowPage, setRowPage] = useState(0), [columnPage, setColumnPage] = useState(0);
  const request = useRef<AbortController | null>(null), uploadVersion = useRef(0);
  const cancel = () => { request.current?.abort(); request.current = null; setPending(false); };
  useEffect(() => () => { request.current?.abort(); uploadVersion.current++; }, []);
  // A built case table (open log or CSV) fills the menus and picks first axes.
  const adopt = (next: CubeTableBuild, name: string): { form: CubeForm; own: NonNullable<typeof own> } => {
    const defaults = cubeLogDefaults(next), nextForm = defaultCubeForm();
    nextForm.x.name = defaults.x; nextForm.y.name = defaults.y; nextForm.value = defaults.value;
    const made = { table: next.table, name };
    setOwn(made); setBuild(next); setSkipped(next.skipped); setForm(nextForm);
    setPreview({ rows: next.table.case_ids.length, columns: next.dimensions });
    return { form: nextForm, own: made };
  };
  const upload = async (next: File | null) => {
    cancel(); const version = ++uploadVersion.current; setFile(next); setOwn(null); setRun(null); setError(null); setPreview(null); setBuild(null); setSkipped([]);
    if (!next) return;
    if (isDelimitedTextName(next.name)) {
      try {
        const built = await cubeTableFromCsv(next);
        if (version !== uploadVersion.current) return;
        if (version === uploadVersion.current) adopt(built, next.name.replace(/\.[^.]+$/, "") + " (cube table).json");
      } catch (cause) { if (version === uploadVersion.current) { setFile(null); setError(cause instanceof Error ? cause.message : String(cause)); } }
      return;
    }
    try {
      const input = parseNativeJson(await next.text());
      if (version !== uploadVersion.current) return;
      if (isProcessCubeTable(input)) {
        setPreview({ rows: input.case_ids.length, columns: [...Object.keys(input.columns), ...Object.keys(input.categorical_columns ?? {})] });
        setBuild({ table: input, numeric: Object.keys(input.columns).filter(name => input.columns[name].every(value => typeof value === "number")), dimensions: [...Object.keys(input.columns), ...Object.keys(input.categorical_columns ?? {})], skipped: [] });
        setForm(old => ({ ...old, ...cubeDefaultColumns(input) }));
      }
    } catch { /* Send original bytes to the native parser for its diagnostic. */ }
  };
  useEffect(() => { void upload(initialFile); }, [initialFile]);
  // The open log: one row per case (events, duration, start month, case attributes), then a first cube.
  const fromLog = async () => {
    cancel(); const version = ++uploadVersion.current; const controller = new AbortController(); request.current = controller;
    setPending(true); setError(null); setRun(null); setFile(null); setOwn(null); setBuild(null); setPreview(null);
    try {
      const schema = await requestLogQuerySchema(controller.signal, true);
      const built = await cubeTableFromOpenLog(schema, controller.signal, data);
      if (version !== uploadVersion.current || controller.signal.aborted) return;
      const chosen = adopt(built, (dataset ?? schema.dataset ?? "open log") + " cases.json");
      if (built.dimensions.length && built.numeric.length) await runCube(chosen.own, chosen.form, controller);
    } catch (cause) { if (version === uploadVersion.current && !controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { if (request.current === controller) { request.current = null; setPending(false); } }
  };
  useEffect(() => { if (source === "log" && available && !busy && !initialFile) void fromLog(); }, [source, available, busy, dataset]);
  const change = <K extends keyof CubeForm>(key: K, value: CubeForm[K]) => { cancel(); setForm(old => ({ ...old, [key]: value })); setError(null); };
  async function runCube(input: File | NonNullable<typeof own>, chosen: CubeForm, controller: AbortController) {
    const next = await (input instanceof File ? requestCubeFile(input, chosen, controller.signal) : requestCubeOfTable(input.table, input.name, chosen, controller.signal));
    if (request.current === controller && !controller.signal.aborted) { setRun(next); setXPage(0); setYPage(0); setCell(null); setMemberPage(0); setSelection("cells"); setRowPage(0); setColumnPage(0); }
  }
  const execute = async () => {
    const input = own ?? file; if (!input) return; cancel(); const controller = new AbortController(); request.current = controller; setPending(true); setError(null);
    try {
      await runCube(input, form, controller);
    } catch (cause) { if (request.current === controller && !controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { if (request.current === controller) { request.current = null; setPending(false); } }
  };
  const colour = useMemo(() => run ? cubeColourScale(run.result) : () => "transparent", [run]);
  const selected = run?.tables[selection], firstColumn = columnPage * 8;
  const membership = run && cell ? cubeCellMembers(run.result, cell[0], cell[1]) : null;
  const downloadJson = (text: string, name: string) => downloadQueryBlob(new Blob([text], { type: "application/json" }), name);
  return <>
    <section className="panel process-cube-workspace">
      <div className="panel-head"><h2>Cases by two things at once</h2><span className="panel-meta">{dataset ?? "A table of cases"}</span></div>
      <p>For example the month a case started across and its channel down, with the average duration or number of events in each cell. Click a cell to see its cases.</p>
      <fieldset className="query-fields" disabled={busy || pending}>
        <label className="filters-field"><span>Cases from</span><select value={source} onChange={event => { const next = event.target.value as "log" | "file"; setSource(next); if (next === "file") { cancel(); setRun(null); setFile(null); setOwn(null); setBuild(null); setPreview(null); setError(null); } }}><option value="log" disabled={!available}>The open event log{available ? "" : " (open a log first)"}</option><option value="file">A case table file (CSV or cube JSON)</option></select></label>
        {source === "file" && <label className="filters-field"><span>Case table (CSV, one row per case) or cube table JSON</span><input aria-label="Cube table JSON" type="file" accept=".csv,.tsv,.json,application/json,text/csv" onChange={event => void upload(event.target.files?.[0] ?? null)} /><small>{file?.name ?? "Choose a case table; no event log is required."}</small></label>}
        {source === "log" && <p>{preview ? `${preview.rows.toLocaleString("en-US")} cases of ${dataset ?? "the open log"}, one row each with events, duration, start month, weekday and hour, and the case attributes.` : "Reading the cases of the open log…"} <button type="button" className="btn-ghost" disabled={!available} onClick={() => void fromLog()}>Reload</button></p>}
        {preview && source === "file" && <p>{preview.rows.toLocaleString("en-US")} input rows · Columns: {preview.columns.join(" · ")}</p>}
        {skipped.length > 0 && <p>Left out (too many different values, mixed numbers and text, or a number some cases do not have): {skipped.join(", ")}.</p>}
        <AxisFields label="Across" value={form.x} options={build?.dimensions} onChange={value => change("x", value)} />
        <AxisFields label="Down" value={form.y} options={build?.dimensions} onChange={value => change("y", value)} />
        <div className="query-options">{build?.numeric.length ? <label className="filters-field"><span>In each cell</span><select value={form.value} onChange={event => change("value", event.target.value)}>{!build.numeric.includes(form.value) && <option value={form.value}>{form.value || "Choose a column"}</option>}{build.numeric.map(name => <option key={name} value={name}>{name}</option>)}</select></label> : <label className="filters-field"><span>In each cell</span><input value={form.value} onChange={event => change("value", event.target.value)} /></label>}<label className="filters-field"><span>As</span><select value={form.aggregation} onChange={event => change("aggregation", event.target.value as CubeForm["aggregation"])}>{CUBE_AGGREGATIONS.map(value => <option key={value} value={value}>{AGGREGATION_WORDS[value]}</option>)}</select></label></div>
        <p>Numbers are put into ranges; how many, or where they begin, is set under Ranges and groups.</p>
        <button className="btn-open" disabled={!own && !file} onClick={() => void execute()}>Show the table</button>
      </fieldset>
      <details><summary>Cube table format</summary><pre>{'{"case_ids":["case-1","case-2"],"columns":{"cost":[10,20],"duration":[2,4],"region":["North","South"]},"categorical_columns":{"team":["A","B"]}}'}</pre><p>Every column has one value per input row. Numeric values must be finite. Use exact column names in composite JSON lists. The table accepts repeated case IDs; numeric aggregation counts rows while cell membership contains distinct IDs.</p></details>
      {pending && <p role="status">Working it out… <button className="btn-ghost" onClick={cancel}>Cancel</button></p>}
      {error && <div className="error-banner" role="alert">{error}</div>}
    </section>
    {run && <section className="panel process-cube-inspection">
      <div className="panel-head"><h2>{cubeTitle(run)}</h2><span className="panel-meta">{run.source.name}</span></div>
      <p>{run.result.x_dimension} across, {run.result.y_dimension} down, {run.input.case_ids.length.toLocaleString("en-US")} cases.</p>
      <p>Darker cells hold higher values; an empty cell (—) has no cases. Click a cell to list its cases. Ten columns and ten rows are shown at a time; the downloads hold every cell.</p>
      <div className="query-table-wrap cube-heatmap"><table className="activity-table"><caption>{cubeTitle(run)}</caption><thead><tr><th scope="col">{run.result.y_dimension} / {run.result.x_dimension}</th>{run.result.x_bins.slice(xPage * 10, xPage * 10 + 10).map((bin, i) => <th scope="col" key={i}>{bin.label}</th>)}</tr></thead><tbody>
        {run.result.y_bins.slice(yPage * 10, yPage * 10 + 10).map((bin, j) => { const y = yPage * 10 + j; return <tr key={y}><th scope="row">{bin.label}</th>{run.result.x_bins.slice(xPage * 10, xPage * 10 + 10).map((_, i) => { const x = xPage * 10 + i, value = run.result.cells[x][y], ids = run.result.case_ids[x][y]; return <td key={x}><button className="cube-cell" aria-pressed={cell?.[0] === x && cell?.[1] === y} aria-label={"Cube cell X " + x + " Y " + y + ": " + cubeValueText(run.result, x, y) + "; " + ids.length + " distinct case IDs"} style={{ backgroundColor: colour(value) }} onClick={() => { setCell([x, y]); setMemberPage(0); }}><strong title={cubeValueText(run.result, x, y)}>{cubeCellText(value)}</strong><small>{ids.length.toLocaleString("en-US")} {ids.length === 1 ? "case" : "cases"}</small></button></td>; })}</tr>; })}
      </tbody></table></div>
      {(["x", "y"] as const).map(axis => { const bins = axis === "x" ? run.result.x_bins : run.result.y_bins, page = axis === "x" ? xPage : yPage, setPage = axis === "x" ? setXPage : setYPage; return bins.length > 10 && <div className="query-actions" key={axis}><button className="btn-ghost" disabled={!page} onClick={() => setPage(p => p - 1)}>Previous {axis === "x" ? "columns" : "rows"}</button><span>{axis === "x" ? "Columns" : "Rows"} {page * 10 + 1}–{Math.min(bins.length, page * 10 + 10)} / {bins.length}</span><button className="btn-ghost" disabled={(page + 1) * 10 >= bins.length} onClick={() => setPage(p => p + 1)}>Next {axis === "x" ? "columns" : "rows"}</button></div>; })}
      {!run.result.cells.length || !run.result.y_bins.length ? <p>No case has a value for both.</p> : null}
      {membership && cell && <div className="cube-members"><h3>{run.result.x_bins[cell[0]]?.label} and {run.result.y_bins[cell[1]]?.label}</h3><p>{cubeTitle(run)}: {cubeCellText(run.result.cells[cell[0]][cell[1]])} · {membership.count.toLocaleString("en-US")} {membership.count === 1 ? "case" : "cases"}</p><button className="btn-ghost" onClick={() => downloadQueryBlob(ocelPreparedCsv(membership), "minera-cube-selected-members.csv")}>Download these cases</button><ul>{Array.from({ length: Math.max(0, Math.min(25, membership.count - memberPage * 25)) }, (_, i) => <li key={i}>{cellText(membership.rowAt(memberPage * 25 + i)[5])}</li>)}</ul>{!membership.count && <p>No case is in this cell.</p>}{membership.count > 25 && <div className="query-actions"><button className="btn-ghost" disabled={!memberPage} onClick={() => setMemberPage(p => p - 1)}>Previous cell members</button><span>Members {memberPage * 25 + 1}–{Math.min(membership.count, memberPage * 25 + 25)} / {membership.count}</span><button className="btn-ghost" disabled={(memberPage + 1) * 25 >= membership.count} onClick={() => setMemberPage(p => p + 1)}>Next cell members</button></div>}</div>}
      <details><summary>All cube tables and downloads</summary>
      <div className="query-actions"><button className="btn-ghost" onClick={() => downloadJson(run.raw, "minera-cube-data.json")}>Download native cube data</button><button className="btn-ghost" onClick={() => downloadJson(run.report_json, "minera-cube-report.json")}>Download process cube report</button>{(own || file) && <button className="btn-ghost" onClick={() => void (own ? cubeTableFile(own.table, own.name) : Promise.resolve(file!)).then(table => downloadQueryBlob(table, table.name))}>Download original cube table</button>}</div>
      <div className="query-actions">{Object.entries(run.tables).map(([name, table]) => <button key={name} className={name === selection ? "btn-open" : "btn-ghost"} onClick={() => { setSelection(name); setRowPage(0); setColumnPage(0); }}>{name} · {table.count} rows</button>)}</div>
      {selected && <><button className="btn-ghost cube-export" onClick={() => downloadQueryBlob(ocelPreparedCsv(selected), "minera-cube-" + selection + ".csv")}>Download complete cube CSV</button><div className="query-table-wrap"><table className="activity-table"><thead><tr>{selected.columns.slice(firstColumn, firstColumn + 8).map((name, i) => <th key={i}>{name}</th>)}</tr></thead><tbody>{Array.from({ length: Math.max(0, Math.min(25, selected.count - rowPage * 25)) }, (_, i) => <tr key={i}>{selected.rowAt(rowPage * 25 + i).slice(firstColumn, firstColumn + 8).map((value, k) => <td key={k}>{cellText(value)}</td>)}</tr>)}</tbody></table></div>{!selected.count && <p>No rows in this category; its CSV schema remains available.</p>}
        {selected.count > 25 && <div className="query-actions"><button className="btn-ghost" disabled={!rowPage} onClick={() => setRowPage(p => p - 1)}>Previous cube rows</button><span>Rows {rowPage * 25 + 1}–{Math.min(selected.count, rowPage * 25 + 25)} / {selected.count}</span><button className="btn-ghost" disabled={(rowPage + 1) * 25 >= selected.count} onClick={() => setRowPage(p => p + 1)}>Next cube rows</button></div>}
        {selected.columns.length > 8 && <div className="query-actions"><button className="btn-ghost" disabled={!columnPage} onClick={() => setColumnPage(p => p - 1)}>Previous cube columns</button><span>Columns {firstColumn + 1}–{Math.min(selected.columns.length, firstColumn + 8)} / {selected.columns.length}</span><button className="btn-ghost" disabled={firstColumn + 8 >= selected.columns.length} onClick={() => setColumnPage(p => p + 1)}>Next cube columns</button></div>}
      </>}
      <details><summary>Process cube request and upload binding</summary><pre>{JSON.stringify({ source: run.source, query: run.query }, null, 2)}</pre></details>
      <WholeResponse key={run.query} result={run.result} />
      </details>
    </section>}
  </>;
}
