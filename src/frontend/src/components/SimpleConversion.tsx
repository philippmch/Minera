// Round RD: one model into another notation, or a simpler net, from whatever file a modeler saves. The workbench below
// has a call for each pair of notations and wants to be told what the file is.
import { useEffect, useRef, useState } from "react";
import { downloadQueryBlob } from "../log-query";
import { modelConversionArtifactFile, modelConversionGraphs, defaultModelConversionForm, runModelConversionWorkbench, type ModelConversionOperation, type ModelConversionRun } from "../model-conversion-workbench";
import { DRAWING_FILES, drawingAsFile } from "../drawing-file";
import { modelKind, modelNet, type ModelKind } from "../model-to-net";
import { ModelGraph } from "./ModelGraph";

export type ConversionGoal = "tree" | "powl" | "net" | "simpler";
export const CONVERSION_GOALS: Record<ConversionGoal, readonly [name: string, what: string]> = {
  tree: ["Process tree", "Sequences, choices, loops and parallel blocks"],
  powl: ["POWL model", "Like a tree, with steps in partial order"],
  net: ["Petri net", "Places and transitions, as conformance checks use them"],
  simpler: ["Simpler Petri net", "Fewer places and transitions, the same behavior"],
};
const NET_CALLS: Partial<Record<ConversionGoal, ModelConversionOperation>> = { tree: "net_to_tree", powl: "net_to_powl", simpler: "reduce_petri" };
/** What a file of each kind can become here, and by which call. BPMN and DFG files go by the Petri net they stand for. */
export const CONVERSIONS: Record<ModelKind, Partial<Record<ConversionGoal, ModelConversionOperation>>> = {
  pnml: NET_CALLS,
  bpmn: NET_CALLS,
  dfg: NET_CALLS,
  ptml: { powl: "tree_to_powl", simpler: "reduce_petri" },
  powl: { tree: "powl_to_tree", net: "powl_to_net" },
};
const KIND_WORDS: Record<ModelKind, string> = { pnml: "a Petri net (PNML)", bpmn: "a BPMN diagram", dfg: "a directly-follows graph", ptml: "a process tree (PTML)", powl: "a POWL model" };

/** What a simplification did, counted in places and transitions of the two nets. */
export function simplerNetText(run: ModelConversionRun): string | null {
  const reduction = run.value.result?.reduction;
  if (!reduction) return null;
  const { place_count: places, transitions } = reduction.net;
  if (places === undefined || !Array.isArray(transitions)) return null;
  const now = [Number(places), transitions.length], before = [reduction.old_to_new_place.length, reduction.old_to_new_transition.length];
  if (now[0] === before[0] && now[1] === before[1]) return "The net is as simple as it gets: nothing could be left out.";
  return `${now[0]} places and ${now[1]} transitions instead of ${before[0]} and ${before[1]}.`;
}

export function SimpleConversion() {
  const [model, setModel] = useState<{ file: File; kind: ModelKind | null } | null>(null), [goal, setGoal] = useState<ConversionGoal>("tree");
  const [pending, setPending] = useState(false), [error, setError] = useState<string | null>(null), [run, setRun] = useState<ModelConversionRun | null>(null);
  const controller = useRef<AbortController | null>(null), picked = useRef<File | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const reset = () => { controller.current?.abort(); controller.current = null; setPending(false); setRun(null); setError(null); };
  const choose = async (file: File | null) => {
    reset();
    picked.current = file;
    setModel(null);
    if (!file) return;
    let read = file;
    try { read = await drawingAsFile(file); } catch (cause) { if (picked.current === file) setError(cause instanceof Error ? cause.message : String(cause)); return; }
    const kind = await modelKind(read);
    if (picked.current !== file) return;
    setModel({ file: read, kind });
    if (kind) setGoal((before) => CONVERSIONS[kind][before] ? before : Object.keys(CONVERSIONS[kind])[0] as ConversionGoal);
    else setError(`${file.name} is not a model Minera knows. It reads BPMN, PNML, PTML, DFG and POWL files, and drawings from draw.io, Visio, PowerPoint and Mermaid.`);
  };
  const calls = model?.kind ? CONVERSIONS[model.kind] : null, call = calls?.[goal];
  const convert = async () => {
    if (!model || !call) return;
    reset();
    const abort = new AbortController();
    controller.current = abort;
    setPending(true);
    try {
      const file = call.startsWith("net_") || call === "reduce_petri" ? await modelNet(model.file, abort.signal, "convert") : model.file;
      const next = await runModelConversionWorkbench(file, defaultModelConversionForm(call), abort.signal);
      if (next.value.error) throw new Error(String(next.value.error.message));
      if (controller.current === abort) setRun(next);
    } catch (cause) {
      if (controller.current === abort && !abort.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (controller.current === abort) { controller.current = null; setPending(false); }
    }
  };
  const graph = run ? modelConversionGraphs(run.value).filter(({ title }) => title.startsWith("Resulting")).at(-1) : undefined;
  const stem = model?.file.name.replace(/\.[^.]+$/, "") || "model";
  const files = run ? (["result_pnml", "result_ptml", "result_powl"] as const).filter((name) => run.value.exports[name] !== null) : [];
  const simpler = run ? simplerNetText(run) : null;
  return <>
    <section className="panel simple-tool" aria-label="Turn a model into another kind">
      <div className="panel-head"><h2>Turn a model into another kind</h2><span className="panel-meta">No event log needed</span></div>
      <p>Open a BPMN diagram, a PNML net, a PTML tree, a DFG or a POWL file and choose what it should become. To save a model as BPMN, PNML or PTML, use Model files.</p>
      <fieldset className="query-fields" disabled={pending}>
        <div className="query-options">
          <label className="filters-field"><span>Model</span><input type="file" accept={`.pnml,.bpmn,.ptml,.dfg,.powl,.xml,.txt,${DRAWING_FILES}`} aria-label="Model to convert" onChange={(event) => void choose(event.target.files?.[0] ?? null)} /><small>{model ? `${model.file.name}${model.kind ? `, ${KIND_WORDS[model.kind]}` : ""}` : "BPMN, PNML, PTML, DFG, POWL or a drawing (draw.io, Visio, PowerPoint, Mermaid)"}</small></label>
          {calls && <label className="filters-field"><span>Turn it into</span><select aria-label="What the model should become" value={goal} onChange={(event) => { reset(); setGoal(event.target.value as ConversionGoal); }}>
            {(Object.keys(calls) as ConversionGoal[]).map((id) => <option key={id} value={id}>{CONVERSION_GOALS[id][0]}</option>)}
          </select><small>{CONVERSION_GOALS[goal][1]}</small></label>}
        </div>
        {goal === "tree" && model?.kind === "powl" && <p>A tree cannot hold every partial order, so steps may come out in a stricter or looser order than in the POWL model.</p>}
        <button className="btn-open" disabled={!call} onClick={() => void convert()}>{goal === "simpler" ? "Simplify the model" : "Convert the model"}</button>
      </fieldset>
      {pending && <p role="status">Converting… <button className="btn-ghost" onClick={reset}>Cancel</button></p>}
      {error && <div className="error-banner" role="alert">{error}</div>}
      {run && <div className="simple-tool-outcome" role="status">
        <p><strong>{simpler ?? "The model is converted."}</strong></p>
        <div className="query-actions">{files.map((name) => <button key={name} className="btn-ghost" onClick={() => downloadQueryBlob(modelConversionArtifactFile(run, name), `${stem}.${name.split("_")[1]}`)}>Download as {name.split("_")[1].toUpperCase()}</button>)}</div>
      </div>}
    </section>
    {graph && <ModelGraph graph={graph.graph} title={graph.title.replace("Resulting", "The new")} />}
  </>;
}
