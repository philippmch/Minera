import { useEffect,useMemo,useRef,useState } from "react";
import { GENERATOR_CONTROLS,GENERATION_PLAYOUT_CONTROLS,defaultGenerationForm,generateTrees,generationReport,generationTables,type TreeGenerationResult } from "../tree-generation";
import { type MineraExport } from "../types";
import { computeTreeLayout } from "../tree-layout";
import { ProcessTree } from "./ProcessTree";
import { DiagnosticTableView } from "./ModelDiagnosticsInspection";
import { diagnosticCsv } from "../model-diagnostics";
import { nativeResponseJson,nativeResponseRequest } from "../native-response";
import { nativeJson } from "../native-json";
import { downloadQueryBlob } from "../log-query";

/** Round RD: what is asked first; how likely choices and loops are stands in a fold. */
const FIRST_FIELDS:readonly string[]=["no_models","min","mode","max","seed","activities"];
export function TreeGenerationWorkspace({onOpenLog,onUseModel,sourceAvailable=false}:{
  onOpenLog:(file:File)=>void;onUseModel?:(file:File)=>Promise<void>;sourceAvailable?:boolean;
}) {
  const [form,setForm]=useState(defaultGenerationForm);const [result,setResult]=useState<TreeGenerationResult|null>(null);
  const [index,setIndex]=useState(0);const [tableId,setTableId]=useState("tree_nodes");const [pending,setPending]=useState(false);
  const [error,setError]=useState<string|null>(null);const controller=useRef<AbortController|null>(null);
  useEffect(()=>()=>{controller.current?.abort();controller.current=null;},[]);
  const execute=async()=>{const current=new AbortController();controller.current=current;setPending(true);setError(null);
    try{const next=await generateTrees(form,current.signal);if(controller.current===current&&!current.signal.aborted){setResult(next);setIndex(0);setTableId("tree_nodes");}}
    catch(cause){if(controller.current===current&&!current.signal.aborted)setError(cause instanceof Error?cause.message:String(cause));}
    finally{if(controller.current===current){controller.current=null;setPending(false);}}
  };
  const selected=result?.models[index];const tables=useMemo(()=>selected?generationTables(selected):[],[selected]);
  const table=tables.find(item=>item.id===tableId)??tables[0];
  const layout=useMemo(()=>selected?computeTreeLayout(selected.tree.root,{activities:selected.tree.activities.map(name=>({name}))} as MineraExport):null,[selected]);
  const download=(raw:string,name:string,type="application/json")=>downloadQueryBlob(new Blob([raw],{type}),name);
  const artifact=(name:"ptml"|"pnml"|"bpmn"|"playout_xes")=>new File([selected?.[name]??""],`generated-model-${index}.${name==="playout_xes"?"xes":name}`,{type:"application/xml"});
  const checkModel=async()=>{if(!onUseModel||!selected?.pnml)return;setError(null);try{await onUseModel(artifact("pnml"));}catch(cause){setError(cause instanceof Error?cause.message:String(cause));}};
  /** The first fields, or all others of this generator. */
  const fields=(first:boolean)=>GENERATOR_CONTROLS.filter(([key,,,variant])=>(variant==="both"||variant===form.variant)&&first===FIRST_FIELDS.includes(key)).sort((left,right)=>Number(left[0]==="seed")-Number(right[0]==="seed")).map(([key,label,value])=><label className="filters-field" key={key}><span>{label}</span><input value={form.generator[key]} placeholder={value||"the defaults"} onChange={event=>setForm({...form,generator:{...form.generator,[key]:event.target.value}})} /></label>);
  return <>
    <section className="panel" aria-label="Generate process trees">
      <div className="panel-head"><h2>Make up a process</h2><span className="panel-meta">No event log needed</span></div>
      <p>Minera makes up random processes of as many steps as you say, with choices, loops and parallel parts, and a log of each if you like. The same seed gives the same process again.</p>
      <fieldset className="query-fields tree-generation-form" disabled={pending}>
        <div className="query-options">
          {fields(true)}
        </div>
        <label className="query-check"><input type="checkbox" checked={form.withLog} onChange={event=>setForm({...form,withLog:event.target.checked})}/> Make a log of each process too</label>
        <details><summary>How the process is put together</summary><div className="query-options">
          <label className="filters-field"><span>Tree generator</span><select value={form.variant} onChange={event=>setForm({...form,variant:event.target.value as typeof form.variant})}><option value="ptandloggenerator">By number of steps (PT-and-log)</option><option value="basic">Simple, by depth (BASIC)</option></select></label>
          <label className="filters-field"><span>Petri net</span><select value={form.conversion} onChange={event=>setForm({...form,conversion:event.target.value as typeof form.conversion})}><option value="standard">Standard</option><option value="transition_bordered">Begins and ends with a transition</option></select></label>
          {fields(false)}
        </div>
        <p>Empty fields keep their defaults. The simple generator makes one process at a time.</p></details>
        {form.withLog&&<details><summary>How the log is made</summary><div className="query-options">
          <label className="filters-field"><span>Cases</span><select value={form.playoutVariant} onChange={event=>setForm({...form,playoutVariant:event.target.value as typeof form.playoutVariant})}><option value="TOPBOTTOM">At random</option><option value="BASIC_PLAYOUT">At random, step by step</option><option value="EXTENSIVE">Every way once</option></select></label>
          {GENERATION_PLAYOUT_CONTROLS.filter(([,,,variant])=>variant==="both"||(variant==="extensive")===(form.playoutVariant==="EXTENSIVE")).map(([key,label,value])=><label className="filters-field" key={key}><span>{label}</span><input value={form.playout[key]} placeholder={value} onChange={event=>setForm({...form,playout:{...form.playout,[key]:event.target.value}})} /></label>)}
        </div>{form.playoutVariant==="EXTENSIVE"&&<label><input type="checkbox" checked={form.returnStrings} onChange={event=>setForm({...form,returnStrings:event.target.checked})}/> Return enumerated activity words</label>}
        <p>All logs together have at most one million events.</p></details>}
        <button className="btn-open" onClick={()=>void execute()}>Make up a process</button>
      </fieldset>
      {pending&&<p role="status">Generating… <button className="btn-ghost" onClick={()=>{controller.current?.abort();controller.current=null;setPending(false);}}>Cancel</button></p>}
      {error&&<p className="error-banner" role="alert">{error}</p>}
      {result&&<div className="query-results">
        <details><summary>Request that was sent</summary><pre>{nativeJson(nativeResponseRequest(result),2)}</pre></details>
        <div className="query-actions"><button className="btn-ghost" onClick={()=>download(nativeResponseJson(result),"minera-generated-trees-native.json")}>Download everything as JSON</button><button className="btn-ghost" onClick={()=>download(generationReport(result),"minera-generated-trees-report.json")}>Download report</button></div>
        {!result.models.length?<p>No process was asked for.</p>:<label className="filters-field"><span>Process shown</span><select value={index} onChange={event=>{setIndex(Number(event.target.value));setTableId("tree_nodes");}}>{result.models.map(model=><option key={model.model_index} value={model.model_index}>Process {Number(model.model_index)+1} · {model.tree.activities.length} steps{model.playout?` · ${model.playout.case_count} cases`:""}</option>)}</select></label>}
      </div>}
    </section>
    {selected&&layout&&<ProcessTree key={result?.generator.variant+":"+index} layout={layout} title={`Process ${index+1}`} />}
    {selected&&table&&<section className="panel" aria-label="Generated model inspection"><div className="panel-head"><h2>Save or open process {index+1}</h2></div>
      <div className="query-actions">
        {(["ptml","pnml","bpmn"] as const).map(name=><button key={name} className="btn-ghost" disabled={!selected[name]} onClick={()=>downloadQueryBlob(artifact(name),artifact(name).name)}>Download as {name.toUpperCase()}</button>)}
        <button className="btn-ghost" onClick={()=>download(nativeJson(selected,2),`generated-model-${index}.json`)}>Download as JSON</button>
        <button className="btn-ghost" onClick={()=>download(diagnosticCsv(table),`generated-model-${index}-${encodeURIComponent(table.id)}.csv`,"text/csv;charset=utf-8")}>Download the table below</button>
        {selected.playout_xes&&<><button className="btn-ghost" onClick={()=>downloadQueryBlob(artifact("playout_xes"),artifact("playout_xes").name)}>Download its log (XES)</button><button className="btn-open" onClick={()=>onOpenLog(artifact("playout_xes"))}>Open its log</button></>}
        {onUseModel&&<button className="btn-ghost" disabled={!sourceAvailable||!selected.pnml||pending} onClick={()=>void checkModel()}>Check the open log against it</button>}
      </div>
      {(["ptml_error","pnml_error","bpmn_error","playout_error"] as const).map(key=>selected[key]&&<p key={key} className="error-inline">{key}: {selected[key]}</p>)}
      {selected.playout&&<p>Its log has {selected.playout.case_count} cases and {selected.playout.event_count} events{selected.playout.truncated?"; there are more ways than were asked for":""}.</p>}
      <label className="filters-field"><span>Table</span><select value={table.id} onChange={event=>setTableId(event.target.value)}>{tables.map(item=><option key={item.id} value={item.id}>{item.title} · {item.rows.length} rows</option>)}</select></label>
      <DiagnosticTableView key={index+":"+table.id} table={table} noun="generation" />
      <details><summary>Everything about it as JSON</summary><pre>{nativeJson(selected,2)}</pre></details>
    </section>}
  </>;
}
