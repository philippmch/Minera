// Round LM-C117: whose work is followed by something else than the others'.
//
// One technician's repairs came back in 28% of the cases, the others' in 6%; one clerk sends every second claim back for
// papers, the others every sixth. Resources said how much each does and whom the cases wait for, and that nowhere. Each
// step that several people do is looked at here by what comes right after it, for each of them beside the others.
//
// Who gets the harder cases has more of them come back. So each person is held against what the others have on the same
// kind of cases, column by column: what is left of the difference then is told, and only where that is most of it.
//
// Round LM-C137: and what comes of a system's work. A robot closed two in five tickets, and 24% of its own were opened
// again, 6% of the staff's: nothing said so, as systems were left out. Most of what follows on their work is as it was set
// up ("Checked" by the scoring goes straight to "Approved"), so only work that has to be done again is told of them.
import { NO_VALUE, saysOutcome } from "./case-columns";
import { errorsAmong } from "./chance";
import { sharesApart, type ComparisonText } from "./compare";
import type { FlatCases } from "./flat-cases";
import { shareText } from "./share-words";
import { inChunks, type Slices } from "./slices";

/** Whose `step` is followed by `then` more often than the others', the most often first: how many of the times they did it. */
export interface HandsNext { step: number; then: number; people: readonly { name: string; times: number; of: number }[]; others: { times: number; of: number }; }

const MOST_STEPS = 100, MOST_PEOPLE = 400, FEWEST = 20;
/** Findings at most, and people named for each. */
const TOLD = 3, NAMED = 3;
/** Of the times two steps stand side by side, the share in the other order from which on they run beside each other: which comes next is then nobody's doing. */
const EITHER_WAY = 0.1;
/** How much of the difference must be left on the same kind of cases, and how much of a person's work must have others' beside it there. */
const LEFT = 0.6, BESIDE = 0.5;
/** Of the cases that go on from a step to another, the share that come back to it from which on that is work done again. */
const COMES_BACK = 0.5;
/** Values of a column that are kinds of cases. */
const MOST_KINDS = 60;

/** `apart`: the systems and those outside (names in small letters), whose work is not held against the staff's; `systems`: those of them that are systems. */
export function* handsNextSlices({ names, offsets, steps, ids, people, columns }: FlatCases, running: Uint8Array, apart: ReadonlySet<string>, systems: ReadonlySet<string> = new Set()): Slices<HandsNext[]> {
  const width = names.length;
  if (!people || width < 2 || width > MOST_STEPS || people.names.length > MOST_PEOPLE) return [];
  const staff = people.names.map((name) => !apart.has(name)), own = people.names.map((name, who) => staff[who] || systems.has(name)), after = new Int32Array(width * width), of = new Map<number, number>(), next = new Map<number, number>(), size = width * people.names.length;
  // The first time a case comes to a step: what a second repair is followed by hangs on the first. The last thing done in a
  // running case may yet be followed by anything.
  const seenIn = new Int32Array(width);
  const each = function* (visit: (index: number, step: number, who: number, then: number) => void): Slices<void> {
    seenIn.fill(0);
    yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const last = at + 1 === offsets[index + 1], who = people.of[at];
      if (seenIn[steps[at]] === index + 1 || last && running[index]) continue;
      seenIn[steps[at]] = index + 1;
      visit(index, steps[at], who, last ? -1 : steps[at + 1]);
    } });
  };
  yield* each((_, step, who, then) => {
    if (then >= 0) after[step * width + then]++;
    if (who < 0 || !own[who]) return;
    const doer = who * width + step;
    of.set(doer, (of.get(doer) ?? 0) + 1);
    if (then >= 0) next.set(then * size + doer, (next.get(then * size + doer) ?? 0) + 1);
  });
  // What the staff do: whoever is looked at is held against them.
  const all = new Float64Array(width), ways = new Float64Array(width * width), byStaff = (doer: number) => staff[Math.floor(doer / width)];
  for (const [doer, count] of of) if (byStaff(doer)) all[doer % width] += count;
  for (const [key, count] of next) if (byStaff(key % size)) ways[(key % size % width) * width + Math.floor(key / size)] += count;
  const parallel = new Map<number, boolean>(), beside = (step: number, then: number) => {
    const there = after[step * width + then], back = after[then * width + step], key = step * width + then;
    if (then === step || Math.min(there, back) < EITHER_WAY * (there + back)) return false;
    if (!parallel.has(key)) parallel.set(key, !comesBack(step, then));
    return parallel.get(key)!;
  };
  const looked = errorsAmong(Math.max(1, next.size));
  interface Found { doer: number; then: number; times: number; of: number; }
  const found: Found[] = [];
  for (const [key, times] of next) {
    const doer = key % size, then = Math.floor(key / size), step = doer % width, count = of.get(doer)!, mine = byStaff(doer) ? 1 : 0, rest = all[step] - mine * count, others = ways[step * width + then] - mine * times;
    if (count < FEWEST || rest < FEWEST || !wide(times / count, others / rest) || !sharesApart(times, count, others, rest, looked) || beside(step, then) || !mine && !doneAgain(step, then)) continue;
    found.push({ doer, then, times, of: count });
  }
  if (!found.length) return [];
  const kept = yield* onSameCases(yield* notTurned(found));
  const groups = new Map<number, Found[]>();
  for (const item of kept) { const key = item.doer % width * width + item.then; groups.set(key, [...groups.get(key) ?? [], item]); }
  const told: (HandsNext & { weight: number })[] = [];
  for (const [key, items] of groups) {
    const step = Math.floor(key / width), then = key % width, sum = (value: (item: Found) => number) => items.reduce((total, item) => total + value(item), 0), hands = items.filter(({ doer }) => byStaff(doer)), ofStaff = (value: (item: Found) => number) => hands.reduce((total, item) => total + value(item), 0), rest = all[step] - ofStaff((item) => item.of), others = ways[key] - ofStaff((item) => item.times);
    const doers = [...of.keys()].filter((doer) => doer % width === step && byStaff(doer) && of.get(doer)! >= FEWEST).length;
    // Beside the few whose work never is, that of all the others is as it always was.
    if (rest < FEWEST || hands.length > (doers - hands.length) + 1) continue;
    told.push({ step, then, weight: sum((item) => item.times - others / rest * item.of), others: { times: others, of: rest },
      people: items.sort((a, b) => b.times / b.of - a.times / a.of).map(({ doer, times, of: count }) => ({ name: people.names[Math.floor(doer / width)], times, of: count })) });
  }
  // What a person's cases do more often after one step they do less often otherwise. Round LM-C137: "one clerk sends 35% back,
  // the others 6%" and "two of the others go on in 95%, the rest of them in 80%" are the same: the wider one is told of each step.
  const widest = new Map<number, HandsNext & { weight: number }>(), most = new Map<number, number>();
  const apartBy = ({ people: doers, others }: HandsNext) => doers.reduce((total, { times }) => total + times, 0) / doers.reduce((total, doer) => total + doer.of, 0) - others.times / others.of;
  for (const { step, weight } of told) most.set(step, Math.max(most.get(step) ?? 0, weight));
  for (const item of told) if (item.weight >= 0.5 * most.get(item.step)! && (!widest.has(item.step) || apartBy(item) > apartBy(widest.get(item.step)!))) widest.set(item.step, item);
  return [...widest.values()].sort((a, b) => b.weight - a.weight).slice(0, TOLD).map(({ step, then, people: doers, others }) => ({ step, then, people: doers, others }));

  /** Whether the cases that go from `step` right on to `then` mostly come to `step` once more ("Resolved", "Reopened", "Resolved"). */
  function doneAgain(step: number, then: number): boolean {
    let went = 0, back = 0;
    for (let index = 0; index < ids.length; index++) {
      if (running[index]) continue;
      let at = offsets[index];
      while (at < offsets[index + 1] && steps[at] !== step) at++;
      if (at + 1 >= offsets[index + 1] || steps[at + 1] !== then) continue;
      went++;
      for (at += then === step ? 1 : 2; at < offsets[index + 1]; at++) if (steps[at] === step) { back++; break; }
    }
    return went > 0 && back >= COMES_BACK * went;
  }

  /** Whether `then` leads back to `step` (a repair that failed, and the next one) rather than running beside it: both orders are frequent, but in the same cases. */
  function comesBack(step: number, then: number): boolean {
    let both = 0, firstThen = 0;
    for (let index = 0; index < ids.length; index++) {
      let a = -1, b = -1;
      for (let at = offsets[index]; at < offsets[index + 1] && (a < 0 || b < 0); at++) { if (a < 0 && steps[at] === step) a = at; if (b < 0 && steps[at] === then) b = at; }
      if (a < 0 || b < 0) continue;
      both++;
      if (b < a) firstThen++;
    }
    return both > 0 && firstThen < EITHER_WAY * both;
  }

  /**
   * Round LM-C138: without those that only differ as the others do two steps the other way round. The requesters who order
   * before the approval go on from the order to the approval, the buyers to the goods: that says nothing of the buyers' orders.
   */
  function* notTurned(found: readonly Found[]): Slices<Found[]> {
    const wanted = new Set(found.map(({ doer }) => doer % width)), first = new Int32Array(width), earlier = new Float64Array(width * width), late = new Float64Array(width * width);
    yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) {
      first.fill(-1);
      for (let at = offsets[index]; at < offsets[index + 1]; at++) if (first[steps[at]] < 0) first[steps[at]] = at;
      for (const step of wanted) if (first[step] >= 0) for (let other = 0; other < width; other++) if (first[other] >= 0) earlier[step * width + other] += first[other] < first[step] ? 1 : -1;
    } });
    // What each goes on to that most cases come to before the step, and this one has not yet.
    const byDoer = new Map<number, number>();
    yield* each((index, step, who, then) => {
      if (then < 0 || who < 0 || !staff[who] || !wanted.has(step) || earlier[step * width + then] <= 0) return;
      for (let at = offsets[index]; steps[at] !== step; at++) if (steps[at] === then) return;
      late[step * width + then]++;
      const doer = (who * width + step) * width + then;
      byDoer.set(doer, (byDoer.get(doer) ?? 0) + 1);
    });
    return found.filter(({ doer, then, times, of: count }) => {
      const step = doer % width, mine = byStaff(doer) ? 1 : 0, elsewhere = all[step] - mine * count - (ways[step * width + then] - mine * times);
      let turned = 0;
      const own = byDoer.get(doer * width + then) ?? 0;
      for (let other = 0; other < width; other++) {
        const ownOther = byDoer.get(doer * width + other) ?? 0;
        // Who orders before the approval has the second approval behind it now and then as well.
        if (own >= 0.5 * times && ownOther > own) return false;
        if (other !== then) turned += late[step * width + other] - mine * ownOther;
      }
      return turned < 0.5 * elsewhere;
    });
  }

  /** Those whose difference stands on the same kind of cases, by whatever column these are told apart. */
  function* onSameCases(found: readonly Found[]): Slices<Found[]> {
    let left = [...found];
    for (const column of columns?.values() ?? []) {
      const kinds = column.values.length;
      if (!left.length) break;
      if (kinds < 2 || kinds > MOST_KINDS || saysOutcome(column.label)) continue;
      const doers = new Map<number, number>(), wanted = new Map<number, number>(), stepsAsked = new Set<number>();
      for (const { doer, then } of left) { if (!doers.has(doer)) doers.set(doer, doers.size); const key = doer % width * width + then; if (!wanted.has(key)) wanted.set(key, wanted.size); stepsAsked.add(doer % width); }
      const strata = kinds + 1, ownOf = new Float64Array(doers.size * strata), stepOf = new Float64Array(width * strata), wayOf = new Float64Array(wanted.size * strata), ownWay = new Float64Array(doers.size * wanted.size * strata);
      yield* each((index, step, who, then) => {
        if (!stepsAsked.has(step) || who < 0 || !own[who]) return;
        const kind = column.of[index] === NO_VALUE ? 0 : column.of[index] + 1, doer = doers.get(who * width + step), way = then < 0 ? undefined : wanted.get(step * width + then);
        if (staff[who]) stepOf[step * strata + kind]++;
        if (doer !== undefined) ownOf[doer * strata + kind]++;
        if (way !== undefined) { if (staff[who]) wayOf[way * strata + kind]++; if (doer !== undefined) ownWay[(doer * wanted.size + way) * strata + kind]++; }
      });
      left = left.filter(({ doer, then, times, of: count }) => {
        const step = doer % width, one = byStaff(doer) ? 1 : 0, place = doers.get(doer)!, way = wanted.get(step * width + then)!;
        let compared = 0, did = 0, expected = 0;
        for (let kind = 0; kind < strata; kind++) {
          const mine = ownOf[place * strata + kind], rest = stepOf[step * strata + kind] - one * mine;
          if (!mine || rest < 5) continue;
          const doing = ownWay[(place * wanted.size + way) * strata + kind];
          compared += mine; did += doing; expected += mine * (wayOf[way * strata + kind] - one * doing) / rest;
        }
        const others = (ways[step * width + then] - one * times) / (all[step] - one * count);
        // A manager who alone sees the engineers' applications has nobody beside them there: nothing can be said.
        return compared >= BESIDE * count && (did - expected) / compared >= LEFT * (times / count - others);
      });
    }
    return left;
  }
}

/** Five points or more, and a quarter more of those that go that way, or fewer of those that do not. */
const wide = (share: number, others: number) => share - others >= 0.05 && share - others >= 0.25 * Math.min(others, 1 - share);

const listed = (parts: readonly ComparisonText[][]): ComparisonText[] => parts.flatMap((part, at) => at ? [at === parts.length - 1 ? " and " : ", ", ...part] : part);

/** "After “Repair” comes “Failed again” more often where Marek (28% of the times) does it than where the others do (6%)." */
export function handsNextSentence({ step, then, people, others }: HandsNext, resources: readonly string[], names: readonly string[]): ComparisonText[] {
  const shown = people.slice(0, NAMED), more = people.length - shown.length, spelled = (name: string) => resources.find((resource) => resource.trim().toLowerCase() === name) ?? name;
  return [`After “${names[step]}” `, { b: step === then ? "it comes again" : `“${names[then]}” comes next` }, " more often where it is done by ", ...listed([
    ...shown.map(({ name, times, of }, at): ComparisonText[] => [{ b: spelled(name) }, ` (${shareText(times, of)}${at ? "" : " of the times"})`]),
    ...(more ? [[`${more} more`]] : []),
  ]), ` than by the others (${shareText(others.times, others.of)}).`];
}
