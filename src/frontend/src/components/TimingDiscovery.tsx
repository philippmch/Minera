import { RawJsonDetails } from "./RawJsonDetails";
import { runCompleteResult, runJsonBlob, runReportBlob } from "../complete-response";
import { CompleteDownloadsStatus, useCompleteDownloads } from "./CompleteDownloads";
import { useEffect,useRef,useState } from "react";
import type { MineraExport } from "../types";
import { Advanced } from "./ui";
import { TIMING_VARIANTS,defaultTimingForm,runTimingDiscovery,type TimingFamily,type TimingForm,type TimingRun } from "../timing-discovery";
import { requestLogQuerySchema,downloadQueryBlob,type LogQuerySchema } from "../log-query";
import { nativeJson } from "../native-json";
import { diagnosticCsv } from "../model-diagnostics";
import { DiagnosticTableView } from "./ModelDiagnosticsInspection";
import { PerformanceSpectrumView } from "./PerformanceSpectrum";
import { Batches } from "./Batches";
import { batchError } from "../batches-on-demand";
import type { Phase } from "../phases";
import type { CaseCondition } from "../case-conditions";
import type { LookalikeSteps } from "../step-names";
import { TimingOverview } from "./TimingOverview";
import type { MapFilterRequest } from "./ProcessMap";
import { shownLogName } from "../opened-log-file";
// The first steps of the most frequent variant, so the spectrum runs on a
// path the log actually takes without typing one first.
function suggestedSpectrumPattern(data:MineraExport):string {
  const top=[...data.variants].sort((a,b)=>b.count-a.count)[0];
  const names=(top?.activities??[]).slice(0,3).map(id=>data.activities[id]?.name);
  return names.length>=2&&names.every(name=>name!==undefined&&name.trim()!==''&&!name.includes(','))?names.join(','):'';
}
export function TimingDiscovery({data,available,mining,onFilter,onFilterCases,logSpan,filtered,filters,wholeId,stoppedFiltered,fileBase,onMergeSteps,onShowMonths,onCompareSince,onCompareLate,onDropSteps,onTable,onPhases,onCondition}:{data:MineraExport;filters?:readonly string[];onTable?:(figure:string)=>void;onPhases?:(phases:readonly Phase[],renamed:ReadonlyMap<string,string>)=>void;onCondition?:(condition:CaseCondition)=>void;available:boolean;mining:boolean;onFilter?:(request:MapFilterRequest)=>void;onMergeSteps?:(groups:LookalikeSteps[])=>void;onFilterCases?:(ids:string[],keep:boolean,text:string)=>void;logSpan?:readonly [number,number]|null;filtered?:boolean;wholeId?:string;stoppedFiltered?:boolean;fileBase?:string;onShowMonths?:()=>void;onCompareSince?:(day:string)=>void;onDropSteps?:(names:readonly string[])=>void;onCompareLate?:(target:string)=>void}) {
  const [family,setFamily]=useState<TimingFamily>('spectrum'),[form,setForm]=useState(()=>({...defaultTimingForm('spectrum'),pattern:suggestedSpectrumPattern(data)}));
  const [source,setSource]=useState<LogQuerySchema|null>(null),[run,setRun]=useState<TimingRun|null>(null),[pending,setPending]=useState(false),[error,setError]=useState<string|null>(null);
  const request=useRef<AbortController|null>(null),schemaRequest=useRef<AbortController|null>(null),sequence=useRef(0);
  const cancel=()=>{request.current?.abort();request.current=null;setPending(false);};
  const refresh=async()=>{cancel();schemaRequest.current?.abort();setSource(null);setRun(null);setError(null);if(!available||mining)return;const c=new AbortController();schemaRequest.current=c;try{const next=await requestLogQuerySchema(c.signal);if(schemaRequest.current===c&&!c.signal.aborted)setSource(next);}catch(cause){if(schemaRequest.current===c&&!c.signal.aborted)setError(cause instanceof Error?cause.message:String(cause));}};
  useEffect(()=>{void refresh();return()=>{request.current?.abort();schemaRequest.current?.abort();};},[available,mining]);
  const change=<K extends keyof TimingForm>(key:K,value:TimingForm[K])=>setForm(old=>({...old,[key]:value}));
  const discover=async()=>{if(!source||pending||mining)return;const c=new AbortController();request.current=c;setPending(true);setError(null);try{const next=await runTimingDiscovery(family,form,source,c.signal);if(request.current===c&&!c.signal.aborted){sequence.current++;setRun(next);}}catch(cause){if(request.current===c&&!c.signal.aborted)setError(cause instanceof Error?cause.message:String(cause));}finally{if(request.current===c){request.current=null;setPending(false);}}};
  const fields: Array<[keyof TimingForm,string,string]>=family==='spectrum'?[['pattern','Spectrum activity pattern','A,B,D (comma separated)'],['sample','Spectrum sample size','10000'],['activity','Spectrum activity field','activity'],['timestamp','Spectrum timestamp field','timestamp'],['caseId','Spectrum case-id field','case_id']]:[['merge','Batch merge distance (seconds)','900'],['minimum','Batch minimum size','2'],['activity','Batch activity field','concept:name'],['resource','Batch resource field','org:resource'],['timestamp','Batch completion-time field','time:timestamp'],['caseId','Batch case-id field','case:concept:name'],['start','Batch start-time field','blank uses completion time'],['eventId','Batch event-id field','table adapters only']];
  // Draw the suggested spectrum once the source is ready: the view opens on a result.
  const autoRun=useRef(false);
  // A log without readable times has no spectrum to draw (10_orders.xes: times stored as text).
  const untimed=Boolean(data.performance&&data.performance.timed_traces===0);
  useEffect(()=>{if(!untimed&&source&&!autoRun.current&&!run&&!pending&&!mining&&family==='spectrum'&&form.pattern.trim()){autoRun.current=true;void discover();}},[source]);
  const names=data.activities.map(a=>a.name).filter(name=>name&&!name.includes(','));
  const steps=form.pattern?form.pattern.split(','):[];
  const setSteps=(next:string[])=>change('pattern',next.filter(Boolean).join(','));
  return <main className="layout-log">
    <TimingOverview data={data} onFilter={onFilter} onMergeSteps={onMergeSteps} onFilterCases={onFilterCases} logSpan={logSpan} filtered={filtered} filters={filters} wholeId={wholeId} stoppedFiltered={stoppedFiltered} busy={mining} fileBase={fileBase} onShowMonths={onShowMonths} onCompareSince={onCompareSince} onCompareLate={onCompareLate} onDropSteps={onDropSteps} onTable={onTable} onPhases={onPhases} onCondition={onCondition}/>
    <section className="panel" aria-label="Configured timing discovery"><div className="panel-head"><h2>{family==='spectrum'?'How long each case takes from step to step':'Work done in batches'}</h2><span className="panel-meta">{shownLogName(data.dataset)}</span></div>
      <p>{family==='spectrum'?'Every case that passes through the chosen steps is a line from one step to the next: steep lines are quick, slanted ones slow. Colour marks the fastest and slowest thirds.':'Finds work a resource does on several cases together: at the same time, back to back or overlapping.'}</p>
      {!available&&<p>Open a CSV or XES log to analyse its timing.</p>}
      <fieldset disabled={!source||mining||pending}><div className="timing-controls"><label>Show<select aria-label="Timing discovery family" value={family} onChange={event=>{const value=event.target.value as TimingFamily;setFamily(value);setForm({...defaultTimingForm(value),pattern:value==='spectrum'?suggestedSpectrumPattern(data):''});}}><option value="spectrum">Each case as a line</option><option value="batches">Work done in batches</option></select></label>
        {family==='spectrum'&&<div className="timing-steps" role="group" aria-label="Steps to compare">{steps.map((step,i)=><label key={i}>{i===0?'From':'then'}<select value={step} onChange={event=>{const next=[...steps];next[i]=event.target.value;setSteps(next);}}>{!names.includes(step)&&<option value={step}>{step}</option>}{names.map(name=><option key={name} value={name}>{name}</option>)}{steps.length>2&&<option value="">(remove this step)</option>}</select></label>)}
          {names.length>0&&steps.length<6&&<label>{steps.length?'Add a step':'From'}<select value="" onChange={event=>{if(event.target.value)setSteps([...steps,event.target.value]);}}><option value="">Choose…</option>{names.map(name=><option key={name} value={name}>{name}</option>)}</select></label>}</div>}
        <button className="btn-open" onClick={()=>void discover()} disabled={family==='spectrum'&&steps.length<2}>{family==='spectrum'?'Draw the cases':'Find batches'}</button></div>
        <Advanced title="Timing settings" hint="Input shape, sample size, field names and the raw pattern">
        <button className="btn-ghost" disabled={!available||mining||pending} onClick={()=>void refresh()}>Reload source</button>{source&&<p>Source {source.source_id} · {source.case_count} cases · {source.event_count} events</p>}
        <div className="align-settings-grid"><label>Timing discovery variant<select value={form.variant} onChange={event=>change('variant',event.target.value)}>{TIMING_VARIANTS[family].map(value=><option key={value}>{value}</option>)}</select></label>
        {fields.map(([key,label,placeholder])=><label key={key}>{label}<input value={String(form[key])} disabled={key==='start'&&!form.overrideStart} placeholder={placeholder} onChange={event=>change(key,event.target.value)}/></label>)}
        {family==='spectrum'?<label><input type="checkbox" checked={form.sort} onChange={event=>change('sort',event.target.checked)}/> Sort native spectrum events</label>:<label><input type="checkbox" checked={form.overrideStart} onChange={event=>change('overrideStart',event.target.checked)}/> Override batch start-time field</label>}
      </div><p>Blank fields retain native defaults. An enabled blank start-time override uses completion times for starts. Event identities require a table adapter.</p><button className="btn-ghost" onClick={()=>void discover()}>Run native timing discovery</button></Advanced></fieldset>
      {pending&&<p role="status">{family==='spectrum'?'Drawing the cases…':'Looking for batches…'} <button className="btn-ghost" onClick={cancel}>Cancel timing discovery</button></p>}{error&&<div className="error-banner" role="alert">{/selected event has an invalid timestamp/.test(error)?'Some events of these steps have no readable time, so they cannot be drawn. Check the timestamp field under Timing settings.':family==='batches'?batchError(error):error}</div>}
    </section>
    {run&&<TimingInspection key={sequence.current} run={run}/>}
  </main>;
}
function TimingInspection({run}:{run:TimingRun}) {
  const value=run.value,[selected,setSelected]=useState(value.method==='spectrum'?'/result/performance_spectrum/observations':'/result/batch_discovery/groups');const table=run.tables.find(t=>t.id===selected)??run.tables[0];
  const download=(raw:string,name:string,type='application/json')=>downloadQueryBlob(new Blob([raw],{type}),name);const complete=useCompleteDownloads();
  return <>
    {value.method==='spectrum'?<PerformanceSpectrumView data={value.result} nativeOnly/>:<Batches data={value.result}/>}
    <Advanced className="timing-inspection-section" title="Timing tables and files" hint="Every observation, the downloads and the raw response of this run">
    <section className="panel" aria-label="Complete timing discovery inspection"><div className="panel-head"><h2>Complete timing results</h2><span className="panel-meta">{value.method} · {value.variant} · source {value.source_id}</span></div><p>Every native observation, pattern offset, batch interval, category, event reference and typed returned value remains available beyond visualization and table paging.</p>
      <CompleteDownloadsStatus casesLeftOut={!!run.complete} state={complete}/><div className="query-actions"><button className="btn-ghost" disabled={!!complete.fetching} onClick={complete.start('the complete timing JSON',async signal=>downloadQueryBlob(await runJsonBlob(run,signal),'minera-timing-discovery.json'))}>Download complete timing JSON</button><button className="btn-ghost" disabled={!!complete.fetching} onClick={complete.start('the timing discovery report',async signal=>downloadQueryBlob(await runReportBlob(run,signal),'minera-timing-discovery-report.json'))}>Download timing discovery report</button><button className="btn-ghost" disabled={!!complete.fetching} onClick={complete.start('the timing analysis JSON',async signal=>download(nativeJson(await runCompleteResult(run,signal)),'minera-discovered-timing-analysis.json'))}>Download timing analysis JSON</button></div>
      <label>Timing result table<select value={table.id} onChange={event=>setSelected(event.target.value)}>{run.tables.map(t=><option key={t.id} value={t.id}>{t.title} · {t.rows.length} rows</option>)}</select></label><button className="btn-ghost" onClick={()=>download(diagnosticCsv(table),'minera-timing-'+encodeURIComponent(table.id)+'.csv','text/csv;charset=utf-8')}>Download complete timing table CSV</button><DiagnosticTableView key={table.id} table={table} noun="timing"/>
      <RawJsonDetails summary={run.complete?"Native timing response (cases left out)":"Complete native timing response"} text={run.raw}/>
    </section>
    </Advanced>
  </>;
}
