// Round QT: which of the newer cases take far longer than the open log's. Of 778 newer payouts 30 were on their way for more than
// three weeks where half of all are over within 15 days, and the page said that every case keeps to what the log does and that no
// step typically takes longer: both are so, and neither is what whoever holds a new export against the old one has to know first.
import type { SpanMeasure } from "./attribute-breakdown";
import { caseSpanSlices } from "./case-groups";
import { RUNNING } from "./case-target";
import { sharesApart } from "./compare";
import { shownEndMarks } from "./end-marks";
import { clearlyAbove } from "./far-longer";
import { flatSpan, type FlatCases } from "./flat-cases";
import { leastGap } from "./least-gap";
import type { LogClock } from "./log-clock";
import type { NewerCase } from "./newer-events";
import { newerJoinedSlices } from "./newer-kept";
import { newerFlatSlices } from "./newer-shared";
import { logCasesSlices } from "./over-time";
import { shareText } from "./share-words";
import type { SheetTable } from "./sheet-export";
import { inChunks, type Slices } from "./slices";
import { afterWords, reasonsOf, type SlowReason } from "./slow-where";
import { inOrder } from "./sorted";
import type { MineraExport, Trace } from "./types";

/** What made these newer cases slow; `still`: they have been at `step` for typically `here` seconds, where the open log's cases go on after `usual`. */
export type NewerReason = SlowReason | { kind: "still"; step: number; here: number; usual: number; cases: number[] };
export interface NewerSlowCase {
  id: string; /** The open log has it as well. */ known: boolean;
  /** How long it took, or has taken until the newer file ends. */ seconds: number; /** It is not over yet. */ open: boolean;
  /** What made it slow; null where it is a little longer at many steps. */ why: NewerReason | null;
  /** The wait furthest above what is usual there. */ stretch: { after: string; step: string; seconds: number; usual: number; who: string | null } | null;
  /** Its longest wait of all; `step` is null where it is still waiting. */ longest: { step: string | null; seconds: number } | null;
  last: string;
}
export interface NewerSlow {
  /** The names the reasons' steps refer to. */ names: readonly string[];
  /** Few cases of the open log took longer than this; half took less than `median` (seconds). */ limit: number; median: number;
  /** The slowest first. */ cases: NewerSlowCase[]; open: number;
  /** Of the newer cases that are over by now, and of the open log's: so many took longer. */ now: { far: number; over: number }; before: { far: number; over: number };
  /** Beside those: cases that had taken that long in the open log already. */ already: number;
  /** The most cases first; those with no more than "a little longer at many steps" are in none. */ reasons: NewerReason[];
  /** Round QV: the open log's cases that were as slow (1) and those that were not (0), -1 for those it cannot be told of: all of them, and of each reason in turn; null where it cannot be asked of them. */
  there: { all: Int8Array; reasons: (Int8Array | null)[] };
}

/** So many of the open log's cases must be over for what is usual to be known. */
const FEWEST = 40;
/** Cases go on from a step where so many of the open log's did, seen so often. */
const GO_ON = 0.8, SEEN = 20;
/** One wait must make up so much of the time beyond the usual to be what made a case slow (as in slow-where.ts). */
const MOST = 0.5;

/** Round QV: which of the open log's cases were slow for the same reason, among those as slow (`all`). */
function* slowThereSlices({ offsets, steps, ends }: FlatCases, seconds: Float64Array, median: number, measure: SpanMeasure, all: Int8Array, reason: NewerReason): Slices<Int8Array | null> {
  if (reason.kind === "steps" || reason.kind === "rest") return null;
  const { step } = reason;
  const same = (index: number) => {
    let times = 0;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      if (reason.kind === "through" || reason.kind === "again") { if (steps[at] === step && ++times > Number(reason.kind === "again")) return true; continue; }
      if (at === offsets[index] || (reason.kind === "still" ? steps[at - 1] !== step : steps[at] !== step || !reason.after.includes(steps[at - 1]))) continue;
      if (measure(ends[at - 1], ends[at]) - (reason.usual || 0) >= MOST * (seconds[index] - median)) return true;
    }
    return false;
  };
  const out = new Int8Array(all.length);
  yield* inChunks(all.length, (start, stop) => { for (let index = start; index < stop; index++) out[index] = all[index] === 1 ? Number(same(index)) : all[index]; });
  return out;
}

const middle = (values: readonly number[]): number => inOrder(Float64Array.from(values))[values.length >> 1];

/** Null where the open log cannot say what is long. `columns`: what the cases' `more` holds. */
export function* newerSlowSlices(newer: readonly NewerCase[], columns: readonly string[], data: Pick<MineraExport, "activities">, traces: readonly Trace[], measure: SpanMeasure, clock: LogClock): Slices<NewerSlow | null> {
  const before = yield* logCasesSlices(traces, data.activities.map(({ name }) => name)), old = yield* caseSpanSlices(before.table, measure);
  const over: number[] = [], own = before.table, lastOf = (index: number) => own.steps[own.offsets[index + 1] - 1];
  for (let index = 0; index < traces.length; index++) if (before.running[index] !== RUNNING && !Number.isNaN(old.seconds[index])) over.push(index);
  if (over.length < FEWEST) return null;
  yield;
  // Where cases stay for good nobody waits: how often the open log's go on from each step, and after how long.
  const wide = own.names.length, seen = new Int32Array(wide), left: number[][] = Array.from({ length: wide }, () => []);
  yield* inChunks(traces.length, (start, stop) => {
    for (let index = start; index < stop; index++) for (let place = own.offsets[index]; place < own.offsets[index + 1]; place++) {
      const step = own.steps[place];
      // A case still running has not gone on from its last step yet, and may.
      if (place + 1 < own.offsets[index + 1]) { seen[step]++; const wait = measure(own.ends[place], own.ends[place + 1]); if (wait >= 0) left[step].push(wait); } else if (before.running[index] !== RUNNING) seen[step]++;
    }
  });
  const marks = shownEndMarks(), goesOn = (step: number) => step < wide && !marks.includes(own.names[step]) && left[step].length >= SEEN && left[step].length >= GO_ON * seen[step], usual = new Map<number, number>();
  /** How long a case of the open log took, or has taken so far when that ends: an offer nobody has answered for half a year is as old there as in the newer file. */
  const tookThere = (index: number) => before.running[index] && goesOn(lastOf(index)) ? measure(old.first[index], before.end) : old.seconds[index];
  yield;
  const median = inOrder(Float64Array.from(over, (index) => old.seconds[index]))[over.length >> 1], sorted = inOrder(Float64Array.from(over, tookThere)), limit = clearlyAbove(sorted);
  if (limit === null || limit - median < leastGap(own)) return null;
  yield;
  const joined = yield* newerJoinedSlices(newer, columns, data, traces, clock), { all } = joined, { table, at } = yield* newerFlatSlices(joined);
  const { names, offsets, steps, people } = table, spans = yield* caseSpanSlices(table, measure), seconds = Float64Array.from(spans.seconds);
  const until = Math.max(before.end, flatSpan(table)?.[1] ?? -Infinity);
  const now = { far: 0, over: 0 }, slow: number[] = [], still = new Map<number, number[]>(), stays = new Map<number, number>(), rest: number[] = [], opened = new Set<number>();
  let already = 0;
  yield* inChunks(at.length, (start, stop) => {
    for (let place = start; place < stop; place++) {
      const index = at[place], known = index < traces.length, last = steps[offsets[place + 1] - 1];
      if (offsets[place] === offsets[place + 1] || Number.isNaN(seconds[place])) continue;
      const waits = goesOn(last), stay = waits ? measure(spans.last[place], until) : 0;
      // Nothing new of a case that was over there.
      if (known && all[index] === traces[index] && !waits) continue;
      if (known && tookThere(index) > limit) { already++; continue; }
      if (waits) seconds[place] = measure(spans.first[place], until); else now.over++;
      if (!(seconds[place] > limit)) continue;
      slow.push(place);
      if (!waits) { now.far++; rest.push(place); continue; }
      opened.add(place); stays.set(place, stay);
      if (!usual.has(last)) usual.set(last, middle(left[last]));
      if (stay - usual.get(last)! >= MOST * (seconds[place] - median)) { const there = still.get(last); if (there) there.push(place); else still.set(last, [place]); } else rest.push(place);
    }
  });
  const far = sorted.length - firstAbove(sorted, limit), found: Omit<NewerSlow, "cases" | "reasons" | "there"> = { names, limit, median, open: opened.size, now, before: { far, over: over.length }, already };
  const allThere = new Int8Array(traces.length).fill(-1);
  yield* inChunks(over.length, (start, stop) => { for (let place = start; place < stop; place++) allThere[over[place]] = Number(tookThere(over[place]) > limit); });
  if (!slow.length) return { ...found, cases: [], reasons: [], there: { all: allThere, reasons: [] } };
  const longest = (places: number[]) => places.sort((a, b) => seconds[b] - seconds[a]);
  const past = rest.length ? yield* reasonsOf(table, seconds, measure, rest, { limit, median, far: true, slow: longest(rest) }, { table: own, over }) : null;
  const reasons: NewerReason[] = [...still].map(([step, cases]) => ({ kind: "still", step, here: middle(cases.map((place) => stays.get(place)!)), usual: usual.get(step)!, cases: longest(cases) }));
  if (past) reasons.push(...past.reasons.filter(({ kind }) => kind !== "rest"));
  const why = new Map(reasons.flatMap((reason) => reason.cases.map((place) => [place, reason] as const))), stretches = new Map(past?.stretches.map((stretch, at) => [past.slow[at], stretch]));
  const cases = longest(slow).map((place): NewerSlowCase => {
    let most: NewerSlowCase["longest"] = opened.has(place) ? { step: null, seconds: stays.get(place)! } : null;
    for (let at = offsets[place] + 1; at < offsets[place + 1]; at++) { const wait = measure(table.ends[at - 1], table.ends[at]); if (wait > (most?.seconds ?? 0)) most = { step: names[steps[at]], seconds: wait }; }
    const reason = why.get(place) ?? null, stretch = stretches.get(place) ?? null;
    return { id: table.ids[place], known: at[place] < traces.length, seconds: seconds[place], open: opened.has(place), why: reason, longest: most, last: names[steps[offsets[place + 1] - 1]],
      stretch: reason?.kind === "still" ? { after: names[reason.step], step: "", seconds: stays.get(place)!, usual: reason.usual, who: null }
        : stretch && { after: names[stretch.after], step: names[stretch.step], seconds: stretch.seconds, usual: stretch.usual, who: stretch.who < 0 ? null : people!.spelled?.[stretch.who] ?? people!.names[stretch.who] } };
  });
  reasons.sort((a, b) => Number(a.kind === "steps") - Number(b.kind === "steps") || b.cases.length - a.cases.length);
  const there: NewerSlow["there"] = { all: allThere, reasons: [] };
  for (const reason of reasons) there.reasons.push(yield* slowThereSlices(own, old.seconds, median, measure, allThere, reason));
  return { ...found, cases, reasons, there };
}
const firstAbove = (sorted: Float64Array, limit: number): number => { const at = sorted.findIndex((value) => value > limit); return at < 0 ? sorted.length : at; };

const hours = (seconds: number) => seconds / 3600, startWord = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** ", usually 4 days". */
const usually = (usual: number, words: (seconds: number) => string) => Number.isNaN(usual) ? "" : usual < 1 ? ", usually at once" : `, usually ${words(usual)}`;

/** What made one of them slow: "“Estimate sent” came 23 days after “Car at shop”, usually 4 days". */
export function slowCaseWords({ why, stretch, seconds, last, longest }: NewerSlowCase, { names, median }: Pick<NewerSlow, "names" | "median">, words: (seconds: number) => string): string {
  if (why?.kind === "still") return `at “${last}” for ${words(stretch!.seconds)} by now${usually(why.usual, words)}`;
  const most = stretch !== null && stretch.seconds - (stretch.usual || 0) >= MOST * (seconds - median);
  const wait = most ? `“${stretch.step}”${stretch.who ? ` by ${stretch.who}` : ""} came ${words(stretch.seconds)} after ${stretch.after === stretch.step ? "the time before" : `“${stretch.after}”`}${usually(stretch.usual, words)}` : "";
  if (why?.kind === "through" && longest?.step === null && last === names[why.step]) return `at “${last}” for ${words(longest.seconds)} by now`;
  if (why?.kind === "through" && !(wait && stretch!.step === names[why.step])) return `went through “${names[why.step]}”${wait ? `; ${wait}` : longest && longest.seconds >= MOST * seconds ? longest.step === null ? `, at “${last}” for ${words(longest.seconds)} by now` : `, waited ${words(longest.seconds)} for “${longest.step}”` : ""}`;
  if (why?.kind === "again") return `did “${names[why.step]}” more than once${wait && `; ${wait}`}`;
  return wait || (why?.kind === "steps" ? "more steps than most cases" : "a little longer at many steps");
}
/** What made some of them slow, behind how many they are: "waited for “Estimate sent” after “Car at shop”: typically 23 days, in old.csv 4 days". */
export function newerReasonWords(reason: NewerReason, names: readonly string[], own: string, words: (seconds: number) => string): string {
  const one = reason.cases.length === 1, they = one ? "" : "typically ", share = "share" in reason ? `, as ${reason.share > 0 ? shareText(reason.share, 1) : "none"} of the cases of ${own} do` : "";
  switch (reason.kind) {
    case "still": return `${one ? "has" : "have"} been at “${names[reason.step]}” for ${they}${words(reason.here)} by now; the cases of ${own} usually go on ${reason.usual < 1 ? "at once" : `after ${words(reason.usual)}`}`;
    case "wait": if (reason.work) return `took long at “${names[reason.step]}” itself: ${they}${words(reason.here)}, in ${own} ${words(reason.usual)}`;
      return `waited for “${names[reason.step]}” after ${afterWords(reason, names)}: ${they}${words(reason.here)}, in ${own} ${reason.usual < 1 ? "hardly any time" : words(reason.usual)}${reason.who ? `. ${shareText(reason.who.share, 1)} of them waited for ${reason.who.name}, in ${own} ${reason.who.otherwise > 0 ? shareText(reason.who.otherwise, 1) : "none"}` : ""}`;
    case "through": return `went through “${names[reason.step]}”${share}`;
    case "again": return `did “${names[reason.step]}” more than once${share}`;
    default: return `${one ? "has" : "have"} more steps than most cases`;
  }
}
/** More of the newer cases take that long than of the open log's, beyond chance. */
export const oftenerFar = ({ now, before }: Pick<NewerSlow, "now" | "before">): boolean => now.over > 0 && now.far / now.over > before.far / before.over && sharesApart(now.far, now.over, before.far, before.over);

export const slowNowTables = (found: NewerSlow, own: string, words: (seconds: number) => string, working: boolean): SheetTable[] => !found.cases.length ? [] : [{ name: "Far longer", about: `Cases that take longer than nearly all of ${own} did: over ${words(found.limit)}`,
  columns: [{ header: "Case" }, { header: `Took so far (${working ? "working hours" : "hours"})`, kind: "hours" }, { header: "Over" }, { header: "What made it slow" }, { header: "Last step" }, { header: `Begun in ${own}` }],
  rows: found.cases.map((one) => [one.id, hours(one.seconds), one.open ? "no" : "yes", startWord(slowCaseWords(one, found, words)), one.last, one.known ? "yes" : "no"]) }];
