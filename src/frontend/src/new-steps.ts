// Round LM-C262: a step that is new since some day, whenever the cases began that go through it.
//
// A subscription service told its customers of a new price from the end of July on: half of all who were subscribed then came to
// "price_changed", also those of January. What the app said is that since July "price_changed" comes before "renewed" in 60% of
// the cases with both steps, in 4% before: those of the months before had been renewed long before there was a new price.
// What a case does is counted by when it started, so that a step came in on one day for all of them was said nowhere.
import type { ComparisonText } from "./compare";
import { dayWords } from "./case-groups";
import type { LogChanges } from "./log-changes";
import { clockDay, type LogClock } from "./log-clock";
import type { LogCases } from "./over-time";
import type { SheetTable } from "./sheet-export";
import { inChunks, sharedSlices, type Slices } from "./slices";

export interface NewStep {
  step: number;
  /** When it was first done (ms). */
  since: number;
  /** The cases that have gone through it, by their places in the log, and how many had something done since then. */
  ids: Int32Array; of: number;
}

/** Cases that go through the step at least, findings told at most, and steps a log has at most. */
const FEWEST = 30, TOLD = 3, MOST_STEPS = 200;
/** The part of the log's time before the step's first day, and after it, at least; how many days. */
const BEFORE = 0.1, AFTER = 0.1, DAYS = 28, DAY = 86_400_000;
/** How many times as long as a case usually needs to come to the step the log must have gone on without it: "Paid" is first seen after some weeks in every log. */
const LATER = 2;
/** So many times it would have been done before at the pace since then, had it been there; and of the log's pace since then what there was before. */
const DUE = 20, PACE = 0.3;
/** What the first quarter of the time since then has at least of an even share: a step that is done now and then at first came in slowly, or was always rare. */
const FROM_THE_START = 0.4;

/** An export of the cases open at some time in a quarter: one in a HUNDRED is over when the others begin to end, and in the first TENTH of the time since then this part of an even share at least. */
const HUNDRED = 0.01, TENTH = 0.1, AT_ONCE = 0.5;

const kept = sharedSlices<Float64Array>();

/** For each step the day it is new since, where it came in while the log went on; NaN for all that were there from the beginning. */
export const newSinceSlices = (table: LogCases["table"]): Slices<Float64Array> => kept(table, [], () => findNewSince(table));
function* findNewSince({ names, offsets, steps, ends }: LogCases["table"]): Slices<Float64Array> {
  const width = names.length, size = offsets.length - 1, since = new Float64Array(width).fill(NaN);
  if (width > MOST_STEPS) return since;
  const first = new Float64Array(width).fill(Infinity), times = new Float64Array(width);
  let from = Infinity, to = -Infinity;
  yield* inChunks(size, (start, end) => { for (let at = offsets[start]; at < offsets[end]; at++) {
    const when = ends[at];
    if (Number.isNaN(when)) continue;
    times[steps[at]]++;
    if (when < first[steps[at]]) first[steps[at]] = when;
    if (when < from) from = when;
    if (when > to) to = when;
  } });
  const asked = names.map((_, step) => step).filter((step) => times[step] >= FEWEST && first[step] - from >= Math.max(DAYS * DAY, BEFORE * (to - from)) && to - first[step] >= AFTER * (to - from));
  if (!asked.length) return since;
  const place = new Int32Array(width).fill(-1), early = asked.map(() => 0), before = asked.map(() => 0), delays: number[][] = asked.map(() => []), endHere = asked.map(() => 0), overBefore = asked.map(() => 0), lasts = new Float64Array(size).fill(Infinity), seen = new Int32Array(asked.length).fill(-1);
  asked.forEach((step, at) => { place[step] = at; });
  yield* inChunks(size, (start, end) => { for (let index = start; index < end; index++) { for (let at = offsets[index]; at < offsets[index + 1]; at++) {
    const when = ends[at], own = place[steps[at]];
    if (Number.isNaN(when)) continue;
    asked.forEach((step, other) => { if (when < first[step]) before[other]++; });
    if (own < 0) continue;
    if (when < first[steps[at]] + (to - first[steps[at]]) / 4) early[own]++;
    if (seen[own] !== index) { seen[own] = index; delays[own].push(when - ends[offsets[index]]); }
  }
    const last = offsets[index + 1] - 1;
    if (last < offsets[index]) continue;
    asked.forEach((step, other) => { if (steps[last] === step) endHere[other]++; else if (ends[last] < first[step]) overBefore[other]++; });
    if (!Number.isNaN(ends[last])) lasts[index] = ends[last];
  } });
  // Until when none of such an export's cases had ended, a few aside; of a log that has all its cases some end from its start on.
  const fewOver = lasts.slice().sort()[Math.floor(HUNDRED * size)], soon = fewOver + TENTH * (to - fewOver);
  let overSoon = 0;
  for (const last of lasts) if (last > fewOver && last <= soon) overSoon++;
  const noneBefore = overSoon >= AT_ONCE * TENTH * size ? soon : -Infinity;
  let all = 0;
  for (const count of times) all += count;
  asked.forEach((step, at) => {
    const gone = first[step] - from, left = to - first[step], usual = delays[at].sort((a, b) => a - b)[Math.floor(delays[at].length / 2)];
    // Round QB: an export of the cases closed since February has none that was over before: what they end with is not new then.
    if (2 * endHere[at] >= delays[at].length && overBefore[at] < FEWEST) return;
    // Round LM-C355: nor is what such cases come to halfway.
    if (first[step] <= noneBefore) return;
    if (delays[at].length >= FEWEST && gone >= LATER * usual && times[step] * gone / left >= DUE && early[at] >= FROM_THE_START * times[step] / 4 && before[at] / gone >= PACE * (all - before[at] - times[step]) / left) since[step] = first[step];
  });
  return since;
}

/** The steps that are new, those most cases go through first. */
export function* newStepSlices({ table }: Pick<LogCases, "table">): Slices<NewStep[]> {
  const since = yield* newSinceSlices(table), { offsets, steps, ends } = table, size = offsets.length - 1, asked = Array.from(since.keys()).filter((step) => !Number.isNaN(since[step]));
  if (!asked.length) return [];
  const ids: number[][] = asked.map(() => []), of = asked.map(() => 0);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) asked.forEach((step, place) => {
    let through = false, later = false;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) { if (steps[at] === step) through = true; if (ends[at] >= since[step]) later = true; }
    if (through) ids[place].push(index);
    if (later) of[place]++;
  }); });
  return asked.map((step, place): NewStep => ({ step, since: since[step], ids: Int32Array.from(ids[place]), of: of[place] })).sort((a, b) => b.ids.length - a.ids.length).slice(0, TOLD);
}

/** Those no other finding of what changed names: "Since Sep 2025 30% of the cases go through “Second approval”, none before". */
export function newStepsBesides(items: readonly NewStep[], changes: LogChanges | null | undefined): NewStep[] {
  const named = new Set((changes ? [...changes.steps, ...changes.onward ?? [], ...changes.ends ?? []] : []).flatMap(({ deed }) => "step" in deed ? [deed.step] : []));
  for (const { deed } of changes?.whole ?? []) if (deed.kind === "through") named.add(deed.step);
  return items.filter(({ step }) => !named.has(step));
}

/** "“price_changed” is new since 23 Jul 2025: 1,669 of the 2,411 cases that went on since then have come to it." */
export const newStepSentence = ({ step, since, ids, of }: NewStep, names: readonly string[], clock: LogClock): ComparisonText[] =>
  [{ b: `“${names[step]}” is new since ${dayWords(clockDay(clock, since))}` }, `: ${ids.length === of ? `all ${of.toLocaleString("en-US")}` : `${ids.length.toLocaleString("en-US")} of the ${of.toLocaleString("en-US")}`} cases with anything done since then have come to it.`];

/** The cases that came to it, as a filter names them. */
export const newStepCases = ({ step }: NewStep, names: readonly string[]): string => `cases that go through “${names[step]}”`;

export function newStepTable(items: readonly NewStep[], names: readonly string[]): SheetTable {
  return {
    name: "New steps",
    columns: [{ header: "Step" }, { header: "First done", kind: "date" }, { header: "Cases through it", kind: "count" }, { header: "Cases with anything done since", kind: "count" }, { header: "Share", kind: "percent" }],
    rows: items.map(({ step, since, ids, of }) => [names[step], { date: since }, ids.length, of, ids.length / of]),
  };
}
