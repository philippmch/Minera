import { type LlmProvider,type LlmRuntimeStatus,isLlmRuntimeStatus,llmCompletionRequest,requestLlmCompletion } from "./llm";
import { backendFetch } from "./backend-fetch";
import {downloadBlob,ZIPPED_ABOVE} from "./download";
import {rememberKeptUpload} from "./kept-uploads";
import {activeMiningSourceBytes} from "./active-mining-source";
import type {LlmCallOverrides} from "./provider-call-config";
export interface LogQuerySchema {family:"LOG_QUERY_SCHEMA";source_id:string;dataset?:string;event_count:number;case_count:number|null;table_name:string;event_index_column:string;sqlite_available:boolean;duckdb_configured:boolean;cluster_runtime_configured?:boolean;columns:string[];/** The columns a CSV log was opened with (round MY); null for XES, whose columns carry the standard names. */roles?:LogColumnRoles|null;}
export interface LogColumnRoles {case:string|null;activity:string|null;timestamp:string|null;resource:string|null;}
export type QueryEngine="sqlite"|"duckdb";
export type QueryCell=null|string|number|boolean|QueryCell[]|{[key:string]:QueryCell};
export interface LogQueryResult {family:"LOG_QUERY";engine:QueryEngine;source_id:string;sql:string;event_index_column:string;columns:string[];rows:QueryCell[][];output_truncated:boolean;can_filter:boolean;selected_event_indices:number[];}
export function isLogQuerySchema(value:unknown):value is LogQuerySchema {if(!value||typeof value!=="object")return false;const r=value as Partial<LogQuerySchema>;return r.family==="LOG_QUERY_SCHEMA"&&typeof r.source_id==="string"&&(r.dataset===undefined||typeof r.dataset==="string")&&typeof r.table_name==="string"&&typeof r.event_index_column==="string"&&Number.isSafeInteger(r.event_count)&&r.event_count!>=0&&(r.case_count===null||Number.isSafeInteger(r.case_count)&&r.case_count!>=0)&&typeof r.sqlite_available==="boolean"&&typeof r.duckdb_configured==="boolean"&&(r.cluster_runtime_configured===undefined||typeof r.cluster_runtime_configured==="boolean")&&Array.isArray(r.columns)&&r.columns.every(c=>typeof c==="string")&&(r.roles===undefined||r.roles===null||typeof r.roles==="object"&&[r.roles.case,r.roles.activity,r.roles.timestamp,r.roles.resource].every(c=>c===null||typeof c==="string"));}
const cell=(value:unknown,depth=0):value is QueryCell=>depth<64&&(value===null||typeof value==="string"||typeof value==="boolean"||typeof value==="number"&&Number.isFinite(value)||Array.isArray(value)&&value.every(v=>cell(v,depth+1))||!!value&&typeof value==="object"&&Object.values(value).every(v=>cell(v,depth+1)));
export function isLogQueryResult(value:unknown):value is LogQueryResult {if(!value||typeof value!=="object")return false;const r=value as Partial<LogQueryResult>;return r.family==="LOG_QUERY"&&(r.engine==="sqlite"||r.engine==="duckdb")&&typeof r.source_id==="string"&&typeof r.sql==="string"&&typeof r.event_index_column==="string"&&Array.isArray(r.columns)&&r.columns.every(c=>typeof c==="string")&&Array.isArray(r.rows)&&r.rows.every(row=>Array.isArray(row)&&row.length===r.columns!.length&&row.every(v=>cell(v)))&&typeof r.output_truncated==="boolean"&&typeof r.can_filter==="boolean"&&Array.isArray(r.selected_event_indices)&&r.selected_event_indices.every(i=>Number.isSafeInteger(i)&&i>=0);}
async function responseJson<T>(response:Response,guard:(value:unknown)=>value is T):Promise<T>{const value:unknown=await response.json().catch(()=>null);if(value&&typeof value==="object"&&"error"in value)throw new Error(String((value as {error:unknown}).error));if(!response.ok)throw new Error(`Query backend returned ${response.status}.`);if(!guard(value))throw new Error("The backend returned an invalid query result.");return value;}
/** roles: also asks which columns the log was opened with. */
export async function requestLogQuerySchema(signal?:AbortSignal,roles=false){return responseJson(await backendFetch(roles?"/api/log-query/schema?roles=true":"/api/log-query/schema",signal?{signal}:{}),isLogQuerySchema);}
function queryUrl(route:string,schema:LogQuerySchema,engine:QueryEngine,extra:Record<string,string>={}){return route+"?"+new URLSearchParams({source_id:schema.source_id,engine,...extra});}
/** large: the answer may be as large as any (round OM: every event of a big log), not 16 MB of values. */
export async function requestLogQuery(schema:LogQuerySchema,engine:QueryEngine,sql:string,limit:number,signal?:AbortSignal,large=false):Promise<LogQueryResult>{if(!sql.trim())throw new Error("Enter SQL to execute.");if(!Number.isSafeInteger(limit)||limit<1||limit>1000000)throw new Error("Row limit must be from 1 through 1000000.");const result=await responseJson(await backendFetch(queryUrl("/api/log-query",schema,engine,{limit:String(limit),...(large?{large:"true"}:{})}),{method:"POST",headers:{"Content-Type":"text/plain; charset=utf-8"},body:activeMiningSourceBytes(sql),...(signal?{signal}:{})}),isLogQueryResult);if(result.source_id!==schema.source_id||result.engine!==engine)throw new Error("The source log changed; refresh the query workspace.");return result;}
/** keep: the backend keeps the file it wrote, so that opening it names it instead of sending it back (round NX, as round MN for groups). A table's events come as its rows (round OD). */
export async function requestQueryFilter(schema:LogQuerySchema,engine:QueryEngine,sql:string,mode:"cases"|"events",format:"xes"|"json",signal?:AbortSignal,keep=false):Promise<Blob>{const response=await backendFetch(queryUrl("/api/log-query/export",schema,engine,{mode,format,...(keep?{keep:"true",rows:"true"}:format==="xes"&&schema.event_count>ZIPPED_ABOVE?{gzip:"true"}:{})}),{method:"POST",headers:{"Content-Type":"text/plain; charset=utf-8"},body:activeMiningSourceBytes(sql),...(signal?{signal}:{})});if(!response.ok){const value=await response.json().catch(()=>null);throw new Error(value?.error||`Filter export returned ${response.status}.`);}const blob=await response.blob();rememberKeptUpload(blob,response.headers?.get("X-Minera-Kept-Upload"));return blob;}
export function generatedSql(response:string):string {const match=response.match(/```sql\s*([\s\S]*?)```/);if(!match||!match[1].trim())throw new Error("The model response must contain a nonempty SQL block between ```sql and ```.");return match[1].trim().replace(/ordabcchrordabc(\d+)ordabcchr/g,(_,digits:string)=>String.fromCodePoint(Number(digits)));}
export function queryPrompt(schema:LogQuerySchema,engine:QueryEngine,question:string,filter:boolean):string {if(!question.trim())throw new Error("Enter a question or filter instruction.");return [`Generate one read-only ${engine==="sqlite"?"SQLite":"DuckDB"} SELECT query for this instruction:`,question,`Table: "${schema.table_name.replaceAll('"','""')}". Columns (quote literal names with double quotes):`,...schema.columns.map(c=>JSON.stringify(c)),`Each row is one event. The source event identity column is ${JSON.stringify(schema.event_index_column)}.`,filter?"Return all columns of all events in matching cases, including the source event identity. Use a case-membership subquery if only some events match.":"Return the requested aggregates or rows.","Use only this table. Do not read files, attach databases, install extensions or modify data.","Include only the query inside a ```sql code block. Do not invent columns."].join("\n");}
export async function generateLogSql(schema:LogQuerySchema,engine:QueryEngine,question:string,filter:boolean,provider:LlmProvider,model:string,signal?:AbortSignal,overrides:LlmCallOverrides={}):Promise<string>{const prompt=queryPrompt(schema,engine,question,filter);const response=await requestLlmCompletion(llmCompletionRequest(provider,model,prompt,"4096","",overrides),signal);return generatedSql(response.text);}
export function queryCellText(value:QueryCell):string {if(value===null)return "NULL";if(value==="")return '""';if(value&&typeof value==="object"&&!Array.isArray(value)&&typeof value.type==="string"&&typeof value.value==="string")return value.type==="blob"?`0x${value.value}`:value.value;return typeof value==="object"?JSON.stringify(value):String(value);}
export function downloadQueryBlob(blob:Blob,name:string){downloadBlob(blob,name);}
export type {LlmProvider,LlmRuntimeStatus};export {isLlmRuntimeStatus};
export {requestExactLogQuery,requestExactQueryFilter,parseExactQueryOptions,exactQueryArtifacts,exactQueryAllTablesCsv,exactQueryFilteredFile,type ExactLogQueryRun,type ExactQueryControls} from "./exact-log-query";

/**
 * A query error with what usually fixes it (round LK): SQLite names a wrong
 * table or column and stops there, and a column with spaces or symbols in
 * its name ("Ticket #", "Betrag (€)") reads as a syntax error unless it is
 * quoted.
 */
export function explainQueryError(message:string,schema:Pick<LogQuerySchema,"table_name"|"columns">|null,sql=""):string {
  if(!schema)return message;
  const quoted=(name:string)=>/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)?name:`"${name.replace(/"/g,'""')}"`;
  const table=/no such table: ?(\S+)/i.exec(message)??/Table with name (\S+) does not exist/i.exec(message);
  if(table&&table[1].replace(/^["'`]|["'`]$/g,"").toLowerCase()!==schema.table_name.toLowerCase())
    return `${message}. The log's events are in the table ${quoted(schema.table_name)}, for example SELECT * FROM ${quoted(schema.table_name)} LIMIT 100.`;
  const column=/no such column: ?(.+)$/i.exec(message)??/Referenced column "?([^"]+)"? not found/i.exec(message);
  if(column){
    const asked=column[1].trim().replace(/^["'`]|["'`]$/g,"");
    const bare=(text:string)=>text.toLowerCase().replace(/[^a-z0-9]/g,"");
    const near=schema.columns.find(name=>bare(name)===bare(asked)&&name!==asked)??schema.columns.find(name=>bare(name).startsWith(bare(asked))&&bare(asked).length>=3);
    if(near)return `${message}. Did you mean ${quoted(near)}?`;
    return `${message}. The columns are ${schema.columns.map(quoted).join(", ")}.`;
  }
  // A name with spaces or symbols the query spells without its quotes.
  const spaced=schema.columns.filter(name=>!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)&&sql.split(`"${name}"`).join("").includes(name));
  if(/syntax error|parser error/i.test(message)&&spaced.length)
    return `${message}. Column names with spaces or symbols need double quotes, for example ${quoted(spaced[0])}.`;
  return message;
}

