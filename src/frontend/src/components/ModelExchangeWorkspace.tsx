import { withInputHints } from "../input-file-hint";
import { useEffect, useMemo, useRef, useState } from "react";
import { requestLogQuerySchema, downloadQueryBlob } from "../log-query";
import { ocelPreparedCsv } from "../ocel-preparation";
import { cellText } from "../transformation-workspace";
import { nativeJson } from "../native-json";
import {
  MODEL_FORMATS, PNML_IMPORT_FLAGS, defaultModelExchange, requestModelExchange,
  modelExchangeGraph, modelExchangeTreeGraph, exchangedPnml, bpmnPools, defaultBpmnPool,
  exchangePetriModel, exchangeNetSummary,
  type BpmnPool, type ModelExchangeForm, type ModelExchangeRun, type ModelFormat,
} from "../model-exchange";
import { ModelGraph } from "./ModelGraph";
import { PetriNet } from "./PetriNet";
import { computePetriLayout } from "../petri-layout";
import { SoundnessCheck } from "./SoundnessCheck";
import { readBpmn, type BpmnFile } from "../bpmn-file";
import { bpmnDrawing } from "../bpmn-picture";
import { markupText } from "../markup-sheets";
import { DRAWING_FILES, drawingAsFile } from "../drawing-file";
import { drawnProcesses } from "../own-model";
import { BpmnPanel } from "./OwnModel";
import { Advanced } from "./ui";

const FORMAT_NAMES: Record<ModelFormat, string> = { pnml: "PNML", bpmn: "BPMN", ptml: "PTML", dfg: "DFG" };

export function ModelExchangeWorkspace({ available = false, busy = false, onUseModel, onSimulate, purpose = "inspect" }: {
  available?: boolean; busy?: boolean;
  /** Opens the Monte Carlo simulation with this model (as PNML). */
  onSimulate?: (pnml: File) => void;
  /** "soundness": the Petri net analysis page, which checks every model it opens. */
  purpose?: "inspect" | "soundness";
  onUseModel?: (file: File, sourceId: string, activityKey?: string, inferLegacyBoundaries?: boolean, process?: string) => void;
}) {
  const [form, setForm] = useState(defaultModelExchange);
  const [file, setFile] = useState<File | null>(null);
  const [pools, setPools] = useState<BpmnPool[]>([]);
  const [run, setRun] = useState<ModelExchangeRun | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selection, setSelection] = useState("");
  const [page, setPage] = useState(0);
  const [columnPage, setColumnPage] = useState(0);
  const [activity, setActivity] = useState("");
  const [selectedNode, setSelectedNode] = useState<string>();
  /** Round RI: a BPMN file as it was drawn. */
  /** Round RM: the drawing the BPMN file was made from. */
  const [readFrom, setReadFrom] = useState<File | null>(null);
  const [drawn, setDrawn] = useState<BpmnFile | null>(null);
  const request = useRef<AbortController | null>(null), uploads = useRef(0);
  const cancel = () => { request.current?.abort(); request.current = null; setPending(null); };
  useEffect(() => () => request.current?.abort(), []);
  const read = async (source: File, settings: ModelExchangeForm) => {
    cancel(); const controller = new AbortController(); request.current = controller;
    setPending("Reading the model…"); setError(null);
    try {
      const next = await requestModelExchange(source, { ...settings, output: "inspect" }, controller.signal);
      if (request.current === controller && !controller.signal.aborted) {
        setRun(next); setSelection(Object.keys(next.tables)[0]); setPage(0); setColumnPage(0); setSelectedNode(undefined);
      }
    } catch (cause) {
      if (request.current === controller && !controller.signal.aborted) {
        setRun(null);
        let message = await withInputHints(cause instanceof Error ? cause.message : String(cause), [[source, "model"]]);
        if (settings.format === "bpmn" && /^BPMN /.test(message))
          message = "Minera cannot turn this BPMN process into a Petri net: " + message.replace(/^BPMN /, "") + "." +
            (settings.bpmnProcess ? " Choose another pool above to read that one." : "");
        if (request.current === controller && !controller.signal.aborted) setError(message);
      }
    } finally {
      if (request.current === controller) { request.current = null; setPending(null); }
    }
  };
  const change = <K extends keyof ModelExchangeForm>(key: K, value: ModelExchangeForm[K]) => {
    setForm(old => ({ ...old, [key]: value, output: "inspect" }));
    setRun(null); setError(null);
  };
  const upload = async (picked: File | null) => {
    cancel(); setFile(picked); setReadFrom(null); setRun(null); setError(null); setPools([]); setDrawn(null);
    if (!picked) return;
    // Round RM: a drawing from draw.io, Visio, PowerPoint or Mermaid is read as the BPMN file it amounts to, and can be saved as one.
    const turn = ++uploads.current;
    let value = picked;
    try { value = await drawingAsFile(picked); } catch (cause) { if (turn === uploads.current) setError(cause instanceof Error ? cause.message : String(cause)); return; }
    if (turn !== uploads.current) return;
    setFile(value);
    setReadFrom(value === picked ? null : picked);
    const suffix = value.name.split(".").at(-1)?.toLowerCase();
    const head = await value.slice(0, 4096).text().catch(() => "");
    const format: ModelFormat = MODEL_FORMATS.includes(suffix as ModelFormat) ? suffix as ModelFormat
      : /<(\w+:)?definitions\b/.test(head) ? "bpmn" : /<pnml\b/.test(head) ? "pnml" : /<ptml\b/.test(head) ? "ptml" : form.format;
    let found: BpmnPool[] = [];
    if (format === "bpmn") {
      const text = markupText(new Uint8Array(await value.arrayBuffer().catch(() => new ArrayBuffer(0))));
      found = bpmnPools(text);
      setDrawn(readBpmn(text));
    }
    setPools(found);
    const next = { ...form, format, output: "inspect" as const, bpmnProcess: found.length > 1 ? defaultBpmnPool(found)?.id ?? "" : "" };
    setForm(next);
    void read(value, next);
  };
  const convert = async (output: ModelFormat) => {
    if (!file) return;
    cancel(); const controller = new AbortController(); request.current = controller;
    setPending("Converting to " + FORMAT_NAMES[output] + "…"); setError(null);
    try {
      const next = await requestModelExchange(file, { ...form, output }, controller.signal);
      if (request.current !== controller || controller.signal.aborted) return;
      if (next.result.exported) downloadText(next.result.exported, output, baseName);
      else setError("This model cannot be written as " + FORMAT_NAMES[output] + (next.result.conversion_error ? ": " + next.result.conversion_error : "."));
    } catch (cause) {
      if (request.current === controller && !controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (request.current === controller) { request.current = null; setPending(null); }
    }
  };
  const useModel = async () => {
    const asDrawn = drawing && file && !activity ? file : null;
    if (!run && !asDrawn || !onUseModel) return;
    cancel(); const controller = new AbortController(); request.current = controller;
    setPending("Opening the check…"); setError(null);
    try {
      const schema = await requestLogQuerySchema(controller.signal);
      if (request.current === controller && !controller.signal.aborted)
        // Round RI: a drawing goes to the check as it is, which finds its steps in the log; any other model as the net that was read.
        if (asDrawn) onUseModel(asDrawn, schema.source_id, undefined, undefined, form.bpmnProcess || undefined);
        else onUseModel(new File([exchangedPnml(run!)], `${baseName}.pnml`, { type: "application/xml" }), schema.source_id, activity || undefined, false);
    } catch (cause) {
      if (request.current === controller && !controller.signal.aborted)
        setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (request.current === controller) { request.current = null; setPending(null); }
    }
  };
  const selected = run?.tables[selection], firstColumn = columnPage * 8;
  const petri = useMemo(() => run ? exchangePetriModel(run.result) : null, [run]);
  const layout = useMemo(() => petri ? computePetriLayout(petri.net, { activities: petri.activities }) : null, [petri]);
  const drawing = useMemo(() => {
    const processes = drawn ? drawnProcesses(drawn) : [], process = processes.find(({ id }) => id === form.bpmnProcess) ?? processes.sort((a, b) => b.steps - a.steps)[0];
    return drawn && process ? bpmnDrawing(drawn, process.id) : null;
  }, [drawn, form.bpmnProcess]);
  const graph = run && !layout ? modelExchangeGraph(run.result) : null;
  const baseName = (file?.name ?? "model").replace(/\.[^.]+$/, "") || "model";
  const pool = pools.find(p => p.id === form.bpmnProcess);
  const disabled = busy || pending !== null;
  const conversions = MODEL_FORMATS.filter(format => format !== "dfg" && format !== run?.result.format);
  return <>
    <section className="panel model-exchange-workspace">
      {purpose === "soundness" ? <>
        <div className="panel-head"><h2>Check a model for soundness</h2><span className="panel-meta">No event log needed</span></div>
        <p>Open a BPMN diagram, a drawing from draw.io, Visio, PowerPoint or Mermaid, a PNML net or a PTML tree. Minera draws it and checks whether every case can reach the end, ends without leftover work, and whether every step can occur.</p>
      </> : <>
        <div className="panel-head"><h2>Inspect and convert model files</h2><span className="panel-meta">No event log needed</span></div>
        <p>Open a BPMN diagram from Camunda, Signavio, bpmn.io or another modeler, a drawing from draw.io, Visio, PowerPoint or Mermaid, or a PNML net, PTML tree or DFG file. Minera draws it, converts it to other formats, checks it for soundness, simulates it and can check your open log against it.</p>
      </>}
      <fieldset className="query-fields" disabled={disabled}>
        <div className="query-options">
          <label className="filters-field"><span>Model file</span><input type="file" accept={".pnml,.bpmn,.ptml,.dfg,.xml,.txt," + DRAWING_FILES} aria-label="Model document" onChange={event => void upload(event.target.files?.[0] ?? null)} /><small>{(readFrom ?? file)?.name ?? "Choose a model file; no event log is required for inspection."}</small></label>
          {pools.length > 1 && <label className="filters-field"><span>Pool</span><select aria-label="BPMN pool" value={form.bpmnProcess ?? ""} onChange={event => { const next = { ...form, bpmnProcess: event.target.value }; setForm(next); if (file) void read(file, next); }}>{pools.map(p => <option key={p.id} value={p.id}>{p.name} · {p.activities} {p.activities === 1 ? "activity" : "activities"}</option>)}</select><small>This diagram has {pools.length} pools. Minera reads one process at a time; message flows between pools are not part of it.</small></label>}
        </div>
        <details><summary>Import settings</summary>
          <div className="query-options">
            <label className="filters-field"><span>Model input format</span><select value={form.format} onChange={event => change("format", event.target.value as ModelExchangeForm["format"])}>{MODEL_FORMATS.map(format => <option key={format} value={format}>{FORMAT_NAMES[format]}</option>)}</select></label>
          </div>
          {form.format === "pnml" && <>
            <div className="query-options">{PNML_IMPORT_FLAGS.map(([key, label]) =>
              <label className="query-check" key={key}><input type="checkbox" checked={form.flags[key]} onChange={event => change("flags", { ...form.flags, [key]: event.target.checked })} />{label}</label>)}</div>
            <button className="btn-ghost" onClick={() => change("flags", { pnml_infer_initial_marking: false, pnml_infer_final_marking: false, pnml_import_stochastic_map: true, pnml_require_workflow_boundaries: false, pnml_public_marking_semantics: false })}>Preserve general PNML markings</button>
            <p>General PNML settings preserve omitted markings as zero vectors. Public marking semantics instead retains positive entries across final markings and can infer structural sinks; it overrides the separate inference and boundary choices.</p>
          </>}
          {form.format === "ptml" && <label className="filters-field"><span>Process-tree net construction</span><select value={form.treeVariant} onChange={event => change("treeVariant", event.target.value as ModelExchangeForm["treeVariant"])}><option value="standard">Standard</option><option value="transition_bordered">Transition bordered</option></select></label>}
          {form.format === "dfg" && <><div className="query-options">
            <label className="filters-field"><span>DFG net construction</span><select value={form.dfgVariant} onChange={event => change("dfgVariant", event.target.value as ModelExchangeForm["dfgVariant"])}><option value="activity_defines_place">Activity defines place</option><option value="invisibles_no_duplicates">Invisibles without duplicate labels</option></select></label>
            {form.dfgVariant === "invisibles_no_duplicates" && <><label className="filters-field"><span>Artificial start activity (leave empty for the default)</span><input value={form.startActivity} onChange={event => change("startActivity", event.target.value)} /></label>
            <label className="filters-field"><span>Artificial end activity (leave empty for the default)</span><input value={form.endActivity} onChange={event => change("endActivity", event.target.value)} /></label></>}
          </div>{form.dfgVariant === "invisibles_no_duplicates" && <p>Artificial identifiers must be distinct and avoid DFG activity names. Their native boundary transitions are silent; they do not become visible activity labels in PNML.</p>}</>}
          <button className="btn-ghost" disabled={!file} onClick={() => file && void read(file, form)}>Read the model again with these settings</button>
        </details>
      </fieldset>
      {pending && <p role="status">{pending} <button className="btn-ghost" onClick={cancel}>Cancel</button></p>}
      {error && <div className="error-banner" role="alert">{error}</div>}
      {error && !run && drawing && onUseModel && available && <div className="query-actions"><button className="btn-open" disabled={disabled} onClick={() => void useModel()}>Check the open log against the drawing all the same</button></div>}
    </section>
    {run && <section className="panel model-exchange-inspection">
      <div className="panel-head"><h2>{pool ? pool.name : run.source.name}</h2><span className="panel-meta">{readFrom ? `Read from ${readFrom.name}` : `${FORMAT_NAMES[run.result.format]} · ${run.source.name}`}</span></div>
      <p>{run.result.net ? exchangeNetSummary(run.result) : "Directly-follows graph"}</p>
      <div className="query-actions">
        {onUseModel && run.result.pnml && <button className="btn-open" disabled={!available || disabled} onClick={() => void useModel()}>Check the open log against this model</button>}
        {onSimulate && run.result.pnml && <button className="btn-ghost" disabled={disabled} onClick={() => onSimulate(new File([run.result.pnml!], baseName + ".pnml", { type: "application/xml" }))}>Simulate this model</button>}
        {readFrom && file && <button className="btn-ghost" disabled={disabled} title="The drawing as a BPMN file, for Camunda, Signavio, bpmn.io and other modelers" onClick={() => downloadQueryBlob(file, file.name)}>Download as BPMN</button>}
        {conversions.map(format => <button key={format} className="btn-ghost" disabled={disabled} onClick={() => void convert(format)}>Download as {FORMAT_NAMES[format]}</button>)}
      </div>
      {onUseModel && run.result.pnml && !available && <p>Open an event log to check it against this model; the model stays here.</p>}
    </section>}
    {drawing && <BpmnPanel drawing={drawing} figures={null} title={pool?.name ?? (readFrom ?? file)?.name} />}
    {run && layout && (drawing ? <Advanced title="As a Petri net" hint="The same process as Minera reads it to simulate it and check its soundness"><PetriNet layout={layout} heading="Model as a Petri net" title={petri!.net.transitions.length + " transitions" + (petri!.resetArcs ? " · " + petri!.resetArcs + " reset arcs of interrupting events not drawn" : "")} disconnectedDescription="transitions with no incident arcs" /></Advanced>
      : <PetriNet layout={layout} heading="Model as a Petri net" title={petri!.net.transitions.length + " transitions" + (petri!.resetArcs ? " · " + petri!.resetArcs + " reset arcs of interrupting events not drawn" : "")} disconnectedDescription="transitions with no incident arcs" />)}
    {run?.result.net && <SoundnessCheck net={run.result.net} auto={purpose === "soundness"} />}
    {graph && <ModelGraph graph={graph} title={run!.result.net ? "Petri net" : "Directly-follows graph"} selected={selectedNode} onSelect={setSelectedNode} minimumLabel="Minimum displayed occurrence weight" />}
    {run?.result.tree && <><p className="model-graph-note">Tree edges show child positions and containment; they are distinct from Petri arcs and event order.</p><ModelGraph graph={modelExchangeTreeGraph(run.result.tree)} title="Process tree" /></>}
    {run && <section className="panel model-exchange-inspection"><details><summary>Model tables, native data and other downloads</summary>
      {run.result.conversion_error && <div className="error-banner" role="alert">Native conversion: {run.result.conversion_error}. Imported data remains available.</div>}
      <div className="query-actions">
        <button className="btn-ghost" onClick={() => downloadQueryBlob(new Blob([run.raw], { type: "application/json" }), "minera-model-data.json")}>Download native model data</button>
        <button className="btn-ghost" onClick={() => downloadQueryBlob(new Blob([run.report_json], { type: "application/json" }), "minera-model-report.json")}>Download model exchange report</button>
        <button className="btn-ghost" onClick={() => downloadText(run.result.canonical, run.result.format, baseName)}>{run.result.format === "bpmn" ? "Download validated BPMN source" : "Download normalized source model"}</button>
        {run.result.pnml && <button className="btn-ghost" onClick={() => downloadText(run.result.pnml!, "pnml", baseName)}>Download native PNML</button>}
        {file && <button className="btn-ghost" onClick={() => downloadQueryBlob(readFrom ?? file, (readFrom ?? file).name)}>Download original model upload</button>}
      </div>
      {onUseModel && <div className="query-options">
        <label className="filters-field"><span>Log activity field for model check (empty uses current default)</span><input disabled={disabled} value={activity} onChange={event => setActivity(event.target.value)} /></label>
      </div>}
      <div className="query-actions">{Object.entries(run.tables).map(([name, table]) => <button key={name} className={name === selection ? "btn-open" : "btn-ghost"} onClick={() => { setSelection(name); setPage(0); setColumnPage(0); }}>{name} · {table.count} rows</button>)}</div>
      {selected && <><p>Native indices, XML IDs and activity labels are separate fields. Complete exports retain every row and column. Arc rows distinguish occurrences, direction, type and exact weight.</p>
        <button className="btn-ghost" onClick={() => downloadQueryBlob(ocelPreparedCsv(selected), "minera-model-" + selection + ".csv")}>Download complete model CSV</button>
        <div className="query-table-wrap"><table className="activity-table"><thead><tr>{selected.columns.slice(firstColumn, firstColumn + 8).map((name, i) => <th key={i}>{name}</th>)}</tr></thead><tbody>
          {Array.from({ length: Math.max(0, Math.min(25, selected.count - page * 25)) }, (_, i) => <tr key={i}>{selected.rowAt(page * 25 + i).slice(firstColumn, firstColumn + 8).map((value, k) => <td key={k}>{cellText(value)}</td>)}</tr>)}
        </tbody></table></div>
        {!selected.count && <p>No native rows in this category; its CSV schema remains available.</p>}
        {selected.count > 25 && <div className="query-actions"><button className="btn-ghost" disabled={!page} onClick={() => setPage(p => p - 1)}>Previous model rows</button><span>Rows {page * 25 + 1}–{Math.min(selected.count, page * 25 + 25)} / {selected.count}</span><button className="btn-ghost" disabled={(page + 1) * 25 >= selected.count} onClick={() => setPage(p => p + 1)}>Next model rows</button></div>}
        {selected.columns.length > 8 && <div className="query-actions"><button className="btn-ghost" disabled={!columnPage} onClick={() => setColumnPage(p => p - 1)}>Previous model columns</button><span>Columns {firstColumn + 1}–{Math.min(selected.columns.length, firstColumn + 8)} / {selected.columns.length}</span><button className="btn-ghost" disabled={firstColumn + 8 >= selected.columns.length} onClick={() => setColumnPage(p => p + 1)}>Next model columns</button></div>}
      </>}
      <details><summary>Model exchange request and source binding</summary><pre>{JSON.stringify({ source: run.source, query: run.query }, null, 2)}</pre></details>
      <details><summary>Complete native model response</summary><pre>{nativeJson(run.result, 2)}</pre></details>
    </details></section>}
  </>;
}

function downloadText(text: string, suffix: string, base = "minera-exchanged-model") {
  downloadQueryBlob(new Blob([text], { type: suffix === "dfg" ? "text/plain;charset=utf-8" : "application/xml" }), base + "." + suffix);
}
