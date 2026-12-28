// Round LM-C250: when nobody did a step for some time, and cases waited for it.
//
// A web shop's refunds of 250 or more are approved by one person, who was away for three weeks in August. What the app
// said was that cases of 250 or more started in July and August took 4.4 days longer, by the wait for "Refund approved":
// true, and it left the reader to find out why. Looked for here are the working days in a row on which a step was not
// done though it was due many times over by its usual pace, while the rest of the log went on and cases waited: of all
// cases, and of those with one value of a column (the one warehouse whose scales were broken). Who does the step alone
// is named, and whether they did anything else meanwhile.
//
// Round LM-C251: nor was it said of a step that had not been done again when the log ends (nobody has inspected anything in
// one district for a month, no citizen was told of a repair since the 14th), which is the one that can still be helped.
import type { SpanMeasure } from "./attribute-breakdown";
import { calendarSeconds } from "./calendar-seconds";
import { kindColumns, NO_VALUE } from "./case-columns";
import { beginTogether, caseSpanSlices, dayWords } from "./case-groups";
import type { ComparisonText } from "./compare";
import { clockDay, clockOffset, UTC_CLOCK, type LogClock } from "./log-clock";
import type { LogCases } from "./over-time";
import { hours, type SheetTable } from "./sheet-export";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { inOrder } from "./sorted";
import { middleOf } from "./timing-overview";

export interface Standstill {
  step: number;
  /** The value whose cases it is told of ("warehouse “Leipzig”"); absent for all. */
  where?: string;
  /** The last time it was done before, and the first time after (ms); with `still` it has not been done since, and `next` is the log's end. */
  last: number; next: number; still?: true;
  /** Who does it (nearly) alone, as the log writes the name, and whether they did nothing else in the log meanwhile. */
  by?: { name: string; always: boolean; away: boolean };
  /** How long the cases that came to it meanwhile typically waited, or have waited so far, and all others. */
  waited: number; usual: number;
  /** Those cases, by their places in the log. */
  ids: Int32Array;
}

const DAY = 86_400_000;
/** Times a step is done, cases that must have waited, and findings told, at most. */
const FEWEST = 60, WAITED = 10, TOLD = 2, MOST_STEPS = 200, MOST_COLUMNS = 20;
/** Working days of its own a step rests at least, how many times it was due then, and how many times as long as nearly all (this share) of its other pauses. */
const DAYS = 4, DUE = 8, LONGER = 2.5, NEARLY = 0.98;
/** A weekday with this share of the step's busiest one is a day it is done on; what the other steps must have kept of their pace meanwhile; how much longer the cases wait than usually. */
const DONE_ON = 0.15, GOES_ON = 0.5, FAR = 2;
/** Its cases must also have waited so much longer than those that came to it shortly before and after: so many times as long as it rested, and this many cases. */
const BESIDE = 3, SEEN = 5;
/** Of the time it rested its cases must typically have waited this share: those that come evenly to a step nobody does wait half of it, and where they waited less, few came. */
const THROUGH = 1 / 3;
/** Of the cases at a step this many must otherwise go on to the one that stands still: else it is not known what they wait for. */
const GO_THERE = 0.6;
/** What has not been done for more than this part of the days before is no longer done, and nobody waits for it. */
const LATELY = 0.5;
/** The step is one person's from this share on. */
const ALONE = 0.95;
/** The same pause of all is not told again of one value, nor of a step before or after it: nearly the same days. */
const SAME = 0.6;

const weekday = (day: number) => ((day + 3) % 7 + 7) % 7;

const standstillsOf = sharedSlices<Standstill[]>();
export const standstillSlices = ({ table }: Pick<LogCases, "table">, clock: LogClock, measure: SpanMeasure): Slices<Standstill[]> => standstillsOf(table, [clock, measure], () => toldSlices(table, clock, measure));

function* toldSlices(table: LogCases["table"], clock: LogClock, measure: SpanMeasure): Slices<Standstill[]> {
  const told: Standstill[] = [];
  // Two steps that nobody does any more are two things to look after, however alike their days are.
  for (const { weight: _, ...item } of yield* foundSlices(table, clock, measure)) if (told.length < TOLD && !told.some((other) => item.still && other.still ? item.step === other.step : Math.min(other.next, item.next) - Math.max(other.last, item.last) >= SAME * Math.min(other.next - other.last, item.next - item.last))) told.push(item);
  return told;
}

/**
 * Round LM-C251: of these cases, which waited longer than usual where they are when the log ends, those that wait for a step nobody has done since:
 * "344 cases stop early. Leave them out" was said of the very ones that somebody has to look after, and "4% end with “Repaired”".
 */
export function* stalledCaseSlices(table: LogCases["table"], stopped: readonly { index: number; step: number }[]): Slices<number[]> {
  if (stopped.length < WAITED) return [];
  const { names, offsets, steps } = table, width = names.length;
  if (width > MOST_STEPS) return [];
  const at = new Set(stopped.map(({ step }) => step)), next = new Map(Array.from(at, (step) => [step, new Float64Array(width)] as const)), lists = names.map((_, step) => next.get(step));
  yield* inChunks(offsets.length - 1, (from, to) => { for (let index = from; index < to; index++) for (let event = offsets[index]; event + 1 < offsets[index + 1]; event++) { const own = lists[steps[event]]; if (own) own[steps[event + 1]]++; } });
  const asked = new Set(Array.from(next.values(), (counts) => counts.indexOf(Math.max(...counts))));
  const waiting = new Set((yield* foundSlices(table, UTC_CLOCK, calendarSeconds, asked)).flatMap(({ ids }) => [...ids]));
  return stopped.flatMap(({ index }) => waiting.has(index) ? [index] : []);
}

type Found = Standstill & { weight: number };

/** All there are, the weightiest first; `notSince`: of these steps only, and those not done again by the log's end. */
function* foundSlices(table: LogCases["table"], clock: LogClock, measure: SpanMeasure, notSince?: ReadonlySet<number>): Slices<Found[]> {
  const { names, ids, offsets, steps, ends, starts, people } = table, size = ids.length, width = names.length;
  if (size < FEWEST || width < 2 || width > MOST_STEPS) return [];
  // Times counted from each case's own start are no days.
  if (beginTogether(yield* caseSpanSlices(table, measure))) return [];
  const moment = (at: number) => starts && starts[at] <= ends[at] ? starts[at] : ends[at];
  // The events of each step in the order they were done, with the case of each; and how many of all fall on each day.
  const often = new Int32Array(width), caseOf = new Int32Array(steps.length);
  let first = Infinity, final = -Infinity;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
    const time = moment(at);
    caseOf[at] = index;
    if (Number.isNaN(time)) continue;
    often[steps[at]]++;
    if (time < first) first = time;
    if (time > final) final = time;
  } });
  const dayOf = (time: number) => Math.floor((time + clockOffset(clock, time) * 60_000) / DAY), begin = first < final ? dayOf(first) : 0, days = first < final ? dayOf(final) - begin + 1 : 0;
  if (days < 4 * 7 || days > 40_000) return [];
  const every = new Int32Array(days), columns = kindColumns(table.columns, people?.names ?? []).slice(0, MOST_COLUMNS), found: Found[] = [];
  yield* inChunks(size, (from, to) => { for (let at = offsets[from]; at < offsets[to]; at++) { const time = moment(at); if (!Number.isNaN(time)) every[dayOf(time) - begin]++; } });
  for (let step = 0; step < width; step++) {
    if (often[step] < FEWEST || notSince && !notSince.has(step)) continue;
    const events = new Int32Array(often[step]);
    let filled = 0;
    yield* inChunks(size, (from, to) => { for (let at = offsets[from]; at < offsets[to]; at++) if (steps[at] === step && !Number.isNaN(moment(at))) events[filled++] = at; });
    const before = found.length;
    found.push(...ofThese(step, events));
    yield;
    // Of one value only where all cases together went on.
    if (found.length > before) continue;
    for (const { label, values, of } of columns) {
      const own = values.map((): number[] => []), latest = notSince ? new Float64Array(values.length).fill(-Infinity) : null;
      // Round LM-C251: asked of every log as it opens, only those are gathered that have not been done for some days.
      if (latest) for (const at of events) { const value = of[caseOf[at]]; if (value !== NO_VALUE && moment(at) > latest[value]) latest[value] = moment(at); }
      if (latest?.every((time) => final - time < DAYS * DAY)) continue;
      for (const at of events) { const value = of[caseOf[at]]; if (value !== NO_VALUE && value < own.length && !(latest && final - latest[value] < DAYS * DAY)) own[value].push(at); }
      for (const [value, list] of own.entries()) if (list.length >= FEWEST && list.length < 0.9 * events.length) found.push(...ofThese(step, Int32Array.from(list), `${label} “${values[value]}”`, (index) => of[index] === value));
      yield;
    }
  }
  found.sort((a, b) => b.weight - a.weight);
  return found;

  function ofThese(step: number, events: Int32Array, where?: string, among?: (index: number) => boolean): Found[] {
    // Only its days are read here: a log of millions is sorted for the few steps that did rest.
    const done = new Int32Array(days), week = new Float64Array(7);
    for (const at of events) { const day = dayOf(moment(at)) - begin; done[day]++; week[weekday(day + begin)]++; }
    const busiest = Math.max(...week), usual = Array.from(week, (count) => count >= DONE_ON * busiest), own = (day: number) => usual[weekday(day + begin)] && every[day] > 0;
    let from = 0, to = days - 1;
    while (!done[from]) from++;
    while (!done[to]) to--;
    // The pauses between two days it was done on, in days it could have been: not those on which nobody did anything.
    const pauses: { after: number; until: number; rested: number }[] = [];
    let after = from, rested = 0, open = 0;
    for (let day = from + 1; day <= to; day++) if (done[day]) { pauses.push({ after, until: day, rested }); after = day; rested = 0; open++; } else if (own(day)) { rested++; open++; }
    const since = sinceThen();
    if (since || notSince) return since ? [since] : [];
    const [longest] = pauses.reduce<{ after: number; until: number; rested: number }[]>((most, pause) => !most.length || pause.rested > most[0].rested ? [pause] : most, []);
    if (!longest || longest.rested < DAYS) return [];
    const pace = events.length / Math.max(1, open - longest.rested + 1), others = pauses.filter((pause) => pause !== longest).map((pause) => pause.rested).sort((a, b) => a - b), nearly = others[Math.min(others.length - 1, Math.floor(NEARLY * others.length))] ?? 0;
    if (!others.length || pace * longest.rested < DUE || longest.rested < LONGER * Math.max(1, nearly)) return [];
    // The house was closed, or the log has nothing of these days: then the other steps rested as well.
    let meanwhile = 0, inside = 0, all = 0, outside = 0;
    for (let day = from; day <= to; day++) { if (!own(day)) continue; const rest = every[day] - done[day]; if (day > longest.after && day < longest.until) { meanwhile += rest; inside++; } else { all += rest; outside++; } }
    if (meanwhile / inside < GOES_ON * all / Math.max(1, outside)) return [];
    let last = -Infinity, next = Infinity;
    for (const at of events) { const time = moment(at), day = dayOf(time) - begin; if (day === longest.after && time > last) last = time; if (day === longest.until && time < next) next = time; }
    // Who came to it while it stood still, and how long all others wait.
    const held: number[] = [], waits: number[] = [], otherwise: number[] = [], earlier: number[] = [], later: number[] = [], beside = BESIDE * (next - last);
    for (const at of events) {
      const index = caseOf[at], since = at > offsets[index] ? ends[at - 1] : NaN, until = moment(at);
      if (!(until >= since) || at > offsets[index] && steps[at - 1] === step) continue;
      if (since >= last && since < next && until >= next) { held.push(index); waits.push(measure(since, until)); }
      else {
        const wait = measure(since, until);
        otherwise.push(wait);
        if (since >= next && since < next + beside) later.push(wait);
        if (since < last && since >= last - beside) earlier.push(wait);
      }
    }
    const waited = middleOf(inOrder(Float64Array.from(waits))), typical = middleOf(inOrder(Float64Array.from(otherwise)));
    if (held.length < WAITED || otherwise.length < FEWEST / 2 || !(waited >= FAR * typical) || !(waited - typical >= measureOfDay())) return [];
    // Round LM-C251: where a step before it takes three weeks longer, nothing comes to this one for three weeks.
    if (!(waited >= THROUGH * measure(last, next))) return [];
    // Nor can it be told from a wait that is longer for good while hardly any case has come and gone since.
    if (later.length < SEEN) return [];
    // An appointment is given three weeks ahead from September on, not one: for two weeks nobody comes, and nothing stood still.
    if ([earlier, later].some((own) => own.length >= SEEN && !(waited >= FAR * middleOf(inOrder(Float64Array.from(own)))))) return [];
    const by = doer(events, last, next);
    return [{ step, ...(where ? { where } : {}), last, next, ...(by ? { by } : {}), waited, usual: typical, ids: Int32Array.from(new Set(held)), weight: held.length * (waited - typical) }];

    /** Round LM-C251: the same of the days from the last time it was done to the end of the log, and the cases that have come to it and still wait. */
    function sinceThen(): Found | null {
      let quiet = 0, meanwhile = 0, all = 0, outside = 0;
      for (let day = from; day < days; day++) { if (!own(day)) continue; const rest = every[day] - done[day]; if (day > to) { meanwhile += rest; quiet++; } else { all += rest; outside++; } }
      const others = pauses.map((pause) => pause.rested).sort((a, b) => a - b), nearly = others[Math.min(others.length - 1, Math.floor(NEARLY * others.length))] ?? 0;
      if (quiet < DAYS || !others.length || events.length / (open + 1) * quiet < DUE || quiet < LONGER * Math.max(1, nearly) || quiet <= others.at(-1)! || quiet > LATELY * outside || meanwhile / quiet < GOES_ON * all / Math.max(1, outside)) return null;
      let last = -Infinity;
      const waits: number[] = [];
      for (const at of events) { const index = caseOf[at], until = moment(at); if (until > last) last = until; if (at > offsets[index] && steps[at - 1] !== step && until >= ends[at - 1]) waits.push(measure(ends[at - 1], until)); }
      if (waits.length < FEWEST / 2) return null;
      const usual = middleOf(inOrder(Float64Array.from(waits))), next = new Float64Array(width), came = new Float64Array(width), stopped: number[] = [];
      for (let index = 0; index < size; index++) {
        if (among && !among(index)) continue;
        for (let at = offsets[index]; at < offsets[index + 1]; at++) {
          if (at + 1 === offsets[index + 1] && ends[at] <= final) stopped.push(index);
          // What usually came of a step is asked of the time before.
          if (!(ends[at] < last && measure(ends[at], last) >= FAR * usual)) continue;
          came[steps[at]]++;
          if (at + 1 < offsets[index + 1] && steps[at + 1] === step) next[steps[at]]++;
        }
      }
      const held = stopped.filter((index) => { const at = offsets[index + 1] - 1, from = steps[at]; return from !== step && next[from] >= GO_THERE * came[from] && came[from] > 0 && (ends[at] >= last || measure(ends[at], last) <= usual); });
      const waited = middleOf(inOrder(Float64Array.from(held, (index) => measure(ends[offsets[index + 1] - 1], final))));
      if (held.length < WAITED || !(waited >= FAR * usual) || !(waited - usual >= measureOfDay()) || !(waited >= THROUGH * measure(last, final))) return null;
      const by = doer(events, last, Infinity);
      return { step, ...(where ? { where } : {}), last, next: final, still: true, ...(by ? { by } : {}), waited, usual, ids: Int32Array.from(held), weight: held.length * (waited - usual) };
    }
  }

  /** A day's length by the clock the waits are counted on: working hours have fewer. */
  function measureOfDay(): number { return measure(first, first + 7 * DAY) / 7; }

  function doer(events: Int32Array, last: number, next: number): Standstill["by"] | undefined {
    if (!people) return undefined;
    const counts = new Map<number, number>();
    for (const at of events) counts.set(people.of[at], (counts.get(people.of[at]) ?? 0) + 1);
    const [[who, most]] = [...counts].sort(([, a], [, b]) => b - a);
    if (who < 0 || most < ALONE * events.length) return undefined;
    let away = true;
    for (let at = 0; at < steps.length && away; at++) if (people.of[at] === who && ends[at] > last && moment(at) < next) away = false;
    return { name: (people.spelled ?? people.names)[who], always: most === events.length, away };
  }
}

/** "1 Aug" of a day in the year of the other one, "1 Aug 2025" else. */
const daysBetween = (clock: LogClock, last: number, next: number): string => {
  const [from, to] = [last, next].map((time) => clockDay(clock, time));
  return `between ${from.slice(0, 4) === to.slice(0, 4) ? dayWords(from).replace(/ \d{4}$/, "") : dayWords(from)} and ${dayWords(to)}`;
};

/** What was not done, and when: "“Refund approved” was not done between 1 Aug and 25 Aug 2025", "“Inspected” has not been done since 31 Oct 2025". */
const restedWords = (step: string, { last, next, still }: Standstill, clock: LogClock) => still ? `“${step}” has not been done since ${dayWords(clockDay(clock, last))}` : `“${step}” was not done ${daysBetween(clock, last, next)}`;

/** "“Refund approved” was not done between 1 Aug and 25 Aug 2025: 47 cases waited for it, typically 11.3 days instead of 8 hours. Only m.keller does it, and did nothing else in the log then."
 * "“Citizen informed” has not been done since 14 Nov 2025: 214 cases wait where it usually comes next, typically for 9 days so far instead of 6 hours." */
export function standstillSentence(item: Standstill, names: readonly string[], clock: LogClock, duration: (seconds: number) => string): ComparisonText[] {
  const { step, where, still, by, waited, usual, ids } = item, cases = `${ids.length.toLocaleString("en-US")} cases`;
  return [...(where ? ["With ", { b: where }, ", "] : []), { b: restedWords(names[step], item, clock) }, `: ${still ? `${cases} wait where it usually comes next, typically for ${duration(waited)} so far` : `${cases} waited for it, typically ${duration(waited)}`} instead of ${duration(usual)}.${by ? ` ${by.always ? `Only ${by.name} does it` : `It is nearly always ${by.name} who does it`}${by.away ? still ? ", and has done nothing else in the log since" : ", and did nothing else in the log then" : ""}.` : ""}`];
}

/** Whether months in which cases took longer than before and after are those of a standstill: by their wait for the step, and with most of the
 * cases that waited, or most of the time they took longer by. */
export function behindStandstill({ step, ids, waited, usual }: Standstill, { reasons, behind, mean, cases }: { reasons: readonly { to: number }[]; behind: Int32Array; mean: readonly [number, number]; cases: readonly [number, number] }): boolean {
  if (reasons[0]?.to !== step) return false;
  const started = new Set(behind), both = ids.reduce((sum, index) => sum + Number(started.has(index)), 0);
  return 2 * both >= ids.length || 2 * both * (waited - usual) >= (mean[1] - mean[0]) * cases[1];
}

/** The cases that waited, as a filter names them. */
export const standstillCases = ({ step, where, last, next, still }: Standstill, names: readonly string[], clock: LogClock): string => `cases ${where ? `with ${where} ` : ""}${still ? `that wait for “${names[step]}”, not done since ${dayWords(clockDay(clock, last))}` : `that waited for “${names[step]}” ${daysBetween(clock, last, next)}`}`;

export function standstillTable(items: readonly Standstill[], names: readonly string[], working: boolean): SheetTable {
  const unit = working ? "working hours" : "hours";
  return {
    name: "Steps that stood still",
    columns: [{ header: "Step" }, { header: "Cases" }, { header: "Last done before", kind: "date" }, { header: "First done after", kind: "date" }, { header: "Done by" }, { header: "Cases that waited", kind: "count" }, { header: `Typical wait then (${unit})`, kind: "hours" }, { header: `Typical wait otherwise (${unit})`, kind: "hours" }],
    rows: items.map(({ step, where, last, next, still, by, ids, waited, usual }) => [names[step], where ? `with ${where}` : "all", { date: last }, still ? "not done again" : { date: next }, by?.name ?? "", ids.length, hours(waited), hours(usual)]),
  };
}
