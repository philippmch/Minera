// Round TF: who does nothing any more, and whose cases lie until somebody else goes on with them.
//
// A rep leaves on 28 August, and the quotes in those hands lie for three weeks until a colleague gets them. standstills.ts looks for somebody who comes back, and what was said
// instead is that since August the cases of that colleague take 6.6 days longer: the one who cleared it all up. Whose a case is the log does not say, but it shows: the steps after
// somebody's first one that the same person nearly always does as well. The first of these after the last day is looked at, when somebody did it, and how long the case had waited.
// Whoever hands everything over in time leaves no such trace, and is not told of.
//
// Round TG: a team whose office is closed, or a provider that is given up, leaves as one: of the twelve agents of "Lisbon" two were told of, with 22 and 21 cases, and the 231 of the team nowhere. So the
// columns that say with whom or what a step was done are asked the same as the names.
//
// Round TH: two clerks left on the same day, and their 34 and 32 cases were two of the first page's lines; of three in a team of twelve nobody was told, as of a fifth of all it was taken for work organised anew.
// Who leaves within a day of each other, each with cases that lie, is told together.
//
// A step or two may still be written down for them weeks later, and that is no coming back (`strays`). The leads of partners are still created in that rep's name afterwards, as nobody told the system: whoever only begins cases any more does not go on with them either.
import type { SpanMeasure } from "./attribute-breakdown";
import { clockOffset, type LogClock } from "./log-clock";
import type { FlatCases } from "./flat-cases";
import { inChunks, type Slices } from "./slices";
import { inOrder } from "./sorted";
import type { Standstill } from "./standstills";
import { middleOf } from "./timing-overview";

const DAY = 86_400_000;
/** People, steps, and days by people looked at, at most. */
const MOST_PEOPLE = 300, MOST_STEPS = 200, MOST_DAYS = 2_000_000;
/** The steps somebody must have done, on so many days, and the cases that must lie. */
const FEWEST = 60, ON_DAYS = 15, LIE = 10;
/** The days without them (of those they work on): so many, on which so many steps were due, and so many times their longest pause before. */
const DAYS = 4, DUE = 24, LONGER = 2;
/** A weekday with this share of somebody's busiest one is a day they work on; what the others must have kept of their pace. */
const WORKS_ON = 0.15, GOES_ON = 0.5;
/** Days with no more than this part of their pace are strays, if all of them together come to no more than this part of what was due. */
const STRAY_DAY = 0.1, STRAYS = 0.02;
/** Where so many of all, and three at least, leave within so many days, the work was organised anew and nobody in particular left. */
const MANY = 0.2, WITHIN = 7;
/** Round TH: days between the last ones of those who leave together, the cases of each that must lie, and the part of all they may be. */
const SAME_DAY = 1, LIE_TOO = 3, MOST_OF_ALL = 0.5;
/** A step is theirs where they did this part of it in the cases they had been at, and it came so often. */
const THEIRS = 0.8, SO_OFTEN = 10;
/** How many times as long as usual the cases must lie, from the last day on too; and the part of the others' that may have lain as long then. */
const FAR = 2, OTHERS_LIE = 0.4;
/** The part of the cases that somebody went on with at once, and no end of it; what one person must have gone on with to be named, and what makes another one of several; and the part two must have shared to be named both. */
const AT_ONCE = 0.05, ONE = 0.6, TWO = 0.95, ONE_OF = 0.05;

/** "Nina Hahn and Omar Aziz", "4107, 4111 and 4112", "4101, 4102 and 10 others". */
const together = (people: readonly string[]): string => people.length < 2 ? people[0] : people.length > 3 ? `${people.slice(0, 2).join(", ")} and ${people.length - 2} others` : `${people.slice(0, -1).join(", ")} and ${people.at(-1)}`;

/** Those who left, as standstills: the time from their last step to when others went on with their cases. */
export function* whoLeftSlices({ offsets, steps, ends, starts, people, names }: FlatCases, clock: LogClock, measure: SpanMeasure, /** What `people` are, where it is no one's name: "Team". */ label?: string): Slices<(Standstill & { weight: number })[]> {
  const size = offsets.length - 1, width = names.length, count = people?.names.length ?? 0;
  if (!people || count < 2 || count > MOST_PEOPLE || width > MOST_STEPS) return [];
  const who = people.of, moment = (at: number) => starts && starts[at] <= ends[at] ? starts[at] : ends[at], dayOf = (time: number) => Math.floor((time + clockOffset(clock, time) * 60_000) / DAY);
  const often = new Int32Array(count), latest = new Float64Array(count).fill(-Infinity);
  let first = Infinity, final = -Infinity;
  // What begins a case is no going on with it.
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
    const time = moment(at), person = who[at];
    if (Number.isNaN(time)) continue;
    if (time < first) first = time;
    if (time > final) final = time;
    if (person >= 0 && at > offsets[index]) { often[person]++; if (time > latest[person]) latest[person] = time; }
  } });
  if (!(first < final)) return [];
  const begin = dayOf(first), days = dayOf(final) - begin + 1, maybe = Array.from(often.keys()).filter((person) => often[person] >= FEWEST);
  if (!maybe.length || days * (maybe.length + 1) > MOST_DAYS) return [];
  const place = new Int32Array(count).fill(-1), done = new Int32Array(days * maybe.length), every = new Int32Array(days);
  maybe.forEach((person, at) => { place[person] = at; });
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
    const time = moment(at);
    if (Number.isNaN(time)) continue;
    const day = dayOf(time) - begin, own = who[at] < 0 || at === offsets[index] ? -1 : place[who[at]];
    every[day]++;
    if (own >= 0) done[own * days + day]++;
  } });
  const until = new Int32Array(count).fill(-1);
  maybe.forEach((person, at) => { until[person] = lastDay(done.subarray(at * days, (at + 1) * days)); });
  const strays = new Uint8Array(count), gone = maybe.filter((person) => until[person] >= 0);
  if (!gone.length) return [];
  for (const person of gone) { if (dayOf(latest[person]) - begin > until[person]) { strays[person] = 1; latest[person] = -Infinity; } }
  if (strays.includes(1)) yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index] + 1; at < offsets[index + 1]; at++) {
    const person = who[at], time = moment(at);
    if (person >= 0 && strays[person] && time > latest[person] && dayOf(time) - begin <= until[person]) latest[person] = time;
  } });
  const active = often.reduce((sum, times) => sum + Number(times >= FEWEST), 0);
  const beside = (person: number) => gone.filter((other) => Math.abs(latest[other] - latest[person]) <= WITHIN * DAY).length, many = new Set(gone.filter((person) => beside(person) >= Math.max(3, MANY * active)));
  // Round TH: of many who leave at once nobody is told of alone, but they may be told of together.
  const left = gone.filter((person) => !many.has(person) || label === undefined && beside(person) <= MOST_OF_ALL * active);
  if (!left.length) return [];
  place.fill(-1);
  left.forEach((person, at) => { place[person] = at; });

  // Of the steps that come after their first one in a case: how often they did each themselves, and how long it had waited then.
  const own = left.map(() => new Int32Array(width)), all = left.map(() => new Int32Array(width)), waits = left.map(() => names.map((): number[] => [])), on = left.map(() => new Int32Array(width)), goes = left.map(() => new Int32Array(width));
  const been = new Int32Array(left.length).fill(-1);
  /** Calls `visit` with each step of a case that comes after the first one somebody who left did in it. */
  const after = (index: number, visit: (one: number, at: number, since: number, time: number) => void) => {
    let any = false;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const time = moment(at), since = at > offsets[index] ? ends[at - 1] : NaN;
      if (any && time >= since) for (let one = 0; one < left.length; one++) if (been[one] === index) visit(one, at, since, time);
      const one = who[at] < 0 ? -1 : place[who[at]];
      if (one >= 0) { been[one] = index; any = true; }
    }
  };
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) after(index, (one, at, since, time) => {
    if (time > latest[left[one]]) return;
    const step = steps[at], theirs = who[at] === left[one];
    all[one][step]++; on[one][steps[at - 1]]++;
    if (theirs) { own[one][step]++; goes[one][steps[at - 1]]++; waits[one][step].push(measure(since, time)); }
  }); });
  const theirs = left.map((_, one) => names.map((_, step) => all[one][step] >= SO_OFTEN && own[one][step] >= THEIRS * all[one][step])), usual = waits.map((lists) => lists.map((list) => list.length ? middleOf(inOrder(Float64Array.from(list))) : NaN));

  // The first such step after their last day, or that it has not come yet.
  const next = left.map((): { index: number; at: number; since: number; until: number }[] => []), lie = left.map((): { index: number; at: number; since: number; until: number }[] => []), seen = new Int32Array(left.length).fill(-1);
  been.fill(-1);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    after(index, (one, at, since, time) => { if (time > latest[left[one]] && seen[one] !== index && theirs[one][steps[at]]) { seen[one] = index; if (who[at] !== left[one]) next[one].push({ index, at, since, until: time }); } });
    const at = offsets[index + 1] - 1;
    for (let one = 0; one < left.length; one++) if (been[one] === index && seen[one] !== index && goes[one][steps[at]] >= GOES_ON * on[one][steps[at]] && on[one][steps[at]] >= SO_OFTEN && own[one].some((times, step) => times && theirs[one][step])) lie[one].push({ index, at, since: ends[at], until: final });
  } });
  const found: (Standstill & { weight: number })[] = [];
  const inOne = new Set<number>();
  // Round TH: who does nothing any more from the same day on, and whose cases lie, is one line.
  if (label === undefined) for (const one of left.keys()) {
    if (inOne.has(one)) continue;
    const same = Array.from(left.keys()).filter((other) => !inOne.has(other) && until[left[other]] >= until[left[one]] && until[left[other]] <= until[left[one]] + SAME_DAY);
    if (same.length < 2) continue;
    yield;
    const own = same.filter((other) => liesToo(other)), item = own.length > 1 ? told(own) : null;
    if (item) { found.push(item); for (const other of own) inOne.add(other); }
  }
  for (const [one, person] of left.entries()) { if (inOne.has(one) || many.has(person)) continue; yield; const item = told([one]); if (item) found.push(item); }
  return found;

  /** The day after which they did nothing any more, or hardly anything, for long enough; -1 where there is none. */
  function lastDay(mine: Int32Array): number {
    const week = new Float64Array(7);
    let from = 0, to = days - 1, sum = 0, on = 0, struck = 0;
    while (!mine[from]) from++;
    while (!mine[to]) to--;
    for (let day = from; day <= to; day++) { week[weekdayOf(day)] += mine[day]; sum += mine[day]; if (mine[day]) on++; }
    const busiest = Math.max(...week), works = (day: number) => week[weekdayOf(day)] >= WORKS_ON * busiest && every[day] > 0;
    const some = mine.subarray(from, to + 1).filter(Boolean).sort(), pace = some[Math.floor(some.length / 2)];
    let end = to, strayed = 0, due = 0;
    while (end > from && mine[end] <= STRAY_DAY * pace) strayed += mine[end--];
    // A last day cut short is their last day all the same.
    for (let day = end + 1; day <= to && (mine[day] || !works(day)); day++) if (mine[day]) { strayed -= mine.subarray(end + 1, day + 1).reduce((sum, times) => sum + times, 0); end = day; }
    for (let day = end + 1; day < days; day++) if (works(day)) due += pace;
    if (end < to && strayed <= STRAYS * due) { struck = strayed; to = end; }
    let quiet = 0, open = 0, rested = 0, longest = 0, before = 0, since = 0;
    for (let day = from; day < days; day++) {
      if (day > to) { if (works(day)) { quiet++; since += every[day] - mine[day]; } continue; }
      if (works(day)) { open++; before += every[day] - mine[day]; }
      if (mine[day]) rested = 0; else if (works(day)) longest = Math.max(longest, ++rested);
    }
    sum -= struck;
    return on >= ON_DAYS && quiet >= DAYS && quiet >= LONGER * Math.max(1, longest) && sum / Math.max(1, open) * quiet >= DUE && since / quiet >= GOES_ON * before / Math.max(1, open) ? to : -1;
  }

  /** Round TH: whether some cases of one of several lie longer than usual: who handed everything over is not named beside those who did not. */
  function liesToo(one: number): boolean {
    const long = next[one].filter(({ at, since, until }) => measure(Math.max(since, latest[left[one]]), until) >= FAR * usual[one][steps[at]]).length + lie[one].filter(({ at, since }) => measure(Math.max(since, latest[left[one]]), final) >= FAR * typical(one, at)).length;
    return long >= LIE_TOO;
  }

  function told(ones: readonly number[]): (Standstill & { weight: number }) | null {
    const those = ones.map((one) => left[one]), last = Math.max(...those.map((person) => latest[person])), met = new Set<number>();
    /** Of a case several of them had been at only once. */
    const ofAll = (lists: typeof next) => ones.flatMap((one) => lists[one].map((item) => ({ ...item, one }))).filter(({ index, at }) => !met.has(index) && !(ones.length > 1 && lists === next && those.includes(who[at])) && met.add(index));
    const went = ofAll(next).sort((a, b) => a.until - b.until), then = went.length >= LIE ? went[Math.floor(AT_ONCE * went.length)].until : final;
    // What came to it only once others had taken over waited as it always does.
    const held = went.filter(({ since }) => since < then), waiting = ofAll(lie).filter(({ one, since, at }) => since < then && measure(since, final) >= FAR * typical(one, at)), still = held.length < LIE;
    const counted = still ? waiting : held;
    // Round TH: whose work others took over on the next working day left no cases lying: of three who left on a Friday "111 cases waited until Ravi and Liv went on with them, most from 31 Aug on, typically 3 days instead of 1.3 days" was the weekend.
    if (counted.length < LIE || !worksBetween(those, dayOf(last) - begin, dayOf(then) - begin)) return null;
    const middle = (values: readonly number[]) => middleOf(inOrder(Float64Array.from(values)));
    const times = counted.map(({ since, until }) => measure(since, until)), waited = middle(times), usually = middle(counted.map(({ one, at }) => still ? typical(one, at) : usual[one][steps[at]])), rest = middle(counted.map(({ since, until }) => measure(Math.max(since, last), until)));
    if (!(waited >= FAR * usually && rest >= FAR * usually && waited - usually >= measure(first, first + 7 * DAY) / 7)) return null;
    if (othersLie(names.map((_, step) => ones.some((one) => theirs[one][step])), those, last, then, Math.max(FAR * usually, waited / 2))) return null;
    const many = new Int32Array(width), doers = new Map<number, number>();
    for (const { at } of counted) { many[steps[at]]++; if (!still && who[at] >= 0) doers.set(who[at], (doers.get(who[at]) ?? 0) + 1); }
    const begun = new Int32Array(width);
    for (let index = 0; index < size; index++) { const at = offsets[index]; if (at < offsets[index + 1] && those.includes(who[at]) && moment(at) > last) begun[steps[at]]++; }
    const begins = Math.max(...begun);
    const [most, second] = [...doers].sort(([, a], [, b]) => b - a), others = [...doers.values()].filter((times) => times >= ONE_OF * counted.length).length, spelled = people!.spelled ?? people!.names;
    return {
      step: many.indexOf(Math.max(...many)), last, next: then, ...(still ? { still: true as const } : {}), waited, usual: usually, ids: Int32Array.from(counted, ({ index }) => index), waits: Float64Array.from(times), weight: counted.length * (waited - usually),
      whose: { ...(label === undefined ? {} : { label }), value: together(those.map((person) => spelled[person])), away: true, left: { ...(ones.length > 1 ? { people: ones.length } : {}), ...(most && most[1] >= ONE * counted.length ? { by: spelled[most[0]] } : second && most[1] + second[1] >= TWO * counted.length ? { by: spelled[most[0]], and: spelled[second[0]] } : {}), others, ...(those.some((person) => strays[person]) ? { hardly: true as const } : {}), ...(begins ? { begins: begun.indexOf(begins) } : {}), waiting: still ? 0 : waiting.length } },
    };

  }

  function weekdayOf(day: number): number { return ((day + begin + 3) % 7 + 7) % 7; }

  /** Whether one of them would have worked on some day between two days. */
  function worksBetween(those: readonly number[], from: number, to: number): boolean {
    const week = new Float64Array(7);
    for (const person of those) for (let day = 0; day < days; day++) week[weekdayOf(day)] += done[place[person] * days + day];
    for (let day = from + 1; day < to; day++) if (week[weekdayOf(day)] >= WORKS_ON * Math.max(...week)) return true;
    return false;
  }

  /** How long it takes one of them to go on from a step. */
  function typical(one: number, at: number): number { const from = steps[at]; let best = NaN, times = 0; for (let step = 0; step < width; step++) if (theirs[one][step] && from !== step && own[one][step] > times) { times = own[one][step]; best = usual[one][step]; } return best; }

  /** Whether the others' cases lay as long at the same steps then: it is the step that lags. */
  function othersLie(asked: readonly boolean[], those: readonly number[], last: number, then: number, long: number): boolean {
    let all = 0, as = 0;
    for (let index = 0; index < size; index++) {
      let mine = false;
      for (let at = offsets[index]; at < offsets[index + 1]; at++) {
        if (those.includes(who[at])) mine = true;
        if (mine || at === offsets[index] || !asked[steps[at]]) continue;
        const since = ends[at - 1], until = moment(at);
        if (!(since >= last && since < then && until >= since)) continue;
        all++;
        if (measure(since, until) >= long) as++;
      }
    }
    return as > OTHERS_LIE * all;
  }
}
