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
//
// Round LM-C140: of three doctors two approve 71% and the third 41%. "More often where Lin (72%) and Reyes (70%) do it than
// by the others" hid the one it is about: where the others are one person, that one is told, as going on so less often.
//
// Round LM-C142: and what comes later on. A quarter of the changes one manager approved had to be rolled back, 5% of the
// others': between the approval and that they are scheduled and carried out, so nothing was said of the approvals.
//
// Round LM-C155: and after whose work it comes less often. Of four agents one passes 4% of the tickets on to the engineers,
// the others 22% each: "more often with Marco (23%) than with the others (15%)" was told, as only more was looked for, and
// the one it is about was among the others. Nobody is held against those told of already.
//
// Round LM-C179: and who takes the one way on where the others take the other. "Send back" and "Approve requisition" are both
// done by whoever looks at a requisition, and nothing follows on the one of three who sent back a third of them, 8% for the
// others: it was their own step that differed, not the next one. So of those who take cases on after a step, and do both of
// two steps there, each is asked how often it is the one.
//
// Round LM-C180: "After “Application received” by Broker, “Papers requested” comes later more often": who did the first step
// is the channel an application came in by, and a column says so as well. What comes of its cases is told of the column.
//
// Round LM-C261: one expert turns down 42% of the applications, and "50% of the times" was told. Those approved wait for a
// place at a clinic for months, and as running cases were not counted, while each that is turned down was. A running case
// counts now for whatever has come or cannot come any more from the step it is at.
//
// Round PX: of 160 clerks who ask for documents or turn a claim down each does the one in four of five; the experts who take on nearly
// every claim now and then do so too. "S. Rossi does “Request documents” in 86% of the cases, the others who decide there in 12%"
// was said of one like all clerks. Whoever mostly does what somebody never does has another job, and is not held against them.
//
// Round TF: who began in May has hardly a case whose data was deleted half a year after a refusal: "After “Screened” by Tim Sauer (43% of the cases), “Data deleted” comes later less
// often than after the others (76%)" was the time since then. So everybody is held against what the others have among the cases of the same time as well.
//
// Round LM-C262: where cases go round in a step (the stops of a delivery round), what comes next counts each time (every-time.ts).
import { kindColumns, NO_VALUE } from "./case-columns";
import { RUNNING } from "./case-target";
import { errorsAmong } from "./chance";
import { sharesApart, type ComparisonText } from "./compare";
import { everyTimeSlices, TimesByCase, withinRoundSlices } from "./every-time";
import type { FlatCases } from "./flat-cases";
import { shareText } from "./share-words";
import { inChunks, type Slices } from "./slices";
import { Counts } from "./step-counts";
import { itemStepSlices } from "./step-items";

/** Whose `step` is followed by `then` more often than the others' (`less`: less often), the most often first: how many of the times they did it. */
export interface HandsNext { less?: true; /** Round LM-C261: it is what the others do in place of what these do more often. */ rather?: true; /** Round LM-C142: not right after it, but at some time later in the case. */ later?: true; /** Round LM-C262: counted is each time they did it, as cases go round in this step. */ each?: true; /** Round LM-C179: `then` is what these people do themselves when they take a case on after `step`, instead of something else. */ own?: true; /** Round LM-C249: the step the others do in between, which is left out where `then` comes right away. */ skips?: number; /** Round LM-C255: of the cases of this kind only, which `skips` is meant for (kind-skips.ts): "Amount of 400,000 or more". */ among?: string; /** Round SS: `people` is a kind of case ("Team “West”") and nobody in particular. */ group?: true; /** Round TE: the step that comes in its place: a check that failed, where it is "passed" they are without. */ instead?: number; /** Their cases without it, by place. */ ids?: Int32Array; step: number; then: number; people: readonly { name: string; times: number; of: number }[]; others: { times: number; of: number; /** Round LM-C251: where the others are one person. */ name?: string }; }

const MOST_STEPS = 100, MOST_PEOPLE = 400, FEWEST = 20;
/** Findings at most, and people named for each. */
const TOLD = 3, NAMED = 3;
/** Of the times two steps stand side by side, the share in the other order from which on they run beside each other: which comes next is then nobody's doing. */
const EITHER_WAY = 0.1;
/** How much of the difference must be left on the same kind of cases, and how much of a person's work must have others' beside it there. */
const LEFT = 0.6, BESIDE = 0.5;
/** Round LM-C142: standard errors by which it is there beyond chance: who has all the hard cases differs from the others by these alone. */
const SURE = 3.5;
/** Of the difference in what comes next, how much must be there in what comes at all. */
const AT_ALL = 0.5;
/** Of the times the others do a step, how many must be one person's for the finding to be about that one. */
const ONE = 0.95;
/** Of the cases that go on from a step to another, the share that come back to it from which on that is work done again. */
const COMES_BACK = 0.5;
/** Round LM-C142: findings of what comes later at most. */
const LATER_TOLD = 2;
/** Round SW: of how far somebody's cases are apart after one step, what it must be after another one for that to be told where it is so many times as many cases. */
const AS_CLEAR = 0.5, MUCH_MORE = 2;
/** Round LM-C179: findings of who takes which way on at most; the times someone must have done the one and the other to be one who decides; and how many of those who took another way may come to the step later all the same. */
const OWN_TOLD = 2, DECIDES = 3, STILL_COMES = 0.5;
/** Round PX: how much of what someone does after a step must be one step for it to be their job there. */
const JOB = 0.5;
/** Round LM-C180: how much of what someone does must be beginning cases, and of these named after them in a column, for them to be the channel it came by. */
const ONLY = 0.95;
/** Round LM-C249: of the cases that go on from a step in between, how many go on to the next one for it to stand between the two. */
const LEADS_ON = 0.6;
/** Round LM-C264: and how many of those that come to a step go on to the one in between, for going without it to be leaving it out. */
const GOES_THERE = 0.4;
/** Round LM-C261: of the cases that came to a step, the part that must have come to another one later for it to be still possible for one that is there now. */
const STILL_POSSIBLE = 0.02;
/** Round LM-C261: the part of what a step comes more often that one other must come less often for it to be told instead. */
const MAKES_UP = 0.8;
/** Where a step comes next that often after everybody else too, that it does so a little more often after one is no finding. */
const AS_USUAL = 0.8;
/** Round TF: the parts of the log's time, one for so many cases. */
const SPANS = { fewest: 4, most: 12, cases: 500 };
/** Values of a column that are kinds of cases. */
const MOST_KINDS = 60;

/** `apart`: the systems and those outside (names in small letters), whose work is not held against the staff's; `systems`: those of them that are systems. */
export function* handsNextSlices({ names, offsets, steps, ends, ids, people, columns }: FlatCases, running: Uint8Array, apart: ReadonlySet<string>, systems: ReadonlySet<string> = new Set()): Slices<HandsNext[]> {
  const width = names.length;
  if (!people || width < 2 || width > MOST_STEPS || people.names.length > MOST_PEOPLE) return [];
  const staff = people.names.map((name) => !apart.has(name)), own = people.names.map((name, who) => staff[who] || systems.has(name)), after = new Int32Array(width * width), size = width * people.names.length, of = new Counts(size), next = new Counts(width * size);
  // The first time a case comes to a step: what a second repair is followed by hangs on the first. The last thing done in a
  // running case may yet be followed by anything.
  const seenIn = new Int32Array(width), everyTime = yield* everyTimeSlices({ names, offsets, steps }), inRound = yield* withinRoundSlices({ names, offsets, steps }, everyTime);
  const each = function* (visit: (index: number, step: number, who: number, then: number) => void): Slices<void> {
    seenIn.fill(0);
    yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const last = at + 1 === offsets[index + 1], who = people.of[at];
      if (seenIn[steps[at]] === index + 1 && !everyTime[steps[at]] || last && running[index]) continue;
      seenIn[steps[at]] = index + 1;
      visit(index, steps[at], who, last ? -1 : steps[at + 1]);
    } });
  };
  yield* each((_, step, who, then) => {
    if (then >= 0) after[step * width + then]++;
    if (who < 0 || !own[who]) return;
    const doer = who * width + step;
    of.add(doer);
    if (then >= 0) next.add(then * size + doer);
  });
  let times: { count: number; of: Uint8Array } | null = null;
  const channels = yield* channelsOf();
  // Round LM-C220: whose test of a sample is ready last has no other one follow it, which is not their doing.
  const items = yield* itemStepSlices({ names, offsets, steps }), ofParts = (step: number, then: number) => items[step] === 1 && items[then] === 1;
  // What the staff do: whoever is looked at is held against them.
  const all = new Float64Array(width), ways = new Float64Array(width * width), byStaff = (doer: number) => staff[Math.floor(doer / width)];
  for (const [doer, count] of of) if (byStaff(doer)) all[doer % width] += count;
  for (const [key, count] of next) if (byStaff(key % size)) ways[(key % size % width) * width + Math.floor(key / size)] += count;
  const cameLater = new Map<number, boolean>(), parallel = new Map<number, boolean>(), beside = (step: number, then: number) => {
    const there = after[step * width + then], back = after[then * width + step], key = step * width + then;
    if (then === step || Math.min(there, back) < EITHER_WAY * (there + back)) return false;
    if (!parallel.has(key)) parallel.set(key, !comesBack(step, then));
    return parallel.get(key)!;
  };
  const looked = errorsAmong(Math.max(1, next.size));
  interface Found { doer: number; then: number; times: number; of: number; }
  const found: Found[] = [];
  for (const [key, times] of next) {
    const doer = key % size, then = Math.floor(key / size), step = doer % width, count = of.get(doer);
    if (channels.has(doer) || everyTime[step] && !inRound[step * width + then]) continue;
    const mine = byStaff(doer) ? 1 : 0, rest = all[step] - mine * count, others = ways[step * width + then] - mine * times;
    if (count < FEWEST || rest < FEWEST || !wide(times / count, others / rest) || !sharesApart(times, count, others, rest, looked) || beside(step, then) || ofParts(step, then) || !mine && !doneAgain(step, then)) continue;
    found.push({ doer, then, times, of: count });
  }
  // Round TB: the same lists again and again, one for each step: of a million events a list each time is work for nothing.
  const onlyThat = names.map((_, then) => [then]), nothingThen: readonly number[] = [];
  const rightAfter: Walk = (visit) => each((index, step, who, then) => visit(index, step, who, then < 0 ? nothingThen : onlyThat[then]));
  if (!found.length) return yield* ownSlices(yield* laterSlices([]));
  const rounds = yield* apartByCases(found.filter(({ doer }) => everyTime[doer % width])), once = found.filter(({ doer }) => !everyTime[doer % width]);
  const kept = yield* onSameCases([...rounds, ...yield* notOnlySooner(yield* notTurned(once))], rightAfter, (step) => all[step], ways);
  const groups = new Map<number, Found[]>();
  for (const item of kept) { const key = item.doer % width * width + item.then; groups.set(key, [...groups.get(key) ?? [], item]); }
  const told: (HandsNext & { weight: number })[] = [];
  for (const [key, items] of groups) {
    const step = Math.floor(key / width), then = key % width, sum = (value: (item: Found) => number) => items.reduce((total, item) => total + value(item), 0), hands = items.filter(({ doer }) => byStaff(doer)), ofStaff = (value: (item: Found) => number) => hands.reduce((total, item) => total + value(item), 0), rest = all[step] - ofStaff((item) => item.of), others = ways[key] - ofStaff((item) => item.times);
    const doers = [...of.keys()].filter((doer) => doer % width === step && byStaff(doer) && of.get(doer) >= FEWEST).length;
    // Beside the few whose work never is, that of all the others is as it always was.
    if (rest < FEWEST || hands.length > (doers - hands.length) + 1) continue;
    const left = [...of].filter(([doer]) => doer % width === step && byStaff(doer) && !hands.some((item) => item.doer === doer)).sort((a, b) => b[1] - a[1])[0];
    if (hands.length > 1 && hands.length === items.length && left && left[1] >= ONE * rest) {
      told.push({ less: true, step, then, weight: sum((item) => item.times - others / rest * item.of), others: { times: ofStaff((item) => item.times), of: ofStaff((item) => item.of) }, people: [{ name: people.names[Math.floor(left[0] / width)], times: next.get(then * size + left[0]), of: left[1] }] });
      continue;
    }
    told.push({ step, then, weight: sum((item) => item.times - others / rest * item.of), others: { times: others, of: rest, ...(left && left[1] === rest && items.length === hands.length ? { name: people.names[Math.floor(left[0] / width)] } : {}) },
      people: items.sort((a, b) => b.times / b.of - a.times / a.of).map(({ doer, times, of: count }) => ({ name: people.names[Math.floor(doer / width)], times, of: count })) });
  }
  // What a person's cases do more often after one step they do less often otherwise. Round LM-C137: "one clerk sends 35% back,
  // the others 6%" and "two of the others go on in 95%, the rest of them in 80%" are the same: the wider one is told of each step.
  const widest = new Map<number, HandsNext & { weight: number }>(), most = new Map<number, number>();
  for (const { step, weight } of told) most.set(step, Math.max(most.get(step) ?? 0, weight));
  // Round LM-C203: of two ways as far apart the one the others seldom take: that the parts Boehm paints are painted again, not that they are put together less often.
  const rather = (item: HandsNext, other: HandsNext) => Math.abs(apartBy(item) - apartBy(other)) <= AS_FAR * apartBy(other) && Math.min(usualOf(item), usualOf(other)) <= SELDOM ? usualOf(item) < usualOf(other) : apartBy(item) > apartBy(other);
  for (const item of told) if (item.weight >= 0.5 * most.get(item.step)! && (!widest.has(item.step) || rather(item, widest.get(item.step)!))) widest.set(item.step, item);
  const nextTold = (yield* notOfRounds([...widest.values()].sort((a, b) => b.weight - a.weight))).map(({ weight: _, ...item }): HandsNext => { const skips = item.less ? undefined : leftOut(item.step, item.then); return { ...(skips === undefined ? rarerOf(item) : { ...item, skips }), ...(everyTime[item.step] ? { each: true as const } : {}) }; })
    // Round SV: "After “Refund issued” by Accounts (100% of the cases), “Return closed” comes next more often than after the others (88%)": what nearly always comes next says nothing of anybody.
    .filter(({ less, skips, others }) => less || skips !== undefined || others.times < AS_USUAL * others.of).slice(0, TOLD);
  return yield* ownSlices(yield* laterSlices(nextTold));

  /** Round LM-C262: of the steps cases go round in, those apart by more than the cases differ from each other. */
  function* apartByCases(rounds: readonly Found[]): Slices<Found[]> {
    if (!rounds.length) return [];
    const counted = rounds.map(() => new TimesByCase()), of = new Map<number, number[]>();
    rounds.forEach(({ doer }, place) => of.set(doer % width, [...of.get(doer % width) ?? [], place]));
    yield* each((index, step, who, then) => {
      const places = of.get(step);
      if (places && who >= 0) for (const place of places) { const mine = who * width + step === rounds[place].doer; if (mine || staff[who]) counted[place].add(index, mine ? 0 : 1, then === rounds[place].then); }
    });
    return rounds.filter((_, place) => counted[place].errors() >= looked);
  }

  /**
   * Round LM-C262: without what only comes of a round told before it. The driver who finds nobody at home so often has parcels to
   * book in again after nearly every round: "Tour closed" comes next less often after their return, as after anybody's with parcels left.
   */
  function* notOfRounds<T extends HandsNext>(items: readonly T[]): Slices<T[]> {
    const rounds = items.filter(({ step, people: who }) => everyTime[step] && who.length === 1);
    if (!rounds.length) return [...items];
    const out: T[] = [...items];
    for (const item of items) for (const round of rounds) {
      if (item === round || item.people.length !== 1 || item.people[0].name !== round.people[0].name) continue;
      const own = people!.names.indexOf(item.people[0].name), had = new Int32Array(width).fill(-1), sides = [[0, 0, 0, 0], [0, 0, 0, 0]];
      let current = -1, at = 0;
      yield* each((index, step, who, then) => {
        if (step !== item.step || who < 0 || !staff[who]) return;
        if (index !== current) { current = index; at = offsets[index]; }
        while (steps[at] !== step) had[steps[at++]] = index;
        sides[had[round.then] === index ? 1 : 0][(who === own ? 0 : 2) + Number(then === item.then)]++;
      });
      // What is left among the cases that had it, and among those that had not, each counted by how many of theirs there are.
      const gap = item.people[0].times / item.people[0].of - item.others.times / item.others.of;
      let left = 0, compared = 0;
      for (const [no, yes, no2, yes2] of sides) { if (!(no + yes) || no2 + yes2 < 5) continue; compared += no + yes; left += yes - (no + yes) * yes2 / (no2 + yes2); }
      if (compared && left / compared * Math.sign(gap) < LEFT * Math.abs(gap)) { const place = out.indexOf(item); if (place >= 0) out.splice(place, 1); }
    }
    return out;
  }

  /** Round LM-C180: those (with the step) who only ever begin cases, and whose cases a column names after them: the channel or the shop these come from. */
  function* channelsOf(): Slices<Set<number>> {
    const named = [...columns?.values() ?? []].map(({ values, of: valueOf }) => ({ people: values.map((value) => people!.names.indexOf(value.trim().toLowerCase())), valueOf })).filter(({ people: known }) => known.some((who) => who >= 0));
    if (!named.length) return new Set();
    const did = new Float64Array(people!.names.length), began = new Map<number, number>(), agree = named.map(() => new Map<number, number>());
    yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const who = people!.of[at];
      if (who < 0) continue;
      did[who]++;
      if (at > offsets[index]) continue;
      const doer = who * width + steps[at];
      began.set(doer, (began.get(doer) ?? 0) + 1);
      named.forEach(({ people: known, valueOf }, place) => { if (known[valueOf[index]] === who) agree[place].set(doer, (agree[place].get(doer) ?? 0) + 1); });
    } });
    return new Set([...began].filter(([doer, count]) => count >= ONLY * did[Math.floor(doer / width)] && agree.some((column) => (column.get(doer) ?? 0) >= ONLY * count)).map(([doer]) => doer));
  }

  /**
   * Round LM-C179: who does `then` on taking a case on after `step` more often than the others who do either there. Whoever
   * only ever does the one has another job, and is neither told of nor held against; nor is a step told of that comes anyway.
   */
  function* ownSlices(before: readonly HandsNext[]): Slices<HandsNext[]> {
    const taken: Walk = function* (visit) {
      seenIn.fill(0);
      yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at + 1 < offsets[index + 1]; at++) {
        if (seenIn[steps[at]] === index + 1) continue;
        seenIn[steps[at]] = index + 1;
        const who = people!.of[at + 1];
        if (steps[at + 1] !== steps[at] && who >= 0 && staff[who]) visit(index, steps[at], who, [steps[at + 1]], people!.of[at]);
      } });
    };
    const did = new Counts(width * size), handed = new Counts(size);
    yield* taken((_, step, who, [then], by) => { did.add(then * size + who * width + step); if (by !== who) handed.add(who * width + step); });
    // Of each step and what may come next, those who decide: they did both it and something else.
    const own = new Map<number, number>();
    for (const [key, times] of did) own.set(key % size, (own.get(key % size) ?? 0) + times);
    const deciders = new Map<number, { doer: number; times: number; of: number }[]>();
    for (const [key, times] of did) {
      const doer = key % size, count = own.get(doer)!, way = doer % width * width + Math.floor(key / size);
      if (times >= DECIDES && count - times >= DECIDES) deciders.set(way, [...deciders.get(way) ?? [], { doer, times, of: count }]);
    }
    // Round LM-C265: they take the case from somebody else. Four checkers of a shoe shop's returns each put aside what is damaged or second rate, and the
    // hall puts the rest back: "After “Check” Krüger does “Damaged” in 45% of the cases" was said of one who does so in 9%, as nearly all others go to the hall.
    const asked = [...deciders].filter(([, those]) => those.length > 1 && those.reduce((sum, { doer }) => sum + handed.get(doer), 0) >= 0.5 * those.reduce((sum, { of: count }) => sum + count, 0)), errors = errorsAmong(Math.max(1, asked.reduce((sum, [, { length }]) => sum + length, 0))), likely: (Found & { others: { times: number; of: number } })[] = [];
    // Round PX: what each of them mostly does after the step; `peers`: of those who decide, whoever has the same job there as this one.
    const job = new Map<number, number>();
    for (const [key, times] of did) if (times >= JOB * own.get(key % size)!) job.set(key % size, Math.floor(key / size));
    const does = (doer: number, then: number | undefined) => then === undefined || did.get(then * size + doer) >= DECIDES;
    const peers = <T extends { doer: number }>(all: readonly T[], doer: number) => all.filter((other) => other.doer === doer || does(doer, job.get(other.doer)) && does(other.doer, job.get(doer)));
    for (const [way, all] of asked) {
      const step = Math.floor(way / width), then = way % width, total = all.reduce((sum, { of: count }) => sum + count, 0), went = all.reduce((sum, { times }) => sum + times, 0);
      if (beside(step, then)) continue;
      for (const { doer, times, of: count } of all) {
        const same = peers(all, doer), others = same.length === all.length ? { times: went - times, of: total - count } : same.reduce((sum, one) => one.doer === doer ? sum : { times: sum.times + one.times, of: sum.of + one.of }, { times: 0, of: 0 });
        if (count >= FEWEST && others.of >= FEWEST && wide(times / count, others.times / others.of) && sharesApart(times, count, others.times, others.of, errors)) likely.push({ doer, then, times, of: count, others });
      }
    }
    // Round LM-C266: a lorry finds one container in six behind a locked gate, the others one in twenty-five: "“No access” is done again right away more often
    // after HH-3 (20% of the times)" is what happens to it on its second try too, and hid how often it does.
    const twice = (item: HandsNext, { doer, then }: Found) => item.step === then && item.then === then && !item.less && item.people.length === 1 && item.people[0].name === people!.names[Math.floor(doer / width)];
    const told = new Set(before.flatMap((item) => item.people.map(({ name }) => name))), known = new Set(before.map(({ then }) => then)), out: HandsNext[] = [], again = new Set<HandsNext>();
    const rare = ({ doer, then }: Found) => { const all = peers(deciders.get(doer % width * width + then)!, doer); return all.reduce((sum, { times }) => sum + times, 0) <= 0.5 * all.reduce((sum, { of: count }) => sum + count, 0); };
    const usual = likely.filter(rare).sort((a, b) => (b.times / b.of - b.others.times / b.others.of) - (a.times / a.of - a.others.times / a.others.of) || b.of - a.of);
    for (const item of usual) {
      if (out.length === OWN_TOLD) break;
      const step = item.doer % width, name = people!.names[Math.floor(item.doer / width)];
      const same = before.find((other) => twice(other, item)), others = before.filter((other) => other !== same);
      if (same ? item.doer % width === item.then || out.some((other) => other.then === item.then) || others.some((other) => other.then === item.then || other.people.some((one) => one.name === name)) : told.has(name) || known.has(item.then)) continue;
      const among = new Set(peers(deciders.get(step * width + item.then)!, item.doer).map(({ doer }) => doer)), every = new Float64Array(width), ways = new Float64Array(width * width);
      const theirs: Walk = (visit) => taken((index, at, who, thens) => { if (among.has(who * width + at)) visit(index, at, who, thens); });
      every[step] = item.of + item.others.of; ways[step * width + item.then] = item.times + item.others.times;
      if (!(yield* onSameCases([item], theirs, (at) => every[at], ways)).length || comesAnyway(step, item.then)) continue;
      told.add(name); known.add(item.then);
      if (same) again.add(same);
      out.push({ own: true, step, then: item.then, people: [{ name, times: item.times, of: item.of }], others: item.others });
    }
    return [...before.filter((item) => !again.has(item)), ...out];
  }

  /** Whether most of the cases that go on from `step` to something else come to `then` later: which of the two is done first is no decision. */
  function comesAnyway(step: number, then: number): boolean {
    let other = 0, comes = 0;
    for (let index = 0; index < ids.length; index++) {
      if (running[index]) continue;
      let at = offsets[index];
      while (at < offsets[index + 1] && steps[at] !== step) at++;
      if (at + 1 >= offsets[index + 1] || steps[at + 1] === then) continue;
      other++;
      for (at++; at < offsets[index + 1]; at++) if (steps[at] === then) { comes++; break; }
    }
    return comes > STILL_COMES * other;
  }

  /**
   * Round LM-C142: after whose work a step comes later on more often than after the others', whatever lies between. Not of
   * those told of already (`before`), nor of a step told already: each person once, each step once, by what lies furthest apart.
   * Round LM-C155: or less often; that is told instead of what was found before where it is the wider one of the same two steps.
   */
  function* laterSlices(before: readonly HandsNext[]): Slices<HandsNext[]> {
    // Each step a finished case comes to, by who did it first, with the step before it and all that come after.
    // Round LM-C261: and of those still running, with the steps that have not come after it and may yet.
    const seen = new Int32Array(width), stamp = new Int32Array(width), after: number[] = [], ever = new Float64Array(width), follows = new Float64Array(width * width);
    let possible: number[][] | null = null;
    const casesOf = (runs: boolean): Walk => function* (visit) {
      seen.fill(0); stamp.fill(0);
      yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) {
        if (running[index] === RUNNING !== runs || offsets[index] === offsets[index + 1]) continue;
        const may = runs ? possible![steps[offsets[index + 1] - 1]] : [];
        const begin = offsets[index], end = offsets[index + 1], firsts: number[] = [];
        for (let at = begin; at < end; at++) if (seen[steps[at]] !== index + 1) { seen[steps[at]] = index + 1; firsts.push(at); }
        after.length = 0;
        for (let at = end - 1; at >= begin; at--) {
          if (at === firsts[firsts.length - 1]) { firsts.pop(); visit(index, steps[at], people!.of[at], after, at > begin ? steps[at - 1] : width, may.length ? may.filter((then) => stamp[then] !== index + 1) : may); }
          if (stamp[steps[at]] !== index + 1) { stamp[steps[at]] = index + 1; after.push(steps[at]); }
        }
      } });
    };
    const walk: Walk = function* (visit) { yield* casesOf(false)(visit); yield* casesOf(true)(visit); };
    const done = new Counts(size), came = new Counts(width * size), all = new Float64Array(width), reach = new Float64Array(width * width), openOf = new Counts(width * size), open = new Float64Array(width * width);
    const add: Parameters<Walk>[0] = (_, step, who, later, _before, yet = []) => {
      if (who < 0 || !staff[who]) return;
      const doer = who * width + step;
      all[step]++; done.add(doer);
      for (const then of later) { reach[step * width + then]++; came.add(then * size + doer); }
      for (const then of yet) { open[step * width + then]++; openOf.add(then * size + doer); }
    };
    yield* casesOf(false)((index, step, who, later) => { ever[step]++; for (const then of later) follows[step * width + then]++; add(index, step, who, later); });
    possible = names.map((_, step) => names.flatMap((_name, then) => follows[step * width + then] > STILL_POSSIBLE * ever[step] || !ever[step] ? [then] : []));
    yield* casesOf(true)(add);
    const every = (step: number, then: number) => all[step] - open[step * width + then], doneOf = (doer: number, then: number) => done.get(doer) - openOf.get(then * size + doer);
    const errors = errorsAmong(Math.max(1, 2 * came.size)), likely: Found[] = [], mixed = new Map<number, boolean>();
    /** Whether the two steps run beside each other: where `then` comes first as well, more of it later says only that it came later. */
    const eitherWay = (step: number, then: number) => { const key = step * width + then; if (!mixed.has(key)) mixed.set(key, then !== step && reach[then * width + step] >= EITHER_WAY * (reach[key] + reach[then * width + step]) && !comesBack(step, then)); return mixed.get(key)!; };
    const none = [...done].filter(([, count]) => count >= FEWEST).flatMap(([doer]) => names.map((_, then) => then * size + doer)).filter((key) => !came.get(key) && reach[key % size % width * width + Math.floor(key / size)] > 0);
    for (const [key, times] of [...came, ...none.map((key) => [key, 0] as const)]) {
      const doer = key % size, then = Math.floor(key / size), step = doer % width, count = doneOf(doer, then), rest = every(step, then) - count, others = reach[step * width + then] - times;
      if (channels.has(doer) || count < FEWEST || rest < FEWEST || !wide(times / count, others / rest) && !wide(others / rest, times / count) || !sharesApart(times, count, others, rest, errors) || eitherWay(step, then) || ofParts(step, then)) continue;
      likely.push({ doer, then, times, of: count });
    }
    if (!likely.length) return [...before];
    yield;
    const stays = (yield* onSameCases(likely, walk, every, reach)).map((item) => { const step = item.doer % width, others = { times: reach[step * width + item.then] - item.times, of: every(step, item.then) - item.of }; return { ...item, others, apart: item.times / item.of - others.times / others.of }; });
    // What most cases do comes less often where something else does more often: the rarer step is the news.
    const rarity = ({ doer, then }: Found) => reach[doer % width * width + then] / every(doer % width, then) <= 0.5 ? 0 : 1, out: HandsNext[] = [];
    const kept = before.filter((item) => item.less || !stays.some((other) => other.apart < 0 && other.doer % width === item.step && other.then === item.then && -other.apart >= apartBy(item)));
    const one = new Set(kept.flatMap((item) => item.people.map(({ name }) => name))), once = new Set(kept.map(({ then }) => then));
    // Round LM-C248: of two who do a step each lies as far from the other. A quarter of the scans on one scanner are made again, none on the other: the one after whom
    // the rare thing comes is named ("less often after CT-1 (0%)" was said), or where it is usual the one after whom it does not.
    const news = (item: (typeof stays)[number]) => Math.sign(item.apart) === (rarity(item) ? -1 : 1) ? 0 : 1, AS_FAR_APART = 1e-9;
    stays.sort((a, b) => { const further = Math.abs(b.apart) - Math.abs(a.apart); return rarity(a) - rarity(b) || (Math.abs(further) > AS_FAR_APART ? further : news(a) - news(b)) || b.of - a.of; });
    const namedOf = ({ doer }: Found) => people!.names[Math.floor(doer / width)];
    for (const furthest of stays) {
      if (out.length === LATER_TOLD) break;
      if (one.has(namedOf(furthest)) || once.has(furthest.then)) continue;
      // Round SW: one fitter's lines come back five times as often, and "After “Visit failed” by Linetec 4" was said, of the few who were not at home the first time: told is the step of theirs that most of it comes after.
      const more = ({ apart, of: count }: (typeof stays)[number]) => Math.abs(apart) * count;
      const first = stays.reduce((best, item) => namedOf(item) === namedOf(furthest) && item.then === furthest.then && Math.sign(item.apart) === Math.sign(furthest.apart) && Math.abs(item.apart) >= AS_CLEAR * Math.abs(furthest.apart) && more(item) > MUCH_MORE * more(best) ? item : best, furthest);
      // Held against the rest without those told of: beside the one who hardly ever does, the usual looks like much.
      const { times, of: count } = first, step = first.doer % width, others = withoutNamed(first);
      const share = times / count, theirs = others.times / others.of;
      if (others.of < FEWEST || Math.sign(share - theirs) !== Math.sign(first.apart) || !wide(share, theirs) && !wide(theirs, share) || !sharesApart(times, count, others.times, others.of, errors)) continue;
      // Of steps that follow each other in the same cases ("Escalated", "Fix delivered") the one more cases come to: the others come of it.
      tell(stays.filter((item) => item.doer === first.doer && !once.has(item.then) && rarity(item) === rarity(first) && Math.sign(item.apart) === Math.sign(first.apart) && Math.abs(item.apart) >= 0.8 * Math.abs(first.apart)).reduce((best, item) => sooner(item.then, best.then, step) ? item : best, first));
    }
    /** Whether more cases come to the one step than to the other after `step`, or as many and to it first. */
    function sooner(one: number, other: number, step: number): boolean {
      const [ofOne, ofOther] = [one, other].map((then) => reach[step * width + then]);
      return ofOne !== ofOther ? ofOne > ofOther : reach[one * width + other] > reach[other * width + one];
    }
    function withoutNamed({ doer: own, then, others }: (typeof stays)[number]): { times: number; of: number } {
      const left = { ...others };
      for (let who = 0; who < people!.names.length; who++) if (staff[who] && one.has(people!.names[who])) { const doer = who * width + own % width; left.of -= doneOf(doer, then); left.times -= came.get(then * size + doer); }
      return left;
    }
    function tell(item: (typeof stays)[number]): void {
      const { doer, then, times, of: count, apart } = item, others = withoutNamed(item), step = doer % width;
      const rest = people!.names.flatMap((name, who) => staff[who] && !one.has(name) && who * width + step !== doer && done.get(who * width + step) > 0 ? [who] : []), only = rest.length === 1 && done.get(rest[0] * width + step) === others.of ? { name: people!.names[rest[0]] } : {};
      one.add(people!.names[Math.floor(doer / width)]); once.add(then);
      out.push({ ...(apart < 0 ? { less: true as const } : {}), later: true, step, then, people: [{ name: people!.names[Math.floor(doer / width)], times, of: count }], others: { ...others, ...only } });
    }
    return [...kept, ...out];
  }

  /**
   * Round LM-C249: "After “Repair done” by Brandt “Order closed” comes next more often" is that the test run between the two is
   * left out. That is a step most cases go on to instead, that leads to `then` itself, and that those who go there right away hardly come to.
   */
  function leftOut(step: number, then: number): number | undefined {
    const from = (one: number) => after.subarray(one * width, (one + 1) * width), usual = from(step).reduce((best, count, other) => count > after[step * width + best] ? other : best, 0), onward = from(usual).reduce((sum, count) => sum + count, 0);
    if (usual === then || usual === step || after[usual * width + then] < LEADS_ON * onward) return undefined;
    // Round LM-C264: one receptionist's bills are put right in a quarter of the cases, and "“Review left” is left out more often" was said: one guest in five writes a review.
    let straight = 0, still = 0, had = 0;
    for (let index = 0; index < ids.length; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step) {
      if (at + 1 < offsets[index + 1] || !running[index]) had++;
      if (at + 1 < offsets[index + 1] && steps[at + 1] === then) { straight++; if (steps.subarray(offsets[index], offsets[index + 1]).includes(usual)) still++; }
      break;
    }
    return still <= STILL_COMES * straight && after[step * width + usual] >= GOES_THERE * had ? usual : undefined;
  }

  /**
   * Round LM-C261: "After “Forms sent” by Priya (100% of the times), “Forms returned” comes next more often than after the others (70%)" is that
   * she sends no reminders, which stood nowhere. Where the usual step comes more often and one other makes up for it, that one is told, as coming less often.
   */
  function rarerOf(item: HandsNext): HandsNext {
    const { step, then, people: doers, others } = item;
    if (item.less || others.times <= 0.5 * others.of) return item;
    const mine = doers.map(({ name }) => people!.names.indexOf(name) * width + step), of = doers.reduce((sum, doer) => sum + doer.of, 0);
    if (mine.some((doer) => !byStaff(doer))) return item;
    for (let other = 0; other < width; other++) {
      const own = mine.map((doer) => next.get(other * size + doer)), rest = ways[step * width + other] - own.reduce((sum, times) => sum + times, 0), share = own.reduce((sum, times) => sum + times, 0) / of;
      if (other !== then && rest / others.of - share >= MAKES_UP * apartBy(item) && share <= 0.5 * rest / others.of) return { ...item, less: true, rather: true, then: other, people: doers.map((doer, at) => ({ ...doer, times: own[at] })), others: { ...others, times: rest } };
    }
    return item;
  }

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

  /**
   * Round LM-C140: without those after whom a step only comes sooner. Where a slow kitchen has the food ready the courier is
   * there already, so "Picked up" comes next: it comes after every kitchen's, and the courier's coming before it in the one
   * and after it in the other is nobody's doing. Who goes on to a step past another that the others take (no review, straight
   * to the approval) is told.
   */
  function* notOnlySooner(found: readonly Found[]): Slices<Found[]> {
    if (!found.length) return [];
    const thens = new Map<number, Set<number>>(), doers = new Set(found.map(({ doer }) => doer)), none = () => new Float64Array(width);
    for (const { doer, then } of found) thens.set(doer % width, (thens.get(doer % width) ?? new Set()).add(then));
    // Of each step, all of the staff's times and those of each asked: the steps their cases have, those that come after it, and those between it and the one asked.
    const has = new Map<number, Float64Array>(), later = new Map<number, Float64Array>(), between = new Map<number, Float64Array>(), at = (map: Map<number, Float64Array>, key: number) => map.get(key) ?? map.set(key, none()).get(key)!;
    const everyone = people!.names.length * width, first = new Int32Array(width), inCase = new Int32Array(width);
    let visit = 0;
    yield* each((index, step, who) => {
      const asked = who < 0 ? undefined : thens.get(step), doer = who * width + step;
      if (!asked || !staff[who] && !doers.has(doer)) return;
      visit++;
      let from = offsets[index];
      while (steps[from] !== step) from++;
      const rows = [...(staff[who] ? [everyone + step] : []), ...(doers.has(doer) ? [doer] : [])];
      for (let place = offsets[index]; place < offsets[index + 1]; place++) {
        const other = steps[place];
        if (inCase[other] !== visit) { inCase[other] = visit; first[other] = -1; for (const row of rows) at(has, row)[other]++; }
        if (place > from && first[other] < 0) { first[other] = place; for (const row of rows) at(later, row)[other]++; }
      }
      if (staff[who]) for (const then of asked) if (inCase[then] === visit && first[then] > from + 1) {
        const row = at(between, step * width + then);
        for (let other = 0; other < width; other++) if (inCase[other] === visit && first[other] >= 0 && first[other] < first[then]) row[other]++;
      }
    });
    return found.filter(({ doer, then, times, of: count }) => {
      const step = doer % width, one = byStaff(doer) ? 1 : 0, rest = all[step] - one * count, gap = times / count - (ways[step * width + then] - one * times) / rest;
      const more = (map: Map<number, Float64Array>, other: number) => { const own = at(map, doer)[other]; return own / count - (at(map, everyone + step)[other] - one * own) / rest; };
      if (then === step || more(later, then) >= AT_ALL * gap) return true;
      const row = at(between, step * width + then);
      let most = 0;
      for (let other = 1; other < width; other++) if (row[other] > row[most]) most = other;
      return row[most] > 0 && more(has, most) <= -AT_ALL * gap;
    });
  }

  /**
   * Round LM-C286: whether cases mostly come to `came` after `step`. One warden's parking fines are objected to in 27%, the others' in 9%, and it was
   * not said: the way an objection came in by is a column, and among the fines with one all are objected to, whoever wrote them.
   */
  function later(step: number, came: number): boolean {
    const key = step * width + came, known = cameLater.get(key);
    if (known !== undefined) return known;
    let sooner = 0, both = 0;
    for (let index = 0; index < ids.length; index++) {
      const own = steps.subarray(offsets[index], offsets[index + 1]), at = own.indexOf(step), other = own.indexOf(came);
      if (at < 0 || other < 0) continue;
      both++;
      if (at < other) sooner++;
    }
    const is = 2 * sooner > both;
    cameLater.set(key, is);
    return is;
  }

  /** Round TF: which part of the log's time each case begins in: of a small log fewer parts, as some of the others' cases must be in each. */
  function timesOf(): { count: number; of: Uint8Array } {
    if (times) return times;
    const size = ids.length, of = new Uint8Array(size), began = (index: number) => offsets[index] < offsets[index + 1] ? ends[offsets[index]] : NaN;
    let first = Infinity, last = -Infinity;
    for (let index = 0; index < size; index++) { const time = began(index); if (time < first) first = time; if (time > last) last = time; }
    const count = first < last ? Math.min(SPANS.most, Math.max(SPANS.fewest, Math.floor(size / SPANS.cases))) : 1;
    if (count > 1) for (let index = 0; index < size; index++) { const time = began(index); if (time >= first) of[index] = Math.min(count - 1, Math.floor(count * (time - first) / (last - first))); }
    return times = { count, of };
  }

  /** Those whose difference stands on the same kind of cases, by whatever column these are told apart, and (where `walk` says it) after the same step before. */
  function* onSameCases(found: readonly Found[], walk: Walk, every: (step: number, then: number) => number, went: Float64Array): Slices<Found[]> {
    let left = [...found];
    const kindsOf: { count: number; came?: number; at: (index: number, before: number) => number }[] = kindColumns(columns, people!.names, true).filter(({ values }) => values.length <= MOST_KINDS)
      .map((column) => ({ count: column.values.length + 1, came: column.came, at: (index) => column.of[index] === NO_VALUE ? 0 : column.of[index] + 1 }));
    if (walk !== rightAfter) kindsOf.push({ count: width + 1, at: (_, before) => before });
    const { count: spans, of: spanOf } = timesOf();
    if (spans > 1) kindsOf.push({ count: spans, at: (index) => spanOf[index] });
    for (const { count: strata, came, at } of kindsOf) {
      if (!left.length) break;
      const doers = new Map<number, number>(), wanted = new Map<number, number>(), stepsAsked = new Set<number>();
      for (const { doer, then } of left) { if (!doers.has(doer)) doers.set(doer, doers.size); const key = doer % width * width + then; if (!wanted.has(key)) wanted.set(key, wanted.size); stepsAsked.add(doer % width); }
      const ownOf = new Float64Array(doers.size * strata), stepOf = new Float64Array(width * strata), wayOf = new Float64Array(wanted.size * strata), ownWay = new Float64Array(doers.size * wanted.size * strata), wayOpen = new Float64Array(wayOf.length), ownOpen = new Float64Array(ownWay.length);
      yield* walk((index, step, who, thens, before = width, yet = []) => {
        if (!stepsAsked.has(step) || who < 0 || !own[who]) return;
        const kind = at(index, before), doer = doers.get(who * width + step);
        if (staff[who]) stepOf[step * strata + kind]++;
        if (doer !== undefined) ownOf[doer * strata + kind]++;
        const add = (list: readonly number[], ways: Float64Array, own: Float64Array) => { for (const then of list) {
          const way = wanted.get(step * width + then);
          if (way !== undefined) { if (staff[who]) ways[way * strata + kind]++; if (doer !== undefined) own[(doer * wanted.size + way) * strata + kind]++; }
        } };
        add(thens, wayOf, ownWay);
        add(yet, wayOpen, ownOpen);
      });
      left = left.filter(({ doer, then, times, of: count }) => {
        const step = doer % width, one = byStaff(doer) ? 1 : 0, place = doers.get(doer)!, way = wanted.get(step * width + then)!;
        if (came !== undefined && later(step, came)) return true;
        let compared = 0, did = 0, expected = 0, beyond = 0, spread = 0;
        for (let kind = 0; kind < strata; kind++) {
          const mine = ownOf[place * strata + kind] - ownOpen[(place * wanted.size + way) * strata + kind], rest = stepOf[step * strata + kind] - wayOpen[way * strata + kind] - one * mine;
          if (!mine || rest < 5) continue;
          const doing = ownWay[(place * wanted.size + way) * strata + kind], othersDoing = wayOf[way * strata + kind] - one * doing, both = mine + rest, sum = doing + othersDoing;
          compared += mine; did += doing; expected += mine * othersDoing / rest;
          beyond += doing - mine * sum / both; spread += mine * rest * sum * (both - sum) / (both * both * (both - 1));
        }
        const others = (went[step * width + then] - one * times) / (every(step, then) - one * count), sign = Math.sign(times / count - others);
        // A manager who alone sees the engineers' applications has nobody beside them there: nothing can be said.
        return compared >= BESIDE * count && sign * beyond >= SURE * Math.sqrt(spread) && sign * (did - expected) / compared >= LEFT * Math.abs(times / count - others);
      });
    }
    return left;
  }
}

/** How far apart the shares of a finding are. */
const apartBy = ({ people: doers, others }: HandsNext) => Math.abs(doers.reduce((total, { times }) => total + times, 0) / doers.reduce((total, doer) => total + doer.of, 0) - others.times / others.of);

const usualOf = ({ others }: HandsNext) => others.times / others.of;
/** Two differences of shares this near each other are the same one, and a way so few of the others' go on is an exception. */
const AS_FAR = 0.1, SELDOM = 0.2;

/** Calls `visit` with each step a case comes to, who did it, what comes after it and which step came before; and (Round LM-C261) what may yet come. */
type Walk = (visit: (index: number, step: number, who: number, thens: readonly number[], before?: number, yet?: readonly number[]) => void) => Slices<void>;

/** Five points or more, and a quarter more of those that go that way, or fewer of those that do not. */
const wide = (share: number, others: number) => share - others >= 0.05 && share - others >= 0.25 * Math.min(others, 1 - share);

const listed = (parts: readonly ComparisonText[][]): ComparisonText[] => parts.flatMap((part, at) => at ? [at === parts.length - 1 ? " and " : ", ", ...part] : part);

/** "After “Repair” by Marek (28% of the cases), “Failed again” comes next more often than after the others (6%)."; Round LM-C306: "of the times" said of the first
 * time a case comes to a step alone was not what came of all the times ("In Progress" by one firm: 38% of the first times, 22% of all). "After “Create requisition” K. Brandt does “Send back” in 34% of the cases, the others who decide there in 9%." */
export function handsNextSentence({ less, each, rather, later, own, skips, among, group, instead, step, then, people, others }: HandsNext, resources: readonly string[], names: readonly string[]): ComparisonText[] {
  const shown = people.slice(0, NAMED), more = people.length - shown.length, spelled = (name: string) => resources.find((resource) => resource.trim().toLowerCase() === name) ?? name;
  const again = step === then, often = `${less ? "less" : "more"} often`, the = `${others.name === undefined ? "the others" : spelled(others.name)} (${shareText(others.times, others.of)}).`;
  const doers = listed([
    ...shown.map(({ name, times, of }, at): ComparisonText[] => [{ b: spelled(name) }, ` (${shareText(times, of)}${at ? "" : each ? " of the times" : " of the cases"})`]),
    ...(more ? [[`${more} more`]] : []),
  ]);
  if (own) return [`After “${names[step]}” `, { b: spelled(people[0].name) }, " does ", { b: `“${names[then]}”` }, ` in ${shareText(people[0].times, people[0].of)} of the cases, the others who decide there in ${shareText(others.times, others.of)}.`];
  // Round LM-C261: "After “Forms sent” by Priya “Reminder sent” never comes next, after the others in 30% of the cases."
  if (less && rather && people.length === 1 && !people[0].times) return [`After “${names[step]}” by `, { b: spelled(people[0].name) }, " ", { b: `“${names[then]}” never comes next` }, `, after ${others.name === undefined ? "the others" : spelled(others.name)} in ${shareText(others.times, others.of)} of the cases.`];
  if (skips !== undefined && among !== undefined && instead !== undefined) return ["With ", { b: among }, `, “${names[instead]}” comes in place of “${names[skips]}” in `, { b: `${shareText(people[0].times, people[0].of)} of the cases ${group ? `with ${people[0].name}` : `${spelled(people[0].name)} takes on`}` }, `, in ${others.times ? shareText(others.times, others.of) : "none"} of ${others.name === undefined ? "the others" : `those of ${spelled(others.name)}`}.`];
  if (skips !== undefined && among !== undefined && group) return ["With ", { b: among }, `, “${names[skips]}” usually comes before “${names[then]}”: with ${people[0].name} it `, { b: `is left out in ${shareText(people[0].times, people[0].of)}` }, ` of the cases, with the others in ${others.times ? shareText(others.times, others.of) : "none"}.`];
  if (skips !== undefined && among !== undefined) return ["With ", { b: among }, `, “${names[skips]}” usually comes before “${names[then]}”: `, { b: spelled(people[0].name) }, " leaves it out in ", { b: shareText(people[0].times, people[0].of) }, ` of the cases, ${others.name === undefined ? "the others" : spelled(others.name)} in ${others.times ? shareText(others.times, others.of) : "none"}.`];
  if (skips !== undefined) return ["", { b: `“${names[skips]}” is left out` }, ` more often after “${names[step]}” by `, ...doers, ` than after ${the}`];
  // Round LM-C175: "After “Test drive” “Rework” comes next more often where it is done by Wolff" left open what of the two is done by Wolff.
  return again ? [`“${names[step]}” `, { b: later ? "is done again later" : "is done again right away" }, ` ${often} after `, ...doers, ` than after ${the}`]
    : [`After “${names[step]}” by `, ...doers, `, `, { b: `“${names[then]}” comes ${later ? "later" : "next"}` }, ` ${often} than after ${the}`];
}
