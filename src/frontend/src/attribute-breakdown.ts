// Round LM-C15: the log's other columns broken down by value. A log's extra
// columns (region, product, channel, amount, priority) were only listed per
// event in the case list: how many cases came from each region, and whether
// those of one region take longer, meant a query or a spreadsheet. The Event
// log now lists each column's values with their cases, share, events and
// typical duration; numbers with many values are put in five bands; each value
// keeps or leaves out its cases in one click.
import { OWNER_KEY } from "./owner-key";
import { holdsKinds, namesKinds, newestOf, noteKinds } from "./kind-names";
import { tellsHowFarSlices } from "./as-soon";
import { numbersPieces } from "./case-pieces";
import { countsOn } from "./counts-on";
import { namedDoBy } from "./do-by";
import { withoutDonePlans } from "./plan-words";
import { askedAfterOf, asksCustomer } from "./asked-after";
import { givenAfter, givenAtTheEnd } from "./given-late";
import { cellAt, eventsOf, firstOf, leanLog, LeanTrace, stepAt, stepsIn, type LeanCases, eventsIn } from "./lean-cases";
import { leastGap } from "./least-gap";
import { onlyOffsets } from "./zoned-times";
import { amountCell, amountShare } from "./amount-text";
import { amountKind, amountsOfLogSlices, chosenAmount, shareNamed } from "./case-amounts";
import { longByStepsSlices, manyStepsWords } from "./long-by-steps";
import { measureNamed, numbersOfThings, readsAsMeasure, writtenAsCodes } from "./measures";
import { stepsInTurn } from "./side-by-side";
import { onlyPartedSlices } from "./step-between";
import { saysStepLength } from "./step-lengths";
import { cutShort, givenUpSooner, givesOpinion, saysDelay, saysDoneYet, saysInTime, namedOutcome, saysOutcome, saysWhether, verdicts, WENT_WRONG } from "./case-columns";
import { stepGivenUp } from "./verdict-words";
import { paidForSteps } from "./paid-for";
import { calendarSeconds } from "./calendar-seconds";
import { errorsAmong } from "./chance";
import { casesOfLogSlices } from "./flat-cases";
import { onlyWhenLate } from "./late-by-then";
import { stepPairSlices } from "./step-spans";
import { columnsByPage, helpedColumns } from "./finding-help";
import { cleanRenames, lookalikeSteps } from "./step-names";
import { clockWall, eventInstants, logClock, roomForTimes, type LogClock } from "./log-clock";
import type { FilterOptions } from "./api";
import { APART, conditionColumns, holdsDates, type CaseCondition } from "./case-conditions";
import { holdsTime, judgedByTime, saysWay, timeBetweenSteps } from "./time-columns";
import { endedOtherwiseWords, type EndedOtherwise } from "./ended-otherwise";
import type { SheetTable } from "./sheet-export";
import { oldValueColumn } from "./csv-activity-join";
import type { Trace, TraceEvent } from "./types";
import { looksLikeLooseTime, looseTimeText } from "./loose-times";
import { countsWork, pricedBySize, withoutPrices } from "./case-counts";
import { fromTheNumber } from "./limit-sides";
import { conditionOn } from "./condition-names";
import { bandLabel, bandLimits, bandWords, joinedBandLabel, keepsRange, numberBandsOf, type NumberBand } from "./number-bands";
import { eventNumberSlices, numberLimitSlices, stepLimitSlices, type EventNumbers, type StepLimit } from "./step-limits";
import { onlyOtherMonths, startPeriods } from "./same-months";
import { tellsWhenStarted } from "./when-started";
import { countsSteps, repeatsStepsSlices } from "./done-flags";
import { stepValues } from "./step-values";
import { namesMonths } from "./period-values";
import { zeroIsUnset } from "./zero-unset";
import { marksSlices } from "./marked-steps";
import { namesCases } from "./restarted-numbers";
import { holdsCodes, holdsWords, namesVariants, numbersPeople, sayTheSame } from "./column-doubles";
import { casePartSlices, countsParts } from "./case-parts";
import { inChunks, sharedOnce, sharedSlices, wholly, type Slices } from "./slices";
import { PlainNumbers, plainText, type NumbersOfEvents } from "./plain-numbers";
import { numberList, type Numbers, numbersOf, placeList, type Places } from "./number-list";
import { FEWEST_APART, type CaseTexts, type ReadColumns } from "./coded-cases";
import { addCodes, caseStarts, codedColumn, codedEvents, keepCodes, keptCodes, MOST_CODED, MOST_CODES, readColumns, toldCount, type CodedColumn, type ColumnCount, type EventCodes } from "./event-codes";
import { DifferentTexts } from "./row-hashes";
import { ascending, inOrder, orderOf, ranks } from "./sorted";
import { standIns, STANDING_TIMES, type Standing } from "./stand-ins";
import { numbersInOrder, withNumbers, type InColumn, type OtherNumber, type Placed } from "./numbers-in-order";
import { inHours, whereLongerSlices, whereLongerWords, type PlaceColumn, type PlacedTimes, type TimedFinding } from "./where-longer";
import { eventStarts, findStartSource, HOLD_COLUMN, SEEN_UNTIL, type StartSource } from "./step-durations";

export interface AttributeValueRow {
  /** The value as written, or the band's label for numbers ("1,000 – 4,999"). */
  label: string;
  /** The value itself; for a band, its smallest and largest value. */
  value: string;
  band?: NumberBand;
  /** Round LM-C16: a month, quarter or year of a date column, and the values written in it (what Keep sends). */
  period?: { members: string[] };
  /**
   * Round LM-C61: one item of a column holding lists ("urgent" of Labels "backend, urgent"), and the values that
   * hold it (what Keep sends); `separator` splits a value into its items.
   */
  item?: { members: string[]; separator: string };
  /** Round LM-C184: the values a finding joins ("“New” or “Extension”"), each kept as it is written. */
  values?: readonly string[];
  /**
   * Round LM-C17: cases picked from the cases themselves (those that ended
   * after their due date), sent by id; `text` names them ("cases that ended
   * after their Due date").
   */
  picked?: {
    ids: string[]; text: string;
    /** Round LM-C234: what is true of the very same cases and of no other, as a rule the filters know: a saved filter set and the next log can use it, ids they cannot. */
    rule?: CaseCondition;
  };
  /** Round LM-C17: how long past their date the picked cases typically ended (median, seconds). */
  lateBy?: number | null;
  /** Cases with the value at least once. */
  cases: number;
  events: number;
  /** Median and mean duration of those cases (first to last event), seconds. */
  median: number | null;
  mean: number | null;
  /** Round LM-C94: what the cases with the value are worth together, and how many of them carry the amount. */
  amount?: { total: number; cases: number };
  /**
   * Round LM-C20: on one step's view, the typical (median) time from the
   * case's step before to that step, and from it to the next step, in
   * seconds (the step's first time in each case with the value).
   */
  before?: number | null;
  after?: number | null;
}

export interface AttributeBreakdown {
  key: string;
  /** "case": a case attribute (XES trace attribute, case: column); "event": a column on each event. */
  level: "case" | "event";
  /** An event column that keeps one value through every case (a region written on each row). */
  perCase: boolean;
  /** Cases and events carrying the column. */
  cases: number;
  events: number;
  distinct: number;
  /** Every value is a number. */
  numeric: boolean;
  /** The values are dates (round LM-C16: broken down by month, quarter or year). */
  dates: boolean;
  /** Round LM-C16: the period of a date column's rows. */
  datePeriod?: DatePeriod;
  /** Values (or bands), most cases first; empty when there are too many to break down. */
  values: AttributeValueRow[];
  /** Values beyond those listed, and the cases they hold. */
  more: { values: number; cases: number } | null;
  /**
   * Round LM-C45: the values that look like one value written differently ("Nord", "nord", "Nord "), with their
   * cases, among all the column's values (listed or not); absent when there are none.
   */
  lookalikes?: { name: string; count: number }[];
  /**
   * Round LM-C61: the column holds lists ("backend, urgent"): its rows are the items, a case counted under each item
   * of its list; `items` is how many different items there are.
   */
  list?: { separator: string; items: number };
  /**
   * Round LM-C69: a step's code or a row's number says again which step it is ("step"); round LM-C74: a number that
   * goes up and down with the case's own duration is that duration ("duration"). Nothing is told of either.
   * Round LM-C218: nor of the ticket's number that starts over each day and each case is named after ("case").
   * Round LM-C227: nor of the variant a process mining tool wrote down ("path"), nor of a number whose word stands in another column ("code"),
   * round LM-C305: or is the name of whoever did the step.
   * Round LM-C301: nor of a yes or no to whether a step was done, or of the stage a case has come to ("path" as well, done-flags.ts).
   * Round LM-C327: nor of the number of a case's part ("A1", "A2" of a sample's blocks, "piece"): see case-pieces.ts.
   */
  restates?: "step" | "duration" | "case" | "path" | "code" | "result" | "piece";
  /** Round LM-C227: the column with the words of a "code". */
  sameAs?: string;
  /** Round LM-C126: the numbers from which on, or below which, the cases go through a step (step-limits.ts). */
  limits?: readonly StepLimit[];
  /** Round LM-C143: the number at which the share of a step, or the wait for one, jumps, where the column has no limit. */
  jump?: number;
  /** Round LM-C260: another number, at which the share of a step jumps only among the cases that come to the one before it. */
  jumpAfter?: number;
  /** Round LM-C284: the other end of a range that begins or ends at `jump`, within which the share of a step is otherwise than on both sides of it. */
  jumpUntil?: number;
  /** Round OX: a status that says how far its cases have come ("Open" where the ones with "Close" went on, as-soon.ts): how long they take follows from that. */
  howFar?: true;
  /** Round LM-C305: named like a status, but its values say what kind of case each is ("State": FL, TX): see kind-names.ts. */
  kinds?: true;
  /** Round LM-C209: its 0 stands for none given (zero-unset.ts): a value by itself after the ranges, and no number among the others. */
  unset?: true;
}

/** The columns that say more than which step it is, or how long the case took. */
export { OWNER_KEY } from "./owner-key";
/** An event's value in a column, whoever did it in that of the owners. */
const cellOf = (event: Trace["events"][number], key: string): string | null | undefined => cellAt(event, key) ?? (key === OWNER_KEY ? event.resource : undefined);
/** Round LM-C216: a column that says whether a case was in time ("made_sla") is no reason why it took long: it follows from that. Round OZ: nor is what the customer thought of it (late-outcomes.ts tells it the right way round). */
export const withoutInTime = (breakdowns: readonly AttributeBreakdown[], size: number) => breakdowns.filter(({ key, cases, distinct, howFar, numeric, values, level, perCase }) => !howFar && !namesMonths({ values }) && !(level === "event" && !perCase && saysDoneYet(key, values.map(({ value }) => value))) && !judgedByTime(key) && (distinct > MOST_IN_TIME || !saysInTime(key)) && !(numeric && saysDelay(key)) && !givesOpinion(key, cases, size) && !saysWhether(key, values));
/** In time, late, and not yet known: one of more values says something else. */
const MOST_IN_TIME = 4;
export const tellingColumns = (breakdowns: readonly AttributeBreakdown[]) => breakdowns.filter((entry) => !entry.restates && !onlyOffsets(entry.values.map(({ value }) => value)));
/** Round LM-C235: and the times the reader added, which are asked for though they say nothing of why a case took long. */
export const comparedColumns = (breakdowns: readonly AttributeBreakdown[]) => { const telling = new Set(tellingColumns(breakdowns)); return breakdowns.filter((entry) => telling.has(entry) || holdsTime(entry.key)); };

/**
 * Round LM-C74: what tools write where there is no value ("EMPTY", "n/a", "NULL", pandas' "nan" and Python's "None").
 * "none", "unknown" and "unassigned" are answers people give, and stay values.
 */
const NOTHING = /^(?:[-–—?.]+|#?n\/a|n\.a\.|<na>|nan|nat|null|nil|\(?<?empty>?\)?|\(?<?blank>?\)?|\(?null\)?|\(?no value\)?|not available|not applicable|missing|#(?:ref!|value!|div\/0!|name\?|num!|null!)|\(leer\)|k\. ?a\.|undefined)$/iu;
export const saysNothing = (value: string): boolean => { const text = value.trim(); return text === "" || text === "None" || NOTHING.test(text); };

/** Cases read to tell whether a column holds the case's duration, and how closely the two must go together. */
const RESTATE_SAMPLE = 2000, RESTATE_CASES = 20, RESTATE = 0.97;
/** Round LM-C276: how closely a price goes with the time it is for: many share the same one. */
const PRICED = 0.85;

/**
 * Round LM-C74: whether a number of each case is how long the case took ("throughput days", "Resolution time (h)"): the
 * two put the cases in the same order, whatever unit it is in and however it was rounded. Read on some 2,000 cases.
 */
export function restatesDuration(traces: readonly Trace[], valueOf: (trace: Trace) => string | null | undefined): boolean {
  const source = logStartSource(traces);
  return restatesSpan(traces.length, (index) => valueOf(traces[index]), (index) => { const span = caseSpan(traces[index], source); return span ? span.last - span.first : NaN; }, 1000);
}
/**
 * `second`: how much a second is in what `spanOf` gives. Round LM-C183: `counted`, only where the number counts seconds, minutes,
 * hours, days or weeks of the time, not where the time grows with it: the pages of a print job are why printing takes longer.
 * Round LM-C276: `price`: an amount of money that follows the time step by step is what the time costs, whatever an hour does: "Cases with
 * Amount of 12 or more take longer: typically 5.6 hours, the others 1.7" was told of a car park.
 */
export function restatesSpan(cases: number, valueOf: (index: number) => string | null | undefined, spanOf: (index: number) => number, second: number, counted = false, price = false): boolean {
  const step = Math.max(1, Math.floor(cases / RESTATE_SAMPLE)), values: number[] = [], spans: number[] = [];
  for (let index = 0; index < cases; index += step) {
    const text = valueOf(index)?.trim(), value = text ? numberOrClock(text) : NaN;
    if (Number.isNaN(value)) continue;
    const span = spanOf(index);
    if (!Number.isNaN(span)) { values.push(value); spans.push(span); }
  }
  if (values.length < RESTATE_CASES || new Set(values).size < 5) return false;
  const a = ranks(values), b = ranks(spans), middle = (values.length - 1) / 2;
  let both = 0, own = 0, other = 0;
  for (let index = 0; index < a.length; index++) { const x = a[index] - middle, y = b[index] - middle; both += x * y; own += x * x; other += y * y; }
  if (own <= 0 || other <= 0) return false;
  if (both / Math.sqrt(own * other) >= RESTATE) return !counted || inUnits(values, spans, second);
  // Round LM-C179: a rental of one day is back after 22 to 26 hours: a third of the cases share a number and none a time, so the
  // order of the days booked could never be that of the days taken to more than 0.975. A number that is the time in a unit of
  // it is held to what it could be; one the time only grows with (the pieces of a batch) says what makes it longer.
  return both / own >= RESTATE && (price && both / Math.sqrt(own * other) >= PRICED || inUnits(values, spans, second));
}

/** Round LM-C276: an amount of money, which may be what the time costs. */
const isPrice = ({ key }: Pick<AttributeBreakdown, "key">): boolean => amountKind(key) === 2;

/** Round LM-C187: a time as its minutes ("1:20" is 80, or 1 and a third where it is minutes and seconds: a unit of time both ways), and a number as it is. */
export function numberOrClock(text: string): number {
  if (NUMBER.test(text)) return Number(text);
  const clock = /^(\d{1,4}):([0-5]\d)(?::([0-5]\d))?$/.exec(text);
  return clock ? Number(clock[1]) * 60 + Number(clock[2]) + Number(clock[3] ?? 0) / 60 : NaN;
}

/** How far the time that one more of a number adds may be from a unit of time for the number to count them. */
const NEAR_UNIT = 0.1;
/** Whether a number counts the seconds, minutes, hours, days or weeks of the times beside it, or of all but as many of each ("called a day after the days booked"). */
function inUnits(values: readonly number[], spans: readonly number[], second: number): boolean {
  const mean = (of: readonly number[]) => of.reduce((sum, value) => sum + value, 0) / of.length, value = mean(values), span = mean(spans);
  let both = 0, own = 0;
  for (let index = 0; index < values.length; index++) { both += (values[index] - value) * (spans[index] - span); own += (values[index] - value) ** 2; }
  return [1, 60, 3600, 86_400, 604_800].some((unit) => Math.abs(both / own / (unit * second) - 1) <= NEAR_UNIT);
}

export type DatePeriod = "month" | "quarter" | "year";

export interface BreakdownOptions {
  /** Round LM-C16: only this column. */
  key?: string;
  /** Round LM-C16: event columns count only the events of this activity (index into the log's activities). */
  activity?: number;
  /** Round LM-C94: what each case is worth (NaN: not known), added up for each value: the amount picked (chosenAmount). */
  amounts?: ArrayLike<number> | null;
  /** Round LM-C21: durations and waits in working hours (default: on the calendar). */
  measure?: SpanMeasure;
  /**
   * Round LM-C61: the list columns and their separators ("event:Labels" -> ", "), as the whole log showed them: among
   * the cases kept with "urgent" no other label may stand alone, and the column still reads by item.
   */
  lists?: ReadonlyMap<string, string>;
}

/**
 * Values listed per column; the rest are counted in one line. Round OY: 100 instead of 25: a town's 44 fire stations, the 50 states, a plant's
 * tools: the one that is slow or whose work comes back was looked for among the 25 with the most cases alone.
 */
export const BREAKDOWN_VALUES = 100;
/** Round PA: but all of a column of up to this many: one slow restaurant of 240 was not looked for, as 140 of them were counted in one line. Of thousands (the couriers) the first hundred stay. */
export const LISTED_WHOLE = 300;
const listedOf = (values: number): number => values <= LISTED_WHOLE ? values : BREAKDOWN_VALUES;
/** And of a column of lists, its items. */
const LIST_ITEMS = 25;
const DATE = /^(?:\d{4}-\d{1,2}-\d{1,2}(?:[T ]\d{1,2}:\d{2})?|\d{1,2}[./]\d{1,2}[./]\d{2,4}(?:,? \d{1,2}:\d{2})?|\d{1,2}[-/ ][a-z]{3}[a-z]*\.?[-/ ]\d{2,4}\b|[a-z]{3}[a-z]*\.? \d{1,2},? \d{4}\b)/iu;
/** Round LM-C69: a line of a system's log begins with its time ("2025-01-02T08:05:00 INC001498 opened by ana") and is none. */
const LONGEST_DATE = 36;
/** Round LM-C70: an SAP day ("20250304", "20250304.0" where a column with gaps was read as numbers) as "2025-03-04"; other text as it is. */
const compactDay = (text: string): string => {
  const match = /^((?:19|20)\d\d)(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?:\.0)?$/u.exec(text);
  if (match) return `${match[1]}-${match[2]}-${match[3]}`;
  // Round OU: a month alone ("2053-08", when a loan ends) is its first day: each was a value of its own.
  return /^(?:19|20)\d\d-(?:0[1-9]|1[0-2])$/.test(text) ? `${text}-01` : text;
};
/** Round LM-C70: and dates as people write them ("Fr, 14.03.2025", "3. Februar 2025", "14/03/2025 17h00"). */
export const readsAsDate = (value: string): boolean => {
  const text = compactDay(value.trim());
  return text.length <= LONGEST_DATE && (DATE.test(text) || (!NUMBER.test(text) && looksLikeLooseTime(text)));
};

/** Round LM-C59: the month names dates are written with ("20/Feb/25" as Jira writes a due date, "Feb 20, 2025"). */
const MONTH_ABBREVIATIONS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Round LM-C59: a date with its month by name ("20/Feb/25", "20-Feb-2025 10:00", "20 February 2025", "Feb 20, 2025"), and what follows it. */
export function namedMonthDate(value: string): { year: number; month: number; day: number; rest: string } | null {
  const dayFirst = /^(\d{1,2})[-/ ]([a-z]{3})[a-z]*\.?[-/ ](\d{4}|\d{2})\b(.*)$/iu.exec(value);
  const monthFirst = dayFirst ? null : /^([a-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})\b(.*)$/iu.exec(value);
  if (!dayFirst && !monthFirst) return null;
  const [day, name, yearText, rest] = dayFirst ? [dayFirst[1], dayFirst[2], dayFirst[3], dayFirst[4]] : [monthFirst![2], monthFirst![1], monthFirst![3], monthFirst![4]];
  const month = MONTH_ABBREVIATIONS.indexOf(name.toLowerCase()) + 1;
  if (!month) return null;
  const year = Number(yearText) + (yearText.length === 2 ? (Number(yearText) < 70 ? 2000 : 1900) : 0);
  return { year, month, day: Number(day), rest: rest.replace(/^,/u, "") };
}
const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/u;

const median = (sorted: ArrayLike<number>) => sorted.length === 0 ? null
  : sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;

/** Round LM-C126: what people write beside a case tells it apart last, however few different remarks there are. */
const REMARKS = /^(?:(?:internal|further|additional|other|general|user|agent|closing|resolution|short|kurz)[ _-]?)?(?:comments?|remarks?|notes?|description|memo|free ?text|annotations?|kommentare?|bemerkung(?:en)?|notiz(?:en)?|hinweise?|anmerkung(?:en)?|beschreibung|freitext|commentaires?|remarques?|comentarios?|observacion(?:es)?|notas?|descripcion|commenti|opmerking(?:en)?|toelichting|omschrijving)(?:[ _-]?(?:text|field))?$/;

interface Tally { cases: number; events: number }


/**
 * Round LM-C19: each case's span (first to last event, seconds), kept per
 * case: the breakdowns, one step's view, the due date check and the whole
 * log's counts read the same cases, and reading their times was a third of
 * the breakdowns' time.
 */
const spans = new WeakMap<Trace, { first: number; last: number } | null>();

/**
 * Round LM-C39: with a log's step starts read from a column (`source`, see
 * logStartSource), from the first step's start: the Event log measured a case
 * from its first end while Timing measured it from its first start (19.6 hours
 * against 26 on the same case).
 */
export function caseSpan(trace: Trace, source?: StartSource | null): { first: number; last: number } | null {
  if (trace instanceof LeanTrace) return leanSpan(trace, source);
  if (source?.kind === "column") return startSpan(trace, source);
  let span = spans.get(trace);
  if (span !== undefined) return span;
  let first = Infinity, last = -Infinity;
  for (const time of eventTimes(trace)) {
    if (Number.isNaN(time)) continue;
    if (time < first) first = time;
    if (time > last) last = time;
  }
  span = Number.isFinite(first) ? { first, last } : null;
  spans.set(trace, span);
  return span;
}

/** Round NT: a big log's spans are two arrays, not an object and an entry for each case; NaN where not read yet, Infinity without a time. */
function leanSpan(trace: LeanTrace, source?: StartSource | null): { first: number; last: number } | null {
  const { log, index } = trace, column = source?.kind === "column" ? source : null, { firsts, lasts } = spansOf(log, column);
  if (Number.isNaN(firsts[index])) {
    const at = log.times(index), starts = column && eventStarts(trace, column);
    let first = Infinity, last = -Infinity;
    for (const time of at) { if (time < first) first = time; if (time > last) last = time; }
    // As in startSpan: only a start no later than its own end.
    if (starts) for (let event = 0; event < at.length; event++) if (starts[event] < first && starts[event] <= at[event]) first = starts[event];
    firsts[index] = first; lasts[index] = last;
  }
  return firsts[index] === Infinity ? null : { first: firsts[index], last: lasts[index] };
}
function spansOf(log: LeanCases, column: Extract<StartSource, { kind: "column" }> | null): { firsts: Float64Array; lasts: Float64Array } {
  const by = column ? `${column.dayFirst}\u0000${column.key}` : "", { cases } = log;
  let known = log.spans.get(by);
  if (!known) log.spans.set(by, known = { firsts: new Float64Array(cases).fill(NaN), lasts: new Float64Array(cases) });
  return known;
}

const startSpans = new WeakMap<Trace, { first: number; last: number } | null>();

function startSpan(trace: Trace, source: Extract<StartSource, { kind: "column" }>): { first: number; last: number } | null {
  let span = startSpans.get(trace);
  if (span !== undefined) return span;
  const ends = caseSpan(trace);
  span = ends;
  if (ends) {
    let first = ends.first;
    const at = eventTimes(trace), starts = eventStarts(trace, source);
    for (let index = 0; index < starts.length; index++) {
      // As Timing reads a step's start (caseSteps): only a start no later than its own end.
      const start = starts[index];
      if (start < first && start <= at[index]) first = start;
    }
    span = first < ends.first ? { first, last: ends.last } : ends;
  }
  startSpans.set(trace, span);
  return span;
}

/**
 * Round LM-C20: each event's time (ms, NaN when unreadable), kept per case:
 * the case's span and the waits between its steps read the same times.
 */
export function eventTimes(trace: Trace): Float64Array {
  // Round LM-C70: the same times the log's clock reads, parsed once for both.
  // Round NT: a big log's are at hand without the case's events.
  return trace instanceof LeanTrace ? trace.log.times(trace.index) : eventInstants(trace.events);
}

/**
 * Round LM-C20: the position of the case's step before event `index` (or of
 * its next step) with a readable time, or -1.
 */
function neighbourAt(at: Float64Array, index: number, after: boolean): number {
  if (Number.isNaN(at[index])) return -1;
  const step = after ? 1 : -1;
  for (let other = index + step; other >= 0 && other < at.length; other += step) if (!Number.isNaN(at[other])) return other;
  return -1;
}

/**
 * Round LM-C21: seconds from one instant (epoch ms) to a later one: on the
 * calendar, or in working hours when the Timing view counts those (the
 * shared "Count working hours only" setting).
 */
export type SpanMeasure = (start: number, end: number) => number;
const calendar: SpanMeasure = calendarSeconds;

/** Round LM-C78: when each event's step began: its start where the log's `source` column has one no later than its end, else the event's own time. */
const begins = new WeakMap<Trace, Float64Array>();
function beginTimes(trace: Trace, source: StartSource | null): Float64Array {
  if (source?.kind !== "column") return eventTimes(trace);
  let found = begins.get(trace);
  if (found) return found;
  const ends = eventTimes(trace);
  found = roomForTimes(ends.length);
  found.set(ends);
  const starts = eventStarts(trace, source);
  for (let index = 0; index < found.length; index++) if (starts[index] <= found[index]) found[index] = starts[index];
  begins.set(trace, found);
  return found;
}

/**
 * Round LM-C20: the time from the case's step before to event `index` (or from it to the next step), in seconds; NaN
 * when there is none or the times run backwards. Round LM-C78: up to when the later step began, as Timing has its
 * waits, where the log knows it: a slow step was told a second time as a long wait before it.
 */
function waitAt(trace: Trace, source: StartSource | null, index: number, after: boolean, measure: SpanMeasure = calendar): number {
  const at = eventTimes(trace), other = neighbourAt(at, index, after);
  if (other < 0) return NaN;
  const [from, to] = after ? [index, other] : [other, index];
  if (at[to] < at[from]) return NaN;
  const start = at[from], end = Math.max(start, beginTimes(trace, source)[to]);
  return measure === calendar ? (end - start) / 1000 : measure(start, end);
}

function* caseDurations(traces: readonly Trace[], measure: SpanMeasure = calendar): Slices<Array<number | null>> {
  const durations = new Array<number | null>(traces.length);
  const source = logStartSource(traces);
  yield* inChunks(traces.length, (from, to) => {
    for (let index = from; index < to; index++) {
      const span = caseSpan(traces[index], source);
      durations[index] = span ? measure === calendar ? (span.last - span.first) / 1000 : measure(span.first, span.last) : null;
    }
  });
  return durations;
}

/** A column that fewer of the cases have a value in stands behind the others. */
const HARDLY_ANY = 0.05;

/**
 * Each column of the log's events and cases by value. `traces` are the cases
 * shown (after filters), so the figures follow them.
 */
export function attributeBreakdowns(traces: readonly Trace[], options: BreakdownOptions = {}): AttributeBreakdown[] {
  return wholly(attributeBreakdownSlices(traces, options));
}

/** Round LM-C33: `attributeBreakdowns` in slices (see slices.ts). */
/**
 * Round LM-C36: whether `value` is its event's own date ("30.03.2023",
 * "2023-03-30", "3/30/2023") or time of day ("16:29", "16:29:00") as the
 * timestamp `time` ("2023-03-30T16:29:00") has it: the columns a date and a
 * time were joined from to make the timestamp (an ERP export's Datum and
 * Uhrzeit), or a log's separate date beside its timestamp.
 */
export function echoesTime(value: string, time: string): boolean {
  const text = value.trim();
  if (time.length < 10) return false;
  const clock = /^(\d{1,2}):(\d\d)(?::(\d\d))?$/.exec(text);
  if (clock) {
    const at = time.slice(11, 19);
    return at.slice(0, 5) === `${clock[1].padStart(2, "0")}:${clock[2]}` && (clock[3] === undefined || at.slice(6, 8) === clock[3]);
  }
  const day = time.slice(0, 10);
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text);
  if (iso) return day === `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`;
  const local = /^(\d{1,2})([./-])(\d{1,2})\2(\d{4})$/.exec(text);
  if (!local) return false;
  const [, first, mark, second, year] = local;
  const dayFirst = `${year}-${second.padStart(2, "0")}-${first.padStart(2, "0")}`, monthFirst = `${year}-${first.padStart(2, "0")}-${second.padStart(2, "0")}`;
  return day === dayFirst || (mark === "/" && day === monthFirst);
}

const startSources = new WeakMap<readonly Trace[], StartSource | null>();
/** Round LM-C39: where a log's step starts come from (see findStartSource), once per log. */
export function logStartSource(traces: readonly Trace[]): StartSource | null {
  let source = startSources.get(traces);
  if (source === undefined) startSources.set(traces, source = findStartSource(traces));
  return source;
}

/** Round LM-C38: the event column a log's step starts are read from (see findStartSource), else null; once per log. */
export function stepStartKey(traces: readonly Trace[]): string | null {
  const source = logStartSource(traces);
  return source?.kind === "column" ? source.key : null;
}

const breakdownsOf = sharedSlices<AttributeBreakdown[]>();
/** Round NA: the columns of a log as first counted, by how time is counted: with an amount added up for each value or without, they say the same of the cases. */
const usualOf = new WeakMap<readonly Trace[], Map<SpanMeasure, readonly AttributeBreakdown[]>>();
/** Round NA: the columns the findings of a log are worked out from (log-findings.ts): the same for every view and whichever amount is added up, unless the log's lists are read in another way. */
export const findingColumns = (traces: readonly Trace[], counted: readonly AttributeBreakdown[], measure: SpanMeasure = calendar): readonly AttributeBreakdown[] =>
  { const usual = usualOf.get(traces)?.get(measure); return usual && usual.length === counted.length && usual.every((entry, index) => sameColumn(entry, counted[index])) ? usual : counted; };
/** Round NH: whether a helper thread, which counts them itself, finds things out by these same columns. */
export const areUsualColumns = (traces: readonly Trace[], columns: readonly AttributeBreakdown[], measure: SpanMeasure = calendar): boolean => { const usual = usualOf.get(traces)?.get(measure); return usual !== undefined && usual.length === columns.length && usual.every((entry, index) => entry === columns[index]); };
/** Round NH: columns as one thread hands them to another: with how long the cases of each value took, which longer cases are found by. */
export interface SentColumns { columns: readonly AttributeBreakdown[]; durations: readonly (Float64Array | undefined)[]; /** Round NL: the numbers of the columns' values, where the log's were kept. Round NS: but not of those each thread numbers while it reads the cases. */ codes?: ReadonlyMap<string, CodedColumn> | null; }
const rowsOf = (columns: readonly AttributeBreakdown[]) => columns.flatMap(({ values }) => values);
export const columnsToSend = (traces: readonly Trace[], columns: readonly AttributeBreakdown[]): SentColumns => ({ columns, durations: rowsOf(columns).map((row) => rowDurations.get(row)), codes: codesToSend(traces) });
function codesToSend(traces: readonly Trace[]): ReadonlyMap<string, CodedColumn> | null {
  const kept = keptCodes(traces), read = readColumns(traces)?.coded;
  return kept && read ? new Map([...kept].filter(([key]) => !read.has(key))) : kept;
}
export function columnsSent(traces: readonly Trace[], { columns, durations, codes }: SentColumns): AttributeBreakdown[] {
  if (codes) if (readColumns(traces)) for (const [key, column] of codes) addCodes(traces, key, column); else keepCodes(traces, codes);
  rowsOf(columns).forEach((row, at) => { const own = durations[at]; if (own) rowDurations.set(row, own); });
  for (const entry of columns) noteKinds(entry, entry.kinds === true);
  return [...columns];
}
/** Round NH: the columns as another thread counted them. */
export function takeColumns(traces: readonly Trace[], columns: readonly AttributeBreakdown[], measure: SpanMeasure): void {
  const usual = usualOf.get(traces) ?? new Map<SpanMeasure, readonly AttributeBreakdown[]>();
  if (!usual.has(measure)) usual.set(measure, columns);
  usualOf.set(traces, usual);
}
/** Round NI: the columns of a log counted before, whichever amount was added up: a helper thread counted those the page had given it again, two seconds before each finding. */
export function countedColumns(traces: readonly Trace[], measure: SpanMeasure): AttributeBreakdown[] | null { const usual = usualOf.get(traces)?.get(measure); return usual ? [...usual] : null; }
const sameColumn = (a: AttributeBreakdown, b: AttributeBreakdown) => a === b || a.key === b.key && a.level === b.level && a.list?.separator === b.list?.separator;

/** Whether each case is one person's from start to end; the first case handed on ends the look. */
function oneOwnerEach(traces: readonly Trace[]): boolean {
  let met = false;
  for (const { events } of traces) {
    let own: string | undefined;
    for (const { resource } of events) if (resource) { if (own === undefined) own = resource; else if (own !== resource) return false; }
    met ||= own !== undefined;
  }
  return met;
}

/** Whether the owners are worth a column: not where a column of the file names them too, nor where each case is one event or has one of its own. */
function isOwnColumn({ values, events, cases }: Pick<Column, "values" | "events" | "cases">, others: Iterable<Pick<Column, "values" | "varies">>): boolean {
  if (values.size < 2 || events < 2 * cases || 2 * values.size > cases) return false;
  for (const other of others) if (!other.varies && sameTallies(other.values, values)) return false;
  return true;
}
/** Whether two columns have the same values on as many cases each: the advisor of a loan who does all of its steps. */
const sameTallies = (a: Tallies, b: Tallies): boolean => a.size === b.size && [...b].every(([value, { cases }]) => a.get(value)?.cases === cases);

/** Round LM-C33: `attributeBreakdowns` in slices; round MV: every column of a log is counted once for the views that ask. */
export function* attributeBreakdownSlices(traces: readonly Trace[], options: BreakdownOptions = {}): Slices<AttributeBreakdown[]> {
  const { key, activity, measure = calendar, lists } = options;
  if (key !== undefined || activity !== undefined) return yield* countedSlices(traces, options);
  if (lists) {
    // Round NV: a filtered log mostly reads as lists what the whole log does. Told what to read so, the page counted its columns
    // once more itself, and worked out all that goes by them (6 s after a Keep on 3 million events) beside the helper threads that did.
    const own = yield* attributeBreakdownSlices(traces, { ...options, lists: undefined });
    return own.every((entry) => (entry.list?.separator ?? null) === (lists.get(`${entry.level}:${entry.key}`) ?? null)) ? own
      : yield* breakdownsOf(traces, [measure, options.amounts ?? null, lists], () => countedSlices(traces, options));
  }
  let { amounts } = options;
  const known = amounts ? undefined : usualOf.get(traces)?.get(measure);
  if (known) return [...known];
  // Round NI: whoever asks first, with the amount picked: the page counts them once, for itself and for the helper threads.
  const steps = amounts ? null : columnsByPage(traces, measure);
  if (steps) amounts = chosenAmount(yield* amountsOfLogSlices(traces, steps))?.values;
  // Round NH: by a helper thread where the log has any (finding-help.ts).
  const counted = yield* breakdownsOf(traces, [measure, amounts ?? null, null], () => helpedColumns<AttributeBreakdown[], SentColumns>(traces, measure, (sent) => columnsSent(traces, sent), () => countedSlices(traces, { ...options, amounts }), (columns) => columnsToSend(traces, columns)));
  let usual = usualOf.get(traces);
  if (!usual) usualOf.set(traces, usual = new Map());
  if (!usual.has(measure)) usual.set(measure, counted);
  // Round NH: two views that counted them at the same time go on with the same ones.
  if (!options.amounts) return [...usual.get(measure)!];
  return [...counted];
}

/** Round LM-C180: a column that changes within this share of its cases at most, or in this many, is one that tells the cases apart. */
const HARDLY_CHANGES = 0.01, FEW_CHANGE = 2;
/** Of the cases that have a value anywhere, the share that must begin with it: "escalated" is what becomes of a case. */
const BEGINS_WITH = 0.8;
/**
 * Round LM-C180: whether a column changes within so few cases that it is one value a case. Three bags of 2,400 had a tag number
 * that was given out twice, and so every column "changed": that 30% of the bags with little time in Frankfurt miss their flight
 * was not looked for, and "11% of the cases with Hub “FRA” on “Checked in”" stood there instead. `begins`: how many cases begin with each value.
 */
function hardlyChanges(changing: number, cases: number, holds: ArrayLike<number>, begins: ArrayLike<number>): boolean {
  if (changing > Math.max(HARDLY_CHANGES * cases, Math.min(FEW_CHANGE, 0.05 * cases))) return false;
  for (let value = 0; value < holds.length; value++) if (holds[value] > FEW_CHANGE && begins[value] < BEGINS_WITH * holds[value]) return false;
  return true;
}
/** Values different in this part of a column's events say which row it is. */
const EVERY_ROW = 0.9;
const WHOLE_NUMBER = /^[+-]?\d+$/u;

/** Each different value, in the order they first come, and what holds it. */
type Tallies = Pick<ReadonlyMap<string, Tally>, "size" | "get" | "keys"> & Iterable<[string, Tally]>;
/** Round OT: those of numbers, looked up only where one is asked for. */
class NumberTallies implements Tallies {
  private known: Map<string, Tally> | null = null;
  constructor(private readonly texts: readonly string[], private readonly tallies: readonly Tally[]) {}
  get size(): number { return this.texts.length; }
  get(text: string): Tally | undefined { return (this.known ??= new Map(this)).get(text); }
  keys(): MapIterator<string> { return this.texts[Symbol.iterator](); }
  *[Symbol.iterator](): MapIterator<[string, Tally]> { for (let at = 0; at < this.texts.length; at++) yield [this.texts[at], this.tallies[at]]; }
}

/** One column as it is counted. */
interface Column {
  level: "case" | "event"; key: string; values: Tallies; cases: number; events: number; varies: boolean;
  /** Its events are all their event's own date or time of day (see echoesTime). */
  echo: boolean;
  /** Round LM-C69: each step always has the same value (its code), or a case's numbers only rise (a row's number). */
  ofStep: boolean;
  /** Round OX: its values follow one another in every case (counts-on.ts). */
  countsOn?: boolean;
  /** Round NJ: its values are too many to list: only how many there are, and whether each is a whole number. */
  apart: { distinct: number; whole: boolean } | null;
  /** Its values by the numbers of events, or a text for each case; null where they are read by its name. */
  codes: CodedColumn | null; byCase: CaseTexts | null;
  /** Round OR: amounts, which changes within cases and has too many of them for either: each event's, and the different ones with the cases each stands in, the lowest first. `values` is empty then. */
  amounts?: NumbersOfEvents & { held: readonly (readonly [value: number, cases: number])[] };
}

/** Round NR: what a log's columns are counted from, all of it numbers and lists of texts. */
interface ColumnNumbers extends EventNumbers {
  /** How long each case takes on the calendar (ms), and as time is counted (s); NaN without a time. */
  spans: Float64Array; durations: Float64Array;
  amounts: ArrayLike<number> | null;
  /** Those numbered (`echo`: see Column), and those counted already. */
  columns: readonly (Pick<Column, "level" | "key" | "echo" | "codes" | "byCase">)[];
  counted: readonly Column[];
}

function* countedSlices(traces: readonly Trace[], options: BreakdownOptions): Slices<AttributeBreakdown[]> {
  const read = options.activity === undefined ? readColumns(traces) : null;
  if (!read) return yield* brokenDownSlices(yield* columnsByName(traces, options, null), { ...options, traces, ...(yield* caseTimes(traces, options.measure)), starts: null, numbers: null });
  const numbers = yield* columnNumberSlices(traces, options, read);
  return yield* fromNumbers(numbers, options, traces);
}

/** Round OV: a half of a log's columns, as one of two helper threads counts them. */
export interface HalfOfColumns { sent: SentColumns; facts: readonly ColumnFacts[]; }
/**
 * Round OV: `attributeBreakdowns` in two halves, each by a helper thread of its own (finding-help.ts): the 20 columns of 780,000
 * crimes took one of them 12 s, all the page waited for. The first one counts all where they cannot be told apart: a log
 * whose columns are read by their names, or one with a column of its cases' owners, which is held against all others.
 */
export function* halfOfColumnsSlices(traces: readonly Trace[], options: BreakdownOptions, half: 0 | 1): Slices<HalfOfColumns> {
  const read = readColumns(traces), whole = !read || oneOwnerEach(traces), send = (entries: readonly AttributeBreakdown[], columns: readonly Column[]): HalfOfColumns => {
    const of = new Map(columns.map((column) => [`${column.level}:${column.key}`, column]));
    return { sent: columnsToSend(traces, entries), facts: entries.map(({ level, key }) => factsOf(of.get(`${level}:${key}`)!)) };
  };
  if (whole && half) return send([], []);
  const columns = read ? yield* columnNumberSlices(traces, options, read, whole ? null : half) : null;
  if (columns) { const { counted, given } = yield* countedOf(columns, options, traces); return send(yield* rowsOfColumns(counted, given), counted); }
  const byName = yield* columnsByName(traces, options, null), given: BreakingDown = { ...options, traces, ...(yield* caseTimes(traces, options.measure)), starts: null, numbers: null };
  return send(yield* rowsOfColumns(byName, given), byName);
}
/** Both halves as the columns of the log. */
export function* joinedHalves(traces: readonly Trace[], halves: readonly HalfOfColumns[]): Slices<SentColumns> {
  const facts = new Map<string, ColumnFacts>(), entries: AttributeBreakdown[] = [], source = logStartSource(traces);
  for (const { sent, facts: own } of halves) for (const [at, entry] of columnsSent(traces, sent).entries()) { entries.push(entry); facts.set(`${entry.level}:${entry.key}`, own[at]); }
  // In the order one thread counts them in: of two columns with words for the same codes the first is told.
  const read = readColumns(traces), event = read && [read.left, [], read.coded.keys(), read.byCase.keys()], places = new Map<string, number>();
  for (const [kind, keys] of (event ?? []).entries()) for (const [at, key] of [...keys].entries()) places.set(`event:${key}`, kind * 1e6 + at);
  halves.forEach(({ sent: { columns } }, half) => columns.filter(({ level }) => level === "case").forEach(({ key }, at) => places.set(`case:${key}`, 1e6 + 2 * at + half)));
  const placeOf = ({ level, key }: AttributeBreakdown) => places.get(`${level}:${key}`) ?? Infinity, inTurn = halves.some(({ facts: own }) => !own.length) ? entries : [...entries].sort((a, b) => placeOf(a) - placeOf(b) || 0);
  return columnsToSend(traces, yield* besideEachOther(inTurn, facts, traces, (entry) => (index) => valueInCase(traces[index], entry), (index) => { const span = caseSpan(traces[index], source); return span ? span.last - span.first : NaN; }));
}

/** The breakdowns from those numbers. */
function* fromNumbers(numbers: ColumnNumbers, options: BreakdownOptions, traces: readonly Trace[]): Slices<AttributeBreakdown[]> {
  const { counted, given } = yield* countedOf(numbers, options, traces);
  return yield* brokenDownSlices(counted, given);
}
function* countedOf(numbers: ColumnNumbers, options: BreakdownOptions, traces: readonly Trace[]): Slices<{ counted: readonly Column[]; given: BreakingDown }> {
  const { starts, spans, durations, amounts, counted } = numbers, columns: Column[] = [...counted];
  for (const column of numbers.columns) { yield; columns.push(column.byCase ? countTexts(column, starts, toldCount(traces, column.key)) : countCodes(column, numbers)); }
  return { counted: columns, given: { ...options, amounts, traces, spans, durations, starts, numbers } };
}

/** How long each case takes, on the calendar (ms) and as time is counted (s). */
function* caseTimes(traces: readonly Trace[], measure: SpanMeasure = calendar): Slices<Pick<ColumnNumbers, "spans" | "durations">> {
  const source = logStartSource(traces), spans = new Float64Array(traces.length).fill(NaN), durations = (yield* caseDurations(traces, measure));
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) { const span = caseSpan(traces[index], source); if (span) spans[index] = span.last - span.first; } });
  return { spans, durations: numbersOf(Float64Array, durations, (seconds) => seconds ?? NaN) };
}

function* columnNumberSlices(traces: readonly Trace[], options: BreakdownOptions, read: ReadColumns, half: 0 | 1 | null = null): Slices<ColumnNumbers> {
  const { key: only } = options, startKey = stepStartKey(traces), columns: ColumnNumbers["columns"][number][] = [], wanted = (key: string) => key !== startKey && (only === undefined || key === only);
  // The cases' own columns, each a text a case.
  const own = new Map<string, (string | null)[]>();
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
    const { attributes } = traces[index];
    if (attributes) for (const key in attributes) {
      const value = attributes[key];
      if (value === null || value === undefined || value === "" || key === "concept:name" || (only !== undefined && key !== only)) continue;
      let texts = own.get(key);
      if (!texts) own.set(key, texts = new Array<string | null>(traces.length).fill(null));
      texts[index] = value;
    }
  } });
  // Round OV: of a half every second one of each kind: those that take long (a latitude and a longitude) stand beside each other.
  const mine = <T>(all: Iterable<T>): T[] => half === null ? [...all] : [...all].filter((_, place) => place % 2 === half);
  for (const [key, byCase] of mine(own)) columns.push({ level: "case", key, echo: false, codes: null, byCase });
  const { starts } = read, stampAt = (index: number, at: number) => traces[index].events[at - starts[index]].timestamp;
  for (const [key, codes] of mine([...read.coded].filter(([name]) => wanted(name)))) columns.push({ level: "event", key, echo: echoes(starts, (_, at) => { const code = codes.codes[at]; return code ? codes.texts[code - 1] : null; }, stampAt), codes, byCase: null });
  for (const [key, byCase] of mine([...read.byCase].filter(([name]) => wanted(name)))) columns.push({ level: "event", key, echo: echoes(starts, (index) => byCase[index], stampAt), codes: null, byCase });
  yield;
  const left = new Set(mine(read.left.filter(wanted))), numbered: Column[] = [], log = leanLog(traces);
  for (const key of left) {
    const amounts = options.lists?.has(`event:${key}`) ? null : log?.amounts(key), column = amounts ? countAmounts(key, amounts, read) : null;
    if (column) { numbered.push(column); left.delete(key); }
    yield;
  }
  const counted = [...numbered, ...(left.size ? yield* columnsByName(traces, options, left) : [])], numbers = yield* eventNumberSlices(traces);
  if (half === null && (only === undefined || only === OWNER_KEY) && ![...columns, ...counted].some(({ level, key }) => level === "event" && key === OWNER_KEY) && oneOwnerEach(traces)) {
    const owner = ownerNumbers(traces, numbers, columns, counted);
    if (owner) { columns.push(owner); if (only === undefined) addCodes(traces, OWNER_KEY, owner.codes!); }
  }
  return { ...numbers, ...(yield* caseTimes(traces, options.measure)), amounts: options.amounts ?? null, columns, counted };
}

/** The column of the cases' owners (`OWNER_KEY`) in numbers, where it is one: see `isOwnColumn`. */
function ownerNumbers(traces: readonly Trace[], numbers: EventNumbers, columns: ColumnNumbers["columns"], counted: readonly Column[]): ColumnNumbers["columns"][number] | null {
  const size = numbers.starts[traces.length], codes = new Uint16Array(size > MOST_CODED ? 0 : size), known = new Map<string, number>();
  if (codes.length < size) return null;
  let at = 0;
  for (const { events } of traces) for (const { resource } of events) {
    if (resource) {
      let code = known.get(resource);
      if (code === undefined) { if (known.size === MOST_CODES) return null; known.set(resource, code = known.size + 1); }
      codes[at] = code;
    }
    at++;
  }
  const owner: ColumnNumbers["columns"][number] = { level: "event", key: OWNER_KEY, echo: false, codes: { codes, texts: [...known.keys()] }, byCase: null };
  // Only a column with just these names is counted for the comparison.
  const alike = function* () {
    yield* counted;
    for (const column of columns) if (column.byCase) yield countTexts(column, numbers.starts); else if (column.codes!.texts.length === known.size && column.codes!.texts.every((text) => known.has(text))) yield countCodes(column, numbers);
  };
  return isOwnColumn(countCodes(owner, numbers), alike()) ? owner : null;
}

/** Round LM-C36: whether every value is its event's own date or time of day: the first few say no, nearly always. */
function echoes(starts: Int32Array, textAt: (index: number, at: number) => string | null, stampAt: (index: number, at: number) => string): boolean {
  for (let index = 0; index + 1 < starts.length; index++) for (let at = starts[index]; at < starts[index + 1]; at++) { const text = textAt(index, at); if (text !== null && !echoesTime(text, stampAt(index, at))) return false; }
  return true;
}

/** Texts of a big log's column that tell what kind it is of, and the values a column has from which on it is asked. */
const KIND_READ = 5_000, KIND_ASKED = 20_000;
/**
 * Round OS: whether a column of one text a case has too many to be shown by value, by the server's count of them: no numbers, dates
 * or lists, of which something is told all the same. 400,000 addresses, places and links were each put in a list of all, for nothing
 * but how many there are.
 */
function onlyCounted(byCase: CaseTexts, distinct: number, cases: number): boolean {
  if (distinct < KIND_ASKED || distinct <= cases / 2) return false;
  const every = Math.max(1, Math.floor(byCase.length / KIND_READ)), read = new Map<string, number>();
  for (let index = 0; index < byCase.length; index += every) { const text = byCase[index]; if (text !== null) read.set(text, (read.get(text) ?? 0) + 1); }
  const texts = [...read];
  return texts.length > 0 && !texts.every(([text]) => NUMBER.test(text.trim())) && !mostRead(texts, readsAsDate, 0.5) && listSeparator(texts) === null;
}

/** A column with one text a case (`told`: how many different ones the server found). */
function countTexts(column: ColumnNumbers["columns"][number], starts: Int32Array, told: ColumnCount | null = null): Column {
  const values = new Map<string, Tally>(), byCase = column.byCase!;
  let cases = 0, events = 0;
  if (told && column.level === "event") {
    for (let index = 0; index < byCase.length; index++) if (byCase[index] !== null) { cases++; events += starts[index + 1] - starts[index]; }
    if (told.events === events && onlyCounted(byCase, told.distinct_values, cases)) return { ...column, values, cases, events, varies: false, ofStep: false, apart: { distinct: told.distinct_values, whole: false } };
    cases = events = 0;
  }
  const numbers = byCase.length >= KIND_ASKED ? countNumbers(byCase, starts) : null;
  if (numbers) return { ...column, ...numbers, varies: false, ofStep: false, apart: null };
  for (let index = 0; index < byCase.length; index++) {
    const text = byCase[index];
    if (text === null) continue;
    const own = starts[index + 1] - starts[index], tally = values.get(text);
    cases++; events += own;
    if (tally) { tally.cases++; tally.events += own; } else values.set(text, { cases: 1, events: own });
  }
  return { ...column, values, cases, events, varies: false, ofStep: false, apart: null };
}

/**
 * Round OT: the same of a big log's numbers, which are put in order instead of looked up as texts: the coordinates of
 * 400,000 service requests took three seconds, most of it for four lists of nearly all different texts. Null where one is no
 * plain number, or two texts may be the same number.
 */
function countNumbers(byCase: CaseTexts, starts: Int32Array): Pick<Column, "values" | "cases" | "events"> | null {
  const plain = new PlainNumbers(), numbers = new Float64Array(byCase.length), places = new Int32Array(byCase.length);
  let cases = 0, events = 0;
  for (let index = 0; index < byCase.length; index++) {
    const text = byCase[index];
    if (text === null) continue;
    const value = plain.read(text);
    if (Number.isNaN(value)) return null;
    numbers[cases] = value; places[cases++] = index;
    events += starts[index + 1] - starts[index];
  }
  if (!cases || !plain.alike) return null;
  const order = orderOf(numbers.subarray(0, cases)), firsts = new Int32Array(cases), tallies: Tally[] = [];
  for (let at = 0; at < cases;) {
    // Those of one number stand as they come.
    const value = numbers[order[at]], first = order[at], tally = { cases: 0, events: 0 };
    for (; at < cases && numbers[order[at]] === value; at++) { const index = places[order[at]]; tally.cases++; tally.events += starts[index + 1] - starts[index]; }
    firsts[tallies.length] = first; tallies.push(tally);
  }
  const asTheyCome = orderOf(firsts.subarray(0, tallies.length)), values = new NumberTallies(Array.from(asTheyCome, (at) => byCase[places[firsts[at]]]!), Array.from(asTheyCome, (at) => tallies[at]));
  return { values, cases, events };
}

/** A column whose events are numbered by its values. */
function countCodes(column: ColumnNumbers["columns"][number], { starts, steps, width }: EventNumbers): Column {
  const { codes, texts } = column.codes!, size = texts.length + 1, cases = new Int32Array(size), events = new Int32Array(size), last = new Int32Array(size), begins = new Int32Array(size);
  let held = 0, all = 0, changing = 0;
  for (let c = 1; c < starts.length; c++) {
    let first = 0, changes = 0;
    for (let at = starts[c - 1]; at < starts[c]; at++) {
      const code = codes[at];
      if (code === 0) continue;
      events[code]++; all++;
      if (first === 0) { first = code; held++; begins[code]++; } else if (code !== first) changes = 1;
      if (last[code] !== c) { last[code] = c; cases[code]++; }
    }
    changing += changes;
  }
  const values = new Map<string, Tally>();
  texts.forEach((text, place) => values.set(text, { cases: cases[place + 1], events: events[place + 1] }));
  const ofStep = changing > 0 && (saysStep(codes, steps, width, texts.length, all) || rises(codes, starts, texts)), goesOn = changing > 0 && !ofStep && countsOn(codes, starts, texts, column.key);
  return { ...column, values, cases: held, events: all, varies: changing > 0 && (ofStep || goesOn || !hardlyChanges(changing, held, cases, begins)), apart: null, ofStep, countsOn: goesOn };
}
/** Whole numbers that may be days ("20250304"), and how many of a column's have to be. */
const FIRST_DAY = 19_000_101, LAST_DAY = 20_991_231, DAYS = 0.9;
/**
 * Round OR: a column of a big log with more numbers than are numbered, by the numbers themselves: a million different balances
 * were a million texts in a list, looked up for each event, for five ranges in the end. Null for one that says something
 * else than how much: the same through each case, days, a number that only goes up or counts down.
 */
function countAmounts(key: string, { values, decimals }: NumbersOfEvents, { starts, width }: Pick<EventNumbers, "starts" | "width">): Column | null {
  const once = new Float64Array(values.length);
  let events = 0, cases = 0, size = 0, varies = false, rises = true, falls = true;
  for (let index = 0; index + 1 < starts.length; index++) {
    const from = size;
    for (let at = starts[index], before = -Infinity; at < starts[index + 1]; at++) {
      const value = values[at];
      if (Number.isNaN(value)) continue;
      events++;
      if (!(value > before)) rises = false;
      if (value !== before - 1 && before !== -Infinity) falls = false;
      once[size++] = before = value;
    }
    if (size === from) continue;
    cases++;
    // Each number of the case once.
    const own = once.subarray(from, size).sort();
    let kept = 1;
    for (let at = 1; at < own.length; at++) if (own[at] !== own[at - 1]) own[kept++] = own[at];
    if (kept > 1) varies = true;
    size = from + kept;
  }
  if (!varies || rises || falls) return null;
  const all = once.subarray(0, size).sort(), held: [number, number][] = [];
  let whole = true, days = 0;
  for (let at = 0; at < all.length;) {
    const value = all[at], first = at;
    while (at < all.length && all[at] === value) at++;
    held.push([value, at - first]);
    if (!Number.isInteger(value)) whole = false; else if (value >= FIRST_DAY && value <= LAST_DAY) days++;
  }
  if (held.length <= Math.max(FEWEST_APART, width) || days >= DAYS * held.length) return null;
  const column = { level: "event" as const, key, values: new Map<string, Tally>(), cases, events, varies, echo: false, ofStep: false, codes: null, byCase: null };
  // As for texts: a row's own number, and those of customers who come back.
  const names = whole && !decimals && !amountKind(key) && (held.length >= EVERY_ROW * events || numbersOfThings(key, held.map(([value]) => value)));
  return { ...column, apart: names ? { distinct: held.length, whole } : null, ...(names ? {} : { amounts: { values, decimals, held } }) };
}
/** Round LM-C69: each step always has the same value, and no two steps share one. */
function saysStep(codes: Uint16Array, steps: Int32Array, width: number, distinct: number, events: number): boolean {
  if (distinct < 2 || distinct > width || events <= 2 * distinct) return false;
  const own = new Int32Array(width);
  let found = 0;
  for (let at = 0; at < codes.length; at++) if (codes[at]) { const step = steps[at]; if (own[step] === 0) { own[step] = codes[at]; found++; } else if (own[step] !== codes[at]) return false; }
  return found === distinct;
}
/**
 * The numbers of each case only go up. Round OU: or count down one by one ("Remaining months" of a loan, a row a month): the loans
 * with few left took longest, as more of their months were over.
 */
function rises(codes: Uint16Array, starts: Int32Array, texts: readonly string[]): boolean {
  if (!texts.every((text) => NUMBER.test(text))) return false;
  const numbers = Float64Array.from(texts, Number);
  let up = true, down = true;
  for (let index = 0; (up || down) && index + 1 < starts.length; index++) for (let at = starts[index], before = -Infinity; at < starts[index + 1]; at++) if (codes[at]) {
    const number = numbers[codes[at] - 1];
    if (!(number > before)) up = false;
    if (number !== before - 1 && before !== -Infinity) down = false;
    before = number;
  }
  return up || down;
}

/** The columns read by their names: `keys`, or all of them and those of the cases. */
function* columnsByName(traces: readonly Trace[], options: BreakdownOptions, keys: ReadonlySet<string> | null): Slices<Column[]> {
  const { key: only, activity, lists } = options;
  // Round LM-C38: the column each step's start is read from (Timing's step durations) is a time of the event like
  // its timestamp, not a value to split the cases by ("Startdatum Startzeit" opened the panel, 13,284 values by month).
  const startKey = stepStartKey(traces);
  // Round LM-C19: one map per level, keyed by the column's name (no key text built per event), each
  // column remembering the case it last counted and its last value (a region written on every event of
  // a case is looked up once per case), and values counted without their durations, which only the
  // values listed need.
  type Column = {
    level: "case" | "event"; key: string; values: Map<string, Tally & { lastCase: number; /** Its place among the column's values, counted from 1. */ code: number }>; cases: number; events: number; varies: boolean;
    caseIndex: number; caseFirst: string; /** Round LM-C180: the cases it changes in, and the last of them. */ changing: number; changed: number; lastValue: string; lastTally: Tally & { lastCase: number; code: number } | null;
    /** Round LM-C36: so far every value is its event's own date or time of day (see echoesTime). */
    echo: boolean;
    /** Round LM-C69: so far each step always has the same value (its code), and a case's numbers only rise (a row's number). */
    byStep: Map<number, string> | null; rises: boolean; /** Round OU: or count down one by one. */ falls: boolean; lastNumber: number;
    /** Round NJ: its values are too many to list, and only how many there are is still counted (`whole`: so far each is a whole number). Round NL: `told`: by the server, unless it speaks of other events. */
    apart: { texts: DifferentTexts; told: ColumnCount | null; whole: boolean } | null;
    /** The number of values at which it is looked whether they are; Infinity once it was. */
    lookAt: number;
    /** Round NK: which value each event of the log has, counted from 1 (0: none); null where that is not kept. */
    codes: Uint16Array | null;
  };
  // Round NK: the values are looked up once, and what they are grouped into is then counted from their numbers.
  const coded = activity === undefined && !keys ? eventsOf(traces) : 0;
  let room = MOST_CODED;
  const caseColumns = new Map<string, Column>(), eventColumns = new Map<string, Column>();
  const newColumn = (level: "case" | "event", key: string): Column => ({ level, key, values: new Map(), cases: 0, events: 0, varies: false, caseIndex: -1, caseFirst: "", changing: 0, changed: -1, lastValue: "", lastTally: null, echo: level === "event", byStep: level === "event" ? new Map() : null, rises: level === "event", falls: level === "event", lastNumber: NaN, apart: null, codes: level === "event" && coded > 0 && (room -= coded) >= 0 ? new Uint16Array(coded) : null, lookAt: level === "event" && only === undefined && activity === undefined && !lists ? Math.max(FEWEST_APART, Math.floor(traces.length / 2) + 1) : Infinity });
  const count = (target: Column, value: string, index: number, events: number) => {
    let tally = target.lastTally !== null && target.lastValue === value ? target.lastTally : target.values.get(value);
    if (!tally) target.values.set(value, tally = { cases: 0, events: 0, lastCase: -1, code: target.values.size + 1 });
    target.lastValue = value; target.lastTally = tally;
    tally.events += events;
    if (tally.lastCase !== index) { tally.lastCase = index; tally.cases += 1; }
  };
  /**
   * Round NJ: a column with more values than half the cases is not broken down, unless it holds dates, lists or amounts:
   * an export's document numbers and remarks, different on every row, held the most of a wide log's counting (900,000
   * events of 18 columns were counted in 6.3 s, now in 3.8). Once it has that many, and they are none of those, they are no longer kept.
   */
  const lookApart = (target: Column) => {
    target.lookAt = Infinity;
    const values = [...target.values], whole = values.every(([value]) => WHOLE_NUMBER.test(value.trim()));
    if (whole ? amountKind(target.key) || values.length < EVERY_ROW * target.events : values.every(([value]) => NUMBER.test(value.trim()))) return;
    if (mostRead(values, readsAsDate, 0.5) || listSeparator(values.map(([value, tally]) => [value, tally.cases])) !== null) return;
    // Round NL: the server has counted a whole log's columns: a million document numbers were told apart once more.
    const texts = new DifferentTexts(), told = toldCount(traces, target.key);
    if (!told) for (const [value] of values) texts.add(value);
    target.apart = { texts, told, whole };
    target.values = new Map(); target.lastTally = null; target.codes = null;
  };
  /** Its next value; numbers of documents that turn out to be amounts are counted again. */
  const addApart = (target: Column, value: string) => {
    const { apart } = target;
    if (apart!.told && !apart!.whole || value === target.lastValue) return;
    target.lastValue = value;
    if (!apart!.told) apart!.texts.add(value);
    if (apart!.whole && !WHOLE_NUMBER.test(value.trim())) { if (NUMBER.test(value.trim())) { target.apart = null; again.add(target); } else apart!.whole = false; }
  };
  const again = new Set<Column>();
  // Round NI: a log's events have the same columns in the same places: each is looked for by its place first.
  const placed: Column[] = [];
  // Round LM-C168: who has each case, as a column of its own while no case has a second one.
  const owner = !keys && (only === undefined || only === OWNER_KEY) && oneOwnerEach(traces) ? newColumn("event", OWNER_KEY) : null;
  /** An event's value in a column. */
  const note = (target: Column, value: string, event: TraceEvent, index: number) => {
    target.events += 1;
    if (target.echo && !echoesTime(value, event.timestamp)) target.echo = false;
    if (target.byStep) {
      const own = target.byStep.get(event.activity);
      if (own === undefined) target.byStep.set(event.activity, value); else if (own !== value) target.byStep = null;
    }
    if (target.rises || target.falls) {
      const number = NUMBER.test(value) ? Number(value) : NaN;
      if (Number.isNaN(number) || (target.caseIndex === index && !(number > target.lastNumber))) target.rises = false;
      if (Number.isNaN(number) || target.caseIndex === index && number !== target.lastNumber - 1) target.falls = false;
      target.lastNumber = number;
    }
    if (target.caseIndex !== index) { target.caseIndex = index; target.caseFirst = value; target.cases += 1; }
    else if (target.caseFirst !== value) { target.varies = true; if (target.changed !== index) { target.changed = index; target.changing += 1; } }
    if (target.apart) { addApart(target, value); return; }
    count(target, value, index, 1);
    if (target.codes) { const { code } = target.lastTally!; if (code > MOST_CODES) target.codes = null; else target.codes[at] = code; }
    if (target.values.size >= target.lookAt && target.varies) lookApart(target);
  };
  // Round OR: of a big log's events only these columns are made.
  const alone = keys && leanLog(traces) ? [...keys] : null;
  let at = -1;
  yield* inChunks(traces.length, (from, to) => {
    for (let index = from; index < to; index++) {
    const trace = traces[index];
    let size = trace.events.length;
    const caseAttributes = keys ? undefined : trace.attributes;
    // Round LM-C21: on one step, a case attribute counts the cases with that step (and its events).
    if (activity !== undefined && caseAttributes) {
      size = 0;
      for (const event of trace.events) if (event.activity === activity) size += 1;
    }
    if ((activity === undefined || size > 0) && caseAttributes) for (const key in caseAttributes) {
      const value = caseAttributes[key];
      if (value === null || value === undefined || value === "" || key === "concept:name" || (only !== undefined && key !== only)) continue;
      let target = caseColumns.get(key);
      if (!target) caseColumns.set(key, target = newColumn("case", key));
      target.cases += 1; target.events += size;
      count(target, value, index, size);
    }
    for (const event of trace.events) {
      at++;
      if (activity !== undefined && event.activity !== activity) continue;
      if (owner && event.resource) {
        owner.events += 1;
        if (owner.caseIndex !== index) { owner.caseIndex = index; owner.cases += 1; }
        count(owner, event.resource, index, 1);
        if (owner.codes) { const { code } = owner.lastTally!; if (code > MOST_CODES) owner.codes = null; else owner.codes[at] = code; }
      }
      if (alone) {
        for (let place = 0; place < alone.length; place++) {
          const key = alone[place], value = key === startKey ? null : cellAt(event, key);
          if (!value) continue;
          let target = placed[place];
          if (!target) eventColumns.set(key, placed[place] = target = newColumn("event", key));
          note(target, value, event, index);
        }
        continue;
      }
      const attributes = event.attributes;
      if (!attributes) continue;
      let place = -1;
      for (const key in attributes) {
        const value = attributes[key];
        place++;
        // Round NI: when each step began is not shown by value, and hardly two are alike.
        if (value === null || value === undefined || value === "" || (keys ? !keys.has(key) : only !== undefined && key !== only) || key === startKey) continue;
        let target = placed[place];
        if (target === undefined || target.key !== key) {
          target = eventColumns.get(key)!;
          if (!target) eventColumns.set(key, target = newColumn("event", key));
          placed[place] = target;
        }
        note(target, value, event, index);
      }
    }
  } });
  if (owner && !eventColumns.has(OWNER_KEY) && (activity !== undefined || owner.codes && isOwnColumn(owner, [...caseColumns.values(), ...eventColumns.values()]))) { owner.echo = false; owner.byStep = null; owner.rises = owner.falls = false; eventColumns.set(OWNER_KEY, owner); }
  const apartOnes = [...eventColumns.values()].filter(({ apart }) => apart), untold = apartOnes.filter(({ apart, events }) => apart!.told && apart!.told.events !== events);
  if (untold.length) {
    for (const { apart } of untold) apart!.told = null;
    yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) for (const { attributes } of traces[index].events) if (attributes) for (const { key, apart } of untold) {
      const value = attributes[key];
      if (value) apart!.texts.add(value);
    } });
  }
  const differentOf = ({ apart, values }: Column) => apart ? apart.told?.distinct_values ?? apart.texts.size : values.size;
  for (const target of apartOnes) if (target.apart!.whole && differentOf(target) < EVERY_ROW * target.events) { target.apart = null; again.add(target); }
  if (again.size) {
    for (const target of again) { target.values = new Map(); target.lastTally = null; target.codes = null; }
    yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) for (const { attributes } of traces[index].events) if (attributes) for (const target of again) {
      const value = attributes[target.key];
      if (value) count(target, value, index, 1);
    } });
  }

  const codes = new Map<string, CodedColumn>();
  for (const { key, codes: own, values } of eventColumns.values()) if (own) codes.set(key, { codes: own, texts: [...values.keys()] });
  if (only === undefined) keepCodes(traces, codes);
  /** Round LM-C180: whether it changes in a few cases only, by the values these begin with. */
  const onlySeldom = ({ changing, cases, values, codes: own }: Column) => {
    if (!own || changing > Math.max(HARDLY_CHANGES * cases, FEW_CHANGE)) return false;
    const begins = new Int32Array(values.size);
    let at = 0;
    for (const { events } of traces) { const until = at + events.length; while (at < until && !own[at]) at++; if (at < until) begins[own[at] - 1]++; at = until; }
    return hardlyChanges(changing, cases, Array.from(values.values(), (tally) => tally.cases), begins);
  };
  let starts: Int32Array | null = null;
  const startsOf = () => { if (!starts) { starts = new Int32Array(traces.length + 1); traces.forEach(({ events }, index) => { starts![index + 1] = starts![index] + events.length; }); } return starts; };
  return [...caseColumns.values(), ...eventColumns.values()].map((column) => {
    const { level, key, values, cases, events, varies, echo, byStep, rises, falls, apart, codes: own } = column, distinct = differentOf(column);
    const ofStep = varies && (byStep !== null && distinct > 1 && events > 2 * byStep.size && byStep.size === distinct || rises || falls), goesOn = varies && !ofStep && own !== null && countsOn(own, startsOf(), [...values.keys()], key);
    return { level, key, values, cases, events, varies: varies && (ofStep || goesOn || apart !== null || !onlySeldom(column)), echo, ofStep, countsOn: goesOn, apart: apart && { distinct, whole: apart.whole }, codes: level === "event" ? codes.get(key) ?? null : null, byCase: null };
  });
}

/** Whether a column holds the step before on (nearly) every event, a value of its own for each, read on some 2,000 cases. */
export function saysStepBefore(traces: readonly Trace[], key: string): boolean {
  if (oldValueColumn(key)) return saysWhatWas(traces, key);
  const every = Math.max(1, Math.floor(traces.length / RESTATE_SAMPLE)), before = new Map<string, Map<number, number>>();
  let read = 0;
  for (let index = 0; index < traces.length; index += every) {
    const { events } = traces[index];
    for (let at = 1; at < events.length; at++) {
      const value = cellAt(events[at], key)?.trim(), step = events[at - 1].activity;
      if (!value) continue;
      let steps = before.get(value);
      if (!steps) before.set(value, steps = new Map());
      steps.set(step, (steps.get(step) ?? 0) + 1);
      read++;
    }
    // A column of people or departments is known for none by its first cases.
    if (read >= 200 && !oneEach(before, read)) return false;
  }
  return read >= RESTATE_CASES && before.size > 1 && oneEach(before, read);
}
/**
 * Round LM-C307: an alert's "Previous Status" is "In Review" after three different steps, and "Since Sep cases with Previous Status “Pending
 * Information” take 3.4 days longer" stood first though all of them only asked for information. Named for what was before, it is enough that
 * each step leaves nearly always the same value to the next.
 */
function saysWhatWas(traces: readonly Trace[], key: string): boolean {
  const every = Math.max(1, Math.floor(traces.length / RESTATE_SAMPLE)), left = new Map<number, Map<string, number>>(), values = new Set<string>();
  let read = 0, same = 0;
  for (let index = 0; index < traces.length; index += every) {
    const { events } = traces[index];
    for (let at = 1; at < events.length; at++) {
      const value = cellAt(events[at], key)?.trim(), step = events[at - 1].activity;
      if (!value) continue;
      const own = left.get(step) ?? new Map<string, number>();
      left.set(step, own); own.set(value, (own.get(value) ?? 0) + 1); values.add(value); read++;
    }
  }
  for (const own of left.values()) same += Math.max(...own.values());
  return read >= RESTATE_CASES && values.size > 1 && same >= RESTATE * read;
}
/**
 * Round LM-C323: whether a column's values are the steps' own codes: "10% of the cases do not go the usual way: 100% of those with Current Loan Delinquency
 * Status “09”" of a log whose step is that status in words ("270 days behind").
 */
export function codesSteps(traces: readonly Trace[], key: string): boolean {
  const every = Math.max(1, Math.floor(traces.length / RESTATE_SAMPLE)), of = new Map<string, Map<number, number>>();
  let read = 0;
  for (let index = 0; index < traces.length; index += every) for (const event of traces[index].events) {
    const value = cellAt(event, key)?.trim();
    if (!value) continue;
    let steps = of.get(value);
    if (!steps) of.set(value, steps = new Map());
    if (steps.size && !steps.has(event.activity)) return false;
    steps.set(event.activity, (steps.get(event.activity) ?? 0) + 1);
    read++;
  }
  return read >= RESTATE_CASES && of.size > 1 && new Set([...of.values()].flatMap((steps) => [...steps.keys()])).size === of.size;
}
/** Whether nearly all events have the value their step before mostly comes with, another for each step. */
function oneEach(before: ReadonlyMap<string, ReadonlyMap<number, number>>, read: number): boolean {
  const taken = new Set<number>();
  let same = 0;
  for (const steps of before.values()) {
    const [step, times] = [...steps].reduce((most, own) => own[1] > most[1] ? own : most);
    if (!taken.has(step)) { taken.add(step); same += times; }
  }
  return same >= RESTATE * read;
}

interface BreakingDown extends BreakdownOptions, Pick<ColumnNumbers, "spans" | "durations"> { traces: readonly Trace[]; starts: Int32Array | null; numbers: EventNumbers | null; }

/** The numbers of a column, each with its cases, from the lowest up. */
function inNumberOrder(tallies: readonly (readonly [text: string, tally: Tally])[]): (readonly [value: number, cases: number])[] {
  const numbers = numbersOf(Float64Array, tallies, ([text]) => Number(text));
  return Array.from(orderOf(numbers), (at) => [numbers[at], tallies[at][1].cases] as const);
}

/** Round OV: what is asked of a column once all of them are counted: `texts`: its values, of one with few. */
interface ColumnFacts { ofStep: boolean; countsOn: boolean; apart: boolean; texts: readonly string[] | null; }
const factsOf = ({ ofStep, countsOn = false, apart, values }: Column): ColumnFacts => ({ ofStep, countsOn, apart: apart !== null, texts: values.size <= CODES_READ ? [...values.keys()] : null });

/** The columns' values put in rows, bands and periods, with how long their cases take. */
function* brokenDownSlices(columns: readonly Column[], given: BreakingDown): Slices<AttributeBreakdown[]> {
  const counted = yield* rowsOfColumns(columns, given), columnOf = new Map(columns.map((column) => [`${column.level}:${column.key}`, column]));
  return yield* besideEachOther(counted, new Map([...columnOf].map(([id, column]) => [id, factsOf(column)])), given.traces, (entry) => columnValue(columnOf.get(`${entry.level}:${entry.key}`)!, given), (index) => given.spans[index]);
}
/** A column's value of each case, as it was counted. */
const columnValue = (entry: Column, { traces, starts }: Pick<BreakingDown, "traces" | "starts">): (index: number) => string | null | undefined =>
  entry.byCase ? (index) => entry.byCase![index] : entry.codes && starts ? (index) => codedValue({ ...entry.codes!, starts }, index) : (index) => valueInCase(traces[index], entry);

/** Each column by itself, in the order given. */
function* rowsOfColumns(columns: readonly Column[], { traces, durations, starts, numbers, activity, measure = calendar, lists, amounts = null }: BreakingDown): Slices<AttributeBreakdown[]> {
  // Round LM-C32: the durations of every column's values counted in one more pass over the events, not one a
  // column (a 42-column export's 200,000 events: 2.4 s -> see the handoff, the Event log no longer stalls).
  const groups = new GroupPass(traces, starts, durations, activity, measure, amounts);
  const built: Array<() => AttributeBreakdown> = [];
  for (const entry of columns) {
    yield;
    // Round LM-C36: the date and time-of-day columns a timestamp was joined from say nothing the time does not.
    if (entry.echo && entry.events > 0) continue;
    const key = entry.key;
    if (entry.apart) {
      const { distinct, whole } = entry.apart;
      built.push(() => ({ key, level: entry.level, perCase: !entry.varies, dates: false, cases: entry.cases, events: entry.events, distinct, numeric: whole, values: [], more: null }));
      continue;
    }
    if (entry.amounts) {
      const { held, decimals } = entry.amounts, unset = zeroIsUnset(key, held);
      const bands = numberBands(held, unset ? [plainText(0, decimals)] : null, (size, bandOf) => groups.addAmounts(entry, size, bandOf));
      built.push(() => ({ key, level: entry.level, perCase: false, dates: false, cases: entry.cases, events: entry.events, distinct: held.length, numeric: true, values: bands(), more: null, ...(unset ? { unset: true as const } : {}) }));
      continue;
    }
    const defer = (size: number, groupOf: (text: string) => GroupOf) => groups.add(entry, size, groupOf);
    const tallies = [...entry.values];
    // Dates (a deadline, a planned end) differ in most cases: broken down by month instead (round LM-C16).
    const dates = tallies.length > 12 && mostRead(tallies, readsAsDate, 0.9);
    const numeric = !dates && tallies.length > 0 && tallies.every(([value]) => NUMBER.test(value.trim()));
    const many = tallies.length > Math.max(50, entry.cases / 2) || (!numeric && entry.level === "event" && entry.varies && tallies.length > 12 && tallies.length >= EVERY_ROW * entry.events);
    // Whole numbers different in (nearly) every case are numbers of orders or tickets, not amounts.
    const perCase = entry.level === "case" || !entry.varies;
    // Round LM-C69: nor are those different in (nearly) every event amounts of a step (a row's id), nor texts different in each a value to split by.
    const everyRow = !perCase && tallies.length > 12 && tallies.length >= EVERY_ROW * entry.events;
    // Round LM-C128: whole numbers of euros are as different from case to case as ids are; their name tells them.
    const mayName = numeric && !amountKind(entry.key) && tallies.every(([value]) => WHOLE_NUMBER.test(value.trim()));
    // Round OP: nor are the numbers of customers who come back.
    const idLike = mayName && ((perCase ? tallies.length >= 0.9 * entry.cases && !readsAsMeasure(entry.key, tallies.map(([value]) => Number(value))) : everyRow) || writtenAsCodes(entry.key, tallies.map(([value]) => value.trim())) || numbersOfThings(entry.key, tallies.map(([value]) => Number(value))));
    let build: () => { values: AttributeValueRow[]; more: AttributeBreakdown["more"]; period?: DatePeriod } = () => ({ values: [], more: null });
    let limits: readonly StepLimit[] = [], jump: number | null = null, after: number | null = null, until: number | undefined;
    // Round LM-C61: a list in each cell ("backend, urgent", "vip; phone") is read item by item.
    const list = lists ? lists.get(`${entry.level}:${key}`) ?? null : numeric || dates ? null : listSeparator(tallies.map(([value, tally]) => [value, tally.cases]));
    const ranged = tallies.length > 12 || numeric && !idLike && perCase && thinsOut(key, tallies.map(([value, tally]) => [Number(value), tally.cases]));
    const unset = numeric && !idLike && ranged && zeroIsUnset(key, tallies.map(([value, tally]) => [Number(value), tally.cases]));
    // On one step only, or for a filter's own column, the ranges stay those of all.
    if (list === null && numeric && !idLike && perCase && activity === undefined && (ranged || severalAmounts(key, tallies.map(([value]) => Number(value))) || countsUp(key, tallies.map(([value]) => Number(value))))) {
      const few = !ranged && !severalAmounts(key, tallies.map(([value]) => Number(value)));
      const textOf = columnValue(entry, { traces, starts }), given = unset ? (index: number) => { const text = textOf(index); return text && Number(text) === 0 ? null : text; } : textOf;
      ({ limits, jump, after, until } = yield* (numbers || unset ? numberLimitSlices(numbers ?? (yield* eventNumberSlices(traces)), given, few) : stepLimitSlices(traces!, entry, few)));
    }
    if (list !== null) build = listItems(tallies.map(([value, tally]) => [value, tally.cases]), list, defer);
    else if (numeric && !idLike && (ranged || limits.length > 0 || jump !== null)) {
      const zeros = unset ? tallies.filter(([text]) => Number(text) === 0).map(([text]) => text) : null;
      const bands = numberBands(inNumberOrder(tallies), zeros, (size, bandOf) => defer(size, (text) => NUMBER.test(text.trim()) ? bandOf(Number(text)) : null), [...new Set([...(jump === null ? [] : [jump]), ...(after === null ? [] : [after]), ...(until === undefined ? [] : [until]), ...limits.flatMap(({ from, was = from, first }) => [from, was, first?.was ?? from])])].sort((a, b) => a - b));
      build = () => ({ values: bands(), more: null });
    } else if (dates) build = datePeriods(tallies.map(([value]) => value), defer);
    else if (!many) {
      tallies.sort((a, b) => b[1].cases - a[1].cases || b[1].events - a[1].events || (a[0] < b[0] ? -1 : 1));
      const listed = tallies.slice(0, listedOf(tallies.length));
      // Durations of the values listed only, in the one more pass over the events.
      const slot = new Map(listed.map(([value], index) => [value, index]));
      const grouped = defer(listed.length, (text) => slot.get(text) ?? null);
      const more = tallies.length > listed.length ? { values: tallies.length - listed.length, cases: tallies.slice(listed.length).reduce((sum, [, tally]) => sum + tally.cases, 0) } : null;
      build = () => { const { tallies: counted, sorted } = grouped(); return { values: withDurations(listed.map(([value], index) => ({ label: value, value, ...counted[index] })), sorted), more }; };
    }
    // Round LM-C45: text values written in more than one way, among all of them (not numbers, dates or ids).
    const lookalikes = numeric || dates || many || list !== null ? [] : lookalikeSteps(tallies.map(([value, tally]) => ({ name: value, count: tally.cases })))
      .flatMap((group) => group.names.map((name) => ({ name, count: entry.values.get(name)!.cases })));
    built.push(() => {
      const { values, more, period: datePeriod } = build();
      return { key, level: entry.level, perCase, dates, ...(datePeriod ? { datePeriod } : {}), cases: entry.cases, events: entry.events, distinct: tallies.length, numeric, values, more, ...(lookalikes.length ? { lookalikes } : {}), ...(limits.length ? { limits } : {}), ...(jump === null ? {} : { jump }), ...(after === null ? {} : { jumpAfter: after }), ...(until === undefined ? {} : { jumpUntil: until }), ...(unset ? { unset: true as const } : {}),
        ...(list !== null && values.length ? { list: { separator: list, items: values.length + (more?.values ?? 0) } } : {}) };
    });
  }
  yield* groups.run();
  const result: AttributeBreakdown[] = [];
  for (const make of built) { yield; result.push(make()); }
  return result;
}

/** Different values up to which a column may be a status. */
const STATUSES = 20;
/** What the columns say beside each other: those that say again the step, the case, its path or how long it took, or what another one says; and the order they are shown in. */
/** Round LM-C305: how many cases began last, and how far the share of any value (`values`: its cases) among them lies from that among the others. */
function newestBeside(values: readonly (readonly number[])[], traces: readonly Trace[]): { count: number; furthest: number } {
  const began = values.map((cases) => numbersOf(Float64Array, cases, (index) => eventTimes(traces[index])[0])), all = inOrder(numbersOf(Float64Array, began.flatMap((own) => [...own]).filter((time) => !Number.isNaN(time)), (time) => time)), count = newestOf(all.length);
  if (2 * count > all.length) return { count: 0, furthest: 1 };
  const from = all[all.length - count], news = began.map((own) => own.reduce((sum, time) => sum + Number(time >= from), 0)), size = news.reduce((sum, own) => sum + own, 0), others = began.reduce((sum, own) => sum + own.length, 0) - size;
  return { count: size, furthest: Math.max(...began.map((own, at) => Math.abs(news[at] / size - (own.length - news[at]) / others))) };
}
/** Round LM-C305: the most any step is done more, or less, often by the cases of a value than by the others. */
function widestStep(values: readonly (readonly number[])[], traces: readonly Trace[]): number {
  const counts = values.map((): number[] => []), all: number[] = [], seen: number[] = [], total = values.reduce((sum, cases) => sum + cases.length, 0);
  values.forEach((cases, value) => { for (const index of cases) { const own = stepsIn(traces[index]); for (let at = 0; at < own.length; at++) { const step = own[at]; if (seen[step] !== index) { seen[step] = index; counts[value][step] = (counts[value][step] ?? 0) + 1; all[step] = (all[step] ?? 0) + 1; } } } });
  let widest = 0;
  values.forEach(({ length }, value) => { if (length >= DURATION_CASES && total > length) all.forEach((held, step) => { const own = counts[value][step] ?? 0; widest = Math.max(widest, Math.abs(own / length - (held - own) / (total - length))); }); });
  return widest;
}

function* besideEachOther(result: AttributeBreakdown[], facts: ReadonlyMap<string, ColumnFacts>, traces: readonly Trace[], valueOf: (entry: AttributeBreakdown) => (index: number) => string | null | undefined, spanOf: (index: number) => number): Slices<AttributeBreakdown[]> {
  const size = traces.length, factOf = ({ level, key }: AttributeBreakdown) => facts.get(`${level}:${key}`)!;
  // Round SK: between one column and the next the page may answer: five cases of 170,000 events each are one piece of work for each of them, 15 seconds in all.
  // Round LM-C69: a step's code and a row's number say again which step it is: every case that goes through has them.
  for (const entry of result) if (entry.level === "event" && (factOf(entry).ofStep || entry.key === SEEN_UNTIL)) entry.restates = "step";
  // Round LM-C175: nor does the step before, as a change's "Status From" has it: that cases with "Waiting for material" there on "In progress"
  // take longer is that they went through it.
  for (const entry of result) { yield; if (!entry.restates && entry.level === "event" && !entry.perCase && !entry.numeric && !entry.dates && !entry.list && entry.values.length > 1 && saysStepBefore(traces, entry.key)) entry.restates = "step"; }
  for (const entry of result) { yield; if (!entry.restates && entry.level === "event" && !entry.numeric && !entry.dates && !entry.list && saysStepLength(traces, entry.key)) entry.restates = "duration"; }
  for (const entry of result) { yield; if (!entry.restates && entry.level === "event" && !entry.dates && !entry.list && namesCases(traces, entry.key)) entry.restates = "case"; }
  // Round LM-C221: nor is the number an item has on its order: "15% of the cases with Position “00010” …" is told of every order's first item.
  if (result.some((entry) => entry.level === "event" && !entry.perCase && !entry.restates && !entry.dates)) {
    const parts = yield* casePartSlices(traces), counted = parts && countsParts(parts) ? result.find(({ level, key }) => level === "event" && key === parts.column) : undefined;
    if (counted && !counted.restates) counted.restates = "case";
  }
  for (const entry of result) { yield; if (!entry.restates && !entry.dates && !entry.list && namesVariants(traces, entry.level, entry.key)) entry.restates = "path"; }
  // Round OX: nor does what only counts how far a case got, as a prescription's fill or a trial's visits.
  for (const entry of result) if (!entry.restates && entry.level === "event" && factOf(entry).countsOn && !saysWay(entry.key)) entry.restates = "step";
  // Round LM-C227: of "GroupID" 103 and "GroupName" Desktop the one with words is told.
  const textsOf = (entry: AttributeBreakdown) => factOf(entry).texts ?? [];
  for (const entry of result) {
    if (entry.restates || entry.dates || entry.list || entry.distinct < 2 || entry.distinct > CODES_READ || factOf(entry).apart || SPAN_NAMED.test(entry.key) || !holdsCodes(entry.key, textsOf(entry))) continue;
    yield;
    const words = result.find((other) => other !== entry && other.level === entry.level && !other.numeric && !other.dates && !other.list && !other.restates && other.values.length > 0
      && other.distinct === entry.distinct && other.cases === entry.cases && other.events === entry.events && holdsWords(textsOf(other)) && sayTheSame(traces, entry.level, entry.key, other.key));
    if (words) { entry.restates = "code"; entry.sameAs = words.key; }
    else if (entry.level === "event" && numbersPeople(traces, entry.key)) entry.restates = "code";
  }
  for (const entry of result) if (!entry.restates && !entry.dates && !entry.list && !entry.numeric && (entry.level === "case" || entry.perCase) && entry.distinct > 1 && entry.distinct <= STATUSES && namedOutcome(entry.key)) {
    const casesOf = new Map<string, number[]>(), value = valueOf(entry);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) { const own = value(index); if (!own) continue; const cases = casesOf.get(own); if (cases) cases.push(index); else casesOf.set(own, [index]); } });
    if (yield* tellsHowFarSlices([...casesOf.values()], (index) => stepsIn(traces[index]))) entry.howFar = true;
    // Round LM-C305: the state a claim is from and what a library's user is are named like how a case stands, and are kinds of cases.
    if (holdsKinds(entry, { howFar: entry.howFar === true, newest: () => newestBeside([...casesOf.values()], traces), widestStep: () => widestStep([...casesOf.values()], traces) })) { entry.kinds = true; delete entry.howFar; }
  }
  // A filter's few cases may not tell; what the column holds is known of the whole log then.
  for (const entry of result) { noteKinds(entry, entry.kinds === true); if (namesKinds(entry.key)) { entry.kinds = true; delete entry.howFar; } }
  // Round LM-C301: nor a yes or no to what a step says already ("Is Closed Won"), nor the stage a case has come to.
  for (const entry of result) if (!entry.restates && !entry.dates && !entry.list && countsSteps(traces, entry.level, entry.key)) entry.restates = "path";
  for (const entry of result) if (!entry.restates && !entry.dates && !entry.list && (entry.level === "case" || entry.perCase) && (yield* repeatsStepsSlices(traces, entry.key, entry.distinct, valueOf(entry)))) entry.restates = "path";
  // Round LM-C92: a step's time on hold is part of how long its case took.
  // Round LM-C239: and the waits between its steps are all of it; how often a step was done so far says which way it went.
  for (const entry of result) if (!entry.restates && (entry.level === "case" ? holdsTime(entry.key) : timeBetweenSteps(entry.key))) entry.restates = "duration";
  for (const entry of result) if (!entry.restates && entry.level === "event" && saysWay(entry.key)) entry.restates = "path";
  // Round LM-C327: nor that the first of a case's blocks lies in the processor until all of them are out.
  for (const entry of result) { yield; if (!entry.restates && entry.level === "event" && !entry.perCase && !entry.dates && !entry.list && entry.values.length > 1 && numbersPieces(traces, entry.key)) entry.restates = "piece"; }
  for (const entry of result) if (!entry.restates && entry.numeric && (entry.key === HOLD_COLUMN || entry.values.length > 0 && (entry.level === "case" || entry.perCase)
    && restatesSpan(size, valueOf(entry), spanOf, 1000, false, isPrice(entry)))) entry.restates = "duration";
  yield* saysTimeApartSlices(result.filter((entry) => !entry.restates && entry.numeric && entry.values.length > 0 && (entry.level === "case" || entry.perCase) && (MEASURED_TIME.test(entry.key.replace(/_/g, " ")) || TOOK.test(spacedKey(entry.key)))), traces, valueOf);
  yield* saysResultSlices(result, traces);
  // Columns worth breaking down first: a value per case (a region, a channel), then
  // numbers in bands, then values that change within cases, then those with too many values.
  // Round LM-C91: one value for every case tells no case from another ("payment_sequential": 1).
  // Round LM-C258: nor does a column hardly any case has a value in come first: 69 of 13,087 loan applications have a "step outcome".
  const rank = (entry: AttributeBreakdown) => entry.values.length === 0 ? 4 : entry.restates || sameInEveryCase(entry, size) ? 3 : entry.cases < HARDLY_ANY * size ? 2.7 : entry.values[0].band || entry.datePeriod ? 1 : REMARKS.test(plainWords(entry.key).trim()) ? 2.5 : entry.perCase ? 0 : 2;
  return result.sort((a, b) => rank(a) - rank(b) || b.cases - a.cases || a.distinct - b.distinct || (a.key < b.key ? -1 : 1));
}

/** What there is of something by then, or left of it: it says how far a case has come. */
const SO_FAR = /^(?:cum|cumulative|cumulated|running|kumuliert\p{L}*|leaves|remaining|filled) (?:qty|quantity|volume|total|sum|amount|menge|shares)$/iu;
/** Rows read of a number and a result beside it, those with a bad result and with another one there must be, the different numbers, and the part of the bad ones that may lie among the others. */
const RESULT_ROWS = 20_000, BAD_ROWS = 10, OTHER_ROWS = 20, RESULT_NUMBERS = 10, AMONG_THEM = 0.01;
/**
 * Round LM-C320: a number whose limits give the result beside it. A laboratory writes down 94.1 and "OOS", for out of specification, and "100% of the cases with
 * Value under 95 at “Run analysis” go on to “Open investigation”", "After “Run analysis” with Value under 95, “Open investigation” comes next in 100% of the
 * times" and "Cases with Value under 97 take longer" said three times what that word says, before the instrument it is measured with was named. The bad
 * ones lie below or above all others, on one side or on both.
 */
function* saysResultSlices(entries: readonly AttributeBreakdown[], traces: readonly Trace[]): Slices<void> {
  const ofRows = (entry: AttributeBreakdown) => entry.level === "event" && !entry.restates && !entry.dates && !entry.list, numbers = entries.filter((entry) => ofRows(entry) && entry.numeric && entry.distinct >= RESULT_NUMBERS);
  const results = numbers.length ? entries.filter((entry) => ofRows(entry) && !entry.numeric && entry.values.some(({ value }) => WENT_WRONG.test(value)) && entry.values.some(({ value }) => !WENT_WRONG.test(value) && !saysNothing(value)) && verdicts(entry.values) || ofRows(entry) && !entry.numeric && entry.distinct === 2 && namedOutcome(entry.key)) : [];
  // Round LM-C326: nor is it a reason that an order filled for the most part ("CumQty of 5,000 or more") is filled next.
  for (const entry of entries) if (ofRows(entry) && entry.numeric && SO_FAR.test(spacedKey(entry.key))) entry.restates = "result";
  if (!results.length) return;
  const every = Math.max(1, Math.ceil(traces.reduce((sum, { events }) => sum + events.length, 0) / RESULT_ROWS));
  for (const number of numbers) for (const { key } of results) {
    yield;
    const of = new Map<string, number[]>();
    for (let index = 0; index < traces.length; index += every) for (const event of traces[index].events) {
      const text = cellAt(event, number.key), said = text && cellAt(event, key), value = text ? Number(text) : NaN;
      if (!said || saysNothing(said) || Number.isNaN(value)) continue;
      const own = of.get(said);
      if (own) own.push(value); else of.set(said, [value]);
    }
    const apart = [...of].some(([said, own]) => {
      if (own.length < BAD_ROWS || of.size > 2 && !WENT_WRONG.test(said)) return false;
      const others = [...of].flatMap(([other, values]) => other === said || of.size > 2 && WENT_WRONG.test(other) ? [] : values);
      if (others.length < OTHER_ROWS) return false;
      const sorted = ascending(others), low = sorted[Math.floor(AMONG_THEM * sorted.length)], high = sorted[Math.ceil((1 - AMONG_THEM) * sorted.length) - 1];
      return own.reduce((sum, value) => sum + Number(value >= low && value <= high), 0) <= AMONG_THEM * own.length;
    });
    if (apart) { number.restates = "result"; break; }
  }
}

/** A time that was measured. Days are often known before ("Lead days" of a move: those booked at short notice are put off more often), so they stay a reason. */
const MEASURED_TIME = /(?:^|[^\p{L}])(?:minutes?|mins?|seconds?|secs?|hours|hrs|sekunden|minuten|stunden|secondes|heures|segundos|minutos|horas)(?:$|[^\p{L}])/iu;
/**
 * Round LM-C320: "QueueDuration", "hold time", "Gesprächsdauer": how long something took, whatever unit it is in, unless it says for how long something was
 * planned or agreed. Without a unit in its name it was no such number: "11% of the cases with Queue “Returns” and QueueDuration of 200 or more go through
 * “Connected to agent”" was the first line of a call centre's log, and is only that who waits longest hangs up.
 */
const TOOK = /^(?!.*(?:^| )(?:planned|expected|estimated|scheduled|agreed|booked|contract|loan|lease|rental|warranty|target|max|maximum|geplant\p{L}*|vertrags\p{L}*)(?: |$)).*(?:(?:^| )(?:duration|elapsed|(?:queue|queued|wait|waiting|hold|holding|talk|handle|handling|ring|response|processing|idle|wrap up|acw) time|duree|duracion|durata|duur)(?: |$)|\p{L}{3,}dauer$)/u;
const spacedKey = (key: string): string => plainWords(key).replace(/[_\s-]+/g, " ").trim();
/** Of a time something took: cases without any, and the part of those with one that come to a step none of the others do, for it to be measured from there on. */
const NONE_TAKEN = 10, ALL_COME = 0.98;
/** Steps whose times are held against a number of each case, and the part of the cases read it must agree with. */
const SPAN_STEPS = 16, SPAN_AGREES = 0.9;
/**
 * Round LM-C306: a city's ambulance calls carry INCIDENT_TRAVEL_TM_SECONDS_QY, the seconds from the assignment to the arrival, and "Cases
 * with INCIDENT TRAVEL TM SECONDS QY under 635 … typically wait 14 minutes" was told as if it were a reason. A number called for a unit of
 * time that is the time from one step of its case to another, with others between them or not, says how long that took.
 */
function* saysTimeApartSlices(entries: readonly AttributeBreakdown[], traces: readonly Trace[], valueOf: (entry: AttributeBreakdown) => (index: number) => string | null | undefined): Slices<void> {
  if (!entries.length) return;
  const stride = Math.max(1, Math.floor(traces.length / RESTATE_SAMPLE)), times = new Map<number, Float64Array>(), read = Math.ceil(traces.length / stride);
  yield* inChunks(read, (from, to) => { for (let place = from; place < to; place++) {
    const trace = traces[place * stride], own = stepsIn(trace), at = eventTimes(trace);
    for (let index = 0; index < own.length; index++) { let of = times.get(own[index]); if (!of) times.set(own[index], of = new Float64Array(read).fill(NaN)); if (Number.isNaN(of[place])) of[place] = at[index]; }
  } });
  const steps = [...times.values()].map((of) => ({ of, held: of.reduce((sum, time) => sum + Number(!Number.isNaN(time)), 0) })).filter(({ held }) => held >= RESTATE_CASES).sort((a, b) => b.held - a.held).slice(0, SPAN_STEPS).map(({ of }) => of);
  for (const entry of entries) {
    yield;
    const own = valueOf(entry), numbers = Float64Array.from({ length: read }, (_, place) => { const text = own(place * stride)?.trim(); return text ? numberOrClock(text) : NaN; });
    // Round LM-C320: nor is a call that was never answered one with a “HoldDuration” of 0 that waited longer for it: the hold is measured once somebody has it.
    if (TOOK.test(spacedKey(entry.key)) && steps.some((of) => {
      let some = 0, come = 0, never = 0, zero = 0;
      for (let place = 0; place < read; place++) { const came = !Number.isNaN(of[place]); if (numbers[place] > 0) { some++; if (came) come++; } else if (numbers[place] === 0) { zero++; if (!came) never++; } }
      return some >= RESTATE_CASES && come >= ALL_COME * some && never >= NONE_TAKEN && zero > never;
    })) { entry.restates = "duration"; continue; }
    entry.restates = steps.some((first) => steps.some((then) => first !== then && [1, 60, 3600].some((unit) => {
      let both = 0, agree = 0;
      for (let place = 0; place < read; place++) {
        const time = (then[place] - first[place]) / (1000 * unit);
        if (Number.isNaN(time) || Number.isNaN(numbers[place])) continue;
        both++;
        if (Math.abs(time - numbers[place]) <= 1) agree++;
        else if (both === RESTATE_CASES && agree < SPAN_AGREES * both) return false;
      }
      return both >= RESTATE_CASES && agree >= SPAN_AGREES * both && restatesSpan(read, (place) => Number.isNaN(numbers[place]) ? null : String(numbers[place]), (place) => then[place] - first[place], 1000, true);
    }))) ? "duration" : entry.restates;
  }
}

/** Round LM-C227: more codes than this are those of cases or things, of which nothing is told one by one. */
const CODES_READ = 200;

/** Round LM-C180: "Minutes to connect", "Days booked", "Age": 35, 45 or 55 minutes are less than 70, and not each a kind of its own. Round LM-C300: "connection_min", "Notice (hrs)" as well. */
const SPAN_NAMED = /(?:^|[^\p{L}])(?:minutes?|mins?|seconds?|secs?|hrs|wks|yrs|sekunden|hours|days|nights|weeks|months|years|age|alter|minuten|stunden|tage|nächte|wochen|monate|jahre|jours|nuits|heures|semaines|mois|âge|días|noches|horas|edad)(?:$|[^\p{L}])/iu;
/**
 * Round LM-C143: whether a few different numbers say how much and not which one: runs of 100, 250, 1,000, 5,000 or 20,000
 * copies. Each was a value by itself, so that every second run of 5,000 or more came back from inspection was told as
 * "Copies “5000”: 29%, 11% of the others". Not the numbers of shops or priorities.
 */
export function severalAmounts(key: string, numbers: readonly number[]): boolean {
  const kind = SPAN_NAMED.test(key) || measureNamed(key) || shareNamed(key) ? 1 : amountKind(key), sorted = [...numbers].sort((a, b) => a - b);
  if (sorted.length < 4 || kind === null) return false;
  return kind > 0 || sorted[0] > 0 && sorted[sorted.length - 1] >= 10 * sorted[0] && sorted.some((value, at) => at > 1 && value - sorted[at - 1] !== sorted[1] - sorted[0]) && sorted.every((value) => String(value).replace(/0+$/, "").length <= 2);
}

/** Different numbers a count needs to be told by its ranges, and the part of the cases that may have one of the upper half of them. */
const RANGED = 7, UPPER = 0.25;
/**
 * Round LM-C205: whether a column counts something most cases have few of: of 1 to 12 rooms a claim has mostly one or two, and
 * what takes longer with more of them was told as "Rooms affected “9”: typically 3 days (21 cases)". Machines and shops 1 to
 * 12 have about as many cases each, and are values.
 */
function thinsOut(key: string, tallies: readonly (readonly [number, number])[]): boolean {
  if (tallies.length < RANGED || !countsWork(key) || !countsUp(key, tallies.map(([value]) => value))) return false;
  const middle = (Math.min(...tallies.map(([value]) => value)) + Math.max(...tallies.map(([value]) => value))) / 2;
  return tallies.reduce((sum, [value, cases]) => sum + (value > middle ? cases : 0), 0) <= UPPER * tallies.reduce((sum, [, cases]) => sum + cases, 0);
}

/** Numbers a column needs for them to count something, and names of what only numbers something. */
const COUNTS = 5, NUMBERED = /(?:^|[^\p{L}])(?:quarter|quartal|trimestre|trimester|weekday|wochentag|weekdag|hour|stunde|heure|hora|uur|mes|mois|maand|jaar|année|año|shift|schicht|machine|maschine|floor|etage|table|tisch|gate|counter|lane|grade|zone|area|sector|phase|stage|round|run|cluster|channel)(?:$|[^\p{L}])/iu;
/** Round LM-C184: 3, 6, 9 or 12 instalments: four numbers that go up by the lowest of them count something as well. Not 10, 20, 30, 40, as plants and steps are numbered. */
const inSteps = (numbers: readonly number[]): boolean => { const least = Math.min(...numbers); return numbers.length === COUNTS - 1 && least > 1 && least % 10 !== 0 && numbers.every((value) => value % least === 0); };
/**
 * Round LM-C182: whether a few whole numbers may count something though nothing in the name says so: "systems_affected" of 1
 * to 12 was twelve values, of which none by itself was rolled back so much more often that it was told. The cases say
 * whether they do (step-limits.ts).
 */
export const countsUp = (key: string, numbers: readonly number[]): boolean =>
  (numbers.length >= COUNTS || inSteps(numbers)) && amountKind(key) === 0 && !NUMBERED.test(plainWords(key)) && numbers.every((value) => Number.isInteger(value) && value >= 0) && Math.max(...numbers) < 10 * numbers.length;

/** A case's value in a column that keeps one through the case: its attribute, or the first event's that has it. */
function valueInCase(trace: Trace, { level, key }: Pick<AttributeBreakdown, "level" | "key">): string | null | undefined {
  if (level === "case") return trace.attributes?.[key];
  for (const event of trace.events) { const value = cellOf(event, key); if (value) return value; }
  return null;
}

/** The same by the numbers of its values. */
function codedValue({ starts, codes, texts }: NonNullable<ReturnType<typeof codedColumn>>, index: number): string | null {
  for (let at = starts[index]; at < starts[index + 1]; at++) if (codes[at]) return texts[codes[at] - 1];
  return null;
}

const valuesRead = new WeakMap<readonly Trace[], Map<string, (string | null | undefined)[]>>();
/** Round NF: `valueInCase` by the case's place among `traces`, looked for once: the findings of a log ask for the same columns a dozen times. */
export function caseValues(traces: readonly Trace[], entry: Pick<AttributeBreakdown, "level" | "key">): (index: number) => string | null | undefined {
  let columns = valuesRead.get(traces);
  if (!columns) valuesRead.set(traces, columns = new Map());
  const id = `${entry.level}:${entry.key}`;
  let values = columns.get(id);
  if (!values) columns.set(id, values = new Array<string | null | undefined>(traces.length));
  const read = values, coded = entry.level === "event" ? codedColumn(traces, entry.key) : null;
  // Undefined: not looked for yet.
  if (coded) return (index) => { const known = read[index]; return known !== undefined ? known : read[index] = codedValue(coded, index); };
  return (index) => { const known = read[index]; return known !== undefined ? known : read[index] = valueInCase(traces[index], entry) ?? null; };
}

/** Round LM-C83: an attribute's name after "with": "a region", "an owner", "assignees". */
export function withArticle(key: string): string {
  return /[^su]s$/i.test(key.trim()) && !/(is|status)$/i.test(key.trim()) ? key : `${/^(?:[aeio]|u(?!ni|s[aeu]|ti))/i.test(key.trim()) ? "an" : "a"} ${key}`;
}

/** Round LM-C61: what a list in a cell is written with, most likely first (Jira's columns of one name joined with ", "). */
const LIST_SEPARATORS = [", ", "; ", " | ", ";", "|", " / "];

/** Round LM-C83: a list as JSON and Parquet columns open ("[backend, urgent]") without its brackets. */
const unbracketed = (value: string): string => { const text = value.trim(); return text.startsWith("[") && text.endsWith("]") ? text.slice(1, -1).trim() : text; };

/** Round LM-C61: the items of a list, as written, each once. */
export function listParts(value: string, separator: string): string[] {
  const parts = unbracketed(value).split(separator).map((part) => part.trim()).filter(Boolean);
  return parts.length > 1 ? [...new Set(parts)] : parts;
}

/** Whether at least this part of the values reads as `reads` says. Round NG: known as soon as too many do not (120,000 policy numbers were each tried as a date). */
function mostRead(values: ReadonlyArray<readonly [string, unknown]>, reads: (value: string) => boolean, part: number): boolean {
  let left = values.length;
  for (const [value] of values) if (!reads(value) && --left < part * values.length) return false;
  return true;
}

/**
 * Round LM-C61: the separator of a column whose values are lists of a few items ("backend, urgent", "vip; phone"),
 * or null. A list column holds lists in a good part of its cases, and the items of its lists stand alone too
 * (an issue labelled "urgent" alone, another "backend, urgent"): a place ("Berlin, Germany"), a name written
 * "Smith, John" or a sentence with a comma has parts that do not stand alone, and stays as written.
 * Round LM-C83: nor does a label have to stand alone where every issue has several: lists of different lengths whose
 * items come back in many of them are lists, too (a place has as many parts as the next one).
 */
export function listSeparator(values: ReadonlyArray<readonly [string, number]>): string | null {
  if (values.length < 3) return null;
  const total = values.reduce((sum, [, cases]) => sum + cases, 0);
  for (const separator of LIST_SEPARATORS) {
    let listCases = 0, lists = 0, partsSeen = 0, partsAlone = 0, written = 0;
    const lengths = new Set<number>();
    // No value with the separator, or parts that never stand alone in the first lists: no list column, said
    // without reading 100,000 free texts to their end.
    if (!values.some(([value]) => value.includes(separator))) continue;
    const alone = new Set<string>();
    for (const [value] of values) if (!value.includes(separator)) alone.add(unbracketed(value));
    const items = new Set<string>();
    let long = false;
    for (const [value, cases] of values) {
      if (!value.includes(separator)) { const only = unbracketed(value); if (only) items.add(only); continue; }
      const parts = listParts(value, separator);
      if (parts.length < 2) continue;
      lists += 1; listCases += cases; written += parts.length; lengths.add(parts.length);
      for (const part of parts) {
        items.add(part);
        partsSeen += cases;
        if (alone.has(part)) partsAlone += cases;
        if (part.length > 60) long = true;
      }
      if (long || (lists === 500 && partsAlone < 0.5 * partsSeen && items.size > written / 4)) break;
    }
    const comeBack = lists >= 5 && lengths.size >= 3 && items.size <= written / 4;
    if (lists < 2 || listCases < 0.05 * total || long && !comeBack) continue;
    if (comeBack && partsAlone < 0.8 * partsSeen) return separator;
    // Most items of the lists stand alone too, and the items are fewer than the values written.
    if (partsAlone < 0.8 * partsSeen || items.size >= values.length) continue;
    return separator;
  }
  return null;
}

/**
 * Round LM-C61: a list column's cases by item, most cases first: a case with "backend, urgent" counts under
 * "backend" and under "urgent"; beyond the items listed, one line counts the cases with any other item.
 */
function listItems(values: ReadonlyArray<readonly [string, number]>, separator: string, defer: DeferGroups): () => { values: AttributeValueRow[]; more: AttributeBreakdown["more"] } {
  const members = new Map<string, string[]>();
  const weight = new Map<string, number>();
  for (const [value, cases] of values) for (const part of listParts(value, separator)) {
    const list = members.get(part);
    if (list) list.push(value); else members.set(part, [value]);
    weight.set(part, (weight.get(part) ?? 0) + cases);
  }
  const order = [...members.keys()].sort((a, b) => weight.get(b)! - weight.get(a)! || (a < b ? -1 : 1));
  const listed = order.slice(0, LIST_ITEMS);
  const slot = new Map(listed.map((item, index) => [item, index]));
  const others = order.length > listed.length ? listed.length : -1;
  const grouped = defer(listed.length + (others >= 0 ? 1 : 0), (text) => {
    const found = new Set<number>();
    for (const part of listParts(text, separator)) found.add(slot.get(part) ?? others);
    found.delete(-1);
    return found.size === 0 ? null : found.size === 1 ? [...found][0] : [...found];
  });
  return () => {
    const { tallies, sorted } = grouped();
    const rows = withDurations(listed.map((item, index) => ({ label: item, value: item, item: { members: members.get(item)!.sort(), separator }, ...tallies[index] })), sorted.slice(0, listed.length));
    rows.sort((a, b) => b.cases - a.cases || b.events - a.events || (a.value < b.value ? -1 : 1));
    return { values: rows, more: others >= 0 ? { values: order.length - listed.length, cases: tallies[others].cases } : null };
  };
}

/**
 * Five bands of about as many cases each, ending at round numbers near there
 * (number-bands.ts), so keeping a band ("1,000 – 4,999") keeps exactly the
 * cases counted in it.
 * A case with values in two bands (a column that changes within cases)
 * counts in each. `numbers`: the lowest first; `zeros`: how the zeros are written that stand for none given.
 */
function numberBands(numbers: readonly (readonly [value: number, cases: number])[], zeros: readonly string[] | null, defer: (size: number, groupOf: (value: number) => number | null) => () => Grouped, limits: readonly number[] = []): () => AttributeValueRow[] {
  const unset = zeros !== null, values = unset ? numbers.filter(([value]) => value !== 0) : numbers;
  const bands = numberBandsOf(values, limits), whole = values.every(([value]) => Number.isInteger(value));
  const grouped = defer(bands.length + (unset ? 1 : 0), (value) => {
    if (unset && value === 0) return bands.length;
    for (let index = 0; index < bands.length; index++) if (value <= bands[index].max) return index;
    return Number.isNaN(value) ? null : bands.length - 1;
  });
  return () => {
    const groups = grouped();
    return withDurations([...bands.map((band, index) => ({
      label: bandLabel(band, whole, index === 0, index === bands.length - 1),
      value: `${band.min}..${band.max}`, band: unset ? { ...band, unset: true as const } : band, ...groups.tallies[index],
    })), ...(unset ? [{ label: "0", value: zeros[0], ...(zeros.length > 1 ? { values: [...zeros] } : {}), ...groups.tallies[bands.length] }] : [])], groups.sorted);
  };
}

/**
 * Round LM-C19: the durations of each row's cases, sorted (seconds), kept
 * beside the row for the comparison of longer and shorter cases.
 */
const rowDurations = new WeakMap<AttributeValueRow, Float64Array>();

function withDurations(rows: AttributeValueRow[], sorted: readonly Float64Array[]): AttributeValueRow[] {
  rows.forEach((row, index) => rowDurations.set(row, sorted[index]));
  return rows;
}

type Grouped = { tallies: Array<{ cases: number; events: number; median: number | null; mean: number | null; before?: number | null; after?: number | null; amount?: { total: number; cases: number } }>; sorted: Float64Array[] };
/** Asks for a column's values counted by group (`groupOf` names a value's group, or null for none); the answer once the pass has run. */
type DeferGroups = (size: number, groupOf: (text: string) => GroupOf) => () => Grouped;
/** A value's group, or (round LM-C61) its groups: a list ("backend, urgent") counts under each of its items. */
type GroupOf = number | readonly number[] | null;

/**
 * Cases, events and durations per group of a column's values: a case with
 * values in two groups counts in each, once. Round LM-C32: the columns asked
 * for are counted together in one pass over the events (one pass a column
 * read every event's attributes by name again for each column).
 */
class GroupPass {
  private readonly counters: Array<{ key: string; level: "case" | "event"; take: (text: string | null | undefined, events: number, index: number, trace?: Trace, position?: number) => void; takeCoded: (() => Slices<void>) | null; result: Grouped | null; finish: () => Grouped }> = [];
  /** `traces`: null where every column is numbered or a text a case; `starts` where the cases begin among the events, where that is known. */
  constructor(private readonly traces: readonly Trace[], private readonly starts: Int32Array | null, private readonly durations: Float64Array, private readonly activity: number | undefined, private readonly measure: SpanMeasure = calendar, private readonly amounts: ArrayLike<number> | null = null) {}

  /** Round OR: the same of a column of amounts, by its numbers. */
  addAmounts(column: Column, size: number, groupOf: (value: number) => number | null): () => Grouped { return this.add(column, size, () => null, groupOf); }

  add({ key, level, codes: coded, byCase, values, amounts: held }: Column, size: number, groupOf: (text: string) => GroupOf, groupOfAmount?: (value: number) => number | null): () => Grouped {
    const { durations, activity, measure, amounts } = this;
    const tallies = Array.from({ length: size }, () => ({ cases: 0, events: 0, durations: numberList(), lastCase: -1, before: [] as number[], after: [] as number[], amount: 0, worth: 0 }));
    // Round LM-C19: each value's group read once (an amount is written on every event of its case).
    const known = new Map<string, GroupOf>();
    let lastText = "", lastGroup: GroupOf = null;
    const take = (text: string | null | undefined, events: number, index: number, trace?: Trace, position = -1) => {
      if (text === null || text === undefined || text === "") return;
      let group: GroupOf | undefined = text === lastText ? lastGroup : known.get(text);
      if (group === undefined) known.set(text, group = groupOf(text));
      lastText = text; lastGroup = group;
      if (group === null) return;
      if (typeof group === "number") takeOne(group, events, index, trace, position);
      else for (const one of group) takeOne(one, events, index, trace, position);
    };
    const takeOne = (group: number, events: number, index: number, trace: Trace | undefined, position: number) => {
      const tally = tallies[group];
      tally.events += events;
      if (tally.lastCase === index) return;
      tally.lastCase = index; tally.cases += 1;
      const duration = durations[index];
      if (!Number.isNaN(duration)) tally.durations.push(duration);
      if (amounts && !Number.isNaN(amounts[index])) { tally.amount += amounts[index]; tally.worth += 1; }
      // Round LM-C20: on one step's view, the waits around the step's first time in the case with the value.
      if (trace && position >= 0) {
        const starts = logStartSource(this.traces), before = waitAt(trace, starts, position, false, measure), after = waitAt(trace, starts, position, true, measure);
        if (!Number.isNaN(before)) tally.before.push(before);
        if (!Number.isNaN(after)) tally.after.push(after);
      }
    };
    const finish = (): Grouped => {
      // A typed array sorts numbers without a comparator (several times faster).
      const sorted = tallies.map((tally) => inOrder(tally.durations.all()));
      const typical = (values: number[]) => median(ascending(values));
      return {
        tallies: tallies.map((tally, index) => {
          let sum = 0;
          for (const item of sorted[index]) sum += item;
          return {
            cases: tally.cases, events: tally.events, median: median(sorted[index]), mean: sorted[index].length ? sum / sorted[index].length : null,
            ...(activity !== undefined ? { before: typical(tally.before), after: typical(tally.after) } : {}),
            ...(amounts ? { amount: { total: tally.amount, cases: tally.worth } } : {}),
          };
        }),
        sorted,
      };
    };
    // Round NR: where nearly every case has a value of its own, its group is worked out each time: to look for it among the others takes as long.
    // Round OT: or where it has many: one of 140,000 texts takes longer to find than a number its range.
    const own = byCase !== null && (2 * values.size > byCase.length || values.size > KIND_ASKED);
    const takeTexts = byCase && function* (): Slices<void> {
      yield* inChunks(byCase.length, (from, to) => { for (let index = from; index < to; index++) {
        const text = byCase[index], events = starts[index + 1] - starts[index];
        if (text === null) continue;
        if (!own) { take(text, events, index); continue; }
        const group = groupOf(text);
        if (typeof group === "number") takeOne(group, events, index, undefined, -1); else if (group) for (const one of group) takeOne(one, events, index, undefined, -1);
      } });
    };
    const starts = coded || byCase || groupOfAmount ? this.starts ?? caseStarts(this.traces) : new Int32Array();
    const takeAmounts = held && groupOfAmount && function* (): Slices<void> {
      const numbers = held.values;
      yield* inChunks(starts.length - 1, (from, to) => { for (let index = from; index < to; index++) for (let at = starts[index]; at < starts[index + 1]; at++) {
        const group = Number.isNaN(numbers[at]) ? null : groupOfAmount(numbers[at]);
        if (group !== null) takeOne(group, 1, index, undefined, -1);
      } });
    };
    const takeCoded = takeAmounts ?? takeTexts ?? (coded && function* (): Slices<void> {
      const { codes, texts } = coded, groups: GroupOf[] = [null, ...texts.map(groupOf)];
      yield* inChunks(starts.length - 1, (from, to) => { for (let index = from; index < to; index++) for (let at = starts[index]; at < starts[index + 1]; at++) {
        const group = groups[codes[at]];
        if (group === null) continue;
        if (typeof group === "number") takeOne(group, 1, index, undefined, -1); else for (const one of group) takeOne(one, 1, index, undefined, -1);
      } });
    });
    const counter = { key, level, take, takeCoded, result: null as Grouped | null, finish };
    this.counters.push(counter);
    return () => {
      if (!counter.result) throw new Error("The values were asked for before they were counted.");
      return counter.result;
    };
  }

  /** Counts every column asked for, in one pass over the cases and their events. */
  *run(): Slices<void> {
    const { activity } = this;
    const caseCounters = this.counters.filter((counter) => counter.level === "case" && !counter.takeCoded);
    const byKey = new Map<string, Array<(typeof this.counters)[number]>>();
    for (const counter of this.counters) if (counter.level === "event" && !counter.takeCoded) byKey.set(counter.key, [...byKey.get(counter.key) ?? [], counter]);
    const one = byKey.size === 1 ? [...byKey][0] : null;
    for (const { takeCoded } of this.counters) if (takeCoded) yield* takeCoded();
    // Round NI: which column was at each place of an event, and its counters.
    const alone = activity === undefined && leanLog(this.traces) && !byKey.has(OWNER_KEY) ? [...byKey] : null;
    const placedKeys: string[] = [], placed: Array<Array<(typeof this.counters)[number]> | undefined> = [];
    const traces = this.traces;
    if (caseCounters.length || byKey.size) yield* inChunks(traces.length, (from, to) => {
      for (let index = from; index < to; index++) {
      const trace = traces[index];
      if (caseCounters.length) {
        if (activity === undefined) for (const counter of caseCounters) counter.take(trace.attributes?.[counter.key], trace.events.length, index);
        else {
          // Round LM-C21: a case attribute on one step: the cases with the step, the waits around its first time.
          let first = -1, events = 0;
          trace.events.forEach((event, position) => { if (event.activity === activity) { events += 1; if (first < 0) first = position; } });
          if (first >= 0) for (const counter of caseCounters) counter.take(trace.attributes?.[counter.key], events, index, trace, first);
        }
      }
      if (!byKey.size) continue;
      const events = trace.events;
      for (let position = 0; position < events.length; position += 1) {
        const event = events[position];
        if (activity !== undefined && event.activity !== activity) continue;
        // Round OR: of a big log's events only these columns are made.
        if (alone) { for (const [key, counters] of alone) { const value = cellAt(event, key); if (value) for (const counter of counters) counter.take(value, 1, index); } continue; }
        const attributes: Trace["events"][number]["attributes"] = one?.[0] === OWNER_KEY && event.resource ? { [OWNER_KEY]: event.resource } : event.attributes;
        if (!attributes) continue;
        const at = activity === undefined ? -1 : position;
        const of = activity === undefined ? undefined : trace;
        // One column (a breakdown for one key): read by name; several: each of the event's attributes once.
        if (one) { const value = attributes[one[0]]; if (value !== undefined) for (const counter of one[1]) counter.take(value, 1, index, of, at); continue; }
        let place = -1;
        for (const key in attributes) {
          if (placedKeys[++place] !== key) { placedKeys[place] = key; placed[place] = byKey.get(key); }
          const counters = placed[place];
          if (counters) for (const counter of counters) counter.take(attributes[key], 1, index, of, at);
        }
      }
    } });
    for (const counter of this.counters) { yield; counter.result = counter.finish(); }
  }
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/**
 * Round LM-C16: the year and month a date is written in, on its own clock
 * (no offset applied): "2024-03-05T23:30:00-05:00" is March 2024. Dotted dates
 * are day first; slashed ones day first when `dayFirst`.
 */
export function dateMonth(text: string, dayFirst = false): { year: number; month: number } | null {
  const value = compactDay(text.trim());
  let match = /^(\d{4})-(\d{1,2})-\d{1,2}/u.exec(value);
  if (match) {
    const month = Number(match[2]);
    return month >= 1 && month <= 12 ? { year: Number(match[1]), month } : null;
  }
  match = /^(\d{1,2})([./])(\d{1,2})\2(\d{2,4})\b/u.exec(value);
  if (!match) {
    const named = namedMonthDate(value);
    if (named) return { year: named.year, month: named.month };
    const loose = looseTimeText(value, dayFirst);
    return loose === null ? null : { year: Number(loose.slice(0, 4)), month: Number(loose.slice(5, 7)) };
  }
  const first = Number(match[1]), second = Number(match[3]);
  const month = match[2] === "." || dayFirst ? second : first;
  let year = Number(match[4]);
  if (match[4].length === 2) year += year < 70 ? 2000 : 1900;
  return month >= 1 && month <= 12 ? { year, month } : null;
}

/** "March 2024", "Q1 2024" or "2024". */
export function datePeriodLabel(year: number, month: number, period: DatePeriod): string {
  if (period === "year") return String(year);
  if (period === "quarter") return `Q${Math.floor((month - 1) / 3) + 1} ${year}`;
  return `${MONTHS[month - 1]} ${year}`;
}

/** Values Keep sends at most for one period (beyond, the period is only counted). */
export const PERIOD_KEEP_VALUES = 2_000;

/**
 * Round LM-C16: a date column (a deadline, a contract start, a planned end)
 * by month, or by quarter past three years, or by year past ten, in time
 * order: how many cases were due each month, and how long they took.
 */
function datePeriods(texts: readonly string[], defer: DeferGroups): () => { values: AttributeValueRow[]; more: AttributeBreakdown["more"]; period: DatePeriod | undefined } {
  // Slashed dates are day first when any first number is past 12 (31/12/2024).
  const dayFirst = dayFirstDates(texts);
  const months = new Map<string, number>();
  // Round LM-C66: a filler ("9999-12-31", "1900-01-01") is no month: it made every other date one of a few thousand years.
  const fillers = texts.filter((text) => fillerDate(text, dayFirst)), none = new Set(fillers);
  let low = Infinity, high = -Infinity;
  for (const text of texts) {
    const at = none.has(text) ? null : dateMonth(text, dayFirst);
    if (!at) continue;
    const index = at.year * 12 + at.month - 1;
    months.set(text, index);
    if (index < low) low = index;
    if (index > high) high = index;
  }
  if (months.size === 0) return () => ({ values: [], more: null, period: undefined });
  const span = high - low + 1;
  const period: DatePeriod = span <= 36 ? "month" : span <= 120 ? "quarter" : "year";
  const size = period === "month" ? 1 : period === "quarter" ? 3 : 12;
  const startOf = (index: number) => index - (index % size);
  // The periods that hold a value, in time order.
  const groups: number[] = [];
  const slot = new Map<number, number>();
  for (const [, index] of months) {
    const start = startOf(index);
    if (!slot.has(start)) slot.set(start, -1);
  }
  for (const start of [...slot.keys()].sort((a, b) => a - b)) { slot.set(start, groups.length); groups.push(start); }
  const members = groups.map(() => [] as string[]);
  for (const [text, index] of months) members[slot.get(startOf(index))!].push(text);
  const grouped = defer(groups.length, (text) => {
    const index = months.get(text);
    return index === undefined ? null : slot.get(startOf(index))!;
  });
  // Values that are not dates (a "n/a" among the deadlines) are counted on one line.
  const others = texts.filter((text) => !months.has(text) && !none.has(text));
  const noDate = fillers.length ? defer(1, (text) => none.has(text) ? 0 : null) : null;
  const other = new Set(others);
  const otherGrouped = others.length ? defer(1, (text) => other.has(text) ? 0 : null) : null;
  return () => {
    const tallies = grouped();
    const values = withDurations(groups.map((start, group) => ({
      label: datePeriodLabel(Math.floor(start / 12), (start % 12) + 1, period),
      value: `${Math.floor(start / 12)}-${String((start % 12) + 1).padStart(2, "0")}/${period}`,
      period: { members: members[group].sort() }, ...tallies.tallies[group],
    })), tallies.sorted);
    if (noDate) {
      const { tallies: counted, sorted } = noDate();
      values.push(...withDurations([{ label: `No date (${fillers.length === 1 ? fillers[0] : `${fillers[0]} and the like`})`, value: "none", period: { members: [...fillers].sort() }, ...counted[0] }], sorted));
    }
    const more: AttributeBreakdown["more"] = otherGrouped ? { values: others.length, cases: otherGrouped().tallies[0].cases } : null;
    return { values, more, period };
  };
}

/**
 * Round LM-C17: a date's wall clock in ms (its fields read as UTC), as
 * written: a date alone stands for the end of its day ("due on 14 March" is
 * met by a case ending that evening). Null when the text is not a date.
 */
export function dateWall(text: string, dayFirst = false): number | null {
  const wall = writtenWall(text, dayFirst);
  // Round LM-C66: a filler ("9999-12-31") is no deadline every case meets.
  return wall !== null && isFillerDay(wall) ? null : wall;
}

/**
 * Whether a date (its fields read as UTC, or the end of that day) is one systems fill in where there is none: up to
 * 1901, 1970-01-01, the first or last day of a century from 2099-12-31 on, or any from 2299-12-31 on. Other dates of
 * the next centuries are a log's own (medical logs are anonymised by moving them there).
 */
function isFillerDay(wall: number): boolean {
  const date = new Date(wall), year = date.getUTCFullYear();
  const first = date.getUTCMonth() === 0 && date.getUTCDate() === 1, last = date.getUTCMonth() === 11 && date.getUTCDate() === 31;
  return year <= 1901 || year === 1970 && first || (year === 2100 || year === 2200) && first || (year === 2099 || year === 2100 || year === 2199) && last || year >= 2300 || year === 2299 && last;
}

/** Round LM-C66: a written date that stands for none. */
function fillerDate(text: string, dayFirst: boolean): boolean {
  const wall = writtenWall(text, dayFirst);
  return wall !== null && isFillerDay(wall);
}

function writtenWall(text: string, dayFirst: boolean): number | null {
  const value = compactDay(text.trim());
  let year: number, month: number, day: number, rest: string;
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})(.*)$/u.exec(value);
  if (match) { year = Number(match[1]); month = Number(match[2]); day = Number(match[3]); rest = match[4]; }
  else {
    match = /^(\d{1,2})([./])(\d{1,2})\2(\d{2,4})(.*)$/u.exec(value);
    const named = match ? null : namedMonthDate(value);
    if (named) ({ year, month, day, rest } = named);
    else if (match) {
      const first = Number(match[1]), second = Number(match[3]);
      const dayFirstHere = match[2] === "." || dayFirst;
      month = dayFirstHere ? second : first; day = dayFirstHere ? first : second;
      year = Number(match[4]);
      if (match[4].length === 2) year += year < 70 ? 2000 : 1900;
      rest = match[5];
    } else {
      // Round LM-C70: "Fr, 14.03.2025", "3. Februar 2025", "14/03/2025 17h00".
      const loose = looseTimeText(value, dayFirst);
      return loose === null ? null : writtenWall(loose.endsWith("T00:00:00") ? loose.slice(0, 10) : loose, dayFirst);
    }
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const time = /^[T ]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([ap])\.?m\.?)?/iu.exec(rest);
  if (!time) return Date.UTC(year, month - 1, day + 1) - 1;
  // Midnight written out ("2024-03-14 00:00") is how many exports write a date alone.
  const hour = Number(time[1]);
  const [hours, minutes, seconds] = [time[4] ? hour % 12 + (/p/iu.test(time[4]) ? 12 : 0) : hour, Number(time[2]), Number(time[3] ?? 0)];
  if (hours === 0 && minutes === 0 && seconds === 0) return Date.UTC(year, month - 1, day + 1) - 1;
  return Date.UTC(year, month - 1, day, hours, minutes, seconds);
}

/** Round LM-C17: each case's date in a date column as written (the first one for an event column), and whether it is written day first. */
function dueTexts(traces: readonly Trace[], entry: Pick<AttributeBreakdown, "key" | "level">): { texts: Array<string | null>; dayFirst: boolean } {
  const texts: Array<string | null> = traces.map((trace) => {
    if (entry.level === "case") return trace.attributes?.[entry.key] ?? null;
    for (const event of trace.events) { const value = cellAt(event, entry.key); if (value) return value; }
    return null;
  });
  return { texts, dayFirst: dayFirstDates(texts) };
}

/**
 * Whether slashed dates are day first: some first number is past 12 (31/12/2024). Round LM-C319: or dates with dashes, "13-03-2025" as Dutch,
 * Danish and Indian systems write it: such due dates were read month first, or not at all.
 */
export const dayFirstDates = (texts: readonly (string | null)[]): boolean =>
  texts.some((text) => { const match = text ? /^(?:\p{L}{2,12}\.?,? )?(\d{1,2})(?:\/\d{1,2}\/|-\d{1,2}-\d{4}(?!\d))/u.exec(text.trim()) : null; return match !== null && Number(match[1]) > 12; });

/** Round LM-C23: the last time (ms) the case reached a step, or NaN. */
function stepTime(trace: Trace, step: number): number {
  const at = eventTimes(trace);
  let found = NaN;
  for (let index = 0; index < at.length; index++) if (trace.events[index].activity === step && !Number.isNaN(at[index]) && !(at[index] <= found)) found = at[index];
  return found;
}

/**
 * Round LM-C17: a date column read as each case's deadline (a due date, a
 * promised delivery): the cases that ended by it and those that ended after
 * it, by their last event on the log's own clock against the date as written.
 * Null when the column is not one date per case, or when the dates mostly
 * fall before the cases start (a contract start, a birth date: not deadlines).
 * Round LM-C23: with `step`, the date is that step's deadline (a delivery
 * date is met when the order ships, not when it is closed): the step's last
 * time in each case against the date, and a third row for the cases without
 * the step.
 */
export function dueDateRows(traces: readonly Trace[], entry: Pick<AttributeBreakdown, "key" | "level" | "perCase" | "dates">, measure: SpanMeasure = calendar, step: number | null = null, stepName = step === null ? "" : `step ${step + 1}`): AttributeValueRow[] | null {
  if (!entry.dates || (entry.level === "event" && !entry.perCase)) return null;
  const clock = logClock(traces);
  const source = logStartSource(traces);
  const { texts, dayFirst } = dueTexts(traces, entry);
  type Group = { ids: string[]; events: number; durations: number[]; late: number[] };
  const group = (): Group => ({ ids: [], events: 0, durations: [], late: [] });
  const groups: [Group, Group, Group] = [group(), group(), group()];
  let dated = 0, before = 0;
  traces.forEach((trace, index) => {
    const text = texts[index];
    const due = text ? dateWall(text, dayFirst) : null;
    if (due === null) return;
    const span = caseSpan(trace, source);
    if (!span) return;
    const { first, last } = span;
    dated += 1;
    const startWall = clockWall(clock, first).getTime();
    // Due before the day the case started.
    if (due < startWall - (startWall % 86_400_000)) before += 1;
    const reached = step === null ? last : stepTime(trace, step);
    const target = Number.isNaN(reached) ? groups[2] : groups[clockWall(clock, reached).getTime() > due ? 1 : 0];
    target.ids.push(trace.case_id); target.events += trace.events.length; target.durations.push(measure(first, last));
    // Whole seconds past the date (a date alone ends a millisecond before the next midnight).
    if (target === groups[1]) target.late.push(Math.floor((clockWall(clock, reached).getTime() - due) / 1000));
  });
  if (dated === 0 || before > dated / 2) return null;
  const key = entry.key, name = `“${stepName}”`;
  // The server reads these dates as they are read here; "03/04/2025" alone could be another day to it, where the filtered
  // cases do not show which of the two is the day.
  const written = texts.filter((text): text is string => Boolean(text)), readable = holdsDates(written, 1) && (dayFirst || !written.some((text) => /^\d{1,2}\/\d{1,2}\//u.test(text)) || written.some((text) => /^\d{1,2}\/(?:1[3-9]|2\d|3[01])\//u.test(text)));
  const rule = (index: number): CaseCondition | null => !readable || index > 1 ? null : {
    kind: "gap", moment: step === null ? { kind: "end" } : { kind: "step", name: stepName }, against: { kind: "column", name: entry.level === "case" ? `case:${key}` : key }, ...(index === 1 ? { min: APART } : { max: 0 }),
  };
  const words: Array<[string, string, string]> = step === null
    ? [["by", `Ended by their ${key}`, `cases that ended by their ${key}`], ["after", `Ended after their ${key}`, `cases that ended after their ${key}`]]
    : [["step-by", `${name} by their ${key}`, `cases with ${name} by their ${key}`], ["step-after", `${name} after their ${key}`, `cases with ${name} after their ${key}`], ["step-without", `Without ${name}`, `cases without ${name}`]];
  return words.flatMap(([value, label, text], index) => {
    const found = groups[index];
    if (index === 2 && found.ids.length === 0) return [];
    const sorted = ascending(found.durations), said = rule(index);
    return [{
      label, value, cases: found.ids.length, events: found.events,
      median: median(sorted), mean: sorted.length ? sorted.reduce((sum, item) => sum + item, 0) / sorted.length : null,
      picked: { ids: found.ids, text, ...(said ? { rule: said } : {}) },
      lateBy: index === 1 ? median(ascending(found.late)) : null,
    }];
  });
}

/** Round LM-C30: a date's wall clock where it begins: the start of its day for a date alone, else as written. */
function dateStartWall(text: string, dayFirst: boolean): number | null {
  const wall = dateWall(text, dayFirst);
  if (wall === null) return null;
  // dateWall reads a date alone as a millisecond before the next midnight.
  return (wall + 1) % 86_400_000 === 0 ? wall + 1 - 86_400_000 : wall;
}

/** Words of a column's name that say it is a deadline ("Due date", "Requested delivery", "SLA"). */
const DEADLINE_NAME = /[a-z][ _-](?:senast|senest)$|maaraaika|maarapaiva|viimeistaan|(?:^|[^a-z])(due|deadline|need[ _-]?by|streefdatum|uiterste|sla|planned|plan|target|promised|requested|expected|anticipated|projected|voraussichtlich\w*|proposed[ _-](?:end|finish|completion|close|closing|delivery|arrival|opening)|agreed|latest|until|committed|needed|required|breach|breaches|overdue|vencimiento|vence|prazo|scadenza|uiterlijk|vervaldatum|termin|wymagany|forfall|forfallsdato|forfaldsdato|forfallodatum|eindt|vdatu|edatu)(?:[^a-z]|$)|(?:^|[^a-z])(?:soll|wunsch|frist|fallig|faellig|echeance|zieldatum|gewunscht)|(?:frist|termin|faellig|fallig|falligkeit)(?:sdatum|datum)?(?:[^a-z]|$)|(?:^|[^a-z])(?:date|fecha|data|termen|termin)[ _-](?:limite?|tope|butoir|maximale?|maxima)(?:[^a-z]|$)|(?:^|[^a-z])(?:delai|plazo|deadlines?|cut[ _-]?off)(?:[^a-z]|$)|(?:resolve|complete|finish|deliver|ship|respond|reply|close|decide|answer|approve|review|submit|return|pay|fix|send|act|arrive|use|sell)[ _-]?(?:by|before)(?:[^a-z]|$)|(?:^|[^a-z])(?:must|to)[ _-]be[ _-][a-z]+[ _-](?:by|before)(?:[^a-z]|$)|(?:^|[^a-z])(?:(?:zu )?(?:erledigen|liefern|entscheiden|beantworten|bearbeiten|spatestens)[ _-]bis|bis[ _-]spatestens|avant[ _-]le|antes[ _-]del?|entro[ _-]il)(?:[^a-z]|$)/;
/** Words of the end of a case, which a start word beside them does not make a start ("Order delivery date"). */
const END_NAME = /deliver|ship|dispatch|clos|(?:^|[^a-z])end|complet|finish|resolv|(?:^|[^a-z])pa(?:y|id)|liefer|versand/;
/** Words that say it is when the case began ("order_date", "Created", "Received on", "Posting date"). */
const START_NAME = /(?:^|[^a-z])(order|ordered|created?|creation|creat|received?|receipt|submitted|submission|opened?|start|started|begin|registered|registration|reported|logged|posting|posted|document|entry|booked|issued?|raised|placed|bestell|bestelldatum|erstellt|erfasst|eingang|anlage|angelegt|auftragsdatum|belegdatum)(?:[^a-z]|$)/;

/** "OrderDate" as "order date", "Fälligkeit" as "falligkeit". */
const plainWords = (key: string) => key.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");
/** Round LM-C305: a day something runs out on ("Lock Expiration", "Offer expires", "Gültig bis"): a deadline where the cases are held to it (case-dates.ts). */
const EXPIRY_NAME = /(?:^|[^a-z])(?:expir(?:y|es|ation|acion|azione|acao)|exp date|lapses?|valid (?:till|thru|through|to)|(?:gultig|geldig|gueltig) (?:bis|tot)|geldigheid|ablauf(?:datum)?|lauft ab|verfall(?:sdatum|datum)?|verval(?:t|datum)?|caduca|caducidad|validite|validade|valida ate|utlop(?:er|sdatum)?|udlob(?:er|sdato)?|waznosc|platnost)(?:[^a-z]|$)/;
export const expiryName = (key: string): boolean => EXPIRY_NAME.test(plainWords(key).replace(/[_-]+/g, " "));
/** Whether a column's name says that it is a deadline, or that it is when the case began. */
export const deadlineName = (key: string): boolean => { const name = plainWords(key); return DEADLINE_NAME.test(withoutDonePlans(name)) || namedDoBy(name); };
export function startDateName(key: string): boolean { const name = plainWords(key); return START_NAME.test(name) && !END_NAME.test(name); }

/**
 * Round LM-C30: whether a date column (one date a case) says when each case
 * began or by when it is due. An order table's "order_date" was read as each
 * case's deadline ("9,949 cases ended after their order_date, typically 1.7d
 * late"). Its name decides first (due/planned/requested... a deadline;
 * order/created/received/posting... a start), else the dates: on or before
 * the day of the case's first event for nine in ten cases, and typically
 * within a month of it, they are its start. Null for a column that is not one
 * date a case.
 */
export function dateColumnKind(traces: readonly Trace[], entry: Pick<AttributeBreakdown, "key" | "level" | "perCase" | "dates">): "start" | "deadline" | null {
  if (!entry.dates || (entry.level === "event" && !entry.perCase)) return null;
  // Round LM-C92: until when a list saw a case is no date it was due by.
  if (entry.key === SEEN_UNTIL) return null;
  if (deadlineName(entry.key)) return "deadline";
  if (startDateName(entry.key)) return "start";
  const clock = logClock(traces);
  const source = logStartSource(traces);
  const { texts, dayFirst } = dueTexts(traces, entry);
  let dated = 0, onOrBefore = 0;
  const lags: number[] = [];
  traces.forEach((trace, index) => {
    const text = texts[index];
    const start = text ? dateStartWall(text, dayFirst) : null;
    const span = start === null ? null : caseSpan(trace, source);
    if (start === null || !span) return;
    dated += 1;
    const first = clockWall(clock, span.first).getTime();
    if (Math.floor(first / 86_400_000) >= Math.floor(start / 86_400_000)) { onOrBefore += 1; lags.push(first - start); }
  });
  if (dated && onOrBefore >= dated * 0.9 && (median(ascending(lags)) ?? Infinity) <= 31 * 86_400_000) return "start";
  return "deadline";
}

/**
 * Round LM-C30: a date column read as when each case began (an order's date,
 * a ticket's creation): the cases whose first event fell on that day, those
 * whose first event came later (typically how much later: `lateBy`) and
 * those with events before it (`lateBy` how much before), with how long the
 * cases took from the date to their last event. Null when the column is not
 * one date a case.
 */
export function startDateRows(traces: readonly Trace[], entry: Pick<AttributeBreakdown, "key" | "level" | "perCase" | "dates">, measure: SpanMeasure = calendar): { rows: AttributeValueRow[]; toEnd: number | null } | null {
  if (!entry.dates || (entry.level === "event" && !entry.perCase)) return null;
  const clock = logClock(traces);
  const source = logStartSource(traces);
  const { texts, dayFirst } = dueTexts(traces, entry);
  type Group = { ids: string[]; events: number; durations: number[]; lags: number[] };
  const group = (): Group => ({ ids: [], events: 0, durations: [], lags: [] });
  const groups: [Group, Group, Group] = [group(), group(), group()];
  const toEnd: number[] = [];
  traces.forEach((trace, index) => {
    const text = texts[index];
    const start = text ? dateStartWall(text, dayFirst) : null;
    const span = start === null ? null : caseSpan(trace, source);
    if (start === null || !span) return;
    const first = clockWall(clock, span.first).getTime(), last = clockWall(clock, span.last).getTime();
    const day = Math.floor(start / 86_400_000), firstDay = Math.floor(first / 86_400_000);
    const target = firstDay === day ? groups[0] : firstDay > day ? groups[1] : groups[2];
    target.ids.push(trace.case_id); target.events += trace.events.length; target.durations.push(measure(span.first, span.last));
    if (target !== groups[0]) target.lags.push(Math.floor(Math.abs(first - start) / 1000));
    if (last >= start) toEnd.push(Math.floor((last - start) / 1000));
  });
  if (!groups.some((found) => found.ids.length)) return null;
  const key = entry.key;
  const words: Array<[string, string, string]> = [
    ["start-same", `First event on its ${key}`, `cases whose first event was on their ${key}`],
    ["start-after", `First event after its ${key}`, `cases whose first event came after their ${key}`],
    ["start-before", `Events before its ${key}`, `cases with events before their ${key}`],
  ];
  const rows = words.flatMap(([value, label, text], index) => {
    const found = groups[index];
    if (index === 2 && found.ids.length === 0) return [];
    const sorted = ascending(found.durations);
    return [{
      label, value, cases: found.ids.length, events: found.events,
      median: median(sorted), mean: sorted.length ? sorted.reduce((sum, item) => sum + item, 0) / sorted.length : null,
      picked: { ids: found.ids, text },
      lateBy: index === 0 ? null : median(ascending(found.lags)),
    }];
  });
  return { rows, toEnd: median(ascending(toEnd)) };
}

/** Round LM-C23: words that name a deadline rather than what it is for ("Planned delivery date" names delivery). */
const DEADLINE_WORDS = new Set(["date", "dates", "due", "planned", "plan", "target", "promised", "requested", "expected", "agreed", "confirmed", "actual", "latest", "deadline", "sla", "by", "the", "of", "for", "to", "time", "day", "until", "end", "start", "case",
  // Round LM-C279: and in German, French, Spanish, Italian and Dutch.
  "frist", "fallig", "falligkeit", "falligkeitsdatum", "falligkeitstag", "termin", "bis", "zum", "datum", "soll", "geplant", "geplanter", "geplantes", "plantermin", "solltermin", "spatestens", "zieldatum", "stichtag", "echeance", "delai", "limite", "butoir", "prevue", "prevu", "fecha", "limite", "vencimiento", "plazo", "data", "scadenza", "entro", "deadlinedatum", "streefdatum", "vervaldatum", "uiterste", "uiterlijk"]);
/** Words that name the same step ("delivery" is when the order ships or is dispatched). */
const SAME_STEP: readonly string[][] = [["deliver", "ship", "dispatch", "send", "sent", "liefer", "geliefert", "ausgeliefert", "versand", "versend", "zugestellt"], ["pay", "paid", "settle", "zahl", "bezahl", "gezahlt", "beglichen"], ["respon", "repl", "answer", "antwort", "beantwort"], ["approv", "accept", "sign", "genehmig", "freigeb", "freigabe", "freigegeb"], ["close", "complet", "finish", "resolv"], ["invoic", "bill"],
  // Round LM-C298: "Agreed arrival" is kept by "Arrived", as the word is too long to be the same by its first letters.
  ["arriv", "ankunft", "angekommen", "eingetroffen", "llegada", "llegad", "aankomst", "aangekomen"],
  // Round LM-C320: "Uiterste beslisdatum" is kept by "Besluit genomen", not by when the letter goes out.
  ["decid", "decis", "beslis", "beslui", "entscheid"],
  // Round LM-C279: a loan "due back" is met when it is returned, not when its papers are closed a week later.
  ["return", "ruckgab", "zuruckgegeb", "rendu", "restitu", "devol", "devuel", "terug"]];
/** The word alone: "Due back", not "Background check" or "Backup". */
const BACK = /^(?:back|zuruck|retour|vuelta|indietro)$/, RETURNED = SAME_STEP.length - 1;

/** "Goods receipt", "Record Goods Receipt", "Receive goods", "Material received", "Wareneingang": the ordered things arrive. */
const GOODS_COME_IN = /wareneingang|\bware (?:erhalten|eingetroffen|eingegangen)|\b(goods|materials?|items?|parts?|delivery|shipment)\s+(receipts?|received|receiving|arrived?)\b|\breceived?\s+(the\s+)?(goods|materials?|items?|parts?|delivery|shipment)\b/i;

/**
 * Round LM-C278: a day by which something is to be ready ("Promised for", "Klart senast"), and the steps that say it is ("Ready on", "Åtgärdad"):
 * held against the end of the case, glasses ready in time and fetched a week later were late, and so was a repair not invoiced yet.
 */
const READY_BY = /(?:^|[^a-z])(?:promised?|ready|zugesagt|versprochen|fertig|toegezegd|beloofd|gereed|klaar|prometid[oa]|listo|klart?|fardigt?|ferdig)(?:[^a-z]|$)/;
const READY = /^(?:(?:is|be|made|job|repair|work|order|goods) )?(?:ready|fixed|repaired|done|finished|fertig(?:gestellt)?|erledigt|repariert|gereed|klaar|gerepareerd|pret|repare|listo|lista|reparad[oa]|pronto|riparat[oa]|klart?|fardig(?:t|stalld)?|atgardad?|utbedrad|reparerad|lagad|ferdig|utbedret)(?:[^a-z]|$)/;

/** Round LM-C320: a time that was promised, said without for what, and the step it is kept with where somebody brings it. */
const PROMISED = /^(?:promised?|zugesagt|versprochen|toegezegd|beloofd|prometid[oa])(?: (?:at|on|by|for|date|time|datetime|am|um|op|el))*$/, AT_THE_DOOR = /^(?:\p{L}+ )?(?:delivered|geliefert|ausgeliefert|zugestellt|geleverd|bezorgd|afgeleverd|livree?|entregad[oa]|consegnat[oa]|levererad|leveret|levert)$/u;

/**
 * Round LM-C279: a deadline that names nothing ("Deadline", "Due date", "Fällig am") is met when the work is handed over. What is done with
 * it after that takes its own time: of a translation agency's jobs 1% were delivered late, and "37% of the cases are late, typically by 1.7
 * days", as they were invoiced three days after. Not where a payment is among the steps, as it may be what is due.
 */
const HANDED_OVER = /^(?:\p{L}+ )?(?:delivered|shipped|dispatched|completed?|finished|done|fixed|repaired|resolved|solved|published|handed over|geliefert|ausgeliefert|versendet|versandt|zugestellt|fertig(?:gestellt)?|erledigt|behoben|gelost|livree?|expediee?|terminee?|resolue?|entregad[oa]|resuelt[oa]|terminad[oa]|consegnat[oa]|spedit[oa]|risolt[oa]|geleverd|verzonden|opgelost|afgerond|levererad|atgardad)$/u;
const SEEN_TO_AFTER = /invoic|\bbill(?:ed|ing)\b|factur|fattur|rechnung|faktur|berechnet|\bclos(?:ed|ure)\b|archiv|\brated\b|rating|survey|feedback|geschlossen|abgeschlossen|gesloten|cerrad[oa]|chius[oa]|cloture|stangd|avslutad/;
const PAID = /\b(?:pa(?:y|id|yment)|bezahlt|zahlung|gezahlt|paye?e?|paiement|pagad[oa]|pago|pagat[oa]|pagamento|betaald|betaling|betald)\b/;
function handedOver(key: string, activities: readonly string[]): boolean[] | null {
  const names = activities.map((name) => plainWords(name).trim()), done = names.map((name) => HANDED_OVER.test(name) && !SEEN_TO_AFTER.test(name));
  if (!done.some(Boolean) || !names.some((name) => SEEN_TO_AFTER.test(name))) return null;
  return names.some((name) => PAID.test(name)) && !/deadline|target|promis|\bsla\b/.test(plainWords(key)) ? null : done;
}

function stepWords(text: string): Set<string> {
  const words = new Set<string>();
  for (const word of text.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").split(/[^\p{L}]+/u)) {
    if (word.length < 3 || DEADLINE_WORDS.has(word)) continue;
    const same = BACK.test(word) ? RETURNED : SAME_STEP.findIndex((group) => group.some((stem) => word.startsWith(stem)));
    words.add(same >= 0 ? `#${same}` : word.slice(0, 6));
  }
  return words;
}

/** Round LM-C314: which steps are named just as a date's column is but for the words of a deadline: "Exchange (target)" and "Exchange"; null for none. */
export function stepsNamedSo(key: string, activities: readonly string[]): boolean[] | null {
  const wanted = stepWords(key), so = !wanted.size ? [] : activities.map((name) => { const own = stepWords(name); return own.size === wanted.size && [...own].every((word) => wanted.has(word)); });
  return so.some(Boolean) ? so : null;
}

/** Which steps' names share a word (or one for the same thing) with a date column's; null when none does. */
export function stepsNamedLike(key: string, activities: readonly string[]): boolean[] | null {
  const wanted = stepWords(key), matching = wanted.size ? activities.map((name) => [...stepWords(name)].some((word) => wanted.has(word))) : [];
  // Round LM-C103: who buys gets the delivery when the goods come in, not when the order is sent off.
  if (wanted.has("#0")) {
    const arrives = activities.map((name) => GOODS_COME_IN.test(name) || /deliver|geliefert/i.test(name));
    if (activities.some((name) => GOODS_COME_IN.test(name))) return arrives;
  }
  // Round LM-C314: of a house's sale "Exchange (target)" is kept by "Exchange", and "Enquiries answered (target)" not by "Enquiries raised" too.
  const whole = wanted.size > 1 ? stepsNamedSo(key, activities) : null;
  if (whole) return whole;
  if (matching.some(Boolean)) return matching;
  // Round LM-C320: what a courier brings is promised for the door: "Over 99% of the cases get to “Ready” by their promised_at", where half of the bikes came late.
  const brought = PROMISED.test(plainWords(key).replace(/_/g, " ").trim()) ? activities.map((name) => AT_THE_DOOR.test(plainWords(name).trim())) : [];
  if (brought.some(Boolean)) return brought;
  const ready = READY_BY.test(plainWords(key)) ? activities.map((name) => READY.test(plainWords(name).trim())) : [];
  return ready.some(Boolean) ? ready : wanted.size ? null : handedOver(key, activities);
}

/**
 * Round LM-C23: the step a date column most likely is the deadline of, by
 * its name: "Promised delivery" is met when the order ships, "Payment due"
 * when it is paid. Of the steps whose names share a word (or a word for the
 * same thing: deliver/ship/dispatch, pay/settle, ...) with the column's, the
 * one most dated cases reach, when at least half do. Null when none does
 * (the date is then read against each case's end).
 */
export function dueDateStep(traces: readonly Trace[], entry: Pick<AttributeBreakdown, "key" | "level" | "perCase" | "dates">, activities: readonly string[]): number | null {
  if (!entry.dates || (entry.level === "event" && !entry.perCase)) return null;
  const matching = stepsNamedLike(entry.key, activities);
  if (!matching) return null;
  const { texts, dayFirst } = dueTexts(traces, entry);
  const reached = new Uint32Array(activities.length), seen = new Int32Array(activities.length).fill(-1);
  let dated = 0;
  traces.forEach((trace, index) => {
    const text = texts[index];
    if (!text || dateWall(text, dayFirst) === null) return;
    dated += 1;
    for (const event of trace.events) if (matching[event.activity] && seen[event.activity] !== index) { seen[event.activity] = index; reached[event.activity]++; }
  });
  let best: number | null = null;
  reached.forEach((cases, step) => { if (cases * 2 >= dated && cases > 0 && (best === null || cases > reached[best])) best = step; });
  return best;
}

export type BreakdownFilterRequest = {
  key: string; level: "case" | "event"; keep: boolean; row: AttributeValueRow;
  /** Round LM-C17: the step the column was read on ("Approve"): only its events decide. */
  activity?: string;
  /** Its index in the log's activities (how events name it). */
  activityIndex?: number;
  /**
   * Round LM-C17: the cases shown (after the filters applied). When the
   * filter that would carry the value already holds another column (Region
   * kept, now Team on Approve), the shown cases with the value are sent by id
   * instead, so the first filter stays.
   */
  shown?: readonly Trace[];
  /**
   * Round LM-C22: the value is a step's name (key "concept:name"): the cases
   * going through that step (by its index, how events name it).
   */
  valueStep?: number;
  /** Round LM-C178: the cases that end with that step, not all that go through it; `row.picked` holds them for where the filters name another end already. */
  endsThere?: true;
  /** Round LM-C182: what the picked cases have in common, each a value or a range of a column (see `partFilters`). */
  parts?: readonly Pick<BreakdownFilterRequest, "key" | "level" | "row">[];
};

/** Round LM-C17: the value of a request in words ("cases with Team “Risk” on “Approve”"). */
export function requestText(request: BreakdownFilterRequest): string {
  const { key, row, activity, valueStep } = request;
  if (valueStep !== undefined) return `cases through “${row.label}”`;
  return `cases with ${key} ${row.band ? bandWords(row.label) : row.period ? `in ${row.label}` : row.item ? `holding “${row.label}”` : `“${row.label}”`}${activity ? ` on “${activity}”` : ""}`;
}

/** Whether a value written in a column is one of a row of its breakdown. */
export function rowTest(row: AttributeValueRow): (value: string | null | undefined) => boolean {
  const members = new Set(row.period ? row.period.members : row.item ? row.item.members : row.values ?? [row.value]);
  return (value) => {
    if (value === null || value === undefined || value === "") return false;
    if (row.item) return listParts(value, row.item.separator).includes(row.value);
    if (row.band) { const text = value.trim(); if (!NUMBER.test(text)) return false; const number = Number(text); return number >= row.band.min && number <= row.band.max; }
    return members.has(value);
  };
}

/** Whether a case holds a request's value (on any step, or on its step). */
export function requestTest(request: Pick<BreakdownFilterRequest, "key" | "level" | "row" | "activityIndex" | "valueStep">): (trace: Trace) => boolean {
  const { key, level, row, activityIndex: step, valueStep } = request;
  if (valueStep !== undefined) return (trace) => trace.events.some((event) => event.activity === valueStep);
  const hit = rowTest(row);
  return (trace) => level === "case" ? hit(trace.attributes?.[key])
    : trace.events.some((event) => (step === undefined || event.activity === step) && hit(cellOf(event, key)));
}

/** Round LM-C17: the ids of the shown cases a request's value picks (a case with the value on any step, or on its step). */
export function requestCaseIds(traces: readonly Trace[], request: BreakdownFilterRequest): string[] {
  return traces.filter(requestTest(request)).map((trace) => trace.case_id);
}

/**
 * The filters that keep (or leave out) the cases of one value or band, on top
 * of `applied`: values of the same column join those already kept or left
 * out; a filter on another column of the same kind gives way (named in
 * `replaces`).
 */
export function breakdownFilters(applied: FilterOptions | null, request: BreakdownFilterRequest): { filters: FilterOptions; replaces: string | null } {
  if (request.parts) { const filters = partFilters(applied, request, request.parts); if (filters) return { filters, replaces: null }; }
  // Round LM-C178: the filters know the step cases end with, which the next log has as well.
  if (request.endsThere && !applied?.endActivities?.length) return { filters: { ...applied, endActivities: [request.row.label], endActivitiesPositive: request.keep }, replaces: null };
  // Round LM-C168: the filters know who has a case as its resource.
  if (request.key === OWNER_KEY && request.level === "event" && !request.row.picked && request.valueStep === undefined) return { filters: resourceCaseFilters(applied, request.row.value, request.keep) ?? {}, replaces: null };
  // Round LM-C85: a column picked in the Filters panel is a condition already: its values join it there.
  const where = { key: request.level === "case" ? `case:${request.key}` : request.key, activity: request.activity || undefined };
  if (!request.row.band && !request.row.period && !request.row.picked && request.valueStep === undefined && applied?.attributeConditions?.some((condition) => condition.key === where.key && (condition.activity || undefined) === where.activity))
    return { filters: withCondition(applied, where, request.row.item ? request.row.item.members : request.row.values ?? [request.row.value], request.keep), replaces: null };
  const result = slotFilters(applied, request);
  if (result.replaces === null || !request.shown || request.row.picked) return result;
  // Round LM-C55: a value (not a band or a period) beside the column that filter holds: one more condition, which a
  // saved filter set and the next log keep (case ids belong to this log).
  if (!request.row.band && !request.row.period) return { filters: withCondition(applied ?? {}, where, request.row.item ? request.row.item.members : request.row.values ?? [request.row.value], request.keep), replaces: null };
  // Round LM-C17: the filter for this kind of value already holds another column: the shown cases go by id.
  // Round LM-C234: a range as one more condition (it went by id beside another column of numbers).
  if (request.row.band) {
    const { min, max } = bandLimits(request.row.band, request.row.label);
    if (min !== undefined || max !== undefined) return slotFilters(applied, { ...request, row: { ...request.row, picked: { ids: [], text: "", rule: { kind: "number", key: where.key, ...(where.activity ? { step: where.activity } : {}), ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) } } } });
  }
  const ids = requestCaseIds(request.shown, request);
  return slotFilters(applied, { ...request, row: { ...request.row, picked: { ids, text: requestText(request) } } });
}

/**
 * Round LM-C182: the cases of two things together ("Nordia" and "Turkey") kept by the two columns and not by their ids, which
 * no saved filter set and no next month's log can use. Null where the filters cannot say it: cases left out (that would
 * leave out more), a column or a range filtered already, or when the columns do not give the very cases that were picked.
 */
function partFilters(applied: FilterOptions | null, { keep, row, shown }: BreakdownFilterRequest, parts: NonNullable<BreakdownFilterRequest["parts"]>): FilterOptions | null {
  if (!keep || !shown || !row.picked) return null;
  const tests = parts.map(requestTest), ids = new Set(row.picked.ids), given = shown.filter((trace) => tests.every((test) => test(trace)));
  if (given.length !== ids.size || !given.every(({ case_id }) => ids.has(case_id))) return null;
  let filters: FilterOptions = { ...applied };
  for (const part of parts) {
    const held = [filters.attributeKey, filters.caseAttributeKey, filters.numericAttributeKey, ...(filters.attributeConditions ?? []).map(({ key }) => key), ...conditionColumns(filters.caseConditions)];
    if (held.includes(part.key) || held.includes(`case:${part.key}`) || part.row.band && filters.numericAttributeKey) return null;
    filters = breakdownFilters(filters, { ...part, keep, shown }).filters;
  }
  return filters;
}

/**
 * Round LM-C55: `values` of a column kept (or left out) as a further condition on whole cases: joined to a condition
 * on the same column and step (kept values join the kept ones, as the attribute filter joins them; a value kept is no
 * longer left out), else one more condition.
 */
export function withCondition(applied: FilterOptions, where: { key: string; activity?: string }, values: readonly string[], keep: boolean): FilterOptions {
  const conditions = [...applied.attributeConditions ?? []];
  const at = conditions.findIndex((condition) => condition.key === where.key && (condition.activity || undefined) === (where.activity || undefined));
  const before = at >= 0 ? conditions[at] : { key: where.key, ...(where.activity ? { activity: where.activity } : {}) };
  const kept = keep ? [...new Set([...before.keep ?? [], ...values])] : (before.keep ?? []).filter((value) => !values.includes(value));
  const removed = keep ? (before.remove ?? []).filter((value) => !values.includes(value)) : [...new Set([...before.remove ?? [], ...values])];
  const next = { key: before.key, ...(before.activity ? { activity: before.activity } : {}), ...(kept.length ? { keep: kept } : {}), ...(removed.length ? { remove: removed } : {}) };
  if (at >= 0) conditions[at] = next; else conditions.push(next);
  return { ...applied, attributeConditions: conditions.filter((condition) => condition.keep?.length || condition.remove?.length) };
}

/**
 * Round LM-C45: the attribute filter that keeps (or leaves out) the cases a resource worked on, from its row on the
 * Resources view; kept and left-out resources stand side by side ("only cases “Huber” worked on", "cases “Kaya” worked
 * on left out"), a resource kept again no longer left out. When the attribute filter holds another column (or one step's
 * resource), a further condition on the resource (round LM-C55; the app picked the cases by id before).
 */
export function resourceCaseFilters(applied: FilterOptions | null | undefined, name: string, keep: boolean): FilterOptions | null {
  const base = applied ?? {};
  // Round LM-C55: beside another column there, a further condition on the resource (was: the cases by id).
  if (base.attributeKey && (base.attributeKey !== "org:resource" || base.attributeMode !== "traces" || base.attributeActivity || base.attributeValuesText))
    return withCondition(base, { key: "org:resource" }, [name], keep);
  const kept = keep ? [...new Set([...(base.keepAttributeValues ?? []), name])] : (base.keepAttributeValues ?? []).filter((other) => other !== name);
  const removed = keep ? (base.removeAttributeValues ?? []).filter((other) => other !== name) : [...new Set([...(base.removeAttributeValues ?? []), name])];
  return { ...base, attributeKey: "org:resource", attributeMode: "traces", keepAttributeValues: kept.length ? kept : undefined, removeAttributeValues: removed.length ? removed : undefined };
}

/**
 * Round LM-C46: the cases where work went from one resource to another (a row of the Resources view's handovers),
 * kept or left out beside the handovers kept or left out before; a handover kept is no longer left out, and the
 * other way round.
 */
export function handoverCaseFilters(applied: FilterOptions | null | undefined, from: string, to: string, keep: boolean): FilterOptions {
  const base = applied ?? {};
  const same = ([a, b]: readonly [string, string]) => a === from && b === to;
  const others = (pairs: readonly [string, string][] | undefined) => (pairs ?? []).filter((pair) => !same(pair));
  const kept = keep ? [...others(base.keepHandovers), [from, to] as [string, string]] : others(base.keepHandovers);
  const left = keep ? others(base.removeHandovers) : [...others(base.removeHandovers), [from, to] as [string, string]];
  return { ...base, keepHandovers: kept.length ? kept : undefined, removeHandovers: left.length ? left : undefined };
}

function slotFilters(applied: FilterOptions | null, request: BreakdownFilterRequest): { filters: FilterOptions; replaces: string | null } {
  const base: FilterOptions = { ...(applied ?? {}) };
  const { key, row, keep } = request;
  // Round LM-C17: cases picked from the cases themselves go by id. The cases shown already
  // follow a kept list, so a new one replaces it; left-out ones join those left out before.
  if (row.picked) {
    if (row.picked.rule) {
      const line = [keep ? row.picked.rule : { ...row.picked.rule, not: true }], lines = base.caseConditions ?? [], said = JSON.stringify(line);
      return { filters: { ...base, caseConditions: lines.some((other) => JSON.stringify(other) === said) ? lines : [...lines, line] }, replaces: null };
    }
    // The cases shown already follow a kept list: the new one is part of it, and its words join the old ones.
    const before = base.keepCaseIds?.length ? base.keepCaseIdsText : null;
    if (keep) return { filters: { ...base, keepCaseIds: row.picked.ids, keepCaseIdsText: before === null ? row.picked.text : before ? `${before}, ${row.picked.text.replace(/^cases /u, "")}` : undefined }, replaces: null };
    const removed = base.removeCaseIds ?? [];
    const text = !removed.length ? row.picked.text : base.removeCaseIdsText ? `${base.removeCaseIdsText} and ${row.picked.text}` : undefined;
    return { filters: { ...base, removeCaseIds: [...new Set([...removed, ...row.picked.ids])], removeCaseIdsText: text }, replaces: null };
  }
  if (row.band) {
    // Round LM-C125: the first and the last range are open: what the next export has beyond them is kept too.
    const limits = bandLimits(row.band, row.label), replaces = base.numericAttributeKey && base.numericAttributeKey !== key ? base.numericAttributeKey : null;
    return {
      filters: { ...base, numericAttributeKey: key, numericAttributeMin: limits.min, numericAttributeMax: limits.max, numericAttributeMode: "traces", numericAttributePositive: keep },
      replaces,
    };
  }
  // Round LM-C16: a period of a date column sends the values written in it, and says the period in words.
  // Round LM-C61: an item of a list column sends the values holding it, and says the item ("holding “urgent”").
  const values = row.period ? row.period.members : row.item ? row.item.members : row.values ?? [row.value];
  const words = row.item ? `holding “${row.label}”` : row.label;
  const phrase = (before: string | undefined, same: boolean) => row.period || row.item ? (same && before ? `${before} or ${row.item ? `“${row.label}”` : row.label}` : words) : undefined;
  if (request.level === "case") {
    const same = base.caseAttributeKey === key;
    const replaces = base.caseAttributeKey && !same ? base.caseAttributeKey : null;
    const kept = same && keep ? base.keepCaseAttributeValues ?? [] : [];
    const removed = same && !keep ? base.removeCaseAttributeValues ?? [] : [];
    const joins = same && (keep ? kept.length > 0 : removed.length > 0);
    const text = phrase(base.caseAttributeValuesText, joins);
    const { keepCaseAttributeValues: _keep, removeCaseAttributeValues: _remove, caseAttributeValuesText: _text, ...rest } = base;
    return {
      filters: {
        ...rest, caseAttributeKey: key, ...(keep ? { keepCaseAttributeValues: [...new Set([...kept, ...values])] } : { removeCaseAttributeValues: [...new Set([...removed, ...values])] }),
        ...(text && (!joins || base.caseAttributeValuesText) ? { caseAttributeValuesText: text } : {}),
      },
      replaces,
    };
  }
  const step = request.activity || undefined;
  const same = base.attributeKey === key && base.attributeMode === "traces" && (base.attributeActivity || undefined) === step;
  const replaces = base.attributeKey && !same
    ? (base.attributeKey === "concept:name" ? "activities" : base.attributeActivity ? `${base.attributeKey} on ${base.attributeActivity}` : base.attributeKey) : null;
  const kept = same && keep ? base.keepAttributeValues ?? [] : [];
  const removed = same && !keep ? base.removeAttributeValues ?? [] : [];
  const joins = same && (keep ? kept.length > 0 : removed.length > 0);
  const text = phrase(base.attributeValuesText, joins);
  const { keepAttributeValues: _keep, removeAttributeValues: _remove, attributeValuesText: _text, attributeActivity: _step, ...rest } = base;
  return {
    filters: {
      ...rest, attributeKey: key, attributeMode: "traces", ...(step ? { attributeActivity: step } : {}), ...(keep ? { keepAttributeValues: [...new Set([...kept, ...values])] } : { removeAttributeValues: [...new Set([...removed, ...values])] }),
      ...(text && (!joins || base.attributeValuesText) ? { attributeValuesText: text } : {}),
    },
    replaces,
  };
}

/**
 * Round LM-C16: the steps (activity indices) an event column is written on,
 * most events first, to read the column for one step ("which team does
 * Approve").
 */
export const columnSteps = (traces: readonly Trace[], key: string, level: "case" | "event" = "event"): Array<{ activity: number; events: number }> => stepsOfColumn(traces, [key, level], () => countColumnSteps(traces, key, level));
const stepsOfColumn = sharedOnce<object, Array<{ activity: number; events: number }>>();

function countColumnSteps(traces: readonly Trace[], key: string, level: "case" | "event"): Array<{ activity: number; events: number }> {
  const counts = new Map<number, number>();
  for (const trace of traces) for (const event of trace.events) {
    // Round LM-C21: a case attribute (XES trace attribute) is on every step of its case.
    const value = level === "case" ? trace.attributes?.[key] : cellOf(event, key);
    if (value !== undefined && value !== null && value !== "") counts.set(event.activity, (counts.get(event.activity) ?? 0) + 1);
  }
  return [...counts].map(([activity, events]) => ({ activity, events })).sort((a, b) => b.events - a.events || a.activity - b.activity);
}

const hoursOf = (seconds: number | null) => seconds === null ? null : seconds / 3600;

/** One column's breakdown as a sheet (every listed value, durations in hours); `step` names the step it was read on. */
export function breakdownTable(entry: AttributeBreakdown, totalCases: number, step: string | null = null, whole?: WholeShares, amount?: { label: string; total: number } | null, reach?: { end: string; rows: ReadonlyMap<AttributeValueRow, RowReach> } | null): SheetTable {
  const header = step !== null ? `${entry.key} on ${step}` : entry.datePeriod ? `${entry.key} (${entry.datePeriod})` : entry.key;
  return {
    name: step !== null ? `${entry.key} on ${step}` : entry.key,
    about: `The cases by “${entry.key}”${step !== null ? ` on the step “${step}”` : ""}: how many there are of each value and how long they take`,
    columns: [
      { header }, { header: "Cases", kind: "count" }, { header: "Share of cases", kind: "percent" },
      // Round LM-C18: beside a filtered view, the value's share of all cases.
      ...(whole ? [{ header: "Cases in the whole log", kind: "count" as const }, { header: "Share of all cases", kind: "percent" as const }] : []),
      { header: "Events", kind: "count" },
      ...(reach ? [{ header: `Get to ${reach.end}`, kind: "count" as const }, { header: `Share that gets to ${reach.end}`, kind: "percent" as const }] : []),
      { header: `Median case duration ${reach ? "of those " : ""}(hours)`, kind: "hours" }, { header: `Mean case duration ${reach ? "of those " : ""}(hours)`, kind: "hours" },
      // Round LM-C94: what the value's cases are worth.
      ...(amount ? [{ header: `${amount.label}, total`, kind: "number" as const }, { header: `Share of ${amount.label}`, kind: "percent" as const }, { header: `${amount.label}, average case`, kind: "number" as const }] : []),
      // Round LM-C20: on one step, the waits around it.
      ...(step !== null ? [{ header: `Median time before ${step} (hours)`, kind: "hours" as const }, { header: `Median time from ${step} to the next step (hours)`, kind: "hours" as const }] : []),
    ],
    rows: entry.values.map((row) => {
      const all = whole ? whole.count(row) : null, far = reach?.rows.get(row);
      return [row.label, row.cases, totalCases > 0 ? row.cases / totalCases : null,
        ...(whole ? [all, all !== null && whole.cases > 0 ? all / whole.cases : null] : []),
        row.events, ...(reach ? [far?.got ?? null, far?.cases ? far.got / far.cases : null] : []), hoursOf((far ?? row).median), hoursOf((far ?? row).mean),
        ...(amount ? row.amount?.cases ? [amountCell(row.amount.total), amountShare(row.amount.total, amount.total), amountCell(row.amount.total / row.amount.cases)] : [null, null, null] : []),
        ...(step !== null ? [hoursOf(row.before ?? null), hoursOf(row.after ?? null)] : [])];
    }),
  };
}

/** Round LM-C166: of a value's cases that are over, those that get to the end, and how long these take (seconds). */
export interface RowReach { cases: number; got: number; median: number | null; mean: number | null; }

/**
 * Round LM-C166: the rows of a column in a log that cases leave off in all along the way (`left`; `running` may still get to
 * the end). The cases with the long form "took 22 minutes", those with the short one 11 hours: more of the first had left
 * before the first wait. Asked is how many get to the end, and how long those take.
 */
export function* rowReachSlices(traces: readonly Trace[], entry: Pick<AttributeBreakdown, "key" | "level" | "perCase" | "values">, left: ReadonlySet<string>, running: ReadonlySet<string>, measure?: SpanMeasure): Slices<Map<AttributeValueRow, RowReach>> {
  const valueOf = entry.level === "case" || entry.perCase ? caseValues(traces, entry) : null, took = yield* caseDurations(traces, measure);
  const rows = entry.values.map((row) => ({ row, hit: rowTest(row), among: requestTest({ key: entry.key, level: entry.level, row }), cases: 0, own: numberList() }));
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
    const id = traces[index].case_id;
    if (running.has(id)) continue;
    const value = valueOf?.(index), gone = left.has(id), seconds = took[index];
    for (const row of rows) if (valueOf ? row.hit(value) : row.among(traces[index])) { row.cases++; if (!gone && seconds !== null) row.own.push(seconds); }
  } });
  return new Map(rows.map(({ row, cases, own }) => {
    const times = inOrder(own.all());
    return [row, { cases, got: times.length, median: median(times), mean: times.length ? times.reduce((sum, seconds) => sum + seconds, 0) / times.length : null }];
  }));
}

/** Round LM-C18: the whole log's cases, and a row's cases in it (null when not known). */
export interface WholeShares { cases: number; count: (row: AttributeValueRow) => number | null }

/** Round LM-C17: the due-date check as a sheet (durations and lateness in hours). Round LM-C30: or the start-date reading. */
export function dueDateTable(key: string, rows: readonly AttributeValueRow[], totalCases: number, whole?: WholeShares): SheetTable {
  if (rows.some((row) => row.value.startsWith("start-"))) return {
    name: `${key} as each case's start`,
    columns: [
      { header: `Against ${key}` }, { header: "Cases", kind: "count" }, { header: "Share of cases", kind: "percent" },
      { header: "Median case duration (hours)", kind: "hours" }, { header: "Mean case duration (hours)", kind: "hours" },
      { header: `Median time between ${key} and the first event (hours)`, kind: "hours" },
    ],
    rows: rows.map((row) => [row.label, row.cases, totalCases > 0 ? row.cases / totalCases : null, hoursOf(row.median), hoursOf(row.mean), hoursOf(row.lateBy ?? null)]),
  };
  return {
    name: `${key} met or missed`,
    columns: [
      { header: `Against ${key}` }, { header: "Cases", kind: "count" }, { header: "Share of cases", kind: "percent" },
      ...(whole ? [{ header: "Cases in the whole log", kind: "count" as const }, { header: "Share of all cases", kind: "percent" as const }] : []),
      { header: "Median case duration (hours)", kind: "hours" }, { header: "Mean case duration (hours)", kind: "hours" },
      { header: "Median time past the date (hours)", kind: "hours" },
    ],
    rows: rows.map((row) => {
      const all = whole ? whole.count(row) : null;
      return [row.label, row.cases, totalCases > 0 ? row.cases / totalCases : null,
        ...(whole ? [all, all !== null && whole.cases > 0 ? all / whole.cases : null] : []),
        hoursOf(row.median), hoursOf(row.mean), row.picked && (row.value === "after" || row.value === "step-after") ? hoursOf(row.lateBy ?? null) : null];
    }),
  };
}

/**
 * Round LM-C18: the whole log's cases per value of each column (and per step
 * of a column that changes within cases), kept from the log as opened, so a
 * filtered view can say how common a value is among all cases ("Risk
 * approves 45 % of the late cases but 30 % of all").
 */
export interface WholeLogCounts {
  cases: number;
  /** `${level}:${key}` -> one value per case or not, and cases per value. */
  columns: Map<string, { perCase: boolean; values: Map<string, number> }>;
  /** Event columns that change within cases: key -> activity -> value -> cases. */
  steps: Map<string, Map<number, Map<string, number>>>;
  /** Date columns read as deadlines: cases that ended by and after their date. */
  due: Map<string, { by: number; after: number }>;
  /** Round LM-C61: the columns read as lists, and their separators (the filtered views read them alike). */
  lists: Map<string, string>;
}

/** Columns with more values than this are not kept (ids, free text: never compared). */
const WHOLE_VALUES = 200_000;

/**
 * Cases per (event column, step, value): each case counts once per value a
 * step had. Only for columns in `keys`.
 */
function* stepCounts(traces: readonly Trace[], keys: ReadonlySet<string>): Slices<Map<string, Map<number, Map<string, number>>>> {
  const result = new Map<string, Map<number, Map<string, number>>>();
  if (keys.size === 0) return result;
  // Round LM-C19: the case each value was last counted in, instead of a key text per event.
  const last = new Map<Map<string, number>, Map<string, number>>();
  yield* inChunks(traces.length, (from, to) => {
    for (let index = from; index < to; index++) {
    const trace = traces[index];
    for (const event of trace.events) {
      const attributes = event.attributes;
      if (!attributes) continue;
      for (const key in attributes) {
        const value = attributes[key];
        if (value === null || value === undefined || value === "" || !keys.has(key)) continue;
        let byStep = result.get(key);
        if (!byStep) result.set(key, byStep = new Map());
        let values = byStep.get(event.activity);
        if (!values) { byStep.set(event.activity, values = new Map()); last.set(values, new Map()); }
        const lastCase = last.get(values)!;
        if (lastCase.get(value) === index) continue;
        lastCase.set(value, index);
        values.set(value, (values.get(value) ?? 0) + 1);
      }
    }
  } });
  return result;
}

/**
 * Round LM-C87: the whole log's counts with its steps numbered as the filtered log numbers them. The server lists a log's
 * activities by how often they occur, so a filter that changes their order (cases of one region reject less) gave each
 * step the counts of another: "18% of these cases (59), 1.6% of all (14)".
 */
export function onSteps(counts: WholeLogCounts, from: readonly string[], to: readonly string[]): WholeLogCounts {
  if (to.length <= from.length && to.every((name, step) => from[step] === name)) return counts;
  const at = new Map(to.map((name, step) => [name, step])), steps: WholeLogCounts["steps"] = new Map();
  for (const [key, byStep] of counts.steps) steps.set(key, new Map([...byStep].flatMap(([step, values]) => { const now = at.get(from[step]); return now === undefined ? [] : [[now, values] as const]; })));
  return { ...counts, steps };
}

/**
 * Round LM-C168: the whole log's counts with its values named as the shown log names them. "Eli Park" merged into "Dana
 * Ruiz" beside a filter read 53% of these cases and 22% of all, those that were Dana Ruiz's before, and a value named anew
 * 0% of all. Where cases can hold several values, how many hold one of the merged ones is not known: left out.
 */
export function renamedCounts(counts: WholeLogCounts, { renameValues, renameResources }: FilterOptions): WholeLogCounts {
  const renames = new Map<string, [string, string][]>();
  for (const [key, from, to] of renameValues ?? []) { const own = renames.get(key); if (own) own.push([from, to]); else renames.set(key, [[from, to]]); }
  if (renameResources?.length) renames.set(OWNER_KEY, renameResources);
  if (!renames.size) return counts;
  const columns = new Map(counts.columns), steps = new Map(counts.steps);
  for (const [key, pairs] of renames) {
    const names = new Map(cleanRenames(pairs));
    const named = (values: ReadonlyMap<string, number>, perCase: boolean) => {
      const out = new Map<string, number>(), unknown = new Set<string>();
      for (const [value, cases] of values) { const now = names.get(value) ?? value, before = out.get(now); if (before !== undefined && !perCase) unknown.add(now); out.set(now, (before ?? 0) + cases); }
      for (const value of unknown) out.delete(value);
      return out;
    };
    for (const id of [`case:${key}`, `event:${key}`]) { const column = columns.get(id); if (column) columns.set(id, { ...column, values: named(column.values, column.perCase) }); }
    const byStep = steps.get(key);
    if (byStep) steps.set(key, new Map([...byStep].map(([step, values]) => [step, named(values, false)])));
  }
  return { ...counts, columns, steps };
}

/** The whole log's counts, from its cases and their breakdowns (as the unfiltered panel has them). */
export function wholeLogCounts(traces: readonly Trace[], breakdowns: readonly AttributeBreakdown[]): WholeLogCounts {
  return wholly(wholeLogCountSlices(traces, breakdowns));
}

/** Round LM-C33: `wholeLogCounts` in slices (see slices.ts). */
export function* wholeLogCountSlices(traces: readonly Trace[], breakdowns: readonly AttributeBreakdown[]): Slices<WholeLogCounts> {
  const columns: WholeLogCounts["columns"] = new Map();
  const perCase = new Map(breakdowns.map((entry) => [`${entry.level}:${entry.key}`, entry.perCase]));
  const column = (id: string) => {
    let found = columns.get(id);
    if (!found) columns.set(id, found = { perCase: perCase.get(id) ?? false, values: new Map() });
    return found;
  };
  const add = (target: { values: Map<string, number> }, value: string) => target.values.set(value, (target.values.get(value) ?? 0) + 1);
  // Round LM-C19: each event column remembers the case it last counted, that case's first value and any
  // other values it had, so a value is counted once per case without a map of each case's values.
  type State = { target: { values: Map<string, number> }; caseIndex: number; first: string; others: Set<string> | null };
  /** Counts a value once a case. */
  const countIn = (state: State, index: number, value: string) => {
    if (state.caseIndex !== index) { state.caseIndex = index; state.first = value; state.others = null; add(state.target, value); }
    else if (value !== state.first) {
      if (state.others === null) state.others = new Set();
      else if (state.others.has(value)) return;
      state.others.add(value); add(state.target, value);
    }
  };
  // Round NM: a column whose values are numbered (event-codes.ts) is counted by its numbers below, not by name and text.
  const numbered = keptCodes(traces);
  const states = new Map<string, State | null>(), placedKeys: string[] = [], placed: (State | null)[] = [];
  yield* inChunks(traces.length, (from, to) => {
    for (let index = from; index < to; index++) {
    const trace = traces[index];
    if (trace.attributes) for (const key in trace.attributes) {
      const value = trace.attributes[key];
      if (value === null || value === undefined || value === "" || key === "concept:name") continue;
      add(column(`case:${key}`), value);
    }
    // Round NT: of a big log only the columns that are not numbered, and those where the event has values of its own.
    if (trace instanceof LeanTrace) { trace.log.eachOwn(trace.index, (at, own) => {
      for (const { key, column: read } of own) {
        if (numbered?.has(key)) continue;
        let state = states.get(key);
        if (state && state.target.values.size > WHOLE_VALUES) continue;
        const value = read.at(at);
        if (!value) continue;
        if (!state) states.set(key, state = { target: column(`event:${key}`), caseIndex: -1, first: "", others: null });
        countIn(state, index, value);
      }
    }); continue; }
    for (const event of trace.events) {
      const attributes = event.attributes;
      let place = -1;
      if (attributes) for (const key in attributes) {
        place++;
        if (placedKeys[place] === key && placed[place] === null) continue;
        const value = attributes[key];
        if (value === null || value === undefined || value === "") continue;
        let state = placed[place];
        if (placedKeys[place] !== key) {
          const known = states.get(key);
          if (known !== undefined) state = known; else states.set(key, state = numbered?.has(key) ? null : { target: column(`event:${key}`), caseIndex: -1, first: "", others: null });
          placedKeys[place] = key; placed[place] = state;
        }
        if (state === null) continue;
        // Not kept: what else it holds need not be counted.
        if (state.target.values.size > WHOLE_VALUES) continue;
        countIn(state, index, value);
      }
    }
  } });
  for (const [id, column] of columns) if (column.values.size > WHOLE_VALUES) columns.delete(id);
  const inCases = new Set(breakdowns.filter((entry) => entry.level === "event" && entry.perCase).map((entry) => entry.key)), byStep = new Map<string, Map<number, Map<string, number>>>();
  if (numbered) for (const key of numbered.keys()) {
    yield;
    const found = numberedCounts(codedEvents(traces, [key])!, key, !inCases.has(key));
    if (found.values.size) columns.set(`event:${key}`, { perCase: perCase.get(`event:${key}`) ?? false, values: found.values });
    if (found.steps) byStep.set(key, found.steps);
  }
  const varying = new Set(breakdowns.filter((entry) => entry.level === "event" && !entry.perCase && columns.has(`event:${entry.key}`)).map((entry) => entry.key));
  const due: WholeLogCounts["due"] = new Map();
  for (const entry of breakdowns) {
    if (!entry.dates) continue;
    yield;
    const rows = dueDateRows(traces, entry);
    if (rows) due.set(`${entry.level}:${entry.key}`, { by: rows[0].cases, after: rows[1].cases });
  }
  const lists = new Map(breakdowns.flatMap((entry) => entry.list ? [[`${entry.level}:${entry.key}`, entry.list.separator] as const] : []));
  const steps: WholeLogCounts["steps"] = new Map(), others = new Set<string>();
  for (const key of varying) { const found = byStep.get(key); if (found) steps.set(key, found); else others.add(key); }
  for (const [key, found] of yield* stepCounts(traces, others)) steps.set(key, found);
  return { cases: traces.length, columns, steps, due, lists };
}

/** Numbers for each step and value, up to which a column's values are counted by step in one array. */
const STEP_CELLS = 4_000_000;
/** Cases per value of a numbered column, and (`apart`) per value on each step; null steps where there are too many of both. */
function numberedCounts({ starts, steps, width, columns }: EventCodes, key: string, apart: boolean): { values: Map<string, number>; steps: Map<number, Map<string, number>> | null } {
  const { codes, texts } = columns.get(key)!, size = texts.length + 1, wide = apart && width * size <= STEP_CELLS;
  // The case each was last counted in, counted from 1.
  const cases = new Int32Array(size), last = new Int32Array(size), onStep = new Int32Array(wide ? width * size : 0), lastOnStep = new Int32Array(onStep.length);
  for (let c = 1; c < starts.length; c++) for (let e = starts[c - 1]; e < starts[c]; e++) {
    const code = codes[e];
    if (code === 0) continue;
    if (last[code] !== c) { last[code] = c; cases[code]++; }
    if (!wide) continue;
    const cell = steps[e] * size + code;
    if (lastOnStep[cell] !== c) { lastOnStep[cell] = c; onStep[cell]++; }
  }
  const counted = (of: Int32Array, from: number) => { const values = new Map<string, number>(); for (let code = 1; code < size; code++) if (of[from + code]) values.set(texts[code - 1], of[from + code]); return values; };
  const byStep = wide ? new Map<number, Map<string, number>>() : null;
  if (byStep) for (let step = 0; step < width; step++) { const values = counted(onStep, step * size); if (values.size) byStep.set(step, values); }
  return { values: counted(cases, 0), steps: byStep };
}

/**
 * The whole log's cases with a row's value (on its step, when read for one),
 * or null when it cannot be said exactly: a range or a period of a column
 * that changes within cases, a column not kept, or a value merged from several.
 * Round SL: of a range what its name says, unless `asShown`: the orders of a filter ended at 2,100, and "400 or more" were those up to there of the whole log.
 */
export function wholeCases(whole: WholeLogCounts, entry: Pick<AttributeBreakdown, "key" | "level" | "datePeriod">, row: AttributeValueRow, step: number | null = null, asShown = false): number | null {
  const id = `${entry.level}:${entry.key}`;
  if (row.picked) {
    const due = whole.due.get(id);
    return due && (row.value === "by" || row.value === "after") ? due[row.value] : null;
  }
  const column = whole.columns.get(id);
  if (!column) return null;
  if (step !== null) {
    if (row.band || row.period || row.item) return null;
    return whole.steps.get(entry.key)?.get(step)?.get(row.value) ?? null;
  }
  // Round LM-C61: an item sums the values holding it (each case holds one list when the column is one per case).
  if (row.item) {
    if (!column.perCase) return null;
    let sum = 0;
    for (const [value, cases] of column.values) if (listParts(value, row.item.separator).includes(row.value)) sum += cases;
    return sum;
  }
  if (!row.band && !row.period) return column.values.get(row.value) ?? null;
  // A range or a period sums its values: exact only when each case has one.
  if (!column.perCase) return null;
  let sum = 0;
  if (row.band) {
    const { min = -Infinity, max = Infinity } = asShown ? row.band : bandLimits(row.band, row.label), below = asShown || max === Infinity ? undefined : row.band.below;
    for (const [value, cases] of column.values) {
      const text = value.trim();
      if (!NUMBER.test(text)) continue;
      const number = Number(text);
      if (number >= min && (below === undefined ? number <= max : number < below)) sum += cases;
    }
    return sum;
  }
  const period = entry.datePeriod ?? "month";
  const texts = [...column.values.keys()];
  const dayFirst = dayFirstDates(texts);
  for (const [value, cases] of column.values) {
    // Round LM-C66: the fillers are a row of their own.
    const filler = fillerDate(value, dayFirst), at = filler ? null : dateMonth(value, dayFirst);
    if (row.value === "none" ? filler : at && datePeriodLabel(at.year, at.month, period) === row.label) sum += cases;
  }
  return sum;
}

/** Round LM-C18: a value that is notably more (or less) common among the cases shown than among all cases. */
export interface StandOut {
  key: string;
  level: "case" | "event";
  /** The step the value was read on, by index (and name in `label`). */
  step: number | null;
  /** "Team “Risk” on “Approve”". */
  label: string;
  /** The value (or the range's or period's label). */
  value: string;
  cases: number;
  share: number;
  wholeCases: number;
  wholeShare: number;
  /** Round LM-C20: the row a Keep in the stand-out's line sends. */
  row: AttributeValueRow;
}

/** Round LM-C20: a value read on one step, as a row a Keep can send. */
const stepRow = (value: string, cases: number): AttributeValueRow => ({ label: value, value, cases, events: 0, median: null, mean: null });

/**
 * Round LM-C18: the values whose share of the cases shown differs most from
 * their share of all cases (by at least 5 points, on at least 5 cases, and
 * beyond chance: three standard errors of a sample of that size), more
 * common first. Values every case shown has (the value kept) are left out,
 * and (round LM-C171) of the columns the filters name, `filters` in words,
 * those that none or all of the other cases have: "Hub “York”: 41% of these
 * cases, 0% of the other 407" once some cases of Hub “Hull” are left out.
 */
export function standOuts(traces: readonly Trace[], breakdowns: readonly AttributeBreakdown[], whole: WholeLogCounts, activities: readonly string[], limit = 5, filters: readonly string[] = []): StandOut[] {
  return wholly(standOutSlices(traces, breakdowns, whole, activities, limit, filters));
}

/**
 * Round LM-C61: whether the `total` cases shown are exactly those of the whole log holding one of the list's items, or not holding it.
 * Round LM-C193: or some of them, another filter beside it ("laptop" in Berlin): each case shown holds the item, or, where the
 * filters name the column, none does.
 */
function listFiltered(entry: AttributeBreakdown, values: ReadonlyMap<string, number>, total: number, wholeTotal: number, filtered: boolean): boolean {
  const { separator } = entry.list!;
  const wholeOf = new Map<string, number>();
  for (const [value, cases] of values) for (const item of listParts(value, separator)) wholeOf.set(item, (wholeOf.get(item) ?? 0) + cases);
  const here = new Map(entry.values.map((row) => [row.value, row.cases]));
  for (const [item, cases] of wholeOf) {
    if (here.get(item) === total && cases < wholeTotal) return true;
    if (!here.has(item) && !entry.more && (filtered || cases === wholeTotal - total)) return true;
  }
  return false;
}

const valueWords = (row: AttributeValueRow) => row.band ? bandWords(row.label) : row.period ? `in ${row.label}` : row.item ? `holding “${row.label}”` : `“${row.label}”`;

/**
 * Round SI: what all cases shown have in common that not all of the log do ("amount_class “High”"). `standOuts` leaves it out, and of the 7,038 large accounts
 * that were kept from a line of "In short" the page said that no value is notably more common in them.
 */
export function sharedByAll(breakdowns: readonly AttributeBreakdown[], whole: WholeLogCounts, total: number): { label: string; wholeShare: number }[] {
  if (total === 0 || whole.cases <= total) return [];
  return breakdowns.flatMap((entry) => entry.level === "event" && !entry.perCase || entry.restates ? [] : entry.values.flatMap((row) => {
    const all = row.cases === total && !saysNothing(row.value) ? wholeCases(whole, entry, row) : null;
    return all !== null && all >= total && all <= (1 - LEAST_APART) * whole.cases ? [{ label: `${entry.key} ${valueWords(row)}`, wholeShare: all / whole.cases }] : [];
  }));
}
/** A share of the cases shown this far from that of the log is worth telling. */
const LEAST_APART = 0.05;

/** Round LM-C33: `standOuts` in slices (see slices.ts). */
export function* standOutSlices(traces: readonly Trace[], breakdowns: readonly AttributeBreakdown[], whole: WholeLogCounts, activities: readonly string[], limit = 5, filters: readonly string[] = []): Slices<StandOut[]> {
  const total = traces.length;
  if (total === 0 || whole.cases <= total) return [];
  let found: StandOut[] = [], looked = 0;
  const errorsOf = (wholeShare: number) => Math.sqrt((wholeShare * (1 - wholeShare)) / total);
  const consider = (key: string, level: "case" | "event", step: number | null, label: string, value: string, cases: number, wholeCount: number | null, row: AttributeValueRow) => {
    if (wholeCount === null || cases === total || wholeCount <= 0 || saysNothing(value)) return;
    looked++;
    const share = cases / total, wholeShare = Math.min(1, wholeCount / whole.cases);
    const gap = share - wholeShare;
    if (Math.abs(gap) < LEAST_APART || (gap > 0 && cases < 5)) return;
    if (Math.abs(gap) < 3 * errorsOf(wholeShare)) return;
    found.push({ key, level, step, label, value, cases, share, wholeCases: wholeCount, wholeShare, row });
  };
  // Round LM-C21: columns (and steps) whose values none of these cases has hold exactly the cases
  // left out: the filter left out (or kept) by that column. Its other values now hold all their cases
  // here, which says only that the filter worked ("Finance on Approve: 86% of these, 0% of the other
  // 894" once Risk's approvals are left out).
  const emptied = new Set<string>();
  const filteredBy = (id: string, values: Map<string, number> | undefined, here: (value: string) => boolean) => {
    if (!values) return;
    let gone = 0;
    for (const [value, cases] of values) if (!here(value)) gone += cases;
    if (gone > 0 && gone === whole.cases - total) emptied.add(id);
  };
  // Round LM-C188: the stage a move left tells which steps they take, no more (“from “Imaging failed” on “Imaging”: 38% of these cases, 0% of the others”).
  const saysMore = breakdowns.filter(({ restates }) => restates !== "step" && restates !== "path" && restates !== "code");
  for (const entry of saysMore) {
    yield;
    const column = whole.columns.get(`${entry.level}:${entry.key}`);
    if (column && column.perCase && entry.distinct < column.values.size && entry.values.length > 0 && !entry.values[0].band && !entry.values[0].period && !entry.list && !entry.more) {
      const present = new Set(entry.values.map((row) => row.value));
      filteredBy(`${entry.level}:${entry.key}:`, column.values, (value) => present.has(value));
    }
    // Round LM-C135: so do ranges and months of which every case of the log is shown ("Amount in 15,000 – 25,000: 29% of
    // these, 0% of the others" once 10,000 or more was kept).
    if (column?.perCase && entry.values.length > 0 && (entry.values[0].band || entry.values[0].period) && entry.values.reduce((sum, row) => sum + row.cases, 0) === total
      && entry.values.every((row) => wholeCases(whole, entry, row, null, true) === row.cases)) continue;
    // Round LM-C61: the cases shown are those holding one item (or holding it no longer): the filter was on this list,
    // and its other items are rarer (or more common) by that alone ("urgent" kept: fewer cases hold "backend").
    if (entry.list && column && column.perCase && listFiltered(entry, column.values, total, whole.cases, filters.some((text) => text.includes(`${entry.key} `)))) continue;
    for (const row of entry.values) consider(entry.key, entry.level, null, `${entry.key} ${valueWords(row)}`, row.band || row.period ? row.label : row.value, row.cases, wholeCases(whole, entry, row), row);
  }
  // Each step of a column that changes within cases (which team did Approve).
  const varying = new Set(saysMore.filter((entry) => entry.level === "event" && !entry.perCase && whole.steps.has(entry.key)).map((entry) => entry.key));
  for (const [key, bySteps] of yield* stepCounts(traces, varying)) for (const [step, values] of bySteps) {
    const name = activities[step] ?? `step ${step + 1}`;
    // Too many values on a step to be read (an id per event) are not compared.
    if (values.size > LISTED_WHOLE) continue;
    const wholeValues = whole.steps.get(key)?.get(step);
    if (wholeValues && values.size < wholeValues.size) filteredBy(`event:${key}:${step}`, wholeValues, (value) => values.has(value));
    for (const [value, cases] of values) consider(key, "event", step, `${key} “${value}” on “${name}”`, value, cases, whole.steps.get(key)?.get(step)?.get(value) ?? 0, stepRow(value, cases));
  }
  // Round LM-C78: beyond chance among as many values as were looked at.
  found = found.filter((item) => Math.abs(item.share - item.wholeShare) >= errorsAmong(looked) * errorsOf(item.wholeShare));
  // Round SL: "Net value under 100", "100 – 150", "150 – 220" and "220 – 400" more often and "400 or more" less took all five lines: these cases are those under 400.
  for (const entry of saysMore) {
    if (!(entry.perCase || entry.level === "case") || !entry.values.some((row) => row.band || row.period)) continue;
    let run: StandOut[] = [];
    const close = () => {
      if (run.length > 1) {
        const sum = (of: (item: StandOut) => number) => run.reduce((all, item) => all + of(item), 0), cases = sum((item) => item.cases), wholeOnes = sum((item) => item.wholeCases);
        const row = oneRow(entry, run.map((item) => item.row), { cases, events: sum((item) => item.row.events), median: null, mean: null });
        const one: StandOut = { ...run[0], label: `${entry.key} ${valueWords(row)}`, value: row.label, cases, share: cases / total, wholeCases: wholeOnes, wholeShare: Math.min(1, wholeOnes / whole.cases), row };
        // All ranges there are, as one, say nothing.
        if (cases < total) found = [...found.filter((item) => !run.includes(item)), one];
      }
      run = [];
    };
    for (const row of entry.values) {
      const item = row.band || row.period ? found.find((other) => other.row === row) : undefined;
      if (!item || run.length && !(run[0].share > run[0].wholeShare === item.share > item.wholeShare && !run[0].row.band === !row.band)) close();
      if (item) run.push(item);
    }
    close();
  }
  // A value written on one step only ("Risk" approves, nothing else) is named once, with its step.
  const onStep = new Set(found.filter((item) => item.step !== null).map((item) => `${item.key}\u0000${item.value}\u0000${item.cases}\u0000${item.wholeCases}`));
  // Round LM-C20: two values that split the cases between them (Risk or Finance approves every order)
  // say one thing: the more common one is named, the other left out.
  const complement = (item: StandOut) => item.share < item.wholeShare && found.some((other) => other !== item && other.key === item.key && other.level === item.level
    && other.step === item.step && other.share > other.wholeShare && other.cases + item.cases === total && other.wholeCases + item.wholeCases === whole.cases);
  const leftOver = (item: StandOut) => item.cases === item.wholeCases && emptied.has(`${item.level}:${item.key}:${item.step ?? ""}`);
  const named = (item: StandOut) => (item.wholeCases === item.cases || item.wholeCases - item.cases === whole.cases - total) && filters.some((text) => text.includes(`${item.key} “`)) || filters.some((text) => keepsRange(text, item.key) || conditionOn(text, item.key));
  const told = found
    .filter((item) => (item.step !== null || item.level !== "event" || !onStep.has(`${item.key}\u0000${item.value}\u0000${item.cases}\u0000${item.wholeCases}`)) && !complement(item) && !leftOver(item) && !named(item))
    .sort((a, b) => Math.abs(b.share - b.wholeShare) - Math.abs(a.share - a.wholeShare) || b.cases - a.cases || (a.label < b.label ? -1 : 1));
  // Round SL: two of a column before a third of any: three branches and two ranges of the cost took the five lines there are.
  const nth = new Map<StandOut, number>(), ofColumn = new Map<string, number>();
  for (const item of told) { const at = ofColumn.get(`${item.key}:${item.step ?? ""}`) ?? 0; nth.set(item, at); ofColumn.set(`${item.key}:${item.step ?? ""}`, at + 1); }
  return [...told.filter((item) => nth.get(item)! < 2), ...told.filter((item) => nth.get(item)! >= 2)]
    .slice(0, limit)
    .sort((a, b) => Number(b.share > b.wholeShare) - Number(a.share > a.wholeShare) || Math.abs(b.share - b.wholeShare) - Math.abs(a.share - a.wholeShare));
}

/**
 * Round LM-C19: a value's cases among the log's other cases (those the
 * filters left out): the whole log's minus those shown, when the cases shown
 * are part of the log as opened (else null: a filter that trims events can
 * leave a case without the value it had).
 */
export function otherCases(cases: number, wholeCases: number, total: number, wholeTotal: number): { cases: number; of: number } | null {
  const of = wholeTotal - total, rest = wholeCases - cases;
  return of > 0 && rest >= 0 && rest <= of ? { cases: rest, of } : null;
}

/** Round LM-C19: a value whose cases typically take notably longer (or shorter) than the other cases shown. */
export interface DurationStandOut {
  key: string;
  level: "case" | "event";
  /** The step the value was read on (a column that changes within cases), by index. */
  step: number | null;
  /** "Team “Risk” on “Approve”". */
  label: string;
  value: string;
  /** Cases with the value, and their median duration (seconds). */
  cases: number;
  median: number;
  /** The other cases with a duration, and their median duration. */
  others: number;
  othersMedian: number;
  /** Round LM-C20: the row a Keep in the stand-out's line sends. */
  row: AttributeValueRow;
  /**
   * Round LM-C21: the other cases are only those with the step too (a value
   * on a step some cases skip: "with “Escalate”") or with the column (one
   * only some cases carry: "with a reason"), so a rare step's cases are not
   * named only for going through it.
   */
  among?: string;
  /** Round LM-C21: other columns with the same cases and durations, named once in this line. */
  also?: string[];
  /** Round LM-C120: the value of another column with which nearly all of the difference lies. */
  /** Round LM-C167: the typical times with the other numbers of the column, where they go up or down with them. */
  numbers?: readonly OtherNumber<DurationStandOut>[];
  /** Round LM-C167: compared are only the cases that get to the end, in a log that cases leave off in along the way. */
  reached?: true;
  within?: PlacedTimes;
  /** Round LM-C177: they only take longer or shorter as more, or fewer, of them end this way (ended-otherwise.ts). */
  ends?: EndedOtherwise;
}

/** The q-quantile of a sorted array (the median as `median` reads it). */
const quantile = (sorted: ArrayLike<number>, q: number) => {
  if (q === 0.5) return median(sorted)!;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * q)))];
};

/**
 * Quartiles of the durations in `all` that are not in `part` (both sorted;
 * `part` is a sub-multiset of `all`): the other cases' typical duration
 * without sorting them again.
 */
function othersQuartiles(all: Float64Array, part: Float64Array): [number, number, number] | null {
  const size = all.length - part.length;
  if (size <= 0) return null;
  const want = [Math.round((size - 1) * 0.25), Math.floor((size - 1) / 2), Math.ceil((size - 1) / 2), Math.round((size - 1) * 0.75)];
  // Round NA: found by halving, not by walking through all of them for each value looked at: the first time that, with
  // those below it, has more than `rank` others.
  const found = want.map((rank) => {
    let low = 0, high = all.length - 1;
    while (low < high) { const mid = (low + high) >> 1; if (upTo(all, all[mid]) - upTo(part, all[mid]) > rank) high = mid; else low = mid + 1; }
    return all[low];
  });
  return [found[0], (found[1] + found[2]) / 2, found[3]];
}

/** How many of `sorted` are at most `value`. */
function upTo(sorted: Float64Array, value: number): number {
  let low = 0, high = sorted.length;
  while (low < high) { const mid = (low + high) >> 1; if (sorted[mid] <= value) low = mid + 1; else high = mid; }
  return low;
}

/** Cases a value needs (and the other cases) before its typical duration is compared. */
export const DURATION_CASES = 10;

/**
 * The typical times of `part` against those of the rest of `all` (both
 * sorted; `part` a sub-multiset of `all`): their medians when 10 % or more
 * apart, at least `least` seconds (leastGap, for durations), and beyond chance (three standard errors of the
 * two medians, from their spreads, and by Mood's test; more among many looked at, chance.ts); else null.
 */
export function compareMedians(all: Float64Array, part: Float64Array | undefined, least: number, spreads = true, looked = 1): { cases: number; median: number; others: number; othersMedian: number } | null {
  if (!part || part.length < DURATION_CASES || all.length - part.length < DURATION_CASES) return null;
  const others = othersQuartiles(all, part);
  if (!others) return null;
  const valueMedian = median(part)!, othersMedian = others[1];
  const gap = valueMedian - othersMedian, rank = () => rankScore(all, part) * Math.sign(gap);
  if (Math.abs(gap) < least || Math.abs(gap) < 0.1 * Math.max(valueMedian, othersMedian)) return null;
  // Round LM-C22: steps go by Mood's test alone (a rare step's cases spread over weeks, yet nearly all lie above the typical case).
  if (!spreads) return { cases: part.length, median: valueMedian, others: all.length - part.length, othersMedian };
  const spread = (q1: number, q3: number, size: number) => 1.2533 * ((q3 - q1) / 1.349) / Math.sqrt(size);
  const error = Math.hypot(spread(quantile(part, 0.25), quantile(part, 0.75), part.length), spread(others[0], others[2], all.length - part.length));
  // Round LM-C211: the theses of one professor of four took 28 days to mark, the others' 11, and nothing was said: 25 times that lie
  // between 12 and 70 days leave their middle one uncertain, though nearly all of them stand above the others'.
  if (Math.abs(gap) < errorsAmong(looked) * error && !(Math.abs(gap) >= UNSURE * error && rank() >= Math.max(SURELY, errorsAmong(2 * looked)))) return null;
  // Round LM-C137: office hours part the waits into those within a day and those over a night, and a middle one that lies
  // between the two jumps by 16 hours on a few cases: of staff dealt the cases at random every second log called somebody slow.
  if (!apartInOrder(all, part, looked)) return null;
  if (rank() < RANKED) return null;
  if (betweenHeaps(all, part, valueMedian, othersMedian)) return null;
  return { cases: part.length, median: valueMedian, others: all.length - part.length, othersMedian };
}

/** How many times one middle time is the other, and how little further up than the others' the times of a value lie, for the two to be no more than on two sides of a gap. */
const HEAPS_APART = 20, HARDLY_FURTHER = 0.1;
/**
 * Round LM-C317: mails are over within seconds, or hours later where they are opened. 44% of those to one domain were, 53% of the
 * others: "typically 5 seconds, the others 1.2 hours", though they were as quick, opened or not. Where the times come in two heaps, and the
 * middle ones lie in one each by a few cases, they say how many do a step, which is told as that. Only where one is seconds beside hours: that callers who
 * speak Spanish wait 16 hours for a call back, the others 2.8, is one and the same step, over the night or not.
 */
function betweenHeaps(all: Float64Array, part: Float64Array, own: number, others: number): boolean {
  return Math.max(own, others) >= HEAPS_APART * Math.min(own, others) && placesOf(all, part).further < HARDLY_FURTHER;
}

/** How far, in standard errors, a value's times must also lie from the others' all in all. */
const RANKED = 3;
/** Round LM-C211: how far for them to do where their middle one is as uncertain as this. */
const SURELY = 4, UNSURE = 2;
/**
 * Round LM-C143: how much further up in order the times of `part` stand than the others (both sorted, equal ones sharing
 * their place), in standard errors. Cases done in office hours take one day, two or three and few of them two and a half:
 * a middle one that falls on the near side of such a gap read "3.1 days, the others 4", though the quicker and the slower
 * half of both took the same.
 */
const rankScore = (all: Float64Array, part: Float64Array): number => placesOf(all, part).score;
/** Round LM-C317: with it how much oftener than every second time one of `part` takes longer than one of the others, or less long. */
function placesOf(all: Float64Array, part: Float64Array): { score: number; further: number } {
  const size = part.length, rest = all.length - size;
  let places = 0, tied = 0;
  for (let at = 0, own = 0; own < size && at < all.length;) {
    if (all[at] < part[own]) { at++; continue; }
    let to = at + 1, held = own;
    while (to < all.length && all[to] === part[own]) to++;
    while (held < size && part[held] === part[own]) held++;
    places += (held - own) * (at + to + 1) / 2;
    if (to - at > 1) tied += (to - at) ** 3 - (to - at);
    at = to; own = held;
  }
  const error = Math.sqrt(size * rest / 12 * (all.length + 1 - tied / (all.length * (all.length - 1))));
  const over = places - size * (all.length + 1) / 2;
  return { score: error > 0 ? over / error : 0, further: Math.abs(over) / (size * rest) };
}

/** Round LM-C20: the sorted values of `all` without those of `part` (a sorted sub-multiset of it). */
function without(all: Float64Array, part: Float64Array): Float64Array {
  const result = new Float64Array(all.length - part.length);
  let j = 0, k = 0;
  for (let i = 0; i < all.length; i++) {
    if (j < part.length && all[i] === part[j]) { j++; continue; }
    if (k < result.length) result[k++] = all[i];
  }
  return result;
}

/** Whether each of `part`, sorted, is one of `all` for itself. */
function allWithin(all: Float64Array, part: Float64Array): boolean {
  let j = 0;
  for (let i = 0; i < all.length && j < part.length; i++) if (all[i] === part[j]) j++;
  return j === part.length;
}

type Compared = { key: string; level: "case" | "event"; step: number | null; median: number; othersMedian: number; row?: AttributeValueRow };

/**
 * Round LM-C20: the values that stand out only because another value of the
 * same column (on the same step) does: when Risk holds the orders it
 * approves, Finance and Back office approvals look quick beside them. Within
 * each column (and step, and side of it), the value with the widest gap
 * leads; one on the other side is kept only if it still differs, the same
 * way, from the cases left once the leader's are set aside. Only for values no two of
 * which a case can share (`disjoint`).
 */
function withoutEchoes<T extends Compared>(least: number, found: T[], group: (item: T) => string, parts: ReadonlyMap<T, Float64Array>, allOf: (item: T) => Float64Array, disjoint: (item: T) => boolean): T[] {
  const gap = (item: T) => item.median - item.othersMedian;
  const leads = new Map<string, T>();
  // Round LM-C21: of two gaps within 5 % of each other, the one Mood's test puts further apart leads
  // (in working hours, Partner's 8.0 h against 4.0 h and Phone's 4.0 h against 8.0 h are one gap).
  const score = (item: T) => { const part = parts.get(item); return part ? moodScore(allOf(item), part) : 0; };
  // Round LM-C115: values that hold over half the cases between them are the usual, not the exception: those on the other side lead.
  const held = new Map<string, number>(), values = new Map<string, number>(), side = (item: T, sign = Math.sign(gap(item))) => `${group(item)}\u0000${sign}`;
  for (const item of found) if (disjoint(item)) { held.set(side(item), (held.get(side(item)) ?? 0) + (parts.get(item)?.length ?? 0)); values.set(side(item), (values.get(side(item)) ?? 0) + 1); }
  // Round LM-C248: but one value that takes longer than several others is one thing to say, however many cases have it: patients for "Medicine", half of all, wait
  // 3.6 hours for a bed, those for "Surgery" and "Cardiology" an hour. Both were called quick for how long they take, and nothing was said of the wait.
  const oneSlow = (item: T) => gap(item) > 0 && !item.row?.band && values.get(side(item)) === 1 && (values.get(side(item, -1)) ?? 0) > 1;
  const usual = (item: T) => (held.get(side(item)) ?? 0) > allOf(item).length / 2 && held.has(side(item, -Math.sign(gap(item)))) && !oneSlow(item);
  for (const item of found) {
    if (!disjoint(item) || usual(item)) continue;
    const lead = leads.get(group(item));
    const size = Math.abs(gap(item)), leadSize = lead ? Math.abs(gap(lead)) : 0;
    if (!lead || (Math.abs(size - leadSize) <= 0.05 * Math.max(size, leadSize) ? score(item) > score(lead) : size > leadSize)) leads.set(group(item), item);
  }
  // Round PA: what is left without the leader's side is the same for all on the other: of 280 charging sites it was put together anew for each, 14 s of work.
  const left = new Map<T, { of: Float64Array; rest: Float64Array }>();
  const leftBeside = (lead: T, of: Float64Array, leadPart: Float64Array): Float64Array => {
    const known = left.get(lead);
    if (known?.of === of) return known.rest;
    let rest = without(of, leadPart);
    for (const other of found) if (other !== lead && disjoint(other) && side(other) === side(lead) && parts.has(other)) rest = without(rest, parts.get(other)!);
    left.set(lead, { of, rest });
    return rest;
  };
  return found.filter((item) => {
    const lead = disjoint(item) ? leads.get(group(item)) : undefined;
    if (!lead || lead === item || Math.sign(gap(lead)) === Math.sign(gap(item))) return true;
    const part = parts.get(item), leadPart = parts.get(lead);
    if (!part || !leadPart) return true;
    // Round LM-C115: and those that stand out as the leader does: claims of 700 – 1,000 waited no longer than any other once both ranges a robot approves were set aside.
    const rest = leftBeside(lead, allOf(item), leadPart);
    // Still apart from the rest, and on the same side of it.
    const again = apartInOrder(rest, part) ? compareMedians(rest, part, least) : null;
    return again !== null && Math.sign(again.median - again.othersMedian) === Math.sign(gap(item));
  });
}

/**
 * Round LM-C19: the values whose cases typically take notably longer or
 * shorter than the other cases shown (median duration 10 % or more apart, at
 * least what leastGap says, beyond chance: three standard errors of the two medians,
 * from their spreads), longest gaps first, longer before shorter. Columns that
 * change within cases are read per step ("Team “Risk” on “Approve”"); a value
 * written on one step only is named once, with its step.
 */
export function durationStandOuts(traces: readonly Trace[], breakdowns: readonly AttributeBreakdown[], activities: readonly string[], limit = 5, measure: SpanMeasure = calendar): DurationStandOut[] {
  return wholly(durationStandOutSlices(traces, breakdowns, activities, limit, measure));
}

/** Round LM-C208: whether the months of a date column (one date a case) only say when the cases started. */
export function monthsOfStart(traces: readonly Trace[], entry: AttributeBreakdown): boolean {
  if (!entry.dates || !(entry.level === "case" || entry.perCase) || !entry.values.length) return false;
  const source = logStartSource(traces), place = new Map(entry.values.flatMap(({ period }, at) => (period?.members ?? []).map((value): [string, number] => [value, at]))), valueOf = caseValues(traces, entry);
  return tellsWhenStarted(traces.length, (index) => place.get(valueOf(index) ?? "") ?? -1, (index) => caseSpan(traces[index], source)?.first ?? NaN);
}

/** Round LM-C33: `durationStandOuts` in slices (see slices.ts). */
export function* durationStandOutSlices(traces: readonly Trace[], columns: readonly AttributeBreakdown[], activities: readonly string[], limit = 5, measure: SpanMeasure = calendar, running?: () => Slices<ReadonlySet<string>>, leftOff?: () => Slices<ReadonlySet<string> | null>): Slices<DurationStandOut[]> {
  // Round LM-C206: what a case was billed follows from what was done in it, which its steps tell. How long a high bill waits to be paid is told by the waits.
  const breakdowns = withoutInTime(tellingColumns(columns), traces.length).filter((entry) => !givenAtTheEnd(traces, entry) && !paidForSteps(traces, entry));
  const marks = yield* marksSlices(traces, breakdowns);
  const durationsOf = yield* caseDurations(traces, measure);
  const all = ascending(durationsOf.filter((value): value is number => value !== null));
  if (all.length < 2 * DURATION_CASES) return [];
  const found: DurationStandOut[] = [];
  const parts = new Map<DurationStandOut, Float64Array>();
  const bases = new Map<DurationStandOut, Float64Array>();
  // Round LM-C78: every value is gathered before the first is told, so that the bar knows how many there are.
  const looked: { item: Omit<DurationStandOut, keyof NonNullable<ReturnType<typeof compareMedians>>>; part: Float64Array; base: Float64Array }[] = [];
  const consider = (key: string, level: "case" | "event", step: number | null, label: string, value: string, part: Float64Array | undefined, row: AttributeValueRow, base = all, among?: string) => {
    if (part && !saysNothing(value) && comparable(base.length, part.length)) looked.push({ item: { key, level, step, label, value, row, ...(base !== all && among ? { among } : {}) }, part, base });
  };
  const valueWords = (row: AttributeValueRow) => row.band ? bandWords(row.label) : row.period ? `in ${row.label}` : row.item ? `holding “${row.label}”` : `“${row.label}”`;
  for (const entry of breakdowns) {
    yield;
    // Round OQ: nor a date written anew on each step (a payment's "Value date" beside its "Booking date"): the longer an account is open, the more months it has one in.
    if (entry.dates && entry.level === "event" && !entry.perCase) continue;
    // Round LM-C278: nor what is due in October and November: when the cases came is told by the months, and how many are late by the deadline itself.
    if (entry.dates && deadlineName(entry.key)) continue;
    // Round LM-C21: a column only some cases carry (one value per case, every value listed) is read
    // against the other cases that carry it.
    let base = all;
    // Round LM-C61: a list column's items share cases: read against all cases.
    // Round LM-C218: unless it knows a single value, on a step most cases do without it ("Blocked": yes): the others are those without.
    // Round LM-C306: "ARM “Screen Failure”" is the step "SCREEN FAILURE" by another name, and how its cases end. The other arms are held against each other.
    const steps = entry.numeric || entry.dates || entry.list || !(entry.level === "case" || entry.perCase) ? null : yield* stepValues(traces, entry.values, activities, caseValues(traces, entry));
    const alone = entry.level === "event" && entry.distinct === 1 && marks.get(entry.key)?.usualSteps === true;
    if (!alone && (entry.level === "case" || entry.perCase) && !entry.more && !entry.list && entry.values.length > 0 && (entry.cases < all.length || entry.values.some((row) => saysNothing(row.value)) || steps?.size)) {
      // Round LM-C74: nor the cases whose value stands for none ("EMPTY"): every other value was told beside them.
      const lists = entry.values.filter((row) => !saysNothing(row.value) && !steps?.has(row.value)).map((row) => rowDurations.get(row) ?? new Float64Array());
      const size = lists.reduce((sum, list) => sum + list.length, 0);
      if (size < all.length) {
        const merged = new Float64Array(size);
        let at = 0;
        for (const list of lists) { merged.set(list, at); at += list.length; }
        base = inOrder(merged);
      }
    }
    // Round OO: nor of one that changes within cases and that some have no value of (an assignee in a change history, there once it was changed).
    // Round OS: nor of one with more values than are listed (the batch a payment was settled in: the others were declined, and none of theirs was).
    if (!alone && base === all && entry.level === "event" && (!entry.perCase || entry.more) && !entry.list && entry.cases < traces.length && entry.values.filter((row) => !saysNothing(row.value)).length > 1) base = yield* casesHolding(traces, entry.key, durationsOf);
    for (const row of entry.values) if (!steps?.has(row.value)) consider(entry.key, entry.level, null, `${entry.key} ${valueWords(row)}`, row.band || row.period ? row.label : row.value, rowDurations.get(row), row, base, `with ${withArticle(entry.key)}`);
  }
  // Each step of a column that changes within cases (which team did Approve), in one pass over the events.
  const varying = new Set(breakdowns.filter((entry) => entry.level === "event" && !entry.perCase && entry.values.length > 0 && !entry.values[0].band && !entry.values[0].period && !entry.list).map((entry) => entry.key));
  const counted = yield* stepDurations(traces, varying, measure), valuedOnly = yield* casesWithValue(traces, counted, durationsOf), { byKey, withStep } = counted;
  for (const [key, bySteps] of byKey) for (const [step, values] of bySteps) {
    yield;
    if (values.size > LISTED_WHOLE) continue;
    const name = activities[step] ?? `step ${step + 1}`;
    // Round LM-C21: against the other cases with the step (all of them when every case has it).
    const stepCases = withStep.get(step);
    // Round OO: and with a value of the column there, where only some have one.
    const valued = valuedOnly.get(key)?.get(step), base = valued ?? (stepCases && stepCases.length < all.length ? ascending(stepCases) : all);
    for (const [value, durations] of [...values].sort((a, b) => b[1].length - a[1].length)) {
      consider(key, "event", step, `${key} “${value}” on “${name}”`, value, ascending(durations), stepRow(value, durations.length), base, `with ${valued ? `${withArticle(key)} on ` : ""}“${name}”`);
    }
  }
  // Round LM-C186: a case of a single step takes no time, and one side being mostly of those says how far its cases get, not how
  // long they take: "Referral takes longer: 5.2 days, the others 0 seconds", as most of the others were rejected at once.
  // Round LM-C187: nor does one whose steps are all at one time, in a log that has times of day: applied and rejected in one row.
  let none = 0, single = 0;
  if (all[0] === 0) { const atOnce = hasTimesOfDay(traces); durationsOf.forEach((took, index) => { if (took === 0) { none++; if (atOnce || eventsIn(traces[index]) === 1) single++; } }); }
  const alone = single > none / 2;
  for (const { item: asked, part, base } of looked) {
    // Round LM-C20: also apart by Mood's median test (case durations gather around whole days too).
    const compared = apartInOrder(base, part, looked.length) ? compareMedians(base, part, leastGap(traces)) : null;
    if (!compared || alone && (compared.median === 0 || compared.othersMedian === 0)) continue;
    const item: DurationStandOut = { ...asked, ...compared };
    found.push(item); parts.set(item, part); bases.set(item, base);
  }
  yield* leaveOutChance(traces, found, breakdowns, varying, durationsOf, looked.length);
  yield* leaveOutSteps(traces, found, varying);
  yield* leaveOutWaits(traces, found, breakdowns, durationsOf, measure);
  // Round LM-C205: translations with a fee of 400 or more take longer as they have more words.
  const unpriced = new Set(withoutPrices(traces, found, breakdowns, (item) => `${item.step ?? ""}`));
  // Round LM-C207: nor by their price where the count itself does not stand out.
  const bySize = pricedBySize(traces, breakdowns, durationsOf);
  for (let at = found.length - 1; at >= 0; at--) if (!unpriced.has(found[at]) || found[at].step === null && bySize(found[at])) found.splice(at, 1);
  if (running && found.some((item) => item.step === null)) yield* leaveOutRunning(traces, found, breakdowns, yield* running(), durationsOf);
  const left = leftOff && found.some((item) => item.step === null) ? yield* leftOff() : null;
  if (left) yield* leaveOutLeavers(traces, found, breakdowns, left, durationsOf);
  // Round LM-C208: a deadline, a start and an end in December are one thing, that these cases came then: the date that says it of the most cases tells it.
  const saidBy = new Map(breakdowns.filter((entry) => entry.dates && found.some((item) => item.step === null && item.key === entry.key && item.level === entry.level) && monthsOfStart(traces, entry))
    .map((entry) => [`${entry.level}:${entry.key}`, found.reduce((sum, item) => item.step === null && item.key === entry.key && item.level === entry.level ? sum + item.cases : sum, 0)]));
  if (saidBy.size > 1) {
    const [most] = [...saidBy].sort((a, b) => b[1] - a[1])[0];
    for (let at = found.length - 1; at >= 0; at--) { const id = `${found[at].level}:${found[at].key}`; if (found[at].step === null && saidBy.has(id) && id !== most) found.splice(at, 1); }
  }
  // A value written on one step only is named once, with its step.
  const sameCases = (item: DurationStandOut) => `${item.key}\u0000${item.value}\u0000${item.cases}\u0000${item.median}`;
  const onStep = new Set(found.filter((item) => item.step !== null).map(sameCases));
  // Two values that split the cases between them (Partner and Web, Risk and Finance when no one else
  // approves) say one thing: the one with fewer cases is named.
  const complement = (item: DurationStandOut) => found.some((other) => other !== item && other.key === item.key && other.level === item.level && other.step === item.step
    // Round LM-C85: or nearly (helpdesk's service type 1 and 2, 30 of 4,580 cases have another): the smaller one said it.
    && Math.sign(other.median - other.othersMedian) !== Math.sign(item.median - item.othersMedian) && other.cases + item.cases >= 0.95 * (item.cases + item.others) && other.cases + item.cases <= item.cases + item.others
    && namesBoth(other, item));
  const perCase = new Set(breakdowns.filter((entry) => (entry.level === "case" || entry.perCase) && !entry.list).map((entry) => `${entry.level}:${entry.key}`));
  const kept = found.filter((item) => (item.step !== null || item.level !== "event" || !onStep.has(sameCases(item))) && !complement(item));
  const told = (yield* withoutNarrower(traces, withoutEchoes(leastGap(traces), sameCasesOnce(kept), (item) => `${item.level}:${item.key}\u0000${item.step ?? ""}`, parts, (item) => bases.get(item) ?? all,
    // A column read on one step (its first value there) or one value per case: no case has two of its values.
    (item) => item.step !== null || perCase.has(`${item.level}:${item.key}`)).filter(numberEnds(kept)), breakdowns, (item) => item.step === null ? "" : null, parts, (item) => bases.get(item) ?? all)).sort(byGap).slice(0, STANDING_MOST);
  // A value read on a step is beside those of the whole case: both are about how long the case took.
  const own = yield* withoutStandIns(traces, told.filter((item) => item.step === null), breakdowns, () => ({ id: "", onStep: false }), () => timedCases(durationsOf));
  // Round LM-C169: and those on one side of a number that parts the cases by how long they take.
  const timesOfRow = ({ row }: DurationStandOut) => rowDurations.get(row) ?? new Float64Array(), baseOf = (item: DurationStandOut) => bases.get(item) ?? all;
  const ranges = fromTheNumber(inARow(leastGap(traces), asOneFinding(leastGap(traces), own, breakdowns, traces.length, timesOfRow, baseOf), breakdowns, timesOfRow, baseOf), breakdowns, (entry, rows) => ascending(rows.flatMap((at) => Array.from(rowDurations.get(entry.values[at]) ?? []))),
    (times, item) => compareMedians(bases.get(item) ?? all, times, leastGap(traces)), (row, times) => rowDurations.set(row, times));
  const onSteps = asOneOnStep(leastGap(traces), yield* notOfTheCase(traces, told.filter((item) => item.step !== null), own, breakdowns), () => true, (item) => parts.get(item) ?? new Float64Array(), baseOf, (step) => activities[step] ?? `step ${step + 1}`);
  // Round PF: asked last, or another value that says the same would take its place.
  const lines = toldOnce(numbersInOrder([...ranges, ...onSteps].filter((item) => (item.level === "event" && !perCase.has(`${item.level}:${item.key}`) || !givenUpSooner(item.key, item.value, item.median, item.othersMedian)) && (!varying.has(item.key) || item.level !== "event" || !cutShort(item.key, item.value, item.median, item.othersMedian)))
    .sort((a, b) => byFew(traces)(a, b) || Math.abs(b.median - b.othersMedian) - Math.abs(a.median - a.othersMedian) || b.cases - a.cases || (a.label < b.label ? -1 : 1)), (item) => inNumbers(item, `${item.step ?? ""}`), (item) => left || item.step !== null ? null : numbersOfColumn(breakdowns.find((entry) => entry.key === item.key && entry.level === item.level))), limit, (item) => item.step === null)
    .sort((a, b) => byFew(traces)(a, b) || Number(b.median > b.othersMedian) - Number(a.median > a.othersMedian) || Math.abs(b.median - b.othersMedian) - Math.abs(a.median - a.othersMedian));
  return yield* placed(traces, left ? yield* timesOfReached(traces, lines, breakdowns, left, durationsOf) : lines, breakdowns, (item) => {
    const entry = breakdowns.find((other) => other.key === item.key && other.level === item.level);
    if (item.step !== null || !entry || entry.level === "event" && !entry.perCase) return null;
    const holds = rowTest(item.row), valueOf = caseValues(traces, entry);
    return { times: numbersOf(Float64Array, durationsOf, (took, index) => took === null || left?.has(traces[index].case_id) ? NaN : took), own: numbersOf(Int8Array, traces, (_, index) => { const value = valueOf(index); return item.row.item || value && !saysNothing(value) ? Number(holds(value)) : -1; }) };
  });
}

/**
 * Round RX: one contract of 16,000 whose 60 months were paid late took all five lines, and that a tenth of all cases, those sold by partners,
 * are paid after twice the time stood nowhere. What is said of fewer than one case in a thousand comes after what is said of more.
 */
const HARDLY_ONE = 0.001;
const byFew = (traces: readonly Trace[]) => (a: { cases: number }, b: { cases: number }) => Number(a.cases < HARDLY_ONE * traces.length) - Number(b.cases < HARDLY_ONE * traces.length);

/** Round LM-C167: a stand-out as numbersInOrder asks for it. */
const inNumbers = ({ level, key, value, row, median }: { level: string; key: string; value: string; row: AttributeValueRow; median: number }, at: string): Placed => ({ place: `${level}:${key}\u0000${at}`, value, label: row.label, median, ...(row.band ? { from: row.band.min } : {}) });

/** Round LM-C190: every number of a column with few of them, by how long its cases typically take; null for ranges, other values, or numbers of too few cases to say. */
function numbersOfColumn(entry: AttributeBreakdown | undefined): InColumn[] | null {
  if (!entry || !entry.numeric || entry.more || entry.list) return null;
  const rows = entry.values.filter((row) => !saysNothing(row.value));
  return rows.every((row) => !row.band && !row.period && row.median !== null && row.cases >= DURATION_CASES && Number.isFinite(Number(row.value))) ? rows.map((row) => ({ number: Number(row.value), label: row.label, median: row.median! })) : null;
}

/** Ranges of a number, or months of a date, that follow each other as one of both. */
function oneRow(entry: AttributeBreakdown, rows: readonly AttributeValueRow[], counted: Pick<AttributeValueRow, "cases" | "events" | "median" | "mean">): AttributeValueRow {
  const first = rows[0], last = rows[rows.length - 1], highest = entry.values.filter((row) => row.band).at(-1);
  return first.band && last.band
    ? { label: joinedBandLabel(first.label, last.label, last.band.below, last === highest && first !== entry.values[0]), value: `${first.band.min}..${last.band.max}`, band: { min: first.band.min, max: last.band.max, ...(first.band.from === undefined ? {} : { from: first.band.from }), ...(last.band.below === undefined ? {} : { below: last.band.below }), ...(first.band.unset ? { unset: true as const } : {}) }, ...counted }
    : { label: `${first.label} to ${last.label}`, value: `${first.value}..${last.value}`, period: { members: rows.flatMap((own) => own.period!.members) }, ...counted };
}

/** Two ranges beside each other are told as one where their medians lie this close, by the wider of their differences from the others. */
const ONE_RANGE = 0.25;
/**
 * Round LM-C106: months of a date column that follow each other are one finding: "Requested Delivery in November 2025 to
 * January 2026", whose Keep keeps them all. Said one by one they took three of the five lines. Round LM-C141: so are the
 * ranges of a number that go with about the same time: loans "under 70,000" and "in 70,000 – 99,999", decided in 2 days
 * where the others wait 12, are those under 100,000.
 */
function inARow<T extends Compared & { label: string; value: string; cases: number; others: number; row: AttributeValueRow; also?: string[] }>(least: number, found: readonly T[], breakdowns: readonly AttributeBreakdown[], timesOf: (item: T) => Float64Array, allOf: (item: T) => Float64Array): T[] {
  const longer = (item: T) => item.median > item.othersMedian, gap = (item: T) => Math.abs(item.median - item.othersMedian), out = [...found];
  const goesOn = (before: T, item: T) => longer(before) === longer(item) && !item.row.band === !before.row.band && (!item.row.band || Math.abs(before.median - item.median) <= ONE_RANGE * Math.max(gap(before), gap(item)));
  for (const entry of breakdowns) {
    if (!entry.datePeriod && !entry.values[0]?.band || !(entry.perCase || entry.level === "case")) continue;
    let run: T[] = [];
    const close = () => {
      if (run.length > 1) {
        const rows = run.map(({ row }) => row), part = ascending(run.flatMap((item) => Array.from(timesOf(item))));
        const compared = compareMedians(allOf(run[0]), part, least), sum = (of: (row: AttributeValueRow) => number) => rows.reduce((total, row) => total + of(row), 0);
        if (compared) {
          const counted = { cases: sum((row) => row.cases), events: sum((row) => row.events), median: compared.median, mean: part.reduce((total, took) => total + took, 0) / part.length };
          const row = oneRow(entry, rows, counted);
          rowDurations.set(row, part);
          out[out.indexOf(run[0])] = { ...run[0], ...compared, row, value: row.label, label: `${entry.key} ${row.band ? bandWords(row.label) : `in ${row.label}`}`, also: undefined };
          for (const item of run.slice(1)) out.splice(out.indexOf(item), 1);
        }
      }
      run = [];
    };
    for (const row of entry.values) {
      const item = found.find((one) => one.row === row);
      if (!item || row.value === "none" || run.length && !goesOn(run[run.length - 1], item)) close();
      if (item && row.value !== "none") run.push(item);
    }
    close();
  }
  return out;
}

/** Round LM-C215: of values, the one farthest from the others first, those that go with about the time of the first. How far it is from the cases with none of them counts: two slow suppliers stand among each other's "others". */
function aboutAlike<T extends Compared>(own: readonly T[], all: Float64Array, timesOf: (item: T) => Float64Array): T[] {
  const [lead] = own, parts = ascending(own.flatMap((item) => Array.from(timesOf(item))));
  // Round OT: where a case does the step several times, each time with another value (a course "completed" and then "passed"), it is counted
  // with each of them, and there are more times than cases: the values are no groups beside each other. (The view stopped with an error.)
  if (!allWithin(all, parts)) return [lead];
  const away = lead.median - lead.othersMedian, rest = without(all, parts);
  const apartBy = rest.length < DURATION_CASES ? Math.abs(away) : Math.max(Math.abs(away), Math.sign(away) * (lead.median - median(rest)!));
  return own.filter((item) => Math.abs(item.median - lead.median) <= ONE_RANGE * apartBy && Math.max(item.median, lead.median) <= AS_LONG_AS * Math.min(item.median, lead.median));
}

/** Values told as one at most, how many times as long as another one may take, and the part of the cases they may hold together: more than that are the usual, not the exception. */
const TOGETHER = 3, AS_LONG_AS = 2, NOT_THE_USUAL = 0.5;
/** Round LM-C213: "Ayr” or “Leith", as it stands between quotes. */
const joinedLabel = (values: readonly string[]) => values.length > 2 ? `${values.slice(0, -1).join("”, “")}” or “${values[values.length - 1]}` : values.join("” or “");
/**
 * Round LM-C213: values of a column that go with about the same time are one finding, as ranges beside each other are:
 * "Court “Ayr” or “Leith”: typically 92 days, the others 46". Said one by one each stood among the other's "others", which read
 * 57 and 59 days, and took a line of its own. Where fewer values are left than are quicker together, those are told: not that orders of
 * “QuickBite”, “Foodora” or “Takeaway” take 19 minutes, but that those of the restaurant take 1.1 hours. `size`: how many cases there are.
 */
function asOneFinding<T extends Compared & { label: string; value: string; cases: number; others: number; row: AttributeValueRow; onStep?: boolean; also?: string[] }>(least: number, found: readonly T[], breakdowns: readonly AttributeBreakdown[], size: number, timesOf: (item: T) => Float64Array, allOf: (item: T) => Float64Array): T[] {
  let out = [...found];
  const gap = (item: Compared) => item.median - item.othersMedian;
  for (const entry of breakdowns) {
    // Numbers have an order of their own (numbersInOrder), and a case may hold several items of a list.
    // Round LM-C284: the codes of two kinds of fish in a customs tariff ("0302110000", "0303140000") have none: only one of them was told, the other among the "others".
    // Round LM-C303: but patients of ASA grade 3 and those of grade 4 both lie in recovery for 2.7 hours, the others 1.2: two lines, each with the other among its "others".
    const numbers = entry.numeric && !writtenAsCodes(entry.key, entry.values.map(({ value }) => value.trim())) ? numbersOfColumn(entry)?.map(({ number }) => number).sort((a, b) => a - b) : null;
    if (numbers === undefined || entry.list || entry.dates || !(entry.perCase || entry.level === "case")) continue;
    for (const sign of [1, -1]) {
      const own = out.filter((item) => entry.values.includes(item.row) && !item.onStep && !item.also && !item.row.band && !item.row.picked && Math.sign(gap(item)) === sign).sort((a, b) => Math.abs(gap(b)) - Math.abs(gap(a)));
      if (own.length < 2) continue;
      const [lead] = own, all = allOf(lead), near = aboutAlike(own, all, timesOf);
      if (near.length < 2 || near.length > TOGETHER) continue;
      if (numbers && !atOneEnd(numbers, near.map(({ value }) => Number(value)), out.filter((item) => entry.values.includes(item.row) && !item.onStep))) continue;
      const together = ascending(near.flatMap((item) => Array.from(timesOf(item))));
      const left = entry.more || entry.cases < size ? [] : entry.values.filter((row) => !near.some((item) => item.row === row)), most = together.length > NOT_THE_USUAL * all.length, others = left.length > 0 && left.length < near.length && (most || sign < 0) && !left.some(({ value }) => saysNothing(value));
      const part = others ? without(all, together) : together, compared = others || !most ? compareMedians(all, part, least) : null;
      if (!compared || Math.sign(gap({ ...lead, ...compared })) !== (others ? -sign : sign)) continue;
      const told = others ? left : near.map(({ row }) => row).sort((a, b) => numbers ? Number(a.value) - Number(b.value) : entry.values.indexOf(a) - entry.values.indexOf(b)), values = told.map(({ value }) => value), label = joinedLabel(told.map((row) => row.label));
      const row: AttributeValueRow = told.length === 1 ? told[0] : { label, value: label, values, cases: told.reduce((sum, { cases }) => sum + cases, 0), events: told.reduce((sum, { events }) => sum + events, 0), median: compared.median, mean: part.reduce((sum, took) => sum + took, 0) / part.length };
      if (told.length > 1) rowDurations.set(row, part);
      const item: T = { ...lead, ...compared, row, value: told.length === 1 ? row.value : label, label: `${entry.key} “${label}”` };
      out = out.flatMap((other) => other === lead ? [item] : near.includes(other) || told.includes(other.row) ? [] : [other]);
    }
  }
  return out;
}

/** Round LM-C303: whether some numbers of a column are its lowest or its highest ones; not where the times go up or down with all that stand out, which is told of them together (numbers-in-order.ts). */
function atOneEnd(numbers: readonly number[], near: readonly number[], found: readonly { value: string; median: number }[]): boolean {
  const places = near.map((number) => numbers.indexOf(number)).sort((a, b) => a - b), [low, high] = [places[0], places[places.length - 1]];
  if (low < 0 || high - low !== places.length - 1 || low > 0 && high < numbers.length - 1) return false;
  const times = [...found].sort((a, b) => Number(a.value) - Number(b.value)).map(({ median }) => median);
  return times.length < 3 || !times.every((time, at) => !at || time > times[at - 1]) && !times.every((time, at) => !at || time < times[at - 1]);
}

/**
 * Round LM-C215: the same of values read on a step, as the machine a part was milled on: "Machine “M2” on “Milling”" and "“M5”" each
 * had the other among its "others". Where most cases have one of them they stay apart: the quick ones may be the exception then.
 */
function asOneOnStep<T extends Compared & { label: string; value: string; cases: number; others: number; row: AttributeValueRow; direction?: "before" | "after" }>(least: number, found: readonly T[], isOnStep: (item: T) => boolean, partOf: (item: T) => Float64Array, allOf: (item: T) => Float64Array, name: (step: number) => string): T[] {
  let out = [...found];
  const place = ({ key, step, direction, median, othersMedian }: T) => JSON.stringify([key, step, direction, median > othersMedian]);
  for (const at of new Set(found.filter(isOnStep).map(place))) {
    const own = out.filter((item) => isOnStep(item) && place(item) === at).sort(byGap);
    // Numbers have an order of their own (numbersInOrder).
    if (own.length < 2 || own.every(({ value }) => Number.isFinite(Number(value)))) continue;
    const [lead] = own, all = allOf(lead), near = aboutAlike(own, all, partOf);
    if (near.length < 2 || near.length > TOGETHER) continue;
    const together = ascending(near.flatMap((item) => Array.from(partOf(item)))), compared = together.length > NOT_THE_USUAL * all.length ? null : compareMedians(all, together, least);
    if (!compared) continue;
    const values = near.map(({ value }) => value).sort((one, other) => one.localeCompare(other, "en", { numeric: true })), label = joinedLabel(values);
    const item: T = { ...lead, ...compared, value: label, label: `${lead.key} “${label}” on “${name(lead.step!)}”`, row: { ...stepRow(label, near.reduce((sum, { row }) => sum + row.cases, 0)), values } };
    out = out.flatMap((other) => other === lead ? [item] : near.includes(other) ? [] : [other]);
  }
  return out;
}
/** Whether a wait read on a step is of `value`. */
const holdsOnStep = ({ value: own, row }: WaitStandOut, value: string | null | undefined): boolean => row.values ? row.values.includes(value ?? "") : value === own;

/** Of the cases with a number, the part at least that must have the wait it is. */
const HAVE_WAIT = 0.3;
/**
 * Round LM-C177: leaves out the values of a number that is one of the case's waits: "nights “7”: typically 28.9 days, the
 * others 21.8" says that a week's stay takes a week. (Round LM-C176 did so for the wait itself.) They must stand out
 * without that wait, too, and so must the other numbers: a week's stay also costs 500 or more.
 */
function* leaveOutWaits(traces: readonly Trace[], found: DurationStandOut[], breakdowns: readonly AttributeBreakdown[], durations: readonly (number | null)[], measure: SpanMeasure): Slices<void> {
  const numbers = breakdowns.filter((entry) => entry.numeric && (entry.level === "case" || entry.perCase)), of = (item: DurationStandOut) => item.step === null ? numbers.find((entry) => entry.key === item.key && entry.level === item.level) : undefined;
  if (!found.some(of)) return;
  // The time from a step to the next one, by the two, the first time a case goes that way.
  const starts = logStartSource(traces), eachWait = (trace: Trace, into: (way: string, wait: number) => void) => {
    const seen = new Set<string>();
    for (let at = 1; at < trace.events.length; at++) {
      const way = `${trace.events[at - 1].activity}>${trace.events[at].activity}`;
      if (!seen.has(way)) { seen.add(way); into(way, waitAt(trace, starts, at, false, measure)); }
    }
  };
  const stride = Math.max(1, Math.floor(traces.length / RESTATE_SAMPLE)), waits = new Map<string, { cases: number[]; times: number[] }>();
  yield* inChunks(Math.ceil(traces.length / stride), (from, to) => { for (let place = from; place < to; place++) eachWait(traces[place * stride], (way, wait) => {
    if (Number.isNaN(wait)) return;
    let own = waits.get(way);
    if (!own) waits.set(way, own = { cases: [], times: [] });
    own.cases.push(place * stride); own.times.push(wait);
  }); });
  for (const entry of numbers) {
    yield;
    const valueOf = caseValues(traces, entry), sampled = traces.length / stride;
    const way = [...waits].find(([, { cases, times }]) => cases.length >= HAVE_WAIT * sampled && restatesSpan(cases.length, (at) => valueOf(cases[at]), (at) => times[at], 1, false, isPrice(entry)))?.[0];
    if (way === undefined) continue;
    const without = new Float64Array(traces.length).fill(NaN);
    yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
      const took = durations[index];
      if (took === null) continue;
      without[index] = took;
      eachWait(traces[index], (own, wait) => { if (own === way && !Number.isNaN(wait)) without[index] = Math.max(0, took - wait); });
    } });
    for (let at = found.length - 1; at >= 0; at--) {
      const item = found[at], column = of(item);
      if (!column) continue;
      const holds = rowTest(item.row), numberOf = caseValues(traces, column), all = numberList(), own = numberList();
      yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) { const took = without[index], value = numberOf(index); if (Number.isNaN(took) || !value) continue; all.push(took); if (holds(value)) own.push(took); } });
      const sorted = inOrder(all.all()), part = inOrder(own.all()), again = apartInOrder(sorted, part) ? compareMedians(sorted, part, leastGap(traces)) : null;
      if (!again || Math.sign(again.median - again.othersMedian) !== Math.sign(item.median - item.othersMedian)) found.splice(at, 1);
    }
  }
}

/** A value of which this share of the cases still runs, and twice that of the others, reads short. */
const STILL_RUNNING = 0.1;

/**
 * Round LM-C103: leaves out the values that go with shorter cases because many of theirs still run when the log ends:
 * "Requested delivery in January 2026: typically 7.0h" was said of orders placed the day before. Round LM-C143: and those
 * that go with longer ones only because many of the others still run: a print shop's orders "with Station “Carrier”" took
 * 4 days and "the others" 1.2, which were the 36 not shipped yet. These must stand out among the cases that are over, too.
 * Round LM-C273: and so must shorter ones where many run on either side: a court's room whose hearings are far off "took less
 * time, 40.5 days, the others 77", as 35% of its cases and 28% of the others still run; those that are over take as long in both.
 */
function* leaveOutRunning(traces: readonly Trace[], found: DurationStandOut[], breakdowns: readonly AttributeBreakdown[], running: ReadonlySet<string>, durations: readonly (number | null)[]): Slices<void> {
  if (!running.size) return;
  const still = numbersOf(Uint8Array, traces, (trace) => running.has(trace.case_id) ? 1 : 0);
  const mostly = (open: number, cases: number, openOthers: number, others: number) => open >= STILL_RUNNING * cases && open * others >= 2 * openOthers * cases;
  for (let at = found.length - 1; at >= 0; at--) {
    const item = found[at];
    if (item.step !== null) continue;
    // Round NK: a value the case keeps is read once for all of them.
    const kept = item.level === "case" || breakdowns.some((entry) => entry.perCase && entry.level === item.level && entry.key === item.key);
    const valueOf = kept ? caseValues(traces, item) : null, hit = rowTest(item.row), among = requestTest({ key: item.key, level: item.level, row: item.row });
    const holds = (index: number) => valueOf ? hit(valueOf(index)) : among(traces[index]), over = numberList(), own = numberList();
    let cases = 0, open = 0, others = 0, openOthers = 0;
    yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
      const held = holds(index), took = durations[index];
      if (!held && item.among && saysNothing(valueInCase(traces[index], item) ?? "")) continue;
      if (held) { cases++; open += still[index]; } else { others++; openOthers += still[index]; }
      if (still[index] || took === null) continue;
      over.push(took);
      if (held) own.push(took);
    } });
    const shorter = item.median < item.othersMedian;
    if (shorter && mostly(open, cases, openOthers, others)) { found.splice(at, 1); continue; }
    if (shorter ? open < STILL_RUNNING * cases : !mostly(openOthers, others, open, cases)) continue;
    const again = compareMedians(inOrder(over.all()), inOrder(own.all()), leastGap(traces));
    if (!again || again.median < again.othersMedian !== shorter) found.splice(at, 1);
  }
}

/**
 * Round LM-C164: leaves out the values whose cases only get further, or less far: applications "with Device “Desktop”" took
 * 19 hours and "the others" 1, as phones leave off before the first wait. They must stand out among those that get to the end.
 */
function* leaveOutLeavers(traces: readonly Trace[], found: DurationStandOut[], breakdowns: readonly AttributeBreakdown[], left: ReadonlySet<string>, durations: readonly (number | null)[]): Slices<void> {
  for (let at = found.length - 1; at >= 0; at--) {
    const item = found[at];
    if (item.step !== null) continue;
    const again = yield* amongReached(traces, item, breakdowns, left, durations);
    if (!again || Math.sign(again.median - again.othersMedian) !== Math.sign(item.median - item.othersMedian)) found.splice(at, 1);
  }
}

/** A stand-out's figures among the cases that did not leave off (`left`); null where they are no longer apart. */
function* amongReached(traces: readonly Trace[], item: DurationStandOut, breakdowns: readonly AttributeBreakdown[], left: ReadonlySet<string>, durations: readonly (number | null)[]): Slices<ReturnType<typeof compareMedians>> {
  const kept = item.level === "case" || breakdowns.some((entry) => entry.perCase && entry.level === item.level && entry.key === item.key);
  const valueOf = kept ? caseValues(traces, item) : null, hit = rowTest(item.row), among = requestTest({ key: item.key, level: item.level, row: item.row }), done = numberList(), own = numberList();
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
    const took = durations[index];
    if (took === null || left.has(traces[index].case_id)) continue;
    const held = valueOf ? hit(valueOf(index)) : among(traces[index]);
    if (!held && item.among && saysNothing(valueInCase(traces[index], item) ?? "")) continue;
    done.push(took);
    if (held) own.push(took);
  } });
  return compareMedians(inOrder(done.all()), inOrder(own.all()), leastGap(traces));
}

/**
 * Round LM-C167: families' sign-ups "typically take 20 hours, the others 12", which is how soon most of either leave off:
 * of those that get to the end it is 2.2 days against 1.4. Told are those times.
 */
function* timesOfReached(traces: readonly Trace[], items: readonly DurationStandOut[], breakdowns: readonly AttributeBreakdown[], left: ReadonlySet<string>, durations: readonly (number | null)[]): Slices<DurationStandOut[]> {
  const told: DurationStandOut[] = [];
  for (const item of items) {
    const again = item.step === null ? yield* amongReached(traces, item, breakdowns, left, durations) : null;
    if (!again) { if (item.step !== null) told.push(item); continue; }
    const numbers = item.numbers && (yield* timesOfReached(traces, item.numbers.flatMap(({ of }) => of ? [of] : []), breakdowns, left, durations)).map((of) => ({ label: of.row.label, median: of.median, of }));
    told.push({ ...item, ...again, reached: true, ...(numbers ? { numbers } : {}) });
  }
  return told;
}

/**
 * Round LM-C143: leaves out the values that are a step by another name: "Station “Bindery”" is written on every "Finished"
 * and on nothing else, and that cases through "Finished" take longer is told by the steps they take. Round LM-C170: or several
 * steps: the accounts department is on every invoice and payment and on nothing else, and "with Department “Accounts”: 16 days,
 * the others 2.3" was only that refused requests never come to them.
 */
function* leaveOutSteps(traces: readonly Trace[], found: DurationStandOut[], varying: ReadonlySet<string>): Slices<void> {
  const asked = found.filter((item) => item.step === null && item.level === "event" && varying.has(item.key));
  if (!asked.length) return;
  // How often each value is written on each step.
  const on = asked.map(() => new Map<number, number>()), times = new Map<number, number>();
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) for (const { activity, attributes } of traces[index].events) {
    times.set(activity, (times.get(activity) ?? 0) + 1);
    for (const [at, item] of asked.entries()) if (attributes?.[item.key] === item.value) on[at].set(activity, (on[at].get(activity) ?? 0) + 1);
  } });
  const steps = new Set(asked.filter((_, at) => on[at].size > 0 && [...on[at]].every(([step, count]) => count >= ITS_STEPS * times.get(step)!)));
  if (steps.size) found.splice(0, found.length, ...found.filter((item) => !steps.has(item)));
}
/**
 * Round LM-C172: of `onSteps`, values read on one step, those left that are not a value of the whole case by another name: every
 * request for access goes to one team and no other does, and "Team “SAP” on “Resolved”", "… on “Waiting for user”" and "… on
 * “Reopened”" took four lines beside "Category “SAP access”", each about the same cases, as far as they come to that step.
 */
function* notOfTheCase(traces: readonly Trace[], onSteps: DurationStandOut[], whole: readonly DurationStandOut[], breakdowns: readonly AttributeBreakdown[]): Slices<DurationStandOut[]> {
  const longer = (item: DurationStandOut) => item.median > item.othersMedian;
  const values = whole.flatMap((item) => {
    const entry = breakdowns.find((other) => other.key === item.key && other.level === item.level);
    return !entry || entry.level === "event" && !entry.perCase || item.row.picked ? [] : [{ item, holds: rowTest(item.row), of: caseValues(traces, entry) }];
  });
  if (!onSteps.length || !values.length) return onSteps;
  const asked = new Map<number, number[]>();
  onSteps.forEach(({ step }, at) => { const same = asked.get(step!); if (same) same.push(at); else asked.set(step!, [at]); });
  // Of the cases that come to the step: how many have the value there, how many the one of the case, and how many both.
  const own = new Float64Array(onSteps.length), theirs = onSteps.map(() => new Float64Array(values.length)), both = onSteps.map(() => new Float64Array(values.length));
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
    const came = new Set<number>(), had = new Set<number>();
    for (const event of traces[index].events) for (const at of asked.get(event.activity) ?? []) { came.add(at); if (!had.has(at) && cellAt(event, onSteps[at].key) === onSteps[at].value) had.add(at); }
    if (!came.size) continue;
    const held = values.map(({ holds, of }) => holds(of(index)));
    for (const at of came) {
      if (had.has(at)) own[at]++;
      held.forEach((has, which) => { if (!has) return; theirs[at][which]++; if (had.has(at)) both[at][which]++; });
    }
  } });
  return onSteps.filter((item, at) => !values.some((value, which) => longer(value.item) === longer(item)
    && both[at][which] >= SAME_CASES * own[at] && both[at][which] >= SAME_CASES * theirs[at][which]));
}
/** The share of the cases of two values that must hold both for them to be one. */
const SAME_CASES = 0.95;

/** The share of a step's events a value is on for the step to be its own. */
const ITS_STEPS = 0.95;

/**
 * Round LM-C86: a number with a few values ("Loan amount" 2000, 5000, 12000, 30000 and 180000) of which the high ones go
 * with longer cases and the low ones with shorter (or the other way round) says one thing, not five that leave no room for
 * the other columns: the value furthest apart on either side is named. Numbers that are codes (a plant, a department)
 * hardly fall in two such halves, and then each is named.
 */
function numberEnds<T extends Compared & { key: string; value: string; row: AttributeValueRow }>(found: readonly T[]): (item: T) => boolean {
  const gap = (item: T) => item.median - item.othersMedian;
  const groups = new Map<string, T[]>();
  for (const item of found) {
    const key = `${item.level}:${item.key}\u0000${item.step ?? ""}`, group = groups.get(key);
    if (group) group.push(item); else groups.set(key, [item]);
  }
  const left = new Set<T>();
  for (const items of groups.values()) {
    if (items.length < 3 || writtenAsCodes(items[0].key, items.map(({ value }) => value.trim())) || items.some((item) => item.row.band || item.row.period || item.value.trim() === "" || !Number.isFinite(Number(item.value)))) continue;
    const [longer, shorter] = [items.filter((item) => gap(item) > 0), items.filter((item) => gap(item) < 0)];
    const low = (side: readonly T[]) => Math.min(...side.map((item) => Number(item.value))), high = (side: readonly T[]) => Math.max(...side.map((item) => Number(item.value)));
    if (!longer.length || !shorter.length || !(low(longer) > high(shorter) || low(shorter) > high(longer))) continue;
    for (const side of [longer, shorter]) {
      const furthest = side.reduce((best, item) => Math.abs(gap(item)) > Math.abs(gap(best)) ? item : best);
      // Round LM-C303: of those that take longer, the ones that do so by about as much are told with it ("ASA grade “3” or “4”", asOneFinding).
      for (const item of side) if (item !== furthest && !(side === longer && longer.length <= TOGETHER && Math.abs(item.median - furthest.median) <= ONE_RANGE * Math.abs(gap(furthest)))) left.add(item);
    }
  }
  return (item) => !left.has(item);
}

/** The part of a value's difference that must be left between cases alike but for the value. */
const FAIR_SHARE = 0.4;
/** Standard errors what is left must have: with values dealt out anew at every event, long cases still had two in five of a difference left by luck. */
const FAIR_ERRORS = 3;

/**
 * Round LM-C77: takes out of `found` the values of columns that change within
 * cases whose cases are longer only because they hold more events, or take
 * another path. A shift, a ward or a machine drawn anew at every step is met
 * sooner or later by any long case ("Shift “Late”" on 9 cases of 10), and a
 * machine only castings go through goes with whatever takes castings longer.
 * So each value is read again at the first time a case does each step: the
 * cases that had the value then against those that did the same step with
 * another one, over all the steps that ever had it. What is left of the
 * difference (in the cases' rank by duration) must go the same way and be a
 * good part of it. A value no step shares with another is left as it is.
 */
function* leaveOutChance(traces: readonly Trace[], found: DurationStandOut[], breakdowns: readonly AttributeBreakdown[], varying: ReadonlySet<string>, durations: readonly (number | null)[], looked: number): Slices<void> {
  // Round LM-C78: the bands of a number too ("Scrap Qty in 11 – 36", which an order that is worked on longer meets).
  const bands = new Map(breakdowns.filter((entry) => entry.level === "event" && !entry.perCase && entry.values[0]?.band).map((entry) => [entry.key, { rows: entry.values, lookup: rowLookup(entry) }]));
  const asked = found.filter((item) => item.level === "event" && (varying.has(item.key) || bands.has(item.key)));
  const chance = yield* longerByChance(traces, durations, asked, (events, at, key) => {
    const value = cellAt(events[at], key), banded = bands.get(key);
    return banded ? banded.rows[banded.lookup(value)]?.label : value;
  }, looked);
  if (chance.size) found.splice(0, found.length, ...found.filter((item) => !chance.has(item)));
}

/**
 * Round LM-C78: those of `asked` (values met at some event of a case, on `step` or any) whose cases are longer or
 * shorter only by what `leaveOutChance` says; `read` gives the value of a column at an event. The people and handovers
 * of Resources ask the same: with rework, everyone's cases came out longer than the others', as every long case meets
 * everyone.
 */
export function* longerByChance<T extends { key: string; value: string; step: number | null }>(traces: readonly Trace[], durations: readonly (number | null)[], asked: readonly T[], read: (events: Trace["events"], at: number, key: string) => string | null | undefined, /** Round QB: values looked at in all: any case that does a step twice meets twice as many machines, so what is left without that must be as sure as was asked for. */ looked = 1): Slices<Set<T>> {
  const chance = new Set<T>(), errors = Math.max(FAIR_ERRORS, errorsAmong(looked));
  if (!asked.length) return chance;
  // Each case's place among all by duration, 0 to 1 (equal ones share the middle of theirs).
  const timed = ascending(durations.filter((value): value is number => value !== null));
  const below = (value: number, orEqual: boolean) => {
    let low = 0, high = timed.length;
    while (low < high) { const mid = (low + high) >> 1; if (orEqual ? timed[mid] <= value : timed[mid] < value) low = mid + 1; else high = mid; }
    return low;
  };
  type Sums = { cases: number; places: number; squares: number };
  interface Asked { item: T; /** The cases holding the value (on the item's step). */ holding: Sums; /** Per step: the cases whose first time there had the value. */ first: Map<number, Sums>; lastCase: number }
  const values = new Map<string, Map<string, Asked[]>>(), tests: Asked[] = [];
  for (const item of asked) {
    const test: Asked = { item, holding: { cases: 0, places: 0, squares: 0 }, first: new Map(), lastCase: -1 };
    tests.push(test);
    let byValue = values.get(item.key);
    if (!byValue) values.set(item.key, byValue = new Map());
    byValue.set(item.value, [...byValue.get(item.value) ?? [], test]);
  }
  const keys = [...values], steps = new Map<number, Sums>(), seen = new Map<number, number>();
  const add = (sums: Sums, place: number) => { sums.cases++; sums.places += place; sums.squares += place * place; };
  const every: Sums = { cases: 0, places: 0, squares: 0 };
  yield* inChunks(traces.length, (from, to) => {
    for (let index = from; index < to; index++) {
      const duration = durations[index];
      if (duration === null) continue;
      const place = (below(duration, false) + below(duration, true)) / (2 * timed.length);
      add(every, place);
      const events = traces[index].events;
      for (let at = 0; at < events.length; at++) {
        const activity = events[at].activity;
        const again = seen.get(activity) === index;
        if (!again) {
          seen.set(activity, index);
          let step = steps.get(activity);
          if (!step) steps.set(activity, step = { cases: 0, places: 0, squares: 0 });
          add(step, place);
        }
        for (const [key, byValue] of keys) {
          const value = read(events, at, key), held = value ? byValue.get(value) : undefined;
          if (held) for (const test of held) {
            if (test.item.step !== null && test.item.step !== activity) continue;
            if (test.lastCase !== index) { test.lastCase = index; add(test.holding, place); }
            if (again) continue;
            let first = test.first.get(activity);
            if (!first) test.first.set(activity, first = { cases: 0, places: 0, squares: 0 });
            add(first, place);
          }
        }
      }
    }
  });
  const apartBy = (some: Sums, whole: Sums) => some.places / some.cases - (whole.places - some.places) / (whole.cases - some.cases);
  for (const { item, holding, first } of tests) {
    const whole = item.step === null ? every : steps.get(item.step)!;
    if (!holding.cases || holding.cases >= whole.cases) continue;
    let weights = 0, sum = 0, variance = 0;
    for (const [activity, some] of first) {
      const step = steps.get(activity)!, others = step.cases - some.cases;
      if (!others) continue;
      const weight = some.cases * others / step.cases;
      weights += weight; sum += weight * apartBy(some, step);
      variance += weight * Math.max(0, step.squares / step.cases - (step.places / step.cases) ** 2);
    }
    // Too few cases did the same steps with another value to tell.
    if (weights < DURATION_CASES / 2) continue;
    if (sum / weights / apartBy(holding, whole) < FAIR_SHARE || Math.abs(sum) < errors * Math.sqrt(variance)) chance.add(item);
  }
  return chance;
}

interface StepDurations { byKey: ReadonlyMap<string, ReadonlyMap<number, ReadonlyMap<string, ArrayLike<number>>>>; withStep: ReadonlyMap<number, ArrayLike<number>>; }
/** The most places for each step with each value of a column to be counted in (32 MB). */
const MOST_CELLS = 4_000_000;

/** Round NL: `stepDurations` by the numbers of the columns' values, without a list for each value at each step; null where a column has too many of them. */
function* codedStepDurations(traces: readonly Trace[], { starts, steps, width, columns }: EventCodes, durations: readonly (number | null)[]): Slices<StepDurations | null> {
  for (const { texts } of columns.values()) if ((texts.length + 1) * width > MOST_CELLS) return null;
  /** The durations by cell, each case once: `cellOf` an event's (-1: none). In the order the cells are first met. */
  const byCell = function* (cells: number, cellOf: (at: number) => number): Slices<{ first: number; order: readonly number[]; of: (cell: number) => Float64Array }> {
    const counts = new Int32Array(cells), last = new Int32Array(cells).fill(-1), order: number[] = [];
    let first = -1;
    yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
      if (durations[index] === null) continue;
      for (let at = starts[index]; at < starts[index + 1]; at++) {
        const cell = cellOf(at);
        if (cell < 0 || last[cell] === index) continue;
        last[cell] = index;
        if (!counts[cell]++) { order.push(cell); if (first < 0) first = at; }
      }
    } });
    const until = new Int32Array(cells + 1);
    for (let cell = 0; cell < cells; cell++) until[cell + 1] = until[cell] + counts[cell];
    const next = until.slice(0, cells), all = new Float64Array(until[cells]);
    last.fill(-1);
    yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
      const duration = durations[index];
      if (duration === null) continue;
      for (let at = starts[index]; at < starts[index + 1]; at++) { const cell = cellOf(at); if (cell >= 0 && last[cell] !== index) { last[cell] = index; all[next[cell]++] = duration; } }
    } });
    return { first, order, of: (cell) => all.subarray(until[cell], until[cell + 1]) };
  };
  const steady = yield* byCell(width, (at) => steps[at]), found: { key: string; first: number; bySteps: Map<number, Map<string, Float64Array>> }[] = [];
  for (const [key, { codes, texts }] of columns) {
    const size = texts.length + 1, { first, order, of } = yield* byCell(size * width, (at) => codes[at] ? steps[at] * size + codes[at] : -1), bySteps = new Map<number, Map<string, Float64Array>>();
    if (first < 0) continue;
    for (const cell of order) {
      const step = Math.floor(cell / size);
      let values = bySteps.get(step);
      if (!values) bySteps.set(step, values = new Map());
      values.set(texts[cell % size - 1], of(cell));
    }
    found.push({ key, first, bySteps });
  }
  // The columns as the events name them, those met first before the others.
  const placeIn = (event: number, key: string) => { let index = 0; while (starts[index + 1] <= event) index++; return Object.keys(traces[index].events[event - starts[index]].attributes ?? {}).indexOf(key); };
  found.sort((a, b) => a.first - b.first || placeIn(a.first, a.key) - placeIn(b.first, b.key));
  return { byKey: new Map(found.map(({ key, bySteps }) => [key, bySteps])), withStep: new Map(steady.order.map((step) => [step, steady.of(step)])) };
}

/**
 * Round LM-C19: the durations of the cases per (event column, step, value),
 * each case once per value a step had. Only for columns in `keys`.
 */
function* stepDurations(traces: readonly Trace[], keys: ReadonlySet<string>, measure: SpanMeasure): Slices<StepDurations> {
  const result = new Map<string, Map<number, Map<string, number[]>>>();
  // Round LM-C21: the durations of the cases with each step, each case once.
  const withStep = new Map<number, number[]>();
  if (keys.size === 0) return { byKey: result, withStep };
  const durations = yield* caseDurations(traces, measure), coded = codedEvents(traces, keys), numbered = coded && (yield* codedStepDurations(traces, coded, durations));
  if (numbered) return numbered;
  const last = new Map<Map<string, number[]>, Map<string, number>>();
  const lastStep = new Map<number, number>();
  yield* inChunks(traces.length, (from, to) => {
    for (let index = from; index < to; index++) {
    const trace = traces[index];
    const duration = durations[index];
    if (duration === null) continue;
    for (const event of trace.events) {
      if (lastStep.get(event.activity) !== index) {
        lastStep.set(event.activity, index);
        const list = withStep.get(event.activity);
        if (list) list.push(duration); else withStep.set(event.activity, [duration]);
      }
      const attributes = event.attributes;
      if (!attributes) continue;
      for (const key in attributes) {
        const value = attributes[key];
        if (value === null || value === undefined || value === "" || !keys.has(key)) continue;
        let byStep = result.get(key);
        if (!byStep) result.set(key, byStep = new Map());
        let values = byStep.get(event.activity);
        if (!values) { byStep.set(event.activity, values = new Map()); last.set(values, new Map()); }
        const lastCase = last.get(values)!;
        if (lastCase.get(value) === index) continue;
        lastCase.set(value, index);
        const list = values.get(value);
        if (list) list.push(duration); else values.set(value, [duration]);
      }
    }
  } });
  return { byKey: result, withStep };
}

/**
 * Round OO: the durations, in order, of the cases that have a value of a column on a step, by column and step, where others
 * come to the step without one. A change history says who an issue was assigned to only once that was changed, so at the
 * first "Open" none has an assignee: "assignee “Felix Kovacs” on “Open”: 6 days, the others 2.8" was told of every
 * assignee, as only issues opened again have one there. Not of a column of one value: the others are those without.
 */
function* casesWithValue(traces: readonly Trace[], { byKey, withStep }: StepDurations, durations: readonly (number | null)[]): Slices<Map<string, Map<number, Float64Array>>> {
  const asked = new Map<string, Map<number, { list: ReturnType<typeof numberList>; last: number }>>();
  for (const [key, bySteps] of byKey) for (const [step, values] of bySteps) {
    if (values.size > LISTED_WHOLE) continue;
    let telling = 0, held = 0;
    for (const [value, own] of values) if (!saysNothing(value)) { telling++; held += own.length; }
    if (telling < 2 || held >= (withStep.get(step)?.length ?? 0)) continue;
    let steps = asked.get(key);
    if (!steps) asked.set(key, steps = new Map());
    steps.set(step, { list: numberList(), last: -1 });
  }
  const found = new Map<string, Map<number, Float64Array>>();
  for (const [key, steps] of asked) {
    yield;
    yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
      const took = durations[index];
      if (took === null) continue;
      for (const event of traces[index].events) {
        const at = steps.get(event.activity);
        if (!at || at.last === index || saysNothing(cellAt(event, key) ?? "")) continue;
        at.last = index;
        at.list.push(took);
      }
    } });
    found.set(key, new Map([...steps].map(([step, { list }]) => [step, inOrder(list.all())])));
  }
  return found;
}

/** Round OO: the durations, in order, of the cases that have a value of the column at any of their events. */
function* casesHolding(traces: readonly Trace[], key: string, durations: readonly (number | null)[]): Slices<Float64Array> {
  const list = numberList();
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
    const took = durations[index];
    if (took === null) continue;
    for (const event of traces[index].events) if (!saysNothing(cellAt(event, key) ?? "")) { list.push(took); break; }
  } });
  return inOrder(list.all());
}

const withAlso = (item: { label: string; also?: string[] }) => item.also ? `${item.label} (also ${item.also.join(", ")})` : item.label;

/**
 * Round LM-C21: values of different columns that hold the same cases (a
 * deadline and a planned end written alike, "deadline in December 2010" and
 * "enddate_planned in December 2010") are one finding: the first is named,
 * the others listed in its line.
 */
function sameCasesOnce<T extends { key: string; level: "case" | "event"; label: string; value?: string; cases: number; median: number; others: number; othersMedian: number; also?: string[] }>(items: T[], where: (item: T) => string = () => ""): T[] {
  const first = new Map<string, T>();
  const out: T[] = [];
  // Round LM-C216: a value read on every step of the same cases is named on two of them; how many more there are is counted.
  const named = new Map<T, Map<string, { at: number; steps: number; label: string }>>();
  for (const item of items) {
    const id = `${where(item)}\u0000${item.cases}\u0000${item.median}\u0000${item.others}\u0000${item.othersMedian}`;
    const lead = first.get(id);
    // Round LM-C22: or one value on two steps of the same cases (Team “Risk” on “Approve” and on “Escalate”).
    if (lead && (lead.key !== item.key || (lead.value === item.value && lead.label !== item.label))) {
      const also = lead.also ??= [], values = named.get(lead) ?? named.set(lead, new Map()).get(lead)!, value = `${item.level}:${item.key}\u0000${item.value}`, before = values.get(value);
      if (before) { before.steps++; also[before.at] = `${before.label} and on ${before.steps} more ${before.steps === 1 ? "step" : "steps"}`; }
      else { values.set(value, { at: also.length, steps: 0, label: item.label }); also.push(item.label); }
      continue;
    }
    if (!lead) first.set(id, item);
    out.push(item);
  }
  return out;
}

/**
 * Round LM-C65: the first `limit` of `sorted`, a value that nearly the same
 * cases hold on several steps named once: "Seriousness “High”", not again
 * "… on “Assign”", "… on “Resolve”" and "… on “Closed”" with the same
 * durations. The value read on the whole case stands for the others.
 */
function toldOnce<T extends { key: string; value: string; cases: number; median: number; othersMedian: number }>(sorted: readonly T[], limit: number, plain: (item: T) => boolean): T[] {
  const near = (a: number, b: number) => Math.abs(a - b) <= 0.1 * Math.max(a, b);
  const told: T[] = [];
  for (const item of sorted) {
    const at = told.findIndex((other) => other.key === item.key && other.value === item.value && near(other.cases, item.cases)
      && near(other.median, item.median) && near(other.othersMedian, item.othersMedian));
    if (at < 0) { if (told.length < limit) told.push(item); }
    else if (plain(item) && !plain(told[at])) told[at] = item;
  }
  return told;
}

/** Round LM-C19: the longer and shorter cases' values as a sheet (durations in hours). */
export function durationStandOutTable(items: readonly DurationStandOut[]): SheetTable {
  return {
    name: "Longer or shorter cases",
    columns: [
      { header: "Value" }, { header: "Cases with it", kind: "count" }, { header: "Their median duration (hours)", kind: "hours" },
      { header: "Other cases", kind: "count" }, { header: "Their median duration (hours)", kind: "hours" }, { header: "Longer or shorter" },
      // Round LM-C21: which cases the value was compared with.
      { header: "Compared with" }, { header: "Where" }, ...(items.some(({ ends }) => ends) ? [{ header: "Why" }] : []),
    ],
    rows: withNumbers(items).map((item) => [withAlso(item), item.cases, item.median / 3600, item.others, item.othersMedian / 3600, item.median > item.othersMedian ? "longer" : "shorter",
      `the other cases${item.among ? ` ${item.among}` : ""}${item.reached ? ", of those that get to the end" : ""}`, whereLongerWords(item.within, inHours), ...(items.some(({ ends }) => ends) ? [item.ends ? endedOtherwiseWords(item.ends) : ""] : [])]),
  };
}

/**
 * Round LM-C20: a value whose cases typically wait notably longer (or
 * shorter) at one step than the other cases there: from the step before to
 * it, or (for a column read on the step itself) from it to the next step.
 */
export interface WaitStandOut {
  key: string;
  level: "case" | "event";
  /** The step, by index. */
  step: number;
  /** "before": from the case's step before to `step`; "after": from `step` to the case's next step. */
  direction: "before" | "after";
  /** The step on the other side of the wait in 90 % or more of these cases, else null. */
  neighbour: number | null;
  /** The value was read on `step` itself (a column that changes within cases). */
  onStep: boolean;
  /** "Channel “Partner”", "Team “Risk” on “Approve”". */
  label: string;
  value: string;
  /** Cases with the value and a wait there, and their median wait (seconds). */
  cases: number;
  median: number;
  /** The other cases with a wait there, and theirs. */
  others: number;
  othersMedian: number;
  /** Round OP: the others are only those with a value of the column on the step, where some come to it without one ("with an assignee on “In Review”"). */
  among?: string;
  /** The row a Keep in the stand-out's line sends. */
  row: AttributeValueRow;
  /** Round LM-C21: other columns with the same cases and waits, named once in this line. */
  also?: string[];
  /** Round LM-C116: where else its cases wait longer (or shorter, as here), the widest gap first. */
  further?: readonly WaitStandOut[];
  /** Round LM-C120: the value of another column with which nearly all of the difference lies. */
  /** Round LM-C167: the typical times with the other numbers of the column, where they go up or down with them. */
  numbers?: readonly OtherNumber<WaitStandOut>[];
  within?: PlacedTimes;
}

/**
 * Round LM-C120: each of `items` with the value of another column its difference lies with, where there is one
 * (where-longer.ts). `finding` gives a case's time and whether it has the value; null for one that is not looked at.
 */
function* placed<T extends { key: string; level: "case" | "event"; label: string; within?: PlacedTimes }>(traces: readonly Trace[], items: readonly T[], breakdowns: readonly AttributeBreakdown[], finding: (item: T) => Omit<TimedFinding, "column"> | null): Slices<T[]> {
  const entries = breakdowns.filter((entry) => (entry.level === "case" || entry.perCase) && !entry.dates && !entry.list && entry.values.length > 0 && !entry.values[0].period && !entry.values[0].picked && !saysOutcome(entry.key) && !paidForSteps(traces, entry));
  if (!items.length || !entries.length) return [...items];
  const asked: { item: T; finding: TimedFinding }[] = [];
  for (const item of items) { const found = finding(item); if (found) asked.push({ item, finding: { ...found, column: `${item.level}:${item.key}` } }); yield; }
  if (!asked.length) return [...items];
  const columns: PlaceColumn[] = [];
  for (const entry of entries) {
    columns.push({ id: `${entry.level}:${entry.key}`, of: rowsOfCases(traces, entry), labels: entry.values.map((row) => saysNothing(row.value) ? null : `${entry.key} ${row.band ? bandWords(row.label) : `“${row.label}”`}`) });
    yield;
  }
  const places = yield* whereLongerSlices(asked.map((one) => one.finding), columns);
  const told = items.map((item) => { const place = places[asked.findIndex((one) => one.item === item)]; return place ? { ...item, within: place } : item; });
  // "Region “South”, above all with Kind “Liability”" and "Kind “Liability”, above all with Region “South”" are one finding.
  return told.filter((item, at) => !told.slice(0, at).some((other) => other.within && item.within && !other.within.not && !item.within.not && other.within.label === item.label && item.within.label === other.label && other.within.there.cases === item.within.there.cases));
}

/**
 * Round LM-C193: the most frequent items of the log's lists, each a column of its own: a case holds the item or does not. `most` of them
 * in all, each held, and not held, by `fewest` of the `size` cases or more.
 */
export function itemColumns(breakdowns: readonly AttributeBreakdown[], size: number, fewest: number, most = MOST_ITEMS): AttributeBreakdown[] {
  const columns: AttributeBreakdown[] = [];
  for (const entry of breakdowns) if ((entry.level === "case" || entry.perCase) && entry.list) for (const row of entry.values) {
    if (columns.length >= most) return columns;
    if (row.item && row.cases >= fewest && size - row.cases >= fewest) columns.push({ ...entry, values: [row] });
  }
  return columns;
}
/** Round LM-C192: items of the log's lists looked at, the most frequent of each first. */
const MOST_ITEMS = 12;
/** The column a finding is of: of a list's items each has its own (`itemColumns`). */
const columnOf = (columns: readonly AttributeBreakdown[], { key, level, row }: { key: string; level: string; row: AttributeValueRow }) => columns.findIndex((entry) => entry.key === key && entry.level === level && (!entry.list || entry.values.includes(row)));

/** Which row of a column a value is in (-1: none of those listed), remembering the last one looked up. */
function rowLookup({ values }: Pick<AttributeBreakdown, "values">): (text: string | null | undefined) => number {
  if (values.length === 1 && values[0].item) { const holds = rowTest(values[0]); return (text) => holds(text) ? 0 : -1; }
  const exact = new Map(values.map((row, index) => [row.value, index]));
  // The one that is no range is the 0 that stands for none given.
  const bands = values[0]?.band ? values.map((row) => row.band ?? { min: 0, max: 0 }) : null;
  let lastText = "", lastFound = -1;
  return (text) => {
    if (text === null || text === undefined || text === "") return -1;
    if (text === lastText) return lastFound;
    let found = -1;
    if (bands) {
      // An amount differs in most cases: read, not remembered.
      const trimmed = text.trim();
      if (NUMBER.test(trimmed)) {
        const number = Number(trimmed);
        for (let index = 0; index < bands.length; index++) if (number >= bands[index].min && number <= bands[index].max) { found = index; break; }
      }
    } else found = exact.get(text) ?? -1;
    lastText = text; lastFound = found;
    return found;
  };
}

const rowsKept = new WeakMap<readonly AttributeValueRow[], { traces: readonly Trace[]; id: string; of: Int16Array }>();
/** Round NK: `rowLookup` of every case's value, looked up once: four findings compare the cases by the same columns. */
export function rowsOfCases(traces: readonly Trace[], entry: AttributeBreakdown): Int16Array {
  const known = rowsKept.get(entry.values), id = `${entry.level}:${entry.key}`;
  if (known?.traces === traces && known.id === id) return known.of;
  const lookup = rowLookup(entry), of = new Int16Array(traces.length), coded = entry.level === "event" ? codedColumn(traces, entry.key) : null;
  if (coded) {
    // Round NL: each different value is looked up once.
    const { starts, codes, texts } = coded, rows = Int16Array.from([-1, ...texts.map(lookup)]);
    for (let index = 0; index < of.length; index++) {
      let at = starts[index];
      while (at < starts[index + 1] && !codes[at]) at++;
      of[index] = at < starts[index + 1] ? rows[codes[at]] : -1;
    }
  } else { const valueOf = caseValues(traces, entry); for (let index = 0; index < of.length; index++) of[index] = lookup(valueOf(index)); }
  rowsKept.set(entry.values, { traces, id, of });
  return of;
}

/** The findings compared with each other at most. */
const STANDING_MOST = 48;

/** Times of cases, in the log's order: whose each is, and at which of its events. */
interface TimesOfCases { cases: Int32Array; events: Int32Array | null; times: Float64Array }
/** The cases that took a time at all. */
function timedCases(durations: readonly (number | null)[]): TimesOfCases {
  const cases = numbersOf(Int32Array, durations, (_, index) => index).filter((index) => !Number.isNaN(durations[index] ?? NaN));
  return { cases, events: null, times: numbersOf(Float64Array, cases, (index) => durations[index]!) };
}

/**
 * Round LM-C78: those of `found` left once the ones that only stand in for another column's value are out
 * (stand-ins.ts). `timeOf` gives the time of a case the findings of one `subject` are about: the case's own duration,
 * or its wait at the finding's step (`event`: where the case first does it). Round NK: `timesOf` those of all its cases.
 */
function* withoutStandIns<T extends { key: string; level: "case" | "event"; step: number | null; row: AttributeValueRow; median: number; othersMedian: number }>(traces: readonly Trace[], found: readonly T[], breakdowns: readonly AttributeBreakdown[],
  subject: (item: T) => { id: string; onStep: boolean }, timesOf: (item: T) => TimesOfCases): Slices<T[]> {
  const subjects = new Map<string, T[]>();
  for (const item of found) { const { id } = subject(item); subjects.set(id, [...subjects.get(id) ?? [], item]); }
  const out = new Set<T>();
  // Round LM-C119: and those that differ only by the months their cases came in (same-months.ts).
  const months = startPeriods(numbersOf(Float64Array, traces, (trace) => eventTimes(trace)[0] ?? NaN));
  for (const items of subjects.values()) {
    yield;
    const all = timesOf(items[0]), stride = Math.ceil(all.times.length / STANDING_TIMES);
    const sampled = <List extends Int32Array | Float64Array>(list: List) => stride > 1 ? list.filter((_, index) => index % stride === 0) as List : list;
    const positions = sampled(all.cases), events = all.events && sampled(all.events);
    const columns = new Map<string, { values: Int32Array; of: (row: AttributeValueRow) => number }>();
    const standing = (item: T): Standing | null => {
      // Round LM-C193: a list's items share cases, so each is a column of its own: that those with "printer" take a day less is that few of them hold "laptop" too.
      const { onStep } = subject(item), tag = onStep ? undefined : item.row.item && item.row, column = `${item.level}:${item.key}:${onStep}${tag ? `:${tag.value}` : ""}`;
      let read = columns.get(column);
      if (!read) {
        const entry = breakdowns.find((other) => other.key === item.key && other.level === item.level);
        // A column that changes within the cases has no one value for each.
        if (!onStep && (!entry || item.row.period || item.row.picked || (entry.level === "event" && !entry.perCase))) return null;
        const values = new Int32Array(positions.length), known = new Map<string, number>(), rows = onStep ? null : rowsOfCases(traces, tag ? { ...entry!, values: [tag] } : entry!);
        positions.forEach((index, at) => {
          if (rows) { values[at] = tag ? Number(rows[index] === 0) : rows[index]; return; }
          const value = cellAt(traces[index].events[events![at]], item.key);
          if (!value) { values[at] = -1; return; }
          let place = known.get(value);
          if (place === undefined) known.set(value, place = known.size);
          values[at] = place;
        });
        columns.set(column, read = { values, of: onStep ? (row) => known.get(row.value) ?? -2 : tag ? () => 1 : (row) => entry!.values.indexOf(row) });
      }
      return { column, values: read.values, value: read.of(item.row) };
    };
    const read = sampled(all.times), places = ranks(read), started = numbersOf(Int32Array, positions, (index) => months[index]);
    for (const item of items) {
      const own = standing(item);
      if (own && onlyOtherMonths(places, numbersOf(Int8Array, own.values, (value) => value < 0 ? -1 : Number(value === own.value)), started)) out.add(item);
      yield;
    }
    for (const item of yield* standIns(items.filter((item) => !out.has(item)), read, standing)) out.add(item);
    // Round LM-C193: that requests with "training" are quicker is that fewer of them hold "laptop" or "access", which take longer: an item must
    // stand out without the cases of those of its list that go the other way, all of them at once.
    const longer = (item: T) => item.median > item.othersMedian;
    for (const item of items) {
      if (!item.row.item || out.has(item)) continue;
      const against = items.filter((other) => other.row.item && other.key === item.key && other.level === item.level && longer(other) !== longer(item) && !out.has(other)).map((other) => standing(other)!), own = standing(item)!;
      if (!against.length) continue;
      yield;
      const beside = read.filter((_, at) => against.every(({ values }) => values[at] !== 1)), part = read.filter((_, at) => own.values[at] === 1 && against.every(({ values }) => values[at] !== 1));
      const all = inOrder(Float64Array.from(beside)), held = inOrder(Float64Array.from(part)), left = apartInOrder(all, held) ? compareMedians(all, held, leastGap(traces)) : null;
      if (!left || longer(item) !== left.median > left.othersMedian) out.add(item);
    }
  }
  return found.filter((item) => !out.has(item));
}

/** Round QA: a value holds (nearly) all the cases of another one, and so many times as many. */
const HOLDS_ALL = 0.95, WIDER = 2;
/**
 * Round QA: columns lie within each other: a supplier is in one group, a shop in one region. "Vendor “Vendor 0765”: typically 32.8 days, the other cases 19.2" and three more vendors
 * stood above the "Vendor Group “Logistics”" they all are of, 27 days, though each was only the luckiest of its 370; and "country “Poland”" stood beside the one region of it that waits
 * long. Of two values that go the same way, one within the other, the narrow one is told where its cases still lie apart from the rest of the wide one, and the wide one where it does
 * without those. `place`: what the times are of; `parts`: each finding's times in order.
 */
function* withoutNarrower<T extends Compared & { cases: number }>(traces: readonly Trace[], found: readonly T[], breakdowns: readonly AttributeBreakdown[], place: (item: T) => string | null, parts: ReadonlyMap<T, Float64Array>, allOf: (item: T) => Float64Array): Slices<T[]> {
  interface Known { item: T; entry: AttributeBreakdown; rows: ReturnType<typeof rowsOfCases>; row: number; part: Float64Array }
  const together = new Map<string, Known[]>(), out = new Set<T>(), least = leastGap(traces);
  for (const item of found) {
    const at = place(item), row = item.row, part = parts.get(item);
    if (at === null || !part || !row || row.item || row.period || row.picked) continue;
    const entry = breakdowns.find((other) => other.key === item.key && other.level === item.level), own = entry ? entry.values.indexOf(row) : -1;
    if (!entry || own < 0 || entry.list || entry.level === "event" && !entry.perCase) continue;
    const id = `${at}\u0000${item.median > item.othersMedian}`, list = together.get(id), known = { item, entry, rows: rowsOfCases(traces, entry), row: own, part };
    if (list) list.push(known); else together.set(id, [known]);
  }
  // Where the first cases of each value stand, by column: enough to see which value of another column could hold them.
  const lying = new Map<AttributeBreakdown, Int32Array[]>();
  const casesOf = ({ entry, rows }: Known): Int32Array[] => {
    let lists = lying.get(entry);
    if (!lists) {
      const filled = new Int32Array(entry.values.length), size = Int32Array.from(entry.values, ({ cases }) => cases);
      lying.set(entry, lists = Array.from(size, (cases) => new Int32Array(cases)));
      for (let index = 0; index < rows.length; index++) { const row = rows[index]; if (row >= 0 && filled[row] < size[row]) lists[row][filled[row]++] = index; }
      lists = lists.map((list, row) => list.subarray(0, filled[row]));
      lying.set(entry, lists);
    }
    return lists;
  };
  const within = (narrow: Known, wide: Known): boolean => {
    if (narrow.entry === wide.entry || wide.item.cases < WIDER * narrow.item.cases) return false;
    const cases = casesOf(narrow)[narrow.row];
    let held = 0, missed = 0;
    for (const index of cases) if (wide.rows[index] === wide.row) held++; else if (++missed > (1 - HOLDS_ALL) * cases.length) return false;
    return held > 0;
  };
  const longer = ({ item }: Known) => item.median > item.othersMedian;
  for (const items of together.values()) {
    if (items.length < 2) continue;
    // The widest first: a shop is held against its region, unless that is told only of its country.
    const wideFirst = [...items].sort((a, b) => b.item.cases - a.item.cases);
    for (const wide of wideFirst) {
      if (out.has(wide.item)) continue;
      yield;
      const inside = wideFirst.filter((other) => !out.has(other.item) && within(other, wide));
      if (!inside.length) continue;
      const stays = inside.filter((narrow) => {
        const values = Math.max(1, Math.round(narrow.entry.distinct * wide.item.cases / traces.length));
        const compared = apartInOrder(wide.part, narrow.part, values) ? compareMedians(wide.part, narrow.part, least) : null;
        return compared !== null && compared.median > compared.othersMedian === longer(wide);
      });
      for (const narrow of inside) if (!stays.includes(narrow)) out.add(narrow.item);
      if (!stays.length) continue;
      // Of values within each other (a city, its shop) the times are taken out once.
      const apiece = stays.filter((narrow) => !stays.some((other) => other !== narrow && within(narrow, other))), taken = ascending(apiece.flatMap(({ part }) => Array.from(part)));
      const all = allOf(wide.item);
      if (!allWithin(wide.part, taken) || !allWithin(all, taken)) continue;
      const rest = without(wide.part, taken), others = without(all, taken);
      const left = rest.length >= DURATION_CASES && apartInOrder(others, rest) ? compareMedians(others, rest, least) : null;
      if (!left || left.median > left.othersMedian !== longer(wide)) out.add(wide.item);
    }
  }
  return out.size ? found.filter((item) => !out.has(item)) : [...found];
}

/**
 * Round LM-C20: whether a value's waits sit on another side of the typical
 * wait than the others' (Mood's median test: the shares of each above the
 * median of all, three standard errors apart). Waits gather at a few hours
 * and at a night, so a median alone can jump from one to the other on a
 * few cases; this also spares sorting the values that do not differ.
 * Round LM-C78: the bar rises with the number of values `looked` at (chance.ts).
 */
export function apart(all: Float64Array, part: ArrayLike<number>, looked = 1): boolean {
  return moodScore(all, part) >= errorsAmong(looked);
}

/**
 * Round LM-C168: or by the order of all of its times. The middle alone sees little of a value with 80 cases: that one
 * professor takes 39 days to read a thesis, the others 20, was not told, as each column looked at beside it raises the bar.
 * The shares above the middle must still lie three standard errors apart (`apart` of one looked at).
 */
function apartInOrder(all: Float64Array, part: Float64Array, looked = 1): boolean {
  const score = moodScore(all, part);
  if (score >= errorsAmong(looked)) return true;
  if (score < UNSURE) return false;
  const rank = Math.abs(rankScore(all, inOrder(part.slice()))), bar = errorsAmong(2 * looked);
  // Round LM-C211: of times counted in whole days many are the middle one itself, and which side they are on is a matter of luck.
  return rank >= bar && (score >= errorsAmong(1) || rank >= SURELY);
}

/** The smaller of two values that split the cases is named, but for one of nearly as many. */
const AS_MANY = 0.8;
/**
 * Round LM-C211: "Manufacturer “Kern”: typically 2.3 days (444 cases), the others 5 days (449)": the parts of the other one take
 * long, and that is what is looked for. Of two values with about as many cases the slower one is named.
 */
const namesBoth = (one: { cases: number; median: number }, other: { cases: number; median: number }): boolean =>
  Math.min(one.cases, other.cases) >= AS_MANY * Math.max(one.cases, other.cases) && one.median !== other.median ? one.median > other.median : one.cases < other.cases;

/** Round LM-C78: whether a value's times, and the others', are enough to be compared (each such value is one looked at). */
export const comparable = (all: number, part: number): boolean => part >= DURATION_CASES && all - part >= DURATION_CASES;

/**
 * Round LM-C21: how far apart `part` is from the rest by Mood's median test,
 * in standard errors (0 when too few). Waits counted in working hours gather
 * on a few values (4.0 and 8.0 working hours), so two values of one column can
 * lie the same median gap from the rest; this says which one splits the
 * cases more cleanly.
 */
function moodScore(all: Float64Array, part: ArrayLike<number>): number {
  const size = part.length, rest = all.length - size;
  if (size < DURATION_CASES || rest < DURATION_CASES) return 0;
  const middle = median(all)!;
  // Waits above the median of all: in `all` by binary search, in `part` by counting.
  const upTo = (past: (value: number) => boolean) => { let low = 0, high = all.length; while (low < high) { const mid = (low + high) >> 1; if (past(all[mid])) high = mid; else low = mid + 1; } return low; };
  let above = all.length - upTo((value) => value > middle);
  // Round LM-C137: of dates without a time, two thirds may take the same 6 days, the median, and none more: those at it are
  // then set beside the shorter ones, whichever parts the cases more evenly.
  const from = all.length - upTo((value) => value >= middle), atIt = Math.abs(from - all.length / 2) < Math.abs(above - all.length / 2);
  if (atIt) above = from;
  let partAbove = 0;
  for (let index = 0; index < size; index++) if (atIt ? part[index] >= middle : part[index] > middle) partAbove++;
  const share = above / all.length;
  const error = Math.sqrt(share * (1 - share) * (1 / size + 1 / rest));
  return error > 0 ? Math.abs(partAbove / size - (above - partAbove) / rest) / error : 0;
}

/** Round LM-C20: where a wait is, in words ("from “Check credit” to “Approve”", "from “Approve” to the next step"). */
export function waitWords(item: Pick<WaitStandOut, "step" | "direction" | "neighbour">, activities: readonly string[]): string {
  const name = (step: number) => `“${activities[step] ?? `step ${step + 1}`}”`;
  if (item.direction === "before") return item.neighbour !== null ? `from ${name(item.neighbour)} to ${name(item.step)}` : `from the step before to ${name(item.step)}`;
  return item.neighbour !== null ? `from ${name(item.step)} to ${name(item.neighbour)}` : `from ${name(item.step)} to the next step`;
}

/** Steps with more different values than this on a column are not compared (an id per event). */
const WAIT_STEP_VALUES = LISTED_WHOLE;

/**
 * Round LM-C20: the values whose cases typically wait notably longer or
 * shorter at a step than the other cases reaching that step (each case's
 * first time there): a value per case (a channel, a range of amounts) by the
 * wait from the step before; a column that changes within cases by its value
 * on the step, before it and after it (a team holding the order once it
 * approved). Compared as `durationStandOuts` compares case durations; two
 * values that split the cases are named once; longest gaps first, longer
 * before shorter.
 */
export function waitStandOuts(traces: readonly Trace[], breakdowns: readonly AttributeBreakdown[], activities: readonly string[], limit = 5, measure: SpanMeasure = calendar): WaitStandOut[] {
  return wholly(waitStandOutSlices(traces, breakdowns, activities, limit, measure));
}

/** Round LM-C33: `waitStandOuts` in slices (see slices.ts). */
export function* waitStandOutSlices(traces: readonly Trace[], columns: readonly AttributeBreakdown[], activities: readonly string[], limit = 5, measure: SpanMeasure = calendar, /** Round QG: which waits on a step are told elsewhere already; asked only where there are such. */ toldElsewhere?: () => Slices<(item: WaitStandOut) => boolean>): Slices<WaitStandOut[]> {
  const least = leastGap(traces);
  const breakdowns = withoutInTime(tellingColumns(columns), traces.length), marks = yield* marksSlices(traces, breakdowns);
  // Round LM-C218: which etch a lot was held at is read on the step, not of the lot (marked-steps.ts).
  const oneTime = (entry: AttributeBreakdown) => entry.level === "event" && entry.perCase && marks.get(entry.key)?.oneTime === true;
  // Round LM-C193: requests with the label "access" wait 40 hours to be approved, the others 16, was said nowhere: a list's items are asked as well, each beside all cases that do not hold it.
  const perCase = [...breakdowns.filter((entry) => (entry.level === "case" || entry.perCase) && !oneTime(entry) && !entry.dates && !entry.list && entry.values.length > 0 && !entry.values[0].period && !entry.values[0].picked), ...itemColumns(breakdowns, traces.length, DURATION_CASES)];
  const varying = new Set(breakdowns.filter((entry) => entry.level === "event" && (!entry.perCase || oneTime(entry)) && entry.values.length > 0 && !entry.values[0].band && !entry.values[0].period && !entry.list).map((entry) => entry.key));
  if (perCase.length === 0 && varying.size === 0) return [];
  const varyingKeys = [...varying];
  const starts = logStartSource(traces);
  // Round NK: per step, each case's wait once, parted by a column's values only when its turn comes: a list for every
  // value of 20 columns at every step took each wait 20 times.
  type Noted = { cases: Places; events: Places; times: Numbers };
  const note = (map: Map<number, Noted>, step: number, index: number, event: number, time: number) => {
    let list = map.get(step);
    if (!list) map.set(step, list = { cases: placeList(), events: placeList(), times: numberList() });
    list.cases.push(index); list.events.push(event); list.times.push(time);
  };
  const notedBefore = new Map<number, Noted>(), notedAfter = new Map<number, Noted>();
  type OnStep = { cases: number; before: Numbers; after: Numbers };
  let byStep = new Map<number, Map<string, Map<string, WaitsOfValue>>>();
  // Round NL: each step's first event in a case, with its waits, parted by the numbers of the columns' values afterwards.
  const coded = varying.size ? codedEvents(traces, varying) : null, visits = coded && { at: placeList(), before: numberList(), after: numberList() };
  let seen = new Int32Array(64).fill(-1);
  const waits = waitsFrom(new Map((yield* stepPairSlices(yield* casesOfLogSlices(traces, activities))).map(({ from, to }) => [to, from])), starts, measure);
  yield* inChunks(traces.length, (from, to) => {
    for (let index = from; index < to; index++) {
    const trace = traces[index];
    const events = trace.events;
    if (events.length < 2) continue;
    for (let position = 0; position < events.length; position++) {
      const event = events[position], step = event.activity;
      if (step >= seen.length) { const grown = new Int32Array(Math.max(step + 1, seen.length * 2)).fill(-1); grown.set(seen); seen = grown; }
      if (seen[step] === index) continue;
      seen[step] = index;
      const before = waits.of(trace, position, false);
      if (!Number.isNaN(before)) note(notedBefore, step, index, position, before);
      if (varying.size === 0) continue;
      const after = waits.of(trace, position, true);
      if (!Number.isNaN(after)) note(notedAfter, step, index, position, after);
      if (visits) { visits.at.push(coded!.starts[index] + position); visits.before.push(before); visits.after.push(after); continue; }
      const attributes = event.attributes;
      if (!attributes) continue;
      for (const key of varyingKeys) {
        const value = attributes[key];
        if (value === null || value === undefined || value === "") continue;
        let keys = byStep.get(step);
        if (!keys) byStep.set(step, keys = new Map());
        let values = keys.get(key);
        if (!values) keys.set(key, values = new Map());
        let found = values.get(value) as OnStep | undefined;
        if (!found) values.set(value, found = { cases: 0, before: numberList(), after: numberList() });
        found.cases += 1;
        if (!Number.isNaN(before)) found.before.push(before);
        if (!Number.isNaN(after)) found.after.push(after);
      }
    }
  } });
  yield;
  if (visits) byStep = yield* waitsByValue(coded!, visits.at.all(), visits.before.all(), visits.after.all());
  const whole = (map: ReadonlyMap<number, Noted>) => new Map([...map].map(([step, { cases, events, times }]): [number, TimesOfCases] => [step, { cases: cases.all(), events: events.all(), times: times.all() }]));
  const allBefore = whole(notedBefore), allAfter = whole(notedAfter);
  notedBefore.clear(); notedAfter.clear();
  const sortedAll = new Map<Map<number, TimesOfCases>, Map<number, Float64Array>>();
  const allOf = (map: Map<number, TimesOfCases>, step: number) => {
    let cache = sortedAll.get(map);
    if (!cache) sortedAll.set(map, cache = new Map());
    let found = cache.get(step);
    if (!found) cache.set(step, found = ascending(map.get(step)?.times ?? []));
    return found;
  };
  const found: WaitStandOut[] = [];
  const parts = new Map<WaitStandOut, Float64Array>();
  const keep = (item: WaitStandOut, part: Float64Array) => { found.push(item); parts.set(item, part); };
  const valueWords = (row: AttributeValueRow) => row.band ? bandWords(row.label) : row.item ? `holding “${row.label}”` : `“${row.label}”`;
  // Round LM-C78: how many values there are to look at, at every step together (chance.ts).
  let looked = 0;
  // How many of a step's waits each value of a column has, by its row.
  const counted = new Map<number, Int32Array[]>();
  for (const [step, { cases }] of allBefore) {
    counted.set(step, perCase.map((entry) => {
      const rows = rowsOfCases(traces, entry), counts = new Int32Array(entry.values.length);
      for (let at = 0; at < cases.length; at++) { const row = rows[cases[at]]; if (row >= 0) counts[row]++; }
      for (const count of counts) if (comparable(cases.length, count)) looked++;
      return counts;
    }));
    yield;
  }
  // Round OP: a value read on a step is held against the cases with one there, as for how long they take (`casesWithValue`).
  const valuedOn = new Map<string, { size: number; times: Float64Array | null; waits: WaitsOfValue["before"][] }>(), onStepId = (key: string, step: number, direction: "before" | "after") => `${step}:${direction}:${key}`;
  for (const [step, keys] of byStep) for (const [key, values] of keys) if (values.size <= WAIT_STEP_VALUES) for (const direction of ["before", "after"] as const) {
    const telling = [...values].filter(([value]) => !saysNothing(value)).map(([, own]) => own[direction]), size = telling.reduce((sum, own) => sum + own.length, 0), all = (direction === "before" ? allBefore : allAfter).get(step)?.times.length ?? 0;
    const some = telling.length > 1 && size < all;
    if (some) valuedOn.set(onStepId(key, step, direction), { size, times: null, waits: telling });
    for (const own of values.values()) if (comparable(some ? size : all, own[direction].length)) looked++;
  }
  /** The waits a value of the column on the step is held against, in order. */
  const allOnStep = (key: string, step: number, direction: "before" | "after"): Float64Array => {
    const valued = valuedOn.get(onStepId(key, step, direction));
    if (!valued) return allOf(direction === "before" ? allBefore : allAfter, step);
    if (!valued.times) {
      const times = valued.times = new Float64Array(valued.size);
      let at = 0;
      for (const own of valued.waits) { times.set(own.all(), at); at += own.length; }
      inOrder(times);
    }
    return valued.times;
  };
  // Round NQ: the waits of every value go into the same space, one column after another (see `roomFor`, sorted.ts).
  let room = new Float64Array(0);
  /** Round OP: what the values of a column that some cases have no value of are held against, by column and place. */
  const amongValued = new Map<string, Float64Array>(), valuedId = ({ key, level }: { key: string; level: "case" | "event" }, step: number, way: number | null) => `${step}:${way ?? ""}:${level}:${key}`;
  /** The values that wait apart from the others among the waits of `times`: a step's, or (`way`) those of the cases that come to it from one step. */
  const considerAt = function* (step: number, { cases, times }: TimesOfCases, all: Float64Array, countsOf: readonly Int32Array[], looked: number, way: number | null, again = false): Slices<void> {
    if (all.length < 2 * DURATION_CASES) return;
    if (room.length < cases.length) room = new Float64Array(cases.length);
    for (const [column, entry] of perCase.entries()) {
      // Round LM-C189: a rating given at the end is no reason for a wait before it.
      if (givenAfter(traces, entry)?.(step)) continue;
      const counts = countsOf[column], rows = rowsOfCases(traces, entry);
      // Too few cases, or too few others: nothing is said of the value (`apart`).
      const told = (row: number) => comparable(all.length, counts[row]) && !saysNothing(entry.values[row].value);
      if (!entry.values.some((_, row) => told(row))) continue;
      yield;
      // Round OY: a number that is this wait ("TAXI_OUT") says nothing of it, and took the place of what does (the airport that is slow).
      if (entry.numeric) { const valueOf = caseValues(traces, entry); if (restatesSpan(cases.length, (at) => valueOf(cases[at]), (at) => times[at], 1, false, isPrice(entry))) continue; }
      let taken = 0;
      const parts = Array.from(counts, (count) => room.subarray(taken, taken += count)), filled = new Int32Array(counts.length);
      for (let at = 0; at < cases.length; at++) { const row = rows[cases[at]]; if (row >= 0) parts[row][filled[row]++] = times[at]; }
      // Round OP: a reviewer is beside the other reviewers, not the cases nobody reviewed ("no reviewer" has a line of its own where a column has one value).
      let valued: Float64Array | null = null;
      const telling = entry.values.flatMap(({ value, item }, row) => item || saysNothing(value) || !counts[row] ? [] : [row]);
      if (telling.length > 1 && !entry.more && !entry.list) {
        const size = telling.reduce((sum, row) => sum + counts[row], 0);
        if (size < all.length) {
          valued = new Float64Array(size);
          let at = 0;
          for (const row of telling) { valued.set(parts[row], at); at += counts[row]; }
          inOrder(valued);
        }
      }
      const none = entry.values.findIndex((value) => saysNothing(value.value)), given = valued ?? (none >= 0 && counts[none] > 0 ? without(all, ascending(parts[none])) : all);
      for (let place = 0; place < parts.length; place++) {
      if (!told(place) || again && counts[place] < Math.max(2 * DURATION_CASES, OFTEN_BACK * all.length)) continue;
      const row = entry.values[place], part = parts[place];
      if (way !== null && !again && ofAllWays.has(JSON.stringify([step, entry.level, entry.key, row.label])) || !apartInOrder(valued ?? all, part, looked)) continue;
      inOrder(part);
      const base = given;
      if (base !== all && !valued && !apartInOrder(base, part, looked)) continue;
      const compared = compareMedians(base, part, least);
      if (compared && valued) amongValued.set(valuedId(entry, step, way), valued);
      if (compared) keep({ key: entry.key, level: entry.level, step, direction: "before", neighbour: way, onStep: false, label: `${entry.key} ${valueWords(row)}`, value: row.band ? row.label : row.value, ...compared, ...(valued ? { among: `with ${withArticle(entry.key)}` } : {}), row }, part.slice());
      }
    }
  };
  const ofAllWays = new Set<string>();
  for (const [step, noted] of allBefore) { yield; yield* considerAt(step, noted, allOf(allBefore, step), counted.get(step)!, looked, null); }
  // Round LM-C172: approvals that take one plant three days instead of one were not told where most of its orders need none and go
  // on at once: the waits of each way to a step by themselves too, for the values that do not stand out in all of them. They have
  // a bar of their own (chance.ts), so that the others are not held to a higher one, and a higher one, as they come on top of those.
  for (const { step, key, level, row } of found) ofAllWays.add(JSON.stringify([step, level, key, row.label]));
  const byWay = perCase.length ? yield* waitsByWay(traces, allBefore, waits) : new Map<string, WaysTo>();
  // Round LM-C305: and where cases come back to a step, the waits that end there then: a request waits twelve days in "Parts Ordered" until it is
  // "In Progress" again, which it was once before, and only the waits before a step's first time were looked at. A bar of their own again.
  const again = perCase.length ? yield* waitsOnReturn(traces, byWay, waits) : new Map<string, WaysTo>();
  for (const [ways, onReturn] of [[byWay, false], [again, true]] as const) {
    const countsByWay = new Map<WaysTo, Int32Array[]>();
    let lookedByWay = looked;
    for (const way of ways.values()) {
      yield;
      countsByWay.set(way, perCase.map((entry) => {
        const rows = rowsOfCases(traces, entry), counts = new Int32Array(entry.values.length);
        for (const index of way.noted.cases) if (rows[index] >= 0) counts[rows[index]]++;
        for (const count of counts) if (comparable(way.noted.cases.length, count)) lookedByWay++;
        return counts;
      }));
    }
    for (const [way, counts] of countsByWay) yield* considerAt(way.step, way.noted, way.all, counts, BY_WAY_STRICTER * lookedByWay, way.from, onReturn);
  }
  const wayOf = ({ step, neighbour }: WaitStandOut) => neighbour === null ? undefined : byWay.get(`${neighbour}>${step}`) ?? again.get(`${neighbour}>${step}`);
  for (const [step, keys] of byStep) {
    yield;
    const name = activities[step] ?? `step ${step + 1}`;
    for (const [key, values] of keys) {
      if (values.size > WAIT_STEP_VALUES) continue;
      for (const [value, samples] of [...values].sort((a, b) => b[1].cases - a[1].cases).slice(0, LISTED_WHOLE)) {
        if (saysNothing(value)) continue;
        for (const direction of ["before", "after"] as const) {
          const all = allOnStep(key, step, direction);
          if (all.length < 2 * DURATION_CASES) continue;
          const part = samples[direction].all();
          if (!apart(all, part, looked)) continue;
          inOrder(part);
          const compared = compareMedians(all, part, least);
          if (compared) keep({ key, level: "event", step, direction, neighbour: null, onStep: true, label: `${key} “${value}” on “${name}”`, value, ...compared, ...(valuedOn.has(onStepId(key, step, direction)) ? { among: `with ${withArticle(key)} on “${name}”` } : {}), row: stepRow(value, samples.cases) }, part);
        }
      }
    }
  }
  // Round SW: nobody waits for what comes only because a case is late, nor does it say when what comes after it began.
  const flat = yield* casesOfLogSlices(traces, activities), ends = ({ step, direction, neighbour }: WaitStandOut) => direction === "before" ? [step, neighbour] : [neighbour], late = new Set<number>();
  for (const step of new Set(found.flatMap(ends))) if (step !== null && (yield* onlyWhenLate(flat, step))) late.add(step);
  if (late.size) found.splice(0, found.length, ...found.filter((item) => !ends(item).some((step) => step !== null && late.has(step))));
  // Round SY: nor from one step to another that goes on beside it, or that hardly a case goes to from there (side-by-side.ts).
  const wayOfWait = ({ step, direction, neighbour }: WaitStandOut) => neighbour === null ? [] : direction === "before" ? [{ from: neighbour, to: step }] : [{ from: step, to: neighbour }];
  const turns = yield* stepsInTurn(flat, found.flatMap(wayOfWait));
  if (found.some((item) => wayOfWait(item).some(({ from, to }) => turns.beside(from, to) || turns.hardly(from, to) || turns.reversed(from, to)))) found.splice(0, found.length, ...found.filter((item) => !wayOfWait(item).some(({ from, to }) => turns.beside(from, to) || turns.hardly(from, to) || turns.reversed(from, to))));
  // Two values that split the cases waiting there (Partner and Web) say one thing: the one with fewer cases is named (`namesBoth`).
  const complement = (item: WaitStandOut) => found.some((other) => other !== item && other.key === item.key && other.level === item.level && other.step === item.step
    && other.direction === item.direction && other.neighbour === item.neighbour && other.cases === item.others && other.others === item.cases && namesBoth(other, item));
  const allOfItem = (item: WaitStandOut) => item.onStep ? allOnStep(item.key, item.step, item.direction) : amongValued.get(valuedId(item, item.step, item.neighbour)) ?? wayOf(item)?.all ?? allOf(item.direction === "before" ? allBefore : allAfter, item.step);
  const at = ({ step, direction, neighbour }: WaitStandOut) => `${step}:${direction}${neighbour === null ? "" : `:${neighbour}`}`;
  // Each case has one value of a column there (its value, or the step's value the first time): none share.
  const standOut = (yield* withoutNarrower(traces, withoutEchoes(least, sameCasesOnce(withoutPrices(traces, found.filter((item) => !complement(item)), perCase, at), at), (item) => `${item.level}:${item.key}\u0000${at(item)}${item.row.item ? `\u0000${item.value}` : ""}`, parts,
    allOfItem, () => true), perCase, (item) => item.onStep ? null : at(item), parts, allOfItem)).sort(byGap);
  // Round QG: a slow machine took all five lines, one for each step it does, below the line that says so of all its steps: the next ones are asked for in
  // their place. What only stands in for it is left out with it first.
  const elsewhere = toldElsewhere && standOut.some(({ onStep, median, othersMedian }) => onStep && median > othersMedian) ? yield* toldElsewhere() : () => false;
  let others = 0;
  const told = standOut.filter((item) => others < STANDING_MOST && (elsewhere(item) || ++others));
  const timesOf = (item: WaitStandOut): TimesOfCases => wayOf(item)?.noted ?? (item.direction === "after" ? allAfter : allBefore).get(item.step)!;
  const apartFrom = (yield* withoutStandIns(traces, told, perCase, (item) => ({ id: at(item), onStep: item.onStep }), timesOf)).filter((item) => !elsewhere(item));
  // Round LM-C141: ranges of a number beside each other that wait about as long for a step are one.
  const ranged = ({ step, neighbour }: WaitStandOut) => `${step}:${neighbour ?? ""}`;
  const partOf = (item: WaitStandOut) => parts.get(item) ?? new Float64Array();
  const joinedOnStep = asOneOnStep(least, apartFrom, ({ onStep }) => onStep, partOf, allOfItem, (step) => activities[step] ?? `step ${step + 1}`);
  const own = [...new Map(joinedOnStep.map((item) => [ranged(item), item])).values()].flatMap((asked) => fromTheNumber(inARow(least, asOneFinding(least, joinedOnStep.filter((item) => ranged(item) === ranged(asked)), perCase, traces.length, partOf, allOfItem), perCase, partOf, allOfItem), perCase, (entry, rows) => {
    const { cases, times } = wayOf(asked)?.noted ?? allBefore.get(asked.step)!, row = rowsOfCases(traces, entry), within = new Set(rows);
    return inOrder(times.filter((_, at) => within.has(row[cases[at]])));
  }, (times, item) => compareMedians(allOfItem(item), times, least))).sort(byGap).slice(0, WAITS_TOLD_APART);
  // Round LM-C158: the wait after a step with one column's value and the wait before the next with another's may be the same waits of the same cases.
  const between = ({ step, neighbour, direction }: WaitStandOut) => neighbour === null ? `${step}:${direction}` : direction === "after" ? `${step}>${neighbour}` : `${neighbour}>${step}`;
  // Round LM-C199: and every number of a column with few of them by how long its cases wait there, as for how long they take (LM-C190): "affected_systems “6”"
  // and "“1”" were two findings, and that the wait goes up with each system was not said.
  const numbersOfWait = (item: WaitStandOut): InColumn[] | null => {
    const entry = item.onStep ? undefined : perCase[columnOf(perCase, item)], column = numbersOfColumn(entry);
    if (!column) return null;
    const { cases, times } = timesOf(item), rows = rowsOfCases(traces, entry!), parts = entry!.values.map(() => numberList());
    for (let at = 0; at < cases.length; at++) if (rows[cases[at]] >= 0) parts[rows[cases[at]]].push(times[at]);
    const waits = entry!.values.flatMap((row, at) => saysNothing(row.value) ? [] : [parts[at].length >= DURATION_CASES ? median(inOrder(parts[at].all())) : null]);
    return waits.every((wait) => wait !== null) ? column.map((own, at) => ({ ...own, median: waits[at]! })) : null;
  };
  const picked = oneLineAValue(numbersInOrder(toldOnce(sameCasesOnce((yield* alongTheSameWay(traces, own, perCase, timesOf, waits)).sort((a, b) => Number(a.onStep) - Number(b.onStep)), between)
    .sort((a, b) => byFew(traces)(a, b) || Math.abs(b.median - b.othersMedian) - Math.abs(a.median - a.othersMedian) || b.cases - a.cases || (a.label < b.label ? -1 : 1)), WAITS_TOLD_APART, (item) => !item.onStep), (item) => inNumbers(item, [item.onStep, item.step, item.direction, item.neighbour].join()), numbersOfWait), Infinity);
  const inPlace = (lines: readonly WaitStandOut[]) => [...lines].sort((a, b) => byFew(traces)(a, b) || Number(b.median > b.othersMedian) - Number(a.median > a.othersMedian) || Math.abs(b.median - b.othersMedian) - Math.abs(a.median - a.othersMedian));
  const waitsOfItem = (item: WaitStandOut, own: (index: number, value: string | null | undefined, wait: number) => void) => {
    const valueOf = item.onStep ? null : caseValues(traces, item), onReturn = item.onStep ? undefined : again.get(`${item.neighbour}>${item.step}`)?.noted;
    if (onReturn) { onReturn.cases.forEach((index, at) => own(index, valueOf!(index), onReturn.times[at])); return; }
    traces.forEach((trace, index) => {
      const position = firstOf(trace, item.step);
      // The others are those that came the same way, as the line's figures are (alongTheSameWay).
      if (position < 0 || item.neighbour !== null && stepAt(trace, waits.other(trace, position, item.direction === "after")) !== item.neighbour) return;
      own(index, valueOf ? valueOf(index) : cellAt(trace.events[position], item.key), waits.of(trace, position, item.direction === "after"));
    });
  };
  /**
   * Round LM-C182: whether a value waits less than the others only because one of these waits long: "Theatre 1" and "Theatre 3" were
   * each told as quicker than the other rooms, where the operations of Theatre 2 begin late on Mondays.
   */
  const onlyBesideOne = (item: WaitStandOut): boolean => {
    if (item.median >= item.othersMedian || item.row.band || item.row.picked || item.row.item) return false;
    const byValue = new Map<string, number[]>();
    waitsOfItem(item, (_, value, wait) => { if (!value || saysNothing(value) || Number.isNaN(wait)) return; const own = byValue.get(value); if (own) own.push(wait); else byValue.set(value, [wait]); });
    const others = [...byValue].filter(([value]) => value !== item.value);
    if (others.length < 2 || others.length > WAIT_STEP_VALUES) return false;
    // Round PB: how many of each value's waits are that short says on which side the middle one of the rest is; only between the two are they put in order.
    const near = (wait: number) => wait - item.median <= ONE_SLOW * (item.othersMedian - item.median);
    const short = others.map(([, own]) => own.reduce((sum, wait) => sum + Number(near(wait)), 0)), all = others.reduce((sum, [, own]) => sum + own.length, 0), shorts = short.reduce((sum, count) => sum + count, 0);
    return others.some(([one, held], at) => {
      const size = all - held.length, below = shorts - short[at], middle = Math.floor(size / 2);
      if (size < DURATION_CASES || below < middle) return false;
      if (below > middle) return true;
      return near(median(ascending(others.flatMap(([value, own]) => value === one ? [] : own)))!);
    });
  };
  /** Round SX: whether it is only that another step lies in the wait with the one value (step-between.ts). */
  const onlyParted = function* (item: WaitStandOut): Slices<boolean> {
    if (item.neighbour === null || item.row.picked || item.row.item) return false;
    const [from, to] = item.direction === "after" ? [item.step, item.neighbour] : [item.neighbour, item.step], valueOf = item.onStep ? (index: number) => { const at = firstOf(traces[index], item.step); return at < 0 ? null : cellAt(traces[index].events[at], item.key); } : caseValues(traces, item), holds = item.onStep ? null : rowTest(item.row);
    return yield* onlyPartedSlices(flat, from, to, (index) => { const value = valueOf(index); return !value || saysNothing(value) ? -1 : Number(holds ? holds(value) : holdsOnStep(item, value)); }, item.median - item.othersMedian, measure);
  };
  // Round OY: a line left out makes room for the next one, and the values of one column leave some to the others: calls of station 36, reached
  // after 8 minutes instead of 3, were not told, after three lines on which unit of a call was the fourth, fifth and sixth.
  const standing: WaitStandOut[] = [], over: WaitStandOut[] = [], ofColumn = new Map<string, number>();
  for (const item of picked) {
    if (standing.length >= limit) break;
    const id = `${item.level}:${item.key}`, before = ofColumn.get(id) ?? 0;
    if (before >= OF_ONE_COLUMN) { over.push(item); continue; }
    yield;
    if (onlyBesideOne(item) || (yield* onlyParted(item))) continue;
    ofColumn.set(id, before + 1); standing.push(item);
  }
  for (const item of over) { if (standing.length >= limit) break; yield; if (!onlyBesideOne(item) && !(yield* onlyParted(item))) standing.push(item); }
  return (yield* placed(traces, inPlace(standing).map((item) => toldByGap(traces, item, perCase)), breakdowns, (item) => {
    if (item.row.picked) return null;
    const times = new Float64Array(traces.length).fill(NaN), own = new Int8Array(traces.length).fill(-1), holds = item.onStep ? null : rowTest(item.row);
    waitsOfItem(item, (index, value, wait) => {
      times[index] = wait;
      if (item.row.item || value && !saysNothing(value)) own[index] = Number(holds ? holds(value) : holdsOnStep(item, value));
    });
    return { times, own };
  })).filter(({ median, othersMedian, within, further }) => within || further || Math.abs(median - othersMedian) >= WAITS_APART * Math.max(median, othersMedian));
}

/**
 * Round LM-C181: where a column has one value and most cases have it, the few without it are the finding: "phone_given “yes”:
 * typically 1.4 hours (1,540 cases), the others 16 hours (215)" reads "no phone_given: typically 16 hours (215), the others 1.4 hours".
 */
function toldByGap(traces: readonly Trace[], item: WaitStandOut, breakdowns: readonly AttributeBreakdown[]): WaitStandOut {
  const entry = item.onStep || item.row.item || item.cases <= item.others ? undefined : breakdowns.find((other) => other.key === item.key && other.level === item.level);
  if (!entry || entry.more || entry.values.filter(({ value }) => !saysNothing(value)).length !== 1 || item.row.band) return item;
  const valueOf = caseValues(traces, entry), ids = traces.flatMap(({ case_id }, index) => { const value = valueOf(index); return !value || saysNothing(value) ? [case_id] : []; });
  const { cases, median, others, othersMedian, further, ...rest } = item;
  return { ...rest, label: `no ${item.key}`, value: "", cases: others, median: othersMedian, others: cases, othersMedian: median, row: { ...item.row, value: "", label: `no ${item.key}`, cases: ids.length, picked: { ids, text: `cases with no ${item.key}` } },
    ...(further ? { further: further.map((one) => toldByGap(traces, one, breakdowns)) } : {}) };
}

/** Round LM-C305: how far apart two waits are for one to be told: "typically 17 hours, the others 18 hours" was. */
const WAITS_APART = 0.15;
/** Of the waits that end as cases come back to a step, the part a value must have: of 200 rooms, sixteen cleanings of one say nothing. */
const OFTEN_BACK = 0.05;
/** Round OY: the most values of one column among the waits told, as long as others have something to say. */
const OF_ONE_COLUMN = 2;
/** Round LM-C182: what is left of a value's shorter wait beside the others without the slowest of them, for it to be that one's. */
const ONE_SLOW = 0.25;

/** Round LM-C172: the waits of the cases that come to a step from another one, as they are and in order. */
interface WaysTo { from: number; step: number; noted: TimesOfCases; all: Float64Array }
/** Of all a step's waits, those of a way of more than this share are those of the step (alongTheSameWay names it). */
const ONLY_WAY = 0.9;
/** How many times as many values as were looked at a wait of one way counts for: these add a third to the lines told by chance, not as many again. */
const BY_WAY_STRICTER = 3;
/** The waits before each step by the step they begin at ("from>step"), where a step has several of these with cases enough to compare. */
function* waitsByWay(traces: readonly Trace[], before: ReadonlyMap<number, TimesOfCases>, waits: Waits): Slices<Map<string, WaysTo>> {
  const found = new Map<string, WaysTo>();
  for (const [step, { cases, events, times }] of before) {
    if (cases.length < 2 * DURATION_CASES) continue;
    const from = new Int32Array(cases.length).fill(-1), counts = new Map<number, number>();
    yield* inChunks(cases.length, (first, last) => { for (let place = first; place < last; place++) {
      const trace = traces[cases[place]], other = waits.other(trace, events![place], false);
      if (other < 0) continue;
      const own = from[place] = stepAt(trace, other)!;
      counts.set(own, (counts.get(own) ?? 0) + 1);
    } });
    // Round ON: each case goes to its own way at once; a step that 1,500 others lead to was read through for each of them.
    const ways = new Map<number, { noted: TimesOfCases; at: number }>();
    for (const [own, count] of counts) if (count >= 2 * DURATION_CASES && count <= ONLY_WAY * cases.length) ways.set(own, { noted: { cases: new Int32Array(count), events: new Int32Array(count), times: new Float64Array(count) }, at: 0 });
    if (!ways.size) continue;
    yield* inChunks(cases.length, (first, last) => { for (let place = first; place < last; place++) {
      const way = ways.get(from[place]);
      if (!way) continue;
      way.noted.cases[way.at] = cases[place]; way.noted.events![way.at] = events![place]; way.noted.times[way.at++] = times[place];
    } });
    for (const [own, { noted }] of ways) { found.set(`${own}>${step}`, { from: own, step, noted, all: ascending(noted.times) }); yield; }
  }
  return found;
}

/**
 * Round LM-C305: the waits from one step to another ("from>step") that hardly any case has before its first time at the step, as cases come back to it:
 * each case's first of them. Those of the ways above, and of a step's one way, are looked at already.
 */
function* waitsOnReturn(traces: readonly Trace[], ways: ReadonlyMap<string, WaysTo>, waits: Waits): Slices<Map<string, WaysTo>> {
  const found = new Map<string, WaysTo>(), pairs = new Map<string, { from: number; step: number; last: number; firsts: number; cases: Places; events: Places; times: Numbers }>();
  let seen = new Int32Array(64).fill(-1);
  yield* inChunks(traces.length, (first, last) => { for (let index = first; index < last; index++) {
    const trace = traces[index], size = eventsIn(trace);
    for (let position = 0; position < size; position++) {
      const step = stepAt(trace, position)!;
      if (step >= seen.length) { const grown = new Int32Array(Math.max(step + 1, seen.length * 2)).fill(-1); grown.set(seen); seen = grown; }
      const before = seen[step] === index;
      seen[step] = index;
      if (!position) continue;
      const other = waits.other(trace, position, false), from = other < 0 ? step : stepAt(trace, other)!;
      if (from === step) continue;
      const id = `${from}>${step}`;
      if (ways.has(id)) continue;
      let pair = pairs.get(id);
      if (!pair) pairs.set(id, pair = { from, step, last: -1, firsts: 0, cases: placeList(), events: placeList(), times: numberList() });
      if (pair.last === index) continue;
      pair.last = index;
      if (!before) pair.firsts++;
      const time = waits.of(trace, position, false);
      if (!Number.isNaN(time)) { pair.cases.push(index); pair.events.push(position); pair.times.push(time); }
    }
  } });
  for (const [id, { from, step, firsts, cases, events, times }] of pairs) {
    if (firsts >= 2 * DURATION_CASES || times.length < 2 * DURATION_CASES) continue;
    const noted = { cases: cases.all(), events: events.all(), times: times.all() };
    found.set(id, { from, step, noted, all: ascending(noted.times) });
    yield;
  }
  return found;
}

/** Other waits of a value named in its line. */
const FURTHER_WAITS = 2;
/** The waits of the cases with a value of a column at a step, before the step and after it. */
interface WaitsOfValue { cases: number; before: Pick<Numbers, "length" | "all">; after: Pick<Numbers, "length" | "all">; }
/** Round NL: the waits (NaN: none) at the events `ats`, by step, column and value, each in the order they are first met. */
function* waitsByValue({ steps, width, columns }: EventCodes, ats: Int32Array, before: Float64Array, after: Float64Array): Slices<Map<number, Map<string, Map<string, WaitsOfValue>>>> {
  const found: { step: number; key: string; first: number; values: Map<string, WaitsOfValue> }[] = [];
  for (const [key, { codes, texts }] of columns) {
    // A step with more values is not looked at (WAIT_STEP_VALUES): its waits are not gathered.
    const size = texts.length + 1, places = new Map<number, number>(), of = new Int32Array(ats.length).fill(-1), cells: { step: number; code: number; cases: number; first: number }[] = [], ofStep = new Int32Array(width);
    yield* inChunks(ats.length, (from, to) => { for (let visit = from; visit < to; visit++) {
      const at = ats[visit], code = codes[at], step = steps[at];
      if (!code || ofStep[step] > WAIT_STEP_VALUES) continue;
      const cell = step * size + code;
      let place = places.get(cell);
      if (place === undefined) { places.set(cell, place = cells.length); cells.push({ step, code, cases: 0, first: visit }); ofStep[step]++; }
      cells[place].cases++; of[visit] = place;
    } });
    const next = numbersOf(Int32Array, cells, () => 0);
    let end = 0;
    cells.forEach(({ cases }, place) => { next[place] = end; end += cases; });
    const begin = next.slice(), visits = new Int32Array(end);
    yield* inChunks(ats.length, (from, to) => { for (let visit = from; visit < to; visit++) if (of[visit] >= 0) visits[next[of[visit]]++] = visit; });
    const waits = (list: Float64Array, place: number) => {
      const own = visits.subarray(begin[place], next[place]);
      let length = 0;
      for (const visit of own) if (!Number.isNaN(list[visit])) length++;
      return { length, all: () => { const all = new Float64Array(length); let at = 0; for (const visit of own) if (!Number.isNaN(list[visit])) all[at++] = list[visit]; return all; } };
    };
    const bySteps = new Map<number, Map<string, WaitsOfValue>>();
    cells.forEach(({ step, code, cases, first }, place) => {
      let values = bySteps.get(step);
      if (!values) { bySteps.set(step, values = new Map()); found.push({ step, key, first, values }); }
      values.set(texts[code - 1], { cases, before: waits(before, place), after: waits(after, place) });
    });
    yield;
  }
  // Those of one event in the order of the columns: the sort leaves them.
  const byStep = new Map<number, Map<string, Map<string, WaitsOfValue>>>();
  for (const { step, key, values } of found.sort((a, b) => a.first - b.first)) byStep.set(step, (byStep.get(step) ?? new Map<string, Map<string, WaitsOfValue>>()).set(key, values));
  return byStep;
}

/** Of the widest gap between two waits of a value, the part another must have to come before it. */
const NEARLY_AS_WIDE = 0.75;
/**
 * Round LM-C116: the first `limit` values of `sorted`, each with the other places its cases wait longer (or shorter)
 * at: urgent samples are quicker at every step, and four lines that said so left room for one other finding.
 */
function oneLineAValue(sorted: readonly WaitStandOut[], limit: number): WaitStandOut[] {
  const lines = new Map<string, WaitStandOut[]>();
  for (const item of sorted) {
    const id = item.onStep ? item.label + item.direction : JSON.stringify([item.level, item.key, item.value, item.median > item.othersMedian]), line = lines.get(id);
    if (line) line.push(item); else if (lines.size < limit) lines.set(id, [item]);
  }
  // Round SZ: "typically 1.2 days, the others 1.1" is no line while the same cases wait ten days instead of one elsewhere.
  return [...lines.values()].map((all) => {
    const far = all.filter((item) => Math.abs(item.median - item.othersMedian) >= WAITS_APART * Math.max(item.median, item.othersMedian)), line = far.length ? far : all, lead = weightiest(line), others = line.filter((item) => item !== lead);
    return others.length ? { ...lead, further: others.slice(0, FURTHER_WAITS) } : lead;
  });
}
/**
 * Round LM-C221: the place a line begins with: one belt's bags wait 16 minutes to be sorted, the others 4, and the few checked a second time
 * wait 17 instead of 4. The line began with these 365, so what 3,900 wait for was held to be too little for the log's first lines.
 */
function weightiest(line: readonly WaitStandOut[]): WaitStandOut {
  const [first] = line, gap = (item: WaitStandOut) => item.median - item.othersMedian, lost = (item: WaitStandOut) => item.cases * Math.abs(gap(item));
  return line.reduce((best, item) => gap(item) * gap(first) > 0 && Math.abs(gap(item)) >= NEARLY_AS_WIDE * Math.abs(gap(first)) && lost(item) >= (best === first ? 2 : 1) * lost(best) && item !== best ? item : best, first);
}
/** The further places of a line in words, each wait beside the others': "from “Received” to “Prepared” (7 hours, the others 20 hours)". */
export const furtherWaitWords = ({ further }: WaitStandOut, activities: readonly string[], duration: (seconds: number) => string): string =>
  further?.map((item) => `${waitWords(item, activities)} (${duration(item.median)}, the others ${duration(item.othersMedian)})`).join(" and ") ?? "";

/** Of a value's waits at a step it is come to on several ways, the part with others beside them on the same way for these to be asked, and of the difference what must be left there. */
const WAY_BY_WAY = 0.5;
/** Round LM-C193: and the part that comes on a way of its own from which on that it waits less there says nothing of the value. */
const TAKES_OWN_WAY = 0.5;
/** Round LM-C199: and the part of the others that may come its way for that to be one of its own. */
const OTHERS_WAY = 0.1;
/** The widest waits told apart by the step on their other side before the few shown are picked. */
const WAITS_TOLD_APART = 24;
const byGap = (a: { median: number; othersMedian: number }, b: { median: number; othersMedian: number }) => Math.abs(b.median - b.othersMedian) - Math.abs(a.median - a.othersMedian);

/**
 * Round LM-C20: names the step on the other side of each wait, when 90 % or
 * more of its cases have the same one there ("from “Check credit” to
 * “Approve”"). Round LM-C77: the other cases are then those that came the same
 * way: cases sent through "Resuscitation" first wait less for the doctor than
 * those straight from "Triage" whatever their triage level, and the line said
 * both waits were "from “Resuscitation”". A value that waits as the others do
 * along that way is left out; where hardly any other case takes it, the line
 * compares with all of them and names no step.
 */
function* alongTheSameWay(traces: readonly Trace[], items: readonly WaitStandOut[], perCase: readonly AttributeBreakdown[], timesOf: (item: WaitStandOut) => TimesOfCases, waits: Waits): Slices<WaitStandOut[]> {
  if (items.length === 0) return [];
  type Sides = { part: Numbers; others: Numbers };
  const ways = items.map(() => new Map<number, Sides>());
  const tests = items.map((item) => {
    if (item.onStep) return null;
    const entry = perCase[columnOf(perCase, item)], nothing = new Set(entry.values.flatMap((row, index) => saysNothing(row.value) ? [index] : []));
    const { band } = item.row, held = new Set(entry.values.flatMap((row, index) => row === item.row || item.row.values?.includes(row.value) || band && row.band && row.band.min >= band.min && row.band.max <= band.max ? [index] : []));
    return { rows: rowsOfCases(traces, entry), held, nothing };
  });
  // Round NK: the step on the other side of each case's wait, looked for once for all values at the step.
  const waysOf = new Map<TimesOfCases, Int32Array>();
  for (const [at, item] of items.entries()) {
    const own = timesOf(item), after = item.direction === "after", test = tests[at];
    let sideways = waysOf.get(own);
    if (!sideways) {
      const steps = waysOf.set(own, sideways = new Int32Array(own.cases.length)).get(own)!;
      yield* inChunks(steps.length, (from, to) => { for (let place = from; place < to; place++) {
        const trace = traces[own.cases[place]], other = waits.other(trace, own.events![place], after);
        steps[place] = other < 0 ? -1 : stepAt(trace, other)!;
      } });
    }
    for (let place = 0; place < sideways.length; place++) {
      const way = sideways[place];
      if (way < 0) continue;
      const row = test ? test.rows[own.cases[place]] : -1;
      // A value that stands for none is no other value.
      if (test?.nothing.has(row) || test && row < 0 && item.among) continue;
      const onStep = test ? null : cellAt(traces[own.cases[place]].events[own.events![place]], item.key);
      if (!test && item.among && saysNothing(onStep ?? "")) continue;
      let sides = ways[at].get(way);
      if (!sides) ways[at].set(way, sides = { part: numberList(), others: numberList() });
      (test ? test.held.has(row) : holdsOnStep(item, onStep)) ? sides.part.push(own.times[place]) : sides.others.push(own.times[place]);
    }
    yield;
  }
  const saysTheWait = (item: WaitStandOut, way: number) => {
    const entry = perCase.find(({ key, level }) => key === item.key && level === item.level)!;
    if (!entry.numeric || way < 0) return false;
    const own = timesOf(item), sideways = waysOf.get(own)!, along = numbersOf(Int32Array, sideways, (_, place) => place).filter((place) => sideways[place] === way), valueOf = caseValues(traces, entry);
    return restatesSpan(along.length, (index) => valueOf(own.cases[along[index]]), (index) => own.times[along[index]], 1, false, isPrice(entry));
  };
  /**
   * Round LM-C199: whether a value's cases wait longer for a step only as they leave out one between: "Cases with Reminder “none”
   * typically wait 21.1 days from the step before to “Checked in”, the others 1 day" was told of appointments made as long ahead
   * as all others. The others' time is then the one from the same step (`way`), whatever they did since.
   */
  const passesBy = (place: number, item: WaitStandOut, way: number): boolean => {
    const test = tests[place];
    if (!test || way < 0 || item.direction !== "before" || item.median <= item.othersMedian) return false;
    const own = timesOf(item), sideways = waysOf.get(own)!, part = numberList(), others = numberList();
    let between = 0;
    for (let at = 0; at < sideways.length; at++) {
      const row = test.rows[own.cases[at]];
      if (sideways[at] < 0 || test.nothing.has(row) || row < 0 && item.among) continue;
      if (test.held.has(row)) { if (sideways[at] === way) part.push(own.times[at]); continue; }
      const trace = traces[own.cases[at]], position = own.events![at];
      let from = position - 1;
      while (from >= 0 && trace.events[from].activity !== way) from--;
      const time = from < 0 ? NaN : waits.since(trace, from, position);
      if (Number.isNaN(time)) continue;
      others.push(time);
      if (sideways[at] !== way) between++;
    }
    if (part.length < DURATION_CASES || between < WAY_BY_WAY * item.others) return false;
    const all = new Float64Array(part.length + others.length), mine = inOrder(part.all());
    all.set(mine); all.set(others.all(), mine.length); inOrder(all);
    const compared = apartInOrder(all, mine) ? compareMedians(all, mine, leastGap(traces)) : null;
    return !compared || compared.median - compared.othersMedian < WAY_BY_WAY * (item.median - item.othersMedian);
  };
  /** The most of its cases that come on one way hardly any of the others take. */
  const largest = (all: readonly Sides[]) => all.reduce((most, { part, others }) => others.length < DURATION_CASES ? Math.max(most, part.length) : most, 0);
  /** Whether a value that comes to the step on several ways waits longer (or shorter) than the others along each of them too, all in all. */
  const leftWayByWay = (item: WaitStandOut, all: readonly Sides[], total: number): boolean => {
    const sign = Math.sign(item.median - item.othersMedian);
    let beside = 0, gap = 0, score = 0, weights = 0;
    for (const { part, others } of all) if (others.length >= DURATION_CASES && part.length) {
      const own = inOrder(part.all()), both = new Float64Array(own.length + others.length), weight = own.length * others.length / both.length;
      both.set(own); both.set(others.all(), own.length);
      beside += own.length; gap += own.length * (median(own)! - median(inOrder(others.all()))!); score += Math.sqrt(weight) * rankScore(inOrder(both), own); weights += weight;
    }
    // Round LM-C193: "Labels “laptop”, from the step before to “Resolved”: 6.5 hours, the others 15": these are resolved once the laptop is handed over, which none of the others wait for.
    if (beside < WAY_BY_WAY * total) return sign > 0 && !comesFromElsewhere(item) || largest(all) < TAKES_OWN_WAY * total;
    return sign * gap / beside >= WAY_BY_WAY * Math.abs(item.median - item.othersMedian) && sign * score / Math.sqrt(weights) >= errorsAmong(1);
  };
  /**
   * Round PF: what a step is done with, on a way hardly any others come: that patients moved to a ward out of intensive care ("ward “ICU-1”") wait
   * two days for it, and the others four hours, is that they lay there meanwhile. It stood in the place of the ward whose patients wait long to go home.
   */
  const comesFromElsewhere = (item: WaitStandOut) => item.onStep && item.direction === "before";
  const kept: WaitStandOut[] = [];
  items.forEach((item, at) => {
    let way = -1, most = 0, total = 0, others = 0;
    for (const [step, { part, others: rest }] of ways[at]) { total += part.length; others += rest.length; if (part.length > most) { most = part.length; way = step; } }
    // Round LM-C176: a booking's seven nights are the days from "Check-in" to "Check-out": the number is the wait itself.
    if (tests[at] && saysTheWait(item, way)) return;
    const sides = ways[at].get(way);
    // Round LM-C179: a third of the trailers come back after a reminder only: the hours from that call were told as "“Trailer”, from the step before to “Returned”: 1.1 days, the others 2.1 days", of what is brought back latest.
    if (sides && most >= WAY_BY_WAY * total && sides.others.length < OTHERS_WAY * others && passesBy(at, item, way)) return;
    if (!sides || most < 0.9 * total) { if (leftWayByWay(item, [...ways[at].values()], total)) kept.push(item); return; }
    if (sides.others.length === others && most === total) { kept.push({ ...item, neighbour: way }); return; }
    // Round LM-C284: nor are declarations of fish quick to send, as they are sent once the health certificate is there, which no others need: a shorter wait on a way of its own says nothing (LM-C193).
    if (sides.others.length < DURATION_CASES) { if (!comesFromElsewhere(item) && item.median > item.othersMedian) kept.push(item); return; }
    const all = new Float64Array(sides.part.length + sides.others.length), part = inOrder(sides.part.all());
    all.set(part); all.set(sides.others.all(), part.length); inOrder(all);
    const compared = apartInOrder(all, part) ? compareMedians(all, part, leastGap(traces)) : null;
    if (compared && Math.sign(compared.median - compared.othersMedian) === Math.sign(item.median - item.othersMedian)) kept.push({ ...item, ...compared, neighbour: way });
  });
  // Round LM-C207: a repair that cost little is one not worth doing: which way its case came says how long the wait was, not the cost.
  return kept.filter((item) => item.neighbour !== null || item.direction !== "before" || !paidForSteps(traces, item));
}

/** Round LM-C108: the wait at an event: where other steps go on beside the one it waits for (step-spans.ts), the time from that one's first time in the case. */
interface Waits { /** The time from the event at `from` until the one at `position` begins. */ since: (trace: Trace, from: number, position: number) => number; of: (trace: Trace, position: number, after: boolean) => number; other: (trace: Trace, position: number, after: boolean) => number; }
function waitsFrom(partners: ReadonlyMap<number, number>, starts: StartSource | null, measure: SpanMeasure): Waits {
  // Round OR: by the steps' numbers: a step's waits lie case by case, and the events of a big log's case were made again for each of its steps.
  const partner = (trace: Trace, position: number, after: boolean) => {
    const from = after || !partners.size ? undefined : partners.get(stepAt(trace, position)!);
    return from === undefined ? undefined : firstOf(trace, from);
  };
  return {
    since: (trace, from, position) => { const start = eventTimes(trace)[from], end = beginTimes(trace, starts)[position]; return end >= start ? measure(start, end) : NaN; },
    of: (trace, position, after) => {
      const first = partner(trace, position, after);
      if (first === undefined) return waitAt(trace, starts, position, after, measure);
      const start = first < 0 || first >= position ? NaN : eventTimes(trace)[first], end = beginTimes(trace, starts)[position];
      return end >= start ? measure(start, end) : NaN;
    },
    other: (trace, position, after) => partner(trace, position, after) ?? neighbourAt(eventTimes(trace), position, after),
  };
}

/** Round LM-C20: the waits' stand-outs as a sheet (waits in hours). */
export function waitStandOutTable(items: readonly WaitStandOut[], activities: readonly string[]): SheetTable {
  const among = items.some((item) => item.among);
  return {
    name: "Longer or shorter waits",
    columns: [
      { header: "Value" }, { header: "Wait" }, { header: "Cases with it", kind: "count" }, { header: "Their median wait (hours)", kind: "hours" },
      { header: "Other cases", kind: "count" }, { header: "Their median wait (hours)", kind: "hours" }, { header: "Longer or shorter" }, { header: "Where" }, ...(among ? [{ header: "Compared with" }] : []),
    ],
    rows: withNumbers(items).flatMap((item) => [item, ...item.further ?? []]).map((item) => [withAlso(item), waitWords(item, activities), item.cases, item.median / 3600, item.others, item.othersMedian / 3600, item.median > item.othersMedian ? "longer" : "shorter", whereLongerWords(item.within, inHours), ...(among ? [`the other cases${item.among ? ` ${item.among}` : ""}`] : [])]),
  };
}

/**
 * Round LM-C21: a sheet whose durations were counted in working hours says so
 * in its headers ("Median case duration (working hours)"); the time past a
 * due date stays on the calendar.
 */
export function inWorkingHours(table: SheetTable): SheetTable {
  return { ...table, columns: table.columns.map((column) => column.kind === "hours" && !/past the date/u.test(column.header) ? { ...column, header: column.header.replace(/\(hours\)$/u, "(working hours)") } : column) };
}

/**
 * Round LM-C22: a step that goes with notably longer (or shorter) cases: the
 * cases going through it against those that do not ("through “Send for
 * Credit Collection”"), or the cases taking it more than once against those
 * taking it once ("“Check credit” more than once", rework). Round LM-C178: or
 * the cases that end with it, where (nearly) all that go through it do.
 */
export interface StepStandOut {
  step: number;
  kind: "through" | "again" | "ends" | "many";
  /** "through “Send for Credit Collection”", "“Check credit” more than once", "ending with “Refused”". Round RU: "64 steps or more", where cases take longer by how many steps they have, whichever these are (long-by-steps.ts); its `step` is -1. */
  label: string;
  cases: number;
  median: number;
  others: number;
  othersMedian: number;
  /** "with “Check credit”": the other cases are only those with the step (for "more than once"). */
  among?: string;
  /** Steps whose cases are (nearly) the same, named once in this line. */
  also?: string[];
  /** Of "many": the fifth of the cases with the fewest steps has so many or fewer, and typically takes so long. */
  few?: { upTo: number; median: number };
  /** The ids of its cases (a Keep or Leave out of a repeated step sends them). */
  ids: string[];
}

/**
 * Round LM-C212: the steps but for those the very cases of a value go through: "Claim amount of 8,000 or more: typically 22 days
 * (137 cases), the others 17.2" and "through “Assessor visit”: typically 22 days (137 cases), the others 17.2" were one thing told
 * twice. That these cases are the ones to go through it is told with what comes of them.
 */
export const withoutOnesOfValues = (steps: readonly StepStandOut[], values: readonly DurationStandOut[]): StepStandOut[] => steps.filter((step) => step.kind !== "through" || step.also?.length ||
  !values.some((value) => value.cases === step.cases && value.others === step.others && value.median === step.median && value.othersMedian === step.othersMedian));

/** Round LM-C178: the part of the cases through a step that must end with it for the line to be told of those that end so. */
const NEARLY_ALL_END = 0.9;
/** Round LM-C304: the share of the cases that do a step where the few without it are asked how many steps less they do, and that many. */
const MOST_DO_IT = 0.8, STEPS_LESS = 2;

/** Round OQ: the part of a step's cases that must take it once only for the others to be told of as taking longer. */
const ONCE_ONLY = 0.02;
/** Round LM-C22: two case sets this alike (shared over either's size) are one finding. */
const SAME_STEP_CASES = 0.9;

/**
 * Round LM-C22: the steps whose cases typically take notably longer or
 * shorter than the others (the same test as the columns' values: medians 10 %
 * or more and leastGap apart, beyond chance by Mood's test and the medians'
 * spreads). A step is told apart from those named before it: cases through
 * "Add penalty" are long because most of them are then sent for collection,
 * so it is named only if its cases are still long without those sent; a step
 * through nearly the same cases is named in the line of the first.
 */
export function stepStandOuts(traces: readonly Trace[], activities: readonly string[], limit = 5, measure: SpanMeasure = calendar): StepStandOut[] {
  return wholly(stepStandOutSlices(traces, activities, limit, measure));
}

/** Round LM-C261: the part of the log's cases that must have begun before nearly all of those told of (all but `BEFORE_THEM`) for these to be late ones. */
const LATE_PART = 0.5, BEFORE_THEM = 0.05;

/**
 * Round LM-C33: `stepStandOuts` in slices (see slices.ts).
 * Round LM-C85: `unfinished` gives the ids of the cases still running or stopped early (open-cases.ts), asked for only
 * once a step stands out. "Through “Create purchase order”: 13.8d, the other cases 0s" was said of 27 cases that had
 * not come to it yet: a step is named only if it still tells cases that ended apart, where most of the cases on its
 * smaller side did not end.
 */
export function* stepStandOutSlices(traces: readonly Trace[], activities: readonly string[], limit = 5, measure: SpanMeasure = calendar, unfinished?: () => Slices<ReadonlySet<string>>): Slices<StepStandOut[]> {
  const least = leastGap(traces);
  const durations = yield* caseDurations(traces, measure);
  const timed: number[] = [];
  durations.forEach((value, index) => { if (value !== null) timed.push(index); });
  if (timed.length < 2 * DURATION_CASES) return [];
  const all = inOrder(numbersOf(Float64Array, timed, (index) => durations[index]!));
  // Round RU: where any step more makes a case longer, that is told in place of the steps it is told by.
  const bySteps = yield* longByStepsSlices(timed, (index) => stepsIn(traces[index]), durations, activities.length), manySteps: StepStandOut[] = [];
  if (bySteps) {
    const members = timed.filter((index) => stepsIn(traces[index]).length >= bySteps.from), part = inOrder(numbersOf(Float64Array, members, (index) => durations[index]!)), compared = apart(all, part) ? compareMedians(all, part, least, false) : null;
    if (compared) manySteps.push({ step: -1, kind: "many", label: manyStepsWords(bySteps.from), ...compared, few: { upTo: bySteps.upTo, median: bySteps.fewMedian }, ids: members.map((index) => traces[index].case_id) });
  }
  const nothingMore = (deed: number) => manySteps.length > 0 && bySteps!.nothingMore[deed] === 1;
  // The (timed) cases through each step, and those taking it more than once, by position in `traces`.
  const through = new Map<number, number[]>(), again = new Map<number, number[]>();
  const seen = new Map<number, number>();
  yield* inChunks(timed.length, (from, to) => {
    for (let at = from; at < to; at++) {
    const index = timed[at];
    seen.clear();
    for (const event of traces[index].events) seen.set(event.activity, (seen.get(event.activity) ?? 0) + 1);
    for (const [step, times] of seen) {
      const list = through.get(step);
      if (list) list.push(index); else through.set(step, [index]);
      if (times > 1) { const twice = again.get(step); if (twice) twice.push(index); else again.set(step, [index]); }
    }
  } });
  // Round NF: read into a list of its own (`from` with a function takes several times as long).
  const sortedOf = (members: readonly number[], without?: Uint8Array) => {
    const own = new Float64Array(members.length);
    let size = 0;
    for (const index of members) if (!without?.[index]) own[size++] = durations[index]!;
    return inOrder(own.subarray(0, size));
  };
  type Found = StepStandOut & { members: readonly number[]; base: readonly number[] | null };
  const found: Found[] = [];
  const name = (step: number) => `“${activities[step] ?? `step ${step + 1}`}”`;
  let looked = 0, atOnce: boolean | undefined;
  for (const [step, members] of through) looked += Number(comparable(timed.length, members.length)) + Number(comparable(members.length, again.get(step)?.length ?? 0));
  // Round LM-C211: that orders somebody rates take longer is the hour until they do.
  const asked = activities.some(asksCustomer) ? (yield* askedAfterOf(yield* casesOfLogSlices(traces, activities)))?.asked : undefined;
  for (const [step, members] of through) {
    if (members.length < DURATION_CASES || timed.length - members.length < DURATION_CASES || asked?.includes(step) || nothingMore(step)) continue;
    const part = sortedOf(members);
    const compared = apart(all, part, looked) ? compareMedians(all, part, least, false) : null;
    // Round LM-C188: "through “Phone screen”: typically 9.1 days, the other cases 0 seconds" is that the others were rejected in their only move.
    if (compared && (compared.median === 0 || compared.othersMedian === 0) && (atOnce ??= hasTimesOfDay(traces))) continue;
    if (compared) found.push({ step, kind: "through", label: `through ${name(step)}`, ...compared, ids: [], members, base: null });
  }
  for (const [step, members] of again) {
    const base = through.get(step)!;
    // Round OQ: 11,918 of 11,989 accounts have more than one "Transfer in"; the 71 others were opened in the last weeks.
    if (members.length < DURATION_CASES || base.length - members.length < Math.max(DURATION_CASES, ONCE_ONLY * base.length) || nothingMore(activities.length + step)) continue;
    const baseSorted = sortedOf(base), part = sortedOf(members);
    const compared = apart(baseSorted, part, looked) ? compareMedians(baseSorted, part, least, false) : null;
    if (compared) found.push({ step, kind: "again", label: `${name(step)} more than once`, ...compared, ...(base.length < timed.length ? { among: `with ${name(step)}` } : {}), ids: [], members, base });
  }
  const gap = (item: Found) => item.median - item.othersMedian;
  if (unfinished && found.some((item) => item.kind === "through")) {
    const ids = yield* unfinished();
    const cut = numbersOf(Uint8Array, traces, (trace) => ids.has(trace.case_id) ? 1 : 0), ended = timed.filter((index) => !cut[index]);
    const endedAll = inOrder(numbersOf(Float64Array, ended, (index) => durations[index]!));
    const cutAmong = (members: readonly number[]) => members.reduce((sum, index) => sum + cut[index], 0), cutTimed = timed.length - ended.length;
    yield;
    const onlyUnfinished = (item: Found) => {
      if (item.kind !== "through") return false;
      const inside = cutAmong(item.members), smaller = 2 * item.members.length <= timed.length, outside = timed.length - item.members.length;
      // Round LM-C158: "through “Permit refused”: 22.5 days, the other cases 12.2" was told of permits refused as quickly as they are granted: a fifth of the others still ran.
      const uneven = Math.abs(inside / item.members.length - (cutTimed - inside) / outside) >= STILL_RUNNING;
      if (!uneven && 2 * (smaller ? inside : cutTimed - inside) < (smaller ? item.members.length : timed.length - item.members.length)) return false;
      const part = sortedOf(item.members, cut);
      const again = apart(endedAll, part) ? compareMedians(endedAll, part, least, false) : null;
      return !again || Math.sign(again.median - again.othersMedian) !== Math.sign(gap(item));
    };
    found.splice(0, found.length, ...found.filter((item) => !onlyUnfinished(item)));
    // Round LM-C119: "through “Repair done”: 25 days, the other cases 1.2" said only that the withdrawn requests are short.
    // A step most cases go through is left out where nearly all the ended cases without it go through rarer ones told themselves.
    const rare = found.filter((item) => item.kind === "through" && 2 * item.members.length < timed.length), without = new Uint8Array(traces.length);
    found.splice(0, found.length, ...found.filter((item) => {
      if (item.kind !== "through" || 2 * item.members.length <= timed.length) return true;
      without.fill(0);
      for (const index of ended) without[index] = 1;
      for (const index of item.members) without[index] = 0;
      const others = without.reduce((sum, own) => sum + own, 0);
      let told = 0;
      for (const other of rare) if (Math.sign(gap(other)) !== Math.sign(gap(item))) {
        const own = other.members.reduce((sum, index) => sum + without[index], 0);
        if (own < SAME_STEP_CASES * other.members.filter((index) => !cut[index]).length) continue;
        for (const index of other.members) if (without[index]) { without[index] = 0; told++; }
      }
      return told < SAME_STEP_CASES * others;
    }));
  }
  yield* withoutLateStarters();
  /**
   * Round LM-C261: one team works without a step since September, and "through “Preliminary check”: 45 days, the others 28.2" was told of the step:
   * of cases started that late only the quick ones are over. Where the cases with a step, or those without it, began in the last part of the log
   * alone, the two are held against each other among the cases started since then.
   */
  function* withoutLateStarters(): Slices<void> {
    if (!found.some(({ kind }) => kind === "through")) return;
    const began = new Float64Array(traces.length).fill(NaN);
    yield* inChunks(timed.length, (from, to) => { for (let at = from; at < to; at++) { const index = timed[at], times = eventTimes(traces[index]); let first = Infinity; for (const time of times) if (time < first) first = time; began[index] = first; } });
    const every = inOrder(numbersOf(Float64Array, timed, (index) => began[index])), having = new Uint8Array(traces.length);
    for (let at = found.length - 1; at >= 0; at--) {
      const item = found[at];
      if (item.kind !== "through") continue;
      yield;
      having.fill(0);
      for (const index of item.members) having[index] = 1;
      const few = 2 * item.members.length <= timed.length ? item.members : timed.filter((index) => !having[index]), since = inOrder(numbersOf(Float64Array, few, (index) => began[index]))[Math.floor(BEFORE_THEM * few.length)];
      if (!(since >= every[Math.floor(LATE_PART * every.length)])) continue;
      const lately = timed.filter((index) => began[index] >= since), own = lately.filter((index) => having[index]);
      // Where hardly any of one side began since then there is nothing to hold it against, and it is told as before.
      if (!comparable(lately.length, own.length)) continue;
      const all = sortedOf(lately), part = sortedOf(own), again = apart(all, part) ? compareMedians(all, part, least, false) : null;
      if (!again || Math.sign(again.median - again.othersMedian) !== Math.sign(gap(item))) found.splice(at, 1);
    }
  }
  /** How many different steps less the other cases typically do than these. */
  function* stepsLess(members: readonly number[]): Slices<number> {
    const having = new Uint8Array(traces.length), counts = new Float64Array(traces.length), at = new Int32Array(activities.length).fill(-1);
    for (const index of members) having[index] = 1;
    yield* inChunks(timed.length, (from, to) => { for (let place = from; place < to; place++) { const index = timed[place], own = stepsIn(traces[index]); for (let event = 0; event < own.length; event++) if (at[own[event]] !== index) { at[own[event]] = index; counts[index]++; } } });
    const typically = (own: readonly number[]) => inOrder(numbersOf(Float64Array, own, (index) => counts[index]))[own.length >> 1];
    return typically(members) - typically(timed.filter((index) => !having[index]));
  }
  /**
   * Whether cases through a step end otherwise than the rest, most of which never came to it; and those that did come past
   * it on another way: through a step that follows it, where both are taken, and that no case ends with.
   */
  function* cameFurther(step: number, members: readonly number[]): Slices<{ further: boolean; past: number[]; /** Round LM-C303: the cases without the step that left off on the way to it. */ leftOff: number }> {
    const having = new Uint8Array(traces.length), size = activities.length, ends = [new Float64Array(size), new Float64Array(size)], after = new Float64Array(size), both = new Float64Array(size), last = new Float64Array(size), times = new Float64Array(size), before = new Float64Array(size), at = new Int32Array(size).fill(-1);
    for (const index of members) having[index] = 1;
    yield* inChunks(timed.length, (from, to) => {
      for (let place = from; place < to; place++) {
        const index = timed[place], own = stepsIn(traces[index]), end = own[own.length - 1];
        let first = -1;
        ends[having[index]][end]++;
        last[end]++;
        for (let event = 0; event < own.length; event++) {
          const activity = own[event];
          if (activity === step && first < 0) first = event;
          if (at[activity] === index) continue;
          at[activity] = index;
          times[activity]++;
          if (having[index]) { both[activity]++; if (first >= 0) after[activity]++; else before[activity]++; }
        }
      }
    });
    let alike = 0;
    for (let end = 0; end < size; end++) alike += Math.min(ends[1][end] / members.length, ends[0][end] / (timed.length - members.length));
    if (alike >= 0.5) return { further: false, past: [], leftOff: 0 };
    // A step most cases with this one did before it, and that most cases go on from.
    const leftOff = ends[0].reduce((sum, count, end) => sum + (end !== step && before[end] >= 0.5 * members.length && last[end] < 0.5 * times[end] ? count : 0), 0);
    const later = Array.from(after, (count, other) => other !== step && count >= DURATION_CASES && count >= 0.9 * both[other] && last[other] < 0.5 * times[other]);
    return { further: true, leftOff, past: later.includes(true) ? timed.filter((index) => !having[index] && traces[index].events.some((event) => later[event.activity])) : [] };
  }
  // Of two steps splitting the cases alike (collected or paid), the one with fewer cases leads: the rarer step tells more.
  found.sort((a, b) => Math.abs(gap(b)) - Math.abs(gap(a)) || a.cases - b.cases || (a.label < b.label ? -1 : 1));
  const kept: Found[] = [];
  const marks = new Uint8Array(traces.length);
  for (const item of found) {
    if (kept.length >= limit - manySteps.length) break;
    yield;
    let echo = false;
    for (const lead of kept) {
      // Nearly the same cases (through "Insert Fine Notification" and through "Add penalty"): one line.
      marks.fill(0);
      for (const index of lead.members) marks[index] = 1;
      let shared = 0;
      for (const index of item.members) shared += marks[index];
      if (Math.sign(gap(item)) === Math.sign(gap(lead)) && shared >= SAME_STEP_CASES * Math.max(item.members.length, lead.members.length)) {
        // Round LM-C106: "through “Reopened”" and "“Closed” more than once" are the same cases, too; the step that is only theirs names them.
        if (item.kind === "through" && lead.kind === "again") kept[kept.indexOf(lead)] = { ...item, also: [lead.label, ...lead.also ?? []] };
        else (lead.also ??= []).push(item.label);
        echo = true; break;
      }
      if (lead.kind !== "through" || shared === 0 && item.kind === "again") continue;
      // Still apart once the lead's cases are set aside, and the same way?
      const rest = sortedOf(item.base ?? timed, marks);
      const part = sortedOf(item.members, marks);
      const again2 = apart(rest, part) ? compareMedians(rest, part, least, false) : null;
      if (!again2 || Math.sign(again2.median - again2.othersMedian) !== Math.sign(gap(item))) { echo = true; break; }
    }
    if (echo) continue;
    // Round LM-C122: of applications, "through “Hired”", "“Offer made”", "“Onsite interview”" and "“Phone interview”" were four lines
    // that said one thing: whoever comes further takes longer.
    if (item.kind === "through" && gap(item) > 0) {
      const { further, past, leftOff } = yield* cameFurther(item.step, item.members);
      const onTheWay = () => kept.some((lead) => { if (lead.kind !== "through" || gap(lead) <= 0) return false; marks.fill(0); for (const index of item.members) marks[index] = 1; return lead.members.reduce((sum, index) => sum + marks[index], 0) >= SAME_STEP_CASES * lead.members.length; });
      if (further && past.length >= DURATION_CASES) {
        const part = sortedOf(item.members), fair = sortedOf([...item.members, ...past]), compared = apart(fair, part) ? compareMedians(fair, part, least, false) : null;
        if (!compared || compared.median <= compared.othersMedian) continue;
        kept.push({ ...item, ...compared, among: "that came as far" });
        continue;
      }
      if (further && onTheWay()) continue;
      // Round LM-C303: "Cases going through “Checkout Started” take longer: typically 10.8 days, the others 1.3 days", of an app most of whose users leave
      // off before it: whoever comes to a later step has taken longer to get there, and nobody came past it another way.
      if (further && leftOff >= 0.5 * (timed.length - item.members.length)) continue;
      // Round LM-C304: "Cases going through “On scene” take longer: typically 1.7 hours, the others 7.9 minutes", of ambulances stood down on the way: where nearly
      // every case does a step and the few without it do several others less as well, they are done sooner because of all of them.
      if (item.members.length >= MOST_DO_IT * timed.length && (yield* stepsLess(item.members)) >= STEPS_LESS) continue;
    }
    kept.push(item);
  }
  // Round LM-C178: "through “refused”: typically 5.5 hours, the others 1.4 days" is how these cases end: they are the ones done.
  for (const [at, item] of kept.entries()) {
    if (item.kind !== "through" || item.among) continue;
    const ending = item.members.filter((index) => { const own = stepsIn(traces[index]); return own[own.length - 1] === item.step; });
    if (ending.length < DURATION_CASES || ending.length < NEARLY_ALL_END * item.members.length) continue;
    const part = sortedOf(ending), compared = apart(all, part, looked) ? compareMedians(all, part, least, false) : null;
    if (compared && Math.sign(compared.median - compared.othersMedian) === Math.sign(gap(item))) kept[at] = { ...item, ...compared, kind: "ends", label: `ending with ${name(item.step)}`, members: ending };
    yield;
  }
  // Round LM-C320: "Cases ending with “Cancelled” take less time: typically 7.1 minutes, the others 33 minutes": nothing more was done for them.
  return [...manySteps, ...kept.filter((item) => item.kind !== "ends" || gap(item) > 0 || !stepGivenUp(activities[item.step] ?? ""))
    .sort((a, b) => Number(b.median > b.othersMedian) - Number(a.median > a.othersMedian) || Math.abs(gap(b)) - Math.abs(gap(a)))
    .map(({ members, base: _base, ...item }) => ({ ...item, ids: members.map((index) => traces[index].case_id) }))];
}

/** Round LM-C22: the steps' stand-outs as a sheet (durations in hours). */
export function stepStandOutTable(items: readonly StepStandOut[]): SheetTable {
  return {
    name: "Longer or shorter by step",
    columns: [
      { header: "Cases" }, { header: "How many", kind: "count" }, { header: "Their median duration (hours)", kind: "hours" },
      { header: "Other cases", kind: "count" }, { header: "Their median duration (hours)", kind: "hours" }, { header: "Longer or shorter" }, { header: "Compared with" },
    ],
    rows: items.map((item) => [withAlso(item), item.cases, item.median / 3600, item.others, item.othersMedian / 3600, item.median > item.othersMedian ? "longer" : "shorter",
      item.among ? `the other cases ${item.among}` : "the other cases"]),
  };
}

const DAY_MS = 86_400_000;
/** Round LM-C187: whether a log's times fall at more than the two times of day that dates have (midnight, in summer and in winter), whatever its clock. */
function hasTimesOfDay(traces: readonly Trace[]): boolean {
  const seen = new Set<number>();
  for (const trace of traces) for (const time of eventTimes(trace)) if (!Number.isNaN(time) && seen.add(((time % DAY_MS) + DAY_MS) % DAY_MS).size > 2) return true;
  return false;
}

/** Cases read to see whether a step has only its day, its events among them at least, and the part of them on a day of its own. */
const DAY_STEP_READ = 2000, DAY_STEP_EVENTS = 20, ON_A_DAY = 0.3;
/**
 * Round LM-C308: whether some step has only its day where others have a time of day (an appointment beside the moment it was booked): each time of it is at midnight,
 * or, on the day of the step before, right at that one's time, where it was put to come after it.
 */
export function logDaySteps(traces: readonly Trace[], clock: LogClock): boolean {
  const own = new Map<number, [days: number, together: number, others: number]>(), stride = Math.max(1, Math.floor(traces.length / DAY_STEP_READ));
  for (let place = 0; place < traces.length; place += stride) {
    const at = eventTimes(traces[place]), { events } = traces[place];
    for (let index = 0; index < at.length; index++) {
      if (Number.isNaN(at[index])) continue;
      let counts = own.get(events[index].activity);
      if (!counts) own.set(events[index].activity, counts = [0, 0, 0]);
      const wall = clock.utc ? at[index] : clockWall(clock, at[index]).getTime();
      counts[((wall % DAY_MS) + DAY_MS) % DAY_MS === 0 ? 0 : index > 0 && at[index] === at[index - 1] ? 1 : 2]++;
    }
  }
  return [...own.values()].some(([days, together, others]) => !others && days + together >= DAY_STEP_EVENTS && days >= ON_A_DAY * (days + together));
}

const dateOnlyLogs = new WeakMap<readonly Trace[], boolean>();

/**
 * Round LM-C37: whether every readable time of the cases falls at midnight on
 * the log's own clock: a log of dates (fines, hospital and ERP extracts). Read
 * off the parsed times (eventTimes), so after the Event log it costs a pass
 * over numbers; a log with times of day stops at its first one.
 */
export function logDateOnly(traces: readonly Trace[], clock: LogClock): boolean {
  const known = dateOnlyLogs.get(traces);
  if (known !== undefined) return known;
  let any = false, dateOnly = true;
  outer: for (const trace of traces) {
    const at = eventTimes(trace);
    for (let index = 0; index < at.length; index++) {
      const time = at[index];
      if (Number.isNaN(time)) continue;
      const wall = clock.utc ? time : clockWall(clock, time).getTime();
      if (((wall % DAY_MS) + DAY_MS) % DAY_MS !== 0) { dateOnly = false; break outer; }
      any = true;
    }
  }
  const result = any && dateOnly;
  dateOnlyLogs.set(traces, result);
  return result;
}

/** Whether a column says the same of every case (one currency, one plant), so it tells no case from another. */
export function sameInEveryCase(entry: AttributeBreakdown, cases: number): boolean {
  return entry.distinct === 1 && entry.values.length > 0 && !entry.list && entry.values[0].cases >= cases;
}
