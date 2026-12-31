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
import { shareText } from "./share-words";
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
  /** Round LM-C279: of all cases that are over, in seconds. */ took: { cases: number; total: number; typical: number; most: number } }

/** Steps a case has at most to be one thing that lasts, and cases there are at least. */
const STEPS = 2, FEWEST = 60;
/** The part of the time that lies with other values than the cases do, for a column to say where it goes. */
const APART = 0.15;
/** A value is named from this part of the time on; so many of them. */
const NAMED = 0.1, MOST_NAMED = 3;
/** How much more often a value goes with another. */
const GAP = 0.15, TIMES = 2, MOST_TOLD = 3;
/** Where (nearly) all cases with a value have the other, the one is only a part of the other: Press-1 stands on line 2. */
const PART_OF = 0.95;

const numbers = (values: readonly string[]) => values.every((value) => /^[\s\d.,+-]+$/.test(value));

export function* oneWaySlices({ table, running }: LogCases, measure: SpanMeasure): Slices<OneWay | null> {
  const { offsets, steps, ends, starts, columns, people } = table, size = table.ids.length;
  if (size < FEWEST || !columns) return null;
  const wide = offsets[1] - offsets[0], from = steps[0], to = steps[offsets[1] - 1];
  if (wide < 1 || wide > STEPS || wide === 1 && !starts) return null;
  const took = new Float64Array(size).fill(NaN);
  let same = true, total = 0, timed = 0;
  yield* inChunks(size, (first, end) => { for (let index = first; index < end && same; index++) {
    const own = offsets[index], last = offsets[index + 1] - 1;
    // A stop that goes on as the log ends has no second step yet.
    if (running[index] && last - own + 1 < wide) continue;
    if (last - own + 1 !== wide || steps[own] !== from || steps[last] !== to) { same = false; return; }
    const begun = starts && !Number.isNaN(starts[own]) ? starts[own] : wide > 1 ? ends[own] : NaN;
    if (!(ends[last] >= begun)) continue;
    took[index] = measure(begun, ends[last]); total += took[index]; timed++;
  } });
  if (!same || timed < FEWEST || !total) return null;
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
  const sorted = took.filter((seconds) => !Number.isNaN(seconds)).sort(), all = { cases: timed, total, typical: (sorted[(timed - 1) >> 1] + sorted[timed >> 1]) / 2, most: sorted[Math.ceil(0.9 * timed) - 1] };
  // Where the steps' own work is known, the time lies in them or between them, which is told of each.
  if ((!goes || !by) && starts && wide > 1) return null;
  if (!goes || !by) return { from, to, goes: null, with: [], took: all };
  const causes = kinds.filter((column) => !saysOver(column, running, size) && !saysLate(column)), late = kinds.find(saysLate);
  const goesWith = late && late !== by ? yield* goesWithSlices(size, causes, late, true) : [];
  return { from, to, goes, with: goesWith.length ? goesWith : yield* goesWithSlices(size, causes, by), took: all };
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
function lastsSentence({ from, to, took: { total, typical, most } }: Pick<OneWay, "from" | "to" | "took">, names: readonly string[], duration: (seconds: number) => string): ComparisonText[] {
  const [half, nine] = [typical, most].map(duration);
  return [...(from === to ? [{ b: `“${names[from]}”` }, " typically takes "] : ["From ", { b: `“${names[from]}” to “${names[to]}”` }, " it typically takes "]), half, ...(nine === half ? [] : [`, in nine of ten cases ${nine} at most`]), `: ${total < 100 * 86_400 ? inHours(total, duration) : inDays(total)} in all.`];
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
