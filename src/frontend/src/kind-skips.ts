// Round LM-C255: who leaves out a step that is meant for some cases only.
//
// Loans of 400,000 or more need a second opinion. One of six clerks sends out two in five such offers without it, the
// others one in twenty-five: of all her cases that is one in fourteen, so the app said that “Second opinion” comes later
// “less often (13% of the times) than after the others (19%)”, which could be anything, and skipped-steps.ts asks only
// about steps that most cases do. So the cases a step is meant for are found first, by a column's values or the amount
// from which on it is done, and those who take a case on to the next step are held against each other among them.
import { errorsAmong } from "./chance";
import { kindColumns, NO_VALUE, saysOpinion } from "./case-columns";
import { sharesApart } from "./compare";
import type { FlatCases } from "./flat-cases";
import type { HandsNext } from "./hands-next";
import { bandWords, digits, fromWords, roundest } from "./number-bands";
import { caseKindSlices, leftOnKinds } from "./same-kinds";
import { inChunks, type Slices } from "./slices";
import { orderOf } from "./sorted";

/** Cases that do the step, those of the kind it is meant for and the others, and those one person has, at least. */
const FEWEST = 30, OF_ONE = 20;
/** Of all finished cases the step is done by fewer than this; of those it is meant for by so many at least, of the others by no more than this. */
const SOME_ONLY = 0.6, MEANT = 0.6, OTHERS = 0.03;
/** Values named for one kind at most, and those of a column looked at. */
const NAMED = 3, MOST_VALUES = 60;
/** So many cases just past the amount from which on it is done may lack the step where that makes it a far rounder one. */
const WITHOUT = 3;
/** By how much more often they leave it out, and how many times as often, as a finding. */
const MORE = 0.1, TIMES = 2;
/** Of the cases that went on without the step, how many may do it later all the same. */
const STILL_COMES = 0.5;
const MOST_STEPS = 100, MOST_PEOPLE = 400, TOLD = 2;

interface Kind { words: string; holds: Uint8Array; apart: number; }

/** `apart`: the systems and those outside, by their names in small letters. */
export function* kindSkipSlices(table: FlatCases, running: Uint8Array, apart: ReadonlySet<string>): Slices<HandsNext[]> {
  const { names, offsets, steps, ids, people, columns, amounts } = table, width = names.length, size = ids.length;
  if (!people || width < 3 || width > MOST_STEPS || people.names.length > MOST_PEOPLE || size < 4 * FEWEST) return [];
  const often = new Float64Array(width), seen = new Int32Array(width), over = Uint8Array.from(running, (state) => state ? 0 : 1);
  let finished = 0;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (over[index]) { finished++; for (let at = offsets[index]; at < offsets[index + 1]; at++) if (seen[steps[at]] !== index + 1) { seen[steps[at]] = index + 1; often[steps[at]]++; } } });
  const asked = names.map((_, step) => step).filter((step) => often[step] >= FEWEST && often[step] < SOME_ONLY * finished);
  if (!asked.length) return [];
  const values = kindColumns(columns, people.names).filter((column) => column.values.length <= MOST_VALUES && !column.late && !saysOpinion(column.label));
  // The cases by each amount, from the lowest up.
  const numbers: { label: string; last: Float64Array; order: ReturnType<typeof orderOf> }[] = [];
  for (const { label, last, likely, running: balance } of amounts?.columns ?? []) if (likely !== null && !balance) { numbers.push({ label, last, order: orderOf(last).filter((index) => over[index] && !Number.isNaN(last[index])) }); yield; }
  const found: (HandsNext & { weight: number })[] = [], staff = people.names.map((name) => !apart.has(name));
  for (const step of asked) {
    const does = new Uint8Array(size);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step) { does[index] = 1; break; } });
    const kind = meantFor(does);
    if (kind) { const item = yield* leftOutBy(step, does, kind); if (item) found.push(item); }
    yield;
  }
  return found.sort((a, b) => b.weight - a.weight).slice(0, TOLD).map(({ weight: _, ...item }) => item);

  /** Which cases do the step, and hardly any others. */
  function meantFor(does: Uint8Array): Kind | null {
    let best: Kind | null = null;
    const total = does.reduce((sum, own, index) => sum + (over[index] ? own : 0), 0);
    for (const { label, values: texts, of } of values) {
      const all = new Float64Array(texts.length), held = new Float64Array(texts.length);
      for (let index = 0; index < size; index++) if (over[index] && of[index] < texts.length && of[index] !== NO_VALUE) { all[of[index]]++; held[of[index]] += does[index]; }
      const own = texts.map((_, value) => value).filter((value) => all[value] > 0 && held[value] >= MEANT * all[value]);
      if (!own.length || own.length > NAMED) continue;
      const cases = own.reduce((sum, value) => sum + all[value], 0), done = own.reduce((sum, value) => sum + held[value], 0), others = finished - cases;
      take(done, cases, total - done, others, () => ({ words: `${label} ${own.map((value) => `“${texts[value]}”`).join(" or ")}`, holds: Uint8Array.from(of, (value) => own.includes(value) ? 1 : 0) }));
    }
    for (const { label, last, order } of numbers) {
      const done = order.reduce((sum, index) => sum + does[index], 0);
      let below = 0, place = -1, widest = 0;
      for (let at = 1; at < order.length; at++) {
        below += does[order[at - 1]];
        if (last[order[at]] === last[order[at - 1]]) continue;
        const gap = (done - below) / (order.length - at) - below / at;
        if (order.length - at >= FEWEST && gap > widest) { widest = gap; place = at; }
      }
      if (place < 0) continue;
      // Round LM-C260: a second look from 25,000 on was "€25,035.85 or more", the first case past it; and "25,050 or more" where the first one past it went without.
      const above = last[order[place]], between = (back: number) => roundest(last[order[Math.max(0, place - 1 - back)]], above, above) ?? above, near = between(0), round = between(WITHOUT);
      const from = digits(round) <= digits(near) - 2 ? round : near;
      while (place > 0 && last[order[place - 1]] >= from) place--;
      const held = order.subarray(place).reduce((sum, index) => sum + does[index], 0);
      take(held, order.length - place, total - held, finished - order.length + place, () => ({ words: `${label} ${bandWords(fromWords(from))}`, holds: Uint8Array.from(last, (value) => value >= from ? 1 : 0) }));
    }
    return best;

    function take(held: number, cases: number, elsewhere: number, others: number, make: () => Omit<Kind, "apart">): void {
      if (cases < 2 * FEWEST || others < FEWEST || held < MEANT * cases || elsewhere > OTHERS * others || held / cases - elsewhere / others <= (best?.apart ?? 0)) return;
      best = { ...make(), apart: held / cases - elsewhere / others };
    }
  }

  /** Who goes on without it among them more often than the others do. */
  function* leftOutBy(step: number, does: Uint8Array, { words, holds }: Kind): Slices<(HandsNext & { weight: number }) | null> {
    // What stands right before and after it the first time.
    const before = new Float64Array(width), after = new Float64Array(width), most = (counts: Float64Array) => counts.reduce((best, count, at) => at !== step && count > (best < 0 ? 0 : counts[best]) ? at : best, -1);
    yield* inChunks(size, (lower, upper) => { for (let index = lower; index < upper; index++) if (does[index] && holds[index] && over[index]) {
      let at = offsets[index];
      while (steps[at] !== step) at++;
      if (at > offsets[index]) before[steps[at - 1]]++;
      if (at + 1 < offsets[index + 1]) after[steps[at + 1]]++;
    } });
    const from = most(before), to = most(after);
    if (from < 0 || to < 0 || from === to) return null;
    const cases: number[] = [], without: number[] = [], places: [number[], number[]] = [[], []];
    let later = 0;
    yield* inChunks(size, (lower, upper) => { for (let index = lower; index < upper; index++) if (holds[index] && over[index]) {
      let first = -1, at = offsets[index], did = false;
      for (; at < offsets[index + 1] && steps[at] !== to; at++) { if (steps[at] === from) first = at; did ||= steps[at] === step; }
      if (at === offsets[index + 1] || first < 0) continue;
      cases.push(index); without.push(did ? 0 : 1); places[0].push(at); places[1].push(first);
      if (!did && does[index]) later++;
    } });
    const left = without.reduce((sum, own) => sum + own, 0);
    if (!left || later > STILL_COMES * left) return null;
    const errors = errorsAmong(2 * people!.names.length * asked.length), likely: (HandsNext & { weight: number; told: Uint8Array })[] = [];
    // By whoever takes the case on, or did the step before.
    for (const at of places) {
      const doers = at.map((place) => people!.of[place]), all = new Float64Array(people!.names.length), lacking = new Float64Array(all.length);
      let every = 0, none = 0;
      doers.forEach((who, place) => { if (who < 0 || !staff[who]) return; every++; all[who]++; none += without[place]; lacking[who] += without[place]; });
      for (const [who, of] of all.entries()) {
        const times = lacking[who], others = { times: none - times, of: every - of }, gap = times / of - others.times / others.of;
        if (of < OF_ONE || others.of < OF_ONE || !(gap >= MORE && times / of >= TIMES * others.times / others.of) || !sharesApart(times, of, others.times, others.of, errors)) continue;
        likely.push({ step: from, then: to, skips: step, among: words, people: [{ name: people!.names[who], times, of }], others, weight: gap * of, told: Uint8Array.from(doers, (own) => own === who ? 1 : 0) });
      }
    }
    if (!likely.length) return null;
    const { told, ...first } = likely.reduce((best, item) => item.weight > best.weight ? item : best), did = Uint8Array.from(without), [{ times, of }] = first.people;
    for (const { count, of: kindOf } of yield* caseKindSlices(table, null)) { yield; if (leftOnKinds(told, did, times / of - first.others.times / first.others.of, { count, of: (at) => kindOf(cases[at]) }) === false) return null; }
    return { ...first, ids: Int32Array.from(cases.filter((_, place) => told[place] && did[place])).sort() };
  }
}
