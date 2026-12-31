// Round RV: steps written in more detail than the process has.
//
// A ward's log has "Lab: Sodium", "Lab: Glucose" and 28 more, 16 "Medication: …", 8 "Imaging: …": 69 steps, of which 61 say
// which test and not what is done. No two of 12,000 stays took the same path, the map was a thicket, and "In short" told which
// of the thirty tests one diagnosis has more often, while the one ward whose patients wait 18 hours for their discharge stood
// nowhere. Read as "Lab", "Medication" … these are 12 steps, and that wait is among the first lines.
//
// What such steps have in common is how their names begin (or what stands in brackets, or what another column says of each),
// and that they come in no order of their own. "A_SUBMITTED", "A_ACCEPTED" or "Reminder 1", "Reminder 2" follow each other:
// these are the process itself, and nothing is offered for them here (phases.ts puts such steps together without losing them).
import { holdsWords } from "./column-doubles";
import { looksLikeDate } from "./csv-column-guess";
import { casesOfLogSlices, type FlatCases } from "./flat-cases";
import { cellAt } from "./lean-cases";
import { ONCE_WITHIN } from "./once-steps";
import { inChunks, sharedSlices, type Slices } from "./slices";
import type { LookalikeSteps } from "./step-names";
import type { Trace } from "./types";

export interface DetailGroup {
  /** What all of them are, and would be called. */
  name: string;
  /** The most frequent first. */
  steps: string[];
  events: number;
  /** Round RW: of these, how many come right after another one of the group (once-steps.ts): eight tests of one blood sample. */
  again?: number;
}
export interface DetailSteps {
  /** The column that says what they are; null where their names do. */
  column: string | null;
  /** The largest first. */
  groups: DetailGroup[];
  /** How many steps the log has. */
  steps: number;
}

/** A log of fewer steps can be read as it is; so many steps less, and so large a share of them, make a difference. */
const FEWEST_STEPS = 12, FEWER = 6, FEWER_SHARE = 0.3;
/** Steps that must be of one kind: where a sign parts the kind from the rest, and where only the first word is the same. */
const MARKED = 4, WORDED = 6;
/** Steps there must be beside a kind, itself among them: that all of them begin with "com.acme." says nothing. */
const LEFT = 3;
/** Cases looked at for the order, evenly over the log, and the different steps read of each. */
const LOOKED = 5_000, READ = 60;
/** How much order there may be between the steps of a kind, from 0 (either comes first as often) to 1 (always the same one): two in three times is 0.11, nine in ten 0.64. */
const ORDERED = 0.3, OWN_PLACE = 0.5;
/** Of a kind, the steps that may have a place of their own and are left as they are. */
const LEFT_OUT = 0.2;
/** Steps so close after one another came at the same moment: a panel of tests is written down one by one, always in the same order (seconds, and of the case's own time). */
const AT_ONCE = 60, AT_ONCE_SHARE = 0.01;
/** Times two of them were seen in one case, for steps taken together by their first word. */
const SEEN = 50;
/** What the order is reckoned from (pairs of cases with the same two steps) before it counts: below it luck gives a step of 120 a place of its own. */
const RECKONED = 200;
/** Cases that have at least two of a kind, of those with any; fewer, and they are ways a case can go ("Rejected: no papers"). */
const TOGETHER = 0.2, MANY_WAYS = 8;
/** Of the cases, those that end with one of them: how a case ends is no detail. */
const ENDING = 0.5;
/** More steps than this are free texts; from so many on only the pairs that are seen are counted, in fewer cases. */
const MOST_STEPS = 5_000, FEW_STEPS = 2_000;
/** Cases read for what a column says of a step, and how much of a step's events may say something else. */
const JUDGED = 1_500, OTHERWISE = 0.02;

/** What parts the kind of a step from the rest: "Lab: x", "Lab - x", "Lab/x", "Lab (x)", "Lab.x". */
const SIGN = /\s*[:|>\\/]\s*|\s+[-–—]\s+|\s*[([]\s*|\.(?=\p{L})/gu;
/** Words, for "Lab Sodium" and "LAB_SODIUM". */
const GAP = /[\s_]+/gu;
const BRACKETS = /^(.+?)\s*[([]([^()[\]]+)[)\]]$/u;

interface Kind { name: string; steps: number[]; marked: boolean; /** Kinds within this one end sooner. */ length: number }

/** The kinds the names tell of: what they begin with up to a sign or a word's end, and what stands in brackets at the end. */
function namedKinds(names: readonly string[]): Kind[] {
  const kinds = new Map<string, Kind>();
  const add = (name: string, step: number, marked: boolean, length: number) => {
    if ((name.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < (marked ? 1 : 3)) return;
    const key = `${marked ? "" : "\u0000"}${name.toLowerCase()}`, own = kinds.get(key);
    if (own) { if (own.steps.at(-1) !== step) own.steps.push(step); } else kinds.set(key, { name, steps: [step], marked, length });
  };
  names.forEach((full, step) => {
    const name = full.trim();
    for (const { index } of name.matchAll(SIGN)) if (index > 0) add(name.slice(0, index).trim(), step, true, index);
    for (const { index } of name.matchAll(GAP)) if (index > 0) add(name.slice(0, index).trim(), step, false, index);
    const inside = BRACKETS.exec(name)?.[2].trim();
    if (inside) add(inside, step, true, 0);
  });
  // "Lab" itself is one of "Lab: …".
  const placeOf = new Map(names.map((name, step) => [name.trim().toLowerCase(), step] as const));
  for (const kind of kinds.values()) {
    const own = placeOf.get(kind.name.toLowerCase());
    if (own !== undefined && !kind.steps.includes(own)) kind.steps.push(own);
  }
  // The longest name first: of "Lab" and "Lab: Blood", which the same steps have, the second says more.
  return [...kinds.values()].filter(({ steps, marked }) => steps.length >= (marked ? MARKED : WORDED) && names.length - steps.length + 1 >= LEFT)
    .sort((a, b) => Number(b.marked) - Number(a.marked) || b.length - a.length || b.steps.length - a.steps.length);
}

const NO_KIND = /^(?:org:|lifecycle|time:|concept:name|case:|start_timestamp|@@)/i;
/** The kinds a column tells of, one for each step wherever it is done ("Category"). */
function* columnKinds(traces: readonly Trace[], names: readonly string[], keys: readonly string[]): Slices<{ key: string; kinds: Kind[] }[]> {
  const every = Math.max(1, Math.floor(traces.length / JUDGED)), judged = Math.ceil(traces.length / every), asked = keys.filter((key) => !NO_KIND.test(key));
  const said = new Map(asked.map((key) => [key, new Map<number, Map<string, number>>()]));
  yield* inChunks(judged, (from, to) => { for (let one = from; one < to; one++) for (const event of traces[one * every].events) for (const [key, steps] of said) {
    const text = cellAt(event, key)?.trim();
    if (!text) continue;
    let texts = steps.get(event.activity);
    if (!texts) steps.set(event.activity, texts = new Map());
    // A step that has several is of no one kind, and neither does the column tell of any.
    texts.set(text, (texts.get(text) ?? 0) + 1);
    if (texts.size > 20) said.delete(key);
  } });
  return [...said].flatMap(([key, steps]) => {
    const kinds = new Map<string, Kind>();
    for (const [step, texts] of steps) {
      let all = 0, most = 0, name = "";
      for (const [text, times] of texts) { all += times; if (times > most) { most = times; name = text; } }
      if (most < (1 - OTHERWISE) * all) return [];
      const kind = kinds.get(name);
      if (kind) kind.steps.push(step); else kinds.set(name, { name, steps: [step], marked: true, length: 0 });
    }
    if (kinds.size < 2 || !holdsWords([...kinds.keys()]) || [...kinds.keys()].some(looksLikeDate)) return [];
    const large = [...kinds.values()].filter(({ steps: own }) => own.length >= MARKED && names.length - own.length + 1 >= LEFT);
    return large.length ? [{ key, kinds: large }] : [];
  });
}

/** How often a step came before another one, each at its first time in the case; `both` counts the same moment too. */
interface Order { before: (one: number, other: number) => number; both: (one: number, other: number) => number }
/** Numbers for pairs of steps: a table, or for thousands of steps those that are there. */
function pairCounts(size: number) {
  if (size <= FEW_STEPS) { const table = new Int32Array(size * size); return { add: (one: number, other: number) => { table[one * size + other]++; }, get: (one: number, other: number) => table[one * size + other] }; }
  const seen = new Map<number, number>();
  return { add: (one: number, other: number) => { const pair = one * size + other; seen.set(pair, (seen.get(pair) ?? 0) + 1); }, get: (one: number, other: number) => seen.get(one * size + other) ?? 0 };
}
function* orderOf({ names, offsets, steps, ends }: FlatCases): Slices<Order> {
  const size = names.length, few = size <= FEW_STEPS, before = pairCounts(size), both = pairCounts(size), cases = offsets.length - 1, read = few ? READ : READ / 2;
  const every = Math.max(1, Math.floor(cases / (few ? LOOKED : LOOKED / 4))), seen = new Int32Array(size).fill(-1), own = new Int32Array(READ), times = new Float64Array(READ);
  yield* inChunks(Math.ceil(cases / every), (from, to) => { for (let one = from; one < to; one++) {
    const index = one * every;
    let many = 0;
    const near = Math.min(AT_ONCE * 1000, AT_ONCE_SHARE * Math.abs(ends[offsets[index + 1] - 1] - ends[offsets[index]])) || 0;
    for (let at = offsets[index]; at < offsets[index + 1] && many < read; at++) {
      const step = steps[at];
      if (seen[step] === index) continue;
      seen[step] = index;
      for (let other = 0; other < many; other++) {
        both.add(Math.min(own[other], step), Math.max(own[other], step));
        if (!(Math.abs(ends[at] - times[other]) <= near)) before.add(own[other], step);
      }
      own[many] = step;
      times[many++] = ends[at];
    }
  } });
  return { before: before.get, both: both.get };
}

/**
 * The steps of a kind that come in no order, without the few that have a place of their own ("Lab: ordered"); none where the kind has an order.
 * How far the share in which one of two comes first is from a half is reckoned so that chance adds nothing: two steps seen twice, both times
 * the same way round, say little.
 */
function unordered({ before, both }: Order, { steps: all, marked }: Kind): number[] {
  const many = all.length, fewest = Math.max(marked ? MARKED : WORDED, (1 - LEFT_OUT) * many), off = new Float64Array(many), of = new Float64Array(many), out = new Uint8Array(many);
  const count = (one: number, other: number, by: 1 | -1) => {
    const first = before(all[one], all[other]), times = first + before(all[other], all[one]);
    off[one] += by * ((2 * first - times) ** 2 - times); of[one] += by * times * (times - 1);
  };
  for (let one = 0; one < many; one++) for (let other = 0; other < many; other++) if (other !== one) count(one, other, 1);
  for (let left = many; left >= fewest; left--) {
    let offs = 0, ofs = 0, most = -1, placed = -Infinity;
    for (let one = 0; one < many; one++) if (!out[one]) {
      offs += off[one]; ofs += of[one];
      const own = of[one] >= RECKONED ? off[one] / of[one] : 0;
      if (own > placed) { placed = own; most = one; }
    }
    if (placed <= OWN_PLACE && (ofs < RECKONED || offs <= ORDERED * ofs)) {
      const steps = all.filter((_, one) => !out[one]);
      // Only by their first word they are taken for one kind where cases show it.
      let together = 0;
      if (!marked) for (const step of steps) for (const other of steps) if (other < step) together += both(other, step);
      return marked || together >= SEEN ? steps : [];
    }
    out[most] = 1;
    for (let one = 0; one < many; one++) if (!out[one]) count(one, most, -1);
  }
  return [];
}

/** Whether cases have several of them, and go on after them. */
function areDetails({ offsets, steps }: FlatCases, own: readonly number[], size: number): boolean {
  const mine = new Uint8Array(size), cases = offsets.length - 1, every = Math.max(1, Math.floor(cases / LOOKED));
  for (const step of own) mine[step] = 1;
  let any = 0, several = 0, ending = 0, read = 0;
  for (let index = 0; index < cases; index += every) {
    let first = -1, more = false;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) if (mine[steps[at]]) { if (first < 0) first = steps[at]; else if (steps[at] !== first) { more = true; break; } }
    read++;
    if (first >= 0) any++;
    if (more) several++;
    if (offsets[index + 1] > offsets[index] && mine[steps[offsets[index + 1] - 1]]) ending++;
  }
  return any > 0 && (several >= TOGETHER * any || own.length >= MANY_WAYS) && ending <= ENDING * read;
}

/** Of kinds within one another those that are taken, each step in one at most. */
function* chosen(kinds: readonly Kind[], fits: (kind: Kind) => number[]): Slices<{ name: string; steps: number[] }[]> {
  let taken: { name: string; steps: number[] }[] = [];
  for (const kind of kinds) {
    const held = new Set(taken.flatMap(({ steps }) => steps)), within = taken.filter(({ steps }) => steps.some((step) => kind.steps.includes(step)));
    const left = kind.steps.filter((step) => !held.has(step));
    // "Lab: Blood" and "Lab: Urine" are kinds of their own, unless most of "Lab" is neither.
    if (within.length && left.length < Math.max(2, 0.2 * kind.steps.length)) continue;
    yield;
    const steps = fits(within.length && !kind.marked ? { ...kind, steps: left } : kind);
    if (!steps.length || steps.some((step) => held.has(step) && !within.some((one) => one.steps.every((own) => kind.steps.includes(own)) && one.steps.includes(step)))) continue;
    taken = [...taken.filter((one) => !one.steps.some((step) => steps.includes(step))), { name: kind.name, steps }];
  }
  return taken;
}

const detailOf = sharedSlices<DetailSteps | null>();
/** The steps of a log that are details of a few; null where there are none, or too few to matter. `keys`: its columns. */
export const detailStepSlices = (traces: readonly Trace[], names: readonly string[], keys: readonly string[]): Slices<DetailSteps | null> => detailOf(traces, [names.length], () => findDetail(traces, names, keys));

function* findDetail(traces: readonly Trace[], names: readonly string[], keys: readonly string[]): Slices<DetailSteps | null> {
  if (names.length < FEWEST_STEPS || names.length > MOST_STEPS) return null;
  const least = Math.max(FEWER, FEWER_SHARE * names.length), fewer = (groups: readonly { steps: readonly unknown[] }[]) => groups.reduce((sum, { steps }) => sum + steps.length - 1, 0);
  const named = namedKinds(names), byColumn = yield* columnKinds(traces, names, keys);
  if (!named.length && !byColumn.length) return null;
  const table = yield* casesOfLogSlices(traces, names), order = yield* orderOf(table);
  yield;
  const fits = (kind: Kind) => { const steps = unordered(order, kind); return steps.length && areDetails(table, steps, names.length) ? steps : []; };
  let best: { column: string | null; groups: { name: string; steps: number[] }[] } = { column: null, groups: yield* chosen(named, fits) };
  for (const { key, kinds } of byColumn) {
    yield;
    const groups = yield* chosen(kinds, fits);
    // What the names say themselves is understood without looking at a column.
    if (fewer(groups) > (best.column === null ? 1.25 : 1) * fewer(best.groups)) best = { column: key, groups };
  }
  if (fewer(best.groups) < least) return null;
  const events = new Float64Array(names.length);
  for (const step of table.steps) events[step]++;
  const again = againIn(table, best.groups, names.length);
  return {
    column: best.column, steps: names.length,
    groups: best.groups.map(({ name, steps }, at) => ({ name, again: again[at], steps: [...steps].sort((a, b) => events[b] - events[a] || a - b).map((step) => names[step]), events: steps.reduce((sum, step) => sum + events[step], 0) }))
      .sort((a, b) => b.steps.length - a.steps.length || b.events - a.events),
  };
}

/** Round RW: of each group's steps, how many follow another one of it within ONCE_WITHIN. */
function againIn({ offsets, steps, ends }: FlatCases, groups: readonly { steps: readonly number[] }[], size: number): number[] {
  const groupOf = new Int32Array(size).fill(-1), again = groups.map(() => 0);
  groups.forEach(({ steps: own }, group) => { for (const step of own) groupOf[step] = group; });
  for (let index = 0; index + 1 < offsets.length; index++) for (let at = offsets[index] + 1; at < offsets[index + 1]; at++) {
    const group = groupOf[steps[at]];
    if (group >= 0 && groupOf[steps[at - 1]] === group && ends[at] - ends[at - 1] <= ONCE_WITHIN * 1000) again[group]++;
  }
  return again;
}

/** How many steps the log has once these groups are one step each; a group may be called as a step that is there. */
export const stepsBecome = (steps: number, groups: readonly DetailGroup[]): number => steps - groups.reduce((sum, { steps: own }) => sum + own.length - 1, 0);

/** What a step of a group says beside the group's name: "Sodium" of "Lab: Sodium" or "Sodium (Lab)"; the whole name where it says something else. */
export function detailIn(step: string, group: string): string {
  const name = step.trim(), inside = BRACKETS.exec(name), same = (text: string) => text.trim().toLowerCase() === group.trim().toLowerCase();
  if (inside && same(inside[2])) return inside[1];
  if (inside && same(inside[1])) return inside[2].trim();
  const rest = name.slice(group.length);
  return same(name.slice(0, group.length)) && /^[\s_:|>\\/.–—-]/u.test(rest) ? rest.replace(/^[\s_:|>\\/.–—-]+/u, "") || name : name;
}

/** What all of them begin with; with `atEnd` what all of them end with. */
function shared(names: readonly string[], atEnd: boolean): string {
  let most = names[0] ?? "";
  for (const name of names) while (!(atEnd ? name.endsWith(most) : name.startsWith(most))) most = atEnd ? most.slice(1) : most.slice(0, -1);
  return most;
}

/**
 * The next export has a test the last one had not: "Lab: Zinc" stands alone beside "Lab", which the others were read as.
 * `madeOf`: the steps a step was made of.
 */
export function laterDetails(names: readonly string[], madeOf: (name: string) => readonly string[]): DetailGroup[] {
  return names.flatMap((name) => {
    const own = madeOf(name).filter((step) => step !== name);
    if (own.length < MARKED) return [];
    const alike = [false, true].map((atEnd) => ({ atEnd, text: shared(own, atEnd) })).find(({ text }) => text.length > name.length && text.toLowerCase().includes(name.toLowerCase()) && /[^\p{L}\p{N}\s]/u.test(text.toLowerCase().replace(name.toLowerCase(), "")));
    const steps = alike ? names.filter((other) => other !== name && other.length > alike.text.length && (alike.atEnd ? other.endsWith(alike.text) : other.startsWith(alike.text))) : [];
    return steps.length ? [{ name, steps, events: 0 }] : [];
  });
}

/** As mergeSteps takes them. */
export const asMerges = (groups: readonly DetailGroup[]): LookalikeSteps[] =>
  groups.map(({ name, steps, events }) => ({ names: steps, target: name, others: events }));
