import { csvBlob,serverCsvBlob } from "./download";
import { logConversionQuery,logUtilityQuery,type LogConversionOptions,type LogConversionSelector,type LogUtilityOptions } from "./api";
import { backendFetch } from "./backend-fetch";
import { isLogConversionResult,isLogUtilityResult,type LogConversionResult,type LogUtilityResult,type LogConversionLog,type LogUtilityLog,type LogConversionGraph } from "./types";
import { exactList,cellText,deferredXes,madeLog,type ExactList } from "./transformation-workspace";

export type PreparationMethod="conversion"|"utilities";
export const CONVERSION_METHODS=[['to_event_log','Event log'],['to_event_stream','Event stream'],['to_data_frame','Event table'],['to_nx','Attributed graph'],['df_to_event_log_1v','One trace per variant'],['df_to_event_log_nv','All traces by variant']] as const;
export const UTILITY_METHODS=[['split_train_test','Training/test split'],['fixed_prefixes','Fixed-length prefixes'],['all_prefixes','All prefixes'],['until_activity','Cases before an activity'],['to_activities','Cases before selected activities'],['feature_selection','Select attributes']] as const;
export interface ConversionForm {variant:LogConversionSelector;includeCases:boolean;prefix:string;caseId:string;postprocess:boolean;deepCopy:boolean;compress:boolean;lazy:boolean;graphCaseId:string;directlyFollows:boolean;caseNodes:ExactList;eventNodes:ExactList;returnVariants:boolean;maximumVariants:string;maximumRows:string;maximumNodes:string;maximumEdges:string;}
export function defaultConversionForm():ConversionForm {return {variant:"to_data_frame",includeCases:true,prefix:"case:",caseId:"case:concept:name",postprocess:false,deepCopy:true,compress:false,lazy:false,graphCaseId:"concept:name",directlyFollows:true,caseNodes:{mode:"native",text:"[]"},eventNodes:{mode:"native",text:"[]"},returnVariants:false,maximumVariants:"100000",maximumRows:"1000000",maximumNodes:"200000",maximumEdges:"400000"};}
export interface UtilityForm {variant:NonNullable<LogUtilityOptions["variant"]>;percentage:string;seed:string;length:string;activity:string;activityKey:string;timestamp:string;activities:string;minimum:string;maximum:string;allAttributes:boolean;mandatory:ExactList;}
export const DEFAULT_UTILITY:UtilityForm={variant:"split_train_test",percentage:"0.8",seed:"0",length:"2",activity:"",activityKey:"concept:name",timestamp:"time:timestamp",activities:"[]",minimum:"5",maximum:"50",allAttributes:true,mandatory:{mode:"native",text:"[]"}};
function integer(text:string,label:string,min:number,max:number):number {const n=Number(text);if(!text.trim()||!Number.isSafeInteger(n)||n<min||n>max)throw new Error(`${label} must be an integer from ${min} through ${max}.`);return n;}
function nonemptyNames(value:ExactList,label:string):string[]|undefined {const names=exactList(value,label);if(names!==undefined&&(!names.length||names.some(name=>!name)))throw new Error(`${label} requires non-empty names. Use Native default to omit the list.`);return names;}
export function conversionOptions(form:ConversionForm):LogConversionOptions {const options:LogConversionOptions={log_conversion_variant:form.variant,log_conversion_include_case_attributes:form.includeCases,log_conversion_case_attribute_prefix:form.prefix,log_conversion_case_id_key:form.caseId,log_conversion_stream_postprocessing:form.postprocess,log_conversion_deep_copy:form.deepCopy,log_conversion_compress:form.compress,log_conversion_lazy_output:form.lazy,log_conversion_graph_case_id_attribute:form.graphCaseId,log_conversion_include_df:form.directlyFollows,log_conversion_return_variants:form.returnVariants,log_conversion_max_variants_to_return:integer(form.maximumVariants,"Maximum variants",0,100000),log_conversion_max_rows_to_materialize:integer(form.maximumRows,"Materialized row limit",0,1000000),log_conversion_max_graph_nodes:integer(form.maximumNodes,"Maximum graph nodes",1,200000),log_conversion_max_graph_edges:integer(form.maximumEdges,"Maximum graph edges",1,400000)};const cases=nonemptyNames(form.caseNodes,"Case attribute nodes"),events=nonemptyNames(form.eventNodes,"Event attribute nodes");if(cases!==undefined)options.log_conversion_case_attributes_as_nodes=cases;if(events!==undefined)options.log_conversion_event_attributes_as_nodes=events;logConversionQuery(options);return options;}
export function utilityOptions(form:UtilityForm):LogUtilityOptions {
  const options:LogUtilityOptions={variant:form.variant};
  if(form.variant==="split_train_test"){const percentage=Number(form.percentage);if(!form.percentage.trim()||!Number.isFinite(percentage)||percentage<0||percentage>1)throw new Error("Training percentage must be from 0 through 1.");options.train_percentage=percentage;options.seed=integer(form.seed,"Seed",0,Number.MAX_SAFE_INTEGER);}
  if(form.variant==="fixed_prefixes")options.prefix_length=integer(form.length,"Prefix length",0,100000);
  if(form.variant==="until_activity"||form.variant==="to_activities") {if(!form.activityKey||!form.timestamp)throw new Error("Activity and timestamp selectors must not be empty.");options.activity_key=form.activityKey;options.timestamp_key=form.timestamp;if(form.variant==="until_activity")options.activity=form.activity;else options.activities=exactList({mode:"list",text:form.activities},"Target activities");}
  if(form.variant==="feature_selection"){options.feature_min_different_values=integer(form.minimum,"Minimum distinct values",0,100000);options.feature_max_different_values=integer(form.maximum,"Maximum distinct values",0,100000);options.feature_consider_all_attributes=form.allAttributes;const mandatory=nonemptyNames(form.mandatory,"Mandatory attributes");if(mandatory!==undefined)options.feature_mandatory_attributes=mandatory;}
  logUtilityQuery(options);return options;
}
/** `xes` is null, with the writer's refusal in `xes_error`, when the log holds text XES cannot carry; the prepared result itself is kept.
 * A big output (over 100,000 events in all) comes as a preview: the result's log holds its first `preview_case_count` cases, and its XES
 * (`xes_deferred`) is asked for when it is opened or downloaded (preparedXesBlob). */
export interface PreparedOutput {id:string;name:string;case_count:number;event_count:number;activity_attribute:string;complete_activity_field:boolean;xes:string|null;xes_error?:string|null;xes_deferred?:boolean;preview_case_count?:number;}
/** `request_url`: the request that made the run, asked again with `output=<id>` for a deferred XES. `table_row_count`: the rows of
 * the whole table where the result's table holds only its first ones (round PN). */
export interface PreparationRun {table_row_count?:number;family:"LOG_PREPARATION";source_id:string;result:LogConversionResult|LogUtilityResult;outputs:PreparedOutput[];data_json:string;report_json:string;request_url?:string;}
export function outputLog(run:Pick<PreparationRun,"result">,id:string):LogConversionLog|LogUtilityLog|undefined {const r=run.result;if(r.family==="LOG_CONVERSION")return id==="log"&&"log"in r?r.log:undefined;if(id==="training")return r.training;if(id==="testing")return r.testing;if(id==="log")return r.log;if(id.startsWith("target/"))return r.logs?.[Number(id.slice(7))];return undefined;}
export function isPreparationRun(value:unknown):value is Omit<PreparationRun,"data_json"|"report_json"> {
  if(!value||typeof value!=="object")return false;const run=value as Partial<PreparationRun>;
  if(run.family!=="LOG_PREPARATION"||typeof run.source_id!=="string"||!run.source_id||!Array.isArray(run.outputs)||!(isLogConversionResult(run.result)||isLogUtilityResult(run.result)))return false;
  const r=run.result;const ids=r.family==="LOG_CONVERSION"?("log"in r?["log"]:[]):r.variant==="SPLIT_TRAIN_TEST"?["training","testing"]:r.variant==="TO_ACTIVITIES"?r.logs!.map((_,i)=>`target/${i}`):r.log?["log"]:[];
  if(run.table_row_count!==undefined&&!(r.family==="LOG_CONVERSION"&&r.variant==="TO_DATA_FRAME"&&Number.isSafeInteger(run.table_row_count)&&run.table_row_count>=r.table.rows.length))return false;
  return run.outputs.length===ids.length&&new Set(run.outputs.map(o=>o?.id)).size===ids.length&&run.outputs.every((output,i)=>{if(!output||output.id!==ids[i]||typeof output.name!=="string"||typeof output.activity_attribute!=="string"||!output.activity_attribute||typeof output.complete_activity_field!=="boolean"||!(typeof output.xes==="string"&&(output.xes_error===undefined||output.xes_error===null)||output.xes===null&&typeof output.xes_error==="string"||output.xes===null&&output.xes_deferred===true&&(output.xes_error===undefined||output.xes_error===null))||![output.case_count,output.event_count].every(n=>Number.isSafeInteger(n)&&n>=0))return false;const log=outputLog({result:r},output.id);if(!log)return false;
    if(output.preview_case_count!==undefined)return (output.xes_deferred===true&&(output.xes_error===undefined||output.xes_error===null)||output.xes_deferred===undefined&&typeof output.xes_error==="string")&&Number.isSafeInteger(output.preview_case_count)&&output.preview_case_count===Math.min(output.case_count,log.traces.length)&&log.traces.length<=output.case_count&&log.traces.reduce((sum,trace)=>sum+trace.events.length,0)<=output.event_count;
    return output.xes_deferred!==true&&log.traces.length===output.case_count&&log.traces.reduce((sum,trace)=>sum+trace.events.length,0)===output.event_count;});
}
export async function requestPreparation(method:PreparationMethod,sourceId:string,options:LogConversionOptions|LogUtilityOptions,signal?:AbortSignal,tableRows?:number):Promise<PreparationRun> {
  if(!sourceId)throw new Error("Refresh the preparation source first.");const query=method==="conversion"?logConversionQuery(options as LogConversionOptions):logUtilityQuery(options as LogUtilityOptions);const params=new URLSearchParams(query);params.set("source_id",sourceId);params.set("include_source","true");if(tableRows!==undefined)params.set("table_rows",String(tableRows));
  const request_url=`/api/${method==="conversion"?"log-convert":"log-util"}?${params}`;const response=await backendFetch(request_url,{method:"POST",...(signal?{signal}:{})});const raw=await response.text();let value:unknown;try{value=JSON.parse(raw);}catch{throw new Error("The backend returned invalid preparation JSON.");}if(value&&typeof value==="object"&&"error"in value)throw new Error(String((value as {error:unknown}).error));if(!response.ok)throw new Error(`Preparation returned ${response.status}.`);if(!isPreparationRun(value))throw new Error("The backend returned an invalid preparation result.");if(value.source_id!==sourceId)throw new Error("The source log changed; refresh the preparation source.");if((value.result.family==="LOG_CONVERSION")!==(method==="conversion"))throw new Error("The backend returned a different preparation method.");
  const variant=method==="conversion"?(options as LogConversionOptions).log_conversion_variant:(options as LogUtilityOptions).variant;if(variant&&value.result.variant!==(variant==="every_prefix"?"FIXED_PREFIXES":variant.toUpperCase()))throw new Error("The backend returned a different preparation variant.");
  return {...value,data_json:raw,report_json:`{"family":"PREPARATION_REPORT","request":${JSON.stringify({method,source_id:sourceId,options})},"response":${raw}}`,request_url};
}
export interface PreparationTable {columns:string[];count:number;rowAt:(index:number)=>unknown[];}
const attributes=(items:readonly {key:string;value:string;null?:boolean}[],key:string):unknown=>{for(let i=items.length-1;i>=0;i--)if(items[i].key===key)return items[i].null?null:items[i].value;return null;};
export function preparationTable(run:PreparationRun,selected=""):PreparationTable {
  const result=run.result;
  if(result.family==="LOG_CONVERSION"&&result.variant==="TO_DATA_FRAME")return {columns:result.table.columns,count:result.table.rows.length,rowAt:index=>result.table.rows[index].map(cell=>!cell||cell.null?null:cell.value)};
  if(result.family==="LOG_CONVERSION"&&result.variant==="TO_EVENT_STREAM"){const fields=[...new Set(result.stream.events.flatMap(event=>event.fields.map(field=>field.key)))];return {columns:["output_event_position",...fields],count:result.stream.events.length,rowAt:index=>[index,...fields.map(key=>attributes(result.stream.events[index].fields,key))]};}
  if(result.family==="LOG_UTIL"&&result.variant==="FEATURE_SELECTION"){const rows=[...result.event_attributes!.map(key=>["Event",key]),...result.case_attributes!.map(key=>["Case",key])];return {columns:["Scope","Selected attribute"],count:rows.length,rowAt:index=>rows[index]};}
  if(result.family==="LOG_CONVERSION"&&result.variant==="TO_NX"){const graph=result.graph;return {columns:["Node position","Node ID","Kind","Attributes"],count:graph.nodes.length,rowAt:index=>{const node=graph.nodes[index];return [index,node.id,node.type,JSON.stringify(node.attributes)];}};}
  const log=outputLog(run,selected);if(!log)return {columns:[],count:0,rowAt:()=>[]};const eventNames=[...new Set(log.traces.flatMap(trace=>trace.events.flatMap(event=>event.attributes.map(a=>a.key))))];const caseNames=[...new Set(log.traces.flatMap(trace=>trace.attributes.map(a=>a.key)))];const ends:number[]=[];let count=0;for(const trace of log.traces){count+=trace.events.length;ends.push(count);}
  return {columns:["output_case_position","case_id","event_position","activity","timestamp","resource","lifecycle",...caseNames.map(key=>"case."+key),...eventNames],count,rowAt:index=>{let left=0,right=ends.length;while(left<right){const middle=(left+right)>>>1;if(ends[middle]<=index)left=middle+1;else right=middle;}const position=index-(left?ends[left-1]:0),trace=log.traces[left],event=trace.events[position];return [left,trace.case_id,position,event.activity,event.timestamp,event.resource,event.lifecycle,...caseNames.map(key=>attributes(trace.attributes,key)),...eventNames.map(key=>attributes(event.attributes,key))];}};
}
export function preparationCsv(run:PreparationRun,selected=""):Blob {const table=preparationTable(run,selected);const quote=(value:unknown)=>value===null?"":'"'+cellText(value).replaceAll('"','""')+'"';const lines=[table.columns.map(quote).join(",")];for(let i=0;i<table.count;i++)lines.push(table.rowAt(i).map(quote).join(","));return csvBlob([lines.join("\r\n")+"\r\n"]);}
/** The whole table as CSV: the run's own rows, or a big log's written by the backend (round PN). */
export async function preparedTableCsv(run:PreparationRun,selected="",signal?:AbortSignal):Promise<Blob> {
  if(run.table_row_count===undefined||run.result.family!=="LOG_CONVERSION"||run.result.variant!=="TO_DATA_FRAME"||run.result.table.rows.length>=run.table_row_count)return preparationCsv(run,selected);
  if(!run.request_url)throw new Error("Run the preparation again to get this table.");
  const response=await backendFetch(`${run.request_url}&output=table`,{method:"POST",...(signal?{signal}:{})});
  if(!response.ok){const text=await response.text();let message=`The table could not be written (HTTP ${response.status}).`;try{const value=JSON.parse(text) as {error?:unknown};if(typeof value.error==="string")message=value.error;}catch{/* not JSON */}throw new Error(message);}
  return serverCsvBlob(await response.blob());
}
export function preparedXes(output:PreparedOutput):Blob {if(output.xes===null)throw new Error(`XES export is unavailable: ${output.xes_error ?? "the backend returned no XES"}`);return new Blob([output.xes],{type:"application/xml"});}
/** The output's XES: the one the run carries, or a big output's asked for again by its run's request (`output=<id>`). */
export async function preparedXesBlob(run:Pick<PreparationRun,"request_url">,output:PreparedOutput,signal?:AbortSignal,toOpen=false):Promise<Blob> {
  if(toOpen&&output.xes!==null&&run.request_url)return madeLog(`${run.request_url}&output=${encodeURIComponent(output.id)}`,()=>preparedXes(output),signal);
  if(output.xes!==null||!output.xes_deferred)return preparedXes(output);
  if(!run.request_url)throw new Error("Run the preparation again to get this log.");
  return deferredXes(`${run.request_url}&output=${encodeURIComponent(output.id)}`,signal,toOpen);
}
export function attributedGraphLayout(graph:LogConversionGraph,limit=200) {const slots=new Map<string,number>();const nodes=graph.nodes.slice(0,limit).map((node,index)=>{const slot=slots.get(node.type)??0;slots.set(node.type,slot+1);return {...node,index,x:node.type==="CASE"?120:node.type==="EVENT"?460:800,y:70+slot*42};});const visible=new Map(nodes.map(node=>[node.index,node]));return {nodes,edges:graph.edges.map((edge,index)=>({...edge,index})).filter(edge=>visible.has(edge.source)&&visible.has(edge.target)).map(edge=>({...edge,from:visible.get(edge.source)!,to:visible.get(edge.target)!})),width:1000,height:Math.max(200,...[...slots.values()].map(count=>count*42+100)),totalNodes:graph.nodes.length,totalEdges:graph.edges.length};}

/** The everyday preparations "Prepare logs" offers first; "other" is the complete form. */
export type PreparationTask="split"|"until"|"prefixes"|"variants"|"table"|"other";
export const PREPARATION_TASKS:readonly {id:PreparationTask;label:string;blurb:string;action:string}[]=[
  {id:"split",label:"Split into a training and a test log",blurb:"Puts a random share of the cases into a training log and the rest into a test log, for example to mine a model on one part and check it on cases it has not seen.",action:"Split the log"},
  {id:"until",label:"Cut each case before an activity",blurb:"Keeps, for every case that reaches the activity, the events that happened before it: what was known at that point. Cases without the activity, or that start with it, are left out.",action:"Cut the cases"},
  {id:"prefixes",label:"Make prefixes of every case",blurb:"Turns each case into its first 1, 2, 3 … events, one new case per length, named after the case and the length, such as “C-17 (first 3)”: the usual input for predicting how a running case continues.",action:"Make the prefixes"},
  {id:"variants",label:"Keep one case per variant",blurb:"One case for each distinct sequence of activities, a compact log of every path. These cases keep only their activities, not timestamps or other attributes.",action:"Keep one case per variant"},
  {id:"table",label:"Turn the log into a table",blurb:"One row per event with its case attributes, as a CSV file for a spreadsheet or another tool.",action:"Make the table"},
  {id:"other",label:"Something else (all conversions and settings)",blurb:"Every conversion and case utility with its native settings: event streams, attributed graphs, all traces by variant, cases before several activities, attribute selection.",action:"Run preparation"},
];
export function preparationTask(id:PreparationTask){return PREPARATION_TASKS.find(task=>task.id===id)??PREPARATION_TASKS[0];}
/** The method and variant an everyday task runs; null for "other" (the form decides). */
export function taskVariant(task:PreparationTask,fixedLength:string):{method:"utilities";variant:UtilityForm["variant"]}|{method:"conversion";variant:LogConversionSelector}|null {
  if(task==="split")return {method:"utilities",variant:"split_train_test"};
  if(task==="until")return {method:"utilities",variant:"until_activity"};
  if(task==="prefixes")return {method:"utilities",variant:fixedLength.trim()?"fixed_prefixes":"every_prefix"};
  if(task==="variants")return {method:"conversion",variant:"df_to_event_log_1v"};
  if(task==="table")return {method:"conversion",variant:"to_data_frame"};
  return null;
}
const count=new Intl.NumberFormat("en-US");
const plural=(n:number,one:string,many=one+"s")=>`${count.format(n)} ${n===1?one:many}`;
/** A sentence on what a run produced, in the words of its task. */
export function preparationSummary(run:Pick<PreparationRun,"outputs"|"result"|"table_row_count">,task:PreparationTask,sourceCases?:number,activity?:string):string {
  const out=(id:string)=>run.outputs.find(item=>item.id===id);
  const variant=run.result.variant;
  if(variant==="SPLIT_TRAIN_TEST"){const train=out("training"),test=out("testing");if(train&&test)return `${plural(train.case_count,"case")} (${plural(train.event_count,"event")}) for training and ${plural(test.case_count,"case")} (${plural(test.event_count,"event")}) for testing.`;}
  const log=run.outputs[0];
  if(variant==="UNTIL_ACTIVITY"&&log)return `${plural(log.case_count,"case")}${sourceCases!==undefined?` of ${count.format(sourceCases)}`:""} reach ${activity?`“${activity}”`:"the activity"} after other events; ${plural(log.event_count,"event")} come before it.`;
  if((variant==="ALL_PREFIXES"||variant==="FIXED_PREFIXES")&&log)return `${plural(log.case_count,"prefix","prefixes")} with ${plural(log.event_count,"event")}${sourceCases!==undefined?`, from ${plural(sourceCases,"case")}`:""}.`;
  if(variant==="DF_TO_EVENT_LOG_1V"&&log)return `${plural(log.case_count,"variant")}, one case each (${plural(log.event_count,"event")}).`;
  if(variant==="TO_DATA_FRAME"&&task==="table"){const table=preparationTable(run as PreparationRun,"");if(table)return `${plural(run.table_row_count??table.count,"row")}, one per event, with ${plural(table.columns.length,"column")}.`;}
  return run.outputs.map(item=>`${item.name}: ${plural(item.case_count,"case")}, ${plural(item.event_count,"event")}`).join(" · ");
}
/** The file name a prepared log opens under, such as "receipt - training.xes". */
export function preparedLogName(dataset:string|undefined,run:Pick<PreparationRun,"result">,id:string,activity?:string):string {
  const base=(dataset??"").replace(/\.(xes|csv|json)(\.gz)?$/i,"").trim()||"log";
  const v=run.result.variant;
  const part=id==="training"?"training":id==="testing"?"test":v==="UNTIL_ACTIVITY"?`before ${activity||"activity"}`:v==="ALL_PREFIXES"||v==="FIXED_PREFIXES"?"prefixes":v==="DF_TO_EVENT_LOG_1V"?"one case per variant":id.startsWith("target/")?`target ${Number(id.slice(7))+1}`:"prepared";
  return `${base} - ${part.replace(/[\\/:*?"<>|]+/g," ").replace(/\s+/g," ").trim()}.xes`;
}
