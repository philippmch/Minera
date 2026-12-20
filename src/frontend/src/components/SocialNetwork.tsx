import { useEffect,useMemo,useRef,useState } from "react";
import { requestOrganizationalSna } from "../api";
import { type OrganizationalSnaResult } from "../types";
import { SOCIAL_NETWORK_VARIANTS,defaultSocialNetwork,socialNetworkOptions,type SocialNetworkSettings } from "../social-network-options";
import { socialNetworkGraph,downloadModelJson } from "../model-view-data";
import { ModelGraph } from "./ModelGraph";
import { TableExport } from "./TableExport";
import type { SheetTable } from "../sheet-export";

/** Round LM-C14: a tie's weight as read (four significant digits: "0.1365", not "0.1364972700545989"); the full value is in the tooltip and the exports. */
export function networkWeightText(weight:unknown):string{
  if(weight===null||weight===undefined)return "NaN";
  const value=Number(weight);
  if(!Number.isFinite(value))return String(weight);
  if(value===0||Number.isInteger(value))return value.toLocaleString("en-US");
  return value.toLocaleString("en-US",{maximumSignificantDigits:4});
}

/** Round LM-C14: every tie of the network as a sheet (strongest first), weights in full. */
export function networkTable(result:Pick<OrganizationalSnaResult,"edges">,resources:readonly string[],metric:string):SheetTable{
  const ranked=result.edges.map((edge,index)=>({edge,index})).sort((a,b)=>Math.abs(Number(b.edge.weight??0))-Math.abs(Number(a.edge.weight??0))||a.index-b.index);
  return {name:metric||"Network",columns:[{header:"From"},{header:"To"},{header:"Weight",kind:"number"}],
    rows:ranked.map(({edge})=>[resources[edge.source]??"",resources[edge.target]??"",edge.weight===null||edge.weight===undefined?null:Number(edge.weight)]),size:ranked.length};
}

/** pm4py's KeyError for a field the log lacks, in words. */
export function socialNetworkError(message:string):string{
  const missing=/^KeyError: '(.*)'$/.exec(message.trim());
  if(missing)return `This log has no “${missing[1]}” field. Enter the field that names who did the work under Fields and metric settings.`;
  return message;
}

/** A resource column read as numbers (pandas reads a column of staff
 * numbers with gaps as floats) names each person "561.0" in the network
 * while the rest of the app says "561": when every name is a whole number
 * written with ".0", the network shows them without it (round LT, Road
 * Traffic Fines). The downloaded JSON keeps the names as computed. */
export function plainResourceNames(names:string[]):string[]{
  const numbered=names.filter(name=>name!=="nan");
  if(!numbered.length||!numbered.every(name=>/^-?\d+\.0$/.test(name)))return names;
  return names.map(name=>name==="nan"?name:name.slice(0,-2));
}

export function SocialNetwork({ available,mining,resourceKey,buildOnOpen=true,fileBase }: {available:boolean;mining:boolean;resourceKey?:string;
  /** Round LM-C14: the workbook's file name start ("orders - filtered"); no Copy/Excel without it. */
  fileBase?:string;
  /** False when the log records no resources: the network waits for a field. */
  buildOnOpen?:boolean}) {
  const [settings,setSettings]=useState(()=>defaultSocialNetwork(resourceKey));
  // A new session starts the resource field at its own resource key.
  useEffect(()=>{setSettings(old=>({...old,resource:defaultSocialNetwork(resourceKey).resource}));},[resourceKey]);
  const [result,setResult]=useState<OrganizationalSnaResult|null>(null);
  const [error,setError]=useState<string|null>(null);const [pending,setPending]=useState(false);
  const [selected,setSelected]=useState<string|undefined>();const [page,setPage]=useState(0);
  const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>{request.current?.abort();request.current=null;},[]);
  useEffect(()=>{if(!available || mining){request.current?.abort();request.current=null;setResult(null);setPending(false);setError(null);}},[available,mining]);
  const change=(key:keyof SocialNetworkSettings,value:string|boolean)=>{setSettings(old=>({...old,[key]:value}));setResult(null);setError(null);setSelected(undefined);};
  const run=async()=>{
    if(!available || mining || pending)return;
    let options;try{options=socialNetworkOptions(settings);}catch(cause){setError(cause instanceof Error?cause.message:String(cause));return;}
    const controller=new AbortController();request.current?.abort();request.current=controller;setPending(true);setResult(null);setError(null);
    try{const next=await requestOrganizationalSna({...options,sna_skip_missing_resources:true},controller.signal);if(request.current===controller && !controller.signal.aborted){setResult(next);setPage(0);setSelected(undefined);}}
    catch(cause){if(request.current===controller && !controller.signal.aborted)setError(socialNetworkError(cause instanceof Error?cause.message:String(cause)));}
    finally{if(request.current===controller){request.current=null;setPending(false);}}
  };
  const raw=result;
  const shown=useMemo(()=>raw?{...raw,resources:plainResourceNames(raw.resources)}:null,[raw]);
  const graph=useMemo(()=>shown?socialNetworkGraph(shown):null,[shown]);
  // Strongest ties first; the entry number keeps the native order.
  const ranked=useMemo(()=>result?result.edges.map((edge,index)=>({edge,index})).sort((a,b)=>Math.abs(Number(b.edge.weight??0))-Math.abs(Number(a.edge.weight??0))||a.index-b.index):[],[result]);
  // The handover network builds on its own the first time the view opens.
  const opened=useRef(false);
  useEffect(()=>{if(buildOnOpen&&available&&!mining&&!opened.current){opened.current=true;void run();}},[available,mining]);
  const resource=selected&&shown?shown.resources[Number(selected.slice(1))]:undefined;
  const incident=selected&&result?result.edges.filter(edge=>`r${edge.source}`===selected || `r${edge.target}`===selected):[];
  return <section className="panel social-network-section">
    <div className="panel-head"><h2>Social network discovery</h2><span className="panel-meta">Resource relationships</span></div>
    <p className="model-graph-note">Choose how to compare the people or teams performing the work. Each graph uses the native metric weights.</p>
    {!available&&<p className="model-empty">Open a CSV or XES log to build a social network. Saved JSON exports retain their aggregate resource tables.</p>}
    <form onSubmit={event=>{event.preventDefault();void run();}}><fieldset className="social-network-controls" disabled={!available||mining||pending}>
      <label className="filters-field"><span>Network metric</span><select value={settings.variant} onChange={event=>change("variant",event.target.value)}>{SOCIAL_NETWORK_VARIANTS.map(variant=><option key={variant.id} value={variant.id}>{variant.label}</option>)}</select></label>
      <details><summary>Fields and metric settings</summary><div className="social-network-fields">
        <label className="filters-field"><span>Activity field</span><input value={settings.activity} onChange={event=>change("activity",event.target.value)} /></label>
        <label className="filters-field"><span>Resource field</span><input value={settings.resource} onChange={event=>change("resource",event.target.value)} /></label>
        {["handover_pandas","working_together_pandas","subcontracting_pandas"].includes(settings.variant)&&<label className="filters-field"><span>Case field</span><input value={settings.caseId} onChange={event=>change("caseId",event.target.value)} /></label>}
        {(settings.variant.startsWith("handover")||settings.variant.startsWith("subcontracting"))&&<label className="filters-field"><span>Distance decay</span><input type="number" min="0" max="1" step="0.05" value={settings.beta} onChange={event=>change("beta",event.target.value)} /></label>}
        {settings.variant.startsWith("subcontracting")&&<label className="filters-field"><span>Maximum gap</span><input type="number" min="1" max="10000" value={settings.gap} onChange={event=>change("gap",event.target.value)} /></label>}
        <label className="social-network-check"><input type="checkbox" checked={settings.normalize} onChange={event=>change("normalize",event.target.checked)} />Normalize metric</label>
      </div></details>
      <button className="btn-open" type="submit">Build network</button>
    </fieldset></form>
    {pending&&<div className="model-graph-note" role="status">Building network… <button className="btn-ghost" onClick={()=>{request.current?.abort();request.current=null;setPending(false);}}>Cancel</button></div>}
    {error&&<div className="error-banner" role="alert">{error}</div>}
    {result&&<>
      <p className="model-graph-note">{SOCIAL_NETWORK_VARIANTS.find(item=>item.id===result.variant)?.label} · {result.directed?"directed":"undirected"} · {result.diagnostics.trace_count} cases · {result.diagnostics.event_count} events</p>
      {!result.diagnostics.computed&&<p className="error-banner">{result.diagnostics.message}</p>}
      {result.diagnostics.output_truncated&&<p className="model-graph-note">{/^showing the /.test(result.diagnostics.message)?`This log has more people than the network can show clearly: ${result.diagnostics.message.replace(/\d{4,}/g,n=>Number(n).toLocaleString("en-US"))}.`:`The native output reached its resource/edge limit: ${result.diagnostics.message}`}</p>}
      {graph&&<ModelGraph graph={graph} title="Resource network" style="network" selected={selected} onSelect={setSelected} actions={<button className="btn-ghost" onClick={()=>downloadModelJson(result,"minera-social-network.json")}>Download JSON</button>} />}
      {resource!==undefined&&<div className="model-resource-inspector"><h3>{resource}</h3><p>{incident.length} incident native entries. All entries appear in the table below.</p></div>}
      {!result.edges.length?<p className="model-empty">No relationships for this metric. Try another metric or check the resource field and event sequences.</p>:<>
        {fileBase!==undefined&&<div className="query-actions social-network-export"><TableExport file={`${fileBase} - resource network`} label="every tie of the network with its weight" tables={()=>[networkTable(result,shown!.resources,SOCIAL_NETWORK_VARIANTS.find(item=>item.id===result.variant)?.label??"Network")]} /></div>}
        <div className="model-table-wrap"><table className="activity-table"><thead><tr><th title="The tie's place in the computed output">#</th><th>From</th><th>To</th><th>Weight</th></tr></thead><tbody>{ranked.slice(page*20,page*20+20).map(({edge,index})=><tr key={index}><td>{index}</td><td><button className="btn-ghost social-network-name" title="Show this resource's ties" onClick={()=>setSelected(`r${edge.source}`)}>{shown!.resources[edge.source]}</button></td><td><button className="btn-ghost social-network-name" title="Show this resource's ties" onClick={()=>setSelected(`r${edge.target}`)}>{shown!.resources[edge.target]}</button></td><td title={edge.weight===null||edge.weight===undefined?undefined:String(edge.weight)}>{networkWeightText(edge.weight)}</td></tr>)}</tbody></table></div>
        {result.edges.length>20&&<div className="model-pagination"><button className="btn-ghost" disabled={page===0} onClick={()=>setPage(page-1)}>Previous</button><span>Page {page+1} of {Math.ceil(result.edges.length/20)}</span><button className="btn-ghost" disabled={(page+1)*20>=result.edges.length} onClick={()=>setPage(page+1)}>Next</button></div>}
      </>}
    </>}
  </section>;
}
