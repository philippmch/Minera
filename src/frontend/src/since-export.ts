// Round LM-C152: what became of the cases since the export before. A list that is exported every month holds the cases
// of the last one again, some steps further on. Compare put the two side by side as if they were two lots of cases, "116
// cases have their ids in both logs, and count in each", and whoever wanted to know which of last month's open cases are
// done by now, and which have not moved, had to look them up one by one.

import type { FlatCases, JoinedLogs, KeptLog } from "./flat-cases";
import type { SheetTable } from "./sheet-export";
import { ageAbout, ageBands, agesFrom, bandOf, dueBands, firstFrom, openAgeSlices, openEnded, type AgeBand, type AgeFrom, type DueAges } from "./open-ages";
import type { LogClock } from "./log-clock";
import { inChunks, type Slices } from "./slices";
import { changeText, leftBehindSlices, STANDING_PART, standingLines, type LeftBehind, type OpenThen, type StandingAt } from "./since-standing";
import { oldChoices, oldSheet, oldSince, type OldSince } from "./since-old";
import { dueSince, dueSinceSheets, type DueSince } from "./since-due";
import { endsNamed, flowSheets, type Became, type Came } from "./since-flow";
import type { ChosenAmount } from "./case-amounts";
import { ascending } from "./sorted";
import { NO_VALUE, type CaseColumn } from "./case-columns";
import { isStageOfDeal } from "./csv-deals";
import { namesHowItStands } from "./stated-open";
import { onlyOpen, openOfKept } from "./still-open";
import type { Measure } from "./timing-overview";

/** What a case of either export did since the earlier one ends. */
export type SinceKind =
  /** It started after the earlier export ends: over by now, or not yet. */
  | "newOver" | "newOpen"
  /** It is in the later export only, though it started before the earlier one ends. */
  | "missed"
  /** It was open in the earlier export: over by now; further on, but open; without a step since. */
  | "finished" | "moved" | "still"
  /** Round LM-C359: of exports that say only how a case stands now, one that stands as it did, though it was changed since. */
  | "touched"
  /** It was over, and went on after all. */
  | "again"
  /** It was open, and the later export does not hold it. */
  | "gone"
  /** Round LM-C358: it was open, and the later export, which holds open cases alone, does not hold it: it is over. */
  | "closed"
  /** It was over and is as it was. */
  | "asBefore";

export interface SinceExport {
  /** Which of the two joined logs is the earlier, and when it ends (ms). */
  earlier: 0 | 1;
  at: number;
  /** The cases of each kind by their place in the joined table: in the later log's part, those "gone" in the earlier one's. */
  cases: ReadonlyMap<SinceKind, readonly number[]>;
  /** The cases open in the earlier export. */
  wereOpen: number;
  /** How long those that finished since took from the earlier export's end, typically (seconds); null for none. */
  finishedAfter: number | null;
  /** The steps those without a step since stand at, most cases first. */
  stillAt: readonly { step: number; cases: number }[];
  /** Round LM-C358: and those closed since stood at then. */
  closedAt: readonly { step: number; cases: number }[];
  /** Cases in both whose steps up to the earlier export's end are told differently by the two: something was entered or changed later. */
  changed: readonly number[];
  /** Round LM-C358: the later export holds the open cases alone, so that those missing from it are over. */
  listed: boolean;
  /** Round LM-C359: they say how each case stands now, not by which steps it came there. */
  latest: boolean;
  /** Round LM-C364: the steps those over since ended with, where they are told apart by them, and how many did. */
  overAt: readonly { step: number; cases: number }[];
  /** And the earlier one, too. */
  bothListed: boolean;
  /** Round LM-C364: the names of the steps the cases stand at: those of the table, and behind them the values of the column that says how the open ones stand ("Deal Stage"), where their steps do not. */
  names: readonly string[]; stands?: { /** The column's name. */ label: string; /** Its name and level in the table. */ id: string };
  /** They have no time for where they stand: such a case was not "changed since" only because its steps are as they were. */
  dated: boolean;
  /** Where the open cases stand in both, the most now first; from where to where those that went on have come, most first; and whose have not. */
  standing: readonly StandingAt[];
  moves: readonly { from: number; to: number; cases: number }[];
  behind: readonly LeftBehind[];
  /** Round LM-C359: how old the open cases were when the earlier export ends, and are when the later one does; null where they are all of one age. */
  ages: SinceAges | null;
  /** Round LM-C364: each case open then, and what it came to; and those that came in since, or are open again. */
  became: readonly Became[]; came: readonly Came[];
}

/** The open cases of both by their age, in the same ranges. */
export interface SinceAges { /** Round LM-C360: from where: the day they are due by, where the open cases have one. */ from: AgeFrom; /** Those past that day when the earlier export ends, how many of them are open no more, and how many have passed it since. */ passed: { label: string; then: number; closed: number; came: number } | null; bands: readonly AgeBand[]; then: readonly number[]; now: readonly number[]; /** Round LM-C361: and which cases are past that day, or old. */ old: OldSince | null; /** Round LM-C363: and what became of those that were due. */ due?: DueSince | null; }
/** Open cases in both together for their ages to be told. */
const FEWEST_AGED = 10;
/** The part of the open cases that stand at one step for their steps to say nothing of where they are, and that have a value in the column that does. */
const ONE_STEP = 0.95;

/** An export goes on from another where this many of the earlier one's cases are in it again. */
const AGAIN = 0.02;
/** Times this far apart (ms) are one: a workbook keeps the seconds one of the two files left out. */
const SAME_TIME = 60_000;

/** Round LM-C359: of the cases that went on, the part whose last step the later export no longer has for it to say only how they stand, and how many must have gone on. Round LM-C358: cases of a list of open ones that must be missing from the later export for it to be another such list, and the part of its cases that may stand at a step that list does not know. */
const LATEST = 0.9, FEWEST_ON = 2, MISSING = 5, MISSING_PART = 0.03, AT_AN_END = 0.02;

/**
 * The later export of the two, or null where neither goes on from the other: no cases in common, or both end at the same time.
 * `listed`: whether either file holds its open cases alone (open-list.ts). The times of the other do not always say so, but beside such a list it shows: none of its cases
 * stands at a step the list does not know, such as the one they are over with, and of an earlier list some are missing.
 */
export function* sinceExportSlices({ table, sides }: Pick<JoinedLogs, "table" | "sides">, running: Uint8Array, measure: Measure, listed: readonly [boolean, boolean] = [false, false], /** The first log's, for the days they are due by. */ clock?: LogClock): Slices<SinceExport | null> {
  const { offsets, steps, ends, ids } = table, size = ids.length, firstSize = sides.indexOf(2);
  if (firstSize <= 0) return null;
  const end = [-Infinity, -Infinity], first = new Float64Array(size).fill(NaN), last = new Float64Array(size).fill(NaN), lastStep = new Int32Array(size).fill(-1);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
    const time = ends[at];
    if (Number.isNaN(time)) continue;
    if (!(first[index] <= time)) first[index] = time;
    if (!(last[index] > time)) { last[index] = time; lastStep[index] = steps[at]; }
    if (time > end[sides[index] - 1]) end[sides[index] - 1] = time;
  } });
  if (!Number.isFinite(end[0]) || !Number.isFinite(end[1]) || Math.abs(end[0] - end[1]) <= SAME_TIME) return null;
  const earlier = end[0] < end[1] ? 0 : 1, at = end[earlier];
  const [earlyFrom, earlyTo, lateFrom, lateTo] = earlier === 0 ? [0, firstSize, firstSize, size] : [firstSize, size, 0, firstSize];
  const before = new Map<string, number>();
  /** The steps the later export has. */
  let laterSteps: Set<number> | undefined;
  for (let index = earlyFrom; index < earlyTo; index++) before.set(ids[index], index);
  const openOnly = listed[1 - earlier] || listed[earlier] && (yield* alsoListed(true)), allOpenThen = openOnly && (listed[earlier] || (yield* alsoListed(false)));
  const isOpen = (index: number) => openOnly && (index >= lateFrom && index < lateTo || allOpenThen) || running[index] !== 0;
  // Round LM-C364: open deals that all stand at "Create Date" are told apart by their "Deal Stage".
  const stands = standsBy(), names = stands ? [...table.names, ...stands.column.values] : table.names;
  if (stands) for (let index = 0; index < size; index++) if (isOpen(index)) lastStep[index] = stands.column.of[index] === NO_VALUE ? lastStep[index] : table.names.length + stands.column.of[index];
  yield;
  // Round LM-C359: a list of tickets with their state and when that last changed has the state of last week no more.
  let on = 0, lost = 0;
  yield* inChunks(lateTo - lateFrom, (from, to) => { for (let index = lateFrom + from; index < lateFrom + to; index++) {
    const was = before.get(ids[index]);
    if (was === undefined || !(last[index] > at + SAME_TIME) || !(last[was] > first[index] + SAME_TIME)) continue;
    on++;
    let kept = false;
    for (let place = offsets[index]; place < offsets[index + 1] && !kept; place++) kept = steps[place] === lastStep[was] && Math.abs(ends[place] - last[was]) <= SAME_TIME;
    if (!kept) lost++;
  } });
  // Round LM-C364: so has a list of deals with their stage and the day each came in: the one row of a case has another step at the same time.
  let restated = 0;
  for (let index = lateFrom; index < lateTo; index++) {
    const was = before.get(ids[index]);
    if (was === undefined || lastStep[was] < 0) continue;
    if ((stands ? isOpen(index) && isOpen(was) : offsets[index + 1] - offsets[index] === 1 && offsets[was + 1] - offsets[was] === 1) && lastStep[index] !== lastStep[was] && Math.abs(last[index] - last[was]) <= SAME_TIME) restated++;
  }
  yield;
  const dated = restated >= FEWEST_ON && (on === 0 || stands !== null), latest = dated || on >= FEWEST_ON && lost >= LATEST * on, goneOn = (was: number, index: number) => latest ? lastStep[index] !== lastStep[was] : last[index] > last[was] + SAME_TIME;
  const openThen: OpenThen[] = [], standing = new Map<number, StandingAt>(), moves = new Map<string, { from: number; to: number; cases: number }>();
  const standsAt = (step: number) => { let own = standing.get(step); if (!own) standing.set(step, own = { step, then: 0, now: 0, came: 0, left: 0 }); return own; };
  const aged: [then: number[], now: number[]] = [[], []], /** Round LM-C363: what a case open then came to. */ fates = new Map<number, Became>(), came: Came[] = [];
  const cases = new Map<SinceKind, number[]>(), changed: number[] = [], after: number[] = [], still = new Map<number, number>(), ended = new Map<number, number>(), over = new Map<number, number>(), found = new Set<string>();
  const put = (kind: SinceKind, index: number) => { const own = cases.get(kind); if (own) own.push(index); else cases.set(kind, [index]); };
  yield* inChunks(lateTo - lateFrom, (from, to) => { for (let index = lateFrom + from; index < lateFrom + to; index++) {
    const open = openOnly || running[index] !== 0, was = before.get(ids[index]), step = lastStep[index];
    if (open && step >= 0) aged[1].push(index);
    if (open && step >= 0) { const at = standsAt(step); at.now++; if (was === undefined || lastStep[was] !== step || goneOn(was, index)) at.came++; }
    if (was === undefined) { put(first[index] <= at ? "missed" : open ? "newOpen" : "newOver", index); if (open || last[index] > at) came.push({ now: index, open, end: open ? -1 : step }); continue; }
    found.add(ids[index]);
    // Round LM-C365: one that was over then and is now, at the same time, did not go on because its end is called otherwise.
    const asThen = running[was] === 0 && !open && Math.abs(last[index] - last[was]) <= SAME_TIME;
    const on = last[index] > at || dated && !asThen && goneOn(was, index), wasOver = running[was] === 0 && !allOpenThen && !(openOnly && !on);
    if (!wasOver) { fates.set(was, { was, now: index, fate: open ? "open" : "closed", end: open ? -1 : step }); openThen.push({ step: lastStep[was], went: on && (!latest || !open || goneOn(was, index)), place: index }); if (lastStep[was] >= 0) aged[0].push(was); }
    else if (open) came.push({ now: index, open, end: -1 });
    if (wasOver) put(on ? "again" : "asBefore", index);
    else if (!open) { put("finished", index); ended.set(step, (ended.get(step) ?? 0) + 1); if (on) after.push(measure(at, last[index])); }
    else if (on && latest && lastStep[was] === step) put("touched", index);
    else if (on) { put("moved", index); const from = lastStep[was], key = `${from} ${step}`, own = moves.get(key); if (own) own.cases++; else if (from !== step) moves.set(key, { from, to: step, cases: 1 }); }
    else { put("still", index); if (lastStep[index] >= 0) still.set(lastStep[index], (still.get(lastStep[index]) ?? 0) + 1); }
    if (!latest && toldOtherwise(was, index)) changed.push(index);
  } });
  if (found.size < Math.max(1, AGAIN * (earlyTo - earlyFrom))) return null;
  let wereOpen = 0;
  for (let index = earlyFrom; index < earlyTo; index++) {
    const again = found.has(ids[index]);
    if (!again && (running[index] || allOpenThen) && lastStep[index] >= 0) aged[0].push(index);
    if (!again && (running[index] || allOpenThen)) { put(openOnly ? "closed" : "gone", index); fates.set(index, { was: index, now: -1, fate: openOnly ? "closed" : "gone", end: -1 }); if (openOnly) { openThen.push({ step: lastStep[index], went: true, place: index }); if (lastStep[index] >= 0) over.set(lastStep[index], (over.get(lastStep[index]) ?? 0) + 1); } }
  }
  wereOpen = openThen.length + (cases.get("gone")?.length ?? 0);
  for (const { step } of openThen) if (step >= 0) standsAt(step).then++;
  for (const index of cases.get("gone") ?? []) if (lastStep[index] >= 0) standsAt(lastStep[index]).then++;
  for (const at of standing.values()) at.left = at.then - (at.now - at.came);
  const behind = yield* leftBehindSlices(stands ? { columns: new Map([...table.columns!].filter(([id]) => id !== stands.id)) } : table, openThen, names.length);
  const endsTold = endsNamed(names, (cases.get("finished") ?? []).map((index) => lastStep[index])), sorted = ascending(after), mostFirst = (held: ReadonlyMap<number, number>) => [...held].map(([step, count]) => ({ step, cases: count })).sort((a, b) => b.cases - a.cases || a.step - b.step);
  return {
    earlier, at, cases, latest, wereOpen, changed, finishedAfter: sorted.length ? sorted[Math.ceil(0.5 * sorted.length) - 1] : null,
    names, dated, ...(stands ? { stands: { label: stands.column.label, id: stands.id } } : {}), listed: openOnly, bothListed: allOpenThen, behind, standing: [...standing.values()].filter(({ then, now }) => then || now).sort((a, b) => b.now - a.now || b.then - a.then || a.step - b.step),
    moves: [...moves.values()].sort((a, b) => b.cases - a.cases || a.from - b.from || a.to - b.to),
    overAt: mostFirst(ended).filter(({ step }) => endsTold.includes(step)), became: [...fates.values()], came, stillAt: mostFirst(still), closedAt: mostFirst(over), ages: aged[0].length + aged[1].length < FEWEST_AGED ? null : yield* agesSince(),
  };

  /** The column that says how the open cases stand, where nearly all of them are at one step in both exports. */
  function standsBy(): { id: string; column: CaseColumn } | null {
    const at = new Map<number, number>(), open: number[] = [];
    for (let index = 0; index < size; index++) if (isOpen(index) && lastStep[index] >= 0) { open.push(index); at.set(lastStep[index], (at.get(lastStep[index]) ?? 0) + 1); }
    if (open.length < FEWEST_AGED || Math.max(...at.values()) < ONE_STEP * open.length) return null;
    for (const [id, column] of table.columns ?? []) {
      if (!namesHowItStands(column.label) && !isStageOfDeal(column.label)) continue;
      const held = new Set<number>();
      let told = 0;
      for (const index of open) if (column.of[index] !== NO_VALUE) { told++; held.add(column.of[index]); }
      if (held.size > 1 && told >= ONE_STEP * open.length) return { id, column };
    }
    return null;
  }
  /** The ages of the open cases when either export ends: from the day they are due by where the later one's are read by it, else from their first step. */
  function* agesSince(): Slices<SinceAges | null> {
    const then = yield* openAgeSlices(table, aged[0].sort((a, b) => a - b), at, clock), now = yield* openAgeSlices(table, aged[1], end[1 - earlier], clock), from = firstFrom(now);
    const due = now.due?.find((own) => own.from === from), before = then.due?.find((own) => own.from === from), own = (ages: typeof then) => agesFrom(ages, from);
    const useDue = due !== undefined && before !== undefined, both = useDue ? [...own(then), ...own(now)] : [...then.began, ...now.began], bands = useDue ? dueBands({ past: Float64Array.from(both), days: due.days }, true) : ageBands(both);
    if (bands.length < 2) return null;
    return { from: useDue ? from : "began", passed: useDue ? passedSince(then.cases, before, now.cases, due) : null, bands, then: inBands(useDue ? before.past : then.began, bands), now: inBands(useDue ? due.past : now.began, bands),
      old: oldSince(useDue ? due.label : null, bands, { cases: then.cases, ages: useDue ? before.past : then.began }, { cases: now.cases, ages: useDue ? due.past : now.began }),
      due: useDue && clock ? dueSince(then.cases, before, table, [at, end[1 - earlier]], clock, (was) => fates.get(was)) : null };
  }
  function passedSince(casesThen: readonly number[], then: DueAges, casesNow: readonly number[], now: DueAges): SinceAges["passed"] {
    const over = (cases: readonly number[], { past }: DueAges) => new Set(cases.filter((_, place) => past[place] > 0).map((index) => ids[index])), was = over(casesThen, then), is = over(casesNow, now), open = new Set(casesNow.map((index) => ids[index]));
    return { label: now.label, then: was.size, closed: [...was].filter((id) => !open.has(id)).length, came: [...is].filter((id) => !was.has(id)).length };
  }
  /** Whether the other export, the later one or the earlier, holds open cases alone as well: hardly a case of it stands at a step the list of open ones has none at, as those that are over would. */
  function* alsoListed(later: boolean): Slices<boolean> {
    const [listFrom, listTo, from, to] = later ? [earlyFrom, earlyTo, lateFrom, lateTo] : [lateFrom, lateTo, earlyFrom, earlyTo], known = new Set<number>();
    let shared = 0, ended = 0;
    for (let index = listFrom; index < listTo; index++) for (let place = offsets[index]; place < offsets[index + 1]; place++) known.add(steps[place]);
    yield;
    for (let index = from; index < to; index++) { if (later && before.has(ids[index])) shared++; if (!known.has(lastStep[index])) ended++; }
    return ended <= AT_AN_END * (to - from) && (!later || earlyTo - earlyFrom - shared >= Math.max(MISSING, MISSING_PART * (earlyTo - earlyFrom)));
  }
  /** Whether the later export has other steps up to `at` than the earlier one; what lies before its own first row was left out of it. */
  function toldOtherwise(was: number, now: number): boolean {
    const own = (index: number) => {
      const held: number[] = [];
      for (let place = offsets[index]; place < offsets[index + 1]; place++) if (ends[place] <= at + SAME_TIME && ends[place] >= first[now] - SAME_TIME) held.push(place);
      return held;
    };
    // Steps of one moment stand in any order; one of the very end may lie on either side of it.
    const left = own(now), sure = (place: number) => ends[place] < at - SAME_TIME, renamed = running[was] === 0 && !(laterSteps ??= new Set(steps.subarray(offsets[lateFrom], offsets[lateTo]))).has(lastStep[was]);
    for (const place of own(was)) {
      // Round LM-C365: an end the later export has nowhere has another name there: "Resolved", since one ticket is closed with "Won't Do" the others are with "Done".
      const same = left.findIndex((other) => (steps[other] === steps[place] || renamed && ends[place] === last[was]) && Math.abs(ends[other] - ends[place]) <= SAME_TIME);
      if (same >= 0) left.splice(same, 1); else if (sure(place)) return true;
    }
    return left.some(sure);
  }
}

/** How many of these ages are in each range; those beyond the last count there. */
export function inBands(ages: ArrayLike<number>, bands: readonly AgeBand[]): number[] {
  const counts = bands.map(() => 0), open = openEnded(bands);
  for (let at = 0; at < ages.length; at++) { const band = bandOf(ages[at], open); if (band >= 0) counts[band]++; }
  return counts;
}

const count = (value: number) => value.toLocaleString("en-US");
const casesText = (value: number) => `${count(value)} case${value === 1 ? "" : "s"}`;

/** One line of what happened since: `keep` names its cases as a filter, where the later export holds them. */
export interface SinceRow { what: string; cases: readonly number[]; /** Of how many the share is told. */ of: number | null; more: string; keep: string | null; }

/** Steps named in a line. */
const STEPS_TOLD = 3;
const listedFew = (items: readonly string[], what: string): string => { const left = items.length - STEPS_TOLD; return `${items.slice(0, STEPS_TOLD).join(", ")}${left > 0 ? ` and ${count(left)} other ${what}${left === 1 ? "" : "s"}` : ""}`; };

/**
 * What happened since the earlier export, a line each. `day`: when it ends, in words; `filtered`: a log only part of
 * which is compared lacks cases for that reason, so nothing is said of those missing from it.
 */
export function sinceRows(since: SinceExport, names: readonly string[], { day, duration, filtered }: { day: string; duration: (seconds: number) => string; filtered: readonly [boolean, boolean] }): SinceRow[] {
  const of = (kind: SinceKind) => since.cases.get(kind) ?? [], rows: SinceRow[] = [], { wereOpen } = since;
  const stoodAt = (at: readonly { step: number; cases: number }[]) => listedFew(at.map(({ step, cases }) => `${count(cases)} at “${names[step]}”`), "step");
  // Round LM-C363: bills all stand at “Bill date”: where each stood says nothing.
  const oneStep = since.standing.length < 2;
  const put = (what: string, cases: readonly number[], share: number | null, more: string, keep: string | null) => { if (cases.length) rows.push({ what, cases, of: share, more, keep }); };
  const { moves, listed } = since, over = of("newOver"), open = of("newOpen"), [early, late] = since.earlier === 0 ? filtered : [filtered[1], filtered[0]];
  put("Started since", [...over, ...open].sort((a, b) => a - b), null, listed ? "all of them open; those closed again by now are not in the later list" : !over.length ? "none of them is over yet" : !open.length ? "all of them are over" : `${count(over.length)} of them ${over.length === 1 ? "is" : "are"} over, ${count(open.length)} still open`, `started after ${day}`);
  // Round LM-C365: those that ended in a way few others did are not lost: 20, 4 and 2 of 27.
  const otherwise = of("finished").length - since.overAt.reduce((sum, { cases }) => sum + cases, 0);
  put("Open then, over now", of("finished"), wereOpen, [...(since.overAt.length ? [`${stoodAt(since.overAt)}${otherwise ? ` and ${count(otherwise)} otherwise` : ""}`] : []), ...(since.finishedAfter === null ? [] : [`half of them within ${duration(since.finishedAfter)}`])].join("; "), `open on ${day} and over since`);
  put(since.latest ? "Open then, stand elsewhere now" : "Open then, went on, still open", of("moved"), wereOpen, listedFew(moves.map(({ from, to, cases }) => `${count(cases)} from “${names[from]}” to “${names[to]}”`), "way"), `open on ${day}, further on and still open`);
  put("Open then, closed since", of("closed"), wereOpen, `not in the later list, which holds open cases only${oneStep ? "" : `; then ${stoodAt(since.closedAt)}`}`, null);
  put("Open then, changed since, but stand where they did", of("touched"), wereOpen, "", `open on ${day}, changed since and still where they stood`);
  put(since.dated || since.stands ? "Open then, stand where they did" : since.latest ? "Open then, not changed since" : "Open then, no step since", of("still"), wereOpen, oneStep ? "" : stoodAt(since.stillAt), since.dated || since.stands ? `open on ${day} and still where they stood` : since.latest ? `open on ${day} and not changed since` : `open on ${day} and without a step since`);
  if (!late) put("Open then, not in the later export", of("gone"), wereOpen, "what came of them cannot be told", null);
  put("Over then, went on after all", of("again"), null, "", `over on ${day} and gone on since`);
  if (!early) put("Only in the later export, though started before", of("missed"), null, "", `missing from the export of ${day}`);
  put("With other steps before that day than the earlier export has", since.changed, null, "entered or changed afterwards", `changed afterwards for the time up to ${day}`);
  return rows;
}

/** The case counts in a sentence for a heading: "43 of the 60 cases open then are over now". */
export const sinceHead = ({ cases, wereOpen, listed }: SinceExport): string => {
  const over = cases.get(listed ? "closed" : "finished")?.length ?? 0;
  return wereOpen ? `${count(over)} of the ${casesText(wereOpen)} open then ${over === 1 ? "is" : "are"} ${listed ? "closed" : "over"} now` : "no case was open then";
};

/** Round LM-C358: where the open cases stand, and what is to be said of it. */
export interface SinceStanding { at: readonly (StandingAt & { name: string })[]; lines: ReturnType<typeof standingLines>; /** The day the later export ends. */ later: string; /** Of the exports before these two, the earliest first: the day each ends, and how many of its open cases stand at each of `at`. */ older?: readonly { day: string; at: readonly number[]; /** And by age. */ ages?: readonly number[] }[]; /** Round LM-C364: the column that says where they stand. */ by?: string; /** Round LM-C359 */ ages?: SinceAges | null; /** Round LM-C361: what the cases of both are worth. */ amount?: ChosenAmount | null; /** Round LM-C364: what came in, was closed and changed, for what the open cases are worth then and now. */ flow?: Pick<SinceExport, "became" | "came">; /** A time as the clock of the log shows it, for the workbook. */ wall?: (time: number) => number; }
export const sinceStanding = ({ standing, behind, ages, became, came, stands }: SinceExport, names: readonly string[], later: string): SinceStanding => ({ ...(stands ? { by: stands.label } : {}), ages, flow: { became, came }, at: standing.map((at) => ({ ...at, name: names[at.step] })), lines: standingLines(standing, behind, names), later });

/** Round LM-C359: the open cases of each export by their age, a row a range; null where there is nothing to tell. */
export function sinceAges({ ages, older = [], later, day }: Partial<SinceStanding> & { day: string }): { heads: string[]; rows: { name: string; cases: number[]; change: string }[] } | null {
  return ages && later ? { heads: [ages.from === "began" ? "How long ago they began" : `Past their “${ages.passed!.label}”`, ...older.map((other) => other.day), day, later, "Change"],
    rows: ages.bands.map(({ label }, band) => ({ name: label, cases: [...older.map((other) => other.ages?.[band] ?? 0), ages.then[band], ages.now[band]], change: changeText({ then: ages.then[band], now: ages.now[band] }) })) } : null;
}
/** What the ages count by, and (round LM-C360) "Of the 61 past their “Due date” on 6 Jul 2026, 22 are open no more; 31 others have passed it since." */
export function sinceAgesAbout({ ages, day }: Partial<SinceStanding> & { day: string }): string {
  const about = ageAbout(ages?.from ?? "began").replace("the log's end, on the calendar", "the end of each export"), passed = ages?.passed;
  // Round LM-C363: the table of what was due says it.
  return !passed?.then || ages?.due ? about : `${about} Of the ${count(passed.then)} past their “${passed.label}” on ${day}, ${passed.closed ? `${count(passed.closed)} ${passed.closed === 1 ? "is" : "are"} open no more` : "all are open still"}; ${passed.came ? `${count(passed.came)} other${passed.came === 1 ? " has" : "s have"} passed it since` : "no other has passed it since"}.`;
}

/** Two lists of open cases, this one the later: how many of the earlier one's (`cases`) are not in it any more; null where either is no such list. */
export function goneSince(earlier: KeptLog | undefined, ids: readonly string[] | undefined): { gone: number; cases: number } | null {
  if (!earlier || !ids || !onlyOpen() || !openOfKept(earlier)?.listed) return null;
  const now = new Set(ids), gone = earlier.table.ids.reduce((sum, id) => sum + (now.has(id) ? 0 : 1), 0);
  // None of them in both: lists of two different things.
  return gone < earlier.table.ids.length ? { gone, cases: earlier.table.ids.length } : null;
}

/** Where a case's last step stands in the table, -1 for a case without a time. */
function lastPlace({ offsets, ends }: Pick<FlatCases, "offsets" | "ends">, index: number): number {
  let last = -1;
  for (let at = offsets[index]; at < offsets[index + 1]; at++) if (!Number.isNaN(ends[at]) && !(last >= 0 && ends[last] > ends[at])) last = at;
  return last;
}
/** How many open cases of a log (`running`) stand at each step, by its name there. */
export function* standingInSlices(table: FlatCases, running: Uint8Array, by?: string): Slices<ReadonlyMap<string, number>> {
  const counts = new Uint32Array(table.names.length);
  if (by) {
    const column = [...table.columns?.values() ?? []].find(({ label }) => label === by), held = new Uint32Array(column?.values.length ?? 0);
    if (column) yield* inChunks(table.ids.length, (from, to) => { for (let index = from; index < to; index++) if (running[index] && column.of[index] !== NO_VALUE) held[column.of[index]]++; });
    return new Map(column?.values.map((name, value) => [name, held[value]]) ?? []);
  }
  yield* inChunks(table.ids.length, (from, to) => { for (let index = from; index < to; index++) if (running[index]) { const at = lastPlace(table, index); if (at >= 0) counts[table.steps[at]]++; } });
  return new Map(table.names.map((name, step) => [name, counts[step]]));
}

/** Round LM-C361: whose are late or old then and now, by what is read first. */
function oldSheets(table: Partial<FlatCases>, standing: (Partial<SinceStanding> & { day: string }) | undefined): SheetTable[] {
  const old = standing?.ages?.old, by = old && table.names && table.offsets ? oldChoices(table as FlatCases, old)[0] : undefined;
  return old && by ? [oldSheet(table as FlatCases, old, by, standing!.day, standing!.later!, standing!.amount ?? null)] : [];
}

/** For the workbook: the lines, where the open cases stand, and each case with what it did since. */
export function sinceTables(rows: readonly SinceRow[], table: Pick<FlatCases, "ids"> & Partial<FlatCases>, standing?: Partial<SinceStanding> & { day: string }): SheetTable[] {
  const wall = standing?.wall, aged = standing ? sinceAges(standing) : null;
  return rows.length ? [
    { name: "Since the earlier export", columns: [{ header: "" }, { header: "Cases", kind: "count" }, { header: "Share", kind: "percent" }, { header: "" }], rows: rows.map(({ what, cases, of, more }) => [what, cases.length, of ? cases.length / of : null, more]) },
    ...(standing?.at?.length ? [{ name: STANDING_PART, columns: [{ header: standing.by ?? "Step" }, ...(standing.older ?? []).map(({ day }) => ({ header: day, kind: "count" as const })), { header: standing.day, kind: "count" as const }, { header: standing.later!, kind: "count" as const }, { header: "Came since", kind: "count" as const }, { header: "Went on since", kind: "count" as const }], rows: standing.at.map(({ name, then, now, came, left }, row) => [name, ...(standing.older ?? []).map(({ at }) => at[row]), then, now, came, left]) }] : []),
    ...(aged ? [{ name: "Ages of the open cases then", about: sinceAgesAbout(standing!), columns: aged.heads.slice(0, -1).map((header, at) => at ? { header, kind: "count" as const } : { header }), rows: aged.rows.map(({ name, cases }) => [name, ...cases]) }] : []),
    ...(standing?.flow && table.offsets ? flowSheets(table as FlatCases, standing.flow, standing.day, standing.later!, standing.amount ?? null) : []),
    ...(standing?.ages?.due && table.offsets ? dueSinceSheets(table as FlatCases, standing.ages.due, standing.day, standing.later!, standing.amount ?? null, wall) : []),
    ...oldSheets(table, standing),
    { name: "Cases since then", columns: [{ header: "Case" }, { header: "Since the earlier export" }, ...(wall ? [{ header: "Last step" }, { header: "On", kind: "date" as const }] : [])],
      rows: rows.flatMap(({ what, cases }) => cases.map((index) => { const at = wall ? lastPlace(table as FlatCases, index) : -1; return [table.ids[index], what, ...(!wall ? [] : at < 0 ? ["", null] : [table.names![table.steps![at]], wall(table.ends![at])])]; })) },
  ] : [];
}
