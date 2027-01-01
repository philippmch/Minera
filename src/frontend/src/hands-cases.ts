// Round RB: the cases a sentence of Resources is about.
//
// "“Quote approved” waits longer for P. Okafor (typically 8 days)" and "After “Visit made” by Plumbline (34% of the cases), “Follow-up visit needed” comes
// next more often" are where one wants to look at these cases. The table below keeps all cases a person had a hand in at any step, which for whoever takes
// the calls is nearly every one. As on Timing (target-late.ts, round QZ) and Compare (side-cases.ts, round RA) each sentence knows its cases.
import type { FlatCases } from "./flat-cases";
import type { HandsNext } from "./hands-next";
import type { SlowHands } from "./resource-waits";
import { followsWork } from "./side-cases";
import { inChunks, type Slices } from "./slices";

export interface HandsCases {
  /** Their places in the log. */
  places: Int32Array;
  /** "cases with “Quote approved” by P. Okafor". */
  words: string;
}

const listedNames = (names: readonly string[]): string => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/** Of more of the cases than this keeping them changes nothing. */
const NEARLY_ALL = 0.97;

function* heldPlaces(table: FlatCases, holds: (index: number) => boolean, words: string): Slices<HandsCases | null> {
  const { length } = table.ids, found: number[] = [];
  yield* inChunks(length, (from, to) => { for (let index = from; index < to; index++) if (holds(index)) found.push(index); });
  return found.length && found.length <= NEARLY_ALL * length ? { places: Int32Array.from(found), words } : null;
}
/** The names as the log writes them: those of a finding are in small letters. */
const spelled = ({ people }: FlatCases, name: string): string => { const at = people?.names.indexOf(name) ?? -1; return at >= 0 ? people!.spelled?.[at] ?? name : name; };

/** The cases in which those who keep a step waiting do it. */
export function* slowHandsCases({ step, people: slow }: Pick<SlowHands, "step" | "people">, table: FlatCases): Slices<HandsCases | null> {
  const { offsets, steps, people, names } = table;
  if (!people) return null;
  const theirs = new Set(slow.map(({ name }) => people.names.indexOf(name)));
  return yield* heldPlaces(table, (index) => { for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step && theirs.has(people.of[at])) return true; return false; },
    `cases with “${names[step]}” by ${listedNames(slow.map(({ name }) => spelled(table, name)))}`);
}

/** Those of a sentence that is about several of them ("R. Quist keeps “Claim approved” waiting longer. So does “Claim rejected”."). */
export function casesTogether(of: readonly (HandsCases | null | undefined)[], total: number): HandsCases | null {
  const each = of.flatMap((one) => one ?? []);
  if (each.length < of.length || !each.length) return null;
  if (each.length === 1) return each[0];
  const held = new Uint8Array(total);
  for (const { places } of each) for (const place of places) held[place] = 1;
  const places = new Int32Array(held.reduce((sum, one) => sum + one, 0));
  for (let place = 0, at = 0; place < total; place++) if (held[place]) places[at++] = place;
  return places.length > NEARLY_ALL * total ? null : { places, words: each.map(({ words }, at) => at ? words.replace(/^cases /, "") : words).join(" or ") };
}

/** Those that go on as they do more often after somebody's work; null where the sentence is of what comes less often, or of what they do next themselves. */
export function* handsNextCases({ step, then, less, own, skips, each, later, ids, among, group, people: whose }: HandsNext, table: FlatCases): Slices<HandsCases | null> {
  const { offsets, steps, people, names } = table, doers = listedNames(whose.map(({ name }) => spelled(table, name)));
  if (!people || less || own) return null;
  if (skips !== undefined && among !== undefined) return ids?.length ? { places: ids, words: group ? `cases with ${among} and ${whose[0].name} without “${names[skips]}”` : `cases with ${among} by ${doers} without “${names[skips]}”` } : null;
  // "“User confirmed” is left out more often after “Resolved” by P. Taylor": theirs that go straight on to what comes after it.
  const words = skips === undefined ? `cases with “${names[then]}” after “${names[step]}” by ${doers}` : `cases that go straight from “${names[step]}” by ${doers} to “${names[then]}”`;
  const theirs = new Set(whose.map(({ name }) => people.names.indexOf(name))), first = whose.map(({ name }) => followsWork(step, spelled(table, name), then, later === true)({ table, sides: new Uint8Array(), running: null, rules: [], missing: () => [] }));
  return yield* heldPlaces(table, each
    ? (index) => { for (let at = offsets[index]; at + 1 < offsets[index + 1]; at++) if (steps[at] === step && theirs.has(people.of[at]) && (later ? steps.subarray(at + 1, offsets[index + 1]).includes(then) : steps[at + 1] === then)) return true; return false; }
    : (index) => first.some((holds) => holds(index)), words);
}
