import { nativeJson, nativeJsonBlob, parseNativeJson } from "./native-json";
export interface NativeRequest {
  path: string; fields?: Array<[string,string]>;
  reference?: {name:string;size:number;last_modified:number};
}
/** `raw` is null once the answer was completed after it was read: its text is not the whole answer then. */
const captures=new WeakMap<object,{raw:string|null;request:NativeRequest}>();
const failures=new WeakMap<Response,string>();
const reason=(cause:unknown)=>cause instanceof Error?cause.message:String(cause);
export async function readNativeResponse(response:Response,request:NativeRequest):Promise<unknown> {
  let raw="";
  try{raw=await response.text();}catch(cause){failures.set(response,`its body could not be read (${reason(cause)})`);return null;}
  try{const value=parseNativeJson(raw);if(value&&typeof value==='object')captures.set(value,{raw,request:structuredClone(request)});return value;}
  catch(cause){failures.set(response,raw.length?`its ${nativeResponseSize(raw.length)} body is not readable JSON (${reason(cause)})`:"its body was empty");return null;}
}
/** Why readNativeResponse returned null for this response: an unreadable, empty or unparsable body. */
export function nativeResponseFailure(response:Response):string|undefined {return failures.get(response);}
/** The error for an answer a caller cannot use. A successful answer whose body the browser could not hold
 * (its text comes back empty) says so in words the reader can act on; any other gets the caller's message. */
export function unusableResponse(response:Response,message:string):Error {
  const failure=failures.get(response);
  if(!response.ok||!failure||failure.includes("is not readable JSON"))return new Error(message);
  const bytes=response.headers.get("content-encoding")?0:Number(response.headers.get("content-length"));
  return new Error(`The result ${bytes>=1e6?`is ${nativeResponseSize(bytes)}, more than the browser can read`:"could not be read by the browser, most likely because it is too large"}. Try again with fewer cases, for example after filtering the log.`);
}
export function nativeResponseSize(characters:number):string {return characters>=1e6?`${(characters/1e6).toFixed(1)} MB`:characters>=1e3?`${(characters/1e3).toFixed(1)} kB`:`${characters}-character`;}
export function nativeResponseJson(value:object):string {const capture=captures.get(value);return capture?.raw??nativeJson(value,capture?0:2);}
/** Round PK: an answer that named its entries by reference holds them now (repeated-results.ts): it is written from what it holds, not as it was sent. */
export function completedNativeResponse(value:object):void {const capture=captures.get(value);if(capture)capture.raw=null;}
/** nativeResponseJson as a file: an answer longer than a string may be downloads too. */
export function nativeResponseBlob(value:object):Blob {
  const capture=captures.get(value),type="application/json",encoder=new TextEncoder();
  return capture?.raw!=null?new Blob([capture.raw],{type}):nativeJsonBlob(value,capture?0:2,piece=>encoder.encode(piece),type);
}
export function nativeResponseRequest(value:object):NativeRequest|undefined {return captures.get(value)?.request;}
/** Round NN: an answer that says the same as an earlier one, which is shown in its place: its text and request are that one's now. */
export function moveNativeResponse(from:object,to:object):void {const capture=captures.get(from);if(capture)captures.set(to,capture);else captures.delete(to);}
export function hasNativeResponse(value:object):boolean {return captures.has(value);}
