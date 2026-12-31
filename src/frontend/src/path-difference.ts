// Round RY: how a path differs from the most common one, in a line.
//
// A plant's units go through 24 operations. Five paths stood beside each other, each a block of 24 steps, and that the second one is the
// first with a repair and a second leak test had to be found by reading both to the end. In the report, where the middle of a long path is
// left out, the second, the fourth and the fifth were the same words. So each path after the first says what it does otherwise:
// "As 01, but with “Rework” → “Leak test” after “Leak test”", "As 01 up to “Hardening”, then “Scrapped”".
import { cutName } from "./display-label";

/** One place where a path goes otherwise: the steps of the other path left out there, and its own in their place. */
export interface PathPiece { /** Where in the other path, and in this one. */ base: number; own: number; gone: readonly number[]; came: readonly number[]; }
/** `like`: the place of the path it is held against. */
export interface PathDifference { like: number; pieces: readonly PathPiece[]; words: string; /** For each of its steps, 1 where the other path has none there. */ marks: Uint8Array; }

/** Paths up to this many steps are read at a glance. */
const AT_A_GLANCE = 5;
/** Places at which a path may differ from the first for it to be told, and from another common one; and how many of these are asked. */
const PLACES = 3, FROM_ANOTHER = 2, ASKED = 10;
/** The part of its steps that must be the other's too: a path that shares two of ten steps is another path. */
const ALIKE = 0.5;
/** Steps held against each other at most, once the beginning and the end they share are taken off. */
const MOST_CELLS = 250_000;
/** Of the steps of a path, so many may be named to say how it differs; more are read sooner in the path itself. */
const NAMED_OF_ALL = 0.6;
/** Steps named one by one. */
const NAMED = 4, LEFT_OUT = 3;

/** Where two paths differ, each step held against the first one it can stand for; null where they are too long to say. */
export function pathPieces(base: readonly number[], own: readonly number[]): PathPiece[] | null {
  let from = 0, baseEnd = base.length, ownEnd = own.length;
  while (from < baseEnd && from < ownEnd && base[from] === own[from]) from++;
  while (baseEnd > from && ownEnd > from && base[baseEnd - 1] === own[ownEnd - 1]) { baseEnd--; ownEnd--; }
  const rows = baseEnd - from, wide = ownEnd - from + 1;
  if (rows * wide > MOST_CELLS) return null;
  // The most steps both have in the same order from each place on.
  const shared = new Uint32Array((rows + 1) * wide);
  for (let row = rows - 1; row >= 0; row--) for (let at = wide - 2; at >= 0; at--)
    shared[row * wide + at] = base[from + row] === own[from + at] ? shared[(row + 1) * wide + at + 1] + 1 : Math.max(shared[(row + 1) * wide + at], shared[row * wide + at + 1]);
  const pieces: PathPiece[] = [];
  for (let row = 0, at = 0; row < rows || at < wide - 1;) {
    const begun = { base: from + row, own: from + at };
    while ((row < rows || at < wide - 1) && !(row < rows && at < wide - 1 && base[from + row] === own[from + at])) {
      if (at === wide - 1 || row < rows && shared[(row + 1) * wide + at] >= shared[row * wide + at + 1]) row++; else at++;
    }
    if (from + row > begun.base || from + at > begun.own) pieces.push({ ...begun, gone: base.slice(begun.base, from + row), came: own.slice(begun.own, from + at) });
    row++; at++;
  }
  const last = pieces.pop();
  return last ? [...pieces, slid(last, base, own)] : pieces;
}

/** A step done again is the second one: a parcel is "Not delivered" and then out again, not out and then "Not delivered" before it is out. (Only the last piece can be told both ways, as the end both paths share is taken off first.) */
function slid(piece: PathPiece, base: readonly number[], own: readonly number[]): PathPiece {
  if (piece.gone.length && piece.came.length) return piece;
  const list = piece.came.length ? own : base, length = piece.came.length || piece.gone.length, from = piece.came.length ? piece.own : piece.base;
  let by = 0;
  while (from + by + length < list.length && list[from + by] === list[from + by + length]) by++;
  const moved = list.slice(from + by, from + by + length);
  return { base: piece.base + by, own: piece.own + by, gone: piece.gone.length ? moved : [], came: piece.came.length ? moved : [] };
}

const quoted = (name: string) => `“${cutName(name)}”`;
const joined = (parts: readonly string[]) => parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
const same = (one: readonly number[], other: readonly number[]) => one.length === other.length && one.every((step, at) => step === other[at]);

/** How many steps come round and round in these; all of them where they do not. */
function roundOf(steps: readonly number[]): number {
  let round = 1;
  while (round < steps.length && (steps.length % round || steps.some((step, at) => step !== steps[at % round]))) round++;
  return round;
}
const isRound = (steps: readonly number[]) => roundOf(steps) < steps.length;
/** "“Rework” → “Leak test”", said once where it goes round: "“Rework” → “Leak test” 2 times"; `more`: the path had been there before. */
function stepsWords(steps: readonly number[], nameOf: (step: number) => string, more = false): string {
  const round = roundOf(steps), often = steps.length / round, own = steps.slice(0, round).map((step) => quoted(nameOf(step)));
  return `${(own.length > NAMED ? [...own.slice(0, 2), `${own.length - 3} more steps`, ...own.slice(-1)] : own).join(" → ")}${often > 1 ? ` ${often} ${more ? "more " : ""}times` : ""}`;
}

function piecesWords(pieces: readonly PathPiece[], base: readonly number[], own: readonly number[], nameOf: (step: number) => string): { words: string[]; upTo?: string } {
  const words: string[] = [], moved = new Set<PathPiece>(), stepBefore = (piece: PathPiece) => piece.own > 0 ? quoted(nameOf(own[piece.own - 1])) : null;
  for (const piece of pieces) {
    if (moved.has(piece)) continue;
    const { gone, came } = piece, after = stepBefore(piece), last = piece.base + gone.length === base.length && piece.own + came.length === own.length;
    // What is left out here and done there has only changed its place.
    const other = gone.length && came.length ? undefined : pieces.find((there) => there !== piece && !moved.has(there) && (gone.length ? !there.gone.length && same(there.came, gone) : !there.came.length && same(there.gone, came)));
    if (other) {
      moved.add(other);
      const [there, later] = gone.length ? [other, true] : [piece, false], place = stepBefore(there);
      words.push(`with ${stepsWords(there.came, nameOf)} ${place === null ? "first" : `${later ? "only" : "already"} after ${place}`}`);
    } else if (!gone.length) {
      let times = came.length;
      if (piece.own > 0 && came.every((step) => step === own[piece.own - 1])) {
        for (let at = piece.own - 1; at >= 0 && own[at] === came[0]; at--) times++;
        words.push(`with ${quoted(nameOf(came[0]))} ${times} times in a row`);
      } else {
        const before = piece.own > 0 && came.every((step) => own.lastIndexOf(step, piece.own - 1) >= 0);
        words.push(`with ${stepsWords(came, nameOf, before)}${before && !isRound(came) ? " again" : ""} ${last ? "at the end" : after === null ? "at the start" : `after ${after}`}`);
      }
    } else if (!came.length) {
      if (last && after !== null) words.push(`only up to ${after}`);
      else words.push(`without ${gone.length > LEFT_OUT ? `the ${gone.length} steps from ${quoted(nameOf(gone[0]))} to ${quoted(nameOf(gone[gone.length - 1]))}` : joined(gone.map((step) => quoted(nameOf(step))))}`);
    } else if (last && after !== null) {
      if (pieces.length === 1) return { words: [`then ${stepsWords(came, nameOf)}`], upTo: after };
      words.push(`with only ${stepsWords(came, nameOf)} after ${after}`);
    } else words.push(`with ${stepsWords(came, nameOf)} in place of ${gone.length > LEFT_OUT ? `the ${gone.length} steps from ${quoted(nameOf(gone[0]))} to ${quoted(nameOf(gone[gone.length - 1]))}` : joined(gone.map((step) => quoted(nameOf(step))))}`);
  }
  return { words };
}

/**
 * How the path at `place` differs from the most common one, or, where that is too much to say, from another of the common ones before it.
 * Null for the first, where it is short enough to be seen at a glance, and where it goes another way altogether. No path is held against one
 * that a single case took.
 */
export function pathDifference(paths: readonly { activities: readonly number[]; count: number }[], place: number, nameOf: (step: number) => string, label: (place: number) => string): PathDifference | null {
  const own = paths[place].activities;
  if (own.length <= AT_A_GLANCE) return null;
  let best: { like: number; pieces: PathPiece[]; told: ReturnType<typeof piecesWords> } | null = null;
  for (let like = 0; like < Math.min(place, ASKED); like++) {
    const base = paths[like].activities;
    if (paths[like].count < 2) break;
    const pieces = pathPieces(base, own);
    if (!pieces?.length || pieces.length > (like ? FROM_ANOTHER : PLACES) || own.length - pieces.reduce((sum, { came }) => sum + came.length, 0) < ALIKE * own.length) continue;
    if (best && best.pieces.length <= pieces.length) continue;
    const told = piecesWords(pieces, base, own, nameOf);
    if ([...told.words, told.upTo ?? ""].join("").split("“").length - 1 > NAMED_OF_ALL * own.length) continue;
    best = { like, pieces, told };
    if (like === 0) break;
  }
  if (!best) return null;
  const { like, pieces, told: { words, upTo } } = best, marks = new Uint8Array(own.length);
  for (const { own: from, came } of pieces) marks.fill(1, from, from + came.length);
  return { like, pieces, marks, words: upTo === undefined ? `As ${label(like)}, but ${joined(words)}` : `As ${label(like)} up to ${upTo}, ${words[0]}` };
}
