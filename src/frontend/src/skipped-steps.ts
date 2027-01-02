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
import { numberList, numbersOf, placeList, type Numbers } from "./number-list";
import type { LogCases } from "./over-time";
import { caseKindSlices, leftOnKinds } from "./same-kinds";
import { shareText } from "./share-words";
import { OWNER_KEY } from "./owner-key";
import { inChunks, type Slices } from "./slices";
import { ascending } from "./sorted";
import { firstTwin, twinWords } from "./step-twins";
import { saidByWayBefore } from "./way-before";

/** Of the cases that come from `from` to `to`, those without `step` between or before (`without`) and the others (`rest`): how many go on to `then` later. */
export interface SkippedStep { step: number; from: number; to: number; then: number; twin?: number; without: { cases: number; held: number }; rest: { cases: number; held: number }; /** Round LM-C261: fewer than USUAL do the step: it is not left out, there are cases with and without it. */ half?: true; /** Round LM-C254: `then` comes right after `to`; that it comes at some time is said of the others half as often at least. */ straight?: true; /** Round LM-C254: a value nearly all of those without it have, and far fewer of the others: "Recruiter “Lena Vogt”". */ mostly?: { label: string; cases: number; /** Round LM-C255: whoever does `to` in most of them; `label` is their name then. */ by?: true }; /** Round LM-C263: `to` is one of several steps that follow on `step`, and `then` another of them: the cases are those that come to any of these. */ branch?: true; /** Round LM-C263: told of are those that did the step on their way to `to`, which only some do: they are `without` and `ids`, and those who did not are `rest`. */ extra?: true; /** Round LM-C264: the step comes between `to` and `then`, not before `to`. */ after?: true; /** Round LM-C278: only cases that come from `from` do the step at all: it is left out after that one. */ ofThose?: true; /** The cases without it, by their places in the log. */ ids: Int32Array; }

const MOST_STEPS = 100, TOLD = 3;
/** Of the cases that come to the next step, those that did this one: most of them, or it is not left out but another way. */
const USUAL = 0.6;
/** Round LM-C261: or this part of them, where three times as many of those without it go on to the other step, and so many more of a hundred. */
const HALF = 0.25, HALF_WIDE = { times: 2.5, apart: 0.2 };
/** Cases that go on to a step for it to be asked about. */
const HOLDERS = 20;
/** Round LM-C266: steps left out together at most, and the part of the cases without a step that had the one before it, or both were left out. */
const TOGETHER = 3, WITHOUT_BOTH = 0.5;
/** Round LM-C278: the part of the cases with a step that come from the one it belongs to, and of those the part that must do it. */
const BELONGS = 0.95, MANY_DO = 0.4;
/** Round RZ: the part of the cases without a step at a place that do it at another one, from which on it is not left out. */
const DONE_ELSEWHERE = 0.5;
/** What the others go on to half of the time comes anyway. */
const COMES_ANYWAY = 0.5;
/** Round SV: and what this part of them does later on, they do too. */
const NEARLY_ALL = 0.9;
/** Round SV: of the difference in who goes on to a step afterwards, the part that must be left where those who had done it before are counted as well. */
const NOT_ONLY_LATER = 0.5;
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
/** Round LM-C266: how often, beside those with a step, the others must come to what mostly follows on it. */
const AS_THEM = 0.5;
/** A case that somebody gave up. Not one that was refused: that follows on a review as much as an approval does. */
const GIVEN_UP = /cancel|withdr[ae]w|abandon|abort|storn|abgebrochen|abgesagt|zurückgezogen|annul|ingetrokken|anulow|desist/i;

/** Ten points or more and so many times as often: that a step is left out is told for what follows on it. Round LM-C263: 30% of the repairs without a test run fail again, 16% of the others, was less than twice. */
const TIMES = 1.6;
/** Round LM-C264: or so many times as often by eight points: 11% of the guests who paid no deposit never came, 2% of the others. */
const FAR = { times: 4, apart: 0.08 };
const byAs = (share: number, beside: number, { times, apart }: { times: number; apart: number }) => share >= times * beside && share - beside >= apart;
const wide = (share: number, beside: number) => byAs(share, beside, { times: TIMES, apart: 0.1 }) || byAs(share, beside, FAR), halfWide = (share: number, beside: number) => byAs(share, beside, HALF_WIDE) || byAs(share, beside, FAR);

interface Found extends SkippedStep { weight: number; along: Int32Array; skipped: Uint8Array; did: Uint8Array; }
/** Round SY: every building permit somebody objects to is decided by the committee: that is how permits go, and it kept from being told that one in four of them is refused, one in twenty of the others. */
const AS_A_RULE = 0.95;
const laidOut = ({ extra, without }: Found): boolean => extra === true && without.held >= AS_A_RULE * without.cases;

export function* skippedStepSlices({ table, running }: Pick<LogCases, "table" | "running">, when: CasePeriods | null): Slices<SkippedStep[]> {
  const { names, offsets, steps, people, ends } = table, size = table.ids.length, width = names.length;
  if (width < 4 || width > MOST_STEPS || size < 4 * FEWEST) return [];
  // Of the cases started last only the quick ones are over (as in late-outcomes.ts).
  const open = when?.periods.map(() => [0, 0]);
  if (open) for (let index = 0; index < size; index++) if (when!.of[index] >= 0) { open[when!.of[index]][0]++; if (running[index] === RUNNING) open[when!.of[index]][1]++; }
  // Round PJ: which they are once: every step asks it of all cases, up to three times.
  const those = numbersOf(Uint8Array, size, (_, index) => Number(running[index] !== RUNNING && !(when && when.of[index] >= 0 && (when.recent?.[when.of[index]] || open![when.of[index]][1] > UNFINISHED * open![when.of[index]][0])))), asked = (index: number) => those[index] === 1;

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

  // Round TB: and in how many of all cases, also those still open, each comes first before each other one: gone through anew for each two steps it took half the time of this finding.
  const inTurn = earlier.slice();
  yield* inChunks(size, (start, stop) => { for (let index = start; index < stop; index++) {
    if (asked(index)) continue;
    firsts.length = 0;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const step = steps[at];
      if (seen[step] === -index - 1) continue;
      seen[step] = -index - 1;
      for (const other of firsts) inTurn[other * width + step]++;
      firsts.push(step);
    }
  } });

  const found: Found[] = [];
  let looked = 0;
  for (let step = 0; step < width; step++) {
    const prev = most(prior, step), to = most(next, step);
    if (prev < 0 || to < 0 || prev === to) continue;
    const had = earlier[step * width + to];
    // Round LM-C278: a recheck is booked after an operation, and most visits have none: of all that come to "Paid" few have one, of those with an operation most.
    const owner = had < HALF * reached[to] ? belongsTo(step, to, had) : -1, reach = owner >= 0 ? earlier[owner * width + to] : reached[to], lacking = reach - had;
    // Done after the next step instead, it is not left out.
    if (lacking < FEWEST || had < HALF * reach || earlier[to * width + step] >= 0.5 * lacking) continue;
    const from = owner >= 0 ? owner : yield* sharedBefore(step, prev, to, lacking);
    // The cases on this way, whether each came without the step, and where it came to the next one.
    const along: number[] = [], skipped: number[] = [], arrived: number[] = [], between = [new Int32Array(width), new Int32Array(width)], mark = new Int32Array(width).fill(-1);
    yield* inChunks(size, (start, stop) => { for (let index = start; index < stop; index++) {
      if (!asked(index)) continue;
      let at = offsets[index], came = false, did = false;
      for (; at < offsets[index + 1] && steps[at] !== to; at++) { came ||= steps[at] === from; did ||= steps[at] === step; }
      if (at === offsets[index + 1] || !came) continue;
      // Paid for first and booked right after it, it is not left out.
      if (owner >= 0 && !did && steps.subarray(at, offsets[index + 1]).includes(step)) continue;
      for (let place = offsets[index]; place < at; place++) if (mark[steps[place]] !== index) { mark[steps[place]] = index; between[did ? 0 : 1][steps[place]]++; }
      along.push(index); skipped.push(did ? 0 : 1); arrived.push(at);
    } });
    const without = skipped.reduce((sum, own) => sum + own, 0), rest = along.length - without;
    if (without < FEWEST || rest < FEWEST || without > (1 - HALF) * along.length) continue;
    const half = without > (1 - USUAL) * along.length;
    if (names.some((_, other) => other !== step && between[1][other] >= INSTEAD * without && between[0][other] / rest <= 0.5 * between[1][other] / without)) continue;
    // What comes after the next step: of each side, and how soon.
    const held = [new Int32Array(width), new Int32Array(width)], right = [new Int32Array(width), new Int32Array(width)], after = new Float64Array(width), stamp = new Int32Array(width).fill(-1), before = new Int32Array(width), sooner = [new Int32Array(width), new Int32Array(width)];
    yield* inChunks(along.length, (start, stop) => { for (let place = start; place < stop; place++) {
      const index = along[place], begin = arrived[place] + 1;
      if (begin < offsets[index + 1]) right[skipped[place]][steps[begin]]++;
      for (let at = begin; at < offsets[index + 1]; at++) {
        const then = steps[at];
        if (stamp[then] === place) continue;
        stamp[then] = place; held[skipped[place]][then]++; after[then] += at - begin;
        for (let own = offsets[index]; own < begin; own++) if (steps[own] === then) { before[then]++; break; }
      }
      for (let at = offsets[index]; at < arrived[place]; at++) { const own = steps[at]; if (stamp[own] === place) continue; stamp[own] = place; sooner[skipped[place]][own]++; }
    } });
    const likely = names.map((_, then) => then).filter((then) => {
      const [others, own] = [held[0][then], held[1][then]];
      if (then === step || then === to || own + others < HOLDERS) return false;
      // Round SV: where an income is looked up at once, without papers, the appraisal is ordered after that and not before: "43% of the cases go on to “Appraisal ordered”, otherwise 3%" of a step all of them do.
      if ((own + sooner[1][then]) / without - (others + sooner[0][then]) / rest < NOT_ONLY_LATER * (own / without - others / rest)) return false;
      looked++;
      return others <= COMES_ANYWAY * rest && (half ? halfWide : wide)(own / without, others / rest);
    });
    // Round LM-C254: of the applicants nobody had phoned, 61% were turned down right after the first interview, 26% of the others; in the end more than
    // half of either were, so nothing was said of the call.
    const straight = !likely.length && !half;
    if (straight) likely.push(...names.map((_, then) => then).filter((then) => then !== step && then !== to && right[0][then] + right[1][then] >= HOLDERS && right[0][then] <= COMES_ANYWAY * rest && /* Round SV: nor one that is done before by most, as it goes on beside them, or that nearly all come to, only not at once. */ Math.max(sooner[0][then], held[0][then] - (NEARLY_ALL - COMES_ANYWAY) * rest) < COMES_ANYWAY * rest && wide(right[1][then] / without, right[0][then] / rest)));
    if (!likely.length) continue;
    const [others, own] = straight ? right : held, gap = (then: number) => own[then] / without - others[then] / rest, widest = Math.max(...likely.map(gap));
    // Of steps that follow each other in the same cases ("Opened again", "Technician on site") the one that is new to them and comes first.
    const again = (then: number) => before[then] > 0.5 * (held[0][then] + held[1][then]) ? 1 : 0, soon = (then: number) => after[then] / (held[0][then] + held[1][then]);
    const [then] = likely.filter((other) => gap(other) >= 0.8 * widest).sort((a, b) => again(a) - again(b) || soon(a) - soon(b));
    const did = Uint8Array.from(along, (index, place) => { if (straight) return Number(arrived[place] + 1 < offsets[index + 1] && steps[arrived[place] + 1] === then); for (let at = arrived[place] + 1; at < offsets[index + 1]; at++) if (steps[at] === then) return 1; return 0; });
    found.push({ step, from, to, then, without: { cases: without, held: own[then] }, rest: { cases: rest, held: others[then] }, ...(straight ? { straight } : {}), ...(half ? { half } : {}), ...(owner >= 0 ? { ofThose: true as const } : {}), ids: numbersOf(Int32Array, along.filter((_, place) => skipped[place]), (index) => index),
      weight: gap(then) * without, along: Int32Array.from(along), skipped: Uint8Array.from(skipped), did });
    yield;
  }
  for (let step = 0; step < width; step++) if (!found.some((item) => item.step === step)) { const item = yield* branchAt(step); if (item) found.push(item); }
  for (let then = 0; then < width; then++) found.push(...yield* extraBefore(then));
  const errors = errorsAmong(Math.max(1, looked)), told: Found[] = [];
  const sure = found.filter(({ without, rest }) => sharesApart(without.held, without.cases, rest.held, rest.cases, errors)).sort((a, b) => Number(a.extra ?? false) - Number(b.extra ?? false) || Number(laidOut(a)) - Number(laidOut(b)) || b.weight - a.weight).filter(({ extra }, at, all) => all.slice(0, at).filter((other) => other.extra === extra).length < CLOSER), kinds = sure.length ? yield* caseKindSlices(table, when) : [];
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

  /** Round LM-C278: the step (nearly) all cases with `step` had done, and many of those that come from there to `to` do: of several the one the fewest have; -1: none. */
  function belongsTo(step: number, to: number, had: number): number {
    let best = -1;
    for (let own = 0; own < width; own++) if (own !== step && own !== to && earlier[own * width + step] >= BELONGS * reached[step] && had >= MANY_DO * earlier[own * width + to] && (best < 0 || earlier[own * width + to] < earlier[best * width + to])) best = own;
    return best;
  }

  /**
   * Round LM-C266: the step before one that those without it did as well: whoever sends no proof has none approved either, and of the jobs with an approved
   * proof and those without all had been checked before. So 29% complaints about the ones and 5% about the others were held against each other nowhere.
   */
  function* sharedBefore(step: number, before: number, to: number, lacking: number): Slices<number> {
    let from = before;
    for (let tries = 0; tries < TOGETHER; tries++) {
      let came = 0;
      yield* inChunks(size, (start, stop) => { for (let index = start; index < stop; index++) {
        if (!asked(index)) continue;
        let there = false, at = offsets[index];
        for (; at < offsets[index + 1] && steps[at] !== to && steps[at] !== step; at++) there ||= steps[at] === from;
        if (there && at < offsets[index + 1] && steps[at] === to) came++;
      } });
      if (came >= WITHOUT_BOTH * lacking) return from;
      const earlierOne = most(prior, from);
      if (earlierOne < 0 || earlierOne === step || earlierOne === to) return before;
      from = earlierOne;
    }
    return before;
  }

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
    const came = { index: placeList(), at: placeList(), did: placeList(), went: numberList() }, took = numberList();
    yield* inChunks(size, (start, stop) => { for (let index = start; index < stop; index++) {
      if (!asked(index)) continue;
      let at = offsets[index];
      while (at < offsets[index + 1] && steps[at] !== from) at++;
      const left = at;
      let did = false;
      for (at++; at < offsets[index + 1] && !follows[steps[at]]; at++) if (steps[at] === step) { if (!did) took.push(ends[at] - ends[left]); did = true; }
      // Round TB: the share is of all that came to the step before, and some of them end there, which `width` stands for.
      if (left === offsets[index + 1]) continue;
      const over = at === offsets[index + 1];
      came.index.push(index); came.at.push(over ? width : steps[at]); came.did.push(Number(did)); came.went.push(over ? 0 : ends[at] - ends[left]);
    } });
    // Round PJ: in lists of numbers, `at` being the step they come to: an object for each of 600,000 cases and step took most of this finding's time.
    const cases = { index: came.index.all(), at: came.at.all(), did: came.did.all(), went: came.went.all() }, lacking = names.map((_, other) => follows[other] && other !== to ? numberList() : null);
    for (let place = 0; place < cases.at.length; place++) if (!cases.did[place]) lacking[cases.at[place]]?.push(cases.went[place]);
    const needs = TOO_SOON * middle(took), early = lacking.map((went) => went !== null && middle(went) < needs), kept = placeList(), without = placeList();
    let over = 0;
    for (let place = 0; place < cases.at.length; place++) if (!early[cases.at[place]]) { kept.push(place); if (!cases.did[place]) { without.push(cases.index[place]); over += Number(cases.at[place] === width); } }
    const rest = kept.length - without.length;
    if (without.length < FEWEST || rest < FEWEST || without.length > (1 - HALF) * kept.length) return undefined;
    // Round RZ: whoever cancels first and pays then, or whose vendor's invoice is entered after the receipt, has not left it out: "Where “Cancellation received” is
    // left out, 20% of the cases go on to “Second reminder”" was of these.
    let elsewhere = 0;
    for (const index of without.all()) if (steps.subarray(offsets[index], offsets[index + 1]).includes(step)) elsewhere++;
    if (elsewhere >= DONE_ELSEWHERE * (without.length - over)) return undefined;
    const all = kept.all();
    const own = new Int32Array(width + 1), others = new Int32Array(width + 1), half = without.length > (1 - USUAL) * kept.length;
    for (const place of all) (cases.did[place] ? others : own)[cases.at[place]]++;
    const onward = { without: without.length - own[width], rest: rest - others[width] };
    if (onward.without < FEWEST || onward.rest < FEWEST || own[to] < SAME_WAY * onward.without) return undefined;
    const gap = (then: number) => own[then] / without.length - others[then] / rest;
    const [then] = names.map((_, other) => other).filter((other) => {
      if (!follows[other] || other === to || early[other] || own[other] + others[other] < HOLDERS) return false;
      // Round SV: an income looked up at once comes before the appraisal, one proved on paper after it: all of them come to “Income verified”.
      if (earlier[step * width + other] >= NEARLY_ALL * reached[step]) return false;
      looked++;
      const apart = half ? halfWide : wide;
      return apart(own[other] / without.length, others[other] / rest) && apart(own[other] / onward.without, others[other] / onward.rest);
    }).sort((a, b) => gap(b) - gap(a));
    if (then === undefined) return undefined;
    return { step, from, to, then, branch: true, without: { cases: without.length, held: own[then] }, rest: { cases: rest, held: others[then] }, ...(half ? { half } : {}), ids: without.all(), weight: gap(then) * without.length,
      along: numbersOf(Int32Array, all, (place) => cases.index[place]), skipped: numbersOf(Uint8Array, all, (place) => 1 - cases.did[place]), did: numbersOf(Uint8Array, all, (place) => Number(cases.at[place] === then)) };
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
    // Round SY: nobody comes to the board but those somebody objected to and the halls, and it refuses most: that one in four of the permits with an objection is refused shows one step before that only.
    if (ahead >= 0 && ahead !== then && reached[usual] <= SOME * reached[ahead]) out.push(...yield* extraAt(then, ahead));
    return out;
  }

  /** Of the cases that come to `to`, each step done before it, or after it and before `then` (`only`: this one alone), and how many go on to `then` with it and without. */
  function* extraAt(then: number, to: number, only?: number): Slices<Found[]> {
    const cases = placeList(), onward = placeList(), arrived = placeList(), left = placeList(), mark = new Int32Array(width).fill(-1), had = new Int32Array(2 * width), held = new Int32Array(2 * width);
    yield* inChunks(size, (start, stop) => { for (let index = start; index < stop; index++) {
      if (!asked(index)) continue;
      const begin = offsets[index], end = offsets[index + 1];
      let at = begin, on = 0;
      while (at < end && steps[at] !== to && steps[at] !== then) at++;
      if (at === end || steps[at] === then) continue;
      let stop = at + 1;
      while (stop < end && steps[stop] !== then) stop++;
      if (stop < end) on = 1;
      // A step done before and after it is one done before.
      for (let place = begin; place < stop; place++) if (mark[steps[place]] !== index) { const own = steps[place] + (place > at ? width : 0); mark[steps[place]] = index; had[own]++; held[own] += on; }
      cases.push(index); onward.push(on); arrived.push(at); left.push(stop);
    } });
    const along = cases.all(), went = onward.all(), arrive = arrived.all(), leave = left.all();
    // Round PJ: where a case first does a step, on the side of `to` asked for (-1: not there). Looked up for the few steps that may be told, not kept for all events.
    const placeOf = (place: number, step: number, later: boolean) => { for (let at = offsets[along[place]]; at < leave[place]; at++) if (steps[at] === step) return at > arrive[place] === later ? at : -1; return -1; };
    /** Whether the cases without the step go on to what mostly follows on it as well. */
    const elsewhereAlike = (key: number) => {
      const step = key % width, later = key >= width, follows = new Int32Array(width), did = new Uint8Array(along.length);
      let own = 0, others = 0, rest = 0, onOwn = 0;
      along.forEach((index, place) => { const at = placeOf(place, step, later); if (at < 0) return; did[place] = 1; for (let next = at + 1; next < offsets[index + 1]; next++) if (steps[next] !== step && steps[next] !== then) { follows[steps[next]]++; break; } });
      const usual = follows.reduce((best, cases, other) => cases > follows[best] ? other : best, 0);
      along.forEach((index, place) => { let comes = 0; for (let at = arrive[place]; at < offsets[index + 1]; at++) if (steps[at] === usual) { comes = 1; break; } if (did[place]) { own++; onOwn += comes; } else { rest++; others += comes; } });
      return follows[usual] > 0 && others / rest >= AS_THEM * onOwn / own;
    };
    /** Round LM-C309: whether the step mostly comes after `then`: "100% of the cases with “cart” before “product_view” go on to “add_to_cart”" was of the few who see their cart before anything is in it. */
    const comesAfter = (step: number) => 2 * inTurn[then * width + step] > inTurn[then * width + step] + inTurn[step * width + then];
    const all = went.reduce((sum, own) => sum + own, 0), out: Found[] = [];
    for (let key = 0; key < 2 * width; key++) {
      const step = key % width, after = key >= width, own = had[key], rest = along.length - own, others = all - held[key];
      if (step === to || step === then || only !== undefined && !(after && step === only) || own < FEWEST || rest < FEWEST || own > SOME * along.length || all < HOLDERS) continue;
      looked++;
      yield;
      // Round LM-C324: "35% of the cases with “Call 1: No answer” go on to “Call 2: No answer”, 7% of those without it": the second is there only after a first that came to nothing.
      if (nextInNumber(names[step], names[then]) || comesAfter(step)) continue;
      // Round LM-C264: all orders that customers cancel were on back-order. That a case is given up only after a step is laid out in no process.
      const givenUp = GIVEN_UP.test(names[then]) && held[key] >= SOMETIMES * own;
      if (!givenUp && others < Math.max(2, LAID_OUT * rest) || others > COMES_ANYWAY * rest || !wide(held[key] / own, others / rest) || held[key] >= MOST_GO * own && (after || others <= HARDLY * rest)) continue;
      // Round LM-C266: only who is made an offer withdraws after it, and the others were turned down before: such a step is the way on, not something that happened to some.
      if (givenUp && others < Math.max(2, LAID_OUT * rest) && !elsewhereAlike(key)) continue;
      if (after) {
        // A visit that was cancelled soon had no time for the step, nor for what comes later: only cases that went on as long are asked.
        const when = numberList();
        for (let place = 0; place < along.length; place++) { const at = placeOf(place, step, after); if (at >= 0) when.push(ends[at] - ends[arrive[place]]); }
        const needs = TOO_SOON * middle(when);
        let asLong = 0, came = 0;
        for (let place = 0; place < along.length; place++) if (!(ends[Math.min(leave[place], offsets[along[place] + 1] - 1)] - ends[arrive[place]] < needs) && placeOf(place, step, after) < 0) { asLong++; came += went[place]; }
        if (asLong < FEWEST || !wide(held[key] / own, came / asLong)) continue;
      }
      const did = numbersOf(Uint8Array, along, (_, place) => Number(placeOf(place, step, after) >= 0));
      out.push({ step, from: step, to, then, extra: true, ...(after ? { after: true as const } : {}), without: { cases: own, held: held[key] }, rest: { cases: rest, held: others }, ids: along.filter((_, place) => did[place]), weight: (held[key] / own - others / rest) * own, along, skipped: did, did: Uint8Array.from(went) });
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
  function* onSameCases({ along, skipped, did, without, rest, step, from, to, extra, branch }: Found): Slices<boolean> {
    const gap = without.held / without.cases - rest.held / rest.cases;
    // Round LM-C278: a blood test is taken before operations alone, and it is after those that a recheck is booked, with a test and without.
    if (extra && saidByWayBefore(table, along, numbersOf(Int32Array, along, (index) => offsets[index] + steps.subarray(offsets[index], offsets[index + 1]).indexOf(to)), skipped, did, step)) return false;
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

const middle = (values: Numbers): number => values.length ? ascending(values.all())[values.length >> 1] : NaN;

/** The part of the shorter list that is in the longer one as well; both in order. */
function overlap(a: Int32Array, b: Int32Array): number {
  let both = 0;
  for (let one = 0, other = 0; one < a.length && other < b.length;) { if (a[one] === b[other]) both++; if (a[one] <= b[other]) one++; else other++; }
  return both / Math.max(1, Math.min(a.length, b.length));
}

const NUMBERED = /^(\D*)(\d+)(?!\d)/;
/** Whether two steps are the same thing done once and the next time ("Call 1: No answer", "Call 2: Booked"). */
export const nextInNumber = (one: string, other: string): boolean => { const [first, second] = [one, other].map((name) => NUMBERED.exec(name)); return Boolean(first && second && first[1] && first[1] === second[1] && Number(second[2]) === Number(first[2]) + 1); };

/** "Where “Test run” is left out before “Order closed”, 30% of the cases go on to “Order reopened”, otherwise 5%." */
export function skippedStepSentence({ step, to, then, twin, without, rest, straight, half, mostly, branch, extra, after, from, ofThose }: Omit<SkippedStep, "ids">, names: readonly string[]): ComparisonText[] {
  // Round LM-C263: whoever is called, or put through, has the step; whoever is not has none that was left out.
  if (extra) return [{ b: `${shareText(without.held, without.cases)} of the cases with “${names[step]}”` }, ` ${after ? "after" : "before"} “${names[to]}” go on to `, { b: twinWords(names, then, twin) }, `, ${rest.held ? shareText(rest.held, rest.cases) : "none"} of those without it.`];
  if (branch) return half ? ["Without ", { b: `“${names[step]}”` }, `, ${shareText(without.held, without.cases)} of the cases go on to `, { b: twinWords(names, then, twin) }, `, with it ${rest.held ? shareText(rest.held, rest.cases) : "none"}.`, ...mostlyWords(without, mostly, names[to])]
    : ["Where ", { b: `“${names[step]}” is left out` }, `, ${shareText(without.held, without.cases)} of the cases go on to `, { b: twinWords(names, then, twin) }, `, otherwise ${rest.held ? shareText(rest.held, rest.cases) : "none"}.`, ...mostlyWords(without, mostly, names[to])];
  const where = ofThose ? `after “${names[from]}”` : `before “${names[to]}”`;
  if (half) return ["Without ", { b: `“${names[step]}”` }, ` ${where}, ${shareText(without.held, without.cases)} of the cases go on to `, { b: twinWords(names, then, twin) }, `, with it ${rest.held ? shareText(rest.held, rest.cases) : "none"}.`, ...mostlyWords(without, mostly, names[to])];
  return ["Where ", { b: `“${names[step]}” is left out` }, ` ${where}, ${shareText(without.held, without.cases)} of the cases go ${straight ? "straight on" : "on"} to `, { b: twinWords(names, then, twin) }, `, otherwise ${rest.held ? shareText(rest.held, rest.cases) : "none"}.`,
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
  rows: items.map(({ step, from, to, then, without, rest, straight, branch, ofThose }) => [names[step], branch ? "" : ofThose ? `after ${names[from]}` : names[to], `${names[then]}${straight ? " (right after it)" : ""}`, without.cases, without.held, without.held / without.cases, rest.cases, rest.held, rest.held / rest.cases]),
});
