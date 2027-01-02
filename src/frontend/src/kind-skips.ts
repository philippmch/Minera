// Round LM-C255: who leaves out a step that is meant for some cases only.
//
// Loans of 400,000 or more need a second opinion. One of six clerks sends out two in five such offers without it, the
// others one in twenty-five: of all her cases that is one in fourteen, so the app said that “Second opinion” comes later
// “less often (13% of the times) than after the others (19%)”, which could be anything, and skipped-steps.ts asks only
// about steps that most cases do. So the cases a step is meant for are found first, by a column's values or the amount
// from which on it is done, and those who take a case on to the next step are held against each other among them.
//
// Round SS: which cases leave it out, not only by whose work. An insurer's claims of 10,000 or more need a second approval; the six adjusters of one team send a third
// of theirs on without, those of the others none, and as no one of the six stands out nothing was said. Nor was it known whom the step is for, as a third of the
// large claims are refused and never come to where it is asked for: where no kind of case is found among all, it is looked for among those that came that far.
import { errorsAmong } from "./chance";
import { kindColumns, NO_VALUE, saysOpinion, type CaseColumn } from "./case-columns";
import { sharesApart } from "./compare";
import type { FlatCases } from "./flat-cases";
import { givenAfter } from "./given-late";
import type { HandsNext } from "./hands-next";
import { bandWords, digits, fromWords, roundest } from "./number-bands";
import { caseKindSlices, leftOnKinds } from "./same-kinds";
import { inChunks, type Slices } from "./slices";
import { orderOf } from "./sorted";
import { casesOfTable } from "./step-columns";
import type { Trace } from "./types";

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
/** Round TE: the part of the cases without the step that do another one, and that the others at least go without, for it to come in its place. */
const IN_ITS_PLACE = 0.9;
/** Round SS: the part of a step's cases that come to it from one other step, for that to be where it is decided. */
const COMES_FROM = 0.6;
/** Round SS: how much surer a kind of case must be than the person who leaves it out most, for it to be told instead. */
const SURER = 1.15;
/** Round SS: a kind of case that leaves it out in more than this part is one it is not meant for. */
const MOSTLY = 0.85;

interface Kind { label: string; words: string; holds: Uint8Array; apart: number; }

const amountGivenAfter = (traces: readonly Trace[], id: string) => { const [level, key] = id.split(/:(.*)/su); return level === "case" || level === "event" ? givenAfter(traces, { level, key }) : null; };

/**
 * Round ST: the columns whose values say what came of something on a case's way ("Result", "Decision"), which make no kind of case of their own, and after which steps they
 * came. One laboratory doctor of five leaves out the call to the ward in 45% of the critical results, the others never; nothing was said of it, as nobody knew whom the call is for.
 */
function foundOnTheWay(columns: readonly (readonly [string, CaseColumn])[], traces: readonly Trace[], kinds: ReadonlySet<CaseColumn>): { column: CaseColumn; after: (step: number) => boolean }[] {
  return columns.flatMap(([id, column]) => {
    if (!id.startsWith("event:") || kinds.has(column) || column.values.length < 2 || column.values.length > MOST_VALUES || saysOpinion(column.label)) return [];
    const after = amountGivenAfter(traces, id);
    // One that stands in every row from the first on was filled in when all was over, or is not known to have been there before the step.
    return after ? [{ column, after }] : [];
  });
}

/** `apart`: the systems and those outside, by their names in small letters. */
export function* kindSkipSlices(table: FlatCases, running: Uint8Array, apart: ReadonlySet<string>): Slices<HandsNext[]> {
  const { names, offsets, steps, ids, people, columns, amounts } = table, width = names.length, size = ids.length;
  if (width < 3 || width > MOST_STEPS || size < 4 * FEWEST) return [];
  const staffed = people && people.names.length <= MOST_PEOPLE ? people : null;
  const often = new Float64Array(width), seen = new Int32Array(width), over = Uint8Array.from(running, (state) => state ? 0 : 1);
  let finished = 0;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (over[index]) { finished++; for (let at = offsets[index]; at < offsets[index + 1]; at++) if (seen[steps[at]] !== index + 1) { seen[steps[at]] = index + 1; often[steps[at]]++; } } });
  const asked = names.map((_, step) => step).filter((step) => often[step] >= FEWEST && often[step] < SOME_ONLY * finished);
  if (!asked.length) return [];
  const values = kindColumns(columns, people?.names ?? []).filter((column) => column.values.length <= MOST_VALUES && !column.late && !saysOpinion(column.label));
  // Round ST: and what was found out about a case on its way, for the steps that come after: the ward is called about a critical result.
  // The cases by each amount, from the lowest up.
  const traces = casesOfTable(table), findings = traces ? foundOnTheWay([...columns ?? []], traces, new Set(values)) : [], numbers: { label: string; /** Round SS: whether it is known only after a step: what is paid in the end is not what its approval was asked for. */ after: (step: number) => boolean; last: Float64Array; order: ReturnType<typeof orderOf> }[] = [];
  // Round SS: and by a number that each case has one of, whatever its name says ("Estimate").
  for (const { id, label, last, likely, added, running: balance } of amounts?.columns ?? []) if ((likely !== null || added === null) && !balance) { numbers.push({ label, after: (traces && amountGivenAfter(traces, id)) ?? (() => false), last, order: orderOf(last).filter((index) => over[index] && !Number.isNaN(last[index])) }); yield; }
  const found: (HandsNext & { weight: number })[] = [], staff = (staffed?.names ?? []).map((name) => !apart.has(name));
  for (const step of asked) {
    const does = new Uint8Array(size);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step) { does[index] = 1; break; } });
    const came = comeThere(step, does), kind = [meantFor(step, does, over, finished), came && meantFor(step, does, came.cases, came.count)].reduce((best, item) => item && !(best && best.apart >= item.apart) ? item : best, null);
    if (kind) { const item = yield* leftOutBy(step, does, kind); if (item) found.push(item); }
    yield;
  }
  return found.sort((a, b) => b.weight - a.weight).slice(0, TOLD).map(({ weight: _, ...item }) => item);

  /** Round SS: the finished cases that came to the step it mostly follows; null where that says nothing new. */
  function comeThere(step: number, does: Uint8Array): { cases: Uint8Array; count: number } | null {
    const before = new Float64Array(width);
    let all = 0, count = 0;
    for (let index = 0; index < size; index++) if (does[index] && over[index]) { let at = offsets[index]; while (steps[at] !== step) at++; all++; if (at > offsets[index]) before[steps[at - 1]]++; }
    const from = before.indexOf(Math.max(...before));
    if (before[from] < COMES_FROM * all || often[from] > 0.98 * finished) return null;
    const cases = new Uint8Array(size);
    for (let index = 0; index < size; index++) if (over[index]) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === from) { cases[index] = 1; count++; break; }
    return { cases, count };
  }

  /** Which of these cases do the step, and hardly any others. */
  function meantFor(step: number, does: Uint8Array, over: Uint8Array, finished: number): Kind | null {
    let best: Kind | null = null;
    const total = does.reduce((sum, own, index) => sum + (over[index] ? own : 0), 0);
    for (const { label, values: texts, of } of [...values, ...findings.filter(({ after }) => !after(step)).map(({ column }) => column)]) {
      const all = new Float64Array(texts.length), held = new Float64Array(texts.length);
      for (let index = 0; index < size; index++) if (over[index] && of[index] < texts.length && of[index] !== NO_VALUE) { all[of[index]]++; held[of[index]] += does[index]; }
      const own = texts.map((_, value) => value).filter((value) => all[value] > 0 && held[value] >= MEANT * all[value]);
      if (!own.length || own.length > NAMED) continue;
      const cases = own.reduce((sum, value) => sum + all[value], 0), done = own.reduce((sum, value) => sum + held[value], 0), others = finished - cases;
      take(done, cases, total - done, others, () => ({ label, words: `${label} ${own.map((value) => `“${texts[value]}”`).join(" or ")}`, holds: Uint8Array.from(of, (value) => own.includes(value) ? 1 : 0) }));
    }
    for (const { label, last, after, order: every } of numbers) {
      if (after(step)) continue;
      const order = every.filter((index) => over[index] === 1), done = order.reduce((sum, index) => sum + does[index], 0);
      let below = 0, place = -1, widest = 0;
      for (let at = 1; at < order.length; at++) {
        below += does[order[at - 1]];
        if (last[order[at]] === last[order[at - 1]]) continue;
        // Round SS: how sure it is, not how wide alone: of 120,000 claims the 34 dearest had it in 94%, by luck, and all of 10,000 or more in 89%.
        const gap = ((done - below) / (order.length - at) - below / at) * Math.sqrt(at * (order.length - at));
        if (order.length - at >= FEWEST && gap > widest) { widest = gap; place = at; }
      }
      if (place < 0) continue;
      // Round LM-C260: a second look from 25,000 on was "€25,035.85 or more", the first case past it; and "25,050 or more" where the first one past it went without.
      const above = last[order[place]], between = (back: number) => roundest(last[order[Math.max(0, place - 1 - back)]], above, above) ?? above, near = between(0), round = between(WITHOUT);
      const from = digits(round) <= digits(near) - 2 ? round : near;
      while (place > 0 && last[order[place - 1]] >= from) place--;
      const held = order.subarray(place).reduce((sum, index) => sum + does[index], 0);
      take(held, order.length - place, total - held, finished - order.length + place, () => ({ label, words: `${label} ${bandWords(fromWords(from))}`, holds: Uint8Array.from(last, (value) => value >= from ? 1 : 0) }));
    }
    return best;

    function take(held: number, cases: number, elsewhere: number, others: number, make: () => Omit<Kind, "apart">): void {
      if (cases < 2 * FEWEST || others < FEWEST || held < MEANT * cases || elsewhere > OTHERS * others || held / cases - elsewhere / others <= (best?.apart ?? 0)) return;
      best = { ...make(), apart: held / cases - elsewhere / others };
    }
  }

  /** Who goes on without it among them more often than the others do, or which of the cases do. */
  function* leftOutBy(step: number, does: Uint8Array, { label: meant, words, holds }: Kind): Slices<(HandsNext & { weight: number }) | null> {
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
    const errors = errorsAmong(2 * (staffed?.names.length ?? 0) * asked.length), likely: (HandsNext & { weight: number; told: Uint8Array })[] = [];
    // By whoever takes the case on, or did the step before.
    for (const at of staffed ? places : []) {
      const doers = at.map((place) => staffed!.of[place]), all = new Float64Array(staffed!.names.length), lacking = new Float64Array(all.length);
      let every = 0, none = 0;
      doers.forEach((who, place) => { if (who < 0 || !staff[who]) return; every++; all[who]++; none += without[place]; lacking[who] += without[place]; });
      for (const [who, of] of all.entries()) {
        const times = lacking[who], others = { times: none - times, of: every - of }, gap = times / of - others.times / others.of;
        if (of < OF_ONE || others.of < OF_ONE || !(gap >= MORE && times / of >= TIMES * others.times / others.of) || !sharesApart(times, of, others.times, others.of, errors)) continue;
        likely.push({ step: from, then: to, skips: step, among: words, people: [{ name: staffed!.names[who], times, of }], others, weight: gap * of, told: Uint8Array.from(doers, (own) => own === who ? 1 : 0) });
      }
    }
    const surely = ({ people: [{ times, of }], others }: HandsNext) => { const angle = (held: number, all: number) => 2 * Math.asin(Math.sqrt(held / all)); return (angle(times, of) - angle(others.times, others.of)) * Math.sqrt(of * others.of / (of + others.of)); };
    const byKind: (typeof likely[number] & { sure: number; label: string })[] = [], looked = values.reduce((sum, { values: texts }) => sum + texts.length, 0) * asked.length;
    for (const { label, values: texts, of: valueOf } of values) {
      if (label === meant) continue;
      const all = new Float64Array(texts.length), lacking = new Float64Array(texts.length);
      let every = 0, none = 0;
      cases.forEach((index, place) => { const value = valueOf[index]; if (value >= texts.length) return; every++; all[value]++; none += without[place]; lacking[value] += without[place]; });
      for (const [value, of] of all.entries()) {
        const times = lacking[value], others = { times: none - times, of: every - of }, gap = times / of - others.times / others.of;
        // A kind that (nearly) never has it is none the step is meant for: no stolen car is appraised.
        if (times > MOSTLY * of || of < OF_ONE || others.of < OF_ONE || !(gap >= MORE && times / of >= TIMES * others.times / others.of) || !sharesApart(times, of, others.times, others.of, errorsAmong(Math.max(1, looked)))) continue;
        const item = { step: from, then: to, skips: step, among: words, group: true as const, people: [{ name: `${label} “${texts[value]}”`, times, of }], others, weight: gap * of, told: Uint8Array.from(cases, (index) => valueOf[index] === value ? 1 : 0), label };
        byKind.push({ ...item, sure: surely(item) });
      }
      yield;
    }
    const person = likely.length ? likely.reduce((best, item) => item.weight > best.weight ? item : best) : null, kind = byKind.length ? byKind.reduce((best, item) => item.sure > best.sure ? item : best) : null, ofKind = kind !== null && (person === null || kind.sure >= SURER * surely(person));
    if (!person && !kind) return null;
    const { told, label: _, sure: __, ...first } = { label: undefined, sure: 0, ...(ofKind ? kind! : person!) }, did = Uint8Array.from(without), [{ times, of }] = first.people;
    for (const { label, count, of: kindOf } of yield* caseKindSlices(table, null)) { yield; if (ofKind && label === kind!.label) continue; if (leftOnKinds(told, did, times / of - first.others.times / first.others.of, { count, of: (at) => kindOf(cases[at]) }) === false) return null; }
    const instead = inItsPlace(step, cases, did);
    return { ...first, ...(instead === undefined ? {} : { instead }), ids: Int32Array.from(cases.filter((_, place) => told[place] && did[place])).sort() };
  }

  /**
   * Round TE: "“Credit check passed” usually comes before “Contract signed”: with Region “Nordics” it is left out in 23% of the cases" was of checks that failed: nobody had left them out. The step (nearly)
   * all cases without it do, and hardly any of the others.
   */
  function inItsPlace(step: number, cases: readonly number[], lacking: Uint8Array): number | undefined {
    const counts = [new Int32Array(width), new Int32Array(width)], all = [0, 0], last = new Int32Array(width).fill(-1);
    cases.forEach((index, place) => { all[lacking[place]]++; for (let at = offsets[index]; at < offsets[index + 1]; at++) if (last[steps[at]] !== place) { last[steps[at]] = place; counts[lacking[place]][steps[at]]++; } });
    let found: number | undefined;
    for (let other = 0; other < width; other++) if (other !== step && counts[1][other] >= IN_ITS_PLACE * all[1] && counts[0][other] <= (1 - IN_ITS_PLACE) * all[0] && (found === undefined || counts[1][other] - counts[0][other] > counts[1][found] - counts[0][found])) found = other;
    return found;
  }
}
