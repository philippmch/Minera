// Round LM-C114: whom the cases wait for.
//
// The Resources table said how much each person does and how long the cases take that they had a hand in, which is long
// for whoever comes last in a long process and says nothing of them. What a manager asks is where a case lies: with the
// town hall for four weeks, with the grid operator for five, with one approver for three days and with the others for one.
// So the time of each case is given, piece by piece, to whoever does the step the piece ends with.
import { compareMedians, type SpanMeasure } from "./attribute-breakdown";
import { kindColumns } from "./case-columns";
import { alikeInSize, countsOfCases } from "./case-counts";
import type { ComparisonText } from "./compare";
import { helped, type HelpWanted } from "./finding-help";
import { itsDayWords, type ItsDay } from "./before-date";
import type { FlatCases } from "./flat-cases";
import { laidOutByName } from "./named-by-value";
import { handsNextSlices, type HandsNext } from "./hands-next";
import { kindSkipSlices } from "./kind-skips";
import { handsOverSlices } from "./hands-over";
import { leastGap } from "./least-gap";
import type { LogCases } from "./over-time";
import { pairedStarts, workName } from "./paired-steps";
import { shareText } from "./share-words";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { middleOf } from "./timing-overview";
import { ascending, inOrder } from "./sorted";
import { namedWithUnit } from "./unit-words";
import { waitSteps } from "./waiting-steps";

/**
 * Calls `visit` for every piece of a finished case's time, with the place of the event it ends with, and how much of it the
 * case waited for that step to start. Round LM-C174: all of it where the log knows no starts; NaN for the step a case
 * starts with, which nothing waits for. A recovery room was said to keep patients waiting for as long as it looked after them.
 * Round OQ: all of it too where the step is a wait by its name, "Waiting for doctor" from 14:05 to 15:20.
 */
export function* caseWaitPieces({ offsets, steps, names, ends, starts, ids }: FlatCases, running: Uint8Array, measure: SpanMeasure, visit: (event: number, seconds: number, waited: number) => void): Slices<void> {
  const waits = starts && waitSteps(names);
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) {
    if (running[index]) continue;
    let until = NaN;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const end = ends[at];
      if (Number.isNaN(end)) continue;
      const first = Number.isNaN(until);
      if (first) { until = starts && starts[at] < end ? starts[at] : end; if (until === end) continue; }
      const seconds = Math.max(0, measure(until, Math.max(until, end)));
      visit(at, seconds, waits && waits[steps[at]] ? seconds : first ? NaN : starts && starts[at] < end ? Math.min(seconds, starts[at] > until ? Math.max(0, measure(until, starts[at])) : 0) : seconds);
      until = Math.max(until, end);
    }
  } });
}

export interface StepWait { step: number; times: number; /** Seconds in all, and of the middle one. */ sum: number; typical: number; }
export interface ResourceWait { times: number; sum: number; typical: number; /** The steps waited for, the most time first. */ steps: readonly StepWait[]; /** Round LM-C174: the time of the cases that goes by while they work on them, where the log says when steps start. */ work?: { times: number; sum: number; typical: number }; }
/** Who keeps a step waiting longer than the others who do it: the slowest first. */
export interface SlowHands { step: number; people: readonly { name: string; typical: number; times: number }[]; others: number; /** Round LM-C136: the part of all the cases' time that goes by for that. */ lost?: number; /** Round LM-C139: it is the work itself that takes longer, not the wait for it: the times are those of the work. */ work?: true; /** Round LM-C206: found among the times of the work alone: with the waits before it nobody is behind. */ alone?: true; /** Round LM-C183: it is the wait after the step they do, not the one before it (hands-over.ts). */ after?: true; /** Round RB: nobody else does the step for cases with these values of a column: whether it is they or that kind of cases, the log cannot say. */ only?: { label: string; values: readonly string[]; /** Somebody stands in now and then. */ hardly?: true }; }
/** Round LM-C206: who gets the larger jobs of a step: the typical times and sizes (by the column `of`) of theirs and of the others'. */
export interface LargerJobs { step: number; name: string; typical: number; others: number; of: string; size: number; othersSize: number; work?: true; }
export interface ResourceWaits {
  /** The time of all finished cases (seconds), what of it goes by waiting for steps that name nobody, what of it is work on them (0 where the log knows no starts), and by the resource's name in small letters. */
  total: number; nobody: number; worked: number;
  of: ReadonlyMap<string, ResourceWait>;
  slow: readonly SlowHands[];
  /** Round LM-C206: whose work at a step takes longer (or is waited for longer) as they get the larger jobs. */
  larger?: readonly LargerJobs[];
  /** Round LM-C117: after whose work the cases go on otherwise than after the others' (hands-next.ts). */
  next: readonly HandsNext[];
}

/** Steps told of whose doers differ, people named for each. */
const STEPS_TOLD = 3, PEOPLE_TOLD = 3;
/** The part of all the cases' time that goes by for their being slower, at least. */
const LEAST_LOST = 0.003;
/** Round LM-C206: the part of all the work that goes by for their being slower at it, and how much longer it takes them. */
const LEAST_WORKED = 0.01, SLOWER = 1.2;
/** Round LM-C139: the part of somebody's longer times that must be left beside others who come from the same step, and the times of others to hold them against. */
const STAYS = 0.5, BESIDE = 5;
/** Round LM-C222: of somebody's times of a step, those at the moment of another step they are slow at, for the one wait to be told once. */
const SAME_MOMENT = 0.8;
/**
 * Round RB: each district's quotes are approved by its own person, one of whom takes 8 days, the others 3. Beside others with the same district
 * there is nobody, so nothing was said of the one place where these cases wait. Of so few values the part of their times that nobody else shares,
 * and how much longer theirs are than the others'.
 */
const THEIR_OWN = { values: 2, times: 0.9, longer: 1.5 };

function* waitsOf({ table: asRead, running }: Pick<LogCases, "table" | "running">, measure: SpanMeasure, apart: ReadonlySet<string>, systems: ReadonlySet<string>): Slices<ResourceWaits | null> {
  // Round LM-C217: the work between "Risk review started" and "Risk review finished" is no wait for whoever does it.
  const paired = asRead.starts || !asRead.people ? null : pairedStarts(asRead), table = paired ? { ...asRead, starts: paired } : asRead;
  const { people, steps, names } = table;
  if (!people) return null;
  const lists = new Map<number, number[]>(), waited = table.starts ? new Map<number, number[]>() : lists, working = new Map<number, number[]>(), workOn = new Map<number, number[]>(), width = names.length;
  const put = (map: Map<number, number[]>, key: number, seconds: number) => { const list = map.get(key); if (list) list.push(seconds); else map.set(key, [seconds]); };
  let total = 0, nobody = 0, worked = 0;
  yield* caseWaitPieces(table, running, measure, (at, seconds, wait) => {
    const who = people.of[at], work = seconds - (Number.isNaN(wait) ? 0 : wait);
    total += seconds; worked += work;
    if (who < 0) { nobody += seconds - work; return; }
    const key = who * width + steps[at];
    put(lists, key, seconds);
    if (waited === lists) return;
    if (!Number.isNaN(wait)) put(waited, key, wait);
    if (work > 0) { put(working, who, work); put(workOn, key, work); }
  });
  if (!(total > 0)) return null;
  const own = new Map<number, { all: Float64Array[]; steps: StepWait[] }>(), waitFor = (who: number, step: number, sorted: Float64Array) => {
    let entry = own.get(who);
    if (!entry) own.set(who, entry = { all: [], steps: [] });
    entry.all.push(sorted);
    entry.steps.push({ step, times: sorted.length, sum: sorted.reduce((sum, value) => sum + value, 0), typical: middleOf(sorted) });
  }, byStep = new Map<number, { who: number; sorted: Float64Array }[]>();
  let compared = 0;
  for (const [key, list] of lists) {
    const who = Math.floor(key / width), step = key % width, sorted = ascending(list);
    if (waited === lists) waitFor(who, step, sorted);
    // A robot's approvals in a second make no one slow, nor does what a customer takes.
    if (!apart.has(people.names[who])) { addTo(byStep, step, { who, sorted }); compared++; }
    yield;
  }
  if (waited !== lists) for (const [key, list] of waited) { waitFor(Math.floor(key / width), key % width, ascending(list)); yield; }
  const of = new Map<string, ResourceWait>();
  for (const who of new Set([...own.keys(), ...working.keys()])) {
    const { all, steps: done } = own.get(who) ?? { all: [], steps: [] }, sorted = all.length === 1 ? all[0] : inOrder(joined(all)), work = working.get(who);
    of.set(people.names[who], { times: sorted.length, sum: done.reduce((sum, item) => sum + item.sum, 0), typical: sorted.length ? middleOf(sorted) : 0, steps: done.sort((a, b) => b.sum - a.sum || a.step - b.step),
      ...(work ? { work: { times: work.length, sum: work.reduce((sum, value) => sum + value, 0), typical: middleOf(ascending(work)) } } : {}) });
    yield;
  }
  // Round LM-C219: three days until each ticket is closed by itself are three quarters of the time; who is slow at another step is held against the rest.
  const stepSums = new Float64Array(width);
  for (const [key, list] of lists) for (const seconds of list) stepSums[key % width] += seconds;
  const longest = stepSums.findIndex((sum) => sum >= 0.5 * total);
  const beside = (step: number) => longest >= 0 && longest !== step ? total - stepSums[longest] : total;
  const slow: (SlowHands & { weight: number })[] = [], larger: (LargerJobs & { weight: number })[] = [], found: { step: number; others: number; weight: number; people: { who: number; typical: number; times: number }[]; work?: true }[] = [];
  // Round LM-C206: the solar panels one crew mounts take 8 hours, the others' 6, after a wait of a week for either: beside that
  // week nobody was slow. The work by itself is held against the others' work, and must cost a part of all the work.
  const workByStep = new Map<number, { who: number; sorted: Float64Array }[]>();
  for (const [key, list] of workOn) { const who = Math.floor(key / width), step = key % width; if (!apart.has(people.names[who])) { addTo(workByStep, step, { who, sorted: ascending(list) }); compared++; } }
  for (const [step, doers, work] of [...[...byStep].map(([step, doers]) => [step, doers, false] as const), ...[...workByStep].map(([step, doers]) => [step, doers, true] as const)]) {
    if (doers.length < 2) continue;
    const longerOf = (among: typeof doers) => { const all = inOrder(joined(among.map(({ sorted }) => sorted))); return among.flatMap(({ who, sorted }) => { const found = compareMedians(all, sorted, leastGap(asRead), true, compared); return found && found.median > found.othersMedian ? [{ who, sorted, typical: found.median }] : []; }); };
    const longer = longerOf(doers);
    // Whoever gets the large jobs hid the one who takes half as long again for each piece.
    if (work && longer.length) longer.push(...longerOf(doers.filter(({ who }) => !longer.some((item) => item.who === who))));
    yield;
    const rest = doers.filter(({ who }) => !longer.some((item) => item.who === who)), others = middleOf(inOrder(joined(rest.map(({ sorted }) => sorted))));
    // Beside the ones who are quicker, all of the usual ones are slow: that is not told of them.
    const told = longer.filter(({ typical }) => typical > others);
    if (!told.length || !rest.length || told.length > rest.length + 1) continue;
    const weight = told.reduce((sum, { typical, sorted }) => sum + (typical - others) * sorted.length, 0);
    // Round LM-C115: two minutes more for a blood test, where visits take four hours, hold nothing up.
    if (weight < (work ? LEAST_WORKED * worked : LEAST_LOST * beside(step)) || work && told.every(({ typical }) => typical < SLOWER * others)) continue;
    found.push({ ...(work ? { work } as const : {}), step, others, weight, people: told.sort((a, b) => b.typical - a.typical).map(({ who, typical, sorted }) => ({ who, typical, times: sorted.length })) });
  }
  // Round LM-C139: whoever loses leads after the proposal, where the others lose them after the first call, is not slower
  // than they are: held against each other are the times from the same step. Where the work's own start is known, a wait
  // is no wait where the operation itself takes longer.
  // Round LM-C140: nor is a surgeon slow whose operations are all hips: held against each other are the cases of one kind,
  // column by column. Where nobody else has that kind it is the kind that takes longer, and Cases by attribute says so.
  // Round LM-C205: nor is a radiologist who is given the large scans: held against each other are the cases with as much to do.
  const typical = (lists: readonly number[][]) => middleOf(ascending(lists.flat()));
  if (found.length) {
    const { starts, offsets, columns } = table, counts = countsOfCases(table.amounts).flatMap(({ label, sizes }) => { const of = alikeInSize(sizes); return of ? [{ label, sizes, of }] : []; }), kinds = kindColumns(columns, people.names);
    interface Done { who: number[]; when: number[]; seconds: number[]; worked: number[]; before: number[]; cases: number[]; work: Map<number, number[]>; waited: Map<number, number[]>; }
    const asked = new Map(found.map(({ step }): [number, Done] => [step, { who: [], when: [], seconds: [], worked: [], before: [], cases: [], work: new Map(), waited: new Map() }]));
    let index = 0;
    yield* caseWaitPieces(table, running, measure, (at, seconds, wait) => {
      const step = asked.get(steps[at]), who = people.of[at];
      if (!step || who < 0 || apart.has(people.names[who])) return;
      while (offsets[index + 1] <= at) index++;
      step.who.push(who); step.when.push(starts && starts[at] < table.ends[at] ? starts[at] : table.ends[at]); step.seconds.push(seconds); step.worked.push(seconds - (Number.isNaN(wait) ? 0 : wait)); step.cases.push(index); step.before.push(at > offsets[index] ? steps[at - 1] : -1);
      if (starts && starts[at] < table.ends[at]) put(step.work, who, Math.max(0, measure(starts[at], table.ends[at])));
      if (starts && !Number.isNaN(wait)) put(step.waited, who, wait);
    });
    for (const { step, others, weight, people: told, work: onlyWork } of found) {
      if (onlyWork && slow.some((item) => item.step === step && item.work)) continue;
      const done = asked.get(step)!, { who, before, cases, work, waited } = done, seconds = onlyWork ? done.worked : done.seconds, slower = new Set(told.map((person) => person.who));
      const rest = (of: ReadonlyMap<number, number[]>) => [...of].flatMap(([doer, list]) => slower.has(doer) ? [] : [list]);
      const largerJobs = (person: (typeof told)[number], { label, sizes }: (typeof counts)[number]): (LargerJobs & { weight: number }) | null => {
        const own: number[] = [], usual: number[] = [];
        who.forEach((doer, at) => { const size = sizes[cases[at]]; if (size > 0) { if (doer === person.who) own.push(size); else if (!slower.has(doer)) usual.push(size); } });
        if (own.length < BESIDE || usual.length < BESIDE) return null;
        const size = typical([own]), othersSize = typical([usual]), done = work.get(person.who), theirs = rest(work), times = done && theirs.length ? { typical: typical([done]), others: typical(theirs) } : { typical: person.typical, others };
        if (size < LARGER * othersSize || times.typical < LARGER * times.others) return null;
        return { step, name: people.names[person.who], ...times, of: label, size, othersSize, ...(done && theirs.length ? { work: true } as const : {}), weight: (person.typical - others) * person.times };
      };
      let stays: readonly (typeof told)[number][] = told;
      // Round LM-C206: the counts first: whoever is no longer slow beside jobs of one size gets the larger ones, which Resources says.
      const byKind: { kindOf: (at: number) => number; count?: (typeof counts)[number]; column?: { label: string; values: readonly string[] } }[] = [...counts.map((count) => ({ kindOf: (at: number) => count.of[cases[at]], count })), { kindOf: (at) => before[at] }, ...kinds.map(({ of, label, values }) => ({ kindOf: (at: number) => of[cases[at]], column: { label, values } }))];
      stays = yield* notByTheirHours(stays, done, seconds, others);
      const only = new Map<number, NonNullable<SlowHands["only"]>>();
      for (const { kindOf, count, column } of byKind) {
        if (!stays.length) break;
        const held = stays;
        const strata = new Map<number, Map<number, number[]>>();
        yield* inChunks(who.length, (from, to) => { for (let at = from; at < to; at++) {
          let doers = strata.get(kindOf(at));
          if (!doers) strata.set(kindOf(at), doers = new Map());
          // A step without a start says nothing of the work.
          if (!onlyWork || seconds[at] > 0) put(doers, who[at], seconds[at]);
        } });
        stays = stays.filter((person) => {
          let beside = 0, alone = 0, hardly = false;
          const whose: number[] = [];
          for (const [kind, doers] of strata) {
            const own = doers.get(person.who), usual = own ? rest(doers) : [];
            if (own && usual.reduce((sum, list) => sum + list.length, 0) >= BESIDE) beside += own.length * (typical([own]) - typical(usual));
            else if (own) {
              // Two surgeons do all the hips, and for both they take long: that is the hips. So `rest`, which is without them, does not do here.
              const others = [...doers].reduce((sum, [who, list]) => who === person.who ? sum : sum + list.length, 0);
              if (others < BESIDE && others <= (1 - THEIR_OWN.times) * own.length) { alone += own.length; if (own.length >= BESIDE) { whose.push(kind); hardly ||= others > 0; } }
            }
          }
          if (beside >= STAYS * person.times * (person.typical - others)) return true;
          // A wait, not the work: who does the hips alone takes longer for them.
          const theirs = column && !onlyWork && !starts && alone >= THEIR_OWN.times * person.times && person.typical >= THEIR_OWN.longer * others && whose.length > 0 && whose.length <= THEIR_OWN.values && whose.every((kind) => kind < column.values.length);
          if (theirs && !only.has(person.who)) only.set(person.who, { label: column.label, values: whose.map((kind) => column.values[kind]), ...(hardly ? { hardly } : {}) });
          return theirs;
        });
        if (count) for (const person of held) if (!stays.includes(person) && !larger.some((other) => other.step === step && other.name === people.names[person.who])) { const found = largerJobs(person, count); if (found) larger.push(found); }
      }
      yield;
      // Somebody whose times differ beside others with the same cases is what is known: they alone are told of then.
      if (stays.some(({ who }) => !only.has(who))) stays = stays.filter(({ who }) => !only.has(who));
      if (!stays.length) continue;
      const own = stays.flatMap(({ who }) => only.get(who) ?? []);
      if (own.some(({ label }) => label !== own[0].label)) continue;
      const lost = stays.length === told.length ? weight : stays.reduce((sum, person) => sum + (person.typical - others) * person.times, 0);
      const worked = rest(work), usual = worked.length ? typical(worked) : NaN;
      const working = stays.flatMap((person) => { const own = work.get(person.who), took = own ? typical([own]) : NaN; return took - usual >= STAYS * (person.typical - others) ? [{ ...person, typical: took }] : []; });
      const inWork = working.length === stays.length;
      // Round LM-C174: a wait ends where the work starts, so its times are those until then.
      const waits = rest(waited), idle = waits.length ? typical(waits) : NaN, waiting = inWork || !waited.size ? stays : stays.flatMap((person) => { const own = waited.get(person.who), typically = own ? typical([own]) : NaN; return typically > idle ? [{ ...person, typical: typically }] : []; });
      if (!waiting.length) continue;
      slow.push({ step, weight: lost, others: inWork ? usual : waited.size ? idle : others, people: (inWork ? working : waiting).map(({ who, ...person }) => ({ name: people.names[who], ...person })), ...(inWork ? { work: true } as const : {}), ...(onlyWork ? { alone: true } as const : {}), ...(own.length ? { only: { label: own[0].label, values: [...new Set(own.flatMap(({ values }) => values))], ...(own.some(({ hardly }) => hardly) ? { hardly: true } as const : {}) } } : {}) });
      yield;
    }
    // Round LM-C222: "Additional info requested", written down as the review it is asked in begins, waits as long as that review by itself.
    slow.sort((a, b) => b.weight - a.weight);
    for (let one = slow.length - 1; one > 0; one--) {
      const own = asked.get(slow[one].step)!, whose = new Set(slow[one].people.map(({ name }) => name));
      const said = slow.slice(0, one).some((first) => {
        if (first.step === slow[one].step || first.work !== slow[one].work || !samePeople(first, slow[one])) return false;
        const done = asked.get(first.step)!, moments = new Set(done.cases.map((index, at) => `${index} ${done.when[at]}`)), at = [...own.who.keys()].filter((place) => whose.has(people.names[own.who[place]]));
        return at.filter((place) => moments.has(`${own.cases[place]} ${own.when[place]}`)).length >= SAME_MOMENT * at.length;
      });
      if (said) slow.splice(one, 1);
    }
  }
  /**
   * Round SR: "“Hardening” waits longer for Op 12 (typically 11 hours), Op 15 (11 hours), Op 09 (10 hours) and 15 more than for the others who do it (6.7 hours)": the
   * furnace is filled at 6:00, and the 18 are who has the early shift. So everybody's times are held against those of what is done at the same hour of the day, by
   * all others who do it then.
   */
  function* notByTheirHours<T extends { who: number; typical: number; times: number }>(told: readonly T[], { who, when }: { who: readonly number[]; when: readonly number[] }, seconds: readonly number[], others: number): Slices<readonly T[]> {
    const kept: T[] = [], byHour = Array.from({ length: 24 }, () => new Map<number, number[]>());
    yield* inChunks(who.length, (from, to) => { for (let at = from; at < to; at++) put(byHour[((Math.floor(when[at] / 3_600_000) % 24) + 24) % 24], who[at], seconds[at]); });
    for (const person of told) {
      yield;
      let beside = 0, held = 0;
      // The others here are the slower ones too, so what the hour explains is what is less than beside all of them at any hour.
      const gap = Math.min(person.typical - others, person.typical - typical(byHour.flatMap((doers) => [...doers].flatMap(([doer, list]) => doer === person.who ? [] : [list]))));
      for (const doers of byHour) {
        const own = doers.get(person.who), theirs = own ? [...doers].flatMap(([doer, list]) => doer === person.who ? [] : [list]) : [];
        if (!own || theirs.reduce((sum, list) => sum + list.length, 0) < BESIDE) continue;
        held += own.length; beside += own.length * (typical([own]) - typical(theirs));
      }
      // Nobody else works then: whether it is the hour or they, the log cannot say.
      if (held < 0.5 * person.times || beside >= STAYS * held * gap) kept.push(person);
    }
    return kept;
  }

  const later = yield* handsOverSlices({ table, running }, measure, apart, total);
  // Round LM-C255: that a step meant for some cases comes less often after one person's work is that they leave it out there.
  const leftOut = yield* kindSkipSlices(table, running, apart), next = (yield* handsNextSlices(table, running, apart, systems)).filter(({ then, people: [first], others }) => !laidOutByName(table.names[then], table.people?.names ?? [], first.times / first.of, others.times / others.of));
  return { total, nobody, worked, of, ...(larger.length ? { larger: larger.sort((a, b) => b.weight - a.weight).slice(0, LARGER_TOLD).map(({ weight: _, ...item }) => item) } : {}), next: [...leftOut, ...next.filter(({ then, skips, people }) => !leftOut.some((item) => (then === item.skips || skips === item.skips) && people.some(({ name }) => name === item.people[0].name)))], slow: [...slow.map(({ weight, ...item }) => ({ ...item, lost: weight / total })), ...later].sort((a, b) => b.lost - a.lost).slice(0, STEPS_TOLD) };
}

/** Round OW: added in place: a shop's 133,000 visitors at one step took 22 seconds, the list being copied for each. */
function addTo<T>(lists: Map<number, T[]>, key: number, item: T): void {
  const list = lists.get(key);
  if (list) list.push(item);
  else lists.set(key, [item]);
}

function joined(parts: readonly Float64Array[]): Float64Array {
  const all = new Float64Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { all.set(part, at); at += part.length; }
  return all;
}

const shared = sharedSlices<ResourceWaits | null>();
/** `apart`: the systems and those outside, whose times are not held against the staff's (names in small letters); `systems`: of them the systems, whose work may have to be done again. */
export const resourceWaitSlices = (cases: Pick<LogCases, "table" | "running">, measure: SpanMeasure, apart: readonly string[] = [], systems: readonly string[] = [], wanted?: HelpWanted): Slices<ResourceWaits | null> =>
  shared(cases.table, [measure, cases.running, [...apart].sort().join("\n"), [...systems].sort().join("\n")], () => {
    const own = () => waitsOf(cases, measure, new Set(apart), new Set(systems));
    // Round PD: by a helper also where some of them are no staff.
    return wanted ? helped("hands", { ...wanted, who: apart.length || systems.length ? { apart: [...apart].sort(), systems: [...systems].sort() } : null }, own) : own();
  });

/** How much larger somebody's jobs must be to be told of, and of how many people it is told. */
const LARGER = 1.3, LARGER_TOLD = 3;
/** Shares of the time a resource must have to be named, the first one and the next. */
const FIRST = 0.15, NEXT = 0.1, NAMED = 3;
/** Round LM-C150: four people with a quarter of the time each hold nothing up: the first must have this many times the share of the average one. */
const ABOVE_ALL = 1.25;
/** Round LM-C219: below so many times the quickest one's wait, those who share a step have about the same. */
const ALIKE = 1.5;
/** The part of the time spent waiting for someone that must go by before one of their steps for that one to be named. */
const MOST = 0.5;
const listed = (parts: readonly ComparisonText[][]): ComparisonText[] => parts.flatMap((part, at) => at ? [at === parts.length - 1 ? " and " : ", ", ...part] : part);

/** Round LM-C282: a resource's waits but those for the day a case names. */
function withoutItsDays(wait: ResourceWait | undefined, itsDays: readonly ItsDay[]): ResourceWait | undefined {
  if (!wait || !wait.steps.some(({ step }) => itsDays.some((item) => item.step === step))) return wait;
  const steps = wait.steps.filter(({ step }) => !itsDays.some((item) => item.step === step));
  return steps.length ? { ...wait, steps, times: steps.reduce((sum, { times }) => sum + times, 0), sum: steps.reduce((all, { sum }) => all + sum, 0), typical: steps[0].typical } : undefined;
}

/** "Of the time cases take, 24% goes by waiting for Mairie (typically 26 days each time), 21% for Client (10 days) and 17% for Enedis (31 days)." Null where the time is spread over many. */
export function longestWaitedSentence(waits: ResourceWaits, resources: readonly string[], names: readonly string[], duration: (seconds: number) => string, itsDays: readonly ItsDay[] = []): ComparisonText[] | null {
  const all = resources.flatMap((name) => { const wait = withoutItsDays(waits.of.get(name.trim().toLowerCase()), itsDays); return wait?.times ? [{ name, wait, share: wait.sum / waits.total }] : []; }).sort((a, b) => b.share - a.share);
  // Round LM-C282: the gates that scan a ticket keep nobody waiting until the evening of the performance.
  const days = itsDays.map((item) => ({ what: itsDayWords(item, names), sum: [...waits.of.values()].reduce((sum, { steps }) => sum + (steps.find((own) => own.step === item.step)?.sum ?? 0), 0) })).filter(({ sum }) => sum > 0);
  if (days.length) {
    const next = all.filter(({ share }) => share >= NEXT).slice(0, NAMED);
    return ["Of the time cases take, ", ...listed([...days.map(({ what, sum }, at): ComparisonText[] => [{ b: `${shareText(sum, waits.total)} ${at ? "" : "goes by waiting "}for ${what}` }]), ...next.map(({ name, wait, share }): ComparisonText[] => [`${shareText(share * waits.total, waits.total)} for `, { b: name }, ` (typically ${duration(wait.typical)} each time)`])]), "."];
  }
  if (all.length < 3 || all[0].share < Math.max(FIRST, ABOVE_ALL * all.reduce((sum, { share }) => sum + share, 0) / all.length)) return null;
  // Round LM-C219: nor do the five of a rental desk a sixth each, before the same step (the days until a car is fetched), though the assessor and the system have less.
  const same = all.filter(({ wait }) => wait.steps[0]?.step === all[0].wait.steps[0]?.step);
  const typical = same.map(({ wait }) => wait.steps[0].typical), alike = Math.max(...typical) < ALIKE * Math.min(...typical);
  if (same.length >= 3 && alike && all[0].share < ABOVE_ALL * same.reduce((sum, { share }) => sum + share, 0) / same.length) return null;
  // A batch user that matches invoices at night and pays them when they are due: the wait is the one for the payment.
  const long = ({ steps, sum, typical }: ResourceWait, each: string) => { const [top] = steps, one = steps.length > 1 && top.sum >= MOST * sum && duration(top.typical) !== duration(typical); return `(${one ? `before “${names[top.step]}” ` : ""}${each && "typically "}${duration(one ? top.typical : typical)}${each})`; };
  const [first, ...rest] = all.filter(({ share }) => share >= NEXT).slice(0, NAMED), share = (value: number) => shareText(value * waits.total, waits.total);
  return ["Of the time cases take, ", ...listed([
    [{ b: `${share(first.share)} goes by waiting for ${first.name}` }, ` ${long(first.wait, " each time")}`],
    ...rest.map((item): ComparisonText[] => [`${share(item.share)} for `, { b: item.name }, ` ${long(item.wait, "")}`]),
  ]), "."];
}

/** Round LM-C174: work on the cases below this share of their time is not told of. */
const WORKED = 0.03;
/** "Of the time cases take, 68% is work on them and 32% waiting. Most of the work is done by PACU (31% of the time, typically 75 minutes each time)." Null where the log knows no starts, or hardly any work. */
export function workedSentence({ total, worked, of }: ResourceWaits, resources: readonly string[], duration: (seconds: number) => string): ComparisonText[] | null {
  if (!(worked >= WORKED * total)) return null;
  const doers = resources.flatMap((name) => { const work = of.get(name.trim().toLowerCase())?.work; return work ? [{ name, work }] : []; }).sort((a, b) => b.work.sum - a.work.sum), [first] = doers, share = (seconds: number) => shareText(seconds, total);
  const most = doers.length > 2 && first.work.sum >= FIRST * total && first.work.sum >= ABOVE_ALL * doers.reduce((sum, { work }) => sum + work.sum, 0) / doers.length;
  return ["Of the time cases take, ", { b: `${share(worked)} is work on them` }, ` and ${share(total - worked)} waiting.`, ...(most ? [" The largest part of the work is that of ", { b: first.name }, ` (${share(first.work.sum)} of the time, typically ${duration(first.work.typical)} each time).`] : [])];
}

/** Whether two findings are of the same people: "“Claim approved” waits longer for R. Quist", and so does "“Claim rejected”". */
const samePeople = (a: SlowHands, b: SlowHands) => a.people.length === b.people.length && a.people.every(({ name }) => b.people.some((other) => other.name === name));

/** Round LM-C136: who keeps which steps waiting, a sentence for the same people at several steps: "R. Quist also keeps “Claim rejected” waiting longer (typically 5.8 days, the others 2 days)." */
export const slowHandsSentences = (...[slow, ...how]: Parameters<typeof slowHandsParts>): ComparisonText[][] => slowHandsParts(slow, ...how).map(({ text }) => text);
/** Round RB: the same with what each is about. */
export function slowHandsParts(slow: readonly SlowHands[], resources: readonly string[], names: readonly string[], duration: (seconds: number) => string): { text: ComparisonText[]; slow: SlowHands[] }[] {
  const out: { first: SlowHands; more: SlowHands[] }[] = [];
  for (const item of slow) { const same = item.people.length === 1 ? out.find(({ first }) => first.work === item.work && first.after === item.after && samePeople(first, item)) : undefined; if (same) same.more.push(item); else out.push({ first: item, more: [] }); }
  return out.map(({ first, more }) => ({ slow: [first, ...more], text: [...slowHandsSentence(first, resources, names, duration),
    ...(more.length ? [first.after ? ` So they do after ${listedText(more.map(({ step, people: [{ typical }], others }) => `“${names[step]}” (${duration(typical)}, after the others ${duration(others)})`))}.` : ` So does ${listedText(more.map(({ step, people: [{ typical }], others }) => `“${first.work ? workName(names, step) : names[step]}” (${duration(typical)}, the others ${duration(others)})`))}.`] : [])] }));
}
const listedText = (parts: readonly string[]) => parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0];

/**
 * "“Approved by manager” waits for Hayes (typically 2.9 days) and Imrie (2.8 days) longer than for the others who do it (1.3 days).",
 * "After “Enhanced check” by R. Quist (typically 4.3 days), the next step comes later than after the others who do it (1.6 days)."
 */
export function slowHandsSentence({ step, people, others, work, after, only }: SlowHands, resources: readonly string[], names: readonly string[], duration: (seconds: number) => string): ComparisonText[] {
  const shown = people.slice(0, PEOPLE_TOLD), more = people.length - shown.length, spelled = (name: string) => resources.find((resource) => resource.trim().toLowerCase() === name) ?? name;
  if (after) return [`After “${names[step]}” by `, ...listed([...shown.map(({ name, typical }, at): ComparisonText[] => [{ b: spelled(name) }, ` (${at ? "" : "typically "}${duration(typical)})`]), ...(more ? [[`${more} more`]] : [])]), ", ", { b: "the next step comes later" }, ` than after the others who do it (${duration(others)}).`];
  return [`“${work ? workName(names, step) : names[step]}” ${work ? "takes longer with" : "waits longer for"} `, ...listed([
    ...shown.map(({ name, typical }, at): ComparisonText[] => [{ b: spelled(name) }, ` (${at ? "" : "typically "}${duration(typical)})`]),
    ...(more ? [[`${more} more`]] : []),
  ]), ` than ${work ? "with" : "for"} the others who do it (${duration(others)}).${only ? ` ${only.hardly ? "Hardly anybody" : "Nobody"} else does it for cases with ${only.label} ${only.values.map((value) => `“${value}”`).join(" or ")}, so these may wait longer whoever does it.` : ""}`];
}

/** Round LM-C206: "“Installatie” takes longer with Ploeg Kees (typically 12 hours, the others 6.2 hours), who gets the larger ones: Aantal panelen is typically 24, the others 12." */
export function largerJobsSentence({ step, name, typical, others, of, size, othersSize, work }: LargerJobs, resources: readonly string[], names: readonly string[], duration: (seconds: number) => string): ComparisonText[] {
  const { name: column, say } = namedWithUnit(of), number = (value: number) => say(value.toLocaleString("en-US", { maximumFractionDigits: value < 100 ? 1 : 0 }));
  return [`“${work ? workName(names, step) : names[step]}” ${work ? "takes longer with" : "waits longer for"} `, { b: resources.find((resource) => resource.trim().toLowerCase() === name) ?? name }, ` (typically ${duration(typical)}, the others ${duration(others)}), who gets `, { b: "the larger ones" }, `: ${column} is typically ${number(size)}, with the others ${number(othersSize)}.`];
}
