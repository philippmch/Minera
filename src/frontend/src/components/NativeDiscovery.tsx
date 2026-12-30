import {OriginalDiscoveryWorkspace} from "./OriginalDiscoveryWorkspace";
import {LiteralControlsPanel} from "./LiteralControlsPanel";
import { useEffect, useMemo, useRef, useState } from "react";
import { type MineraExport } from "../types";
import { requestLogQuerySchema,downloadQueryBlob,type LogQuerySchema } from "../log-query";
import { DEFAULT_ILP_FORM,DEFAULT_GENETIC_FORM,ilpOptions,geneticOptions,GENETIC_MAX_ACTIVITIES,requestDiscoveryModel,discoveryLayout,discoveryPnml,matrixGroups,type DiscoveryFamily,type DiscoveryModel } from "../discovery-model";
import { PetriNet } from "./PetriNet";
import { Advanced } from "./ui";
import { shownLogName } from "../opened-log-file";

export function NativeDiscovery({family,data,available,mining,onUseModel}:{family:DiscoveryFamily;data:MineraExport;available:boolean;mining:boolean;onUseModel?:(file:File,sourceId:string,activityKey?:string)=>void}) {
  const [ilp,setIlp]=useState({...DEFAULT_ILP_FORM});const [genetic,setGenetic]=useState({...DEFAULT_GENETIC_FORM});const [schema,setSchema]=useState<LogQuerySchema|null>(null);const [model,setModel]=useState<DiscoveryModel|null>(null);const [pending,setPending]=useState(false);const [error,setError]=useState<string|null>(null);const [matrixPage,setMatrixPage]=useState(0);
  const request=useRef<AbortController|null>(null);const source=useRef<AbortController|null>(null);const name=family==="ilp"?"ILP Miner":"Genetic Miner";
  const cancel=()=>{request.current?.abort();request.current=null;setPending(false);};
  const refresh=async()=>{cancel();source.current?.abort();setModel(null);setSchema(null);setError(null);if(!available||mining)return;const controller=new AbortController();source.current=controller;try{const next=await requestLogQuerySchema(controller.signal);if(source.current===controller&&!controller.signal.aborted)setSchema(next);}catch(cause){if(source.current===controller&&!controller.signal.aborted)setError(cause instanceof Error?cause.message:String(cause));}};
  useEffect(()=>{void refresh();return()=>{request.current?.abort();source.current?.abort();};},[available,family]);
  useEffect(()=>{if(mining){cancel();source.current?.abort();setModel(null);setSchema(null);}},[mining]);
  const disabled=!available||mining||pending||!schema;
  const run=async()=>{if(disabled||!schema)return;const controller=new AbortController();request.current=controller;setPending(true);setError(null);try{const options=family==="ilp"?ilpOptions(ilp):geneticOptions(genetic);const next=await requestDiscoveryModel(family,schema.source_id,options,controller.signal);if(request.current===controller&&!controller.signal.aborted){setModel(next);setMatrixPage(0);}}catch(cause){if(request.current===controller&&!controller.signal.aborted)setError(cause instanceof Error?cause.message:String(cause));}finally{if(request.current===controller){request.current=null;setPending(false);}}};
  // The ILP Miner runs on its own once the source is known, as the other miners' cards do ("Mine →"); its region
  // LPs take under a second on receipt and Sepsis since round LM-B. The Genetic Miner waits for its button: its
  // defaults take half a minute or more.
  const autoRun=useRef(family==="ilp");
  useEffect(()=>{if(autoRun.current&&schema&&!model&&!pending&&!mining&&available){autoRun.current=false;void run();}},[schema]);
  const layout=useMemo(()=>model?.pnml?discoveryLayout(model):null,[model]);
  const matrix=model?.result.family==="GENETIC"?model.result.matrix:null;
  const i=(key:keyof typeof ilp,value:string)=>setIlp(form=>({...form,[key]:value}));const g=(key:keyof typeof genetic,value:string)=>setGenetic(form=>({...form,[key]:value}));
  const settings=<>
      <div className="query-setup"><button className="btn-ghost" disabled={!available||mining||pending} onClick={()=>void refresh()}>Read the log again</button>{schema&&<p>Source: {schema.case_count} cases · {schema.event_count} events</p>}</div>
      <fieldset className="query-fields" disabled={disabled}><div className="query-options">
        <label className="filters-field"><span>Activity field (empty uses imported activity)</span><input value={family==="ilp"?ilp.activity:genetic.activity} onChange={e=>family==="ilp"?i("activity",e.target.value):g("activity",e.target.value)} /></label>
        {family==="ilp"?<>
          <label className="filters-field"><span>Artificial start activity</span><input value={ilp.start} onChange={e=>i("start",e.target.value)} /></label><label className="filters-field"><span>Artificial end activity</span><input value={ilp.end} onChange={e=>i("end",e.target.value)} /></label>
          <label className="filters-field"><span>Alpha</span><input type="number" min="0" max="1" step="any" value={ilp.alpha} onChange={e=>i("alpha",e.target.value)} /></label><label className="filters-field"><span>Noise threshold</span><input type="number" min="0" max="1" step="any" value={ilp.noise} onChange={e=>i("noise",e.target.value)} /></label><label className="filters-field"><span>Maximum ILP nodes</span><input type="number" min="1" max="1000000" value={ilp.nodes} onChange={e=>i("nodes",e.target.value)} /></label>
        </>:<>
          <label className="filters-field"><span>Timestamp field (empty uses imported timestamps)</span><input value={genetic.timestamp} onChange={e=>g("timestamp",e.target.value)} /></label><label className="filters-field"><span>Case ID field (empty uses imported cases)</span><input value={genetic.caseId} onChange={e=>g("caseId",e.target.value)} /></label>
          {([['seed','Seed',0,Number.MAX_SAFE_INTEGER],['population','Population size',2,10000],['generations','Generations',0,10000],['tournament','Tournament sample',1,10000],['activities','Maximum activities (blank: server default 64)',1,GENETIC_MAX_ACTIVITIES],['states','Maximum candidate states',1,1000000]] as const).map(([key,label,min,max])=><label className="filters-field" key={key}><span>{label}</span><input type="number" min={min} max={max} value={genetic[key]} onChange={e=>g(key,e.target.value)} /></label>)}
          {([['elitism','Elitism rate'],['crossover','Crossover rate'],['mutation','Mutation rate']] as const).map(([key,label])=><label className="filters-field" key={key}><span>{label}</span><input type="number" min="0" max="1" step="any" value={genetic[key]} onChange={e=>g(key,e.target.value)} /></label>)}
        </>}
      </div>{family==="ilp"&&<label className="query-text"><span>Optional causal relations (A=&gt;B, B=&gt;C)</span><textarea rows={2} value={ilp.causal} onChange={e=>i("causal",e.target.value)} /></label>}<button className="btn-open" onClick={()=>void run()}>{family==="ilp"&&model?"Mine again":`Mine ${name}`}</button></fieldset>
  </>;
  return <>
    <section className="panel native-discovery"><div className="panel-head"><h2>{name} · Classic discovery</h2><span className="panel-meta">{shownLogName(data.dataset)}</span></div>
      <p className="query-intro">{family==="ilp"?"A Petri net whose places come from a linear program per pair of steps that follow each other. Most cases run in it without deviation; Check this model shows which do not. Settings fold below the model.":"Evolve a causal matrix and inspect its converted workflow net. The defaults are pm4py's (population 500, 100 generations): a run can take half a minute or more on a log the size of the sample log, so lower them for a quicker result. Adjust parameters, then mine the active source."}</p>
      {!available&&<p className="model-empty">Open a CSV or XES log to run this miner. Saved analysis JSON does not provide an active discovery source.</p>}
      {family!=="ilp"&&settings}
      {pending&&<p className="query-intro" role="status">Working out the model ({name})… <button className="btn-ghost" onClick={cancel}>Cancel</button></p>}{error&&<div className="error-banner" role="alert">{error}</div>}
      {model&&<div className="query-results">{model.result.diagnostics.exhausted&&<p role="status">The miner reached a search bound. Diagnostics describe the returned result.</p>}{!model.pnml&&<p role="status">Discovery did not produce a model. Adjust the settings and inspect the diagnostics.</p>}<details><summary>Discovery diagnostics</summary><p>{model.result.diagnostics.message}</p><pre>{JSON.stringify(model.result.diagnostics,null,2)}</pre></details><button className="btn-ghost" onClick={()=>downloadQueryBlob(new Blob([model.report_json],{type:"application/json"}),`minera-${family}-discovery.json`)}>Download discovery report</button></div>}
    </section>
    {model&&layout&&<>
      <PetriNet layout={layout} heading={`${name} workflow net`} title={data.dataset} disconnectedDescription="transitions with no incident arcs" actions={<><button className="btn-ghost" onClick={()=>downloadQueryBlob(discoveryPnml(model),discoveryPnml(model).name)}>Download discovered PNML</button>{onUseModel&&<button className="btn-ghost" disabled={mining||pending} onClick={()=>onUseModel(discoveryPnml(model),model.source_id,model.activity_key)}>Check this model</button>}</>} />
      <section className="panel discovery-inspection"><div className="panel-head"><h2>Workflow markings</h2><span className="panel-meta">{model.result.net.place_count} places · {model.result.net.transitions.length} transitions</span></div><div className="query-table-wrap"><table className="activity-table"><thead><tr><th>Place</th><th>Initial tokens</th><th>Final tokens</th></tr></thead><tbody>{model.result.markings.initial.map((tokens,index)=>tokens||model.result.markings.final[index]?<tr key={index}><td>p{index}</td><td>{tokens}</td><td>{model.result.markings.final[index]}</td></tr>:null)}</tbody></table></div>
        {matrix&&<><h3>Causal matrix</h3><p>Members within a group are alternatives (OR). Separate groups require independent tokens (AND).</p><div className="query-table-wrap"><table className="activity-table"><thead><tr><th>Activity</th><th>Input groups</th><th>Output groups</th></tr></thead><tbody>{matrix.activities.slice(matrixPage*25,matrixPage*25+25).map((activity,index)=>{const id=matrixPage*25+index;return <tr key={id}><td>{activity}</td><td>{matrixGroups(matrix.input_map[id],matrix.activities)}</td><td>{matrixGroups(matrix.output_map[id],matrix.activities)}</td></tr>;})}</tbody></table></div>{matrix.activities.length>25&&<div className="query-actions"><button className="btn-ghost" disabled={matrixPage===0} onClick={()=>setMatrixPage(p=>p-1)}>Previous matrix rows</button><span>{matrixPage+1} / {Math.ceil(matrix.activities.length/25)}</span><button className="btn-ghost" disabled={(matrixPage+1)*25>=matrix.activities.length} onClick={()=>setMatrixPage(p=>p+1)}>Next matrix rows</button></div>}</>}
        <details><summary>Native model data</summary><pre>{JSON.stringify(model.result,null,2)}</pre></details>
      </section>
    </>}
    {family==="ilp"&&<Advanced className="native-discovery-settings" title="Discovery settings" hint="Activity field, noise threshold, start and end names, search limit" defaultOpen={!model}><section className="panel native-discovery">{settings}</section></Advanced>}
    {family==="ilp"&&<LiteralControlsPanel group="ilp" sourceId={schema?.source_id} available={available} mining={mining}/>}
    <OriginalDiscoveryWorkspace key={family} initialOperation={family==="ilp"?"mine_ilp":"mine_genetic"}/>
  </>;
}
