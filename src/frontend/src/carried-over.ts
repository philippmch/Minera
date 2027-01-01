// Round LM-C152: cases that are in an export only because they were still open when its time began. "All claims touched
// in the quarter" holds of March's claims those that were not closed by April: the slow ones. The page read them as what
// March was like and told "since the week of 30 Mar 36% of the cases go through “Documents requested”, 74% before" of a
// process in which nothing had changed.

import type { CaseSpans } from "./case-groups";
import type { FlatCases } from "./flat-cases";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { ascending } from "./sorted";
import { onlyOpen } from "./still-open";
import { shownKeptFrom } from "./watched-span";

export interface CarriedOver {
  /** The cases by their place in the log. */
  cases: Int32Array;
  /** When the export's time begins (ms): the first moment at which any of its cases ends. */
  at: number;
  /** Round LM-C153: how long the cases typically take (seconds), with them and without. */
  typical: readonly [number, number];
  /** Round LM-C357: more than half of the cases, in a list of those that ended in a time no longer than they take: the others are only the quick ones of theirs, and say as little. */
  mostly?: true;
  /** Round LM-C311: the step the log's cases were chosen by: it has those that came to it from `at` on. */
  by?: string;
}

/** Cases before and after that moment, at least, to tell by. */
const CARRIED = 8, AFTER = 60;
/** How unlikely it must be that none of them ended earlier: by chance the sum passes this in 1 of 8,000 logs. */
const UNLIKELY = 9;
/** Cases come as often before that moment as after it where none is missing. */
const MISSING = 0.7;
/**
 * Round QC: a quarter's closed cases that take a month lack as many of its last weeks, the ones not over yet, as of the weeks before it: they come as
 * often before as after, and "since the week of 29 Jan 16.5 days between “Goods shipped” and “Goods delivered”, 32 days before" was told of nothing.
 * Then it is this many times as unlikely that none ended earlier, and from the first day on as many end as ever: this part of what is
 * usual in the first TENTH of the time. Where a process only began with the log its first cases end one by one.
 */
const FAR_UNLIKELIER = 3, AT_ONCE = 0.7, TENTH = 0.1;
/**
 * Round LM-C325: this many times as many begun before as in the time after are a wave, of which none is missing: a class of 220 hands in its first essay in one
 * week, and "205 cases are older than the log's own time" offered to leave all the essays out.
 */
const WAVE = 1.6;
/**
 * Round LM-C357: building permits take eleven weeks, and a list of those closed in eleven weeks has 802 begun before and 59 since: six times as many, and no wave. "Since April
 * “Listed building: no” makes up 92% of all, 58% before" was told of it, as of January's only the slow ones are in it. A wave begins at once, and its cases are over one
 * by one; here the first TENTHS of the time before have less than this part of what is usual, and cases end at about the full rate from the first day on. Fewer may have begun since.
 */
const FEW_AT_FIRST = 0.5, TENTHS = 0.3, SOON_ENOUGH = 0.5, SINCE = 15;

/**
 * The cases carried over into the log from before its time, or null where the log has none. In any log a few cases start
 * before the first one ends; here so many do, and cases of the time after are over so much sooner, that others must have
 * ended before and been left out.
 */
export const carriedOverSlices = (spans: CaseSpans, table?: FlatCases): Slices<CarriedOver | null> => carriedOf(spans, [table, shownKeptFrom(), onlyOpen()], function* () { /* Round LM-C358: in a list of open cases all of those begun long ago are the slow ones, and "without them a case typically takes 9.2 days, not 10.9" offered to leave out what the list is for. */ if (onlyOpen()) return null; const known = keptFromBefore(spans, shownKeptFrom()); if (known) return known; const open = yield* findCarried(spans), chosen = table ? yield* findChosen(spans, table) : null; return chosen && chosen.cases.length > 2 * (open?.cases.length ?? 0) ? chosen : open; });
const carriedOf = sharedSlices<CarriedOver | null>();

/** Of the cases shown, one in a HUNDRED may be over before the time they were kept by: a time frame goes by every moment of a case. */
const HUNDRED = 0.01;
/** Round LM-C355: "cases ended in June" has of those begun in March only the ones that took three months: known, where the user kept them by that. */
function keptFromBefore({ first, last, seconds }: CaseSpans, from: number | null): CarriedOver | null {
  if (from === null) return null;
  const before: number[] = [];
  let over = 0;
  for (let index = 0; index < first.length; index++) { if (first[index] < from) before.push(index); if (last[index] < from) over++; }
  if (!before.length || over > HUNDRED * first.length) return null;
  const old = new Set(before);
  return { cases: Int32Array.from(before), at: from, typical: [medianOf(seconds, seconds.keys()), medianOf(seconds, [...seconds.keys()].filter((index) => !old.has(index)))] };
}
/** As the median case duration of the log. */
function medianOf(seconds: CaseSpans["seconds"], places: Iterable<number>): number {
  const taken = ascending(Array.from(places, (index) => seconds[index]).filter((value) => !Number.isNaN(value))), half = taken.length >> 1;
  return taken.length % 2 ? taken[half] : (taken[half - 1] + taken[half]) / 2;
}

/** A step many cases come to once each, and how many of those begun before its first time must have come to it, held against the others: a step that is new has few of them. */
const CHOSEN_BY = 0.4, AS_MANY = 0.5, MOST_STEPS = 60;
/**
 * Round LM-C311: lists chosen by the day of one of their steps: a hotel's bookings by the arrival (July 2016 to March 2017), a clinic's by the
 * appointment, invoices by the day they fell due. Of what was booked in spring 2015 they have only what was booked for a year later, and "since January
 * cases take 108 days less" was told of guests who did as they always had. A booking cancelled long before kept the log from being seen as such.
 */
function* findChosen(spans: CaseSpans, { names, offsets, steps, ends }: FlatCases): Slices<CarriedOver | null> {
  const size = spans.first.length;
  if (size < CARRIED + AFTER || names.length > MOST_STEPS) return null;
  const cases = new Int32Array(names.length), times = new Int32Array(names.length), lastly = new Int32Array(names.length), seen = new Int32Array(names.length).fill(-1);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    for (let at = offsets[index]; at < offsets[index + 1]; at++) { const step = steps[at]; times[step]++; if (seen[step] !== index) { seen[step] = index; cases[step]++; } }
    if (offsets[index + 1] > offsets[index]) lastly[steps[offsets[index]]]++;
  } });
  // Never the step all cases begin with.
  const asked = names.flatMap((_, step) => cases[step] >= size * CHOSEN_BY && times[step] <= cases[step] * 1.02 && lastly[step] < cases[step] * 0.5 ? [step] : []);
  for (const step of asked) {
    const first = new Float64Array(size).fill(NaN), when = new Float64Array(size).fill(NaN);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step && !Number.isNaN(ends[at])) { first[index] = spans.first[index]; when[index] = ends[at]; break; } });
    const found = yield* findCarried({ first, last: when, seconds: spans.seconds }, true);
    if (!found) continue;
    const old: number[] = [];
    let after = 0, came = 0;
    for (let index = 0; index < size; index++) if (spans.first[index] < found.at) old.push(index); else if (!Number.isNaN(spans.first[index])) { after++; if (!Number.isNaN(when[index])) came++; }
    if (after < AFTER || found.cases.length / old.length < AS_MANY * came / after) continue;
    return { ...found, cases: Int32Array.from(old), by: names[step] };
  }
  return null;
}

/** `surely`: asked of one step among others, so only where there is no doubt: the reviews of a log that begins on a Friday begin on Monday. */
function* findCarried({ first, last, seconds }: CaseSpans, surely = false): Slices<CarriedOver | null> {
  const size = first.length;
  if (size < CARRIED + SINCE) return null;
  let at = Infinity, latest = -Infinity;
  for (const time of last) if (time < at) at = time;
  for (const time of first) if (time > latest) latest = time;
  const before: number[] = [], after: number[] = [];
  let earliest = at;
  for (let index = 0; index < size; index++) if (first[index] < at) { before.push(index); if (first[index] < earliest) earliest = first[index]; } else if (first[index] >= at) after.push(last[index] - first[index]);
  const mostly = before.length > after.length;
  if (before.length < CARRIED || after.length < (mostly && !surely ? SINCE : AFTER) || !(latest > at)) return null;
  yield;
  const took = ascending(after);
  let sum = 0;
  for (const index of before) {
    let low = 0, high = took.length;
    while (low < high) { const middle = low + high >> 1; if (took[middle] < at - first[index]) low = middle + 1; else high = middle; }
    sum -= Math.log(1 - low / (took.length + 1));
  }
  const usual = after.length / (latest - at) * (at - earliest), far = sum > FAR_UNLIKELIER * UNLIKELY;
  if (sum <= UNLIKELY) return null;
  if (!(mostly && !surely && far && beginFewAtFirst() && endAtOnce(SOON_ENOUGH)) && (after.length < AFTER || before.length > WAVE * usual || surely && before.length >= MISSING * usual || (surely || before.length >= MISSING * usual) && !(far && endAtOnce()))) return null;
  const old = new Set(before);
  return { cases: Int32Array.from(before), at, typical: [medianOf(seconds, seconds.keys()), medianOf(seconds, [...seconds.keys()].filter((index) => !old.has(index)))], ...(mostly ? { mostly } : {}) };

  function beginFewAtFirst(): boolean {
    let few = 0;
    for (const index of before) if (first[index] < earliest + TENTHS * (at - earliest)) few++;
    return few <= FEW_AT_FIRST * TENTHS * before.length;
  }
  function endAtOnce(part = AT_ONCE): boolean {
    let end = -Infinity, all = 0, soon = 0;
    for (const time of last) if (time > end) end = time;
    for (const time of last) if (!Number.isNaN(time)) { all++; if (time <= at + TENTH * (end - at)) soon++; }
    return soon >= part * TENTH * all;
  }
}
