// Round LM-C117: which values go with how the cases turn out.
//
// Referred candidates are hired four times as often as the others, orders from one plant are reworked twice as often: the
// Event log said which values go with longer cases and longer waits, and what comes of them only when two groups were
// picked on the Compare view. Each value of each column that tells the cases apart is held here against the cases with
// another value of that column, by the share of the cases that go through each step. Where cases end differs most in what
// they came to, so the steps they end with are told before the others.
//
// A column that says what came of a case ("Outcome", or any whose value alone decides the ending) explains nothing, and a
// value that merely stands in for one already told ("Recruiter Kim", who has the referrals) is left out.
// Round LM-C118: a case that has long been at a step most cases go on from is over too. Of a shop's returns 45% ended with
// the refund and the others with the parcel back on the shelf: only the latter were counted.
// Round LM-C119: of a column's values the odd one out is named ("App: 56% are assessed first, 100% of the others", where the
// line named "Telephone", as did e-mail and the desk), a further step a value's cases part at goes on its line, where
// the difference lies is said ("above all with Trade “Plumbing”"), and one that is of the months only is left out.
import { bandLabel, bandWords, type NumberBand } from "./number-bands";
import { bothWays } from "./where-longer";
import { forOneSide, limitText, movedWords, MOVING, type StepLimit } from "./step-limits";
import { requestTest, saysNothing, tellingColumns, type AttributeBreakdown, type AttributeValueRow } from "./attribute-breakdown";
import { saysOutcome } from "./case-columns";
import { columnGrouping } from "./case-groups";
import { RUNNING as OPEN } from "./case-target";
import { errorsAmong } from "./chance";
import { sharesApart } from "./compare";
import type { LogCases } from "./over-time";
import { shareOfCases, shareText } from "./share-words";
import { onlyOtherMonths, startPeriods } from "./same-months";
import { inChunks, type Slices } from "./slices";
import { firstTwin, twinWords } from "./step-twins";
import type { SheetTable } from "./sheet-export";
import type { Trace } from "./types";

export interface OutcomeStandOut {
  key: string;
  level: "case" | "event";
  /** The value's row, as a Keep sends it. */
  row: AttributeValueRow;
  /** "Source “Employee referral”". */
  label: string;
  step: number;
  /** Round LM-C138: told is not that they go through `step` but that they do it before this one, of those that do both (turned-orders.ts). */
  before?: number;
  /** Cases with the value that no longer run, and those of them that go through the step. */
  cases: number;
  held: number;
  /** The same of the cases with another value of the column. */
  others: number;
  othersHeld: number;
  /** The step before it that the same cases go through ("Return refused" for "Customer informed"). */
  twin?: number;
  /** Round LM-C118: further values of the column whose cases go through the step more, or less, often too. */
  more?: readonly { row: AttributeValueRow; label: string; cases: number; held: number }[];
  /** Other columns whose value stands for the same cases ("Region North" for "Office Oslo"). */
  also?: string[];
  /** Round LM-C119: another step its cases go through more, or less, often. */
  further?: { step: number; twin?: number; held: number; othersHeld: number };
  /** Round LM-C126: the step is for these cases only: from an amount on, or below it (step-limits.ts). */
  limit?: true;
  /** Round LM-C127: the limit moved: counted are the cases since then (`since`, in words), and `was` is the number before. */
  /** Round LM-C128: null where the step came with its limit. */
  moved?: { was: string | null; since: string };
  /** Round LM-C119: the value of another column with which nearly all of the difference lies, and what is left without it. */
  within?: { label: string; there: OutcomeShares; elsewhere: OutcomeShares };
}
/** Cases with the value and those of them through the step, and the same of the others. */
export interface OutcomeShares { cases: number; held: number; others: number; othersHeld: number; }

/** Cases a value and a step need, and steps and columns read at most. */
const FEWEST = 30, HOLDERS = 20, MOST_STEPS = 200, MOST_COLUMNS = 60;
/** Cases end with a step when this share of them does. */
const ENDS = 0.02;
/** A value whose cases (nearly) all go through a step the others (nearly) never do decides it: that is how the process is laid out. */
const ALWAYS = 0.98, NEVER = 0.02;
/** How much more often a value's cases may still run than the others': what comes of them is not known yet. */
const RUNNING = 0.1;
/** What must be left of a difference without the cases of those told before it. */
const LEFT = 0.5;
/** Further values named on a line. */
const MORE = 3;
/** The other values are alike when their shares lie within this part of the way to the odd one's. */
const ALIKE = 0.25;
/** How far apart the shares of a further step are at least. */
const FURTHER = 0.1;
/** How much further apart the other side of a column must be to lead its line. */
const WIDER = 1.5;
/** Where a difference lies: the part of it left elsewhere, and how much wider it is there than all in all. */
const ELSEWHERE = 0.3, THERE = 1.25;

/** Cases that would have gone through a step before its first day, for it to have come during the log. */
const CAME = 20;

/** Five points or more, and a quarter more or fewer of those that do it, or do not. */
const wide = (a: number, b: number) => { const gap = Math.abs(a - b); return gap >= 0.05 && gap >= 0.25 * Math.min(a, b, 1 - a, 1 - b); };

export function* outcomeStandOutSlices(traces: readonly Trace[], { table, running, later }: Pick<LogCases, "table" | "running" | "later">, breakdowns: readonly AttributeBreakdown[], limit = 5): Slices<OutcomeStandOut[]> {
  const { names, offsets, steps, ends: started } = table, size = traces.length, width = names.length;
  let finished = 0;
  const through = new Int32Array(width), last = new Int32Array(width), seen = new Int32Array(width);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (running[index] === OPEN || offsets[index] === offsets[index + 1]) continue;
    finished++;
    last[steps[offsets[index + 1] - 1]]++;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) if (seen[steps[at]] !== index + 1) { seen[steps[at]] = index + 1; through[steps[at]]++; }
  } });
  if (finished < 2 * FEWEST) return [];
  const endings = names.map((_, step) => step).filter((step) => last[step] >= ENDS * finished), ends = new Set(endings.length > 1 ? endings : []);
  const asked = names.map((_, step) => step).filter((step) => through[step] >= HOLDERS && finished - through[step] >= HOLDERS).sort((a, b) => Number(ends.has(b)) - Number(ends.has(a)) || through[b] - through[a]).slice(0, MOST_STEPS);
  const columns = tellingColumns(breakdowns).filter((entry) => (entry.level === "case" || entry.perCase) && !entry.dates && !entry.list && entry.values.length > 0 && !saysOutcome(entry.key)).slice(0, MOST_COLUMNS);
  if (!asked.length || !columns.length) return [];

  // Which of the asked steps each finished case goes through, one after another.
  const place = new Int32Array(width).fill(-1);
  asked.forEach((step, at) => { place[step] = at; });
  const from = new Int32Array(size + 1), did: number[] = [];
  seen.fill(0);
  yield* inChunks(size, (start, to) => { for (let index = start; index < to; index++) {
    if (running[index] !== OPEN) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (place[steps[at]] >= 0 && seen[steps[at]] !== index + 1) { seen[steps[at]] = index + 1; did.push(place[steps[at]]); }
    from[index + 1] = did.length;
  } });

  interface Column { entry: AttributeBreakdown; /** Each finished case's row, the number of rows for a value that is not listed, -1 without a value. */ of: Int16Array; cases: Float64Array; held: Float64Array; all: number; allHeld: Float64Array; }
  const read: Column[] = [], limited: OutcomeStandOut[] = [];
  const months = startPeriods(Float64Array.from({ length: size }, (_, index) => offsets[index] < offsets[index + 1] ? started[offsets[index]] : NaN));
  let looked = 0;
  for (const entry of columns) {
    const grouping = columnGrouping(traces, entry), rows = entry.values.filter((row) => row.cases < size);
    if (!grouping?.placesOf || !rows.length) { yield; continue; }
    if (entry.limits) limited.push(...yield* limitsOf(entry, entry.limits));
    const of = new Int16Array(size).fill(-1), cases = new Float64Array(rows.length), open = new Float64Array(rows.length), held = new Float64Array(rows.length * asked.length), allHeld = new Float64Array(asked.length), told = rows.map((row) => !saysNothing(row.value));
    let all = 0, allOpen = 0;
    yield* inChunks(size, (start, to) => { for (let index = start; index < to; index++) {
      // Of a column with many values only the most frequent are listed. The cases with the rest are "the others" too: 7% of
      // the cases with one product were held against 45% of 651 others, those with the products listed, not 37% of all 1,432.
      let row = rows.length, without = false;
      grouping.placesOf!(index, (at) => { if (at >= rows.length) without = true; else if (row === rows.length) row = at; });
      if (without || row < rows.length && !told[row]) continue;
      if (running[index] === OPEN) { if (row < rows.length) open[row]++; allOpen++; continue; }
      of[index] = row; all++;
      if (row < rows.length) cases[row]++;
      // Round LM-C124: one that may go on after all is known as little.
      if (later?.[index]) { if (row < rows.length) open[row] += later[index]; allOpen += later[index]; }
      for (let at = from[index]; at < from[index + 1]; at++) { if (row < rows.length) held[row * asked.length + did[at]]++; allHeld[did[at]]++; }
    } });
    // More of a value's cases still run than of the others: the quick endings came first.
    const unsure = rows.map((_, row) => { const own = open[row] / Math.max(1, open[row] + cases[row]), rest = (allOpen - open[row]) / Math.max(1, allOpen - open[row] + all - cases[row]); return Math.abs(own - rest) > RUNNING; });
    unsure.forEach((skip, row) => { if (skip) cases[row] = 0; });
    looked += [...cases].filter((count) => count >= FEWEST && all - count >= FEWEST).length * asked.length;
    read.push({ entry: { ...entry, values: rows }, of, cases, held, all, allHeld });
  }

  const pairs = new Map<number, "same" | "either" | null>();
  interface Found { column: Column; row: number; step: number; held: number; cases: number; weight: number; }
  // A step taken from an amount on is taken more often where the amounts are higher: that follows from it.
  const byNumber = new Set(limited.length ? read.flatMap(({ entry }) => entry.limits?.map(({ step }) => step) ?? []) : []);
  /**
   * Round LM-C141: whether the cases with a range of a number come to a step as often as the others on their side of the
   * column's limit. Tools older than 24 months are not repaired but rejected, which the limit says; that those of 33
   * months or more are repaired less often, and new ones received more often, only says it again.
   */
  const goesWithLimit = ({ entry, cases, held }: Column, row: number, step: number, share: number) => (entry.limits ?? []).some(({ from }) => {
    const band = entry.values[row].band;
    if (!band) return false;
    let beside = 0, through = 0;
    entry.values.forEach((other, at) => { if (at !== row && other.band && other.band.min >= from === band.min >= from) { beside += cases[at]; through += held[at * asked.length + step]; } });
    return beside >= FEWEST && !wide(share, through / beside);
  });
  const found: Found[] = [], errors = errorsAmong(Math.max(1, looked));
  for (const column of read) {
    yield;
    const own: Found[] = [], decided = new Set<number>();
    for (let row = 0; row < column.cases.length; row++) for (let step = 0; step < asked.length; step++) {
      const cases = column.cases[row], others = column.all - cases, held = column.held[row * asked.length + step], rest = column.allHeld[step] - held;
      if (cases < FEWEST || others < FEWEST || byNumber.has(asked[step])) continue;
      const share = held / cases, beside = rest / others;
      if (Math.max(share, beside) >= ALWAYS && Math.min(share, beside) <= NEVER) decided.add(step);
      if (!wide(share, beside) || !sharesApart(held, cases, rest, others, errors) || goesWithLimit(column, row, step, share)) continue;
      // How far beyond chance it is; what cases end with, and what they do more often, is told first.
      const beyond = Math.abs(Math.asin(Math.sqrt(share)) - Math.asin(Math.sqrt(beside))) * 2 * Math.sqrt(cases * others / (cases + others));
      own.push({ column, row, step, held, cases, weight: beyond * (ends.has(asked[step]) ? 2 : 1) * (share > beside ? 1.5 : 1) * (Math.min(share, beside) <= NEVER ? 0.5 : 1) });
    }
    if ([...decided].some((step) => ends.has(asked[step]))) continue;
    found.push(...own.filter(({ step, row }) => !decided.has(step) && row === (oddOne(column, step, own) ?? row)));
  }
  found.sort((a, b) => b.weight - a.weight);
  const further = new Map<Found, Found>(), told: Found[] = [], also = new Map<Found, string[]>(), more = new Map<Found, Found[]>(), side = (item: Found) => Math.sign(item.held * (item.column.all - item.cases) - (item.column.allHeld[item.step] - item.held) * item.cases);
  for (const item of found) {
    // A further value of a column with the same to say goes on the line there is ("Enterprise" beside "Mid-Market").
    // That those with the values left do it less often is said with it.
    const line = told.find((other) => other.column === item.column && other.row !== item.row && (other.step === item.step || together(other.step, item.step) === "same"));
    // The side further from the others leads: "in 1,900 – 30,800: 84%, 97% of the others", not "over 257,600: 100%, 94% of the others".
    if (line && side(line) !== side(item) && apart(item) >= WIDER * apart(line) && !byMonth(item) && stands(item, line)) { told[told.indexOf(line)] = item; more.delete(line); further.delete(line); also.delete(line); continue; }
    if (line) { const list = more.get(line) ?? []; if (list.length < MORE && line.step === item.step && side(line) === side(item)) more.set(line, [...list, item]); continue; }
    // Round LM-C119: the app's requests are assessed less often, and withdrawn more often.
    const own = told.find((other) => other.column === item.column && other.row === item.row);
    if (own && !further.has(own) && apart(item) >= FURTHER && !together(own.step, item.step) && !byMonth(item) && stands(item, own)) { further.set(own, item); continue; }
    if (told.length === limit) continue;
    // What is said of a value once, on a line of its own or on another's, is enough.
    if (told.some((other) => [other, ...more.get(other) ?? []].some(({ column, row }) => column === item.column && row === item.row))) continue;
    const twin = told.find((other) => sameCases(other, item));
    if (twin) { const list = also.get(twin) ?? []; if (list.length < 3 && !list.includes(labelOf(item))) also.set(twin, [...list, labelOf(item)]); continue; }
    if (!byMonth(item) && stands(item)) told.push(item);
    yield;
  }
  // What cases end with leads the line.
  told.forEach((item, at) => {
    const other = further.get(item);
    if (!other || more.has(item) || ends.has(asked[item.step]) || !ends.has(asked[other.step])) return;
    told[at] = other; further.set(other, item);
    if (also.has(item)) also.set(other, also.get(item)!);
  });
  const within = yield* whereItLies();
  // Round LM-C129: of a step nobody took before April the cases since April say how often: "42% of the cases with Category
  // “Electronics” go through “Quality inspection”" was all of them since then and none before.
  const came = new Map<Found, { cases: number; held: number; others: number; othersHeld: number; moved: NonNullable<OutcomeStandOut["moved"]> }>();
  for (const item of told) {
    if (more.has(item) || further.has(item) || within.has(item)) continue;
    const step = asked[item.step], { of } = item.column;
    let first = Infinity;
    yield* inChunks(size, (start, to) => { for (let index = start; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step && started[at] < first) first = started[at]; });
    const cases = [0, 0], held = [0, 0];
    yield* inChunks(size, (start, to) => { for (let index = start; index < to; index++) {
      if (of[index] < 0 || !(started[offsets[index]] >= first)) continue;
      const side = Number(of[index] === item.row);
      cases[side]++;
      for (let at = from[index]; at < from[index + 1]; at++) if (did[at] === item.step) { held[side]++; break; }
    } });
    const before = item.cases - cases[1], share = Math.max(...[0, 1].map((side) => held[side] / Math.max(1, cases[side])));
    // So many would have gone through it before, had it been there, that none did is no luck.
    if (Math.min(before, ...cases) >= FEWEST && share * Math.min(before, item.column.all - cases[0] - cases[1]) >= CAME && wide(held[1] / cases[1], held[0] / cases[0])) came.set(item, { cases: cases[1], held: held[1], others: cases[0], othersHeld: held[0], moved: { was: null, since: movedWords(first) } });
  }
  const twins = new Map<number, number | undefined>();
  for (const { step } of [...told, ...further.values()]) if (!twins.has(asked[step])) { twins.set(asked[step], firstTwin(table, asked[step])); yield; }
  return [...limited.filter((item, at) => limited.findIndex((other) => other.step === item.step || other.key === item.key && other.level === item.level && other.row.value === item.row.value) === at), ...told.map((item): OutcomeStandOut => allFrom(item) ?? ({
    key: item.column.entry.key, level: item.column.entry.level, row: item.column.entry.values[item.row], label: labelOf(item), step: asked[item.step], cases: item.cases, held: item.held,
    others: item.column.all - item.cases, othersHeld: item.column.allHeld[item.step] - item.held, ...(twins.get(asked[item.step]) === undefined ? {} : { twin: twins.get(asked[item.step]) }), ...(more.has(item) ? { more: more.get(item)!.map((other) => ({ row: other.column.entry.values[other.row], label: valueOf(other), cases: other.cases, held: other.held })) } : {}), ...(also.has(item) ? { also: also.get(item) } : {}),
    ...(further.has(item) && !more.has(item) ? { further: furtherOf(further.get(item)!) } : {}), ...(within.has(item) ? { within: within.get(item) } : {}), ...came.get(item),
  }))];

  /** The limits of a column, with the cases that are over on each side. */
  function* limitsOf(entry: AttributeBreakdown, limits: readonly StepLimit[]): Slices<OutcomeStandOut[]> {
    const { key, level } = entry, out: OutcomeStandOut[] = [];
    for (const { step, from, above, was, since, first } of limits) {
      const row = limitRow(entry, from, above), test = row && requestTest({ key, level, row }), any = requestTest({ key, level, row: limitRow(entry, -Infinity, true)! });
      const cases = [0, 0], held = [0, 0];
      if (!test) continue;
      yield* inChunks(size, (start, to) => { for (let index = start; index < to; index++) {
        if (running[index] === OPEN || since !== undefined && !(started[offsets[index]] >= since) || !any(traces[index])) continue;
        const side = Number(test(traces[index]));
        cases[side]++;
        for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step) { held[side]++; break; }
      } });
      const twin = firstTwin(table, step);
      if (forOneSide(held[1], cases[1], held[0], cases[0], since === undefined ? undefined : MOVING)) out.push({ key, level, row, label: `${key} ${bandWords(row.label)}`, step, cases: cases[1], held: held[1], others: cases[0], othersHeld: held[0], ...(twin === undefined ? {} : { twin }), limit: true, ...(since === undefined ? {} : { moved: { was: was === undefined ? null : `${limitText(was)}${first ? ` from ${movedWords(first.since)} on and ${limitText(first.was)} until then` : ""}`, since: movedWords(since) } }) });
    }
    return out;
  }

  /**
   * Round LM-C143: every range from the number on at which the share jumps, where that says at least as much: "29% of the
   * cases with Copies in 10,000 – 20,000 are rejected, 11% of the others" was said of an inspection that rejects 28% from
   * 5,000 on and 5% below.
   */
  function allFrom(item: Found): OutcomeStandOut | null {
    const { column, step } = item, { entry } = column, band = entry.values[item.row].band, from = entry.jump;
    if (from === undefined || !band || within.has(item) || came.has(item)) return null;
    const above = band.min >= from, rows = entry.values.flatMap((row, at) => row.band && row.band.min >= from === above ? [at] : []), row = limitRow(entry, from, above);
    if (rows.length < 2 || !row) return null;
    const of = (asking: number): OutcomeShares => { const held = rows.reduce((sum, at) => sum + column.held[at * asked.length + asking], 0), cases = rows.reduce((sum, at) => sum + column.cases[at], 0); return { cases, held, others: column.all - cases, othersHeld: column.allHeld[asking] - held }; };
    const gap = ({ cases, held, others, othersHeld }: OutcomeShares) => held / cases - othersHeld / others, all = of(step), twin = twins.get(asked[step]);
    if (all.others < FEWEST || gap(all) * Math.sign(item.held / item.cases - (column.allHeld[step] - item.held) / (column.all - item.cases)) < apart(item)) return null;
    const next = further.get(item), also = next && of(next.step), nextTwin = next && twins.get(asked[next.step]);
    return { key: entry.key, level: entry.level, row, label: `${entry.key} ${bandWords(row.label)}`, step: asked[step], ...all, ...(twin === undefined ? {} : { twin }),
      ...(next && also && !more.has(item) && Math.abs(gap(also)) >= FURTHER ? { further: { step: asked[next.step], ...(nextTwin === undefined ? {} : { twin: nextTwin }), held: also.held, othersHeld: also.othersHeld } } : {}) };
  }

  /** How far its share is from the others'. */
  function apart({ column, step, held, cases }: Found): number { return Math.abs(held / cases - (column.allHeld[step] - held) / (column.all - cases)); }

  function furtherOf({ column, step, held }: Found): OutcomeStandOut["further"] { const twin = twins.get(asked[step]); return { step: asked[step], ...(twin === undefined ? {} : { twin }), held, othersHeld: column.allHeld[step] - held }; }

  /** The one value of three or more that goes through a step more, or less, often than all the others, which are alike. */
  function oddOne(column: Column, step: number, own: readonly Found[]): number | null {
    const shares = Array.from(column.cases, (cases, row) => ({ row, share: column.held[row * asked.length + step] / cases, cases })).filter(({ cases }) => cases >= FEWEST).sort((a, b) => a.share - b.share), last = shares.length - 1;
    if (last < 2) return null;
    const least = shares[1].share - shares[0].share, most = shares[last].share - shares[last - 1].share;
    const odd = shares[last].share - shares[1].share <= ALIKE * least ? shares[0].row : shares[last - 1].share - shares[0].share <= ALIKE * most ? shares[last].row : null;
    return odd !== null && own.some((item) => item.row === odd && item.step === step) ? odd : null;
  }

  /** Whether nearly the same finished cases go through both steps, or nearly each through one of the two; null for neither. */
  function together(a: number, b: number): "same" | "either" | null {
    const key = Math.min(a, b) * asked.length + Math.max(a, b);
    let known = pairs.get(key);
    if (known !== undefined) return known;
    let both = 0, one = 0, cases = 0;
    for (let index = 0; index < size; index++) {
      if (running[index] === OPEN || offsets[index] === offsets[index + 1]) continue;
      let does = 0;
      for (let at = from[index]; at < from[index + 1]; at++) does |= (did[at] === a ? 1 : 0) | (did[at] === b ? 2 : 0);
      cases++;
      if (does === 3) both++; else if (does) one++;
    }
    pairs.set(key, known = both >= 0.95 * (both + one) ? "same" : one >= 0.85 * cases ? "either" : null);
    return known;
  }

  /** Whether each finished case goes through a step. */
  function goThrough(step: number): Uint8Array {
    const does = new Uint8Array(size);
    for (let index = 0; index < size; index++) for (let at = from[index]; at < from[index + 1]; at++) if (did[at] === step) does[index] = 1;
    return does;
  }

  function byMonth({ column, row, step }: Found): boolean { return onlyOtherMonths(goThrough(step), column.of.map((own) => own < 0 ? -1 : Number(own === row)), months); }

  /** Where the difference of each finding lies: with one value of another column, and hardly elsewhere. */
  function* whereItLies(): Slices<Map<Found, NonNullable<OutcomeStandOut["within"]>>> {
    interface Place { item: Found; column: Column; row: number; there: OutcomeShares; elsewhere: OutcomeShares; sure: number; }
    const places: Place[] = [], out = new Map<Found, NonNullable<OutcomeStandOut["within"]>>();
    let tried = 0;
    for (const item of told) {
      const does = goThrough(item.step), rest = item.column.allHeld[item.step] - item.held, gap = item.held / item.cases - rest / (item.column.all - item.cases);
      for (const column of read) {
        if (column === item.column) continue;
        yield;
        const rows = column.cases.length, counts = new Float64Array(4 * (rows + 2));
        for (let index = 0; index < size; index++) if (item.column.of[index] >= 0) counts[4 * (column.of[index] + 1) + (item.column.of[index] === item.row ? 0 : 2) + does[index]]++;
        const shares = (at: number): OutcomeShares => ({ cases: counts[at] + counts[at + 1], held: counts[at + 1], others: counts[at + 2] + counts[at + 3], othersHeld: counts[at + 3] });
        const every = [0, 0, 0, 0].map((_, at) => { let sum = 0; for (let row = 0; row <= rows + 1; row++) sum += counts[4 * row + at]; return sum; });
        for (let row = 0; row < rows; row++) {
          const there = shares(4 * (row + 1)), elsewhere: OutcomeShares = { cases: every[0] + every[1] - there.cases, held: every[1] - there.held, others: every[2] + every[3] - there.others, othersHeld: every[3] - there.othersHeld };
          if (saysNothing(column.entry.values[row].value) || Math.min(there.cases, there.others, elsewhere.cases, elsewhere.others) < FEWEST) continue;
          tried++;
          const wideThere = there.held / there.cases - there.othersHeld / there.others, left = elsewhere.held / elsewhere.cases - elsewhere.othersHeld / elsewhere.others;
          if (wideThere / gap < THERE || Math.abs(left) > ELSEWHERE * Math.abs(wideThere)) continue;
          places.push({ item, column, row, there, elsewhere, sure: Math.abs(wideThere - left) / Math.sqrt(errorOf(there) + errorOf(elsewhere)) });
        }
      }
    }
    const bar = errorsAmong(Math.max(1, tried));
    for (const place of places.filter(({ sure }) => sure >= bar).sort((a, b) => b.sure - a.sure)) if (!out.has(place.item)) out.set(place.item, { label: labelOf(place), there: place.there, elsewhere: place.elsewhere });
    return out;
  }

  function sameCases(a: Found, b: Found): boolean {
    if (a.column === b.column || Math.abs(a.cases - b.cases) > 0.05 * Math.max(a.cases, b.cases)) return false;
    let both = 0;
    for (let index = 0; index < size; index++) if (a.column.of[index] === a.row && b.column.of[index] === b.row) both++;
    return both >= 0.95 * Math.max(a.cases, b.cases);
  }

  /** Whether the difference is still there among the cases that have none of the values told before it (but for its own line). */
  function stands({ column, row, step, held, cases }: Found, line?: Found): boolean {
    const others = told.filter((other) => other !== line);
    if (!others.length) return true;
    const kept = [0, 0], through = [0, 0];
    for (let index = 0; index < size; index++) {
      if (column.of[index] < 0 || others.some((other) => other.column.of[index] === other.row)) continue;
      const side = column.of[index] === row ? 0 : 1;
      kept[side]++;
      for (let at = from[index]; at < from[index + 1]; at++) if (did[at] === step) { through[side]++; break; }
    }
    if (kept[0] < FEWEST || kept[1] < FEWEST) return false;
    const gap = held / cases - (column.allHeld[step] - held) / (column.all - cases), left = through[0] / kept[0] - through[1] / kept[1];
    return left * Math.sign(gap) >= LEFT * Math.abs(gap) && sharesApart(through[0], kept[0], through[1], kept[1]);
  }
}

/** All of a column's ranges from a number on (or below it) as one, as a Keep sends it. */
function limitRow({ values }: AttributeBreakdown, from: number, above: boolean): AttributeValueRow | null {
  const rows = values.filter(({ band }) => band && (above ? band.min >= from : band.max < from)), whole = rows.every(({ band }) => Number.isInteger(band!.min) && Number.isInteger(band!.max));
  if (!rows.length) return null;
  if (rows.length === 1) return rows[0];
  const min = Math.min(...rows.map(({ band }) => band!.min)), max = Math.max(...rows.map(({ band }) => band!.max)), band: NumberBand = { min, max, ...(above ? { from } : { below: from }) };
  return { label: bandLabel(band, whole, !above, above), value: `${min}..${max}`, band, cases: rows.reduce((sum, { cases }) => sum + cases, 0), events: rows.reduce((sum, { events }) => sum + events, 0), median: null, mean: null };
}

const valueOf = ({ column, row }: { column: { entry: AttributeBreakdown }; row: number }) => { const value = column.entry.values[row]; return value.band ? bandWords(value.label) : value.period ? `in ${value.label}` : `“${value.label}”`; };
export const labelOf = (item: { column: { entry: AttributeBreakdown }; row: number }) => `${item.column.entry.key} ${valueOf(item)}`;

/** "; also with “Enterprise” (66%) and “Public” (61%)", or nothing. */
export const furtherValues = ({ more = [] }: OutcomeStandOut): string => more.map(({ label, held, cases }, at) => `${at === 0 ? `; also ${label.startsWith("in ") ? "" : "with "}` : at === more.length - 1 ? " and " : ", "}${label} (${shareText(held, cases)})`).join("");

/** The error of a difference of two shares, squared; a share of none or all is as unsure as one case would make it. */
const errorOf = ({ cases, held, others, othersHeld }: OutcomeShares): number => [[held, cases], [othersHeld, others]].reduce((sum, [does, of]) => { const share = (does + 0.5) / (of + 1); return sum + share * (1 - share) / of; }, 0);

/** "; and 17% go through “Withdrawn”, 6% of the others", or nothing. */
export const furtherStep = ({ further, cases, others }: OutcomeStandOut, activities: readonly string[]): string => further ? `; and ${shareText(further.held, cases)} go through ${twinWords(activities, further.step, further.twin)}, ${shareText(further.othersHeld, others)} of the others` : "";
/** "Above all with Trade “Plumbing”: 34%, the others there 9%. Elsewhere 10% and 9%.", or nothing. */
export const whereWords = ({ within }: OutcomeStandOut): string => within ? `Above all with ${within.label}: ${shareText(within.there.held, within.there.cases)}, the others there ${shareText(within.there.othersHeld, within.there.others)}; elsewhere ${bothWays(shareText(within.elsewhere.held, within.elsewhere.cases), shareText(within.elsewhere.othersHeld, within.elsewhere.others))}.` : "";

/** "“Hired”", with the step that decided it where there is one. */
export const outcomeSteps = (item: OutcomeStandOut, activities: readonly string[]) => twinWords(activities, item.step, item.twin);
/** "go through “Hired”"; "do “Order sent” before “Approved”". */
export const outcomeDeed = (item: OutcomeStandOut, activities: readonly string[]) => item.before === undefined ? `go through ${outcomeSteps(item, activities)}` : `do “${activities[item.step]}” before “${activities[item.before]}”`;
/** "24% go through “Hired”", and "6%" of the others. */
export const outcomeShares = (item: OutcomeStandOut): readonly [string, string] => [shareText(item.held, item.cases), shareOfCases(item.othersHeld, item.others)];
const beforeLimit = ({ was }: NonNullable<OutcomeStandOut["moved"]>) => was === null ? "no case did" : `the limit was ${was}`;
/** "since June 2025 " before the share of a limit that moved, and "; before that the limit was 1,000" behind it; nothing of any other. */
export const movedLimit = ({ moved }: OutcomeStandOut): readonly [string, string] => moved ? [`since ${moved.since} `, `; before that ${beforeLimit(moved)}`] : ["", ""];
export const moreOften = (item: OutcomeStandOut) => item.held * item.others > item.othersHeld * item.cases;

export function outcomeStandOutTable(items: readonly OutcomeStandOut[], activities: readonly string[]): SheetTable {
  return {
    name: "What cases come to",
    columns: [{ header: "Value" }, { header: "Step" }, { header: "Cases with it, not running", kind: "count" }, { header: "Of them through the step", kind: "count" }, { header: "Share", kind: "percent" },
      { header: "Other cases, not running", kind: "count" }, { header: "Of them through the step", kind: "count" }, { header: "Share", kind: "percent" }, { header: "More or less often" }, { header: "Where" }],
    rows: items.flatMap((item) => [item, ...(item.more ?? []).map((other): OutcomeStandOut => ({ ...item, also: undefined, within: undefined, row: other.row, label: `${item.key} ${other.label}`, cases: other.cases, held: other.held, others: item.others + item.cases - other.cases, othersHeld: item.othersHeld + item.held - other.held })),
      ...(item.further ? [{ ...item, step: item.further.step, twin: item.further.twin, held: item.further.held, othersHeld: item.further.othersHeld, within: undefined }] : [])]).map((item) => [`${item.label}${item.also ? ` (also ${item.also.join(", ")})` : ""}`, (item.before === undefined ? outcomeSteps(item, activities) : `${activities[item.step]} before ${activities[item.before]}`).replace(/^“|”$/g, "").replace("” and “", ", "), item.cases, item.held, item.held / item.cases, item.others, item.othersHeld, item.othersHeld / item.others, moreOften(item) ? "more" : "less", item.moved ? `Since ${item.moved.since}; before that ${beforeLimit(item.moved)}` : whereWords(item)]),
  };
}
