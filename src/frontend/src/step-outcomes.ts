// Round PA: what came of a step where a column says it.
//
// The jobs of a build each end with a "conclusion", the legs of a call with a "Disposition". That the integration tests fail
// four times as often on one kind of machine, or that a quarter of those who wait for one queue give up, was nowhere: what
// comes of whom was asked of whole cases only (outcomes.ts, said-outcomes.ts), and these columns change from step to step.
// Here each step is asked by itself how often it came to each value, and with which other value, or by whom, it does more often.
//
// Round PF: and what comes next. Level 12 of a game is failed three times as often as the others: a level begins ("level_start") and
// ends as "level_fail" or "level_complete", and no column says how it went but the next step does. Which way on a step takes was told
// of whole cases ("cases with os_version “Android 9”") and of whoever did it (hands-next.ts), not of what changes within a case.
import { rowTest, saysNothing, tellingColumns, type AttributeBreakdown, type AttributeValueRow } from "./attribute-breakdown";
import { cameOfCases, NOT_DONE, saysBilled, saysInTime, saysOpinion, saysOutcome, verdicts, WENT_WRONG } from "./case-columns";
import { errorsAmong } from "./chance";
import { sharesApart } from "./compare";
import { caseStarts, codedColumn } from "./event-codes";
import { RUNNING } from "./case-target";
import { cellAt, doerIn, leanLog, stepsIn } from "./lean-cases";
import { labelOf } from "./outcomes";
import { inChunks, type Slices } from "./slices";
import { Counts } from "./step-counts";
import { bandLabel, bandWords, belowWords, fromWords, type NumberBand } from "./number-bands";
import { jumpOfSlices } from "./step-limits";
import { numbersReadSlices, readsNumbers } from "./readings";
import type { FlatCases } from "./flat-cases";
import type { Trace } from "./types";

/** `held` of the `cases` times `step` was done with a value (`label`, or by somebody: `key` "org:resource") came to `value` in `column`, and `othersHeld` of the `others` other times. */
export interface StepOutcome { /** Round PF: `value` is the step that comes next, no value of a column. */ next?: true; step: number; key: string; label: string; column: string; value: string; cases: number; held: number; others: number; othersHeld: number; more?: readonly { label: string; cases: number; held: number }[]; also?: readonly string[];
  /** Round LM-C303: the value, for a button that keeps the cases where the step has it: absent of who did it, or where more values stand on the line. */ keep?: { level: "case" | "event"; row: AttributeValueRow }; }

const RESOURCE = "org:resource";
/** Columns that say what came of steps, asked at most; different values of one; the part of a step's times that must have one; times on either side of a difference, and those of a value for it to be asked. */
const MOST_COLUMNS = 2, MOST_VALUES = 12, GIVEN = 0.3, FEWEST = 50, HOLDERS = 30;
/** Different values of a column it may go with (a restaurant of 240, an agent of 300), and numbers kept for one at most. */
const MOST_REASONS = 2_000, MOST_COUNTS = 6_000_000;
/** The value (nearly) all times of a step have, or none, tells nothing of it; a value it is told of is the rarer one. */
const RARER = 0.5;
/** The part of a value's times that come to an outcome, and the part of that outcome's times they are, from which on the two columns say the same; and how rarely the others do. */
const SAYS_IT = 0.9, MOST_OF_THEM = 0.5, NEVER = 0.02;
/** What must be left of a difference among the times without the value told before it, and within those. */
const LEFT = 0.5;
/** Findings weighed against each other, told, and further values on a line. */
const SHORTLIST = 24, TOLD = 4, MORE = 3;
/** A further value on a line comes at least this near to its first one. */
const ALIKE = 0.6;
/** Rows a case has a result in at most for it to be one step's. */
const ONCE = 1.2;
/** Two values are the same times when they share this part of them. */
const SAME = 0.95;

/** Round LM-C303: of a value's times, and of the others, the part that must be a case's first time at the step and a later one, for the value to say no more than that. */
const FIRST_OR_AGAIN = 0.95;

/** Round PF: findings on what comes next at most; numbers asked one by one up to so many different ones; of how many values on it is looked whether most of them go their own way, and how many may. */
const NEXT_TOLD = 2, MOST_NUMBERS = 300, MANY_VALUES = 8, OWN_WAY = 0.25;
/** Round PF: the part of a step's times a value has at least for what comes next to be told of it. */
const NEXT_PART = 0.01;
/** Of the cases that have both steps, the share that comes to the second one first from which on the two run beside each other: which comes next is then nobody's doing. */
const EITHER_WAY = 0.1;

/** A result that one step alone has ("PASS" or "FAIL" of the one inspection): what the cases with it have besides is said of the cases (said-outcomes.ts), by whom it was found is not. */
const onceOf = (entry: AttributeBreakdown): boolean => Boolean(entry.perCase) && entry.events <= ONCE * entry.cases;
const holdsOutcome = (entry: AttributeBreakdown): boolean => entry.level === "event" && (!entry.perCase || onceOf(entry)) && !entry.dates && !entry.list && !entry.numeric && !entry.restates && entry.distinct > 1 && entry.distinct <= MOST_VALUES
  && (saysOutcome(entry.key) || verdicts(entry.values)) && !saysOpinion(entry.key) && !saysBilled(entry.key);

/** Cases whose value changes from which on it is asked, and the part of the stretches with one value that are longer than a step. */
const CHANGING_CASES = 20, STRETCHES = 0.9;
/**
 * Round LM-C342: whether a column stands for several steps at once. Of a laboratory's tests each row has the dates of all its steps and one status, so
 * "24% of the times “Login” is done with ANALYSIS “Nitrate” its STATUS is “R”": nothing came of the login, the test is done again, as was told already.
 */
function standsForSeveral(traces: readonly Trace[], key: string): boolean {
  let cases = 0, stretches = 0, long = 0;
  for (const { events } of traces) {
    let last: string | null = null, length = 0, own = 0, ownLong = 0;
    const over = () => { if (last === null) return; own++; if (length > 1) ownLong++; };
    for (const event of events) {
      const text = cellAt(event, key) || null;
      if (text === last) { length++; continue; }
      over(); last = text; length = 1;
    }
    over();
    if (own > 1) { cases++; stretches += own; long += ownLong; }
  }
  return cases >= CHANGING_CASES && long >= STRETCHES * stretches;
}

/** What an outcome may go with: each event's place among `rows`, -1 without a value. */
interface Reason { /** Round PF: each number by itself, not in ranges. */ single?: true; entry: AttributeBreakdown | null; key: string; labels: readonly string[]; /** Whether it is the same for all of a case's steps. */ ofCase: boolean; at: (event: number, index: number) => number; }

/** The places of a column's values, by their texts: its ranges where it has some, else each value by itself. */
function placesOf(entry: AttributeBreakdown, single = false): { labels: string[]; of: (text: string | null | undefined) => number } {
  const known = new Map<string, number>(), labels: string[] = [], tests = !single && entry.values.some(({ band, period }) => band || period) ? entry.values.map(rowTest) : null;
  const named = (row: AttributeValueRow) => labelOf({ column: { entry: { ...entry, values: [row] } }, row: 0 });
  if (tests) labels.push(...entry.values.map(named));
  return { labels, of: (text) => {
    if (!text) return -1;
    let place = known.get(text);
    if (place === undefined) {
      place = saysNothing(text) ? -1 : tests ? tests.findIndex((test) => test(text)) : labels.length < MOST_REASONS ? labels.push(named({ label: text, value: text, cases: 0, events: 0, median: null, mean: null })) - 1 : -1;
      if (known.size < 4 * MOST_REASONS) known.set(text, place);
    }
    return place;
  } };
}

/** The reader of a column, null where it has too many values to be asked. */
function readerOf(traces: readonly Trace[], entry: AttributeBreakdown, starts: Int32Array, single = false): Reason | null {
  const { labels, of } = placesOf(entry, single), { key } = entry, ofCase = entry.level === "case" || entry.perCase;
  if ((single || !entry.values.some(({ band, period }) => band || period)) && entry.distinct > MOST_REASONS) return null;
  if (entry.level === "case") {
    const places = Int32Array.from(traces, ({ attributes }) => of(attributes?.[key]));
    return { entry, key, labels, ofCase, at: (_, index) => places[index] };
  }
  const coded = codedColumn(traces, key);
  if (coded) { const places = Int32Array.from([null, ...coded.texts], of), { codes } = coded; return { ...(single ? { single } : {}), entry, key, labels, ofCase, at: (event) => places[codes[event]] }; }
  return { ...(single ? { single } : {}), entry, key, labels, ofCase, at: (event, index) => of(cellAt(traces[index].events[event - starts[index]], key)) };
}

/** Who did each step. */
function byWhom(traces: readonly Trace[], starts: Int32Array): Reason {
  const doer = doerIn(traces), labels: string[] = [], known = new Map<string, number>();
  return { entry: null, key: RESOURCE, labels, ofCase: false, at: (event, index) => {
    const name = doer(index, event - starts[index]);
    if (!name || saysNothing(name)) return -1;
    let place = known.get(name);
    if (place === undefined) known.set(name, place = known.size < MOST_REASONS ? labels.push(name) - 1 : -1);
    return place;
  } };
}

/** The part of a step's cases that come to it with a value for that value to be a station on every case's way. */
const EACH_PASSES = 0.9;
interface Found { reason: Reason; place: number; step: number; value: number; cases: number; held: number; others: number; othersHeld: number; weight: number; }

const wide = (a: number, b: number) => { const gap = Math.abs(a - b); return gap >= 0.05 && gap >= 0.25 * Math.min(a, b); };

/** What came of each event (`came`: its place among a few values, -1 where nothing is known), and of how many times each step was done. */
interface Came {
  came: Int8Array;
  /** By step: all its times, those something is known of, the cases these lie in; and, by step and value, how often it came to each. */
  all: Int32Array; given: Int32Array; within: Int32Array; held: Int32Array;
  /** Of how many values it is asked. */
  values: number;
  wrong: (step: number, value: number) => boolean;
  /** Round PF: it is the next step. What a case is by itself is told of its cases, and only weighed here; how often a value's own cases have it is counted. */
  next?: { /** Whether two steps run beside each other. */ beside: (step: number, value: number) => Slices<boolean> };
}
const cameOf = (events: number, width: number) => ({ came: new Int8Array(events).fill(-1), all: new Int32Array(width), given: new Int32Array(width), within: new Int32Array(width), held: new Int32Array(width * MOST_VALUES) });
interface Kept { item: Found; more: Found[]; /** Other values of the very same times. */ also: Found[]; /** Round LM-C302: the number from which on it is so, in place of a range. */ limit?: Pick<Found, "cases" | "held" | "others" | "othersHeld"> & { label: string; row: AttributeValueRow }; }

/** What goes with what came of single steps, the clearest first. `table`: the log's cases, whose events are `traces`' in their order; `running`: those not over, whose last step may yet be followed by another. */
export function* stepOutcomeSlices(traces: readonly Trace[], { names }: Pick<FlatCases, "names">, breakdowns: readonly AttributeBreakdown[], running?: ArrayLike<number>): Slices<StepOutcome[]> {
  const starts = caseStarts(traces), size = traces.length, events = starts[size], width = names.length;
  // Whether a step was in time comes first, then what is named so, then what only its values say.
  const says = breakdowns.filter((entry) => holdsOutcome(entry) && (entry.perCase || !standsForSeveral(traces, entry.key))), said = says.sort((a, b) => Number(saysInTime(b.key)) - Number(saysInTime(a.key)) || Number(verdicts(b.values)) - Number(verdicts(a.values)) || b.events - a.events).slice(0, MOST_COLUMNS);
  const steps = stepsOf(traces, starts), log = { traces, starts, steps, names }, told: StepOutcome[] = [];
  const asIs = (entry: AttributeBreakdown) => !entry.dates && !entry.list && entry.distinct > 1 && entry.key !== RESOURCE, telling = tellingColumns(breakdowns).filter(asIs);
  const columns = telling.filter((entry) => !said.includes(entry) && !cameOfCases(entry, size));
  for (const column of said) {
    // What came of each event, by its place among the column's values; -1 where nothing is said.
    const { labels: values, of } = placesOf(column), coded = codedColumn(traces, column.key), counts = cameOf(events, width), { came, all, given, held, within } = counts, seen = new Int32Array(width).fill(-1);
    const valueAt = (text: string | null | undefined) => text && !NOT_DONE.test(text.trim()) ? of(text) : -1, byCode = coded && Int32Array.from([null, ...coded.texts], valueAt);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let event = starts[index]; event < starts[index + 1]; event++) {
      const step = steps[event], value = byCode ? byCode[coded!.codes[event]] : valueAt(cellAt(traces[index].events[event - starts[index]], column.key));
      all[step]++;
      if (value < 0 || value >= MOST_VALUES) continue;
      came[event] = value; given[step]++; held[step * MOST_VALUES + value]++;
      if (seen[step] !== index) { seen[step] = index; within[step]++; }
    } });
    const asked = onceOf(column) ? [null] : [...columns, null];
    let kept: Kept[] = [];
    // Round LM-C316: "0% of the times “Practical” is done with Score under 60 its Result is “Pass”, 100% of the other times": the number is the result, and stood in the place of the centre where most fail.
    for (let turn = 0; turn < 3; turn++) {
      const found = yield* clearestSlices(log, { ...counts, values: Math.min(values.length, MOST_VALUES), wrong: (_, value) => WENT_WRONG.test(values[value]) }, function* () {
        for (const entry of asked) yield entry ? () => readerOf(traces, entry, starts) : () => byWhom(traces, starts);
      });
      kept = yield* atTheirLimits(log, came, found);
      const same = kept.flatMap(({ limit, item }) => limit && decides(limit) ? [item.reason.entry] : []);
      if (!same.length) break;
      asked.splice(0, asked.length, ...asked.filter((entry) => !entry || !same.includes(entry)));
      kept = [];
    }
    told.push(...kept.map((line): StepOutcome => ({ ...toTell(line), column: column.key, value: values[line.item.value].slice(column.key.length + 1).replace(/^“|”$/gu, "") })));
  }
  const outcomes = told.slice(0, TOLD);
  // The attempts of a payment, 1 to 4: how it goes on differs from one to the next, as with all that is counted.
  const eachNumber = (entry: AttributeBreakdown) => entry.numeric && entry.distinct > 2 && !entry.values.some(({ band }) => band);
  // Which way a step goes on is no news of what its own result says, nor again of a value whose results are told.
  const changing = telling.filter((entry) => entry.level === "event" && !entry.perCase && !says.includes(entry) && !eachNumber(entry) && !NEXT_NAMED.test(entry.key));
  // A number that climbs from step to step is asked too: which of a game's levels is failed is just that.
  const counted = breakdowns.filter((entry) => entry.numeric && entry.level === "event" && !entry.perCase && asIs(entry) && entry.distinct > 2 && entry.distinct <= MOST_NUMBERS && (!entry.restates || entry.restates === "step"));
  if (!changing.length && !counted.length) return outcomes;
  const { counts, thens } = yield* nextSteps(log, running);
  const next = yield* clearestSlices(log, { ...counts, values: MOST_VALUES - 1, wrong: (step, value) => WENT_WRONG.test(names[thens[step][value]] ?? ""), next: { beside: (step, value) => besideEachOther(log, step, thens[step][value]) } }, function* () {
    for (const entry of counted) yield () => readerOf(traces, entry, starts, true);
    for (const entry of [...changing, ...columns.filter((entry) => !changing.includes(entry) && (entry.level === "case" || entry.perCase))]) yield () => readerOf(traces, entry, starts);
  });
  const further = next.filter(({ item }) => !outcomes.some((other) => other.step === item.step && other.key === item.reason.key) && !namesTheValue(names[thens[item.step][item.value]], item)).slice(0, NEXT_TOLD);
  const limits = yield* nextByNumber(log, counts, thens, breakdowns.filter((entry) => eachNumber(entry) && readsNumbers(entry, FEW_NUMBERS))), own = ({ step, key }: Pick<StepOutcome, "step" | "key">) => limits.some((limit) => limit.step === step && limit.key === key);
  const others = further.filter(({ item }) => !item.reason.entry || !own({ step: item.step, key: item.reason.key }));
  return [...outcomes, ...limits.filter(({ step, key }) => !outcomes.some((other) => other.step === step && other.key === key)), ...(yield* atTheirLimits(log, counts.came, others)).map((line): StepOutcome => ({ ...toTell(line), next: true, column: "", value: names[thens[line.item.step][line.item.value]] }))].slice(0, outcomes.length + NEXT_TOLD);
}

/** Different numbers a column has at least for a limit among them; steps it is looked for at, and steps after each; times looked at for one; how many times as often the next step comes beyond it. */
const FEW_NUMBERS = 5, LIMIT_STEPS = 16, LIMIT_THENS = 3, LIMIT_TIMES = 20_000, AS_OFTEN = 2;
/**
 * Round LM-C344: the pump tests of 8 bar and more are done again in 40% of the times, the others in 9%: of a gauge read from 1 to 12 each number was
 * asked by itself, none had tests enough, and nothing was told. So the number from which on another step comes next is looked for, one for each column.
 */
function* nextByNumber({ traces, starts, steps, names }: EventLog, { came, given, held }: ReturnType<typeof cameOf>, thens: readonly (readonly number[])[], columns: readonly AttributeBreakdown[]): Slices<StepOutcome[]> {
  const told: (StepOutcome & { apart: number })[] = [], asked = columns.length ? names.map((_, step) => step).filter((step) => given[step] >= 2 * FEWEST).sort((a, b) => given[b] - given[a]).slice(0, LIMIT_STEPS) : [];
  const eventsOf = new Map(asked.map((step): [number, number[]] => [step, []]));
  if (asked.length) yield* inChunks(steps.length, (from, to) => { for (let event = from; event < to; event++) if (came[event] >= 0) eventsOf.get(steps[event])?.push(event); });
  for (const { key } of columns) {
    const numbers = yield* numbersReadSlices(traces, starts, key);
    let best: StepOutcome & { apart: number } | null = null;
    for (const [step, all] of eventsOf) {
      const events = all.filter((event) => !Number.isNaN(numbers[event])), sampled = events.length > LIMIT_TIMES ? events.filter((_, at) => at % Math.ceil(events.length / LIMIT_TIMES) === 0) : events, read = sampled.map((event) => numbers[event]);
      const values = thens[step].map((_, value) => value).filter((value) => { const own = held[step * MOST_VALUES + value]; return own >= HOLDERS && own <= RARER * given[step]; }).slice(0, LIMIT_THENS);
      if (events.length >= 2 * FEWEST) for (const value of values) {
        yield;
        const jump = yield* jumpOfSlices(read, (at) => came[sampled[at]] === value ? 1 : 0), sides = [0, 0], times = [0, 0];
        if (!jump || jump.until !== undefined) continue;
        for (const event of events) { const side = Number(numbers[event] >= jump.at); times[side]++; if (came[event] === value) sides[side]++; }
        const above = sides[1] / times[1] > sides[0] / times[0] ? 1 : 0, own = { cases: times[above], held: sides[above], others: times[1 - above], othersHeld: sides[1 - above] }, share = own.held / own.cases, beside = own.othersHeld / own.others, apart = share - beside;
        if (Math.min(...times) < HOLDERS || !wide(share, beside) || share < AS_OFTEN * beside || apart <= (best?.apart ?? 0) || (yield* besideEachOther({ traces, starts, steps, names }, step, thens[step][value]))) continue;
        best = { next: true, step, key, label: `${key} ${bandWords(above ? fromWords(jump.at) : belowWords(jump.at))}`, column: "", value: names[thens[step][value]], ...own, keep: { level: "event", row: sideRow(read, jump.at, above === 1, own) }, apart };
      }
    }
    if (best) told.push(best);
  }
  return told.sort((a, b) => b.apart - a.apart).slice(0, NEXT_TOLD).map(({ apart: _, ...item }) => item);
}

/**
 * Round LM-C330: whether the step that comes next only says the value itself: "After “Third Reading, Passed” with Chamber “House”, “Received from
 * House” comes next in 68% of the times, after the others in 0%" was the second line of a parliament's bills.
 */
const namesTheValue = (step: string, { reason: { entry, labels }, place, others, othersHeld }: Found): boolean => {
  const value = entry && !entry.numeric ? labels[place].slice(entry.key.length + 1).replace(/^“|”$/gu, "") : "";
  return value.length >= 3 && othersHeld <= NEVER * others && ` ${plainStep(step)} `.includes(` ${plainStep(value)} `);
};
const plainStep = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Round LM-C316: whether a limit parts the times as the result does. */
const decides = ({ cases, held, others, othersHeld }: NonNullable<Kept["limit"]>): boolean => { const [own, beside] = [held / cases, othersHeld / others]; return Math.min(own, beside) <= NEVER && Math.max(own, beside) >= 1 - NEVER; };
/** Of how often a range's times come to an outcome beyond the others', how much more often those of a limit must, and where it stands for several ranges; and the part of the outcomes that must still lie there. */
const CLOSER = 1.15, FOR_SEVERAL = 0.75, STILL_THOSE = 0.6;
/**
 * Round LM-C302: the crane work on a wind turbine is broken off in four of ten times once the wind is over 12 m/s, hardly ever below. The ranges of
 * the column are a fifth of its numbers each: "with Vind (m/s) of 11 or more in 22% of the times". The number at which it jumps is asked for once the range is known.
 */
function* atTheirLimits({ traces, starts, steps }: EventLog, came: Int8Array, kept: readonly Kept[]): Slices<Kept[]> {
  const told: Kept[] = [];
  for (const line of kept) {
    const { item: { reason: { entry }, step, value, cases, held, others, othersHeld }, more, also } = line, there = more.reduce((sum, one) => sum + one.held, held);
    if (!entry?.numeric || !entry.values.some(({ band }) => band) || also.length) { told.push(line); continue; }
    const numbers: number[] = [], does: number[] = [];
    yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) for (let event = starts[index]; event < starts[index + 1]; event++) if (steps[event] === step && came[event] >= 0) {
      const text = entry.level === "case" ? traces[index].attributes?.[entry.key] : cellAt(traces[index].events[event - starts[index]], entry.key), number = text ? Number(text) : NaN;
      if (Number.isFinite(number)) { numbers.push(number); does.push(came[event] === value ? 1 : 0); }
    } });
    const jump = yield* jumpOfSlices(numbers, (at) => does[at]), sides = [0, 0], times = [0, 0];
    if (jump) numbers.forEach((number, at) => { const side = Number(number >= jump.at); times[side]++; sides[side] += does[at]; });
    const above = sides[1] / times[1] > sides[0] / times[0] === held / cases > othersHeld / others ? 1 : 0, gap = Math.abs(sides[1] / times[1] - sides[0] / times[0]), before = held / cases - othersHeld / others;
    const own = { cases: times[above], held: sides[above], others: times[1 - above], othersHeld: sides[1 - above] };
    // Less often than the others on a side is told by the other one: it is the side of the range that is kept.
    if (!jump || jump.until !== undefined || !(gap >= (more.length ? FOR_SEVERAL : CLOSER) * Math.abs(before)) || own.held < STILL_THOSE * there) { told.push(line); continue; }
    told.push({ ...line, more: [], limit: { ...own, row: sideRow(numbers, jump.at, above === 1, own), label: `${entry.key} ${bandWords(above ? fromWords(jump.at) : belowWords(jump.at))}` } });
  }
  return told;
}

/** The numbers from `at` on (or below it) as a filter keeps them. */
function sideRow(numbers: readonly number[], at: number, above: boolean, { cases }: { cases: number }): AttributeValueRow {
  let min = Infinity, max = -Infinity;
  for (const number of numbers) if (number >= at === above) { if (number < min) min = number; if (number > max) max = number; }
  const band: NumberBand = { min, max, ...(above ? { from: at } : { below: at }) };
  return { label: bandLabel(band, Number.isInteger(at), !above, above), value: `${min}..${max}`, band, cases, events: cases, median: null, mean: null };
}

/** A column that names the next step itself. */
const NEXT_NAMED = /(^|[^\p{L}])(next|nächster?|folge|to|target|ziel|new|neuer?)([^\p{L}]|$)/iu;

interface EventLog { traces: readonly Trace[]; starts: Int32Array; steps: Int32Array; names: readonly string[]; }

/** Round PF: what follows on each step: `thens` has, for each, the steps that most often do; others, and the end of the case, are one value more. */
function* nextSteps({ traces, starts, steps, names: { length: width } }: EventLog, running?: ArrayLike<number>): Slices<{ counts: ReturnType<typeof cameOf>; thens: number[][] }> {
  const size = traces.length, follow = new Counts(width * width), counts = cameOf(steps.length, width), { came, all, given, held, within } = counts, seen = new Int32Array(width).fill(-1);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let event = starts[index]; event < starts[index + 1] - 1; event++) follow.add(steps[event] * width + steps[event + 1]); });
  const by: { then: number; times: number }[][] = Array.from({ length: width }, () => []);
  for (const [pair, times] of follow) by[Math.floor(pair / width)].push({ then: pair % width, times });
  const thens = by.map((of) => of.sort((a, b) => b.times - a.times || a.then - b.then).slice(0, MOST_VALUES - 1).map(({ then }) => then)), placeOf = new Map<number, number>();
  thens.forEach((of, step) => of.forEach((then, place) => placeOf.set(step * width + then, place)));
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let event = starts[index]; event < starts[index + 1]; event++) {
    const step = steps[event], last = event + 1 === starts[index + 1];
    all[step]++;
    if (last && running?.[index] === RUNNING) continue;
    const value = last ? MOST_VALUES - 1 : placeOf.get(step * width + steps[event + 1]) ?? MOST_VALUES - 1;
    came[event] = value; given[step]++; held[step * MOST_VALUES + value]++;
    if (seen[step] !== index) { seen[step] = index; within[step]++; }
  } });
  return { counts, thens };
}

/** Whether two steps come in either order: how many of the cases with both come to the second one first. A step done over and over, as a game's levels are, begins with the same one all the same. */
function* besideEachOther({ traces, starts, steps }: EventLog, step: number, then: number): Slices<boolean> {
  let both = 0, turned = 0;
  if (step !== then) yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
    let first = -1, other = false;
    for (let event = starts[index]; event < starts[index + 1] && !other; event++) if (steps[event] === step || steps[event] === then) { if (first < 0) first = steps[event]; else other = steps[event] !== first; }
    if (other) { both++; if (first === then) turned++; }
  } });
  return turned > EITHER_WAY * both;
}

/** With which values, or by whom, what came of the steps differs most. */
function* clearestSlices({ traces, starts, steps, names }: EventLog, { came, all, given, within, held, values, wrong, next }: Came, readers: () => Iterable<() => Reason | null>): Slices<Kept[]> {
  const size = traces.length, width = names.length;
  /** The values each step is asked of: not the usual one, and none that hardly ever comes. */
  const askedOf = names.map((_, step) => given[step] >= Math.max(2 * FEWEST, GIVEN * all[step]) ? Array.from({ length: values }, (_, value) => value).filter((value) => { const own = held[step * MOST_VALUES + value]; return own >= HOLDERS && own <= RARER * given[step]; }) : []);
  const asked = askedOf.flatMap((of, step) => of.length ? [step] : []), placeOf = new Int32Array(width).fill(-1);
  asked.forEach((step, place) => { placeOf[step] = place; });
  if (!asked.length) return [];
  const reasons: { reason: Reason; own: Int32Array; of: Int32Array; /** The cases a value's times lie in. */ inCases: Int32Array | null }[] = [], count = asked.length * MOST_VALUES;
  let looked = 0;
  for (const read of readers()) {
    const reason = read();
    if (!reason) { yield; continue; }
    // The values are met as they come: room for more is made when they do.
    let own = new Int32Array(Math.max(1, reason.labels.length) * count);
    const { at } = reason, inCases = next && !reason.ofCase ? new Int32Array(reason.labels.length * asked.length) : null, seen = inCases && new Int32Array(inCases.length).fill(-1);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let event = starts[index]; event < starts[index + 1]; event++) {
      const value = came[event], place = value < 0 ? -1 : placeOf[steps[event]];
      if (place < 0) continue;
      const row = at(event, index);
      if (row < 0) continue;
      if ((row + 1) * count > own.length) { const wider = new Int32Array(Math.max((row + 1) * count, 2 * own.length)); wider.set(own); own = wider; }
      own[row * count + place * MOST_VALUES + value]++;
      if (seen && seen[row * asked.length + place] !== index) { seen[row * asked.length + place] = index; inCases![row * asked.length + place]++; }
    } });
    if (own.length > 2 * MOST_COUNTS || reason.labels.length < 2) continue;
    const sums = new Int32Array(count);
    for (let place = 0; place < own.length; place++) sums[place % count] += own[place];
    reasons.push({ reason, own, of: sums, inCases });
    for (let place = 0; place < asked.length; place++) for (let row = 0; row < reason.labels.length; row++) if (total(own, row * count + place * MOST_VALUES) >= FEWEST) looked += askedOf[asked[place]].length;
  }
  const errors = errorsAmong(Math.max(1, looked)), found: Found[] = [];
  for (const { reason, own, of, inCases } of reasons) {
    yield;
    asked.forEach((step, place) => {
      const every = total(of, place * MOST_VALUES), lines: Found[] = [];
      const shareOf = (row: number, value: number) => { const times = total(own, row * count + place * MOST_VALUES); return times >= FEWEST ? own[row * count + place * MOST_VALUES + value] / times : NaN; };
      for (let row = 0; row < reason.labels.length; row++) {
        const cases = total(own, row * count + place * MOST_VALUES), others = every - cases;
        if (cases < FEWEST || others < FEWEST) continue;
        // What a case is, its steps have as often as it does them: they count as one.
        const part = inCases ? inCases[row * asked.length + place] / cases : reason.ofCase ? within[step] / given[step] : 1;
        for (const value of askedOf[step]) {
          const does = own[row * count + place * MOST_VALUES + value], rest = of[place * MOST_VALUES + value] - does, [share, beside] = [does / cases, rest / others];
          // One that says the same in other words explains nothing.
          if (share >= SAYS_IT && (does >= MOST_OF_THEM * (does + rest) || beside <= (next ? 1 - SAYS_IT : NEVER)) || beside >= SAYS_IT && share <= 1 - SAYS_IT) return;
          if (!wide(share, beside) || !sharesApart(does * part, cases * part, rest * part, others * part, errors) || share < beside && cases > others) continue;
          // Round PF: where a step never comes at all, as nothing is unloaded in a port ships only call at, the process is another one.
          if (next && !reason.ofCase && (share <= NEVER || cases < NEXT_PART * every || goOwnWays(reason, row, (other) => shareOf(other, value)))) continue;
          // Round LM-C329: nor where every case comes to the step with that value once, and with others before: "After “Processo recebido na unidade” with Unidade “DIRETORIA”, “Deferido” comes next in 78% of the times, after the others in 0%": it is where all files are decided.
          if (next && inCases && beside <= NEVER && inCases[row * asked.length + place] >= EACH_PASSES * within[step]) continue;
          const beyond = Math.abs(Math.asin(Math.sqrt(share)) - Math.asin(Math.sqrt(beside))) * 2 * Math.sqrt(part * cases * others / every);
          // Many times as often is worth more than many times over.
          lines.push({ reason, place: row, step, value, cases, held: does, others, othersHeld: rest, weight: beyond * Math.max(share, beside) / Math.max(0.02, Math.min(share, beside)) ** 0.5 * (share > beside ? 1.5 : 1) * (wrong(step, value) ? 2 : 1) });
        }
      }
      found.push(...lines);
    });
  }
  found.sort((a, b) => b.weight - a.weight);
  const kept: Kept[] = [], silent = ({ item: { reason } }: Kept) => next !== undefined && reason.ofCase;
  for (const item of found.slice(0, SHORTLIST)) {
    yield;
    const same = kept.filter(({ item: other }) => other.step === item.step && (other.value === item.value || values > 2 || other.reason === item.reason));
    const line = kept.find(({ item: other }) => other.step === item.step && other.value === item.value && other.reason === item.reason);
    if (line) {
      const { item: first } = line, gap = first.held / first.cases - first.othersHeld / first.others, own = item.held / item.cases - (first.othersHeld - item.held) / Math.max(1, first.others - item.cases);
      if (line.more.length < MORE && own * Math.sign(gap) >= ALIKE * Math.abs(gap) && item.place !== first.place) line.more.push(item);
      continue;
    }
    // One value is told of once, at the step and with the outcome where it is clearest.
    if (kept.some(({ item: other }) => other.reason === item.reason && other.place === item.place)) continue;
    if (next && (yield* next.beside(item.step, item.value))) continue;
    if (next && !item.reason.ofCase && (yield* onlyWhichTime(item))) continue;
    let stands = true;
    for (const other of same) if (stands) {
      const { left, alike } = yield* besideSlices(item, other.item);
      stands = left;
      if (!alike || other.item.value !== item.value) continue;
      // The very same times: whoever chose "T" waits for "Technik". It is told by the words, not by the code.
      stands = false;
      if (item.reason.labels[item.place].length - item.reason.key.length > other.item.reason.labels[other.item.place].length - other.item.reason.key.length && !other.more.length) { other.also.push(other.item); other.item = item; } else other.also.push(item);
    }
    if (!stands) continue;
    // Nor does one told before it stay where this one is why.
    for (const line of same) if (line.item.value === item.value && !(yield* besideSlices(line.item, item)).left) kept.splice(kept.indexOf(line), 1);
    kept.push({ item, more: [], also: [] });
    if (kept.filter((line) => !silent(line)).length >= TOLD) break;
  }
  return kept.filter((line) => !silent(line));

  /**
   * Round LM-C303: a meter stands at 0 when a car begins to charge and at more when it goes on after a pause: "After “Charging” with meterWh of 0,
   * “SuspendedEVSE” comes next in 9% of the times" was that hardly any car is paused twice.
   */
  function* onlyWhichTime({ reason, place, step }: Found): Slices<boolean> {
    const first = [0, 0], all = [0, 0];
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      let met = false;
      for (let event = starts[index]; event < starts[index + 1]; event++) if (steps[event] === step) {
        const own = reason.at(event, index), side = Number(own === place);
        if (own >= 0) { all[side]++; if (!met) first[side]++; }
        met = true;
      }
    } });
    const [others, own] = first.map((times, side) => times / Math.max(1, all[side]));
    return own >= FIRST_OR_AGAIN && others <= 1 - FIRST_OR_AGAIN || others >= FIRST_OR_AGAIN && own <= 1 - FIRST_OR_AGAIN;
  }

  /** Whether a difference is still there among the times without the value told before; and whether the two are (nearly) the same times. */
  function* besideSlices(item: Found, other: Found): Slices<{ left: boolean; alike: boolean }> {
    const cases = [0, 0, 0, 0], held = [0, 0, 0, 0];
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let event = starts[index]; event < starts[index + 1]; event++) {
      if (came[event] < 0 || steps[event] !== item.step) continue;
      const own = item.reason.at(event, index);
      if (own < 0) continue;
      const side = (own === item.place ? 1 : 0) + (other.reason.at(event, index) === other.place ? 2 : 0);
      cases[side]++;
      if (came[event] === item.value) held[side]++;
    } });
    const gap = item.held / item.cases - item.othersHeld / item.others, left = cases[1] >= FEWEST && cases[0] >= FEWEST ? held[1] / cases[1] - held[0] / cases[0] : 0;
    return { left: left * Math.sign(gap) >= LEFT * Math.abs(gap), alike: cases[3] >= SAME * (cases[1] + cases[2] + cases[3]) };
  }
}

/**
 * Round PF: whether the values of a column each go on in their own way: after the 14th operation of a route comes polishing, after the
 * 15th etching, as the route is laid out. That one of them differs is news where most are alike, as a game's other levels are. Of numbers
 * it must differ from the one below and the one above: the further a case has got, the more often what comes next is its end.
 */
function goOwnWays({ key, labels, single }: Reason, row: number, shareOf: (row: number) => number): boolean {
  const all = labels.map((_, other) => shareOf(other)), shares = all.filter((other) => !Number.isNaN(other)).sort((a, b) => a - b);
  // Several values that go on so, and others that never do: ships are unloaded in the ports they are bound for, and only call at the others.
  if (shares[0] <= NEVER && shares.filter((other) => other >= LEFT * all[row]).length > 1) return true;
  if (shares.length < (single ? 3 : MANY_VALUES)) return Boolean(single);
  const middle = shares[shares.length >> 1], gap = Math.abs(all[row] - middle), apart = (other: number) => Math.abs(other - middle) >= LEFT * gap;
  if (shares.filter(apart).length > Math.max(1, OWN_WAY * shares.length)) return true;
  if (!single) return false;
  const numbers = labels.map((label) => Number(label.slice(key.length + 1).replace(/^“|”$/gu, "")));
  let below = -1, above = -1;
  numbers.forEach((number, other) => {
    if (Number.isNaN(all[other])) return;
    if (number < numbers[row] && (below < 0 || number > numbers[below])) below = other;
    if (number > numbers[row] && (above < 0 || number < numbers[above])) above = other;
  });
  return below < 0 || above < 0 || apart(all[below]) || apart(all[above]);
}

/** A line as it is told, without what came of the steps. */
function toTell({ item, more, also, limit }: Kept): Omit<StepOutcome, "column" | "value"> {
  const { entry } = item.reason;
  if (limit) { const { row, ...told } = limit; return { step: item.step, key: item.reason.key, ...told, keep: { level: entry!.level, row } }; }
  // The others of a line are neither its first value's times nor the further ones'.
  const row = entry && !more.length ? entry.values.find((own) => labelOf({ column: { entry: { ...entry, values: [own] } }, row: 0 }) === item.reason.labels[item.place]) : undefined;
  const others = item.others - more.reduce((sum, { cases }) => sum + cases, 0), othersHeld = item.othersHeld - more.reduce((sum, { held }) => sum + held, 0), short = (label: string) => item.reason.entry ? label.slice(item.reason.key.length + 1) : label;
  return { step: item.step, key: item.reason.key, label: item.reason.labels[item.place], cases: item.cases, held: item.held, others, othersHeld,
    ...(more.length ? { more: more.map((further) => ({ label: short(item.reason.labels[further.place]), cases: further.cases, held: further.held })) } : {}), ...(also.length ? { also: also.slice(0, MORE).map(({ reason, place }) => reason.entry ? reason.labels[place] : `by ${reason.labels[place]}`) } : {}), ...(row ? { keep: { level: entry!.level, row } } : {}) };
}

/** All of a step's times with one value, whatever came of them. */
function total(counts: Int32Array, from: number): number { let sum = 0; for (let at = from; at < from + MOST_VALUES; at++) sum += counts[at]; return sum; }

/** Each event's step. */
function stepsOf(traces: readonly Trace[], starts: Int32Array): Int32Array {
  const lean = leanLog(traces);
  if (lean) return lean.reader.steps;
  const steps = new Int32Array(starts[traces.length]);
  traces.forEach((trace, index) => steps.set(stepsIn(trace), starts[index]));
  return steps;
}
