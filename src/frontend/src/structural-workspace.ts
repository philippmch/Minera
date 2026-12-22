import { csvBlob } from "./download";
import { trieQuery,intervalTreeQuery,type TrieOptions,type IntervalTreeOptions } from "./api";
import { backendFetch } from "./backend-fetch";
import { isTrieResult,isTriePetriConversionResult,isIntervalTreeResult,type TrieResult,type TrieNode,type TriePetriConversionResult,type IntervalTreeResult } from "./types";
import { type ModelGraph } from "./model-graph";
import { computePetriLayout } from "./petri-layout";
import { cellText } from "./transformation-workspace";

export type StructuralMethod="trie"|"trie_petri"|"intervals";
export const STRUCTURAL_METHODS=[['trie','Prefix trie'],['trie_petri','Trie to Petri net'],['intervals','Open-path intervals']] as const;
export interface TrieForm {activity:string;limit:string;}
export interface IntervalForm {activity:string;startTime:string;endTime:string;epsilon:string;filter:boolean;source:string;target:string;point:boolean;pointValue:string;range:boolean;lower:string;upper:string;}
export const DEFAULT_TRIE:TrieForm={activity:"activity",limit:""};
/** The activity column of the open log when it is not the default "activity" (XES logs name it concept:name); undefined otherwise. */
export function structuralActivityKey(columns:readonly string[]):string|undefined {return !columns.includes("activity")&&columns.includes("concept:name")?"concept:name":undefined;}
export const DEFAULT_INTERVAL:IntervalForm={activity:"activity",startTime:"time:timestamp",endTime:"time:timestamp",epsilon:"0.00001",filter:false,source:"",target:"",point:false,pointValue:"0",range:false,lower:"0",upper:"0"};
function finite(text:string,label:string):number {const value=Number(text);if(!text.trim()||!Number.isFinite(value))throw new Error(`${label} must be a finite number.`);return value;}
export function trieOptions(form:TrieForm):TrieOptions {if(!form.activity)throw new Error("Trie activity field must not be empty.");const options:TrieOptions={trie_activity_key:form.activity};if(form.limit!==""){const n=finite(form.limit,"Path limit");if(!Number.isSafeInteger(n)||n<1)throw new Error("Path limit must be a positive safe integer, or empty for no limit.");options.trie_max_path_length=n;}return options;}
export function intervalOptions(form:IntervalForm):IntervalTreeOptions {
  if(!form.activity||!form.startTime||!form.endTime)throw new Error("Interval activity and timestamp fields must not be empty.");const epsilon=finite(form.epsilon,"Epsilon");if(epsilon<0)throw new Error("Epsilon must be non-negative.");
  const options:IntervalTreeOptions={interval_activity_key:form.activity,interval_start_timestamp_key:form.startTime,interval_timestamp_key:form.endTime,interval_epsilon:epsilon};
  if(form.filter){if(!form.source||!form.target)throw new Error("Activity pair requires two nonempty labels.");options.interval_filter_activity_couple=[form.source,form.target];}
  if(form.point)options.interval_query_point=finite(form.pointValue,"Query point");if(form.range){options.interval_query_start=finite(form.lower,"Range start");options.interval_query_end=finite(form.upper,"Range end");}intervalTreeQuery(options);return options;
}
export interface StructuralCase {index:number;case_id:string;event_count:number;}
export interface StructuralRun {family:"STRUCTURAL_TRANSFORMATION";source_id:string;activity_key:string;cases:StructuralCase[];result:TrieResult|TriePetriConversionResult|IntervalTreeResult;trie:TrieResult|null;pnml:string|null;data_json:string;report_json:string;}
export interface TrieRow {id:string;parent:string|null;path:string[];node:TrieNode;}
export function trieRows(trie:TrieResult):TrieRow[] {const rows:TrieRow[]=[];const stack:TrieRow[]=[{id:"root",parent:null,path:[],node:trie.root}];while(stack.length){const row=stack.pop()!;rows.push(row);for(let i=row.node.children.length-1;i>=0;i--){const node=row.node.children[i];stack.push({id:row.id+"/"+i,parent:row.id,path:[...row.path,node.label],node});}}return rows;}
function consistentTrie(trie:TrieResult,cases:StructuralCase[]):boolean {const rows=trieRows(trie);return trie.input_traces===cases.length&&rows.length===trie.node_count&&rows.filter(row=>row.node.final).length===trie.distinct_variants&&trie.root.depth===0&&rows.every(row=>row.node.depth===row.path.length);}
export function isStructuralRun(value:unknown):value is Omit<StructuralRun,"data_json"|"report_json"> {
  if(!value||typeof value!=="object")return false;const r=value as Partial<StructuralRun>;
  if(r.family!=="STRUCTURAL_TRANSFORMATION"||typeof r.source_id!=="string"||!r.source_id||typeof r.activity_key!=="string"||!r.activity_key||!Array.isArray(r.cases)||!r.cases.every((c,i)=>!!c&&c.index===i&&typeof c.case_id==="string"&&Number.isSafeInteger(c.event_count)&&c.event_count>=0))return false;
  if(isTrieResult(r.result))return r.pnml===null&&r.trie===null&&consistentTrie(r.result,r.cases);
  if(isTriePetriConversionResult(r.result))return typeof r.pnml==="string"&&r.pnml.includes("<pnml")&&isTrieResult(r.trie)&&consistentTrie(r.trie,r.cases);
  if(!isIntervalTreeResult(r.result)||r.trie!==null||r.pnml!==null)return false;return r.result.intervals.every(interval=>{const c=r.cases![interval.trace_index];return !!c&&c.case_id===interval.case_id&&interval.target_event_index<c.event_count;});
}
export async function requestStructural(method:StructuralMethod,sourceId:string,options:TrieOptions|IntervalTreeOptions,signal?:AbortSignal):Promise<StructuralRun> {
  if(!sourceId)throw new Error("Refresh the structural source first.");const query=new URLSearchParams(method==="intervals"?intervalTreeQuery(options as IntervalTreeOptions):trieQuery(options as TrieOptions));query.set("source_id",sourceId);query.set("include_source","true");const route=method==="trie"?"trie":method==="trie_petri"?"trie-to-petri":"interval-tree";
  const response=await backendFetch(`/api/${route}?${query}`,{...(signal?{signal}:{})});const raw=await response.text();let value:unknown;try{value=JSON.parse(raw);}catch{throw new Error("The backend returned invalid structural JSON.");}if(value&&typeof value==="object"&&"error"in value)throw new Error(String((value as {error:unknown}).error));if(!response.ok)throw new Error(`Structural transformation returned ${response.status}.`);if(!isStructuralRun(value))throw new Error("The backend returned an invalid structural result.");if(value.source_id!==sourceId)throw new Error("The source log changed; refresh the structural source.");const family=method==="trie"?"LOG_TO_TRIE":method==="trie_petri"?"TRIE_CONVERSION":"LOG_TO_INTERVAL_TREE";if(value.result.family!==family)throw new Error("The backend returned a different structural method.");
  const key=method==="intervals"?(options as IntervalTreeOptions).interval_activity_key:(options as TrieOptions).trie_activity_key;if(value.activity_key!==(key??"activity"))throw new Error("The backend returned a different activity selector.");return {...value,data_json:raw,report_json:`{"family":"STRUCTURAL_REPORT","request":${JSON.stringify({method,source_id:sourceId,options})},"response":${raw}}`};
}
export function trieGraph(trie:TrieResult):ModelGraph {const rows=trieRows(trie);return {nodes:rows.map(row=>({id:row.id,label:row.parent===null?"Root":row.node.label||"(empty label)",start:row.parent===null,end:row.node.final,detail:`Depth ${row.node.depth}${row.node.final?" · terminal":""}`})),edges:rows.filter(row=>row.parent!==null).map(row=>({id:row.id,source:row.parent!,target:row.id,label:"",value:1,directed:true}))};}
export function structuralPetriLayout(run:StructuralRun) {if(run.result.family!=="TRIE_CONVERSION")throw new Error("This result has no Petri net.");return computePetriLayout(run.result,{activities:run.result.activities.map(name=>({name}))});}
export function structuralPnml(run:StructuralRun):File {if(!run.pnml)throw new Error("This result has no PNML.");return new File([run.pnml],"minera-trie.pnml",{type:"application/xml"});}
/** The replay selector for checking the trie model; undefined keeps the cached source's own activity projection (CSV logs have no concept:name attribute). */
export function structuralReplayKey(run:StructuralRun):string|undefined {return run.activity_key==="activity"||run.activity_key==="concept:name"?undefined:run.activity_key;}
export type IntervalView="all"|"point"|"range"|"either";
export function intervalIndices(result:IntervalTreeResult,view:IntervalView):number[] {const matches=new Set(view==="point"?result.point_matches:view==="range"?result.range_matches:[...(result.point_matches??[]),...(result.range_matches??[])]);return result.intervals.map((_,i)=>i).filter(i=>view==="all"||matches.has(i));}
export function epochText(value:number):string {const date=new Date(value*1000);return Number.isFinite(date.getTime())?date.toISOString():String(value);}
export function intervalTimeline(result:IntervalTreeResult,indices:number[]) {let min=Infinity,max=-Infinity;for(const interval of result.intervals){min=Math.min(min,interval.start);max=Math.max(max,interval.end);}if(!Number.isFinite(min)){min=0;max=1;}const span=max-min;const x=(value:number)=>250+(span?(Number.isFinite(span)?(value-min)/span:(value/2-min/2)/(max/2-min/2)):0.5)*700;const point=new Set(result.point_matches),range=new Set(result.range_matches);return {min,max,x,width:1000,height:Math.max(150,indices.length*38+100),rows:indices.map((index,i)=>({index,interval:result.intervals[index],left:x(result.intervals[index].start),right:x(result.intervals[index].end),y:65+i*38,point:point.has(index),range:range.has(index)})),queryPoint:result.point_query!==undefined&&result.point_query>=min&&result.point_query<=max?x(result.point_query):null};}
export function structuralCsv(run:StructuralRun):Blob {
  let columns:string[],rows:unknown[][];
  if(run.result.family==="LOG_TO_TRIE"){columns=["node_id","parent_id","label","depth","terminal","children","path_json"];rows=trieRows(run.result).map(row=>[row.id,row.parent,row.node.label,row.node.depth,row.node.final,row.node.children.length,JSON.stringify(row.path)]);}
  else if(run.result.family==="TRIE_CONVERSION"){const net=run.result;columns=["transition_index","activity_index","activity","silent","inputs_json","outputs_json"];rows=net.transitions.map((t,i)=>[i,t.activity,t.activity===null?null:net.activities[t.activity],t.activity===null,JSON.stringify(t.inputs),JSON.stringify(t.outputs)]);}
  else {const result=run.result,point=new Set(result.point_matches),range=new Set(result.range_matches);columns=["interval_index","trace_index","case_id","source_event_index","target_event_index","source_activity","target_activity","start","end","point_match","range_match"];rows=result.intervals.map((interval,i)=>[i,interval.trace_index,interval.case_id,interval.source_event_index,interval.target_event_index,interval.source_activity,interval.target_activity,interval.start,interval.end,result.point_query===undefined?null:point.has(i),result.range_query===undefined?null:range.has(i)]);}
  const quote=(value:unknown)=>'"'+cellText(value).replaceAll('"','""')+'"';return csvBlob([[columns,...rows].map(row=>row.map(quote).join(",")).join("\r\n")+"\r\n"]);
}
