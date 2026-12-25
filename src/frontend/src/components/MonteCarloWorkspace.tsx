import { RawJsonDetails } from "./RawJsonDetails";
import {useEffect, useRef, useState} from "react";
import {MINING_SOURCE_SELECTORS, miningSourceFormFromDescriptor, type ActiveMiningSourceDescriptor} from "../active-mining-source";
import {MONTE_CARLO_DURATION_DISTRIBUTIONS, MONTE_CARLO_OPERATIONS, MONTE_CARLO_OPTION_EXAMPLE, MONTE_CARLO_OPTION_FIELDS, MONTE_CARLO_PNML_CONTROLS, MonteCarloRequestGate, defaultMonteCarloForm, monteCarloAllTablesCsv, monteCarloEditOption, monteCarloNeedsLog, monteCarloOptions, monteCarloReport, monteCarloIncompleteNote, monteCarloSummary, monteCarloTableFileName, monteCarloXesFile, runMonteCarloWorkbench, type MonteCarloForm, type MonteCarloOperation, type MonteCarloOptionKey, type MonteCarloRun} from "../monte-carlo-workbench";
import {diagnosticCsv} from "../model-diagnostics";
import {nativeCell, nativeJson} from "../native-json";
import {nativeResponseRequest} from "../native-response";
import {TOKEN_REPLAY_IMPORT_CONTROLS, TOKEN_REPLAY_XES_BOOLEAN_CONTROLS} from "../token-replay-workbench";
import {WORKFLOW_INPUT_XES_VARIANTS, workflowInputNativeBytes} from "../workflow-input-workbench";
import {downloadQueryBlob} from "../log-query";
import {DiagnosticTableView} from "./ModelDiagnosticsInspection";
import {Advanced} from "./ui";
import {defaultModelExchange, requestModelExchange, type ModelFormat} from "../model-exchange";
import {longDuration} from "../timing-overview";
import {learnedLogSetup} from "../log-setup";

const labels: Record<MonteCarloOperation, string> = {simulate_net: "Simulate an original Petri net", simulate_log: "Simulate with fitting from an original log", fit_options: "Fit simulation options from an original log", fit_then_simulate: "Fit options, then simulate the original net"};
interface OperationState {form: MonteCarloForm; model: File | null; log: File | null; returned: MonteCarloRun | null; failed: MonteCarloRun | null;}
const initialState = (log: File | null) => Object.fromEntries(MONTE_CARLO_OPERATIONS.map(operation => [operation, {form: defaultMonteCarloForm(operation), model: null, log, returned: null, failed: null}])) as Record<MonteCarloOperation, OperationState>;
function reuseSource(form: MonteCarloForm, source: ActiveMiningSourceDescriptor): MonteCarloForm {const mapped = miningSourceFormFromDescriptor(source); return {...form, inputFormat: mapped.format, selectors: mapped.selectors, suppliedSelectors: mapped.supplied, importFields: mapped.importFields};}
/** A BPMN or PTML model becomes the PNML the simulation reads; a PNML file is used as it is. */
export async function simulationPnml(model: File, signal?: AbortSignal): Promise<File> {
  const suffix = model.name.split(".").at(-1)?.toLowerCase() ?? "";
  const head = await model.slice(0, 4096).text().catch(() => "");
  const format: ModelFormat | null = suffix === "bpmn" || /<(\w+:)?definitions\b/.test(head) ? "bpmn" : suffix === "ptml" || /<ptml\b/.test(head) ? "ptml" : null;
  if (!format) return model;
  const run = await requestModelExchange(model, {...defaultModelExchange(), format, output: "inspect"}, signal);
  if (!run.result.pnml) throw new Error(`Minera could not turn ${model.name} into a Petri net to simulate.`);
  return new File([run.result.pnml], model.name.replace(/\.[^.]+$/, "") + ".pnml", {type: "application/xml"});
}
type Timing = "open-log" | "log-file" | "fixed";
/** Midnight UTC today, so simulated cases carry plausible dates instead of January 1970. */
const todayStart = () => Math.floor(Date.now() / 86_400_000) * 86_400;
const minutes = (value: string, label: string): number => {const number = Number(value); if (!value.trim() || !Number.isFinite(number) || number < 0) throw new Error(`${label} must be a number of minutes, 0 or more.`); return number * 60;};
/** The plain simulation: a model, where the timing comes from, how many cases. Everything else keeps its default. */
function SimpleSimulation({initialModel, original, source, onOpenLog}: {initialModel: File | null; original: File | null; source: ActiveMiningSourceDescriptor | null; onOpenLog?: (file: File) => void}) {
  const [model, setModel] = useState<File | null>(initialModel), [timing, setTiming] = useState<Timing>(original ? "open-log" : "fixed"), [logFile, setLogFile] = useState<File | null>(null);
  const [cases, setCases] = useState("100"), [step, setStep] = useState("60"), [arrival, setArrival] = useState("30");
  const [pending, setPending] = useState(false), [error, setError] = useState<string | null>(null), [run, setRun] = useState<MonteCarloRun | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {if (!original && timing === "open-log") setTiming("fixed");}, [original, timing]);
  const reset = () => {controller.current?.abort(); controller.current = null; setPending(false); setRun(null); setError(null);};
  const simulate = async () => {
    if (!model) return; reset(); const abort = new AbortController(); controller.current = abort; setPending(true);
    try {
      const count = Number(cases); if (!Number.isInteger(count) || count < 1 || count > 100000) throw new Error("Cases to simulate must be a whole number from 1 to 100,000.");
      const log = timing === "open-log" ? original : timing === "log-file" ? logFile : null;
      if (timing !== "fixed" && !log) throw new Error("Choose the event log to learn the timing from.");
      const options: Record<string, unknown> = {simulations: count, start: todayStart()};
      if (timing === "fixed") {options.default_duration_seconds = minutes(step, "Each step takes"); options.case_arrival_seconds = minutes(arrival, "A new case starts every");}
      let form = defaultMonteCarloForm(timing === "fixed" ? "simulate_net" : "simulate_log");
      if (timing === "open-log" && source) form = reuseSource(form, source);
      if (log) {const setup = await learnedLogSetup(log, form.importFields); form = {...form, importFields: setup.importFields}; Object.assign(options, setup.keys);}
      form = {...form, optionsJson: JSON.stringify(options)};
      const pnml = await simulationPnml(model, abort.signal);
      const result = await runMonteCarloWorkbench(pnml, log, form, abort.signal, true);
      if (controller.current !== abort) return;
      if (result.value.error) setError(monteCarloSummary(result.value)); else setRun(result);
    } catch (cause) {if (controller.current === abort && !abort.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));}
    finally {if (controller.current === abort) {controller.current = null; setPending(false);}}
  };
  const simulatedLog = () => new File([monteCarloXesFile(run!)], (model?.name.replace(/\.[^.]+$/, "") || "model") + "-simulated.xes", {type: "application/xml"});
  const diagnostics = run?.value.result?.diagnostics as Record<string, unknown> | undefined, xes = run?.value.exports.generated_xes ?? null;
  const events = xes ? (xes.match(/<event[\s>]/g) ?? []).length : 0, simulated = Number(diagnostics?.simulated_cases ?? 0), completed = Number(diagnostics?.completed_cases ?? 0), median = Number(diagnostics?.median_case_execution_seconds ?? NaN);
  return <section className="panel monte-carlo-simple" aria-label="Simulate a process model">
    <div className="panel-head"><h2>Simulate a process model</h2><span className="panel-meta">Monte Carlo · new event log</span></div>
    <p>Open a PNML net, a BPMN diagram or a PTML tree. Minera plays it out case by case, with timing learned from a real log or fixed durations, and writes a new event log you can open and analyse.</p>
    <fieldset className="query-fields" disabled={pending}>
      <div className="query-options">
        <label className="filters-field"><span>Model</span><input type="file" accept=".pnml,.bpmn,.ptml,.xml" aria-label="Model to simulate" onChange={event => {reset(); setModel(event.target.files?.[0] ?? null);}}/><small>{model ? model.name : "Choose a PNML, BPMN or PTML file"}</small></label>
        <label className="filters-field"><span>Timing and branch weights</span><select aria-label="Simulation timing" value={timing} onChange={event => {reset(); setTiming(event.target.value as Timing);}}>
          {original && <option value="open-log">Learn from the open log ({original.name})</option>}
          <option value="log-file">Learn from another log file</option>
          <option value="fixed">Fixed durations</option>
        </select></label>
        {timing === "log-file" && <label className="filters-field"><span>Log to learn from</span><input type="file" accept=".csv,.tsv,.xes,.gz" aria-label="Log to learn timing from" onChange={event => {reset(); setLogFile(event.target.files?.[0] ?? null);}}/><small>{logFile?.name ?? "CSV or XES with the model's activity names"}</small></label>}
        {timing === "fixed" && <>
          <label className="filters-field"><span>Each step takes (minutes)</span><input inputMode="decimal" value={step} onChange={event => {reset(); setStep(event.target.value);}}/></label>
          <label className="filters-field"><span>A new case starts every (minutes)</span><input inputMode="decimal" value={arrival} onChange={event => {reset(); setArrival(event.target.value);}}/></label>
        </>}
        <label className="filters-field"><span>Cases to simulate</span><input inputMode="numeric" value={cases} onChange={event => {reset(); setCases(event.target.value);}}/></label>
      </div>
      <button className="btn-open" disabled={!model} onClick={() => void simulate()}>Simulate</button>
    </fieldset>
    {pending && <p role="status">Simulating… <button className="btn-ghost" onClick={reset}>Cancel</button></p>}
    {error && <div className="error-banner" role="alert">{error}</div>}
    {run && <div className="monte-carlo-outcome" role="status">
      <p><strong>{simulated.toLocaleString("en-US")} cases simulated · {events.toLocaleString("en-US")} events</strong>{Number.isFinite(median) ? <> · a case takes {longDuration(median)} (median)</> : null}</p>
      {completed < simulated && <p className="conf-inline-note">{monteCarloIncompleteNote(run.value)}</p>}
      <div className="query-actions">
        {onOpenLog && xes !== null && <button className="btn-open" onClick={() => onOpenLog(simulatedLog())}>Open the simulated log</button>}
        {xes !== null && <button className="btn-ghost" onClick={() => {const file = simulatedLog(); downloadQueryBlob(file, file.name);}}>Download as XES</button>}
      </div>
      <Advanced title="Simulation details" hint="Fitted options, per-case durations and every native table"><MonteCarloInspection run={run} onOpenLog={onOpenLog}/></Advanced>
    </div>}
  </section>;
}
export function MonteCarloWorkspace({file: original = null, source = null, onOpenLog, initialModel = null}: {file?: File | null; source?: ActiveMiningSourceDescriptor | null; onOpenLog?: (file: File) => void; initialModel?: File | null}) {
  const [operation, setOperation] = useState<MonteCarloOperation>("simulate_net"), [states, setStates] = useState(() => initialState(original));
  const [pending, setPending] = useState(false), [error, setError] = useState<string | null>(null), [editorKey, setEditorKey] = useState<MonteCarloOptionKey>("simulations"), [editorValue, setEditorValue] = useState("100");
  const controller = useRef<AbortController | null>(null), gate = useRef(new MonteCarloRequestGate()), activeOperation = useRef(operation);
  const identities = useRef(Object.fromEntries(MONTE_CARLO_OPERATIONS.map(value => [value, {model: null as File | null, log: original}])) as Record<MonteCarloOperation, {model: File | null; log: File | null}>);
  const cancel = () => {gate.current.invalidate(); controller.current?.abort(); controller.current = null; setPending(false);};
  const update = (change: (state: OperationState) => OperationState) => setStates(current => ({...current, [operation]: change(current[operation])}));
  const editForm = (change: (form: MonteCarloForm) => MonteCarloForm) => update(current => ({...current, form: change(current.form)}));
  const chooseModel = (model: File | null) => {cancel(); identities.current[operation].model = model; update(current => ({...current, model, returned: null, failed: null})); setError(null);};
  const chooseLog = (log: File | null) => {cancel(); identities.current[operation].log = log; update(current => ({...current, log, returned: null, failed: null})); setError(null);};
  useEffect(() => {cancel(); for (const value of MONTE_CARLO_OPERATIONS) identities.current[value].log = original; setStates(current => Object.fromEntries(MONTE_CARLO_OPERATIONS.map(value => [value, {...current[value], log: original, returned: null, failed: null, form: source ? reuseSource(current[value].form, source) : current[value].form}])) as Record<MonteCarloOperation, OperationState>); setError(null);}, [original, source]);
  useEffect(() => () => {gate.current.invalidate(); controller.current?.abort(); controller.current = null;}, []);
  const selected = states[operation], form = selected.form, needsLog = monteCarloNeedsLog(operation), isXes = /\.(?:xes|xes\.gz|gz)$/i.test(selected.log?.name ?? "");
  const changeOperation = (value: MonteCarloOperation) => {cancel(); activeOperation.current = value; setOperation(value); setError(null);};
  const execute = async () => {
    if (!selected.model || needsLog && !selected.log) return; cancel(); const abort = new AbortController(), ticket = gate.current.issue(), model = selected.model, log = needsLog ? selected.log : null, snapshot = structuredClone(form); controller.current = abort; setPending(true); setError(null);
    const accepts = () => activeOperation.current === snapshot.operation && identities.current[snapshot.operation].model === model && (!monteCarloNeedsLog(snapshot.operation) || identities.current[snapshot.operation].log === log) && controller.current === abort && gate.current.accepts(ticket, abort.signal);
    try {const result = await runMonteCarloWorkbench(model, log, snapshot, abort.signal); if (accepts()) setStates(current => ({...current, [snapshot.operation]: {...current[snapshot.operation], ...(result.value.error === null ? {returned: result, failed: null} : {failed: result})}}));}
    catch (cause) {if (accepts()) setError(cause instanceof Error ? cause.message : String(cause));}
    finally {if (controller.current === abort) {controller.current = null; setPending(false);}}
  };
  const editNamed = (remove = false) => {try {const next = monteCarloEditOption(form.optionsJson, editorKey, remove ? undefined : editorValue); editForm(current => ({...current, optionsJson: next})); setError(null);} catch (cause) {setError(cause instanceof Error ? cause.message : String(cause));}};
  const selectNamed = (key: MonteCarloOptionKey) => {setEditorKey(key); try {const options = monteCarloOptions(form.optionsJson); setEditorValue(Object.hasOwn(options, key) ? typeof options[key] === "number" ? String(nativeCell(options, key)) : nativeJson(options[key]) : MONTE_CARLO_OPTION_FIELDS.find(([name]) => name === key)![2]);} catch {setEditorValue(MONTE_CARLO_OPTION_FIELDS.find(([name]) => name === key)![2]);}};
  const importField = (key: string, value: string) => editForm(current => ({...current, importFields: {...current.importFields, [key]: value}}));
  return <>
    <SimpleSimulation initialModel={initialModel} original={original} source={source} onOpenLog={onOpenLog}/>
    <Advanced title="All simulation settings" hint="Every Monte Carlo operation and option as JSON, PNML import settings and source selectors">
    <section className="panel" aria-label="Independent original-model Monte Carlo workbench">
      <div className="panel-head"><h2>Simulate a Petri net</h2><span className="panel-meta">Monte Carlo · fitting · generated event logs</span></div>
      <p>Upload an original PNML model and optionally fit its transition weights and durations from an original event source. Each run retains its own inputs, options, generated events and resource intervals.</p>
      <label className="filters-field"><span>Monte Carlo operation</span><select value={operation} onChange={event => changeOperation(event.target.value as MonteCarloOperation)}>{MONTE_CARLO_OPERATIONS.map(value => <option key={value} value={value}>{labels[value]}</option>)}</select></label>
      <fieldset className="query-fields" disabled={pending}>
        <label className="filters-field"><span>Original PNML model</span><input type="file" accept=".pnml,.xml,application/xml" onChange={event => chooseModel(event.target.files?.[0] ?? null)} /><span>{selected.model?.name ?? "Choose an original PNML file"}</span></label>
        <details><summary>PNML import settings</summary><div className="query-options">{MONTE_CARLO_PNML_CONTROLS.map(([key, label, enabled]) => <label className="filters-field" key={key}><span>{label}</span><select value={form.pnmlFields[key] ?? ""} onChange={event => editForm(current => ({...current, pnmlFields: {...current.pnmlFields, [key]: event.target.value}}))}><option value="">Native default ({String(enabled)})</option><option value="true">true</option><option value="false">false</option></select></label>)}</div></details>
        {needsLog && <>
          <div className="query-options"><label className="filters-field"><span>Original source for fitting</span><input type="file" accept=".csv,.tsv,.xes,.gz,.json" onChange={event => chooseLog(event.target.files?.[0] ?? null)} /><span>{selected.log?.name ?? "Choose an original CSV, XES or typed EventTable"}</span></label><label className="filters-field"><span>Original source format</span><select value={form.inputFormat} onChange={event => editForm(current => ({...current, inputFormat: event.target.value as MonteCarloForm["inputFormat"]}))}><option value="auto">CSV / TSV / XES / gzip XES</option><option value="table">Typed EventTable JSON</option></select></label></div>
          {original && <button className="btn-ghost" onClick={() => {chooseLog(original); if (source) editForm(current => reuseSource(current, source));}}>Use current original source for Monte Carlo fitting</button>}
          <details><summary>Literal source attributes</summary><p>These selectors prepare an EventLog from the unchanged source. Simulation activity and timestamp attributes are configured separately in the options below.</p><div className="query-options">{MINING_SOURCE_SELECTORS.map(([key, label, canonical]) => <div className="filters-field" key={key}><label><span>{label} source attribute</span><input value={form.selectors[key] ?? ""} disabled={!form.suppliedSelectors[key]} placeholder={canonical} onChange={event => editForm(current => ({...current, selectors: {...current.selectors, [key]: event.target.value}}))} /></label><label className="query-check"><input type="checkbox" checked={!!form.suppliedSelectors[key]} onChange={event => editForm(current => ({...current, suppliedSelectors: {...current.suppliedSelectors, [key]: event.target.checked}}))} />Supply this literal selector, including an empty name</label></div>)}</div></details>
          {form.inputFormat === "auto" && <details><summary>Original event-source import settings</summary><div className="query-options">{TOKEN_REPLAY_IMPORT_CONTROLS.filter(([key]) => isXes ? key.startsWith("xes_") : !key.startsWith("xes_")).map(([key, label, placeholder]) => <label className="filters-field" key={key}><span>{label}</span><input value={form.importFields[key] ?? ""} placeholder={placeholder} onChange={event => importField(key, event.target.value)} /></label>)}{isXes ? <><label className="filters-field"><span>XES importer</span><select value={form.importFields.xes_variant ?? ""} onChange={event => importField("xes_variant", event.target.value)}><option value="">Native default</option>{WORKFLOW_INPUT_XES_VARIANTS.map(value => <option key={value}>{value}</option>)}</select></label>{TOKEN_REPLAY_XES_BOOLEAN_CONTROLS.map(([key, label]) => <label className="filters-field" key={key}><span>{label}</span><select value={form.importFields[key] ?? ""} onChange={event => importField(key, event.target.value)}><option value="">Native default</option><option value="true">true</option><option value="false">false</option></select></label>)}</> : <label className="filters-field"><span>CSV delimiter</span><select value={form.importFields.delimiter ?? ""} onChange={event => importField("delimiter", event.target.value)}><option value="">Native default (tab for TSV)</option><option value=",">Comma</option><option value=";">Semicolon</option><option value={"\t"}>Tab</option><option value="|">Pipe</option></select></label>}</div></details>}
          <p>The source is prepared as a grouped EventLog for the native fitting call. Its original table and complete prepared log remain available in the result.</p>
          <p>Set activity_key and timestamp_key in the simulation options to match the imported source attributes. Standard CSV imports use "activity" and "timestamp"; typed tables and XES often use "concept:name" and "time:timestamp". Source selectors and simulation options remain separate.</p>
        </>}
        <label className="filters-field"><span>Monte Carlo options (JSON object)</span><textarea rows={11} spellCheck={false} value={form.optionsJson} onChange={event => editForm(current => ({...current, optionsJson: event.target.value}))} /></label>
        <details><summary>Edit any of the 27 simulation options</summary><p>Choose a field and enter its JSON value. String values need quotes. Add or replace preserves every other value; remove restores omission. The complete JSON above is submitted unchanged.</p><div className="query-options"><label className="filters-field"><span>Simulation field</span><select value={editorKey} onChange={event => selectNamed(event.target.value as MonteCarloOptionKey)}>{MONTE_CARLO_OPTION_FIELDS.map(([key, label]) => <option key={key} value={key}>{label} ({key})</option>)}</select></label><label className="filters-field"><span>Field JSON value</span><textarea rows={4} value={editorValue} onChange={event => setEditorValue(event.target.value)} spellCheck={false} /></label></div><div className="query-actions"><button className="btn-ghost" onClick={() => editNamed()}>Add or replace simulation option</button><button className="btn-ghost" onClick={() => editNamed(true)}>Remove simulation option</button></div>
          <p>Duration families: {MONTE_CARLO_DURATION_DISTRIBUTIONS.join(", ")}. Each duration has distribution, value_seconds, secondary_seconds and tertiary_seconds. A stochastic map uses an object containing a transitions array. Enum strings can also be supplied as name/index objects.</p>
          <pre>{MONTE_CARLO_OPTION_EXAMPLE}</pre><p>Transition vectors follow parsed model order. The example duration array must be adjusted to that model. Arrival ratio and arrival seconds are aliases; supply at most one. Empty markings use native source/sink defaults; omitted markings, names and stochastic map use the original PNML values.</p>
          <p>diagnostic_interval, small_scale_factor and max_thread_execution_time are validated compatibility settings. They do not change timing or impose a wall-clock deadline in the bounded scheduler.</p>
        </details>
        {operation === "fit_options" && <p>This operation returns fitted options without generating cases.</p>}
        {operation === "simulate_log" && <p>The log-informed native simulation fits missing values internally. Choose “Fit options, then simulate” to inspect the fitted options separately.</p>}
        <button className="btn-open" disabled={!selected.model || needsLog && !selected.log} onClick={() => void execute()}>{labels[operation]}</button>
      </fieldset>
      {pending && <p role="status">Running Monte Carlo with the original inputs… <button className="btn-ghost" onClick={cancel}>Cancel Monte Carlo request</button></p>}
      {error && <p className="error-banner" role="alert">{error}</p>}
    </section>
    {selected.failed && <MonteCarloInspection key={selected.failed.raw + ":failed"} run={selected.failed} failed onOpenLog={onOpenLog} />}
    {selected.returned && <MonteCarloInspection key={selected.returned.raw + ":returned"} run={selected.returned} onOpenLog={onOpenLog} />}
    </Advanced>
  </>;
}
function MonteCarloInspection({run, failed = false, onOpenLog}: {run: MonteCarloRun; failed?: boolean; onOpenLog?: (file: File) => void}) {
  const [tableId, setTableId] = useState(run.value.result ? "/result/diagnostics" : "/fitted_options"), table = run.tables.find(item => item.id === tableId) ?? run.tables[0], request = nativeResponseRequest(run.value) ?? {path: "/api/monte-carlo-workbench", fields: run.fields}, prefix = `minera-${run.value.operation}${failed ? "-failed" : ""}`;
  const download = (text: string, suffix: string, type = "application/json") => downloadQueryBlob(new Blob([workflowInputNativeBytes(text)], {type}), `${prefix}-${suffix}`);
  return <section className="panel monte-carlo-inspection" aria-label={failed ? "Failed Monte Carlo inspection" : "Returned Monte Carlo inspection"}>
    <div className="panel-head"><h2>{failed ? "Failed Monte Carlo run" : "Returned Monte Carlo run"}</h2><span className="panel-meta">{labels[run.value.operation]}</span></div>
    <p>{run.input.model.name} · {String(nativeCell(run.value.input_context, "original_model_bytes"))} original model bytes{run.input.log ? ` · source ${run.input.log.name}` : ""}. Original inputs unchanged: {String(run.value.input_context.model_unchanged && run.value.input_context.source_unchanged)}.</p>
    <p role="status">{monteCarloSummary(run.value)}</p><details><summary>Exact request and original input hashes</summary><pre>{nativeJson({request, model_sha256: run.input.model_sha256, log_sha256: run.input.log_sha256}, 2)}</pre></details>
    <div className="query-actions">
      <button className="btn-ghost" onClick={() => download(run.raw, "native.json")}>Download complete Monte Carlo native JSON</button><button className="btn-ghost" onClick={() => download(monteCarloReport(run), "report.json")}>Download Monte Carlo report</button><button className="btn-ghost" onClick={() => download(nativeJson(request, 2), "request.json")}>Download exact Monte Carlo request</button>
      <button className="btn-ghost" onClick={() => download(diagnosticCsv(table), `${monteCarloTableFileName(table.id)}.csv`, "text/csv;charset=utf-8")}>Download complete Monte Carlo table CSV</button><button className="btn-ghost" onClick={() => download(monteCarloAllTablesCsv(run.tables), "all-tables.csv", "text/csv;charset=utf-8")}>Download all Monte Carlo tables CSV</button>
      <button className="btn-ghost" onClick={() => downloadQueryBlob(run.input.model, run.input.model.name)}>Download original Monte Carlo model bytes</button>{run.input.log && <button className="btn-ghost" onClick={() => downloadQueryBlob(run.input.log!, run.input.log!.name)}>Download original Monte Carlo source bytes</button>}
      {(["source_pnml", "source_xes", "generated_xes"] as const).map(artifact => <button className="btn-ghost" key={artifact} disabled={run.value.exports[artifact] === null} onClick={() => download(run.value.exports[artifact]!, `${artifact}.${artifact.endsWith("pnml") ? "pnml" : "xes"}`, "application/xml")}>Download {artifact.replace(/_/g, " ").toUpperCase()}</button>)}
      {onOpenLog && run.value.exports.generated_xes !== null && <button className="btn-ghost" onClick={() => onOpenLog(monteCarloXesFile(run))}>Open generated Monte Carlo log</button>}
    </div>
    {(["source_pnml", "source_xes", "generated_xes"] as const).map(artifact => run.value.exports[`${artifact}_error`] && <p key={artifact}>{artifact.replace(/_/g, " ")} export: {run.value.exports[`${artifact}_error`]}</p>)}
    <label className="filters-field"><span>Complete Monte Carlo inspection table</span><select value={table.id} onChange={event => setTableId(event.target.value)}>{run.tables.map(item => <option key={item.id} value={item.id}>{item.title} · {item.rows.length} rows</option>)}</select></label><DiagnosticTableView key={table.id} table={table} noun="Monte Carlo" /><RawJsonDetails summary="Complete Monte Carlo native JSON" text={run.raw}/>
  </section>;
}
