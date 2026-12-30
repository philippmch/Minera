// Round QO: the cases that went much like one of them. "Search and embeddings" asked for a text, an encoder and a number of
// dimensions, and answered with a cosine; somebody with one case in hand wants to know which others went the same way, how long
// those took and how they ended, and of a case still running what came next in them.
import { calendarSeconds } from "./calendar-seconds";
import { caseSpanSlices } from "./case-groups";
import { RUNNING } from "./case-target";
import type { FlatCases } from "./flat-cases";
import type { LogCases } from "./over-time";
import { inChunks, type Slices } from "./slices";

/** So many cases are named as those most like it. */
export const MOST_ALIKE = 100;
/** Cases that share less than this are no answer to "like this one". */
export const LEAST_ALIKE = 0.6;
/** Of longer cases the first steps are compared. */
const LONGEST = 2_000;

export interface AlikeCase {
  /** Its place in the table. */ index: number;
  /** Steps both have, in the same order, as a share of the steps of both: 1 for the very same way. */ alike: number;
  /** Up to where it is like the case, so many steps: all of them, or as far as a running case has come. */ upTo: number;
}
export interface CasesAlike {
  own: number;
  /** Whether the case still runs, so that it was compared with how others went up to the same point. */ running: boolean;
  /** The most alike first, of equals those nearest in time. */ cases: AlikeCase[];
  /** So many went exactly the same way (as far as it has come). */ same: number;
  /** Cases it was compared with: those that are over. */ over: number;
  /** Round QP: the places of those that went the same way, also those not named; of the most alike where they are few. */ kin: number[];
}
/** From so many cases of the very same way on, what is shared is asked of these alone. */
const ENOUGH_KIN = 40;

/** For one row of steps, how many steps another has in common with it in the same order, after each of its own steps. */
export class CommonSteps {
  private words: number;
  private marks = new Map<number, Int32Array>();
  private row: Int32Array;
  constructor(private own: ArrayLike<number>) {
    this.words = Math.max(1, Math.ceil(own.length / 32));
    this.row = new Int32Array(this.words);
    for (let at = 0; at < own.length; at++) {
      let mark = this.marks.get(own[at]);
      if (!mark) this.marks.set(own[at], mark = new Int32Array(this.words));
      mark[at >>> 5] |= 1 << (at & 31);
    }
  }
  /** The longest common order of steps with steps[from, to): bit by bit, 32 steps at once. `each` hears the length after every step. */
  with(steps: ArrayLike<number>, from: number, to: number, each?: (done: number, common: number) => void): number {
    const { words, row, own } = this, last = own.length & 31, mask = last === 0 ? -1 : (1 << last) - 1;
    row.fill(-1);
    let common = 0;
    const count = () => {
      common = 0;
      for (let word = 0; word < words; word++) { let zeros = ~row[word]; if (word === words - 1) zeros &= mask; for (; zeros; zeros &= zeros - 1) common++; }
      return common;
    };
    for (let at = from; at < to; at++) {
      const mark = this.marks.get(steps[at]);
      if (mark) {
        let carry = 0;
        for (let word = 0; word < words; word++) {
          const before = row[word], hit = before & mark[word], sum = (before >>> 0) + (hit >>> 0) + carry;
          carry = sum > 0xffffffff ? 1 : 0;
          row[word] = (sum | 0) | before & ~mark[word];
        }
        if (each) count();
      }
      each?.(at - from + 1, common);
    }
    return each ? common : count();
  }
}

const stepsOf = ({ offsets, steps }: FlatCases, index: number): Int32Array => steps.subarray(offsets[index], offsets[index + 1]);

/** The cases of the log most like the one at `own`; only cases that are over, as nobody knows yet how the others end. */
/** `among` (round QP): only cases that share something else with it as well. */
export function* alikeSlices({ table, running }: LogCases, own: number, among?: (index: number) => boolean): Slices<CasesAlike> {
  const { offsets, steps, ids } = table, going = running[own] === RUNNING, mine = stepsOf(table, own).slice(0, LONGEST), length = mine.length, common = new CommonSteps(mine);
  const { first } = yield* caseSpanSlices(table, calendarSeconds), known = new Map<string, readonly [number, number]>();
  const found: AlikeCase[] = [], kin: number[] = [], begun = first[own], apart = (index: number) => { const far = Math.abs(first[index] - begun); return Number.isNaN(far) ? Infinity : far; };
  let over = 0, same = 0, least = LEAST_ALIKE;
  const order = (a: AlikeCase, b: AlikeCase) => b.alike - a.alike || apart(a.index) - apart(b.index) || a.index - b.index;
  const trim = () => { found.sort(order); if (found.length > MOST_ALIKE) { found.length = MOST_ALIKE; least = found[MOST_ALIKE - 1].alike; } };
  yield* inChunks(ids.length, (start, stop) => {
    for (let index = start; index < stop; index++) {
      if (index === own || running[index] === RUNNING || among && !among(index)) continue;
      const from = offsets[index], theirs = Math.min(LONGEST, offsets[index + 1] - from);
      if (!theirs) continue;
      over++;
      // Even with every step in common it would not be among them.
      if (going ? 2 * theirs / (length + theirs) < least && theirs < length : 2 * Math.min(length, theirs) / (length + theirs) < least) continue;
      const until = going ? Math.min(theirs, 2 * length + 4) : theirs;
      let key = `${theirs === until ? "" : "…"}`;
      for (let at = from; at < from + until; at++) key += String.fromCharCode(steps[at] & 0xffff);
      let as = known.get(key);
      if (!as) {
        if (going) {
          let best = 0, upTo = 0;
          common.with(steps, from, from + until, (done, both) => { const share = 2 * both / (length + done); if (share > best) { best = share; upTo = done; } });
          as = [best, upTo];
        } else as = [2 * common.with(steps, from, from + until) / (length + theirs), theirs];
        if (known.size < 200_000) known.set(key, as);
      }
      const [alike, upTo] = as;
      if (alike === 1) { same++; kin.push(index); }
      if (alike >= least) { found.push({ index, alike, upTo }); if (found.length >= 4 * MOST_ALIKE) trim(); }
    }
  });
  trim();
  return { own, running: going, cases: found, same, over, kin: same >= ENOUGH_KIN ? kin : found.map(({ index }) => index) };
}

export interface Ending { step: string; cases: number; }
export interface AlikeFacts {
  /** What they took, half of them less (seconds); of a running case what they still took from the same point on. */ median: number | null;
  /** Nine in ten took less than this. */ most: number | null;
  /** What the case itself has taken. */ own: number | null;
  /** So many of them took less than it. */ quicker: number; timed: number;
  /** How they ended, the most frequent first. */ ends: Ending[];
  /** What came next in them (a running case); "" where it was over. */ next: Ending[];
}

const counted = (words: readonly string[]): Ending[] => {
  const counts = new Map<string, number>();
  for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
  return [...counts].map(([step, cases]) => ({ step, cases })).sort((a, b) => b.cases - a.cases);
};

/** What became of the cases most like it. */
export function alikeFacts({ table: { offsets, steps, ends, names } }: LogCases, seconds: Float64Array, found: CasesAlike): AlikeFacts {
  const took: number[] = [], own = Number.isNaN(seconds[found.own]) ? null : seconds[found.own];
  for (const { index, upTo } of found.cases) {
    const first = offsets[index], last = offsets[index + 1] - 1, time = found.running ? (ends[last] - ends[first + upTo - 1]) / 1000 : seconds[index];
    if (Number.isFinite(time) && time >= 0) took.push(time);
  }
  took.sort((a, b) => a - b);
  const at = (share: number) => took.length ? took[Math.min(took.length - 1, Math.floor(share * took.length))] : null;
  return {
    median: at(0.5), most: took.length >= 10 ? at(0.9) : null, own, timed: took.length, quicker: own === null ? 0 : took.filter((time) => time < own).length,
    ends: counted(found.cases.map(({ index }) => names[steps[offsets[index + 1] - 1]] ?? "?")),
    next: found.running ? counted(found.cases.map(({ index, upTo }) => offsets[index] + upTo < offsets[index + 1] ? names[steps[offsets[index] + upTo]] ?? "?" : "")) : [],
  };
}

/** What sets another case apart from this one: the steps it lacks and those it has in addition, as far as they were compared. */
export function apartFrom(table: FlatCases, own: number, { index, upTo, alike }: AlikeCase): { without: string[]; also: string[] } {
  if (alike === 1) return { without: [], also: [] };
  const a = stepsOf(table, own).slice(0, LONGEST), b = stepsOf(table, index).slice(0, upTo), wide = b.length + 1, common = new Uint16Array((a.length + 1) * wide);
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) common[i * wide + j] = a[i] === b[j] ? common[(i + 1) * wide + j + 1] + 1 : Math.max(common[(i + 1) * wide + j], common[i * wide + j + 1]);
  const lacks: number[] = [], more: number[] = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { i++; j++; }
    else if (j >= b.length || i < a.length && common[(i + 1) * wide + j] >= common[i * wide + j + 1]) lacks.push(a[i++]);
    else more.push(b[j++]);
  }
  // Done at another place, a step is neither lacking nor new.
  const moved = new Map<number, number>();
  for (const step of lacks) moved.set(step, (moved.get(step) ?? 0) + 1);
  const also = more.filter((step) => { const left = moved.get(step) ?? 0; if (left) moved.set(step, left - 1); return !left; });
  const without = lacks.filter((step) => { const left = moved.get(step) ?? 0; if (left) moved.set(step, left - 1); return left > 0; });
  const once = (list: number[]) => [...new Set(list)].map((step) => table.names[step] ?? "?");
  return { without: once(without), also: once(also) };
}

/** "“Paid” 61, “Cancelled” 30 and 4 others". */
export function endingWords(endings: readonly Ending[], over = "", shown = 3): string {
  const words = endings.slice(0, shown).map(({ step, cases }) => `${step ? `“${step}”` : over} (${cases.toLocaleString("en-US")})`), rest = endings.slice(shown).reduce((sum, { cases }) => sum + cases, 0);
  if (rest) words.push(`something else (${rest.toLocaleString("en-US")})`);
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} or ${words[words.length - 1]}`;
}

/** The case to begin with: the one that is over and took longest, as somebody asks about that one first. */
export function firstToAsk({ table, running }: LogCases, seconds: Float64Array): number {
  let best = -1;
  for (let index = 0; index < table.ids.length; index++) if (running[index] !== RUNNING && !Number.isNaN(seconds[index]) && (best < 0 || seconds[index] > seconds[best])) best = index;
  return best < 0 && table.ids.length ? 0 : best;
}

/** The case that was typed, whatever its letters' size and the spaces around it; -1 for none. Else those whose id holds the text. */
export function askedCase(ids: readonly string[], typed: string, most = 8): { index: number; holding: string[] } {
  const wanted = typed.trim().toLowerCase(), holding: string[] = [];
  if (!wanted) return { index: -1, holding };
  let index = ids.indexOf(typed.trim());
  if (index >= 0) return { index, holding };
  for (let at = 0; at < ids.length; at++) {
    const id = ids[at].toLowerCase();
    if (id === wanted) { index = at; break; }
    if (holding.length < most && id.includes(wanted)) holding.push(ids[at]);
  }
  return index < 0 && holding.length === 1 ? { index: ids.indexOf(holding[0]), holding } : { index, holding };
}
