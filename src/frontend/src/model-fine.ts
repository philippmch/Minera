// Round RQ: what a model is not meant that strictly about.
//
// A drawing says "Check, approve, pay" and everybody knows that a check may come twice and that small orders need no approval.
// Conformance held every case to the letter of it: "No case does just what the model says", and what is really wrong stood among
// what nobody minds. Which is which only the reader knows. What they take as fine is no difference any more, wherever the cases
// are held against the model, and before that it is told how many more cases would then do as it says.
import { shareText } from "./share-words";
import type { DifferingPath, ModelCheck, PathDifference } from "./model-check";
import type { AlignmentMove } from "./types";

/** missing: not every case needs it; more: it may be done more than once; order: it may come earlier or later; stop: the process may end after it; new: the model need not have it (what `uncounted` holds). */
export type FineKind = "missing" | "more" | "order" | "stop" | "new";
export interface Fine { kind: FineKind; step: string; }
const KINDS: readonly FineKind[] = ["missing", "more", "order", "stop", "new"];
export const fineKey = ({ kind, step }: Fine): string => `${kind}:${step}`;
export function fineOf(key: string): Fine | null { const at = key.indexOf(":"), kind = key.slice(0, at) as FineKind; return at > 0 && KINDS.includes(kind) ? { kind, step: key.slice(at + 1) } : null; }
/** What was taken as fine, of the steps the model still has in this log. */
export function fineIn({ fine, match }: { fine?: ReadonlySet<string>; match: ReadonlyMap<string, readonly string[]> }): ReadonlySet<string> | undefined {
  if (!fine?.size) return undefined;
  const has = new Set([...match.values()].flat());
  return new Set([...fine].filter((key) => { const own = fineOf(key); return own && has.has(own.step); }));
}

const silent = (move: AlignmentMove) => move.silent === true || (move.activity === null && move.activity_name == null);

/** Round RR: with what is fine for the cases of a path that stands apart for it. */
export const alsoFine = (fine: ReadonlySet<string> | undefined, also: readonly string[] | undefined): ReadonlySet<string> | undefined => also?.length ? new Set([...fine ?? [], ...also]) : fine;
/** A path's moves without those that are fine; the same ones where none is. */
export function withoutFine(moves: AlignmentMove[], nameOf: (move: AlignmentMove) => string, fine: ReadonlySet<string> | undefined): AlignmentMove[] {
  if (!fine?.size || !moves.some((move) => move.type !== "sync" && !silent(move))) return moves;
  const gone = new Set<number>(), own = new Map<string, { log: number[]; model: number[] }>(), asAsked = new Set<string>();
  let last = -1;
  moves.forEach((move, at) => { if (!silent(move) && move.type !== "model") last = at; });
  const ends = last >= 0 && fine.has(fineKey({ kind: "stop", step: nameOf(moves[last]) }));
  moves.forEach((move, at) => {
    if (silent(move)) return;
    if (move.type === "sync") { asAsked.add(nameOf(move)); return; }
    if (ends && at > last) { gone.add(at); return; }
    const step = nameOf(move);
    let count = own.get(step);
    if (!count) own.set(step, count = { log: [], model: [] });
    count[move.type === "log" ? "log" : "model"].push(at);
  });
  for (const [step, { log, model }] of own) {
    // As differencesOf tells them: done and left out is done elsewhere, and so is a step done once where the model does not have it.
    const moved = Math.min(log.length, model.length), elsewhere = log.length === 1 && !model.length && !asAsked.has(step), says = (kind: FineKind) => fine.has(fineKey({ kind, step }));
    if (says("order")) { for (const at of [...log.slice(0, moved), ...model.slice(0, moved), ...elsewhere ? log : []]) gone.add(at); }
    if (says("more") && !elsewhere) for (const at of log.slice(moved)) gone.add(at);
    if (says("missing")) for (const at of model.slice(moved)) gone.add(at);
    // Round RR: for some cases only; for all of them it is one of those that do not count (`uncounted`).
    if (says("new")) for (const at of log) gone.add(at);
  }
  return gone.size ? moves.filter((_, at) => !gone.has(at)) : moves;
}

/** Something that could be fine, how many cases do it, and how many more would do what the model says if it were. */
export interface FineOffer { kind: FineKind; steps: readonly string[]; cases: number; more: number; }
export const offerKeys = ({ kind, steps }: Pick<FineOffer, "kind" | "steps">): string[] => steps.map((step) => fineKey({ kind, step }));
/** What each difference of a path would need to be none: any one of these. */
const needs = ({ kind, step, rest }: PathDifference): readonly (readonly string[])[] => {
  const left = rest?.length ? [rest.map((one) => fineKey({ kind: "missing", step: one }))] : [];
  return kind === "begin" ? left : [[fineKey({ kind, step })], ...left];
};
export const wouldFit = ({ differs, running }: DifferingPath, fine: ReadonlySet<string>): boolean => !running && differs.every((one) => needs(one).some((all) => all.every((key) => fine.has(key))));
/** How many more cases would do what the model says with all of these. */
export const moreWith = ({ paths }: Pick<ModelCheck, "paths">, fine: ReadonlySet<string>): number => paths.reduce((sum, path) => path.differs.length && wouldFit(path, fine) ? sum + path.count + (path.waiting ?? 0) : sum, 0);

/** Fewer cases than this say of themselves that something went wrong, not that the model is too strict; and so few more are not worth a word. */
const FEW = 0.05, HARDLY = 0.01;
/** Steps left out by the same cases are one thing: who is refused at once has neither a review nor a meeting. */
const TOGETHER = 0.9;
/** From so many steps on it is asked first whether the order, or how often, matters at all. */
const MANY = 4;
/** What is asked about, that which would make most cases fit first. */
export function fineOffers(check: Pick<ModelCheck, "paths" | "kinds" | "cases">): FineOffer[] {
  const offers = check.kinds.flatMap(({ kind, cases: every, steps }): FineOffer[] => {
    if (kind === "begin") return [];
    const often = steps.filter(({ cases }) => cases >= FEW * check.cases), groups: { steps: string[]; cases: number }[] = [];
    if ((kind === "order" || kind === "more") && often.length >= MANY) groups.push({ steps: steps.map(({ step }) => step), cases: every });
    const alike = kind === "missing" || kind === "new" ? often : [], open = new Set(alike.map(({ step }) => step)), both = new Map<string, Map<string, number>>();
    if (alike.length > 1) for (const { differs, count } of check.paths) {
      const own = [...new Set(differs.flatMap((one) => one.kind === kind && open.has(one.step) ? [one.step] : []))];
      for (const a of own) { const held = both.get(a) ?? new Map<string, number>(); both.set(a, held); for (const b of own) held.set(b, (held.get(b) ?? 0) + count); }
    }
    for (const { step, cases } of often) {
      const with_ = groups.find((one) => alike.length > 1 && one.steps.every((other) => (both.get(step)?.get(other) ?? 0) >= TOGETHER * Math.max(cases, one.cases)));
      if (with_) with_.steps.push(step); else groups.push({ steps: [step], cases });
    }
    return groups.map((one) => ({ kind, ...one, more: 0 }));
  });
  for (const offer of offers) { const more = moreWith(check, new Set(offerKeys(offer))); if (more >= HARDLY * check.cases) offer.more = more; }
  // One of the steps that are asked about together comes after everything else.
  const again = ({ kind, steps }: FineOffer) => Number(steps.length === 1 && offers.some((other) => other.kind === kind && other.steps.length > 1 && other.steps.includes(steps[0])));
  return offers.sort((a, b) => again(a) - again(b) || b.more - a.more || b.cases - a.cases);
}

const shown = (step: string) => step === "" ? "“ ”" : `“${step}”`;
const listed = (steps: readonly string[], or = false, most = 3) => { const names = steps.map(shown), more = names.length - most, first = more > 1 ? names.slice(0, most - 1) : names, last = more > 1 ? `${names.length - first.length} other steps` : first.length > 1 ? first.pop()! : null; return last === null ? first[0] : `${first.join(", ")} ${or ? "or" : "and"} ${last}`; };
/** As a sentence, as it would be fine. `whole`: every step by its name. */
export function fineWords({ kind, steps }: Pick<FineOffer, "kind" | "steps">, whole = false): string {
  const names = listed(steps, kind === "stop", whole ? Infinity : 3), one = steps.length === 1;
  switch (kind) {
    case "missing": return `Not every case needs ${names}`;
    case "more": return `${names} may be done more than once`;
    case "order": return `${names} may come earlier or later`;
    case "stop": return `The process may end after ${names}`;
    case "new": return `${names} may be done, though the model does not have ${one ? "it" : "them"}`;
  }
}
/** What was taken as fine, the steps of a kind together. */
export const fineByKind = (all: Iterable<Fine>): Pick<FineOffer, "kind" | "steps">[] => { const own = [...all]; return KINDS.flatMap((kind) => { const steps = own.flatMap((one) => one.kind === kind ? [one.step] : []); return steps.length ? [{ kind, steps }] : []; }); };
export const KIND_TAKEN: Record<FineKind, string> = { missing: "Not every case needs", more: "May be done more than once:", order: "May come earlier or later:", stop: "The process may end after", new: "Need not be in the model:" };
const DO: Record<FineKind, (one: boolean, them: string) => string> = { missing: (one, them) => `${one ? "leaves" : "leave"} ${them} out`, more: (one) => one ? "does" : "do", order: (one, them) => `${one ? "does" : "do"} ${them} at another place`, stop: (one) => `${one ? "stops" : "stop"} there`, new: (one, them) => `${one ? "does" : "do"} ${them}` };
/** "337 cases do, 18% of all. With it 74% of the cases would do what the model says." */
export function offerWords({ kind, steps, cases, more }: FineOffer, { cases: all, through }: Pick<ModelCheck, "cases" | "through">): string {
  const them = steps.length === 1 ? "it" : kind === "order" ? "one of them" : "them";
  return `${cases.toLocaleString("en-US")} ${cases === 1 ? "case" : "cases"} ${DO[kind](cases === 1, them)}, ${shareText(cases, all)} of all.${more ? ` With this ${shareText(through + more, all)} of the cases would do what the model says.` : ""}`;
}
