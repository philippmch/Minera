import { RawJsonDetails } from "./RawJsonDetails";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { WORKFLOW_VARIANTS, APP_IMF_NOISE, appWorkflowForm, plainDiscoveryError, workflowRunLabel, completeWorkflowDiscovery, completeWorkflowDiscoveryBlob, runWorkflowDiscovery, workflowDownloadName, workflowModelFile, workflowNet, workflowReplayKey, workflowReportBlob, type WorkflowFamily, type WorkflowVariant, type WorkflowForm, type WorkflowRun } from "../workflow-discovery";
import type { MineraExport } from "../types";
import { TOO_MANY_STEPS_HELP } from "../pending-models";
import { CommonStepsOffer } from "./CommonStepsOffer";
import { requestLogQuerySchema, downloadQueryBlob, type LogQuerySchema } from "../log-query";
import { ocelPreparedCsv } from "../ocel-preparation";
import { nativeJson } from "../native-json";
import { cellText } from "../transformation-workspace";
import { computePetriLayout } from "../petri-layout";
import { PetriNet } from "./PetriNet";
import { DependencyGraph } from "./DependencyGraph";
import { modelFlow, throughWords, TreeModel } from "./FlowDiagram";
import { openingPaths, type ModelPaths } from "../model-paths";
import { mainStepsWords, offeredPaths, ofMainSteps, type MainStepsPaths } from "../main-steps";
import { KeepMainSteps } from "./MainStepsOffer";
import { computeTreeLayout } from "../tree-layout";
import { PowlModel } from "./PowlModel";
import { Advanced } from "./ui";
import type { CsvOptions } from "../api";
import { shownLogName } from "../opened-log-file";

/** Whether the selected variant is discovered without a click: once per arming (the variant card, or a re-mined
 * analysis), as soon as the source is known and nothing else is running. */
export function workflowAutoStarts(state:{armed:boolean;schema:boolean;run:boolean;pending:boolean;mining:boolean;available:boolean}):boolean{return state.armed&&state.schema&&!state.run&&!state.pending&&!state.mining&&state.available;}
/** The model of some of a log's paths; `whole`: opened by itself, as the model of every path has this many steps and forks. */
interface OfPaths{run:WorkflowRun;least:number;label:string;steps?:MainStepsPaths;whole?:{steps:number;forks:number}}
const pathsOf=({value}:WorkflowRun)=>value.method==='inductive'&&value.variant==='log'?offeredPaths(value.result):[];
/** Round QK: the paths chosen last, for as long as the page is open: another filter or a look at another view does not undo it. */
let chosenPaths:string|null=null;
/** Round QK: what a discovered model opens on. The model of every path of a log with many of them is a thicket: 27 steps and 33 forks where the main paths have six and two. */
async function openedOn(run:WorkflowRun,signal:AbortSignal):Promise<OfPaths|null>{
 const {result}=run.value,offered=pathsOf(run),flow=offered.length&&result.process_tree?modelFlow(result.process_tree,result):null,forks=flow?Math.round(flow.layout.gates.length/2):0;
 const paths=openingPaths(offered,forks,chosenPaths);
 if(!paths||!flow)return null;
 // The model of every path is there all the same.
 try{return {run:await(await import('../common-paths')).commonPathsRun(run,paths,signal),least:paths.least,label:paths.label,...(ofMainSteps(paths)?{steps:paths}:{}),...(chosenPaths?{}:{whole:{steps:flow.steps,forks}})};}catch{return null;}
}
export function WorkflowDiscovery({ family, variant, data, available, mining, onUseModel, onOpenPlayout, savedView, onVariantChange }: {
 family:WorkflowFamily;variant:WorkflowVariant;data:MineraExport;available:boolean;mining:boolean;
 /** The analysis's own model, shown (labelled as such) only while no run of the selected variant is on screen. */
 savedView?:ReactNode;
 /** The variant dropdown changed (the miner breadcrumb follows it). */
 onVariantChange?:(variant:WorkflowVariant)=>void;
 onUseModel?:(file:File,sourceId:string,activityKey?:string)=>void;onOpenPlayout?:(file:File,activityKey?:string,options?:CsvOptions)=>void;
}) {
 const [form,setForm]=useState(()=>appWorkflowForm(variant));const [runLabel,setRunLabel]=useState('');const [schema,setSchema]=useState<LogQuerySchema|null>(null);const [run,setRun]=useState<WorkflowRun|null>(null);const [pending,setPending]=useState(false);const [error,setError]=useState<string|null>(null);
 const request=useRef<AbortController|null>(null),source=useRef<AbortController|null>(null),sequence=useRef(0);
 // The variant card says "Mine": the selected variant is discovered as soon as the source is known, and again after the
 // analysis is re-mined (filters). A cancelled or failed run leaves the button for the next attempt.
 const autoStart=useRef(true);
 const refresh=async()=>{request.current?.abort();source.current?.abort();setPending(false);setSchema(null);setCommon(null);setRun(null);setError(null);if(!available||mining)return;const controller=new AbortController();source.current=controller;try{const next=await requestLogQuerySchema(controller.signal);if(source.current===controller&&!controller.signal.aborted)setSchema(next);}catch(cause){if(source.current===controller&&!controller.signal.aborted)setError(cause instanceof Error?cause.message:String(cause));}};
 useEffect(()=>{autoStart.current=true;void refresh();return()=>{request.current?.abort();source.current?.abort();};},[available,mining]);
 useEffect(()=>{if(workflowAutoStarts({armed:autoStart.current,schema:schema!==null,run:run!==null,pending,mining,available})){autoStart.current=false;void start(true);}},[schema]);
 const change=<K extends keyof WorkflowForm>(key:K,value:WorkflowForm[K])=>setForm(old=>({...old,[key]:value}));
 const start=async(opens=false)=>{if(!schema||pending||mining)return;const controller=new AbortController();request.current=controller;setPending(true);setError(null);try{const label=workflowRunLabel(family,form);const next=await runWorkflowDiscovery(family,form,schema,controller.signal),first=opens?await openedOn(next,controller.signal):null;if(request.current===controller&&!controller.signal.aborted){sequence.current++;setRunLabel(label);setCommon(first);setRun(next);}}catch(cause){if(request.current===controller&&!controller.signal.aborted)setError(plainDiscoveryError(cause instanceof Error?cause.message:String(cause)));}finally{if(request.current===controller){request.current=null;setPending(false);}}};
 /** Round QI: the model of the log's common paths only, from what the run on screen says of every case. */
 const [common,setCommon]=useState<OfPaths|null>(null);
 const choosePaths=async(paths:ModelPaths)=>{if(!run||pending)return;chosenPaths=paths.label;if(paths.least===1){setCommon(null);return;}const controller=new AbortController();request.current=controller;setPending(true);setError(null);try{const next=await(await import('../common-paths')).commonPathsRun(run,paths,controller.signal);if(request.current===controller&&!controller.signal.aborted)setCommon({run:next,least:paths.least,label:paths.label,...(ofMainSteps(paths)?{steps:paths}:{})});}catch(cause){if(request.current===controller&&!controller.signal.aborted)setError(plainDiscoveryError(cause instanceof Error?cause.message:String(cause)));}finally{if(request.current===controller){request.current=null;setPending(false);}}};
 const offered=useMemo(()=>run?pathsOf(run):[],[run]);
 // Results first; the discovery settings (variant, fields, thresholds) fold below them, open only when no
 // log source can be mined.
 return <>
  {pending&&<p role="status">Working out the model… <button className="btn-ghost" onClick={()=>{request.current?.abort();request.current=null;setPending(false);}}>Cancel</button></p>}{error&&<div className="error-banner" role="alert">{error}</div>}{error?.includes(TOO_MANY_STEPS_HELP)&&<CommonStepsOffer data={data}/>}
  {run&&!pending&&run.value.variant!==form.variant&&<StaleRunNotice family={family} shown={run.value.variant} selected={form.variant} canDiscover={!!schema&&!mining} onDiscover={()=>void start()}/>}
  {run&&<WorkflowInspection dataset={data.dataset} key={sequence.current} run={common?.run??run} label={common?`${runLabel} · ${common.label.toLowerCase()}`:runLabel} paths={offered} least={common?.least??1} whole={common?.whole} steps={common?.steps} onPaths={paths=>void choosePaths(paths)} onUseModel={onUseModel} onOpenPlayout={onOpenPlayout}/>}
  {!run&&!pending&&(savedView!==undefined?savedView&&<SavedNotice family={family} selected={form.variant} canDiscover={available} failed={error!==null}>{savedView}</SavedNotice>:<SavedWorkflow family={family} data={data}/>)}
  <Advanced title="Discovery settings" hint="Variant, attribute fields, thresholds and playout for this miner" className="workflow-discovery-settings" defaultOpen={!available}>
  <section className="panel workflow-discovery" aria-label="Configured workflow discovery"><div className="panel-head"><h2>{{alpha:'Alpha',heuristic:'Heuristic',inductive:'Inductive',powl:'POWL'}[family]} discovery</h2><span className="panel-meta">{shownLogName(data.dataset)}</span></div>
   <p>Pick a variant and its settings, then discover it on the open log. The model above and its downloads come from that run.</p>
   {!available&&<p>Open a CSV or XES source to discover another variant. The saved model below retains its recorded identity.</p>}
   <button className="btn-ghost" disabled={!available||mining||pending} onClick={()=>void refresh()}>Read the log again</button>{schema&&<p>{schema.case_count?.toLocaleString("en-US") ?? "–"} cases, {schema.event_count?.toLocaleString("en-US") ?? "–"} events</p>}
   <fieldset disabled={!schema||mining||pending}><div className="align-settings-grid">
    <label>Variant<select value={form.variant} onChange={event=>{const next=event.target.value as WorkflowVariant;setForm(old=>({...old,variant:next,noise:next==='imf'&&old.noise.trim()===''?APP_IMF_NOISE:old.noise}));onVariantChange?.(next);}}>{WORKFLOW_VARIANTS[family].map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
    <label>Column with the activity<input value={form.activity} placeholder="concept:name" onChange={event=>change('activity',event.target.value)}/></label>
    {family==='alpha'&&<><label>Alpha input row cap<input type="number" min={0} value={form.maximumRows} onChange={event=>change('maximumRows',event.target.value)}/></label><label><input type="checkbox" checked={form.remove} onChange={event=>change('remove',event.target.checked)}/> Remove unconnected Alpha+ transitions</label></>}
    {family==='heuristic'&&<>
     <label>Column with the time<input value={form.timestamp} placeholder="time:timestamp" onChange={event=>change('timestamp',event.target.value)}/></label>
     {([['dependency','Dependency threshold'],['and','AND threshold'],['frequency','Minimum edge frequency'],['minimumActivity','Minimum activity count']]as const).map(([key,label])=><label key={key}>{label}<input type="number" min={0} step="any" value={form[key]} onChange={event=>change(key,event.target.value)}/></label>)}
     <label>Heuristic decoration<select value={form.decoration} onChange={event=>change('decoration',event.target.value as WorkflowForm['decoration'])}><option value="frequency">Frequency</option><option value="performance">Performance</option></select></label>
     <label>Performance aggregation<select value={form.aggregation} onChange={event=>change('aggregation',event.target.value as WorkflowForm['aggregation'])}>{['mean','median','min','max','stdev','sum','raw_values','all'].map(value=><option key={value}>{value}</option>)}</select></label>
     <label>Connect strongest dependencies<select value={form.connect} onChange={event=>change('connect',event.target.value as WorkflowForm['connect'])}><option value="native">Default</option><option value="true">Connect all</option><option value="false">Threshold only</option></select></label>
    </>}
    {(family==='inductive'||family==='powl')&&<>
      <label>Column with the time<input value={form.timestamp} placeholder="time:timestamp" onChange={event=>change('timestamp',event.target.value)}/></label>
      <label>Column with the case<input value={form.caseId} placeholder="case:concept:name" onChange={event=>change('caseId',event.target.value)}/></label>
      {family==='inductive'?<><label>Noise threshold (IMf: leaves out paths rarer than this share)<input value={form.noise} placeholder="0 (keeps every path)" onChange={event=>change('noise',event.target.value)}/></label><label>Discovered tree conversion<select value={form.conversion} onChange={event=>change('conversion',event.target.value as WorkflowForm['conversion'])}><option value="standard">Standard</option><option value="transition_bordered">Transition bordered</option></select></label>{([['disableStrict','Disable strict sequence cut'],['disableFallthroughs','Disable specialized fallthroughs'],['multiprocessing','Parallel fallthrough evaluation'],['sortTime','Sort discovery events by timestamp']]as const).map(([key,label])=><label key={key}><input type="checkbox" checked={form[key]} onChange={event=>change(key,event.target.checked)}/>{label}</label>)}</>:<><label>POWL filtering mode<select value={form.filtering} onChange={event=>change('filtering',event.target.value as WorkflowForm['filtering'])}><option value="decreasing_factor">Decreasing factor</option><option value="dynamic">Dynamic</option></select></label>{([['filteringThreshold','POWL filtering threshold'],['orderRatio','POWL order frequency ratio'],['bruteLimit','POWL brute-force activity cap']]as const).map(([key,label])=><label key={key}>{label}<input value={form[key]} placeholder="default" onChange={event=>change(key,event.target.value)}/></label>)}</>}
    </>}
   </div>
   {family==='heuristic'&&<details><summary>Times, loops and what the arrows show</summary><div className="align-settings-grid">
    <label>Column with the start time<input value={form.start} placeholder="the variant’s default" onChange={event=>change('start',event.target.value)}/></label><label>Discovery lifecycle instance field<input value={form.lifecycle} placeholder="concept:instance" onChange={event=>change('lifecycle',event.target.value)}/></label>
    <label>Pre-cleaning noise threshold<input type="number" min={0} step="any" value={form.noise} onChange={event=>change('noise',event.target.value)}/></label><label>Length-two-loop threshold<input type="number" min={0} step="any" value={form.loop} onChange={event=>change('loop',event.target.value)}/></label>
    <label><input type="checkbox" checked={form.once} onChange={event=>change('once',event.target.checked)}/> Count each path once per case</label><label>Most common paths<input value={form.paths} placeholder="A -> B, B -> D" onChange={event=>change('paths',event.target.value)}/></label>
    <label><input type="checkbox" checked={form.businessHours} onChange={event=>change('businessHours',event.target.checked)}/> Use business hours</label><label>Discovery weekly business-hour slots<input value={form.slots} placeholder="none or 25200-61200,..." onChange={event=>change('slots',event.target.value)}/></label>
    <label>Heuristics++ native decoration selector<input value={form.decorationSelector} onChange={event=>change('decorationSelector',event.target.value)}/></label><label>Heuristics++ native decoration value (JSON)<textarea rows={3} value={form.decorationValue} onChange={event=>change('decorationValue',event.target.value)}/></label>
   </div></details>}
   <details><summary>Playout from this discovered model</summary><p>Makes up a log of cases that go the ways of this model. With 0 or no cases none is made.</p><div className="align-settings-grid">{([['playoutTraces','Discovered-model playout traces'],['playoutSteps','Discovered-model firing cap'],['playoutSeed','Discovered-model playout seed']]as const).map(([key,label])=><label key={key}>{label}<input type="number" min={0} value={form[key]} onChange={event=>change(key,event.target.value)}/></label>)}</div></details>
   <button className="btn-open" onClick={()=>void start()}>Discover selected workflow</button></fieldset>
  </section>
  </Advanced>
 </>;
}
/** A run of another variant than the one now selected: says so, and offers to discover the selected one. */
function StaleRunNotice({family,shown,selected,canDiscover,onDiscover}:{family:WorkflowFamily;shown:WorkflowVariant;selected:WorkflowVariant;canDiscover:boolean;onDiscover:()=>void}){const name=(variant:WorkflowVariant)=>WORKFLOW_VARIANTS[family].find(([value])=>value===variant)?.[1]??variant;return <p className="saved-model-notice stale-run-notice" role="status">The results below come from {name(shown)}, not the selected {name(selected)}. <button className="btn-ghost" disabled={!canDiscover} onClick={onDiscover}>Discover {name(selected)}</button></p>;}
/** The analysis model, introduced as what it is: not a run of the variant selected above. */
function SavedNotice({family,selected,canDiscover,failed=false,children}:{family:WorkflowFamily;selected:WorkflowVariant;canDiscover:boolean;failed?:boolean;children:ReactNode}){const label=WORKFLOW_VARIANTS[family].find(([value])=>value===selected)?.[1]??selected;return <><p className="saved-model-notice" role="note">{failed?<>{label} found no model (see above). Below is the model mined with this analysis instead (its Filters &amp; miner settings).</>:<>No {label} run is shown yet. Below is the model mined with this analysis (its Filters &amp; miner settings), not a {label} discovery: {canDiscover?<>press “Discover selected workflow” to mine {label}.</>:<>open a CSV or XES source to mine {label}.</>}</>}</p>{children}</>;}
/** Round QJ: the net below a model already drawn another way says the same once more, and waits to be asked for. */
function AsNet({again,children}:{again:boolean;children:ReactNode}){
 // Drawn once it is opened: a graph takes the room it finds.
 const [open,setOpen]=useState(false);
 return again?<details className="advanced" onToggle={event=>{if(event.currentTarget.open)setOpen(true);}}><summary><span className="advanced-title">The same model as a Petri net</span><span className="advanced-hint">The workflow net that Conformance checks and the PNML file holds</span></summary><div className="advanced-body">{open&&children}</div></details>:<>{children}</>;
}
function SavedWorkflow({family,data}:{family:WorkflowFamily;data:MineraExport}) {
 const net=family==='alpha'?data.petri_net:family==='heuristic'?data.heuristic_petri_net:family==='inductive'?data.inductive_petri_net:data.powl_petri_net;const layout=useMemo(()=>net?computePetriLayout(net,data):null,[net,data]);
 const tree=useMemo(()=>family==='inductive'&&data.process_tree?{layout:computeTreeLayout(data.process_tree,data),flow:modelFlow(data.process_tree,data)}:null,[family,data]);
 return <>{tree&&<TreeModel tree={tree.layout} flow={tree.flow} title="Saved Inductive model · variant not recorded"/>}{family==='powl'&&data.powl&&<PowlModel model={data.powl} data={data} title="Saved POWL model · variant not recorded"/>}{family==='heuristic'&&data.heuristics_net&&<DependencyGraph data={data} title={`Saved heuristic model · ${data.heuristics_net.variant??'variant not recorded'}`}/>}{layout&&<AsNet again={family!=='alpha'&&(!!tree||family==='heuristic'&&!!data.heuristics_net||family==='powl'&&!!data.powl)}><PetriNet layout={layout} heading="Saved workflow model" title={family==='alpha'?'Alpha variant not recorded':family==='heuristic'?data.heuristics_net?.variant??'variant not recorded':'Saved '+family+' · variant not recorded'} disconnectedDescription="transitions with no incident arcs"/></AsNet>}</>;
}
function WorkflowInspection({run,dataset,label,paths,least,whole,steps,onPaths,onUseModel,onOpenPlayout}:{run:WorkflowRun;/** The log's file, which a saved model is named after. */dataset:string;label:string;paths:ModelPaths[];least:number;whole?:OfPaths['whole'];/** Round QN: the main steps the model is of. */steps?:MainStepsPaths;onPaths:(paths:ModelPaths)=>void;onUseModel?:(file:File,sourceId:string,activityKey?:string)=>void;onOpenPlayout?:(file:File,activityKey?:string,options?:CsvOptions)=>void}) {
 const [selected,setSelected]=useState(run.value.method==='alpha'&&run.tables.alpha_places?'alpha_places':'transitions'),[page,setPage]=useState(0),[columnPage,setColumnPage]=useState(0);
 const model=workflowNet(run.value),layout=useMemo(()=>computePetriLayout(model,run.value.result),[model,run.value.result]),current=run.tables[selected]??run.tables.transitions;
 const treeLayout=useMemo(()=>run.value.result.process_tree?computeTreeLayout(run.value.result.process_tree,run.value.result):null,[run.value.result]);
 const flow=useMemo(()=>run.value.result.process_tree?modelFlow(run.value.result.process_tree,run.value.result):null,[run.value.result]),through=flow&&(steps?mainStepsWords(steps,flow):throughWords(flow));
 const download=(raw:string,name:string,type='application/json')=>downloadQueryBlob(new Blob([raw],{type}),name),playout=()=>new File([run.value.playout_xes!],`minera-${run.value.method}-${run.value.variant}-playout.xes`,{type:'application/xml'});
 const columns=current.columns.slice(columnPage*8,(columnPage+1)*8);
 // Files that hold the cases come from the complete response, fetched when asked for (round LE).
 const [fetching,setFetching]=useState<string|null>(null),[fetchError,setFetchError]=useState<string|null>(null),fetchRequest=useRef<AbortController|null>(null);
 useEffect(()=>()=>fetchRequest.current?.abort(),[]);
 const withComplete=(label:string,work:(signal:AbortSignal)=>Promise<void>)=>async()=>{if(fetching)return;const controller=new AbortController();fetchRequest.current=controller;setFetching(label);setFetchError(null);try{await work(controller.signal);}catch(cause){if(!controller.signal.aborted)setFetchError(cause instanceof Error?cause.message:String(cause));}finally{if(fetchRequest.current===controller){fetchRequest.current=null;setFetching(null);}}};
 const sourceXes=async(signal:AbortSignal)=>{const complete=await completeWorkflowDiscovery(run,signal);if(!complete.source_xes)throw new Error('This discovery result has no adapted source.');return {xes:complete.source_xes,options:complete.source_xes_options};};
 const hasSource=!!run.value.source_xes||(!!run.casesLeftOut&&!!run.value.discovery_source);
 return <>
  {/* What to do with the model comes first: the graphs below can be several screens tall (round LM-B). */}
  <div className="query-actions workflow-primary-actions">
   {/* Every case has steps that a model of the main steps has not: the log is held against it once it has these steps only. */}
   {steps?<KeepMainSteps of={steps}/>:onUseModel&&<button className="button" disabled={!run.value.pnml} onClick={()=>onUseModel(workflowModelFile(run,'pnml'),run.value.source_id,workflowReplayKey(run))}>Check conformance with this model</button>}
   {(['pnml','bpmn','ptml']as const).filter(format=>format!=='ptml'||!!run.value.ptml).map(format=><button key={format} className="btn-ghost" disabled={!run.value[format]} onClick={()=>downloadQueryBlob(workflowModelFile(run,format),workflowDownloadName(run,format,dataset))}>Download {format.toUpperCase()}</button>)}
  </div>
  {(through||paths.length>0)&&<div className="model-through">
   {paths.length>0&&<div className="map-mode" role="group" aria-label="Paths in the model">{paths.map(own=>{const on=own.least===least;return <button key={own.label} className={on?'mode-btn active':'mode-btn'} aria-pressed={on} title={own.title} onClick={()=>{if(!on)onPaths(own);}}>{own.label}</button>;})}</div>}
   {through&&<p>{through}{whole&&` The model of every path has ${whole.steps} steps and ${whole.forks} forks.`}</p>}
  </div>}
  {run.value.method==='heuristic'&&<DependencyGraph data={run.value.result} title={label}/>}
  {treeLayout&&<TreeModel tree={treeLayout} flow={flow} title={label}/>}
  {run.value.result.powl&&<PowlModel model={run.value.result.powl} data={run.value.result} title={label}/>}
  <AsNet again={run.value.method==='heuristic'||!!treeLayout||!!run.value.result.powl}><PetriNet layout={layout} heading="Discovered workflow" title={`${label} · as a workflow net`} disconnectedDescription="transitions with no incident arcs"/></AsNet>
  <Advanced className="workflow-inspection-section" title="Discovery tables and files" hint="Every table, export and the raw response of this discovery run">
  <section className="panel workflow-inspection" aria-label="Complete workflow discovery inspection"><div className="panel-head"><h3>Complete discovery results</h3><span className="panel-meta">{run.value.method} · {run.value.variant} · source {run.value.source_id}</span></div>
   <p>The model, marking/heuristic tables and export files come from this exact native discovery. Existing cached analysis models remain unchanged. Alpha+ retains live and detached markings in its full discovery JSON.</p>
   {run.value.discovery_source&&<p>Original source: {run.value.source.case_count} cases · {run.value.source.event_count} events. Adapted discovery source: {run.value.discovery_source.case_count} cases · {run.value.discovery_source.event_count} events. Checking the current source uses its existing case/order projection; open the adapted source to use the discovery grouping and ordering.</p>}
   {run.casesLeftOut&&<p className="conf-inline-note">The model and tables below were discovered without sending the cases to the browser. The JSON, report and source files that hold every case are prepared when you download them, which repeats the discovery.</p>}
   {fetching&&<p role="status">Preparing {fetching} with every case… <button className="btn-ghost" onClick={()=>fetchRequest.current?.abort()}>Cancel</button></p>}{fetchError&&<div className="error-banner" role="alert">{fetchError}</div>}
   <div className="query-actions"><button className="btn-ghost" disabled={!!fetching} onClick={withComplete('the complete discovery JSON',async signal=>downloadQueryBlob(await completeWorkflowDiscoveryBlob(run,signal),'minera-workflow-discovery.json'))}>Download complete discovery JSON</button><button className="btn-ghost" disabled={!!fetching} onClick={withComplete('the workflow discovery report',async signal=>downloadQueryBlob(await workflowReportBlob(run,signal),'minera-workflow-discovery-report.json'))}>Download workflow discovery report</button><button className="btn-ghost" disabled={!!fetching} onClick={withComplete('the discovered analysis JSON',async signal=>download(nativeJson((await completeWorkflowDiscovery(run,signal)).result),'minera-discovered-analysis.json'))}>Download discovered analysis JSON</button>
    {(['pnml','bpmn','ptml']as const).map(format=><button key={format} className="btn-ghost" disabled={!run.value[format]} onClick={()=>downloadQueryBlob(workflowModelFile(run,format),workflowDownloadName(run,format,dataset))}>Download discovered {format.toUpperCase()}</button>)}
    {onUseModel&&!steps&&<button className="btn-ghost" disabled={!run.value.pnml} onClick={()=>onUseModel(workflowModelFile(run,'pnml'),run.value.source_id,workflowReplayKey(run))}>Check this discovered workflow</button>}
    {hasSource&&<><button className="btn-ghost" disabled={!!fetching} onClick={withComplete('the adapted discovery source',async signal=>{const {xes}=await sourceXes(signal);download(xes,'minera-adapted-discovery-source.xes','application/xml');})}>Download adapted discovery source XES</button>{onOpenPlayout&&<button className="btn-ghost" disabled={!!fetching} onClick={withComplete('the adapted discovery source',async signal=>{
      const {xes,options}=await sourceXes(signal);const file=new File([xes],'minera-adapted-discovery-source.xes',{type:'application/xml'});
      onOpenPlayout(file,options?.xesActivityAttribute,options);
    })}>Open adapted discovery source</button>}</>}
    <button className="btn-ghost" disabled={!run.value.playout_xes} onClick={()=>downloadQueryBlob(playout(),playout().name)}>Download discovered-model playout</button>{onOpenPlayout&&<button className="btn-ghost" disabled={!run.value.playout_xes} onClick={()=>onOpenPlayout(playout())}>Mine discovered-model playout</button>}
   </div>
   {(['pnml_error','bpmn_error','ptml_error','playout_error']as const).map(key=>run.value[key]?<p role="status" key={key}>{key.replaceAll('_',' ')}: {run.value[key]}</p>:null)}
   <label>Discovery result table<select value={selected} onChange={event=>{setSelected(event.target.value);setPage(0);setColumnPage(0);}}>{Object.entries(run.tables).map(([id,table])=><option key={id} value={id}>{id.replaceAll('_',' ')} · {table.count} rows</option>)}</select></label><p>{current.count} rows · {current.columns.length} columns. CSV downloads retain every row and column, including nested native structures.</p>
   <button className="btn-ghost" onClick={()=>downloadQueryBlob(ocelPreparedCsv(current),`minera-discovery-${selected}.csv`)}>Download complete discovery table CSV</button>
   <div className="query-table-wrap"><table className="activity-table"><thead><tr>{columns.map(column=><th scope="col" key={column}>{column}</th>)}</tr></thead><tbody>{Array.from({length:Math.min(25,Math.max(0,current.count-page*25))},(_,i)=>{const row=current.rowAt(page*25+i);return <tr key={page*25+i}>{columns.map((column,j)=><td key={column}>{cellText(row[columnPage*8+j])}</td>)}</tr>;})}</tbody></table>{!current.count&&<p>No native rows in this table.</p>}</div>
   <div className="query-actions"><button className="btn-ghost" disabled={!page} onClick={()=>setPage(value=>value-1)}>Previous discovery rows</button><span>Page {page+1} of {Math.max(1,Math.ceil(current.count/25))}</span><button className="btn-ghost" disabled={(page+1)*25>=current.count} onClick={()=>setPage(value=>value+1)}>Next discovery rows</button>{current.columns.length>8&&<><button className="btn-ghost" disabled={!columnPage} onClick={()=>setColumnPage(value=>value-1)}>Previous discovery columns</button><span>Columns {columnPage*8+1}–{Math.min((columnPage+1)*8,current.columns.length)} of {current.columns.length}</span><button className="btn-ghost" disabled={(columnPage+1)*8>=current.columns.length} onClick={()=>setColumnPage(value=>value+1)}>Next discovery columns</button></>}</div>
   <RawJsonDetails summary={run.casesLeftOut?"Native discovery response (cases left out)":"Complete native discovery response"} text={run.raw}/>
  </section>
  </Advanced>
 </>;
}
