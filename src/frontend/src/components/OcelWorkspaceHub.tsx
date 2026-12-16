import { useEffect,useMemo,useState } from "react";
import { type OcelDiscoveryResult } from "../types";
import { type OcelDiscoveryOptions } from "../api";
import { OcelExplorer } from "./OcelExplorer";
import { identityKey } from "../app-logic";
import { OcelAnalysisWorkspace } from "./OcelAnalysisWorkspace";
import { OcelOverview } from "./OcelOverview";
import { OcelPreparationWorkspace } from "./OcelPreparationWorkspace";
import { OcelExecutionWorkspace } from "./OcelExecutionWorkspace";
import { OcelIoWorkspace } from "./OcelIoWorkspace";
import { ocelOverview } from "../ocel-overview";
import { objectTypeLogFile } from "../ocel-object-type-log";

/**
 * The object types an object-centric log holds, each offered as a classic event log whose cases are that type's
 * objects: the step most analyses of such a log start with (an order's process, an item's process), which otherwise
 * sat in Prepare as a typed form. The types come from the object-centric DFG discovered on open and stay while
 * another model is shown.
 */
function ObjectTypeLogs({result,file,busy,onOpen}:{result:OcelDiscoveryResult;file:File|null;busy:boolean;onOpen:(log:File,type:string)=>void}) {
  const seen=useMemo(()=>ocelOverview(result)?.types.map(t=>({type:t.type,objects:t.objects}))??null,[result]);
  const [kept,setKept]=useState<{file:File|null;types:{type:string;objects:number}[]}>({file:null,types:[]});
  const [pending,setPending]=useState<string|null>(null);const [error,setError]=useState<string|null>(null);
  useEffect(()=>{setPending(null);setError(null);},[file]);
  useEffect(()=>{if(seen&&seen.length)setKept({file,types:seen});},[seen,file]);
  const types=seen&&seen.length?seen:kept.file===file?kept.types:[];
  if(!file||!types.length)return null;
  const open=async(type:string)=>{setPending(type);setError(null);try{const log=await objectTypeLogFile(file,type);onOpen(log,type);}catch(cause){setError(`Could not make a log of the ${type} objects: ${cause instanceof Error?cause.message:String(cause)}`);}finally{setPending(null);}};
  return <div className="ocel-type-logs" aria-label="Analyze one object type">
    <p>Analyze one kind of object as a regular event log, with each object as a case: its process map, timing, conformance and the other views.</p>
    <div className="query-actions">{types.map(t=><button key={t.type} className="btn-ghost" disabled={busy||pending!==null} onClick={()=>void open(t.type)}>{t.type} · {t.objects.toLocaleString("en-US")} {t.objects===1?"case":"cases"}</button>)}{pending!==null&&<span role="status">Making a log of the {pending} objects…</span>}</div>
    {error&&<div className="error-banner" role="alert">{error}</div>}
  </div>;
}
export function OcelWorkspaceHub({result,file,busy,onDiscover,onOpen,onOpenObjectType}:{result:OcelDiscoveryResult;file:File|null;busy:boolean;onDiscover:(options:OcelDiscoveryOptions)=>void;onOpen?:(file:File)=>void;onOpenObjectType?:(log:File,type:string)=>void}) {
  const objectTypes=useMemo(()=>ocelOverview(result)?.types.map(t=>t.type)??[],[result]);const [group,setGroup]=useState<"models"|"analysis"|"preparation"|"execution"|"io">("models");useEffect(()=>setGroup("models"),[file]);return <><section className="panel ocel-workspace-hub"><div className="query-actions"><button className={group==="models"?"btn-open":"btn-ghost"} onClick={()=>setGroup("models")}>Object-centric process models</button><button className={group==="analysis"?"btn-open":"btn-ghost"} onClick={()=>setGroup("analysis")}>Objects & events overview</button><button className={group==="preparation"?"btn-open":"btn-ghost"} onClick={()=>setGroup("preparation")}>Prepare object-centric data</button><button className={group==="execution"?"btn-open":"btn-ghost"} onClick={()=>setGroup("execution")}>Compare & simulate OCEL</button><button className={group==="io"?"btn-open":"btn-ghost"} onClick={()=>setGroup("io")}>Import & export OCEL</button></div>{onOpenObjectType&&<ObjectTypeLogs result={result} file={file} busy={busy} onOpen={onOpenObjectType}/>}</section>{group==="models"?<OcelExplorer key={identityKey(file)} result={result} busy={busy} onDiscover={onDiscover}/>:group==="analysis"?<><OcelOverview result={result} file={file}/><details className="ocel-analysis-more"><summary>Feature matrices, statistics, descriptions and object graphs</summary><OcelAnalysisWorkspace file={file} busy={busy}/></details></>:group==="preparation"?<OcelPreparationWorkspace file={file} busy={busy} objectTypes={objectTypes} onOpen={onOpen??(()=>{})}/>:group==="execution"?<OcelExecutionWorkspace file={file} busy={busy} onOpen={onOpen??(()=>{})}/>:<OcelIoWorkspace file={file} busy={busy} initialMode="export" onOpen={onOpen??(()=>{})}/>}</>;
}
