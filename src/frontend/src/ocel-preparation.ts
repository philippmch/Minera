import { csvBlob } from "./download";
import { ocelEnrichmentQuery,ocelFlattenQuery,type OcelFilterSelector,type OcelEnrichmentOptions } from "./api";
import { backendFetch } from "./backend-fetch";
import { fileSha256 } from "./file-digest";
import { appendOcelLog,nameAnsweredOcelLog } from "./ocel-log-upload";
import { isOcelFilterResult,isOcelSplitResult,isOcelEnrichmentResult,type OcelFilterResult,type OcelSplitResult,type OcelEnrichmentResult } from "./types";
import { parseNativeJson,nativeJson,nativeCell } from "./native-json";
import { cellText } from "./transformation-workspace";
import { isOcelJsonDocument } from "./app-logic";
import { markObjectCentricFile } from "./json-table";
import { ocelFileOf } from "./ocel-io";

export const OCEL_PREPARATION_METHODS=[['filter','Keep a part of it'],['split','Split into parts'],['enrich','Add relations between objects'],['flatten','One kind of object as an event log']] as const;
export type OcelPreparationMethod=typeof OCEL_PREPARATION_METHODS[number][0];
/** Round RH: what people ask for first, in their words; "steps" and "days" are said to the server as an attribute's values and a window of time. */
export const EVERYDAY_FILTERS=[['object_types','Kinds of objects'],['steps','Steps'],['days','A time frame'],['object_values','A value of the objects, such as a status'],['objects','Certain objects, by their ids']] as const;
export const EVERYDAY=new Set<string>(EVERYDAY_FILTERS.map(([id])=>id));
export const OCEL_FILTERS=[['object_types','Object types'],['object_values','Objects by a value, such as a status'],['event_attribute','Event attribute'],['event_attribute_exact','Event attribute membership (exact)'],['object_attribute','Object attribute'],['object_attribute_exact','Object attribute membership (exact)'],['objects','Object IDs'],['events','Event IDs'],['timestamp','Event timestamp window'],['timestamp_exact','Timestamp window (exact bounds)'],['activity_type_matching','Activity/type matching'],['activity_type_matching_exact','Activity/type matching (exact)'],['object_count','Object counts per event'],['object_count_exact','Object counts per event (exact thresholds)'],['start_events','Lifecycle starts by type'],['end_events','Lifecycle ends by type'],['activities_object_type','Activities connected to a type'],['cc_object','Component containing an object'],['cc_length','Component size'],['cc_object_type','Components with an object type'],['cc_activity','Components with an activity']] as const;
export const PREPARATION_GRAPHS=[['object_interaction_graph','Take part in the same step'],['object_descendants_graph','One begins in a later step of the other'],['object_inheritance_graph','One begins in the step that ends the other'],['object_cobirth_graph','Begin in the same step'],['object_codeath_graph','End in the same step']] as const;
export interface OcelFilterForm {variant:OcelFilterSelector|'steps'|'days';positive:boolean;key:string;values:string;names:string;level:string;from:string;to:string;type:string;id:string;activity:string;minimum:string;maximum:string;counts:string;allowed:string;columnKind:'auto'|'scalar'|'timestamp';timestampKey:string;fromJson:string;toJson:string;matchingActivityKey:string;matchingObjectTypeKey:string;temporaryColumnMode:'native'|'literal';temporaryColumn:string;temporarySeparatorMode:'native'|'literal';temporarySeparator:string;
 /** "object_values" (round PY): the texts to keep, or limits for numbers, and which of an object's values counts. */
 chosen:readonly string[];atLeast:string;atMost:string;moment:'last'|'ever'|'first';}
export const DEFAULT_OCEL_FILTER:OcelFilterForm={chosen:[],atLeast:'',atMost:'',moment:'last',variant:'object_types',positive:true,key:'',values:'[]',names:'[]',level:'1',from:'',to:'',type:'',id:'',activity:'',minimum:'0',maximum:'100',counts:'{}',allowed:'{}',columnKind:'auto',matchingActivityKey:'ocel:activity',matchingObjectTypeKey:'ocel:type',temporaryColumnMode:'native',temporaryColumn:'',temporarySeparatorMode:'native',temporarySeparator:'',timestampKey:'ocel:timestamp',fromJson:'{"type":"timestamp","value":"2026-01-01T00:00:00Z"}',toJson:'{"type":"timestamp","value":"2026-01-02T00:00:00Z"}'};
export interface OcelSplitForm {variant:'connected_components'|'ancestors_descendants';type:string;maximum:string;degree:string;}
export const DEFAULT_OCEL_SPLIT:OcelSplitForm={variant:'connected_components',type:'',maximum:'',degree:''};
export interface OcelEnrichmentForm {mode:'native'|'selected';graphs:Record<typeof PREPARATION_GRAPHS[number][0],boolean>;lifecycle:'native'|'true'|'false';}
export function defaultOcelEnrichment():OcelEnrichmentForm {return {mode:'native',graphs:Object.fromEntries(PREPARATION_GRAPHS.map(([id])=>[id,true])) as OcelEnrichmentForm['graphs'],lifecycle:'native'};}
export interface OcelFlattenForm {type:string;activity:string;timestamp:string;}
export const DEFAULT_OCEL_FLATTEN:OcelFlattenForm={type:'',activity:'',timestamp:''};
export const polarityFilters=new Set<OcelFilterForm['variant']>(['event_attribute','event_attribute_exact','object_attribute_exact','object_attribute','object_types','objects','events','cc_object_type','object_values','steps']);
export const typeFilters=new Set<OcelFilterForm['variant']>(['start_events','end_events','activities_object_type','cc_object_type']);
export const attributeFilters=new Set<OcelFilterForm['variant']>(['event_attribute','event_attribute_exact','object_attribute_exact','object_attribute']);
export const listFilters=new Set<OcelFilterForm['variant']>(['object_types','objects','events']);
const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const escape=(value:string)=>value.replaceAll('\\','\\\\').replaceAll(',','\\,').replaceAll(':','\\:').replaceAll(';','\\;').replaceAll('|','\\|');
function parse(text:string,label:string):unknown {try{return parseNativeJson(text);}catch{throw new Error(`${label} must be valid JSON.`);}}
function names(value:unknown,label:string):string[] {if(!Array.isArray(value)||value.some(v=>typeof v!=='string'||!v))throw new Error(`${label} must be a JSON list of nonempty strings.`);return value;}
function required(value:string,label:string):string {if(!value.length)throw new Error(`${label} must not be empty.`);return value;}
function size(value:unknown,label:string,positive=false):string {const text=String(value);if(!/^\d+$/.test(text)||BigInt(text)>18446744073709551615n||positive&&BigInt(text)===0n)throw new Error(`${label} must be ${positive?'a positive':'an unsigned'} 64-bit integer.`);return text;}
export function typedOcelFilterValues(text:string):string {
 const values=parse(text,'Attribute values');if(!Array.isArray(values))throw new Error('Attribute values must be a JSON list of typed scalar entries.');
 return values.map(entry=>{if(!record(entry)||typeof entry.type!=='string')throw new Error('Each attribute value needs a type.');const value=entry.value;
  if(entry.type==='null'&&(value===undefined||value===null))return 'n:';
  if(entry.type==='string'&&typeof value==='string')return 's:'+escape(value);
  if(entry.type==='boolean'&&typeof value==='boolean')return 'b:'+value;
  if(entry.type==='integer'){const literal=nativeCell(entry,'value');const str=String(literal);if(/^-?\d+$/.test(str)&&BigInt(str)>=-9223372036854775808n&&BigInt(str)<=9223372036854775807n)return 'i:'+str;}
  if(entry.type==='decimal'){const literal=nativeCell(entry,'value');const str=String(literal);if(/^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(str)&&Number.isFinite(Number(str)))return 'd:'+str;}
  throw new Error('Use string, integer, decimal, boolean or null values. Integers must fit int64; decimals must be finite.');
 }).join(',');
}
export function ocelPreparationFilterQuery(form:OcelFilterForm):string {
 if(form.variant==='steps'){const steps=names(parse(form.names,'Steps'),'Steps');return new URLSearchParams({variant:'event_attribute',positive:String(form.positive),attribute_key:'ocel:activity',attribute_values:steps.map(step=>'s:'+escape(step)).join(',')}).toString();}
 // The last day counts whole: a bare date is its first moment.
 if(form.variant==='days'){const q=new URLSearchParams({variant:'timestamp'});if(form.from)q.set('from',form.from+'T00:00:00Z');if(form.to)q.set('to',form.to+'T23:59:59.999999Z');return q.toString();}
 const q=new URLSearchParams({variant:form.variant});const variant=form.variant;if(polarityFilters.has(variant))q.set('positive',String(form.positive));
 if(variant==='event_attribute_exact'||variant==='object_attribute_exact'){q.set('attribute_key',form.key);q.set('attribute_values_json',form.values);q.set('column_kind',form.columnKind);}
 else if(attributeFilters.has(variant)){q.set('attribute_key',form.key);const values=typedOcelFilterValues(form.values);if(values)q.set('attribute_values',values);}
 if(listFilters.has(variant)){const list=names(parse(form.names,'Names'),'Names');if(list.length)q.set(variant==='object_types'?'types':variant==='objects'?'ids':'event_ids',list.map(escape).join(','));}
 if(variant==='object_types'||variant==='objects'){const level=size(form.level,'Neighborhood level');if(BigInt(level)>32n)throw new Error('Neighborhood level must be from 0 through 32.');q.set('level',level);}
 if(variant==='timestamp'){if(form.from)q.set('from',form.from);if(form.to)q.set('to',form.to);}
 if(variant==='timestamp_exact'){q.set('timestamp_key',form.timestampKey);q.set('from_json',form.fromJson);q.set('to_json',form.toJson);}
 if(typeFilters.has(variant))q.set('object_type',required(form.type,'Object type'));
 if(variant==='object_values'){
  q.set('object_type',required(form.type,'Object type'));q.set('attribute_key',required(form.key,'Attribute'));q.set('moment',form.moment);
  const limit=(text:string,label:string)=>{const value=text.trim().replace(/,(?=\d{3}(\D|$))/g,'');if(!value||!Number.isFinite(Number(value)))throw new Error(`${label} must be a number.`);return String(Number(value));};
  if(form.atLeast.trim())q.set('at_least',limit(form.atLeast,'At least'));if(form.atMost.trim())q.set('at_most',limit(form.atMost,'At most'));
  if(form.chosen.length)q.set('values_json',JSON.stringify(form.chosen));else if(!q.has('at_least')&&!q.has('at_most'))throw new Error('Pick a value first.');
 }
 if(variant==='cc_object')q.set('object_id',required(form.id,'Object ID'));
 if(variant==='cc_activity')q.set('activity',required(form.activity,'Activity'));
 if(variant==='cc_length'){q.set('min_size',size(form.minimum,'Minimum component size'));q.set('max_size',size(form.maximum,'Maximum component size'));}
 if(variant==='object_count'){const counts=parse(form.counts,'Minimum counts');if(!record(counts))throw new Error('Minimum counts must be a JSON object.');const entries=Object.keys(counts).sort().map(key=>{required(key,'Count object type');return escape(key)+':'+size(nativeCell(counts,key),'Minimum count');});if(entries.length)q.set('minimum_counts',entries.join(','));}
 if(variant==='object_count_exact')q.set('minimum_counts_json',form.counts);
 if(variant==='activity_type_matching_exact'){
  q.set('allowed_json',form.allowed);q.set('activity_key',form.matchingActivityKey);q.set('object_type_key',form.matchingObjectTypeKey);
  if(form.temporaryColumnMode==='literal')q.set('temporary_column',form.temporaryColumn);
  if(form.temporarySeparatorMode==='literal')q.set('temporary_separator',form.temporarySeparator);
 }
 if(variant==='activity_type_matching'){const allowed=parse(form.allowed,'Allowed activities');if(!record(allowed))throw new Error('Allowed activities must be a JSON object.');const entries=Object.keys(allowed).sort().map(key=>{required(key,'Allowed object type');const list=names(allowed[key],'Allowed activities');if(!list.length)throw new Error('Allowed activity lists must not be empty.');return escape(key)+':'+list.map(escape).join('|');});if(entries.length)q.set('allowed',entries.join(';'));}
 return q.toString();
}
/** What is still missing before a part can be kept, in words; null when all is said. */
export function missingForPart(form:OcelFilterForm):string|null {
 if(form.variant==='days')return !form.from&&!form.to?'Choose the first or the last day first.':form.from&&form.to&&form.from>form.to?'The first day is after the last one.':null;
 const what=({object_types:'Tick at least one kind of object first.',steps:'Tick at least one step first.',objects:'Write at least one id first.'} as Record<string,string>)[form.variant];
 if(!what)return null;const chosen=parse(form.names,'Names');return Array.isArray(chosen)&&!chosen.length?what:null;
}
export function ocelPreparationSplitQuery(form:OcelSplitForm):string {const q=new URLSearchParams({variant:form.variant});if(form.variant==='ancestors_descendants'){q.set('object_type',required(form.type,'Central object type'));if(form.maximum)q.set('max_objects',size(form.maximum,'Maximum central objects',true));}else if(form.degree){const degree=Number(form.degree);if(!form.degree.trim()||!Number.isFinite(degree)||degree<0||degree>1)throw new Error('Maximum degree centrality must be from 0 through 1.');q.set('max_degree_centrality',form.degree);}return q.toString();}
export function ocelPreparationEnrichmentQuery(form:OcelEnrichmentForm):string {const options:OcelEnrichmentOptions={};if(form.mode==='selected')options.graphs=PREPARATION_GRAPHS.filter(([id])=>form.graphs[id]).map(([id])=>id);if(form.lifecycle!=='native')options.lifecycle_qualifiers=form.lifecycle==='true';return ocelEnrichmentQuery(options);}
export function ocelPreparationFlattenQuery(form:OcelFlattenForm):string {return ocelFlattenQuery({object_type:form.type,...(form.activity?{event_activity_attribute:form.activity}:{}),...(form.timestamp?{event_timestamp_attribute:form.timestamp}:{})});}

export interface OcelPreparedTable {columns:string[];count:number;rowAt:(index:number)=>unknown[];
 /** Of a flattened log's events: whether each has an activity, without which the log cannot be opened. */
 named?:boolean;}
const table=(columns:string[],rows:unknown[][]):OcelPreparedTable=>({columns,count:rows.length,rowAt:index=>rows[index]});
const obj=(value:unknown):Record<string,unknown>=>{if(!record(value))throw new Error('Native OCEL table record is invalid.');return value;};
const array=(value:unknown):unknown[]=>{if(!Array.isArray(value))throw new Error('Native OCEL relation array is invalid.');return value;};
export function preparedOcelTables(log:Record<string,unknown>):Record<string,OcelPreparedTable> {
 const events=Object.entries(obj(log['ocel:events'])),objects=Object.entries(obj(log['ocel:objects']));const links:unknown[][]=[],o2o:unknown[][]=[];
 const eventRows=events.map(([id,value],i)=>{const e=obj(value),ids=array(e['ocel:omap']),typed=array(e['ocel:typedOmap']);if(ids.length!==typed.length)throw new Error('Native OCEL relation positions are inconsistent.');typed.forEach((entry,k)=>{const relation=obj(entry);if(relation['ocel:oid']!==ids[k])throw new Error('Native OCEL relation identities are inconsistent.');links.push([links.length,i,id,k,ids[k],relation['ocel:qualifier']??null,nativeJson(relation)]);});return [i,id,e['ocel:activity'],e['ocel:timestamp'],nativeJson(ids),nativeJson(e['ocel:vmap']),nativeJson(e)];});
 const objectRows=objects.map(([id,value],i)=>{const o=obj(value);array(o['ocel:o2o']).forEach((entry,k)=>{const relation=obj(entry);o2o.push([o2o.length,i,id,k,relation['ocel:oid'],relation['ocel:qualifier']??null,nativeJson(relation)]);});return [i,id,o['ocel:type'],nativeJson(o['ocel:ovmap']),nativeJson(o)];});
 const changes=array(log['ocel:objectChanges']).map((value,i)=>{const change=obj(value),field=change['ocel:field'];if(typeof field!=='string')throw new Error('Native OCEL change field is invalid.');return [i,change['ocel:oid'],change['ocel:type']??null,change['ocel:timestamp'],field,nativeCell(change,field)??null,nativeJson(change)];});
 const metadata=Object.entries(log).filter(([key])=>!['ocel:events','ocel:objects','ocel:objectChanges','ocel:e2e'].includes(key)).map(([key,value])=>[key,nativeJson(value)]);
 return {events:table(['event_position','event_id','activity','timestamp','object_ids_json','attributes_json','native_event_json'],eventRows),objects:table(['object_position','object_id','object_type','attributes_json','native_object_json'],objectRows),relations:table(['relation_position','event_position','event_id','event_relation_position','object_id','qualifier','native_relation_json'],links),object_links:table(['link_position','object_position','source_object','object_link_position','target_object','qualifier','native_link_json'],o2o),changes:table(['change_position','object_id','object_type','timestamp','field','value','native_change_json'],changes),event_links:table(['link_position','native_link_json'],(log['ocel:e2e']===undefined?[]:array(log['ocel:e2e'])).map((value,i)=>[i,nativeJson(value)])),metadata:table(['native_key','native_value_json'],metadata)};
}
const xmlAttrs=(element:Element)=>Object.fromEntries(Array.from(element.attributes).map(a=>[a.name,a.value]));
interface XesField {kind:string;key:string|null;value:string|null;attributes:Record<string,string>;children?:XesField[];}
function xesFields(element:Element):XesField[] {return Array.from(element.children).filter(child=>!['event','trace'].includes(child.localName)).map(child=>({kind:child.localName,key:child.getAttribute('key'),value:child.getAttribute('value'),attributes:xmlAttrs(child),...(child.children.length?{children:xesFields(child)}:{})}));}
/** From this many characters on, a flattened log is read a few cases at a time, as its tables show them. */
export const FLATTENED_WHOLE_CHARACTERS=2_000_000;
const CASES_READ_AT_ONCE=200,ACTIVITY=' key="concept:name" value="';
export function flattenedXesTables(raw:string,wholeUpTo=FLATTENED_WHOLE_CHARACTERS):Record<string,OcelPreparedTable> {
 return (raw.length>wholeUpTo?casesOnDemand(raw):undefined)??wholeXesTables(raw);
}
// Round OJ: 200,940 events read as one document held the page for four seconds
// to show the first rows. What stands before the first case is read at once,
// the cases in groups when a row of theirs is asked for. Undefined where the
// text is not written the way the backend writes it.
function casesOnDemand(raw:string):Record<string,OcelPreparedTable>|undefined {
 const first=raw.indexOf('<trace>'),end=raw.lastIndexOf('</log>'),root=raw.indexOf('<log'),rootEnd=raw.indexOf('>',root);
 if(first<0||root<0||root>first||end<first||raw.includes('<!--')||raw.includes('<![CDATA['))return undefined;
 // Where each group of cases starts, and how many cases and events stand before it.
 const groups:{at:number;cases:number;events:number}[]=[];let cases=0,events=0,event=raw.indexOf('<event>',first),after=first,name=0,named=true;
 for(let at=first;at>=0;at=raw.indexOf('<trace>',after)){
  if(cases%CASES_READ_AT_ONCE===0)groups.push({at,cases,events});
  const close=raw.indexOf('</trace>',at);if(close<0)return undefined;
  while(event>=0&&event<close){
   const next=raw.indexOf('<event>',event+7);events++;
   if(name>=0&&name<event)name=raw.indexOf(ACTIVITY,event);
   if(name<0||name>(next>=0&&next<close?next:close)||raw[name+ACTIVITY.length]==='"')named=false;
   event=next;
  }
  cases++;after=close+8;
 }
 if(raw.slice(after,end).trim())return undefined;
 const open=raw.slice(root,rootEnd+1),head=wholeXesTables(`${raw.slice(root,first)}</log>`);
 let held:{group:number;tables:Record<string,OcelPreparedTable>}|undefined;
 const rowOf=(name:'cases'|'events')=>(index:number):unknown[]=>{
  let low=0,high=groups.length-1;while(low<high){const middle=(low+high+1)>>1;if(groups[middle][name]<=index)low=middle;else high=middle-1;}
  if(held?.group!==low)held={group:low,tables:wholeXesTables(`${open}${raw.slice(groups[low].at,groups[low+1]?.at??end)}</log>`)};
  const row=held.tables[name].rowAt(index-groups[low][name]);return row&&[Number(row[0])+groups[low].cases,...row.slice(1)];
 };
 return {events:{columns:head.events.columns,count:events,rowAt:rowOf('events'),named},cases:{columns:head.cases.columns,count:cases,rowAt:rowOf('cases')},metadata:head.metadata};
}
function wholeXesTables(raw:string):Record<string,OcelPreparedTable> {
 const document=new DOMParser().parseFromString(raw,'application/xml');if(document.getElementsByTagName('parsererror').length||document.documentElement.localName!=='log')throw new Error('The backend returned invalid flattened XES.');
 const traces=Array.from(document.documentElement.children).filter(child=>child.localName==='trace');const rows:unknown[][]=[];const cases=traces.map((trace,i)=>{const attrs=xesFields(trace),id=attrs.find(a=>a.key==='concept:name')?.value??'';const events=Array.from(trace.children).filter(child=>child.localName==='event');events.forEach((event,k)=>{const fields=xesFields(event);rows.push([i,id,k,fields.find(a=>a.key==='concept:name')?.value??null,fields.find(a=>a.key==='time:timestamp')?.value??null,JSON.stringify(fields)]);});return [i,id,events.length,JSON.stringify(attrs)];});
 return {events:{...table(['trace_position','case_id','event_position','activity','timestamp','typed_attributes_json'],rows),named:rows.every(row=>typeof row[3]==='string'&&!!row[3])},cases:table(['trace_position','case_id','event_count','typed_attributes_json'],cases),metadata:table(['root_attributes_json','native_log_fields_json'],[[JSON.stringify(xmlAttrs(document.documentElement)),JSON.stringify(xesFields(document.documentElement))]])};
}
export function ocelPreparedCsv(selected:OcelPreparedTable):Blob {const quote=(value:unknown)=>'"'+cellText(value).replaceAll('"','""')+'"';const lines=[selected.columns.map(quote).join(',')];for(let i=0;i<selected.count;i++)lines.push(selected.rowAt(i).map(quote).join(','));return csvBlob([lines.join('\r\n')+'\r\n']);}
export interface OcelPreparedOutput {position:number;central_object?:string;log:Record<string,unknown>;
 /** The log to open; absent where only the first rows came back (round MT), and then `counts` has the sizes of the whole result. */
 open_log?:Record<string,unknown>;counts?:OcelPreparedCounts;tables:Record<string,OcelPreparedTable>;}
export interface OcelPreparationRun {method:OcelPreparationMethod;variant:string;source:{name:string;size:number;sha256:string};raw:string;report_json:string;result?:OcelFilterResult|OcelSplitResult|OcelEnrichmentResult;outputs:OcelPreparedOutput[];flattened?:Record<string,OcelPreparedTable>;
 /** The request's query, for the result's wording and file names. */
 query?:string;}
function preparationError(raw:string,status:number):string {try{const answer:unknown=JSON.parse(raw);if(record(answer)&&answer.error)return String(answer.error);}catch{/* not JSON: the status says it */}return `OCEL preparation returned ${status}.`;}
const preparationFailure=async(response:Response)=>preparationError(await response.text(),response.status);
// Round MT: a prepared log of 100,000 events came back whole twice, 300 MB of
// JSON, and its parts around each order ran out of memory. The app asks for the
// first rows of a large result with the sizes of its tables, and for the file
// of a result only when it is opened or saved (preparedOcelResultFile).
export const PREPARED_ROWS_SHOWN=500;
/** The table sizes of one result of which only the first rows were returned. */
export interface OcelPreparedCounts {events:number;objects:number;relations:number;object_links:number;object_changes:number;}
export interface OcelPreparationPreview {rows:number;outputs:OcelPreparedCounts[];}
const rowCount=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
function preparationPreview(value:unknown,outputs:number):OcelPreparationPreview {const counts=record(value)&&rowCount(value.rows)&&Array.isArray(value.outputs)?value.outputs as unknown[]:null;if(!counts||counts.length!==outputs||!counts.every(entry=>record(entry)&&['events','objects','relations','object_links','object_changes'].every(key=>rowCount(entry[key]))))throw new Error('The backend returned an invalid preview of the prepared log.');return value as unknown as OcelPreparationPreview;}
/** How many rows a table of a result has, also where only its first rows were returned. */
export function preparedRowCount(output:OcelPreparedOutput,name:string):number {const counts=output.counts;const known:Record<string,number|undefined>=counts?{events:counts.events,objects:counts.objects,relations:counts.relations,object_links:counts.object_links,changes:counts.object_changes}:{};return known[name]??output.tables[name]?.count??0;}
export async function requestOcelPreparation(method:OcelPreparationMethod,file:File,query:string,signal?:AbortSignal,previewRows?:number):Promise<OcelPreparationRun> {
 if(method!=='flatten'){const parameters=new URLSearchParams(query);parameters.set('include_open_source','true');if(previewRows)parameters.set('preview_rows',String(previewRows));query=parameters.toString();}
 const cancelled=()=>{if(signal?.aborted)throw new DOMException('Preparation cancelled','AbortError');};cancelled();const form=new FormData();appendOcelLog(form,file,file.name);// The log is hashed beside the request (round OL).
 const [sha256,response]=await Promise.all([fileSha256(file),backendFetch('/api/ocel/'+method+(query?'?'+query:''),{method:'POST',body:form,...(signal?{signal}:{})})]);cancelled();const source={name:file.name,size:file.size,sha256};const raw=await response.text();
 if(!response.ok)throw new Error(preparationError(raw,response.status));
 let result:OcelPreparationRun['result'];const outputs:OcelPreparedOutput[]=[];let flattened:OcelPreparationRun['flattened'];let variant='XES';
 if(method==='flatten')flattened=flattenedXesTables(raw);else {let value:unknown;try{value=parseNativeJson(raw);}catch{throw new Error('The backend returned invalid OCEL preparation JSON.');}const valid=method==='filter'?isOcelFilterResult(value):method==='split'?isOcelSplitResult(value):isOcelEnrichmentResult(value);if(!valid)throw new Error('The backend returned an invalid OCEL preparation result.');result=value as NonNullable<OcelPreparationRun['result']>;variant=result.variant;const requested=new URLSearchParams(query).get('variant');if(requested&&requested.toLowerCase()!==variant.toLowerCase())throw new Error('The backend returned a different preparation variant.');
  const openSource=(value:unknown)=>{if(!record(value)||!isOcelJsonDocument(value)||!Array.isArray(value.events)||!Array.isArray(value.objects))throw new Error('The backend returned an invalid prepared OCEL 2.0 source.');return value;};
  const partial=(result as {preview?:unknown}).preview;
  if(partial!==undefined){const logs=result.family==='OCEL_SPLIT'?result.logs:[result.log];const preview=preparationPreview(partial,logs.length),around=result.variant==='ANCESTORS_DESCENDANTS';logs.forEach((entry,position)=>{const log=around?obj(entry.log):entry;outputs.push({position,...(around?{central_object:String(entry.central_object)}:{}),log,counts:preview.outputs[position],tables:preparedOcelTables(log)});});}
  else if(result.family==='OCEL_SPLIT'){if(!Array.isArray(result.open_logs)||result.open_logs.length!==result.logs.length)throw new Error('Prepared OCEL opening sources do not match the returned projections.');const splitResult=result;splitResult.logs.forEach((entry,position)=>{const log=splitResult.variant==='ANCESTORS_DESCENDANTS'?obj(entry.log):entry;outputs.push({position,...(splitResult.variant==='ANCESTORS_DESCENDANTS'?{central_object:String(entry.central_object)}:{}),log,open_log:openSource(splitResult.open_logs![position]),tables:preparedOcelTables(log)});});}else outputs.push({position:0,log:result.log,open_log:openSource(result.open_log),tables:preparedOcelTables(result.log)});
 }
 // Made when it is saved: with a large flattened log it is the text once more.
 const report=()=>`{"family":"OCEL_PREPARATION_REPORT","request":${JSON.stringify({method,source,parameters:Object.fromEntries(new URLSearchParams(query)),query})},"response":${method==='flatten'?JSON.stringify({format:'xes',data:raw}):raw}}`;
 return {method,variant,source,raw,get report_json(){return report();},result,outputs,flattened,query};
}
// Round LN: the result panel says what the run did in words before its tables.
export interface OcelPreparationSummary {headline:string;openLabel:string;saveLabel:string;}
// Round PU: the kinds of object there are few of beside the others, such as
// suppliers and users: they take part in so much that they tie a log together.
export function sharedObjectTypes(types:readonly {type:string;objects:number}[]):string[] {
 const most=Math.max(0,...types.map(t=>t.objects));const shared=types.filter(t=>t.objects>0&&t.objects*20<=most).map(t=>t.type);
 return types.filter(t=>t.objects>0).length-shared.length>1?shared:[];
}
const listed=(names:readonly string[])=>names.length>1?`${names.slice(0,-1).join(', ')} and ${names[names.length-1]}`:names[0];
const count=(value:number,one:string,many:string)=>`${value.toLocaleString('en-US')} ${value===1?one:many}`;
export function ocelPreparationSummary(run:OcelPreparationRun,totals?:{events:number;objects:number}|null,shared:readonly string[]=[]):OcelPreparationSummary {
 const type=new URLSearchParams(run.query??'').get('object_type');
 if(run.method==='flatten'){const cases=run.flattened?.cases.count??0,events=run.flattened?.events.count??0;return {headline:events?`${count(cases,'case','cases')}${type?`, one for each ${type} object,`:''} with ${count(events,'event','events')}.`:`No events${type?`: no ${type} object takes part in an event`:''}.`,openLabel:'Open as an event log',saveLabel:'Save as XES'};}
 const save='Save as OCEL 2.0 JSON';
 if(run.method==='split'){const result=run.result?.family==='OCEL_SPLIT'?run.result:null,parts=run.outputs.length,all=result?.truncated?result.candidate_count:parts;const more=result?.truncated?` Showing the first ${result.returned_count.toLocaleString('en-US')}.`:'';
  if(!parts)return {headline:'No parts: nothing to split by these settings.',openLabel:'Open this part',saveLabel:save};
  if(parts===1&&run.variant!=='ANCESTORS_DESCENDANTS'&&!result?.truncated)return {headline:'Only one part: all objects are connected through the events they share.'+(shared.length?` The few ${listed(shared)} objects take part in the events of many others. Leave them out, open the filtered log and split that.`:' To get parts, leave out the kind of object that most others share, then split the filtered log.'),openLabel:'Open this part',saveLabel:save};
  return {headline:(run.variant==='ANCESTORS_DESCENDANTS'?`${count(all,'part','parts')}, one around each ${type??'chosen'} object with the objects before and after it.`:`${count(all,'separate part','separate parts')}: groups of objects that never share an event.`)+more+' Pick one to open.',openLabel:'Open this part',saveLabel:save};}
 const out=run.outputs[0];const rows=(name:string)=>out?preparedRowCount(out,name):0;const events=rows('events'),objects=rows('objects');
 if(run.method==='enrich'){const links=rows('object_links');return {headline:`Added the relations between objects: the log now has ${count(links,'relation','relations')} between its ${count(objects,'object','objects')}.`,openLabel:'Open the enriched log',saveLabel:save};}
 if(!events&&!objects)return {headline:'Nothing matches this filter: the result is empty. Change the filter and run it again.',openLabel:'Open the filtered log',saveLabel:save};
 const of=(value:number,total:number|undefined,one:string,many:string)=>total!==undefined&&total>=value?`${value.toLocaleString('en-US')} of ${count(total,one,many)}`:count(value,one,many);
 return {headline:`Kept ${of(events,totals?.events,'event','events')} and ${of(objects,totals?.objects,'object','objects')}.`,openLabel:'Open the filtered log',saveLabel:save};
}
// Named after the source and what was done ("orders (filtered).json", "orders (Order).xes" as an object type's log is).
export function preparedOcelFile(run:OcelPreparationRun,position=0):File {const base=sourceBase(run);if(run.method==='flatten'){const type=new URLSearchParams(run.query??'').get('object_type');return new File([run.raw],type?`${base} (${type}).xes`:`flattened-${base}.xes`,{type:'application/xml'});}const output=run.outputs[position];if(!output)throw new Error('Select a returned OCEL projection.');if(!output.open_log)throw new Error('Only the first rows of this result were returned.');return new File([nativeJson(output.open_log)],preparedOcelName(run,output),{type:'application/json'});}
const sourceBase=(run:OcelPreparationRun)=>run.source.name.replace(/\.gz$/i,'').replace(/\.[^.]+$/,'');
function preparedOcelName(run:OcelPreparationRun,output:OcelPreparedOutput):string {const base=sourceBase(run);const what=run.method==='filter'?'filtered':run.method==='enrich'?'with object relations':output.central_object!==undefined?`around ${output.central_object}`:`part ${output.position+1}`;return `${base} (${what}).json`;}
/** The file of a result to open or save: asked from the backend where only the first rows of the result came back.
 * With `toOpen` the backend reads it as it answers, and the file need not go back to it. */
export async function preparedOcelResultFile(run:OcelPreparationRun,position:number,source:File|null,signal?:AbortSignal,toOpen=false):Promise<File> {
 const output=run.outputs[position];if(run.method==='flatten'||!output||output.open_log)return preparedOcelFile(run,position);
 if(!source)throw new Error('Open the object-centric log again to get the whole result.');
 const parameters=new URLSearchParams(run.query);parameters.delete('include_open_source');parameters.delete('preview_rows');parameters.set('output',String(output.position));if(toOpen)parameters.set('open_output','true');const form=new FormData();appendOcelLog(form,source,source.name);
 const response=await backendFetch(`/api/ocel/${run.method}?${parameters}`,{method:'POST',body:form,...(signal?{signal}:{})});if(!response.ok)throw new Error(await preparationFailure(response));
 const log=await ocelFileOf(response);signal?.throwIfAborted();if(!log)throw new Error('The backend returned an invalid prepared OCEL 2.0 source.');const file=new File([log],preparedOcelName(run,output)+(log.type==='application/gzip'?'.gz':''),{type:log.type});markObjectCentricFile(file);nameAnsweredOcelLog(file,response);return file;
}
