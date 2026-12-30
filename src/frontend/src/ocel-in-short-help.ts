// Round LM-C313: asks for what stands out in an object-centric log (ocel-in-short.ts), one type of object after the other.
import { requestOcelDiscovery, requestOcelTypeText, type FilterOptions } from "./api";
import type { OcelQuestion, OcelTold } from "./ocel-ask";
import { sharedObjectTypes } from "./ocel-preparation";
import { plainKind, type OcelComparedAll, type OcelComparedKind } from "./ocel-compare";
import type { FoundObjects, ObjectStory, OcelObjectId, OwnObjects } from "./ocel-object";
import { ocelOverview } from "./ocel-overview";
import type { OcelBetween, OcelInShort, OcelPlace, OcelTypeLines } from "./ocel-in-short";
import type { OcelOverview, OcelTypeRow } from "./ocel-overview";

/** Round LM-C314: what is shown of one type's log once it is open: the view a line has its figures on, or the cases it is about. */
export interface OcelOpenThen { at?: OcelPlace; filters?: FilterOptions; /** Round RH: another object-centric log whose objects of a kind it is compared with. */ beside?: { file: File; type: string } }

export type OcelInShortAsked = { type: string; xes: string; /** What stands out in it is known. */ onlyRead?: true } | { done: true } | { ask: OcelQuestion }
  | { other: string; with: string } | { beside: true } | { compare: string; names: readonly [string, string] } | { find: string } | { object: OcelObjectId; aside: readonly string[] } | { belongs: readonly string[]; aside: readonly string[] };
export type OcelInShortSaid = { type: OcelTypeLines | null } | { between: OcelBetween[] } | { told: OcelTold } | { all: OcelComparedAll } | { compared: OcelComparedKind } | { objects: FoundObjects } | { story: ObjectStory | null } | { own: OwnObjects } | { failed: string };

/** Types a log is told of at most, and steps their objects take together up to which it is looked at without being asked. */
const MOST_TYPES = 5;
export const AT_ONCE_STEPS = 500_000;
/** A type whose objects are in fewer steps each goes no way that something could be said of. */
const LEAST_STEPS = 1.5;
/** Objects there are few of are shared ones if they are in so many times the steps of one of those there are most of: a customer, not a parcel with its 24 items. */
const IN_MANY = 5;

/** The types something is said of, those that take the most steps first: not customers, staff or suppliers, of whom there are few and who are in everything, nor (round RG) those that only ever have one step again and again. */
export function typesToTell(overview: Pick<OcelOverview, "types">): OcelTypeRow[] {
  const few = sharedObjectTypes(overview.types), most = [...overview.types].sort((a, b) => b.objects - a.objects)[0], shared = overview.types.filter((row) => few.includes(row.type) && row.eventsPerObject > IN_MANY * most.eventsPerObject).map(({ type }) => type), steps = (row: OcelTypeRow) => row.objects * row.eventsPerObject;
  return overview.types.filter((row) => row.objects > 1 && row.activities?.length !== 1 && row.eventsPerObject >= LEAST_STEPS && !shared.includes(row.type)).sort((a, b) => steps(b) - steps(a)).slice(0, MOST_TYPES);
}
export const stepsToRead = (types: readonly OcelTypeRow[]): number => types.reduce((sum, row) => sum + row.objects * row.eventsPerObject, 0);

const kept = new WeakMap<File, OcelInShort>();
/** What was found of a log before: going to another page and back asks for nothing again. */
export const toldBefore = (log: File): OcelInShort | null => kept.get(log) ?? null;

/** Round RG: a helper thread that holds the logs of the types, and answers one thing after the other. */
function ocelThread(signal: AbortSignal) {
  const worker = new Worker(new URL("./ocel-in-short-worker.ts", import.meta.url), { type: "module" }), stop = () => { signal.removeEventListener("abort", stop); worker.terminate(); };
  signal.addEventListener("abort", stop);
  let last: Promise<unknown> = Promise.resolve();
  const next = (asked: OcelInShortAsked) => new Promise<OcelInShortSaid>((resolve, reject) => {
    if (signal.aborted) { reject(new DOMException("Stopped", "AbortError")); return; }
    signal.addEventListener("abort", () => reject(new DOMException("Stopped", "AbortError")), { once: true });
    worker.onmessage = ({ data }: MessageEvent<OcelInShortSaid>) => "failed" in data ? reject(new Error(data.failed)) : resolve(data);
    worker.onerror = (event) => reject(new Error(event.message || "The helper thread stopped."));
    worker.postMessage(asked);
  });
  const answer = (asked: OcelInShortAsked): Promise<OcelInShortSaid> => { const own = last.then(() => next(asked)); last = own.catch(() => {}); return own; };
  return { answer, stop };
}

/** Has the thread read each type and tell of it, unless what stands out is known already. */
async function readTypes(log: File, types: readonly OcelTypeRow[], answer: (asked: OcelInShortAsked) => Promise<OcelInShortSaid>, tell: (found: OcelInShort) => void, signal: AbortSignal): Promise<OcelInShort> {
  const before = toldBefore(log);
  let found: OcelInShort = before ?? { between: [], types: [] };
  for (const { type } of types) {
    const said = await answer({ type, xes: await requestOcelTypeText(log, type, signal), ...(before ? { onlyRead: true as const } : {}) });
    if (!before && "type" in said && said.type?.lines.length) tell(found = { ...found, types: [...found.types, said.type] });
  }
  if (before) return before;
  const said = await answer({ done: true });
  if ("between" in said) tell(found = { ...found, between: said.between });
  kept.set(log, found);
  return found;
}

/** `tell` gets what is found so far. Without helper threads nothing is said. */
export async function askOcelInShort(log: File, types: readonly OcelTypeRow[], tell: (found: OcelInShort) => void, signal: AbortSignal): Promise<void> {
  if (typeof Worker === "undefined" || !types.length) return;
  const thread = ocelThread(signal);
  try { await readTypes(log, types, thread.answer, tell, signal); } finally { thread.stop(); }
}

/** Round RG: what stands out in the log, and what goes along with each question until `signal` ends it. Without helper threads all is done here. */
export async function openOcelQuestions(log: File, types: readonly OcelTypeRow[], signal: AbortSignal): Promise<{ found: OcelInShort; ask: (question: OcelQuestion) => Promise<OcelTold> }> {
  if (typeof Worker === "undefined" || !types.length) { const { ocelAsked } = await import("./ocel-ask"); return { found: toldBefore(log) ?? { between: [], types: [] }, ask: async (question) => ocelAsked([], question) }; }
  const { answer } = ocelThread(signal), found = await readTypes(log, types, answer, () => {}, signal);
  return { found, ask: async (question) => { const said = await answer({ ask: question }); if (!("told" in said)) throw new Error("The helper thread gave no text."); return said.told; } };
}

/** Round RH: what two logs differ in, as far as it is found. */
export interface OcelCompared {
  /** The names they go by on the page: the open one's and the other's. */
  names: readonly [string, string];
  overviews: readonly [OcelOverview, OcelOverview]; all: OcelComparedAll | null;
  kinds: readonly OcelComparedKind[];
  /** Kinds only the one log has, and only the other. */
  only: readonly [readonly string[], readonly string[]];
  /** Kinds that are looked at. */ of: number;
}
/** Two names a reader can tell apart: both files are often called the same, in folders a month each. */
const twoNames = (one: string, other: string): [string, string] => one === other ? [`${one} (open here)`, other] : [one, other];

/**
 * Round RH: holds another object-centric log against the open one. Each log's kinds are asked for one after the other, as the
 * backend holds one log at a time.
 */
export async function compareOcelLogs(own: { file: File; name: string; overview: OcelOverview }, other: { file: File; name: string }, tell: (found: OcelCompared) => void, signal: AbortSignal): Promise<OcelCompared> {
  const theirs = ocelOverview(await requestOcelDiscovery(other.file, { variant: "ocdfg", summary: true }, signal));
  if (!theirs?.types.length) throw new Error("it has no objects.");
  const inTheirs = (type: string) => theirs.types.find((row) => plainKind(row.type) === plainKind(type))?.type, shared = typesToTell(own.overview).filter(({ type }) => inTheirs(type) !== undefined).map(({ type }) => type);
  const onlyOf = (one: OcelOverview, beside: OcelOverview) => one.types.filter(({ type }) => !beside.types.some((row) => plainKind(row.type) === plainKind(type))).map(({ type }) => type);
  let found: OcelCompared = { names: twoNames(own.name, other.name), overviews: [own.overview, theirs], all: null, kinds: [], only: [onlyOf(own.overview, theirs), onlyOf(theirs, own.overview)], of: shared.length };
  tell(found);
  if (!shared.length) return found;
  const thread = ocelThread(signal);
  try {
    for (const type of shared) await thread.answer({ type, xes: await requestOcelTypeText(own.file, type, signal), onlyRead: true });
    for (const type of shared) await thread.answer({ other: inTheirs(type)!, with: await requestOcelTypeText(other.file, inTheirs(type)!, signal) });
    const said = await thread.answer({ beside: true });
    if ("all" in said) tell(found = { ...found, all: said.all });
    for (const type of shared) { const one = await thread.answer({ compare: type, names: found.names }); if ("compared" in one) tell(found = { ...found, kinds: [...found.kinds, one.compared] }); }
    return found;
  } finally { thread.stop(); }
}

/** Round RH: looks objects of the log up. Its kinds are read when the first is looked for; `aside`: kinds that are in everything. */
export async function openOcelObjects(log: File, types: readonly OcelTypeRow[], signal: AbortSignal): Promise<{ find: (text: string) => Promise<FoundObjects>; story: (id: OcelObjectId) => Promise<ObjectStory | null>; belonging: (ids: readonly string[]) => Promise<OwnObjects> }> {
  const { answer } = ocelThread(signal), few = sharedObjectTypes(types), told = new Set(typesToTell({ types: [...types] }).map(({ type }) => type)), aside = few.filter((type) => !told.has(type));
  for (const { type } of types) await answer({ type, xes: await requestOcelTypeText(log, type, signal), onlyRead: true });
  return {
    find: async (text) => { const said = await answer({ find: text }); if (!("objects" in said)) throw new Error("The helper thread gave no objects."); return said.objects; },
    story: async (object) => { const said = await answer({ object, aside }); return "story" in said ? said.story : null; },
    belonging: async (ids) => { const said = await answer({ belongs: ids, aside }); if (!("own" in said)) throw new Error("The helper thread gave no objects."); return said.own; },
  };
}
