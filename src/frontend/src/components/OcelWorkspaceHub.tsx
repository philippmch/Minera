import { useEffect,useMemo,useState } from "react";
import { type OcelDiscoveryResult } from "../types";
import { type OcelDiscoveryOptions } from "../api";
import { OcelExplorer } from "./OcelExplorer";
import { identityKey } from "../app-logic";
import { OcelAnalysisWorkspace } from "./OcelAnalysisWorkspace";
import { OcelInShort } from "./OcelInShort";
import { OcelOverview } from "./OcelOverview";
import { OcelPreparationWorkspace } from "./OcelPreparationWorkspace";
import { sharedObjectTypes } from "../ocel-preparation";
import { OcelExecutionWorkspace } from "./OcelExecutionWorkspace";
import { OcelIoWorkspace } from "./OcelIoWorkspace";
import { ocelOverview } from "../ocel-overview";
import type { OcelOpenThen } from "../ocel-in-short-help";
import { objectTypeLogFile } from "../ocel-object-type-log";

const MOST_TYPE_BUTTONS=10;
const caption=(t:{type:string;objects:number})=>`${t.type} · ${t.objects.toLocaleString("en-US")} ${t.objects===1?"case":"cases"}`;
/**
 * The object types an object-centric log holds, each offered as a classic event log whose cases are that type's
 * objects: the step most analyses of such a log start with (an order's process, an item's process), which otherwise
 * sat in Prepare as a typed form. The types come from the object-centric DFG discovered on open and stay while
 * another model is shown.
 */
function ObjectTypeLogs({result,file,busy,pending,error,open}:{result:OcelDiscoveryResult;file:File|null;busy:boolean;pending:string|null;error:string|null;open:(type:string)=>void}) {
  const seen=useMemo(()=>ocelOverview(result)?.types.map(t=>({type:t.type,objects:t.objects}))??null,[result]);
  const [kept,setKept]=useState<{file:File|null;types:{type:string;objects:number}[]}>({file:null,types:[]});
  const [picked,setPicked]=useState("");
  useEffect(()=>{if(seen&&seen.length)setKept({file,types:seen});},[seen,file]);
  const types=seen&&seen.length?seen:kept.file===file?kept.types:[];
  if(!file||!types.length)return null;
  // Round OL: a button each took three rows above every page for an ERP system's 24 types.
  const listed=types.length>MOST_TYPE_BUTTONS;const chosen=types.some(t=>t.type===picked)?picked:types[0].type;
  return <div className="ocel-type-logs" aria-label="Analyze one object type">
    <p>Analyze one kind of object as a regular event log, with each object as a case: its process map, timing, conformance and the other views.</p>
    <div className="query-actions">{listed?<><select aria-label="Object type to analyze" value={chosen} disabled={busy||pending!==null} onChange={e=>setPicked(e.target.value)}>{types.map(t=><option key={t.type} value={t.type}>{caption(t)}</option>)}</select><button className="btn-ghost" disabled={busy||pending!==null} onClick={()=>open(chosen)}>Open as an event log</button></>:types.map(t=><button key={t.type} className="btn-ghost" disabled={busy||pending!==null} onClick={()=>open(t.type)}>{caption(t)}</button>)}{pending!==null&&<span role="status">Making a log of the {pending} objects…</span>}</div>
    {error&&<div className="error-banner" role="alert">{error}</div>}
  </div>;
}
// Tabs, not buttons: the selected one keeps its size, so the row does not jump.
const HUB_TABS=[["models","Object-centric process models"],["analysis","Objects & events overview"],["preparation","Prepare object-centric data"],["execution","Compare & simulate OCEL"],["io","Import & export OCEL"]] as const;
export function OcelWorkspaceHub({result,file,busy,onDiscover,onOpen,onOpenObjectType}:{result:OcelDiscoveryResult;file:File|null;busy:boolean;onDiscover:(options:OcelDiscoveryOptions)=>void;onOpen?:(file:File)=>void;onOpenObjectType?:(log:File,type:string,then?:OcelOpenThen)=>void}) {
  const overview=useMemo(()=>ocelOverview(result),[result]);const objectTypes=useMemo(()=>overview?.types.map(t=>t.type)??[],[overview]);const sharedTypes=useMemo(()=>sharedObjectTypes(overview?.types??[]),[overview]);const totals=useMemo(()=>overview?{events:overview.events,objects:overview.objects}:null,[overview]);const [group,setGroup]=useState<"models"|"analysis"|"preparation"|"execution"|"io">("models");useEffect(()=>setGroup("models"),[file]);
  const [pending,setPending]=useState<string|null>(null);const [error,setError]=useState<string|null>(null);
  useEffect(()=>{setPending(null);setError(null);},[file]);
  const open=async(type:string,then?:OcelOpenThen)=>{if(!file||!onOpenObjectType)return;setPending(type);setError(null);try{const log=await objectTypeLogFile(file,type);onOpenObjectType(log,type,then);}catch(cause){setError(`Could not make a log of the ${type} objects: ${cause instanceof Error?cause.message:String(cause)}`);}finally{setPending(null);}};
  return <><section className="panel ocel-workspace-hub"><div className="tabs ocel-hub-tabs" role="tablist" aria-label="Object-centric workspace">{HUB_TABS.map(([id,label])=><button key={id} type="button" role="tab" aria-selected={group===id} className={group===id?"tab active":"tab"} onClick={()=>setGroup(id)}>{label}</button>)}</div>{onOpenObjectType&&<ObjectTypeLogs result={result} file={file} busy={busy} pending={pending} error={error} open={type=>void open(type)}/>}</section>{group==="models"&&<OcelInShort file={file} result={result} overview={overview} busy={busy||pending!==null} pending={pending} onOpen={onOpenObjectType&&((type,then)=>void open(type,then))}/>}{group==="models"?<OcelExplorer key={identityKey(file)} result={result} busy={busy} onDiscover={onDiscover}/>:group==="analysis"?<><OcelOverview result={result} file={file} onOpen={busy?undefined:onOpen}/><details className="ocel-analysis-more"><summary>Feature matrices, statistics, descriptions and object graphs</summary><OcelAnalysisWorkspace file={file} busy={busy}/></details></>:group==="preparation"?<OcelPreparationWorkspace sharedTypes={sharedTypes} file={file} busy={busy} objectTypes={objectTypes} totals={totals} onOpen={onOpen??(()=>{})}/>:group==="execution"?<OcelExecutionWorkspace file={file} busy={busy} onOpen={onOpen??(()=>{})}/>:<OcelIoWorkspace file={file} busy={busy} initialMode="export" onOpen={onOpen??(()=>{})}/>}</>;
}
