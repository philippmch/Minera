// Round LM-C271: what else is asked of a time sheet: how much of it is billable, who has weeks without an entry, and which projects
// are over their budget.
//
// LM-C270 adds the hours up by person and month. Harvest, Clockify, Toggl and the like say of each entry whether it can be billed
// ("Billable?": Yes), an engineering office writes each project's budget on every row, Jira's worklogs the estimate of their issue, and
// whoever sends such a list around wants to know who has not filled in theirs. All of it was in the file and nothing said it.
import type { CaseTarget } from "./case-target";
import { MET, MISSED, OPEN } from "./case-target";
import { numberIn } from "./case-amounts";
import { dayWords } from "./case-groups";
import type { ComparisonText } from "./compare";
import { sharesApart } from "./compare";
import { durationColumn, durationSeconds, unitOfName, type DurationReading, type DurationUnit } from "./csv-durations";
import type { FlatCases } from "./flat-cases";
import { changePoint } from "./group-overview";
import { cellAt, eventsIn } from "./lean-cases";
import { clockOffset, type LogClock } from "./log-clock";
import { shareText } from "./share-words";
import type { SheetTable } from "./sheet-export";
import { inChunks, type Slices } from "./slices";
import { caseSteps, findStartSource } from "./step-durations";
import { mostOften, type LateWhy } from "./target-late";
import type { Trace } from "./types";

export const plainName = (name: string): string => name.replace(/^\w+:/u, "").replace(/([a-z])([A-Z])/g, "$1 $2").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const labelOf = (key: string) => key.replace(/^\w+:/u, "");
const DAY = 86_400_000;

/** Cases, and rows of each, read to find a column. */
const SAMPLED = 1000, ROWS_OF_EACH = 200;
/** The cells of the columns whose name holds `named`, of some of the cases. */
export function sampledCells(traces: readonly Trace[], named: (name: string) => boolean): Map<string, string[]> {
  const cells = new Map<string, string[] | null>();
  for (let index = 0, every = Math.max(1, Math.floor(traces.length / SAMPLED)); index < traces.length; index += every) {
    let rows = 0;
    for (const { attributes } of traces[index].events) {
      if (++rows > ROWS_OF_EACH) break;
      if (attributes) for (const key in attributes) {
        let own = cells.get(key);
        if (own === undefined) cells.set(key, own = named(plainName(key)) ? [] : null);
        if (own && attributes[key]) own.push(attributes[key]);
      }
    }
  }
  return new Map([...cells].flatMap(([key, own]) => own?.length ? [[key, own] as const] : []));
}

/** `visit` for each step of the flat cases, with a function that gives its cell in a column. */
function* eachStep(table: Pick<FlatCases, "offsets">, traces: readonly Trace[], visit: (at: number, index: number, event: Trace["events"][number]) => void): Slices<void> {
  const source = findStartSource(traces), { offsets } = table;
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
    const { events } = traces[index], own = source ? caseSteps(traces[index], source) : null, first = offsets[index], many = own?.length ?? eventsIn(traces[index]);
    for (let place = 0; place < many; place++) visit(first + place, index, events[own ? own[place].event : place]);
  } });
}

const BILLABLE = /billable|chargeable|abrechenbar|verrechenbar|fakturierbar|facturable|decl?arabel|fatturabile/, BILLED = /(?:^|[^a-z])(?:billed|invoiced|abgerechnete?|fakturierte?)[ _-]?(?:hours?|hrs?|std|stunden|time|minutes?|zeit)/, NO_TIME = /rate|satz|cost|kosten|price|preis|tarif|amount|betrag|total|sum|currency|\bby\b|date|datum/;
/** Hours that were or can be billed, not all that were worked. */
export const billedHours = (name: string): boolean => (BILLABLE.test(name) || BILLED.test(name)) && !NO_TIME.test(name);
const YES = /^(?:yes|y|true|1|ja|j|x|oui|si|sí|sim|wahr|billable|chargeable|abrechenbar|verrechenbar|facturable)$/i, NO = /^(?:no|n|false|0|nein|non|não|nao|nee|falsch|(?:non|not|un)[ -]?(?:billable|chargeable)|nicht (?:abrechenbar|verrechenbar)|non facturable)$/i;

/** The seconds of each step that can be billed, NaN where nothing says so; null where no column does, or it says the same of all. `hours`: the column with the hours worked. */
export function* billableSlices(table: Pick<FlatCases, "offsets" | "steps">, traces: readonly Trace[], hours: string, seconds: Float64Array): Slices<{ column: string; of: Float64Array } | null> {
  for (const [key, cells] of sampledCells(traces, billedHours)) {
    if (key === hours) continue;
    const said = cells.every((cell) => YES.test(cell.trim()) || NO.test(cell.trim())), marks = said && !cells.some((cell) => NO.test(cell.trim()));
    const read = said ? null : durationColumn(key, cells), name = plainName(key);
    if (!said && !read) continue;
    const reading: DurationReading | null = read && { ...read.reading, unit: read.reading.unit ?? (/min/.test(name) ? "min" : "h") };
    const of = new Float64Array(table.steps.length).fill(NaN), known = new Map<string, number | boolean>();
    let some = false, less = false;
    yield* eachStep(table, traces, (at, _, event) => {
      const cell = cellAt(event, key)?.trim(), all = seconds[at];
      if (Number.isNaN(all)) return;
      // Where a tick is all there is, no tick is a no.
      if (!cell) { if (marks) { of[at] = 0; less ||= all > 0; } return; }
      let value = known.get(cell);
      if (value === undefined) { value = reading ? durationSeconds(cell, reading) ?? NaN : YES.test(cell); if (known.size < 20_000) known.set(cell, value); }
      const own = typeof value === "number" ? value : value ? all : 0;
      of[at] = own;
      some ||= own > 0; less ||= own < all;
    });
    if (some && less) return { column: labelOf(key), of };
  }
  return null;
}

/** Whose hours are billable far less often than the others', and since when more, or fewer, are. */
export interface BillableTold { least?: { name: string; share: number; others: number }; since?: { name: string; before: number; since: number } }
/** The entries of a person, or a month, for them to be told; how far apart their hours' shares must be. */
const FEW_ENTRIES = 20, APART = 0.1;
export function billableTold({ people, periods, wide, hours, billable, entries, billed }: {
  people: readonly string[]; periods: readonly string[]; wide: number;
  /** Seconds a person and period; how many entries, and how many of them can be billed for the larger part. */ hours: Float64Array; billable: Float64Array; entries: Float64Array; billed: Float64Array;
}): BillableTold {
  const sum = (of: Float64Array, holds: (who: number, period: number) => boolean) => { let all = 0; for (let at = 0; at < of.length; at++) if (holds(Math.floor(at / wide), at % wide)) all += of[at]; return all; };
  const share = (holds: (who: number, period: number) => boolean) => sum(billable, holds) / sum(hours, holds), told: BillableTold = {};
  const worst = people.map((name, who) => ({ name, who, share: share((own) => own === who), others: share((own) => own !== who) })).filter(({ who, share: own, others }) => {
    const count = sum(entries, (person) => person === who), rest = sum(entries, (person) => person !== who);
    return others - own >= APART && count >= FEW_ENTRIES && rest >= FEW_ENTRIES && sharesApart(sum(billed, (person) => person === who), count, sum(billed, (person) => person !== who), rest, 4);
  }).sort((a, b) => a.share - b.share);
  if (worst[0]) told.least = { name: worst[0].name, share: worst[0].share, others: worst[0].others };
  const by = (of: Float64Array) => periods.map((_, period) => sum(of, (__, own) => own === period)), counts = by(entries), held = by(billed);
  const change = changePoint(counts, held, held, 4, (before, after) => Math.abs(after - before) >= APART);
  if (change) {
    const before = share((_, period) => period < change.at), since = share((_, period) => period >= change.at);
    if (Math.abs(since - before) >= APART / 2 && Math.sign(since - before) === Math.sign(change.mean[1] - change.mean[0])) told.since = { name: periods[change.at], before, since };
  }
  return told;
}

/** Somebody's weeks without an entry, by the day number (from 1970 on) of their Mondays. */
export interface EntryGap { name: string; weeks: readonly number[]; /** Days on which most of the others have entries and they have none; null of whoever does not work every day. */ days: number | null; }
/** Weeks somebody's entries must span, the part of them, and of the days, that must have some, and the part of the others who have some in a week or on a day for it to be one that is worked. */
const SPAN = 8, WEEKLY = 0.7, DAILY = 0.8, WORKED = 0.7, MOST_CELLS = 20_000_000;

/** Who has no entries in weeks in which most of the others do; those with the most such weeks first. Null for one person alone, or a log of a few weeks. */
export function* entryGapSlices({ ends }: Pick<FlatCases, "ends">, of: ArrayLike<number>, seconds: Float64Array, names: readonly string[], clock: LogClock): Slices<EntryGap[] | null> {
  const dayAt = (at: number) => Math.floor((ends[at] + clockOffset(clock, ends[at]) * 60_000) / DAY);
  let first = Infinity, last = -Infinity;
  yield* inChunks(ends.length, (from, to) => { for (let at = from; at < to; at++) if (of[at] >= 0 && seconds[at] > 0 && !Number.isNaN(ends[at])) { const day = dayAt(at); if (day < first) first = day; if (day > last) last = day; } });
  if (!(last - first >= 7 * SPAN) || names.length < 2) return null;
  // 1 January 1970 was a Thursday: the week the first day lies in begins on this Monday.
  const monday = first - (first + 3) % 7, wide = last - monday + 1;
  if (wide * names.length > MOST_CELLS) return null;
  const has = new Uint8Array(wide * names.length);
  yield* inChunks(ends.length, (from, to) => { for (let at = from; at < to; at++) if (of[at] >= 0 && seconds[at] > 0 && !Number.isNaN(ends[at])) has[of[at] * wide + dayAt(at) - monday] = 1; });
  const missing = (size: number, regular: number): { places: number[]; keeps: boolean }[] => {
    const many = Math.ceil(wide / size), filled = (who: number, place: number) => { for (let day = place * size; day < Math.min(wide, (place + 1) * size); day++) if (has[who * wide + day]) return true; return false; };
    const spans = names.map((_, who) => { let from = -1, to = -1, own = 0; for (let place = 0; place < many; place++) if (filled(who, place)) { if (from < 0) from = place; to = place; own++; } return { from, to, own }; });
    const there = (who: number, place: number) => spans[who].from >= 0 && place >= spans[who].from && place <= spans[who].to;
    // The people a week or a day is judged by: all but those who only book now and then.
    const steady = spans.map(({ from, to, own }) => from >= 0 && own >= (size === 7 ? regular : 0.3) * (to - from + 1));
    const worked = Array.from({ length: many }, (_, place) => { let all = 0, own = 0; names.forEach((__, who) => { if (steady[who] && there(who, place)) { all++; if (filled(who, place)) own++; } }); return own > 0 && own >= WORKED * (all - Number(own < all)); });
    return names.map((_, who) => {
      if (!steady[who]) return { places: [], keeps: false };
      const places: number[] = [];
      let days = 0;
      for (let place = spans[who].from; place <= spans[who].to; place++) if (worked[place]) { days++; if (!filled(who, place)) places.push(place); }
      return { places, keeps: days >= SPAN * (size === 7 ? 1 : 5) && days - places.length >= regular * days };
    });
  };
  const weeks = missing(7, WEEKLY);
  yield;
  const days = missing(1, DAILY);
  return names.map((name, who): EntryGap => ({ name, weeks: weeks[who].keeps ? weeks[who].places.map((place) => monday + 7 * place) : [], days: days[who].keeps ? days[who].places.length : null }))
    .filter((gap) => gap.weeks.length || gap.days).sort((a, b) => b.weeks.length - a.weeks.length || (b.days ?? 0) - (a.days ?? 0));
}

/** What was booked on something against its budget or its estimate. */
export interface BudgetLine { name: string; spent: number; budget: number; /** The day (from 1970 on) its budget was used up. */ since: number | null; last: number; }
export interface Budgets {
  /** The column with the budgets, and the one whose values have one each; null: each case has its own. */
  label: string; of: string | null; hours: boolean;
  /** The most over first. */
  lines: readonly BudgetLine[];
  /** The cases of those that are over; null where the cases are not told apart by what has the budget. */
  over: Int32Array | null;
  /** Where each case has a budget of its own: the value whose cases are over it most often. */
  often: LateWhy["often"];
}
const BUDGET = /budget|estimat|kontingent|allocat|allott?ed|vorgabezeit|(?:^|[^a-z])(?:soll|plan|geplante?|geschatzte?r?|planned|planne|quoted|contracted)[ _-]?(?:std|stunden|hours?|hrs?|time|zeit|aufwand)|aufwandsschatzung|presupuest|(?:heures|horas|ore|uren) (?:prevu|previst|gepland|begroot)/, NO_BUDGET = /remain|\bleft\b|\brest|rate|percent|%|used|verbraucht|type|name|code|status|date|datum|by$/;
const MONEY = /(?:^|[^a-z])(?:eur|usd|gbp|chf|cost|costs|kosten|betrag|amount|fee|honorar|revenue|money)(?:$|[^a-z])|\p{Sc}/u;
const UNITS: readonly DurationUnit[] = ["h", "min", "s"];
/** The things with a budget for them to be looked at, how many are told apart, and how what was booked must lie to the budgets for both to be of the same thing. */
const MOST_LINES = 20_000, LIKELY = [0.04, 12] as const;

/** What each project (or issue, or whatever a budget belongs to) has used of its budget; null where no column says one. `sums`: what was booked, by whether it is hours. */
export function* budgetSlices(table: FlatCases, traces: readonly Trace[], clock: LogClock, sums: { hours: Float64Array; money?: Float64Array }): Slices<Budgets | null> {
  for (const [key, sample] of sampledCells(traces, (name) => BUDGET.test(name) && !NO_BUDGET.test(name))) {
    const label = labelOf(key), hours = !MONEY.test(plainName(key)), spent = hours ? sums.hours : sums.money, read = hours ? durationColumn(key, sample) : null;
    if (!spent || hours && !read || !hours && sample.filter((cell) => !Number.isNaN(numberIn(cell))).length < 0.95 * sample.length) continue;
    const found = yield* readBudgets(table, traces, key, spent, hours ? { reading: read!.reading, open: read!.reading.unit === null && !read!.written && unitOfName(label) === null } : null, clock);
    if (found) return { label, hours, ...found };
  }
  return null;
}

/** What a budget may belong to: the values of a column, or the cases (`key` null), told apart as they come. */
interface Holder { key: string | null; places: Map<string, number>; of: Int32Array; /** The budget each had last, and how often one changed. */ now: number[]; changes: number; }

function* readBudgets(table: FlatCases, traces: readonly Trace[], key: string, spent: Float64Array, time: { reading: DurationReading; open: boolean } | null, clock: LogClock): Slices<Pick<Budgets, "of" | "lines" | "over" | "often"> | null> {
  const { ends, steps, ids } = table, size = steps.length, budget = new Float64Array(size).fill(NaN), cells = new Map<string, number>(), reading = time && { ...time.reading, unit: time.reading.unit ?? "h" as const };
  const holders = new Map<string, Holder | null>(), cases: Holder = { key: null, places: new Map(), of: new Int32Array(size).fill(-1), now: [], changes: 0 };
  yield* eachStep(table, traces, (at, _, event) => {
    const cell = cellAt(event, key)?.trim();
    if (!cell) return;
    let value = cells.get(cell);
    if (value === undefined) { value = (reading ? durationSeconds(cell, reading) : numberIn(cell)) ?? NaN; cells.set(cell, value); }
    if (value > 0) budget[at] = value;
  });
  const several = new Set([...cells.values()].filter((value) => value > 0)).size > 1;
  if (![...cells.values()].some((value) => value > 0)) return null;
  const names = ids as readonly string[];
  yield* eachStep(table, traces, (at, index, { attributes }) => {
    if (Number.isNaN(budget[at])) return;
    let place = cases.places.get(names[index]);
    if (place === undefined) { cases.places.set(names[index], place = cases.places.size); }
    cases.of[at] = place;
    if (several && attributes) for (const own in attributes) {
      const value = attributes[own];
      if (own === key || !value) continue;
      let holder = holders.get(own);
      if (holder === undefined) holders.set(own, holder = { key: own, places: new Map(), of: new Int32Array(size).fill(-1), now: [], changes: 0 });
      if (!holder) continue;
      let held = holder.places.get(value);
      if (held === undefined) { if (holder.places.size >= MOST_LINES) { holders.set(own, null); continue; } holder.places.set(value, held = holder.places.size); }
      holder.of[at] = held;
    }
  });
  // Budgets are raised now and then: read in the order of time each has one after the other, not now this and now that.
  const order = Int32Array.from(ends.keys()).filter((at) => !Number.isNaN(budget[at]) && !Number.isNaN(ends[at])).sort((a, b) => ends[a] - ends[b] || a - b);
  yield;
  const units: readonly DurationUnit[] = time?.open ? UNITS : ["h"], scale = { h: 1, min: 1 / 60, s: 1 / 3600 } as Record<string, number>;
  const read: { holder: Holder; used: Float64Array; unit: number; apart: number }[] = [];
  for (const holder of [cases, ...holders.values()]) {
    if (!holder || holder.key !== null && holder.places.size < 2 || holder.places.size > MOST_LINES) continue;
    const most = Math.max(1, 0.1 * holder.places.size), used = new Float64Array(holder.places.size);
    let last = 0;
    for (const at of order) {
      const place = holder.of[at];
      if (place < 0) continue;
      if (holder.now[place] !== undefined && holder.now[place] !== budget[at] && ++holder.changes > most) break;
      holder.now[place] = budget[at]; last = at;
    }
    if (holder.changes > most || !last && !order.length) continue;
    for (let at = 0; at < size; at++) if (holder.of[at] >= 0 && !Number.isNaN(spent[at])) used[holder.of[at]] += spent[at];
    const parts = [...used].map((value, place) => value / holder.now[place]).filter((part) => part > 0).sort((a, b) => a - b), middle = parts[parts.length >> 1];
    if (!middle) continue;
    const [unit, apart] = units.map((own) => [scale[own], Math.abs(Math.log(middle / scale[own]))] as const).sort((a, b) => a[1] - b[1])[0];
    if (middle / unit >= LIKELY[0] && middle / unit <= LIKELY[1]) read.push({ holder, used, unit, apart });
    yield;
  }
  if (!read.length) return null;
  // The one whose budgets change least, and then lie nearest to what was booked; of a project's number and its name the name.
  const digits = ({ places }: Holder) => { let own = 0; for (const name of places.keys()) if (/\d/.test(name)) own++; return own / places.size; }, fewest = Math.min(...read.map(({ holder }) => holder.changes)), steady = read.filter(({ holder }) => holder.changes === fewest), nearest = Math.min(...steady.map(({ apart }) => apart));
  const { holder, used, unit } = steady.filter(({ apart }) => apart <= nearest + 0.1).sort((a, b) => a.holder.places.size - b.holder.places.size || digits(a.holder) - digits(b.holder) || Number(a.holder.key !== null) - Number(b.holder.key !== null))[0];
  const spentBy = new Float64Array(used.length), since = new Array<number | null>(used.length).fill(null), last = new Float64Array(used.length);
  for (const at of order) {
    const place = holder.of[at], day = Math.floor((ends[at] + clockOffset(clock, ends[at]) * 60_000) / DAY);
    if (place < 0) continue;
    if (!Number.isNaN(spent[at])) spentBy[place] += spent[at];
    // The budget it has in the end: one that was raised in time was never used up.
    if (since[place] === null && spentBy[place] > holder.now[place] * unit * (1 + 1e-9)) since[place] = day;
    last[place] = day;
  }
  const lines = [...holder.places].map(([name, place]): BudgetLine => ({ name, spent: used[place], budget: holder.now[place] * unit, since: since[place], last: last[place] }));
  const held = new Int32Array(ids.length).fill(-1);
  let mixed = false;
  for (let index = 0; index < ids.length; index++) for (let at = table.offsets[index]; at < table.offsets[index + 1]; at++) if (holder.of[at] >= 0) { if (held[index] >= 0 && held[index] !== holder.of[at]) mixed = true; held[index] = holder.of[at]; }
  const tooMuch = (index: number) => held[index] >= 0 && lines[held[index]].since !== null, over = mixed ? null : Int32Array.from(held.keys()).filter(tooMuch);
  const own = !mixed && holder.places.size >= 0.95 * ids.length, met = Int8Array.from(held.keys(), (index) => held[index] < 0 ? OPEN : tooMuch(index) ? MISSED : MET);
  // Small budgets are passed more often: that says nothing of what the work was.
  const self = [...table.columns ?? []].find(([, column]) => column.label === labelOf(key))?.[0];
  return { of: holder.key && labelOf(holder.key), lines: lines.sort((a, b) => b.spent / b.budget - a.spent / a.budget), over, often: own && over!.length ? mostOften({ met, target: self === undefined ? undefined : { by: { id: self } } } as { met: Int8Array; target?: Pick<CaseTarget, "by"> }, table) : null };
}

const inHours = (seconds: number) => (seconds / 3600).toLocaleString("en-US", { maximumFractionDigits: seconds < 360_000 ? 1 : 0 });
const listed = (items: readonly string[]) => items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : items[0];
/** "9 Jun 2025" of a day counted from 1970 on. */
export const dayName = (day: number): string => dayWords(new Date(day * DAY).toISOString().slice(0, 10));

/** "71% of the hours are billable: 6,243 of 8,822. Of Ben Ott's it is 52%, of the others' 76%. Since Sep 2025 it is 62%, 75% before." */
export function billableSentence(total: number, billable: number, { least, since }: BillableTold): ComparisonText[] {
  const share = (part: number) => shareText(part, 1);
  return [{ b: `${shareText(billable, total)} of the hours are billable` }, `: ${inHours(billable)} of ${inHours(total)}.`,
    ...(least ? [" Of ", { b: least.name }, `’s it is ${share(least.share)}, of the others’ ${share(least.others)}.`] : []), ...(since ? [` Since ${since.name.replace(/^Week of/, "the week of")} it is `, { b: share(since.since) }, `, ${share(since.before)} before.`] : [])];
}

/** "the week of 10 Mar 2025 and 3 weeks from 9 Jun 2025 on". */
export function gapWords(weeks: readonly number[], most = 3): string {
  const runs: { from: number; many: number }[] = [];
  for (const week of weeks) { const run = runs.at(-1); if (run && week === run.from + 7 * run.many) run.many++; else runs.push({ from: week, many: 1 }); }
  const shown = runs.slice(0, runs.length === most + 1 ? most + 1 : most), left = runs.slice(shown.length).reduce((sum, { many }) => sum + many, 0);
  return listed([...shown.map(({ from, many }) => many === 1 ? `the week of ${dayName(from)}` : `${many} weeks from ${dayName(from)} on`), ...(left ? [`${left} more`] : [])]);
}

/** Who is named with their weeks. */
const NAMED = 2;
/** "Zoe Lang has no entries in 4 weeks in which the others do (the week of 10 Mar 2025 and 3 weeks from 9 Jun 2025 on), Tom Eck in 1 (the week of 13 Oct 2025)." */
export function gapSentence(gaps: readonly EntryGap[], people: number): ComparisonText[] | null {
  const own = gaps.filter(({ weeks }) => weeks.length), [first] = own, weeksText = (count: number) => `${count} week${count === 1 ? "" : "s"}`;
  if (!first) return null;
  if (own.length > NAMED) return [{ b: `${own.length} of ${people} people have weeks without an entry` }, `, in which most of the others have some, among them ${first.name} in ${first.weeks.length} (${gapWords(first.weeks)}) and ${own[1].name} in ${own[1].weeks.length}.`];
  return [{ b: `${first.name} has no entries in ${weeksText(first.weeks.length)}` }, ` in which most of the others do (${gapWords(first.weeks)})`, ...(own[1] ? [`, ${own[1].name} in ${own[1].weeks.length} (${gapWords(own[1].weeks)})`] : []), "."];
}

/** Things with a budget that are named one by one, and up to how many there may be of them; from which part of its budget on one is nearly used up. */
const NAMED_LINES = 3, FEW_LINES = 40, NEARLY = 0.9;
export const budgetPart = ({ spent, budget }: Pick<BudgetLine, "spent" | "budget">): string => `${Math.round(100 * spent / budget).toLocaleString("en-US")}%`;
/** "“Brücke Nord” and “Werkhalle Süd” are over their “Budget (Std.)”: 1,232 of 900 hours (137%, since 5 Aug 2025) and 1,571 of 1,400 (112%, since 3 Oct 2025). The other 6 have used 45% to 92%." */
export function budgetSentence({ label, hours, lines, over, often }: Budgets, amount: (value: number) => string): ComparisonText[] | null {
  const text = (value: number) => hours ? inHours(value) : amount(value), too = lines.filter(({ since }) => since !== null), rest = lines.slice(too.length), whole = (of: keyof Pick<BudgetLine, "spent" | "budget">) => lines.reduce((sum, line) => sum + line[of], 0);
  if (lines.length > FEW_LINES) {
    if (!too.length) return null;
    const all = `${text(whole("spent"))}${hours ? " hours" : ""} in all for ${text(whole("budget"))}`;
    return [{ b: `${shareText(too.length, lines.length)} of ${over && over.length === too.length ? "the cases" : `the ${lines.length.toLocaleString("en-US")}`} took more than their “${label}”` }, `: ${all}.`, ...(often ? [" With ", { b: `${often.label} “${often.value}”` }, ` that is ${shareText(often.late, often.of)}, with the others ${shareText(often.lateOthers, often.others)}.`] : [])];
  }
  if (!too.length) { const near = rest.filter((line) => line.spent >= NEARLY * line.budget)[0]; return near ? [{ b: `“${near.name}” has used ${budgetPart(near)} of its “${label}”` }, lines.length > 1 ? ", more than any other; none is over it." : "."] : null; }
  const shown = too.slice(0, NAMED_LINES), more = too.length - shown.length, parts = rest.map((line) => budgetPart(line));
  return [{ b: `${listed([...shown.map(({ name }) => `“${name}”`), ...(more ? [`${more} more`] : [])])} ${too.length > 1 ? "are over their" : "is over its"} “${label}”` },
    `: ${listed(shown.map(({ spent, budget, since }, at) => `${text(spent)} of ${text(budget)}${hours && !at ? " hours" : ""} (${budgetPart({ spent, budget })}, since ${dayName(since!)})`))}.`,
    ...(rest.length > 1 ? [` The other ${rest.length} have used ${parts.at(-1) === parts[0] ? parts[0] : `${parts.at(-1)} to ${parts[0]}`}.`] : rest.length ? [` “${rest[0].name}” has used ${parts[0]}.`] : [])];
}

/** The weeks without entries, and the budgets, as sheets. */
export function timeSheetTables({ gaps, budgets }: { gaps?: readonly EntryGap[] | null; budgets?: Budgets | null }): SheetTable[] {
  return [
    ...(gaps?.length ? [{ name: "Weeks without entries", columns: [{ header: "Person" }, { header: "Weeks without an entry", kind: "count" as const }, { header: "Which" }, { header: "Working days without an entry", kind: "count" as const }], rows: gaps.map(({ name, weeks, days }) => [name, weeks.length, weeks.length ? gapWords(weeks, Infinity) : null, days]) }] : []),
    ...(budgets ? [{
      name: `Against ${budgets.label}`, columns: [{ header: budgets.of ?? "Case" }, { header: budgets.hours ? "Booked (hours)" : "Booked", kind: budgets.hours ? "hours" as const : "number" as const, worked: true as const }, { header: budgets.label, kind: budgets.hours ? "hours" as const : "number" as const, worked: true as const }, { header: "Used", kind: "percent" as const }, { header: "Over since", kind: "date" as const }, { header: "Last entry", kind: "date" as const }],
      rows: budgets.lines.map(({ name, spent, budget, since, last }) => { const own = (value: number) => budgets.hours ? value / 3600 : value; return [name, own(spent), own(budget), spent / budget, since === null ? null : since * DAY, last * DAY]; }),
    }] : []),
  ];
}
