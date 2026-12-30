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
  const temporal=family.startsWith('temporal'),fields:Array<[keyof BehaviorForm,string,string]>=temporal?[['activity','Temporal activity field','concept:name'],['caseId','Temporal case-id field','case:concept:name'],['completion','Temporal source-completion field','native timestamp'],['start','Temporal target-start field','native timestamp'],...(family==='temporal_conformance'?[['zeta','Temporal zeta threshold','1 (pm4py wrapper default); inf and -inf supported']as [keyof BehaviorForm,string,string]]:[])]:family==='minimum_self_distance'?[['activity','Self-distance activity field','concept:name'],['caseId','Self-distance case-id field','case:concept:name']]:[['activity','Correlation activity field','concept:name'],['caseId','Correlation case-id field','case:concept:name'],['completion','Correlation completion-time field','time:timestamp'],['start','Correlation start-time field','blank uses completion'],['sample','Correlation sample size','100000']];
  const switches:Array<[keyof BehaviorForm,string]>=temporal?[['business','Use temporal business hours'],['strict','Strict temporal attributes']]:family==='correlation'?[['exact','Exact correlation time matching']]:[];
  const useProfile=()=>{if(!run||!run.value.profile||pending)return;setFamily('temporal_conformance');setForm({...run.form,variant:run.value.adapter,profile:nativeJson(run.value.profile,2)});setError(null);};
  return <main className="layout-log">
    <TemporalOverview available={available} mining={mining} dataset={data.dataset} log={log&&{...log,data}}/>
    <Advanced title="More behavior analysis" hint="Minimum self-distance, activity correlations, and the temporal profile with every native option">
    <section className="panel" aria-label="Configured behavior analysis"><div className="panel-head"><h2>Behavior analysis</h2><span className="panel-meta">{shownLogName(data.dataset)}</span></div><p>Discover temporal moments, minimum self-distance or correlation relationships, or check a complete temporal profile against the current source.</p>
      <button className="btn-ghost" disabled={!available||mining||pending} onClick={()=>void refresh()}>Reload source</button>{source&&<p>Source {source.source_id} · {source.case_count} cases · {source.event_count} events</p>}{!available&&<p>Open a CSV or XES source to run native behavior analysis.</p>}
      <fieldset disabled={!source||mining||pending}><div className="align-settings-grid"><label>Behavior analysis family<select value={family} onChange={event=>{const value=event.target.value as BehaviorFamily;setFamily(value);setForm(defaultBehaviorForm(value));}}>{Object.entries(names).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label><label>Behavior analysis variant<select value={form.variant} onChange={event=>change('variant',event.target.value)}>{BEHAVIOR_VARIANTS[family].map(value=><option key={value}>{value}</option>)}</select></label>
        {family==='correlation'&&<label>Correlation input adapter<select value={form.adapter} onChange={event=>change('adapter',event.target.value)}>{BEHAVIOR_ADAPTERS.map(value=><option key={value}>{value}</option>)}</select></label>}
        {fields.map(([key,label,placeholder])=><label key={key}>{label}<input value={String(form[key])} placeholder={placeholder} onChange={event=>change(key,event.target.value)}/></label>)}
        {switches.map(([key,label])=><label key={key}>{label}<select value={String(form[key])} onChange={event=>change(key,event.target.value as NativeSwitch)}><option value="native">Native default</option><option value="true">Enabled</option><option value="false">Disabled</option></select></label>)}
        {temporal&&<><label><input type="checkbox" checked={form.overrideSlots} onChange={event=>change('overrideSlots',event.target.checked)}/> Override temporal business-hour slots</label><label>Temporal business-hour slots<input disabled={!form.overrideSlots} value={form.slots} placeholder="25200:61200,111600:147600" onChange={event=>change('slots',event.target.value)}/></label></>}
        {family==='correlation'&&<label><input type="checkbox" checked={form.overrideStart} onChange={event=>change('overrideStart',event.target.checked)}/> Override correlation start-time field</label>}
      </div>{family==='temporal_conformance'&&<label className="query-text">Temporal profile JSON<textarea rows={6} value={form.profile} onChange={event=>change('profile',event.target.value)}/></label>}
      <p>Blank selectors and native switches retain native defaults. Flat adapters convert the current cached log and retain their own grouping/order rules. Business slots use seconds since Monday 00:00; an enabled blank override selects no active time. Temporal JSON contains [source, target, mean, standard deviation] tuples; [] checks an empty profile.</p><button className="btn-open" onClick={()=>void analyze()}>Run native behavior analysis</button></fieldset>
      {pending&&<p role="status">Analyzing behavior… <button className="btn-ghost" onClick={cancel}>Cancel behavior analysis</button></p>}{error&&<div className="error-banner" role="alert">{error}</div>}
    </section>
    {run?<BehaviorInspection key={sequence.current} run={run} pending={pending} onUseProfile={useProfile}/>:<p>Choose a native operation and run analysis. Complete results include every native relationship and case bucket.</p>}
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
