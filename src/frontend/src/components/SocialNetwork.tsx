import { useEffect,useMemo,useRef,useState } from "react";
import { requestOrganizationalSna } from "../api";
import { type OrganizationalSnaResult } from "../types";
import { NETWORK_LINES,SOCIAL_NETWORK_VARIANTS,defaultSocialNetwork,networkTieCases,networkTieText,networkWeightMeaning,socialNetworkOptions,type NetworkTieCases,type SocialNetworkSettings } from "../social-network-options";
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

/** Round LM-C72: a weight that is a share of the handovers or cases as a percentage ("18.8%"; four decimals said 0.1875). */
export function networkShareText(weight:unknown):string{
  const value=weight===null||weight===undefined?NaN:Number(weight);
  return Number.isFinite(value)?`${value===0||value>=0.01?(value*100).toFixed(1):(value*100).toPrecision(2)}%`:networkWeightText(weight);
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
  if(missing)return `This log has no “${missing[1]}” field. Enter the field that names who did the work under More settings.`;
  return message;
}

/** What a network without a single tie means, in words: the reference fails
 * there (np.max of nothing), and the server says so. */
export function emptyNetworkText(result:Pick<OrganizationalSnaResult,"resources"|"diagnostics">):string{
  if(!/zero-size array/.test(result.diagnostics.message))return result.diagnostics.message;
  return result.resources.length===1
    ?`Only “${result.resources[0]}” worked on the cases shown, so there is nobody to connect. Take a filter off, or keep the cases of several people.`
    :"Nobody in the cases shown is connected by this metric. Try another metric, or take a filter off.";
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

/** Round LM-C47: a resource's ties in words, strongest first ("→ “Kaya” 307 · ← “Kaya” 197"), at most `limit`. */
export function resourceTiesText(result:Pick<OrganizationalSnaResult,"edges"|"directed">,names:readonly string[],index:number,limit=6,weightText:(weight:unknown)=>string=networkWeightText):string {
  const ties=result.edges.filter(edge=>edge.source===index||edge.target===index)
    .sort((a,b)=>Math.abs(Number(b.weight??0))-Math.abs(Number(a.weight??0)));
  const text=ties.slice(0,limit).map(edge=>{
    if(edge.source===index&&edge.target===index)return `with themselves ${weightText(edge.weight)}`;
    const other=names[edge.source===index?edge.target:edge.source];
    return `${result.directed?(edge.source===index?"→ ":"← "):""}“${other}” ${weightText(edge.weight)}`;
  });
  return text.join(" · ")+(ties.length>limit?` · ${ties.length-limit} more in the table below`:"");
}

export function SocialNetwork({ available,mining,resourceKey,buildOnOpen=true,fileBase,knownResources,onKeepResource,onKeepTie }: {available:boolean;mining:boolean;resourceKey?:string;
  /** Round LM-C47: the log's resources as the filters name them; only these get Keep / Leave out. */
  knownResources?:readonly string[];
  /** Round LM-C47: keep only the cases a resource worked on, or leave them out (the Resources view's own action). */
  onKeepResource?:(name:string,keep:boolean)=>void;
  /** Round LM-C47: keep only the cases a tie stands for (a handover, or two people on one case), or leave them out. */
  onKeepTie?:(kind:NetworkTieCases,from:string,to:string,keep:boolean)=>void;
  /** Round LM-C14: the workbook's file name start ("orders - filtered"); no Copy/Excel without it. */
  fileBase?:string;
  /** False when the log records no resources: the network waits for a field. */
  buildOnOpen?:boolean}) {
  const [settings,setSettings]=useState(()=>defaultSocialNetwork(resourceKey));
  // A new session starts the resource field at its own resource key.
  useEffect(()=>{setSettings(old=>({...old,resource:defaultSocialNetwork(resourceKey).resource}));},[resourceKey]);
  const [result,setResult]=useState<OrganizationalSnaResult|null>(null);
  // Round LM-C47: the settings the shown network was built with (what its ties stand for).
  const [built,setBuilt]=useState<SocialNetworkSettings|null>(null);
  const [error,setError]=useState<string|null>(null);const [pending,setPending]=useState(false);
  const [listed,setListed]=useState(false);const [selected,selectResource]=useState<string|undefined>();const [page,setPage]=useState(0);
  // Round LM-C47: picking a person (on the graph or in the table) shows their ties in the table, from its first page.
  const setSelected=(id:string|undefined)=>{selectResource(id);setPage(0);};
  const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>{request.current?.abort();request.current=null;},[]);
  useEffect(()=>{if(!available || mining){request.current?.abort();request.current=null;setResult(null);setPending(false);setError(null);}},[available,mining]);
  const change=(key:keyof SocialNetworkSettings,value:string|boolean)=>{setSettings(old=>({...old,[key]:value}));setResult(null);setError(null);setSelected(undefined);};
  const run=async()=>{
    if(!available || mining || pending)return;
    let options;try{options=socialNetworkOptions(settings);}catch(cause){setError(cause instanceof Error?cause.message:String(cause));return;}
    const controller=new AbortController();request.current?.abort();request.current=controller;setPending(true);setResult(null);setError(null);
    try{const next=await requestOrganizationalSna({...options,sna_skip_missing_resources:true},controller.signal);if(request.current===controller && !controller.signal.aborted){setResult(next);setBuilt(settings);setPage(0);setSelected(undefined);}}
    catch(cause){if(request.current===controller && !controller.signal.aborted)setError(socialNetworkError(cause instanceof Error?cause.message:String(cause)));}
    finally{if(request.current===controller){request.current=null;setPending(false);}}
  };
  const raw=result;
  const shown=useMemo(()=>raw?{...raw,resources:plainResourceNames(raw.resources)}:null,[raw]);
  // Round LM-C72: handovers and shared cases weigh a share: read as percent everywhere but in the downloads.
  const shares=!!built&&!built.normalize&&networkTieCases(built,built.resource.trim())!==null;
  const weightText=shares?networkShareText:networkWeightText;
  // Round QL: what somebody passes on to themselves was the longest part of the picture and 13 of the first 14 rows of its table, and says nothing of who works with whom.
  const [withSelf,setWithSelf]=useState(false),toSelf=useMemo(()=>result?.edges.filter(edge=>edge.source===edge.target)??[],[result]),others=(result?.edges.length??0)-toSelf.length,leavesSelf=!withSelf&&toSelf.length>0&&others>0;
  const graph=useMemo(()=>shown?socialNetworkGraph(leavesSelf?{...shown,edges:shown.edges.filter(edge=>edge.source!==edge.target)}:shown,shares?networkShareText:undefined):null,[shown,shares,leavesSelf]);
  // Strongest ties first; the entry number keeps the native order.
  const ranked=useMemo(()=>result?result.edges.map((edge,index)=>({edge,index})).filter(({edge})=>!leavesSelf||edge.source!==edge.target).sort((a,b)=>Math.abs(Number(b.edge.weight??0))-Math.abs(Number(a.edge.weight??0))||a.index-b.index):[],[result,leavesSelf]);
  // The handover network builds on its own the first time the view opens.
  const opened=useRef(false);
  useEffect(()=>{if(buildOnOpen&&available&&!mining&&!opened.current){opened.current=true;void run();}},[available,mining]);
  const resource=selected&&shown?shown.resources[Number(selected.slice(1))]:undefined;
  const known=useMemo(()=>new Set(knownResources??[]),[knownResources]);
  const tieKind=built&&onKeepTie?networkTieCases(built,resourceKey):null;
  const rows=selected?ranked.filter(({edge})=>`r${edge.source}`===selected||`r${edge.target}`===selected):ranked;
  const keepsTie=(from:string|undefined,to:string|undefined)=>tieKind!==null&&from!==undefined&&to!==undefined&&known.has(from)&&known.has(to);
  return <section className="panel social-network-section">
    <div className="panel-head"><h2>Who works with whom</h2></div>
    {!available&&<p className="model-empty">Open a CSV or XES log to build a social network. Saved JSON exports retain their aggregate resource tables.</p>}
    <form onSubmit={event=>{event.preventDefault();void run();}}><fieldset className="social-network-controls" disabled={!available||mining||pending}>
      <label className="filters-field"><span>The lines show</span><select value={settings.variant} onChange={event=>change("variant",event.target.value)}>{SOCIAL_NETWORK_VARIANTS.filter(({id})=>NETWORK_LINES[id]).map(variant=><option key={variant.id} value={variant.id}>{NETWORK_LINES[variant.id]}</option>)}<optgroup label="Reading the log as a table">{SOCIAL_NETWORK_VARIANTS.filter(({id})=>!NETWORK_LINES[id]).map(variant=><option key={variant.id} value={variant.id}>{variant.label}</option>)}</optgroup></select></label>
      <details><summary>More settings</summary><div className="social-network-fields">
        <label className="filters-field"><span>Column with the steps</span><input value={settings.activity} onChange={event=>change("activity",event.target.value)} /></label>
        <label className="filters-field"><span>Column with who did them</span><input value={settings.resource} onChange={event=>change("resource",event.target.value)} /></label>
        {["handover_pandas","working_together_pandas","subcontracting_pandas"].includes(settings.variant)&&<label className="filters-field"><span>Column with the case</span><input value={settings.caseId} onChange={event=>change("caseId",event.target.value)} /></label>}
        {(settings.variant.startsWith("handover")||settings.variant.startsWith("subcontracting"))&&<label className="filters-field" title="0: only work passed on directly counts. 0.5: with one step in between it counts half, with two a quarter"><span>What a step in between leaves of a tie (0 to 1)</span><input type="number" min="0" max="1" step="0.05" value={settings.beta} onChange={event=>change("beta",event.target.value)} /></label>}
        {settings.variant.startsWith("subcontracting")&&<label className="filters-field"><span>Steps until the work comes back</span><input type="number" min="1" max="10000" value={settings.gap} onChange={event=>change("gap",event.target.value)} /></label>}
        <label className="social-network-check"><input type="checkbox" checked={settings.normalize} onChange={event=>change("normalize",event.target.checked)} />As shares of the strongest tie, not numbers</label>
      </div></details>
      <button className="btn-open" type="submit">Draw the network</button>
    </fieldset></form>
    {pending&&<div className="model-graph-note" role="status">Drawing the network… <button className="btn-ghost" onClick={()=>{request.current?.abort();request.current=null;setPending(false);}}>Cancel</button></div>}
    {error&&<div className="error-banner" role="alert">{error}</div>}
    {result&&<>
      {toSelf.length>0&&others>0&&<label className="query-check"><input type="checkbox" checked={withSelf} onChange={event=>{setWithSelf(event.target.checked);setPage(0);}} /> Include {tieKind==="handover"?"work somebody passes to themselves":"ties of somebody with themselves"}</label>}
      {(()=>{const top=ranked[0]?.edge;const meaning=top&&shown?networkWeightMeaning(built?networkTieCases(built,built.resource.trim()):null,built,shown.resources[top.source],shown.resources[top.target],top.weight):null;return meaning&&<p className="model-graph-note">{meaning}</p>;})()}
      {!result.diagnostics.computed&&<p className="model-empty">{emptyNetworkText(result)}</p>}
      {result.diagnostics.output_truncated&&<p className="model-graph-note">{/^showing the /.test(result.diagnostics.message)?`This log has more people than the network can show clearly: ${result.diagnostics.message.replace(/\d{4,}/g,n=>Number(n).toLocaleString("en-US"))}.`:`The native output reached its resource/edge limit: ${result.diagnostics.message}`}</p>}
      {graph&&<ModelGraph graph={graph} title={NETWORK_LINES[result.variant]??SOCIAL_NETWORK_VARIANTS.find(item=>item.id===result.variant)?.label??"Network"} heading="h3" style="network" {...(shares?{minimumLabel:"Ties of at least (%)",minimumScale:100}:{})} selected={selected} onSelect={setSelected} actions={<button className="btn-ghost" onClick={()=>downloadModelJson(result,"minera-social-network.json")}>Download JSON</button>} />}
      {resource!==undefined&&<div className="model-resource-inspector"><h3>{resource}</h3>
        <p>{resourceTiesText(result,shown!.resources,Number(selected!.slice(1)),6,weightText)||"No ties for this metric."}</p>
        {onKeepResource&&known.has(resource)&&known.size>1&&<div className="query-actions">
          <button type="button" className="btn-ghost" disabled={mining} title={`Keep only the cases “${resource}” worked on`} onClick={()=>onKeepResource(resource,true)}>Keep the cases “{resource}” worked on</button>
          <button type="button" className="btn-ghost" disabled={mining} title={`Leave out the cases “${resource}” worked on`} onClick={()=>onKeepResource(resource,false)}>Leave them out</button>
        </div>}</div>}
      {!result.edges.length?result.diagnostics.computed&&<p className="model-empty">No relationships for this metric. Try another metric or check the resource field and event sequences.</p>:<>
        <details className="social-network-ties" open={selected!==undefined||listed} onToggle={event=>{if(selected===undefined)setListed(event.currentTarget.open);}}><summary>{resource===undefined?`Every tie as a table (${rows.length.toLocaleString("en-US")})`:`The ties of “${resource}” as a table (${rows.length.toLocaleString("en-US")})`}</summary>
        {fileBase!==undefined&&<div className="query-actions social-network-export"><TableExport file={`${fileBase} - resource network`} label="every tie of the network with its weight" tables={()=>[networkTable(result,shown!.resources,SOCIAL_NETWORK_VARIANTS.find(item=>item.id===result.variant)?.label??"Network")]} /></div>}
        {resource!==undefined&&<p className="model-graph-note">The ties of “{resource}” ({rows.length.toLocaleString("en-US")} of {result.edges.length.toLocaleString("en-US")}). <button type="button" className="btn-ghost" onClick={()=>setSelected(undefined)}>Show every tie</button></p>}
        <div className="model-table-wrap"><table className="activity-table"><thead><tr><th title="Strongest first">#</th><th>From</th><th>To</th><th>{shares?"Share":"Weight"}</th>{tieKind&&<th aria-label="Filter" />}</tr></thead><tbody>{rows.slice(page*20,page*20+20).map(({edge,index},at)=><tr key={index}><td>{(page*20+at+1).toLocaleString("en-US")}</td><td><button className="btn-ghost social-network-name" title="Show this resource's ties" onClick={()=>setSelected(`r${edge.source}`)}>{shown!.resources[edge.source]}</button></td><td><button className="btn-ghost social-network-name" title="Show this resource's ties" onClick={()=>setSelected(`r${edge.target}`)}>{shown!.resources[edge.target]}</button></td><td title={edge.weight===null||edge.weight===undefined?undefined:String(edge.weight)}>{weightText(edge.weight)}</td>{tieKind&&<td className="attribute-breakdown-actions">{keepsTie(shown!.resources[edge.source],shown!.resources[edge.target])&&(()=>{const from=shown!.resources[edge.source],to=shown!.resources[edge.target],text=networkTieText(tieKind,from,to);return <>
          <button type="button" className="btn-ghost" disabled={mining} title={`Keep only the ${text}`} aria-label={`Keep the ${text}`} onClick={()=>onKeepTie!(tieKind,from,to,true)}>Keep</button>
          <button type="button" className="btn-ghost" disabled={mining} title={`Leave out the ${text}`} aria-label={`Leave out the ${text}`} onClick={()=>onKeepTie!(tieKind,from,to,false)}>Leave out</button></>;})()}</td>}</tr>)}</tbody></table></div>
        {rows.length>20&&<div className="model-pagination"><button className="btn-ghost" disabled={page===0} onClick={()=>setPage(page-1)}>Previous</button><span>Page {page+1} of {Math.ceil(rows.length/20)}</span><button className="btn-ghost" disabled={(page+1)*20>=rows.length} onClick={()=>setPage(page+1)}>Next</button></div>}
        </details>
      </>}
    </>}
  </section>;
}
