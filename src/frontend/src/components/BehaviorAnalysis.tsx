import { RawJsonDetails } from "./RawJsonDetails";
import { runCompleteResult, runJsonBlob, runReportBlob } from "../complete-response";
import { CompleteDownloadsStatus, useCompleteDownloads } from "./CompleteDownloads";
import { useEffect,useRef,useState } from "react";
import type { MineraExport } from "../types";
import { BEHAVIOR_ADAPTERS,BEHAVIOR_VARIANTS,defaultBehaviorForm,runBehaviorAnalysis,type BehaviorFamily,type BehaviorForm,type BehaviorRun,type NativeSwitch } from "../behavior-analysis";
import { requestLogQuerySchema,downloadQueryBlob,type LogQuerySchema } from "../log-query";
import { nativeJson } from "../native-json";
import { diagnosticCsv, diagnosticRowCount } from "../model-diagnostics";
import { DiagnosticTableView } from "./ModelDiagnosticsInspection";
import { CorrelationMining } from "./CorrelationMining";
import { TemporalOverview } from "./TemporalOverview";
import type { UnusualLog } from "./UnusualTimes";
import { Advanced } from "./ui";
import { shownLogName } from "../opened-log-file";
const names={temporal_profile:'Temporal profile discovery',temporal_conformance:'Temporal profile conformance',minimum_self_distance:'Minimum self-distance and witnesses',correlation:'Correlation relationships'};

export function BehaviorAnalysis({data,available,mining,log}:{data:MineraExport;available:boolean;mining:boolean;/** Round QK: what can be done with the cases found. */log?:Omit<UnusualLog,"data">}) {
  const [family,setFamily]=useState<BehaviorFamily>('temporal_profile'),[form,setForm]=useState(()=>defaultBehaviorForm('temporal_profile'));
  const [source,setSource]=useState<LogQuerySchema|null>(null),[run,setRun]=useState<BehaviorRun|null>(null),[pending,setPending]=useState(false),[error,setError]=useState<string|null>(null);
  const request=useRef<AbortController|null>(null),schemaRequest=useRef<AbortController|null>(null),sequence=useRef(0);
  const cancel=()=>{request.current?.abort();request.current=null;setPending(false);};
  const refresh=async()=>{cancel();schemaRequest.current?.abort();setSource(null);setRun(null);setError(null);if(!available||mining)return;const c=new AbortController();schemaRequest.current=c;try{const next=await requestLogQuerySchema(c.signal);if(schemaRequest.current===c&&!c.signal.aborted)setSource(next);}catch(cause){if(schemaRequest.current===c&&!c.signal.aborted)setError(cause instanceof Error?cause.message:String(cause));}};
  useEffect(()=>{void refresh();return()=>{request.current?.abort();schemaRequest.current?.abort();};},[available,mining]);
  const change=<K extends keyof BehaviorForm>(key:K,value:BehaviorForm[K])=>setForm(old=>({...old,[key]:value}));
  const analyze=async()=>{if(!source||pending||mining)return;const c=new AbortController();request.current=c;setPending(true);setError(null);try{const next=await runBehaviorAnalysis(family,form,source,c.signal);if(request.current===c&&!c.signal.aborted){sequence.current++;setRun(next);}}catch(cause){if(request.current===c&&!c.signal.aborted)setError(cause instanceof Error?cause.message:String(cause));}finally{if(request.current===c){request.current=null;setPending(false);}}};
  const temporal=family.startsWith('temporal'),fields:Array<[keyof BehaviorForm,string,string]>=temporal?[['activity','Column with the activity','concept:name'],['caseId','Column with the case','case:concept:name'],['completion','Time a step is left at','the log’s time'],['start','Time the next step starts at','the log’s time'],...(family==='temporal_conformance'?[['zeta','Standard deviations a time may be off','1; inf and -inf also work']as [keyof BehaviorForm,string,string]]:[])]:family==='minimum_self_distance'?[['activity','Column with the activity','concept:name'],['caseId','Column with the case','case:concept:name']]:[['activity','Column with the activity','concept:name'],['caseId','Column with the case','case:concept:name'],['completion','Column with the time','time:timestamp'],['start','Column with the start time','empty: the time above'],['sample','Events to look at, at most','100000']];
  const switches:Array<[keyof BehaviorForm,string]>=temporal?[['business','Count business hours only'],['strict','Stop where a column is missing']]:family==='correlation'?[['exact','Match times exactly']]:[];
  const useProfile=()=>{if(!run||!run.value.profile||pending)return;setFamily('temporal_conformance');setForm({...run.form,variant:run.value.adapter,profile:nativeJson(run.value.profile,2)});setError(null);};
  return <main className="layout-log">
    <TemporalOverview available={available} mining={mining} dataset={data.dataset} log={log&&{...log,data}}/>
    <Advanced title="More behavior analysis" hint="How soon a step comes again, steps that go together, and the average times with all settings">
    <section className="panel" aria-label="Configured behavior analysis"><div className="panel-head"><h2>More behavior analysis</h2><span className="panel-meta">{shownLogName(data.dataset)}</span></div><p>Works out average times between steps, how many steps lie between two times of the same one, or which steps go together without a case column; or checks the log against times you enter.</p>
      <button className="btn-ghost" disabled={!available||mining||pending} onClick={()=>void refresh()}>Read the log again</button>{source&&<p>{source.case_count?.toLocaleString("en-US") ?? "–"} cases, {source.event_count?.toLocaleString("en-US") ?? "–"} events</p>}{!available&&<p>Open a CSV or XES log to use this.</p>}
      <fieldset disabled={!source||mining||pending}><div className="align-settings-grid"><label>What to work out<select value={family} onChange={event=>{const value=event.target.value as BehaviorFamily;setFamily(value);setForm(defaultBehaviorForm(value));}}>{Object.entries(names).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label><label>Method<select value={form.variant} onChange={event=>change('variant',event.target.value)}>{BEHAVIOR_VARIANTS[family].map(value=><option key={value}>{value}</option>)}</select></label>
        {family==='correlation'&&<label>Read the log as<select value={form.adapter} onChange={event=>change('adapter',event.target.value)}>{BEHAVIOR_ADAPTERS.map(value=><option key={value}>{value}</option>)}</select></label>}
        {fields.map(([key,label,placeholder])=><label key={key}>{label}<input value={String(form[key])} placeholder={placeholder} onChange={event=>change(key,event.target.value)}/></label>)}
        {switches.map(([key,label])=><label key={key}>{label}<select value={String(form[key])} onChange={event=>change(key,event.target.value as NativeSwitch)}><option value="native">Default</option><option value="true">Enabled</option><option value="false">Disabled</option></select></label>)}
        {temporal&&<><label><input type="checkbox" checked={form.overrideSlots} onChange={event=>change('overrideSlots',event.target.checked)}/> Set my own business hours</label><label>Business hours, in seconds since Monday 00:00<input disabled={!form.overrideSlots} value={form.slots} placeholder="25200:61200,111600:147600" onChange={event=>change('slots',event.target.value)}/></label></>}
        {family==='correlation'&&<label><input type="checkbox" checked={form.overrideStart} onChange={event=>change('overrideStart',event.target.checked)}/> Use the start time column</label>}
      </div>{family==='temporal_conformance'&&<label className="query-text">Times to check against (JSON)<textarea rows={6} value={form.profile} onChange={event=>change('profile',event.target.value)}/></label>}
      <p>Leave a field empty for its default. With “Set my own business hours” ticked and nothing entered no time counts as worked. Times to check against are written as [from, to, average, standard deviation] in seconds.</p><button className="btn-open" onClick={()=>void analyze()}>Work it out</button></fieldset>
      {pending&&<p role="status">Analyzing behavior… <button className="btn-ghost" onClick={cancel}>Cancel behavior analysis</button></p>}{error&&<div className="error-banner" role="alert">{error}</div>}
    </section>
    {run?<BehaviorInspection key={sequence.current} run={run} pending={pending} onUseProfile={useProfile}/>:<p>The result comes here, with its tables and files.</p>}
    </Advanced>
  </main>;
}
function BehaviorInspection({run,pending,onUseProfile}:{run:BehaviorRun;pending:boolean;onUseProfile:()=>void}) {
  const value=run.value,[selected,setSelected]=useState(value.conformance?'temporal_deviations':value.method==='correlation'?'/result/correlation_mining/variants':'relations');const table=run.tables.find(t=>t.id===selected)??run.tables[0];
  const download=(raw:string,name:string,type='application/json')=>downloadQueryBlob(new Blob([raw],{type}),name);const complete=useCompleteDownloads();
  return <>
    {value.method==='correlation'&&<CorrelationMining data={value.result}/>}
    <section className="panel" aria-label="Complete behavior analysis inspection"><div className="panel-head"><h2>Complete behavior results</h2><span className="panel-meta">{value.method} · {value.variant} · {value.adapter} · source {value.source_id}</span></div><p>Input: {value.input_origin}. Every native moment, witness, matrix, relationship and case result remains available beyond previews and table paging.{value.conformance&&` Native conformance returned ${value.conformance.trace_count} case buckets and ${value.conformance.deviation_count} deviations.`}</p>
      <CompleteDownloadsStatus casesLeftOut={!!run.complete} state={complete}/><div className="query-actions"><button className="btn-ghost" disabled={!!complete.fetching} onClick={complete.start('the complete behavior JSON',async signal=>downloadQueryBlob(await runJsonBlob(run,signal),'minera-behavior-analysis.json'))}>Download complete behavior JSON</button><button className="btn-ghost" disabled={!!complete.fetching} onClick={complete.start('the behavior analysis report',async signal=>downloadQueryBlob(await runReportBlob(run,signal),'minera-behavior-analysis-report.json'))}>Download behavior analysis report</button><button className="btn-ghost" disabled={!!complete.fetching} onClick={complete.start('the behavior analysis JSON',async signal=>download(nativeJson(await runCompleteResult(run,signal)),'minera-discovered-behavior-analysis.json'))}>Download behavior analysis JSON</button>{value.profile&&<button className="btn-ghost" onClick={()=>download(nativeJson(value.profile),'minera-temporal-profile.json')}>Download native temporal profile JSON</button>}{value.conformance&&<button className="btn-ghost" onClick={()=>download(nativeJson(value.conformance),'minera-temporal-conformance.json')}>Download native temporal conformance JSON</button>}{value.method==='temporal_profile'&&<button className="btn-ghost" disabled={pending} onClick={onUseProfile}>Use this profile for temporal conformance</button>}</div>
      <label>Behavior result table<select value={table.id} onChange={event=>setSelected(event.target.value)}>{run.tables.map(t=><option key={t.id} value={t.id}>{t.title} · {diagnosticRowCount(t)} rows</option>)}</select></label><button className="btn-ghost" onClick={()=>download(diagnosticCsv(table),'minera-behavior-'+encodeURIComponent(table.id)+'.csv','text/csv;charset=utf-8')}>Download complete behavior table CSV</button><DiagnosticTableView key={table.id} table={table} noun="behavior"/>
      <RawJsonDetails summary={run.complete?"Native behavior response (cases left out)":"Complete native behavior response"} text={run.raw}/>
    </section>
  </>;
}
