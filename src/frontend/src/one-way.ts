// Round LM-C275: a log whose cases are all one thing that lasts: a machine's stops, outages, phone calls, stays.
//
// A workshop's list of stops ("Stopped at", "Running again at", "Reason", "Machine") opened with "Every case takes the same path"
// and "Cases spend most time between “Stopped” and “Running again”: 100% of all the time between steps", which anybody who keeps such
// a list knows. It is kept to see what the time goes to, and what stops which machine: planned maintenance is one stop in 27 and a
// quarter of the hours, and a third of one lathe's stops are broken tools, 7% of the others'. As no case goes another way than the
// others, no finding of what comes of the cases said a word about it. Here the hours are added up by the column that parts them best,
// and its values are held against those of the other columns.
import { saysNothing, type SpanMeasure } from "./attribute-breakdown";
import { NO_VALUE, saysDelay, saysInTime, saysOutcome, saysWhen, type CaseColumn } from "./case-columns";
import { beyondLuck, errorsAmong, fewestOf } from "./chance";
import type { ComparisonText } from "./compare";
import type { LogCases } from "./over-time";
import { STOPPED } from "./case-target";
import { saysItIsOpen } from "./verdict-words";
import { shareText } from "./share-words";
import { DONE_ONES, STILL_TO_DO, toDoSlices } from "./list-to-do";
import { inChunks, type Slices } from "./slices";

/** The time of all cases by the values of the column that parts it best. */
export interface TimeGoes {
  label: string;
  /** Of all cases, in seconds. */
  total: number;
  cases: number;
  /** Most time first. */
  values: readonly { value: string; total: number; cases: number }[];
}
/** How much more often the cases with one value have one of that column. */
export interface GoesWith { label: string; value: string; of: { label: string; value: string }; held: number; cases: number; othersHeld: number; others: number; /** Places of the cases with both. */ ids: Int32Array }
export interface OneWay { /** The step the time goes by from, and the one up to which it does; the same where a step has a start and an end. */ from: number; to: number; /** Null where every value's cases take their part of the time. */ goes: TimeGoes | null; with: readonly GoesWith[];
  /** Round LM-C279: of all cases that are over, in seconds. */ took: { cases: number; total: number; typical: number; most: number };
  /** Round LM-C366: where the cases end with one of several steps ("Done", "Won't Do"), how long it typically takes up to each, most cases first. */
  ends?: readonly { step: number; cases: number; typical: number; /** Whether the others take longer, or less time, beyond luck. */ apart: boolean }[];
  /** Round LM-C366: the cases that came to an end and those that have not yet, and for how long half of the latter have been open (seconds). */
  over?: { cases: number; open: number; /** Of these, those that lay far longer than the others took when the log ended. */ left: number; openFor: number; /** Places of the open ones. */ ids: Int32Array; /** Round LM-C368: the steps they stand at, most cases first, where there is more than one. */ stand?: readonly { step: number; cases: number }[] } }
/** Round LM-C368: the same of a list with more dates a case (list-to-do.ts), and the paths of those that are over, the most common first. */
export interface LongList extends OneWay { over: NonNullable<OneWay["over"]>; paths: readonly { activities: readonly number[]; cases: number }[] }

/** Steps a case has at most to be one thing that lasts, and cases there are at least. */
const STEPS = 2, FEWEST = 60;
/** Ends the cases may come to, and how many of them are told of by name. */
const MOST_ENDS = 12, ENDS_NAMED = 3;
/** Cases from which on "in nine of ten" is said of them. */
const NINE_OF_TEN = 10;
/** The part of the time that lies with other values than the cases do, for a column to say where it goes. */
const APART = 0.15;
/** A value is named from this part of the time on; so many of them. */
const NAMED = 0.1, MOST_NAMED = 3;
/** How much more often a value goes with another. */
const GAP = 0.15, TIMES = 2, MOST_TOLD = 3;
/** Where (nearly) all cases with a value have the other, the one is only a part of the other: Press-1 stands on line 2. */
const PART_OF = 0.95;

const numbers = (values: readonly string[]) => values.every((value) => /^[\s\d.,+-]+$/.test(value));

export function* oneWaySlices({ table, running, end: logEnd }: LogCases, measure: SpanMeasure): Slices<OneWay | null> {
  const { offsets, steps, ends, starts, columns, people, names } = table, size = table.ids.length;
  if (size < (starts ? FEWEST : DONE_ONES) || !columns) return null;
  // Round LM-C366: a list with the latest ticket first begins with one that is still open and has one step alone, and nothing was said of how long any took.
  // Nor does one that is "Pending" since yesterday say what the others come to.
  const openStep = starts ? [] : names.map(saysItIsOpen), isOpen = (index: number) => running[index] !== 0 && (offsets[index + 1] - offsets[index] < STEPS || !starts) || openStep[steps[offsets[index + 1] - 1]];
  let whole = 0;
  while (!starts && whole < size - 1 && isOpen(whole)) whole++;
  const wide = offsets[whole + 1] - offsets[whole], from = steps[0], to = steps[offsets[whole + 1] - 1], comesTo = new Set([to]);
  if (wide < 1 || wide > STEPS || wide === 1 && !starts) return null;
  const took = new Float64Array(size).fill(NaN), openFor: number[] = [], openOnes: number[] = [];
  let same = true, total = 0, timed = 0, left = 0;
  yield* inChunks(size, (first, end) => { for (let index = first; index < end && same; index++) {
    const own = offsets[index], last = offsets[index + 1] - 1;
    if (steps[own] !== from || last > own && steps[last] === from && !starts) { same = false; return; }
    // A stop that goes on as the log ends has no second step yet.
    if (isOpen(index) && last - own + 1 <= wide && (last - own + 1 < wide || !starts)) { if (running[index] === STOPPED) left++; openFor.push(measure(ends[own], logEnd)); openOnes.push(index); continue; }
    if (last - own + 1 !== wide) { same = false; return; }
    // Nor is a ticket that is done another thing than one that will not be: both are closed.
    if (!comesTo.has(steps[last]) && (starts || steps[last] === from || comesTo.add(steps[last]).size > MOST_ENDS)) { same = false; return; }
    const begun = starts && !Number.isNaN(starts[own]) ? starts[own] : wide > 1 ? ends[own] : NaN;
    if (!(ends[last] >= begun)) continue;
    took[index] = measure(begun, ends[last]); total += took[index]; timed++;
  } });
  // Round LM-C367: of a short list too it is said how many are closed, how many are open and how long those took: a team has 40 tickets, not 400.
  const short = timed < FEWEST;
  if (!same || !total || short && (starts || timed < DONE_ONES || openFor.length < STILL_TO_DO * timed)) return null;
  const over = { cases: size - openFor.length, open: openFor.length, left, openFor: openFor.length ? medianOf(Float64Array.from(openFor).sort()) : 0, ids: Int32Array.from(openOnes) };
  if (comesTo.size > 1) {
    yield;
    const all = tookInAll(took, total);
    return { from, to, goes: null, with: [], took: all, ends: yield* endsOfSlices(comesTo, took, all, (index) => steps[offsets[index + 1] - 1]), over };
  }
  if (short) return { from, to, goes: null, with: [], took: tookInAll(took, total), over };
  const known = new Set(people?.names ?? []), kinds = [...columns.values()].filter(({ label, values, tells }) => tells && values.length > 1 && !numbers(values) && !saysWhen(label) && !saysInTime(label) && !saysDelay(label) && 2 * values.filter((value) => known.has(value.trim().toLowerCase())).length < values.length);
  let goes: TimeGoes | null = null, by: CaseColumn | null = null, most = APART;
  for (const column of kinds) {
    yield;
    const sums = column.values.map((value) => ({ value, total: 0, cases: 0 }));
    let all = 0, cases = 0;
    for (let index = 0; index < size; index++) { const own = column.of[index]; if (own === NO_VALUE || Number.isNaN(took[index])) continue; sums[own].total += took[index]; sums[own].cases++; all += took[index]; cases++; }
    if (cases < 0.9 * timed || !all) continue;
    const apart = sums.reduce((sum, item) => sum + Math.abs(item.total / all - item.cases / cases), 0) / 2;
    if (apart > most) { most = apart; by = column; goes = { label: column.label, total: all, cases, values: sums.filter((item) => item.cases).sort((a, b) => b.total - a.total) }; }
  }
  yield;
  const all = tookInAll(took, total);
  // Where the steps' own work is known, the time lies in them or between them, which is told of each.
  if ((!goes || !by) && starts && wide > 1) return null;
  if (!goes || !by) return { from, to, goes: null, with: [], took: all, over };
  const causes = kinds.filter((column) => !saysOver(column, running, size) && !saysLate(column)), late = kinds.find(saysLate);
  const goesWith = late && late !== by ? yield* goesWithSlices(size, causes, late, true) : [];
  return { from, to, goes, with: goesWith.length ? goesWith : yield* goesWithSlices(size, causes, by), took: all, over };
}

/** How many cases come to each end, and how long it typically takes up to there. `took`: NaN for those that are not over. */
function* endsOfSlices(comesTo: Iterable<number>, took: Float64Array, { cases: timed, typical }: OneWay["took"], endOf: (index: number) => number): Slices<NonNullable<OneWay["ends"]>> {
  const steps = [...comesTo], longer = (times: Float64Array) => { let count = 0; for (const seconds of times) if (seconds > typical) count++; return count; }, slow = longer(took), byEnd: NonNullable<OneWay["ends"]>[number][] = [];
  for (const step of steps) {
    yield;
    const own = took.filter((seconds, index) => !Number.isNaN(seconds) && endOf(index) === step).sort(), cases = own.length;
    if (cases) byEnd.push({ step, cases, typical: medianOf(own), apart: Math.min(cases, timed - cases) >= fewestOf(timed) && beyondLuck(longer(own), cases, slow - longer(own), timed - cases, errorsAmong(steps.length)) });
  }
  return byEnd.sort((a, b) => b.cases - a.cases);
}

/**
 * Round LM-C368: how many cases of a list with more than two dates a case are over, where the others stand and how long those that are over took. Of a helpdesk's tickets with
 * their first response, the day they were resolved and the day they were closed it was told that "81% of the cases take the most common path", where the others are those still
 * open, and "Half the cases finish within 7.7 days", where those closed took 9.9. Null in any other log.
 */
export function* listedSlices({ table, running, end: logEnd }: LogCases, measure: SpanMeasure): Slices<LongList | null> {
  const { offsets, steps, ends, ids } = table, size = ids.length, open = yield* toDoSlices(table, running);
  if (!open) return null;
  const took = new Float64Array(size).fill(NaN), openFor: number[] = [], openOnes: number[] = [], comesTo = new Set<number>(), begin = new Map<number, number>(), stand = new Map<number, number>(), ways = new Map<string, number>();
  for (let index = 0; index < size; index++) begin.set(steps[offsets[index]], (begin.get(steps[offsets[index]]) ?? 0) + 1);
  const [from] = [...begin].reduce((most, own) => own[1] > most[1] ? own : most);
  let total = 0, left = 0, longest = 0;
  yield* inChunks(size, (first, to) => { for (let index = first; index < to; index++) {
    const own = offsets[index], last = offsets[index + 1] - 1, step = steps[last];
    longest = Math.max(longest, last - own + 1);
    if (open[index]) { if (running[index] === STOPPED) left++; openOnes.push(index); openFor.push(measure(ends[own], logEnd)); stand.set(step, (stand.get(step) ?? 0) + 1); continue; }
    comesTo.add(step);
    const way = steps.subarray(own, last + 1).join();
    ways.set(way, (ways.get(way) ?? 0) + 1);
    // One whose first date is missing is over, but nobody knows how long it took.
    if (steps[own] === from && ends[last] >= ends[own]) { took[index] = measure(ends[own], ends[last]); total += took[index]; }
  } });
  if (longest <= STEPS || comesTo.size > MOST_ENDS || !total) return null;
  yield;
  const all = tookInAll(took, total), [to] = comesTo, known = openFor.filter((seconds) => !Number.isNaN(seconds)), standing = [...stand].map(([step, cases]) => ({ step, cases })).sort((a, b) => b.cases - a.cases || a.step - b.step);
  return {
    from, to, goes: null, with: [], took: all, ...(comesTo.size > 1 ? { ends: yield* endsOfSlices(comesTo, took, all, (index) => steps[offsets[index + 1] - 1]) } : {}),
    over: { cases: size - openOnes.length, open: openOnes.length, left, openFor: known.length ? medianOf(Float64Array.from(known).sort()) : 0, ids: Int32Array.from(openOnes), ...(standing.length > 1 ? { stand: standing } : {}) },
    paths: [...ways].map(([way, cases]) => ({ activities: way.split(",").map(Number), cases })).sort((a, b) => b.cases - a.cases),
  };
}

/** Of times in order. */
const medianOf = (sorted: Float64Array): number => (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2;
function tookInAll(took: Float64Array, total: number): OneWay["took"] {
  const sorted = took.filter((seconds) => !Number.isNaN(seconds)).sort();
  return { cases: sorted.length, total, typical: medianOf(sorted), most: sorted[Math.ceil(0.9 * sorted.length) - 1] };
}

/** Values that say a case was late. */
const CAME_LATE = /(^|[^\p{L}])(?<!not )(late|delayed|overdue|versp[äa]tet|en retard|con retraso|in ritardo|atrasad[oa]|te laat)([^\p{L}]|$)/iu;
/** How much more often the cases with a value are late: as many of all may be, less than for the other findings. */
const TIMES_LATE = 1.5;
/**
 * Round LM-C325: a list of orders says of each whether it came late. "30% of the cases with Delivery Status “Late delivery” have Shipping Mode “First Class”, 3% of the
 * others" had it the wrong way round: nearly every order sent first class was late. Whether a case came late is held against its other columns, never named as what brings them about.
 */
const saysLate = ({ label, values }: CaseColumn): boolean => saysOutcome(label) && values.length <= 8 && values.some((value) => CAME_LATE.test(value));

/** The part of a value's cases that must all be over, or all still go on. */
const ALL_ALIKE = 0.95;
/**
 * Round LM-C321: whether a column only says which cases are over ("Status": "Closed", "Open"). Of a city's service requests the first thing told was
 * "41% of the cases with Status “Closed” have Agency “NYPD”, 13% of the others", which is that the police are quick, the wrong way round.
 */
function saysOver({ of, values }: CaseColumn, running: ArrayLike<unknown>, size: number): boolean {
  const open = new Int32Array(values.length), cases = new Int32Array(values.length);
  for (let index = 0; index < size; index++) if (of[index] !== NO_VALUE) { cases[of[index]]++; if (running[index]) open[of[index]]++; }
  const shares = values.flatMap((_, at) => cases[at] ? [open[at] / cases[at]] : []);
  return shares.some((share) => share >= ALL_ALIKE) && shares.every((share) => share >= ALL_ALIKE || share <= 1 - ALL_ALIKE);
}

/** The values of the other columns that go with one of `by`. */
function* goesWithSlices(size: number, kinds: readonly CaseColumn[], by: CaseColumn, late = false): Slices<GoesWith[]> {
  const { of: what, values: whats, label } = by, all = new Int32Array(whats.length), fewest = fewestOf(size), found: (GoesWith & { weight: number })[] = [];
  let looked = 0;
  for (const other of kinds) {
    if (other === by) continue;
    yield;
    const both = other.values.map(() => new Int32Array(whats.length)), cases = new Int32Array(other.values.length);
    all.fill(0);
    let counted = 0;
    for (let index = 0; index < size; index++) { const own = other.of[index], has = what[index]; if (own === NO_VALUE || has === NO_VALUE) continue; both[own][has]++; cases[own]++; all[has]++; counted++; }
    for (const [own, held] of both.entries()) {
      const others = counted - cases[own];
      if (cases[own] < fewest || others < fewest || saysNothing(other.values[own])) continue;
      for (const [has, times] of held.entries()) {
        if (saysNothing(whats[has]) || late && !CAME_LATE.test(whats[has])) continue;
        looked++;
        const share = times / cases[own], rest = all[has] - times, beside = rest / others;
        if (share - beside < GAP || share < (late ? TIMES_LATE : TIMES) * beside || !late && share >= PART_OF) continue;
        found.push({ label: other.label, value: other.values[own], of: { label, value: whats[has] }, held: times, cases: cases[own], othersHeld: rest, others, ids: placesOf(size, (index) => other.of[index] === own && what[index] === has), weight: (share - beside) * Math.sqrt(cases[own]) });
      }
    }
  }
  const errors = errorsAmong(looked), told: GoesWith[] = [];
  // A line is what its two machines are: of what stops both, the one it is told of most clearly.
  for (const { weight: _, ...item } of found.sort((a, b) => b.weight - a.weight)) if (told.length < MOST_TOLD && !told.some(({ of }) => of.value === item.of.value) && beyondLuck(item.held, item.cases, item.othersHeld, item.others, errors)) told.push(item);
  return told;
}

function placesOf(size: number, holds: (index: number) => boolean): Int32Array {
  const places: number[] = [];
  for (let index = 0; index < size; index++) if (holds(index)) places.push(index);
  return Int32Array.from(places);
}

/** Round LM-C279: "From “Start time” to “End time” it typically takes 48 minutes, in nine of ten cases 1.7 hours at most: 1,305 hours in all." */
function lastsSentence({ from, to, took: { cases, total, typical, most }, ends, over }: Pick<OneWay, "from" | "to" | "took" | "ends" | "over">, names: readonly string[], duration: (seconds: number) => string): ComparisonText[] {
  const half = duration(typical), nine = cases < NINE_OF_TEN ? half : duration(most);
  // Round LM-C366: "From “Created” to the end it typically takes 7.2 days, in nine of ten cases 29 days at most: 7.5 days to “Done” and 3 days to “Won't Do”."
  if (ends) {
    const told = ends.filter((end) => end.cases >= fewestOf(cases)).slice(0, ENDS_NAMED);
    return ["From ", { b: `“${names[from]}”` }, " to the end it typically takes ", { b: half }, ...(nine === half ? [] : [`, in nine of ten cases ${nine} at most`]),
      ...(ends.some(({ apart }) => apart) && told.length > 1 ? told.flatMap((end, at): ComparisonText[] => [!at ? ": " : at === told.length - 1 ? " and " : ", ", `${duration(end.typical)} to `, { b: `“${names[end.step]}”` }]) : []), "."];
  }
  return [...(from === to ? [{ b: `“${names[from]}”` }, " typically takes "] : ["From ", { b: `“${names[from]}” to “${names[to]}”` }, " it typically takes "]), half, ...(nine === half ? [] : [`, in nine of ten cases ${nine} at most`]), over && over.open >= STILL_TO_DO * cases ? "." : `: ${total < 100 * 86_400 ? inHours(total, duration) : inDays(total)} in all.`];
}
/**
 * Round LM-C366: "330 of the 400 cases have come to “Closed”, 70 are still open, half of them for 12 days or more." A list of tickets said "84% of the cases take the
 * most common path (Created → Closed); the others all take the same other path", which is that they are open. Null where all are over and end alike.
 */
export function comeToSentence({ from, to, over, ends, took }: OneWay, names: readonly string[], duration: (seconds: number) => string, /** Round LM-C368: says how long that typically took as well, where no line of its own does. */ after = false): ComparisonText[] | null {
  if (!over || from === to || !over.open && !ends) return null;
  const { cases, open, left, openFor } = over, all = cases + open, number = (value: number) => value.toLocaleString("en-US");
  const named = (ends ?? []).slice(0, (ends?.length ?? 0) > ENDS_NAMED + 1 ? ENDS_NAMED : ENDS_NAMED + 1), rest = (ends ?? []).slice(named.length).reduce((sum, end) => sum + end.cases, 0);
  // 87.5% and 12.5% are "88% and 12%", as how the cases end has it (how-they-end.ts).
  const parts = [...named.map((end, at): ComparisonText[] => [`${shareText(at && ends!.length === 2 ? end.cases - 1e-6 : end.cases, cases)} with “${names[end.step]}”`]), ...(rest ? [[`${shareText(rest, cases)} otherwise`]] : [])];
  const typically = after ? [", typically after ", { b: duration(took.typical) }] : [];
  return [{ b: open ? `${number(cases)} of the ${number(all)} cases` : `All ${number(all)} cases` }, ends ? " are over" : ` ${cases === 1 ? "has" : "have"} come to `,
    ...(ends ? [...typically, after ? ": " : ", ", ...parts.flatMap((part, at) => [...(at ? [at === parts.length - 1 ? " and " : ", "] : []), ...part])] : [{ b: `“${names[to]}”` }, ...typically]),
    ...(open ? ["; ", { b: number(open) }, left ? ` ${open === 1 ? "has" : "have"} no end yet` : ` ${open === 1 ? "is" : "are"} still open`, ...(openFor > 0 ? [open === 1 ? `, for ${duration(openFor)}` : `, half of them for ${duration(openFor)} or longer`] : []), ...standText(over, names)] : []), "."];
}
/** Steps named of those the open cases stand at. */
const STAND_NAMED = 3;
/** ": 58 at “First response time” and 22 at “Resolved”", where more than one is open. */
function standText({ open, stand }: NonNullable<OneWay["over"]>, names: readonly string[]): ComparisonText[] {
  if (!stand) return [];
  const named = stand.slice(0, stand.length > STAND_NAMED + 1 ? STAND_NAMED : STAND_NAMED + 1), rest = open - named.reduce((sum, { cases }) => sum + cases, 0), number = (value: number) => value.toLocaleString("en-US");
  const parts = [...named.map(({ step, cases }) => `${number(cases)} at “${names[step]}”`), ...(rest ? [`${number(rest)} elsewhere`] : [])];
  return [`: ${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`];
}
/** Round LM-C368: "Of those that are over 73% take the most common path (Received → Quoted → Repaired → Returned); the others all take the same other path." */
export function overPathSentence({ paths, over }: LongList, pathText: (activities: readonly number[]) => string): ComparisonText[] {
  const [top] = paths, number = (value: number) => value.toLocaleString("en-US");
  if (paths.length === 1) return ["All of those that are over ", { b: "took the same path" }, ` (${pathText(top.activities)}).`];
  let covering = 0, sum = 0;
  while (sum < 0.8 * over.cases) sum += paths[covering++].cases;
  return top.cases < 2 ? ["Of those that are over ", { b: "no two take the same path" }, "."] : ["Of those that are over, ", { b: shareText(top.cases, over.cases) }, ` take the most common path (${pathText(top.activities)})`,
    paths.length === 2 ? "; the others all take the same other path." : covering === paths.length || covering === 1 ? `; the others take ${number(paths.length - 1)} different paths.` : `; ${number(covering)} of their ${number(paths.length)} different paths cover 80%.`];
}
/** "All stops together"-like: "The time from “Stopped” to “Running again” adds up to 1,905 hours: 28% of it with Reason “Planned maintenance” (4% of the cases), …" */
export function timeGoesSentence(way: OneWay, names: readonly string[], duration: (seconds: number) => string): ComparisonText[] {
  if (!way.goes) return lastsSentence(way, names, duration);
  const { from, to, goes: { label, total, cases, values } } = way;
  const named = values.filter((item) => item.total >= NAMED * total).slice(0, MOST_NAMED);
  return ["The time ", from === to ? `“${names[from]}” takes` : `from “${names[from]}” to “${names[to]}”`, " adds up to ", { b: inTotal(total, duration) }, ": ",
    ...named.flatMap((item, at): ComparisonText[] => [at ? at === named.length - 1 ? " and " : ", " : "", { b: shareText(item.total, total) }, `${at ? " with" : " of it with"} `, { b: at ? `“${item.value}”` : `${label} “${item.value}”` }, ` (${shareText(item.cases, cases)}${at ? "" : " of the cases"})`]), "."];
}
const inDays = (seconds: number): string => `${Math.round(seconds / 86_400).toLocaleString("en-US")} days`;
/** Round LM-C308: of 14,000 people's waits for an appointment "2,856,074 hours" says nothing any more: days, where it is years. */
const YEARS = 10 * 365 * 86_400;
const inTotal = (seconds: number, duration: (seconds: number) => string): string => seconds < YEARS ? inHours(seconds, duration) : inDays(seconds);
/** Of many short times nobody wants to read "79 days": hours are what is booked. */
const inHours = (seconds: number, duration: (seconds: number) => string): string => seconds < 10 * 3600 ? duration(seconds) : `${Math.round(seconds / 3600).toLocaleString("en-US")} hours`;

/** "33% of the cases with Machine “CNC-07” have Reason “Tool breakage”, 7% of the others." */
export const goesWithSentence = ({ label, value, of, held, cases, othersHeld, others }: GoesWith): ComparisonText[] =>
  [{ b: `${shareText(held, cases)} of the cases with ${label} “${value}”` }, " have ", { b: `${of.label} “${of.value}”` }, `, ${othersHeld ? shareText(othersHeld, others) : "none"} of the others.`];
export const goesWithCases = ({ label, value, of }: GoesWith): string => `cases with ${label} “${value}” and ${of.label} “${of.value}”`;
