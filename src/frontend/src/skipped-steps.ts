// Round LM-C249: what comes of the cases that leave a step out.
//
// One technician closed two in five repairs without the test run, and 30% of those were opened again, 5% of the others:
// the app said that "Order closed" comes next more often after his work, and never that it is the missing test that
// brings the cases back. Each step that most cases do on their way to the next is looked at here: whether those that
// come there without it go on to some other step more often than those that did it.
//
// Small jobs need no second look, and one office works another way. So the cases without the step are held against
// those with it of the same kind, column by column, of the same months, and done by the same people (same-kinds.ts).
//
// Round LM-C261: a step half of the cases do is told of as well: of the applications turned down after a call to the
// applicant 23% came back as objections, of the others 63%, and a step fewer than 60% did counted as another way.
//
// Round LM-C263: patients who get no reminder miss 26% of their appointments, the others 7%, and nothing was said of it: whoever
// does not come never gets to the step that usually follows a reminder. Where a step is followed now by this and now by that, the
// cases are counted at whichever of these they come to (`branch`). And the other way round (`extra`): of the callers put through
// to somebody else 32% call again, 6% of those who are not: a step only some cases take on their way, and what comes of them.
import { RUNNING } from "./case-target";
import { NO_VALUE, saysOutcome } from "./case-columns";
import { errorsAmong } from "./chance";
import { sharesApart, type ComparisonText } from "./compare";
import type { SheetTable } from "./sheet-export";
import { FEWEST, UNFINISHED, type CasePeriods } from "./log-parts";
import { numbersOf } from "./number-list";
import type { LogCases } from "./over-time";
import { caseKindSlices, leftOnKinds } from "./same-kinds";
import { shareText } from "./share-words";
import { OWNER_KEY } from "./owner-key";
import { inChunks, type Slices } from "./slices";
import { firstTwin, twinWords } from "./step-twins";

/** Of the cases that come from `from` to `to`, those without `step` between or before (`without`) and the others (`rest`): how many go on to `then` later. */
export interface SkippedStep { step: number; from: number; to: number; then: number; twin?: number; without: { cases: number; held: number }; rest: { cases: number; held: number }; /** Round LM-C261: fewer than USUAL do the step: it is not left out, there are cases with and without it. */ half?: true; /** Round LM-C254: `then` comes right after `to`; that it comes at some time is said of the others half as often at least. */ straight?: true; /** Round LM-C254: a value nearly all of those without it have, and far fewer of the others: "Recruiter “Lena Vogt”". */ mostly?: { label: string; cases: number; /** Round LM-C255: whoever does `to` in most of them; `label` is their name then. */ by?: true }; /** Round LM-C263: `to` is one of several steps that follow on `step`, and `then` another of them: the cases are those that come to any of these. */ branch?: true; /** Round LM-C263: told of are those that did the step on their way to `to`, which only some do: they are `without` and `ids`, and those who did not are `rest`. */ extra?: true; /** Round LM-C264: the step comes between `to` and `then`, not before `to`. */ after?: true; /** The cases without it, by their places in the log. */ ids: Int32Array; }

const MOST_STEPS = 100, TOLD = 3;
/** Of the cases that come to the next step, those that did this one: most of them, or it is not left out but another way. */
const USUAL = 0.6;
/** Round LM-C261: or this part of them, where three times as many of those without it go on to the other step, and so many more of a hundred. */
const HALF = 0.25, HALF_WIDE = { times: 2.5, apart: 0.2 };
/** Cases that go on to a step for it to be asked about. */
const HOLDERS = 20;
/** What the others go on to half of the time comes anyway. */
const COMES_ANYWAY = 0.5;
/** Of the cases without a step, the share that did some other step there instead, which hardly any of the others do. */
const INSTEAD = 0.5;
/** Those without a step mostly have a value where this part of them does, and so many times as large a part as of the others. */
const MOSTLY = 0.8, TIMES_AS_LARGE = 2;
/** Round LM-C255: of whoever takes them on without it a smaller part says enough, where it is so many times as large: one of five handlers has three quarters of the claims paid unchecked. */
const MOSTLY_BY = 0.6, TIMES_AS_LARGE_BY = 3;
/** Cases that pass from one person to another at most, for the others to be theirs. */
const HANDED_ON = 0.1, NOBODY = -1;
/** Findings looked at more closely, people held to themselves, and the cases they must have. */
const CLOSER = 40, MOST_DOERS = 2000;

/** Round LM-C263: the steps that follow on a step this often are where it leads; without it at least so many go on to the one that usually follows, or it is a way of its own. */
const FOLLOWS = 0.03, SAME_WAY = 0.5;
/** Round LM-C264: of the cases with two steps, the part with them the other way round from which on neither comes before the other. */
const EITHER_WAY = 0.1;
/** Round LM-C263: what comes before the step could be done keeps it from being done: whoever cancels gets no reminder. So much of the time the step takes to come must have gone by. */
const TOO_SOON = 0.8;
/** Round LM-C263: a step on the way of some cases is one this part of them at most does; and where hardly any of the others go on to the further one, that is how the process is laid out. */
const SOME = 0.75, LAID_OUT = 0.01;
/** Round LM-C264: so it is where most of those with it go on and hardly any of the others: only a deposit that was paid is given back. A step after which most go on to another is the way there. And from what part on it is news that cases are given up after a step, though no others are. */
const MOST_GO = 0.5, HARDLY = 0.03, SOMETIMES = 0.1;
/** A case that somebody gave up. Not one that was refused: that follows on a review as much as an approval does. */
const GIVEN_UP = /cancel|withdr[ae]w|abandon|abort|storn|abgebrochen|abgesagt|zurückgezogen|annul|ingetrokken|anulow|desist/i;

/** Ten points or more and so many times as often: that a step is left out is told for what follows on it. Round LM-C263: 30% of the repairs without a test run fail again, 16% of the others, was less than twice. */
const TIMES = 1.6;
/** Round LM-C264: or so many times as often by eight points: 11% of the guests who paid no deposit never came, 2% of the others. */
const FAR = { times: 4, apart: 0.08 };
const byAs = (share: number, beside: number, { times, apart }: { times: number; apart: number }) => share >= times * beside && share - beside >= apart;
const wide = (share: number, beside: number) => byAs(share, beside, { times: TIMES, apart: 0.1 }) || byAs(share, beside, FAR), halfWide = (share: number, beside: number) => byAs(share, beside, HALF_WIDE) || byAs(share, beside, FAR);

interface Found extends SkippedStep { weight: number; along: Int32Array; skipped: Uint8Array; did: Uint8Array; }

export function* skippedStepSlices({ table, running }: Pick<LogCases, "table" | "running">, when: CasePeriods | null): Slices<SkippedStep[]> {
  const { names, offsets, steps, people, ends } = table, size = table.ids.length, width = names.length;
  if (width < 4 || width > MOST_STEPS || size < 4 * FEWEST) return [];
  // Of the cases started last only the quick ones are over (as in late-outcomes.ts).
  const open = when?.periods.map(() => [0, 0]);
  if (open) for (let index = 0; index < size; index++) if (when!.of[index] >= 0) { open[when!.of[index]][0]++; if (running[index] === RUNNING) open[when!.of[index]][1]++; }
  const asked = (index: number) => running[index] !== RUNNING && !(when && when.of[index] >= 0 && (when.recent?.[when.of[index]] || open![when.of[index]][1] > UNFINISHED * open![when.of[index]][0]));

  // How many cases come to each step first after each other, and what stands right before and after it then.
  const reached = new Int32Array(width), earlier = new Int32Array(width * width), prior = new Int32Array(width * width), next = new Int32Array(width * width), seen = new Int32Array(width), firsts: number[] = [];
  yield* inChunks(size, (start, stop) => { for (let index = start; index < stop; index++) {
    if (!asked(index)) continue;
    firsts.length = 0;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const step = steps[at];
      if (seen[step] === index + 1) continue;
      seen[step] = index + 1; reached[step]++;
      for (const other of firsts) earlier[other * width + step]++;
      if (at > offsets[index]) prior[step * width + steps[at - 1]]++;
      if (at + 1 < offsets[index + 1]) next[step * width + steps[at + 1]]++;
      firsts.push(step);
    }
  } });
  const most = (counts: Int32Array, step: number) => { let best = -1; for (let other = 0; other < width; other++) if (other !== step && counts[step * width + other] > (best < 0 ? 0 : counts[step * width + best])) best = other; return best; };

  const found: Found[] = [];
  let looked = 0;
  for (let step = 0; step < width; step++) {
    const from = most(prior, step), to = most(next, step);
    if (from < 0 || to < 0 || from === to) continue;
    const had = earlier[step * width + to], lacking = reached[to] - had;
    // Done after the next step instead, it is not left out.
    if (lacking < FEWEST || had < HALF * reached[to] || earlier[to * width + step] >= 0.5 * lacking) continue;
    // The cases on this way, whether each came without the step, and where it came to the next one.
    const along: number[] = [], skipped: number[] = [], arrived: number[] = [], between = [new Int32Array(width), new Int32Array(width)], mark = new Int32Array(width).fill(-1);
    yield* inChunks(size, (start, stop) => { for (let index = start; index < stop; index++) {
      if (!asked(index)) continue;
      let at = offsets[index], came = false, did = false;
      for (; at < offsets[index + 1] && steps[at] !== to; at++) { came ||= steps[at] === from; did ||= steps[at] === step; }
      if (at === offsets[index + 1] || !came) continue;
      for (let place = offsets[index]; place < at; place++) if (mark[steps[place]] !== index) { mark[steps[place]] = index; between[did ? 0 : 1][steps[place]]++; }
      along.push(index); skipped.push(did ? 0 : 1); arrived.push(at);
    } });
    const without = skipped.reduce((sum, own) => sum + own, 0), rest = along.length - without;
    if (without < FEWEST || rest < FEWEST || without > (1 - HALF) * along.length) continue;
    const half = without > (1 - USUAL) * along.length;
    if (names.some((_, other) => other !== step && between[1][other] >= INSTEAD * without && between[0][other] / rest <= 0.5 * between[1][other] / without)) continue;
    // What comes after the next step: of each side, and how soon.
    const held = [new Int32Array(width), new Int32Array(width)], right = [new Int32Array(width), new Int32Array(width)], after = new Float64Array(width), stamp = new Int32Array(width).fill(-1), before = new Int32Array(width);
    yield* inChunks(along.length, (start, stop) => { for (let place = start; place < stop; place++) {
      const index = along[place], begin = arrived[place] + 1;
      if (begin < offsets[index + 1]) right[skipped[place]][steps[begin]]++;
      for (let at = begin; at < offsets[index + 1]; at++) {
        const then = steps[at];
        if (stamp[then] === place) continue;
        stamp[then] = place; held[skipped[place]][then]++; after[then] += at - begin;
        if (steps.subarray(offsets[index], begin).includes(then)) before[then]++;
      }
    } });
    const likely = names.map((_, then) => then).filter((then) => {
      const [others, own] = [held[0][then], held[1][then]];
      if (then === step || then === to || own + others < HOLDERS) return false;
      looked++;
      return others <= COMES_ANYWAY * rest && (half ? halfWide : wide)(own / without, others / rest);
    });
    // Round LM-C254: of the applicants nobody had phoned, 61% were turned down right after the first interview, 26% of the others; in the end more than
    // half of either were, so nothing was said of the call.
    const straight = !likely.length && !half;
    if (straight) likely.push(...names.map((_, then) => then).filter((then) => then !== step && then !== to && right[0][then] + right[1][then] >= HOLDERS && right[0][then] <= COMES_ANYWAY * rest && wide(right[1][then] / without, right[0][then] / rest)));
    if (!likely.length) continue;
    const [others, own] = straight ? right : held, gap = (then: number) => own[then] / without - others[then] / rest, widest = Math.max(...likely.map(gap));
    // Of steps that follow each other in the same cases ("Opened again", "Technician on site") the one that is new to them and comes first.
    const again = (then: number) => before[then] > 0.5 * (held[0][then] + held[1][then]) ? 1 : 0, soon = (then: number) => after[then] / (held[0][then] + held[1][then]);
    const [then] = likely.filter((other) => gap(other) >= 0.8 * widest).sort((a, b) => again(a) - again(b) || soon(a) - soon(b));
    const did = Uint8Array.from(along, (index, place) => { if (straight) return Number(arrived[place] + 1 < offsets[index + 1] && steps[arrived[place] + 1] === then); for (let at = arrived[place] + 1; at < offsets[index + 1]; at++) if (steps[at] === then) return 1; return 0; });
    found.push({ step, from, to, then, without: { cases: without, held: own[then] }, rest: { cases: rest, held: others[then] }, ...(straight ? { straight } : {}), ...(half ? { half } : {}), ids: numbersOf(Int32Array, along.filter((_, place) => skipped[place]), (index) => index),
      weight: gap(then) * without, along: Int32Array.from(along), skipped: Uint8Array.from(skipped), did });
    yield;
  }
  for (let step = 0; step < width; step++) if (!found.some((item) => item.step === step)) { const item = yield* branchAt(step); if (item) found.push(item); }
  for (let then = 0; then < width; then++) found.push(...yield* extraBefore(then));
  const errors = errorsAmong(Math.max(1, looked)), told: Found[] = [];
  const sure = found.filter(({ without, rest }) => sharesApart(without.held, without.cases, rest.held, rest.cases, errors)).sort((a, b) => Number(a.extra ?? false) - Number(b.extra ?? false) || b.weight - a.weight).filter(({ extra }, at, all) => all.slice(0, at).filter((other) => other.extra === extra).length < CLOSER), kinds = sure.length ? yield* caseKindSlices(table, when) : [];
  for (const item of sure) {
    if (told.filter(({ extra }) => extra === item.extra).length === TOLD) continue;
    // The same end, or the same cases, are told once.
    if (told.some((other) => other.then === item.then || overlap(other.ids, item.ids) >= 0.8)) continue;
    if (yield* onSameCases(item)) told.push(item);
    yield;
  }
  const whose = new Map<Found, SkippedStep["mostly"]>();
  for (const item of told) if (!item.extra) whose.set(item, (yield* mostlyOf(item)) ?? mostlyBy(item));
  return told.map((all) => { const { weight: _, along: _along, skipped: _skipped, did: _did, ...item } = all, mostly = whose.get(all), twin = firstTwin(table, item.then); return { ...item, ...(twin === undefined || twin === item.to || twin === item.step ? {} : { twin }), ...(mostly ? { mostly } : {}) }; });

  /** Round LM-C263: the step of those that follow on `step` that cases come to more often without it. */
  function* branchAt(step: number): Slices<Found | undefined> {
    // Round LM-C264: a deposit is paid before or after the confirmation goes out, which is then neither where it leads nor what it waits for.
    const beside = names.map((_, other) => other !== step && Math.min(earlier[step * width + other], earlier[other * width + step]) >= EITHER_WAY * (earlier[step * width + other] + earlier[other * width + step] || Infinity)), alone = (counts: Int32Array) => { const own = counts.slice(); beside.forEach((is, other) => { if (is) own[step * width + other] = 0; }); return most(own, step); };
    const from = alone(prior), to = alone(next);
    if (from < 0 || to < 0 || from === to || reached[step] < FEWEST) return undefined;
    // What hardly ever follows on a deposit is where those without one end: counted is what comes after any of the steps here, unless it leads to this one.
    const here = names.flatMap((_, other) => other === step || other === from || beside[other] ? [other] : []);
    const follows = names.map((_, other) => !here.includes(other) && earlier[other * width + step] < EITHER_WAY * (earlier[other * width + step] + earlier[step * width + other] || Infinity) && here.reduce((sum, own) => sum + next[own * width + other], 0) >= Math.max(HOLDERS / 2, FOLLOWS * reached[step]));
    if (follows.filter(Boolean).length < 2) return undefined;
    // Where each case leaves the step before it, whether it does this one, and which of those that follow it comes to, how much later.
    const cases: { index: number; at: number; did: boolean; went: number }[] = [], took: number[] = [];
    yield* inChunks(size, (start, stop) => { for (let index = start; index < stop; index++) {
      if (!asked(index)) continue;
      let at = offsets[index];
      while (at < offsets[index + 1] && steps[at] !== from) at++;
      const left = at;
      let did = false;
      for (at++; at < offsets[index + 1] && !follows[steps[at]]; at++) if (steps[at] === step) { if (!did) took.push(ends[at] - ends[left]); did = true; }
      if (at < offsets[index + 1]) cases.push({ index, at, did, went: ends[at] - ends[left] });
    } });
    const needs = TOO_SOON * middle(took), early = follows.map((is, other) => is && other !== to && middle(cases.filter(({ at, did }) => !did && steps[at] === other).map(({ went }) => went)) < needs);
    const kept = cases.filter(({ at }) => !early[steps[at]]), without = kept.filter(({ did }) => !did), rest = kept.length - without.length;
    if (without.length < FEWEST || rest < FEWEST || without.length > (1 - HALF) * kept.length) return undefined;
    const own = new Int32Array(width), others = new Int32Array(width), half = without.length > (1 - USUAL) * kept.length;
    for (const { at, did } of kept) (did ? others : own)[steps[at]]++;
    if (own[to] < SAME_WAY * without.length) return undefined;
    const gap = (then: number) => own[then] / without.length - others[then] / rest;
    const [then] = names.map((_, other) => other).filter((other) => {
      if (!follows[other] || other === to || early[other] || own[other] + others[other] < HOLDERS) return false;
      looked++;
      return (half ? halfWide : wide)(own[other] / without.length, others[other] / rest);
    }).sort((a, b) => gap(b) - gap(a));
    if (then === undefined) return undefined;
    return { step, from, to, then, branch: true, without: { cases: without.length, held: own[then] }, rest: { cases: rest, held: others[then] }, ...(half ? { half } : {}), ids: numbersOf(Int32Array, without, ({ index }) => index), weight: gap(then) * without.length,
      along: numbersOf(Int32Array, kept, ({ index }) => index), skipped: Uint8Array.from(kept, ({ did }) => Number(!did)), did: Uint8Array.from(kept, ({ at }) => Number(steps[at] === then)) };
  }

  /**
   * Round LM-C263: the steps some cases do before the one `then` mostly follows on, after which more of them go on to `then`.
   * Round LM-C264: or between the two: guests who are given another room complain in 38% of the stays, the others in 4%. Where so many
   * do that `then` mostly follows on that very step, the one before it is where the cases with and without it part.
   */
  function* extraBefore(then: number): Slices<Found[]> {
    const usual = most(prior, then), out: Found[] = [];
    if (usual < 0 || reached[then] < HOLDERS || reached[usual] < 2 * FEWEST) return out;
    out.push(...yield* extraAt(then, usual));
    const ahead = most(prior, usual);
    if (ahead >= 0 && ahead !== then && reached[usual] <= SOME * reached[ahead]) out.push(...yield* extraAt(then, ahead, usual));
    return out;
  }

  /** Of the cases that come to `to`, each step done before it, or after it and before `then` (`only`: this one alone), and how many go on to `then` with it and without. */
  function* extraAt(then: number, to: number, only?: number): Slices<Found[]> {
    const along: number[] = [], went: number[] = [], done: number[] = [], when: number[] = [], long: number[] = [], from = [0], mark = new Int32Array(width).fill(-1), had = new Int32Array(2 * width), held = new Int32Array(2 * width);
    yield* inChunks(size, (start, stop) => { for (let index = start; index < stop; index++) {
      if (!asked(index)) continue;
      let at = offsets[index];
      while (at < offsets[index + 1] && steps[at] !== to) at++;
      if (at === offsets[index + 1] || steps.subarray(offsets[index], at).includes(then)) continue;
      const comes = steps.subarray(at + 1, offsets[index + 1]).indexOf(then), on = Number(comes >= 0), stop = on ? at + 1 + comes : offsets[index + 1];
      // A step done before and after it is one done before.
      for (let place = offsets[index]; place < stop; place++) if (mark[steps[place]] !== index) { const own = steps[place] + (place > at ? width : 0); mark[steps[place]] = index; had[own]++; held[own] += on; done.push(own); when.push(ends[place] - ends[at]); }
      long.push(ends[Math.min(stop, offsets[index + 1] - 1)] - ends[at]); along.push(index); went.push(on); from.push(done.length);
    } });
    const all = went.reduce((sum, own) => sum + own, 0), out: Found[] = [];
    for (let key = 0; key < 2 * width; key++) {
      const step = key % width, after = key >= width, own = had[key], rest = along.length - own, others = all - held[key];
      if (step === to || step === then || only !== undefined && !(after && step === only) || own < FEWEST || rest < FEWEST || own > SOME * along.length || all < HOLDERS) continue;
      looked++;
      // Round LM-C264: all orders that customers cancel were on back-order. That a case is given up only after a step is laid out in no process.
      const givenUp = GIVEN_UP.test(names[then]) && held[key] >= SOMETIMES * own;
      if (!givenUp && others < Math.max(2, LAID_OUT * rest) || others > COMES_ANYWAY * rest || !wide(held[key] / own, others / rest) || held[key] >= MOST_GO * own && (after || others <= HARDLY * rest)) continue;
      if (after) {
        // A visit that was cancelled soon had no time for the step, nor for what comes later: only cases that went on as long are asked.
        const needs = TOO_SOON * middle(when.filter((_, place) => done[place] === key));
        let asLong = 0, came = 0;
        along.forEach((_, place) => { if (long[place] < needs) return; for (let at = from[place]; at < from[place + 1]; at++) if (done[at] === key) return; asLong++; came += went[place]; });
        if (asLong < FEWEST || !wide(held[key] / own, came / asLong)) continue;
      }
      const did = Uint8Array.from(along, (_, place) => { for (let at = from[place]; at < from[place + 1]; at++) if (done[at] === key) return 1; return 0; });
      out.push({ step, from: step, to, then, extra: true, ...(after ? { after: true as const } : {}), without: { cases: own, held: held[key] }, rest: { cases: rest, held: others }, ids: numbersOf(Int32Array, along.filter((_, place) => did[place]), (index) => index), weight: (held[key] / own - others / rest) * own, along: Int32Array.from(along), skipped: did, did: Uint8Array.from(went) });
      yield;
    }
    return out;
  }

  /** Round LM-C254: whose cases leave the step out, where they are nearly all of one kind, or in one person's hands. */
  function* mostlyOf({ along, skipped, without, rest }: Found): Slices<SkippedStep["mostly"]> {
    let found: SkippedStep["mostly"];
    const columns: { label: string; values: readonly string[]; of: ArrayLike<number> }[] = [...table.columns?.values() ?? []], mine = people && !columns.some(({ label }) => label === OWNER_KEY) ? ownersOf(along) : null;
    if (mine) columns.push({ label: OWNER_KEY, values: people!.spelled ?? people!.names, of: mine });
    for (const { label, values, of } of columns) {
      if (values.length < 2 || saysOutcome(label)) continue;
      yield;
      const own = new Int32Array(values.length), beside = new Int32Array(values.length);
      along.forEach((index, place) => { const value = of[index]; if (value !== (of === mine ? NOBODY : NO_VALUE) && value < values.length) (skipped[place] ? own : beside)[value]++; });
      for (const [value, cases] of own.entries()) if (cases >= MOSTLY * without.cases && cases > (found?.cases ?? 0) && cases * rest.cases >= TIMES_AS_LARGE * beside[value] * without.cases) found = { label: `${label} “${values[value]}”`, cases };
    }
    return found;
  }

  /** Round LM-C255: who does the next step in most of the cases that come to it without this one. */
  function mostlyBy({ along, skipped, to, without, rest, branch }: Found): SkippedStep["mostly"] {
    if (!people || branch) return undefined;
    const own = new Float64Array(people.names.length), beside = new Float64Array(own.length);
    along.forEach((index, place) => { let at = offsets[index]; while (steps[at] !== to) at++; const who = people.of[at]; if (who >= 0) (skipped[place] ? own : beside)[who]++; });
    const who = own.reduce((best, cases, at) => cases > own[best] ? at : best, 0), cases = own[who];
    return cases >= MOSTLY_BY * without.cases && cases * rest.cases >= TIMES_AS_LARGE_BY * beside[who] * without.cases && cases < rest.cases + without.cases ? { label: (people.spelled ?? people.names)[who], cases, by: true } : undefined;
  }

  /** Who has each of these cases from start to end, by its place in the log; null where cases mostly pass from one to another. */
  function ownersOf(along: Int32Array): Int32Array | null {
    const own = new Int32Array(size).fill(NOBODY);
    let several = 0;
    for (const index of along) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const who = people!.of[at];
      if (who < 0 || who === own[index]) continue;
      if (own[index] !== NOBODY) { several++; own[index] = NOBODY; break; }
      own[index] = who;
    }
    return several <= HANDED_ON * along.length ? own : null;
  }

  /** Whether the cases without the step still go on otherwise than the others of the same kind, and of the same people. */
  function* onSameCases({ along, skipped, did, without, rest, from, to, extra, branch }: Found): Slices<boolean> {
    const gap = without.held / without.cases - rest.held / rest.cases;
    for (const { count, of } of kinds) { yield; if (!leftOnKinds(skipped, did, gap, { count, of: (at) => of(along[at]) })) return false; }
    if (!people || people.names.length > MOST_DOERS) return true;
    // Who hardly ever does it is held against nobody, which says nothing against it.
    for (const own of extra ? [to] : branch ? [from] : [from, to]) {
      yield;
      const who = Array.from(along, (index) => { let at = offsets[index]; while (steps[at] !== own) at++; return 1 + people.of[at]; });
      if (leftOnKinds(skipped, did, gap, { count: people.names.length + 1, of: (at) => who[at] }) === false) return false;
    }
    return true;
  }
}

const middle = (values: number[]): number => values.length ? values.sort((a, b) => a - b)[values.length >> 1] : NaN;

/** The part of the shorter list that is in the longer one as well; both in order. */
function overlap(a: Int32Array, b: Int32Array): number {
  let both = 0;
  for (let one = 0, other = 0; one < a.length && other < b.length;) { if (a[one] === b[other]) both++; if (a[one] <= b[other]) one++; else other++; }
  return both / Math.max(1, Math.min(a.length, b.length));
}

/** "Where “Test run” is left out before “Order closed”, 30% of the cases go on to “Order reopened”, otherwise 5%." */
export function skippedStepSentence({ step, to, then, twin, without, rest, straight, half, mostly, branch, extra, after }: Omit<SkippedStep, "ids">, names: readonly string[]): ComparisonText[] {
  // Round LM-C263: whoever is called, or put through, has the step; whoever is not has none that was left out.
  if (extra) return [{ b: `${shareText(without.held, without.cases)} of the cases with “${names[step]}”` }, ` ${after ? "after" : "before"} “${names[to]}” go on to `, { b: twinWords(names, then, twin) }, `, ${rest.held ? shareText(rest.held, rest.cases) : "none"} of those without it.`];
  if (branch) return half ? ["Without ", { b: `“${names[step]}”` }, `, ${shareText(without.held, without.cases)} of the cases go on to `, { b: twinWords(names, then, twin) }, `, with it ${rest.held ? shareText(rest.held, rest.cases) : "none"}.`, ...mostlyWords(without, mostly, names[to])]
    : ["Where ", { b: `“${names[step]}” is left out` }, `, ${shareText(without.held, without.cases)} of the cases go on to `, { b: twinWords(names, then, twin) }, `, otherwise ${rest.held ? shareText(rest.held, rest.cases) : "none"}.`, ...mostlyWords(without, mostly, names[to])];
  if (half) return ["Without ", { b: `“${names[step]}”` }, ` before “${names[to]}”, ${shareText(without.held, without.cases)} of the cases go on to `, { b: twinWords(names, then, twin) }, `, with it ${rest.held ? shareText(rest.held, rest.cases) : "none"}.`, ...mostlyWords(without, mostly, names[to])];
  return ["Where ", { b: `“${names[step]}” is left out` }, ` before “${names[to]}”, ${shareText(without.held, without.cases)} of the cases go ${straight ? "straight on" : "on"} to `, { b: twinWords(names, then, twin) }, `, otherwise ${rest.held ? shareText(rest.held, rest.cases) : "none"}.`,
    ...mostlyWords(without, mostly, names[to])];
}

/** " In 80% of the 119 cases without it, …": whose they mostly are. */
const mostlyWords = (without: SkippedStep["without"], mostly: SkippedStep["mostly"], to: string): ComparisonText[] => [
  ...(mostly?.by ? [` In ${shareText(mostly.cases, without.cases)} of the ${without.cases.toLocaleString("en-US")} cases without it, “${to}” is done by `, { b: mostly.label }, "."] : mostly ? [` ${mostly.cases === without.cases ? "All" : `${shareText(mostly.cases, without.cases)} of the`} ${without.cases.toLocaleString("en-US")} cases without it are with `, { b: mostly.label }, "."] : [])];

/** The cases that take a step only some do. */
export const extraStepCases = ({ step, to, after }: Pick<SkippedStep, "step" | "to" | "after">, names: readonly string[]): string => `cases with “${names[step]}” ${after ? "after" : "before"} “${names[to]}”`;

/** Round LM-C263: what comes of the cases that take a step only some do, beside those that do not. */
export const extraStepTable = (items: readonly SkippedStep[], names: readonly string[]): SheetTable => ({
  name: "What steps on the way lead to",
  columns: [{ header: "Step" }, { header: "Before or after" }, { header: "Go on to" }, { header: "Cases with it", kind: "count" }, { header: "Of them go on to it", kind: "count" }, { header: "Share", kind: "percent" }, { header: "Cases without it", kind: "count" }, { header: "Of them go on to it", kind: "count" }, { header: "Share", kind: "percent" }],
  rows: items.map(({ step, to, then, without, rest, after }) => [names[step], `${after ? "after" : "before"} “${names[to]}”`, names[then], without.cases, without.held, without.held / without.cases, rest.cases, rest.held, rest.held / rest.cases]),
});

export const skippedStepTable = (items: readonly SkippedStep[], names: readonly string[]): SheetTable => ({
  name: "What skipped steps lead to",
  columns: [{ header: "Step left out" }, { header: "Before" }, { header: "Go on to" }, { header: "Cases without it", kind: "count" }, { header: "Of them go on to it", kind: "count" }, { header: "Share", kind: "percent" }, { header: "Cases with it", kind: "count" }, { header: "Of them go on to it", kind: "count" }, { header: "Share", kind: "percent" }],
  rows: items.map(({ step, to, then, without, rest, straight, branch }) => [names[step], branch ? "" : names[to], `${names[then]}${straight ? " (right after it)" : ""}`, without.cases, without.held, without.held / without.cases, rest.cases, rest.held, rest.held / rest.cases]),
});
