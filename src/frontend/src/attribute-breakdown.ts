// Round LM-C15: the log's other columns broken down by value. A log's extra
// columns (region, product, channel, amount, priority) were only listed per
// event in the case list: how many cases came from each region, and whether
// those of one region take longer, meant a query or a spreadsheet. The Event
// log now lists each column's values with their cases, share, events and
// typical duration; numbers with many values are put in five bands; each value
// keeps or leaves out its cases in one click.
import { clockWall, logClock, parseInstant } from "./log-clock";
import type { FilterOptions } from "./api";
import type { SheetTable } from "./sheet-export";
import type { Trace } from "./types";

export interface AttributeValueRow {
  /** The value as written, or the band's label for numbers ("1,000 – 4,999"). */
  label: string;
  /** The value itself; for a band, its smallest and largest value. */
  value: string;
  band?: { min: number; max: number };
  /** Round LM-C16: a month, quarter or year of a date column, and the values written in it (what Keep sends). */
  period?: { members: string[] };
  /**
   * Round LM-C17: cases picked from the cases themselves (those that ended
   * after their due date), sent by id; `text` names them ("cases that ended
   * after their Due date").
   */
  picked?: { ids: string[]; text: string };
  /** Round LM-C17: how long past their date the picked cases typically ended (median, seconds). */
  lateBy?: number | null;
  /** Cases with the value at least once. */
  cases: number;
  events: number;
  /** Median and mean duration of those cases (first to last event), seconds. */
  median: number | null;
  mean: number | null;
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
}

export type DatePeriod = "month" | "quarter" | "year";

export interface BreakdownOptions {
  /** Round LM-C16: only this column. */
  key?: string;
  /** Round LM-C16: event columns count only the events of this activity (index into the log's activities). */
  activity?: number;
}

/** Values listed per column; the rest are counted in one line. */
export const BREAKDOWN_VALUES = 25;
const DATE = /^(?:\d{4}-\d{1,2}-\d{1,2}(?:[T ]\d{1,2}:\d{2})?|\d{1,2}[./]\d{1,2}[./]\d{2,4}(?: \d{1,2}:\d{2})?)/u;
const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/u;

const median = (sorted: ArrayLike<number>) => sorted.length === 0 ? null
  : sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;

interface Tally { cases: number; events: number; lastCase: number }

const numberText = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 2 });

/**
 * Round LM-C19: each case's span (first to last event, seconds), kept per
 * case: the breakdowns, one step's view, the due date check and the whole
 * log's counts read the same cases, and reading their times was a third of
 * the breakdowns' time.
 */
const spans = new WeakMap<Trace, { first: number; last: number } | null>();

export function caseSpan(trace: Trace): { first: number; last: number } | null {
  let span = spans.get(trace);
  if (span !== undefined) return span;
  let first = Infinity, last = -Infinity;
  for (const event of trace.events) {
    const time = parseInstant(event.timestamp);
    if (time === null) continue;
    if (time < first) first = time;
    if (time > last) last = time;
  }
  span = Number.isFinite(first) ? { first, last } : null;
  spans.set(trace, span);
  return span;
}

const caseDurations = (traces: readonly Trace[]) => traces.map((trace) => {
  const span = caseSpan(trace);
  return span ? (span.last - span.first) / 1000 : null;
});

/**
 * Each column of the log's events and cases by value. `traces` are the cases
 * shown (after filters), so the figures follow them.
 */
export function attributeBreakdowns(traces: readonly Trace[], options: BreakdownOptions = {}): AttributeBreakdown[] {
  const { key: only, activity } = options;
  const durations = caseDurations(traces);
  // Round LM-C19: one map per level, keyed by the column's name (no key text built per event), each
  // column remembering the case it last counted and its last value (a region written on every event of
  // a case is looked up once per case), and values counted without their durations, which only the
  // values listed need.
  type Column = {
    level: "case" | "event"; key: string; values: Map<string, Tally>; cases: number; events: number; varies: boolean;
    caseIndex: number; caseFirst: string; lastValue: string; lastTally: Tally | null;
  };
  const caseColumns = new Map<string, Column>(), eventColumns = new Map<string, Column>();
  const newColumn = (level: "case" | "event", key: string): Column => ({ level, key, values: new Map(), cases: 0, events: 0, varies: false, caseIndex: -1, caseFirst: "", lastValue: "", lastTally: null });
  const count = (target: Column, value: string, index: number, events: number) => {
    let tally = target.lastTally !== null && target.lastValue === value ? target.lastTally : target.values.get(value);
    if (!tally) target.values.set(value, tally = { cases: 0, events: 0, lastCase: -1 });
    target.lastValue = value; target.lastTally = tally;
    tally.events += events;
    if (tally.lastCase !== index) { tally.lastCase = index; tally.cases += 1; }
  };
  traces.forEach((trace, index) => {
    const size = trace.events.length;
    const caseAttributes = trace.attributes;
    if (activity === undefined && caseAttributes) for (const key in caseAttributes) {
      const value = caseAttributes[key];
      if (value === null || value === undefined || value === "" || key === "concept:name" || (only !== undefined && key !== only)) continue;
      let target = caseColumns.get(key);
      if (!target) caseColumns.set(key, target = newColumn("case", key));
      target.cases += 1; target.events += size;
      count(target, value, index, size);
    }
    for (const event of trace.events) {
      if (activity !== undefined && event.activity !== activity) continue;
      const attributes = event.attributes;
      if (!attributes) continue;
      for (const key in attributes) {
        const value = attributes[key];
        if (value === null || value === undefined || value === "" || (only !== undefined && key !== only)) continue;
        let target = eventColumns.get(key);
        if (!target) eventColumns.set(key, target = newColumn("event", key));
        target.events += 1;
        if (target.caseIndex !== index) { target.caseIndex = index; target.caseFirst = value; target.cases += 1; }
        else if (target.caseFirst !== value) target.varies = true;
        count(target, value, index, 1);
      }
    }
  });

  const result: AttributeBreakdown[] = [];
  for (const entry of [...caseColumns.values(), ...eventColumns.values()]) {
    const key = entry.key;
    const tallies = [...entry.values];
    const numeric = tallies.length > 0 && tallies.every(([value]) => NUMBER.test(value.trim()));
    const many = tallies.length > Math.max(50, entry.cases / 2);
    // Dates (a deadline, a planned end) differ in most cases: broken down by month instead (round LM-C16).
    const dates = tallies.length > 12 && tallies.filter(([value]) => DATE.test(value.trim())).length >= 0.9 * tallies.length;
    // Whole numbers different in (nearly) every case are numbers of orders or tickets, not amounts.
    const perCase = entry.level === "case" || !entry.varies;
    const idLike = numeric && perCase && tallies.length >= 0.9 * entry.cases && tallies.every(([value]) => /^[+-]?\d+$/u.test(value.trim()));
    let values: AttributeValueRow[] = [], more: AttributeBreakdown["more"] = null, datePeriod: DatePeriod | undefined;
    if (numeric && !idLike && tallies.length > 12) values = numberBands(key, entry.level, tallies.map(([value, tally]) => [Number(value), tally]), traces, durations, activity);
    else if (dates) ({ values, more, period: datePeriod } = datePeriods(key, entry.level, tallies.map(([value]) => value), traces, durations, activity));
    else if (!many) {
      tallies.sort((a, b) => b[1].cases - a[1].cases || b[1].events - a[1].events || (a[0] < b[0] ? -1 : 1));
      const listed = tallies.slice(0, BREAKDOWN_VALUES);
      // Durations of the values listed only, in one more pass over the column.
      const slot = new Map(listed.map(([value], index) => [value, index]));
      const groups = groupTallies(key, entry.level, listed.length, (text) => slot.get(text) ?? null, traces, durations, activity);
      values = withDurations(listed.map(([value], index) => ({ label: value, value, ...groups.tallies[index] })), groups.sorted);
      if (tallies.length > BREAKDOWN_VALUES) more = { values: tallies.length - BREAKDOWN_VALUES, cases: tallies.slice(BREAKDOWN_VALUES).reduce((sum, [, tally]) => sum + tally.cases, 0) };
    }
    result.push({ key, level: entry.level, perCase, dates, ...(datePeriod ? { datePeriod } : {}), cases: entry.cases, events: entry.events, distinct: tallies.length, numeric, values, more });
  }
  // Columns worth breaking down first: a value per case (a region, a channel), then
  // numbers in bands, then values that change within cases, then those with too many values.
  const rank = (entry: AttributeBreakdown) => entry.values.length === 0 ? 3 : entry.values[0].band || entry.datePeriod ? 1 : entry.perCase ? 0 : 2;
  return result.sort((a, b) => rank(a) - rank(b) || b.cases - a.cases || a.distinct - b.distinct || (a.key < b.key ? -1 : 1));
}

/**
 * Five bands of about as many cases each, bounded by values the column holds,
 * so keeping a band ("1,000 – 4,999") keeps exactly the cases counted in it.
 * A case with values in two bands (a column that changes within cases)
 * counts in each.
 */
function numberBands(key: string, level: "case" | "event", values: Array<[number, Tally]>, traces: readonly Trace[], durations: ReadonlyArray<number | null>, activity?: number): AttributeValueRow[] {
  values.sort((a, b) => a[0] - b[0]);
  const total = values.reduce((sum, [, tally]) => sum + tally.cases, 0);
  const bounds: Array<[number, number]> = [];
  let start = 0, taken = 0;
  for (let band = 1; band <= 5 && start < values.length; band++) {
    // What is left, shared evenly by the bands left (a value held by most cases fills a band alone).
    const share = (total - taken) / (6 - band);
    let end = start, inBand = 0;
    while (end < values.length && (inBand < share || end === start)) inBand += values[end++][1].cases;
    taken += inBand;
    if (band === 5) end = values.length;
    bounds.push([values[start][0], values[end - 1][0]]);
    start = end;
  }
  const bandOf = (value: number) => {
    for (let index = 0; index < bounds.length; index++) if (value <= bounds[index][1]) return index;
    return bounds.length - 1;
  };
  const groups = groupTallies(key, level, bounds.length, (text) => NUMBER.test(text.trim()) ? bandOf(Number(text)) : null, traces, durations, activity);
  return withDurations(bounds.map(([min, max], index) => ({
    label: min === max ? numberText(min) : `${numberText(min)} – ${numberText(max)}`,
    value: `${min}..${max}`, band: { min, max }, ...groups.tallies[index],
  })), groups.sorted);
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

/**
 * Cases, events and durations per group of a column's values (`groupOf` names
 * a value's group, or null for none): a case with values in two groups
 * counts in each, once.
 */
function groupTallies(key: string, level: "case" | "event", size: number, groupOf: (text: string) => number | null, traces: readonly Trace[], durations: ReadonlyArray<number | null>, activity?: number) {
  const tallies = Array.from({ length: size }, () => ({ cases: 0, events: 0, durations: [] as number[], lastCase: -1 }));
  // Round LM-C19: each value's group read once (an amount is written on every event of its case).
  const known = new Map<string, number | null>();
  let lastText = "", lastGroup: number | null = null;
  const take = (text: string | null | undefined, events: number, index: number) => {
    if (text === null || text === undefined || text === "") return;
    let group: number | null | undefined = text === lastText ? lastGroup : known.get(text);
    if (group === undefined) known.set(text, group = groupOf(text));
    lastText = text; lastGroup = group;
    if (group === null) return;
    const tally = tallies[group];
    tally.events += events;
    if (tally.lastCase === index) return;
    tally.lastCase = index; tally.cases += 1;
    const duration = durations[index];
    if (duration !== null) tally.durations.push(duration);
  };
  traces.forEach((trace, index) => {
    if (level === "case") take(trace.attributes?.[key], trace.events.length, index);
    else for (const event of trace.events) if (activity === undefined || event.activity === activity) take(event.attributes?.[key], 1, index);
  });
  // A typed array sorts numbers without a comparator (several times faster).
  const sorted = tallies.map((tally) => Float64Array.from(tally.durations).sort());
  return {
    tallies: tallies.map((tally, index) => {
      let sum = 0;
      for (const item of sorted[index]) sum += item;
      return { cases: tally.cases, events: tally.events, median: median(sorted[index]), mean: sorted[index].length ? sum / sorted[index].length : null };
    }),
    sorted,
  };
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/**
 * Round LM-C16: the year and month a date is written in, on its own clock
 * (no offset applied): "2024-03-05T23:30:00-05:00" is March 2024. Dotted dates
 * are day first; slashed ones day first when `dayFirst`.
 */
export function dateMonth(text: string, dayFirst = false): { year: number; month: number } | null {
  const value = text.trim();
  let match = /^(\d{4})-(\d{1,2})-\d{1,2}/u.exec(value);
  if (match) {
    const month = Number(match[2]);
    return month >= 1 && month <= 12 ? { year: Number(match[1]), month } : null;
  }
  match = /^(\d{1,2})([./])(\d{1,2})\2(\d{2,4})\b/u.exec(value);
  if (!match) return null;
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
function datePeriods(key: string, level: "case" | "event", texts: readonly string[], traces: readonly Trace[], durations: ReadonlyArray<number | null>, activity?: number): { values: AttributeValueRow[]; more: AttributeBreakdown["more"]; period: DatePeriod | undefined } {
  // Slashed dates are day first when any first number is past 12 (31/12/2024).
  const dayFirst = texts.some((text) => { const match = /^(\d{1,2})\/(\d{1,2})\//u.exec(text.trim()); return match !== null && Number(match[1]) > 12; });
  const months = new Map<string, number>();
  let low = Infinity, high = -Infinity;
  for (const text of texts) {
    const at = dateMonth(text, dayFirst);
    if (!at) continue;
    const index = at.year * 12 + at.month - 1;
    months.set(text, index);
    if (index < low) low = index;
    if (index > high) high = index;
  }
  if (months.size === 0) return { values: [], more: null, period: undefined };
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
  const tallies = groupTallies(key, level, groups.length, (text) => {
    const index = months.get(text);
    return index === undefined ? null : slot.get(startOf(index))!;
  }, traces, durations, activity);
  const values = withDurations(groups.map((start, group) => ({
    label: datePeriodLabel(Math.floor(start / 12), (start % 12) + 1, period),
    value: `${Math.floor(start / 12)}-${String((start % 12) + 1).padStart(2, "0")}/${period}`,
    period: { members: members[group].sort() }, ...tallies.tallies[group],
  })), tallies.sorted);
  // Values that are not dates (a "n/a" among the deadlines) are counted on one line.
  const others = texts.filter((text) => !months.has(text));
  let more: AttributeBreakdown["more"] = null;
  if (others.length) {
    const other = new Set(others);
    const [tally] = groupTallies(key, level, 1, (text) => other.has(text) ? 0 : null, traces, durations, activity).tallies;
    more = { values: others.length, cases: tally.cases };
  }
  return { values, more, period };
}

/**
 * Round LM-C17: a date's wall clock in ms (its fields read as UTC), as
 * written: a date alone stands for the end of its day ("due on 14 March" is
 * met by a case ending that evening). Null when the text is not a date.
 */
export function dateWall(text: string, dayFirst = false): number | null {
  const value = text.trim();
  let year: number, month: number, day: number, rest: string;
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})(.*)$/u.exec(value);
  if (match) { year = Number(match[1]); month = Number(match[2]); day = Number(match[3]); rest = match[4]; }
  else {
    match = /^(\d{1,2})([./])(\d{1,2})\2(\d{2,4})(.*)$/u.exec(value);
    if (!match) return null;
    const first = Number(match[1]), second = Number(match[3]);
    const dayFirstHere = match[2] === "." || dayFirst;
    month = dayFirstHere ? second : first; day = dayFirstHere ? first : second;
    year = Number(match[4]);
    if (match[4].length === 2) year += year < 70 ? 2000 : 1900;
    rest = match[5];
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const time = /^[T ](\d{1,2}):(\d{2})(?::(\d{2}))?/u.exec(rest);
  if (!time) return Date.UTC(year, month - 1, day + 1) - 1;
  // Midnight written out ("2024-03-14 00:00") is how many exports write a date alone.
  const [hours, minutes, seconds] = [Number(time[1]), Number(time[2]), Number(time[3] ?? 0)];
  if (hours === 0 && minutes === 0 && seconds === 0) return Date.UTC(year, month - 1, day + 1) - 1;
  return Date.UTC(year, month - 1, day, hours, minutes, seconds);
}

/**
 * Round LM-C17: a date column read as each case's deadline (a due date, a
 * promised delivery): the cases that ended by it and those that ended after
 * it, by their last event on the log's own clock against the date as written.
 * Null when the column is not one date per case, or when the dates mostly
 * fall before the cases start (a contract start, a birth date: not deadlines).
 */
export function dueDateRows(traces: readonly Trace[], entry: Pick<AttributeBreakdown, "key" | "level" | "perCase" | "dates">): AttributeValueRow[] | null {
  if (!entry.dates || (entry.level === "event" && !entry.perCase)) return null;
  const clock = logClock(traces);
  const texts: Array<string | null> = traces.map((trace) => {
    if (entry.level === "case") return trace.attributes?.[entry.key] ?? null;
    for (const event of trace.events) { const value = event.attributes?.[entry.key]; if (value) return value; }
    return null;
  });
  const dayFirst = texts.some((text) => { const match = text ? /^(\d{1,2})\/(\d{1,2})\//u.exec(text.trim()) : null; return match !== null && Number(match[1]) > 12; });
  type Group = { ids: string[]; events: number; durations: number[]; late: number[] };
  const groups: [Group, Group] = [{ ids: [], events: 0, durations: [], late: [] }, { ids: [], events: 0, durations: [], late: [] }];
  let dated = 0, before = 0;
  traces.forEach((trace, index) => {
    const text = texts[index];
    const due = text ? dateWall(text, dayFirst) : null;
    if (due === null) return;
    const span = caseSpan(trace);
    if (!span) return;
    const { first, last } = span;
    dated += 1;
    const startWall = clockWall(clock, first).getTime(), endWall = clockWall(clock, last).getTime();
    // Due before the day the case started.
    if (due < startWall - (startWall % 86_400_000)) before += 1;
    const group = groups[endWall > due ? 1 : 0];
    group.ids.push(trace.case_id); group.events += trace.events.length; group.durations.push((last - first) / 1000);
    // Whole seconds past the date (a date alone ends a millisecond before the next midnight).
    if (endWall > due) group.late.push(Math.floor((endWall - due) / 1000));
  });
  if (dated === 0 || before > dated / 2) return null;
  const labels = [`Ended by their ${entry.key}`, `Ended after their ${entry.key}`];
  const texts2 = [`cases that ended by their ${entry.key}`, `cases that ended after their ${entry.key}`];
  return groups.map((group, index) => {
    const sorted = group.durations.sort((a, b) => a - b);
    return {
      label: labels[index], value: index ? "after" : "by", cases: group.ids.length, events: group.events,
      median: median(sorted), mean: sorted.length ? sorted.reduce((sum, item) => sum + item, 0) / sorted.length : null,
      picked: { ids: group.ids, text: texts2[index] },
      lateBy: index ? median(group.late.sort((a, b) => a - b)) : null,
    };
  });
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
};

/** Round LM-C17: the value of a request in words ("cases with Team “Risk” on “Approve”"). */
export function requestText(request: BreakdownFilterRequest): string {
  const { key, row, activity } = request;
  return `cases with ${key} ${row.band || row.period ? `in ${row.label}` : `“${row.label}”`}${activity ? ` on “${activity}”` : ""}`;
}

/** Round LM-C17: the ids of the shown cases a request's value picks (a case with the value on any step, or on its step). */
export function requestCaseIds(traces: readonly Trace[], request: BreakdownFilterRequest): string[] {
  const { key, level, row, activityIndex: step } = request;
  const members = new Set(row.period ? row.period.members : [row.value]);
  const hit = (value: string | null | undefined) => {
    if (value === null || value === undefined || value === "") return false;
    if (row.band) { const text = value.trim(); if (!NUMBER.test(text)) return false; const number = Number(text); return number >= row.band.min && number <= row.band.max; }
    return members.has(value);
  };
  return traces.filter((trace) => level === "case" ? hit(trace.attributes?.[key])
    : trace.events.some((event) => (step === undefined || event.activity === step) && hit(event.attributes?.[key]))).map((trace) => trace.case_id);
}

/**
 * The filters that keep (or leave out) the cases of one value or band, on top
 * of `applied`: values of the same column join those already kept or left
 * out; a filter on another column of the same kind gives way (named in
 * `replaces`).
 */
export function breakdownFilters(applied: FilterOptions | null, request: BreakdownFilterRequest): { filters: FilterOptions; replaces: string | null } {
  const result = slotFilters(applied, request);
  if (result.replaces === null || !request.shown || request.row.picked) return result;
  // Round LM-C17: the filter for this kind of value already holds another column: the shown cases go by id.
  const ids = requestCaseIds(request.shown, request);
  return slotFilters(applied, { ...request, row: { ...request.row, picked: { ids, text: requestText(request) } } });
}

function slotFilters(applied: FilterOptions | null, request: BreakdownFilterRequest): { filters: FilterOptions; replaces: string | null } {
  const base: FilterOptions = { ...(applied ?? {}) };
  const { key, row, keep } = request;
  // Round LM-C17: cases picked from the cases themselves go by id. The cases shown already
  // follow a kept list, so a new one replaces it; left-out ones join those left out before.
  if (row.picked) {
    // The cases shown already follow a kept list: the new one is part of it, and its words join the old ones.
    const before = base.keepCaseIds?.length ? base.keepCaseIdsText : null;
    if (keep) return { filters: { ...base, keepCaseIds: row.picked.ids, keepCaseIdsText: before === null ? row.picked.text : before ? `${before}, ${row.picked.text.replace(/^cases /u, "")}` : undefined }, replaces: null };
    const removed = base.removeCaseIds ?? [];
    const text = !removed.length ? row.picked.text : base.removeCaseIdsText ? `${base.removeCaseIdsText} and ${row.picked.text}` : undefined;
    return { filters: { ...base, removeCaseIds: [...new Set([...removed, ...row.picked.ids])], removeCaseIdsText: text }, replaces: null };
  }
  if (row.band) {
    const replaces = base.numericAttributeKey && base.numericAttributeKey !== key ? base.numericAttributeKey : null;
    return {
      filters: { ...base, numericAttributeKey: key, numericAttributeMin: row.band.min, numericAttributeMax: row.band.max, numericAttributeMode: "traces", numericAttributePositive: keep },
      replaces,
    };
  }
  // Round LM-C16: a period of a date column sends the values written in it, and says the period in words.
  const values = row.period ? row.period.members : [row.value];
  const phrase = (before: string | undefined, same: boolean) => row.period ? (same && before ? `${before} or ${row.label}` : row.label) : undefined;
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
export function columnSteps(traces: readonly Trace[], key: string): Array<{ activity: number; events: number }> {
  const counts = new Map<number, number>();
  for (const trace of traces) for (const event of trace.events) {
    const value = event.attributes?.[key];
    if (value !== undefined && value !== null && value !== "") counts.set(event.activity, (counts.get(event.activity) ?? 0) + 1);
  }
  return [...counts].map(([activity, events]) => ({ activity, events })).sort((a, b) => b.events - a.events || a.activity - b.activity);
}

const hoursOf = (seconds: number | null) => seconds === null ? null : seconds / 3600;

/** One column's breakdown as a sheet (every listed value, durations in hours); `step` names the step it was read on. */
export function breakdownTable(entry: AttributeBreakdown, totalCases: number, step: string | null = null, whole?: WholeShares): SheetTable {
  const header = step !== null ? `${entry.key} on ${step}` : entry.datePeriod ? `${entry.key} (${entry.datePeriod})` : entry.key;
  return {
    name: step !== null ? `${entry.key} on ${step}` : entry.key,
    columns: [
      { header }, { header: "Cases", kind: "count" }, { header: "Share of cases", kind: "percent" },
      // Round LM-C18: beside a filtered view, the value's share of all cases.
      ...(whole ? [{ header: "Cases in the whole log", kind: "count" as const }, { header: "Share of all cases", kind: "percent" as const }] : []),
      { header: "Events", kind: "count" },
      { header: "Median case duration (hours)", kind: "hours" }, { header: "Mean case duration (hours)", kind: "hours" },
    ],
    rows: entry.values.map((row) => {
      const all = whole ? whole.count(row) : null;
      return [row.label, row.cases, totalCases > 0 ? row.cases / totalCases : null,
        ...(whole ? [all, all !== null && whole.cases > 0 ? all / whole.cases : null] : []),
        row.events, hoursOf(row.median), hoursOf(row.mean)];
    }),
  };
}

/** Round LM-C18: the whole log's cases, and a row's cases in it (null when not known). */
export interface WholeShares { cases: number; count: (row: AttributeValueRow) => number | null }

/** Round LM-C17: the due-date check as a sheet (durations and lateness in hours). */
export function dueDateTable(key: string, rows: readonly AttributeValueRow[], totalCases: number, whole?: WholeShares): SheetTable {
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
        hoursOf(row.median), hoursOf(row.mean), row.picked && row.value === "after" ? hoursOf(row.lateBy ?? null) : null];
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
}

/** Columns with more values than this are not kept (ids, free text: never compared). */
const WHOLE_VALUES = 200_000;

/**
 * Cases per (event column, step, value): each case counts once per value a
 * step had. Only for columns in `keys`.
 */
function stepCounts(traces: readonly Trace[], keys: ReadonlySet<string>): Map<string, Map<number, Map<string, number>>> {
  const result = new Map<string, Map<number, Map<string, number>>>();
  if (keys.size === 0) return result;
  // Round LM-C19: the case each value was last counted in, instead of a key text per event.
  const last = new Map<Map<string, number>, Map<string, number>>();
  traces.forEach((trace, index) => {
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
  });
  return result;
}

/** The whole log's counts, from its cases and their breakdowns (as the unfiltered panel has them). */
export function wholeLogCounts(traces: readonly Trace[], breakdowns: readonly AttributeBreakdown[]): WholeLogCounts {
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
  const states = new Map<string, State>();
  traces.forEach((trace, index) => {
    if (trace.attributes) for (const key in trace.attributes) {
      const value = trace.attributes[key];
      if (value === null || value === undefined || value === "" || key === "concept:name") continue;
      add(column(`case:${key}`), value);
    }
    for (const event of trace.events) {
      const attributes = event.attributes;
      if (attributes) for (const key in attributes) {
        const value = attributes[key];
        if (value === null || value === undefined || value === "") continue;
        let state = states.get(key);
        if (!state) states.set(key, state = { target: column(`event:${key}`), caseIndex: -1, first: "", others: null });
        if (state.caseIndex !== index) { state.caseIndex = index; state.first = value; state.others = null; add(state.target, value); }
        else if (value !== state.first) {
          if (state.others === null) state.others = new Set();
          else if (state.others.has(value)) continue;
          state.others.add(value); add(state.target, value);
        }
      }
    }
  });
  for (const [id, column] of columns) if (column.values.size > WHOLE_VALUES) columns.delete(id);
  const varying = new Set(breakdowns.filter((entry) => entry.level === "event" && !entry.perCase && columns.has(`event:${entry.key}`)).map((entry) => entry.key));
  const due: WholeLogCounts["due"] = new Map();
  for (const entry of breakdowns) {
    if (!entry.dates) continue;
    const rows = dueDateRows(traces, entry);
    if (rows) due.set(`${entry.level}:${entry.key}`, { by: rows[0].cases, after: rows[1].cases });
  }
  return { cases: traces.length, columns, steps: stepCounts(traces, varying), due };
}

/**
 * The whole log's cases with a row's value (on its step, when read for one),
 * or null when it cannot be said exactly: a range or a period of a column
 * that changes within cases, or a column not kept.
 */
export function wholeCases(whole: WholeLogCounts, entry: Pick<AttributeBreakdown, "key" | "level" | "datePeriod">, row: AttributeValueRow, step: number | null = null): number | null {
  const id = `${entry.level}:${entry.key}`;
  if (row.picked) {
    const due = whole.due.get(id);
    return due && (row.value === "by" || row.value === "after") ? due[row.value] : null;
  }
  const column = whole.columns.get(id);
  if (!column) return null;
  if (step !== null) {
    if (row.band || row.period) return null;
    return whole.steps.get(entry.key)?.get(step)?.get(row.value) ?? 0;
  }
  if (!row.band && !row.period) return column.values.get(row.value) ?? 0;
  // A range or a period sums its values: exact only when each case has one.
  if (!column.perCase) return null;
  let sum = 0;
  if (row.band) {
    for (const [value, cases] of column.values) {
      const text = value.trim();
      if (!NUMBER.test(text)) continue;
      const number = Number(text);
      if (number >= row.band.min && number <= row.band.max) sum += cases;
    }
    return sum;
  }
  const period = entry.datePeriod ?? "month";
  const texts = [...column.values.keys()];
  const dayFirst = texts.some((text) => { const match = /^(\d{1,2})\/(\d{1,2})\//u.exec(text.trim()); return match !== null && Number(match[1]) > 12; });
  for (const [value, cases] of column.values) {
    const at = dateMonth(value, dayFirst);
    if (at && datePeriodLabel(at.year, at.month, period) === row.label) sum += cases;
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
}

/**
 * Round LM-C18: the values whose share of the cases shown differs most from
 * their share of all cases (by at least 5 points, on at least 5 cases, and
 * beyond chance: three standard errors of a sample of that size), more
 * common first. Values every case shown has (the value kept) are left out.
 */
export function standOuts(traces: readonly Trace[], breakdowns: readonly AttributeBreakdown[], whole: WholeLogCounts, activities: readonly string[], limit = 5): StandOut[] {
  const total = traces.length;
  if (total === 0 || whole.cases <= total) return [];
  const found: StandOut[] = [];
  const consider = (key: string, level: "case" | "event", step: number | null, label: string, value: string, cases: number, wholeCount: number | null) => {
    if (wholeCount === null || cases === total || wholeCount <= 0) return;
    const share = cases / total, wholeShare = Math.min(1, wholeCount / whole.cases);
    const gap = share - wholeShare;
    if (Math.abs(gap) < 0.05 || (gap > 0 && cases < 5)) return;
    const error = Math.sqrt((wholeShare * (1 - wholeShare)) / total);
    if (error > 0 && Math.abs(gap) < 3 * error) return;
    found.push({ key, level, step, label, value, cases, share, wholeCases: wholeCount, wholeShare });
  };
  const valueWords = (row: AttributeValueRow) => row.band || row.period ? `in ${row.label}` : `“${row.label}”`;
  for (const entry of breakdowns) {
    for (const row of entry.values) consider(entry.key, entry.level, null, `${entry.key} ${valueWords(row)}`, row.band || row.period ? row.label : row.value, row.cases, wholeCases(whole, entry, row));
  }
  // Each step of a column that changes within cases (which team did Approve).
  const varying = new Set(breakdowns.filter((entry) => entry.level === "event" && !entry.perCase && whole.steps.has(entry.key)).map((entry) => entry.key));
  for (const [key, bySteps] of stepCounts(traces, varying)) for (const [step, values] of bySteps) {
    const name = activities[step] ?? `step ${step + 1}`;
    // Too many values on a step to be read (an id per event) are not compared.
    if (values.size > BREAKDOWN_VALUES * 4) continue;
    for (const [value, cases] of values) consider(key, "event", step, `${key} “${value}” on “${name}”`, value, cases, whole.steps.get(key)?.get(step)?.get(value) ?? 0);
  }
  // A value written on one step only ("Risk" approves, nothing else) is named once, with its step.
  const onStep = new Set(found.filter((item) => item.step !== null).map((item) => `${item.key}\u0000${item.value}\u0000${item.cases}\u0000${item.wholeCases}`));
  return found
    .filter((item) => item.step !== null || item.level !== "event" || !onStep.has(`${item.key}\u0000${item.value}\u0000${item.cases}\u0000${item.wholeCases}`))
    .sort((a, b) => Math.abs(b.share - b.wholeShare) - Math.abs(a.share - a.wholeShare) || b.cases - a.cases || (a.label < b.label ? -1 : 1))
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
  const found: number[] = [];
  let j = 0, k = 0;
  for (let i = 0; i < all.length && found.length < 4; i++) {
    if (j < part.length && all[i] === part[j]) { j++; continue; }
    while (found.length < 4 && want[found.length] === k) found.push(all[i]);
    k++;
  }
  return found.length === 4 ? [found[0], (found[1] + found[2]) / 2, found[3]] : null;
}

/** Cases a value needs (and the other cases) before its typical duration is compared. */
const DURATION_CASES = 10;

/**
 * Round LM-C19: the values whose cases typically take notably longer or
 * shorter than the other cases shown (median duration 10 % or more apart, at
 * least a minute, beyond chance: three standard errors of the two medians,
 * from their spreads), longest gaps first, longer before shorter. Columns that
 * change within cases are read per step ("Team “Risk” on “Approve”"); a value
 * written on one step only is named once, with its step.
 */
export function durationStandOuts(traces: readonly Trace[], breakdowns: readonly AttributeBreakdown[], activities: readonly string[], limit = 5): DurationStandOut[] {
  const all = Float64Array.from(caseDurations(traces).filter((value): value is number => value !== null)).sort();
  if (all.length < 2 * DURATION_CASES) return [];
  const found: DurationStandOut[] = [];
  const spread = (q1: number, q3: number, size: number) => 1.2533 * ((q3 - q1) / 1.349) / Math.sqrt(size);
  const consider = (key: string, level: "case" | "event", step: number | null, label: string, value: string, part: Float64Array | undefined) => {
    if (!part || part.length < DURATION_CASES || all.length - part.length < DURATION_CASES) return;
    const others = othersQuartiles(all, part);
    if (!others) return;
    const valueMedian = median(part)!, othersMedian = others[1];
    const gap = valueMedian - othersMedian;
    if (Math.abs(gap) < 60 || Math.abs(gap) < 0.1 * Math.max(valueMedian, othersMedian)) return;
    const error = Math.hypot(spread(quantile(part, 0.25), quantile(part, 0.75), part.length), spread(others[0], others[2], all.length - part.length));
    if (Math.abs(gap) < 3 * error) return;
    found.push({ key, level, step, label, value, cases: part.length, median: valueMedian, others: all.length - part.length, othersMedian });
  };
  const valueWords = (row: AttributeValueRow) => row.band || row.period ? `in ${row.label}` : `“${row.label}”`;
  for (const entry of breakdowns) {
    for (const row of entry.values) consider(entry.key, entry.level, null, `${entry.key} ${valueWords(row)}`, row.band || row.period ? row.label : row.value, rowDurations.get(row));
  }
  // Each step of a column that changes within cases (which team did Approve), in one pass over the events.
  const varying = new Set(breakdowns.filter((entry) => entry.level === "event" && !entry.perCase && entry.values.length > 0 && !entry.values[0].band && !entry.values[0].period).map((entry) => entry.key));
  for (const [key, bySteps] of stepDurations(traces, varying)) for (const [step, values] of bySteps) {
    if (values.size > BREAKDOWN_VALUES * 4) continue;
    const name = activities[step] ?? `step ${step + 1}`;
    for (const [value, durations] of [...values].sort((a, b) => b[1].length - a[1].length).slice(0, BREAKDOWN_VALUES)) {
      consider(key, "event", step, `${key} “${value}” on “${name}”`, value, Float64Array.from(durations).sort());
    }
  }
  // A value written on one step only is named once, with its step.
  const sameCases = (item: DurationStandOut) => `${item.key}\u0000${item.value}\u0000${item.cases}\u0000${item.median}`;
  const onStep = new Set(found.filter((item) => item.step !== null).map(sameCases));
  // Two values that split the cases between them (Partner and Web, Risk and Finance when no one else
  // approves) say one thing: the one with fewer cases is named.
  const complement = (item: DurationStandOut) => found.some((other) => other !== item && other.key === item.key && other.level === item.level && other.step === item.step
    && other.cases === item.others && other.others === item.cases && (other.cases < item.cases || (other.cases === item.cases && other.median > item.median)));
  return found
    .filter((item) => (item.step !== null || item.level !== "event" || !onStep.has(sameCases(item))) && !complement(item))
    .sort((a, b) => Math.abs(b.median - b.othersMedian) - Math.abs(a.median - a.othersMedian) || b.cases - a.cases || (a.label < b.label ? -1 : 1))
    .slice(0, limit)
    .sort((a, b) => Number(b.median > b.othersMedian) - Number(a.median > a.othersMedian) || Math.abs(b.median - b.othersMedian) - Math.abs(a.median - a.othersMedian));
}

/**
 * Round LM-C19: the durations of the cases per (event column, step, value),
 * each case once per value a step had. Only for columns in `keys`.
 */
function stepDurations(traces: readonly Trace[], keys: ReadonlySet<string>): Map<string, Map<number, Map<string, number[]>>> {
  const result = new Map<string, Map<number, Map<string, number[]>>>();
  if (keys.size === 0) return result;
  const durations = caseDurations(traces);
  const last = new Map<Map<string, number[]>, Map<string, number>>();
  traces.forEach((trace, index) => {
    const duration = durations[index];
    if (duration === null) return;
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
        const list = values.get(value);
        if (list) list.push(duration); else values.set(value, [duration]);
      }
    }
  });
  return result;
}

/** Round LM-C19: the longer and shorter cases' values as a sheet (durations in hours). */
export function durationStandOutTable(items: readonly DurationStandOut[]): SheetTable {
  return {
    name: "Longer or shorter cases",
    columns: [
      { header: "Value" }, { header: "Cases with it", kind: "count" }, { header: "Their median duration (hours)", kind: "hours" },
      { header: "Other cases", kind: "count" }, { header: "Their median duration (hours)", kind: "hours" }, { header: "Longer or shorter" },
    ],
    rows: items.map((item) => [item.label, item.cases, item.median / 3600, item.others, item.othersMedian / 3600, item.median > item.othersMedian ? "longer" : "shorter"]),
  };
}
