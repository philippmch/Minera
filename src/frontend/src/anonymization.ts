import { traceVariantQuery, pripelQuery } from "./api";
import { backendFetch } from "./backend-fetch";
import { rememberKeptUpload } from "./kept-uploads";
import { isTraceVariantQueryResult, isPripelResult, type TraceVariantQueryOptions, type PripelOptions, type TraceVariantQueryEvent, type TraceVariantQueryResult, type TraceVariantQueryTrace, type PripelResult } from "./types";

export interface AnonymizationRelease {
  family: "ANONYMIZATION_RELEASE";
  source_id: string;
  result: TraceVariantQueryResult | PripelResult;
  // Null, with the writer's refusal in released_xes_error, when the release
  // holds text XES cannot carry; the release itself is kept.
  released_xes: string | null;
  released_xes_error?: string | null;
  // Keep the original JSON bytes: native uint64 seeds need not fit JS numbers.
  report_json: string;
  /** Round NY: the backend keeps the release under this name and writes its files when they are asked for: `released_xes` and `report_json` are not here then. */
  kept?: string;
}
export type NoiseMode = "secure" | "seeded";
export interface VariantForm { variant: "laplace" | "sacofa"; epsilon: string; length: string; threshold: string; seed: string; noise: NoiseMode; traces: string; variants: string; }
export interface PripelForm { epsilon: string; seed: string; noise: NoiseMode; traces: string; distance: string; blocklist: string; }

function integer(text: string, label: string, min: number, max: number): number {
  const value = Number(text);
  if (!text.trim() || !Number.isSafeInteger(value) || value < min || value > max)
    throw new Error(`${label} must be an integer from ${min} through ${max}.`);
  return value;
}
function epsilon(text: string): number {
  const value = Number(text);
  if (!text.trim() || !Number.isFinite(value) || value <= 0) throw new Error("Epsilon must be a positive finite number.");
  return value;
}
export function variantOptions(form: VariantForm): TraceVariantQueryOptions {
  return { tvq_variant: form.variant, tvq_epsilon: epsilon(form.epsilon), tvq_k: integer(form.length, "Maximum prefix length", 0, 100), tvq_p: integer(form.threshold, "Prune threshold", 1, Number.MAX_SAFE_INTEGER), tvq_secure_random: form.noise === "secure", tvq_seed: form.noise === "seeded" ? integer(form.seed, "Seed", 0, Number.MAX_SAFE_INTEGER) : 0, tvq_max_output_traces: integer(form.traces, "Output trace limit", 1, 100000), tvq_max_output_variants: integer(form.variants, "Candidate variant limit", 1, 100000) };
}
export function attributeOptions(form: PripelForm): PripelOptions {
  return { pripel_epsilon: epsilon(form.epsilon), pripel_secure_random: form.noise === "secure", pripel_seed: form.noise === "seeded" ? integer(form.seed, "Seed", 0, Number.MAX_SAFE_INTEGER) : 0, pripel_max_output_traces: integer(form.traces, "Output trace limit", 1, 100000), pripel_max_distance: integer(form.distance, "Maximum matching distance", 0, 1000000), ...blocklistOption(form.blocklist) };
}
export function isAnonymizationRelease(value: unknown): value is Omit<AnonymizationRelease, "report_json"> {
  if (!value || typeof value !== "object") return false;
  const r = value as Partial<AnonymizationRelease>;
  return r.family === "ANONYMIZATION_RELEASE" && typeof r.source_id === "string" && !!r.source_id && (typeof r.released_xes === "string" && r.released_xes.includes("<log") && (r.released_xes_error === undefined || r.released_xes_error === null) || r.released_xes === null && typeof r.released_xes_error === "string") && (isTraceVariantQueryResult(r.result) || isPripelResult(r.result)) && r.result.diagnostics.released_trace_count === r.result.log.traces.length;
}
/**
 * Round NY: a case of a kept release: its path's steps, made events when they are looked at. A hundred thousand cases came
 * with every event written out, and once more as XES: 390 MB on 943,141 events, nearly all of it the same few paths.
 */
class ReleasedCase implements TraceVariantQueryTrace {
  constructor(readonly case_id: string, private readonly path: readonly string[]) {}
  get size(): number { return this.path.length; }
  get events(): TraceVariantQueryEvent[] { return this.path.map((activity, input_order) => ({ activity, timestamp: "1970-01-01T00:00:00Z", resource: "", lifecycle: "", input_order })); }
}
/** The cases of a kept release; null where the answer names a path that is none. */
function releasedCases(cases: unknown, pathAt: (place: number) => readonly string[] | undefined): ReleasedCase[] | null {
  const { ids, paths } = (cases ?? {}) as { ids?: unknown; paths?: unknown };
  if (!Array.isArray(ids) || !Array.isArray(paths) || ids.length !== paths.length) return null;
  const out: ReleasedCase[] = [];
  for (let place = 0; place < ids.length; place++) {
    const path = pathAt(paths[place] as number);
    if (typeof ids[place] !== "string" || !path) return null;
    out.push(new ReleasedCase(ids[place] as string, path));
  }
  return out;
}
/** An answer with the cases by their paths as the release it stands for; null when it is none. */
function keptRelease(value: unknown): AnonymizationRelease | null {
  if (!value || typeof value !== "object") return null;
  const { family, source_id, kept, released_xes_error, result } = value as { family?: unknown; source_id?: unknown; kept?: unknown; released_xes_error?: unknown; result?: (TraceVariantQueryResult | PripelResult) & { cases?: unknown; paths?: unknown } };
  if (family !== "ANONYMIZATION_RELEASE" || typeof source_id !== "string" || !source_id || typeof kept !== "string" || !kept || !result?.cases || (released_xes_error !== null && typeof released_xes_error !== "string")) return null;
  const { cases, paths, ...rest } = result, whole = { ...rest, log: { traces: [] as TraceVariantQueryTrace[] } };
  if (!isTraceVariantQueryResult(whole) && !(isPripelResult(whole) && Array.isArray(paths) && paths.every((path) => Array.isArray(path) && path.every((step) => typeof step === "string")))) return null;
  const traces = releasedCases(cases, whole.family === "PRIPEL" ? (place) => (paths as string[][])[place] : (place) => whole.frequencies[place]?.activities);
  if (!traces || traces.length !== whole.diagnostics.released_trace_count) return null;
  whole.log.traces = traces;
  return { family, source_id, result: whole, released_xes: null, released_xes_error, report_json: "", kept };
}
async function releaseRequest(path: string, sourceId: string, signal?: AbortSignal, body?: BodyInit): Promise<AnonymizationRelease> {
  if (!sourceId) throw new Error("Refresh the anonymization source before running.");
  const response = await backendFetch(path, { method: "POST", ...(body === undefined ? {} : { body }), ...(signal ? { signal } : {}) });
  const text = await response.text();
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error("The backend returned an invalid anonymization response."); }
  if (value && typeof value === "object" && "error" in value) throw new Error(String((value as {error:unknown}).error));
  if (!response.ok) throw new Error(`Anonymization returned ${response.status}.`);
  const release = keptRelease(value) ?? (isAnonymizationRelease(value) ? { ...value, report_json: text } : null);
  if (!release) throw new Error("The backend returned an invalid anonymization release.");
  if (release.source_id !== sourceId) throw new Error("The source log changed; refresh the anonymization workspace.");
  return release;
}
export function requestVariantRelease(sourceId: string, options: TraceVariantQueryOptions, signal?: AbortSignal): Promise<AnonymizationRelease> {
  const params = new URLSearchParams(traceVariantQuery(options)); params.set("source_id", sourceId); params.set("include_xes", "true"); params.set("brief", "true");
  return releaseRequest(`/api/trace-variant-query?${params}`, sourceId, signal).then(result => {
    if (result.result.family !== "TRACE_VARIANT_QUERY") throw new Error("The backend returned the wrong anonymization method.");
    return result;
  });
}
const TOO_MANY = /safety bound exceeded|released variants exceed max_output_variants/;
/**
 * Round NY: the release with the longest paths, up to the length asked for, that keeps within the limits. On a log of many
 * different ways the length offered first was refused, and which one is not had to be tried out one by one.
 */
export async function requestFittingRelease(sourceId: string, options: TraceVariantQueryOptions, signal?: AbortSignal): Promise<AnonymizationRelease> {
  for (let length = options.tvq_k ?? 0; ; length--) {
    try { return await requestVariantRelease(sourceId, { ...options, tvq_k: length }, signal); }
    catch (cause) { if (length <= 1 || !(cause instanceof Error && TOO_MANY.test(cause.message))) throw cause; }
  }
}
/** What was asked for and could not be had, in a sentence; null when the paths are as long as asked. */
export function shorterPathsNote(release: AnonymizationRelease, asked: number): string | null {
  const { result } = release;
  return result.family === "TRACE_VARIANT_QUERY" && result.k < asked
    ? `Paths are cut after ${result.k} step${result.k === 1 ? "" : "s"} instead of ${asked}: longer ones would be more different paths than a release may hold. To keep longer ones, raise the prune threshold or the candidate variant limit under More release settings.` : null;
}
/** `query`: the released paths as a file, or the release of them that the backend keeps. */
export function requestAttributeRelease(sourceId: string, query: File | AnonymizationRelease, options: PripelOptions, signal?: AbortSignal): Promise<AnonymizationRelease> {
  const params = new URLSearchParams(pripelQuery(options)); params.set("source_id", sourceId); params.set("include_xes", "true"); params.set("brief", "true");
  const form = new FormData(), file = query instanceof Blob ? query : query.kept ? null : releasedFile(query);
  if (file) form.append("trace_variant_query", file, file.name); else params.set("release", (query as AnonymizationRelease).kept!);
  return releaseRequest(`/api/pripel?${params}`, sourceId, signal, file ? form : undefined).then(result => {
    if (result.result.family !== "PRIPEL") throw new Error("The backend returned the wrong anonymization method.");
    return result;
  });
}
const releaseName = ({ result }: AnonymizationRelease): string => result.family === "PRIPEL" ? "pripel" : result.variant;
export function releasedFile(release: AnonymizationRelease): File {
  const name = releaseName(release);
  if (release.released_xes === null) throw new Error(`XES export is unavailable: ${release.released_xes_error ?? "the backend returned no XES"}`);
  return new File([release.released_xes], `minera-${name}-released.xes`, { type: "application/xml" });
}
/** A file of a kept release, written by the backend now. */
async function keptFile(kept: string, file: "xes" | "report" | "case", more: Record<string, string> = {}): Promise<{ blob: Blob; upload: string | null }> {
  const response = await backendFetch(`/api/anonymization-release?${new URLSearchParams({ release: kept, file, ...more })}`);
  if (!response.ok) throw new Error((await response.json().catch(() => null) as { error?: string } | null)?.error || `Writing the released log returned ${response.status}.`);
  return { blob: await response.blob(), upload: response.headers.get("X-Minera-Kept-Upload") };
}
/** The released log as a file. `open`: to be opened next: the backend keeps what it wrote, and is not sent it back. */
export async function releasedLog(release: AnonymizationRelease, open = false): Promise<File> {
  if (!release.kept) return releasedFile(release);
  const { blob, upload } = await keptFile(release.kept, "xes", open ? { keep: "true" } : {}), file = new File([blob], `minera-${releaseName(release)}-released.xes`, { type: "application/xml" });
  rememberKeptUpload(file, upload);
  return file;
}
/** The release report: the exact answer for the whole release. */
export async function releaseReport(release: AnonymizationRelease): Promise<Blob> {
  return release.kept ? (await keptFile(release.kept, "report")).blob : new Blob([release.report_json], { type: "application/json" });
}
/** A released case with its events. Those of a kept release with attributes are asked for: the cases came as their steps alone. */
export async function releasedCase(release: AnonymizationRelease, place: number): Promise<TraceVariantQueryTrace> {
  const trace = release.result.log.traces[place];
  if (!release.kept || release.result.family !== "PRIPEL") return trace;
  return JSON.parse(await (await keptFile(release.kept, "case", { place: String(place) })).blob.text()) as TraceVariantQueryTrace;
}
/** Whether the released log can be written as XES. */
export const releaseHasXes = (release: AnonymizationRelease): boolean => release.released_xes !== null || !!release.kept && !release.released_xes_error;
/** How many steps a released case has. */
export const releasedSteps = (trace: TraceVariantQueryTrace): number => trace instanceof ReleasedCase ? trace.size : trace.events.length;
export function releaseEventCount(release: AnonymizationRelease): number {
  return release.result.log.traces.reduce((total, trace) => total + releasedSteps(trace), 0);
}

/** Path length the variant release starts on: every extra step multiplies SaCoFa's prefix tree, so 20 took minutes on receipt.xes and 8 takes about a second. */
export const DEFAULT_PATH_LENGTH = 8;
// An empty list is left out: the server reads a supplied but empty pripel_blocklist as a mistake.
function blocklistOption(text: string): { pripel_blocklist?: string[] } {
  const names = [...new Set(text.split(/\r?\n/).map(value => value.trim()).filter(Boolean))];
  return names.length ? { pripel_blocklist: names } : {};
}
/** Suggests the event attributes that most often carry names or IDs worth removing before a release. */
export function blocklistHint(schema: { columns: string[]; event_index_column: string } | null): string {
  if (!schema) return "";
  const names = schema.columns.filter(name => name !== schema.event_index_column && !/^case:/.test(name) && !["concept:name", "time:timestamp", "lifecycle:transition"].includes(name));
  return names.length ? `For example:\n${names.slice(0, 3).join("\n")}` : "";
}
/** Turns the release's safety-bound refusals into a next step. */
export function anonymizationErrorText(message: string): string {
  if (/candidate safety bound exceeded|activity alphabet safety bound exceeded/.test(message))
    return "There are too many possible paths at this length. Lower \"Longest path kept\" or raise the prune threshold under More release settings, then try again.";
  if (/released variants exceed max_output_variants/.test(message))
    return "The release holds more distinct paths than the candidate variant limit. Lower \"Longest path kept\", raise the prune threshold, or raise the limit under More release settings.";
  return message;
}
/** One sentence on what the release did to the log, in place of the method's bare status ("ok"). */
export function releaseSummary(release: AnonymizationRelease, sourceCases?: number | null): string {
  const result = release.result; const released = result.log.traces.length;
  const source = sourceCases == null ? "" : `${sourceCases.toLocaleString()} cases in the source, `;
  if (result.family === "TRACE_VARIANT_QUERY")
    return `${source}${released.toLocaleString()} released with ${result.frequencies.length.toLocaleString()} distinct paths (ε ${result.epsilon}, paths cut after ${result.k} steps). The noise drops rare paths and adds copies and invented ones, so counts differ from the source on purpose.`;
  return `${source}${released.toLocaleString()} released with noisy timestamps and attributes.`;
}
