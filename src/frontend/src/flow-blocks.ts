// Round QI: a discovered process tree as a flow, and how the cases of the log run through it.
//
// Process models opened on a tree of →, ×, ↺ and τ. Nine in ten of the boards of a factory go straight through eight steps, and the
// tree of that was ten levels deep: "× of τ and a sequence" is how it says that a case may end here. What such a tree means is a
// flow with ways around a step, ways back and branches, and that is what flow-layout.ts draws. Here the silent steps are taken into
// what they stand for: a block that may be left out, or done again.
import type { ProcessTreeNode, VariantStat } from "./types";

/** step: one activity; seq: one after the other; one: one of them; some: one or more; all: all, in any order or at once; turns: all, one at a time; loop: the first part, again after `back`. */
export interface FlowBlock {
  kind: "step" | "seq" | "one" | "some" | "all" | "turns" | "loop";
  activity: number;
  parts: FlowBlock[];
  /** Of a loop: what is done before each repeat; null: nothing. */
  back: FlowBlock | null;
  /** Whether it may be left out. */
  skip: boolean;
  tally: FlowTally;
}

/** How often cases came to a block, went around it, and did it more than once there. */
export interface FlowTally { came: number; skipped: number; again: number; }

const block = (kind: FlowBlock["kind"], parts: FlowBlock[], more: Partial<FlowBlock> = {}): FlowBlock => ({ kind, activity: -1, parts, back: null, skip: false, tally: { came: 0, skipped: 0, again: 0 }, ...more });
const KINDS = { sequence: "seq", exclusive: "one", inclusive_or: "some", parallel: "all", interleaving: "turns" } as const;

/** The flow a process tree stands for: it allows the same ways through. Null: nothing is ever done. */
export function flowOf(node: ProcessTreeNode): FlowBlock | null {
  const children = node.children ?? [];
  if (!children.length) return node.operator === "tau" ? null : block("step", [], { activity: node.activity ?? -1 });
  const all = children.map(flowOf), parts = all.filter((part) => part !== null), nothing = parts.length < all.length;
  if (node.operator === "loop") {
    const [body, ...backs] = all, some = backs.filter((part) => part !== null);
    const back = some.length > 1 ? block("one", some, { skip: some.length < backs.length }) : some.length ? { ...some[0], skip: some[0].skip || some.length < backs.length } : null;
    if (!backs.length) return body;
    // "Nothing, and then again after X" is X as often as one likes, or not at all.
    if (!body) return back && { ...repeated(back), skip: true };
    return back ? block("loop", [body], { back }) : repeated(body);
  }
  if (!parts.length) return null;
  const kind = KINDS[node.operator as keyof typeof KINDS];
  if (kind === undefined) return parts[0];
  // Of a choice or of "one or more of these", nothing is one of the ways; in a sequence it says nothing.
  const skip = nothing && (kind === "one" || kind === "some");
  if (parts.length === 1) return { ...parts[0], skip: parts[0].skip || skip };
  if (kind === "one") return block(kind, parts.flatMap((part) => part.kind === "one" ? part.parts : [{ ...part, skip: false }]), { skip: skip || parts.some((part) => part.skip) });
  return block(kind, parts.flatMap((part) => part.kind === kind && !part.skip && (kind === "seq" || kind === "all") ? part.parts : [part]), { skip });
}

/** What may be left out and is repeated may be left out as a whole. */
const repeated = (body: FlowBlock): FlowBlock => body.kind === "loop" && !body.back ? body : block("loop", [{ ...body, skip: false }], { skip: body.skip });

/** What is known of a block for reading cases: whether nothing can do for it, its steps, in which part each is, and which of them only a repeat brings twice. */
interface Known { block: FlowBlock; empty: boolean; owner: Map<number, number>; once: Set<number>; parts: Known[]; back: Known | null; }

function knownOf(own: FlowBlock): Known {
  const parts = own.parts.map(knownOf), back = own.back && knownOf(own.back), owner = new Map<number, number>(), once = new Set<number>();
  if (own.kind === "step") { owner.set(own.activity, 0); once.add(own.activity); }
  parts.forEach((part, place) => { for (const activity of part.owner.keys()) owner.set(activity, place); if (own.kind !== "loop") for (const activity of part.once) once.add(activity); });
  if (back) for (const activity of back.owner.keys()) owner.set(activity, 1);
  const every = parts.every(({ empty }) => empty), any = parts.some(({ empty }) => empty);
  return { block: own, empty: own.skip || (own.kind === "step" ? false : own.kind === "one" || own.kind === "some" ? any : every), owner, once, parts, back };
}

/** Whether each step has one place in the flow: only then a case tells which way it took. */
function parted(own: FlowBlock, seen = new Set<number>()): boolean {
  if (own.kind === "step") return !seen.has(own.activity) && !!seen.add(own.activity);
  return own.parts.every((part) => parted(part, seen)) && (!own.back || parted(own.back, seen));
}

class TooLong extends Error {}

/**
 * How the cases run through a flow: how many of them do from start to end, and at each block how often it was come to, left out and
 * repeated (its `tally`). Null where that cannot be told: a step at two places, or more ways to look at than `most` steps allow.
 */
export function runThrough(flow: FlowBlock, variants: readonly VariantStat[], most = 40_000_000): { cases: number; through: number } | null {
  if (!parted(flow)) return null;
  const whole = knownOf(flow);
  let left = most, cases = 0, through = 0;
  /** Whether a block can be done by these steps; with a weight, that many times to its tally (it can then). */
  const runs = (own: Known, steps: readonly number[], weight: number): boolean => {
    if ((left -= steps.length + 1) < 0) throw new TooLong();
    const { block, parts, owner } = own, { tally } = block;
    tally.came += weight;
    if (!steps.length && block.skip) { tally.skipped += weight; return true; }
    if (!steps.length && !own.empty) return false;
    if (block.kind === "step") return steps.length === 1 && steps[0] === block.activity;
    if (block.kind === "loop") {
      const rounds = roundsOf(own, steps);
      if (!rounds) return false;
      if (weight) {
        if (rounds.length > 1) tally.again += weight;
        for (const { part, from, to } of rounds) runs(part, steps.slice(from, to), weight);
      }
      return true;
    }
    if (block.kind === "one") {
      const part = steps.length ? parts[owner.get(steps[0]) ?? -1] : parts.find(({ empty }) => empty);
      return !!part && runs(part, steps, weight);
    }
    const held: number[][] = parts.map(() => []);
    let last = -1;
    const met = new Set<number>();
    for (const step of steps) {
      const place = owner.get(step);
      if (place === undefined) return false;
      if (place !== last) {
        if (block.kind === "seq" && place < last || block.kind === "turns" && met.has(place)) return false;
        met.add(place); last = place;
      }
      held[place].push(step);
    }
    if (block.kind === "some") {
      if (!steps.length) return runs(parts.find(({ empty }) => empty)!, steps, weight);
      return parts.every((part, place) => !held[place].length || runs(part, held[place], weight));
    }
    return parts.every((part, place) => runs(part, held[place], weight));
  };
  /** The rounds of a loop in these steps: the body and what is done before the next one, in turn. */
  const roundsOf = ({ parts: [body], back }: Known, steps: readonly number[]): { part: Known; from: number; to: number }[] | null => {
    if (!back && body.block.kind === "step") return steps.every((step) => step === body.block.activity) ? steps.map((_, at) => ({ part: body, from: at, to: at + 1 })) : null;
    const size = steps.length, UNSET = -2, done = [new Int32Array(size + 1).fill(UNSET), new Int32Array(size + 1).fill(UNSET)];
    // After what is done before a repeat (0) the body follows, after the body (1) that or the end.
    done[0][0] = -1;
    for (let at = 0; at <= size; at++) for (const turn of [0, 1, 0]) {
      if (done[turn][at] === UNSET) continue;
      const next = turn ? back : body, to = done[1 - turn];
      if (!next) { if (to[at] === UNSET) to[at] = at; continue; }
      if (next.empty && to[at] === UNSET) to[at] = at;
      const seen = new Set<number>();
      for (let until = at + 1; until <= size; until++) {
        const step = steps[until - 1];
        if (!next.owner.has(step) || next.once.has(step) && seen.has(step)) break;
        seen.add(step);
        if (to[until] === UNSET && runs(next, steps.slice(at, until), 0)) to[until] = at;
      }
    }
    if (done[1][size] === UNSET) return null;
    const rounds: { part: Known; from: number; to: number }[] = [];
    for (let turn = 1, at = size; ; turn = 1 - turn) {
      const from = done[turn][at];
      if (from === -1) break;
      const part = turn ? body : back;
      if (part) rounds.push({ part, from, to: at });
      at = from;
    }
    return rounds.reverse();
  };
  try {
    for (const { activities, count } of variants) {
      cases += count;
      if (!runs(whole, activities, 0)) continue;
      through += count;
      runs(whole, activities, count);
    }
  } catch (cause) {
    if (cause instanceof TooLong) return null;
    throw cause;
  }
  return { cases, through };
}
