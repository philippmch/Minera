import { useEffect,useRef,useState } from "react";
import { captureVisualization,watchVisualizationTargets,type VisualizationDraft,type VisualizationTarget } from "../visualization-explanation";
import {prepareVisualizationDownload,type VisualizationDownloadFormat} from "../visualization-download";
import {downloadQueryBlob} from "../log-query";
import {openAtPart} from "./PageSections";

export function VisualizationExplain({dataset,busy,wholeLog=false,onUse}:{dataset:string;busy:boolean;/** Round LM-C147: the page is of a log, which the Event log downloads as a whole. */wholeLog?:boolean;onUse?:(draft:VisualizationDraft)=>void}) {
  const [targets,setTargets]=useState<VisualizationTarget[]>([]);const [selected,setSelected]=useState(0);const [pending,setPending]=useState<VisualizationDownloadFormat|"explain"|null>(null);const [error,setError]=useState<string|null>(null);const request=useRef<AbortController|null>(null);
  useEffect(()=>{
    const stop=watchVisualizationTargets(next=>setTargets(old=>old.length===next.length&&old.every((item,i)=>item.element===next[i].element&&item.title===next[i].title&&item.svgCount===next[i].svgCount)?old:next),()=>{request.current?.abort();request.current=null;setPending(null);setSelected(0);});
    return()=>{stop();request.current?.abort();request.current=null;};
  },[dataset]);
  useEffect(()=>{if(busy){request.current?.abort();request.current=null;setPending(null);}},[busy]);
  const capture=async(action:VisualizationDownloadFormat|"explain")=>{
    const target=targets[Math.min(selected,Math.max(0,targets.length-1))];if(!target||busy||pending)return;
    const controller=new AbortController();request.current=controller;setPending(action);setError(null);
    try{if(action==="explain"){const draft=await captureVisualization(target,dataset,controller.signal);if(request.current===controller&&!controller.signal.aborted)onUse?.(draft);}else{const result=await prepareVisualizationDownload(target,action,controller.signal);if(request.current===controller&&!controller.signal.aborted)downloadQueryBlob(result.blob,result.name);}}
    catch(cause){if(request.current===controller&&!controller.signal.aborted)setError(cause instanceof Error?cause.message:String(cause));}
    finally{if(request.current===controller){request.current=null;setPending(null);}}
  };
  const disabled=busy||pending!==null||!targets.length,svgAvailable=targets[Math.min(selected,Math.max(0,targets.length-1))]?.svgCount===1;
  return <section className="visualization-explain" aria-label="Visualization tools"><div className="visualization-explain-controls"><label className="filters-field"><span>Picture of</span><select value={Math.min(selected,Math.max(0,targets.length-1))} disabled={disabled} onChange={event=>{request.current?.abort();request.current=null;setPending(null);setSelected(Number(event.target.value));setError(null);}}>{targets.map((target,index)=><option key={index} value={index}>{target.title}</option>)}{!targets.length&&<option value={0}>Open a diagram, chart or table</option>}</select></label><button className="btn-ghost" disabled={disabled} onClick={()=>void capture("png")}>Download PNG</button><button className="btn-ghost" disabled={disabled||!svgAvailable} title={svgAvailable?"Stays sharp at any size":"Only for a part that is a single diagram"} onClick={()=>void capture("svg")}>Download SVG</button><button className="btn-ghost" disabled={disabled} onClick={()=>void capture("pdf")}>Download PDF</button>{onUse&&<button className="btn-ghost" disabled={disabled} onClick={()=>void capture("explain")}>Ask a model about it</button>}{pending&&<><span role="status">{pending==="explain"?"Rendering image…":"Preparing "+pending.toUpperCase()+"…"}</span><button className="btn-ghost" onClick={()=>{request.current?.abort();request.current=null;setPending(null);}}>Cancel rendering</button></>}</div><p>A picture of that part of the page as it is now, with its filters and zoom. SVG stays sharp at any size and can be edited, but is there for single diagrams only; PNG and PDF hold the part as an image.{onUse&&" Before a model is asked you see the picture and the question."}</p>{wholeLog&&<p>For the figures themselves, use Copy and Excel beside each table; for all cases and events, <a href="#/view/log" onClick={event=>{if(!event.ctrlKey&&!event.metaKey&&!event.shiftKey)openAtPart("Cases");}}>download the log as CSV, Excel or XES</a>.</p>}{error&&<div className="error-banner" role="alert">{error}</div>}</section>;
}
