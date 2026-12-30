import { useEffect, useMemo, useRef, useState } from "react";
import { type MineraExport, type TraceVariantQueryTrace } from "../types";
import { traceFacts } from "../mine-traces";
import { requestLogQuerySchema, downloadQueryBlob, type LogQuerySchema } from "../log-query";
import { DEFAULT_PATH_LENGTH, anonymizationErrorText, blocklistHint, releaseSummary, attributeOptions, variantOptions, requestFittingRelease, requestAttributeRelease, shorterPathsNote, releasedCase, releasedLog, releaseReport, releaseHasXes, releasedSteps, releaseEventCount, type AnonymizationRelease, type VariantForm, type PripelForm, type NoiseMode } from "../anonymization";
import { shownLogName } from "../opened-log-file";
import type { LogColumnNames } from "../log-csv";
import { ShareCopy } from "./ShareCopy";
import { Advanced } from "./ui";

function NoiseFields({noise,seed,onChange}:{noise:NoiseMode;seed:string;onChange:(noise:NoiseMode,seed:string)=>void}) {
  return <><label className="filters-field"><span>Noise source</span><select value={noise} onChange={e=>onChange(e.target.value as NoiseMode,seed)}><option value="secure">OS entropy</option><option value="seeded">Seeded preview</option></select></label>{noise==="seeded"&&<label className="filters-field"><span>Seed</span><input type="number" min="0" step="1" value={seed} onChange={e=>onChange(noise,e.target.value)} /></label>}</>;
}
function ReleaseView({release,onOpen,sourceCases}:{release:AnonymizationRelease;onOpen:(file:File)=>void;sourceCases?:number|null}) {
  const [page,setPage]=useState(0);const [chosen,setChosen]=useState<TraceVariantQueryTrace|null>(null);const [frequencyPage,setFrequencyPage]=useState(0);const [eventPage,setEventPage]=useState(0);
  // Round NY: the backend writes the files of a release when they are asked for: which one is on its way, or why it could not come.
  const [writing,setWriting]=useState<"report"|"xes"|"open"|"case"|null>(null);const [refused,setRefused]=useState<string|null>(null);
  useEffect(()=>{setPage(0);setChosen(null);setFrequencyPage(0);setEventPage(0);setRefused(null);},[release]);
  const write=async(kind:"report"|"xes"|"open"|"case",work:()=>Promise<void>)=>{setWriting(kind);setRefused(null);try{await work();}catch(cause){setRefused(cause instanceof Error?cause.message:String(cause));}finally{setWriting(null);}};
  const result=release.result;const traces=result.log.traces;const events=useMemo(()=>releaseEventCount(release),[release]);const hasXes=releaseHasXes(release);const name=result.family==="PRIPEL"?"PRIPEL":result.variant.toUpperCase();
  // Most frequent released paths first; the report keeps the release order.
  const frequencies=useMemo(()=>result.family==="TRACE_VARIANT_QUERY"?[...result.frequencies].sort((a,b)=>b.count-a.count):[],[result]);
  return <section className="query-results anonymization-results">
    <div className="panel-head"><h2>{name} release</h2><span className="panel-meta">{traces.length} cases · {events} events</span></div>
    <p>{releaseSummary(release,sourceCases)}</p>
    {result.diagnostics.output_truncated&&<p role="status">The output reached its limit. This preview and every export contain the same capped release.</p>}
    {!traces.length&&<p role="status">No traces were released. Adjust the query settings to try again; the empty release can still be downloaded.</p>}
    <div className="query-actions"><button className="btn-ghost" disabled={!!writing} onClick={()=>void write("report",async()=>downloadQueryBlob(await releaseReport(release),`minera-${name.toLowerCase()}-release.json`))}>{writing==="report"?"Writing the report…":"Download release report"}</button><button className="btn-ghost" disabled={!hasXes||!!writing} onClick={()=>void write("xes",async()=>{const file=await releasedLog(release);downloadQueryBlob(file,file.name);})}>{writing==="xes"?"Writing the log…":"Download released XES"}</button><button className="btn-open" disabled={events===0||!hasXes||!!writing} onClick={()=>void write("open",async()=>onOpen(await releasedLog(release,true)))}>{writing==="open"?"Opening…":"Open released log"}</button></div>
    {refused&&<p className="pnml-error" role="alert">{refused}</p>}
    {!hasXes&&<p role="status">XES export is unavailable: {release.released_xes_error}. The release report keeps the released log.</p>}
    <details><summary>Release diagnostics</summary><pre>{JSON.stringify(result.diagnostics,null,2)}</pre></details>
    {result.family==="TRACE_VARIANT_QUERY"&&<details open><summary>Released activity variants · {result.frequencies.length}</summary><div className="query-table-wrap"><table className="activity-table"><thead><tr><th>Activity sequence</th><th>Frequency</th></tr></thead><tbody>{frequencies.slice(frequencyPage*25,frequencyPage*25+25).map((entry,index)=><tr key={index}><td>{entry.activities.length?entry.activities.join(" → "):"(empty trace)"}</td><td>{entry.count}</td></tr>)}</tbody></table></div><div className="query-actions"><button className="btn-ghost" disabled={frequencyPage===0} onClick={()=>setFrequencyPage(p=>p-1)}>Previous variants</button><span>{frequencyPage+1} / {Math.max(1,Math.ceil(result.frequencies.length/25))}</span><button className="btn-ghost" disabled={(frequencyPage+1)*25>=result.frequencies.length} onClick={()=>setFrequencyPage(p=>p+1)}>Next variants</button></div></details>}
    <h3>Released cases</h3><div className="query-table-wrap"><table className="activity-table"><thead><tr><th>Case</th><th>Events</th><th>Activity sequence</th><th>Inspect</th></tr></thead><tbody>{traces.slice(page*25,page*25+25).map((trace,index)=><tr key={page*25+index}><td>{trace.case_id}</td><td>{releasedSteps(trace)}</td><td>{trace.events.map(event=>event.activity).join(" → ")||"(empty trace)"}</td><td><button className="btn-ghost" disabled={!!writing} onClick={()=>void write("case",async()=>{setChosen(await releasedCase(release,page*25+index));setEventPage(0);})}>Inspect case {page*25+index+1}</button></td></tr>)}</tbody></table></div>
    <div className="query-actions"><button className="btn-ghost" disabled={page===0} onClick={()=>setPage(p=>p-1)}>Previous cases</button><span>{page+1} / {Math.max(1,Math.ceil(traces.length/25))}</span><button className="btn-ghost" disabled={(page+1)*25>=traces.length} onClick={()=>setPage(p=>p+1)}>Next cases</button></div>
    {chosen&&<section className="anonymization-case"><h3>Case {chosen.case_id}</h3><p>Case attributes: {JSON.stringify(chosen.attributes??{})}</p><div className="query-table-wrap"><table className="activity-table"><thead><tr><th>Activity</th><th>Timestamp</th><th>Resource</th><th>Lifecycle</th><th>Attributes</th></tr></thead><tbody>{chosen.events.slice(eventPage*100,eventPage*100+100).map((event,index)=><tr key={index}><td>{event.activity}</td><td>{event.timestamp}</td><td>{event.resource}</td><td>{event.lifecycle}</td><td>{JSON.stringify(event.attributes??{})}</td></tr>)}</tbody></table></div>{chosen.events.length>100&&<div className="query-actions"><button className="btn-ghost" disabled={eventPage===0} onClick={()=>setEventPage(p=>p-1)}>Previous events</button><span>{eventPage+1} / {Math.ceil(chosen.events.length/100)}</span><button className="btn-ghost" disabled={(eventPage+1)*100>=chosen.events.length} onClick={()=>setEventPage(p=>p+1)}>Next events</button></div>}</section>}
  </section>;
}
export function AnonymizationWorkspace({data,available,mining,onOpenReleased,columnNames}:{columnNames?:LogColumnNames|null;data:MineraExport;available:boolean;mining:boolean;onOpenReleased:(file:File)=>void}) {
  // The longest case seeds the variant length; the trace summary carries it when the cases load on demand.
  const maxLength=traceFacts(data).maxTraceLength??3;
  const [variants,setVariants]=useState<VariantForm>({variant:"sacofa",epsilon:"1",length:String(Math.min(DEFAULT_PATH_LENGTH,Math.max(1,maxLength))),threshold:"1",noise:"secure",seed:"0",traces:"100000",variants:"10000"});
  const [attributes,setAttributes]=useState<PripelForm>({epsilon:"1",noise:"secure",seed:"0",traces:"100000",distance:"3",blocklist:""});
  const [schema,setSchema]=useState<LogQuerySchema|null>(null);const [variantRelease,setVariantRelease]=useState<AnonymizationRelease|null>(null);const [attributeRelease,setAttributeRelease]=useState<AnonymizationRelease|null>(null);const [queryFile,setQueryFile]=useState<File|null>(null);const [cutNote,setCutNote]=useState<string|null>(null);
  const queryInput=useRef<HTMLInputElement|null>(null);
  const [error,setError]=useState<string|null>(null);const [pending,setPending]=useState<string|null>(null);const request=useRef<AbortController|null>(null);const sourceRequest=useRef<AbortController|null>(null);
  const reset=()=>{request.current?.abort();request.current=null;setPending(null);setVariantRelease(null);setAttributeRelease(null);};
  const refresh=async()=>{reset();sourceRequest.current?.abort();setSchema(null);setError(null);if(!available||mining)return;const controller=new AbortController();sourceRequest.current=controller;try{const next=await requestLogQuerySchema(controller.signal);if(sourceRequest.current===controller&&!controller.signal.aborted)setSchema(next);}catch(cause){if(sourceRequest.current===controller&&!controller.signal.aborted)setError(cause instanceof Error?cause.message:String(cause));}};
  useEffect(()=>{void refresh();return()=>{request.current?.abort();sourceRequest.current?.abort();};},[available]);
  useEffect(()=>{if(mining){reset();sourceRequest.current?.abort();setSchema(null);}},[mining]);
  const disabled=!available||mining||!!pending||!schema;
  const v=(key:keyof VariantForm,value:string)=>setVariants(form=>({...form,[key]:value}));const a=(key:keyof PripelForm,value:string)=>setAttributes(form=>({...form,[key]:value}));
  const run=async(stage:"variants"|"attributes")=>{
    if(disabled||!schema)return;const controller=new AbortController();request.current=controller;setPending(stage);setError(null);
    try{
      let next:AnonymizationRelease,asked=0;
      if(stage==="variants"){const options=variantOptions(variants);next=await requestFittingRelease(schema.source_id,options,controller.signal);asked=options.tvq_k??0;}
      else {const options=attributeOptions(attributes);const query=queryFile??variantRelease;if(!query)throw new Error("Release activity variants or choose a CSV/XES query log first.");next=await requestAttributeRelease(schema.source_id,query,options,controller.signal);}
      if(request.current!==controller||controller.signal.aborted)return;
      if(stage==="variants"){setVariantRelease(next);setCutNote(shorterPathsNote(next,asked));setAttributeRelease(null);}else setAttributeRelease(next);
    }catch(cause){if(request.current===controller&&!controller.signal.aborted)setError(anonymizationErrorText(cause instanceof Error?cause.message:String(cause)));}
    finally{if(request.current===controller){request.current=null;setPending(null);}}
  };
  return <><section className="panel anonymization-workspace"><div className="panel-head"><h2>A copy to share</h2><span className="panel-meta">{shownLogName(data.dataset)}</span></div>
    <p className="query-intro">For a consultant, a supplier or a colleague elsewhere: the process as it is, without who and which. Names and case numbers become numbers, what tells who somebody is stays out, amounts are rounded and all times moved. Your own log is not changed.</p>
    <ShareCopy data={data} names={columnNames} onOpen={onOpenReleased} />
  </section>
  <Advanced title="A copy with statistical noise" hint="Differential privacy: nobody can tell whether a case was in the log, but paths and times are no longer exact">
  <section className="panel anonymization-workspace"><div className="panel-head"><h2>Paths and times with noise</h2></div>
    <p className="query-intro">For publishing a log, where the copy above is not enough. Step 1 releases the paths cases take with differential privacy: noise hides any single case, so rare paths can vanish and some invented ones appear. Step 2 adds timestamps and attributes back to the released paths, also with noise. A smaller privacy value (ε) hides more and changes more.</p>
    {!available&&<p className="model-empty">Open a CSV or XES log to anonymize it. A saved analysis does not provide an active source log.</p>}
    {schema&&<p className="query-setup">Source: {schema.case_count===null?"":`${schema.case_count.toLocaleString()} cases · `}{schema.event_count.toLocaleString()} events</p>}
    <fieldset className="query-fields" disabled={disabled}><legend>1. Release the paths cases take</legend><div className="query-options">
      <label className="filters-field"><span>Method</span><select value={variants.variant} onChange={e=>v("variant",e.target.value)}><option value="sacofa">SaCoFa · keeps paths that really occur</option><option value="laplace">Laplace · may invent any path</option></select></label>
      <label className="filters-field"><span>Privacy ε (smaller hides more)</span><input type="number" min="0" step="any" value={variants.epsilon} onChange={e=>v("epsilon",e.target.value)} /></label>
      <label className="filters-field"><span>Longest path kept (steps)</span><input aria-label="Maximum prefix length" type="number" min="0" max="100" step="1" value={variants.length} onChange={e=>v("length",e.target.value)} /></label>
    </div><p>Longer cases are cut after this many steps. Each extra step multiplies the work: up to about 8 takes seconds, 12 or more can take minutes on logs with many activities.</p>
      <details><summary>More release settings</summary><div className="query-options">
      <label className="filters-field"><span>Prune threshold</span><input type="number" min="1" step="1" value={variants.threshold} onChange={e=>v("threshold",e.target.value)} /></label>
      <NoiseFields noise={variants.noise} seed={variants.seed} onChange={(noise,seed)=>setVariants(form=>({...form,noise,seed}))} />
      <label className="filters-field"><span>Variant output trace limit</span><input type="number" min="1" max="100000" value={variants.traces} onChange={e=>v("traces",e.target.value)} /></label><label className="filters-field"><span>Candidate variant limit</span><input type="number" min="1" max="100000" value={variants.variants} onChange={e=>v("variants",e.target.value)} /></label>
    </div><p>Paths seen fewer times than the prune threshold are dropped. Length 0 releases an empty log. Seeded preview makes repeated runs reproducible.</p></details>
      <button className="btn-open" onClick={()=>void run("variants")}>Release activity variants</button></fieldset>
    {variantRelease&&cutNote&&<p className="query-setup" role="status">{cutNote}</p>}
    {variantRelease&&<ReleaseView release={variantRelease} onOpen={onOpenReleased} sourceCases={schema?.case_count} />}
    <fieldset className="query-fields" disabled={disabled}><legend>2. Add timestamps and attributes (PRIPEL)</legend><p>{queryFile?`Paths from: ${queryFile.name}`:variantRelease?`Paths from: the ${variantRelease.result.family==="TRACE_VARIANT_QUERY"?variantRelease.result.variant.toUpperCase():""} release above (${variantRelease.result.log.traces.length.toLocaleString()} cases)`:"Release the paths in step 1 first."}</p>
      <div className="query-options"><label className="filters-field"><span>Privacy ε</span><input aria-label="PRIPEL epsilon" type="number" min="0" step="any" value={attributes.epsilon} onChange={e=>a("epsilon",e.target.value)} /></label></div>
      <label className="query-text"><span>Attributes to remove (one name per line)</span><textarea rows={3} value={attributes.blocklist} onChange={e=>a("blocklist",e.target.value)} placeholder={blocklistHint(schema)} /></label>
      <details><summary>More attribute settings</summary>
      <label className="filters-field"><span>Released query log (CSV or XES)</span><input ref={queryInput} type="file" accept=".csv,.xes" onChange={e=>{setQueryFile(e.target.files?.[0]??null);setAttributeRelease(null);}} /></label>{queryFile&&<button className="btn-ghost" onClick={()=>{setQueryFile(null);setAttributeRelease(null);if(queryInput.current)queryInput.current.value="";}}>Use generated query release</button>}
      <div className="query-options"><NoiseFields noise={attributes.noise} seed={attributes.seed} onChange={(noise,seed)=>setAttributes(form=>({...form,noise,seed}))} /><label className="filters-field"><span>PRIPEL output trace limit</span><input type="number" min="1" max="100000" value={attributes.traces} onChange={e=>a("traces",e.target.value)} /></label><label className="filters-field"><span>Maximum matching distance</span><input type="number" min="0" max="1000000" value={attributes.distance} onChange={e=>a("distance",e.target.value)} /></label></div></details>
      <button className="btn-open" disabled={!queryFile&&!variantRelease} onClick={()=>void run("attributes")}>Run PRIPEL</button>
    </fieldset>
    {pending&&<p className="query-intro" role="status">{pending==="variants"?"Releasing the paths":"Adding timestamps and attributes"}… <button className="btn-ghost" onClick={reset}>Cancel anonymization</button></p>}
    {error&&<div className="error-banner" role="alert">{error}</div>}
    {attributeRelease&&<ReleaseView release={attributeRelease} onOpen={onOpenReleased} sourceCases={schema?.case_count} />}
  </section></Advanced></>;
}
