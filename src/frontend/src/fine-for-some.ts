// Round RR: what is fine for some cases only.
//
// "Not every case needs a goods receipt" is true of services and freight, and hardly ever of materials. Taken as fine for all, the
// 63 invoices for materials paid without one were gone with the 2,529 nobody minds: what a check is made to find. Where a column
// of the log parts those that do it from the others nearly without exception it is said, and it can be fine for these alone.
//
// What is fine is judged by path (model-fine.ts); here a path's cases are told apart by whom it is fine for. The path stands
// twice in the alignments then, each with its own cases, and everything counted from them agrees by itself.
import { amountValues } from "./case-amounts";
import { NO_VALUE } from "./case-columns";
import { RUNNING } from "./case-target";
import { foundRuleSlices } from "./choice-found";
import { conditionWords, meets, type NumberCondition } from "./choice-words";
import type { FlatCases } from "./flat-cases";
import { eventsIn, stepAt } from "./lean-cases";
import type { CheckedCases, ModelCheck } from "./model-check";
import { fineKey, fineWords, offerKeys, wouldFit, type Fine, type FineOffer } from "./model-fine";
import { shareText } from "./share-words";
import { inChunks, type Slices } from "./slices";
import type { AlignmentMove, Alignments, MineraExport, Trace } from "./types";

/** Which cases: those with one of these values in a column, or with a number in it that meets this. */
export interface ForCases { column: string; label: string; values?: readonly string[]; limit?: NumberCondition; }
export interface FineFor extends Fine { of: ForCases; }

/** As many as a path's cases are told apart by. */
const MOST = 30;
export const forKey = ({ column, values, limit }: ForCases): string => JSON.stringify([column, values ?? null, limit ? [limit.from === -Infinity ? null : limit.from, limit.fromIn, limit.to === Infinity ? null : limit.to, limit.toIn] : null]);
export const fineForKey = (own: FineFor): string => `${fineKey(own)}|${forKey(own.of)}`;
const listed = (values: readonly string[], most: number) => { const names = values.map((value) => `“${value}”`), shown = names.length > most ? names.slice(0, most - 1) : names, more = names.length - shown.length, last = more ? `${more} others` : shown.length > 1 ? shown.pop()! : null; return last === null ? shown[0] : `${shown.join(", ")} or ${last}`; };
/** "Supplier Group “Freight” or “Services”", "Amount under 1,000". */
export const forWords = ({ label, values, limit }: ForCases, whole = false): string => `${label} ${limit ? `of ${conditionWords(limit)}` : listed(values ?? [], whole ? Infinity : 4)}`;

/** Read back from where it was kept; infinity is no number there. */
export function readFineFor(held: unknown): FineFor[] {
  if (!Array.isArray(held)) return [];
  return held.flatMap((one: FineFor): FineFor[] => {
    const of = one?.of;
    if (typeof one?.step !== "string" || typeof one.kind !== "string" || typeof of?.column !== "string" || typeof of.label !== "string") return [];
    if (Array.isArray(of.values) && of.values.every((value) => typeof value === "string")) return [{ kind: one.kind, step: one.step, of: { column: of.column, label: of.label, values: of.values } }];
    const limit = of.limit as { [name in keyof NumberCondition]?: unknown } | undefined;
    return limit ? [{ kind: one.kind, step: one.step, of: { column: of.column, label: of.label, limit: { from: typeof limit.from === "number" ? limit.from : -Infinity, fromIn: limit.fromIn === true, to: typeof limit.to === "number" ? limit.to : Infinity, toIn: limit.toIn === true } } }] : [];
  }).slice(0, MOST);
}

/** Whether each case is one of these; null where the log does not have the column. */
export function casesMeant({ column, values, limit }: ForCases, { columns, amounts }: Pick<FlatCases, "columns" | "amounts">): Uint8Array | null {
  if (values) {
    const held = columns?.get(column), meant = new Set(values);
    if (!held) return null;
    const takes = held.values.map((value) => meant.has(value));
    return Uint8Array.from(held.of, (value) => Number(value !== NO_VALUE && takes[value]));
  }
  const held = limit && amounts?.columns.find(({ id }) => id === column);
  return held ? Uint8Array.from(amountValues(held, { how: held.likely ?? "last" }), (value) => Number(!Number.isNaN(value) && meets(limit, value))) : null;
}
/** For each case which of these it is, a bit for each. */
export function meantFor(all: readonly FineFor[], table: Pick<FlatCases, "columns" | "amounts" | "offsets">): Int32Array {
  const bits = new Int32Array(table.offsets.length - 1), read = new Map<string, Uint8Array | null>();
  all.slice(0, MOST).forEach(({ of }, at) => { const key = forKey(of), meant = read.has(key) ? read.get(key)! : casesMeant(of, table); read.set(key, meant); meant?.forEach((one, index) => { if (one) bits[index] |= 1 << at; }); });
  return bits;
}
export const finesOf = (all: readonly FineFor[], bits: number): string[] => all.flatMap((one, at) => bits >> at & 1 ? [fineKey(one)] : []);

const silent = (move: AlignmentMove) => move.silent === true || (move.activity === null && move.activity_name == null);
/** The alignments with a path twice where some of its cases may do what the others may not; as they are where the cases are not those that were aligned. */
export function* alignedForSome(alignments: Alignments, activities: MineraExport["activities"], all: readonly FineFor[], traces: readonly Trace[], table: FlatCases): Slices<Alignments> {
  const { names } = table, size = traces.length, bits = meantFor(all, table);
  if (!all.length || bits.every((own) => !own)) return alignments;
  const nameOf = (move: AlignmentMove) => move.activity_name ?? (move.activity === null ? "?" : activities[move.activity]?.name ?? "?");
  const ids = new Map(names.map((name, id) => [name, id])), hash = (from: number, step: number) => Math.imul(from ^ step + 1, 0x01000193) ^ from >>> 15;
  const known = new Map<number, { path: Int32Array; at: number }[]>(), of: number[] = [];
  alignments.variants.forEach(({ moves, activities: own, activity_names }, at) => {
    let last: string | null = null;
    const differs = new Set<string>();
    for (const move of moves) if (!silent(move)) { if (move.type !== "sync") differs.add(nameOf(move)); if (move.type !== "model") last = nameOf(move); }
    of[at] = all.slice(0, MOST).reduce((sum, { kind, step }, bit) => differs.size && (differs.has(step) || kind === "stop" && last === step) ? sum | 1 << bit : sum, 0);
    if (!of[at]) return;
    const path = Int32Array.from(activity_names ?? own.map((id) => id === null ? "?" : activities[id]?.name ?? "?"), (name) => ids.get(name) ?? -1), key = path.reduce(hash, path.length), held = known.get(key);
    if (held) held.push({ path, at }); else known.set(key, [{ path, at }]);
  });
  const counts = new Map<number, Map<number, number>>();
  yield* inChunks(size, (from, to) => {
    for (let index = from; index < to; index++) {
      const trace = traces[index], length = eventsIn(trace);
      let key = length;
      for (let place = 0; place < length; place++) key = hash(key, stepAt(trace, place)!);
      const found = known.get(key)?.find(({ path }) => path.length === length && path.every((step, place) => step === stepAt(trace, place)));
      if (!found) continue;
      const is = bits[index] & of[found.at], held = counts.get(found.at) ?? new Map<number, number>();
      counts.set(found.at, held.set(is, (held.get(is) ?? 0) + 1));
    }
  });
  const whole = alignments.variants.every(({ count }, at) => !of[at] || [...counts.get(at)?.values() ?? []].reduce((sum, own) => sum + own, 0) === count);
  if (!whole) return alignments;
  return { ...alignments, meant: bits, variants: alignments.variants.flatMap((variant, at) => of[at] ? [...counts.get(at)!].sort(([a], [b]) => a - b).map(([is, count]) => ({ ...variant, count, meant: { of: of[at], is }, ...(is ? { fine: finesOf(all, is) } : {}) })) : [variant]) };
}

/** Of something that could be fine: the cases nearly all of those that do it are, and hardly any of the others. */
export interface OfferedFor { of: ForCases; /** Whether each case is one of them. */ meant: Uint8Array; /** How many there are, and how many of them do it; the others, and how many of those do. */ cases: number; do: number; others: number; othersDo: number; }
/** By which column of the log it goes whether a case does what is offered; null where none tells nearly without exception. */
export function* offeredForSlices({ kind, steps }: Pick<FineOffer, "kind" | "steps">, check: ModelCheck, { of }: CheckedCases, table: FlatCases, running: Uint8Array): Slices<OfferedFor | null> {
  const wanted = new Set(steps), places = new Set(table.names.flatMap((name, step) => wanted.has(name) ? [step] : [])), whole = kind === "missing" || kind === "new";
  const does = check.paths.map(({ differs }) => { const own = new Set(differs.flatMap((one) => one.kind === kind && wanted.has(one.step) ? [one.step] : [])); return whole ? own.size === steps.length : own.size > 0; });
  const ways = new Int32Array(of.length);
  yield* inChunks(of.length, (from, to) => {
    for (let index = from; index < to; index++) {
      if (of[index] >= 0 && does[of[index]]) { ways[index] = 2; continue; }
      // Held against those that did as asked: a case that never came to the step says nothing, nor does one that still runs.
      const over = kind === "new" || kind === "stop";
      let done = over && running[index] !== RUNNING;
      for (let at = table.offsets[index]; !done && !over && at < table.offsets[index + 1]; at++) done = places.has(table.steps[at]);
      if (done) ways[index] = 1;
    }
  });
  const found = yield* foundRuleSlices(ways, 2, table), takes = found?.takes[1];
  if (!found || !takes) return null;
  const cases = { column: found.id, label: found.label, ...(Array.isArray(takes) ? { values: takes as readonly string[] } : { limit: takes as NumberCondition }) }, meant = casesMeant(cases, table);
  if (!meant) return null;
  const { of: all, go } = found.sides[1], other = found.sides[0];
  return { of: cases, meant, cases: all, do: go, others: other.of, othersDo: other.of - other.go };
}
const count = (value: number) => value.toLocaleString("en-US");
/** "It goes by Supplier Group: 2,529 of the 2,530 cases with “Freight” or “Services” do, 63 of the 2,616 others." */
export function offeredForWords(own: OfferedFor): string {
  const { of: { label, values, limit }, cases, others } = own, all = (some: number, every: number) => some === every ? every === 1 ? "the one" : `all ${count(every)}` : `${some ? count(some) : "none"} of the ${count(every)}`;
  return `It goes by ${label}: ${all(own.do, cases)} with ${limit ? conditionWords(limit) : listed(values!, 4)} do, and ${all(own.othersDo, others)} others.`;
}

/** Those of the same cases together. */
export function byCases(all: readonly FineFor[]): { kind: Fine["kind"]; steps: string[]; of: ForCases }[] {
  const found = new Map<string, { kind: Fine["kind"]; steps: string[]; of: ForCases }>();
  for (const { kind, step, of } of all) { const key = `${kind}|${forKey(of)}`, held = found.get(key); if (held) held.steps.push(step); else found.set(key, { kind, steps: [step], of }); }
  return [...found.values()];
}
/** "Not every case needs “Goods receipt posted” (for cases with Supplier Group “Freight” or “Services”)". */
export const someWords = (all: readonly FineFor[]): string[] => byCases(all).map((one) => `${fineWords(one, true)} (for cases with ${forWords(one.of, true)})`);

/** What is taken together: each for all cases, or for those meant. */
export interface Taken { keys: readonly string[]; meant?: Uint8Array | null; }
/** How many more cases would do what the model says with these, counted by the case where some are for some of them. */
export function moreForSome({ paths }: Pick<ModelCheck, "paths">, { of }: CheckedCases, taken: readonly Taken[], /** Round RT: cases that do something else besides the steps, and would not do all the model says with these either. */ besides?: Uint8Array): number {
  const all = new Set(taken.flatMap(({ keys, meant }) => meant ? [] : keys)), some = taken.filter(({ meant }) => meant).slice(0, MOST), fits = new Map<number, boolean>();
  let more = 0;
  of.forEach((path, index) => {
    if (path < 0 || besides?.[index]) return;
    let bits = 0;
    some.forEach(({ meant }, at) => { if (meant![index]) bits |= 1 << at; });
    const key = path * 2 ** MOST + bits;
    let fit = fits.get(key);
    if (fit === undefined) fits.set(key, fit = paths[path].differs.length > 0 && wouldFit(paths[path], new Set([...all, ...some.flatMap(({ keys }, at) => bits >> at & 1 ? keys : [])])));
    if (fit) more++;
  });
  return more;
}
export const offerTaken = (offer: Pick<FineOffer, "kind" | "steps">, own?: OfferedFor | null): Taken => ({ keys: offerKeys(offer), ...(own ? { meant: own.meant } : {}) });
export const fitShare = (check: Pick<ModelCheck, "cases" | "through">, more: number): string => shareText(check.through + more, check.cases);
