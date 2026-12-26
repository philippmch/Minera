import { csvBlob } from "./download";
import { ocelFeaturesQuery,ocelStatisticsQuery,ocelDescriptionQuery,ocelObjectGraphQuery,ocelEventObjectGraphQuery,type OcelFeatureOptions,type OcelStatisticsOptions,type OcelDescriptionOptions,type OcelObjectGraphOptions,type OcelEventObjectGraphOptions } from "./api";
import { backendFetch } from "./backend-fetch";
import { fileSha256 } from "./file-digest";
import { appendOcelLog } from "./ocel-log-upload";
import { isOcelFeatureResult,isOcelStatisticsResult,isOcelDescriptionResult,isOcelObjectGraphResult,isOcelHeterogeneousGraphResult,type OcelFeatureResult,type OcelStatisticsResult,type OcelDescriptionResult,type OcelObjectGraphResult,type OcelHeterogeneousGraphResult } from "./types";
import { type ExactList,exactList,cellText } from "./transformation-workspace";
import { parseNativeJson,nativeJson,nativeCell } from "./native-json";
import { type ModelGraph } from "./model-graph";

export type OcelAnalysisMethod="features"|"statistics"|"description"|"object_graph"|"event_object_graph";
export const ANALYSIS_METHODS=[['features','Feature matrices'],['statistics','Object-centric statistics'],['description','Log descriptions'],['object_graph','Graphs of objects'],['event_object_graph','Graph of events, objects and changes']] as const;
export const STATISTIC_VARIANTS=[['object_type_activities','Activities by object type'],['objects_ot_count','Related object counts per event'],['activity_associations','Activity associations'],['object_type_activity_associations','Associations by object type'],['edge_associations','Flows between activities, with times']] as const;
export const OBJECT_GRAPHS=[['object_interaction_graph','Interaction'],['object_descendants_graph','Descendants'],['object_inheritance_graph','Inheritance'],['object_cobirth_graph','Co-birth'],['object_codeath_graph','Co-death']] as const;
export const FEATURE_SWITCHES=[
 ['include_activity_features','Activity columns','common'],['include_timestamp_features','Timestamp columns','common'],['include_relation_features','Relation-count group','common'],['include_endpoint_features','Lifecycle endpoint group','common'],['include_attribute_counts','Attribute counts','common'],['include_interaction_features','Interaction group','common'],
 ['include_event_num_rel_objs_features','Related object counts','events'],['include_event_num_rel_objs_type_features','Related object counts by type','events'],['include_event_start_ot_features','Object-type lifecycle starts','events'],['include_event_end_ot_features','Object-type lifecycle ends','events'],['include_new_interactions_features','New event interactions','events'],['include_related_objects_features','Related-object feature context','events'],
 ['include_all_object_features','Complete object preset','objects'],['include_degree_centrality_features','Degree centrality','object_context'],['include_interaction_by_type_features','Interactions by object type','object_context'],['include_general_interaction_features','General interaction counts','object_context'],['include_general_descendants_features','General descendant counts','object_context'],['include_general_inheritance_features','General inheritance counts','object_context'],['include_cobirth_features','Co-birth counts','object_context'],['include_codeath_features','Co-death counts','object_context'],['include_related_events_features','Related-event projections','object_context'],['include_related_activities_features','Related-activity projections','object_context'],['include_obj_con_in_graph_features','Neighbor-object projections','object_context'],['include_lifecycle_features','Lifecycle group','object_context'],['include_lifecycle_length_features','Lifecycle length','object_context'],['include_lifecycle_unique_activity_features','Unique lifecycle activities','object_context'],['include_lifecycle_duration_features','Lifecycle duration','object_context'],['include_lifecycle_activity_features','Lifecycle activity counts','object_context'],['include_lifecycle_path_features','Lifecycle path counts','object_context'],['include_lifecycle_wip_features','Lifecycle work in progress','object_context'],
 ['include_prefix_features','Relation prefix group','events_objects'],['include_prefix_length_features','Prefix length','events_objects'],['include_prefix_timediff_features','Prefix elapsed time','events_objects'],['include_prefix_one_hot_features','Prefix activity columns','events_objects'],['include_event_pointwise_features','Event pointwise columns','events_objects'],['include_object_pointwise_features','Object pointwise columns','events_objects']
] as const;
export type FeatureSwitch=typeof FEATURE_SWITCHES[number][0];export type NativeSwitch="native"|"true"|"false";
export const ATTRIBUTE_LISTS=[['numeric_event_attributes','Numeric event attributes'],['string_event_attributes','String event attributes'],['numeric_object_attributes','Numeric object attributes'],['string_object_attributes','String object attributes']] as const;
export interface OcelFeatureForm {variant:NonNullable<OcelFeatureOptions['variant']>;style:NonNullable<OcelFeatureOptions['feature_name_style']>;maximum:string;type:string;interaction:"native"|NonNullable<OcelFeatureOptions['interaction_graph_source']>;neighbor:"native"|NonNullable<OcelFeatureOptions['object_neighbor_graph']>;switches:Record<FeatureSwitch,NativeSwitch>;attributes:Record<typeof ATTRIBUTE_LISTS[number][0],ExactList>;}
export function defaultOcelFeatures():OcelFeatureForm {return {variant:"events",style:"native",maximum:"10000",type:"",interaction:"native",neighbor:"native",switches:Object.fromEntries(FEATURE_SWITCHES.map(([key])=>[key,"native"])) as OcelFeatureForm['switches'],attributes:Object.fromEntries(ATTRIBUTE_LISTS.map(([key])=>[key,{mode:"native",text:"[]"}])) as OcelFeatureForm['attributes']};}
export function featureSwitches(form:OcelFeatureForm) {return FEATURE_SWITCHES.filter(([, ,scope])=>scope==="common"||scope===form.variant||scope==="object_context"&&(form.variant==="objects"||form.variant==="events"&&form.switches.include_related_objects_features==="true"));}
export function ocelFeatureOptions(form:OcelFeatureForm):OcelFeatureOptions {
  const max=Number(form.maximum);if(!form.maximum.trim()||!Number.isSafeInteger(max)||max<1||max>10000)throw new Error("Maximum features must be an integer from 1 through 10000.");if(form.variant==="events_objects"&&form.style==="compatibility")throw new Error("Compatibility names apply only to event or object matrices.");const options:OcelFeatureOptions={variant:form.variant,feature_name_style:form.style,max_features:max};
  for(const [key] of featureSwitches(form))if(form.switches[key]!=="native")options[key]=form.switches[key]==="true";
  const context=form.variant==="objects"||form.variant==="events"&&options.include_related_objects_features===true;if(context&&form.interaction!=="native")options.interaction_graph_source=form.interaction;if(context&&form.neighbor!=="native")options.object_neighbor_graph=form.neighbor;
  for(const [key,label] of ATTRIBUTE_LISTS){const names=exactList(form.attributes[key],label);if(names!==undefined){if(names.some(name=>!name))throw new Error(`${label} must not contain empty names.`);options[key]=names;}}if(form.variant==="objects"&&form.type!=="")options.filter_per_type=form.type;ocelFeaturesQuery(options);return options;
}
export interface StatisticsForm {variant:NonNullable<OcelStatisticsOptions['variant']>;prefilter:NonNullable<OcelStatisticsOptions['prefilter']>;businessHours:boolean;slots:string;}
export const DEFAULT_OCEL_STATISTICS:StatisticsForm={variant:"object_type_activities",prefilter:"none",businessHours:false,slots:""};
export function statisticsOptions(form:StatisticsForm):OcelStatisticsOptions {const options:OcelStatisticsOptions={variant:form.variant};if(form.variant==="activity_associations"||form.variant==="object_type_activity_associations")options.prefilter=form.prefilter;if(form.variant==="edge_associations"){options.business_hours=form.businessHours;if(form.slots.trim())options.business_hour_slots=form.slots;}ocelStatisticsQuery(options);return options;}
export type OcelAnalysisOptions=OcelFeatureOptions|OcelStatisticsOptions|OcelDescriptionOptions|OcelObjectGraphOptions|OcelEventObjectGraphOptions;
export type OcelAnalysisResult=OcelFeatureResult|OcelStatisticsResult|OcelDescriptionResult|OcelObjectGraphResult|OcelHeterogeneousGraphResult;
// Round MU: of a large result only the first rows come back; `counts` has the
// sizes of its whole tables, `list_sizes` those of an edge's lists. The whole
// result is asked for when it is downloaded (wholeOcelAnalysis).
export interface OcelAnalysisPreview {rows:number;counts:Record<string,number>;list_sizes?:[string,string,string,...number[]][];}
export const ANALYSIS_ROWS_SHOWN=1000;
const rowCount=(value:unknown):value is number=>typeof value==="number"&&Number.isSafeInteger(value)&&value>=0;
const isRecord=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==="object"&&!Array.isArray(value);
function analysisPreview(value:unknown):OcelAnalysisPreview|undefined {
  if(value===undefined)return undefined;
  if(!isRecord(value)||!rowCount(value.rows)||!isRecord(value.counts)||!Object.values(value.counts).every(rowCount)||value.list_sizes!==undefined&&!(Array.isArray(value.list_sizes)&&value.list_sizes.every(sizes=>Array.isArray(sizes)&&sizes.length===10&&sizes.slice(0,3).every(name=>typeof name==="string")&&sizes.slice(3).every(rowCount))))throw new Error("The backend returned an invalid preview of the analysis.");
  return value as unknown as OcelAnalysisPreview;
}
export interface OcelAnalysisRun {method:OcelAnalysisMethod;source:{name:string;size:number;sha256:string};path:string;options:OcelAnalysisOptions;query:string;result:OcelAnalysisResult;preview?:OcelAnalysisPreview;data_json:string;}
const reportHead=(run:Pick<OcelAnalysisRun,"method"|"source"|"options"|"query">)=>`{"family":"OCEL_ANALYSIS_REPORT","request":${JSON.stringify({method:run.method,source:run.source,options:run.options,query:run.query})},"response":`;
/** The answer in full, for a run that came back with its first rows only. */
export async function wholeOcelAnalysis(run:OcelAnalysisRun,file:File,signal?:AbortSignal):Promise<Blob> {
  if(!run.preview)return new Blob([run.data_json],{type:"application/json"});
  const form=new FormData();appendOcelLog(form,file,file.name);const response=await backendFetch(run.path+(run.query?"?"+run.query:""),{method:"POST",body:form,...(signal?{signal}:{})});
  if(!response.ok){let reason:unknown;try{reason=JSON.parse(await response.text());}catch{/* not JSON: the status says it */}throw new Error(isRecord(reason)&&reason.error?String(reason.error):`OCEL analysis returned ${response.status}.`);}
  return response.blob();
}
export function ocelAnalysisReport(run:OcelAnalysisRun,whole:Blob):Blob {return new Blob([reportHead(run),whole,"}"],{type:"application/json"});}
/** The whole of one table as CSV, or of a description its text. */
export async function wholeAnalysisTable(whole:Blob,selection:string):Promise<Blob> {
  const raw=await whole.text(),values=raw.indexOf(',"values":[');
  if(raw.startsWith('{"family":"OCEL_FEATURES"')&&values>0)return featureCsv(raw,values);
  const value=parseNativeJson(raw) as OcelAnalysisResult;
  return selection==="text"&&value.family==="OCEL_DESCRIPTION"?new Blob([value.text??""],{type:"text/plain;charset=utf-8"}):analysisCsv(value,selection);
}
const csvCell=(value:unknown)=>'"'+cellText(value).replaceAll('"','""')+'"';
// A feature matrix has a row for each relation of the log, 75 million numbers
// for 111,000 events: they are taken as they are written, a few thousand rows
// at a time, so that the page keeps answering.
async function featureCsv(raw:string,values:number):Promise<Blob> {
  const head=JSON.parse(raw.slice(0,values)+"}") as {row_ids:string[];row_types?:string[];feature_names:string[]};
  // Each part goes into a blob at once: hundreds of megabytes of text turned
  // into bytes at the end would hold the page for seconds.
  const parts:Blob[]=[];let foreign=false,part=["row_position","row_id","row_type",...head.feature_names].map(csvCell).join(",")+"\r\n",at=values+11;
  const keep=()=>{foreign||=/[^\0-\x7f]/.test(part);parts.push(new Blob([part]));};
  for(let row=0;row<head.row_ids.length;++row){
    const start=raw.indexOf("[",at),end=raw.indexOf("]",start);if(start<0||end<0)throw new Error("The backend returned an invalid feature matrix.");at=end+1;
    const numbers=raw.slice(start+1,end);part+=[row,head.row_ids[row],head.row_types?.[row]??null].map(csvCell).join(",")+(numbers?',"'+numbers.replaceAll(",",'","')+'"':"")+"\r\n";
    if(row%4096===4095){keep();part="";await new Promise(resolve=>setTimeout(resolve,0));}
  }
  keep();return new Blob(foreign?["\uFEFF",...parts]:parts,{type:"text/csv;charset=utf-8"});
}
export async function requestOcelAnalysis(method:OcelAnalysisMethod,file:File,options:OcelAnalysisOptions,signal?:AbortSignal):Promise<OcelAnalysisRun> {
  const routes={features:'features',statistics:'statistics',description:'description',object_graph:'graph',event_object_graph:'event-object-graph'};const query=method==="features"?ocelFeaturesQuery(options as OcelFeatureOptions):method==="statistics"?ocelStatisticsQuery(options as OcelStatisticsOptions):method==="description"?ocelDescriptionQuery(options as OcelDescriptionOptions):method==="object_graph"?ocelObjectGraphQuery(options as OcelObjectGraphOptions):ocelEventObjectGraphQuery(options as OcelEventObjectGraphOptions);
  const cancelled=()=>{if(signal?.aborted)throw new DOMException("Analysis cancelled","AbortError");};cancelled();const form=new FormData();appendOcelLog(form,file,file.name);const path=`/api/ocel/${routes[method]}`;// The log is hashed beside the request (round OL).
  const [sha256,response]=await Promise.all([fileSha256(file),backendFetch(`${path}?${query?query+"&":""}preview_rows=${ANALYSIS_ROWS_SHOWN}`,{method:"POST",body:form,...(signal?{signal}:{})})]);cancelled();const source={name:file.name,size:file.size,sha256};const raw=await response.text();let result:unknown;try{result=parseNativeJson(raw);}catch{throw new Error("The backend returned invalid OCEL analysis JSON.");}if(result&&typeof result==="object"&&"error"in result)throw new Error(String((result as {error:unknown}).error));if(!response.ok)throw new Error(`OCEL analysis returned ${response.status}.`);
  const valid=method==="features"?isOcelFeatureResult(result):method==="statistics"?isOcelStatisticsResult(result):method==="description"?isOcelDescriptionResult(result):method==="object_graph"?isOcelObjectGraphResult(result):isOcelHeterogeneousGraphResult(result);if(!valid)throw new Error("The backend returned an invalid OCEL analysis result.");const r=result as OcelAnalysisResult;if(r.family==="OCEL_OBJECT_GRAPH"||r.family==="OCEL_GRAPH")analysisGraph(r);const variant=(options as {variant?:string}).variant;if(variant&&r.variant.toLowerCase()!==variant.toLowerCase())throw new Error("The backend returned a different OCEL analysis variant.");const preview=analysisPreview((result as {preview?:unknown}).preview);return {method,source,path,options,query,result:r,...(preview?{preview}:{}),data_json:raw};
}
export interface OcelAnalysisTable {columns:string[];count:number;rowAt:(index:number)=>unknown[];}
export function analysisTables(result:OcelAnalysisResult,preview?:OcelAnalysisPreview):Record<string,OcelAnalysisTable> {
  const table=(columns:string[],rows:unknown[][]):OcelAnalysisTable=>({columns,count:rows.length,rowAt:index=>rows[index]});const json=(value:unknown)=>value===undefined?null:nativeJson(value);
  if(result.family==="OCEL_FEATURES")return {matrix:{columns:["row_position","row_id","row_type",...result.feature_names],count:result.row_count,rowAt:index=>[index,result.row_ids[index],result.row_types?.[index]??null,...result.values[index].map((_,i)=>nativeCell(result.values[index],i))]}};
  if(result.family==="OCEL_OBJECT_GRAPH")return {nodes:table(["node_position","object_id"],result.object_ids.map((id,i)=>[i,id])),edges:table(["edge_position","source_object","target_object"],result.edges.map(([source,target],i)=>[i,source,target]))};
  if(result.family==="OCEL_GRAPH")return {nodes:table(["node_position","node_id","kind","activity","timestamp","object_type","object_id","field","value","attributes_json"],result.nodes.map((node,i)=>[i,node.id,node.type,node.activity??null,node.timestamp??null,node.object_type??null,node.object_id??null,node.field??null,nativeCell(node,"value")??null,json(node.attributes)])),edges:table(["edge_position","source_node","target_node","kind","qualifier","object"],result.edges.map((edge,i)=>[i,edge.source,edge.target,edge.type,nativeCell(edge,"qualifier")??null,edge.object??null]))};
  if(result.family==="OCEL_DESCRIPTION")return result.variant==="VARIANT1"?{text:table(["native_text"],[[result.text]])}:{events:table(["event_position","activity","related_object_ids_json","timestamp"],result.events!.map((event,i)=>[i,event[0],json(event.slice(1,1+result.event_object_counts![i])),result.includes_timestamps?event.at(-1):null])),objects:table(["object_position","object_id","object_type",...(result.includes_timestamps?["has_lifecycle","start","end","duration_seconds"]:[])],result.objects!.map((row,i)=>[i,...row.map((_,k)=>nativeCell(row,k))]))};
  if(result.variant==="OBJECT_TYPE_ACTIVITIES")return {statistics:table(["object_type","activity"],Object.entries(result.object_type_activities!).flatMap(([type,activities])=>activities.map(activity=>[type,activity])))};
  if(result.variant==="OBJECTS_OT_COUNT")return {statistics:table(["event_id","object_type","relation_count"],Object.entries(result.objects_ot_count!).flatMap(([id,counts])=>Object.keys(counts).map(type=>[id,type,nativeCell(counts,type)])))};
  if(result.variant==="ACTIVITY_ASSOCIATIONS")return {statistics:table(["activity","event_id","object_id"],Object.entries(result.associations as Record<string,[string,string][]>).flatMap(([activity,pairs])=>pairs.map(pair=>[activity,...pair])))};
  if(result.variant==="OBJECT_TYPE_ACTIVITY_ASSOCIATIONS")return {statistics:table(["object_type","activity","event_id","object_id"],Object.entries(result.associations as Record<string,Record<string,[string,string][]>>).flatMap(([type,activities])=>Object.entries(activities).flatMap(([activity,pairs])=>pairs.map(pair=>[type,activity,...pair]))))};
  const fields=['event_couples','unique_objects','event_objects','performance','total_objects','performance_event_couples','performance_total_objects'] as const;// A preview has the first entries of each list and says how many there are.
  const sizeOf=['event_couples','unique_objects','event_objects','total_objects','performance','performance_event_couples','performance_total_objects'];const sizes=new Map(preview?.list_sizes?.map(([type,source,target,...counts])=>[JSON.stringify([type,source,target]),counts]));
  const listed=(value:unknown,field:string,own:number[]|undefined)=>{const text=json(value),size=own?.[sizeOf.indexOf(field)];return typeof text==="string"&&size!==undefined&&Array.isArray(value)&&size>value.length?`${text.slice(0,-1)}, … ${size.toLocaleString("en-US")} in all]`:text;};
  return {statistics:table(["object_type","native_edge_key",...fields.map(field=>field+"_json")],Object.entries(result.edges!).flatMap(([type,edges])=>Object.entries(edges).map(([key,metric])=>{const {source_activity,target_activity}=metric as {source_activity?:unknown;target_activity?:unknown},own=sizes.get(JSON.stringify([type,source_activity,target_activity]));return [type,key,...fields.map(field=>listed(metric[field],field,own))];})))};
}
export function analysisCsv(result:OcelAnalysisResult,selection:string):Blob {const table=analysisTables(result)[selection];if(!table)throw new Error("Select an available native table.");const lines=[table.columns.map(csvCell).join(",")];for(let i=0;i<table.count;i++)lines.push(table.rowAt(i).map(csvCell).join(","));return csvBlob([lines.join("\r\n")+"\r\n"]);}
// A number or bool qualifier (an OCEL SQLite relation table with a numeric
// affinity, OCEL JSON) is labelled as the backend wrote it ("2.0", True).
function qualifierLabel(edge:{qualifier?:string|number|boolean}):string {const q=nativeCell(edge,"qualifier");if(q===undefined||q==="")return "";return ": "+(typeof q==="boolean"?(q?"True":"False"):String(q));}
export function analysisGraph(result:OcelObjectGraphResult|OcelHeterogeneousGraphResult):{graph:ModelGraph;payloads:unknown[]} {
  const ids=result.family==="OCEL_OBJECT_GRAPH"?result.object_ids:result.nodes.map(node=>node.id);const index=new Map(ids.map((id,i)=>[id,i]));const nodes=ids.map((id,i)=>({id:"node/"+i,label:id,detail:result.family==="OCEL_OBJECT_GRAPH"?"Object":result.nodes[i].type}));const edges=result.family==="OCEL_OBJECT_GRAPH"?result.edges.map(([source,target],i)=>({id:"edge/"+i,source:"node/"+index.get(source),target:"node/"+index.get(target),label:"",value:1,directed:!['object_interaction_graph','object_cobirth_graph','object_codeath_graph'].includes(result.variant)})):result.edges.map((edge,i)=>({id:"edge/"+i,source:"node/"+index.get(edge.source),target:"node/"+index.get(edge.target),label:edge.type+qualifierLabel(edge)+(edge.object?": "+edge.object:""),value:1,directed:true}));if(new Set(ids).size!==ids.length||edges.some(edge=>edge.source.endsWith("undefined")||edge.target.endsWith("undefined")))throw new Error("Native graph identities or endpoints are inconsistent.");return {graph:{nodes,edges},payloads:result.family==="OCEL_OBJECT_GRAPH"?ids.map(id=>({object_id:id})):result.nodes};
}
