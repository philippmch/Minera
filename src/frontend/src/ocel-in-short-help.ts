// Round LM-C313: asks for what stands out in an object-centric log (ocel-in-short.ts), one type of object after the other.
import { requestOcelTypeText, type FilterOptions } from "./api";
import type { OcelQuestion, OcelTold } from "./ocel-ask";
import { sharedObjectTypes } from "./ocel-preparation";
import type { OcelBetween, OcelInShort, OcelPlace, OcelTypeLines } from "./ocel-in-short";
import type { OcelOverview, OcelTypeRow } from "./ocel-overview";

/** Round LM-C314: what is shown of one type's log once it is open: the view a line has its figures on, or the cases it is about. */
export interface OcelOpenThen { at?: OcelPlace; filters?: FilterOptions }

export type OcelInShortAsked = { type: string; xes: string; /** What stands out in it is known. */ onlyRead?: true } | { done: true } | { ask: OcelQuestion };
export type OcelInShortSaid = { type: OcelTypeLines | null } | { between: OcelBetween[] } | { told: OcelTold } | { failed: string };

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
