// A big log's models, which come after its overview.
//
// The app mines with models_later=true. The backend then answers a big log
// as soon as it is read, with "models_pending": true in place of its models,
// and works them out for POST /api/mine-models (round NC): 13 seconds of
// models no longer stand between a log and its cases, map and timings. The
// models join the analysis in place, so the views and what they found out
// stay as they are; the views of the models wait for them.

import { useEffect, useSyncExternalStore } from "react";
import { importedModelFetch } from "./imported-model-binding";
import { expandCompactAnalysis, markExpandedAnalysis } from "./compact-analysis";
import { nativeResponseFailure, readNativeResponse } from "./native-response";
import { isMineraExport, type MineraExport } from "./types";

export type ModelsLoad = { status: "ready" } | { status: "pending" } | { status: "error"; error: string; tooManySteps?: true; tooLarge?: true };
const READY: ModelsLoad = { status: "ready" }, PENDING: ModelsLoad = { status: "pending" };

interface Entry { state: ModelsLoad; controller: AbortController | null; promise: Promise<void> }
const entries = new WeakMap<object, Entry>();
const listeners = new Set<() => void>();
const emit = () => { for (const listener of [...listeners]) listener(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** Whether the models of this analysis are there, still to come, or could not be worked out. */
export function modelsLoad(data: MineraExport | null): ModelsLoad {
  if (!data?.models_pending) return READY;
  return entries.get(data)?.state ?? PENDING;
}

/** Puts the models' answer into the analysis its overview was read from. */
function joinModels(data: MineraExport, models: Record<string, unknown>): void {
  // The replayed paths are named by their position among the overview's variants.
  const found: Record<string, unknown> = { ...models, variants: data.variants };
  expandCompactAnalysis(found);
  if (found.source_id !== data.source_id || found.trace_count !== data.trace_count || found.event_count !== data.event_count
    || !isMineraExport({ ...data, ...found, models_pending: undefined }))
    throw new Error("The backend's models do not belong to this analysis. Open the log again.");
  const target = data as unknown as Record<string, unknown>;
  // A model may name steps the log has not (a "start" of its own): they follow the log's.
  if ((found.activities as unknown[]).length > data.activities.length) target.activities = found.activities;
  for (const [key, value] of Object.entries(found)) if (!(key in target)) target[key] = value;
  delete target.models_pending;
  // The answer's text has no models: a download is written from the analysis.
  markExpandedAnalysis(data);
}

/** Round OG: the backend works out no models for a log of more than 1,000 different steps, and says so at once. */
class TooManySteps extends Error {}

/** Round PG: or they need more memory than the server may use, though the log itself opened. */
class TooLarge extends Error {}

/** What the page says then, from the backend's words, and what to do about it. */
export const tooManyStepsText = (error: string): string =>
  `${error.replace(/^t/, "T").replace(/\d{4,}/g, digits => Number(digits).toLocaleString("en-US")).replace(/\.$/, "")}.`;
export const TOO_LARGE_HELP = "Filter the log to fewer cases, by a shorter period for instance, and its models are worked out for those.";
export const TOO_MANY_STEPS_HELP = "If another column names the steps, pick it with “Choose other columns” on the Event log page. Otherwise filter the log to the steps that matter.";

async function requestModels(data: MineraExport, signal: AbortSignal): Promise<void> {
  const path = `/api/mine-models?source_id=${encodeURIComponent(data.source_id ?? "")}`;
  let response: Response;
  try { response = await importedModelFetch(path, { method: "POST", signal }); }
  catch (cause) {
    if (signal.aborted) throw cause;
    throw new Error("could not reach the Minera backend — is minera_server running?");
  }
  const value = await readNativeResponse(response, { path });
  signal.throwIfAborted();
  if (value === null || typeof value !== "object") {
    const failure = nativeResponseFailure(response);
    throw new Error(`the Minera backend answered with status ${response.status}${failure ? `, and ${failure}` : ""}`);
  }
  if ("error" in value && !response.ok) throw new (response.status !== 413 ? Error : / different steps/.test(String(value.error)) ? TooManySteps : TooLarge)(String(value.error));
  if (!response.ok) throw new Error(`the Minera backend answered with status ${response.status}`);
  joinModels(data, value as Record<string, unknown>);
}

/** Asks for the models of `data` unless they are there or on their way; rejects when they cannot be had. */
export function loadModels(data: MineraExport): Promise<void> {
  if (!data.models_pending) return Promise.resolve();
  const before = entries.get(data);
  if (before && before.state.status === "pending") return before.promise;
  const controller = new AbortController();
  const entry: Entry = { state: PENDING, controller, promise: Promise.resolve() };
  entries.set(data, entry);
  entry.promise = requestModels(data, controller.signal).then(
    () => { entry.state = READY; entry.controller = null; emit(); },
    (cause: unknown) => {
      entry.controller = null;
      if (controller.signal.aborted) throw new Error("another analysis was started meanwhile");
      const error = cause instanceof Error ? cause.message : String(cause);
      entry.state = { status: "error", error, ...(cause instanceof TooManySteps ? { tooManySteps: true } : cause instanceof TooLarge ? { tooLarge: true } : {}) };
      emit();
      throw new Error(error);
    });
  entry.promise.catch(() => {});
  if (before) emit();
  return entry.promise;
}

/** Round NN: `data` stands for a new answer that says the same: where that one's models are still to come, they are asked for once more. */
export function askModelsAgain(data: MineraExport, answer: MineraExport): void {
  stopModels(data);
  entries.delete(data);
  if (answer.models_pending) data.models_pending = answer.models_pending;
  emit();
}

/** Stops the work on the models of `data`; they are asked for again when it is still the log shown afterwards. */
export function stopModels(data: MineraExport): void {
  const entry = entries.get(data);
  if (!entry?.controller) return;
  entries.delete(data);
  entry.controller.abort();
}

/** The state of the models of `data`, for a view that shows them. */
export function useModelsLoad(data: MineraExport | null): ModelsLoad {
  return useSyncExternalStore(subscribe, () => modelsLoad(data), () => modelsLoad(data));
}

/**
 * The state of the models of `data`, asked for while `active`: the backend
 * has the log and mines no other. A filter or another log stops the work, so
 * that all of the computer is there for it. Round NG: so does what `before`
 * names, the cases while they load: they are waited for on the first page,
 * and came a fifth later beside the models.
 */
export function useModels(data: MineraExport | null, active: boolean, before?: (data: MineraExport) => Promise<void> | null): ModelsLoad {
  const state = useModelsLoad(data);
  useEffect(() => {
    if (!data?.models_pending || !active || modelsLoad(data).status === "error") return;
    let stopped = false;
    const start = () => { if (!stopped) void loadModels(data).catch(() => {}); }, first = before?.(data);
    if (first) void first.then(start, start); else start();
    return () => { stopped = true; stopModels(data); };
  }, [data, active, before]);
  return state;
}
