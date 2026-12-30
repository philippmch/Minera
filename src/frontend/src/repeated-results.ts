// Answers with one entry per case, written once per distinct entry.
//
// The alignments of a process tree, of a DFG and the decomposed ones hold an
// entry for every case, and so does token replay under "variants" and
// "trace_diagnostics", though cases that walk the same path have the same
// entry: 190,000 cases on 3,700 paths were 434 MB for "Evaluate model" and
// 109 to 234 MB for the alignments. Asked with REPEATED_RESULTS_HEADER the
// backend writes such a list as
//   {"results": [{...}, ...], "of_case": [k, ...]}
// (entry n is results[of_case[n]]), and trace_diagnostics as
//   {"case_ids": [...], "trace_indices"?: [...], "entries": {"results", "of_case"}}.
// expandRepeatedResults puts the lists back (entries shared, not copied)
// right after the answer is read, so every view reads the usual shape.
//
// Round PS: where nearly every case takes its own path that saves nothing
// (60,000 such cases: 464 MB for "Evaluate model", 755 MB for a replay). A
// list of more than SHOWN_RESULTS different entries comes with the ones that
// deviate most alone, "entries" saying how many there are and "shown" which
// these are; shownEntries tells the views, wholeResult fetches the file.

import { requestFailure } from "./backend-fetch";
import { importedModelFetch, importedModelOf } from "./imported-model-binding";
import { copyNativeNumbers } from "./native-json";
import { pageLog } from "./page-log";
import { completedNativeResponse, nativeResponseRequest } from "./native-response";

export const REPEATED_RESULTS_HEADER = "X-Minera-Repeated-Results";

export const SHOWN_RESULTS_HEADER = "X-Minera-Shown-Results";
/** Above how many different entries a list holds only those that deviate most. */
export const SHOWN_RESULTS = 1000;

/** importedModelFetch of a POST whose answer may name its entries by reference, and only the ones to look at. */
export function repeatedResultsFetch(path: string): Promise<Response> {
  return importedModelFetch(path, { method: "POST", headers: { [REPEATED_RESULTS_HEADER]: "by-reference", [SHOWN_RESULTS_HEADER]: String(SHOWN_RESULTS) } });
}

/** Of `total` entries the ones a list holds: entry n of it is entry at[n] of them all. `deviates`: whether any does; otherwise they are the first ones. */
export interface ShownEntries { total: number; at: readonly number[]; deviates: boolean; }
const shownLists = new WeakMap<object, ShownEntries>();
/** What a list of an answer was cut to; undefined when it holds every entry. */
export const shownEntries = (list: object | null | undefined): ShownEntries | undefined => list ? shownLists.get(list) : undefined;
/** How many entries there are, the ones that were left out counted too. */
export const entryCount = (list: readonly unknown[]): number => shownEntries(list)?.total ?? list.length;
/** What a report says about a result whose lists were cut. */
export const listedOf = (shown: ShownEntries | undefined) => shown ? { listed: { entries: shown.total, shown: shown.at.length, order: shown.deviates ? "greatest deviation first" : "as in the log, none deviates" } } : {};
/** The longest list of an answer that was cut, wherever it stands; undefined when the answer is whole. */
export function shownResult(value: unknown): ShownEntries | undefined {
  if (!record(value)) return undefined;
  const lists = [value.traces, value.alignments, ...replaysOf(value).flatMap((replay) => [replay.trace_diagnostics, replay.variants]),
    ...alignmentsOf(value).flatMap((aligned) => [aligned.variants, aligned.alignments])];
  return lists.map((list) => typeof list === "object" ? shownEntries(list) : undefined).find((shown) => shown !== undefined);
}
/** What a cut answer was about: the page's log and, where it was asked about one, the imported model. */
const askedOf = new WeakMap<object, string>();
const subject = (path: string) => JSON.stringify([pageLog() ?? null, importedModelOf(path) ?? null]);
/** The whole answer to the same question as a file, worked out by the server once more. */
export async function wholeResult(value: object): Promise<Blob> {
  const path = nativeResponseRequest(value)?.path;
  if (!path) throw new Error("this result was not worked out by the server; it cannot be asked for again");
  if (askedOf.get(value) !== subject(path)) throw new Error("another log or model is open now; run this check again to download all of it");
  let response: Response;
  try { response = await importedModelFetch(path, { method: "POST" }); }
  catch (cause) { throw requestFailure(cause); }
  if (response.ok) return response.blob();
  const failure: unknown = await response.json().catch(() => null);
  throw new Error(record(failure) && typeof failure.error === "string" ? failure.error : `the Minera backend answered with status ${response.status}`);
}

type Item = Record<string, unknown>;
const record = (value: unknown): value is Item => !!value && typeof value === "object" && !Array.isArray(value);

/** Whether an entry has nothing that deviates: no cost, or a replay that fits. */
const fits = (entry: unknown): boolean => record(entry) && (entry.cost !== undefined ? entry.cost === 0 : (entry.trace_fitness ?? entry.fitness) === 1);

/** The list `value` names; undefined when it is not such a list or names nothing. */
function entries(value: unknown): unknown[] | undefined {
  if (!record(value) || !Array.isArray(value.results) || !Array.isArray(value.of_case)) return undefined;
  const { results, of_case: ofCase } = value;
  const list: unknown[] = new Array(ofCase.length);
  for (let n = 0; n < ofCase.length; ++n) {
    const at: unknown = ofCase[n];
    if (typeof at !== "number" || !(at in results)) return undefined;
    list[n] = results[at];
  }
  if (value.shown === undefined) return list;
  const { entries: total, shown: at } = value;
  if (typeof total !== "number" || !Array.isArray(at) || at.length !== list.length) return undefined;
  shownLists.set(list, { total, at, deviates: !fits(list[0]) });
  return list;
}

/** The alignments an evaluation holds, in the place of its token replay (round PT). */
function alignmentsOf(value: Item): Item[] {
  return [value.replay_fitness, value.precision].map((family) => record(family) ? family.alignments : undefined).filter(record);
}

/** The token replays an evaluation holds. */
function replaysOf(value: Item): Item[] {
  const fitness = record(value.composite) ? value.composite.fitness : undefined;
  return [value.replay_fitness, value.precision, fitness].map((family) => record(family) ? family.token_replay : undefined).filter(record);
}

/** Each case's replay: what it shares with others behind its own number and id. */
function traceDiagnostics(value: unknown): unknown[] | undefined {
  if (!record(value) || !Array.isArray(value.case_ids)) return undefined;
  const list = entries(value.entries);
  const { case_ids: ids, trace_indices: indices } = value;
  if (list?.length !== ids.length || indices !== undefined && (!Array.isArray(indices) || indices.length !== ids.length)) return undefined;
  const cases = list.map((shared, n) => {
    const entry = { trace_index: Array.isArray(indices) ? indices[n] : n, case_id: ids[n], ...shared as Item };
    copyNativeNumbers(shared as Item, entry);
    return entry;
  });
  const shown = shownEntries(list);
  if (shown) shownLists.set(cases, shown);
  return cases;
}

/**
 * Expands the lists of `value`, an alignment or a model evaluation, in place.
 * A list written out stays as it is; one that cannot be read too, so that the
 * answer's own check refuses it.
 */
export function expandRepeatedResults(value: unknown): void {
  if (!record(value)) return;
  let changed = false;
  const put = (holder: Item, key: string, list: unknown[] | undefined) => { if (list) { holder[key] = list; changed = true; } };
  put(value, "traces", entries(value.traces));
  put(value, "alignments", entries(value.alignments));
  for (const replay of replaysOf(value)) {
    put(replay, "variants", entries(replay.variants));
    put(replay, "trace_diagnostics", traceDiagnostics(replay.trace_diagnostics));
  }
  for (const aligned of alignmentsOf(value)) {
    put(aligned, "variants", entries(aligned.variants));
    put(aligned, "alignments", entries(aligned.alignments));
  }
  if (changed) completedNativeResponse(value);
  const path = changed && shownResult(value) ? nativeResponseRequest(value)?.path : undefined;
  if (path) askedOf.set(value, subject(path));
}
