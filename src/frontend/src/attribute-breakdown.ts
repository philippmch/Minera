// Round LM-C15: the log's other columns broken down by value. A log's extra
// columns (region, product, channel, amount, priority) were only listed per
// event in the case list: how many cases came from each region, and whether
// those of one region take longer, meant a query or a spreadsheet. The Event
// log now lists each column's values with their cases, share, events and
// typical duration; numbers with many values are put in five bands; each value
// keeps or leaves out its cases in one click.
import { parseInstant } from "./log-clock";
import type { FilterOptions } from "./api";
import type { SheetTable } from "./sheet-export";
import type { Trace } from "./types";

export interface AttributeValueRow {
  /** The value as written, or the band's label for numbers ("1,000 – 4,999"). */
  label: string;
  /** The value itself; for a band, its smallest and largest value. */
  value: string;
  band?: { min: number; max: number };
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
  /** The values are dates (not broken down). */
  dates: boolean;
  /** Values (or bands), most cases first; empty when there are too many to break down. */
  values: AttributeValueRow[];
  /** Values beyond those listed, and the cases they hold. */
  more: { values: number; cases: number } | null;
}

/** Values listed per column; the rest are counted in one line. */
export const BREAKDOWN_VALUES = 25;
const DATE = /^(?:\d{4}-\d{1,2}-\d{1,2}(?:[T ]\d{1,2}:\d{2})?|\d{1,2}[./]\d{1,2}[./]\d{2,4}(?: \d{1,2}:\d{2})?)/u;
const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/u;

const median = (sorted: number[]) => sorted.length === 0 ? null
  : sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;

interface Tally { cases: number; events: number; durations: number[]; lastCase: number }

const numberText = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 2 });

/**
 * Each column of the log's events and cases by value. `traces` are the cases
 * shown (after filters), so the figures follow them.
 */
export function attributeBreakdowns(traces: readonly Trace[]): AttributeBreakdown[] {
  const durations = traces.map((trace) => {
    let first = Infinity, last = -Infinity;
    for (const event of trace.events) {
      const time = parseInstant(event.timestamp);
      if (time === null) continue;
      if (time < first) first = time;
      if (time > last) last = time;
    }
    return Number.isFinite(first) ? (last - first) / 1000 : null;
  });
  type Column = { level: "case" | "event"; values: Map<string, Tally>; cases: number; events: number; varies: boolean };
  const columns = new Map<string, Column>();
  const column = (key: string, level: "case" | "event") => {
    const id = `${level}\u0000${key}`;
    let found = columns.get(id);
    if (!found) columns.set(id, found = { level, values: new Map(), cases: 0, events: 0, varies: false });
    return found;
  };
  const count = (target: Column, value: string, index: number, events: number) => {
    let tally = target.values.get(value);
    if (!tally) target.values.set(value, tally = { cases: 0, events: 0, durations: [], lastCase: -1 });
    tally.events += events;
    if (tally.lastCase !== index) {
      tally.lastCase = index; tally.cases += 1;
      const duration = durations[index];
      if (duration !== null) tally.durations.push(duration);
    }
  };
  traces.forEach((trace, index) => {
    for (const [key, value] of Object.entries(trace.attributes ?? {})) {
      if (value === null || value === "" || key === "concept:name") continue;
      const target = column(key, "case");
      target.cases += 1; target.events += trace.events.length;
      count(target, value, index, trace.events.length);
    }
    const seen = new Map<string, string>();
    for (const event of trace.events) {
      for (const [key, value] of Object.entries(event.attributes ?? {})) {
        if (value === null || value === "") continue;
        const target = column(key, "event");
        target.events += 1;
        const before = seen.get(key);
        if (before === undefined) { seen.set(key, value); target.cases += 1; }
        else if (before !== value) target.varies = true;
        count(target, value, index, 1);
      }
    }
  });

  const result: AttributeBreakdown[] = [];
  for (const [id, entry] of columns) {
    const key = id.slice(id.indexOf("\u0000") + 1);
    const tallies = [...entry.values];
    const numeric = tallies.length > 0 && tallies.every(([value]) => NUMBER.test(value.trim()));
    const many = tallies.length > Math.max(50, entry.cases / 2);
    // Dates (a deadline, a planned end) differ in most cases: no breakdown by value.
    const dates = tallies.length > 12 && tallies.filter(([value]) => DATE.test(value.trim())).length >= 0.9 * tallies.length;
    // Whole numbers different in (nearly) every case are numbers of orders or tickets, not amounts.
    const perCase = entry.level === "case" || !entry.varies;
    const idLike = numeric && perCase && tallies.length >= 0.9 * entry.cases && tallies.every(([value]) => /^[+-]?\d+$/u.test(value.trim()));
    const row = ([value, tally]: [string, Tally]): AttributeValueRow => {
      const sorted = tally.durations.sort((a, b) => a - b);
      return {
        label: value, value, cases: tally.cases, events: tally.events, median: median(sorted),
        mean: sorted.length ? sorted.reduce((sum, item) => sum + item, 0) / sorted.length : null,
      };
    };
    let values: AttributeValueRow[] = [], more: AttributeBreakdown["more"] = null;
    if (numeric && !idLike && tallies.length > 12) values = numberBands(key, entry.level, tallies.map(([value, tally]) => [Number(value), tally]), traces, durations);
    else if (!many && !dates) {
      const rows = tallies.map(row).sort((a, b) => b.cases - a.cases || b.events - a.events || (a.label < b.label ? -1 : 1));
      values = rows.slice(0, BREAKDOWN_VALUES);
      if (rows.length > BREAKDOWN_VALUES) more = { values: rows.length - BREAKDOWN_VALUES, cases: rows.slice(BREAKDOWN_VALUES).reduce((sum, item) => sum + item.cases, 0) };
    }
    result.push({ key, level: entry.level, perCase, dates, cases: entry.cases, events: entry.events, distinct: tallies.length, numeric, values, more });
  }
  // Columns worth breaking down first: a value per case (a region, a channel), then
  // numbers in bands, then values that change within cases, then those with too many values.
  const rank = (entry: AttributeBreakdown) => entry.values.length === 0 ? 3 : entry.values[0].band ? 1 : entry.perCase ? 0 : 2;
  return result.sort((a, b) => rank(a) - rank(b) || b.cases - a.cases || a.distinct - b.distinct || (a.key < b.key ? -1 : 1));
}

/**
 * Five bands of about as many cases each, bounded by values the column holds,
 * so keeping a band ("1,000 – 4,999") keeps exactly the cases counted in it.
 * A case with values in two bands (a column that changes within cases)
 * counts in each.
 */
function numberBands(key: string, level: "case" | "event", values: Array<[number, Tally]>, traces: readonly Trace[], durations: ReadonlyArray<number | null>): AttributeValueRow[] {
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
  const tallies = bounds.map(() => ({ cases: 0, events: 0, durations: [] as number[] }));
  traces.forEach((trace, index) => {
    const hit = new Set<number>();
    const take = (text: string | null | undefined, events: number) => {
      if (text === null || text === undefined || text === "" || !NUMBER.test(text.trim())) return;
      const band = bandOf(Number(text));
      tallies[band].events += events;
      hit.add(band);
    };
    if (level === "case") take(trace.attributes?.[key], trace.events.length);
    else for (const event of trace.events) take(event.attributes?.[key], 1);
    for (const band of hit) {
      tallies[band].cases += 1;
      const duration = durations[index];
      if (duration !== null) tallies[band].durations.push(duration);
    }
  });
  return bounds.map(([min, max], index) => {
    const sorted = tallies[index].durations.sort((a, b) => a - b);
    return {
      label: min === max ? numberText(min) : `${numberText(min)} – ${numberText(max)}`,
      value: `${min}..${max}`, band: { min, max }, cases: tallies[index].cases, events: tallies[index].events,
      median: median(sorted), mean: sorted.length ? sorted.reduce((sum, item) => sum + item, 0) / sorted.length : null,
    };
  });
}

export type BreakdownFilterRequest = { key: string; level: "case" | "event"; keep: boolean; row: AttributeValueRow };

/**
 * The filters that keep (or leave out) the cases of one value or band, on top
 * of `applied`: values of the same column join those already kept or left
 * out; a filter on another column of the same kind gives way (named in
 * `replaces`).
 */
export function breakdownFilters(applied: FilterOptions | null, request: BreakdownFilterRequest): { filters: FilterOptions; replaces: string | null } {
  const base: FilterOptions = { ...(applied ?? {}) };
  const { key, row, keep } = request;
  if (row.band) {
    const replaces = base.numericAttributeKey && base.numericAttributeKey !== key ? base.numericAttributeKey : null;
    return {
      filters: { ...base, numericAttributeKey: key, numericAttributeMin: row.band.min, numericAttributeMax: row.band.max, numericAttributeMode: "traces", numericAttributePositive: keep },
      replaces,
    };
  }
  if (request.level === "case") {
    const same = base.caseAttributeKey === key;
    const replaces = base.caseAttributeKey && !same ? base.caseAttributeKey : null;
    const kept = same && keep ? base.keepCaseAttributeValues ?? [] : [];
    const removed = same && !keep ? base.removeCaseAttributeValues ?? [] : [];
    const { keepCaseAttributeValues: _keep, removeCaseAttributeValues: _remove, ...rest } = base;
    return {
      filters: { ...rest, caseAttributeKey: key, ...(keep ? { keepCaseAttributeValues: [...new Set([...kept, row.value])] } : { removeCaseAttributeValues: [...new Set([...removed, row.value])] }) },
      replaces,
    };
  }
  const same = base.attributeKey === key && base.attributeMode === "traces";
  const replaces = base.attributeKey && !same ? (base.attributeKey === "concept:name" ? "activities" : base.attributeKey) : null;
  const kept = same && keep ? base.keepAttributeValues ?? [] : [];
  const removed = same && !keep ? base.removeAttributeValues ?? [] : [];
  const { keepAttributeValues: _keep, removeAttributeValues: _remove, ...rest } = base;
  return {
    filters: { ...rest, attributeKey: key, attributeMode: "traces", ...(keep ? { keepAttributeValues: [...new Set([...kept, row.value])] } : { removeAttributeValues: [...new Set([...removed, row.value])] }) },
    replaces,
  };
}

const hoursOf = (seconds: number | null) => seconds === null ? null : seconds / 3600;

/** One column's breakdown as a sheet (every listed value, durations in hours). */
export function breakdownTable(entry: AttributeBreakdown, totalCases: number): SheetTable {
  return {
    name: entry.key,
    columns: [
      { header: entry.key }, { header: "Cases", kind: "count" }, { header: "Share of cases", kind: "percent" }, { header: "Events", kind: "count" },
      { header: "Median case duration (hours)", kind: "hours" }, { header: "Mean case duration (hours)", kind: "hours" },
    ],
    rows: entry.values.map((row) => [row.label, row.cases, totalCases > 0 ? row.cases / totalCases : null, row.events, hoursOf(row.median), hoursOf(row.mean)]),
  };
}
