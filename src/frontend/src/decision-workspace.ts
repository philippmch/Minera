import {decisionTablesQuery,type DecisionTablesRequestOptions} from './api';
import {importedModelFetch} from './imported-model-binding';
import {isDataPetriNetResult,isDecisionAttributeTablesResult,isDecisionTablesResult,type DataPetriNetResult,type DecisionAttributeTablesResult,type DecisionTablesResult,type PetriNetModel} from './types';
import {parseNativeJson,nativeCell,nativeJson} from './native-json';
import {type LogQuerySchema} from './log-query';
import {type OcelPreparedTable} from './ocel-preparation';
export type DecisionMode='tables'|'guarded';
export interface DecisionForm {mode:DecisionMode;miner:string;activity:string;attributes:string;caseAttributes:'native'|'true'|'false';lookback:string;depth:string;split:string;leaf:string;categories:string;thresholds:string;gain:string;conversion:'native'|'standard'|'transition_bordered';diagnostics:'native'|'true'|'false';}
export function defaultDecisionForm(miner='inductive'):DecisionForm{return {mode:'guarded',miner,activity:'',attributes:'',caseAttributes:'native',lookback:'',depth:'',split:'',leaf:'',categories:'',thresholds:'',gain:'',conversion:'native',diagnostics:'native'};}
export interface DecisionWorkspace {family:'DECISION_WORKSPACE';source_id:string;dataset:string;miner:string;mode:DecisionMode;source:{case_count:number;event_count:number};result:DecisionTablesResult|DecisionAttributeTablesResult|DataPetriNetResult;underlying_pnml:string;}
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const count=(v:unknown):v is number=>Number.isSafeInteger(v)&&(v as number)>=0;
export function validDecisionWorkspace(v:unknown):v is DecisionWorkspace {return record(v)&&v.family==='DECISION_WORKSPACE'&&typeof v.source_id==='string'&&!!v.source_id&&typeof v.dataset==='string'&&typeof v.miner==='string'&&!!v.miner&&record(v.source)&&count(v.source.case_count)&&count(v.source.event_count)&&typeof v.underlying_pnml==='string'&&v.underlying_pnml.includes('<pnml')&&(v.mode==='tables'?isDecisionTablesResult(v.result)||isDecisionAttributeTablesResult(v.result):v.mode==='guarded'&&isDataPetriNetResult(v.result)&&v.result.miner===v.miner&&!!v.result.decision_tables);}
function integer(value:string,label:string,min:number,max=Number.MAX_SAFE_INTEGER):number|undefined {if(value==='')return undefined;if(!/^\d+$/.test(value)||!Number.isSafeInteger(Number(value))||Number(value)<min||Number(value)>max)throw new Error(`${label} must be an integer from ${min} through ${max}.`);return Number(value);}
export function decisionQuery(form:DecisionForm,schema:LogQuerySchema):URLSearchParams {
 if(!form.miner)throw new Error('Choose a workflow model.');const options:DecisionTablesRequestOptions={lookback:integer(form.lookback,'Decision lookback',1,64),activity_attribute:form.activity||undefined,include_trace_attributes:form.caseAttributes==='native'?undefined:form.caseAttributes==='true',attributes:form.attributes?form.attributes.split(',').map(x=>x.trim()):undefined,process_tree_variant:form.miner==='inductive'&&form.conversion!=='native'?form.conversion:undefined};
 if(form.mode==='guarded'){options.max_depth=integer(form.depth,'Tree depth',0,64);options.min_split=integer(form.split,'Minimum split',2);options.min_leaf=integer(form.leaf,'Minimum leaf',1);options.max_categories=integer(form.categories,'Category candidates',1);options.max_thresholds=integer(form.thresholds,'Threshold candidates',1);if(form.gain){const value=Number(form.gain);if(!Number.isFinite(value)||value<0)throw new Error('Minimum gain must be finite and non-negative.');options.min_gain=value;}}
 const q=new URLSearchParams(decisionTablesQuery(options));q.set('miner',form.miner);q.set('source_id',schema.source_id);q.set('include_workspace','true');q.set('preview_rows',String(DECISION_PREVIEW_ROWS));if(form.mode==='guarded'&&form.diagnostics!=='native')q.set('include_decision_diagnostics',form.diagnostics);return q;
}
// Tables too large to encode come by attribute with this many rows; the
// server writes the CSV of all of them.
export const DECISION_PREVIEW_ROWS=200;
// A table cell shows at most this many characters; CSV downloads and the
// complete decision data keep every value whole.
export const DECISION_CELL_PREVIEW_CHARACTERS=2000;
// The cut never splits a surrogate pair, so the preview stays well-formed text.
export function decisionCellPreview(text:string):string {if(text.length<=DECISION_CELL_PREVIEW_CHARACTERS)return text;let end=DECISION_CELL_PREVIEW_CHARACTERS;const unit=text.charCodeAt(end-1),next=text.charCodeAt(end);if(unit>=0xd800&&unit<=0xdbff&&next>=0xdc00&&next<=0xdfff)end-=1;return text.slice(0,end)+`… (${text.length} characters; the CSV download has the complete value)`;}
/** `whole`: this is the start of the table the server keeps for `place`. */
export type DecisionTable=OcelPreparedTable&{whole?:{rows:number;place:number}};
/** The tables of either kind of result. */
export function encodedDecisions(result:DecisionWorkspace['result']):DecisionTablesResult|DecisionAttributeTablesResult {return result.family==='DATA_PETRI_NET'?result.decision_tables!:result;}
export function decisionTables(workspace:DecisionWorkspace):Record<string,DecisionTable> {
 const result=workspace.result,encoded=encodedDecisions(result);const tables:Record<string,DecisionTable>={};const table=(columns:string[],rows:unknown[][]):OcelPreparedTable=>({columns,count:rows.length,rowAt:i=>rows[i]});
 // Rows holding whole native JSON values are built when first read, so a
 // large result serializes only the rows a page or a download asks for.
 const lazy=<T,>(columns:string[],items:readonly T[],build:(item:T,i:number)=>unknown[]):OcelPreparedTable=>{const rows=new Map<number,unknown[]>();return {columns,count:items.length,rowAt:i=>{let row=rows.get(i);if(!row){row=build(items[i],i);rows.set(i,row);}return row;}};};
 const keys=['trace_count','observed_traces','replayed_traces','aligned_traces','alignment_failures','activity_attribute'];tables.diagnostics=table(keys,[[...keys.map(k=>nativeCell(encoded,k))]]);const source=['source_id','dataset','miner','mode'];tables.source=table([...source,'case_count','event_count'],[[...source.map(k=>nativeCell(workspace,k)),nativeCell(workspace.source,'case_count'),nativeCell(workspace.source,'event_count')]]);
 if(encoded.variant==='attributes'){
  tables.decision_points=lazy(['table_position','place','classes','attributes','rows'],encoded.tables,(t,i)=>[i,nativeCell(t,'place'),nativeJson(t.classes),nativeJson(t.attributes.map(a=>a.key)),t.row_count]);
  tables.attributes=table(['table_position','place','attribute','numeric','different_values'],encoded.tables.flatMap((t,i)=>t.attributes.map(a=>[i,nativeCell(t,'place'),a.key,a.numeric,a.value_count])));
  for(const [i,t] of encoded.tables.entries())tables['training_'+i]={...table(['row_position','target','class',...t.attributes.map(a=>a.key)],t.rows.map((row,j)=>[j,row.target,t.classes[row.target],...row.values])),whole:{rows:t.row_count,place:t.place}};
 }else tables.decision_points=lazy(['table_position','place','classes','features','rows','native_table_json'],encoded.tables,(t,i)=>[i,nativeCell(t,'place'),nativeJson(t.classes),nativeJson(t.feature_names),t.rows.length,nativeJson(t)]);
 tables.classes=table(['table_position','place','target','class'],encoded.tables.flatMap((t,i)=>t.classes.map((label,j)=>[i,nativeCell(t,'place'),j,label])));
 if(encoded.variant!=='attributes')for(const [i,t] of encoded.tables.entries())tables['training_'+i]=table(['row_position','target','class',...t.feature_names],t.rows.map((row,j)=>[j,nativeCell(row,'target'),t.classes[row.target],...row.features.map((_,k)=>nativeCell(row.features,k))]));
 if(result.family==='DATA_PETRI_NET'){
  tables.transitions=lazy(['index','activity','silent','inputs','outputs','guard','read_variables','write_variables','native_transition_json'],result.transitions,t=>[nativeCell(t,'index'),t.activity,t.silent,nativeJson(t.inputs),nativeJson(t.outputs),t.guard,nativeJson(t.read_variables),nativeJson(t.write_variables),nativeJson(t)]);
  tables.variables=table(['transition','role','position','name'],result.transitions.flatMap(t=>[...t.read_variables.map((v,i)=>[nativeCell(t,'index'),'read',i,v]),...t.write_variables.map((v,i)=>[nativeCell(t,'index'),'write',i,v])]));
  tables.rules=lazy(['point_position','place','native_decision_point_json'],result.decisions.decision_points,(p,i)=>[i,nativeCell(p,'place'),nativeJson(p)]);
 }
 return tables;
}
export function decisionPetriModel(result:DataPetriNetResult):{net:PetriNetModel;labels:{activities:{name:string}[]}} {return {net:{place_count:result.place_count,source:result.source,sink:result.sink,transitions:result.transitions.map(t=>({activity:t.activity===null?null:result.activities.indexOf(t.activity),inputs:t.inputs,outputs:t.outputs}))},labels:{activities:result.activities.map(name=>({name}))}};}
export interface DecisionRun {value:DecisionWorkspace;raw:string;report:string;tables:Record<string,DecisionTable>;wholeTable?:(place:number,signal?:AbortSignal)=>Promise<Blob>;}
export function embeddedDecisionRun(result:DecisionTablesResult,dataset:string,caseCount:number,eventCount:number):DecisionRun {const raw=nativeJson(result),value:DecisionWorkspace={family:'DECISION_WORKSPACE',source_id:'',dataset,miner:'embedded export',mode:'tables',source:{case_count:caseCount,event_count:eventCount},result,underlying_pnml:''};return {value,raw,report:`{"family":"DECISION_WORKSPACE_REPORT","origin":"loaded_export","dataset":${JSON.stringify(dataset)},"native_result":${raw}}`,tables:decisionTables(value)};}
export async function runDecisionWorkspace(form:DecisionForm,schema:LogQuerySchema,signal?:AbortSignal):Promise<DecisionRun>{
 const q=decisionQuery(form,schema),route=form.mode==='tables'?'decision-tables':'data-petri-net';const response=await importedModelFetch('/api/'+route+'?'+q,{method:'POST',...(signal?{signal}:{})});const raw=await response.text();let value:unknown;try{value=parseNativeJson(raw);}catch{throw new Error('The backend returned invalid decision JSON.');}if(record(value)&&'error'in value)throw new Error(String(value.error));if(!response.ok)throw new Error('Decision backend returned '+response.status+'.');if(!validDecisionWorkspace(value))throw new Error('The backend returned an invalid native decision workspace.');if(value.source_id!==schema.source_id||value.miner!==form.miner||value.mode!==form.mode||value.source.case_count!==schema.case_count||value.source.event_count!==schema.event_count)throw new Error('Decision result does not match the selected source and model.');
 const tables=decisionTables(value);tables.configuration={columns:['parameter','value'],count:q.size,rowAt:i=>Array.from(q.entries())[i]};return {value,raw,report:`{"family":"DECISION_WORKSPACE_REPORT","request":${JSON.stringify({route,parameters:Object.fromEntries(q)})},"response":${raw}}`,tables,wholeTable:async(place,wholeSignal)=>{const all=new URLSearchParams(q);all.delete('preview_rows');all.set('table_csv',String(place));const answer=await importedModelFetch('/api/decision-tables?'+all,{method:'POST',...(wholeSignal?{signal:wholeSignal}:{})});if(!answer.ok){const text=await answer.text();let said='';try{const failure:unknown=JSON.parse(text);if(record(failure)&&typeof failure.error==='string')said=failure.error;}catch{/* not JSON */}throw new Error(said||'Decision backend returned '+answer.status+'.');}return answer.blob();}};
}
