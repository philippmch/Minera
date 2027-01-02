// Round LM-C118: what comes of the cases that waited long.
//
// A firm's offers were declined twice as often where the hiring had taken over 45 days, and customers complained where their
// parcel was checked late: the app said where cases wait and which values go with what comes of them, never that the waiting
// itself does. Each step cases come to is looked at here by how long they took to it, from their start and from the step
// before it: whether those that took longer than some round time ("14 days") go on otherwise than the quicker ones.
//
// Large orders take longer and are cancelled more often, and so are those that went through one more check. So the late
// cases are held against the quick ones of the same kind, column by column, of the same months, and with the same steps
// behind them: what is told is what most of the difference is left of then.
//
// Round LM-C189: what comes of a case may stand in a column as well: a score or a result that is given with its last step. Replies that
// took over 8 hours were followed by a score under 3 in 70% of the ratings, the others in 6%, and the app had the score as the reason.
//
// Round OZ: what a customer thought of it is given after the last step wherever it stands. In a table with a row for each order the
// "review_score" is on all of its steps, and "Cases with review score under 3 take longer" was what the shop read of its late parcels.
//
// Round LM-C308: and whether somebody came at all: of the appointments booked more than two weeks ahead 38% have "No-show" "Yes", of the others 14%,
// in a table with no step but the two dates.
//
// Round LM-C269: and how long a step itself took, where the log has its start: of the callers who are in the queue for more than four
// minutes 41% hang up, of the others 5%. Only of a step that is a wait: work that takes long is mostly more work, and large print jobs go on
// to the finisher for their size.
import { NO_VALUE, saysWhether, type CaseColumn } from "./case-columns";
import { RUNNING, type TargetUnit } from "./case-target";
import { errorsAmong } from "./chance";
import { sharesApart, type ComparisonText } from "./compare";
import { FEWEST, UNFINISHED, type CasePeriods } from "./log-parts";
import { areYears, belowWords, fromWords } from "./number-bands";
import { clockWall, type LogClock } from "./log-clock";
import { numberList, numbersOf, placeList } from "./number-list";
import type { LogCases } from "./over-time";
import { caseKindSlices, leftOnKinds, saysWhatTheyThought } from "./same-kinds";
import { shareText } from "./share-words";
import { firstTwin, twinWords } from "./step-twins";
import type { SheetTable } from "./sheet-export";
import { inChunks, type Slices } from "./slices";
import { quantile, type Measure } from "./timing-overview";
import { ascending } from "./sorted";
import { waitSteps } from "./waiting-steps";
import { Counts, Paths } from "./step-counts";

/** A time as people set one, and as a target is typed. */
export interface RoundTime { seconds: number; words: string; amount: string; unit: TargetUnit; /** Round LM-C283: less round than those beside it. */ odd?: true; }

/** Of the cases that come to `to` more than `cut` after `from` (null: after their start), how many go through `then` later on, and of the others. `itself`: `to`, which is a wait, took longer than that. */
export interface LateOutcome { from: number | null; to: number; itself?: true; then: number; /** The step before `then` that the same cases go through. */ twin?: number; cut: RoundTime; late: { cases: number; held: number }; soon: { cases: number; held: number }; /** The late cases, by their places in the log. */ ids: Int32Array; /** Round LM-C189: not that they go on to `then`, but what the column says there; counted are the cases it says something of. */ value?: { label: string; words: string }; }

/** Steps looked at at most, and steps before each; findings told. */
const MOST_STEPS = 40, BEFORE = 3, TOLD = 3;
/** Cases that do, and do not, go through a step for it to be asked about. */
const HOLDERS = 20;
/**
 * The share of the cases that are sooner than a time, and that are later, at least. Round LM-C257: few cases wait very long, and it is
 * they that something comes of: where 5% waited over five days and 70% of them were charged for it, "more than 4 days: 24%" was told.
 */
const SIDE = 0.08, LATE_SIDE = 0.02;
/** Two steps in the other order this often run beside each other: a late one has the other behind it already. */
const EITHER_WAY = 0.1;
const MOST_DOERS = 2000;
/** The part of the cases with a value in a column that must end with one step for it to be given there. */
const MOSTLY = 0.8;
/** Findings looked at more closely. */
const CLOSER = 40;
/** Columns given at the end that are looked at; and a number that is the wait itself says so of (nearly) all late cases and none of the others. */
const MOST_GIVEN = 6, SAYS_THE_WAIT = 0.97;

const MINUTE = 60, HOUR = 3600, DAY = 86_400;
const amounts = (size: number, unit: TargetUnit, name: string, values: readonly number[]) => values.map((value): RoundTime => ({ seconds: value * size, words: `${value} ${name}${value === 1 ? "" : "s"}`, amount: String(value), unit }));

/** The round times cases are told apart by; `dayHours`: in working hours, of a day this long. */
export function roundTimes(dayHours: number | null): RoundTime[] {
  const short = [...amounts(MINUTE, "minutes", "minute", [1, 2, 5, 10, 15, 30]), ...amounts(HOUR, "hours", "hour", [1, 2, 4, 8, 12])];
  return dayHours === null ? [...short, ...amounts(DAY, "days", "day", [1, 2, 3, 4, 5, 7, 10, 14, 21, 30, 45, 60, 90, 120, 180, 270, 365])]
    : [...short.filter(({ seconds }) => seconds < dayHours * HOUR), ...amounts(dayHours * HOUR, "days", "working day", [1, 2, 3, 4, 5, 7, 10, 15, 20, 30, 45, 60, 90, 120, 180])];
}

/**
 * Round LM-C283: with the times between those. Meals that take over 70 minutes are refunded in a third of the cases, the others hardly ever:
 * between one hour and two there was none, and "more than 1 hour: 19%, otherwise 2%" was told. Only where it parts them so much better.
 */
const BETTER = 1.05;
const oddTimes = (dayHours: number | null): RoundTime[] => [...amounts(MINUTE, "minutes", "minute", [3, 4, 7, 20, 40, 45, 50, 70, 75, 80, 90, 100]), ...amounts(HOUR, "hours", "hour", [3, 5, 6, 10])].filter(({ seconds }) => dayHours === null || seconds < dayHours * HOUR).map((time) => ({ ...time, odd: true as const }));
const allTimes = (dayHours: number | null): RoundTime[] => [...roundTimes(dayHours), ...oddTimes(dayHours)].sort((a, b) => a.seconds - b.seconds);

/** Five points or more, and a quarter more of those that do, or do not. */
const wide = (a: number, b: number) => { const gap = Math.abs(a - b); return gap >= 0.05 && gap >= 0.25 * Math.min(a, b, 1 - a, 1 - b); };

/** The cases that come to a step, in order, and how long each took to it. */
interface Way { from: number | null; to: number; itself?: true; cases: Int32Array; seconds: Float64Array; }
/** What a column given at the end says: each case's place among the values, and which of these are meant (`flip`: the other ones, and what they are called). */
interface Said { column: CaseColumn; words: string; is: Uint8Array; flip?: string; }
interface Found { way: Way; cut: RoundTime; then: number; said?: Said; late: { cases: number; held: number }; soon: { cases: number; held: number }; weight: number; /** Where the cut is a less round time: what the best round one says, which must be sure by itself. */ round?: Pick<Found, "late" | "soon" | "weight">; }
/** How well a time parts the cases, a rounder one before others about as good. */
const clear = ({ cut, weight }: Pick<Found, "cut" | "weight">): number => cut.odd ? weight / BETTER : weight;

export function* lateOutcomeSlices({ table, running }: Pick<LogCases, "table" | "running">, when: CasePeriods | null, measure: Measure, dayHours: number | null = null, /** Round SJ: the clock hours are read by; without one they are not asked about. */ clock?: LogClock): Slices<LateOutcome[]> {
  const { names, offsets, steps, ends, starts, columns, people } = table, size = table.ids.length, width = names.length;
  if (width < 2 || size < 4 * FEWEST) return [];
  // Of the cases started last only the quick ones are over: a period is asked once most of its cases are.
  const open = when?.periods.map(() => [0, 0]);
  if (open) for (let index = 0; index < size; index++) if (when!.of[index] >= 0) { open[when!.of[index]][0]++; if (running[index] === RUNNING) open[when!.of[index]][1]++; }
  const asked = (index: number) => running[index] !== RUNNING && !(when && when.of[index] >= 0 && when.recent?.[when.of[index]]) && !(when && when.of[index] >= 0 && open![when.of[index]][1] > UNFINISHED * open![when.of[index]][0]);

  // Where each case first comes to each step, one after another: its place among the case's steps.
  const reached = new Int32Array(width), inOrder = new Counts(width <= 200 ? width * width : 0), before = new Counts(width * width), seen = new Int32Array(width), firsts: number[] = [];
  yield* inChunks(size, (start, stop) => { for (let index = start; index < stop; index++) {
    if (!asked(index)) continue;
    firsts.length = 0;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const step = steps[at];
      if (seen[step] === index + 1) continue;
      seen[step] = index + 1; reached[step]++;
      if (at > offsets[index]) before.add(step * width + steps[at - 1]);
      if (width <= 200) for (const other of firsts) inOrder.add(other * width + step);
      firsts.push(step);
    }
  } });
  if (width > 200) return [];
  const follows = (step: number, then: number) => { const there = inOrder.get(step * width + then), back = inOrder.get(then * width + step); return there >= HOLDERS && back < EITHER_WAY * (there + back); };
  const targets = names.map((_, step) => step).filter((step) => reached[step] >= 2 * FEWEST).sort((a, b) => reached[b] - reached[a]).slice(0, MOST_STEPS);

  const moment = (at: number) => starts && starts[at] <= ends[at] ? starts[at] : ends[at];
  const times = allTimes(dayHours), found: Found[] = [], given = yield* givenAtTheEnd();
  let looked = 0;
  for (const to of targets) {
    const later = names.map((_, step) => step).filter((step) => step !== to && follows(to, step));
    if (!later.length && !given.length) continue;
    const from = [...before].filter(([key, count]) => Math.floor(key / width) === to && key % width !== to && count >= 2 * FEWEST).sort((a, b) => b[1] - a[1]).slice(0, BEFORE).map(([key]) => key % width);
    const ways = yield* waysTo(to, from), place = new Int32Array(width).fill(-1);
    later.forEach((step, at) => { place[step] = at; });
    for (const way of ways) {
      const sorted = ascending(way.seconds), low = quantile(sorted, SIDE), high = quantile(sorted, 1 - LATE_SIDE), cuts = times.filter(({ seconds }) => seconds >= low && seconds < high);
      yield;
      if (!cuts.length || way.cases.length < 2 * FEWEST) continue;
      const held = new Float64Array((cuts.length + 1) * later.length), had = new Float64Array(held.length), all = new Float64Array(cuts.length + 1), mark = new Int32Array(later.length).fill(-1);
      yield* inChunks(way.cases.length, (start, stop) => { for (let at = start; at < stop; at++) {
        const index = way.cases[at];
        let band = 0;
        while (band < cuts.length && way.seconds[at] > cuts[band].seconds) band++;
        all[band]++;
        for (let event = offsets[index], passed = false; event < offsets[index + 1]; event++) {
          if (!passed) { passed = steps[event] === to; continue; }
          const then = place[steps[event]];
          if (then >= 0 && mark[then] !== at) { mark[then] = at; held[band * later.length + then]++; }
        }
        for (let event = offsets[index]; steps[event] !== to; event++) { const then = place[steps[event]]; if (then >= 0 && mark[then] !== at) { mark[then] = at; had[band * later.length + then]++; } }
      } });
      for (let then = 0; then < later.length; then++) {
        let total = 0;
        for (let band = 0; band <= cuts.length; band++) total += held[band * later.length + then];
        if (total < HOLDERS || way.cases.length - total < HOLDERS) continue;
        let lateCases = 0, lateHeld = 0, lateHad = 0, best: Found | null = null, round: Found["round"];
        for (let cut = cuts.length - 1; cut >= 0; cut--) {
          lateCases += all[cut + 1]; lateHeld += held[(cut + 1) * later.length + then]; lateHad += had[(cut + 1) * later.length + then];
          const soonCases = way.cases.length - lateCases, soonHeld = total - lateHeld;
          if (lateCases < FEWEST || soonCases < FEWEST) continue;
          looked++;
          const share = lateHeld / lateCases, beside = soonHeld / soonCases;
          // Round SW: "When “Router delivered” comes more than 10 days after the start, 4% of the cases go on to “Landlord agreed”, otherwise 37%": by then the landlord had agreed.
          if (!wide(share, beside) || share < beside && lateHad >= EITHER_WAY * lateCases) continue;
          const beyond = Math.abs(Math.asin(Math.sqrt(share)) - Math.asin(Math.sqrt(beside))) * 2 * Math.sqrt(lateCases * soonCases / way.cases.length);
          const own = { late: { cases: lateCases, held: lateHeld }, soon: { cases: soonCases, held: soonHeld }, weight: beyond };
          if (!cuts[cut].odd && beyond > (round?.weight ?? 0)) round = own;
          if (!best || clear({ cut: cuts[cut], weight: beyond }) > clear(best)) best = { way, cut: cuts[cut], then: later[then], ...own };
        }
        if (best) found.push({ ...best, round });
      }
      yield;
      for (const column of given) yield* whatIsSaid(column, way);
    }
  }
  const errors = errorsAmong(Math.max(1, looked)), ending = endingShares();
  const apart = ({ late, soon }: Pick<Found, "late" | "soon">) => sharesApart(late.held, late.cases, soon.held, soon.cases, errors);
  // So many more times are looked at that one of them stands out by luck: a round one must tell already.
  const sure = found.filter((item) => apart(item) && (!item.cut.odd || item.round !== undefined && apart(item.round))).sort((a, b) => worth(b) - worth(a)).slice(0, CLOSER);
  const told: Found[] = [], kinds = sure.length ? yield* caseKindSlices(table, when) : [];
  for (const item of sure) {
    if (told.length === TOLD) break;
    if (told.some((other) => sameTold(other, item))) continue;
    // Round LM-C270: vans whose damage is noted while they wait for their cleaning come to the survey later, whenever they are cleaned: what decided it is no outcome of the wait.
    if (!item.said && decidedBeside(item.then, item.way.to)) continue;
    if (!item.said && (yield* keptFromIt(item))) continue;
    if (yield* onSameCases(item, kinds)) told.push(item);
    yield;
  }
  return told.map(({ way, cut, then, late, soon, said }) => ({ from: way.from, to: way.to, ...(way.itself ? { itself: true as const } : {}), then, ...(said ? { value: { label: said.column.label, words: said.words } } : twinOf(then, way.to)), cut, late, soon, ids: way.cases.filter((_, at) => way.seconds[at] > cut.seconds) }));

  /** The columns cases get a value in with their last step, the values looked at in each, and that step; `after`: given once that was done too. */
  function* givenAtTheEnd(): Slices<{ step: number; after: boolean; column: CaseColumn; values: Said[] }[]> {
    const listed: { step: number; after: boolean; column: CaseColumn; values: Said[] }[] = [];
    for (const column of columns?.values() ?? []) {
      if (listed.length === MOST_GIVEN) break;
      if (!column.tells || column.values.length < 2) continue;
      const after = !column.late && (saysWhatTheyThought(column) || saysWhether(column.label, column.values));
      if (!column.late && !after) continue;
      yield;
      const at = new Int32Array(width);
      let cases = 0;
      for (let index = 0; index < size; index++) if (column.of[index] !== NO_VALUE && offsets[index] < offsets[index + 1]) { cases++; at[steps[offsets[index + 1] - 1]]++; }
      const step = at.indexOf(at.reduce((most, count) => Math.max(most, count), 0));
      if (cases < 2 * FEWEST || !after && at[step] < MOSTLY * cases) continue;
      const own = column.values.map((value) => value.trim() === "" ? NaN : Number(value)), marks = (which: (place: number) => boolean) => Uint8Array.from(own, (_, place) => Number(which(place)));
      // Of a score every limit, of a result each value.
      const values = own.length > 2 && own.every(Number.isFinite) ? [...own].sort((a, b) => a - b).slice(1).map((limit): Said => ({ column, words: belowWords(limit, areYears(own)), flip: fromWords(limit, areYears(own)), is: marks((place) => own[place] < limit) }))
        : column.values.map((value, one): Said => ({ column, words: `“${value}”`, is: marks((place) => place === one) }));
      listed.push({ step, after, column, values });
    }
    return listed;
  }

  /** What a column says more often of the cases that came late to a step: among those it says something of. */
  function* whatIsSaid({ step, after, column, values }: { step: number; after: boolean; column: CaseColumn; values: readonly Said[] }, way: Way): Slices<void> {
    if (step === way.to && !after) return;
    const kept = numbersOf(Int32Array, way.cases, (_, at) => at).filter((at) => column.of[way.cases[at]] !== NO_VALUE);
    if (kept.length < 2 * FEWEST) return;
    const own: Way = { from: way.from, to: way.to, ...(way.itself ? { itself: true as const } : {}), cases: kept.map((at) => way.cases[at]), seconds: Float64Array.from(kept, (at) => way.seconds[at]) }, sorted = ascending(own.seconds), low = quantile(sorted, SIDE), high = quantile(sorted, 1 - LATE_SIDE), cuts = times.filter(({ seconds }) => seconds >= low && seconds < high);
    yield;
    for (const said of values) {
      let best: Found | null = null, total = 0, round: Found["round"];
      const all = new Int32Array(cuts.length + 1), held = new Int32Array(cuts.length + 1);
      for (let at = 0; at < own.cases.length; at++) { const is = said.is[column.of[own.cases[at]]]; let band = 0; while (band < cuts.length && own.seconds[at] > cuts[band].seconds) band++; all[band]++; held[band] += is; total += is; }
      yield;
      if (total < HOLDERS || own.cases.length - total < HOLDERS) continue;
      let lateCases = 0, lateHeld = 0;
      for (let cut = cuts.length - 1; cut >= 0; cut--) {
        lateCases += all[cut + 1]; lateHeld += held[cut + 1];
        const soonCases = own.cases.length - lateCases, soonHeld = total - lateHeld;
        if (lateCases < FEWEST || soonCases < FEWEST) continue;
        looked++;
        const share = lateHeld / lateCases, beside = soonHeld / soonCases;
        // "Hours to reply" is how long the wait was.
        if (said.flip !== undefined && Math.abs(share - beside) >= SAYS_THE_WAIT) { best = null; break; }
        if (!wide(share, beside)) continue;
        const beyond = Math.abs(Math.asin(Math.sqrt(share)) - Math.asin(Math.sqrt(beside))) * 2 * Math.sqrt(lateCases * soonCases / own.cases.length);
        if (!cuts[cut].odd && beyond > (round?.weight ?? 0)) round = { late: { cases: lateCases, held: lateHeld }, soon: { cases: soonCases, held: soonHeld }, weight: beyond };
        if (best && clear({ cut: cuts[cut], weight: beyond }) <= clear(best)) continue;
        // Told is what there is more of after a long wait: "under 3", or "3 or more".
        const other = share < beside && said.flip !== undefined;
        best = { way: own, cut: cuts[cut], then: step, said: other ? { ...said, words: said.flip!, is: said.is.map((one) => 1 - one) } : said, weight: beyond,
          late: { cases: lateCases, held: other ? lateCases - lateHeld : lateHeld }, soon: { cases: soonCases, held: other ? soonCases - soonHeld : soonHeld } };
      }
      if (best) found.push({ ...best, round });
    }
  }

  /**
   * Round SY: an objection comes at any time in three weeks, and who waited for the soil test for two of them without one will hardly get one now: "When “Soil tested” comes more than 10 days after “Neighbours told”,
   * 18% of the cases go on to “Board decided”, otherwise 29%". Whether fewer of the late ones go on to it only as those something else came to in the meantime are not among them.
   */
  function* keptFromIt({ way, cut, then, late, soon }: Found): Slices<boolean> {
    if (way.from === null || way.itself || late.held * soon.cases >= soon.held * late.cases) return false;
    const all = [0, 0], held = [0, 0];
    yield* inChunks(size, (start, stop) => { for (let index = start; index < stop; index++) {
      if (!asked(index)) continue;
      let at = offsets[index], since = -1;
      for (; at < offsets[index + 1] && steps[at] !== way.to; at++) if (steps[at] === way.from) since = at;
      if (at === offsets[index + 1] || since < 0 || moment(at) < ends[since]) continue;
      const side = Number(measure(ends[since], moment(at)) > cut.seconds);
      all[side]++;
      for (at++; at < offsets[index + 1]; at++) if (steps[at] === then) { held[side]++; break; }
    } });
    return !wide(held[1] / Math.max(1, all[1]), held[0] / Math.max(1, all[0])) || held[1] * all[0] >= held[0] * all[1];
  }

  /** Whether the step that decided on `then` mostly comes at any time beside `to`, or before it. */
  function decidedBeside(then: number, to: number): boolean {
    const { twin } = twinOf(then, to);
    return twin !== undefined && !follows(to, twin);
  }

  function twinOf(then: number, to: number): { twin?: number } { const twin = firstTwin(table, then); return twin === undefined || twin === to ? {} : { twin }; }

  /** What cases end with, and what the late ones do more often, is told first. */
  function worth({ late, soon, then, weight, said }: Found): number {
    return weight * (said || ending[then] >= 0.02 ? 1.5 : 1) * (late.held * soon.cases > soon.held * late.cases ? 1.5 : 1);
  }

  function endingShares(): Float64Array {
    const last = new Float64Array(width);
    let over = 0;
    for (let index = 0; index < size; index++) if (asked(index) && offsets[index] < offsets[index + 1]) { over++; last[steps[offsets[index + 1] - 1]]++; }
    return last.map((count) => count / Math.max(1, over));
  }

  function* waysTo(to: number, from: readonly number[]): Slices<Way[]> {
    const lists = [null, ...from].map((step) => ({ from: step, cases: placeList(), seconds: numberList(), first: 0 })), itself = { cases: placeList(), seconds: numberList() };
    yield* inChunks(size, (start, stop) => { for (let index = start; index < stop; index++) {
      if (!asked(index)) continue;
      let at = offsets[index];
      while (at < offsets[index + 1] && steps[at] !== to) at++;
      if (at === offsets[index + 1]) continue;
      if (starts && waitSteps(names)?.[to] && starts[at] <= ends[at]) { itself.cases.push(index); itself.seconds.push(measure(starts[at], ends[at])); }
      if (at === offsets[index]) continue;
      const came = moment(at), began = moment(offsets[index]);
      if (came >= began) { lists[0].cases.push(index); lists[0].seconds.push(measure(began, came)); }
      const own = lists.find((list) => list.from === steps[at - 1]);
      if (own && came >= ends[at - 1]) { own.cases.push(index); own.seconds.push(measure(ends[at - 1], came)); if (at - 1 === offsets[index]) own.first++; }
    } });
    // The step every case starts with is the start.
    return lists.filter((list) => list.from === null || list.first < 0.9 * list.cases.length).map((list): Way => ({ from: list.from, to, cases: list.cases.all(), seconds: list.seconds.all() })).concat({ from: null, to, itself: true, cases: itself.cases.all(), seconds: itself.seconds.all() });
  }

  /** Whether the late cases still go on otherwise than the quick ones of the same kind, whatever tells these apart. */
  function* onSameCases({ way, cut, then, late, soon, said }: Found, kinds: readonly { count: number; of: (index: number) => number }[]): Slices<boolean> {
    const size = way.cases.length, did = new Uint8Array(size), behind = new Int32Array(size), length = new Int32Array(size), sets = new Map<string, number>(), paths = new Paths(steps), setOf: number[] = [], own = new Set<number>();
    yield* inChunks(size, (start, stop) => { for (let at = start; at < stop; at++) {
      const index = way.cases[at];
      let event = offsets[index];
      while (steps[event] !== way.to) event++;
      const path = paths.of(offsets[index], event);
      length[at] = Math.min(20, event - offsets[index]);
      if (setOf[path] === undefined) {
        own.clear();
        for (let place = offsets[index]; place < event; place++) own.add(steps[place]);
        const key = [...own].sort((a, b) => a - b).join(" ");
        if (!sets.has(key)) sets.set(key, sets.size);
        setOf[path] = sets.get(key)!;
      }
      behind[at] = setOf[path];
      if (said) did[at] = said.is[said.column.of[index]];
      else for (event++; event < offsets[index + 1]; event++) if (steps[event] === then) { did[at] = 1; break; }
    } });
    const gap = late.held / late.cases - soon.held / soon.cases;
    const told = Uint8Array.from(way.seconds, (seconds) => Number(seconds > cut.seconds)), stands = (count: number, of: (at: number) => number) => leftOnKinds(told, did, gap, { count, of });
    // Where nearly every case has other steps behind it, how many they are stands for them.
    if (!(stands(sets.size, (at) => behind[at]) ?? stands(21, (at) => length[at]))) return false;
    for (const { count, of } of kinds) { yield; if (!stands(count, (at) => of(way.cases[at]))) return false; }
    // Round SJ: aircraft cleaned more than 15 minutes after their fuelling were de-iced three times as often as the others: both are so in the early hours, and at any one hour it makes no
    // difference. Where an hour has none to hold them against, as what waits for the morning does, it says nothing.
    if (clock) {
      const hour = new Int32Array(size);
      yield* inChunks(size, (start, stop) => { for (let at = start; at < stop; at++) { let event = offsets[way.cases[at]]; while (steps[event] !== way.to) event++; hour[at] = clockWall(clock, ends[event]).getUTCHours(); } });
      if (leftOnKinds(told, did, gap, { count: 24, of: (at) => hour[at] }) === false) return false;
    }
    // Round LM-C137: tickets a robot resolves within the hour come back more often than those of people, who take longer: that
    // is the robot's doing, and no wait's. So those who do much of it are held to themselves, and all others together.
    if (people && people.names.length <= MOST_DOERS) {
      const doers = way.cases.map((index) => 1 + people.of[reachedAt(index, way.to)]), done = new Int32Array(people.names.length + 1), place = new Int32Array(people.names.length + 1);
      for (const who of doers) done[who]++;
      let count = 1;
      done.forEach((cases, who) => { if (cases >= HOLDERS) place[who] = count++; });
      if (count > 1 && !stands(count, (at) => place[doers[at]])) return false;
    }
    return true;
  }

  /** The event with which a case first comes to a step it goes through. */
  function reachedAt(index: number, step: number): number { let at = offsets[index]; while (steps[at] !== step) at++; return at; }

  /** Whether a finding says what one told already does: of the same late cases, or that they do the one thing instead of the other. */
  function sameTold(a: Found, b: Found): boolean {
    if (a.said?.column !== b.said?.column) return false;
    if (a.said || a.then === b.then || a.way.from === b.way.from && a.way.to === b.way.to) return true;
    const lateOf = ({ way, cut }: Found) => { const marks = new Int8Array(size).fill(-1); way.cases.forEach((index, at) => { marks[index] = way.seconds[at] > cut.seconds ? 1 : 0; }); return marks; };
    const [one, other] = [lateOf(a), lateOf(b)];
    let both = 0, either = 0, same = 0, cases = 0;
    for (let index = 0; index < size; index++) {
      if (one[index] === 1 || other[index] === 1) either++;
      if (one[index] === 1 && other[index] === 1) both++;
      if (one[index] < 0 || other[index] < 0) continue;
      let did = 0;
      for (let at = offsets[index]; at < offsets[index + 1]; at++) did |= (steps[at] === a.then ? 1 : 0) | (steps[at] === b.then ? 2 : 0);
      cases++;
      if (did === 0 || did === 3) same++;
    }
    return both >= 0.4 * either || cases > 0 && (same >= 0.85 * cases || same <= 0.15 * cases);
  }
}

/** The cases of a finding, as a filter names them. */
export const lateCasesWords = ({ from, to, itself, cut }: Pick<LateOutcome, "from" | "to" | "itself" | "cut">, names: readonly string[]): string => itself ? `cases in which “${names[to]}” takes more than ${cut.words}` :
  `cases that come to “${names[to]}” more than ${cut.words} after ${from === null ? "their start" : `“${names[from]}”`}`;

/** What the late cases do, or have, more often: "“Offer declined”", "score under 3". */
export const lateOutcomeWords = ({ then, value }: Pick<LateOutcome, "then" | "value">, names: readonly string[]): string => value ? `${value.label} ${value.words}` : names[then];

/** "When “Offer sent” comes more than 45 days after the start, 42% of the cases go on to “Offer declined”, otherwise 15%." */
export function lateOutcomeSentence({ from, to, itself, then, twin, cut, late, soon, value }: Omit<LateOutcome, "ids">, names: readonly string[]): ComparisonText[] {
  const rest = soon.held ? shareText(soon.held, soon.cases) : "none", begin: ComparisonText[] = itself ? [`When “${names[to]}” takes `, { b: `more than ${cut.words}` }] : [`When “${names[to]}” comes `, { b: `more than ${cut.words} after ${from === null ? "the start" : `“${names[from]}”`}` }];
  // Round LM-C189: "“score” is under 3 in 70% of the cases that have one, otherwise in 6%."
  if (value) return [...begin, `, “${value.label}” is `, { b: value.words }, ` in ${shareText(late.held, late.cases)} of the cases that have one, otherwise in ${rest}.`];
  return [...begin, `, ${shareText(late.held, late.cases)} of the cases go on to `, { b: twinWords(names, then, twin) }, `, otherwise ${rest}.`];
}

export const lateOutcomeTable = (items: readonly LateOutcome[], names: readonly string[]): SheetTable => ({
  name: "What long waits lead to",
  columns: [{ header: "Step" }, { header: "After" }, { header: "More than" }, { header: "Go on to" }, { header: "Cases later than that", kind: "count" }, { header: "Of them go on to it", kind: "count" }, { header: "Share", kind: "percent" }, { header: "Other cases", kind: "count" }, { header: "Of them go on to it", kind: "count" }, { header: "Share", kind: "percent" }],
  rows: items.map(({ from, to, itself, then, value, cut, late, soon }) => [names[to], itself ? "its own start" : from === null ? "the start" : names[from], cut.words, lateOutcomeWords({ then, value }, names), late.cases, late.held, late.held / late.cases, soon.cases, soon.held, soon.held / soon.cases]),
});
