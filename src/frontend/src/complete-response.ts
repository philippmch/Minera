// Round LE: the discovery and analysis tools (timing, behavior, constraints,
// footprints and transition systems, DFG) ask the backend with
// include_traces=false. Their views draw the result's model and tables, which
// never read the cases, while the complete response repeats the whole log: on
// BPIC 2017's offer log (43,000 cases) each answered 350-380 MB, the browser
// held it about three times (the text, the parsed value, the report), and a
// larger log passes the engine's longest string. The files that hold every
// case (the complete JSON, the report, the analysis JSON) send the request
// again without the flag when they are downloaded.
import { backendFetch } from "./backend-fetch";
import { parseNativeJson } from "./native-json";

/** The request that returns a run's complete response: its path without include_traces=false, and its body. */
export interface CompleteRequest {
  path: string;
  body?: string;
  contentType?: string;
  /** The report's family and request, as the run's own report names them. */
  reportFamily: string;
  reportRequest: unknown;
}

/** The path that leaves the cases out. */
export function withoutCases(path: string): string {
  return path + (path.includes("?") ? "&" : "?") + "include_traces=false";
}

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** The CompleteRequest of a run whose response left the cases out, or undefined when it holds them. */
export function completeRequestFor(value: unknown, request: CompleteRequest): CompleteRequest | undefined {
  return record(value) && record(value.result) && value.result.traces === undefined ? request : undefined;
}

/** The complete response as bytes: a Blob, so a log larger than a JavaScript string still downloads. */
export async function completeResponseBlob(request: CompleteRequest, signal?: AbortSignal): Promise<Blob> {
  const response = await backendFetch(request.path, {
    method: "POST",
    ...(signal ? { signal } : {}),
    ...(request.body === undefined ? {} : { body: request.body, headers: { "Content-Type": request.contentType ?? "application/json" } }),
  });
  if (!response.ok) {
    const text = await response.text();
    let message = `The backend returned ${response.status}.`;
    try {
      const body = JSON.parse(text);
      if (record(body) && typeof body.error === "string") message = body.error;
    } catch { /* not JSON */ }
    throw new Error(message);
  }
  return new Blob([await response.blob()], { type: "application/json" });
}

/** The run's complete JSON: its own text when it holds the cases, else fetched again. */
export async function runJsonBlob(run: { raw: string; complete?: CompleteRequest }, signal?: AbortSignal): Promise<Blob> {
  return run.complete ? completeResponseBlob(run.complete, signal) : new Blob([run.raw], { type: "application/json" });
}

/** The run's report (request and response), with the complete response. */
export async function runReportBlob(run: { report: string; complete?: CompleteRequest }, signal?: AbortSignal): Promise<Blob> {
  if (!run.complete) return new Blob([run.report], { type: "application/json" });
  const prefix = `{"family":${JSON.stringify(run.complete.reportFamily)},"request":${JSON.stringify(run.complete.reportRequest)},"response":`;
  return new Blob([prefix, await completeResponseBlob(run.complete, signal), "}"], { type: "application/json" });
}

/** The complete response's "result" (the analysis with its cases). */
export async function runCompleteResult<T>(run: { value: { result: T }; complete?: CompleteRequest }, signal?: AbortSignal): Promise<T> {
  if (!run.complete) return run.value.result;
  const blob = await completeResponseBlob(run.complete, signal);
  let raw: string;
  // A string past the engine's limit (about 512 MB) cannot be read; the JSON download still works.
  try { raw = await blob.text(); } catch {
    throw new Error("The complete result with every case is too large to open in the browser; download the complete JSON instead.");
  }
  let value: unknown;
  try { value = parseNativeJson(raw); } catch { throw new Error("The backend returned invalid JSON."); }
  if (record(value) && typeof value.error === "string") throw new Error(value.error);
  if (!record(value) || !record(value.result)) throw new Error("The complete response has no result.");
  return value.result as T;
}
